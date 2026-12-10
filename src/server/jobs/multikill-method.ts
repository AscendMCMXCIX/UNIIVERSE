import { defineJob } from "./registry";
import { runMultikillMethodAudit } from "@/server/leaderboards/multikill-method-audit";

/**
 * Read-only audit of the multikill Performance method (docs/TEAM_LEADERBOARDS.md, "The method audit,
 * 10 Dec 2026"): the data behind it (counters, positions, duplicates), the comparison pool's size and
 * coverage, the champion-position baseline's accuracy out of sample (halves of the pool by match, K
 * 0 to 100, by role, queue, game length, predicted rate and cell size, and whether queue or length
 * factors help), each member's figures with standard errors and leave-one-out under labels P1…, the
 * bias correlations and the split-half reliability. Run by hand only (Data jobs `multikill-method`,
 * or Admin's "Run check"); never scheduled. Its answer holds counts, rates and labels only: no name,
 * id, PUUID, match id or champion. Changes nothing.
 */
defineJob({
  key: "multikill-method",
  kind: "check",
  cost: "Reads the season's stored games and the players' multikill counters in four grouped statements (a few hundred KB at most from the database): run it when you need its answer.",
  description:
    "Read-only: the multikill Performance method checked on the stored season games: data and duplicates, the comparison pool's size and coverage, the baseline's accuracy on held-out games, members' figures with standard errors and leave-one-out under anonymous labels, bias and reliability. Anonymous figures only. Changes nothing.",
  defaultIntervalMinutes: null,
  allowConcurrent: true,
  run: async (ctx) => {
    const { summary } = await runMultikillMethodAudit(ctx.db);
    const k25 = summary.accuracy.perPull.find((p) => p.pull === summary.accuracy.atPull);
    ctx.log(`multikill-method: ${summary.members} members · ${summary.pool.games} pool games in ${summary.pool.cells} cells · held-out O/E at K ${summary.accuracy.atPull} ${k25?.oe ?? "none"} · ${summary.cost.totalMs} ms`);
    const problem = summary.pool.games === 0 ? "no comparison pool for the season" : summary.members === 0 ? "no member on the board" : null;
    return { ok: true, degraded: !!problem, ...(problem ? { error: problem } : {}), summary };
  },
});
