// @ts-check
/*
  The sync suites on Windows (PLAN-phase9 9a, applying K7 and K8). The Desktop workflow's Windows job
  runs this from the repository's root: "Sync tests on PGlite" on every run, with TEST_DATABASE_URL
  unset, and "Sync tests on PostgreSQL 17" on a run by hand with local_server ticked, on the image's
  server (desktop-workflow.test.ts holds both steps). Its unit test is scripts/run-sync-suites.test.ts.

  - SYNC_SUITES names src/sync/ and every replication suite of tests/db the plan adds, by name, before
    it exists: an entry not written yet counts as listed and is not passed on, so a later sub-step
    that adds its suite edits neither this list nor the workflow (K9). The workflow's path filter
    names each entry. 1.0's Riot account sync suites (sync-deadlines, sync-leases, sync-overlap) are
    the website's, not on the list.
  - It starts the root's vitest with its configuration (vitest.config.mts) through Node itself running
    vitest's own script, with no shell and no .cmd file, passing only the listed entries that exist.
    With none, it starts nothing: vitest with no filter would run every test.
  - With TEST_DATABASE_URL, it takes only a database on this machine's loopback address, by the local
    server harness's own rule (local-server.mjs, databaseHostProblem), and refuses any other before it
    connects or starts anything; then it prints the server's major and minor version first. Each suite
    makes throw-away databases of its own there and drops them (tests/db/helpers.ts, testDb). Without
    it, the suites run on PGlite in memory.
  - The repository is public, and so are its runs' logs. It prints counts, listed, present and passed,
    with the tests passed, failed and skipped, and where they ran; for a present suite that did not
    pass, its name from this list and counts. Never a test's title, a message, a value or the
    database's URL: vitest's own output is not shown (a failure's message can hold a test's values);
    the runner reads vitest's JSON report, written in a folder of its own that it removes.
  - A suite passes only when a test of each of its files ran and passed. vitest gives a file whose
    tests were all skipped the status passed (a PostgreSQL-only body on PGlite, say, or a stray
    describe.skip), and a suite that ran no test is no evidence of anything (RV-A-1).
  - Its exit code is vitest's, and 1 when vitest passed but a present suite did not run or pass.
*/
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The repository's root, where the root's vitest configuration is. */
export const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
/** vitest's own command-line script (its package's bin), which Node runs: never a shell or a .cmd file. */
export const VITEST_BIN = (() => {
  const manifest = createRequire(join(ROOT, "package.json")).resolve("vitest/package.json");
  const { bin } = JSON.parse(readFileSync(manifest, "utf8"));
  return join(dirname(manifest), typeof bin === "string" ? bin : bin.vitest);
})();

/**
 * The sync suites, in order: the sync code the web and the desktop share, then tests/db's replication
 * suites by name, each with the sub-steps of PLAN-phase9 §3 that write or extend it. Only the entries
 * that exist run (presentSuites).
 */
export const SYNC_SUITES = Object.freeze([
  "src/sync/",
  "tests/db/sync-audience.test.ts", // 9c
  "tests/db/sync-capture.test.ts", // 9j
  "tests/db/sync-capture-drift.test.ts", // 9j
  "tests/db/sync-catalogue.test.ts", // phase 6; 9b, 9f
  "tests/db/sync-certification.test.ts", // 9q, 9x
  "tests/db/sync-client-apply.test.ts", // 9s
  "tests/db/sync-client-fingerprint.test.ts", // 9s
  "tests/db/sync-counts.test.ts", // 9p
  "tests/db/sync-endpoints.test.ts", // 9m
  "tests/db/sync-erasure.test.ts", // 9k, 9o, 9v, 9af
  "tests/db/sync-identity.test.ts", // 9k
  "tests/db/sync-narrowing.test.ts", // 9t
  "tests/db/sync-ondemand.test.ts", // 9v
  "tests/db/sync-privacy-scan.test.ts", // 9g
  "tests/db/sync-protocol.test.ts", // phase 6; 9m
  "tests/db/sync-prune.test.ts", // 9k
  "tests/db/sync-retention.test.ts", // 9d
  "tests/db/sync-scope.test.ts", // 9l
  "tests/db/sync-tier-c.test.ts", // 9l
  "tests/db/sync-versions.test.ts", // 9n
]);

/**
 * The listed entries that exist under `root`, in the list's order.
 * @param {readonly string[]} [suites]
 * @param {string} [root]
 */
export function presentSuites(suites = SYNC_SUITES, root = ROOT) {
  return suites.filter((suite) => existsSync(join(root, suite)));
}

/**
 * How vitest is started: Node itself running vitest's script, in `root`, with its configuration, the
 * JSON reporter alone (to `report`) and `filters`, nothing printed (stdio ignored), hidden on Windows.
 * No `shell` option: spawn's own default, none.
 * @param {{ filters: readonly string[]; report: string; env: Record<string, string | undefined>; root?: string; config?: string; bin?: string }} options
 */
export function vitestLaunch({ filters, report, env, root = ROOT, config = "vitest.config.mts", bin = VITEST_BIN }) {
  /** @type {["ignore", "ignore", "ignore"]} */
  const stdio = ["ignore", "ignore", "ignore"];
  return {
    command: process.execPath,
    args: [bin, "run", "--config", config, "--reporter=json", `--outputFile=${report}`, ...filters],
    options: { cwd: root, env, stdio, windowsHide: /** @type {const} */ (true) },
  };
}

/**
 * Starts `launch` and waits for its end: its exit code, or null when a signal ended it or it could not start.
 * @param {ReturnType<typeof vitestLaunch>} launch
 * @returns {Promise<number | null>}
 */
function runLaunch(launch) {
  const { command, args, options } = launch;
  return new Promise((done) => {
    const child = spawn(command, args, options);
    child.once("error", () => done(null));
    child.once("exit", (code) => done(code));
  });
}

/**
 * A path as this compares them: the real one where it exists (Windows' short names expanded), with /
 * between its parts, and on Windows, whose paths ignore case, in lower case.
 * @param {string} path
 */
function comparable(path) {
  let real = path;
  try {
    real = realpathSync.native(path);
  } catch {
    // Not there: as given.
  }
  const slashed = real.replace(/\\/g, "/");
  return process.platform === "win32" ? slashed.toLowerCase() : slashed;
}

/**
 * @typedef {{ suite: string; files: number; tests: number; failed: number; skipped: number; errors: number; idle: number; passed: boolean }} SuiteOutcome
 */
/**
 * What vitest's JSON report says of each present entry: its files run (a folder's, under it; a file's,
 * itself); their tests, the failed ones and the skipped ones (each that did not run: skipped, todo or
 * pending); its files with an error of their own (one that did not load, or a hook that threw); and
 * its idle files, with no such error, in which no test ran. An entry passed when at least one file of
 * it ran and each passed, with no error of its own, no failed test and a test that passed: vitest
 * gives a file whose tests were all skipped the status passed, and a suite, or a folder's file, that
 * ran no test is no evidence (RV-A-1). A file vitest ran that is not on the list counts for no entry.
 * @param {unknown} report
 * @param {readonly string[]} present
 * @param {string} [root]
 * @returns {SuiteOutcome[]}
 */
export function suiteOutcomes(report, present, root = ROOT) {
  const results = /** @type {{ testResults?: unknown }} */ (report ?? {}).testResults;
  const files = Array.isArray(results) ? results : [];
  const base = `${comparable(root).replace(/\/+$/, "")}/`;
  const ran = files.map((file) => {
    const name = typeof file?.name === "string" ? comparable(file.name) : "";
    return { path: name.startsWith(base) ? name.slice(base.length) : null, file };
  });
  return present.map((suite) => {
    const key = process.platform === "win32" ? suite.toLowerCase() : suite;
    const mine = ran.filter(({ path }) => path !== null && (key.endsWith("/") ? path.startsWith(key) : path === key));
    let tests = 0;
    let failed = 0;
    let skipped = 0;
    let errors = 0;
    let idle = 0;
    for (const { file } of mine) {
      const assertions = Array.isArray(file.assertionResults) ? file.assertionResults : [];
      const statuses = assertions.map((/** @type {{ status?: unknown }} */ test) => test?.status);
      const passes = statuses.filter((status) => status === "passed").length;
      const failures = statuses.filter((status) => status === "failed").length;
      tests += statuses.length;
      failed += failures;
      skipped += statuses.length - passes - failures;
      // vitest's status is failed for a failed test too, which the count above has.
      if ((file.status !== "passed" && failures === 0) || (typeof file.message === "string" && file.message !== "")) errors += 1;
      else if (passes + failures === 0) idle += 1;
    }
    return { suite, files: mine.length, tests, failed, skipped, errors, idle, passed: mine.length > 0 && failed === 0 && errors === 0 && idle === 0 };
  });
}

/** `count` and its noun, one or many. */
const counted = (/** @type {number} */ count, /** @type {string} */ one, /** @type {string} */ many) => `${count} ${count === 1 ? one : many}`;

/**
 * What the runner prints: the counts and where they ran, with the tests' counts once vitest wrote its
 * report; then, where it adds something, why none ran or that vitest wrote no report, each present
 * suite that did not pass (its name from the list and counts: that it did not run, failed or had an
 * error of its own, and that it ran no test, in a folder's files that did not), and vitest's code when
 * it failed though each suite passed. Never anything of vitest's own.
 * @param {{ where: string; listed: number; outcomes: readonly SuiteOutcome[]; reported: boolean; code?: number | null }} options
 */
export function reportLines({ where, listed, outcomes, reported, code }) {
  const passed = outcomes.filter((outcome) => outcome.passed).length;
  const ended = code === null ? "a signal" : `code ${code}`;
  const sum = (/** @type {(outcome: SuiteOutcome) => number} */ count) => outcomes.reduce((total, outcome) => total + count(outcome), 0);
  const failedTests = sum((outcome) => outcome.failed);
  const skippedTests = sum((outcome) => outcome.skipped);
  const tests = reported ? ` (tests: ${sum((outcome) => outcome.tests) - failedTests - skippedTests} passed, ${failedTests} failed, ${skippedTests} skipped)` : "";
  const lines = [`Sync suites on ${where}: ${listed} listed, ${outcomes.length} present, ${passed} passed${tests}.`];
  if (outcomes.length === 0) lines.push("- None of the listed suites is present, so none ran.");
  else if (!reported) lines.push(`- vitest wrote no report${code === undefined ? "" : ` (it ended with ${ended})`}.`);
  for (const outcome of outcomes) {
    if (outcome.passed) continue;
    // A suite whose only fault is that it ran no test, in each file or in some of a folder's, says so alone.
    const onlyIdle = outcome.idle > 0 && outcome.failed === 0 && outcome.errors === 0;
    if (!onlyIdle) lines.push(`- ${outcome.suite} did not pass: ${counted(outcome.files, "file", "files")} run, ${outcome.failed} of ${counted(outcome.tests, "test", "tests")} failed.`);
    if (outcome.idle > 0) {
      const inFiles = outcome.files > 1 ? ` in ${outcome.idle} of its ${outcome.files} files` : "";
      lines.push(`- ${outcome.suite} ran no test${inFiles}: ${outcome.skipped} of ${counted(outcome.tests, "test", "tests")} skipped.`);
    }
  }
  if (reported && outcomes.length > 0 && passed === outcomes.length && code !== undefined && code !== 0) lines.push(`- vitest ended with ${ended}, though each present suite passed.`);
  return lines;
}

/**
 * The runner's exit code: vitest's (1 for a signal), and 1 when vitest passed but a present suite did
 * not run or pass, or none was present.
 * @param {number | null} code
 * @param {readonly SuiteOutcome[]} outcomes
 */
export function exitCodeOf(code, outcomes) {
  if (code === null) return 1;
  if (code !== 0) return code;
  return outcomes.length > 0 && outcomes.every((outcome) => outcome.passed) ? 0 : 1;
}

/**
 * PostgreSQL's major and minor version from its server_version_num (170012 is 17.12), or null for
 * anything else (before PostgreSQL 10 the number has three parts).
 * @param {unknown} value
 */
export function versionText(value) {
  const text = typeof value === "number" ? String(value) : value;
  if (typeof text !== "string" || !/^\d{6,}$/.test(text)) return null;
  const number = Number(text);
  if (!Number.isSafeInteger(number)) return null;
  return `${Math.floor(number / 10_000)}.${number % 10_000}`;
}

/**
 * The version of the server `databaseUrl` names, as versionText gives it, on one connection that it
 * ends; TLS as tests/db/helpers.ts has it (none on this machine). Throws when it cannot connect.
 * @param {string} databaseUrl
 */
export async function serverVersion(databaseUrl) {
  const { default: postgres } = await import("postgres");
  const local = databaseUrl.includes("localhost") || databaseUrl.includes("127.0.0.1");
  const sql = postgres(databaseUrl, { max: 1, prepare: false, ssl: local ? false : "require", connect_timeout: 30, onnotice: () => {} });
  try {
    const [row] = await sql`select current_setting('server_version_num') as version`;
    return versionText(row?.version);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

/**
 * Runs the present entries of `suites` with the vitest of `root` and its configuration, prints the
 * report (reportLines) and gives the exit code (exitCodeOf). The report's folder is removed after.
 * @param {{ where: string; suites?: readonly string[]; root?: string; config?: string; env?: Record<string, string | undefined>; print?: (line: string) => void }} options
 */
export async function runSuites({ where, suites = SYNC_SUITES, root = ROOT, config = "vitest.config.mts", env = process.env, print = (line) => console.log(line) }) {
  const present = presentSuites(suites, root);
  if (present.length === 0) {
    for (const line of reportLines({ where, listed: suites.length, outcomes: [], reported: false })) print(line);
    return 1;
  }
  const folder = mkdtempSync(join(tmpdir(), "sync-suites-"));
  try {
    const report = join(folder, "report.json");
    const code = await runLaunch(vitestLaunch({ filters: present, report, env, root, config }));
    /** @type {unknown} */
    let parsed = null;
    try {
      parsed = JSON.parse(readFileSync(report, "utf8"));
    } catch {
      // No report, or not one that parses: nothing of it counts.
    }
    const outcomes = suiteOutcomes(parsed, present, root);
    for (const line of reportLines({ where, listed: suites.length, outcomes, reported: parsed !== null, code })) print(line);
    return exitCodeOf(code, outcomes);
  } finally {
    try {
      rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
    } catch {
      // A folder of the system's temporary files that Windows still holds: left there, never the run's failure.
    }
  }
}

/**
 * The step: on PGlite without TEST_DATABASE_URL; with it, on the database it names, once the host
 * rule takes it and its server answers, its version printed first.
 * @param {Record<string, string | undefined>} [env]
 * @param {(line: string) => void} [print]
 */
export async function main(env = process.env, print = (line) => console.log(line)) {
  const databaseUrl = env.TEST_DATABASE_URL ?? "";
  if (databaseUrl === "") return runSuites({ where: "PGlite", env, print });
  // The harness's own rule, before anything connects or starts (its module loads only here).
  const { databaseHostProblem } = await import("./local-server.mjs");
  const problem = databaseHostProblem(databaseUrl, env);
  if (problem !== null) {
    print(`Sync suites refused: ${problem}.`);
    return 1;
  }
  let version;
  try {
    version = await serverVersion(databaseUrl);
  } catch (error) {
    // Its code alone (ECONNREFUSED, 28P01, 3D000 and the like): a message can name the host.
    const code = /** @type {{ code?: unknown }} */ (error ?? {}).code;
    print(`Sync suites: no connection to the database${typeof code === "string" && /^[A-Z0-9_]{1,40}$/.test(code) ? ` (${code})` : ""}.`);
    return 1;
  }
  const where = version === null ? "PostgreSQL, its version unread" : `PostgreSQL ${version}`;
  print(`The sync suites' database: ${where}.`);
  return runSuites({ where, env, print });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      // Its name alone: a message can hold a value.
      console.log(`Sync suites: the runner failed (${error instanceof Error ? error.name : "not an Error"}).`);
      process.exitCode = 1;
    },
  );
}
