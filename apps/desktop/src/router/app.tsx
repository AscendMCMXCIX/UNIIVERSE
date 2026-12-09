/*
  The desktop router: the App Router's rendering model over the web app's own src/app files.

  For the matched route, every folder level from src/app down contributes, as on the web:
    layout.tsx  >  error.tsx (error boundary)  >  loading.tsx (Suspense)  >  the next level or page.tsx
  Layouts stay mounted across navigations below them: a layout is rendered once per address of its own
  folder and placed around a Slot that shows whatever is current below it. A new page below a layout
  mounts fresh boundaries, so its loading.tsx shows while it renders; a change of query string or a
  refresh renders again in place, keeping the old content until the new is ready (a transition).
*/
import { Fragment, Suspense, createContext, createElement, startTransition, useContext, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { markClient } from "../platform/client-marker";
import { beginRenderPass } from "../platform/render-cache";
import { SegmentErrorBoundary, SignalBoundary } from "./boundaries";
import { RouterContext, registerRouter, type DesktopRouter, type Location, type NavigateOptions } from "./context";
import { resolveNode, serverNode } from "./resolve";
import { matchRoute, notFoundFor, paramsAtDepth, type Match, type SegmentFiles } from "./routes";
import { applyMetadata, collectMetadata, type MetadataSource } from "./metadata";

type Module = Record<string, unknown>;

const modules = new Map<() => Promise<Module>, Module>();

async function load(loader: (() => Promise<Module>) | undefined): Promise<Module | undefined> {
  if (!loader) return undefined;
  const cached = modules.get(loader);
  if (cached) return cached;
  const mod = await loader();
  modules.set(loader, mod);
  return mod;
}

function loaded(loader: (() => Promise<Module>) | undefined): Module | undefined {
  return loader ? modules.get(loader) : undefined;
}

function readLocation(): Location {
  return { pathname: window.location.pathname, search: window.location.search.replace(/^\?/, "") };
}

function searchParamsObject(search: string): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [key, value] of new URLSearchParams(search)) {
    const existing = out[key];
    out[key] = existing === undefined ? value : Array.isArray(existing) ? [...existing, value] : [existing, value];
  }
  return out;
}

/** What one render needs, prepared before it is shown: the matched route with its modules loaded. */
interface Prepared {
  location: Location;
  match: Match | null;
  /** loading.tsx and not-found.tsx, rendered ahead (they read no data). */
  loadingNodes: Map<string, ReactNode>;
  notFoundNode: ReactNode;
  /** Bumped by refresh(): layouts render again. */
  dataGeneration: number;
  /** Bumped by every navigation and refresh: the page renders again. */
  renderGeneration: number;
}

async function prepare(location: Location, dataGeneration: number, renderGeneration: number): Promise<Prepared> {
  const match = matchRoute(location.pathname);
  const segments = match?.route.segments ?? [];
  await Promise.all([load(match?.route.page), ...segments.flatMap((s) => [load(s.layout), load(s.loading), load(s.error)]), load(notFoundFor(segments))]);
  const loadingNodes = new Map<string, ReactNode>();
  await Promise.all(
    segments.map(async (s) => {
      const Loading = loaded(s.loading)?.default as ComponentType | undefined;
      if (Loading) loadingNodes.set(s.dir, await resolveNode(createElement(Loading)));
    }),
  );
  const NotFound = loaded(notFoundFor(segments))?.default as ComponentType | undefined;
  const notFoundNode = NotFound ? await resolveNode(createElement(NotFound)) : null;
  return { location, match, loadingNodes, notFoundNode, dataGeneration, renderGeneration };
}

/*
  Navigation timing: when each render started and when its page was on screen (the probe below sits
  after the page, inside the same boundaries, so it commits with the page's content). Read by the
  performance checks (docs/2.0/PERFORMANCE.md).
*/
interface NavTiming {
  generation: number;
  path: string;
  startedAt: number;
  preparedAt?: number;
  shownAt?: number;
}
const navTimings: NavTiming[] = [];
(globalThis as unknown as { __desktopNavTimings: NavTiming[] }).__desktopNavTimings = navTimings;

function CommitProbe({ generation }: { generation: number }): null {
  useEffect(() => {
    const entry = navTimings.find((t) => t.generation === generation);
    if (entry && entry.shownAt === undefined) requestAnimationFrame(() => (entry.shownAt = performance.now()));
  }, [generation]);
  return null;
}
markClient(CommitProbe);

const SlotContext = createContext<ReactNode[]>([]);

/** Where a layout's children go: the content currently below that layout. */
function Slot({ depth }: { depth: number }): ReactNode {
  return useContext(SlotContext)[depth] ?? null;
}
markClient(Slot);

/** Layout renders, kept per folder address until the next refresh, so a layout stays put below it. */
const layoutRenders = new Map<string, ReactNode>();

function layoutNode(segment: SegmentFiles, depth: number, match: Match, dataGeneration: number, RootLayout: ComponentType<{ children: ReactNode }>): ReactNode {
  const Layout = (depth === 0 ? RootLayout : loaded(segment.layout)?.default) as ComponentType<Record<string, unknown>> | undefined;
  if (!Layout) return createElement(Slot, { depth });
  const params = paramsAtDepth(match, depth);
  // The React key names the folder address, so a refresh renders the layout again in place (client
  // state inside it is kept, as router.refresh() keeps it on the web); the cached render is per data
  // generation.
  const address = `${segment.dir}|${JSON.stringify(params)}`;
  const cacheKey = `${dataGeneration}|${address}`;
  let node = layoutRenders.get(cacheKey);
  if (!node) {
    node = serverNode(createElement(Layout, { params: Promise.resolve(params) }, createElement(Slot, { depth })), address);
    layoutRenders.set(cacheKey, node);
  }
  return node;
}

function segmentKey(segment: SegmentFiles, match: Match): string {
  return segment.dir.replace(/\[{1,2}(?:\.\.\.)?([^\]]+)\]{1,2}/g, (_m, name: string) => String(match.params[name] ?? ""));
}

interface Tree {
  root: ReactNode;
  slots: ReactNode[];
}

/*
  One tree per navigation. The tree's elements carry the promises of their server renders, and a render
  that suspends before it commits is thrown away by React together with its hook state (useMemo
  included), so a tree built during render would be built again on every retry, starting new
  resolutions that suspend in turn, and an update in place would never commit. Keyed by the prepared
  state object, which React keeps across retries.
*/
const trees = new WeakMap<Prepared, Tree>();

function treeFor(prepared: Prepared, RootLayout: ComponentType<{ children: ReactNode }>): Tree {
  let tree = trees.get(prepared);
  if (!tree) {
    tree = buildTree(prepared, RootLayout);
    trees.set(prepared, tree);
  }
  return tree;
}

function buildTree(prepared: Prepared, RootLayout: ComponentType<{ children: ReactNode }>): Tree {
  const { match, location } = prepared;
  if (!match) {
    return { root: createElement(RootLayout, null, createElement(Slot, { depth: 0 })), slots: [prepared.notFoundNode] };
  }
  const segments = match.route.segments;
  const Page = loaded(match.route.page)!.default as ComponentType<Record<string, unknown>>;
  const page = createElement(
    Fragment,
    null,
    // Keyed by nothing that changes in place: a new query string or a refresh renders the same page
    // again (its client state kept, the old content shown until the new is ready), as on the web,
    // where the page's React key leaves out the search parameters. A different route changes the
    // slot keys above it, which mounts it fresh.
    serverNode(createElement(Page, { params: Promise.resolve(match.params), searchParams: Promise.resolve(searchParamsObject(location.search)) }), "page"),
    createElement(CommitProbe, { generation: prepared.renderGeneration }),
  );
  const slots: ReactNode[] = new Array(segments.length);
  // Inside out: what sits below each folder's layout.
  let below: ReactNode = page;
  for (let depth = segments.length - 1; depth >= 0; depth--) {
    const segment = segments[depth]!;
    const childKey = depth === segments.length - 1 ? "__PAGE__" : segmentKey(segments[depth + 1]!, match);
    let content: ReactNode = below;
    const loading = prepared.loadingNodes.get(segment.dir);
    if (loading !== undefined) content = createElement(Suspense, { fallback: loading }, content);
    const ErrorComponent = loaded(segment.error)?.default as ComponentType<{ error: Error; reset: () => void }> | undefined;
    if (ErrorComponent) content = createElement(SegmentErrorBoundary, { fallback: ErrorComponent, resetKey: `${location.pathname}?${location.search}` }, content);
    slots[depth] = createElement(Fragment, { key: childKey }, content);
    below = layoutNode(segment, depth, match, prepared.dataGeneration, RootLayout);
  }
  return { root: below, slots };
}

function scrollAfterNavigation(href: string, options?: NavigateOptions): void {
  if (options?.scroll === false) return;
  const hash = new URL(href, window.location.href).hash;
  requestAnimationFrame(() => {
    const target = hash ? document.getElementById(decodeURIComponent(hash.slice(1))) : null;
    if (target) target.scrollIntoView();
    else window.scrollTo(0, 0);
  });
}

export function DesktopApp({ RootLayout, initial, rootMetadata }: { RootLayout: ComponentType<{ children: ReactNode }>; initial: Prepared; rootMetadata: MetadataSource }) {
  const [prepared, setPrepared] = useState(initial);
  const generations = useRef({ data: initial.dataGeneration, render: initial.renderGeneration });
  const latest = useRef(0);

  const router = useMemo<DesktopRouter>(() => {
    const go = async (location: Location, dataChanged: boolean, after?: () => void) => {
      const ticket = ++latest.current;
      if (dataChanged) {
        generations.current.data += 1;
        layoutRenders.clear();
      }
      generations.current.render += 1;
      navTimings.push({ generation: generations.current.render, path: `${location.pathname}${location.search ? `?${location.search}` : ""}`, startedAt: performance.now() });
      if (navTimings.length > 200) navTimings.shift();
      const next = await prepare(location, generations.current.data, generations.current.render);
      const timing = navTimings.find((t) => t.generation === next.renderGeneration);
      if (timing) timing.preparedAt = performance.now();
      if (ticket !== latest.current) return; // a newer navigation took over
      beginRenderPass();
      startTransition(() => setPrepared(next));
      after?.();
    };
    const navigate = (href: string, mode: "push" | "replace", options?: NavigateOptions) => {
      const url = new URL(href, window.location.href);
      if (url.origin !== window.location.origin) {
        window.open(url.href, "_blank", "noopener,noreferrer");
        return;
      }
      if (mode === "push") window.history.pushState(null, "", url.href);
      else window.history.replaceState(null, "", url.href);
      void go(readLocation(), false, () => scrollAfterNavigation(url.href, options));
    };
    return {
      push: (href, options) => navigate(href, "push", options),
      replace: (href, options) => navigate(href, "replace", options),
      refresh: () => void go(readLocation(), true),
      back: () => window.history.back(),
      forward: () => window.history.forward(),
      prefetch: () => {},
    };
  }, []);

  useEffect(() => {
    registerRouter(router);
    (window as unknown as { __desktopRouter?: DesktopRouter }).__desktopRouter = router;
    const onPop = () => router.replace(window.location.href, { scroll: false });
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      registerRouter(null);
    };
  }, [router]);

  const { root, slots } = treeFor(prepared, RootLayout);

  useEffect(() => {
    let cancelled = false;
    void collectMetadata(prepared.match, rootMetadata, loaded).then((meta) => !cancelled && applyMetadata(meta));
    return () => {
      cancelled = true;
    };
  }, [prepared, rootMetadata]);

  const value = useMemo(() => ({ location: prepared.location, params: prepared.match?.params ?? {}, router }), [prepared, router]);
  const resetKey = `${prepared.location.pathname}?${prepared.location.search}|${prepared.renderGeneration}`;
  return (
    <RouterContext value={value}>
      <SlotContext value={slots}>
        <SignalBoundary notFound={prepared.notFoundNode} resetKey={resetKey}>
          <Suspense fallback={null}>{root}</Suspense>
        </SignalBoundary>
      </SlotContext>
    </RouterContext>
  );
}

export async function prepareInitial(): Promise<Prepared> {
  beginRenderPass();
  return prepare(readLocation(), 0, 0);
}
