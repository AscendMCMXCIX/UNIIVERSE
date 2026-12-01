import type { Db } from "@/server/db/types";
import { getDbHandle, type DbHandle } from "@/server/db/client";
import { getCurrentPatch } from "@/server/repositories/champions";
import { runJob } from "@/server/jobs";
import { applyFullRosterFixture, applyNewSeasonFixture, applyScreenshotFixture, applyWideChampionFixture, seedDemoAccounts, seedDemoRoster, seedDemoVerificationAccount } from "@/server/demo/seed";
import { applyDemoEncounters } from "@/server/demo/encounters-fixture";
import { seedDemoGlobalBuilds } from "@/server/demo/global-builds";
import { seedChampionAbilitiesFromFixture } from "@/server/riot/static/abilities";
import { seedShardNamesFromFixture } from "@/server/riot/static/shard-names";

declare global {
  var __uniiverseBootstrapped: Promise<void> | undefined;
}

/**
 * First-run bootstrap: make sure champions exist (sync from Data Dragon, or the offline fixture
 * when unreachable) and, in local/demo mode, seed the demo roster, its linked accounts and their
 * games.
 * Runs once per process and never blocks subsequent requests.
 */
export async function ensureBootstrapped(): Promise<DbHandle> {
  const handle = await getDbHandle();
  if (!globalThis.__uniiverseBootstrapped) {
    globalThis.__uniiverseBootstrapped = bootstrap(handle).catch((err) => {
      console.error("[bootstrap] failed:", err);
      globalThis.__uniiverseBootstrapped = undefined;
    });
  }
  await globalThis.__uniiverseBootstrapped;
  return handle;
}

/**
 * The full-roster layout check (UNIIVERSE_DEMO_FULL_ROSTER=1, Release 19): on the in-memory demo only,
 * decided once here for both of its halves (the substitutes' multikill counts in seedDemoAccounts, the
 * members in setup in applyFullRosterFixture). On a file (`pnpm dev`'s ./.data) or Postgres demo the
 * flag does nothing: half of it, written once, outlived the flag there.
 */
export function demoFullRoster(mode: DbHandle["mode"], env: Record<string, string | undefined> = process.env): boolean {
  return env.UNIIVERSE_DEMO_FULL_ROSTER === "1" && mode === "pglite-memory";
}

/**
 * All Champions' one-screen workspace check (UNIIVERSE_DEMO_WIDE_CHAMPION=1, 27 Nov 2026): Demo Top
 * gets Ambessa with 40 lane opponents, Aatrox in two positions and 30 champions in all
 * (applyWideChampionFixture), on the in-memory demo only, as the full roster is.
 */
export function demoWideChampion(mode: DbHandle["mode"], env: Record<string, string | undefined> = process.env): boolean {
  return env.UNIIVERSE_DEMO_WIDE_CHAMPION === "1" && mode === "pglite-memory";
}

/**
 * A new season's first days (UNIIVERSE_DEMO_NEW_SEASON=1, 1 Dec 2026): after the demo is seeded, the next game version's
 * first patch becomes the current one, so the season views open on a season with no game yet (applyNewSeasonFixture). For
 * the browser specs' layout and wording checks, on the in-memory demo only, as the full roster is.
 */
export function demoNewSeason(mode: DbHandle["mode"], env: Record<string, string | undefined> = process.env): boolean {
  return env.UNIIVERSE_DEMO_NEW_SEASON === "1" && mode === "pglite-memory";
}

async function bootstrap(handle: DbHandle): Promise<void> {
  const db: Db = handle.db;
  const current = await getCurrentPatch(db);
  if (!current) {
    await runJob(db, "static-sync", "bootstrap");
  }
  const demoWanted = process.env.UNIIVERSE_SEED_DEMO === "true" || (process.env.UNIIVERSE_SEED_DEMO !== "false" && handle.mode !== "postgres");
  if (demoWanted) {
    // Champion Intel: a demo with no champion abilities stored (its champions came from the offline
    // fixture, or Data Dragon's files could not be read) gets the committed offline copy, labelled
    // as such. Never over abilities read from Data Dragon.
    await seedChampionAbilitiesFromFixture(db).catch((err) => console.error("[bootstrap] champion abilities not stored:", err));
    // The stat shards' names: the committed copy of CommunityDragon's (shard-names.ts), where none is
    // stored, so the demo names its shards without asking CommunityDragon. Never over names read from it.
    await seedShardNamesFromFixture(db).catch((err) => console.error("[bootstrap] stat shard names not stored:", err));
    await seedDemoRoster(db);
    // Layout checks of a full roster: the substitutes' games all carry their counts and the two members in setup play too, so
    // nine are active (in-memory demo only: demoFullRoster).
    const fullRoster = demoFullRoster(handle.mode);
    await seedDemoAccounts(db, { fullRoster });
    if (fullRoster) await applyFullRosterFixture(db);
    // Distinct other players per demo game, with a few recurring ones (synthetic DEMO_ games only).
    if (handle.mode !== "postgres") await applyDemoEncounters(db);
    // Champion Intel's global builds: synthetic weighted counts made by the contract's own counting, on every start, no cookie (in-memory demo only).
    if (handle.mode === "pglite-memory") await seedDemoGlobalBuilds(db).catch((err) => console.error("[bootstrap] demo global builds not seeded:", err));
    // All Champions' workspace: a champion with dozens of lane opponents and a list of 30 (in-memory demo only: demoWideChampion).
    if (demoWideChampion(handle.mode)) await applyWideChampionFixture(db).catch((err) => console.error("[bootstrap] wide champion not applied:", err));
    // Production's verification account, as Admin's People page shows it (no password; local only).
    if (handle.mode !== "postgres") await seedDemoVerificationAccount(db);
    // Screenshots and layout checks: real-length names, the local owner as a player (in-memory demo only).
    if (process.env.UNIIVERSE_DEMO_SCREENSHOT === "1" && handle.mode === "pglite-memory") await applyScreenshotFixture(db);
    // A new season's first days: last, once every demo game is in the season before (in-memory demo only: demoNewSeason).
    if (demoNewSeason(handle.mode)) await applyNewSeasonFixture(db).catch((err) => console.error("[bootstrap] new season not applied:", err));
  }
}

export async function getAppDb(): Promise<Db> {
  return (await ensureBootstrapped()).db;
}
