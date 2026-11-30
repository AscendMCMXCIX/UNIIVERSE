import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DESKTOP_ONLY_SPECS, notOnTouchProjects } from "../../e2e/desktop-only";

/*
  The phone and tablet projects leave out the specs in e2e/desktop-only.ts (CI's shards are split by
  the number of tests, and theirs only skip there). A file listed must exist and must say it is for
  the desktop, so a spec that gains a phone or tablet test is not silently left out of those runs.
*/
const GUARDS = [
  /project\.name\s*!==\s*"desktop"/, // test.skip(info.project.name !== "desktop", …)
  /viewport\?\.width\s*!==\s*1440/, // test.skip(({ viewport }) => viewport?.width !== 1440, …)
  /isMobile\s*\|\|\s*\(viewport\?\.width\s*\?\?\s*0\)\s*<\s*1200/, // test.skip(({ isMobile, viewport }) => …)
];

describe("e2e/desktop-only.ts", () => {
  it.each(DESKTOP_ONLY_SPECS)("%s exists and says it is for the desktop", (file) => {
    const path = join(process.cwd(), "e2e", file);
    expect(existsSync(path), `${file} is not in e2e/`).toBe(true);
    const source = readFileSync(path, "utf8");
    expect(GUARDS.some((g) => g.test(source)), `${file} has no desktop guard (take it out of the list if it now runs on phones or tablets)`).toBe(true);
  });

  it("the phone and tablet projects leave out exactly the WebKit spec and the desktop-only specs", () => {
    const left = (file: string) => notOnTouchProjects.some((r) => r.test(file));
    expect(left("e2e/webkit.spec.ts")).toBe(true);
    for (const f of DESKTOP_ONLY_SPECS) expect(left(`/repo/e2e/${f}`), f).toBe(true);
    // A name that only ends like a listed one is not left out.
    expect(left("e2e/my-team.spec.ts")).toBe(false);
    expect(left("e2e/match-history-layout.spec.ts")).toBe(false);
  });
});

describe("CI's shard weights (playwright.config.ts, 30 Nov 2026)", () => {
  // Playwright cuts the tests into contiguous runs; the weights move the cuts to where the suite's time is, so the four
  // shards finish together. Four non-negative whole numbers, or Playwright refuses the run (PWTEST_SHARD_WEIGHTS).
  const source = readFileSync(join(process.cwd(), "playwright.config.ts"), "utf8");
  const weights = /export const CI_SHARD_WEIGHTS = "([^"]+)"/.exec(source)?.[1] ?? "";
  it("are four whole numbers for CI's four shards", () => {
    const parts = weights.split(":");
    expect(parts).toHaveLength(4);
    for (const w of parts) expect(w).toMatch(/^\d+$/);
    expect(parts.map(Number).reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
  });
  it("apply only to CI's run of four shards, never over weights set by hand", () => {
    expect(source).toMatch(/process\.env\.CI && !process\.env\.PWTEST_SHARD_WEIGHTS && process\.argv\.some\(/);
    expect(source).toContain("\\/4$");
  });
});
