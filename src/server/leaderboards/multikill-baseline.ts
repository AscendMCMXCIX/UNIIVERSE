import { unstable_cache, revalidateTag } from "next/cache";
import { createHash, randomUUID } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { getDbHandle } from "@/server/db/client";
import { registerLocalCache } from "@/server/observability/cache";
import { seasonGames } from "@/domain/leaderboard-records";
import { buildMultikillBaseline, type BaselineRow, type MultikillBaseline } from "@/domain/multikill-score";
import { loadCountingReading } from "@/server/accounts/multikill-counting";
import type { LeaderboardData } from "./service";

/*
  The multikill score's comparison (domain/multikill-score, docs/TEAM_LEADERBOARDS.md "The multikill
  score"): every other player in the members' stored games of the season (allies and opponents; never
  a team member, never a removed player), as aggregates only. One statement over the season's stored
  games, the very games the season records count (seasonGames), answered as about one row per
  position and champion (each a short array: position, champion, games, and the multikills under
  both readings of Riot's counters). How Riot counts is read once for every page that shows
  multikills (server/accounts/multikill-counting), so the board and the profiles agree. No PUUID,
  name or game leaves the database; nothing about any one player is kept.

  Cost: the statement reads `match_multikills`, the players' counters the database copies from each
  stored record (migration 0070), about 150 bytes a player, instead of opening every record's
  players from TOAST storage, which took about 3 s on production's disk for a season of ~2,800
  records (26 Nov 2026; docs/PERFORMANCE.md, 27 Nov 2026: 14 ms warm and 25–33 ms cold locally for
  22,000 players, against 182–520 ms). The answer is a few KB. A comparison of thousands of games
  moves little with a few more, so it is cached per team and season for up to 30 minutes, the most
  PRIVACY.md lets another instance keep what an erasure removed, and recomputed after 10 minutes
  when the team's stored history has changed (the games cache's fingerprint).

  Shared by every instance (1 Dec 2026): on production the statement's rows also go through Next's
  data cache for the same 30 minutes, keyed by a digest of the exact games and members (no match id
  or PUUID in the key) and tagged MULTIKILL_CACHE_TAG, which an erasure drops at once
  (forgetMultikillBaseline, server/privacy/after-erasure.ts). The probe of 1 Dec 2026 showed why: the
  statement's first run on a connection took 665 ms on average on the server over 56 runs (slowest
  2.8 s) with every page already in Postgres's cache and none read from disk, against 39 ms when run
  again, so the time is neither the storage nor the trip; and on a quiet site nearly every visit
  lands on a fresh instance, whose own cache is empty. Now one computation serves every instance.
  Only the production database is cached so: the in-memory demo and the tests compute each time.
*/

/** The shared entries' tag: an erasure drops every one (forgetMultikillBaseline). */
export const MULTIKILL_CACHE_TAG = "multikill-baseline";
/**
 * Bumped whenever the statement's rows change shape OR meaning (what baselineStatement counts), so an entry of an earlier
 * kind is never read: data-cache entries outlive a deploy, and Next's own key does not change with the statement's text.
 */
const BASELINE_FORMAT = 1;

/** A shared entry: the rows and when they were computed, so no entry is used past MAX_AGE_MS, whatever the data cache keeps. */
interface SharedRows {
  at: number;
  rows: BaselineRow[];
  /** Which call computed it (a random token): a call that gets back its own token ran the statement. */
  by: string;
}

const MAX_AGE_MS = 30 * 60_000;
const REFRESH_AFTER_MS = 10 * 60_000;

interface Cached {
  key: string;
  at: number;
  baseline: MultikillBaseline;
}
const cache = new Map<string, Cached>();

/** Forget cached comparisons (tests, or after a change the fingerprint cannot see). */
export function invalidateMultikillBaselineCache() {
  cache.clear();
}
registerLocalCache(invalidateMultikillBaselineCache);

/** postgres-js returns the rows; PGlite wraps them in { rows }. */
const rowsOf = <T,>(result: unknown): T[] => ((result as { rows?: T[] }).rows ?? (result as T[])) as T[];
const parse = <T,>(v: unknown): T => (typeof v === "string" ? (JSON.parse(v) as T) : (v as T));

type Row = [string | null, string | null, number, number, number, number, number, number, number, number, number];

/**
 * The two parts of one computation of the comparison, in ms, for the perf probe: the counting rule's
 * reading (its own cache, shared with the profiles) and the comparison's statement. Filled only when
 * the comparison is computed, not when its cache answers.
 */
export interface BaselineTiming {
  countingMs?: number;
  statementMs?: number;
  /** Where the statement's rows came from when computed: the statement itself, or the data cache every instance shares. */
  source?: "statement" | "shared cache";
}

/** Whether the rows go through Next's data cache: inside the Next server, on the production database only (lane-evidence.ts's rule). */
async function sharedCacheFor(db: Db): Promise<boolean> {
  if (!process.env.NEXT_RUNTIME) return false;
  try {
    const handle = await getDbHandle();
    return handle.db === db && handle.mode === "postgres";
  } catch {
    return false;
  }
}

/**
 * The shared entry's key: the team, the season, the rows' format, and a digest of the exact games and members the statement
 * reads (so a game added, a game's record arriving, or a member who joins or leaves, is a new entry: the caller passes each
 * game as its match id and whether its record is stored). No match id or PUUID is in the key itself.
 */
export function baselineCacheKey(teamId: string, season: number, matchIds: readonly string[], memberPuuids: readonly string[]): string[] {
  const digest = createHash("sha256").update([...matchIds].sort().join(",")).update("|").update([...new Set(memberPuuids)].sort().join(",")).digest("hex").slice(0, 32);
  return ["multikill-baseline", String(BASELINE_FORMAT), teamId, String(season), digest];
}

/**
 * Drops every shared comparison (an erasure: the erased person's multikills must leave the figures now). Only inside a request
 * of the Next server; elsewhere there is no data cache to drop.
 */
export function forgetMultikillBaseline(): void {
  try {
    revalidateTag(MULTIKILL_CACHE_TAG, { expire: 0 });
  } catch {
    // Outside a request of the Next server: nothing cached here.
  }
}

const msSince = (start: number) => Math.round((performance.now() - start) * 10) / 10;

/**
 * The comparison for one season of the team's games: the other players in the same stored records,
 * read with the counting rule those records show. `data` is the team's load (its season games and
 * the members' accounts); `now` for tests; `timing`, for the perf probe, receives the two parts'
 * times when the comparison is computed.
 */
export async function loadMultikillBaseline(db: Db, teamId: string, data: Pick<LeaderboardData, "games" | "memberPuuids" | "historyKey">, season: number, now = Date.now(), timing?: BaselineTiming): Promise<MultikillBaseline> {
  const matchIds = [...new Set(seasonGames(data.games, season).map((g) => g.matchId))].sort();
  const key = `${data.historyKey ?? ""}|${matchIds.length}`;
  const id = `${teamId}|${season}`;
  const hit = cache.get(id);
  if (hit && now - hit.at < MAX_AGE_MS && (hit.key === key || now - hit.at < REFRESH_AFTER_MS)) return hit.baseline;
  const counting = performance.now();
  const reading = await loadCountingReading(db);
  if (timing) timing.countingMs = msSince(counting);
  const statement = performance.now();
  const members = data.memberPuuids ?? [];
  let rows: BaselineRow[] = [];
  // When the rows were computed: the instance's own cache counts its 30 minutes from there, so a shared entry is never kept
  // here past MAX_AGE_MS from its computation either.
  let at = now;
  let source: BaselineTiming["source"] = "statement";
  if (matchIds.length && (await sharedCacheFor(db))) {
    // Each game as its id and whether its record is stored: a record arriving is a new entry (its players then count).
    const recorded = [...new Set(seasonGames(data.games, season).map((g) => `${g.matchId}:${g.kills === null ? 0 : 1}`))];
    const token = randomUUID();
    const entry = await unstable_cache(async (): Promise<SharedRows> => ({ at: now, rows: await readBaseline(db, matchIds, members), by: token }), baselineCacheKey(teamId, season, recorded, members), {
      revalidate: MAX_AGE_MS / 1000,
      tags: [MULTIKILL_CACHE_TAG],
    })();
    if (now - entry.at > MAX_AGE_MS) {
      // Older than PRIVACY.md lets a cache keep what an erasure removed (the data cache can serve a stale entry while it
      // refreshes, and a tag drop that failed outside a request would leave one): read the statement now instead.
      rows = await readBaseline(db, matchIds, members);
    } else {
      rows = entry.rows;
      at = entry.at;
      if (entry.by !== token) source = "shared cache";
    }
  } else if (matchIds.length) {
    rows = await readBaseline(db, matchIds, members);
  }
  if (timing) {
    timing.statementMs = msSince(statement);
    if (matchIds.length) timing.source = source;
  }
  const baseline = buildMultikillBaseline(rows, reading.evidence);
  cache.set(id, { key, at, baseline });
  return baseline;
}

/**
 * The comparison's one statement for these games and members (the probe also explains it). Each
 * list goes in as one text parameter, split in the statement, so Postgres plans for the real number
 * of games (a JSON array always reads as 100 to the planner, which on a larger table turns the read
 * into one index probe per game: 1,496 random page reads against 3,525 sequential at four times
 * production's size, docs/PERFORMANCE.md 27 Nov 2026). Riot's match ids and PUUIDs hold no comma; a
 * value that did could be no stored game or player, so leaving it out changes nothing.
 */
function baselineStatement(matchIds: readonly string[], memberPuuids: readonly string[]): SQL {
  const ids = [...new Set(matchIds)].filter((m) => m && !m.includes(",")).join(",");
  const members = [...new Set(memberPuuids)].filter((p) => p && !p.includes(",")).join(",");
  return sql`
    SELECT coalesce(json_agg(json_build_array(position, champion_id, games, n2, n3, n4, n5, s2, s3, s4, s5)), '[]') AS rows FROM (
      SELECT position, champion_id, count(*)::int AS games,
        sum(greatest(doubles - triples, 0))::int AS n2, sum(greatest(triples - quadras, 0))::int AS n3,
        sum(greatest(quadras - pentas, 0))::int AS n4, sum(pentas)::int AS n5,
        sum(doubles)::int AS s2, sum(triples)::int AS s3, sum(quadras)::int AS s4, sum(pentas)::int AS s5
      FROM match_multikills
      WHERE match_id = ANY (string_to_array(${ids}, ',')) AND puuid <> ALL (string_to_array(${members}, ','))
      GROUP BY position, champion_id) groups`;
}

/**
 * Runs the comparison's statement with the planner told to read `match_multikills` in sequence
 * (30 Nov 2026). On production the planner chose the primary key's index for the season's thousands
 * of games (the table's counters since 27 Nov: 1.29 million rows fetched through its index against 3
 * sequential scans), so a first run after the database had been idle fetched its ~1,200 heap pages
 * one 8 KB read at a time from Supabase's disk: 650.6 ms cold against 41 ms warm in the probe of
 * 30 Nov (Data jobs 46504668573; the counting rule took 37.5 ms of the rest). A sequential scan reads
 * the same pages ahead in large reads: 25–33 ms cold locally for the same amount of data
 * (docs/PERFORMANCE.md, "On production"). `set_config(…, true)` is `SET LOCAL`: it ends with the
 * transaction, so the pooled connection is left as it was. The answer is the same statement's.
 */
async function inSequence<T>(db: Db, run: (tx: Pick<Db, "execute">) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('enable_indexscan', 'off', true), set_config('enable_bitmapscan', 'off', true)`);
    return run(tx);
  });
}

/** The comparison's rows for these games, leaving the members out (exported for the equivalence test). */
export async function readBaseline(db: Db, matchIds: readonly string[], memberPuuids: readonly string[]): Promise<BaselineRow[]> {
  const result = await inSequence(db, (tx) => tx.execute(baselineStatement(matchIds, memberPuuids)));
  const [answer] = rowsOf<{ rows: unknown }>(result);
  const rows: BaselineRow[] = parse<Row[]>(answer?.rows ?? []).map(([position, championId, games, n2, n3, n4, n5, s2, s3, s4, s5]) => ({
    position,
    championId,
    games: Number(games),
    nested: { double: Number(n2), triple: Number(n3), quadra: Number(n4), penta: Number(n5) },
    separate: { double: Number(s2), triple: Number(s3), quadra: Number(s4), penta: Number(s5) },
  }));
  return rows;
}

/** What Postgres did for one computation of the comparison (the production probe's counts; no value of any row). */
export interface BaselinePlan {
  /** Postgres's own execution time, ms. */
  executionMs: number;
  /** Pages found in Postgres's cache, read from disk (or the OS cache), and written to or read from temporary files. */
  hit: number;
  read: number;
  temp: number;
  /** The tables the plan reads, by name (the comparison reads match_multikills only). */
  relations: string[];
  /** How the plan reads each table: its scan node and the table, e.g. "Seq Scan on match_multikills" (no index name, no value). */
  scans: string[];
}

/**
 * The season's comparison statement run under EXPLAIN (ANALYZE, BUFFERS): how many pages it read and
 * from where, and which tables, so the probe shows on production that the comparison reads the
 * players' counters and never the records (docs/PERFORMANCE.md, 27 Nov 2026). The plan's filter text
 * names match ids; only numbers and table names are taken from it.
 */
export async function explainMultikillBaseline(db: Db, data: Pick<LeaderboardData, "games" | "memberPuuids">, season: number): Promise<BaselinePlan> {
  const matchIds = [...new Set(seasonGames(data.games, season).map((g) => g.matchId))];
  const result = await inSequence(db, (tx) => tx.execute(sql`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${baselineStatement(matchIds, data.memberPuuids ?? [])}`));
  const [row] = rowsOf<Record<string, unknown>>(result);
  const value = parse<unknown>(row ? Object.values(row)[0] : null);
  const top = (Array.isArray(value) ? value[0] : value) as { Plan?: PlanNode; "Execution Time"?: number } | undefined;
  const relations = new Set<string>();
  const scans = new Set<string>();
  const walk = (node: PlanNode | undefined) => {
    if (!node) return;
    if (typeof node["Relation Name"] === "string") {
      relations.add(node["Relation Name"]);
      if (typeof node["Node Type"] === "string") scans.add(`${node["Node Type"]} on ${node["Relation Name"]}`);
    }
    for (const child of node.Plans ?? []) walk(child);
  };
  walk(top?.Plan);
  const n = (k: keyof PlanNode) => Number(top?.Plan?.[k] ?? 0) || 0;
  return { executionMs: Math.round((top?.["Execution Time"] ?? 0) * 10) / 10, hit: n("Shared Hit Blocks"), read: n("Shared Read Blocks"), temp: n("Temp Read Blocks") + n("Temp Written Blocks"), relations: [...relations].sort(), scans: [...scans].sort() };
}

/** Postgres's own statistics of the comparison's statement (pg_stat_statements): runs, server time and pages read from disk. */
export interface BaselineStatementStats {
  calls: number;
  meanMs: number;
  /** The slowest run's server time: a cold run's, where the table was read from disk. */
  maxMs: number;
  /** Pages read from disk (or the OS cache) in all runs, and found in Postgres's cache. */
  read: number;
  hit: number;
}

/**
 * The comparison statement's server-side figures since the statistics were last reset (30 Nov 2026): the probe measures a cold
 * run from the app (the statement's first run took 650–990 ms there), and these say how much of it was the server's own work
 * (the slowest run's time, pages read from disk) and how much the trip between the app and the database. Numbers only: the
 * statement's text holds no value (its two lists are parameters). Null where pg_stat_statements is not installed (tests, PGlite).
 */
export async function multikillStatementStats(db: Db): Promise<BaselineStatementStats | null> {
  for (const view of ["extensions.pg_stat_statements", "public.pg_stat_statements"]) {
    try {
      const [r] = rowsOf<{ calls: unknown; mean_ms: unknown; max_ms: unknown; blks_read: unknown; blks_hit: unknown }>(
        await db.execute(
          sql.raw(`SELECT sum(calls) AS calls, round((sum(total_exec_time) / nullif(sum(calls), 0))::numeric, 1) AS mean_ms, round(max(max_exec_time)::numeric, 1) AS max_ms,
            sum(shared_blks_read) AS blks_read, sum(shared_blks_hit) AS blks_hit
            FROM ${view} WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
              AND query ILIKE '%FROM match_multikills%' AND query ILIKE '%json_agg(json_build_array(position, champion_id%' AND query NOT ILIKE '%EXPLAIN%'`),
        ),
      );
      if (!r || r.calls === null || r.calls === undefined) return { calls: 0, meanMs: 0, maxMs: 0, read: 0, hit: 0 };
      return { calls: Number(r.calls) || 0, meanMs: Number(r.mean_ms) || 0, maxMs: Number(r.max_ms) || 0, read: Number(r.blks_read) || 0, hit: Number(r.blks_hit) || 0 };
    } catch {
      // Not in this schema (or not installed): the next, else none.
    }
  }
  return null;
}

interface PlanNode {
  "Node Type"?: string;
  "Relation Name"?: string;
  "Shared Hit Blocks"?: number;
  "Shared Read Blocks"?: number;
  "Temp Read Blocks"?: number;
  "Temp Written Blocks"?: number;
  Plans?: PlanNode[];
}
