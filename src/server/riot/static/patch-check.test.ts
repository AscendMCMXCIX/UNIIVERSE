import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { abilityFixture } from "./ability-fixture";
import { DataDragonUnavailable, downloadStatusError, PATCH_CHECK_UNAVAILABLE, patchCheckAnnotations, patchCheckExit, patchCounts, patchDiff, patchProblems } from "./patch-check";
import { NOT_THE_MECHANIC } from "@/domain/champion-lookup/mechanics";
import type { DdragonChampionAbilities } from "@/domain/champion-lookup/types";

/*
  The patch-day check's counting (scripts/patch-check.ts, docs/PATCH_MAINTENANCE.md), on the committed
  offline fixture (Data Dragon 16.22.1): what the app's own rules make of every champion, what changed
  against a baseline, and what fails a patch check (a rules crash, a drop in resolved figures).
*/

const fixture = abilityFixture();
const clone = (): Record<string, DdragonChampionAbilities> => JSON.parse(JSON.stringify(fixture.champions)) as Record<string, DdragonChampionAbilities>;

describe("the patch check's counts", () => {
  it("counts the fixture's champions, spells, costs, cooldowns and mechanics chips", () => {
    const c = patchCounts(fixture.champions);
    expect(c.champions).toBe(Object.keys(fixture.champions).length);
    expect(c.spells).toBe(c.champions * 4);
    expect(c.costs.perRank + c.costs.none + c.costs.words + c.costs.unresolved).toBe(c.spells);
    expect(c.costs.perRank).toBeGreaterThan(300);
    expect(c.mechanicChips).toBeGreaterThan(c.champions);
    expect(Object.values(c.cooldowns).reduce((a, b) => a + b, 0)).toBe(c.spells);
    expect(c.resolved).toBeGreaterThan(c.spells * 0.8);
    // Costs and cooldowns apart: each spell's cost resolves unless unresolved, its cooldown unless unknown.
    expect(c.resolvedCosts).toBe(c.spells - c.costs.unresolved);
    expect(c.resolvedCooldowns).toBe(c.spells - Object.entries(c.cooldowns).filter(([k]) => k.startsWith("unknown")).reduce((a, [, n]) => a + n, 0));
    expect(c.resolved).toBeGreaterThanOrEqual(Math.max(c.resolvedCosts, c.resolvedCooldowns));
  });

  it("finds nothing changed between the fixture and itself, and no stale exception", () => {
    expect(patchDiff(fixture.champions, fixture.champions)).toEqual({ added: [], removed: [], textChanged: 0, cooldownChanged: 0, costChanged: 0, staleMechanicExceptions: [], staleCooldownExceptions: [] });
  });

  it("finds a new champion, a changed text, cooldown and cost, and an exception pinned to a text that changed", () => {
    const next = clone();
    const [key] = [...NOT_THE_MECHANIC.keys()];
    const [champion, slot] = key!.split("|");
    const pinned = next[champion!]!.abilities.find((a) => a.slot === slot)!;
    pinned.textHash = "0000000000000000";
    const riven = next.Riven!.abilities.find((a) => a.slot === "Q")!;
    riven.cooldown = [12, 12, 12, 12, 12];
    riven.cost = [5, 5, 5, 5, 5];
    next.Newcomer = { ...next.Riven!, championId: "Newcomer" };
    delete next.Zyra;
    const d = patchDiff(fixture.champions, next);
    expect(d.added).toEqual(["Newcomer"]);
    expect(d.removed).toEqual(["Zyra"]);
    expect(d.textChanged).toBe(1);
    expect(d.cooldownChanged).toBe(1);
    expect(d.costChanged).toBe(1);
    expect(d.staleMechanicExceptions).toEqual([key]);
  });

  it("fails on a champion the rules could not read, and on resolved figures dropping beyond the limit", () => {
    const baseline = patchCounts(fixture.champions);
    expect(patchProblems({ unreadable: [], baseline, next: baseline, maxDropPct: 5 })).toEqual([]);
    expect(patchProblems({ unreadable: ["Newcomer"], baseline, next: baseline, maxDropPct: 5 })[0]).toMatch(/could not read: Newcomer/);
    // Riot changes the resource line's placeholders: no cost resolves any more.
    const broken = clone();
    for (const c of Object.values(broken)) for (const a of c.abilities) if (a.resource) a.resource = `{{ newcost }} ${a.resource}`;
    const problems = patchProblems({ unreadable: [], baseline, next: patchCounts(broken), maxDropPct: 5 });
    expect(problems.some((p) => /resolved costs or cooldowns fell/.test(p))).toBe(true);
    expect(problems.some((p) => /^resolved costs fell/.test(p))).toBe(true);
  });

  it("fails when every cooldown stops resolving, although nearly every spell's cost still does", () => {
    const baseline = patchCounts(fixture.champions);
    // Riot changes the cooldown fields: every array empty (the schema still reads it), so no cooldown shows anywhere.
    const broken = clone();
    for (const c of Object.values(broken)) for (const a of c.abilities) a.cooldown = [];
    const next = patchCounts(broken);
    expect(next.resolvedCooldowns).toBe(0);
    expect(next.resolvedCosts).toBe(baseline.resolvedCosts);
    // The combined share moves less than the limit (a cost still resolves for almost every spell)…
    expect(((baseline.resolved - next.resolved) / baseline.spells) * 100).toBeLessThan(5);
    // …but the cooldowns' own share fails the check.
    const problems = patchProblems({ unreadable: [], baseline, next, maxDropPct: 5 });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^resolved cooldowns fell from \d+(\.\d)?% to 0% of spells \(more than 5 points\)$/);
  });
});

/*
  How a run ends (30 Nov 2026): the Production check's daily run now runs this check, so its exit
  codes decide what fails there. A format change (a problem, a file no longer served, an answer that
  is not JSON) is 1 and fails the run into its production-check issue; Data Dragon not answering is 2,
  a warning; an exception whose Riot text changed never fails, it is a warning to review.
*/
describe("the patch check's outcome", () => {
  it("is 1 for a problem, 0 without one, whatever exceptions went stale (they are never a problem)", () => {
    expect(patchCheckExit({ problems: ["1 champion(s) the rules could not read: Aatrox"] })).toBe(1);
    expect(patchCheckExit({ problems: [] })).toBe(0);
    // A stale exception is not a problem: patchProblems never sees the diff.
    const next = clone();
    const [key] = [...NOT_THE_MECHANIC.keys()];
    const [champion, slot] = key!.split("|");
    next[champion!]!.abilities.find((a) => a.slot === slot)!.textHash = "0000000000000000";
    expect(patchDiff(fixture.champions, next).staleMechanicExceptions).toEqual([key]);
    const problems = patchProblems({ unreadable: [], baseline: patchCounts(fixture.champions), next: patchCounts(next), maxDropPct: 5 });
    expect(problems).toEqual([]);
    expect(patchCheckExit({ problems })).toBe(0);
  });

  it("is 2 when Data Dragon did not answer (the network, a timeout, a 5xx or 429), 1 for a missing file or any other error", () => {
    expect(PATCH_CHECK_UNAVAILABLE).toBe(2);
    expect(patchCheckExit({ error: new DataDragonUnavailable("Data Dragon did not answer for https://example.invalid (TimeoutError)") })).toBe(2);
    for (const status of [500, 502, 503, 504, 429]) expect(patchCheckExit({ error: downloadStatusError(status, "u") }), String(status)).toBe(2);
    for (const status of [403, 404, 410]) expect(patchCheckExit({ error: downloadStatusError(status, "u") }), String(status)).toBe(1);
    expect(downloadStatusError(404, "https://ddragon.leagueoflegends.com/x.json").message).toBe("Data Dragon answered 404 for https://ddragon.leagueoflegends.com/x.json");
    expect(patchCheckExit({ error: new SyntaxError("Unexpected token < in JSON") })).toBe(1);
    expect(patchCheckExit({ error: new Error("Not a Data Dragon version: x") })).toBe(1);
    expect(patchCheckExit({ error: "a thrown string" })).toBe(1);
  });

  it("annotates GitHub's run: a warning for each stale exception, an error for each problem, each on one line", () => {
    const lines = patchCheckAnnotations({ staleMechanicExceptions: ["Ahri|E"], staleCooldownExceptions: ["Zed|R"], problems: ["resolved costs fell from 94% to 80% of spells (more than 5 points)", "two\nlines"] });
    expect(lines).toEqual([
      "::warning::Patch check: the mechanics exception Ahri|E is pinned to Riot's old text; review it (docs/PATCH_MAINTENANCE.md, step 4).",
      "::warning::Patch check: the cooldown exception Zed|R is pinned to Riot's old array; review it (docs/PATCH_MAINTENANCE.md, step 4).",
      "::error::Patch check: resolved costs fell from 94%25 to 80%25 of spells (more than 5 points) (docs/PATCH_MAINTENANCE.md, step 5).",
      "::error::Patch check: two%0Alines (docs/PATCH_MAINTENANCE.md, step 5).",
    ]);
    expect(patchCheckAnnotations({ staleMechanicExceptions: [], staleCooldownExceptions: [], problems: [] })).toEqual([]);
  });
});

/*
  The Production check's step (production-check.yml, "Patch-day format check"): the daily scheduled
  run only, after the install, with its result in the step summary and, on a failure, in the
  production-check issue. The step's own script runs here with a stand-in for the check.
*/
describe("the Production check's patch-day step", () => {
  const ROOT = path.resolve(__dirname, "../../../..");
  const WORKFLOW = readFileSync(path.join(ROOT, ".github/workflows/production-check.yml"), "utf8");
  const LINES = WORKFLOW.split("\n");
  const stepAt = LINES.findIndex((l) => l.trim() === "- name: Patch-day format check (daily run)");

  function stepScript(): string {
    const run = LINES.findIndex((l, i) => i > stepAt && /^\s+run: \|$/.test(l));
    const indent = LINES[run]!.search(/\S/);
    const body: string[] = [];
    for (const line of LINES.slice(run + 1)) {
      if (line.trim() !== "" && line.search(/\S/) <= indent) break;
      body.push(line);
    }
    const margin = Math.min(...body.filter((l) => l.trim() !== "").map((l) => l.search(/\S/)));
    return body.map((l) => l.slice(margin)).join("\n");
  }

  /** Runs the step as GitHub does (`bash -e`), with `pnpm` printing `output` and exiting `code`. */
  function runStep(output: string, code: number) {
    const dir = mkdtempSync(path.join(tmpdir(), "patch-step-"));
    try {
      const bin = path.join(dir, "bin");
      mkdirSync(bin);
      writeFileSync(path.join(dir, "out.txt"), output);
      writeFileSync(path.join(bin, "pnpm"), `#!/usr/bin/env bash\n[ "$*" = "exec tsx scripts/patch-check.ts" ] || exit 99\ncat "${path.join(dir, "out.txt")}"\nexit ${code}\n`);
      chmodSync(path.join(bin, "pnpm"), 0o755);
      writeFileSync(path.join(dir, "step.sh"), stepScript());
      const summary = path.join(dir, "summary.md");
      const r = spawnSync("bash", ["-e", path.join(dir, "step.sh")], { cwd: dir, encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH ?? ""}`, GITHUB_STEP_SUMMARY: summary } as unknown as NodeJS.ProcessEnv });
      return { status: r.status, out: r.stdout, summary: readFileSync(summary, "utf8"), md: readFileSync(path.join(dir, "patch-check.md"), "utf8") };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("runs on the daily scheduled run only, after a successful install, never skipped by another earlier failure, and its failure reaches the issue", () => {
    const install = LINES.findIndex((l) => l.trim() === "- id: install");
    expect(install).toBeGreaterThan(0);
    expect(LINES[install + 1]!.trim()).toBe("run: pnpm install --frozen-lockfile");
    expect(stepAt).toBeGreaterThan(install);
    expect(LINES[stepAt + 1]!.trim()).toBe("id: patch");
    // A failed install (pnpm missing, exit 127) is not a format change Riot made: the step is skipped.
    expect(LINES[stepAt + 2]!.trim()).toBe("if: ${{ !cancelled() && github.event_name == 'schedule' && steps.install.outcome == 'success' }}");
    expect(stepScript()).toContain("pnpm exec tsx scripts/patch-check.ts > patch-check.log 2>&1 || status=$?");
    // The Report step: its outcome fails the check, its lines go into the issue.
    expect(WORKFLOW).toContain("PATCH: ${{ steps.patch.outcome }}");
    expect(WORKFLOW).toContain('[ "$PATCH" = "failure" ]');
    expect(WORKFLOW).toContain("if [ -f patch-check.md ] && grep -q '^- FAIL' patch-check.md; then grep '^- FAIL\\|^  - ' patch-check.md; fi");
  });

  it("passes with no problem, and counts stale exceptions as warnings without failing", () => {
    const ok = runStep("No problem: the rules read every champion.\n", 0);
    expect(ok.status).toBe(0);
    expect(ok.md).toMatch(/^## Patch-day format check\n- ok: /);
    expect(ok.summary).toBe(ok.md);
    const stale = runStep("::warning::Patch check: the mechanics exception Ahri|E is pinned to Riot's old text; review it.\n::warning::Patch check: the cooldown exception Zed|R is pinned to Riot's old array; review it.\nNo problem.\n", 0);
    expect(stale.status).toBe(0);
    expect(stale.md).toContain("- warning: 2 exception(s) pinned to Riot's old text or array, to review (docs/PATCH_MAINTENANCE.md, step 4).");
    expect(stale.md).not.toContain("FAIL");
  });

  it("fails on a format change, naming each problem", () => {
    const changed = runStep("::error::Patch check: resolved costs fell.\nPROBLEM: resolved costs fell from 94% to 80% of spells (more than 5 points)\nPROBLEM: 2 champion(s) the rules could not read: Ahri, Zed\nSee docs/PATCH_MAINTENANCE.md.\n", 1);
    expect(changed.status).toBe(1);
    expect(changed.md).toContain("- FAIL: Champion Intel's rules over Data Dragon's latest files: a format change Riot made");
    expect(changed.md).toContain("  - resolved costs fell from 94% to 80% of spells (more than 5 points)\n  - 2 champion(s) the rules could not read: Ahri, Zed\n");
  });

  it("fails without calling it a format change when the check listed no problem, naming its last line", () => {
    // A file Data Dragon no longer serves, or refuses (a 4xx): the check stopped before reading anything.
    const missing = runStep("Data Dragon answered 403 for https://ddragon.leagueoflegends.com/cdn/16.24.1/data/en_US/championFull.json\n", 1);
    expect(missing.status).toBe(1);
    expect(missing.md).toContain("- FAIL: the patch check could not run: Data Dragon answered 403 for https://ddragon.leagueoflegends.com/cdn/16.24.1/data/en_US/championFull.json (exit 1; ");
    expect(missing.md).not.toContain("format change");
    // The check never started (a missing tool, exit 127).
    const notRun = runStep("sh: 1: tsx: not found\n", 127);
    expect(notRun.status).toBe(127);
    expect(notRun.md).toContain("- FAIL: the patch check could not run: sh: 1: tsx: not found (exit 127; ");
    expect(notRun.md).not.toContain("format change");
    const silent = runStep("", 1);
    expect(silent.md).toContain("- FAIL: the patch check could not run: no output (exit 1; ");
    // Each still reaches the issue (the Report step takes the step's "- FAIL" lines).
    for (const r of [missing, notRun, silent]) expect(r.md.split("\n").filter((l) => /^- FAIL|^ {2}- /.test(l))).toHaveLength(1);
  });

  it("only warns when Data Dragon did not answer", () => {
    const down = runStep("Data Dragon did not answer for https://ddragon.leagueoflegends.com/api/versions.json (TimeoutError)\n", 2);
    expect(down.status).toBe(0);
    expect(down.md).toContain("- warning: Data Dragon did not answer, so its latest files were not checked");
    expect(down.out).toContain("::warning::Data Dragon did not answer; the patch-day format check is skipped this run.");
  });
});
