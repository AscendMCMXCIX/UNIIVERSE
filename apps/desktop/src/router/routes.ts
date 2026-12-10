/*
  The desktop's route table, read from the web app's own src/app folder with the App Router's rules:
    - a folder is a URL segment; "(group)" folders add none; "[name]" is a parameter;
    - page.tsx answers the address; layout.tsx, loading.tsx, error.tsx and not-found.tsx apply to their
      folder and everything below it;
    - api/ holds route handlers, which are server endpoints, not pages.
  Every module loads on demand, so opening one page loads only its own code.
*/

export type Loader = () => Promise<Record<string, unknown>>;

const APP_PREFIX = "../../../../src/app";

const pages = import.meta.glob<Record<string, unknown>>(["../../../../src/app/**/page.tsx", "!../../../../src/app/api/**"]);
const layouts = import.meta.glob<Record<string, unknown>>(["../../../../src/app/**/layout.tsx", "!../../../../src/app/layout.tsx"]);
const loadings = import.meta.glob<Record<string, unknown>>("../../../../src/app/**/loading.tsx");
const errors = import.meta.glob<Record<string, unknown>>("../../../../src/app/**/error.tsx");
const notFounds = import.meta.glob<Record<string, unknown>>("../../../../src/app/**/not-found.tsx");

/** One folder level of a route, from src/app down to the page's own folder. */
export interface SegmentFiles {
  /** Folder path below src/app ("" for src/app itself), e.g. "(app)/players/[id]". */
  dir: string;
  /** The URL part this level contributes, with parameters filled in later ("" for groups and the root). */
  urlPart: string;
  layout?: Loader;
  loading?: Loader;
  error?: Loader;
  notFound?: Loader;
}

export interface Route {
  /** Folder path of the page below src/app. */
  dir: string;
  /** URL pattern parts: literal, or { param } for a [name] folder, or { catchAll } for [...name]. */
  pattern: Array<string | { param: string } | { catchAll: string; optional: boolean }>;
  page: Loader;
  segments: SegmentFiles[];
}

function dirOf(path: string, file: string): string {
  return path.slice(APP_PREFIX.length + 1, -(file.length + 1)).replace(/^\/|\/$/g, "");
}

function index(modules: Record<string, Loader>, file: string): Map<string, Loader> {
  const map = new Map<string, Loader>();
  for (const [path, load] of Object.entries(modules)) map.set(path === `${APP_PREFIX}/${file}` ? "" : dirOf(path, file), load);
  return map;
}

/** Each module's file below src/app, e.g. "(app)/team/page.tsx": what a log line names, never the address. */
const fileByLoader = new Map<Loader, string>();
for (const modules of [pages, layouts, loadings, errors, notFounds]) for (const [path, load] of Object.entries(modules)) fileByLoader.set(load, path.slice(APP_PREFIX.length + 1));

/** A module's file below src/app, from its loader. */
export function moduleFile(loader: Loader): string {
  return fileByLoader.get(loader) ?? "(a module outside src/app)";
}

const layoutByDir = index(layouts, "layout.tsx");
const loadingByDir = index(loadings, "loading.tsx");
const errorByDir = index(errors, "error.tsx");
const notFoundByDir = index(notFounds, "not-found.tsx");

function isGroup(part: string): boolean {
  return part.startsWith("(") && part.endsWith(")");
}

function buildRoute(path: string, page: Loader): Route {
  const dir = path === `${APP_PREFIX}/page.tsx` ? "" : dirOf(path, "page.tsx");
  const parts = dir ? dir.split("/") : [];
  const pattern: Route["pattern"] = [];
  const segments: SegmentFiles[] = [{ dir: "", urlPart: "", layout: undefined, loading: loadingByDir.get(""), error: errorByDir.get(""), notFound: notFoundByDir.get("") }];
  parts.forEach((part, i) => {
    const sub = parts.slice(0, i + 1).join("/");
    let urlPart = "";
    if (!isGroup(part)) {
      const optionalCatchAll = /^\[\[\.\.\.(.+)\]\]$/.exec(part);
      const catchAll = /^\[\.\.\.(.+)\]$/.exec(part);
      const param = /^\[(.+)\]$/.exec(part);
      if (optionalCatchAll) pattern.push({ catchAll: optionalCatchAll[1]!, optional: true });
      else if (catchAll) pattern.push({ catchAll: catchAll[1]!, optional: false });
      else if (param) pattern.push({ param: param[1]! });
      else pattern.push(part);
      urlPart = part;
    }
    segments.push({ dir: sub, urlPart, layout: layoutByDir.get(sub), loading: loadingByDir.get(sub), error: errorByDir.get(sub), notFound: notFoundByDir.get(sub) });
  });
  return { dir, pattern, page, segments };
}

export const ROUTES: Route[] = Object.entries(pages)
  .map(([path, load]) => buildRoute(path, load))
  // Literal segments before parameters, as the App Router prefers them.
  .sort((a, b) => specificity(b) - specificity(a));

function specificity(route: Route): number {
  return route.pattern.reduce<number>((score, part, i) => score + (typeof part === "string" ? 3 : "param" in part ? 2 : 1) * 10 ** Math.max(0, 6 - i), 0);
}

export interface Match {
  route: Route;
  params: Record<string, string | string[]>;
}

export function matchRoute(pathname: string): Match | null {
  const parts = pathname.split("/").filter(Boolean).map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return p;
    }
  });
  for (const route of ROUTES) {
    const params: Record<string, string | string[]> = {};
    let ok = true;
    let i = 0;
    for (const part of route.pattern) {
      if (typeof part === "string") {
        if (parts[i] !== part) {
          ok = false;
          break;
        }
        i++;
      } else if ("param" in part) {
        if (parts[i] === undefined) {
          ok = false;
          break;
        }
        params[part.param] = parts[i]!;
        i++;
      } else {
        const rest = parts.slice(i);
        if (rest.length === 0 && !part.optional) {
          ok = false;
          break;
        }
        if (rest.length > 0) params[part.catchAll] = rest;
        i = parts.length;
      }
    }
    if (ok && i === parts.length) return { route, params };
  }
  return null;
}

/** The params a layout at segment depth `depth` sees: those of its own folder and above. */
export function paramsAtDepth(match: Match, depth: number): Record<string, string | string[]> {
  const names = new Set<string>();
  for (const segment of match.route.segments.slice(0, depth + 1)) {
    const m = /^\[{1,2}(?:\.\.\.)?([^\]]+)\]{1,2}$/.exec(segment.urlPart);
    if (m) names.add(m[1]!);
  }
  return Object.fromEntries(Object.entries(match.params).filter(([k]) => names.has(k)));
}

/** The not-found page nearest to a folder (src/app/not-found.tsx at the latest). */
export function notFoundFor(segments: SegmentFiles[]): Loader | undefined {
  for (let i = segments.length - 1; i >= 0; i--) if (segments[i]!.notFound) return segments[i]!.notFound;
  return notFoundByDir.get("");
}
