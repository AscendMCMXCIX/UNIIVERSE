/*
  What one render needs, prepared before it is shown (src/router/app.tsx renders it): the matched
  route with its modules loaded, the loading and not-found nodes rendered ahead, and what failed.

  A module that fails to load (a rejected import: the desktop's files are its own, so a damaged
  install or a defect) never fails the navigation, and is never cached: the next navigation imports
  it again, and so does Try again on an error page above it, which is a refresh (boundaries.tsx).
  Each render the router makes clears what an earlier one caught (app.tsx's renderKey), so the page
  shows at that first attempt once its file loads. Where each failure lands:
    - a page or a layout: Failure takes its place (app.tsx), and the nearest error page above it shows,
      as for a page that throws; with none above it, the last resort (boundaries.tsx);
    - a loading module: no fallback at its level;
    - an error module: no error page at its level, so the next one up catches;
    - a not-found module: the built-in not-found node.
  The last three are logged here, once each, by their file below src/app, never by the address (which
  can name a player). A page's or a layout's failure is logged once, by the boundary that catches it
  (reportCaught).
*/
import { createElement, type ComponentType, type ReactNode } from "react";
import { markClient } from "../platform/client-marker";
import type { Location } from "./context";
import { resolveNode } from "./resolve";
import { matchRoute, moduleFile, notFoundFor, type Loader, type Match, type SegmentFiles } from "./routes";

export type Module = Record<string, unknown>;

/** A module whose import failed, named by its file below src/app; the import's own error is its cause. */
export class ModuleLoadError extends Error {
  readonly file: string;

  constructor(file: string, cause: unknown) {
    super(`A module failed to load: ${file}`, { cause });
    this.name = "ModuleLoadError";
    this.file = file;
  }
}

/** The modules that have loaded, by loader. A failure is never kept here. */
const modules = new Map<Loader, Module>();

/** The module, imported once: a failed import throws ModuleLoadError, and the next call imports again. */
export async function load(loader: Loader | undefined, fileOf: (loader: Loader) => string = moduleFile): Promise<Module | undefined> {
  if (!loader) return undefined;
  const cached = modules.get(loader);
  if (cached) return cached;
  let mod: Module;
  try {
    mod = await loader();
  } catch (cause) {
    throw new ModuleLoadError(fileOf(loader), cause);
  }
  modules.set(loader, mod);
  return mod;
}

/** A module that has loaded; undefined for none, one not loaded yet, and one that failed. */
export function loaded(loader: Loader | undefined): Module | undefined {
  return loader ? modules.get(loader) : undefined;
}

/** The route table prepare reads: the app's own (routes.ts), or a test's. */
export interface RouteTable {
  match(pathname: string): Match | null;
  notFoundFor(segments: SegmentFiles[]): Loader | undefined;
  fileOf(loader: Loader): string;
}

export const APP_ROUTES: RouteTable = { match: matchRoute, notFoundFor, fileOf: moduleFile };

/** What one render needs, prepared before it is shown. */
export interface Prepared {
  location: Location;
  match: Match | null;
  /** loading.tsx, rendered ahead (it reads no data), by folder. */
  loadingNodes: Map<string, ReactNode>;
  /** The not-found page: the nearest not-found.tsx, or the built-in node when it failed. */
  notFoundNode: ReactNode;
  /** The route's modules whose import failed, by loader: a page's or a layout's takes its place as Failure. */
  failed: Map<Loader, ModuleLoadError>;
  /** Set when the navigation itself failed, not one module: the whole render is Failure. */
  failure: { error: unknown } | null;
  /** Bumped by refresh(): layouts render again. */
  dataGeneration: number;
  /** Bumped by every navigation and refresh: the page renders again. */
  renderGeneration: number;
}

/**
 * Loads the route's modules, each on its own and all at once, and renders its loading and not-found
 * nodes. A module that fails does not fail the preparation: it is recorded in `failed`.
 */
export async function prepare(location: Location, dataGeneration: number, renderGeneration: number, routes: RouteTable = APP_ROUTES): Promise<Prepared> {
  const match = routes.match(location.pathname);
  const segments = match?.route.segments ?? [];
  const notFound = routes.notFoundFor(segments);
  const failed = new Map<Loader, ModuleLoadError>();
  const settle = async (loader: Loader | undefined) => {
    try {
      await load(loader, routes.fileOf);
    } catch (error) {
      failed.set(loader!, error instanceof ModuleLoadError ? error : new ModuleLoadError(routes.fileOf(loader!), error));
    }
  };
  await Promise.all([settle(match?.route.page), ...segments.flatMap((s) => [settle(s.layout), settle(s.loading), settle(s.error)]), settle(notFound)]);

  // A failed loading or error module only takes away its own level's fallback or boundary: said once here.
  for (const s of segments) {
    for (const loader of [s.loading, s.error]) {
      const failure = loader && failed.get(loader);
      if (failure) reportModuleFailure(failure);
    }
  }

  const loadingNodes = new Map<string, ReactNode>();
  await Promise.all(
    segments.map(async (s) => {
      const Loading = loaded(s.loading)?.default as ComponentType | undefined;
      if (!Loading) return;
      try {
        loadingNodes.set(s.dir, await resolveNode(createElement(Loading)));
      } catch (error) {
        console.error(`[desktop] module failed to render: ${routes.fileOf(s.loading!)}`, error);
      }
    }),
  );

  let notFoundNode: ReactNode = notFoundFallback();
  const notFoundFailure = notFound && failed.get(notFound);
  if (notFoundFailure) reportModuleFailure(notFoundFailure);
  else {
    const NotFound = loaded(notFound)?.default as ComponentType | undefined;
    if (NotFound) {
      try {
        notFoundNode = await resolveNode(createElement(NotFound));
      } catch (error) {
        console.error(`[desktop] module failed to render: ${routes.fileOf(notFound!)}`, error);
      }
    }
  }
  return { location, match, loadingNodes, notFoundNode, failed, failure: null, dataGeneration, renderGeneration };
}

function reportModuleFailure(failure: ModuleLoadError): void {
  console.error(`[desktop] module failed to load: ${failure.file}`, failure.cause);
}

/** A navigation whose preparation failed: rendered as Failure, so the last resort shows at its address. */
export function failurePrepared(location: Location, error: unknown, dataGeneration: number, renderGeneration: number): Prepared {
  return { location, match: null, loadingNodes: new Map(), notFoundNode: notFoundFallback(), failed: new Map(), failure: { error }, dataGeneration, renderGeneration };
}

/** Prepares a navigation, or a render of its failure: never rejects. */
export function prepareOrFailure(location: Location, dataGeneration: number, renderGeneration: number, routes: RouteTable = APP_ROUTES): Promise<Prepared> {
  return prepare(location, dataGeneration, renderGeneration, routes).catch((error: unknown) => failurePrepared(location, error, dataGeneration, renderGeneration));
}

/**
 * Stands in for a page or a layout whose module failed to load: rendering it throws the failure, so
 * the nearest error boundary catches it as it would a page that throws. Marked as a client component,
 * so the desktop's server rendering (resolve.tsx) leaves it to React.
 */
export function Failure({ error }: { error: unknown }): never {
  throw error;
}
markClient(Failure);

/** The App Router's own last-resort screen, for an error outside every error.tsx (there is no app-wide one). */
export function lastResort(): ReactNode {
  return createElement("main", { role: "alert", className: "grid min-h-screen place-items-center p-8 text-center text-fg" }, "Something went wrong while opening this page.");
}

/** The not-found page when its not-found.tsx failed: the same words, in the last resort's plain frame. */
export function notFoundFallback(): ReactNode {
  return createElement("main", { className: "grid min-h-screen place-items-center p-8 text-center text-fg" }, createElement("h1", { className: "text-lg font-bold" }, "This page does not exist."));
}
