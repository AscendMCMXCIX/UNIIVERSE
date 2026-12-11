import { describe, expect, it } from "vitest";
import type { ModuleRecord, PageReport, WorkerReport } from "./build-report.ts";
import { flavorGraph, parityProblems, reachable, REPORT_VERSION, TESTING_DIR } from "./release-graph.mjs";

/*
  The parity rules (build/release-graph.mjs) on small graphs shaped like the desktop's: an entry, a
  shared start that imports its inputs (swapped in the test flavor), and a worker started from the
  page. The local copy lane's test worker (7n) is here too: a test entry in a worker build, over a
  body both flavors share.
*/

const NAMES = ["FIXTURE_NAME"];
const ENTRY = "apps/desktop/index.html";
const START = "apps/desktop/src/platform/start.ts";
const RELEASE_INPUTS = "apps/desktop/src/platform/start-inputs.ts";
const TEST_INPUTS = `${TESTING_DIR}start-inputs.ts`;
const LOCAL_DB = "apps/desktop/src/platform/local-db.ts";
const WORKER = "apps/desktop/src/platform/db.worker.ts";
const SWAPS = { "src/lib/platform": "apps/desktop/src/platform/platform.ts" };
const TEST_SWAPS = { ...SWAPS, "apps/desktop/src/platform/start-inputs": TEST_INPUTS };

/** Modules as imports: a list of static imports, or both kinds. */
type Modules = Record<string, string[] | { imports?: string[]; dynamic?: string[] }>;
interface WorkerShape {
  entry: string;
  referencedBy: string[];
  modules: Modules;
}

function records(modules: Modules, entries: string[] = []): Record<string, ModuleRecord> {
  const out: Record<string, ModuleRecord> = {};
  for (const [label, shape] of Object.entries(modules)) {
    const { imports = [], dynamic = [] } = Array.isArray(shape) ? { imports: shape } : shape;
    out[label] = { importers: [], dynamicImporters: [], importedIds: imports, dynamicallyImportedIds: dynamic, isEntry: entries.includes(label) };
  }
  for (const [label, record] of Object.entries(out)) {
    for (const target of record.importedIds) out[target]?.importers.push(label);
    for (const target of record.dynamicallyImportedIds) out[target]?.dynamicImporters.push(label);
  }
  return out;
}

function flavor(name: string, modules: Modules, swaps: Record<string, string>, workers: WorkerShape[] = [], names = NAMES): { page: PageReport; worker: WorkerReport } {
  return {
    page: { version: REPORT_VERSION, kind: "page", flavor: name, names, swaps, sourcemap: false, entries: [ENTRY], chunks: [], assets: [], modules: records(modules, [ENTRY]), resourceIcons: [] },
    worker: { version: REPORT_VERSION, kind: "worker", flavor: name, names, builds: workers.map((w) => ({ entry: w.entry, file: `assets/${w.entry.split("/").pop()}`, referencedBy: w.referencedBy, chunks: [], modules: records(w.modules, [w.entry]) })) },
  };
}

/** Today's shape: the start imports its inputs; the test inputs add a demo module and the in-memory store's migrator. */
const PAGE_SHARED: Modules = {
  [ENTRY]: ["apps/desktop/src/main.tsx"],
  "apps/desktop/src/main.tsx": [START],
  [START]: [RELEASE_INPUTS, "src/app/page.tsx"],
  "src/app/page.tsx": { imports: ["src/lib/format.ts"], dynamic: ["src/app/lazy.tsx"] },
  "src/lib/format.ts": [],
  "src/app/lazy.tsx": [],
  [LOCAL_DB]: [],
};
const RELEASE_PAGE: Modules = { ...PAGE_SHARED, [RELEASE_INPUTS]: [LOCAL_DB, "apps/desktop/src/platform/release-only.ts"], "apps/desktop/src/platform/release-only.ts": [] };
const TEST_PAGE: Modules = {
  ...PAGE_SHARED,
  [START]: [TEST_INPUTS, "src/app/page.tsx"],
  [TEST_INPUTS]: [LOCAL_DB, "src/server/auth/demo-viewer.ts", "src/server/db/migrator.ts"],
  "src/server/auth/demo-viewer.ts": [],
  "src/server/db/migrator.ts": ["src/server/db/migrations.generated.ts"],
  "src/server/db/migrations.generated.ts": [],
};
const DB_WORKER: WorkerShape = { entry: WORKER, referencedBy: [LOCAL_DB], modules: { [WORKER]: ["src/server/db/migrator.ts"], "src/server/db/migrator.ts": ["src/server/db/migrations.generated.ts"], "src/server/db/migrations.generated.ts": [] } };

const today = () => ({ release: flavor("release", RELEASE_PAGE, SWAPS, [DB_WORKER]), test: flavor("desktop-test", TEST_PAGE, TEST_SWAPS, [DB_WORKER]) });

describe("a flavor's graph", () => {
  it("joins the page and its workers, with an edge from each module that starts a worker to the worker's entry", () => {
    const graph = flavorGraph(today().release, false);
    expect(graph.problems).toEqual([]);
    expect(graph.entries).toEqual([`page:${ENTRY}`]);
    expect([...graph.edges.get(`page:${LOCAL_DB}`)!]).toEqual([`worker:${WORKER}`]);
    expect(reachable(graph).has("worker:src/server/db/migrations.generated.ts")).toBe(true);
    expect(reachable(graph).has("page:src/app/lazy.tsx")).toBe(true);
    expect(reachable(graph, (node) => node === `page:${LOCAL_DB}`).has(`worker:${WORKER}`)).toBe(false);
  });
});

describe("parity", () => {
  it("holds for today's shape: the test flavor is the release flavor plus what only its inputs reach", () => {
    expect(parityProblems(today())).toEqual([]);
  });

  it("holds for the local copy's test worker (7n): a test entry in a worker build, over a body both flavors share", () => {
    const body = "apps/desktop/src/platform/db-worker-body.ts";
    const testWorker = `${TESTING_DIR}db.worker.ts`;
    const bodyModules: Modules = { [body]: ["src/server/db/migrator.ts"], "src/server/db/migrator.ts": [] };
    const release = flavor("release", { ...PAGE_SHARED, [RELEASE_INPUTS]: [LOCAL_DB] }, SWAPS, [{ entry: WORKER, referencedBy: [RELEASE_INPUTS], modules: { [WORKER]: [body], ...bodyModules } }]);
    const test = flavor("desktop-test", TEST_PAGE, TEST_SWAPS, [
      { entry: testWorker, referencedBy: [TEST_INPUTS], modules: { [testWorker]: [body, `${TESTING_DIR}test-migrations.ts`], [`${TESTING_DIR}test-migrations.ts`]: [], ...bodyModules } },
    ]);
    expect(parityProblems({ release, test })).toEqual([]);
    // The release worker importing the test migrations: a test module in the release flavor.
    const leaky = flavor("release", { ...PAGE_SHARED, [RELEASE_INPUTS]: [LOCAL_DB] }, SWAPS, [
      { entry: WORKER, referencedBy: [RELEASE_INPUTS], modules: { [WORKER]: [body, `${TESTING_DIR}test-migrations.ts`], [`${TESTING_DIR}test-migrations.ts`]: [], ...bodyModules } },
    ]);
    expect(parityProblems({ release: leaky, test })).toEqual(expect.arrayContaining([`the release flavor holds worker:${TESTING_DIR}test-migrations.ts, a test module`]));
    // A shared module starting the test worker: the test entry would be reached without the test inputs.
    const shared = flavor("desktop-test", TEST_PAGE, TEST_SWAPS, [{ entry: testWorker, referencedBy: [LOCAL_DB], modules: { [testWorker]: [body], ...bodyModules } }]);
    expect(parityProblems({ release, test: shared }).some((problem) => problem.startsWith(`page:${LOCAL_DB} imports differently`))).toBe(true);
  });

  it("fails on a module only the test flavor holds that a shared module reaches", () => {
    const { release } = today();
    const test = flavor("desktop-test", { ...TEST_PAGE, "src/app/page.tsx": { imports: ["src/lib/format.ts", "src/server/auth/demo-viewer.ts"], dynamic: ["src/app/lazy.tsx"] } }, TEST_SWAPS, [DB_WORKER]);
    const problems = parityProblems({ release, test });
    expect(problems).toContain(`page:src/server/auth/demo-viewer.ts is only in the test flavor, yet reached without passing through ${TESTING_DIR}`);
    expect(problems.some((problem) => problem.startsWith("page:src/app/page.tsx imports differently"))).toBe(true);
  });

  it("fails on a test module in the release flavor, in the page or a worker", () => {
    const { test } = today();
    const release = flavor("release", { ...RELEASE_PAGE, "src/lib/format.ts": [`${TESTING_DIR}fixtures.ts`], [`${TESTING_DIR}fixtures.ts`]: [] }, SWAPS, [DB_WORKER]);
    expect(parityProblems({ release, test })).toEqual(expect.arrayContaining([`the release flavor holds page:${TESTING_DIR}fixtures.ts, a test module`]));
  });

  it("fails on a module only the release flavor holds that is reached other than through the release inputs", () => {
    const release = flavor("release", { ...RELEASE_PAGE, "src/lib/format.ts": ["apps/desktop/src/platform/release-only.ts"] }, SWAPS, [DB_WORKER]);
    const problems = parityProblems({ release, test: today().test });
    expect(problems.some((problem) => problem.startsWith("page:apps/desktop/src/platform/release-only.ts is only in the release flavor, yet reached without passing through a module the test flavor swaps"))).toBe(true);
  });

  it("fails on swaps that differ: one the test flavor lacks, another replacement, or a test swap outside src/testing", () => {
    const { release } = today();
    const lacking = flavor("desktop-test", TEST_PAGE, { "apps/desktop/src/platform/start-inputs": TEST_INPUTS }, [DB_WORKER]);
    expect(parityProblems({ release, test: lacking })).toContain("the test flavor does not swap src/lib/platform, which the release flavor swaps");
    const other = flavor("desktop-test", TEST_PAGE, { ...TEST_SWAPS, "src/lib/platform": "apps/desktop/src/platform/other.ts" }, [DB_WORKER]);
    expect(parityProblems({ release, test: other })).toContain("the flavors swap src/lib/platform for different modules: apps/desktop/src/platform/platform.ts and apps/desktop/src/platform/other.ts");
    const outside = flavor("desktop-test", TEST_PAGE, { ...SWAPS, "apps/desktop/src/platform/start-inputs": "apps/desktop/src/platform/test-inputs.ts" }, [DB_WORKER]);
    expect(parityProblems({ release, test: outside })).toContain(`the test flavor's own swap of apps/desktop/src/platform/start-inputs has its replacement apps/desktop/src/platform/test-inputs.ts outside ${TESTING_DIR}`);
  });

  it("fails when the reports cannot carry the rules: a worker nothing starts, an unknown starter, a module no entry reaches", () => {
    const { test } = today();
    const unstarted = flavor("release", RELEASE_PAGE, SWAPS, [{ ...DB_WORKER, referencedBy: [] }]);
    expect(parityProblems({ release: unstarted, test })).toEqual(expect.arrayContaining([`release: the worker ${WORKER} is started by no module of the page (build report release-worker.json)`]));
    const unknown = flavor("release", RELEASE_PAGE, SWAPS, [{ ...DB_WORKER, referencedBy: ["src/nowhere.ts"] }]);
    expect(parityProblems({ release: unknown, test })).toEqual(expect.arrayContaining([`release: the worker ${WORKER} is started by src/nowhere.ts, which the page's report does not hold`]));
    const orphan = flavor("release", { ...RELEASE_PAGE, "src/orphan.ts": [] }, SWAPS, [DB_WORKER]);
    expect(parityProblems({ release: orphan, test }).some((problem) => problem.startsWith("release: 1 modules of the report are reached from no entry") && problem.includes("page:src/orphan.ts"))).toBe(true);
  });

  it("fails on reports that do not belong together: other names, or the wrong flavor", () => {
    const { release } = today();
    const otherNames = flavor("desktop-test", TEST_PAGE, TEST_SWAPS, [DB_WORKER], ["OTHER_NAME"]);
    expect(parityProblems({ release, test: otherNames })).toContain("the four build reports count different names: build both flavors from the same .env.example");
    const mislabelled = flavor("release", TEST_PAGE, TEST_SWAPS, [DB_WORKER]);
    expect(parityProblems({ release, test: mislabelled })).toEqual(expect.arrayContaining(['the desktop-test flavor\'s page report says it is "release"', 'the desktop-test flavor\'s worker report says it is "release"']));
  });

  it("compares module names in any case on Windows, and exactly elsewhere", () => {
    const { release } = today();
    const upper = (modules: Modules): Modules => Object.fromEntries(Object.entries(modules).map(([label, shape]) => [label.replace("src/app/page.tsx", "src/app/Page.tsx"), Array.isArray(shape) ? shape.map((t) => t.replace("src/app/page.tsx", "src/app/Page.tsx")) : shape]));
    const test = flavor("desktop-test", upper(TEST_PAGE), TEST_SWAPS, [DB_WORKER]);
    expect(parityProblems({ release, test, windows: true })).toEqual([]);
    expect(parityProblems({ release, test, windows: false })).not.toEqual([]);
  });
});
