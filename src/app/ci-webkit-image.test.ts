import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

/*
  CI's WebKit job runs in Playwright's own image of the installed version
  (mcr.microsoft.com/playwright:v<version>-noble). Until 30 Nov 2026 its tag was written by hand,
  and every Playwright update broke the job until someone edited it (#361, then #364). The first job
  now outputs the installed @playwright/test version and the WebKit job's container takes its tag
  from it (the `needs` context is allowed in jobs.<id>.container); the job's guard still checks that
  the image carries the WebKit build this Playwright drives. This runs both steps' own scripts.
*/

const ROOT = path.resolve(__dirname, "../..");
const CI = readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
const LINES = CI.split("\n");
const INSTALLED = (JSON.parse(readFileSync(path.join(ROOT, "node_modules/@playwright/test/package.json"), "utf8")) as { version: string }).version;

/** The `run: |` block that follows line `from`, exactly as GitHub runs it. */
function runBlockAfter(from: number): string {
  const run = LINES.findIndex((l, i) => i > from && /^\s+run: \|$/.test(l));
  expect(run).toBeGreaterThan(from);
  const indent = LINES[run]!.search(/\S/);
  const body: string[] = [];
  for (const line of LINES.slice(run + 1)) {
    if (line.trim() !== "" && line.search(/\S/) <= indent) break;
    body.push(line);
  }
  const margin = Math.min(...body.filter((l) => l.trim() !== "").map((l) => l.search(/\S/)));
  return body.map((l) => l.slice(margin)).join("\n");
}

const JOBS = LINES.indexOf("jobs:");
/** A job's lines, from its key to the next job. */
function job(key: string): string[] {
  const start = LINES.findIndex((l, i) => i > JOBS && l === `  ${key}:`);
  expect(start, key).toBeGreaterThan(-1);
  const end = LINES.findIndex((l, i) => i > start && /^ {2}[a-z][a-z0-9-]*:$/.test(l));
  return LINES.slice(start, end === -1 ? undefined : end);
}

const bash = (script: string, env: Record<string, string>) =>
  spawnSync("bash", ["-e", "-o", "pipefail", "-c", script], { cwd: ROOT, encoding: "utf8", env: { ...process.env, ...env } });

describe("CI's WebKit job image", () => {
  it("is named by the installed Playwright's version, from the first job's output, never a version written by hand", () => {
    const webkit = job("webkit").join("\n");
    expect(webkit).toContain("needs: check");
    expect(webkit).toMatch(/\n {4}container:\n {6}image: mcr\.microsoft\.com\/playwright:v\$\{\{ needs\.check\.outputs\.playwright \}\}-noble\n/);
    expect(CI).not.toMatch(/mcr\.microsoft\.com\/playwright:v\d/);
    const check = job("check").join("\n");
    expect(check).toContain("      playwright: ${{ steps.playwright.outputs.version }}");
    // No new job: the jobs CI had before.
    expect(JOBS).toBeGreaterThan(0);
    expect(LINES.filter((l, i) => i > JOBS && /^ {2}[a-z][a-z0-9-]*:$/.test(l)).map((l) => l.trim().slice(0, -1))).toEqual(["changes", "check", "postgres", "e2e", "e2e-result", "webkit", "gate"]);
  });

  it("the first job outputs the installed @playwright/test version, digits and dots only", () => {
    const lines = job("check");
    const step = lines.findIndex((l) => l === "      - id: playwright");
    expect(step).toBeGreaterThan(-1);
    const script = runBlockAfter(LINES.indexOf(lines[step]!, LINES.indexOf("  check:")));
    const dir = mkdtempSync(path.join(tmpdir(), "ci-playwright-"));
    try {
      const out = path.join(dir, "output");
      const r = bash(script, { GITHUB_OUTPUT: out });
      expect(r.status, r.stderr + r.stdout).toBe(0);
      expect(readFileSync(out, "utf8")).toBe(`version=${INSTALLED}\n`);
      expect(INSTALLED).toMatch(/^\d+\.\d+\.\d+$/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the WebKit job's guard passes only when the image's tag is this Playwright and the image holds its WebKit build", () => {
    const guardLine = LINES.findIndex((l) => l.trim() === "IMAGE_PLAYWRIGHT: ${{ needs.check.outputs.playwright }}");
    expect(guardLine).toBeGreaterThan(LINES.indexOf("  webkit:"));
    const script = runBlockAfter(guardLine);
    const dir = mkdtempSync(path.join(tmpdir(), "ci-webkit-image-"));
    try {
      // Where this Playwright installs its WebKit (the image's /ms-playwright stands in as `dir`).
      const dry = spawnSync("pnpm", ["exec", "playwright", "install", "--dry-run", "webkit"], { cwd: ROOT, encoding: "utf8", env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: dir } });
      const location = /Install location:\s*(\S+)/.exec(dry.stdout)?.[1];
      expect(location, dry.stdout + dry.stderr).toMatch(new RegExp(`^${dir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/webkit-\\d+$`));

      // No WebKit build in the image: refused, naming where it looked.
      const empty = bash(script, { IMAGE_PLAYWRIGHT: INSTALLED, PLAYWRIGHT_BROWSERS_PATH: dir });
      expect(empty.status).not.toBe(0);
      expect(empty.stdout).toContain(`::error::The image v${INSTALLED}-noble has no WebKit at ${location}`);

      mkdirSync(location!);
      const ok = bash(script, { IMAGE_PLAYWRIGHT: INSTALLED, PLAYWRIGHT_BROWSERS_PATH: dir });
      expect(ok.status, ok.stderr + ok.stdout).toBe(0);
      expect(ok.stdout).toContain(`Playwright ${INSTALLED}, image v${INSTALLED}-noble, WebKit at ${location}.`);

      // An image of another version (or none named): refused before anything runs.
      for (const image of ["1.58.2", ""]) {
        const other = bash(script, { IMAGE_PLAYWRIGHT: image, PLAYWRIGHT_BROWSERS_PATH: dir });
        expect(other.status, image).not.toBe(0);
        expect(other.stdout, image).toContain(`::error::Playwright is ${INSTALLED} here, but this job's image is v${image || "?"}-noble`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
