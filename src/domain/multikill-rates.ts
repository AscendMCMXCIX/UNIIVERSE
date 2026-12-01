import { MULTIKILL_CUSHION, RATE_ROLES, ROLE_RATE, ROLE_RATE_SOURCE, multikillEvents, roleOfPosition, scoreMember, shownScore, totalMultikills, type CountingRule, type GameRate, type RateKey, type ScoreGame } from "./multikill-score";
import type { MultikillCounts } from "./multikills";
import type { GameRole } from "./season-stats";

/*
  The role averages' check (docs/TEAM_LEADERBOARDS.md, "The role averages"; Data jobs
  `multikill-audit`, read only, by hand): ROLE_RATE measured again on the stored games, and what the
  board would be with the measured rates. Pure functions over the audit's one statement
  (server/leaderboards/multikill-audit: a SUM and a COUNT per position over the comparison players,
  the other players in the members' stored games, allies and opponents, never a member) and the
  board's own ranked members. Nothing here changes the score: new constants are a change made by
  hand, with the owner's agreement, once a role has drifted.

    measured     each role's multikills per game (each once, at its largest), its four kinds, its
                 games and its standard error (from the sum of squares of a game's multikills);
    drift        measured ÷ ROLE_RATE − 1, and how many standard errors apart: a role is flagged
                 when it is more than 5% or more than 2 standard errors from ROLE_RATE;
    new order    the ranked members scored with the measured rates (rounded to three decimals, as
                 the constants are) against the board's own order, under labels A, B, C… given by
                 the board's order: never a name, an id or a PUUID;
    the guard    the board's scores worked out again here, by the formula, from each member's own
                 games: they must equal scoreMember's (the page's), or the audit is not reading the
                 board the page shows.
*/

/** A role is flagged when its measured rate is more than this far from ROLE_RATE, relatively… */
export const DRIFT_SHARE = 0.05;
/** …or more than this many standard errors from it. */
export const DRIFT_SE = 2;
/** A role's comparison games before its measured rate replaces the season's carried-over one (docs/TEAM_LEADERBOARDS.md). */
export const RATE_MIN_GAMES = 1000;

/** One row of the audit's statement: the comparison players on one stored position. */
export interface PositionTotals {
  /** Riot's position as stored ("MIDDLE", "UTILITY", the demo's "MID"); null or "" when none. */
  position: string | null;
  games: number;
  /** Each kind's multikills, each once at its largest (under the counting rule the board uses). */
  events: MultikillCounts;
  /** Σ over the player-games of (their multikills)², for the rate's standard error. */
  sumSquares: number;
}

export interface MeasuredRole {
  role: GameRole;
  games: number;
  /** Multikills per game. */
  perGame: number;
  /** Doubles, triples, quadras, pentas per game. */
  perKind: [number, number, number, number];
  /** The standard error of perGame (a game's multikills' spread ÷ √games); null under two games. */
  se: number | null;
  /** ROLE_RATE for the role. */
  constant: number;
  /** perGame ÷ constant − 1. */
  drift: number;
  /** (perGame − constant) ÷ se; null without a standard error. */
  z: number | null;
  /** More than 5% or more than 2 standard errors from ROLE_RATE. */
  flagged: boolean;
  /** RATE_MIN_GAMES or more games: enough to stand in for the carried-over rate. */
  enough: boolean;
}

export interface MeasuredRates {
  /** Every comparison player-game read (positions with none included). */
  comparisonGames: number;
  /** Player-games with no position recorded (in comparisonGames, in no role). */
  unknownPositionGames: number;
  roles: Partial<Record<GameRole, MeasuredRole>>;
  /** Every position's rate: the mean of the five measured roles (null until all five have games). */
  all: number | null;
  /** The rates a new set of constants would hold: three decimals; a role without RATE_MIN_GAMES keeps ROLE_RATE. */
  rates: Record<RateKey, number>;
}

const round3 = (x: number) => Math.round(x * 1000) / 1000;

/** Each role's measured rate, its standard error and its drift from ROLE_RATE, from the statement's rows. */
export function measureRoleRates(rows: readonly PositionTotals[]): MeasuredRates {
  const by = new Map<GameRole, { games: number; events: MultikillCounts; sumSquares: number }>();
  let comparisonGames = 0;
  let unknownPositionGames = 0;
  for (const r of rows) {
    if (r.games <= 0) continue;
    comparisonGames += r.games;
    const role = roleOfPosition(r.position);
    if (!role) {
      unknownPositionGames += r.games;
      continue;
    }
    const g = by.get(role) ?? { games: 0, events: { double: 0, triple: 0, quadra: 0, penta: 0 }, sumSquares: 0 };
    g.games += r.games;
    g.events.double += r.events.double;
    g.events.triple += r.events.triple;
    g.events.quadra += r.events.quadra;
    g.events.penta += r.events.penta;
    g.sumSquares += r.sumSquares;
    by.set(role, g);
  }
  const roles: MeasuredRates["roles"] = {};
  for (const role of RATE_ROLES) {
    const g = by.get(role);
    if (!g) continue;
    const n = g.games;
    const sum = totalMultikills(g.events);
    const perGame = sum / n;
    const variance = n > 1 ? Math.max(0, (g.sumSquares - n * perGame * perGame) / (n - 1)) : null;
    const se = variance === null ? null : Math.sqrt(variance / n);
    const constant = ROLE_RATE[role];
    const drift = perGame / constant - 1;
    const z = se && se > 0 ? (perGame - constant) / se : null;
    roles[role] = {
      role,
      games: n,
      perGame,
      perKind: [g.events.double / n, g.events.triple / n, g.events.quadra / n, g.events.penta / n],
      se,
      constant,
      drift,
      z,
      flagged: Math.abs(drift) > DRIFT_SHARE || (z !== null && Math.abs(z) > DRIFT_SE),
      enough: n >= RATE_MIN_GAMES,
    };
  }
  const five = RATE_ROLES.map((r) => roles[r]);
  const all = five.every((m) => m) ? five.reduce((s, m) => s + m!.perGame, 0) / five.length : null;
  const rates = { ...ROLE_RATE };
  for (const role of RATE_ROLES) {
    const m = roles[role];
    if (m?.enough) rates[role] = round3(m.perGame);
  }
  rates.ALL = round3(RATE_ROLES.reduce((s, r) => s + rates[r], 0) / RATE_ROLES.length);
  return { comparisonGames, unknownPositionGames, roles, all, rates };
}

/** One ranked member of the board, as the audit reads them: their counted games (role and counts) and the board's shown score. */
export interface AuditMember {
  /** Internal only: never in the summary. */
  id: string;
  games: ScoreGame[];
  /** The score the page shows for them (scoreMember's, as the board built it). */
  shown: number;
}

/**
 * A member's score worked out again by the formula alone, from their own games: multikills each once
 * under the rule, the average as each game's rate added up (its champion in its position, or with
 * role rates games × rate per position; in thousandths, rounded to one decimal), then
 * 100 × (M + 20) ÷ (A + 20), rounded. The guard compares it with scoreMember's.
 */
export function formulaScore(games: readonly ScoreGame[], rule: CountingRule, rates: Readonly<Record<RateKey, number>> | GameRate = ROLE_RATE): { made: number; average: number; score: number } | null {
  let made = 0;
  let counted = 0;
  let thousandths = 0;
  const rateOfGame = typeof rates === "function" ? rates : null;
  const byRole = new Map<RateKey, number>();
  for (const g of games) {
    if (!g.counts) continue;
    counted += 1;
    made += totalMultikills(multikillEvents(g.counts, rule));
    if (rateOfGame) thousandths += rateOfGame(g);
    else {
      const key: RateKey = g.role ?? "ALL";
      byRole.set(key, (byRole.get(key) ?? 0) + 1);
    }
  }
  if (!counted) return null;
  if (!rateOfGame) for (const [key, n] of byRole) thousandths += n * Math.round((rates as Readonly<Record<RateKey, number>>)[key] * 1000);
  const average = Math.round(thousandths / 100) / 10;
  return { made, average, score: Math.round((100 * (made + MULTIKILL_CUSHION)) / (average + MULTIKILL_CUSHION)) };
}

/** Spearman's rank correlation (ties share their average rank); null under three values or with no spread. */
export function spearman(a: readonly number[], b: readonly number[]): number | null {
  if (a.length !== b.length || a.length < 3) return null;
  const ranks = (xs: readonly number[]) => {
    const idx = xs.map((x, i) => [x, i] as const).sort((p, q) => p[0] - q[0]);
    const out = new Array<number>(xs.length).fill(0);
    let i = 0;
    while (i < idx.length) {
      let j = i;
      while (j + 1 < idx.length && idx[j + 1]![0] === idx[i]![0]) j++;
      for (let k = i; k <= j; k++) out[idx[k]![1]] = (i + j) / 2 + 1;
      i = j + 1;
    }
    return out;
  };
  const ra = ranks(a);
  const rb = ranks(b);
  const n = ra.length;
  const ma = ra.reduce((s, x) => s + x, 0) / n;
  const mb = rb.reduce((s, x) => s + x, 0) / n;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < n; i++) {
    sab += (ra[i]! - ma) * (rb[i]! - mb);
    saa += (ra[i]! - ma) ** 2;
    sbb += (rb[i]! - mb) ** 2;
  }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null;
}

/** "A" … "Z", then "AA", "AB" …: the members' labels, by the board's order. */
export const label = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : `${label(Math.floor(i / 26) - 1)}${label(i % 26)}`);

export interface RateOrder {
  /** The board's order (labels A, B, C… by it), with each label's shown score. */
  board: Array<{ label: string; score: number }>;
  /** The same members ranked with the measured rates (more games first on a tie, then the board's order), with their scores then. */
  measured: Array<{ label: string; score: number }>;
  /** Spearman's ρ between the two orders' scores; null under three members. */
  rankCorrelation: number | null;
  sameFirst: boolean;
  /** Members whose place would change. */
  moved: number;
}

/** The ranked members' order with the measured rates against the board's own (labels only). */
export function rateOrder(members: readonly AuditMember[], rule: CountingRule, rates: Readonly<Record<RateKey, number>> | GameRate): RateOrder {
  const scored = members.map((m, i) => {
    const s = scoreMember(m.id, m.games, rule, rates);
    return { label: label(i), index: i, board: m.shown, measured: shownScore(s.score ?? 0), counted: s.counted };
  });
  const measured = [...scored].sort((a, b) => b.measured - a.measured || b.counted - a.counted || a.index - b.index);
  const place = new Map(measured.map((m, i) => [m.index, i]));
  return {
    board: scored.map((s) => ({ label: s.label, score: s.board })),
    measured: measured.map((s) => ({ label: s.label, score: s.measured })),
    rankCorrelation: spearman(
      scored.map((s) => s.board),
      scored.map((s) => s.measured),
    ),
    sameFirst: measured.length > 0 && measured[0]!.index === 0,
    moved: scored.filter((s) => place.get(s.index) !== s.index).length,
  };
}

/** The guard: every ranked member's score, worked out again by the formula from their games, equals the board's (scoreMember's). */
export function guardMatches(members: readonly AuditMember[], rule: CountingRule, rates: Readonly<Record<RateKey, number>> | GameRate = ROLE_RATE): { matches: boolean; checked: number; different: number } {
  const different = members.filter((m) => formulaScore(m.games, rule, rates)?.score !== m.shown).length;
  return { matches: different === 0, checked: members.length, different };
}

const r = (x: number | null | undefined, digits = 4) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 10 ** digits) / 10 ** digits);

/**
 * What the job prints: anonymous figures only (rates, counts, drift, labels), never a name, an id, a
 * PUUID or a match id, and no member's games.
 */
export function rateAuditSummary(input: {
  season: number;
  counting: string;
  measured: MeasuredRates;
  members: readonly AuditMember[];
  rule: CountingRule;
  /** What the board held each game to (its champion rates, or ROLE_RATE when it fell back): the guard works the scores out with it. */
  boardRates?: GameRate;
  /** The same champion rates pulled towards the measured role rates instead of ROLE_RATE: the new order's. Without champion rates, the measured role rates. */
  measuredRates?: GameRate;
  /** The stored champion rates the board used (anonymous counts only), or why there were none. */
  champion?: { basis: "champion" | "role"; stored: boolean; poolGames: number | null; cells: number | null; pull: number | null; computedAt: string | null; ageHours: number | null };
  cost?: Record<string, number>;
}) {
  const { measured, members, rule } = input;
  const ready = measured.comparisonGames >= RATE_MIN_GAMES && members.length > 0;
  const guard = guardMatches(members, rule, input.boardRates ?? ROLE_RATE);
  const order = rateOrder(members, rule, input.measuredRates ?? measured.rates);
  const drifted = RATE_ROLES.filter((role) => measured.roles[role]?.flagged);
  return {
    season: input.season,
    counting: input.counting,
    scope: {
      membersRanked: members.length,
      comparisonGames: measured.comparisonGames,
      unknownPositionGames: measured.unknownPositionGames,
      ready,
      reason: ready ? null : members.length === 0 ? "no ranked member on the board" : `fewer than ${RATE_MIN_GAMES.toLocaleString("en")} comparison games`,
    },
    constants: { ...ROLE_RATE, source: `season ${ROLE_RATE_SOURCE.season}, measured ${ROLE_RATE_SOURCE.measured} (${ROLE_RATE_SOURCE.run}), ${ROLE_RATE_SOURCE.playerGames.toLocaleString("en")} player-games` },
    /** Per role: [doubles, triples, quadras, pentas] per game, each once at its largest (the figures ROLE_RATE_SOURCE holds). */
    pool: { perGame: Object.fromEntries(RATE_ROLES.flatMap((role) => (measured.roles[role] ? [[role, measured.roles[role]!.perKind.map((x) => r(x))]] : []))) },
    measured: Object.fromEntries(
      RATE_ROLES.flatMap((role) => {
        const m = measured.roles[role];
        return m ? [[role, { games: m.games, perGame: r(m.perGame, 3), se: r(m.se, 4), constant: m.constant, drift: r(m.drift, 3), z: r(m.z, 2), flagged: m.flagged, enough: m.enough }]] : [];
      }),
    ),
    allPositions: { measured: r(measured.all, 3), constant: ROLE_RATE.ALL },
    drift: { rule: `flagged beyond ${DRIFT_SHARE * 100}% or ${DRIFT_SE} standard errors of ROLE_RATE`, flagged: drifted, proposed: drifted.length ? measured.rates : null },
    order: { ...order, rankCorrelation: r(order.rankCorrelation, 3) },
    guard,
    ...(input.champion ? { championRates: input.champion } : {}),
    ...(input.cost ? { cost: input.cost } : {}),
  };
}
export type MultikillAuditSummary = ReturnType<typeof rateAuditSummary>;
