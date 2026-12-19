import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/*
  The Desktop workflow (.github/workflows/desktop.yml), read as text:
  - it runs when the owner approved it to (D5, 9 Dec 2026): on ready pull requests that touch the
    desktop or what it is built from, and by hand. Never on a push or a schedule (CLAUDE.md §6);
  - its pull requests' path filter holds every file outside apps/desktop that its jobs read;
  - it saves no cache entry of Playwright's Chromium: it restores CI's, so it adds nothing to the
    10 GB the repository's caches share;
  - the native check has a time limit of its own, minutes long, well inside its job's;
  - the package checks (D2 and A7) run only on a run by hand with its package_checks input ticked,
    and the BitLocker probe (D4) only with its bitlocker_probe input: every step of theirs is gated
    on the Windows job's variable that only its input sets (PACKAGE_CHECKS, BITLOCKER_PROBE), so a
    pull request's run never has them; each has a time limit of its own; a package check that fails
    fails the run, the probe never does and runs last, after the failure upload; and that upload takes
    the package checks' screenshots and logs only, never a package, an installer or a certificate;
  - its Edge driver step takes a driver only of the WebView2 runtime's whole version. The step's own
    script runs here with stand-in drivers wherever PowerShell does, except on Windows, where a
    stand-in msedgedriver.exe cannot be a script (there the native check compares the two versions
    its WebDriver session reports);
  - the native check runs in both of its modes, each in a step of its own with its own limit, driver
    log and screenshot (which the failure upload takes), on the same condition, so that neither's
    failure skips the other: the test shell's (--build test), then the release shell's (its default
    mode), inside the WebDriver builds of both shells (one step, scripts/build-shells.mjs --webdriver);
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
};
/** The inputs of a run by hand, each a boolean off unless ticked, with what it adds. */
const DISPATCH_INPUTS: Record<string, string> = {
  package_checks: "the package checks (D2's MSIX check and A7's standard-user install) in the Windows job",
  bitlocker_probe: "D4's BitLocker probe, the Windows job's last step before its upload",
};
/** The Windows job's package-check steps, in order: each gated on PACKAGE_CHECKS, which only package_checks sets. */
const PACKAGE_STEPS = ["release-kept", "msix-pack", "msix-run", "standard-user", "package-cleanup"];
/** What marks a step as the package checks': their scripts, their folder, their gate. */
const PACKAGE_MARKS = ["package-check.ps1", "package-check.mjs", "standard-user-check.ps1", "standard-user-session.ps1", "RUNNER_TEMP\\package-check", "PACKAGE_CHECKS"];
/** The BitLocker probe's step (D4): gated on BITLOCKER_PROBE, which only bitlocker_probe sets. */
const PROBE_STEPS = ["bitlocker-probe"];
/** What marks a step as the probe's: its script, its gate. */
const PROBE_MARKS = ["bitlocker-probe.ps1", "BITLOCKER_PROBE"];
/** Each input's one reader, a variable of the Windows job, with the steps gated on it (in order) and what marks a step as theirs. */
const GATES = [
  { input: "package_checks", variable: "PACKAGE_CHECKS", steps: PACKAGE_STEPS, marks: PACKAGE_MARKS },
  { input: "bitlocker_probe", variable: "BITLOCKER_PROBE", steps: PROBE_STEPS, marks: PROBE_MARKS },
];
/** A gate's line in the Windows job's env: true only on a run by hand with its input ticked. */
const gateLine = (gate: (typeof GATES)[number]) => `      ${gate.variable}: \${{ github.event_name == 'workflow_dispatch' && inputs.${gate.input} }}`;
/** The Windows job's registry proxy test (PLAN-phase8.md 8l), then the step that puts the proxy settings back. */
const REGISTRY_PROXY = ["      - id: registry-proxy", "      - id: registry-proxy-restore"] as const;
/** The one line that lets tests/proxy_windows.rs change the current user's proxy settings. */
const REGISTRY_CONSENT = '          UNIIVERSE_REGISTRY_PROXY_TEST: "1"';
/** Files only the website, its tests or the docs read: a change to them alone runs no Desktop job. */
const NOT_INPUTS = ["docs/2.0/PLAN.md", "README.md", "e2e/team.spec.ts", "tests/db/desktop-read-paths.test.ts", "next.config.ts", "playwright.config.ts", ".github/workflows/ci.yml", "public/riot.txt"];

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
    // Two jobs, each skipping draft pull requests; a run by hand is not a pull request.
    expect(keysUnder(JOBS)).toEqual(["linux", "windows"]);
    for (const job of ["linux", "windows"]) {
      expect(under(lineOf(`  ${job}:`, JOBS))).toContain("    if: github.event_name != 'pull_request' || !github.event.pull_request.draft");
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
    for (const file of NOT_INPUTS) expect(PATHS.some((pattern) => filterMatches(pattern, file)), file).toBe(false);
  });

  it("ends a native check that hangs within minutes, not at its job's limit (run 48483374917 waited 50 minutes on one)", () => {
    const windows = lineOf("  windows:", JOBS);
    /** The timeout-minutes of a job's or a step's own lines. */
    const limit = (lines: string[], indent: string) => Number(lines.find((line) => line.startsWith(`${indent}timeout-minutes: `))?.slice(indent.length + "timeout-minutes: ".length));
    // The job's own limit: a run with the package checks, about 67 minutes as measured, with room to
    // spare, and one with both inputs (the workflow's comment has the arithmetic).
    expect(limit(under(windows), "    ")).toBe(100);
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

  it("runs the package checks and the BitLocker probe only by hand, each with its own input ticked, never on a pull request", () => {
    const windows = lineOf("  windows:", JOBS);
    // Each input has its gate, and each gate its input.
    expect(GATES.map((gate) => gate.input)).toEqual(Object.keys(DISPATCH_INPUTS));
    // The gates are the Windows job's whole env (comments aside): each true only on a run by hand with
    // its input ticked. A pull request's run has no inputs, and its event is not workflow_dispatch.
    expect(under(lineOf("    env:", windows)).filter(isContent)).toEqual(GATES.map(gateLine));
    // The inputs are read there and nowhere else.
    const content = LINES.filter(isContent);
    expect(content.filter((line) => /\binputs\b(?!:)/.test(line))).toEqual(GATES.map(gateLine));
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
        // A limit of its own, minutes long.
        const limit = Number(step.lines.find((line) => line.startsWith("        timeout-minutes: "))?.slice("        timeout-minutes: ".length));
        expect(limit, step.first).toBeGreaterThan(0);
        expect(limit, step.first).toBeLessThanOrEqual(30);
      }
    }
    expect(under(lineOf("  linux:", JOBS)).filter((line) => /PACKAGE_CHECKS|BITLOCKER_PROBE|package-check|standard-user|bitlocker/i.test(line))).toEqual([]);
    expect(under(windows)).toContain("    timeout-minutes: 100");
  });

  it("places the package checks among the Windows job's steps, lets each fail the job, and uploads no package, installer or certificate", () => {
    const windows = lineOf("  windows:", JOBS);
    const steps = stepsOf(windows);
    const order = steps.map((step) => step.first);
    expect(order.indexOf("      - id: release-kept")).toBe(order.indexOf("      - id: shell") + 1);
    expect(order.indexOf("      - id: webdriver-build")).toBe(order.indexOf("      - id: release-kept") + 1);
    expect(order.indexOf("      - id: msix-pack")).toBe(order.indexOf("      - name: Native check (tauri-driver, WebView2)") + 1);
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
    expect(probe).toContain("        run: powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File apps\\desktop\\scripts\\bitlocker-probe.ps1");
    // Its budget, which ends its readings and leaves time for its cleanup and report, is minutes inside the step's limit.
    const budget = Number(read("apps/desktop/scripts/bitlocker-probe.ps1").match(/\[ValidateRange\(2, 60\)\] \[int\] \$Minutes = (\d+)/)?.[1]);
    expect(budget).toBeGreaterThan(0);
    expect(budget).toBeLessThanOrEqual(25 - 4);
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

const powershell = process.platform !== "win32" && spawnSync("pwsh", ["-NoProfile", "-NonInteractive", "-Command", "$PSVersionTable.PSVersion.ToString()"], { encoding: "utf8" }).status === 0;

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
      const result = spawnSync("pwsh", ["-NoProfile", "-NonInteractive", "-Command", harness], { encoding: "utf8", env, timeout: 60_000 });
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
