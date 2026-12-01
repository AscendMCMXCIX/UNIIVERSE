import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";
import { accountMatches, accountMastery, matchDetails, players, riotAccounts, type MatchParticipantDetail } from "@/server/db/schema";
import { currentSeason } from "@/server/accounts/sync";
import { archivePlayer, createPlayer, getOrCreateTeam, setLineupSlot, setTeamMember } from "@/server/repositories/team";
import { createUser } from "@/server/repositories/users";
import { invalidateLeaderboardCache, loadLeaderboardData } from "@/server/leaderboards/service";
import { buildLeaderboardsView } from "@/server/leaderboards/recent-view";
import { forgetAccountRows } from "@/server/accounts/account-rows";
import { FixtureStaticProvider } from "@/server/riot/static/fixture";
import { syncStaticData } from "@/server/riot/static/sync";

/*
  Team Leaderboards read only what is already stored. These tests use synthetic accounts and games
  (no Riot request is made): who is eligible, one game per match when a player has two linked
  accounts, the per-player figures read from stored match details, and the cache noticing new
  games and membership changes.
*/

let handle: DbHandle;
let teamId: string;
let season: number;
let ace: string; // two linked accounts that share a match
let bea: string;
let personal: string;
let archived: string;
let pending: string;
let aceMain: string;
let aceSmurf: string;
let beaAcc: string;

const T0 = Date.UTC(2026, 5, 1);

function participant(puuid: string, teamId: number, over: Partial<MatchParticipantDetail> = {}): MatchParticipantDetail {
  return { puuid, name: null, teamId, championId: null, championKey: 0, champLevel: 15, position: null, win: teamId === 100, kills: 2, deaths: 3, assists: 4, cs: 150, gold: 10000, damage: 15000, damageTaken: 18000, vision: 20, wardsPlaced: 8, items: null, spells: null, runes: null, ...over };
}

async function account(playerId: string, puuid: string, label: string) {
  const [row] = await handle.db.insert(riotAccounts).values({ ownerType: "player", playerId, gameName: puuid, tagLine: "TEST", platform: "euw1", puuid, label, lastSyncAt: new Date(T0) }).returning({ id: riotAccounts.id });
  return row!.id;
}

async function games(accountId: string, prefix: string, n: number, over: Partial<typeof accountMatches.$inferInsert> = {}) {
  await handle.db.insert(accountMatches).values(
    Array.from({ length: n }, (_, i) => ({ accountId, matchId: `${prefix}_${i}`, gameCreation: T0 + i * 3_600_000, queueId: 420, championId: "Riven", role: "TOP", win: i % 2 === 0, patch: `${season}.10`, gameDuration: 1800, kills: 5, deaths: 2, assists: 6, cs: 210, damage: 24000, visionScore: 18, ...over })),
  );
}

beforeAll(async () => {
  handle = await testDb();
  const db = handle.db;
  await syncStaticData(db, new FixtureStaticProvider(), { fingerprint: false });
  season = await currentSeason(db);
  teamId = (await getOrCreateTeam(db)).id;
  ace = (await createPlayer(db, teamId, { displayName: "Ace", primaryRole: "TOP", primaryPool: ["Riven"] })).id;
  bea = (await createPlayer(db, teamId, { displayName: "Bea", primaryRole: "JUNGLE", primaryPool: ["Viego"] })).id;
  personal = (await createPlayer(db, teamId, { displayName: "Solo user", primaryRole: "MID", primaryPool: ["Ahri"] })).id;
  archived = (await createPlayer(db, teamId, { displayName: "Former", primaryRole: "ADC", primaryPool: ["Jinx"] })).id;
  pending = (await createPlayer(db, teamId, { displayName: "Unfinished", primaryRole: "SUPPORT", primaryPool: ["Lulu"] })).id;
  await setTeamMember(db, teamId, personal, false);
  await archivePlayer(db, archived, true);
  await createUser(db, { username: "Unfinished", password: null, role: "player", playerId: pending, setupCompletedAt: null });
  await setLineupSlot(db, teamId, "TOP", ace);

  aceMain = await account(ace, "puuid-ace-main", "main");
  aceSmurf = await account(ace, "puuid-ace-smurf", "smurf");
  beaAcc = await account(bea, "puuid-bea", "main");
  // Everyone ineligible has games too, so leaving them out is the eligibility rule, not empty data.
  for (const [id, p] of [[personal, "personal"], [archived, "archived"]] as const) await games(await account(id, `puuid-${p}`, "main"), p.toUpperCase(), 12);
  // The member still in setup has no linked account and no games: listed, never given figures.

  // Ace: 11 games on the main account, 2 on the smurf; ACE_0 was recorded on both (same match).
  await games(aceMain, "ACE", 11);
  await games(aceSmurf, "SMURF", 1);
  await db.insert(accountMatches).values({ accountId: aceSmurf, matchId: "ACE_0", gameCreation: T0, queueId: 420, championId: "Riven", role: "TOP", win: true, patch: `${season}.10`, gameDuration: 1800, kills: 5, deaths: 2, assists: 6, cs: 210, damage: 24000, visionScore: 18 });
  // Bea: 12 jungle games, one with K/D/A unavailable (stored as -1).
  await games(beaAcc, "BEA", 12, { role: "JUNGLE", championId: "Viego", kills: 7, deaths: 3, assists: 8 });
  await db.update(accountMatches).set({ kills: -1, deaths: -1, assists: -1 }).where(eq(accountMatches.matchId, "BEA_11"));

  // Stored match details for ACE_0 (with the extra figures) and ACE_1 (an ally's damage missing).
  await db.insert(matchDetails).values([
    {
      matchId: "ACE_0",
      platform: "euw1",
      queueId: 420,
      gameCreation: T0,
      gameDuration: 1800,
      gameVersion: `${season}.10.1`,
      teams: [],
      participants: [participant("puuid-ace-main", 100, { kills: 5, gold: 12345, wardsPlaced: 11, damage: 24000, stats: { pentaKills: 1, wardsKilled: 4, soloKills: 2 } }), participant("a1", 100, { kills: 3 }), participant("a2", 100, { kills: 4 }), participant("a3", 100, { kills: 1 }), participant("a4", 100, { kills: 2 }), participant("e1", 200, { kills: 30 })],
    },
    {
      matchId: "ACE_1",
      platform: "euw1",
      queueId: 420,
      gameCreation: T0 + 3_600_000,
      gameDuration: 1800,
      gameVersion: `${season}.10.1`,
      teams: [],
      participants: [participant("puuid-ace-main", 100, { kills: 5 }), participant("b1", 100, { damage: null as unknown as number })],
    },
  ]);
  await db.insert(accountMastery).values([
    { accountId: aceMain, championId: "Riven", points: 300_000, level: 10 },
    { accountId: aceSmurf, championId: "Riven", points: 40_000, level: 7 },
  ]);
  invalidateLeaderboardCache();
}, 60_000);
afterAll(async () => {
  await handle.close();
});

describe("team leaderboards data", () => {
  it("lists every team member, setup finished or not; no personal-use or archived profiles; figures only from real games", async () => {
    const data = await loadLeaderboardData(handle.db, teamId);
    expect(data.players.map((p) => p.name).sort()).toEqual(["Ace", "Bea", "Unfinished"]);
    const ids = new Set(data.games.map((g) => g.playerId));
    for (const out of [personal, archived, pending]) expect(ids.has(out)).toBe(false);
    // Listed, but with no games nothing is ranked or shown as zero for them.
    const form = buildLeaderboardsView(data, {}, pending).form;
    expect(form.rows.some((r) => r.playerId === pending)).toBe(false);
    expect(data.lineupIds).toEqual([ace]);
    expect(data.currentSeason).toBe(season);
  });

  it("counts a match seen from two of a player's accounts once", async () => {
    const data = await loadLeaderboardData(handle.db, teamId);
    const aceGames = data.games.filter((g) => g.playerId === ace);
    expect(aceGames).toHaveLength(12); // ACE_0..10 plus SMURF_0; ACE_0 once
    expect(aceGames.filter((g) => g.matchId === "ACE_0")).toHaveLength(1);
    expect(data.rawGames).toBe(25); // 13 stored rows for Ace + 12 for Bea, before de-duplication
    // Mastery adds up across the player's accounts.
    expect(data.mastery.filter((m) => m.playerId === ace).reduce((s, m) => s + m.points, 0)).toBe(340_000);
  });

  it("reads this player's figures from the stored match details, and leaves out what is missing", async () => {
    const data = await loadLeaderboardData(handle.db, teamId);
    const g0 = data.games.find((g) => g.matchId === "ACE_0")!;
    expect(g0).toMatchObject({ gold: 12345, wardsPlaced: 11, teamKills: 15, teamDamage: 24000 + 4 * 15000, extra: { pentaKills: 1, wardsKilled: 4, soloKills: 2 } });
    // An ally's damage is missing: no team damage (so no damage share), never a partial sum.
    expect(data.games.find((g) => g.matchId === "ACE_1")).toMatchObject({ teamKills: 7, teamDamage: null, extra: null });
    // No stored details at all: these stay empty rather than zero.
    expect(data.games.find((g) => g.matchId === "ACE_2")).toMatchObject({ gold: null, teamKills: null, extra: null });
    // K/D/A unavailable (-1) reads as missing.
    expect(data.games.find((g) => g.matchId === "BEA_11")).toMatchObject({ kills: null, deaths: null, assists: null });
    expect(data.extraSince).toBe(T0);
  });

  it("notices new games and membership changes without waiting for the cache to expire", async () => {
    const before = await loadLeaderboardData(handle.db, teamId);
    expect((await loadLeaderboardData(handle.db, teamId)).games).toBe(before.games); // reused while nothing changed
    await games(beaAcc, "BEA_NEW", 1, { role: "JUNGLE", championId: "Viego", gameCreation: T0 + 99 * 3_600_000 });
    const after = await loadLeaderboardData(handle.db, teamId);
    expect(after.games.filter((g) => g.playerId === bea)).toHaveLength(13);
    await setTeamMember(handle.db, teamId, bea, false);
    const left = await loadLeaderboardData(handle.db, teamId);
    expect(left.players.map((p) => p.id).sort()).toEqual([ace, pending].sort());
    expect(left.games.some((g) => g.playerId === bea)).toBe(false);
    await setTeamMember(handle.db, teamId, bea, true);
    expect((await loadLeaderboardData(handle.db, teamId)).players).toHaveLength(3);
  });

  it("the production probe times the leaderboard and reports counts only", async () => {
    const db = handle.db;
    // A full lineup, so the probe reaches the champion window and All Champions' preview (1 Dec 2026): two members with no
    // games yet in mid and bot, and lane opponents on six of Ace's games (undone at the end).
    const cal = (await createPlayer(db, teamId, { displayName: "Cal", primaryRole: "MID", primaryPool: ["Ahri"] })).id;
    const dee = (await createPlayer(db, teamId, { displayName: "Dee", primaryRole: "ADC", primaryPool: ["Jinx"] })).id;
    const filled = [["JUNGLE", bea], ["MID", cal], ["ADC", dee], ["SUPPORT", pending]] as const;
    for (const [role, id] of filled) await setLineupSlot(db, teamId, role, id);
    const laned = Array.from({ length: 6 }, (_, i) => `ACE_${i}`);
    await db.update(accountMatches).set({ enemyChampionId: "Darius" }).where(inArray(accountMatches.matchId, laned));
    forgetAccountRows(db);
    invalidateLeaderboardCache();
    try {
      await probeReportsCountsOnly();
    } finally {
      for (const [role] of filled) await setLineupSlot(db, teamId, role, null);
      await setTeamMember(db, teamId, cal, false);
      await setTeamMember(db, teamId, dee, false);
      await db.update(accountMatches).set({ enemyChampionId: null }).where(inArray(accountMatches.matchId, laned));
      forgetAccountRows(db);
      invalidateLeaderboardCache();
    }
  }, 60_000);

  async function probeReportsCountsOnly() {
    const { runPerfProbe } = await import("@/server/observability/perf-probe");
    const { steps } = await runPerfProbe(handle.db);
    const data = steps.find((s) => s.name === "leaderboards.data")!;
    expect(data.error).toBeUndefined();
    expect(data.note).toMatch(/^5 players · 25 games \(26 stored rows\) · 2 with match details · 1 with extra figures$/);
    expect(data.note).not.toMatch(/Ace|Bea/);
    // The two views: how full they are, counts only.
    const form = steps.find((s) => s.name === "leaderboards.recent-form")!;
    expect(form.error).toBeUndefined();
    expect(form.note).toMatch(/^\d+ full windows on \d+ places · \d+ members$/);
    const records = steps.find((s) => s.name === "leaderboards.records")!;
    expect(records.error).toBeUndefined();
    expect(records.note).toMatch(/^\d+ games this season · \d+ of 7 records held · \d+ ranked on the multikill board · \d+ milestones$/);
    // The multikill score's comparison (the other players in the same stored records): counts only.
    const comparison = steps.find((s) => s.name === "leaderboards.multikill-baseline")!;
    expect(comparison.error).toBeUndefined();
    // Its cold time in two parts, the counting rule's reading and the statement (30 Nov 2026), both computed, so both figures.
    expect(comparison.note).toMatch(/^\d+ comparison games · \d+ roles · \d+ role and champion groups · counting (nested|separate|assumed nested) · cold: counting rule [\d.]+ ms, statement [\d.]+ ms$/);
    // Its statement explained (27 Nov 2026): pages and the one table it reads, the players' counters, never the records.
    const statement = steps.find((s) => s.name === "leaderboards.multikill-statement")!;
    expect(statement.error).toBeUndefined();
    // …read in sequence, never through an index (30 Nov 2026: the index read cost 650 ms cold on production).
    expect(statement.note).toMatch(/^[\d.]+ ms in the database · \d+ pages from its cache · \d+ read · \d+ temporary · reads match_multikills · (Parallel )?Seq Scan on match_multikills$/);
    // Postgres's own figures for the statement (pg_stat_statements where installed): numbers, or that they are unavailable.
    const statistics = steps.find((s) => s.name === "leaderboards.multikill-statistics")!;
    expect(statistics.error).toBeUndefined();
    expect(statistics.note).toMatch(/^(\d+ runs · mean [\d.]+ ms · slowest [\d.]+ ms on the server · \d+ pages read from disk, \d+ from its cache|statement statistics unavailable)$/);
    expect(`${form.note} ${records.note} ${comparison.note} ${statement.note} ${statistics.note}`).not.toMatch(/Ace|Bea/);
    // Match History's member counts for the busiest player: counts only, never a name.
    const members = steps.find((s) => s.name === "profile.historyMembers")!;
    expect(members.error).toBeUndefined();
    expect(members.note).toMatch(/^\d+ games · \d+ members with a linked account · \d+ of them in these games · \d+ member placements$/);
    expect(members.note).not.toMatch(/Ace|Bea/);
    // A game's scoreboard marks for the same player's newest game: counts only.
    const met = steps.find((s) => s.name === "profile.matchMeetings")!;
    expect(met.error).toBeUndefined();
    expect(met.note).toMatch(/^(\d+ players of the newest game met in other games this season · \d+ games with them|the newest game is not in the current season)$/);
    // All Champions' preview (1 Dec 2026): the two actions' service calls for the lineup's busiest champion in its player's
    // position, cold (the stored rows forgotten first) and warm. Counts only, never a champion or a name.
    const window = steps.find((s) => s.name === "matchups.window")!;
    expect(window.error).toBeUndefined();
    const preview = steps.find((s) => s.name === "preview.champion");
    const pairing = steps.find((s) => s.name === "preview.pairing");
    for (const step of [preview, pairing]) {
      expect(step, "the probe times the preview's two actions").toBeDefined();
      expect(step!.error).toBeUndefined();
      expect(step!.warmMs).toEqual(expect.any(Number));
      expect(step!.note).not.toMatch(/Riven|Darius|Ace|Bea|Cal|Dee/);
    }
    // Riven in top: 12 games (ACE_0 once), six of them with Darius as the lane opponent.
    expect(preview!.note).toBe("12 games in the position · 6 with a lane opponent · 1 opponents");
    expect(pairing!.note).toBe("6 games against the most played opponent · 0 with the gold at 10:00");
  }

  it("dates the boards by the newest successful read of a member account, never by a failed attempt", async () => {
    const db = handle.db;
    const [member] = await db.select({ id: players.id }).from(players).where(and(eq(players.teamMember, true), isNull(players.archivedAt))).limit(1);
    const before = (await loadLeaderboardData(db, teamId)).lastUpdated;
    // A failed attempt just now on a new account of a member: last_sync_at moves, sync_cursor does not.
    const [failed] = await db.insert(riotAccounts).values({ ownerType: "player", playerId: member!.id, gameName: "Failing", tagLine: "T", platform: "oc1", puuid: "p-failing", label: "alt", syncStatus: "failed", syncError: "Riot is not answering.", lastSyncAt: new Date(), syncCursor: null }).returning({ id: riotAccounts.id });
    invalidateLeaderboardCache();
    expect((await loadLeaderboardData(db, teamId)).lastUpdated).toBe(before);
    // A successful read later: the boards are dated by it.
    const read = Date.UTC(2026, 10, 3, 12);
    await db.update(riotAccounts).set({ syncStatus: "ok", syncError: null, syncCursor: Math.floor(read / 1000), lastSyncAt: new Date(read) }).where(eq(riotAccounts.id, failed!.id));
    invalidateLeaderboardCache();
    expect((await loadLeaderboardData(db, teamId)).lastUpdated).toBe(new Date(read).toISOString());
    await db.delete(riotAccounts).where(eq(riotAccounts.id, failed!.id));
    invalidateLeaderboardCache();
  });
});
