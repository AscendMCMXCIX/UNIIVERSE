import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";
import { accountMatches, patches } from "@/server/db/schema";
import { FixtureStaticProvider } from "@/server/riot/static/fixture";
import { syncStaticData } from "@/server/riot/static/sync";
import { applyNewSeasonFixture, seedDemoAccounts, seedDemoRoster } from "@/server/demo/seed";
import { currentSeason } from "@/server/accounts/sync";
import { getCurrentPatch } from "@/server/repositories/champions";
import { demoNewSeason } from "@/server/bootstrap";
import { patchSortKey } from "@/domain/patch";

/*
  The new-season demo (UNIIVERSE_DEMO_NEW_SEASON=1 on the in-memory demo, 1 Dec 2026; src/server/demo/seed.ts
  applyNewSeasonFixture, bootstrap's demoNewSeason): the browser specs' way to see the pages of a new season's first days,
  17.1 current with only 16.x games, as production will in January 2027. Only on the in-memory demo; the demo's games
  stay in the season before, and the assets keep the stored Data Dragon version.
*/

let handle: DbHandle;
beforeAll(async () => {
  handle = await testDb();
  const db = handle.db;
  await syncStaticData(db, new FixtureStaticProvider(), { fingerprint: false });
  // As the browser tests' server has it: Data Dragon pinned to 16.22.1.
  await db.update(patches).set({ isCurrent: false });
  await db.insert(patches).values({ id: "16.22", ddragonVersion: "16.22.1", isCurrent: true, sortKey: patchSortKey("16.22") }).onConflictDoUpdate({ target: patches.id, set: { isCurrent: true } });
  await seedDemoRoster(db);
  await seedDemoAccounts(db, { fullRoster: false });
}, 120_000);
afterAll(async () => {
  await handle.close();
});

describe("the new-season demo", () => {
  it("is for the in-memory demo only", () => {
    expect(demoNewSeason("pglite-memory", { UNIIVERSE_DEMO_NEW_SEASON: "1" })).toBe(true);
    expect(demoNewSeason("pglite-memory", {})).toBe(false);
    expect(demoNewSeason("postgres", { UNIIVERSE_DEMO_NEW_SEASON: "1" })).toBe(false);
    expect(demoNewSeason("pglite-file", { UNIIVERSE_DEMO_NEW_SEASON: "1" })).toBe(false);
  });

  it("makes the next game version's first patch current, with the stored assets, and leaves every demo game in the season before", async () => {
    const db = handle.db;
    expect(await currentSeason(db)).toBe(16);
    expect(await applyNewSeasonFixture(db)).toEqual({ patch: "17.1" });
    expect(await currentSeason(db)).toBe(17);
    expect(await getCurrentPatch(db)).toMatchObject({ patch: "17.1", ddragonVersion: "16.22.1" });
    const [{ current } = { current: 0 }] = await db.select({ current: sql<number>`count(*)::int` }).from(patches).where(sql`${patches.isCurrent}`);
    expect(current).toBe(1);
    const majors = await db.selectDistinct({ major: sql<string>`split_part(${accountMatches.patch}, '.', 1)` }).from(accountMatches).where(sql`${accountMatches.patch} is not null`);
    expect(majors.map((m) => m.major)).toEqual(["16"]);
  });
});
