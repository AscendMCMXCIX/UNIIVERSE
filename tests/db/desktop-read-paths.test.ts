import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";
import { accountMatches, appSettings, lineups, matchDetails, riotAccounts, teams, type MatchParticipantDetail } from "@/server/db/schema";
import { summariseMatches } from "@/server/accounts/match-summary";
import { currentSeason } from "@/server/accounts/sync";
import { MULTIKILL_RATES_KEY, invalidateMultikillRatesCache, loadMultikillRates } from "@/server/leaderboards/multikill-rates-store";
import { createPlayer, getCurrentLineup, getOrCreateTeam } from "@/server/repositories/team";
import { invalidateCache } from "@/server/observability/cache";

/*
  The desktop's copy never creates or computes shared rows (docs/2.0/SYNC.md §1): they come from the
  server with the sync. Four read paths write on the web, on purpose: a missing team and a missing
  lineup are created on first read, games are summarised when the Leaderboards or Played Together
  read them, and the Leaderboards work out and store the multikill champion rates when none are
  stored. On the device (PLATFORM "desktop", src/lib/platform.ts) they write nothing. The desktop's
  sweep (apps/desktop/e2e/read-paths.spec.ts) catches the writes the demo copy sets off, through the
  copy's read-only session; the demo copy holds a team and a lineup, so their branches are held here.
  The web's own behaviour, with PLATFORM "web", is each test's control. Synthetic data only.
*/

const platform = vi.hoisted(() => ({ current: "web" as "web" | "desktop" }));
vi.mock("@/lib/platform", () => ({
  get PLATFORM() {
    return platform.current;
  },
}));

let handle: DbHandle;

beforeAll(async () => {
  handle = await testDb();
}, 60_000);
afterAll(async () => {
  await handle.close();
});

/** postgres-js returns the rows; PGlite wraps them in { rows }. */
async function rows(table: "teams" | "lineups"): Promise<number> {
  const result = (await handle.db.execute(sql.raw(`SELECT count(*)::int AS n FROM ${table}`))) as unknown as { rows?: { n: number }[] } | { n: number }[];
  return Number((Array.isArray(result) ? result : (result.rows ?? []))[0]?.n);
}

const part = (puuid: string, teamId: number): MatchParticipantDetail => ({ puuid, name: null, teamId, championId: null, championKey: 0, champLevel: 15, position: null, win: teamId === 100, kills: 3, deaths: 2, assists: 4, cs: 150, gold: 9000, damage: 12000, damageTaken: 15000, vision: 20, wardsPlaced: 8, items: null, spells: null, runes: null });

describe("the copy's read paths", () => {
  it("never create the team: the device says it has not been synced, where the web creates it", async () => {
    expect(await rows("teams")).toBe(0);
    platform.current = "desktop";
    await expect(getOrCreateTeam(handle.db)).rejects.toThrow("The team has not been synced to this device yet.");
    expect(await rows("teams")).toBe(0);
    platform.current = "web";
    const team = await getOrCreateTeam(handle.db);
    expect(await rows("teams")).toBe(1);
    // Once the team is there, the device reads it as the web does.
    invalidateCache("team");
    platform.current = "desktop";
    expect(await getOrCreateTeam(handle.db)).toEqual(team);
    platform.current = "web";
  });

  it("never create the lineup: the device shows an empty one, where the web creates it", async () => {
    const [team] = await handle.db.select({ id: teams.id }).from(teams).limit(1);
    platform.current = "desktop";
    expect(await getCurrentLineup(handle.db, team!.id)).toEqual({ id: "", name: "Active lineup", slots: {}, substitutes: {}, isComplete: false });
    expect(await rows("lineups")).toBe(0);
    platform.current = "web";
    const created = await getCurrentLineup(handle.db, team!.id);
    expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await handle.db.select({ id: lineups.id }).from(lineups)).toEqual([{ id: created.id }]);
    // Once the lineup is there, the device reads it as the web does.
    platform.current = "desktop";
    expect(await getCurrentLineup(handle.db, team!.id)).toEqual(created);
    platform.current = "web";
  });

  it("never summarise games: the device leaves that to the server, where the web's read path does it", async () => {
    const db = handle.db;
    const [team] = await db.select({ id: teams.id }).from(teams).limit(1);
    const player = await createPlayer(db, team!.id, { displayName: "Read Path", primaryRole: "MID", primaryPool: [] });
    const [{ id: account }] = (await db.insert(riotAccounts).values({ ownerType: "player", playerId: player.id, gameName: "readpath", tagLine: "T", platform: "oc1", puuid: "puuid-read-path", label: "main" }).returning({ id: riotAccounts.id })) as [{ id: string }];
    await db.insert(accountMatches).values({ accountId: account, matchId: "OC1_READ_PATH", gameCreation: 1, queueId: 420, championId: "Ahri", role: "MID", win: true, patch: "16.1", gameDuration: 1800, kills: 5, deaths: 1, assists: 2, cs: 200, damage: 20000, visionScore: 20 });
    await db.insert(matchDetails).values({ matchId: "OC1_READ_PATH", gameCreation: 1, gameDuration: 1800, teams: [], participants: [part("puuid-read-path", 100), part("other", 200)] });
    const summarisedAt = async () => (await db.select({ at: accountMatches.summarisedAt }).from(accountMatches).where(and(eq(accountMatches.accountId, account), eq(accountMatches.matchId, "OC1_READ_PATH"))))[0]!.at;

    platform.current = "desktop";
    expect(await summariseMatches(db, { accountIds: [account] })).toBe(0);
    expect(await summarisedAt()).toBeNull();
    platform.current = "web";
    expect(await summariseMatches(db, { accountIds: [account] })).toBe(1);
    expect(await summarisedAt()).not.toBeNull();
  });

  it("never work out the multikill champion rates: the device scores with what the server stored", async () => {
    const db = handle.db;
    const season = await currentSeason(db);
    const storedRows = async () => (await db.select({ key: appSettings.key }).from(appSettings).where(eq(appSettings.key, MULTIKILL_RATES_KEY))).length;
    expect(await storedRows()).toBe(0);

    platform.current = "desktop";
    invalidateMultikillRatesCache();
    expect(await loadMultikillRates(db, season, "nested")).toEqual({ table: null, stored: null, reason: "not-stored" });
    expect(await storedRows()).toBe(0);

    platform.current = "web";
    invalidateMultikillRatesCache();
    const computed = await loadMultikillRates(db, season, "nested");
    expect(computed).toMatchObject({ computed: true, stored: { season, rule: "nested" } });
    expect(computed.table).not.toBeNull();
    expect(await storedRows()).toBe(1);

    // Once the server has stored them, the device scores with them as the web does.
    platform.current = "desktop";
    invalidateMultikillRatesCache();
    const read = await loadMultikillRates(db, season, "nested");
    expect(read).toMatchObject({ computed: false, stored: { season, rule: "nested" } });
    expect(read.table).not.toBeNull();
    // The rates as stored (the table built from them holds a function, so the rates are compared).
    expect(read.stored).toEqual(JSON.parse(JSON.stringify(computed.stored)));
    platform.current = "web";
  });
});
