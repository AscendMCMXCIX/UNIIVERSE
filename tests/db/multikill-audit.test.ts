import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";
import type { Db } from "@/server/db/types";
import { accountMatches, matchDetails, riotAccounts, type MatchParticipantDetail } from "@/server/db/schema";
import { currentSeason } from "@/server/accounts/sync";
import { summariseMatches } from "@/server/accounts/match-summary";
import { createPlayer, getOrCreateTeam } from "@/server/repositories/team";
import { invalidateLeaderboardCache, loadLeaderboardData } from "@/server/leaderboards/service";
import { invalidateMultikillCountingCache, loadCountingReading } from "@/server/accounts/multikill-counting";
import { buildLeaderboardsView } from "@/server/leaderboards/recent-view";
import { readRoleTotals, runMultikillAudit } from "@/server/leaderboards/multikill-audit";
import { ROLE_RATE } from "@/domain/multikill-score";
import { runJob } from "@/server/jobs";
import { FixtureStaticProvider } from "@/server/riot/static/fixture";
import { syncStaticData } from "@/server/riot/static/sync";

/*
  The multikill role averages' check on stored records (server/leaderboards/multikill-audit, Data
  jobs `multikill-audit`): the board exactly as the page builds it, ROLE_RATE measured again from a
  SUM and a COUNT per position over the other players in the members' games, the order with the
  measured rates under labels, the guard that the board's scores are the formula's, and nothing
  written. Synthetic records: five members, each in 60 of 300 games (sometimes with a teammate
  member), eight other players with Riot's positions, counters and kills, and a removed player now
  and then.
*/

let handle: DbHandle;
let teamId: string;
// The clock's own hour, so the members stay active (read and played within 30 days) whenever this runs.
const NOW = Math.floor(Date.now() / 3_600_000) * 3_600_000;
const NAMES = ["Ash", "Bo", "Cy", "Dee", "Eve"];
const ROLES = [["MID", "MIDDLE", "Ahri"], ["TOP", "TOP", "Garen"], ["JUNGLE", "JUNGLE", "LeeSin"], ["ADC", "BOTTOM", "Jinx"], ["SUPPORT", "UTILITY", "Lulu"]] as const;
const POSITIONS = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"] as const;
const GAMES = 300;
const ids: string[] = [];
const matchIds: string[] = [];
const BLOODY = 4; // Eve's games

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
  let seed = 4242;
  const rnd = () => ((seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0) / 4_294_967_296);
  const counters = (rate: number) => {
    const d = rnd() < rate ? 1 + (rnd() < 0.2 ? 1 : 0) : 0;
    const t = d && rnd() < 0.15 ? 1 : 0;
    const q = t && rnd() < 0.2 ? 1 : 0;
    return { doubleKills: d, tripleKills: t, quadraKills: q, pentaKills: q && rnd() < 0.3 ? 1 : 0, largestMultiKill: q ? 4 : t ? 3 : d ? 2 : 1 };
  };
  const rows: Array<typeof accountMatches.$inferInsert> = [];
  const details: Array<typeof matchDetails.$inferInsert> = [];
  for (let i = 0; i < GAMES; i++) {
    const matchId = `EUW1_AUDIT_${i}`;
    matchIds.push(matchId);
    const gameCreation = NOW - (i + 1) * 3_600_000;
    const m = i % NAMES.length;
    const pace = m === BLOODY ? 1.8 : 1;
    const [role, position, champion] = ROLES[m]!;
    const seats: MatchParticipantDetail[] = [];
    const kills = 3 + Math.floor(rnd() * 8);
    seats.push(part(`puuid-${NAMES[m]!.toLowerCase()}`, 100, position, champion, kills, counters(0.45)));
    rows.push({ accountId: accounts[m]!, matchId, gameCreation, queueId: i % 7 === 0 ? 400 : 420, championId: champion, role, win: true, patch: `${season}.20`, gameDuration: 1500 + (i % 9) * 60, kills, deaths: 3, assists: 5, cs: 200, damage: 20_000, visionScore: 15 });
    // Now and then a teammate member on the same side (a member, never in the comparison).
    const mate = i % 10 === 3 ? (m + 1) % NAMES.length : null;
    if (mate !== null) {
      const [mRole, mPosition, mChampion] = ROLES[mate]!;
      seats.push(part(`puuid-${NAMES[mate]!.toLowerCase()}`, 100, mPosition, mChampion, 2, counters(0.3)));
      rows.push({ accountId: accounts[mate]!, matchId, gameCreation, queueId: i % 7 === 0 ? 400 : 420, championId: mChampion, role: mRole, win: true, patch: `${season}.20`, gameDuration: 1500 + (i % 9) * 60, kills: 2, deaths: 3, assists: 9, cs: 100, damage: 9_000, visionScore: 30 });
    }
    const taken = new Set(seats.map((s) => s.position));
    for (const p of POSITIONS) if (!taken.has(p)) seats.push(part(`o-${i}-a-${p}`, 100, p, `Ally${p}`, 2 + Math.floor(rnd() * 6 * pace), counters(0.3 * pace)));
    for (const p of POSITIONS) seats.push(part(`o-${i}-e-${p}`, 200, p, `Foe${p}${i % 3}`, 2 + Math.floor(rnd() * 6 * pace), counters(0.3 * pace)));
    if (i % 25 === 0) seats[seats.length - 1] = part("", 200, "", "", 0, undefined, { removed: true, championId: null, position: null });
    const sideKills = (t: number) => seats.filter((s) => s.teamId === t).reduce((n, s) => n + s.kills, 0);
    details.push({ matchId, platform: "euw1", queueId: i % 7 === 0 ? 400 : 420, gameCreation, gameDuration: 1500 + (i % 9) * 60, gameVersion: `${season}.20.1`, teams: [{ teamId: 100, win: true, bans: [], objectives: { champion: sideKills(100) } }, { teamId: 200, win: false, bans: [], objectives: { champion: sideKills(200) } }], participants: seats });
  }
  await db.insert(accountMatches).values(rows);
  for (let i = 0; i < details.length; i += 100) await db.insert(matchDetails).values(details.slice(i, i + 100));
  // The sync copies each game's figures from its record (counts included), as it does in production.
  await summariseMatches(db, { accountIds: accounts, maxBatches: 50 });
  invalidateLeaderboardCache();
  invalidateMultikillCountingCache();
}, 120_000);
afterAll(async () => {
  await handle?.close();
});

describe("the multikill role averages check", () => {
  it("reads the page's members and multikills, measures every role's rate, and its guard finds the retired score's board the formula's", async () => {
    const db = handle.db;
    const data = await loadLeaderboardData(db, teamId);
    const board = buildLeaderboardsView(data, {}, null, { multikillCounting: await loadCountingReading(db), now: new Date(NOW) }).records.multikills;
    const ranked = board.rows.filter((r) => r.status === "ranked");
    expect(ranked).toHaveLength(5);
    const run = await runMultikillAudit(db, { now: new Date(NOW) });
    // The same members as the page ranks (the page shows Performance, Total and Rate; the audit keeps the retired score for its check),
    // each with the page's multikills, each counted once.
    expect([...run.rankedIds].sort()).toEqual(ranked.map((r) => r.playerId).sort());
    for (const r of ranked) expect(run.board.rows.find((b) => b.playerId === r.playerId)!.made).toBe(r.total);
    expect(run.summary.order.board.map((b) => b.label)).toEqual(["A", "B", "C", "D", "E"]);
    expect(run.summary.guard).toEqual({ matches: true, checked: 5, different: 0 });
    // Every role measured from the other players: 300 games, 8 others each less a teammate member now and then and a removed player.
    const others = run.measured.comparisonGames;
    expect(others).toBeGreaterThan(GAMES * 7);
    expect(Object.keys(run.summary.measured)).toEqual(["TOP", "JUNGLE", "MID", "ADC", "SUPPORT"]);
    expect(run.summary.scope).toMatchObject({ membersRanked: 5, comparisonGames: others, ready: true, reason: null });
    // Each role about 480 games: under the 1,000 a measured rate needs to stand in for the constant, so the order is the board's.
    for (const m of Object.values(run.summary.measured)) expect(m.enough).toBe(false);
    expect(run.measured.rates).toEqual(ROLE_RATE);
    expect(run.summary.order).toMatchObject({ sameFirst: true, moved: 0 });
    // The synthetic players make far fewer multikills than production's: every role drifts, and is flagged.
    expect(run.summary.drift.flagged).toEqual(["TOP", "JUNGLE", "MID", "ADC", "SUPPORT"]);
    expect(run.summary.constants.source).toBe("season 16, measured 27 Nov 2026 (Data jobs 45983330118), 21,799 player-games");
  });

  it("measures with one SUM and COUNT per position over the other players: never a member, never a removed player, each multikill once", async () => {
    const db = handle.db;
    const members = NAMES.map((n) => `puuid-${n.toLowerCase()}`);
    const nested = await readRoleTotals(db, matchIds, members, true);
    const separate = await readRoleTotals(db, matchIds, members, false);
    // One row per stored position (Riot's five; no row for a removed player, whose position is gone).
    expect(nested.map((r) => r.position).sort()).toEqual([...POSITIONS].sort());
    // The same players either way; nested counters read as each multikill once count fewer doubles than the counters themselves.
    expect(nested.reduce((n, r) => n + r.games, 0)).toBe(separate.reduce((n, r) => n + r.games, 0));
    expect(nested.reduce((n, r) => n + r.events.double, 0)).toBeLessThan(separate.reduce((n, r) => n + r.events.double, 0));
    // Never a member: with every member counted as an other player, there are more.
    const withMembers = await readRoleTotals(db, matchIds, [], true);
    expect(withMembers.reduce((n, r) => n + r.games, 0)).toBeGreaterThan(nested.reduce((n, r) => n + r.games, 0));
    // The sum of squares is at least the sum (a game's multikills are whole numbers).
    for (const r of nested) expect(r.sumSquares).toBeGreaterThanOrEqual(r.events.double + r.events.triple + r.events.quadra + r.events.penta);
    expect(JSON.stringify(nested)).not.toMatch(/puuid-|EUW1_AUDIT|o-\d+-/);
    expect(await readRoleTotals(db, [], members, true)).toEqual([]);
  });

  it("as a job: changes nothing, gives the same answer twice, and prints no name, id, PUUID or game", async () => {
    const db = handle.db;
    const before = await tableCounts(db);
    const first = await runJob(db, "multikill-audit", "test");
    const second = await runJob(db, "multikill-audit", "test");
    expect(await tableCounts(db)).toEqual(before);
    expect(first.ok).toBe(true);
    expect(first.degraded).toBe(false);
    const strip = (s: Record<string, unknown> | undefined) => JSON.stringify({ ...s, cost: undefined, logs: undefined });
    expect(strip(second.summary)).toEqual(strip(first.summary));
    const text = JSON.stringify(first);
    for (const id of ids) expect(text).not.toContain(id);
    for (const n of NAMES) expect(text).not.toMatch(new RegExp(`\\b${n}\\b`));
    expect(text).not.toMatch(/puuid|EUW1_|o-\d+-|#X|#T/i);
  }, 60_000);
});
