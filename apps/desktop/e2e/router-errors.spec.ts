import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { start } from "./helpers";

/*
  The router's failure paths (src/router/prepare.ts, app.tsx and boundaries.tsx), on modules that
  fail to load: the desktop's files are its own, so a failed import is a damaged install or a defect.
    - The failure shows where the App Router would show a page's error, at the new address: the
      nearest error page above what failed, or the last resort. The address and the screen agree, and
      nothing goes unhandled.
    - A failure is never kept: once the file can be read, the next navigation imports it again.
    - The first page's failure shows in place: it never stops the start.
    - What React caught is said once (reportCaught), the router's signals not at all.
    - An error page's Try again renders the page at the first click once the cause has gone, and so
      does the next navigation, to the same address too: the render that failed is never rendered
      again, so nothing more is logged. In today's chunks no page's module can fail below an error
      page that still loads (below), so this is held on a page whose first database read fails once.

  Which page fails is read from the build, not assumed (K26): its chunks are grouped
  (build/chunks.ts), so a page whose code /team already loaded could not fail. The test takes the first
  page, from a list the demo member can open in place, whose chunk /team did not load, and fails if
  there is none. The first page's test takes the first whose chunk the start itself never loads
  (scriptsOf's start), and fails if there is none: were the start to need the refused chunk, the
  start would fail, not the page. The start loads more than its entry's static imports: the test
  flavor's start inputs import the session's modules with import() (src/testing/start-inputs.ts).
  Which modules share a chunk depends on the checkout, since the groups' 1 MiB boundaries follow
  the modules' order, which follows the packages' real paths: on GitHub's runners those modules
  shared a chunk with the member's pages (Desktop run 48700089912), in a checkout whose
  node_modules is a link they did not. What the screen must show then follows from the build
  report: which of the route's files fail, and whether an error page above them still loads. In
  today's chunks an error page shares its chunk with every page below it, so the screen is the last
  resort; where a failure lands under an error page that loads is held without a browser
  (src/router/app.test.ts).
*/

const here = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(here, "../../../src/app");
/** The test flavor's build report: its entries, each chunk's modules, and what each module imports, statically and with import(). */
const REPORT = path.resolve(here, "../build-report/desktop-test.json");

/** Pages the demo member opens in place, in the order they are tried. */
const CANDIDATES = ["/players", "/leaderboards", "/matches", "/lookup", "/overview", "/resources", "/settings", "/privacy", "/public", "/public/leaderboards"];

const LAST_RESORT = "Something went wrong while opening this page.";
/** What the window says in place of the app when the start fails (src/platform/start.ts, showStartFailure). */
const START_FAILED = "UNIIVERSE could not start";

interface Report {
  entries: string[];
  chunks: Array<{ file: string; isEntry: boolean; modules: string[] }>;
  modules: Record<string, { importedIds?: string[]; dynamicallyImportedIds?: string[] }>;
}

/** src/app's route files, which the router imports on demand (src/router/routes.ts), as the build report names them. */
const ROUTE_FILE = /^src\/app\/(?:.+\/)?(?:page|layout|loading|error|not-found)\.tsx$/;

/** One folder level of a route, as src/router/routes.ts reads them: files named below src/app. */
interface Level {
  dir: string;
  layout?: string;
  loading?: string;
  error?: string;
}

interface Route {
  address: string;
  page: string;
  levels: Level[];
  notFound?: string;
}

/** A file below src/app ("(app)/layout.tsx"), if it exists. Named with "/" on every system. */
function fileIn(dir: string, name: string): string | undefined {
  const file = dir ? `${dir}/${name}` : name;
  return existsSync(path.join(APP, ...file.split("/"))) ? file : undefined;
}

/** The folders below src/app that hold a page, without parameters ("" for src/app itself). */
function pageDirs(parts: string[] = []): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(path.join(APP, ...parts), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if ((parts.length === 0 && entry.name === "api") || entry.name.includes("[")) continue;
    out.push(...pageDirs([...parts, entry.name]));
  }
  if (fileIn(parts.join("/"), "page.tsx")) out.push(parts.join("/"));
  return out;
}

/** The route at a parameter-free address: its page, each level's files, and its not-found page. */
function routeAt(address: string): Route {
  const dirs = pageDirs().filter((dir) => `/${dir.split("/").filter((part) => part && !/^\(.+\)$/.test(part)).join("/")}` === address);
  expect(dirs, `one page answers ${address}`).toHaveLength(1);
  const parts = dirs[0]!.split("/").filter(Boolean);
  const levels: Level[] = [];
  for (let depth = 0; depth <= parts.length; depth++) {
    const dir = parts.slice(0, depth).join("/");
    // The root layout is the desktop's own (src/platform/root-layout.tsx), never a module of src/app.
    levels.push({ dir, layout: depth === 0 ? undefined : fileIn(dir, "layout.tsx"), loading: fileIn(dir, "loading.tsx"), error: fileIn(dir, "error.tsx") });
  }
  let notFound: string | undefined;
  for (let depth = parts.length; depth >= 0 && !notFound; depth--) notFound = fileIn(parts.slice(0, depth).join("/"), "not-found.tsx");
  return { address, page: fileIn(dirs[0]!, "page.tsx")!, levels, notFound };
}

/** The script files of the test build, as the page requests them ("/assets/pages-….js"). */
function scriptsOf(report: Report) {
  const chunkOf = new Map<string, string>();
  for (const chunk of report.chunks) for (const id of chunk.modules) chunkOf.set(id, `/${chunk.file}`);
  // A chunk loads with every chunk it imports statically: those of all its modules' imports.
  const imports = new Map<string, Set<string>>();
  for (const chunk of report.chunks) {
    const out = new Set<string>();
    for (const id of chunk.modules) for (const dep of report.modules[id]?.importedIds ?? []) if (chunkOf.has(dep)) out.add(chunkOf.get(dep)!);
    imports.set(`/${chunk.file}`, out);
  }
  const closure = (from: string[]) => {
    const seen = new Set<string>();
    const queue = [...from];
    while (queue.length) {
      const file = queue.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      queue.push(...(imports.get(file) ?? []));
    }
    return seen;
  };
  const chunk = (file: string) => {
    const found = chunkOf.get(`src/app/${file}`);
    expect(found, `the build report places src/app/${file}`).toBeTruthy();
    return found!;
  };
  return {
    /** The chunk that holds a file of src/app. */
    chunk,
    /** Every script a file of src/app needs before it runs. */
    needs: (file: string) => closure([chunk(file)]),
    /**
     * Every script the start itself loads, whatever its first page: the entry's chunks, and the
     * chunks that hold a module the start runs, with every chunk those import. The start runs the
     * entry's modules, every module they import, statically or with import() (the test flavor's
     * start inputs import the session's modules and the database's preparation that way:
     * src/testing/start-inputs.ts), and so on; all but src/app's route files, which the router
     * imports on demand, and the start only the first page's: the files under test.
     */
    start: () => {
      const modules = new Set<string>();
      const queue = [...report.entries];
      while (queue.length) {
        const id = queue.pop()!;
        if (modules.has(id)) continue;
        modules.add(id);
        const record = report.modules[id];
        queue.push(...(record?.importedIds ?? []), ...(record?.dynamicallyImportedIds ?? []).filter((dep) => !ROUTE_FILE.test(dep)));
      }
      const entries = report.chunks.filter((c) => c.isEntry).map((c) => `/${c.file}`);
      return closure([...entries, ...[...modules].flatMap((id) => (chunkOf.has(id) ? [chunkOf.get(id)!] : []))]);
    },
  };
}

interface Expected {
  /** "page-error": the nearest error page shows (PageError); "last-resort": SignalBoundary's alert. */
  screen: "page-error" | "last-resort";
  /** The console lines, first lines only and normalized (see normalize), in any order. */
  lines: string[];
}

/**
 * What the screen and the console must show when the files that `fails` names cannot load: the
 * outermost of the route's layouts that fails, else its page, throws where it would render; the
 * nearest error page above it that loads catches it, else the last resort. Each failed loading,
 * error or not-found file is said once by prepare.
 */
function expectedFailure(route: Route, fails: (file: string) => boolean): Expected {
  const failedLayout = route.levels.findIndex((level, depth) => depth > 0 && level.layout !== undefined && fails(level.layout));
  const thrownBy = failedLayout === -1 ? route.page : route.levels[failedLayout]!.layout!;
  // A level's error page sits inside its own layout: a failed layout is for the levels above it.
  const above = route.levels.slice(0, failedLayout === -1 ? route.levels.length : failedLayout);
  const caught = above.some((level) => level.error !== undefined && !fails(level.error));
  const lines = [`${caught ? "[desktop] page error:" : "[desktop] unhandled render error:"} A module failed to load: ${thrownBy}`];
  for (const level of route.levels) for (const file of [level.loading, level.error]) if (file && fails(file)) lines.push(`[desktop] module failed to load: ${file}`);
  if (route.notFound && fails(route.notFound)) lines.push(`[desktop] module failed to load: ${route.notFound}`);
  return { screen: caught ? "page-error" : "last-resort", lines: lines.sort() };
}

/** A [desktop] console line, without what follows the part it is checked by (the cause's own text). */
function normalize(line: string): string {
  const boundary = /^(\[desktop\] (?:page error|unhandled render error):).*?(A module failed to load: \S+)/.exec(line);
  if (boundary) return `${boundary[1]} ${boundary[2]}`;
  return /^(\[desktop\] module failed to load: \S+)/.exec(line)?.[1] ?? line;
}

/** The page's console errors and uncaught errors, first lines only, and the documents loaded in the window (a reload among them). */
function watch(page: Page) {
  const seen = { desktop: [] as string[], errors: [] as string[], uncaught: [] as string[], documents: [] as string[] };
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const line = message.text().split("\n")[0]!;
    seen.errors.push(line);
    if (line.startsWith("[desktop]")) seen.desktop.push(line);
  });
  page.on("pageerror", (error) => seen.uncaught.push(error.message.split("\n")[0]!));
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) seen.documents.push(new URL(request.url()).pathname);
  });
  return {
    seen,
    clear() {
      for (const list of Object.values(seen)) list.length = 0;
    },
  };
}

type Hooks = { __desktopRouter: { push(to: string): void }; __desktopNavTimings: Array<{ generation: number; path: string; shownAt?: number }> };

async function push(page: Page, to: string): Promise<number> {
  return page.evaluate((to) => {
    const w = window as unknown as Hooks;
    const before = w.__desktopNavTimings.at(-1)?.generation ?? -1;
    w.__desktopRouter.push(to);
    return before;
  }, to);
}

async function pathname(page: Page): Promise<string> {
  return page.evaluate(() => location.pathname);
}

/** The generation of the router's latest render (a navigation's or a refresh's). */
async function lastGeneration(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as Hooks).__desktopNavTimings.at(-1)?.generation ?? -1);
}

type Refusals = { __desktopDb: { query(...args: unknown[]): Promise<unknown> }; __refuseReads: { next: number; refused: number } };

/**
 * Puts a switch on the app's database reads, through the test flavor's hook (__desktopDb): a read
 * can be refused, as a read that fails for a moment would be, while the page's modules all load.
 */
async function controlReads(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as Refusals;
    const db = w.__desktopDb;
    const query = db.query.bind(db);
    w.__refuseReads = { next: 0, refused: 0 };
    db.query = (...args: unknown[]) => {
      if (w.__refuseReads.next === 0) return query(...args);
      w.__refuseReads.next -= 1;
      w.__refuseReads.refused += 1;
      return Promise.reject(new Error("e2e: this read was refused, once"));
    };
  });
}

/** Opens `to` through the router with the next database read refused, once: the page's first. Returns the generation before. */
async function pushWithItsFirstReadRefused(page: Page, to: string): Promise<number> {
  return page.evaluate((to) => {
    const w = window as unknown as Hooks & Refusals;
    const before = w.__desktopNavTimings.at(-1)?.generation ?? -1;
    w.__refuseReads.next = 1;
    w.__desktopRouter.push(to);
    return before;
  }, to);
}

/** How many reads have been refused, and whether one is still to be. */
async function refusals(page: Page): Promise<{ next: number; refused: number }> {
  return page.evaluate(() => ({ ...(window as unknown as Refusals).__refuseReads }));
}

/** Where a failure shows: the nearest error page (PageError), or SignalBoundary's alert. */
function failureScreen(page: Page, screen: Expected["screen"]): Locator {
  return screen === "page-error" ? page.getByTestId("page-error") : page.getByRole("alert").filter({ hasText: LAST_RESORT });
}

async function expectScreen(page: Page, screen: Expected["screen"], timeout?: number): Promise<void> {
  if (screen === "page-error") await expect(failureScreen(page, screen)).toBeVisible({ timeout });
  else await expect(failureScreen(page, screen)).toHaveText(LAST_RESORT, { timeout });
}

/** The route's page is on screen: a render for its address committed (the router's probe), with no failure shown. */
async function expectRendered(page: Page, route: Route, after: number): Promise<void> {
  await page.waitForFunction(
    ({ address, after }) => (window as unknown as Hooks).__desktopNavTimings.some((t) => t.generation > after && t.path === address && t.shownAt !== undefined),
    { address: route.address, after },
    { timeout: 30_000 },
  );
  expect(await pathname(page)).toBe(route.address);
  await expect(page.getByRole("alert").filter({ hasText: LAST_RESORT })).toHaveCount(0);
  await expect(page.getByTestId("page-error")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
}

test("a page whose module fails to load shows its failure at its address, and loads once its file can be read", async ({ page }) => {
  const log = watch(page);
  const loaded = new Set<string>();
  page.on("response", (response) => {
    const file = new URL(response.url()).pathname;
    if (response.ok() && /^\/assets\/[^/]+\.js$/.test(file)) loaded.add(file);
  });
  await start(page, "/team", "Team Hub");
  await page.waitForLoadState("networkidle");

  const scripts = scriptsOf(JSON.parse(readFileSync(REPORT, "utf8")) as Report);
  const route = CANDIDATES.map(routeAt).find((r) => !loaded.has(scripts.chunk(r.page)));
  expect(route, `a page whose chunk /team did not load, among ${CANDIDATES.join(" ")} (K26)`).toBeDefined();
  test.info().annotations.push({ type: "target", description: route!.address });
  const expected = expectedFailure(route!, (file) => [...scripts.needs(file)].some((script) => !loaded.has(script)));
  test.info().annotations.push({ type: "expected screen", description: expected.screen }, { type: "expected lines", description: expected.lines.join("\n") });

  // From here no script can be read.
  let aborted = 0;
  await page.route("**/assets/*.js", (request) => {
    aborted += 1;
    return request.abort();
  });
  log.clear();
  await push(page, route!.address);
  await expectScreen(page, expected.screen);
  expect(await pathname(page)).toBe(route!.address);
  await expect(page.getByRole("heading", { level: 1, name: "Team Hub" })).toHaveCount(0);
  // Any line that comes late.
  await page.waitForTimeout(500);
  expect(aborted, "the page's script was requested, and refused").toBeGreaterThan(0);
  expect(log.seen.desktop.map(normalize).sort()).toEqual(expected.lines);
  expect(log.seen.uncaught).toEqual([]);
  // Shown in place: no reload, automatic or otherwise.
  expect(log.seen.documents).toEqual([]);

  // Back to the page before, whose files are loaded.
  log.clear();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Team Hub" })).toBeVisible();
  expect(await pathname(page)).toBe("/team");

  // Once the files can be read, the same page loads: its failure was not kept.
  await page.unroute("**/assets/*.js");
  const before = await page.evaluate(() => (window as unknown as Hooks).__desktopNavTimings.at(-1)!.generation);
  await page.goForward();
  await expectRendered(page, route!, before);
  await page.waitForTimeout(500);
  expect(log.seen.desktop).toEqual([]);
  expect(log.seen.uncaught).toEqual([]);
  expect(log.seen.documents).toEqual([]);
});

test("a first page whose module fails to load shows its failure in place: the app still starts", async ({ page }) => {
  const log = watch(page);
  const scripts = scriptsOf(JSON.parse(readFileSync(REPORT, "utf8")) as Report);
  // A page whose chunk the start itself never loads, so only the page's own files fail. Refusing a
  // chunk the start loads would stop the start, before any page: the scenario could not happen.
  const startScripts = scripts.start();
  const routes = CANDIDATES.map(routeAt);
  const route = routes.find((r) => !startScripts.has(scripts.chunk(r.page)));
  expect(
    route,
    `a page whose chunk the start never loads, among ${routes.map((r) => `${r.address} (${scripts.chunk(r.page)})`).join(", ")}; the start loads ${[...startScripts].sort().join(", ")}`,
  ).toBeDefined();
  test.info().annotations.push({ type: "target", description: route!.address });
  const refused = scripts.chunk(route!.page);
  const expected = expectedFailure(route!, (file) => scripts.needs(file).has(refused));
  test.info().annotations.push({ type: "expected screen", description: expected.screen }, { type: "expected lines", description: expected.lines.join("\n") });

  let aborted = 0;
  await page.route(`**${refused}`, (request) => {
    aborted += 1;
    return request.abort();
  });
  await page.goto(`${route!.address}?as=member`);
  // A first start creates the local database before it prepares the page: the wait start() allows.
  // Had the start needed the refused chunk after all, the window says so in place of the app: that
  // ends the wait too, and the test fails on the reason the window gives, not on a missing screen.
  await expect(failureScreen(page, expected.screen).or(page.locator("body", { hasText: START_FAILED }))).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("body"), "the start loads nothing of the refused chunk").not.toContainText(START_FAILED);
  await expectScreen(page, expected.screen);
  expect(await pathname(page)).toBe(route!.address);
  await page.waitForTimeout(500);
  expect(aborted, "the page's chunk was requested, and refused").toBeGreaterThan(0);
  expect(log.seen.desktop.map(normalize).sort()).toEqual(expected.lines);
  expect(log.seen.uncaught).toEqual([]);

  // Once the chunk can be read, the same address loads, in place.
  log.clear();
  await page.unroute(`**${refused}`);
  const before = await push(page, route!.address);
  await expectRendered(page, route!, before);
  await page.waitForTimeout(500);
  expect(log.seen.desktop).toEqual([]);
  expect(log.seen.uncaught).toEqual([]);
  expect(log.seen.documents).toEqual([]);
});

test("an error page's Try again renders the page at the first click once the cause has gone, and so does a navigation to the same address: nothing more is logged", async ({ page }) => {
  const log = watch(page);
  await start(page, "/team", "Team Hub");
  await page.waitForLoadState("networkidle");
  await controlReads(page);
  const route = routeAt("/leaderboards");
  expect(route.levels.map((level) => level.error).filter(Boolean), "Leaderboards sits below (app)'s error page alone").toEqual(["(app)/error.tsx"]);
  const errorPage = page.getByTestId("page-error");
  const leaderboards = page.getByRole("heading", { level: 1, name: "Leaderboards" });
  // The screen and the [desktop] lines, read together: what one Try again must leave.
  const outcome = async () => ({ errorPage: await errorPage.count(), lines: log.seen.desktop.length });

  // The page's first read is refused: (app)'s error page shows, inside the app's shell, at the
  // page's address, and says it once.
  log.clear();
  await pushWithItsFirstReadRefused(page, route.address);
  await expect(errorPage).toBeVisible();
  expect(await pathname(page)).toBe(route.address);
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await page.waitForTimeout(500);
  expect(await refusals(page), "the page's first read was refused, and only that one").toEqual({ next: 0, refused: 1 });
  expect(log.seen.desktop).toHaveLength(1);
  expect(log.seen.desktop[0]).toMatch(/^\[desktop\] page error:/);
  const firstFailure = [...log.seen.desktop];

  // One Try again, the cause gone: the page renders, and the failure is not said again.
  let before = await lastGeneration(page);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect.poll(outcome, { message: "one Try again: the error page is gone and no line is added" }).toEqual({ errorPage: 0, lines: 1 });
  await expectRendered(page, route, before);
  await expect(leaderboards).toBeVisible();
  await page.waitForTimeout(500);
  expect(log.seen.desktop).toEqual(firstFailure);
  expect(await refusals(page)).toEqual({ next: 0, refused: 1 });
  expect(log.seen.uncaught).toEqual([]);
  expect(log.seen.documents).toEqual([]);

  // Once more, from the page itself: a navigation to the address it is at fails the same way, and
  // the next navigation there, rather than Try again, renders the page.
  log.clear();
  await pushWithItsFirstReadRefused(page, route.address);
  await expect(errorPage).toBeVisible();
  await page.waitForTimeout(500);
  expect(await refusals(page)).toEqual({ next: 0, refused: 2 });
  expect(log.seen.desktop).toHaveLength(1);
  expect(log.seen.desktop[0]).toMatch(/^\[desktop\] page error:/);
  const secondFailure = [...log.seen.desktop];
  before = await push(page, route.address);
  await expect.poll(outcome, { message: "the next navigation to the same address: the error page is gone and no line is added" }).toEqual({ errorPage: 0, lines: 1 });
  await expectRendered(page, route, before);
  await expect(leaderboards).toBeVisible();
  await page.waitForTimeout(500);
  expect(log.seen.desktop).toEqual(secondFailure);
  expect(log.seen.uncaught).toEqual([]);
  // In place throughout: no reload.
  expect(log.seen.documents).toEqual([]);
});

test("redirects and pages that are not found are control flow: nothing is logged", async ({ page }) => {
  const log = watch(page);
  await start(page, "/team", "Team Hub");
  const notFound = page.getByRole("heading", { level: 1, name: "This page does not exist" });

  // Admin Mode's layout sends a member to the mode switch, which has no desktop counterpart yet.
  await push(page, "/admin");
  await expect(notFound).toBeVisible();
  await expect.poll(() => pathname(page)).toBe("/api/mode");

  await push(page, "/no-such-page");
  await expect(notFound).toBeVisible();
  await expect.poll(() => pathname(page)).toBe("/no-such-page");

  // The home address always redirects (src/app/page.tsx).
  await push(page, "/");
  await expect(page.getByRole("heading", { level: 1, name: "Team Hub" })).toBeVisible();
  await expect.poll(() => pathname(page)).toBe("/team");

  // A player who does not exist: the page calls notFound().
  await push(page, "/players/00000000-0000-4000-8000-000000000000");
  await expect(notFound).toBeVisible();

  await page.waitForTimeout(500);
  expect(log.seen.errors.filter((line) => /RedirectSignal|NotFoundSignal|Redirect to |^\[desktop\]/.test(line))).toEqual([]);
  expect(log.seen.uncaught).toEqual([]);
});
