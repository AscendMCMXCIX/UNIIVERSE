import { sql } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { getOrCreateTeam } from "@/server/repositories/team";
import { loadCountingReading } from "@/server/accounts/multikill-counting";
import { buildMultikillBoard, multikillCountsOf, seasonGames, type MultikillBoard } from "@/domain/leaderboard-records";
import { shownScore, roleRates } from "@/domain/multikill-score";
import { championRateTable } from "@/domain/multikill-champion-rates";
import { loadMultikillRates } from "./multikill-rates-store";
import { measureRoleRates, rateAuditSummary, type AuditMember, type MeasuredRates, type MultikillAuditSummary, type PositionTotals } from "@/domain/multikill-rates";
import { activePlayerIds, recordsSeason } from "./recent-view";
import { readLeaderboardSnapshot } from "./service";

/*
  The role averages' check on the stored games (domain/multikill-rates; Data jobs `multikill-audit`,
  by hand): the board exactly as the page builds it (the same members, games, counting rule and stored
  champion rates: worked out here without storing them when none are stored, as a page would score),
  and one statement over the players' multikill counters (match_multikills, migration 0070): a
  SUM and a COUNT per position over the comparison players, the other players in the members' stored
  games of the season, allies and opponents, never a member, never a removed player. Nothing is
  written; no PUUID, name or match id leaves the statement (it answers one row per position); the
  printed summary holds rates, counts and labels only (the champion rates' pool size, cells, K and
  age, never a champion's own figures).
*/

/** postgres-js returns the rows; PGlite wraps them in { rows }. */
const rowsOf = <T,>(result: unknown): T[] => ((result as { rows?: T[] }).rows ?? (result as T[])) as T[];

/**
 * The audit's one statement: per stored position, the comparison players' games and their multikills
 * of each kind, each once at its largest (`nested`: doubles − triples …, as the board reads them), and
 * the sum of squares of a game's multikills (the rate's standard error). Each list goes in as one text
 * parameter, split in the statement; Riot's match ids and PUUIDs hold no comma.
 */
export async function readRoleTotals(db: Db, matchIds: readonly string[], memberPuuids: readonly string[], nested: boolean): Promise<PositionTotals[]> {
  const ids = [...new Set(matchIds)].filter((m) => m && !m.includes(",")).join(",");
  if (!ids) return [];
  const members = [...new Set(memberPuuids)].filter((p) => p && !p.includes(",")).join(",");
  const kinds = nested ? ["greatest(doubles - triples, 0)", "greatest(triples - quadras, 0)", "greatest(quadras - pentas, 0)", "pentas"] : ["doubles", "triples", "quadras", "pentas"];
  const [d, t, q, p] = kinds.map((k) => sql.raw(k));
  const result = await db.transaction(async (tx) => {
    // A by-hand check over a few thousand games: compiling a plan would take longer than running it.
    await tx.execute(sql`SET LOCAL jit = off`);
    return tx.execute(sql`
      SELECT position, count(*)::int AS games, sum(n2)::int AS n2, sum(n3)::int AS n3, sum(n4)::int AS n4, sum(n5)::int AS n5,
        sum((n2 + n3 + n4 + n5) * (n2 + n3 + n4 + n5))::bigint AS squares
      FROM (
        SELECT position, ${d} AS n2, ${t} AS n3, ${q} AS n4, ${p} AS n5
        FROM match_multikills
        WHERE match_id = ANY (string_to_array(${ids}, ',')) AND puuid <> ALL (string_to_array(${members}, ','))
      ) players
      GROUP BY position`);
  });
  return rowsOf<{ position: string | null; games: unknown; n2: unknown; n3: unknown; n4: unknown; n5: unknown; squares: unknown }>(result).map((r) => ({
    position: r.position,
    games: Number(r.games),
    events: { double: Number(r.n2), triple: Number(r.n3), quadra: Number(r.n4), penta: Number(r.n5) },
    sumSquares: Number(r.squares),
  }));
}

export interface MultikillAuditRun {
  summary: MultikillAuditSummary;
  /** Internal: the measured rates (the tests compare them with the statement's own sums). */
  measured: MeasuredRates;
  /** The ranked members' player ids, in the board's order (internal only, never printed). */
  rankedIds: string[];
  board: MultikillBoard;
}

/** The whole check: the board as the page builds it, the statement, the measured rates, the new order and the anonymous summary. */
export async function runMultikillAudit(db: Db, options: { now?: Date } = {}): Promise<MultikillAuditRun> {
  const started = performance.now();
  const team = await getOrCreateTeam(db);
  const snap = await readLeaderboardSnapshot(db, team.id);
  const now = options.now ?? new Date();
  const season = recordsSeason(snap, {});
  const games = seasonGames(snap.games, season);
  const matchIds = [...new Set(games.map((g) => g.matchId))].sort();
  const reading = await loadCountingReading(db);
  const names = new Map(snap.players.map((p) => [p.id, p.name]));
  // The board exactly as the page builds it (its active players, the shared counting rule, the stored champion rates).
  const rates = await loadMultikillRates(db, season, reading.rule, { store: false });
  const board = buildMultikillBoard({ games: snap.games, playerIds: snap.players.map((p) => p.id), visible: activePlayerIds(snap, now), season, counting: reading, rates: rates.table?.rate ?? null, nameOf: (id) => names.get(id) ?? "" });
  const ranked = board.rows.filter((r) => r.status === "ranked" && r.score !== null);
  const dbStart = performance.now();
  const totals = await readRoleTotals(db, matchIds, snap.memberPuuids, reading.rule === "nested");
  const databaseMs = performance.now() - dbStart;
  const members: AuditMember[] = ranked.map((r) => ({
    id: r.playerId,
    games: games.flatMap((g) => (g.playerId === r.playerId ? [{ role: g.role, championId: g.championId, counts: multikillCountsOf(g) }] : [])),
    shown: shownScore(r.score!),
  }));
  const measured = measureRoleRates(totals);
  const table = rates.table;
  const summary = rateAuditSummary({
    season,
    counting: reading.shown ? reading.rule : "assumed nested",
    measured,
    members,
    rule: reading.rule,
    // The guard works each score out with what the board held its games to; the new order with the same champions pulled towards the measured role rates.
    boardRates: table?.rate ?? roleRates(),
    measuredRates: rates.stored ? championRateTable(rates.stored, measured.rates).rate : roleRates(measured.rates),
    // The stored rates' age (none when this check had to work them out itself: none were stored).
    champion: {
      basis: table ? "champion" : "role",
      stored: !!table && !rates.computed,
      poolGames: table?.poolGames ?? null,
      cells: table?.cells ?? null,
      pull: table?.pull ?? null,
      computedAt: table && !rates.computed ? table.computedAt : null,
      ageHours: table && !rates.computed ? Math.round(((now.getTime() - new Date(table.computedAt).getTime()) / 3_600_000) * 10) / 10 : null,
    },
    cost: { totalMs: Math.round(performance.now() - started), databaseMs: Math.round(databaseMs), positions: totals.length },
  });
  return { summary, measured, rankedIds: ranked.map((r) => r.playerId), board };
}
