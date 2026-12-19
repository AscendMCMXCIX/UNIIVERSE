import { Fragment, Suspense, createElement, isValidElement, type ComponentType, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isClientComponent } from "../platform/client-marker";
import { SegmentErrorBoundary } from "./boundaries";
import { Failure, failurePrepared, prepare, type RouteTable } from "./prepare";
import { ServerNode } from "./resolve";
import type { Loader, Match, SegmentFiles } from "./routes";

/*
  The router's renders (app.tsx), on modules that fail to load:
    - the tree of one render (buildTree): a failed page's Failure takes the page's place, inside the
      error page nearest above it; a failed layout's takes the layout's place, for the error page of
      the level above, never its own level's; a level with no layout file is not a failure; a failed
      loading or error module takes away only its own level's fallback or error page; and a failed
      layout's Failure is never kept, so the layout renders once its file loads. The browser tests
      show these on the desktop's real chunks, where only some of them can happen
      (e2e/router-errors.spec.ts); these hold every case, without a browser.
    - the first page, for the start (prepareInitial): nothing about the page fails the start. A
      module that fails to load is prepared as its failure, to show in place; a preparation that
      throws becomes a render of its failure. "UNIIVERSE could not start" stays for the start's own
      failures (src/platform/start.ts).
    - the error pages' reset key: new for every render the router makes, so that render clears an
      error page an earlier one showed, as an error page's Try again (a refresh) needs. The browser
      test holds the page Try again then shows (e2e/router-errors.spec.ts).
*/

const { routes } = vi.hoisted(() => ({ routes: { match: null as null | ((pathname: string) => unknown) } }));

vi.mock("./routes", async (importOriginal) => {
  const real = await importOriginal<typeof import("./routes")>();
  // While a test gives its own match, the route has no not-found module either.
  return {
    ...real,
    matchRoute: (pathname: string) => (routes.match ? routes.match(pathname) : real.matchRoute(pathname)),
    notFoundFor: (segments: Parameters<typeof real.notFoundFor>[0]) => (routes.match ? undefined : real.notFoundFor(segments)),
  };
});

const { prepareInitial, buildTree, Slot } = await import("./app");
const { setDesktopSession } = await import("../platform/session-state");
const { PATTERN_KEY, routePatternInMemory, setFolderMode } = await import("../platform/web-folder");
const { websiteAddress } = await import("../platform/website-address");

/** A live session: the gate opens every page for it (session-gate.ts). */
const LIVE = { userId: "8d7c6b5a-4e3f-4a2b-9c1d-0e9f8a7b6c5d", role: "player", label: "A", playerId: null, username: null, hasPassword: true, mustChangePassword: false, setupComplete: true } as const;

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.stubGlobal("window", { location: { pathname: "/players", search: "?tab=roles" } });
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  routes.match = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A module that loads. Every test makes its own: the module cache keeps them. */
function module(exports: Record<string, unknown>): Loader {
  return vi.fn(async () => exports);
}

/** A module whose import fails with `cause`, the first `times` times (always, by default). */
function failing(cause: unknown, times = Infinity, exports: Record<string, unknown> = {}): Loader {
  let calls = 0;
  return vi.fn(async () => {
    calls += 1;
    if (calls <= times) throw cause;
    return exports;
  });
}

/** A layout that names itself, around its children. */
const layout = (name: string) => ({ default: ({ children }: { children?: ReactNode }) => createElement("div", { "data-name": name }, children) });
const RootLayout = layout("root layout").default;
const page = { default: () => createElement("main", { "data-name": "page" }, "x") };
const offline = () => new TypeError("Failed to fetch dynamically imported module");
function GroupError() {
  return null;
}
function RootError() {
  return null;
}

/** A table with one route, at /x, its modules named as the app's files would be. */
function table(pageLoader: Loader, segments: SegmentFiles[], notFound?: Loader): RouteTable {
  const files = new Map<Loader, string>([[pageLoader, `${segments.at(-1)!.dir}/page.tsx`]]);
  for (const s of segments) for (const [kind, loader] of [["layout", s.layout], ["loading", s.loading], ["error", s.error]] as const) if (loader) files.set(loader, `${s.dir ? `${s.dir}/` : ""}${kind}.tsx`);
  if (notFound) files.set(notFound, "not-found.tsx");
  const match = { route: { dir: segments.at(-1)!.dir, pattern: ["x"], page: pageLoader, segments }, params: {} } as Match;
  return { match: (pathname) => (pathname === "/x" ? match : null), notFoundFor: () => notFound, fileOf: (loader) => files.get(loader) ?? "(unknown)" };
}

/**
 * What a render shows, as text, the way React places it: each Slot followed to what it shows, each
 * server render awaited, each error page by its component's name, each loading fallback's Suspense,
 * and each Failure by the file that failed. Client parts with nothing to show (the commit probe) are
 * left out.
 */
async function shown(node: ReactNode, slots: ReactNode[]): Promise<string> {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return (await Promise.all(node.map((n: ReactNode) => shown(n, slots)))).filter(Boolean).join(" ");
  if (!isValidElement(node)) return "";
  const { type } = node;
  const props = node.props as { children?: ReactNode; [key: string]: unknown };
  const inner = () => shown(props.children, slots);
  if (type === Fragment) return inner();
  if (type === Slot) return shown(slots[props.depth as number], slots);
  if (type === ServerNode) return shown(await (props.promise as Promise<ReactNode>), slots);
  if (type === Failure) return `Failure(${(props.error as { file?: string }).file ?? String(props.error)})`;
  if (type === SegmentErrorBoundary) return `error page ${(props.fallback as ComponentType).name}(${await inner()})`;
  if (type === Suspense) return `loading(${await inner()})`;
  if (typeof type === "string") return `${(props["data-name"] as string | undefined) ?? type}(${await inner()})`;
  if (typeof type === "function" && !isClientComponent(type)) return shown((type as (p: unknown) => ReactNode)(props), slots);
  return "";
}

async function render(routeTable: RouteTable, pathname = "/x"): Promise<string> {
  const prepared = await prepare({ pathname, search: "" }, 0, 1, routeTable);
  const { root, slots } = buildTree(prepared, RootLayout);
  return shown(root, slots);
}

describe("a render with a module that failed to load", () => {
  it("puts a failed page's Failure in the page's place, inside its layouts and the error page nearest above it", async () => {
    const segments = [
      { dir: "", urlPart: "", error: module({ default: RootError }) },
      { dir: "(t1)", urlPart: "", layout: module(layout("group layout")), error: module({ default: GroupError }) },
      { dir: "(t1)/x", urlPart: "x" },
    ];
    expect(await render(table(failing(offline()), segments))).toBe("root layout(error page RootError(group layout(error page GroupError(Failure((t1)/x/page.tsx)))))");
    // Said once, by the boundary that catches it (reportCaught), not while preparing.
    expect(logged).not.toHaveBeenCalled();
  });

  it("puts a failed layout's Failure in the layout's place, for the level above's error page, and never keeps it", async () => {
    const segments = [
      { dir: "", urlPart: "", error: module({ default: RootError }) },
      // Its import fails once, then works.
      { dir: "(t2)", urlPart: "", layout: failing(offline(), 1, layout("group layout")), error: module({ default: GroupError }) },
      { dir: "(t2)/x", urlPart: "x" },
    ];
    const routeTable = table(module(page), segments);
    // Not its own level's error page, which sits inside the layout, as in Next.
    expect(await render(routeTable)).toBe("root layout(error page RootError(Failure((t2)/layout.tsx)))");
    // The next render of the same route, in the same data generation, has the layout itself.
    expect(await render(routeTable)).toBe("root layout(error page RootError(group layout(error page GroupError(page(x)))))");
    expect(logged).not.toHaveBeenCalled();
  });

  it("is told from a level with no layout file, which shows what is below it as it is", async () => {
    const segments = [{ dir: "", urlPart: "" }, { dir: "(t3)", urlPart: "", error: module({ default: GroupError }) }, { dir: "(t3)/x", urlPart: "x" }];
    expect(await render(table(module(page), segments))).toBe("root layout(error page GroupError(page(x)))");
    expect(await render(table(failing(offline()), segments))).toBe("root layout(error page GroupError(Failure((t3)/x/page.tsx)))");
  });

  it("takes away only a failed loading module's fallback and a failed error module's error page: the next error page up catches", async () => {
    const segments = [
      { dir: "", urlPart: "", error: module({ default: RootError }) },
      { dir: "(t4)", urlPart: "", layout: module(layout("group layout")), loading: failing(offline()), error: failing(offline()) },
      { dir: "(t4)/x", urlPart: "x", loading: module({ default: () => "Loading" }) },
    ];
    expect(await render(table(failing(offline()), segments))).toBe("root layout(error page RootError(group layout(loading(Failure((t4)/x/page.tsx)))))");
    expect(logged.mock.calls.map((call: unknown[]) => call[0])).toEqual(["[desktop] module failed to load: (t4)/loading.tsx", "[desktop] module failed to load: (t4)/error.tsx"]);
  });

  it("shows the built-in not-found page, inside the root layout, when the not-found module failed", async () => {
    const segments = [{ dir: "", urlPart: "" }, { dir: "(t5)/x", urlPart: "x" }];
    expect(await render(table(module(page), segments, failing(offline())), "/elsewhere")).toBe("root layout(main(h1(This page does not exist.)))");
  });

  it("renders a navigation that failed as a whole as Failure alone, for the last resort", async () => {
    const { root, slots } = buildTree(failurePrepared({ pathname: "/x", search: "" }, new Error("the route table broke"), 0, 1), RootLayout);
    expect(slots).toEqual([]);
    expect(await shown(root, slots)).toBe("Failure(Error: the route table broke)");
  });
});

/** The reset keys of a render's error pages, outermost first: each sits directly in its level's slot. */
function resetKeys({ slots }: { slots: ReactNode[] }): string[] {
  return slots.flatMap((slot) => {
    const content = isValidElement(slot) ? (slot.props as { children?: ReactNode }).children : null;
    return isValidElement(content) && content.type === SegmentErrorBoundary ? [(content.props as { resetKey: string }).resetKey] : [];
  });
}

describe("the error pages' reset key", () => {
  it("is new for every render the router makes, so the next render clears an error page: a refresh (Try again), a navigation to the same address or another query", async () => {
    const segments = [
      { dir: "", urlPart: "", error: module({ default: RootError }) },
      { dir: "(t6)", urlPart: "", layout: module(layout("group layout")), error: module({ default: GroupError }) },
      { dir: "(t6)/x", urlPart: "x" },
    ];
    const routeTable = table(module(page), segments);
    const keysOf = async (dataGeneration: number, renderGeneration: number, search = "") => {
      const prepared = await prepare({ pathname: "/x", search }, dataGeneration, renderGeneration, routeTable);
      const keys = resetKeys(buildTree(prepared, RootLayout));
      // One render keeps its keys: built again from the same preparation (as React retries a render
      // that suspended), the same.
      expect(resetKeys(buildTree(prepared, RootLayout))).toEqual(keys);
      return keys;
    };
    const before = await keysOf(4, 7);
    expect(before, "both levels' error pages").toHaveLength(2);
    const expectNew = (keys: string[], what: string) => {
      expect(keys, what).toHaveLength(2);
      for (const key of keys) expect(before, what).not.toContain(key);
    };
    // router.refresh(): a new data generation and a new render generation, at the same address.
    expectNew(await keysOf(5, 8), "a refresh, which Try again asks for");
    // router.push() or replace() to the address shown, or Back and Forward over a fragment.
    expectNew(await keysOf(4, 8), "a navigation to the same address");
    expectNew(await keysOf(4, 8, "tab=roles"), "a navigation to another query");
  });
});

describe("the first page", () => {
  beforeEach(() => setDesktopSession(LIVE));
  afterEach(() => setDesktopSession(null));

  it("is prepared with its failure when its module fails to load, rather than failing the start", async () => {
    const cause = new TypeError("Failed to fetch dynamically imported module: /assets/pages-1.js");
    const page: Loader = () => Promise.reject(cause);
    routes.match = () => ({ route: { dir: "(app)/players", pattern: ["players"], page, segments: [{ dir: "", urlPart: "" }] }, params: {} }) as Match;
    const initial = await prepareInitial();
    expect(initial.location).toEqual({ pathname: "/players", search: "tab=roles" });
    expect(initial.failure).toBeNull();
    expect(initial.failed.get(page)).toMatchObject({ name: "ModuleLoadError", cause });
    expect([initial.dataGeneration, initial.renderGeneration]).toEqual([0, 0]);
  });

  it("is a render of its failure when the preparation itself throws", async () => {
    const thrown = new Error("the route table broke");
    routes.match = () => {
      throw thrown;
    };
    const initial = await prepareInitial();
    expect(initial).toMatchObject({ location: { pathname: "/players", search: "tab=roles" }, match: null, failure: { error: thrown } });
  });
});

describe("the first page, through the gate (8s)", () => {
  /** A window whose address the router's replaceState changes, with window.open recorded. */
  function windowAt(pathname: string, search = "") {
    const location = { pathname, search };
    const opened: unknown[][] = [];
    const replaced: string[] = [];
    vi.stubGlobal("window", {
      location,
      history: {
        replaceState: (_state: unknown, _title: string, href: string) => {
          replaced.push(href);
          const url = new URL(href, "https://tauri.localhost");
          location.pathname = url.pathname;
          location.search = url.search;
        },
      },
      open: (...args: unknown[]) => void opened.push(args),
    });
    return { opened, replaced };
  }
  const page: Loader = async () => ({ default: () => null });
  beforeEach(() => {
    routes.match = (pathname: string) => ({ route: { dir: pathname === "/login" ? "login" : "(app)/players/[id]", pattern: pathname === "/login" ? ["login"] : ["players", { param: "id" }], page, segments: [{ dir: "", urlPart: "" }] }, params: {} }) as Match;
  });
  afterEach(() => setDesktopSession(null));

  it("signed out: a member's page asks for the sign-in, with the page and its query to return to", async () => {
    setDesktopSession(null);
    const { replaced, opened } = windowAt("/players/42", "?tab=roles");
    const initial = await prepareInitial();
    expect(replaced).toEqual(["/login?next=%2Fplayers%2F42%3Ftab%3Droles"]);
    expect(initial.location).toEqual({ pathname: "/login", search: "next=%2Fplayers%2F42%3Ftab%3Droles" });
    expect(opened).toEqual([]);
  });

  it("signed out: the start page asks for the sign-in alone, and the website's own pages open on the website, the sign-in here", async () => {
    setDesktopSession(null);
    const start = windowAt("/");
    expect((await prepareInitial()).location).toEqual({ pathname: "/login", search: "" });
    expect(start.replaced).toEqual(["/login"]);
    const website = windowAt("/public/leaderboards", "?x=1");
    expect((await prepareInitial()).location).toEqual({ pathname: "/login", search: "" });
    expect(website.opened).toEqual([[`${websiteAddress()}/public/leaderboards?x=1`, "_blank", "noopener,noreferrer"]]);
  });

  it("opens where accountEnded's Continue asks: the sign-in", async () => {
    setDesktopSession(null);
    const { replaced } = windowAt("/players/42");
    expect((await prepareInitial({ at: "/login" })).location).toEqual({ pathname: "/login", search: "" });
    expect(replaced).toEqual(["/login"]);
  });

  /** The web folder's local storage, as a map, for the folder's writes. */
  function folderStorage() {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value), removeItem: (key: string) => void stored.delete(key) });
    return stored;
  }

  it("live: the page asked for, and its pattern kept, never its id or query: in memory, in Memory", async () => {
    const stored = folderStorage();
    setDesktopSession(LIVE);
    setFolderMode("memory");
    const { replaced } = windowAt("/players/42", "?tab=roles");
    expect((await prepareInitial()).location).toEqual({ pathname: "/players/42", search: "tab=roles" });
    expect(replaced).toEqual([]);
    expect(routePatternInMemory()).toBe("/players/[id]");
    expect(stored).toEqual(new Map());
  });

  it("live, in a Disk start: the pattern of the page the start opened, in the web folder, and nothing of its id or query", async () => {
    const stored = folderStorage();
    setDesktopSession(LIVE);
    setFolderMode("disk");
    windowAt("/players/42", "?tab=roles");
    await prepareInitial();
    expect(stored).toEqual(new Map([[PATTERN_KEY, "/players/[id]"]]));
    setFolderMode("memory");
  });
});

