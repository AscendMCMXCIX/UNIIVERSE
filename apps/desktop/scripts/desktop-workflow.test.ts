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
  - the package checks (D2 and A7) run only on a run by hand with its package_checks input ticked:
    every step of theirs is gated on the job's PACKAGE_CHECKS, which only that input sets, so a pull
    request's run never has them; each has a time limit of its own, and the failure upload takes
    their screenshots and logs only, never a package, an installer or a certificate;
  - its Edge driver step takes a driver only of the WebView2 runtime's whole version. The step's own
    script runs here with stand-in drivers wherever PowerShell does, except on Windows, where a
    stand-in msedgedriver.exe cannot be a script (there the native check compares the two versions
    its WebDriver session reports).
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
};
/** The Windows job's package-check steps, in order: each gated on PACKAGE_CHECKS, which only package_checks sets. */
const PACKAGE_STEPS = ["release-kept", "msix-pack", "msix-run", "standard-user", "package-cleanup"];
/** What marks a step as the package checks': their scripts, their folder, their gate. */
const PACKAGE_MARKS = ["package-check.ps1", "package-check.mjs", "standard-user-check.ps1", "standard-user-session.ps1", "RUNNER_TEMP\\package-check", "PACKAGE_CHECKS"];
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
    const step = lineOf("      - name: Native check (tauri-driver, WebView2)", windows);
    /** The timeout-minutes of a job's or a step's own lines. */
    const limit = (lines: string[], indent: string) => Number(lines.find((line) => line.startsWith(`${indent}timeout-minutes: `))?.slice(indent.length + "timeout-minutes: ".length));
    const job = limit(under(windows), "    ");
    const check = limit(under(step), "        ");
    expect(under(step).join("\n")).toContain("run: node scripts/native-check.mjs ");
    expect(job).toBe(75);
    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThanOrEqual(15);
  });

  it("runs the package checks only by hand with package_checks ticked, never on a pull request, and uploads no package, installer or certificate", () => {
    const windows = lineOf("  windows:", JOBS);
    const job = under(windows);
    // The gate: true only on a run by hand with the input ticked. A pull request's run has no inputs,
    // and its event is not workflow_dispatch.
    const GATE = "      PACKAGE_CHECKS: ${{ github.event_name == 'workflow_dispatch' && inputs.package_checks }}";
    expect(under(lineOf("    env:", windows))).toEqual([
      "      # The package checks (D2 and A7): only on a run started by hand with package_checks ticked; false",
      "      # on a pull request's run, which has no inputs. Each of their steps names it first in its if.",
      GATE,
    ]);
    // Set there and nowhere else (no workflow, job or step env, no GITHUB_ENV write); inputs read only there.
    const content = LINES.filter(isContent);
    expect(content.filter((line) => /PACKAGE_CHECKS\s*(:|=(?!=))/.test(line))).toEqual([GATE]);
    expect(content.filter((line) => /\binputs\b(?!:)/.test(line))).toEqual([GATE]);
    expect(content.filter((line) => line.includes("PACKAGE_CHECKS")).every((line) => line === GATE || line.startsWith("        if: "))).toBe(true);
    expect(under(lineOf("  linux:", JOBS)).filter((line) => /PACKAGE_CHECKS|package-check|standard-user/.test(line))).toEqual([]);

    // Its steps: each step of the Windows job (its lines, comments left out) that names their
    // scripts, their folder or their gate is one of PACKAGE_STEPS, in that order.
    const steps: { first: string; lines: string[] }[] = [];
    for (const line of under(lineOf("    steps:", windows)).filter(isContent)) {
      if (line.startsWith("      - ")) steps.push({ first: line, lines: [line] });
      else steps.at(-1)?.lines.push(line);
    }
    const marked = steps.filter((step) => step.lines.some((line) => PACKAGE_MARKS.some((mark) => line.includes(mark))));
    expect(marked.map((step) => step.first)).toEqual(PACKAGE_STEPS.map((id) => `      - id: ${id}`));
    const order = steps.map((step) => step.first);
    expect(order.indexOf("      - id: release-kept")).toBe(order.indexOf("      - id: shell") + 1);
    expect(order.indexOf("      - id: webdriver-build")).toBe(order.indexOf("      - id: release-kept") + 1);
    expect(order.indexOf("      - id: msix-pack")).toBe(order.indexOf("      - name: Native check (tauri-driver, WebView2)") + 1);
    expect(order.at(-1)).toBe("      - uses: actions/upload-artifact@v7");
    for (const step of marked) {
      const ifs = step.lines.filter((line) => line.trimStart().startsWith("if: "));
      // Gated first on PACKAGE_CHECKS, in a condition of && only, so nothing can run them without it.
      expect(ifs, step.first).toHaveLength(1);
      expect(ifs[0], step.first).toMatch(/^        if: \$\{\{ !cancelled\(\) && env\.PACKAGE_CHECKS == 'true'( && [^|]+)? \}\}$/);
      expect(ifs[0], step.first).not.toMatch(/\|\||always\(\)|failure\(\)/);
      // A limit of its own, minutes long.
      const limit = Number(step.lines.find((line) => line.startsWith("        timeout-minutes: "))?.slice("        timeout-minutes: ".length));
      expect(limit, step.first).toBeGreaterThan(0);
      expect(limit, step.first).toBeLessThanOrEqual(30);
    }
    expect(job).toContain("    timeout-minutes: 75");

    // The failure upload: their screenshots and anonymised logs, top-level files of their folder only.
    const upload = under(lineOf("      - uses: actions/upload-artifact@v7", windows)).filter(isContent);
    expect(upload).toContain("        if: failure()");
    const paths = under(lineOf("          path: |", lineOf("      - uses: actions/upload-artifact@v7", windows))).filter(isContent).map((line) => line.trim());
    expect(paths).toContain("${{ runner.temp }}/package-check/*.png");
    expect(paths).toContain("${{ runner.temp }}/package-check/*.log");
    for (const path of paths.filter((p) => p.includes("package-check"))) expect(path).toMatch(/^\$\{\{ runner\.temp \}\}\/package-check\/\*\.(png|log)$/);
    for (const path of paths) expect(path).not.toMatch(/\.msix|\.exe|\.cer|\.pfx|\.p12|\.json|installer|release/i);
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
