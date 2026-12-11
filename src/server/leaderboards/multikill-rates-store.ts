import { eq, sql } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { appSettings } from "@/server/db/schema";
import { registerLocalCache } from "@/server/observability/cache";
import { PLATFORM } from "@/lib/platform";
import { getOrCreateTeam } from "@/server/repositories/team";
import { loadCountingReading } from "@/server/accounts/multikill-counting";
import { seasonGames } from "@/domain/leaderboard-records";
import type { CountingRule } from "@/domain/multikill-score";
import { CHAMPION_RATES_FORMAT, buildChampionRates, championRateTable, ownMatchCounts, ownMatchesStale, ownRowsOf, storedRatesUsable, type ChampionRateTable, type PoolTotals, type StoredChampionRates } from "@/domain/multikill-champion-rates";
import { readLeaderboardSnapshot } from "./service";
import { MULTIKILL_RATES_KEY, clearMarkOf, type StoredMultikillRates } from "./multikill-rates-row";

export { MULTIKILL_RATES_KEY, clearMultikillRates, type StoredMultikillRates } from "./multikill-rates-row";

/*
  The multikill score's champion rates, stored (domain/multikill-champion-rates; docs/TEAM_LEADERBOARDS.md,
  "The multikill score"): per season, each champion's multikills per game in each position among the
  other players in the members' stored games (allies and opponents; never a member, never a removed or
  erased player), as anonymous counts, in one app_settings row (MULTIKILL_RATES_KEY). No new table, no
  migration, no schedule of its own:

    the daily refresh   the integrity job (the scheduler tick's daily housekeeping) works out the
                        current season's again (refreshMultikillRates), and a past season's one last
                        time once it has ended; past seasons are then kept as they are, unless
                        their members' matches change (a member linked or an account added since:
                        ownMatchesStale), when that season is worked out again;
    a page load         reads the stored row (loadMultikillRates; cached here for up to 10 minutes) and
                        never the players' counters, except once for a season with none stored under
                        the board's counting rule (the first load after a deploy, a new season, or
                        after an erasure cleared them): it works them out, stores them and scores with
                        them, so a score is never shown on another basis; if that fails the board
                        holds each game to its role's rate and says so on the page, and this instance
                        does not try again for 5 minutes (FAILURE_PAUSE_MS), so no stream of loads,
                        anonymous ones included, can drive the statement while it keeps failing;
    an erasure          clears every stored season in its own transaction (clearMultikillRates, from
                        the erasure's applyPlan), so no stored rate holds the erased person's games;
                        a computation stores only while the row still has the clear mark it read
                        before reading any game (multikill-rates-row.ts), so one that read the games
                        before the erasure committed is never stored over the clear.

  The statement: one SUM and COUNT per stored position and champion over match_multikills (migration
  0070), the season's games of the members as one text parameter and their accounts' PUUIDs as
  another (only matched, to leave them out), read in sequence as the retired comparison was (its
  cold run on production: 650 ms through the primary key's index, 25–33 ms locally in sequence,
  docs/PERFORMANCE.md). The same statement also sums, for each member, the pool's rows in the matches
  that member played (for the champions they played there): stored beside the rates (`own`, keyed by
  the internal player id), so each member's baseline is the pool less their own matches
  (leave-one-out, the owner's rule of 10 Dec 2026), worked out on the page from the one stored row
  with no further read. The answer is a few hundred rows of counts, and about a thousand for the
  members' own; no PUUID, name or match id leaves the database, and none is stored.
*/

/** How long an instance keeps the stored row in memory: within PRIVACY.md's 30 minutes for another instance after an erasure. */
const CACHE_MS = 10 * 60_000;
/** How long an instance waits, after working a season's rates out on a page load failed, before a page load tries again (the role basis meanwhile). */
export const FAILURE_PAUSE_MS = 5 * 60_000;

let cached: { at: number; value: StoredMultikillRates | null } | null = null;
/** One computation per season and counting rule at a time on this instance (a load under the other rule never awaits it). */
const inFlight = new Map<string, Promise<StoredChampionRates>>();
/** When working a season out on a page load last failed here, per season and counting rule. */
const failedAt = new Map<string, number>();
const loadKey = (season: number, rule: CountingRule) => `${season}|${rule}`;

/** Forget the stored rates this instance holds in memory, and any failure it is waiting out (tests, an erasure: clearCachesAfterErasure). */
export function invalidateMultikillRatesCache() {
  cached = null;
  failedAt.clear();
}
registerLocalCache(invalidateMultikillRatesCache);

/** postgres-js returns the rows; PGlite wraps them in { rows }. */
const rowsOf = <T,>(result: unknown): T[] => ((result as { rows?: T[] }).rows ?? (result as T[])) as T[];
const parse = <T,>(v: unknown): T => (typeof v === "string" ? (JSON.parse(v) as T) : (v as T));

/** One player-game's multikills, each once at its largest, under each reading of Riot's counters (match_multikills' columns). */
export const NESTED_SQL = sql.raw("(greatest(doubles - triples, 0) + greatest(triples - quadras, 0) + greatest(quadras - pentas, 0) + pentas)");
export const SEPARATE_SQL = sql.raw("(doubles + triples + quadras + pentas)");

/** What leave-one-out takes away for one member: the matches they played and the champions they played in them. */
export interface OwnMatches {
  matchIds: readonly string[];
  championIds: ReadonlyArray<string | null | undefined>;
}

const commaFree = (xs: ReadonlyArray<string | null | undefined>) => [...new Set(xs)].filter((x): x is string => !!x && !x.includes(","));

/**
 * The pool's groups for these games, leaving the members out: per stored position and champion, the
 * player-games and their multikills, each once at its largest under either reading of Riot's
 * counters; and for each member in `own` (by index), the same groups over the matches that member
 * played, for the champions they played there (every position of each): what their leave-one-out
 * baseline takes away (domain/multikill-champion-rates, leaveOneOutRates). One statement, so both
 * read the same rows. Each list goes in as one text parameter, split in the statement (Riot's match
 * ids, PUUIDs and champion ids hold no comma); `match_multikills` is read in sequence, the planner's
 * index scans off for this transaction only. No PUUID or match id comes back.
 */
export async function readPoolAndOwnTotals(db: Db, matchIds: readonly string[], memberPuuids: readonly string[], own: readonly OwnMatches[] = []): Promise<{ pool: PoolTotals[]; own: PoolTotals[][] }> {
  const ownOut: PoolTotals[][] = own.map(() => []);
  const ids = commaFree(matchIds).join(",");
  if (!ids) return { pool: [], own: ownOut };
  const members = commaFree(memberPuuids).join(",");
  const pairs = own.flatMap((m, i) => commaFree(m.matchIds).map((x) => [String(i), x] as const));
  const champs = own.flatMap((m, i) => commaFree(m.championIds).map((x) => [String(i), x] as const));
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('enable_indexscan', 'off', true), set_config('enable_bitmapscan', 'off', true), set_config('jit', 'off', true)`);
    return tx.execute(sql`
      WITH pool AS MATERIALIZED (
        SELECT match_id, position, champion_id, ${NESTED_SQL} AS n, ${SEPARATE_SQL} AS s
        FROM match_multikills
        WHERE match_id = ANY (string_to_array(${ids}, ',')) AND puuid <> ALL (string_to_array(${members}, ','))
      ),
      pm AS (SELECT unnest(string_to_array(${pairs.map((p) => p[0]).join(",")}, ','))::int AS idx, unnest(string_to_array(${pairs.map((p) => p[1]).join(",")}, ',')) AS match_id),
      pc AS (SELECT unnest(string_to_array(${champs.map((p) => p[0]).join(",")}, ','))::int AS idx, unnest(string_to_array(${champs.map((p) => p[1]).join(",")}, ',')) AS champion_id)
      SELECT NULL::int AS idx, position, champion_id, count(*)::int AS games, sum(n)::int AS nested, sum(s)::int AS separate
      FROM pool GROUP BY position, champion_id
      UNION ALL
      SELECT pm.idx, pool.position, pool.champion_id, count(*)::int, sum(pool.n)::int, sum(pool.s)::int
      FROM pm JOIN pool ON pool.match_id = pm.match_id JOIN pc ON pc.idx = pm.idx AND pc.champion_id = pool.champion_id
      GROUP BY pm.idx, pool.position, pool.champion_id`);
  });
  const pool: PoolTotals[] = [];
  for (const r of rowsOf<{ idx: unknown; position: string | null; champion_id: string | null; games: unknown; nested: unknown; separate: unknown }>(result)) {
    const t: PoolTotals = { position: r.position, championId: r.champion_id, games: Number(r.games), nested: Number(r.nested), separate: Number(r.separate) };
    if (r.idx === null || r.idx === undefined) pool.push(t);
    else ownOut[Number(r.idx)]?.push(t);
  }
  return { pool, own: ownOut };
}

/** The pool's groups alone (readPoolAndOwnTotals without any member's own). */
export async function readPoolTotals(db: Db, matchIds: readonly string[], memberPuuids: readonly string[]): Promise<PoolTotals[]> {
  return (await readPoolAndOwnTotals(db, matchIds, memberPuuids)).pool;
}

/** The row's value as stored, of any format (null when there is no row). */
async function readRow(db: Db): Promise<Partial<StoredMultikillRates> | null> {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, MULTIKILL_RATES_KEY));
  return row ? parse<Partial<StoredMultikillRates> | null>(row.value) : null;
}

const usable = (value: Partial<StoredMultikillRates> | null): StoredMultikillRates | null =>
  value && value.format === CHAMPION_RATES_FORMAT && value.seasons && typeof value.seasons === "object" ? (value as StoredMultikillRates) : null;

/** The stored row as it is now (null when none, or of another format). */
export async function readStoredMultikillRates(db: Db): Promise<StoredMultikillRates | null> {
  return usable(await readRow(db));
}

/** The mark the last erasure left on the row (multikill-rates-row.ts): read before any game, handed to storeSeasonRates. */
export async function readClearMark(db: Db): Promise<string> {
  return clearMarkOf(await readRow(db));
}

async function storedRow(db: Db, now: number): Promise<StoredMultikillRates | null> {
  if (cached && now - cached.at < CACHE_MS) return cached.value;
  const value = await readStoredMultikillRates(db);
  cached = { at: now, value };
  return value;
}

/** Reads the stored row into this instance's memory (a page starts it beside its other reads, so loadMultikillRates then needs no round trip). Never throws. */
export async function prefetchMultikillRates(db: Db, now = Date.now()): Promise<void> {
  await storedRow(db, now).catch(() => undefined);
}

type Snapshot = Pick<Awaited<ReturnType<typeof readLeaderboardSnapshot>>, "games" | "memberPuuids" | "currentSeason" | "players">;
async function snapshot(db: Db): Promise<Snapshot> {
  const team = await getOrCreateTeam(db);
  return readLeaderboardSnapshot(db, team.id);
}

/**
 * Works out one season's rates from the stored games (the members as the boards read them: every
 * member, every account) under the counting rule given, without storing them: the pool, and each
 * member's own share of it (every member of the team, [] for one without a season game), read in
 * one statement so each member's leave-one-out baseline is the stored pool less exactly their rows.
 */
export async function computeSeasonRates(db: Db, season: number, options: { rule?: CountingRule; now?: Date; snap?: Snapshot } = {}): Promise<StoredChampionRates> {
  const [snap, reading] = await Promise.all([options.snap ?? snapshot(db), options.rule ? null : loadCountingReading(db)]);
  const rule = options.rule ?? reading!.rule;
  const games = seasonGames(snap.games, season);
  const matchIds = [...new Set(games.map((g) => g.matchId))].sort();
  const members = snap.players.map((p) => p.id);
  const byMember = new Map<string, OwnMatches & { matchIds: string[]; championIds: Array<string | null> }>(members.map((id) => [id, { matchIds: [], championIds: [] }]));
  for (const g of games) {
    const m = byMember.get(g.playerId);
    if (!m) continue;
    m.matchIds.push(g.matchId);
    m.championIds.push(g.championId ?? null);
  }
  const totals = await readPoolAndOwnTotals(db, matchIds, snap.memberPuuids, members.map((id) => byMember.get(id)!));
  const own = Object.fromEntries(members.map((id, i) => [id, ownRowsOf(totals.own[i] ?? [], rule)]));
  return buildChampionRates(totals.pool, { season, rule, now: options.now ?? new Date(), current: season === snap.currentSeason, own, matches: ownMatchCounts(games, members) });
}

/**
 * Stores one season's rates beside the others, unless the row's clear mark is no longer `mark`, the
 * one read before the computation read any game (readClearMark): an erasure cleared the rates since,
 * so the games read may hold what it removed. Then nothing is stored and false is returned. The mark
 * is checked under the row's lock: a store that meets an erasure still open waits for it, and finds
 * its mark.
 */
export async function storeSeasonRates(db: Db, rates: StoredChampionRates, mark: string): Promise<boolean> {
  const stored = await db.transaction(async (tx) => {
    // The row exists before it is locked, so the lock always has a row to wait on: an erasure that is
    // creating it makes this insert wait for its commit (then it does nothing), and two first stores of
    // different seasons merge one after the other instead of the second replacing the first.
    const empty: StoredMultikillRates = { format: CHAMPION_RATES_FORMAT, seasons: {} };
    await tx.insert(appSettings).values({ key: MULTIKILL_RATES_KEY, value: empty, updatedAt: new Date() }).onConflictDoNothing({ target: appSettings.key });
    const [row] = rowsOf<{ value: unknown }>(await tx.execute(sql`SELECT value FROM app_settings WHERE key = ${MULTIKILL_RATES_KEY} FOR UPDATE`));
    const current = row ? parse<Partial<StoredMultikillRates> | null>(row.value) : null;
    if (clearMarkOf(current) !== mark) return false;
    const seasons = { ...(usable(current)?.seasons ?? {}) };
    seasons[String(rates.season)] = rates;
    // The mark stays as it is: only an erasure changes it.
    const value: StoredMultikillRates = {
      format: CHAMPION_RATES_FORMAT,
      seasons,
      ...(current?.clearedAt !== undefined ? { clearedAt: current.clearedAt } : {}),
      ...(current?.generation !== undefined ? { generation: current.generation } : {}),
    };
    await tx.update(appSettings).set({ value, updatedAt: new Date() }).where(eq(appSettings.key, MULTIKILL_RATES_KEY));
    return true;
  });
  cached = null;
  return stored;
}

/**
 * Works a season out and stores it; an erasure that lands meanwhile makes it start again once (never
 * storing what it removed). `prepared` is games already read, with the clear mark read before them.
 */
async function computeAndStore(db: Db, season: number, rule: CountingRule | undefined, now: () => Date, prepared?: { snap: Snapshot; mark: string }): Promise<StoredChampionRates> {
  for (let attempt = 0; ; attempt++) {
    const first = attempt === 0 ? prepared : undefined;
    // The mark before any game: an erasure that commits after this read leaves another one, and the
    // store refuses whatever the games read were. The second try reads both again.
    const mark = first ? first.mark : await readClearMark(db);
    const rates = await computeSeasonRates(db, season, { rule, now: now(), snap: first?.snap });
    if ((await storeSeasonRates(db, rates, mark)) || attempt >= 1) return rates;
  }
}

/**
 * What the board scores with for a season: the champion rates, or none (and why), the board then
 * holding each game to its role's rate. "not-stored": the desktop's copy holds no usable stored
 * rates for the season, and the device never works them out (docs/2.0/SYNC.md §1).
 */
export type MultikillRatesLoad = { table: ChampionRateTable; stored: StoredChampionRates; computed: boolean } | { table: null; stored: null; reason: "failed" | "not-stored" };

/**
 * The season's champion rates for a page: the stored ones when they are this season's, of this
 * format and K and counted under the board's rule; otherwise worked out once here and stored (one
 * computation per season and rule at a time on this instance). Never throws: a failure answers no
 * table, and the board says it fell back to the role averages; after a failed computation this
 * instance answers so for FAILURE_PAUSE_MS without trying again.
 */
export async function loadMultikillRates(db: Db, season: number, rule: CountingRule, options: { now?: () => Date; /** False: work missing rates out without storing them (a read-only check). */ store?: boolean } = {}): Promise<MultikillRatesLoad> {
  const now = options.now ?? (() => new Date());
  const failed = { table: null, stored: null, reason: "failed" } as const;
  try {
    const row = await storedRow(db, now().getTime());
    const stored = row?.seasons[String(season)];
    if (storedRatesUsable(stored, season, rule)) return { table: championRateTable(stored), stored, computed: false };
    // The copy never computes shared data (docs/2.0/SYNC.md §1): the rates are worked out from the
    // other players of every stored game, which a device holds at most in part; it scores with the
    // rates the server stored, and without them holds each game to its role's rate and says so.
    if (PLATFORM === "desktop") return { table: null, stored: null, reason: "not-stored" };
    if (options.store === false) {
      const rates = await computeSeasonRates(db, season, { rule, now: now() });
      return { table: championRateTable(rates), stored: rates, computed: true };
    }
    const key = loadKey(season, rule);
    const lastFailed = failedAt.get(key);
    if (lastFailed !== undefined && now().getTime() - lastFailed < FAILURE_PAUSE_MS) return failed;
    let pending = inFlight.get(key);
    if (!pending) {
      pending = computeAndStore(db, season, rule, now)
        .then(
          (rates) => {
            failedAt.delete(key);
            return rates;
          },
          (err: unknown) => {
            failedAt.set(key, now().getTime());
            throw err;
          },
        )
        .finally(() => inFlight.delete(key));
      inFlight.set(key, pending);
    }
    const rates = await pending;
    return { table: championRateTable(rates), stored: rates, computed: true };
  } catch {
    return failed;
  }
}

export interface MultikillRatesRefresh {
  /** The seasons worked out again (the current one, a past one stored while it was current, and a past one whose members' matches changed). */
  seasons: number[];
  /** The current season's pool player-games and champion-positions (anonymous counts). */
  poolGames: number | null;
  cells: number | null;
  /** The current season's members with own rows stored, and those rows (each member's leave-one-out: counts only). */
  members: number | null;
  ownRows: number | null;
  /** The current season's stored value, in bytes of JSON. */
  bytes: number | null;
  ms: number;
}

/**
 * The daily refresh (the integrity job): the current season's rates worked out again, and any past
 * season whose stored rates were worked out while it was current, one last time (they are then
 * kept as they are), or whose members' matches have changed since (ownMatchesStale).
 */
export async function refreshMultikillRates(db: Db, options: { now?: () => Date } = {}): Promise<MultikillRatesRefresh> {
  const now = options.now ?? (() => new Date());
  const started = performance.now();
  // The row, and with it the clear mark, before any game is read (storeSeasonRates).
  const raw = await readRow(db);
  const mark = clearMarkOf(raw);
  const [snap, reading] = await Promise.all([snapshot(db), loadCountingReading(db)]);
  // A past season again when it was stored while current, or when its members' matches have changed
  // since (a member linked, or an account added, after it ended: ownMatchesStale), so nobody is left
  // with "No data" on a past season for good.
  const pastAgain = (s: StoredChampionRates) => s.current || ownMatchesStale(s, ownMatchCounts(seasonGames(snap.games, s.season), snap.players.map((p) => p.id)));
  const seasons = [snap.currentSeason, ...Object.values(usable(raw)?.seasons ?? {}).flatMap((s) => (s.season !== snap.currentSeason && pastAgain(s) ? [s.season] : []))];
  let current: StoredChampionRates | null = null;
  for (const season of seasons) {
    // The games read above serve every season (an erasure meanwhile makes computeAndStore read them again).
    const rates = await computeAndStore(db, season, reading.rule, now, { snap, mark });
    if (season === snap.currentSeason) current = rates;
  }
  return {
    seasons,
    poolGames: current?.poolGames ?? null,
    cells: current ? current.rows.filter((r) => r[0] !== "ALL").length : null,
    members: current ? Object.keys(current.own).length : null,
    ownRows: current ? Object.values(current.own).reduce((n, rows) => n + rows.length, 0) : null,
    bytes: current ? JSON.stringify(current).length : null,
    ms: Math.round(performance.now() - started),
  };
}
