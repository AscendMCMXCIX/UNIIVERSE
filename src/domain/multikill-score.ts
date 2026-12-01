import type { GameRole } from "./season-stats";
import type { MultikillCounts } from "./multikills";

/*
  The multikill score (docs/TEAM_LEADERBOARDS.md, "The multikill score"; docs/LEADERBOARDS_MODEL.md
  §4): a member's multikills against the average for the same champions in the same roles, over the
  same number of games. The owner's request of 1 Dec 2026 ("the current iteration is too complicated
  and doesn't make sense at a glance") made the row checkable with a calculator ("49 multikills
  against an average of 42.3 → 112"); the owner's decision later that day ("ensure the ranking
  methodology remains fair across champions and roles, rather than simply rewarding total
  multikills") holds each game to its champion in its position, not to its role alone. Pure
  functions; nothing here reads anything.

    M (Multikills)  each multikill once, at its largest (`multikillEvents` under the counting rule
                    the stored games show, `readCountingRule`): a pentakill is one multikill, not
                    also a double, a triple and a quadra.
    A (Avg)         over the games with counts, the sum of each game's rate (`GameRate`): its champion
                    in its stored position over the comparison pool, pulled towards that role's
                    ROLE_RATE (domain/multikill-champion-rates); a champion-position the pool has not
                    seen, its role's ROLE_RATE; a game with no position, its champion over every
                    position. Added up in whole thousandths and rounded to one decimal before the
                    score is worked out, so the breakdown's line reproduces the score shown. Where
                    the champion rates cannot be read, ROLE_RATE alone (`roleRates`), and the page
                    says so.
    Score           round(100 × (M + 20) ÷ (A + 20)). 100 is as many multikills as an average player
                    on the same champions and roles over as many games; 122 is 22% more, pulled
                    toward 100 by the +20 on both sides (MULTIKILL_CUSHION), so a short lucky run
                    cannot top the board: one more multikill moves a 20-game mid about 3 points, a
                    300-game mid about 0.5.
    Luck            ±round(100 × √A ÷ (A + 20)): how far a score moves by chance alone at these games
                    (one standard deviation, multikills counted as Poisson at exactly the average).

  Per game: a game is compared with its own champion and position, so a flex player's Mid games are
  held to Mid's average on those champions and their Top games to Top's. Queues are not adjusted for
  (said in the ⓘ). The 20+ games to be ranked, the 30-day rule, games without counts left out (never
  zero) and the ties (equal whole scores share a place, more games first, then the name) are
  unchanged.

  Each multikill once (`readCountingRule`, unchanged since Release 15): Riot keeps four counters per
  player and game; whether a pentakill also adds to the double, triple and quadra counters ("nested")
  or only to the pentakill counter ("separate") is not documented, so it is read from the stored
  games themselves: nested counters can never show more triples than doubles (more quadras than
  triples, pentas than quadras, or a largest multikill of 3+ without a double), while separate
  counters show that in most games whose one multikill was a triple. While the stored games cannot
  tell (fewer than 20 games with a triple), the nested reading is assumed: it is the one that can
  never count a multikill twice, and the page says so.
*/

export const MULTIKILL_KEYS = ["double", "triple", "quadra", "penta"] as const;
export type MultikillKey = (typeof MULTIKILL_KEYS)[number];

/** How strongly a score leans toward 100, in multikills: as if every member had already made twenty at exactly the average for their roles. */
export const MULTIKILL_CUSHION = 20;
/** Games with multikill counts for a place on the board. */
export const MULTIKILL_RANKED_GAMES = 20;
/** Games with multikill counts for a provisional score (kept in the model; the board lists ranked members only). */
export const MULTIKILL_PROVISIONAL_GAMES = 10;
/** Games with a triple kill the stored games need before they can tell how Riot counts. */
export const COUNTING_EVIDENCE_GAMES = 20;

/** A role, or "ALL" for a game with no position recorded. */
export type RateKey = GameRole | "ALL";

/**
 * Where ROLE_RATE comes from: the multikill-audit job on production (Data jobs run 45983330118,
 * 27 Nov 2026, season 16), over 21,799 comparison player-games: the other players in the members'
 * stored games, allies and opponents, never a member. Each role's [doubles, triples, quadras, pentas]
 * per game, each multikill counted once at its largest (the audit's `pool.perGame`). Per-role game
 * counts were not recorded. `multikill-audit` measures them again (docs/TEAM_LEADERBOARDS.md, "The
 * role averages"); a change of the constants is a change of the score, made by hand.
 */
export const ROLE_RATE_SOURCE = {
  season: 16,
  measured: "27 Nov 2026",
  run: "Data jobs 45983330118",
  playerGames: 21_799,
  perKind: {
    TOP: [0.3892, 0.0504, 0.007, 0.001],
    JUNGLE: [0.5945, 0.0701, 0.0073, 0.0014],
    MID: [0.5558, 0.0794, 0.0095, 0.0013],
    ADC: [0.819, 0.1218, 0.0124, 0.0066],
    SUPPORT: [0.1356, 0.0089, 0.0004, 0],
  } satisfies Record<GameRole, readonly [number, number, number, number]>,
} as const;

/**
 * Multikills per game for each role, to three decimals (ROLE_RATE_SOURCE's four kinds added up), and
 * for a game with no position the mean of the five (one of each per side): Top 0.448, Jungle 0.673,
 * Mid 0.646, Bottom 0.960, Support 0.145, all positions 0.574.
 */
export const ROLE_RATE: Readonly<Record<RateKey, number>> = { TOP: 0.448, JUNGLE: 0.673, MID: 0.646, ADC: 0.96, SUPPORT: 0.145, ALL: 0.574 };

/** The five roles in the board's order (Top to Support). */
export const RATE_ROLES: readonly GameRole[] = ["TOP", "JUNGLE", "MID", "ADC", "SUPPORT"];

export type CountingRule = "nested" | "separate";

export interface CountingEvidence {
  /** Player-games (anyone's, in the same stored games) with at least one triple kill counted. */
  withTriple: number;
  /** Player-games whose counters nested counting could not give (more triples than doubles, and so on). */
  outOfOrder: number;
}

export interface CountingReading {
  rule: CountingRule;
  /** True when the stored games show the rule; false when it is assumed (too few games with a triple to tell). */
  shown: boolean;
  evidence: CountingEvidence;
}

/**
 * How Riot's counters count, read from the stored games: nested when at least 20 player-games
 * have a triple and under 1% of them break the nested order (a stray record cannot flip it), separate
 * when 10% or more do (separate counters break it in most games whose one multikill was a triple);
 * otherwise assumed nested, the reading that can never count a multikill twice.
 */
export function readCountingRule(evidence: CountingEvidence): CountingReading {
  const { withTriple, outOfOrder } = evidence;
  if (withTriple >= COUNTING_EVIDENCE_GAMES) {
    if (outOfOrder < withTriple * 0.01) return { rule: "nested", shown: true, evidence };
    if (outOfOrder >= withTriple * 0.1) return { rule: "separate", shown: true, evidence };
  }
  return { rule: "nested", shown: false, evidence };
}

/** True when one game's counters could not come from nested counting. */
export function breaksNestedOrder(c: MultikillCounts, largest?: number | null): boolean {
  if (c.triple > c.double || c.quadra > c.triple || c.penta > c.quadra) return true;
  if (typeof largest === "number") return (largest >= 3 && c.double === 0) || (largest >= 4 && c.triple === 0) || (largest >= 5 && c.quadra === 0);
  return false;
}

/** The counting rule a set of games shows by itself (the board's fallback when the shared reading is not given). */
export function countingEvidenceOf(games: ReadonlyArray<{ counts: MultikillCounts | null; largest?: number | null }>): CountingEvidence {
  let withTriple = 0;
  let outOfOrder = 0;
  for (const g of games) {
    if (!g.counts) continue;
    if (g.counts.triple > 0) withTriple += 1;
    if (breaksNestedOrder(g.counts, g.largest)) outOfOrder += 1;
  }
  return { withTriple, outOfOrder };
}

/**
 * One game's multikills, each once at its largest. Nested counters: a pentakill also counted a
 * double, a triple and a quadra, so the multikills that stopped at a double are doubles − triples,
 * and so on (never below zero). Separate counters already count each once.
 * Worked example, nested {double 2, triple 1, quadra 1, penta 1}: one double that stopped there and
 * one pentakill → {double 1, triple 0, quadra 0, penta 1}.
 */
export function multikillEvents(c: MultikillCounts, rule: CountingRule): MultikillCounts {
  if (rule === "separate") return { ...c };
  return { double: Math.max(0, c.double - c.triple), triple: Math.max(0, c.triple - c.quadra), quadra: Math.max(0, c.quadra - c.penta), penta: c.penta };
}

const ZERO = (): MultikillCounts => ({ double: 0, triple: 0, quadra: 0, penta: 0 });
const add = (a: MultikillCounts, b: MultikillCounts) => {
  for (const k of MULTIKILL_KEYS) a[k] += b[k];
  return a;
};
/** All the multikills in a set of counts (each once, when the counts are events). */
export const totalMultikills = (c: MultikillCounts) => c.double + c.triple + c.quadra + c.penta;

const POSITION_ROLE: Readonly<Record<string, GameRole>> = { TOP: "TOP", JUNGLE: "JUNGLE", MIDDLE: "MID", MID: "MID", BOTTOM: "ADC", ADC: "ADC", UTILITY: "SUPPORT", SUPPORT: "SUPPORT" };
/** A stored position as a role (Riot's names and the demo's), or null. */
export const roleOfPosition = (position: string | null | undefined): GameRole | null => (position ? (POSITION_ROLE[position.toUpperCase()] ?? null) : null);

/** A rate in thousandths (0.646 → 646): the average is added up in whole thousandths, so its rounding is exact. */
const milli = (rate: number) => Math.round(rate * 1000);
/** The rate a game is held to: its role's, or every position's when it has none. */
export const rateOf = (role: GameRole | null, rates: Readonly<Record<RateKey, number>> = ROLE_RATE) => rates[role ?? "ALL"];

/**
 * What one game is held to, in whole thousandths of a multikill per game: since 1 Dec 2026 (the
 * owner's decision: fair across champions and roles) the game's champion in its position over the
 * comparison pool (domain/multikill-champion-rates, championRateTable), or its role's rate alone
 * (roleRates: ROLE_RATE, the fallback when the champion rates cannot be read, and the audit's).
 */
export type GameRate = (game: { role: GameRole | null; championId?: string | null }) => number;
/** Each game held to its role's rate alone (every position's for a game with none). */
export const roleRates =
  (rates: Readonly<Record<RateKey, number>> = ROLE_RATE): GameRate =>
  ({ role }) =>
    milli(rateOf(role, rates));

/** One game of a member: the position Riot recorded in it, its champion, and Riot's counters (null when its record has none: left out, never zero). */
export interface ScoreGame {
  role: GameRole | null;
  /** The champion played (the champion rates hold the game to it); absent or null, its role's rate. */
  championId?: string | null;
  counts: MultikillCounts | null;
}

/** The games of one position behind the average: "280 Support games on these champions: 42.3, 0.151 a game" (role only: "280 Support games × 0.145"). */
export interface RoleGames {
  /** Null: games with no position recorded (held to every position's rate). */
  role: GameRole | null;
  games: number;
  /** Multikills per game in these games, three decimals: the role's rate (role only), or the champions' rates' mean over these games. */
  rate: number;
  /** The games' rates added up, exactly (in thousandths, no rounding: three decimals at most). */
  average: number;
}

export interface MemberScore {
  playerId: string;
  /** Games this season, with or without counts. */
  games: number;
  /** Games whose record has Riot's counts: the score comes from these only. */
  counted: number;
  /** Riot's own counters added up (the profiles show these; nested counters count a pentakill's smaller kills too). */
  counts: MultikillCounts;
  /** Each multikill once at its largest: what the score counts and the board shows. */
  events: MultikillCounts;
  /** M: the multikills made (the events added up). */
  made: number;
  /** A: the average for these games (each game's rate added up), rounded to one decimal (the number the score uses and the page shows). */
  average: number;
  /** The counted games by position, most games first (Top-to-Support on a tie), the games with none last: the average's lines. */
  roles: RoleGames[];
  /** The counted games by the position Riot recorded in each (`unknown`: none recorded). */
  played: { roles: Partial<Record<GameRole, number>>; unknown: number };
  /** 100 × (M + 20) ÷ (A + 20), unrounded; null with no counted game. */
  score: number | null;
  /** How far the score moves by chance alone at these games, in whole points: round(100 × √A ÷ (A + 20)); null without a score. */
  luck: number | null;
  status: "ranked" | "provisional" | "not-enough";
}

/**
 * A member's multikill score over their games. Games without counts are left out (never zero).
 * `rates`: what each game is held to, a GameRate (the board's: the champion rates, championRateTable),
 * or role rates (ROLE_RATE by default; the audit's measured ones).
 * Worked example, role rates: 280 Support games, made 44 doubles, 4 triples and 1 quadra (each once)
 * → M 49; A = 280 × 0.145 = 40.6 → score 100 × (49 + 20) ÷ (40.6 + 20) = 113.86 → 114; luck
 * 100 × √40.6 ÷ 60.6 = 10.5 → ±11. With the champion rates, the same games on champions whose pool
 * rate is 0.151 a game: A = 280 × 0.151 = 42.3 → 100 × 69 ÷ 62.3 = 110.75 → 111.
 */
export function scoreMember(playerId: string, games: readonly ScoreGame[], rule: CountingRule, rates: Readonly<Record<RateKey, number>> | GameRate = ROLE_RATE): MemberScore {
  const rateOfGame: GameRate = typeof rates === "function" ? rates : roleRates(rates);
  const counts = ZERO();
  const events = ZERO();
  let counted = 0;
  const played: MemberScore["played"] = { roles: {}, unknown: 0 };
  // Each position's games' rates added up, in whole thousandths.
  const sums = new Map<GameRole | null, number>();
  for (const g of games) {
    if (!g.counts) continue;
    counted += 1;
    add(counts, g.counts);
    add(events, multikillEvents(g.counts, rule));
    if (g.role) played.roles[g.role] = (played.roles[g.role] ?? 0) + 1;
    else played.unknown += 1;
    sums.set(g.role, (sums.get(g.role) ?? 0) + rateOfGame(g));
  }
  const order = mostPlayedRole(played).rows;
  const roles: RoleGames[] = order.map(({ role, games: n }) => {
    const sum = sums.get(role) ?? 0;
    return { role, games: n, rate: Math.round(sum / n) / 1000, average: sum / 1000 };
  });
  // A in whole thousandths, then tenths: exact, so 23.05 rounds to 23.1 as a reader's own sum would.
  const thousandths = [...sums.values()].reduce((s, t) => s + t, 0);
  const tenths = Math.round(thousandths / 100);
  const average = tenths / 10;
  const made = totalMultikills(events);
  // 100 × (M + 20) ÷ (A + 20) with A in tenths: one division of whole numbers, so a score exactly on a half rounds as written.
  const score = counted > 0 ? (1000 * (made + MULTIKILL_CUSHION)) / (tenths + 10 * MULTIKILL_CUSHION) : null;
  const luck = score === null ? null : Math.round((100 * Math.sqrt(average)) / (average + MULTIKILL_CUSHION));
  const status = score === null || counted < MULTIKILL_PROVISIONAL_GAMES ? "not-enough" : counted < MULTIKILL_RANKED_GAMES ? "provisional" : "ranked";
  return { playerId, games: games.length, counted, counts, events, made, average, roles, played, score, luck, status };
}

/** The score as the page shows it (whole points): places and ties use this. */
export const shownScore = (score: number) => Math.round(score);

export interface RankedScore extends MemberScore {
  /** Shared places repeat (1, 2, 2, 4); null for provisional and not-enough members. */
  place: number | null;
  tied: boolean;
}

/**
 * The board: ranked members by score (as shown), more counted games first on a tie, then by name;
 * provisional members after them in the same order; then the members with too few games, most
 * counted games first. Equal shown scores share a place.
 */
/** What a ranking reads of a score (the rest of it is carried along as it is). */
type RankInput = Pick<MemberScore, "playerId" | "games" | "counted" | "score" | "status">;
export function rankMultikillScores<T extends RankInput = MemberScore>(scores: readonly T[], nameOf: (id: string) => string): Array<T & { place: number | null; tied: boolean }> {
  const byScore = (a: RankInput, b: RankInput) => shownScore(b.score ?? 0) - shownScore(a.score ?? 0) || b.counted - a.counted || nameOf(a.playerId).localeCompare(nameOf(b.playerId));
  const ranked = scores.filter((s) => s.status === "ranked").sort(byScore);
  const provisional = scores.filter((s) => s.status === "provisional").sort(byScore);
  const rest = scores.filter((s) => s.status === "not-enough").sort((a, b) => b.counted - a.counted || b.games - a.games || nameOf(a.playerId).localeCompare(nameOf(b.playerId)));
  const placed = ranked.map((s) => {
    const shown = shownScore(s.score!);
    const first = ranked.findIndex((r) => shownScore(r.score!) === shown);
    const shared = ranked.filter((r) => shownScore(r.score!) === shown).length > 1;
    return { ...s, place: first + 1, tied: shared };
  });
  return [...placed, ...provisional.map((s) => ({ ...s, place: null, tied: false })), ...rest.map((s) => ({ ...s, place: null, tied: false }))];
}

/**
 * Most of one kind, each multikill once at its largest (a pentakill is not also a double here): the
 * highest count and every member who has it (a shared record is shared, not decided by a rule nobody
 * can see); none while nobody has one.
 */
export function mostOfKind(scores: readonly Pick<MemberScore, "playerId" | "events">[], kind: MultikillKey): { count: number; holders: string[] } | null {
  const best = scores.reduce((m, s) => Math.max(m, s.events[kind]), 0);
  if (best <= 0) return null;
  return { count: best, holders: scores.filter((s) => s.events[kind] === best).map((s) => s.playerId) };
}

/**
 * The position a member mostly played in the games behind their score (counted games' own Riot
 * positions: never the role they chose, their lineup slot, their pool or their latest game). Context
 * only: the score holds every game to its own role's average.
 *  - "role": one position has the most games;
 *  - "split": two or more positions share the most games (no position is picked for them: the page
 *    shows each and says "Split");
 *  - "unknown": no counted game has a position recorded.
 * `rows`: every position played, most games first (Top-to-Support order on a tie), then the games
 * without one (`role: null`); `total`: the counted games.
 */
export type MostPlayedRole =
  | { kind: "role"; role: GameRole; games: number; total: number; rows: Array<{ role: GameRole | null; games: number }> }
  | { kind: "split"; roles: GameRole[]; games: number; total: number; rows: Array<{ role: GameRole | null; games: number }> }
  | { kind: "unknown"; games: 0; total: number; rows: Array<{ role: GameRole | null; games: number }> };
export function mostPlayedRole(played: MemberScore["played"]): MostPlayedRole {
  const known = RATE_ROLES.filter((r) => (played.roles[r] ?? 0) > 0).map((role) => ({ role, games: played.roles[role]! }));
  known.sort((a, b) => b.games - a.games || RATE_ROLES.indexOf(a.role) - RATE_ROLES.indexOf(b.role));
  const total = known.reduce((n, r) => n + r.games, 0) + played.unknown;
  const rows: Array<{ role: GameRole | null; games: number }> = [...known, ...(played.unknown > 0 ? [{ role: null, games: played.unknown }] : [])];
  const top = known[0];
  if (!top) return { kind: "unknown", games: 0, total, rows };
  const tied = known.filter((r) => r.games === top.games).map((r) => r.role);
  if (tied.length > 1) return { kind: "split", roles: tied, games: top.games, total, rows };
  return { kind: "role", role: top.role, games: top.games, total, rows };
}
