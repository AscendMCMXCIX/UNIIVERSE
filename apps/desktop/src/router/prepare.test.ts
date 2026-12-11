import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isClientComponent } from "../platform/client-marker";
import { APP_ROUTES, Failure, ModuleLoadError, lastResort, load, loaded, notFoundFallback, prepare, prepareOrFailure, type RouteTable } from "./prepare";
import type { Loader, Match, SegmentFiles } from "./routes";

/*
  The router's preparation of a render (prepare.ts), on a route table given here: a module that fails
  to load never fails the preparation and is never kept, a failed loading, error or not-found module
  only takes its own part away, and each is said once by its file, never by the address. Where a
  failed page or layout lands in the render is app.test.ts's, and on screen the browser tests'
  (e2e/router-errors.spec.ts).
*/

const location = { pathname: "/x", search: "" };

/** A module that loads, as a vi.fn loader: every test makes its own, as the module cache keeps them. */
function module(exports: Record<string, unknown> = { default: () => null }): Loader & ReturnType<typeof vi.fn> {
  return vi.fn(async () => exports) as never;
}

/** A module whose import fails with `cause`, the first `times` times (always, by default). */
function failing(cause: unknown, times = Infinity, exports: Record<string, unknown> = { default: () => null }): Loader & ReturnType<typeof vi.fn> {
  let calls = 0;
  return vi.fn(async () => {
    calls += 1;
    if (calls <= times) throw cause;
    return exports;
  }) as never;
}

interface Files {
  page: Loader;
  segments: SegmentFiles[];
  notFound?: Loader;
}

/** A table with one route at /x, its modules named as the app's files would be. */
function table({ page, segments, notFound }: Files): RouteTable {
  const files = new Map<Loader, string>([[page, "(app)/x/page.tsx"]]);
  for (const s of segments) {
    for (const [kind, loader] of [["layout", s.layout], ["loading", s.loading], ["error", s.error]] as const) if (loader) files.set(loader, `${s.dir ? `${s.dir}/` : ""}${kind}.tsx`);
  }
  if (notFound) files.set(notFound, "not-found.tsx");
  const match: Match = { route: { dir: "(app)/x", pattern: ["x"], page, segments }, params: {} } as Match;
  return {
    match: (pathname) => (pathname === "/x" ? match : null),
    notFoundFor: () => notFound,
    fileOf: (loader) => files.get(loader) ?? "(unknown)",
  };
}

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement(node)) return textOf((node.props as { children?: ReactNode }).children);
  return "";
}

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => logged.mockRestore());

describe("a module that fails to load", () => {
  it("never fails the preparation: the page's and the layout's failures are recorded, with their file and cause", async () => {
    const pageError = new TypeError("Failed to fetch dynamically imported module: /assets/pages-1.js");
    const layoutError = new TypeError("Failed to fetch dynamically imported module: /assets/pages-2.js");
    const files = {
      page: failing(pageError),
      segments: [
        { dir: "", urlPart: "", loading: module({ default: () => "Loading the app" }) },
        { dir: "(app)", urlPart: "", layout: failing(layoutError), error: module() },
        { dir: "(app)/x", urlPart: "x" },
      ],
      notFound: module(),
    };
    const prepared = await prepare(location, 3, 7, table(files));

    expect(prepared.failure).toBeNull();
    expect(prepared.location).toBe(location);
    expect([prepared.dataGeneration, prepared.renderGeneration]).toEqual([3, 7]);
    expect([...prepared.failed.keys()]).toEqual([files.page, files.segments[1]!.layout]);
    const page = prepared.failed.get(files.page)!;
    expect(page).toBeInstanceOf(ModuleLoadError);
    expect(page).toMatchObject({ name: "ModuleLoadError", file: "(app)/x/page.tsx", message: "A module failed to load: (app)/x/page.tsx", cause: pageError });
    expect(prepared.failed.get(files.segments[1]!.layout!)).toMatchObject({ file: "(app)/layout.tsx", cause: layoutError });
    // Everything else loaded, and was rendered ahead where it renders ahead.
    expect(loaded(files.segments[1]!.error)).toBeDefined();
    expect(prepared.loadingNodes.get("")).toBe("Loading the app");
    // A page or a layout is said by the boundary that catches its Failure (reportCaught), not here.
    expect(logged).not.toHaveBeenCalled();
  });

  it("drops a loading module's fallback, and an error module's boundary, saying each once by its file", async () => {
    const loadingError = new TypeError("Failed to fetch dynamically imported module: /assets/a.js");
    const errorError = new TypeError("Failed to fetch dynamically imported module: /assets/b.js");
    const files = {
      page: module(),
      segments: [
        { dir: "", urlPart: "" },
        { dir: "(app)", urlPart: "", layout: module(), loading: failing(loadingError), error: failing(errorError) },
      ],
    };
    const prepared = await prepare(location, 0, 1, table(files));

    expect(prepared.failure).toBeNull();
    expect(prepared.loadingNodes.has("(app)")).toBe(false);
    expect(loaded(files.segments[1]!.error)).toBeUndefined();
    expect([...prepared.failed.values()].map((f) => f.file)).toEqual(["(app)/loading.tsx", "(app)/error.tsx"]);
    expect(logged.mock.calls).toEqual([
      ["[desktop] module failed to load: (app)/loading.tsx", loadingError],
      ["[desktop] module failed to load: (app)/error.tsx", errorError],
    ]);
  });

  it("gives the built-in not-found page in place of a not-found module that failed, said once", async () => {
    const cause = new TypeError("Failed to fetch dynamically imported module: /assets/c.js");
    const files = { page: module(), segments: [{ dir: "", urlPart: "" }], notFound: failing(cause) };
    const prepared = await prepare({ pathname: "/nowhere", search: "" }, 0, 1, table(files));

    expect(prepared.match).toBeNull();
    expect(textOf(prepared.notFoundNode)).toBe("This page does not exist.");
    expect(prepared.notFoundNode).toEqual(notFoundFallback());
    expect(logged.mock.calls).toEqual([["[desktop] module failed to load: not-found.tsx", cause]]);
  });

  it("is never kept: the next preparation imports it again, and a module that loaded is not imported again", async () => {
    const files = { page: failing(new TypeError("offline"), 1), segments: [{ dir: "", urlPart: "", loading: module() }] };
    const routes = table(files);

    const first = await prepare(location, 0, 1, routes);
    expect(first.failed.has(files.page)).toBe(true);
    expect(loaded(files.page)).toBeUndefined();

    const second = await prepare(location, 0, 2, routes);
    expect(second.failed.size).toBe(0);
    expect(loaded(files.page)).toBeDefined();
    expect(files.page).toHaveBeenCalledTimes(2);

    await prepare(location, 0, 3, routes);
    expect(files.page).toHaveBeenCalledTimes(2);
    expect(files.segments[0]!.loading).toHaveBeenCalledTimes(1);
  });

  it("is reported by load as ModuleLoadError, every time, until an import succeeds", async () => {
    const cause = new TypeError("offline");
    const loader = failing(cause, 2, { default: "the module" });
    const fileOf = () => "(app)/y/page.tsx";
    for (let i = 0; i < 2; i++) await expect(load(loader, fileOf)).rejects.toMatchObject({ name: "ModuleLoadError", file: "(app)/y/page.tsx", cause });
    expect(await load(loader, fileOf)).toEqual({ default: "the module" });
    expect(await load(loader, fileOf)).toEqual({ default: "the module" });
    expect(loader).toHaveBeenCalledTimes(3);
    expect(await load(undefined)).toBeUndefined();
  });
});

describe("a module that loads but throws while rendered ahead", () => {
  it("drops a loading module's fallback, said once", async () => {
    const thrown = new Error("the loading page threw");
    const files = {
      page: module(),
      segments: [
        { dir: "", urlPart: "", loading: module({ default: () => "Loading the app" }) },
        {
          dir: "(app)",
          urlPart: "",
          loading: module({
            default: () => {
              throw thrown;
            },
          }),
        },
      ],
    };
    const prepared = await prepare(location, 0, 1, table(files));
    expect(prepared.failed.size).toBe(0);
    expect([...prepared.loadingNodes.entries()]).toEqual([["", "Loading the app"]]);
    expect(logged.mock.calls).toEqual([["[desktop] module failed to render: (app)/loading.tsx", thrown]]);
  });

  it("gives the built-in not-found page in place of a not-found module that throws, said once", async () => {
    const thrown = new Error("the not-found page threw");
    const files = {
      page: module(),
      segments: [{ dir: "", urlPart: "" }],
      notFound: module({
        default: () => {
          throw thrown;
        },
      }),
    };
    const prepared = await prepare({ pathname: "/nowhere", search: "" }, 0, 1, table(files));
    expect(prepared.notFoundNode).toEqual(notFoundFallback());
    expect(logged.mock.calls).toEqual([["[desktop] module failed to render: not-found.tsx", thrown]]);
  });

  it("renders a loading and a not-found module that work, ahead of the page", async () => {
    const files = {
      page: module(),
      segments: [{ dir: "", urlPart: "", loading: module({ default: () => "Loading the app" }) }],
      notFound: module({ default: () => createElement("h1", null, "Gone") }),
    };
    const prepared = await prepare(location, 0, 1, table(files));
    expect(prepared.loadingNodes.get("")).toBe("Loading the app");
    expect(textOf(prepared.notFoundNode)).toBe("Gone");
    expect(logged).not.toHaveBeenCalled();
  });
});

describe("a preparation that fails as a whole", () => {
  it("becomes a render of its failure at the new address, with the navigation's generations", async () => {
    const thrown = new Error("the route table broke");
    const routes: RouteTable = {
      match: () => {
        throw thrown;
      },
      notFoundFor: () => undefined,
      fileOf: () => "(unknown)",
    };
    await expect(prepare(location, 2, 5, routes)).rejects.toBe(thrown);
    const prepared = await prepareOrFailure(location, 2, 5, routes);
    expect(prepared).toMatchObject({ location, match: null, failure: { error: thrown }, dataGeneration: 2, renderGeneration: 5 });
    expect(prepared.failed.size).toBe(0);
    expect(prepared.notFoundNode).toEqual(notFoundFallback());
  });

  it("resolves as prepare does when nothing fails", async () => {
    const files = { page: module(), segments: [{ dir: "", urlPart: "" }] };
    const prepared = await prepareOrFailure(location, 0, 1, table(files));
    expect(prepared.failure).toBeNull();
    expect(prepared.match?.route.page).toBe(files.page);
  });
});

describe("what a failure renders as", () => {
  it("Failure throws its error when rendered, and is left to React by the desktop's server rendering", () => {
    const error = new ModuleLoadError("(app)/x/page.tsx", new TypeError("offline"));
    expect(() => Failure({ error })).toThrow(error);
    expect(isClientComponent(Failure)).toBe(true);
  });

  it("the last resort is the App Router's own screen, an alert with its words", () => {
    const node = lastResort() as ReactElement<{ role?: string }>;
    expect(node.type).toBe("main");
    expect(node.props.role).toBe("alert");
    expect(textOf(node)).toBe("Something went wrong while opening this page.");
  });

  it("the built-in not-found page is a heading, not an alert", () => {
    const node = notFoundFallback() as ReactElement<{ role?: string }>;
    expect(node.props.role).toBeUndefined();
    expect(textOf(node)).toBe("This page does not exist.");
  });
});

describe("the app's own route table", () => {
  it("names each module by its file below src/app, never by the address", () => {
    const team = APP_ROUTES.match("/team")!;
    expect(APP_ROUTES.fileOf(team.route.page)).toBe("(app)/team/page.tsx");
    const player = APP_ROUTES.match("/players/00000000-0000-4000-8000-000000000000")!;
    expect(APP_ROUTES.fileOf(player.route.page)).toBe("(app)/players/[id]/page.tsx");
    expect(APP_ROUTES.fileOf(APP_ROUTES.notFoundFor([])!)).toBe("not-found.tsx");
    expect(APP_ROUTES.fileOf(async () => ({}))).toBe("(a module outside src/app)");
  });
});
