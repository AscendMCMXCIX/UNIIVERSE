import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { rankedYearHealth } from "@/domain/ranked-year";
import { dbSizeHealth } from "@/domain/db-size";

/*
  The scheduled Data jobs run reads /api/health and fails, with one line, when production is unwell
  (.github/workflows/data-jobs.yml): that line is the owner's alert. On the first patch of a game
  version with no ranked year (18.1, January 2028; domain/ranked-year.ts) it names "ranked-year" and
  adds the app's own sentence saying which entry to add. This runs the workflow's own jq filter.
*/

const ROOT = path.resolve(__dirname, "../../../..");
const WORKFLOW = readFileSync(path.join(ROOT, ".github/workflows/data-jobs.yml"), "utf8");
const hasJq = spawnSync("jq", ["--version"]).status === 0;

/** The filter that words the scheduled run's health problem, exactly as the workflow has it. */
function problemFilter(): string {
  const start = WORKFLOW.indexOf(`problem="$(printf '%s' "$health" | jq -r --argjson hours "$SYNC_STALE_HOURS" '`);
  expect(start).toBeGreaterThan(0);
  const open = WORKFLOW.indexOf("'", WORKFLOW.indexOf("jq -r", start)) + 1;
  const close = WORKFLOW.indexOf("' 2>/dev/null", open);
  expect(close).toBeGreaterThan(open);
  return WORKFLOW.slice(open, close);
}

/** The workflow's own filter that leaves health's copy of the egress check out (the check runs next, in the same step). */
function egressFilter(): string {
  const line = WORKFLOW.split("\n").find((l) => l.includes(`.failingJobs -= ["egress"]`));
  expect(line).toBeDefined();
  return line!.slice(line!.indexOf("jq -c '") + "jq -c '".length, line!.lastIndexOf("' 2>/dev/null"));
}

const withoutEgress = (health: unknown) => {
  const r = spawnSync("jq", ["-c", egressFilter()], { input: JSON.stringify(health), encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
  return JSON.parse(r.stdout);
};

const problem = (health: unknown) => {
  const r = spawnSync("jq", ["-r", "--argjson", "hours", "12", problemFilter()], { input: JSON.stringify(health), encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout.trim();
};

describe.skipIf(!hasJq)("the scheduled Data jobs run's health line", () => {
  const healthy = { ok: true, failingJobs: [] as string[], data: { accounts: new Date().toISOString() } };

  it("names the ranked-year entry to add on a patch with no ranked year", () => {
    const line = problem({ ...healthy, failingJobs: ["ranked-year"], rankedYear: rankedYearHealth("18.1") });
    expect(line).toBe(`failing jobs: ranked-year (${rankedYearHealth("18.1").message})`);
    expect(line).toContain("add 2028's entry (major 18) to RANKED_YEARS in src/domain/ranked-year.ts");
  });

  it("adds the database's size to db-size (80% of its plan), in the Production check's words", () => {
    const near = dbSizeHealth({ bytes: 382 * 1048576, at: "2026-12-01T03:00:00.000Z" });
    expect(problem({ ...healthy, failingJobs: ["db-size"], databaseSize: near })).toBe(`failing jobs: db-size (${near.message})`);
    expect(problem({ ...healthy, failingJobs: ["db-size"], databaseSize: near })).toContain("The database is 400 MB, 80% of its 500 MB plan");
    // Under 80%: not listed, nothing said.
    expect(problem({ ...healthy, databaseSize: dbSizeHealth({ bytes: 156 * 1048576, at: "2026-12-01T03:00:00.000Z" }) })).toBe("");
  });

  it("words other failures as before, and says nothing when production is well", () => {
    expect(problem({ ...healthy, failingJobs: ["static-data", "riot-key"], rankedYear: rankedYearHealth("16.23") })).toBe("failing jobs: static-data, riot-key");
    // A deployment from before rankedYear: the failing keys only.
    expect(problem({ ...healthy, failingJobs: ["static-data"] })).toBe("failing jobs: static-data");
    expect(problem({ ...healthy, rankedYear: rankedYearHealth("16.23") })).toBe("");
    expect(problem({ ok: false })).toBe("the app or its database is not answering");
  });

  it("leaves out yesterday's failed egress check, which the same step checks again, and keeps the other failures (3 Dec 2026)", () => {
    // 1 Dec was over budget; the run on 2 Dec reported it and recorded the check as failed. On 3 Dec
    // health still listed "egress", so a 19.5 MB day failed the run on the old reading.
    expect(problem(withoutEgress({ ...healthy, failingJobs: ["egress"] }))).toBe("");
    expect(problem(withoutEgress({ ...healthy, failingJobs: ["egress", "static-data"] }))).toBe("failing jobs: static-data");
    expect(problem(withoutEgress({ ok: false }))).toBe("the app or its database is not answering");
    // The step itself still fails a day over budget: its egress check runs after health.
    expect(WORKFLOW.indexOf(`.failingJobs -= ["egress"]`)).toBeLessThan(WORKFLOW.indexOf(`"$APP_URL/api/jobs/egress"`));
  });
});
