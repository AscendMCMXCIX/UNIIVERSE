import type { Db } from "@/server/db/types";
import { appSettings } from "@/server/db/schema";
import { CHAMPION_RATES_FORMAT, type StoredChampionRates } from "@/domain/multikill-champion-rates";

/*
  The app_settings row that holds the multikill score's champion rates (multikill-rates-store.ts), and
  how an erasure clears it: kept apart from the store so the erasure (server/privacy/erasure.ts) needs
  nothing of the leaderboards' loading.
*/

/** The app_settings row that holds every season's champion rates. */
export const MULTIKILL_RATES_KEY = "multikill-champion-rates";

/** The stored row: every season's rates (anonymous counts per champion and position), and when an erasure last cleared them. */
export interface StoredMultikillRates {
  format: typeof CHAMPION_RATES_FORMAT;
  seasons: Record<string, StoredChampionRates>;
  /** ISO time an erasure cleared them; a computation that began before it is not stored. */
  clearedAt?: string;
}

/**
 * Clears every stored season, in the erasure's own transaction, so no stored rate holds the erased
 * person's games: the next page load (once) or the daily refresh works them out again from what is
 * left. The row stays, with the time it was cleared, so a computation that began before the erasure
 * is not stored over it. This instance's copy in memory goes with clearCachesAfterErasure.
 */
export async function clearMultikillRates(tx: Db, at = new Date()): Promise<void> {
  const value: StoredMultikillRates = { format: CHAMPION_RATES_FORMAT, seasons: {}, clearedAt: at.toISOString() };
  await tx
    .insert(appSettings)
    .values({ key: MULTIKILL_RATES_KEY, value, updatedAt: at })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: at } });
}
