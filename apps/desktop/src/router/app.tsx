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
import { desktopSession } from "../platform/session-state";
import { keepRoutePattern } from "../platform/web-folder";
import { SegmentErrorBoundary, SignalBoundary } from "./boundaries";
import { RouterContext, registerRouter, type DesktopRouter, type Location, type NavigateOptions } from "./context";
import { inAppTarget, sameApp } from "./link-target";
import { Failure, loaded, prepareOrFailure, type Prepared } from "./prepare";
import { serverNode } from "./resolve";
import { patternOf } from "./route-pattern";
import { gate, gateMode, type GateVerdict } from "./session-gate";
import { paramsAtDepth, type Match, type SegmentFiles } from "./routes";
import { applyMetadata, collectMetadata, type MetadataSource } from "./metadata";

function readLocation(): Location {
  return { pathname: window.location.pathname, search: window.location.search.replace(/^\?/, "") };
}

/*
  The gate (8s; session-gate.ts): every navigation and the first page are asked of it, with the
  session the start set. A redirect opens its path in place of the one asked for; the website's
  pages open in the system browser (the shell hands window.open there: src-tauri/src/links.rs), and
  the app stays where it is, or, for the first page, goes to the sign-in.
*/
function gateFor(location: Location): GateVerdict {
  return gate(location, gateMode(desktopSession()));
}

/** The location of an address of the app's own. */
const locationOf = (url: URL): Location => ({ pathname: url.pathname, search: url.search.replace(/^\?/, "") });

/*
  The route pattern of the page the start opens (ADR 0022 decision 1; route-pattern.ts), kept for the
  next start's frame (web-folder.ts: in the member's web folder on a Disk start, in memory in
  Memory): the first page's, then each page a redirect replaces it with, until the first navigation
  of the member's own.
*/
let starting = true;

function keepPattern(prepared: Prepared): void {
  if (prepared.match && !prepared.failure) keepRoutePattern(patternOf(prepared.match.route));
}

function searchParamsObject(search: string): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [key, value] of new URLSearchParams(search)) {
    const existing = out[key];
    out[key] = existing === undefined ? value : Array.isArray(existing) ? [...existing, value] : [existing, value];
  }
  return out;
}

/*
  Navigation timing: when each render started and when its page was on screen (the probe below sits
  after the page, inside the same boundaries, so it commits with the page's content). Read by the
  performance checks (docs/2.0/PERFORMANCE.md), through the test flavor's hook (src/testing/start-inputs.ts).
*/
interface NavTiming {
  generation: number;
  path: string;
  startedAt: number;
  preparedAt?: number;
  shownAt?: number;
}
export const navTimings: NavTiming[] = [];

function CommitProbe({ generation }: { generation: number }): null {
  useEffect(() => {
    const entry = navTimings.find((t) => t.generation === generation);
    if (entry && entry.shownAt === undefined) requestAnimationFrame(() => (entry.shownAt = performance.now()));
  }, [generation]);
  return null;
}
markClient(CommitProbe);

const SlotContext = createContext<ReactNode[]>([]);

/** Where a layout's children go: the content currently below that layout. Exported for app.test.ts. */
export function Slot({ depth }: { depth: number }): ReactNode {
  return useContext(SlotContext)[depth] ?? null;
}
markClient(Slot);

/** Layout renders, kept per folder address until the next refresh, so a layout stays put below it. */
const layoutRenders = new Map<string, ReactNode>();

function layoutNode(segment: SegmentFiles, depth: number, match: Match, prepared: Prepared, RootLayout: ComponentType<{ children: ReactNode }>): ReactNode {
  // A layout file whose import failed: Failure in the layout's place, for the error page of the level
  // above, as in Next. Never kept with the layouts' renders, so the next navigation renders the
  // layout itself once its file loads (prepare.ts imports it again).
  const failure = depth === 0 || !segment.layout ? undefined : prepared.failed.get(segment.layout);
  if (failure) return createElement(Failure, { error: failure });
  const Layout = (depth === 0 ? RootLayout : loaded(segment.layout)?.default) as ComponentType<Record<string, unknown>> | undefined;
  // No layout file at this level: what is below it, as it is.
  if (!Layout) return createElement(Slot, { depth });
  const params = paramsAtDepth(match, depth);
  // The React key names the folder address, so a refresh renders the layout again in place (client
  // state inside it is kept, as router.refresh() keeps it on the web); the cached render is per data
  // generation.
  const address = `${segment.dir}|${JSON.stringify(params)}`;
  const cacheKey = `${prepared.dataGeneration}|${address}`;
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

/**
 * The boundaries' reset key (the error pages' and SignalBoundary's): new for every render the router
 * makes, a navigation or a refresh, so each render clears what an earlier one caught. Try again is a
 * refresh (boundaries.tsx): its render shows the page, not the error it replaces. So does a
 * navigation to the address already shown, which renders the page again too: with a key that stayed
 * (the address alone, or the data generation alone, which only a refresh bumps), that render would
 * run, its reads included, behind the error page it never cleared.
 */
function renderKey(prepared: Prepared): string {
  return `${prepared.location.pathname}?${prepared.location.search}|${prepared.renderGeneration}`;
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

/** The elements of one render: the root, and what each folder level's Slot shows. Exported for app.test.ts. */
export function buildTree(prepared: Prepared, RootLayout: ComponentType<{ children: ReactNode }>): Tree {
  const { match, location } = prepared;
  // The navigation itself failed: the last resort, at its address.
  if (prepared.failure) return { root: createElement(Failure, { error: prepared.failure.error }), slots: [] };
  if (!match) {
    return { root: createElement(RootLayout, null, createElement(Slot, { depth: 0 })), slots: [prepared.notFoundNode] };
  }
  const segments = match.route.segments;
  // A page whose import failed: Failure in its place, inside its level's boundaries, so the nearest
  // error page shows inside the layouts above, as for a page that throws.
  const pageFailure = prepared.failed.get(match.route.page);
  const Page = pageFailure ? null : (loaded(match.route.page)!.default as ComponentType<Record<string, unknown>>);
  const page = createElement(
    Fragment,
    null,
    // Keyed by nothing that changes in place: a new query string or a refresh renders the same page
    // again (its client state kept, the old content shown until the new is ready), as on the web,
    // where the page's React key leaves out the search parameters. A different route changes the
    // slot keys above it, which mounts it fresh.
    Page
      ? serverNode(createElement(Page, { params: Promise.resolve(match.params), searchParams: Promise.resolve(searchParamsObject(location.search)) }), "page")
      : createElement(Failure, { key: "page", error: pageFailure }),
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
    if (ErrorComponent) content = createElement(SegmentErrorBoundary, { fallback: ErrorComponent, resetKey: renderKey(prepared) }, content);
    slots[depth] = createElement(Fragment, { key: childKey }, content);
    below = layoutNode(segment, depth, match, prepared, RootLayout);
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
    const go = async (location: Location, dataChanged: boolean, after?: () => void, keep = false) => {
      const ticket = ++latest.current;
      if (dataChanged) {
        generations.current.data += 1;
        layoutRenders.clear();
      }
      generations.current.render += 1;
      navTimings.push({ generation: generations.current.render, path: `${location.pathname}${location.search ? `?${location.search}` : ""}`, startedAt: performance.now() });
      if (navTimings.length > 200) navTimings.shift();
      // Never rejects: a navigation that fails renders its failure at the new address, so the address
      // and the screen agree, and no navigation leaves an unhandled rejection.
      const next = await prepareOrFailure(location, generations.current.data, generations.current.render);
      const timing = navTimings.find((t) => t.generation === next.renderGeneration);
      if (timing) timing.preparedAt = performance.now();
      if (ticket !== latest.current) return; // a newer navigation took over
      if (keep) keepPattern(next);
      beginRenderPass();
      startTransition(() => setPrepared(next));
      after?.();
    };
    const navigate = (href: string, mode: "push" | "replace", options?: NavigateOptions) => {
      const page = new URL(window.location.href);
      const url = new URL(href, page);
      // Only the app's own pages open in place (link-target.ts's rule, also for the link listeners
      // below). Any other address asks for a new window, which the shell refuses or hands to the
      // system browser (src-tauri/src/links.rs): the window never leaves the app through the router.
      if (!sameApp(url, page)) {
        window.open(url.href, "_blank", "noopener,noreferrer");
        return;
      }
      let target = url;
      const verdict = gateFor(locationOf(url));
      if (verdict.kind === "website") {
        window.open(verdict.href, "_blank", "noopener,noreferrer");
        return;
      }
      if (verdict.kind === "redirect") target = new URL(verdict.to, page);
      const keep = starting && mode === "replace";
      if (mode === "push") starting = false;
      if (mode === "push") window.history.pushState(null, "", target.href);
      else window.history.replaceState(null, "", target.href);
      void go(readLocation(), false, () => scrollAfterNavigation(target.href, options), keep);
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
    const onPop = () => router.replace(window.location.href, { scroll: false });
    // A link to one of the app's own pages that asks for a new window (a target, Ctrl, Meta or
    // Shift, the middle button) opens in this window, the one window there is (link-target.ts).
    // Every other click keeps the browser's default: a link anywhere else reaches the shell, which
    // refuses it or hands it to the system browser (src-tauri/src/links.rs).
    const onClick = (event: MouseEvent) => {
      const url = inAppTarget(event, window.location.href);
      if (!url) return;
      event.preventDefault();
      // The whole address that was judged to be the app's, never its path alone: a path that
      // begins with "//" (left by dot segments, "/.//host/x") would be read as another host.
      router.push(url.href);
    };
    window.addEventListener("popstate", onPop);
    document.addEventListener("click", onClick);
    document.addEventListener("auxclick", onClick);
    return () => {
      window.removeEventListener("popstate", onPop);
      document.removeEventListener("click", onClick);
      document.removeEventListener("auxclick", onClick);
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
  return (
    <RouterContext value={value}>
      <SlotContext value={slots}>
        <SignalBoundary notFound={prepared.notFoundNode} resetKey={renderKey(prepared)}>
          <Suspense fallback={null}>{root}</Suspense>
        </SignalBoundary>
      </SlotContext>
    </RouterContext>
  );
}

/**
 * The first page, for the start (src/platform/start.ts): a module that fails shows its error in place,
 * and never stops the start. `at` opens that path in place of the address (accountEnded's Continue:
 * the sign-in). The gate decides first: a redirect replaces the address; a website page opens in the
 * system browser, and the sign-in here.
 */
export async function prepareInitial({ at }: { at?: string } = {}): Promise<Prepared> {
  starting = true;
  if (at !== undefined) window.history.replaceState(null, "", at);
  const verdict = gateFor(readLocation());
  if (verdict.kind === "redirect") window.history.replaceState(null, "", verdict.to);
  else if (verdict.kind === "website") {
    window.open(verdict.href, "_blank", "noopener,noreferrer");
    window.history.replaceState(null, "", "/login");
  }
  beginRenderPass();
  const prepared = await prepareOrFailure(readLocation(), 0, 0);
  keepPattern(prepared);
  return prepared;
}
