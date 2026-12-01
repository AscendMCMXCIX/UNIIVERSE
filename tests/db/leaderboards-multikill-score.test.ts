import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { makeSeason2026Current, recording, testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";
import { accountMatches, matchDetails, riotAccounts, type MatchParticipantDetail } from "@/server/db/schema";
import { currentSeason } from "@/server/accounts/sync";
import { createPlayer, getOrCreateTeam } from "@/server/repositories/team";
import { invalidateLeaderboardCache, loadLeaderboardData } from "@/server/leaderboards/service";
import { invalidateMultikillCountingCache, loadCountingReading } from "@/server/accounts/multikill-counting";
import { getPlayerOverview } from "@/server/players/overview";
import { getPlayer } from "@/server/repositories/team";
import { buildLeaderboardsView } from "@/server/leaderboards/recent-view";
import { clearMultikillRates, computeSeasonRates, FAILURE_PAUSE_MS, invalidateMultikillRatesCache, loadMultikillRates, MULTIKILL_RATES_KEY, prefetchMultikillRates, readClearMark, readStoredMultikillRates, refreshMultikillRates, storeSeasonRates } from "@/server/leaderboards/multikill-rates-store";
import type { StoredChampionRates } from "@/domain/multikill-champion-rates";
import { eraseSubject, formerMemberSubject } from "@/server/privacy/erasure";
import { runJob } from "@/server/jobs";
import type { Db } from "@/server/db/types";
import { FixtureStaticProvider } from "@/server/riot/static/fixture";
import { syncStaticData } from "@/server/riot/static/sync";

/*
  The multikill score on stored records (1 Dec 2026: the multikills made against the average for the
  same champions and roles, docs/TEAM_LEADERBOARDS.md): the page reads the members' own games, how
  Riot counts and the season's champion rates as one stored row, worked out once a day by the
  integrity job from the other players in the members' games (allies and opponents, never a member,
  never a removed player): no statement over match_multikills on a page load (the comparison that
  read 22,000 games on every load retired on 1 Dec 2026), except once for a season with none stored.
  An erasure clears the stored rates. Synthetic records: each game has the member (Ash or Bo, both
  team members, Bo sometimes in Ash's game as an ally), eight other players with Riot's positions and
  counters (Katarina in mid among them), and a removed player. Nested counters (a triple also counts a
  double), as Riot's are believed to count; the reading comes from the linked players' records.
*/

let handle: DbHandle;
let teamId: string;
let season: number;
const id: Record<string, string> = {};
const NOW = Date.UTC(2026, 10, 2, 12);
const POSITIONS = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"] as const;
const GAMES = 140;

const part = (puuid: string, teamId: number, position: string, championId: string, stats: MatchParticipantDetail["stats"], extra: Partial<MatchParticipantDetail> = {}): MatchParticipantDetail => ({ puuid, name: `${puuid}#X`, teamId, championId, championKey: 1, champLevel: 15, position, win: teamId === 100, kills: 5, deaths: 5, assists: 5, cs: 150, gold: 10_000, damage: 15_000, damageTaken: 15_000, vision: 20, wardsPlaced: 8, items: null, spells: null, runes: null, stats, ...extra });
/** Nested counters for one game: a double in every second game, a triple (also a double) in every tenth. */
const counters = (i: number) => (i % 10 === 0 ? { doubleKills: 1, tripleKills: 1, quadraKills: 0, pentaKills: 0, largestMultiKill: 3 } : i % 2 === 0 ? { doubleKills: 1, tripleKills: 0, quadraKills: 0, pentaKills: 0, largestMultiKill: 2 } : { doubleKills: 0, tripleKills: 0, quadraKills: 0, pentaKills: 0, largestMultiKill: 1 });

beforeAll(async () => {
  handle = await testDb();
  const db = handle.db;
  await syncStaticData(db, new FixtureStaticProvider(), { fingerprint: false });
  // The current season from a Season 2026 patch, never the fixture's calendar year (a time bomb from
  // 1 January 2027 otherwise: STANDARDS.md, "Dates in tests").
  await makeSeason2026Current(db);
  season = await currentSeason(db);
  teamId = (await getOrCreateTeam(db)).id;
  id.Ash = (await createPlayer(db, teamId, { displayName: "Ash", primaryRole: "MID", primaryPool: ["Ahri"] })).id;
  id.Bo = (await createPlayer(db, teamId, { displayName: "Bo", primaryRole: "SUPPORT", primaryPool: ["Lulu"] })).id;
  // Read successfully at NOW (the boards show players read within 30 days of the page's time).
  const read = { syncStatus: "ok", syncCursor: Math.floor(NOW / 1000), lastSyncAt: new Date(NOW) } as const;
  const [ash] = await db.insert(riotAccounts).values({ ownerType: "player", playerId: id.Ash!, gameName: "ash", tagLine: "T", platform: "euw1", puuid: "puuid-ash", label: "main", ...read }).returning({ id: riotAccounts.id });
  const [bo] = await db.insert(riotAccounts).values({ ownerType: "player", playerId: id.Bo!, gameName: "bo", tagLine: "T", platform: "euw1", puuid: "puuid-bo", label: "main", ...read }).returning({ id: riotAccounts.id });
  const rows: Array<typeof accountMatches.$inferInsert> = [];
  const details: Array<typeof matchDetails.$inferInsert> = [];
  for (let i = 0; i < GAMES; i++) {
    const matchId = `MK_${i}`;
    const gameCreation = NOW - (i + 1) * 3_600_000;
    const ashStats = { doubleKills: i % 3 === 0 ? 1 : 0, tripleKills: 0, quadraKills: 0, pentaKills: i === 5 ? 1 : 0, largestMultiKill: i === 5 ? 5 : 2 };
    if (i === 5) Object.assign(ashStats, { doubleKills: 1, tripleKills: 1, quadraKills: 1 });
    rows.push({ accountId: ash!.id, matchId, gameCreation, queueId: 420, championId: "Ahri", role: "MID", win: true, patch: `${season}.20`, gameDuration: 1800, kills: 6, deaths: 3, assists: 5, cs: 200, damage: 20_000, visionScore: 15 });
    const parts: MatchParticipantDetail[] = [part("puuid-ash", 100, "MIDDLE", "Ahri", ashStats)];
    // Bo is Ash's support in every fourth game: a team member, never in the comparison.
    if (i % 4 === 0) {
      rows.push({ accountId: bo!.id, matchId, gameCreation, queueId: 420, championId: "Lulu", role: "SUPPORT", win: true, patch: `${season}.20`, gameDuration: 1800, kills: 1, deaths: 3, assists: 15, cs: 30, damage: 8_000, visionScore: 60 });
      parts.push(part("puuid-bo", 100, "UTILITY", "Lulu", { doubleKills: 9, tripleKills: 9, quadraKills: 9, pentaKills: 9, largestMultiKill: 5 }));
    }
    for (let n = parts.length; n < 9; n++) {
      const position = POSITIONS[n % 5]!;
      parts.push(part(`other-${i}-${n}`, n < 5 ? 100 : 200, position, n === 7 ? "Katarina" : `Champ${n}`, counters(i + n)));
    }
    // A removed player (personal data erased) and one record without counters: neither counts.
    parts.push(part("", 200, "", "", undefined, { removed: true, championId: null, position: null }));
    if (i === 0) parts[parts.length - 2] = { ...parts[parts.length - 2]!, stats: { wardsKilled: 2 } };
    details.push({ matchId, platform: "euw1", queueId: 420, gameCreation, gameDuration: 1800, gameVersion: `${season}.20.1`, teams: [], participants: parts });
  }
  await db.insert(accountMatches).values(rows);
  await db.insert(matchDetails).values(details);
  invalidateLeaderboardCache();
  invalidateMultikillCountingCache();
}, 60_000);
afterAll(async () => {
  await handle.close();
});

const rowsOf = (r: unknown) => ((r as { rows?: Array<Record<string, unknown>> }).rows ?? (r as Array<Record<string, unknown>>));
const count = async (q: ReturnType<typeof sql>) => Number(rowsOf(await handle.db.execute(q))[0]!.n);

describe("the multikill score on stored records", () => {
  it("is built from the members' own games, how Riot counts and the stored champion rates: the page runs no statement over match_multikills", async () => {
    // The integrity job's daily refresh has stored the season's rates (as on production every day).
    const refreshed = await runJob(handle.db, "integrity", "test");
    expect(refreshed.ok).toBe(true);
    expect((refreshed.summary as { multikillRates: { seasons: number[] } }).multikillRates.seasons).toEqual([season]);
    invalidateLeaderboardCache();
    invalidateMultikillCountingCache();
    invalidateMultikillRatesCache();
    const { db, statements } = recording(handle.db);
    // As the page builds it (src/app/(app)/leaderboards/page.tsx): the team's data, the shared counting rule and the stored rates' row
    // read together, cold here, then the season's rates from that row.
    const [data, multikillCounting] = await Promise.all([loadLeaderboardData(db, teamId), loadCountingReading(db), prefetchMultikillRates(db)]);
    const rates = await loadMultikillRates(db, season, multikillCounting.rule);
    expect(rates.table).not.toBeNull();
    expect(rates).toMatchObject({ computed: false });
    const view = buildLeaderboardsView(data, {}, null, { multikillCounting, multikillRates: rates.table, now: new Date(NOW) });
    expect(view.records.multikills.rows.length).toBeGreaterThan(0);
    expect(view.records.multikills.averageBasis).toBe("champion");
    // The recording saw the reads (the counting rule's count over the linked players' games, the stored games, the stored rates)…
    expect(statements.some((q) => q.includes("account_matches"))).toBe(true);
    expect(statements.some((q) => q.includes("app_settings"))).toBe(true);
    // …and none of the other players' counters: the comparison is worked out once a day, never on a page load.
    expect(statements.filter((q) => q.includes("match_multikills"))).toEqual([]);
    // The table itself stays (migration 0070), kept by the database for the daily rates and the role averages' check.
    expect(await count(sql`SELECT count(*) AS n FROM match_multikills`)).toBe(GAMES * 8 - 35 - 1 + 35 + GAMES);
  });

  it("works the champion rates out from the other players alone: never a member (Ash, Bo as Ash's ally), never a removed player or one without counters", async () => {
    const stored = (await readStoredMultikillRates(handle.db))!.seasons[String(season)]!;
    // Every counted player of the season's games but the members' accounts (Ash's 140 games and Bo's 35); the removed players and
    // the one record without counters have no row of their own.
    expect(stored.poolGames).toBe(await count(sql`SELECT count(*) AS n FROM match_multikills WHERE puuid NOT IN ('puuid-ash', 'puuid-bo')`));
    expect(stored.poolGames).toBe(GAMES * 8 - 35 - 1);
    const champions = new Set(stored.rows.map((r) => r[1]));
    expect(champions.has("Ahri")).toBe(false);
    expect(champions.has("Lulu")).toBe(false);
    expect(champions.has("")).toBe(false);
    // Katarina in mid: 140 pool games, a double in every other one (each once) → 70; (70 + 25 × 0.646) ÷ 165 = 0.522.
    expect(stored.rows.find((r) => r[0] === "MID" && r[1] === "Katarina")).toEqual(["MID", "Katarina", 140, 70, 522]);
    // Anonymous counts per champion and position only: no PUUID, name or match id.
    expect(JSON.stringify(stored)).not.toMatch(/puuid|other-|MK_|#X/);
    expect(stored).toMatchObject({ season, pull: 25, rule: "nested", current: true });
  });

  it("works the rates out once on a page when none are stored for the season (and stores them), then reads only the stored row", async () => {
    await handle.db.execute(sql`DELETE FROM app_settings WHERE key = ${MULTIKILL_RATES_KEY}`);
    invalidateMultikillRatesCache();
    const first = recording(handle.db);
    const computed = await loadMultikillRates(first.db, season, "nested");
    expect(computed).toMatchObject({ computed: true });
    expect(first.statements.filter((q) => q.includes("match_multikills")).length).toBe(1);
    expect((await readStoredMultikillRates(handle.db))!.seasons[String(season)]).toBeTruthy();
    invalidateMultikillRatesCache();
    const second = recording(handle.db);
    expect(await loadMultikillRates(second.db, season, "nested")).toMatchObject({ computed: false });
    expect(second.statements.filter((q) => q.includes("match_multikills"))).toEqual([]);
    // A rule the stored rates were not counted under is worked out again, never scored on another basis.
    invalidateMultikillRatesCache();
    expect(await loadMultikillRates(handle.db, season, "separate")).toMatchObject({ computed: true });
    // When they cannot be worked out (the database refuses), no table: the board falls back to the role averages and says so.
    invalidateMultikillRatesCache();
    const refuse = () => {
      throw new Error("connection lost");
    };
    const broken = new Proxy(handle.db, { get: (t, k, r) => (k === "select" || k === "transaction" || k === "execute" ? refuse : Reflect.get(t, k, r)) }) as Db;
    expect(await loadMultikillRates(broken, season + 1, "nested")).toEqual({ table: null, stored: null, reason: "failed" });
    await loadMultikillRates(handle.db, season, "nested");
  });

  it("gives the board's rows: each member's multikills (each once) against their role average, the score from those two", async () => {
    invalidateMultikillCountingCache();
    const data = await loadLeaderboardData(handle.db, teamId);
    const view = buildLeaderboardsView(data, {}, null, { multikillCounting: await loadCountingReading(handle.db), now: new Date(NOW) }).records.multikills;
    // Bo: 35 Support games, each with nested counters {9, 9, 9, 9} (nine pentakills a game, each once); 35 × 0.145 = 5.075 → 5.1.
    // Ash: 140 Mid games, a double in every third and one pentakill; 140 × 0.646 = 90.44 → 90.4 → 100 × 68 ÷ 110.4 = 62.
    expect(view.rows.map((r) => [r.playerId, r.place, r.madeText, r.average, r.score])).toEqual([
      [id.Bo, 1, "315", "5.1", "1,335"],
      [id.Ash, 2, "48", "90.4", "62"],
    ]);
    const ash = view.rows.find((r) => r.playerId === id.Ash)!;
    expect(ash.status).toBe("ranked");
    // Shown each multikill once, as the score counts them: Riot's nested counters (the pentakill game's double, triple and quadra included) kept apart.
    expect(ash.counts).toEqual({ double: 47, triple: 0, quadra: 0, penta: 1 });
    expect(ash.riot).toEqual({ double: 48, triple: 1, quadra: 1, penta: 1 });
    // Under nested counting the multikills made are Riot's doubles counter.
    expect(ash.made).toBe(ash.riot.double);
    expect(ash.averageParts).toBe(`MID:${GAMES}×0.646`);
    // The Score breakdown: its four lines from the score's own parts, the third giving the score shown.
    expect(ash.breakdown.made).toEqual({ text: `48 multikills in ${GAMES} games`, kinds: ["47 doubles", "1 penta"] });
    // Without the champion rates (none handed in): the role averages, said so.
    expect(ash.breakdown.average).toEqual({ basis: "role", lines: [{ role: "MID", games: `${GAMES} Mid games`, count: GAMES, rate: "0.646", average: "90.4" }], total: "90.4" });
    expect(ash.breakdown.calculation).toEqual({ made: "48", average: "90.4", cushion: "20", score: "62" });
    expect(ash.breakdown.luck).toBe("±9");
    expect(ash.role.label).toBe(`Most played: Mid, 100% of ${GAMES} games`);
    // Nothing of any other player reaches the page: no PUUID, no name, no count of their games.
    expect(JSON.stringify(view)).not.toMatch(/other-|puuid|Katarina/);
  });

  it("reads Riot's counting once for every page, from the linked players' own games (two counts), so the profile shows the board's counts", async () => {
    invalidateMultikillCountingCache();
    // Bo's 35 games with nested counters {9, 9, 9, 9} and Ash's pentakill game: 36 games with a triple, none out of the nested order.
    expect(await loadCountingReading(handle.db)).toEqual({ rule: "nested", shown: true, evidence: { withTriple: 36, outOfOrder: 0 } });
    const data = await loadLeaderboardData(handle.db, teamId);
    const board = buildLeaderboardsView(data, {}, null, { multikillCounting: await loadCountingReading(handle.db), now: new Date(NOW) }).records.multikills;
    const ash = board.rows.find((r) => r.playerId === id.Ash)!;
    const player = (await getPlayer(handle.db, id.Ash!))!;
    const overview = await getPlayerOverview(handle.db, player, { mode: "all", now: new Date(NOW), riotConfigured: false });
    const { double, triple, quadra, penta } = overview.summary.multikills;
    expect({ double, triple, quadra, penta }).toEqual(ash.counts);
    expect(ash.counts).toEqual({ double: 47, triple: 0, quadra: 0, penta: 1 });
  });

  it("with the stored champion rates, holds Ash's Ahri games to Ahri in mid: the pool has none, so Mid's 0.646, the same score", async () => {
    invalidateMultikillCountingCache();
    const data = await loadLeaderboardData(handle.db, teamId);
    const multikillCounting = await loadCountingReading(handle.db);
    const rates = await loadMultikillRates(handle.db, season, multikillCounting.rule);
    const view = buildLeaderboardsView(data, {}, null, { multikillCounting, multikillRates: rates.table, now: new Date(NOW) }).records.multikills;
    const ash = view.rows.find((r) => r.playerId === id.Ash)!;
    expect([ash.average, ash.score, ash.averageParts]).toEqual(["90.4", "62", `MID:${GAMES}:${GAMES * 646}`]);
    expect(ash.breakdown.average).toEqual({ basis: "champion", lines: [{ role: "MID", games: `${GAMES} Mid games`, count: GAMES, rate: "0.646", average: "90.4" }], total: "90.4" });
  });

  it("an erasure clears the stored rates in its own transaction; they are worked out again without the erased player's games, and a computation begun before it is not stored over it", async () => {
    invalidateMultikillRatesCache();
    const before = (await loadMultikillRates(handle.db, season, "nested")).stored!;
    expect(before.rows.find((r) => r[0] === "MID" && r[1] === "Katarina")![2]).toBe(140);
    // A computation that began before the erasure: the row's clear mark read before any game…
    const mark = await readClearMark(handle.db);
    const early = await computeSeasonRates(handle.db, season, { rule: "nested" });
    // The Katarina of the newest game, a former player (never a member), erased.
    const subject = await formerMemberSubject(handle.db, { puuid: "other-0-7", riotId: "other-0-7#X" });
    await eraseSubject(handle.db, null, subject, { record: false });
    const row = await readStoredMultikillRates(handle.db);
    expect(row!.seasons).toEqual({});
    expect(row!.clearedAt).toBeTruthy();
    expect(row!.generation).toBe(1);
    // …is not stored over the cleared row: the erasure left another mark.
    expect(await readClearMark(handle.db)).not.toBe(mark);
    expect(await storeSeasonRates(handle.db, early, mark)).toBe(false);
    expect((await readStoredMultikillRates(handle.db))!.seasons).toEqual({});
    // The next load works them out from what is left: 139 Katarina games in mid.
    invalidateMultikillRatesCache();
    const after = await loadMultikillRates(handle.db, season, "nested");
    expect(after).toMatchObject({ computed: true });
    expect(after.stored!.rows.find((r) => r[0] === "MID" && r[1] === "Katarina")![2]).toBe(139);
    expect(after.stored!.poolGames).toBe(before.poolGames - 1);
    // The daily refresh does the same.
    expect((await refreshMultikillRates(handle.db)).seasons).toEqual([season]);
  });

  const katarinaInMid = (rates: StoredChampionRates | null | undefined) => rates?.rows.find((r) => r[0] === "MID" && r[1] === "Katarina")?.[2] ?? null;
  const failed = { table: null, stored: null, reason: "failed" };

  /**
   * An erasure held open: the rates cleared, then (as its later steps do) one game's Katarina removed
   * from the players' counters, and the transaction left open until released.
   */
  function openErasure(game: number) {
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let ready!: () => void;
    const cleared = new Promise<void>((resolve) => (ready = resolve));
    const done = handle.db.transaction(async (tx) => {
      await clearMultikillRates(tx);
      await tx.execute(sql`DELETE FROM match_multikills WHERE match_id = ${`MK_${game}`} AND puuid = ${`other-${game}-7`}`);
      ready();
      await released;
    });
    return { cleared, release, done };
  }

  /** True once a statement in this database waits on a lock (a store, on the open erasure's). */
  async function waitingOnLock() {
    for (let i = 0; i < 100; i++) {
      if ((await count(sql`SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)) > 0) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return false;
  }

  // Two connections: on PostgreSQL only (CI's database suite), PGlite runs one statement at a time.
  it.runIf(!!process.env.TEST_DATABASE_URL).each([
    ["the row is there (an earlier erasure cleared it)", 1],
    ["no row yet (the first load after a deploy)", 3],
  ] as const)("a computation that reads the games while an erasure is still open is never stored over its clear: %s", async (_, game) => {
    if (game === 1) await clearMultikillRates(handle.db);
    else await handle.db.execute(sql`DELETE FROM app_settings WHERE key = ${MULTIKILL_RATES_KEY}`);
    invalidateMultikillRatesCache();
    const markBefore = await readClearMark(handle.db);
    const before = katarinaInMid(await computeSeasonRates(handle.db, season, { rule: "nested" }))!;
    // The erasure clears the rates and goes on, still open.
    const erasure = openErasure(game);
    let storing: Promise<boolean> | null = null;
    try {
      await erasure.cleared;
      // A computation that starts after the clear (by any clock) reads the mark and the games as committed: before the erasure.
      const mark = await readClearMark(handle.db);
      expect(mark).toBe(markBefore);
      const early = await computeSeasonRates(handle.db, season, { rule: "nested" });
      expect(katarinaInMid(early)).toBe(before);
      // Its store waits on the erasure's lock, then finds the erasure's mark and stores nothing.
      storing = storeSeasonRates(handle.db, early, mark);
      expect(await waitingOnLock()).toBe(true);
    } finally {
      erasure.release();
      await erasure.done;
    }
    expect(await storing).toBe(false);
    expect((await readStoredMultikillRates(handle.db))!.seasons).toEqual({});
    expect(await readClearMark(handle.db)).not.toBe(markBefore);

    // A page load in the same window: its first try is refused the same way; its second reads the mark and the games again.
    const second = openErasure(game + 1);
    let loading: ReturnType<typeof loadMultikillRates> | null = null;
    try {
      await second.cleared;
      loading = loadMultikillRates(handle.db, season, "nested");
      expect(await waitingOnLock()).toBe(true);
    } finally {
      second.release();
      await second.done;
    }
    const loaded = await loading!;
    expect(loaded).toMatchObject({ computed: true });
    expect(katarinaInMid(loaded.stored)).toBe(before - 2);
    expect(katarinaInMid((await readStoredMultikillRates(handle.db))!.seasons[String(season)])).toBe(before - 2);
  });

  it.runIf(!!process.env.TEST_DATABASE_URL)("two first stores of different seasons at once both keep theirs: the row is made before it is locked", async () => {
    await handle.db.execute(sql`DELETE FROM app_settings WHERE key = ${MULTIKILL_RATES_KEY}`);
    const mark = await readClearMark(handle.db);
    const rates = await computeSeasonRates(handle.db, season, { rule: "nested" });
    const past: StoredChampionRates = { ...rates, season: season - 1, current: false };
    expect(await Promise.all([storeSeasonRates(handle.db, rates, mark), storeSeasonRates(handle.db, past, mark)])).toEqual([true, true]);
    expect(Object.keys((await readStoredMultikillRates(handle.db))!.seasons).sort()).toEqual([String(season - 1), String(season)]);
  });

  it("two loads under different counting rules at once each score with rates counted under their own rule", async () => {
    await handle.db.execute(sql`DELETE FROM app_settings WHERE key = ${MULTIKILL_RATES_KEY}`);
    invalidateMultikillRatesCache();
    const [nested, separate] = await Promise.all([loadMultikillRates(handle.db, season, "nested"), loadMultikillRates(handle.db, season, "separate")]);
    expect([nested.table?.rule, nested.stored?.rule]).toEqual(["nested", "nested"]);
    expect([separate.table?.rule, separate.stored?.rule]).toEqual(["separate", "separate"]);
  });

  it("after working the rates out on a page load fails, this instance holds the board to the role averages for 5 minutes without trying again, then tries again", async () => {
    await handle.db.execute(sql`DELETE FROM app_settings WHERE key = ${MULTIKILL_RATES_KEY}`);
    invalidateMultikillRatesCache();
    let t = NOW;
    const now = () => new Date(t);
    // The stored row reads; the statement over the players' counters fails (a statement timeout, say).
    const timesOut = new Proxy(handle.db, { get: (target, key, receiver) => (key === "transaction" ? () => Promise.reject(new Error("canceling statement due to statement timeout")) : Reflect.get(target, key, receiver)) }) as Db;
    expect(await loadMultikillRates(timesOut, season, "nested", { now })).toEqual(failed);
    // Every load in the next 5 minutes, anonymous ones included, answers the same without a statement over match_multikills.
    t += FAILURE_PAUSE_MS - 1000;
    const paused = recording(handle.db);
    expect(await loadMultikillRates(paused.db, season, "nested", { now })).toEqual(failed);
    expect(paused.statements.filter((q) => q.includes("match_multikills"))).toEqual([]);
    // Then a load tries again, and stores them.
    t += 2000;
    expect(await loadMultikillRates(handle.db, season, "nested", { now })).toMatchObject({ computed: true });
    expect(katarinaInMid((await readStoredMultikillRates(handle.db))!.seasons[String(season)])).toBeGreaterThan(0);
  });
});
