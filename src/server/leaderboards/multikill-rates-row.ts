import { sql } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { CHAMPION_RATES_FORMAT, type StoredChampionRates } from "@/domain/multikill-champion-rates";

/*
  The app_settings row that holds the multikill score's champion rates (multikill-rates-store.ts), and
  how an erasure clears it: kept apart from the store so the erasure (server/privacy/erasure.ts) needs
  nothing of the leaderboards' loading.

  The guard against storing what an erasure removed is a mark the erasure leaves, never a comparison
  of clocks: each clear adds one to the row's `generation`, under the row's lock, in the erasure's own
  transaction, and records its time (the mark is both: clearMarkOf). A computation reads the mark
  before it reads any game, and stores only while the row, locked, still has that mark. Under READ
  COMMITTED a computation that starts while an erasure is still open reads the games as they were
  before it; its store then waits on the erasure's lock, finds the mark the erasure committed and
  stores nothing (multikill-rates-store.ts, storeSeasonRates). Comparing times could not tell: such a
  computation starts after the clear, and two instances' clocks differ.
*/

/** The app_settings row that holds every season's champion rates. */
export const MULTIKILL_RATES_KEY = "multikill-champion-rates";

/** The stored row: every season's rates (anonymous counts per champion and position), and how often an erasure has cleared them. */
export interface StoredMultikillRates {
  format: typeof CHAMPION_RATES_FORMAT;
  seasons: Record<string, StoredChampionRates>;
  /** ISO time an erasure last cleared them (with `generation`, the mark a computation checks: clearMarkOf). */
  clearedAt?: string;
  /** How many times an erasure has cleared them (none: 0). A computation stores only while the mark is what it read before reading any game. */
  generation?: number;
}

/**
 * The mark the last erasure left on the row: its generation and when it cleared ("0:" for no row, or
 * one never cleared). Both, so a row that was somehow deleted and cleared again (generation 1 again)
 * still differs by its time.
 */
export function clearMarkOf(value: Partial<StoredMultikillRates> | null | undefined): string {
  const g = value?.generation;
  return `${typeof g === "number" && Number.isInteger(g) && g >= 0 ? g : 0}:${typeof value?.clearedAt === "string" ? value.clearedAt : ""}`;
}

/**
 * Clears every stored season, in the erasure's own transaction, so no stored rate holds the erased
 * person's games: the next page load (once) or the daily refresh works them out again from what is
 * left. The row stays, its generation one more (worked out in the statement, under the row's lock,
 * so two erasures at once each add one) and the time recorded, so a computation that read the games
 * before this transaction commits is not stored over it. This instance's copy in memory goes with
 * clearCachesAfterErasure.
 */
export async function clearMultikillRates(tx: Db, at = new Date()): Promise<void> {
  const clearedAt = at.toISOString();
  const cleared = (generation: ReturnType<typeof sql>) =>
    sql`jsonb_build_object('format', ${CHAMPION_RATES_FORMAT}::int, 'seasons', '{}'::jsonb, 'clearedAt', ${clearedAt}::text, 'generation', ${generation})`;
  await tx.execute(sql`
    INSERT INTO app_settings (key, value, updated_at) VALUES (${MULTIKILL_RATES_KEY}, ${cleared(sql`1`)}, ${clearedAt}::timestamptz)
    ON CONFLICT (key) DO UPDATE SET
      value = ${cleared(sql`CASE WHEN jsonb_typeof(app_settings.value->'generation') = 'number' THEN (app_settings.value->>'generation')::numeric::int + 1 ELSE 1 END`)},
      updated_at = excluded.updated_at`);
}
