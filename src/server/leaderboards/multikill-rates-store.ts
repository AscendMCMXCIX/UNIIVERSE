import { eq, sql } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { appSettings } from "@/server/db/schema";
import { registerLocalCache } from "@/server/observability/cache";
import { getOrCreateTeam } from "@/server/repositories/team";
import { loadCountingReading } from "@/server/accounts/multikill-counting";
import { seasonGames } from "@/domain/leaderboard-records";
import type { CountingRule } from "@/domain/multikill-score";
import { CHAMPION_RATES_FORMAT, buildChampionRates, championRateTable, storedRatesUsable, type ChampionRateTable, type PoolTotals, type StoredChampionRates } from "@/domain/multikill-champion-rates";
import { readLeaderboardSnapshot } from "./service";
import { MULTIKILL_RATES_KEY, type StoredMultikillRates } from "./multikill-rates-row";

export { MULTIKILL_RATES_KEY, clearMultikillRates, type StoredMultikillRates } from "./multikill-rates-row";

/*
  The multikill score's champion rates, stored (domain/multikill-champion-rates; docs/TEAM_LEADERBOARDS.md,
  "The multikill score"): per season, each champion's multikills per game in each position among the
  other players in the members' stored games (allies and opponents; never a member, never a removed or
  erased player), as anonymous counts, in one app_settings row (MULTIKILL_RATES_KEY). No new table, no
  migration, no schedule of its own:

    the daily refresh   the integrity job (the scheduler tick's daily housekeeping) works out the
                        current season's again (refreshMultikillRates), and a past season's one last
                        time once it has ended; past seasons are then kept as they are;
    a page load         reads the stored row (loadMultikillRates; cached here for up to 10 minutes) and
                        never the players' counters, except once for a season with none stored (the
                        first load after a deploy, a new season, or after an erasure cleared them): it
                        works them out, stores them and scores with them, so a score is never shown on
                        another basis; if that fails the board holds each game to its role's rate and
                        says so on the page;
    an erasure          clears every stored season in its own transaction (clearMultikillRates, from
                        the erasure's applyPlan), so no stored rate holds the erased person's games; a
                        computation that began before it is not stored over it (`clearedAt`).

  The statement: one SUM and COUNT per stored position and champion over match_multikills (migration
  0070), the season's games of the members as one text parameter and their accounts' PUUIDs as
  another (only matched, to leave them out), read in sequence as the retired comparison was (its
  cold run on production: 650 ms through the primary key's index, 25–33 ms locally in sequence,
  docs/PERFORMANCE.md). The answer is a few hundred rows of counts; no PUUID, name or match id leaves
  the database, and none is stored.
*/

/** How long an instance keeps the stored row in memory: within PRIVACY.md's 30 minutes for another instance after an erasure. */
const CACHE_MS = 10 * 60_000;

let cached: { at: number; value: StoredMultikillRates | null } | null = null;
const inFlight = new Map<number, Promise<StoredChampionRates>>();

/** Forget the stored rates this instance holds in memory (tests, an erasure: clearCachesAfterErasure). */
export function invalidateMultikillRatesCache() {
  cached = null;
}
registerLocalCache(invalidateMultikillRatesCache);

/** postgres-js returns the rows; PGlite wraps them in { rows }. */
const rowsOf = <T,>(result: unknown): T[] => ((result as { rows?: T[] }).rows ?? (result as T[])) as T[];
const parse = <T,>(v: unknown): T => (typeof v === "string" ? (JSON.parse(v) as T) : (v as T));

/**
 * The pool's groups for these games, leaving the members out: per stored position and champion, the
 * player-games and their multikills, each once at its largest under either reading of Riot's
 * counters. Each list goes in as one text parameter, split in the statement (Riot's match ids and
 * PUUIDs hold no comma); `match_multikills` is read in sequence, the planner's index scans off for
 * this transaction only.
 */
export async function readPoolTotals(db: Db, matchIds: readonly string[], memberPuuids: readonly string[]): Promise<PoolTotals[]> {
  const ids = [...new Set(matchIds)].filter((m) => m && !m.includes(",")).join(",");
  if (!ids) return [];
  const members = [...new Set(memberPuuids)].filter((p) => p && !p.includes(",")).join(",");
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('enable_indexscan', 'off', true), set_config('enable_bitmapscan', 'off', true), set_config('jit', 'off', true)`);
    return tx.execute(sql`
      SELECT position, champion_id, count(*)::int AS games,
        sum(greatest(doubles - triples, 0) + greatest(triples - quadras, 0) + greatest(quadras - pentas, 0) + pentas)::int AS nested,
        sum(doubles + triples + quadras + pentas)::int AS separate
      FROM match_multikills
      WHERE match_id = ANY (string_to_array(${ids}, ',')) AND puuid <> ALL (string_to_array(${members}, ','))
      GROUP BY position, champion_id`);
  });
  return rowsOf<{ position: string | null; champion_id: string | null; games: unknown; nested: unknown; separate: unknown }>(result).map((r) => ({
    position: r.position,
    championId: r.champion_id,
    games: Number(r.games),
    nested: Number(r.nested),
    separate: Number(r.separate),
  }));
}

/** The stored row as it is now (null when none). */
export async function readStoredMultikillRates(db: Db): Promise<StoredMultikillRates | null> {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, MULTIKILL_RATES_KEY));
  const value = row ? parse<StoredMultikillRates | null>(row.value) : null;
  return value && value.format === CHAMPION_RATES_FORMAT && value.seasons && typeof value.seasons === "object" ? value : null;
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

/**
 * Works out one season's rates from the stored games (the members as the boards read them: every
 * member, every account) under the counting rule given, without storing them.
 */
type Snapshot = Pick<Awaited<ReturnType<typeof readLeaderboardSnapshot>>, "games" | "memberPuuids" | "currentSeason">;
async function snapshot(db: Db): Promise<Snapshot> {
  const team = await getOrCreateTeam(db);
  return readLeaderboardSnapshot(db, team.id);
}

export async function computeSeasonRates(db: Db, season: number, options: { rule?: CountingRule; now?: Date; snap?: Snapshot } = {}): Promise<StoredChampionRates> {
  const [snap, reading] = await Promise.all([options.snap ?? snapshot(db), options.rule ? null : loadCountingReading(db)]);
  const rule = options.rule ?? reading!.rule;
  const matchIds = [...new Set(seasonGames(snap.games, season).map((g) => g.matchId))].sort();
  const totals = await readPoolTotals(db, matchIds, snap.memberPuuids);
  return buildChampionRates(totals, { season, rule, now: options.now ?? new Date(), current: season === snap.currentSeason });
}

/**
 * Stores one season's rates beside the others, unless an erasure cleared the stored rates after the
 * computation began (`startedAt`): then nothing is stored and false is returned.
 */
export async function storeSeasonRates(db: Db, rates: StoredChampionRates, startedAt: Date): Promise<boolean> {
  const stored = await db.transaction(async (tx) => {
    const [row] = rowsOf<{ value: unknown }>(await tx.execute(sql`SELECT value FROM app_settings WHERE key = ${MULTIKILL_RATES_KEY} FOR UPDATE`));
    const current = row ? parse<StoredMultikillRates | null>(row.value) : null;
    if (current?.clearedAt && new Date(current.clearedAt).getTime() >= startedAt.getTime()) return false;
    const seasons = current && current.format === CHAMPION_RATES_FORMAT && current.seasons ? { ...current.seasons } : {};
    seasons[String(rates.season)] = rates;
    const value: StoredMultikillRates = { format: CHAMPION_RATES_FORMAT, seasons, ...(current?.clearedAt ? { clearedAt: current.clearedAt } : {}) };
    await tx
      .insert(appSettings)
      .values({ key: MULTIKILL_RATES_KEY, value, updatedAt: new Date() })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
    return true;
  });
  cached = null;
  return stored;
}

/** Works a season out and stores it; an erasure that lands meanwhile makes it start again once (never storing what it removed). */
async function computeAndStore(db: Db, season: number, rule: CountingRule | undefined, now: () => Date, snap?: Snapshot): Promise<StoredChampionRates> {
  for (let attempt = 0; ; attempt++) {
    const startedAt = now();
    // The second try reads the games again: the erasure that cleared the rates may have removed some.
    const rates = await computeSeasonRates(db, season, { rule, now: startedAt, snap: attempt === 0 ? snap : undefined });
    if ((await storeSeasonRates(db, rates, startedAt)) || attempt >= 1) return rates;
  }
}

/** What the board scores with for a season: the champion rates, or none (and why), the board then holding each game to its role's rate. */
export type MultikillRatesLoad = { table: ChampionRateTable; stored: StoredChampionRates; computed: boolean } | { table: null; stored: null; reason: "failed" };

/**
 * The season's champion rates for a page: the stored ones when they are this season's, of this
 * format and K and counted under the board's rule; otherwise worked out once here and stored (one
 * computation per season at a time on this instance). Never throws: a failure answers no table, and
 * the board says it fell back to the role averages.
 */
export async function loadMultikillRates(db: Db, season: number, rule: CountingRule, options: { now?: () => Date; /** False: work missing rates out without storing them (a read-only check). */ store?: boolean } = {}): Promise<MultikillRatesLoad> {
  const now = options.now ?? (() => new Date());
  try {
    const row = await storedRow(db, now().getTime());
    const stored = row?.seasons[String(season)];
    if (storedRatesUsable(stored, season, rule)) return { table: championRateTable(stored), stored, computed: false };
    if (options.store === false) {
      const rates = await computeSeasonRates(db, season, { rule, now: now() });
      return { table: championRateTable(rates), stored: rates, computed: true };
    }
    let pending = inFlight.get(season);
    if (!pending) {
      pending = computeAndStore(db, season, rule, now).finally(() => inFlight.delete(season));
      inFlight.set(season, pending);
    }
    const rates = await pending;
    return { table: championRateTable(rates), stored: rates, computed: true };
  } catch {
    return { table: null, stored: null, reason: "failed" };
  }
}

export interface MultikillRatesRefresh {
  /** The seasons worked out again (the current one, and a past one stored while it was current). */
  seasons: number[];
  /** The current season's pool player-games and champion-positions (anonymous counts). */
  poolGames: number | null;
  cells: number | null;
  ms: number;
}

/**
 * The daily refresh (the integrity job): the current season's rates worked out again, and any past
 * season whose stored rates were worked out while it was current, one last time (they are then
 * kept as they are).
 */
export async function refreshMultikillRates(db: Db, options: { now?: () => Date } = {}): Promise<MultikillRatesRefresh> {
  const now = options.now ?? (() => new Date());
  const started = performance.now();
  const [snap, reading, row] = await Promise.all([snapshot(db), loadCountingReading(db), readStoredMultikillRates(db)]);
  const seasons = [snap.currentSeason, ...Object.values(row?.seasons ?? {}).flatMap((s) => (s.current && s.season !== snap.currentSeason ? [s.season] : []))];
  let current: StoredChampionRates | null = null;
  for (const season of seasons) {
    // The games read above serve every season (an erasure meanwhile makes computeAndStore read them again).
    const rates = await computeAndStore(db, season, reading.rule, now, snap);
    if (season === snap.currentSeason) current = rates;
  }
  return { seasons, poolGames: current?.poolGames ?? null, cells: current ? current.rows.filter((r) => r[0] !== "ALL").length : null, ms: Math.round(performance.now() - started) };
}
