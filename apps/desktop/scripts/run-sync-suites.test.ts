import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { exitCodeOf, presentSuites, reportLines, ROOT, SYNC_SUITES, suiteOutcomes, versionText, type SuiteOutcome } from "./run-sync-suites.mjs";

/*
  The sync suites' runner (scripts/run-sync-suites.mjs; PLAN-phase9 9a, K7 and K8), which the Desktop
  workflow's Windows job runs on PGlite on every run, and on the image's PostgreSQL 17 on a run by
  hand with local_server ticked (desktop-workflow.test.ts holds the steps, the path filter and that it
  starts vitest with no shell):
  - its list: src/sync/ and the replication suites the plan adds, by name, today's two among them;
  - it passes vitest only the listed entries that exist, and starts nothing when none does (vitest
    with no filter would run every test);
  - what it prints: the counts listed, present and passed, with the tests passed, failed and skipped,
    and where they ran; for a present suite that did not pass, its name from the list and counts.
    Never a test's title, a message, a value or the database's URL: vitest's own output is not shown
    (a failure's message can hold a test's values), and the runner reads its JSON report instead;
  - a suite passes only when a test of each of its files ran and passed: vitest gives a file whose
    tests were all skipped the status passed, and a suite that ran no test is no evidence (RV-A-1);
  - its exit code: vitest's, and 1 when vitest passed but a present suite did not run or pass;
  - with TEST_DATABASE_URL, it refuses any host but loopback (the harness's own rule, local-server.mjs)
    before it connects or starts anything, and first prints the server's major and minor version.
  An end-to-end case runs it on a stand-in project with the repository's own vitest.
*/

const here = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(here, "run-sync-suites.mjs");

/** A vitest JSON report's file result, as vitest 4 writes it (testResults[]). */
const file = (path: string, status: "passed" | "failed", tests: Array<"passed" | "failed" | "skipped" | "pending">, message = "") => ({
  name: path,
  status,
  message,
  assertionResults: tests.map((test, i) => ({ title: `TITLE-MARKER ${i}`, fullName: `FULL-MARKER ${i}`, ancestorTitles: ["ANCESTOR-MARKER"], status: test, failureMessages: test === "failed" ? ["VALUE-MARKER expected 1 to be 2"] : [] })),
});

describe("the sync suites' list", () => {
  it("names src/sync/ and the replication suites by name, each once, today's two among them", () => {
    expect(SYNC_SUITES).toContain("src/sync/");
    expect(SYNC_SUITES).toContain("tests/db/sync-catalogue.test.ts");
    expect(SYNC_SUITES).toContain("tests/db/sync-protocol.test.ts");
    for (const suite of SYNC_SUITES) expect(suite).toMatch(/^(src\/sync\/|tests\/db\/sync-[a-z0-9-]+\.test\.ts)$/);
    expect(new Set(SYNC_SUITES).size).toBe(SYNC_SUITES.length);
    // Never 1.0's Riot account sync suites (PLAN-phase9 fact 2).
    for (const oneZero of ["tests/db/sync-deadlines.test.ts", "tests/db/sync-leases.test.ts", "tests/db/sync-overlap.test.ts"]) expect(SYNC_SUITES).not.toContain(oneZero);
    // Each entry that exists in this checkout is found there.
    expect(presentSuites()).toEqual(SYNC_SUITES.filter((suite) => existsSync(join(ROOT, suite))));
    expect(presentSuites()).toEqual(expect.arrayContaining(["src/sync/", "tests/db/sync-catalogue.test.ts", "tests/db/sync-protocol.test.ts"]));
  });

  it("passes on only the listed entries that exist, in the list's order", () => {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), "sync-suites-present-")));
    try {
      mkdirSync(join(root, "src", "sync"), { recursive: true });
      mkdirSync(join(root, "tests", "db"), { recursive: true });
      writeFileSync(join(root, "tests", "db", "sync-b.test.ts"), "");
      const list = ["src/sync/", "tests/db/sync-a.test.ts", "tests/db/sync-b.test.ts"];
      expect(presentSuites(list, root)).toEqual(["src/sync/", "tests/db/sync-b.test.ts"]);
      expect(presentSuites(["tests/db/sync-a.test.ts"], root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    }
  });
});

describe("what it makes of vitest's report", () => {
  const root = join(tmpdir(), "a project");
  const at = (path: string) => join(root, ...path.split("/"));

  it("counts a suite passed only when each of its files ran and passed", () => {
    const present = ["src/sync/", "tests/db/sync-a.test.ts", "tests/db/sync-b.test.ts", "tests/db/sync-c.test.ts", "tests/db/sync-d.test.ts"];
    const report = {
      testResults: [
        file(at("src/sync/apply.test.ts"), "passed", ["passed", "passed"]),
        file(at("src/sync/inner/protocol.test.ts"), "passed", ["passed", "skipped"]),
        file(at("tests/db/sync-a.test.ts"), "passed", ["passed", "skipped", "skipped"]),
        file(at("tests/db/sync-b.test.ts"), "failed", ["passed", "failed"]),
        // A file that did not load: no test ran.
        file(at("tests/db/sync-c.test.ts"), "failed", [], "MESSAGE-MARKER Cannot find module"),
        // A file vitest ran that is not on the list is not counted for any entry.
        file(at("tests/db/sync-a-extra.test.ts"), "passed", ["passed"]),
      ],
    };
    expect(suiteOutcomes(report, present, root)).toEqual([
      { suite: "src/sync/", files: 2, tests: 4, failed: 0, skipped: 1, errors: 0, idle: 0, passed: true },
      { suite: "tests/db/sync-a.test.ts", files: 1, tests: 3, failed: 0, skipped: 2, errors: 0, idle: 0, passed: true },
      { suite: "tests/db/sync-b.test.ts", files: 1, tests: 2, failed: 1, skipped: 0, errors: 0, idle: 0, passed: false },
      // An error of its own, not a skip.
      { suite: "tests/db/sync-c.test.ts", files: 1, tests: 0, failed: 0, skipped: 0, errors: 1, idle: 0, passed: false },
      // Present, but no file of it in the report: it did not run.
      { suite: "tests/db/sync-d.test.ts", files: 0, tests: 0, failed: 0, skipped: 0, errors: 0, idle: 0, passed: false },
    ]);
    // No report at all (vitest stopped before writing it): nothing passed.
    expect(suiteOutcomes(null, present, root).map((outcome) => outcome.passed)).toEqual([false, false, false, false, false]);
    expect(suiteOutcomes({ testResults: "not a list" }, ["src/sync/"], root)).toEqual([{ suite: "src/sync/", files: 0, tests: 0, failed: 0, skipped: 0, errors: 0, idle: 0, passed: false }]);
  });

  it("never counts a suite that ran no test as passed, though vitest gives its file the status passed (RV-A-1)", () => {
    // A suite whose whole body sits in describe.runIf(!!process.env.TEST_DATABASE_URL) on the PGlite
    // step, or in a stop-gap describe.skipIf(process.platform === "win32"): vitest's JSON report gives
    // its file the status passed, with each test skipped.
    const skippedOnly = { testResults: [{ name: at("tests/db/sync-x.test.ts"), status: "passed", message: "", assertionResults: [{ status: "skipped" }, { status: "skipped" }] }] };
    const outcomes = suiteOutcomes(skippedOnly, ["tests/db/sync-x.test.ts"], root);
    expect(outcomes.map((outcome) => outcome.passed)).toEqual([false]);
    expect(exitCodeOf(0, outcomes)).toBe(1);
    expect(outcomes).toEqual([{ suite: "tests/db/sync-x.test.ts", files: 1, tests: 2, failed: 0, skipped: 2, errors: 0, idle: 1, passed: false }]);
    // Each file of a folder's counts: one that ran no test leaves the folder not passed, though its
    // other files passed (todo and pending tests did not run either).
    const folder = {
      testResults: [
        file(at("src/sync/apply.test.ts"), "passed", ["passed", "skipped"]),
        file(at("src/sync/rules.test.ts"), "passed", ["skipped", "pending"]),
        file(at("src/sync/redact.test.ts"), "passed", ["skipped"]),
      ],
    };
    const inFolder = suiteOutcomes(folder, ["src/sync/"], root);
    expect(inFolder.map((outcome) => outcome.passed)).toEqual([false]);
    expect(exitCodeOf(0, inFolder)).toBe(1);
    expect(inFolder).toEqual([{ suite: "src/sync/", files: 3, tests: 5, failed: 0, skipped: 4, errors: 0, idle: 2, passed: false }]);
    // The log names it, with counts only.
    expect(reportLines({ where: "PGlite", listed: 21, outcomes: [...outcomes, ...inFolder], reported: true, code: 0 })).toEqual([
      "Sync suites on PGlite: 21 listed, 2 present, 0 passed (tests: 1 passed, 0 failed, 6 skipped).",
      "- tests/db/sync-x.test.ts ran no test: 2 of 2 tests skipped.",
      "- src/sync/ ran no test in 2 of its 3 files: 4 of 5 tests skipped.",
    ]);
    // A folder with a file that failed and one that ran no test: both said.
    const both = suiteOutcomes({ testResults: [file(at("src/sync/apply.test.ts"), "failed", ["passed", "failed"]), file(at("src/sync/rules.test.ts"), "passed", ["skipped"])] }, ["src/sync/"], root);
    expect(both).toEqual([{ suite: "src/sync/", files: 2, tests: 3, failed: 1, skipped: 1, errors: 0, idle: 1, passed: false }]);
    expect(reportLines({ where: "PGlite", listed: 21, outcomes: both, reported: true, code: 1 })).toEqual([
      "Sync suites on PGlite: 21 listed, 1 present, 0 passed (tests: 1 passed, 1 failed, 1 skipped).",
      "- src/sync/ did not pass: 2 files run, 1 of 3 tests failed.",
      "- src/sync/ ran no test in 1 of its 2 files: 1 of 3 tests skipped.",
    ]);
  });

  it("prints counts and where they ran, and for a suite that did not pass its name from the list and counts: never a title, a message or a value", () => {
    const outcomes: SuiteOutcome[] = [
      { suite: "src/sync/", files: 2, tests: 4, failed: 0, skipped: 1, errors: 0, idle: 0, passed: true },
      { suite: "tests/db/sync-b.test.ts", files: 1, tests: 2, failed: 1, skipped: 0, errors: 0, idle: 0, passed: false },
      { suite: "tests/db/sync-d.test.ts", files: 0, tests: 0, failed: 0, skipped: 0, errors: 0, idle: 0, passed: false },
    ];
    const lines = reportLines({ where: "PGlite", listed: 21, outcomes, reported: true });
    expect(lines).toEqual([
      "Sync suites on PGlite: 21 listed, 3 present, 1 passed (tests: 4 passed, 1 failed, 1 skipped).",
      "- tests/db/sync-b.test.ts did not pass: 1 file run, 1 of 2 tests failed.",
      "- tests/db/sync-d.test.ts did not pass: 0 files run, 0 of 0 tests failed.",
    ]);
    expect(reportLines({ where: "PostgreSQL 17.12", listed: 21, outcomes: outcomes.slice(0, 1), reported: true })).toEqual(["Sync suites on PostgreSQL 17.12: 21 listed, 1 present, 1 passed (tests: 3 passed, 0 failed, 1 skipped)."]);
    // Without a report, it says so, with nothing of vitest's own, and no tests' counts.
    expect(reportLines({ where: "PGlite", listed: 21, outcomes: outcomes.slice(0, 1).map((outcome) => ({ ...outcome, files: 0, tests: 0, skipped: 0, passed: false })), reported: false })).toEqual([
      "Sync suites on PGlite: 21 listed, 1 present, 0 passed.",
      "- vitest wrote no report.",
      "- src/sync/ did not pass: 0 files run, 0 of 0 tests failed.",
    ]);
    // None present: nothing ran.
    expect(reportLines({ where: "PGlite", listed: 21, outcomes: [], reported: false })).toEqual(["Sync suites on PGlite: 21 listed, 0 present, 0 passed.", "- None of the listed suites is present, so none ran."]);
    // vitest's own code, where it adds something: a run that ended without a report, or one that
    // failed though each present suite passed (an error outside the tests, an unhandled rejection say).
    const notRun = outcomes.slice(0, 1).map((outcome) => ({ ...outcome, files: 0, tests: 0, skipped: 0, passed: false }));
    expect(reportLines({ where: "PGlite", listed: 21, outcomes: notRun, reported: false, code: 1 })).toEqual([
      "Sync suites on PGlite: 21 listed, 1 present, 0 passed.",
      "- vitest wrote no report (it ended with code 1).",
      "- src/sync/ did not pass: 0 files run, 0 of 0 tests failed.",
    ]);
    expect(reportLines({ where: "PGlite", listed: 21, outcomes: notRun, reported: false, code: null })[1]).toBe("- vitest wrote no report (it ended with a signal).");
    expect(reportLines({ where: "PGlite", listed: 21, outcomes: outcomes.slice(0, 1), reported: true, code: 1 })).toEqual([
      "Sync suites on PGlite: 21 listed, 1 present, 1 passed (tests: 3 passed, 0 failed, 1 skipped).",
      "- vitest ended with code 1, though each present suite passed.",
    ]);
    expect(reportLines({ where: "PGlite", listed: 21, outcomes: outcomes.slice(0, 1), reported: true, code: 0 })).toEqual(["Sync suites on PGlite: 21 listed, 1 present, 1 passed (tests: 3 passed, 0 failed, 1 skipped)."]);
    // A suite that failed says enough: no line for vitest's code then.
    expect(reportLines({ where: "PGlite", listed: 21, outcomes, reported: true, code: 1 })).toHaveLength(3);
    // One file, one test: singular.
    expect(reportLines({ where: "PGlite", listed: 1, outcomes: [{ suite: "tests/db/sync-a.test.ts", files: 1, tests: 1, failed: 1, skipped: 0, errors: 0, idle: 0, passed: false }], reported: true, code: 1 })).toEqual([
      "Sync suites on PGlite: 1 listed, 1 present, 0 passed (tests: 0 passed, 1 failed, 0 skipped).",
      "- tests/db/sync-a.test.ts did not pass: 1 file run, 1 of 1 test failed.",
    ]);
  });

  it("exits with vitest's code, and 1 when vitest passed but a present suite did not run whole or pass", () => {
    const passed: SuiteOutcome = { suite: "src/sync/", files: 1, tests: 1, failed: 0, skipped: 0, errors: 0, idle: 0, passed: true };
    const notRun: SuiteOutcome = { suite: "tests/db/sync-a.test.ts", files: 0, tests: 0, failed: 0, skipped: 0, errors: 0, idle: 0, passed: false };
    expect(exitCodeOf(0, [passed])).toBe(0);
    expect(exitCodeOf(1, [passed])).toBe(1);
    expect(exitCodeOf(2, [passed, notRun])).toBe(2);
    // Ended by a signal: no code.
    expect(exitCodeOf(null, [passed])).toBe(1);
    expect(exitCodeOf(0, [passed, notRun])).toBe(1);
    // Nothing present, so nothing ran: a failure, never a pass.
    expect(exitCodeOf(0, [])).toBe(1);
  });
});

describe("the database it runs on", () => {
  it("reads PostgreSQL's major and minor version from server_version_num", () => {
    expect(versionText("170012")).toBe("17.12");
    expect(versionText("160015")).toBe("16.15");
    expect(versionText(170000)).toBe("17.0");
    expect(versionText("180001")).toBe("18.1");
    // Before PostgreSQL 10 the number has three parts; anything else is not a version.
    for (const bad of ["90624", "", "17.12", "abc", null, undefined, -170012, 170012.5]) expect(versionText(bad), String(bad)).toBeNull();
  });

  it("refuses a TEST_DATABASE_URL whose host is not loopback before it connects or starts vitest, without repeating the URL", () => {
    const url = "postgres://someone:not-a-real-password@db.example.com:5432/somedatabase";
    const run = spawnSync(process.execPath, ["--no-warnings", SCRIPT], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEST_DATABASE_URL: url },
      timeout: 60_000,
    });
    const output = `${run.stdout}${run.stderr}`;
    expect(run.status, output).toBe(1);
    expect(output).toContain("Sync suites refused: the database URL names another host");
    for (const part of [url, "someone", "not-a-real-password", "db.example.com", "somedatabase"]) expect(output, part).not.toContain(part);
    // Nothing else: no count line, so no vitest started.
    expect(output.trim().split("\n")).toHaveLength(1);
  }, 60_000);

  it.runIf(!!process.env.TEST_DATABASE_URL)("prints the server's version as the database TEST_DATABASE_URL names gives it (the development container's PostgreSQL)", async () => {
    const { serverVersion } = await import("./run-sync-suites.mjs");
    expect(await serverVersion(process.env.TEST_DATABASE_URL!)).toMatch(/^\d+\.\d+$/);
  });
});

describe("a run end to end, on a stand-in project with the repository's own vitest", () => {
  it("runs the listed files that exist through vitest with no shell, prints counts only, and exits with its code", () => {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), "sync-suites-run-")));
    try {
      mkdirSync(join(root, "tests", "db"), { recursive: true });
      mkdirSync(join(root, "src", "sync"), { recursive: true });
      // No imports: vitest's globals, so the stand-in needs no installed packages of its own.
      writeFileSync(join(root, "vitest.config.mjs"), 'export default { test: { globals: true, environment: "node", include: ["src/**/*.test.ts", "tests/**/*.test.ts"] } };\n');
      writeFileSync(join(root, "src", "sync", "unit.test.ts"), 'it("UNIT-TITLE-MARKER", () => { console.log("CONSOLE-MARKER"); expect(1).toBe(1); });\n');
      writeFileSync(join(root, "tests", "db", "sync-a.test.ts"), 'it("A-TITLE-MARKER", () => expect("a").toBe("a"));\nit.skip("SKIPPED-MARKER", () => {});\n');
      writeFileSync(join(root, "tests", "db", "sync-b.test.ts"), 'it("B-TITLE-MARKER", () => expect("VALUE-MARKER").toBe("other"));\nit("B-PASSING", () => expect(2).toBe(2));\n');
      // Its whole body skipped, as a PostgreSQL-only suite's on PGlite (RV-A-1): vitest gives its file the status passed.
      writeFileSync(join(root, "tests", "db", "sync-c.test.ts"), 'describe.skipIf(true)("C-SKIPPED-MARKER", () => {\n  it("C1-TITLE-MARKER", () => expect(1).toBe(1));\n  it("C2-TITLE-MARKER", () => expect(2).toBe(2));\n});\n');
      // Not on the list: vitest is never asked to run it.
      writeFileSync(join(root, "tests", "db", "sync-unlisted.test.ts"), 'it("UNLISTED-MARKER", () => expect(1).toBe(2));\n');
      const driver = (suites: string[]) =>
        [
          `import { runSuites } from ${JSON.stringify(pathToFileURL(SCRIPT).href)};`,
          `process.exitCode = await runSuites({ root: ${JSON.stringify(root)}, config: "vitest.config.mjs", suites: ${JSON.stringify(suites)}, where: "PGlite" });`,
        ].join("\n");
      const run = (suites: string[]) => {
        const result = spawnSync(process.execPath, ["--input-type=module", "--eval", driver(suites)], { cwd: root, encoding: "utf8", timeout: 120_000 });
        return { status: result.status, output: `${result.stdout}${result.stderr}` };
      };

      const failing = run(["src/sync/", "tests/db/sync-a.test.ts", "tests/db/sync-b.test.ts", "tests/db/sync-c.test.ts", "tests/db/sync-missing.test.ts"]);
      expect(failing.output.trim().split("\n")).toEqual([
        "Sync suites on PGlite: 5 listed, 4 present, 2 passed (tests: 3 passed, 1 failed, 3 skipped).",
        "- tests/db/sync-b.test.ts did not pass: 1 file run, 1 of 2 tests failed.",
        "- tests/db/sync-c.test.ts ran no test: 2 of 2 tests skipped.",
      ]);
      expect(failing.status).toBe(1);
      // A suite that ran no test fails the run on its own (RV-A-1).
      const skippedOnly = run(["src/sync/", "tests/db/sync-c.test.ts"]);
      expect(skippedOnly.output.trim().split("\n")).toEqual(["Sync suites on PGlite: 2 listed, 2 present, 1 passed (tests: 1 passed, 0 failed, 2 skipped).", "- tests/db/sync-c.test.ts ran no test: 2 of 2 tests skipped."]);
      expect(skippedOnly.status).toBe(1);
      const passing = run(["src/sync/", "tests/db/sync-a.test.ts", "tests/db/sync-missing.test.ts"]);
      expect(passing.output.trim().split("\n")).toEqual(["Sync suites on PGlite: 3 listed, 2 present, 2 passed (tests: 2 passed, 0 failed, 1 skipped)."]);
      expect(passing.status).toBe(0);
      // Nothing of vitest's own output, a test's console or a title reaches the log.
      for (const marker of ["TITLE-MARKER", "CONSOLE-MARKER", "VALUE-MARKER", "SKIPPED-MARKER", "UNLISTED-MARKER", "B-PASSING", "JSON report", root]) {
        for (const output of [failing.output, skippedOnly.output, passing.output]) expect(output, marker).not.toContain(marker);
      }
      // None present: vitest is not started (with no filter it would run every test), and that fails.
      const none = run(["tests/db/sync-missing.test.ts"]);
      expect(none.output.trim().split("\n")).toEqual(["Sync suites on PGlite: 1 listed, 0 present, 0 passed.", "- None of the listed suites is present, so none ran."]);
      expect(none.status).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 180_000);
});
