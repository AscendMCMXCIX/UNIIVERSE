import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { highEloCounts } from "@/server/db/schema";

/*
  The high-elo tables (docs/HIGH_ELO_EVIDENCE.md, "What is stored"; migration 0072): the page's read
  only. The Master+ source is SUPERSEDED (30 Nov 2026) by Champion Intel's global builds
  (docs/GLOBAL_BUILDS.md): its sampler and job are retired, nothing writes here any more, and the
  tables stay as they are (no destructive migration). Counts only: nothing here takes or returns a
  player, a game or a Riot ID.
*/

/**
 * The page's rows for one champion on the window's patches, every region together and every
 * opponent: a range of the key (it leads with the champion). Totals only.
 */
export async function highEloChampionCounts(db: Db, input: { champion: string; patches: readonly string[] }): Promise<Array<{ patch: string; role: string; kind: string; value: string; n: number; w: number; w2: number; ww: number }>> {
  if (!input.patches.length) return [];
  return db
    .select({ patch: highEloCounts.patch, role: highEloCounts.role, kind: highEloCounts.kind, value: highEloCounts.value, n: highEloCounts.n, w: highEloCounts.w, w2: highEloCounts.w2, ww: highEloCounts.ww })
    .from(highEloCounts)
    .where(and(eq(highEloCounts.champion, input.champion), inArray(highEloCounts.patch, [...input.patches]), eq(highEloCounts.region, "all"), eq(highEloCounts.opponent, "")));
}
