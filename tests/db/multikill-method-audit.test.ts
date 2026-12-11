import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";
import type { Db } from "@/server/db/types";
import { accountMatches, matchDetails, patches, riotAccounts, type MatchParticipantDetail } from "@/server/db/schema";
import { patchSortKey } from "@/domain/patch";
import { currentSeason } from "@/server/accounts/sync";
import { summariseMatches } from "@/server/accounts/match-summary";
import { createPlayer, getOrCreateTeam } from "@/server/repositories/team";
import { invalidateLeaderboardCache, loadLeaderboardData, readLeaderboardSnapshot } from "@/server/leaderboards/service";
import { invalidateMultikillCountingCache, loadCountingReading } from "@/server/accounts/multikill-counting";
import { computeSeasonRates, invalidateMultikillRatesCache, loadMultikillRates, readPoolTotals, refreshMultikillRates } from "@/server/leaderboards/multikill-rates-store";
import { buildLeaderboardsView } from "@/server/leaderboards/recent-view";
import { championRateTable, leaveOneOutRates, ownRowsOf } from "@/domain/multikill-champion-rates";
import { readFactorGroups, readLeaveOneOutTotals, readMethodChecks, readPoolCells, runMultikillMethodAudit } from "@/server/leaderboards/multikill-method-audit";
import { multikillCountsOf, seasonGames } from "@/domain/leaderboard-records";
import { baselineOf, memberMultikills, rankMultikills } from "@/domain/multikill-performance";
import { runJob } from "@/server/jobs";
import { FixtureStaticProvider } from "@/server/riot/static/fixture";
import { syncStaticData } from "@/server/riot/static/sync";

/*
  The multikill method audit on stored records (server/leaderboards/multikill-method-audit, Data jobs
  `multikill-method`): the board's members and baseline read exactly as the page reads them, four
  read-only statements (checks, the pool's cells, the factor groups, leave-one-out), and a summary
  with labels only. Synthetic records: five members in 400 games (sometimes two in one game), one
  member with a second linked account that saw a few of the same games, a member game with no
  position and a few with no counters, other players on several champions per position across three
  queues and every game length, a removed player now and then and a player with no PUUID.
*/

let handle: DbHandle;
let teamId: string;
const NOW = Math.floor(Date.now() / 3_600_000) * 3_600_000;
const NAMES = ["Ash", "Bo", "Cy", "Dee", "Eve"];
const ROLES = [["MID", "MIDDLE", "Ahri", "Zed"], ["TOP", "TOP", "Garen", "Darius"], ["JUNGLE", "JUNGLE", "LeeSin", "Vi"], ["ADC", "BOTTOM", "Jinx", "Ashe"], ["SUPPORT", "UTILITY", "Lulu", "Nami"]] as const;
const POSITIONS = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"] as const;
const QUEUES = [420, 440, 400] as const;
const GAMES = 400;
const LINKED = 6; // Ash's second account saw this many of Ash's games
const ids: string[] = [];
const matchIds: string[] = [];
const champions = new Set<string>();

const part = (puuid: string, teamId: number, position: string, championId: string, kills: number, stats: MatchParticipantDetail["stats"], extra: Partial<MatchParticipantDetail> = {}): MatchParticipantDetail => ({ puuid, name: `${puuid}#X`, teamId, championId, championKey: 1, champLevel: 15, position, win: teamId === 100, kills, deaths: 5, assists: 5, cs: 150, gold: 10_000, damage: 15_000, damageTaken: 15_000, vision: 20, wardsPlaced: 8, items: null, spells: null, runes: null, stats, ...extra });

async function tableCounts(db: Db): Promise<Record<string, number>> {
  const rows = (r: unknown) => ((r as { rows?: Array<Record<string, unknown>> }).rows ?? (r as Array<Record<string, unknown>>));
  const tables = rows(await db.execute(sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN ('job_runs', 'data_refresh_status') ORDER BY 1`)).map((t) => String(t.tablename));
  const out: Record<string, number> = {};
  for (const t of tables) out[t] = Number(rows(await db.execute(sql`SELECT count(*) AS n FROM ${sql.identifier(t)}`))[0]!.n);
  return out;
}

beforeAll(async () => {
  handle = await testDb();
  const db = handle.db;
  await syncStaticData(db, new FixtureStaticProvider(), { fingerprint: false });
  const season = await currentSeason(db);
  teamId = (await getOrCreateTeam(db)).id;
  const read = { syncStatus: "ok", syncCursor: Math.floor(NOW / 1000), lastSyncAt: new Date(NOW) } as const;
  const accounts: string[] = [];
  for (let m = 0; m < NAMES.length; m++) {
    const [role, , champion] = ROLES[m]!;
    ids.push((await createPlayer(db, teamId, { displayName: NAMES[m]!, primaryRole: role, primaryPool: [champion] })).id);
    const [a] = await db.insert(riotAccounts).values({ ownerType: "player", playerId: ids[m]!, gameName: NAMES[m]!.toLowerCase(), tagLine: "T", platform: "euw1", puuid: `puuid-${NAMES[m]!.toLowerCase()}`, label: "main", ...read }).returning({ id: riotAccounts.id });
    accounts.push(a!.id);
  }
  // Ash's second account (no PUUID of its own in the records: it stores rows for a few of Ash's games).
  const [second] = await db.insert(riotAccounts).values({ ownerType: "player", playerId: ids[0]!, gameName: "ash2", tagLine: "T", platform: "euw1", puuid: "puuid-ash-2", label: "smurf", ...read }).returning({ id: riotAccounts.id });
  let seed = 9090;
  const rnd = () => ((seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0) / 4_294_967_296);
  const counters = (rate: number) => {
    const d = rnd() < rate ? 1 + (rnd() < 0.25 ? 1 : 0) : 0;
    const t = d && rnd() < 0.2 ? 1 : 0;
    const q = t && rnd() < 0.2 ? 1 : 0;
    return { doubleKills: d, tripleKills: t, quadraKills: q, pentaKills: q && rnd() < 0.3 ? 1 : 0, largestMultiKill: q ? 4 : t ? 3 : d ? 2 : 1 };
  };
  const roleRate: Record<string, number> = { TOP: 0.35, JUNGLE: 0.45, MIDDLE: 0.5, BOTTOM: 0.6, UTILITY: 0.1 };
  const rows: Array<typeof accountMatches.$inferInsert> = [];
  const details: Array<typeof matchDetails.$inferInsert> = [];
  for (let i = 0; i < GAMES; i++) {
    const matchId = `EUW1_METHOD_${i}`;
    matchIds.push(matchId);
    const gameCreation = NOW - (i + 1) * 3_600_000;
    const queueId = QUEUES[i % 3]!;
    const duration = 960 + (i % 29) * 60;
    const m = i % NAMES.length;
    const [role, position, c1, c2] = ROLES[m]!;
    const champion = i % 4 === 0 ? c2 : c1;
    champions.add(champion);
    const seats: MatchParticipantDetail[] = [];
    const kills = 3 + Math.floor(rnd() * 8);
    // A few of Cy's games carry no counters (left out, never zero); one of Dee's has no position.
    const noCounters = m === 2 && i % 100 === 2;
    const noPosition = m === 3 && i === 8;
    seats.push(part(`puuid-${NAMES[m]!.toLowerCase()}`, 100, noPosition ? "" : position, champion, kills, noCounters ? undefined : counters(roleRate[position]! + 0.1 * m)));
    const row = { matchId, gameCreation, queueId, championId: champion, role: noPosition ? "UNKNOWN" : role, win: true, patch: `${season}.20`, gameDuration: duration, kills, deaths: 3, assists: 5, cs: 200, damage: 20_000, visionScore: 15 } as const;
    rows.push({ accountId: accounts[m]!, ...row });
    if (m === 0 && i < LINKED * NAMES.length) rows.push({ accountId: second!.id, ...row });
    const mate = i % 10 === 3 ? (m + 1) % NAMES.length : null;
    if (mate !== null) {
      const [mRole, mPosition, mChampion] = ROLES[mate]!;
      champions.add(mChampion);
      seats.push(part(`puuid-${NAMES[mate]!.toLowerCase()}`, 100, mPosition, mChampion, 2, counters(0.3)));
      rows.push({ accountId: accounts[mate]!, matchId, gameCreation, queueId, championId: mChampion, role: mRole, win: true, patch: `${season}.20`, gameDuration: duration, kills: 2, deaths: 3, assists: 9, cs: 100, damage: 9_000, visionScore: 30 });
    }
    const taken = new Set(seats.map((s) => s.position));
    const pace = duration / 1800;
    for (const p of POSITIONS) if (!taken.has(p)) seats.push(part(`o-${i}-a-${p}`, 100, p, `Ally${p}${i % 4}`, 2, counters(roleRate[p]! * pace)));
    // Opponents on six champions per position, and every third game on a member's champion of that position (so the members' games have a pool).
    for (const p of POSITIONS) seats.push(part(`o-${i}-e-${p}`, 200, p, i % 3 === 0 ? ROLES.find((r) => r[1] === p)![2 + ((i / 3) % 2)]! : `Foe${p}${i % 6}`, 2, counters(roleRate[p]! * pace * (i % 6 === 1 ? 1.6 : 1))));
    if (i % 25 === 0) seats[seats.length - 1] = part("", 200, "", "", 0, undefined, { removed: true, championId: null, position: null });
    else if (i % 40 === 7) seats[seats.length - 1] = part("", 200, "UTILITY", "FoeUTILITY1", 0, counters(0.1));
    const sideKills = (t: number) => seats.filter((s) => s.teamId === t).reduce((n, s) => n + s.kills, 0);
    details.push({ matchId, platform: "euw1", queueId, gameCreation, gameDuration: duration, gameVersion: `${season}.20.1`, teams: [{ teamId: 100, win: true, bans: [], objectives: { champion: sideKills(100) } }, { teamId: 200, win: false, bans: [], objectives: { champion: sideKills(200) } }], participants: seats });
  }
  await db.insert(accountMatches).values(rows);
  for (let i = 0; i < details.length; i += 100) await db.insert(matchDetails).values(details.slice(i, i + 100));
  await summariseMatches(db, { accountIds: [...accounts, second!.id], maxBatches: 50 });
  invalidateLeaderboardCache();
  invalidateMultikillCountingCache();
}, 120_000);
afterAll(async () => {
  await handle?.close();
});

const MEMBERS = () => [...NAMES.map((n) => `puuid-${n.toLowerCase()}`), "puuid-ash-2"];

describe("the multikill method audit", () => {
  it("figures each member exactly as memberMultikills does on the board's own baseline (the pool less their matches), and labels them P1… in Performance order", async () => {
    const db = handle.db;
    const run = await runMultikillMethodAudit(db, { now: new Date(NOW) });
    const snap = await readLeaderboardSnapshot(db, teamId);
    const reading = await loadCountingReading(db);
    const season = await currentSeason(db);
    const rates = await loadMultikillRates(db, season, reading.rule, { store: false });
    const shared = baselineOf(rates.table!);
    const own = (id: string) => baselineOf(rates.table!.forMember(id)!);
    const games = seasonGames(snap.games, season);
    const gamesOf = (id: string) => games.filter((g) => g.playerId === id).map((g) => ({ role: g.role, championId: g.championId, counts: multikillCountsOf(g) }));
    const rows = ids.map((id) => memberMultikills(id, gamesOf(id), reading.rule, own(id)));
    const names = new Map(snap.players.map((p) => [p.id, p.name]));
    const ranked = rankMultikills(rows, "performance", (id) => names.get(id) ?? "");
    expect(run.labelledIds).toEqual(ranked.map((r) => r.playerId));
    const { summary } = run;
    expect(summary.figures.map((f) => f.label)).toEqual(["P1", "P2", "P3", "P4", "P5"]);
    ranked.forEach((r, i) => {
      const f = summary.figures[i]!;
      expect(f).toMatchObject({ counted: r.counted, total: r.total, status: r.status, comparison: r.comparison, place: r.place });
      expect(f.performance).toBeCloseTo(r.performance!, 2);
      expect(f.expected).toBeCloseTo(r.expected!, 2);
      expect(f.se).toBeGreaterThan(0);
      expect(f.sePoisson).toBeGreaterThan(0);
      // The board's figure is leave-one-out: rebuilt here from the pool as read now it is the same (nothing changed since), and the
      // shared baseline (nobody's matches left out) is reported beside it.
      expect(f.leaveOneOut).toBeCloseTo(f.performance!, 2);
      expect(f.leaveOneOutDelta).toBe(0);
      expect(f.sharedBaseline).toBeCloseTo(memberMultikills(r.playerId, gamesOf(r.playerId), reading.rule, shared).performance!, 2);
    });
    // The members' matches hold opponents on their own champions: leaving them out moves someone's figure.
    expect(summary.leaveOneOut.maxAbsDelta).toBe(0);
    expect(summary.leaveOneOut.sharedShiftMaxAbs!).toBeGreaterThan(0);
    // Data: Cy's four games without counters leave no member row in those matches (their 9 other players: 36 rows), though the records hold Cy.
    // Ash's linked account saw six of Ash's games (counted once on the board), Cy's games without counters, Dee's game with no position.
    expect(summary.availability).toMatchObject({ linkedAccountDuplicates: LINKED, duplicatePlayerMatchOnBoard: 0, withoutCounters: 4, noPosition: 1, poolRowsWithoutMemberRow: 36, poolRowsWhereRecordHasNoMember: 0, matchesWithoutCounters: 0, emptyPuuidRows: 10 });
    expect(summary.availability.seasonGames).toBe(summary.availability.withCounters + 4);
    expect(summary.availability.matchesWithTwoOrMoreMembers).toBe(GAMES / 10);
    // The pool: every position, the held-out check at every K, a cell for each champion in its position.
    expect(Object.keys(summary.pool.byRole).sort()).toEqual(["ADC", "JUNGLE", "MID", "SUPPORT", "TOP"]);
    expect(summary.accuracy.perPull.map((p) => p.pull)).toEqual([0, 10, 25, 50, 100]);
    expect(summary.accuracy.byPredictedQuintile).toHaveLength(5);
    expect(Object.keys(summary.accuracy.byQueue).sort()).toEqual(["400", "420", "440"]);
    expect(Object.keys(summary.accuracy.byLength).sort()).toEqual(["20-25", "25-30", "30-35", "<20", ">=35"]);
    // The synthetic pool makes more multikills in longer games: a length factor lowers the held-out deviance.
    expect(summary.accuracy.factors.lowerBy.length!).toBeGreaterThan(0);
    expect(summary.coverage.members).toHaveLength(5);
    expect(summary.cost.statements).toBe(4);
    writeFileSync(process.env.METHOD_AUDIT_SAMPLE ?? "/dev/null", JSON.stringify(summary, null, 2));
  }, 60_000);

  it("reads the pool exactly as the board's statement does, never a member, both halves, and leave-one-out over the member's own matches", async () => {
    const db = handle.db;
    const members = MEMBERS();
    const board = await readPoolTotals(db, matchIds, members);
    const cells = await readPoolCells(db, matchIds, members);
    const sum = (xs: Array<{ games: number }>) => xs.reduce((n, x) => n + x.games, 0);
    expect(sum(cells.nested)).toBe(sum(board));
    expect(cells.nested.reduce((n, c) => n + c.made, 0)).toBe(board.reduce((n, t) => n + t.nested, 0));
    expect(cells.separate.reduce((n, c) => n + c.made, 0)).toBe(board.reduce((n, t) => n + t.separate, 0));
    expect(new Set(cells.nested.map((c) => c.half))).toEqual(new Set([0, 1]));
    for (const c of cells.nested) expect(c.squares).toBeGreaterThanOrEqual(c.made);
    // Never a member: with the members counted as other players there would be more.
    expect(sum((await readPoolCells(db, matchIds, [])).nested)).toBeGreaterThan(sum(cells.nested));
    // The members' champions are in the pool (opponents on them), so leave-one-out has something to take away.
    expect(cells.nested.some((c) => champions.has(c.championId ?? ""))).toBe(true);
    // The factor groups hold every pool game with a champion, and the same multikills.
    const groups = await readFactorGroups(db, matchIds, members, "nested", cells.nested);
    const withChampion = cells.nested.filter((c) => c.championId);
    expect(sum(groups)).toBe(sum(withChampion));
    expect(groups.reduce((n, g) => n + g.made, 0)).toBe(withChampion.reduce((n, c) => n + c.made, 0));
    // Leave-one-out for Ash over Ash's matches and champions: the board's own statement over those matches, on those champions.
    const ashMatches = matchIds.filter((_, i) => i % NAMES.length === 0);
    const [ash] = await readLeaveOneOutTotals(db, matchIds, members, [{ matchIds: ashMatches, championIds: ["FoeMIDDLE1", "AllyTOP0"] }]);
    const direct = (await readPoolTotals(db, ashMatches, members)).filter((t) => t.championId === "FoeMIDDLE1" || t.championId === "AllyTOP0");
    const key = (t: { position: string | null; championId: string | null }) => `${t.position}|${t.championId}`;
    expect(new Map(ash!.map((t) => [key(t), t.games]))).toEqual(new Map(direct.map((t) => [key(t), t.games])));
    // The checks: counts only.
    const checks = await readMethodChecks(db, matchIds, members, ids);
    expect(checks.rawAccountRows - checks.playerMatchPairs).toBe(LINKED);
    expect(checks.poolRowsWhereRecordHasNoMember).toBe(0);
    // A member whose PUUID is not on a linked account would sit in their own pool: the check finds their matches' rows (Bo alone in 80 games: Bo and 9 others in each).
    const withoutBo = await readMethodChecks(db, matchIds, members.filter((p) => p !== "puuid-bo"), ids);
    expect(withoutBo.poolRowsWhereRecordHasNoMember).toBe(80 * 10);
    expect(await readPoolCells(db, [], members)).toEqual({ nested: [], separate: [] });
  });

  it("stores each member's own pool rows with the rates: exactly a direct statement over that member's matches, on the champions they played", async () => {
    const db = handle.db;
    const season = await currentSeason(db);
    const snap = await readLeaderboardSnapshot(db, teamId);
    const stored = await computeSeasonRates(db, season, { rule: "nested" });
    // Every member has an entry, and nothing in it but roles, champions and counts.
    expect(Object.keys(stored.own).sort()).toEqual([...ids].sort());
    expect(JSON.stringify(stored.own)).not.toMatch(/puuid|EUW1_|o-\d+-/);
    const games = seasonGames(snap.games, season);
    let rows = 0;
    for (const id of ids) {
      const mine = games.filter((g) => g.playerId === id);
      const played = new Set(mine.map((g) => g.championId));
      const direct = (await readPoolTotals(db, mine.map((g) => g.matchId), snap.memberPuuids)).filter((t) => played.has(t.championId ?? ""));
      expect(stored.own[id]).toEqual(ownRowsOf(direct, "nested"));
      rows += stored.own[id]!.length;
    }
    // The members' champions are in their own matches' pool (opponents on them): leave-one-out takes something away.
    expect(rows).toBeGreaterThan(0);
  });

  it("puts each member on the board against the pool less their matches: memberMultikills on leaveOneOutRates, a match with two members left out for both", async () => {
    const db = handle.db;
    invalidateMultikillRatesCache();
    await refreshMultikillRates(db);
    const season = await currentSeason(db);
    const reading = await loadCountingReading(db);
    const rates = await loadMultikillRates(db, season, reading.rule);
    expect(rates).toMatchObject({ computed: false });
    const data = await loadLeaderboardData(db, teamId);
    const view = buildLeaderboardsView(data, {}, null, { multikillCounting: reading, multikillRates: rates.table, now: new Date(NOW) }).records.multikills;
    const games = seasonGames(data.games, season);
    let moved = 0;
    for (const id of ids) {
      const mine = games.filter((g) => g.playerId === id).map((g) => ({ role: g.role, championId: g.championId, counts: multikillCountsOf(g) }));
      const loo = memberMultikills(id, mine, reading.rule, baselineOf(championRateTable(leaveOneOutRates(rates.stored!, id)!)));
      const row = view.rows.find((r) => r.playerId === id)!;
      expect(row.performance).toBeCloseTo(loo.performance!, 9);
      expect(row.comparison).toBe(loo.comparison);
      if (Math.abs(loo.performance! - memberMultikills(id, mine, reading.rule, baselineOf(rates.table!)).performance!) > 1e-9) moved += 1;
    }
    expect(moved).toBeGreaterThan(0);
  });

  it("leaves a match with two members out of both members' baselines", async () => {
    const db = handle.db;
    const season = await currentSeason(db);
    const snap = await readLeaderboardSnapshot(db, teamId);
    const games = seasonGames(snap.games, season);
    // Every tenth game from the fourth has Dee's game with Eve beside her: the opponents there play Dee's Ashe and Eve's Nami.
    const [dee, eve] = [ids[3]!, ids[4]!];
    const both = games.filter((g) => g.playerId === dee && games.some((x) => x.playerId === eve && x.matchId === g.matchId)).map((g) => g.matchId);
    expect(both.length).toBe(GAMES / 10);
    const stored = await computeSeasonRates(db, season, { rule: "nested" });
    for (const [id, champion] of [[dee, "Ashe"], [eve, "Nami"]] as const) {
      const inBoth = (await readPoolTotals(db, both, snap.memberPuuids)).filter((t) => t.championId === champion).reduce((n, t) => n + t.games, 0);
      expect(inBoth).toBeGreaterThan(0);
      // The member's own rows hold exactly those games beyond the ones in their other matches: the other member's presence takes nothing from them.
      const elsewhere = games.filter((g) => g.playerId === id && !both.includes(g.matchId)).map((g) => g.matchId);
      expect(elsewhere.length).toBeGreaterThan(0);
      const fromElsewhere = (await readPoolTotals(db, elsewhere, snap.memberPuuids)).filter((t) => t.championId === champion).reduce((n, t) => n + t.games, 0);
      const own = stored.own[id]!.filter((r) => r[1] === champion).reduce((n, r) => n + r[2], 0);
      expect(own - fromElsewhere).toBe(inBoth);
    }
  });

  it("gives a member linked since the rates were worked out no comparison (never the shared baseline) until the next refresh", async () => {
    const db = handle.db;
    const season = await currentSeason(db);
    const reading = await loadCountingReading(db);
    invalidateMultikillRatesCache();
    const rates = await loadMultikillRates(db, season, reading.rule);
    // Fay links the account of one of the other players in the newest game (so she was in the stored pool herself).
    const fay = (await createPlayer(db, teamId, { displayName: "Fay", primaryRole: "TOP", primaryPool: ["Garen"] })).id;
    const read = { syncStatus: "ok", syncCursor: Math.floor(NOW / 1000), lastSyncAt: new Date(NOW) } as const;
    const [account] = await db.insert(riotAccounts).values({ ownerType: "player", playerId: fay, gameName: "fay", tagLine: "T", platform: "euw1", puuid: "o-0-a-TOP", label: "main", ...read }).returning({ id: riotAccounts.id });
    await db.insert(accountMatches).values({ accountId: account!.id, matchId: matchIds[0]!, gameCreation: NOW - 3_600_000, queueId: 420, championId: "AllyTOP0", role: "TOP", win: true, patch: `${season}.20`, gameDuration: 960, kills: 2, deaths: 3, assists: 5, cs: 150, damage: 15_000, visionScore: 20 });
    invalidateLeaderboardCache();
    const data = await loadLeaderboardData(db, teamId);
    const view = buildLeaderboardsView(data, {}, null, { multikillCounting: reading, multikillRates: rates.table, now: new Date(NOW) }).records.multikills;
    expect(view.comparison).toBe("champion");
    const row = view.rows.find((r) => r.playerId === fay)!;
    expect([row.comparison, row.performance]).toEqual(["none", null]);
    expect(view.rows.filter((r) => r.playerId !== fay).every((r) => r.comparison !== "none")).toBe(true);
    // The next refresh leaves her out of the pool and stores her own rows.
    await refreshMultikillRates(db);
    invalidateMultikillRatesCache();
    const again = await loadMultikillRates(db, season, reading.rule);
    expect(again.stored!.own[fay]).toBeDefined();
    await db.execute(sql`DELETE FROM account_matches WHERE account_id = ${account!.id}`);
    await db.execute(sql`DELETE FROM riot_accounts WHERE id = ${account!.id}`);
    await db.execute(sql`DELETE FROM players WHERE id = ${fay}`);
    invalidateLeaderboardCache();
    invalidateMultikillRatesCache();
  });

  it("works a past season out again when a member links after it ended, so they are never left without a comparison there for good", async () => {
    const db = handle.db;
    const season = await currentSeason(db);
    const reading = await loadCountingReading(db);
    const [was] = await db.select({ id: patches.id }).from(patches).where(eq(patches.isCurrent, true));
    const next = `${season + 1}.1`;
    invalidateMultikillRatesCache();
    await refreshMultikillRates(db);
    // The season ends: the next refresh works it out one last time, and the one after keeps it.
    await db.update(patches).set({ isCurrent: false });
    await db.insert(patches).values({ id: next, ddragonVersion: `${next}.1`, isCurrent: true, sortKey: patchSortKey(next) });
    invalidateLeaderboardCache();
    expect((await refreshMultikillRates(db)).seasons).toEqual([season + 1, season]);
    expect((await refreshMultikillRates(db)).seasons).toEqual([season + 1]);
    // Gus links an account with a game of the past season (one of the other players in the newest game).
    const gus = (await createPlayer(db, teamId, { displayName: "Gus", primaryRole: "TOP", primaryPool: ["Garen"] })).id;
    const read = { syncStatus: "ok", syncCursor: Math.floor(NOW / 1000), lastSyncAt: new Date(NOW) } as const;
    const [account] = await db.insert(riotAccounts).values({ ownerType: "player", playerId: gus, gameName: "gus", tagLine: "T", platform: "euw1", puuid: "o-0-a-TOP", label: "main", ...read }).returning({ id: riotAccounts.id });
    await db.insert(accountMatches).values({ accountId: account!.id, matchId: matchIds[0]!, gameCreation: NOW - 3_600_000, queueId: 420, championId: "AllyTOP0", role: "TOP", win: true, patch: `${season}.20`, gameDuration: 960, kills: 2, deaths: 3, assists: 5, cs: 150, damage: 15_000, visionScore: 20 });
    invalidateLeaderboardCache();
    try {
      invalidateMultikillRatesCache();
      const before = await loadMultikillRates(db, season, reading.rule);
      expect(before.stored!.own[gus]).toBeUndefined();
      // The refresh sees the past season's members' matches changed, and works it out again (still past).
      expect((await refreshMultikillRates(db)).seasons).toEqual([season + 1, season]);
      invalidateMultikillRatesCache();
      const after = await loadMultikillRates(db, season, reading.rule);
      expect(after).toMatchObject({ computed: false });
      expect(after.stored!.current).toBe(false);
      expect(after.stored!.own[gus]).toBeDefined();
      expect(after.stored!.matches![gus]).toBe(1);
      expect(leaveOneOutRates(after.stored!, gus)).not.toBeNull();
      // And then keeps it as it is.
      expect((await refreshMultikillRates(db)).seasons).toEqual([season + 1]);
    } finally {
      await db.execute(sql`DELETE FROM account_matches WHERE account_id = ${account!.id}`);
      await db.execute(sql`DELETE FROM riot_accounts WHERE id = ${account!.id}`);
      await db.execute(sql`DELETE FROM players WHERE id = ${gus}`);
      await db.update(patches).set({ isCurrent: false });
      await db.delete(patches).where(eq(patches.id, next));
      if (was) await db.update(patches).set({ isCurrent: true }).where(eq(patches.id, was.id));
      invalidateLeaderboardCache();
      invalidateMultikillRatesCache();
    }
  });

  it("as a job: changes nothing, gives the same answer twice, and prints no name, id, PUUID, match or champion", async () => {
    const db = handle.db;
    const before = await tableCounts(db);
    const first = await runJob(db, "multikill-method", "test");
    const second = await runJob(db, "multikill-method", "test");
    expect(await tableCounts(db)).toEqual(before);
    expect(first.ok).toBe(true);
    expect(first.degraded).toBe(false);
    const strip = (s: Record<string, unknown> | undefined) => JSON.stringify({ ...s, cost: undefined, logs: undefined });
    expect(strip(second.summary)).toEqual(strip(first.summary));
    const text = JSON.stringify(first);
    for (const id of ids) expect(text).not.toContain(id);
    for (const n of NAMES) expect(text).not.toMatch(new RegExp(`\\b${n}\\b`));
    for (const c of ["Ahri", "Zed", "Garen", "Darius", "LeeSin", "Vi", "Jinx", "Ashe", "Lulu", "Nami", "Ally", "Foe"]) expect(text).not.toMatch(new RegExp(`\\b${c}`));
    expect(text).not.toMatch(/puuid-|EUW1_|o-\d+-|#X|#T/i);
  }, 60_000);
});
