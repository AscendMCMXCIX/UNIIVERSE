import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { databaseHostProblem } from "./local-server.mjs";
import { spawnPowerShell } from "./powershell-test-env.ts";
import { presentSuites, SYNC_SUITES, VITEST_BIN, vitestLaunch } from "./run-sync-suites.mjs";

/*
  The Desktop workflow (.github/workflows/desktop.yml), read as text:
  - it runs when the owner approved it to (D5, 9 Dec 2026): on ready pull requests that touch the
    desktop or what it is built from, and by hand. Never on a push or a schedule (CLAUDE.md §6);
  - its pull requests' path filter holds every file outside apps/desktop that its jobs read;
  - it saves no cache entry of Playwright's Chromium: it restores CI's, so it adds nothing to the
    10 GB the repository's caches share;
  - the native check has a time limit of its own, minutes long, well inside its job's;
  - the package checks (D2 and A7) run only on a run by hand with its package_checks input ticked,
    the BitLocker probe (D4) only with its bitlocker_probe input, and the memory-only prototype (8ac)
    only with its memory_prototype input: every step of theirs is gated on the Windows job's variable
    that only its input sets (PACKAGE_CHECKS, BITLOCKER_PROBE, MEMORY_PROTOTYPE), so a pull request's
    run never has them; each has a time limit of its own; a package check that fails fails the run,
    the probe never does and runs last, after the failure upload; and that upload takes the package
    checks' screenshots and logs only, never a package, an installer or a certificate;
  - the Windows job's limit is 100 minutes on a pull request's run and on every run by hand but three:
    180 with memory_prototype ticked, whose hour of use does not fit in 100, 140 with local_server
    ticked, whose runs took 97 of their 100 before the sync suites and 98 with them (PLAN-phase9 9a,
    K7), and 220 with both, whose parts take about 182 (RV-A-4): that line and the gates are the only
    readers of the inputs;
  - the sync suites (PLAN-phase9 9a, K7 and K8): "Sync tests on PGlite" on every Windows run, right
    after the desktop unit tests, with TEST_DATABASE_URL unset, and "Sync tests on PostgreSQL 17" only
    on a run by hand with local_server ticked, right after the image's PostgreSQL starts, within 15
    minutes, on loopback: both scripts/run-sync-suites.mjs, which starts the root's vitest with Node
    itself and no shell. The path filter names each suite of its list (SYNC_SUITES) whether or not it
    exists yet, and holds the files they read outside its folders (apps/desktop, src/ and the others),
    found by a walk of the suites' imports at any depth (RV-A-2); every tests/db/sync-*.test.ts is
    either on the list or one of 1.0's three, which only the website runs;
  - its Edge driver step takes a driver only of the WebView2 runtime's whole version. The step's own
    script runs here with stand-in drivers wherever PowerShell does, except on Windows, where a
    stand-in msedgedriver.exe cannot be a script (there the native check compares the two versions
    its WebDriver session reports);
  - the native check runs in both of its modes, each in a step of its own with its own limit, driver
    log and screenshot (which the failure upload takes), on the same condition, so that neither's
    failure skips the other: the test shell's (--build test), then the release shell's (its default
    mode), inside the WebDriver builds of both shells (one step, scripts/build-shells.mjs --webdriver);
  - the local server's checks (PLAN-phase8 8b, K9) run only on a run by hand with its local_server
    input ticked, as the package checks do with theirs: the image's PostgreSQL 17 started, the
    website's production build (pnpm build), and the server check (scripts/server-check.mjs) against
    next start on a database of its own, on loopback. Every step of either job that runs pnpm build,
    the server check or a local mode of the native check (--server local, 8c) is one of them, so a
    pull request's run never builds the website. Each has a limit of its own, 15 minutes at most;
    they come right after the native checks and before the package checks, which turn Defender's
    real-time protection on (A7).
  - the Windows 11 Arm job (the owner's approval of 12 Dec 2026: optional, by hand, free runners;
    Windows x64 stays the primary target) runs only on a run by hand with its windows_11_arm input
    ticked, never on a pull request: D4's probe alone, on GitHub's windows-11-arm runner, with a time
    limit of its own and no permission wider than the workflow's. It builds nothing, no job needs it,
    and the other jobs' conditions and order are as they were.
  - the registry proxy tests (src-tauri/tests/proxy_windows.rs, PLAN-phase8.md 8l) run on every
    Windows run, in a step right after the shell's tests that alone sets UNIIVERSE_REGISTRY_PROXY_TEST,
    their consent to change the current user's proxy settings; the step after it puts those settings
    back whatever happened (if: always()).
*/

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (file: string) => readFileSync(join(repo, file), "utf8").replace(/\r\n/g, "\n");
const WORKFLOW = read(".github/workflows/desktop.yml");
const LINES = WORKFLOW.split("\n");

const indentOf = (line: string) => line.search(/\S/);
const isContent = (line: string) => line.trim() !== "" && !line.trim().startsWith("#");
/** The first line equal to `text` at or after line `from`. */
function lineOf(text: string, from = 0): number {
  const at = LINES.findIndex((line, i) => i >= from && line === text);
  expect(at, text).toBeGreaterThan(-1);
  return at;
}
/** The lines under the key on line `start`: each later line until one as shallow as it (comments and blank lines kept). */
function under(start: number): string[] {
  const indent = indentOf(LINES[start]!);
  const body: string[] = [];
  for (const line of LINES.slice(start + 1)) {
    if (isContent(line) && indentOf(line) <= indent) break;
    body.push(line);
  }
  return body;
}
/** The keys directly under the key on line `start`. */
function keysUnder(start: number): string[] {
  const body = under(start).filter(isContent);
  const depth = Math.min(...body.map(indentOf));
  return body.filter((line) => indentOf(line) === depth).map((line) => line.trim().replace(/:.*$/, ""));
}
/** The script of the `run: |` block on line `run`, as the runner gets it: the block ends at the first line as shallow as `run:`, a comment included. */
function script(run: number): string {
  const indent = indentOf(LINES[run]!);
  const body: string[] = [];
  for (const line of LINES.slice(run + 1)) {
    if (line.trim() !== "" && indentOf(line) <= indent) break;
    body.push(line);
  }
  const margin = Math.min(...body.filter((line) => line.trim() !== "").map(indentOf));
  return body.map((line) => line.slice(margin)).join("\n");
}
/** The steps of the job on line `job`, each its first line and its lines, comments left out. */
function stepsOf(job: number): { first: string; lines: string[] }[] {
  const steps: { first: string; lines: string[] }[] = [];
  for (const line of under(lineOf("    steps:", job)).filter(isContent)) {
    if (line.startsWith("      - ")) steps.push({ first: line, lines: [line] });
    else steps.at(-1)?.lines.push(line);
  }
  return steps;
}
/** GitHub's path filter, for the patterns this workflow uses: "**" is any characters, "*" any but "/". */
function filterMatches(pattern: string, path: string): boolean {
  const escape = (text: string) => text.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  const source = pattern
    .split("**")
    .map((part) => part.split("*").map(escape).join("[^/]*"))
    .join(".*");
  return new RegExp(`^${source}$`).test(path);
}

/**
 * The repository's file that a module's import names: relative to the module, or under src/ for "@/"
 * (tsconfig.json's paths, which the root's vitest takes), with TypeScript's and Node's endings and a
 * folder's index; null for a package or a built-in, which the install's files stand for in the filter.
 * One it cannot find fails the walk: a gap of the walk's, never a file left out of it.
 */
function importTarget(root: string, from: string, specifier: string): string | null {
  // Vite's suffixes (?raw and the like) name the file before them.
  const name = specifier.split("?")[0]!;
  const base = name.startsWith("@/") ? join(root, "src", name.slice(2)) : /^\.\.?(\/|$)/.test(name) ? join(dirname(from), name) : null;
  if (base === null) return null;
  const endings = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".json"];
  const candidates = [base, base.replace(/\.([mc]?)js(x?)$/, ".$1ts$2"), ...endings.map((ending) => `${base}${ending}`), ...endings.map((ending) => join(base, `index${ending}`))];
  const found = candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile());
  if (found === undefined) throw new Error(`the import walk cannot resolve ${specifier} in ${relative(root, from)}`);
  return found;
}
/**
 * The files under `root` that `entries` read through their imports at any depth, the entries among
 * them, each a path from `root` with /: static and dynamic imports, re-exports and type imports, as
 * TypeScript's own scan finds them (so none in a comment or a string).
 */
function importWalk(root: string, entries: readonly string[]): string[] {
  const seen = new Set<string>();
  const queue = entries.map((entry) => join(root, entry));
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    // JSON and the other files a module can import import nothing themselves.
    if (!/\.[cm]?[jt]sx?$/.test(file)) continue;
    for (const { fileName } of ts.preProcessFile(readFileSync(file, "utf8"), true, true).importedFiles) {
      const target = importTarget(root, file, fileName);
      if (target !== null) queue.push(target);
    }
  }
  return [...seen].map((file) => relative(root, file).split(sep).join("/")).sort();
}
/** Where the sync suites' step's vitest starts: its configuration, and each present entry of the list (a folder's test files, under it). */
function syncStepEntries(root: string): string[] {
  const testsUnder = (folder: string) =>
    readdirSync(join(root, folder), { recursive: true })
      .map((name) => String(name).split(sep).join("/"))
      .filter((name) => name.endsWith(".test.ts"))
      .map((name) => `${folder}${name}`);
  return ["vitest.config.mts", ...presentSuites(SYNC_SUITES, root).flatMap((suite) => (suite.endsWith("/") ? testsUnder(suite) : [suite]))];
}

const ON = lineOf("on:");
const PULL_REQUEST = lineOf("  pull_request:", ON);
const PATHS = under(lineOf("    paths:", PULL_REQUEST))
  .filter(isContent)
  .map((line) => line.trim().replace(/^- /, "").replace(/^"(.*)"$/, "$1"));
const JOBS = lineOf("jobs:");
/** The Windows job's native checks, in order: the test shell's (--build test), then the release shell's (its default mode). */
const NATIVE_CHECKS = ["Native check of the test shell (tauri-driver, WebView2)", "Native check (tauri-driver, WebView2)"] as const;

/** Files outside apps/desktop that the Desktop jobs read, each with what reads it. */
const INPUTS: Record<string, string> = {
  "src/app/layout.tsx": "the web code the desktop compiles (ADR 0003), one file for the folder",
  "drizzle/0000_init.sql": "the migrations the local database runs, one file for the folder",
  "postcss.config.mjs": "Vite's PostCSS configuration: apps/desktop has none, so Vite searches up to the root's",
  "tsconfig.json": "the TypeScript configuration Vite's transform reads for the web's files under src/",
  "e2e/ddragon-version.ts": "the Data Dragon pin of the demo database image (scripts/ensure-demo-image.mjs)",
  ".env.example": "the server's environment names, which both builds define (build/env.ts) and the release scan looks for",
  "public/resource-icons/op.gg.png": "the web's resource icons, which both desktop builds emit and check against RESOURCE_ICON_ASSETS (build/resource-icons.ts), one file for the folder",
  "package.json": "the install",
  "pnpm-lock.yaml": "the install",
  "pnpm-workspace.yaml": "the install",
  ".npmrc": "the install's settings",
  ".gitattributes": "the line endings of the Windows checkout",
  ".github/workflows/desktop.yml": "the workflow itself",
  // The sync suites' step (PLAN-phase9 9a, K7): today's suites, by name like every suite of the
  // list (the filter's own case below holds the names of those not written yet), and what they read
  // outside apps/desktop and src/.
  "vitest.config.mts": "the root's vitest configuration, which the sync suites' step runs them with (its tsconfigPaths and its include list)",
  "tests/db/helpers.ts": "testDb, each sync suite's database: PGlite, or a throw-away one where TEST_DATABASE_URL points",
  "tests/db/desktop-copy-harness.ts": "the desktop's copy for the sync suites (tests/db/sync-protocol.test.ts imports it)",
  "tests/db/sync-catalogue.test.ts": "a sync suite of the list (SYNC_SUITES), run by the sync suites' steps",
  "tests/db/sync-protocol.test.ts": "a sync suite of the list (SYNC_SUITES), run by the sync suites' steps",
  // RV-A-5: phase 8's gap, found by 9a. local-server.mjs imports it, so the desktop unit tests read it
  // on every run (local-server.test.ts, this file, run-sync-suites.test.ts) and the sync suites'
  // PostgreSQL 17 step runs it (run-sync-suites.mjs imports local-server.mjs).
  "scripts/migrations-embedding.ts": "the website's migration-embedding rule, which local-server.mjs imports (its embeddedMigrations): the desktop unit tests and the sync suites' PostgreSQL 17 step read it",
};
/** The inputs of a run by hand, each a boolean off unless ticked, with what it adds. */
const DISPATCH_INPUTS: Record<string, string> = {
  package_checks: "the package checks (D2's MSIX check and A7's standard-user install) in the Windows job",
  bitlocker_probe: "D4's BitLocker probe, the Windows job's last step before its upload",
  local_server:
    "the local server's checks (8b, K9): the image's PostgreSQL 17 with the sync suites on it (PLAN-phase9 9a), the website's production build and the server check against next start, then the native check's local modes A and B on the disk pass's BitLocker volume (8c, K18), in the Windows job",
  memory_prototype: "8ac's memory-only prototype in the Windows job's test shell: starts both ways and an hour of use",
  windows_11_arm: "D4's probe again, in a job of its own on GitHub's Windows 11 Arm runner (the app's tests stay on Windows x64)",
};
/** The Windows 11 Arm job (approved 12 Dec 2026): its id, and its whole condition, true only on a run by hand with windows_11_arm ticked. */
const ARM = "windows-11-arm";
const ARM_IF = "    if: github.event_name == 'workflow_dispatch' && inputs.windows_11_arm";
/** The condition of the jobs that were there before it: every run but a draft pull request's. */
const NOT_DRAFT = "    if: github.event_name != 'pull_request' || !github.event.pull_request.draft";
/** The probe's command, the same in the Windows job and the Windows 11 Arm job: Windows PowerShell, no profile, no prompts. */
const PROBE_RUN = "        run: powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File apps\\desktop\\scripts\\bitlocker-probe.ps1";
/** The Windows job's package-check steps, in order: each gated on PACKAGE_CHECKS, which only package_checks sets. */
const PACKAGE_STEPS = ["release-kept", "msix-pack", "msix-run", "standard-user", "package-cleanup"];
/** What marks a step as the package checks': their scripts, their folder, their gate. */
const PACKAGE_MARKS = ["package-check.ps1", "package-check.mjs", "standard-user-check.ps1", "standard-user-session.ps1", "RUNNER_TEMP\\package-check", "PACKAGE_CHECKS"];
/** The BitLocker probe's step (D4): gated on BITLOCKER_PROBE, which only bitlocker_probe sets. */
const PROBE_STEPS = ["bitlocker-probe"];
/** What marks a step as the probe's: its script, its gate. */
const PROBE_MARKS = ["bitlocker-probe.ps1", "BITLOCKER_PROBE"];
/**
 * The local server's steps (8b and 8c, K9 and K18), in order: each gated on LOCAL_SERVER, which only
 * local_server sets. The sync suites on the image's PostgreSQL 17 come right after its start
 * (PLAN-phase9 9a, K7). The disk pass's volume is mounted before local mode A and removed after local
 * mode B.
 */
const LOCAL_SERVER_STEPS = ["postgres", "sync-postgres", "web-build", "server-check", "disk-pass", "local-a", "local-b", "disk-cleanup"];
/** What marks a step as the local server's: the website's build, the server check and the harness, a local mode of the native check (8c), the disk pass's script, the image's PostgreSQL service, the check's and the sync suites' database URLs, their gate. */
const LOCAL_SERVER_MARKS = ["pnpm build", "server-check", "local-server.mjs", "--server local", "disk-pass.ps1", "postgresql-x64-17", "CHECK_DATABASE_URL", "TEST_DATABASE_URL", "LOCAL_SERVER"];
/** The steps that reach the database through the check's URL: the server check and both local modes, each with the same URL in its own env. */
const DATABASE_STEPS = ["server-check", "local-a", "local-b"];
/** The sync suites' steps (PLAN-phase9 9a, K7): on PGlite on every Windows run, and on the image's PostgreSQL 17 (TEST_DATABASE_URL in its own env) only with local_server ticked. */
const SYNC_PGLITE = "sync-pglite";
const SYNC_POSTGRES = "sync-postgres";
/** Both run the list with the root's vitest through this script, from the repository's root. */
const SYNC_RUN = "node apps/desktop/scripts/run-sync-suites.mjs";
/**
 * The suites whose names start with sync- but that test 1.0's Riot account sync, not the desktop's
 * replication (PLAN-phase9 fact 2): the website's database tests, which CI runs. They are neither on
 * the list nor in the path filter.
 */
const ONE_ZERO_SYNC_SUITES: Record<string, string> = {
  "tests/db/sync-deadlines.test.ts": "1.0's Riot account sync: request deadlines (the website's database tests, which CI runs)",
  "tests/db/sync-leases.test.ts": "1.0's Riot account sync: one sync per account at a time (the website's database tests, which CI runs)",
  "tests/db/sync-overlap.test.ts": "1.0's Riot account sync: syncs of one account never overlap (the website's database tests, which CI runs)",
};
/** The memory-only prototype's step (8ac): gated on MEMORY_PROTOTYPE, which only memory_prototype sets. */
const MEMORY_STEPS = ["memory-prototype"];
/** What marks a step as the prototype's: its scripts, its data, its gate. */
const MEMORY_MARKS = ["memory-prototype.mjs", "memory-data", "make-scale-data", "MEMORY_PROTOTYPE"];
/**
 * Each input's one step reader, a variable of the Windows job, with the steps gated on it (in order),
 * what marks a step as theirs, and the longest limit one of its steps may have: minutes long, and for
 * the prototype its hour of use with its starts and data.
 */
const GATES = [
  { input: "package_checks", variable: "PACKAGE_CHECKS", steps: PACKAGE_STEPS, marks: PACKAGE_MARKS, longest: 30 },
  { input: "bitlocker_probe", variable: "BITLOCKER_PROBE", steps: PROBE_STEPS, marks: PROBE_MARKS, longest: 30 },
  { input: "local_server", variable: "LOCAL_SERVER", steps: LOCAL_SERVER_STEPS, marks: LOCAL_SERVER_MARKS, longest: 15 },
  { input: "memory_prototype", variable: "MEMORY_PROTOTYPE", steps: MEMORY_STEPS, marks: MEMORY_MARKS, longest: 90 },
];
/**
 * The Windows job's limit: 100 minutes on a pull request's run and on every run by hand but three.
 * One with memory_prototype ticked has 180 (the job takes about 74 minutes, the prototype's step about
 * 75, limited to 90); one with local_server ticked has 140 (phase 8's last took 97 of its 100 minutes,
 * run 50624844559, and 9a's baseline 98 with the sync suites on PGlite and on PostgreSQL 17, run
 * 50646132035: K7, and the kickoff answers' §6.2, raise a dispatched run's limit within 15 minutes of
 * it); one with both ticked has 220 (RV-A-4: the job, the package checks, the probe, the local server's
 * steps and the prototype take about 74, 3, 6, 24 and 75 minutes, about 182 with every input ticked,
 * so 180 would cut it short; the steps' own limits add up to more than GitHub's maximum, so such a run
 * is best split in two). With the Windows 11 Arm job's condition, one of the two readers of an input
 * outside the gates.
 */
const JOB_LIMIT =
  "    timeout-minutes: ${{ github.event_name == 'workflow_dispatch' && inputs.memory_prototype && inputs.local_server && 220 || github.event_name == 'workflow_dispatch' && inputs.memory_prototype && 180 || github.event_name == 'workflow_dispatch' && inputs.local_server && 140 || 100 }}";
/** GitHub's longest time for a job on its own runners (6 hours): no limit may ask for more. */
const GITHUB_JOB_MAXIMUM = 360;
/** A gate's line in the Windows job's env: true only on a run by hand with its input ticked. */
const gateLine = (gate: (typeof GATES)[number]) => `      ${gate.variable}: \${{ github.event_name == 'workflow_dispatch' && inputs.${gate.input} }}`;
/** The Windows job's registry proxy test (PLAN-phase8.md 8l), then the step that puts the proxy settings back. */
const REGISTRY_PROXY = ["      - id: registry-proxy", "      - id: registry-proxy-restore"] as const;
/** The one line that lets tests/proxy_windows.rs change the current user's proxy settings. */
const REGISTRY_CONSENT = '          UNIIVERSE_REGISTRY_PROXY_TEST: "1"';
/** Files only the website, its tests or the docs read, each with what reads it: a change to them alone runs no Desktop job. */
const NOT_INPUTS: Record<string, string> = {
  "docs/2.0/PLAN.md": "the plan, read by people",
  "README.md": "the repository's readme, read by people",
  "e2e/team.spec.ts": "the website's browser specs, which CI runs",
  "tests/db/desktop-read-paths.test.ts": "the website's database tests, which CI runs",
  ...ONE_ZERO_SYNC_SUITES,
  "next.config.ts": "the website's build settings, read only by the dispatch-only steps (pnpm build, for the server check), which a pull request's run never has",
  "playwright.config.ts": "the website's browser specs' settings (the desktop's specs have their own)",
  ".github/workflows/ci.yml": "CI's own workflow",
  "public/riot.txt": "the website's public files, served by next start only in the dispatch-only steps",
};

describe("the Desktop workflow", () => {
  it("runs on ready pull requests and by hand only (D5), never on a push or a schedule", () => {
    expect(keysUnder(ON)).toEqual(["pull_request", "workflow_dispatch"]);
    expect(keysUnder(PULL_REQUEST)).toEqual(["types", "paths"]);
    expect(under(PULL_REQUEST)).toContain("    types: [opened, synchronize, reopened, ready_for_review]");
    // By hand: the run is the branch as it stands, with inputs that are booleans off unless ticked.
    const dispatch = lineOf("  workflow_dispatch:", ON);
    expect(keysUnder(dispatch)).toEqual(["inputs"]);
    const inputs = lineOf("    inputs:", dispatch);
    expect(keysUnder(inputs)).toEqual(Object.keys(DISPATCH_INPUTS));
    for (const [name, why] of Object.entries(DISPATCH_INPUTS)) {
      const input = lineOf(`      ${name}:`, inputs);
      expect(keysUnder(input), `${name}: ${why}`).toEqual(["description", "type", "default"]);
      expect(under(input)).toContain("        type: boolean");
      expect(under(input)).toContain("        default: false");
    }
    // Three jobs, in this order: the two that skip draft pull requests (a run by hand is not a pull
    // request), each with that condition alone, as before the third; then the Windows 11 Arm job, by
    // hand only (its own test, below).
    expect(keysUnder(JOBS)).toEqual(["linux", "windows", ARM]);
    for (const job of ["linux", "windows"]) {
      expect(under(lineOf(`  ${job}:`, JOBS)).filter((line) => line.startsWith("    if: ")), job).toEqual([NOT_DRAFT]);
    }
  });

  it("its pull requests' path filter holds every file outside apps/desktop its jobs read, and none only the website reads", () => {
    expect(filterMatches("src/**", "src/app/a/b.tsx")).toBe(true);
    expect(filterMatches("apps/desktop/**", "apps/desktopx/a.ts")).toBe(false);
    expect(filterMatches("*.md", "docs/a.md")).toBe(false);
    for (const pattern of PATHS) expect(pattern, "a pattern of plain names, * and ** only").toMatch(/^[\w./*-]+$/);
    expect(PATHS).toContain("apps/desktop/**");
    for (const [file, why] of Object.entries(INPUTS)) {
      expect(existsSync(join(repo, file)), `${file} exists`).toBe(true);
      expect(PATHS.some((pattern) => filterMatches(pattern, file)), `${file}: ${why}`).toBe(true);
    }
    for (const [file, why] of Object.entries(NOT_INPUTS)) expect(PATHS.some((pattern) => filterMatches(pattern, file)), `${file}: ${why}`).toBe(false);
  });

  it("names each sync suite of the list in its path filter, whether or not it exists yet (PLAN-phase9 9a, K7)", () => {
    // The list names the suites the plan's sub-steps add before they exist, so that none of those
    // sub-steps edits this workflow or this test (K9): the filter holds them already.
    expect(SYNC_SUITES).toContain("src/sync/");
    for (const suite of SYNC_SUITES) {
      if (suite.endsWith("/")) {
        // A folder of the web code the desktop compiles: its tests are in the filter with it.
        expect(PATHS.some((pattern) => filterMatches(pattern, `${suite}any.test.ts`)), suite).toBe(true);
      } else {
        // A database suite by its own name, never by a pattern, which would take in 1.0's sync suites
        // (NOT_INPUTS) and run both Desktop jobs on changes only the website reads.
        expect(PATHS, suite).toContain(suite);
      }
    }
  });

  it("runs every tests/db/sync-*.test.ts that tests the desktop's replication on Windows: each is on the list, or one of 1.0's with its reason", () => {
    // The list itself: src/sync/ and tests/db's replication suites, each once.
    for (const suite of SYNC_SUITES) expect(suite).toMatch(/^(src\/sync\/|tests\/db\/sync-[a-z0-9-]+\.test\.ts)$/);
    expect(new Set(SYNC_SUITES).size).toBe(SYNC_SUITES.length);
    const present = readdirSync(join(repo, "tests", "db"))
      .filter((name) => /^sync-.*\.test\.ts$/.test(name))
      .map((name) => `tests/db/${name}`);
    expect(present.length).toBeGreaterThan(0);
    for (const file of present) {
      const listed = SYNC_SUITES.includes(file);
      const oneZero = file in ONE_ZERO_SYNC_SUITES;
      expect(listed || oneZero, `${file}: a replication suite goes on run-sync-suites.mjs's list; a suite of 1.0's account sync into ONE_ZERO_SYNC_SUITES, with its reason`).toBe(true);
      expect(listed && oneZero, `${file}: on the list and 1.0's at once`).toBe(false);
    }
    // 1.0's three exist, stay off the list and out of the filter (NOT_INPUTS has each).
    for (const [file, why] of Object.entries(ONE_ZERO_SYNC_SUITES)) {
      expect(existsSync(join(repo, file)), file).toBe(true);
      expect(SYNC_SUITES, `${file}: ${why}`).not.toContain(file);
      expect(NOT_INPUTS[file], file).toBe(why);
    }
  });

  it("holds in its path filter, and in INPUTS, each file outside its folders that the sync suites' vitest reads: its configuration and what the suites import at any depth (RV-A-2)", () => {
    const read = importWalk(repo, syncStepEntries(repo));
    // The walk follows the suites' relative and @/ imports into the code they test, and on from there.
    expect(read).toEqual(expect.arrayContaining(["vitest.config.mts", "tests/db/sync-catalogue.test.ts", "tests/db/helpers.ts", "src/sync/catalogue.ts", "src/sync/apply.test.ts"]));
    // The filter's folders (apps/desktop/**, src/**, drizzle/** and the others) hold their files. Every
    // other file is in the filter by name and, but for the listed suites (each named in the filter
    // whether or not it exists, by its own case), in INPUTS with what reads it. A later sub-step's
    // fixture outside them (K9 lets none of them edit this test or the workflow) fails here, rather
    // than leaving a pull request that changes only that fixture without a Desktop run.
    const folders = PATHS.filter((pattern) => pattern.endsWith("/**"));
    const outside = read.filter((file) => !folders.some((pattern) => filterMatches(pattern, file)));
    const unlisted = outside.filter((file) => !PATHS.some((pattern) => filterMatches(pattern, file)) || (!SYNC_SUITES.includes(file) && !(file in INPUTS)));
    expect(unlisted, "files the sync suites' step reads, missing from the path filter or INPUTS").toEqual([]);
  });

  it("walks static and dynamic imports, re-exports, type imports and @/ paths at any depth, past packages, and fails on an import it cannot resolve (the walk of the case above)", () => {
    const root = mkdtempSync(join(tmpdir(), "desktop-import-walk-"));
    const write = (file: string, text: string) => {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    };
    try {
      write("tests/db/sync-a.test.ts", 'import { x } from "./zz-fixture";\nimport type { T } from "./zz-types";\nimport { it } from "vitest";\nimport { join } from "node:path";\n// import "./zz-comment";\nconst later = () => import("./zz-later.js");\n');
      write("tests/db/zz-fixture.ts", 'export * from "@/sync/b";\nexport const x = 1;\n');
      write("tests/db/zz-types.ts", "export type T = number;\n");
      write("tests/db/zz-later.ts", 'import table from "../../data/table.json";\nimport sql from "../../data/0001.sql?raw";\n');
      write("tests/db/zz-comment.ts", "export {};\n");
      write("data/table.json", "{}\n");
      write("data/0001.sql", "select 1;\n");
      write("src/sync/b/index.ts", 'export { y } from "../../../scripts/deep.mjs";\n');
      write("scripts/deep.mjs", "export const y = 2;\n");
      expect(importWalk(root, ["tests/db/sync-a.test.ts"])).toEqual([
        "data/0001.sql",
        "data/table.json",
        "scripts/deep.mjs",
        "src/sync/b/index.ts",
        "tests/db/sync-a.test.ts",
        "tests/db/zz-fixture.ts",
        "tests/db/zz-later.ts",
        "tests/db/zz-types.ts",
      ]);
      write("tests/db/sync-b.test.ts", 'import "./zz-missing";\n');
      expect(() => importWalk(root, ["tests/db/sync-b.test.ts"])).toThrow("the import walk cannot resolve ./zz-missing");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("limits the Windows job to 100 minutes but on a run by hand with local_server (140), memory_prototype (180) or both (220) ticked, within GitHub's maximum", () => {
    const windows = lineOf("  windows:", JOBS);
    expect(under(windows).filter((line) => line.startsWith("    timeout-minutes: "))).toEqual([JOB_LIMIT]);
    // The limit as GitHub works it out: == compares, && and || give one of their operands, as in
    // JavaScript, and && comes first. A pull request's run has no inputs.
    const expression = JOB_LIMIT.match(/^ {4}timeout-minutes: \$\{\{ (.+) \}\}$/)?.[1] ?? "";
    const limitOf = (event: string, ticked: string[] = []) =>
      expression
        .split(" || ")
        .map((part) =>
          part
            .split(" && ")
            .map((term): boolean | number => {
              if (term === "github.event_name == 'workflow_dispatch'") return event === "workflow_dispatch";
              if (term.startsWith("inputs.")) return event === "workflow_dispatch" && ticked.includes(term.slice("inputs.".length));
              if (/^\d+$/.test(term)) return Number(term);
              throw new Error(`a term the limit is not to have: ${term}`);
            })
            .reduce((left, right) => (left ? right : left)),
        )
        .reduce((left, right) => (left ? left : right));
    expect(limitOf("pull_request")).toBe(100);
    expect(limitOf("pull_request", ["local_server", "memory_prototype"])).toBe(100);
    expect(limitOf("workflow_dispatch")).toBe(100);
    for (const input of ["package_checks", "bitlocker_probe", "windows_11_arm"]) expect(limitOf("workflow_dispatch", [input]), input).toBe(100);
    // Phase 8's last run with local_server took 97 of its 100 minutes (run 50624844559), before the
    // sync suites' steps, and 9a's baseline 98 with them (run 50646132035): K7 and the kickoff
    // answers' §6.2 raise a dispatched run's limit once it is within 15 minutes of it, and a pull
    // request's run (about 74 minutes in that run) keeps 100.
    expect(limitOf("workflow_dispatch", ["local_server"])).toBe(140);
    expect(limitOf("workflow_dispatch", ["local_server", "package_checks"])).toBe(140);
    expect(limitOf("workflow_dispatch", ["memory_prototype"])).toBe(180);
    // Both ticked (RV-A-4): the steps take about 74, 3, 6, 24 and 75 minutes, about 182 with every
    // input ticked (run 50646132035 and 8ac's), which 180 does not hold; 220 does, within the maximum.
    expect(limitOf("workflow_dispatch", ["memory_prototype", "local_server"])).toBe(220);
    expect(limitOf("workflow_dispatch", ["memory_prototype", "local_server", "package_checks", "bitlocker_probe"])).toBe(220);
    expect(limitOf("workflow_dispatch", ["memory_prototype", "package_checks", "bitlocker_probe"])).toBe(180);
    // Within GitHub's maximum (K7; RV-A-3), read from the line itself: every limit it gives, on either
    // event with any set of the inputs ticked, is a whole number of minutes from 1 to the maximum, and
    // so is every number it holds (its only numbers are its limits, a branch no input reaches among
    // them). A raise past the maximum, made here and in the workflow together as K7 has it, fails here.
    const ticks = Object.keys(DISPATCH_INPUTS).reduce<string[][]>((sets, input) => [...sets, ...sets.map((set) => [...set, input])], [[]]);
    expect(ticks).toHaveLength(2 ** Object.keys(DISPATCH_INPUTS).length);
    for (const event of ["pull_request", "workflow_dispatch"]) {
      for (const ticked of ticks) {
        const limit = limitOf(event, ticked);
        const within = typeof limit === "number" && Number.isInteger(limit) && limit >= 1 && limit <= GITHUB_JOB_MAXIMUM;
        expect(within, `${event}, ${ticked.join(" and ") || "no input"} ticked: a limit of ${String(limit)}`).toBe(true);
      }
    }
    const numbers = (expression.match(/\b\d+\b/g) ?? []).map(Number);
    expect(numbers.length).toBeGreaterThan(0);
    for (const number of numbers) expect(number, "a number of the job's limit").toBeLessThanOrEqual(GITHUB_JOB_MAXIMUM);
  });

  it("ends a native check that hangs within minutes, not at its job's limit (run 48483374917 waited 50 minutes on one)", () => {
    const windows = lineOf("  windows:", JOBS);
    /** The timeout-minutes of a job's or a step's own lines. */
    const limit = (lines: string[], indent: string) => Number(lines.find((line) => line.startsWith(`${indent}timeout-minutes: `))?.slice(indent.length + "timeout-minutes: ".length));
    // The job's own limit has its case below (JOB_LIMIT); each native check's is minutes inside it.
    for (const name of NATIVE_CHECKS) {
      const step = lineOf(`      - name: ${name}`, windows);
      const check = limit(under(step), "        ");
      expect(under(step).join("\n"), name).toContain("run: node scripts/native-check.mjs ");
      expect(check, name).toBeGreaterThan(0);
      expect(check, name).toBeLessThanOrEqual(15);
    }
  });

  it("runs the native check in both of its modes, each in its own shell's WebDriver build, each whatever the other's outcome", () => {
    const windows = lineOf("  windows:", JOBS);
    /** A step's own lines, comments left out. */
    const stepLines = (first: string) => under(lineOf(first, windows)).filter(isContent);
    // One step builds both shells' WebDriver builds: the test shell first, then the release shell,
    // which then is target/release/uniiverse.exe as before (scripts/build-shells.mjs, its own tests).
    const build = stepLines("      - id: webdriver-build");
    expect(build).toContain("        working-directory: apps/desktop");
    expect(build).toContain("        run: node scripts/build-shells.mjs --webdriver");
    expect(WORKFLOW).not.toContain("scripts/webdriver-build.mjs");
    // Each mode in its own step: the test shell's (--build test), then the release shell's (the default
    // mode, with no --build or --build release), on the same condition, so one's failure skips neither.
    const [testCheck, releaseCheck] = NATIVE_CHECKS.map((name) => stepLines(`      - name: ${name}`));
    expect(lineOf(`      - name: ${NATIVE_CHECKS[0]}`, windows)).toBeLessThan(lineOf(`      - name: ${NATIVE_CHECKS[1]}`, windows));
    const condition = "        if: ${{ !cancelled() && steps.webdriver-build.outcome == 'success' && steps.tauri-driver.outcome == 'success' && steps.edge-driver.outcome == 'success' }}";
    const runOf = (lines: string[]) => lines.find((line) => line.startsWith("        run: "))!;
    for (const lines of [testCheck!, releaseCheck!]) {
      expect(lines).toContain(condition);
      expect(lines).toContain("        working-directory: apps/desktop");
      expect(lines).toContain("        shell: pwsh");
      expect(lines.filter((line) => line.startsWith("        run: "))).toHaveLength(1);
    }
    expect(runOf(testCheck!)).toContain("run: node scripts/native-check.mjs --build test ");
    expect(runOf(releaseCheck!)).not.toMatch(/--build (?!release\b)/);
    // Each its own driver log and screenshot, both taken by the failure upload.
    const files = [
      ["msedgedriver-test.log", "native-check-test.png"],
      ["msedgedriver.log", "native-check.png"],
    ] as const;
    const paths = under(lineOf("          path: |", lineOf("      - uses: actions/upload-artifact@v7", windows)))
      .filter(isContent)
      .map((line) => line.trim());
    for (const [i, lines] of [testCheck!, releaseCheck!].entries()) {
      const [log, screenshot] = files[i]!;
      expect(runOf(lines)).toContain(`--driver-log "$env:RUNNER_TEMP\\${log}"`);
      expect(runOf(lines)).toContain(`--screenshot "$env:RUNNER_TEMP\\${screenshot}"`);
      expect(paths).toContain(`\${{ runner.temp }}/${log}`);
      expect(paths).toContain(`\${{ runner.temp }}/${screenshot}`);
    }
  });

  it("runs the package checks, the BitLocker probe, the local server's checks and the memory-only prototype only by hand, each with its own input ticked, never on a pull request", () => {
    const windows = lineOf("  windows:", JOBS);
    // Each input has its gate, and each gate its input: package_checks and bitlocker_probe a variable
    // of the Windows job's, windows_11_arm the Windows 11 Arm job's own condition.
    expect([...GATES.map((gate) => gate.input), "windows_11_arm"]).toEqual(Object.keys(DISPATCH_INPUTS));
    // The gates are the Windows job's whole env (comments aside): each true only on a run by hand with
    // its input ticked. A pull request's run has no inputs, and its event is not workflow_dispatch.
    expect(under(lineOf("    env:", windows)).filter(isContent)).toEqual(GATES.map(gateLine));
    // The inputs are read there, in the job's limit (JOB_LIMIT, which reads memory_prototype and
    // local_server, as their gates do) and in the Windows 11 Arm job's condition, nowhere else.
    const content = LINES.filter(isContent);
    expect(content.filter((line) => /\binputs\b(?!:)/.test(line))).toEqual([JOB_LIMIT, ...GATES.map(gateLine), ARM_IF]);
    const steps = stepsOf(windows);
    for (const gate of GATES) {
      // Set there and nowhere else (no workflow, job or step env, no GITHUB_ENV write), and otherwise
      // named in step conditions only.
      expect(content.filter((line) => new RegExp(`${gate.variable}\\s*(:|=(?!=))`).test(line)), gate.variable).toEqual([gateLine(gate)]);
      expect(content.filter((line) => line.includes(gate.variable)).every((line) => line === gateLine(gate) || line.startsWith("        if: ")), gate.variable).toBe(true);
      // Its steps: each step of the Windows job (its lines, comments left out) that names its
      // scripts, its folder or its variable is one of the gate's steps, in that order.
      const marked = steps.filter((step) => step.lines.some((line) => gate.marks.some((mark) => line.includes(mark))));
      expect(marked.map((step) => step.first), gate.variable).toEqual(gate.steps.map((id) => `      - id: ${id}`));
      for (const step of marked) {
        const ifs = step.lines.filter((line) => line.trimStart().startsWith("if: "));
        // Gated first on its variable, in a condition of && only, so nothing can run it without it.
        expect(ifs, step.first).toHaveLength(1);
        expect(ifs[0], step.first).toMatch(new RegExp(`^        if: \\$\\{\\{ !cancelled\\(\\) && env\\.${gate.variable} == 'true'( && [^|]+)? \\}\\}$`));
        expect(ifs[0], step.first).not.toMatch(/\|\||always\(\)|failure\(\)/);
        // A limit of its own, minutes long (the prototype's: its hour, its starts and its data).
        const limit = Number(step.lines.find((line) => line.startsWith("        timeout-minutes: "))?.slice("        timeout-minutes: ".length));
        expect(limit, step.first).toBeGreaterThan(0);
        expect(limit, step.first).toBeLessThanOrEqual(gate.longest);
      }
    }
    expect(under(lineOf("  linux:", JOBS)).filter((line) => /PACKAGE_CHECKS|BITLOCKER_PROBE|LOCAL_SERVER|MEMORY_PROTOTYPE|package-check|standard-user|bitlocker|pnpm build|server-check|local-server|--server local|disk-pass|postgresql|CHECK_DATABASE_URL|TEST_DATABASE_URL|memory-prototype|memory-data|make-scale-data/i.test(line))).toEqual([]);
    expect(under(windows)).toContain(JOB_LIMIT);
  });

  it("builds the website and runs the server check only by hand with local_server ticked, after the native checks and before Defender is turned on, against a database on loopback", () => {
    const windows = lineOf("  windows:", JOBS);
    // Every step of either job that runs the website's build, the server check or a local mode of the
    // native check carries the dispatch condition: LOCAL_SERVER, true only on a run by hand with
    // local_server ticked (the gate test above holds the variable and its condition).
    for (const job of ["linux", "windows"]) {
      for (const step of stepsOf(lineOf(`  ${job}:`, JOBS))) {
        if (!step.lines.some((line) => /pnpm build|server-check|--server local/.test(line))) continue;
        expect(step.lines.filter((line) => line.trimStart().startsWith("if: ")), `${job}: ${step.first}`).toEqual([
          expect.stringMatching(/^        if: \$\{\{ !cancelled\(\) && env\.LOCAL_SERVER == 'true'( && [^|]+)? \}\}$/),
        ]);
      }
    }
    const steps = stepsOf(windows);
    const order = steps.map((step) => step.first);
    const stepOf = (id: string) => steps.find((step) => step.first === `      - id: ${id}`)!.lines;
    // Right after the native checks, so that they cost the native checks nothing, and before the
    // package checks: A7 turns Defender's real-time protection on for the steps after it.
    const native = order.indexOf(`      - name: ${NATIVE_CHECKS[1]}`);
    expect(LOCAL_SERVER_STEPS.map((id) => order.indexOf(`      - id: ${id}`))).toEqual(LOCAL_SERVER_STEPS.map((_, i) => native + 1 + i));
    // Each needs what it uses: the build the type check, the server check the database and the build.
    expect(stepOf("postgres")).toContain("        if: ${{ !cancelled() && env.LOCAL_SERVER == 'true' }}");
    expect(stepOf("web-build")).toContain("        if: ${{ !cancelled() && env.LOCAL_SERVER == 'true' && steps.typecheck.outcome == 'success' }}");
    expect(stepOf("server-check")).toContain("        if: ${{ !cancelled() && env.LOCAL_SERVER == 'true' && steps.postgres.outcome == 'success' && steps.web-build.outcome == 'success' }}");
    expect(stepOf("postgres")).toContain("        shell: pwsh");
    expect(stepOf("postgres").join("\n")).toContain("Start-Service -Name postgresql-x64-17");
    expect(stepOf("web-build")).toContain("        run: pnpm build");
    expect(stepOf("server-check")).toContain("        run: node --no-warnings apps/desktop/scripts/server-check.mjs");
    // Each with a limit of its own, 15 minutes at most; the server check's is 15. The job's stays JOB_LIMIT.
    const limit = (lines: string[]) => Number(lines.find((line) => line.startsWith("        timeout-minutes: "))?.slice("        timeout-minutes: ".length));
    for (const id of LOCAL_SERVER_STEPS) {
      expect(limit(stepOf(id)), id).toBeGreaterThan(0);
      expect(limit(stepOf(id)), id).toBeLessThanOrEqual(15);
    }
    expect(limit(stepOf("server-check"))).toBe(15);
    expect(under(windows)).toContain(JOB_LIMIT);
    // The database of the server check and of both local modes: the runner's own PostgreSQL on
    // loopback, which the harness takes, named in each of those steps' env once and nowhere else, the
    // same in each; the harness refuses any other host before it connects.
    const urls = LINES.filter(isContent).filter((line) => line.includes("CHECK_DATABASE_URL"));
    expect(urls).toHaveLength(DATABASE_STEPS.length);
    expect(new Set(urls).size).toBe(1);
    for (const id of DATABASE_STEPS) expect(stepOf(id).filter((line) => line.includes("CHECK_DATABASE_URL")), id).toEqual([urls[0]]);
    const url = urls[0]!.trim().replace(/^CHECK_DATABASE_URL: /, "");
    expect(url).toMatch(/^postgres:\/\/[^@/]+@127\.0\.0\.1:5432\/postgres$/);
    expect(databaseHostProblem(url, {})).toBeNull();
    // A failure of theirs fails the run.
    for (const id of LOCAL_SERVER_STEPS) expect(stepOf(id).filter((line) => line.includes("continue-on-error")), id).toEqual([]);
  });

  it("mounts the disk pass's volume, runs local modes A and B on it and removes it, only by hand with local_server ticked", () => {
    const steps = stepsOf(lineOf("  windows:", JOBS));
    const stepOf = (id: string) => steps.find((step) => step.first === `      - id: ${id}`)!.lines;
    const limit = (lines: string[]) => Number(lines.find((line) => line.startsWith("        timeout-minutes: "))?.slice("        timeout-minutes: ".length));
    const script = "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File apps\\desktop\\scripts\\disk-pass.ps1";
    const state = '-State "$env:RUNNER_TEMP\\disk-pass.json"';
    // The volume (K18): mounted once the native checks are done, whatever they found.
    expect(stepOf("disk-pass")).toContain("        if: ${{ !cancelled() && env.LOCAL_SERVER == 'true' }}");
    expect(stepOf("disk-pass")).toContain("        shell: pwsh");
    expect(stepOf("disk-pass")).toContain(`        run: ${script} -Action Mount ${state}`);
    // Each local mode: the release shell's WebDriver build, attached (K8), against the local server, on the volume.
    const needs = [
      "steps.postgres.outcome == 'success'",
      "steps.web-build.outcome == 'success'",
      "steps.disk-pass.outcome == 'success'",
      "steps.webdriver-build.outcome == 'success'",
      "steps.tauri-driver.outcome == 'success'",
      "steps.edge-driver.outcome == 'success'",
    ].join(" && ");
    for (const [id, step] of [
      ["local-a", "A"],
      ["local-b", "B"],
    ] as const) {
      const lines = stepOf(id);
      expect(lines, id).toContain(`        if: \${{ !cancelled() && env.LOCAL_SERVER == 'true' && ${needs} }}`);
      expect(lines, id).toContain("        working-directory: apps/desktop");
      expect(lines, id).toContain("        shell: pwsh");
      expect(lines, id).toContain(`        run: node --no-warnings scripts/native-check.mjs --server local --step ${step} --disk-pass "$env:RUNNER_TEMP\\disk-pass.json" --native-driver "$env:EDGE_DRIVER"`);
      expect(limit(lines), id).toBe(15);
      // No driver log or screenshot: msedgedriver's log would hold the synthetic members' sign-in arguments.
      expect(lines.join("\n"), id).not.toMatch(/--driver-log|--screenshot/);
    }
    // Removed whatever happened before it (a cancelled run ends the runner itself).
    expect(stepOf("disk-cleanup")).toContain("        if: ${{ !cancelled() && env.LOCAL_SERVER == 'true' }}");
    expect(stepOf("disk-cleanup")).toContain("        shell: pwsh");
    expect(stepOf("disk-cleanup")).toContain(`        run: ${script} -Action Cleanup ${state}`);
  });

  it("runs the sync suites on PGlite on every Windows run, right after the desktop unit tests, with TEST_DATABASE_URL unset (PLAN-phase9 9a, K7)", () => {
    const windows = lineOf("  windows:", JOBS);
    const steps = stepsOf(windows);
    const order = steps.map((step) => step.first);
    // Beside the other Node tests, once the code type-checks, whatever another check found; no input
    // or event gates it, so a pull request's run has it too.
    expect(order.indexOf(`      - id: ${SYNC_PGLITE}`)).toBe(order.indexOf("      - name: Desktop unit tests (Windows paths and fixture builds)") + 1);
    // The whole step: no env of its own (so no database URL, and none from the job or the workflow,
    // whose env the gates' case holds), run from the repository's root, where the root's vitest
    // finds vitest.config.mts, with a limit of its own.
    expect(steps.find((step) => step.first === `      - id: ${SYNC_PGLITE}`)!.lines).toEqual([
      `      - id: ${SYNC_PGLITE}`,
      "        name: Sync tests on PGlite",
      "        if: ${{ !cancelled() && steps.typecheck.outcome == 'success' }}",
      "        timeout-minutes: 15",
      `        run: ${SYNC_RUN}`,
    ]);
    expect(under(lineOf("env:")).filter((line) => line.includes("DATABASE_URL"))).toEqual([]);
    // On the Windows job alone: Linux's evidence for these suites is CI's database job (PostgreSQL
    // 16) and the development container.
    expect(under(lineOf("  linux:", JOBS)).filter((line) => line.includes("run-sync-suites"))).toEqual([]);
    // Two steps run the list: this one and the PostgreSQL 17 one (below), nothing else.
    expect(LINES.filter(isContent).filter((line) => line.includes("run-sync-suites"))).toEqual([`        run: ${SYNC_RUN}`, `        run: node --no-warnings apps/desktop/scripts/run-sync-suites.mjs`]);
  });

  it("runs the sync suites on the image's PostgreSQL 17 only by hand with local_server ticked, right after its start, within 15 minutes, on loopback (PLAN-phase9 9a, K7)", () => {
    const windows = lineOf("  windows:", JOBS);
    const steps = stepsOf(windows);
    const order = steps.map((step) => step.first);
    // Right after the PostgreSQL start (8b), first of the local server's steps that use it.
    expect(order.indexOf(`      - id: ${SYNC_POSTGRES}`)).toBe(order.indexOf("      - id: postgres") + 1);
    // The database: the image's documented account on loopback (runner-images' Windows Server 2025
    // readme), the server check's own, not a secret, which the harness's rule takes; each suite makes
    // throw-away databases of its own there and drops them (tests/db/helpers.ts, testDb).
    const check = LINES.filter(isContent).find((line) => line.includes("CHECK_DATABASE_URL"))!;
    const url = check.trim().replace(/^CHECK_DATABASE_URL: /, "");
    expect(databaseHostProblem(url, {})).toBeNull();
    // The whole step: by hand only (LOCAL_SERVER, which a pull request's run never has: the gates'
    // case), after PostgreSQL's start and the type check, with exactly 15 minutes, its database URL
    // in its own env. --no-warnings as in the server check's step: the script takes the harness's
    // host rule (local-server.mjs), whose TypeScript import Node warns about.
    expect(steps.find((step) => step.first === `      - id: ${SYNC_POSTGRES}`)!.lines).toEqual([
      `      - id: ${SYNC_POSTGRES}`,
      `        name: "Sync tests on PostgreSQL 17 (the image's, by hand only)"`,
      "        if: ${{ !cancelled() && env.LOCAL_SERVER == 'true' && steps.postgres.outcome == 'success' && steps.typecheck.outcome == 'success' }}",
      "        timeout-minutes: 15",
      "        env:",
      `          TEST_DATABASE_URL: ${url}`,
      "        run: node --no-warnings apps/desktop/scripts/run-sync-suites.mjs",
    ]);
    // TEST_DATABASE_URL is that step's alone: no other step, job or the workflow names it (comments aside).
    expect(LINES.filter(isContent).filter((line) => line.includes("TEST_DATABASE_URL"))).toEqual([`          TEST_DATABASE_URL: ${url}`]);
    // A run by hand only: LOCAL_SERVER is true only on workflow_dispatch with local_server ticked.
    expect(under(lineOf("    env:", windows)).filter(isContent)).toContain("      LOCAL_SERVER: ${{ github.event_name == 'workflow_dispatch' && inputs.local_server }}");
  });

  it("starts the sync suites' vitest with Node itself and no shell (scripts/run-sync-suites.mjs)", () => {
    const source = read("apps/desktop/scripts/run-sync-suites.mjs");
    // One way to start a process, the launch's own command, arguments and options; no shell anywhere.
    expect(source).not.toMatch(/\bshell\s*:/);
    expect(source).not.toMatch(/\bexec(Sync|File|FileSync)?\s*\(/);
    expect(source.match(/\bspawn(Sync)?\s*\(/g)).toEqual(["spawn("]);
    expect(source).toContain("spawn(command, args, options)");
    // The launch: Node runs vitest's own script (its package's bin), never a .cmd file.
    const launch = vitestLaunch({ filters: ["src/sync/"], report: join(tmpdir(), "report.json"), env: {} });
    expect(launch.command).toBe(process.execPath);
    expect(launch.args[0]).toBe(VITEST_BIN);
    expect(VITEST_BIN).toMatch(/[\\/]vitest[\\/]vitest\.mjs$/);
    expect(Object.keys(launch.options)).not.toContain("shell");
  });

  it("places the package checks among the Windows job's steps, lets each fail the job, and uploads no package, installer or certificate", () => {
    const windows = lineOf("  windows:", JOBS);
    const steps = stepsOf(windows);
    const order = steps.map((step) => step.first);
    expect(order.indexOf("      - id: release-kept")).toBe(order.indexOf("      - id: shell") + 1);
    expect(order.indexOf("      - id: webdriver-build")).toBe(order.indexOf("      - id: release-kept") + 1);
    // The local server's steps come between the native checks and the package checks (their own test has why).
    expect(order.indexOf("      - id: msix-pack")).toBe(order.indexOf(`      - id: ${LOCAL_SERVER_STEPS.at(-1)}`) + 1);
    // The failure upload comes after every package step, so it keeps their evidence.
    expect(order.indexOf("      - uses: actions/upload-artifact@v7")).toBeGreaterThan(order.indexOf("      - id: package-cleanup"));
    // A package check that fails fails the run: none of their steps carries on past an error.
    for (const id of PACKAGE_STEPS) {
      const step = steps.find((candidate) => candidate.first === `      - id: ${id}`)!;
      expect(step.lines.filter((line) => line.includes("continue-on-error")), id).toEqual([]);
    }

    // The failure upload: their screenshots and anonymised logs, top-level files of their folder only.
    const upload = under(lineOf("      - uses: actions/upload-artifact@v7", windows)).filter(isContent);
    expect(upload).toContain("        if: failure()");
    const paths = under(lineOf("          path: |", lineOf("      - uses: actions/upload-artifact@v7", windows))).filter(isContent).map((line) => line.trim());
    expect(paths).toContain("${{ runner.temp }}/package-check/*.png");
    expect(paths).toContain("${{ runner.temp }}/package-check/*.log");
    for (const path of paths.filter((p) => p.includes("package-check"))) expect(path).toMatch(/^\$\{\{ runner\.temp \}\}\/package-check\/\*\.(png|log)$/);
    for (const path of paths) expect(path).not.toMatch(/\.msix|\.exe|\.cer|\.pfx|\.p12|\.json|installer|release/i);
  });

  it("runs the memory-only prototype after the package checks and before the failure upload, in the test shell's WebDriver build, failing the job when it fails, inside the longer limit its input gives the job", () => {
    const windows = lineOf("  windows:", JOBS);
    const steps = stepsOf(windows);
    const order = steps.map((step) => step.first);
    // After every package step, so it never delays their evidence; then the failure upload, which runs if it failed.
    expect(order.indexOf("      - id: memory-prototype")).toBeGreaterThan(order.indexOf("      - id: package-cleanup"));
    expect(order.indexOf("      - uses: actions/upload-artifact@v7")).toBe(order.indexOf("      - id: memory-prototype") + 1);
    const step = steps.find((candidate) => candidate.first === "      - id: memory-prototype")!.lines;
    // It needs the demo image (the data is made from it) and the WebDriver build of the test shell.
    expect(step).toContain("        if: ${{ !cancelled() && env.MEMORY_PROTOTYPE == 'true' && steps.demo.outcome == 'success' && steps.webdriver-build.outcome == 'success' }}");
    expect(step).toContain("        timeout-minutes: 90");
    expect(step).toContain("        working-directory: apps/desktop");
    expect(step).toContain("        shell: pwsh");
    expect(step.filter((line) => line.includes("continue-on-error"))).toEqual([]);
    // The data first, stopping the step if it fails (pwsh goes on past a failed command), then the
    // measurements in the shell: its hour, and its starts.
    const run = script(lineOf("        run: |", lineOf("      - id: memory-prototype", windows)));
    expect(run.split("\n")).toEqual(["pnpm memory-data", "if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }", "node scripts/memory-prototype.mjs --target shell --starts 7 --minutes 60"]);
  });

  it("runs the BitLocker probe last, after the failure upload, on its gate alone, never failing the job, and ends it by its own budget before the step's limit", () => {
    const steps = stepsOf(lineOf("  windows:", JOBS));
    // Last: it installs the BitLocker feature and makes a user and a disk, so no check runs after it;
    // and after the failure upload, so that the job's limit, if it ends the probe, does not take the
    // package checks' evidence with it (the probe uploads nothing).
    expect(steps.map((step) => step.first).slice(-2)).toEqual(["      - uses: actions/upload-artifact@v7", "      - id: bitlocker-probe"]);
    const probe = steps.at(-1)!.lines;
    // It needs nothing the build made: its gate is its whole condition, and a failed step before it does not skip it.
    expect(probe).toContain("        if: ${{ !cancelled() && env.BITLOCKER_PROBE == 'true' }}");
    expect(probe).toContain("        continue-on-error: true");
    expect(probe).toContain("        timeout-minutes: 25");
    expect(probe).toContain("        shell: pwsh");
    expect(probe).toContain(PROBE_RUN);
    // Its budget, which ends its readings and leaves time for its cleanup and report, is minutes inside the step's limit.
    const budget = Number(read("apps/desktop/scripts/bitlocker-probe.ps1").match(/\[ValidateRange\(2, 60\)\] \[int\] \$Minutes = (\d+)/)?.[1]);
    expect(budget).toBeGreaterThan(0);
    expect(budget).toBeLessThanOrEqual(25 - 4);
  });

  it("runs D4's probe on GitHub's Windows 11 Arm runner only by hand with windows_11_arm ticked: a job of its own with its own limit, nothing built, no job needing it", () => {
    const arm = lineOf(`  ${ARM}:`, JOBS);
    const own = under(arm).filter(isContent);
    // Its keys, whole and in this order: no needs, env, strategy, services or container.
    expect(keysUnder(arm)).toEqual(["name", "if", "runs-on", "timeout-minutes", "permissions", "steps"]);
    // Only on a run by hand with its input ticked: a pull request's run is not workflow_dispatch, and has no inputs.
    expect(own.filter((line) => line.startsWith("    if: "))).toEqual([ARM_IF]);
    // GitHub's standard Windows 11 Arm runner, free in a public repository (D5: standard runners only).
    expect(own.filter((line) => line.startsWith("    runs-on: "))).toEqual(["    runs-on: windows-11-arm"]);
    // A limit of its own: above its probe step's 25 minutes, and about 30.
    const limit = Number(own.find((line) => line.startsWith("    timeout-minutes: "))?.slice("    timeout-minutes: ".length));
    expect(limit).toBeGreaterThan(25);
    expect(limit).toBeLessThanOrEqual(30);
    // No permission wider than the workflow's read-only token.
    expect(under(lineOf("permissions:")).filter(isContent)).toEqual(["  contents: read"]);
    expect(under(lineOf("    permissions:", arm)).filter(isContent)).toEqual(["      contents: read"]);
    // No other job needs it, or names it or its input at all (comments aside).
    for (const job of ["linux", "windows"]) {
      expect(under(lineOf(`  ${job}:`, JOBS)).filter((line) => isContent(line) && (line.includes(ARM) || line.includes("windows_11_arm"))), job).toEqual([]);
    }

    // Three steps: the image, the checkout, the probe.
    const steps = stepsOf(arm);
    expect(steps.map((step) => step.first)).toEqual(["      - name: The runner image", "      - uses: actions/checkout@v7", "      - id: bitlocker-probe"]);
    const [image, checkout, probe] = steps.map((step) => step.lines);
    // The image, in the job's summary as the Windows job's first step writes it: the image's name and
    // version, Windows' edition and build, and the processor's architecture.
    expect(image).toContain("        shell: pwsh");
    const imageScript = script(lineOf("        run: |", arm));
    for (const fact of ["$env:ImageOS", "$env:ImageVersion", "$os.Caption", "$os.BuildNumber", "Win32_Processor", "OSArchitecture", "$env:GITHUB_STEP_SUMMARY"]) {
      expect(imageScript, fact).toContain(fact);
    }
    // The checkout every job uses, at the same version, its credentials not kept.
    expect(new Set(LINES.filter((line) => line.trim().startsWith("- uses: actions/checkout@")).map((line) => line.trim()))).toEqual(new Set(["- uses: actions/checkout@v7"]));
    expect(checkout).toEqual(["      - uses: actions/checkout@v7", "        with:", "          persist-credentials: false"]);
    // The probe as the Windows job runs it: Windows PowerShell, a limit of its own, never failing the
    // job, and after a failed step before it too (it needs only its script).
    expect(probe).toEqual(expect.arrayContaining(["        if: ${{ !cancelled() }}", "        continue-on-error: true", "        timeout-minutes: 25", "        shell: pwsh", PROBE_RUN]));
    expect(stepsOf(lineOf("  windows:", JOBS)).at(-1)!.lines).toContain(PROBE_RUN);
    // Nothing built or installed: no Node, pnpm, Rust, Tauri or Playwright, no cache and no upload.
    expect(own.filter((line) => /\b(pnpm|npm|npx|node|setup-node|cargo|rustup|rustc|tauri|playwright)\b|actions\/cache|upload-artifact/i.test(line))).toEqual([]);
    expect(own.filter((line) => /^\s*(- )?uses: /.test(line))).toEqual(["      - uses: actions/checkout@v7"]);
  });

  it("runs the registry proxy test on every Windows run, as the one step that lets it change the proxy settings, and puts them back whatever happens", () => {
    const windows = lineOf("  windows:", JOBS);
    const steps = stepsOf(windows);
    const order = steps.map((step) => step.first);
    // Right after the shell's tests, whose build it reuses, and before any step that reaches the network.
    const shellTests = order.indexOf("      - name: Shell tests (cargo test; Credential Manager for real)");
    expect(shellTests).toBeGreaterThan(-1);
    expect(REGISTRY_PROXY.map((first) => order.indexOf(first))).toEqual([shellTests + 1, shellTests + 2]);
    const [run, restore] = REGISTRY_PROXY.map((first) => steps.find((step) => step.first === first)!.lines) as [string[], string[]];
    // On every run, on the shell tests' own condition: no input and no event gates it.
    expect(run).toContain("        if: ${{ !cancelled() && steps.typecheck.outcome == 'success' }}");
    expect(run).toContain("        working-directory: apps/desktop/src-tauri");
    expect(run).toContain("        shell: pwsh");
    expect(run).toContain(REGISTRY_CONSENT);
    expect(run.filter((line) => line.includes("cargo "))).toEqual(["          cargo test --locked --test proxy_windows -- --ignored"]);
    // The settings are put back whatever happened before, a failure, a time limit or a cancelled run.
    expect(restore.filter((line) => line.trimStart().startsWith("if: "))).toEqual(["        if: always()"]);
    expect(restore).toContain("        shell: pwsh");
    expect(restore.filter((line) => line.includes("cargo "))).toEqual([]);
    // Both steps read and write the same file in the runner's temp folder, which no upload takes.
    for (const lines of [run, restore]) expect(lines.join("\n")).toContain("Join-Path $env:RUNNER_TEMP 'internet-settings.json'");
    const paths = under(lineOf("          path: |", lineOf("      - uses: actions/upload-artifact@v7", windows))).filter(isContent);
    expect(paths.filter((line) => line.includes("internet-settings"))).toEqual([]);
    // Each a limit of its own, minutes long.
    for (const lines of [run, restore]) {
      const limit = Number(lines.find((line) => line.startsWith("        timeout-minutes: "))?.slice("        timeout-minutes: ".length));
      expect(limit).toBeGreaterThan(0);
      expect(limit).toBeLessThanOrEqual(10);
    }
    // The consent is that step's alone: no other step, job or the workflow sets it (comments aside).
    expect(LINES.filter(isContent).filter((line) => line.includes("UNIIVERSE_REGISTRY_PROXY_TEST"))).toEqual([REGISTRY_CONSENT]);
    // The tests: Windows only, each ignored, and each refusing to run without the consent.
    const source = read("apps/desktop/src-tauri/tests/proxy_windows.rs");
    expect(source).toContain("\n#![cfg(windows)]\n");
    expect(source).toContain('std::env::var("UNIIVERSE_REGISTRY_PROXY_TEST").as_deref(),\n        Ok("1"),');
    const tests = source.match(/\n#\[tokio::test\]\n/g) ?? [];
    const guarded = source.match(/\n#\[tokio::test\]\n#\[ignore = "[^"\n]+"\]\nasync fn \w+\(\) \{\n {4}consent\(\);\n/g) ?? [];
    expect(tests.length).toBeGreaterThan(0);
    expect(guarded).toHaveLength(tests.length);
    expect(source).not.toContain("#[test]");
  });

  it("restores CI's entry of Playwright's Chromium and saves none of its own; its one saved entry is tauri-driver's", () => {
    // actions/cache saves when its job passes; restore and save apart decide each.
    expect(WORKFLOW).not.toMatch(/uses: actions\/cache@/);
    const key = "key: playwright-${{ runner.os }}-${{ steps.playwright.outputs.version }}-chromium";
    expect(read(".github/workflows/ci.yml")).toContain(["          path: ~/.cache/ms-playwright", `          ${key}`].join("\n"));
    const linux = under(lineOf("  linux:", JOBS)).join("\n");
    expect(linux).toContain(
      [
        "      - uses: actions/cache/restore@v6",
        "        id: browsers",
        "        if: ${{ !cancelled() && steps.playwright.outcome == 'success' }}",
        "        with:",
        "          path: ~/.cache/ms-playwright",
        `          ${key}`,
      ].join("\n"),
    );
    const saves = LINES.flatMap((line, i) => (line.trim() === "uses: actions/cache/save@v6" ? [i] : []));
    expect(saves).toHaveLength(1);
    for (const save of saves) {
      expect(LINES.slice(save).find((line) => line.trim().startsWith("key: "))?.trim()).toBe("key: tauri-driver-${{ env.TAURI_DRIVER_VERSION }}-${{ runner.os }}");
    }
  });
});

const powershell = process.platform !== "win32" && spawnPowerShell("pwsh", ["-NoProfile", "-NonInteractive", "-Command", "$PSVersionTable.PSVersion.ToString()"], { encoding: "utf8" }).status === 0;

describe.skipIf(!powershell)("the Edge driver step, run with stand-in drivers (PowerShell; not on Windows)", () => {
  const STEP = script(lineOf("        run: |", lineOf("      - id: edge-driver")));
  const HASH = "933a6f1fcbadb6aa7d2048f66b7228145e38e68d";

  /** Runs the step for a WebView2 runtime, with the image's driver at a version (or none); a download is reported, never made. */
  function runStep(runtime: string, imageDriver: string | null) {
    const dir = mkdtempSync(join(tmpdir(), "desktop-edge-driver-"));
    try {
      const image = join(dir, "image");
      // The job's own GITHUB_ENV and summary stay untouched; the runner's image driver (Linux images have one too) is left out.
      const env: Record<string, string | undefined> = { ...process.env, WEBVIEW2: runtime, RUNNER_TEMP: dir, GITHUB_ENV: join(dir, "env"), GITHUB_STEP_SUMMARY: join(dir, "summary") };
      delete env.EDGEWEBDRIVER;
      if (imageDriver) {
        mkdirSync(image);
        // Prints what msedgedriver --version prints on the runner.
        writeFileSync(join(image, "msedgedriver.exe"), `#!/bin/sh\necho "Microsoft Edge WebDriver ${imageDriver} (${HASH})"\n`);
        chmodSync(join(image, "msedgedriver.exe"), 0o755);
        env.EDGEWEBDRIVER = image;
      }
      writeFileSync(join(dir, "step.ps1"), STEP);
      // The step's refusal printed whole on one line (PowerShell's own error view can wrap it).
      const harness = [
        "function Invoke-WebRequest { throw ('download ' + ($args -join ' ')) }",
        `try { . '${join(dir, "step.ps1")}' } catch { [Console]::Out.WriteLine('step refused: ' + $_.Exception.Message); exit 1 }`,
      ].join("\n");
      const result = spawnPowerShell("pwsh", ["-NoProfile", "-NonInteractive", "-Command", harness], { encoding: "utf8", env, timeout: 60_000 });
      const contents = (file: string) => (existsSync(file) ? readFileSync(file, "utf8") : "");
      return { status: result.status, output: `${result.stdout}${result.stderr}`, env: contents(join(dir, "env")), summary: contents(join(dir, "summary")), driver: join(image, "msedgedriver.exe") };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const download = (version: string) => `download -Uri https://msedgedriver.microsoft.com/${version}/edgedriver_win64.zip`;

  it("takes the image's driver when it is the runtime's version", () => {
    const run = runStep("158.0.4370.61", "158.0.4370.61");
    expect(run.status, run.output).toBe(0);
    expect(run.env).toBe(`EDGE_DRIVER=${run.driver}\n`);
    expect(run.summary).toBe(`- Edge driver: Microsoft Edge WebDriver 158.0.4370.61 (${HASH}) (the image's)\n`);
  }, 60_000);

  it("downloads the runtime's version when the image's driver only contains it, or holds another", () => {
    for (const [runtime, imageDriver] of [
      ["158.0.4370.6", "158.0.4370.61"],
      ["58.0.4370.61", "158.0.4370.61"],
      ["158.0.4370.45", "158.0.4370.451"],
      ["158.0.4370.61", "158.0.4370.45"],
    ] as const) {
      const run = runStep(runtime, imageDriver);
      expect(run.status, `${runtime} with the image's ${imageDriver}: ${run.output}`).not.toBe(0);
      expect(run.output).toContain(download(runtime));
      expect(run.env).toBe("");
    }
  }, 60_000);

  it("downloads it when the image has no driver, and refuses a runtime version that is not four numbers", () => {
    const none = runStep("158.0.4370.61", null);
    expect(none.output).toContain(download("158.0.4370.61"));
    for (const runtime of ["", "158.0.4370", "158.0.4370.61-beta"]) {
      const run = runStep(runtime, "158.0.4370.61");
      expect(run.status).not.toBe(0);
      expect(run.output).toContain("No WebView2 version to match");
      expect(run.env).toBe("");
    }
  }, 60_000);
});
