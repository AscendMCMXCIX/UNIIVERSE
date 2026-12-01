import { defineJob } from "./registry";
import { runMultikillAudit } from "@/server/leaderboards/multikill-audit";

/**
 * Read-only check of the multikill score's role averages (docs/TEAM_LEADERBOARDS.md, "The role
 * averages"): ROLE_RATE measured again over the other players in the members' stored season games,
 * each role's drift from it (flagged beyond 5% or 2 standard errors), the board's order with the
 * champion rates pulled towards the measured role rates under labels, the stored champion rates'
 * pool size and age, and the guard that the board's scores are the formula's. Run by hand
 * only (Data jobs `multikill-audit`, or Admin's "Run check"); never scheduled. Its answer holds rates,
 * counts and labels only: no name, id, PUUID, match id, and no member's score beside who they are.
 * Changes nothing.
 */
defineJob({
  key: "multikill-audit",
  kind: "check",
  cost: "Reads the season's stored games and the players' multikill counters once (a SUM and COUNT per position, a few KB from the database): run it when you need its answer.",
  description:
    "Read-only: the multikill score's role averages measured again on the stored season games (the other players in members' games), each role's drift from the constants, the board's order with the measured rates under anonymous labels, the stored champion rates' pool size and age, and a guard that the board's scores follow the formula. Anonymous figures only. Changes nothing.",
  defaultIntervalMinutes: null,
  allowConcurrent: true,
  run: async (ctx) => {
    const { summary } = await runMultikillAudit(ctx.db);
    ctx.log(`multikill-audit: ${summary.scope.membersRanked} ranked members · ${summary.scope.comparisonGames} comparison games · drifted ${summary.drift.flagged.length ? summary.drift.flagged.join(", ") : "none"} · same first with measured rates ${summary.order.sameFirst}`);
    const problem = !summary.scope.ready ? `not compared: ${summary.scope.reason}` : !summary.guard.matches ? "the board's scores differ from the formula's" : null;
    return { ok: true, degraded: !!problem, ...(problem ? { error: problem } : {}), summary };
  },
});
