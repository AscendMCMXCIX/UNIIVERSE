import { sql } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { getOrCreateTeam } from "@/server/repositories/team";
import { loadCountingReading } from "@/server/accounts/multikill-counting";
import { buildMultikillBoard, multikillCountsOf, seasonGames } from "@/domain/leaderboard-records";
import { shownScore, type CountingRule } from "@/domain/multikill-score";
import { baselineOf, type Baseline } from "@/domain/multikill-performance";
import { buildChampionRates, championRateTable, type PoolTotals } from "@/domain/multikill-champion-rates";
import { cellPredictions, fitRates, methodAuditSummary, performanceOrder, subtractTotals, type FactorGroup, type MethodAuditMember, type MethodAuditSummary, type PoolCell } from "@/domain/multikill-method-audit";
import { loadMultikillRates } from "./multikill-rates-store";
import { activePlayerIds, recordsSeason } from "./recent-view";
import { readLeaderboardSnapshot } from "./service";

/*
  The multikill Performance method's audit (domain/multikill-method-audit; Data jobs
  `multikill-method`, by hand, never scheduled; the owner's request of 10 Dec 2026). The board's own
  members, games, counting rule and stored champion rates, read exactly as the page reads them, and
  four read-only statements over the members' accounts and the players' counters (match_multikills,
  migration 0070):

    checks      duplicates and missing data: the members' raw account rows for their season
                matches against distinct (player, match) pairs, pool rows with no PUUID, pool rows in
                a match with no member row (the member's counters missing), pool rows in a match
                whose record holds no member PUUID at all (a member could then sit in their own
                pool), and season matches with no counters at all;
    cells       the pool by stored position, champion and half (hashtext of the match id), with
                games, multikills under both readings, their squares and y·ln y;
    factors     the pool by queue, length band and half, with each row's K 25 prediction (fitted on
                its own half, the other half and the whole pool) summed: the predictions go in as
                parallel text arrays keyed by position, champion and half;
    leave out   for each member, the pool's totals over the matches that member played, by position
                and champion (the champions that member played only): the baseline rebuilt without
                them.

  The pool is the board's: the other players in every member's season games, every member account
  left out by its PUUID, never a removed player. No statement returns a PUUID or a match id; members
  go in and come back as their index in the audit's own list. Nothing is written.
*/

/** postgres-js returns the rows; PGlite wraps them in { rows }. */
const rowsOf = <T,>(result: unknown): T[] => ((result as { rows?: T[] }).rows ?? (result as T[])) as T[];
const list = (xs: readonly string[]) => [...new Set(xs)].filter((x) => x && !x.includes(",")).join(",");
const BAND = sql.raw("CASE WHEN duration_s < 1200 THEN 0 WHEN duration_s < 1500 THEN 1 WHEN duration_s < 1800 THEN 2 WHEN duration_s < 2100 THEN 3 ELSE 4 END");
const NESTED = sql.raw("(greatest(doubles - triples, 0) + greatest(triples - quadras, 0) + greatest(quadras - pentas, 0) + pentas)");
const SEPARATE = sql.raw("(doubles + triples + quadras + pentas)");

async function readOnly<T>(db: Db, run: (tx: Db) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL jit = off`);
    return run(tx as unknown as Db);
  });
}

/** Duplicates and missing data: counts only. */
export async function readMethodChecks(db: Db, matchIds: readonly string[], memberPuuids: readonly string[], playerIds: readonly string[]) {
  const ids = list(matchIds);
  const members = list(memberPuuids);
  const players = list(playerIds);
  if (!ids) return { rawAccountRows: 0, playerMatchPairs: 0, emptyPuuidRows: 0, poolRowsWithoutMemberRow: 0, poolRowsWhereRecordHasNoMember: 0, matchesWithoutCounters: 0 };
  const result = await readOnly(db, (tx) =>
    tx.execute(sql`
      WITH m AS (SELECT unnest(string_to_array(${ids}, ',')) AS match_id),
      own AS (
        SELECT ra.player_id, am.match_id FROM account_matches am JOIN riot_accounts ra ON ra.id = am.account_id
        WHERE ra.owner_type = 'player' AND ra.player_id::text = ANY (string_to_array(${players}, ',')) AND am.match_id IN (SELECT match_id FROM m)
      ),
      rows AS (
        SELECT puuid, puuid = ANY (string_to_array(${members}, ',')) AS member,
          bool_or(puuid = ANY (string_to_array(${members}, ','))) OVER (PARTITION BY match_id) AS has_member
        FROM match_multikills WHERE match_id IN (SELECT match_id FROM m)
      )
      SELECT
        (SELECT count(*) FROM own)::int AS raw,
        (SELECT count(DISTINCT (player_id, match_id)) FROM own)::int AS pairs,
        (SELECT count(*) FROM rows WHERE NOT member AND puuid = '')::int AS empty,
        (SELECT count(*) FROM rows WHERE NOT member AND NOT has_member)::int AS without_member,
        (SELECT count(*) FROM match_multikills mm WHERE NOT (mm.puuid = ANY (string_to_array(${members}, ','))) AND mm.match_id IN (
          -- Each record read once: the season's matches whose players hold no member PUUID.
          SELECT md.match_id FROM match_details md WHERE md.match_id IN (SELECT match_id FROM m)
            AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(md.participants) = 'array' THEN md.participants ELSE '[]'::jsonb END) e
              WHERE e->>'puuid' = ANY (string_to_array(${members}, ',')))))::int AS record_without_member,
        (SELECT count(*) FROM m WHERE NOT EXISTS (SELECT 1 FROM match_multikills mm WHERE mm.match_id = m.match_id))::int AS no_counters`),
  );
  const [r] = rowsOf<Record<string, unknown>>(result);
  return {
    rawAccountRows: Number(r?.raw ?? 0),
    playerMatchPairs: Number(r?.pairs ?? 0),
    emptyPuuidRows: Number(r?.empty ?? 0),
    // A member's own row can be missing (their counters were not in the record): their match's other rows count here, harmlessly.
    poolRowsWithoutMemberRow: Number(r?.without_member ?? 0),
    // The record itself holds no member PUUID: a member there under an unlinked PUUID would sit in their own pool (should be 0).
    poolRowsWhereRecordHasNoMember: Number(r?.record_without_member ?? 0),
    matchesWithoutCounters: Number(r?.no_counters ?? 0),
  };
}

/** The pool's cells (position, champion, half), under both readings of the counters. */
export async function readPoolCells(db: Db, matchIds: readonly string[], memberPuuids: readonly string[]): Promise<Record<CountingRule, PoolCell[]>> {
  const ids = list(matchIds);
  if (!ids) return { nested: [], separate: [] };
  const members = list(memberPuuids);
  const result = await readOnly(db, (tx) =>
    tx.execute(sql`
      SELECT position, champion_id, half, count(*)::int AS games,
        sum(n)::int AS n, sum(n * n)::bigint AS nn, sum(CASE WHEN n > 0 THEN n * ln(n) ELSE 0 END)::float8 AS nl,
        sum(s)::int AS s, sum(s * s)::bigint AS ss, sum(CASE WHEN s > 0 THEN s * ln(s) ELSE 0 END)::float8 AS sl
      FROM (
        SELECT nullif(position, '') AS position, champion_id, hashtext(match_id) & 1 AS half, ${NESTED} AS n, ${SEPARATE} AS s
        FROM match_multikills
        WHERE match_id = ANY (string_to_array(${ids}, ',')) AND puuid <> ALL (string_to_array(${members}, ','))
      ) p
      GROUP BY position, champion_id, half`),
  );
  const rows = rowsOf<Record<string, unknown>>(result);
  const of = (made: string, sq: string, yl: string): PoolCell[] =>
    rows.map((r) => ({
      position: (r.position as string | null) ?? null,
      championId: (r.champion_id as string | null) ?? null,
      half: (Number(r.half) & 1) as 0 | 1,
      games: Number(r.games),
      made: Number(r[made]),
      squares: Number(r[sq]),
      ylny: Number(r[yl]),
    }));
  return { nested: of("n", "nn", "nl"), separate: of("s", "ss", "sl") };
}

/** The pool by queue, length band and half with the K 25 predictions summed (the predictions keyed by position, champion and half). */
export async function readFactorGroups(db: Db, matchIds: readonly string[], memberPuuids: readonly string[], rule: CountingRule, cells: readonly PoolCell[]): Promise<FactorGroup[]> {
  const ids = list(matchIds);
  const predictions = cellPredictions(cells);
  if (!ids || !predictions.length) return [];
  const members = list(memberPuuids);
  const keys = predictions.map((p) => `${p.position ?? ""}|${p.championId}|${p.half}`.replaceAll(",", ";")).join(",");
  const num = (pick: (p: (typeof predictions)[number]) => number) => predictions.map((p) => pick(p).toFixed(6)).join(",");
  const made = rule === "nested" ? NESTED : SEPARATE;
  const result = await readOnly(db, (tx) =>
    tx.execute(sql`
      WITH mu AS (
        SELECT unnest(string_to_array(${keys}, ',')) AS k, unnest(string_to_array(${num((p) => p.muIn)}, ','))::float8 AS mu_in,
          unnest(string_to_array(${num((p) => p.muOut)}, ','))::float8 AS mu_out, unnest(string_to_array(${num((p) => p.muFull)}, ','))::float8 AS mu_full
      )
      SELECT queue_id, band, half, count(*)::int AS games, sum(y)::int AS made,
        sum(mu.mu_in)::float8 AS e_in, sum(mu.mu_out)::float8 AS e_out, sum(mu.mu_full)::float8 AS e_full
      FROM (
        SELECT queue_id, ${BAND} AS band, hashtext(match_id) & 1 AS half, ${made} AS y,
          replace(coalesce(position, ''), ',', ';') || '|' || replace(champion_id, ',', ';') || '|' || (hashtext(match_id) & 1) AS k
        FROM match_multikills
        WHERE match_id = ANY (string_to_array(${ids}, ',')) AND puuid <> ALL (string_to_array(${members}, ',')) AND champion_id IS NOT NULL
      ) p JOIN mu USING (k)
      GROUP BY queue_id, band, half`),
  );
  return rowsOf<Record<string, unknown>>(result).map((r) => ({
    queueId: r.queue_id === null ? null : Number(r.queue_id),
    band: r.band === null ? null : Number(r.band),
    half: (Number(r.half) & 1) as 0 | 1,
    games: Number(r.games),
    made: Number(r.made),
    expectedIn: Number(r.e_in),
    expectedOut: Number(r.e_out),
    expectedFull: Number(r.e_full),
  }));
}

/**
 * For each member (by index), the pool's totals over the matches that member played, by position and
 * champion, for the champions that member played: what leave-one-out takes away. The member-match
 * and member-champion pairs go in as parallel text arrays.
 */
export async function readLeaveOneOutTotals(db: Db, memberPuuids: readonly string[], members: ReadonlyArray<{ matchIds: readonly string[]; championIds: readonly string[] }>): Promise<PoolTotals[][]> {
  const out: PoolTotals[][] = members.map(() => []);
  const pairs = members.flatMap((m, i) => [...new Set(m.matchIds)].filter((x) => x && !x.includes(",")).map((x) => [String(i), x] as const));
  const champs = members.flatMap((m, i) => [...new Set(m.championIds)].filter((x) => x && !x.includes(",")).map((x) => [String(i), x] as const));
  if (!pairs.length || !champs.length) return out;
  const puuids = list(memberPuuids);
  const result = await readOnly(db, (tx) =>
    tx.execute(sql`
      WITH pm AS (SELECT unnest(string_to_array(${pairs.map((p) => p[0]).join(",")}, ','))::int AS idx, unnest(string_to_array(${pairs.map((p) => p[1]).join(",")}, ',')) AS match_id),
      pc AS (SELECT unnest(string_to_array(${champs.map((p) => p[0]).join(",")}, ','))::int AS idx, unnest(string_to_array(${champs.map((p) => p[1]).join(",")}, ',')) AS champion_id)
      SELECT pm.idx, mm.position, mm.champion_id, count(*)::int AS games, sum(${NESTED})::int AS nested, sum(${SEPARATE})::int AS separate
      FROM pm JOIN match_multikills mm ON mm.match_id = pm.match_id
      JOIN pc ON pc.idx = pm.idx AND pc.champion_id = mm.champion_id
      WHERE mm.puuid <> ALL (string_to_array(${puuids}, ','))
      GROUP BY pm.idx, mm.position, mm.champion_id`),
  );
  for (const r of rowsOf<Record<string, unknown>>(result)) {
    out[Number(r.idx)]?.push({ position: (r.position as string | null) ?? null, championId: (r.champion_id as string | null) ?? null, games: Number(r.games), nested: Number(r.nested), separate: Number(r.separate) });
  }
  return out;
}

export interface MethodAuditRun {
  summary: MethodAuditSummary;
  /** Internal (tests): the members' ids in label order, never printed. */
  labelledIds: string[];
}

/** The whole audit: the board as the page builds it, the four statements, and the anonymous summary. */
export async function runMultikillMethodAudit(db: Db, options: { now?: Date } = {}): Promise<MethodAuditRun> {
  const started = performance.now();
  const team = await getOrCreateTeam(db);
  const snap = await readLeaderboardSnapshot(db, team.id);
  const now = options.now ?? new Date();
  const season = recordsSeason(snap, {});
  const games = seasonGames(snap.games, season);
  const matchIds = [...new Set(games.map((g) => g.matchId))].sort();
  const reading = await loadCountingReading(db);
  const rule = reading.rule;
  const names = new Map(snap.players.map((p) => [p.id, p.name]));
  const nameOf = (id: string) => names.get(id) ?? "";
  const visible = new Set(activePlayerIds(snap, now));
  const rates = await loadMultikillRates(db, season, rule, { store: false });
  const board = rates.table ? baselineOf(rates.table) : null;
  // The retired score, as the board built it until 10 Dec 2026.
  const old = buildMultikillBoard({ games: snap.games, playerIds: snap.players.map((p) => p.id), visible: [...visible], season, counting: reading, rates: rates.table?.rate ?? null, nameOf });
  const oldById = new Map(old.rows.map((r) => [r.playerId, r]));

  const boardGames = games.filter((g) => visible.has(g.playerId));
  const byPlayer = new Map<string, typeof boardGames>();
  for (const g of boardGames) byPlayer.set(g.playerId, [...(byPlayer.get(g.playerId) ?? []), g]);
  const ids = [...byPlayer.keys()].sort();

  let databaseMs = 0;
  const timed = async <T,>(f: () => Promise<T>): Promise<T> => {
    const t = performance.now();
    try {
      return await f();
    } finally {
      databaseMs += performance.now() - t;
    }
  };
  const checks = await timed(() => readMethodChecks(db, matchIds, snap.memberPuuids, snap.players.map((p) => p.id)));
  const cellsBoth = await timed(() => readPoolCells(db, matchIds, snap.memberPuuids));
  const cells = cellsBoth[rule];
  const factorGroups = await timed(() => readFactorGroups(db, matchIds, snap.memberPuuids, rule, cells));
  const looTotals = await timed(() => readLeaveOneOutTotals(db, snap.memberPuuids, ids.map((id) => ({ matchIds: byPlayer.get(id)!.map((g) => g.matchId), championIds: byPlayer.get(id)!.map((g) => g.championId ?? "") }))));

  // The full pool's totals per position and champion (the board's statement's answer, as read now).
  const totals = new Map<string, PoolTotals>();
  cellsBoth.nested.forEach((c, i) => {
    const k = `${c.position ?? ""}|${c.championId ?? ""}`;
    const t = totals.get(k) ?? { position: c.position, championId: c.championId, games: 0, nested: 0, separate: 0 };
    t.games += c.games;
    t.nested += c.made;
    t.separate += cellsBoth.separate[i]!.made;
    totals.set(k, t);
  });
  const full = [...totals.values()];
  const tableOf = (t: readonly PoolTotals[]): Baseline => baselineOf(championRateTable(buildChampionRates(t, { season, rule, now, current: true })));
  const fresh = full.length ? tableOf(full) : null;
  const variance = fitRates(cells, 25);

  const members: MethodAuditMember[] = ids.map((id, i) => ({
    id,
    games: byPlayer.get(id)!.map((g) => ({ matchId: g.matchId, role: g.role, championId: g.championId, queueId: g.queueId, durationS: g.durationS, counts: multikillCountsOf(g) })),
    oldScore: oldById.get(id)?.score != null ? shownScore(oldById.get(id)!.score!) : null,
    oldRanked: oldById.get(id)?.status === "ranked",
    leaveOneOut: full.length ? tableOf(subtractTotals(full, looTotals[i] ?? [])) : null,
  }));

  // A. Data availability and duplicates, over the board's games.
  const pairKeys = boardGames.map((g) => `${g.playerId}|${g.matchId}`);
  const playersPerMatch = new Map<string, Set<string>>();
  for (const g of boardGames) playersPerMatch.set(g.matchId, (playersPerMatch.get(g.matchId) ?? new Set()).add(g.playerId));
  const availability = {
    seasonGames: boardGames.length,
    allMembersSeasonGames: games.length,
    withCounters: boardGames.filter((g) => multikillCountsOf(g)).length,
    withoutCounters: boardGames.filter((g) => !multikillCountsOf(g)).length,
    noPosition: boardGames.filter((g) => g.role === null).length,
    matchesWithTwoOrMoreMembers: [...playersPerMatch.values()].filter((s) => s.size >= 2).length,
    duplicatePlayerMatchOnBoard: pairKeys.length - new Set(pairKeys).size,
    ...checks,
    linkedAccountDuplicates: checks.rawAccountRows - checks.playerMatchPairs,
  };

  const input = {
    season,
    counting: reading.shown ? rule : "assumed nested",
    rule,
    members,
    nameOf,
    board,
    fresh,
    variance: (g: { role: MethodAuditMember["games"][number]["role"]; championId?: string | null }) => variance.variance(g.role, g.championId),
    cells,
    factorGroups,
    availability,
    cost: { totalMs: 0, databaseMs: Math.round(databaseMs), statements: 4, cells: cells.length, factorGroups: factorGroups.length, leaveOneOutRows: looTotals.reduce((n, t) => n + t.length, 0), answerBytes: 0 },
  };
  const summary = methodAuditSummary(input);
  summary.cost.totalMs = Math.round(performance.now() - started);
  summary.cost.answerBytes = JSON.stringify(summary).length;
  return { summary, labelledIds: performanceOrder(members, rule, board, nameOf) };
}
