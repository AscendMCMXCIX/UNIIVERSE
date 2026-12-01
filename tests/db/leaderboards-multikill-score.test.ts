import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { makeSeason2026Current, testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";
import { accountMatches, matchDetails, riotAccounts, type MatchParticipantDetail } from "@/server/db/schema";
import { currentSeason } from "@/server/accounts/sync";
import { createPlayer, getOrCreateTeam } from "@/server/repositories/team";
import { invalidateLeaderboardCache, loadLeaderboardData } from "@/server/leaderboards/service";
import { invalidateMultikillCountingCache, loadCountingReading } from "@/server/accounts/multikill-counting";
import { getPlayerOverview } from "@/server/players/overview";
import { getPlayer } from "@/server/repositories/team";
import { buildLeaderboardsView } from "@/server/leaderboards/recent-view";
import type { Db } from "@/server/db/types";
import { FixtureStaticProvider } from "@/server/riot/static/fixture";
import { syncStaticData } from "@/server/riot/static/sync";

/*
  The multikill score on stored records (1 Dec 2026: the multikills made against the role average,
  docs/TEAM_LEADERBOARDS.md): the page reads the members' own games and how Riot counts, and nothing
  of the other players in those games: no statement over match_multikills (the comparison retired
  with its 22,000-game query). Synthetic records: each game has the member (Ash or Bo, both team
  members, Bo sometimes in Ash's game as an ally), eight other players with Riot's positions and
  counters, and a removed player. Nested counters (a triple also counts a double), as Riot's are
  believed to count; the reading comes from the linked players' records.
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

/** The statements a call runs (raw SQL as text; a select by the tables it reads), its transactions' included. */
function recording(db: Db) {
  const statements: string[] = [];
  const dialect = (db as unknown as { dialect: { sqlToQuery(q: unknown): { sql: string } } }).dialect;
  const wrap = <T extends object>(target: T): T =>
    new Proxy(target, {
      get(t, key, receiver) {
        const value = Reflect.get(t, key, receiver);
        if (key === "execute")
          return (query: unknown) => {
            statements.push(dialect.sqlToQuery(query).sql);
            return (value as (q: unknown) => unknown).call(t, query);
          };
        if (key === "transaction") return (run: (tx: object) => unknown, ...rest: unknown[]) => (value as (r: (tx: object) => unknown, ...a: unknown[]) => unknown).call(t, (tx: object) => run(wrap(tx)), ...rest);
        if (key === "select")
          return (...args: unknown[]) => {
            const builder = (value as (...a: unknown[]) => { toSQL?: () => { sql: string }; from: (...r: unknown[]) => unknown }).apply(t, args);
            const from = builder.from.bind(builder);
            builder.from = (...rest: unknown[]) => {
              const query = from(...rest) as { toSQL?: () => { sql: string } };
              try {
                statements.push(query.toSQL?.().sql ?? "");
              } catch {
                // A builder still being put together: its table is enough.
              }
              return query;
            };
            return builder;
          };
        return typeof value === "function" ? value.bind(t) : value;
      },
    });
  return { db: wrap(db), statements };
}

describe("the multikill score on stored records", () => {
  it("is built from the members' own games and how Riot counts: the page runs no statement over match_multikills", async () => {
    invalidateLeaderboardCache();
    invalidateMultikillCountingCache();
    const { db, statements } = recording(handle.db);
    // As the page builds it (src/app/(app)/leaderboards/page.tsx): the team's data and the shared counting rule, both read cold here.
    const [data, multikillCounting] = await Promise.all([loadLeaderboardData(db, teamId), loadCountingReading(db)]);
    const view = buildLeaderboardsView(data, {}, null, { multikillCounting, now: new Date(NOW) });
    expect(view.records.multikills.rows.length).toBeGreaterThan(0);
    // The recording saw the reads (the counting rule's count over the linked players' games, the stored games)…
    expect(statements.some((q) => q.includes("account_matches"))).toBe(true);
    // …and none of the other players' counters, whose comparison retired on 1 Dec 2026.
    expect(statements.filter((q) => q.includes("match_multikills"))).toEqual([]);
    // The table itself stays (migration 0070), kept by the database for the role averages' check.
    const rows = (r: unknown) => ((r as { rows?: Array<Record<string, unknown>> }).rows ?? (r as Array<Record<string, unknown>>));
    expect(Number(rows(await handle.db.execute(sql`SELECT count(*) AS n FROM match_multikills`))[0]!.n)).toBe(GAMES * 8 - 35 - 1 + 35 + GAMES);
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
    expect(ash.breakdown.average).toEqual({ lines: [{ role: "MID", games: `${GAMES} Mid games`, rate: "0.646", average: "90.4" }], total: "90.4" });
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
});
