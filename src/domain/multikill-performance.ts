import type { GameRole } from "./season-stats";
import type { MultikillCounts } from "./multikills";
import { MULTIKILL_KEYS, MULTIKILL_PROVISIONAL_GAMES, MULTIKILL_RANKED_GAMES, multikillEvents, totalMultikills, type CountingRule, type MultikillKey } from "./multikill-score";
import type { ChampionRateTable } from "./multikill-champion-rates";

/*
  The Multikills board (the owner's redesign of 10 Dec 2026, which retired the 100-based score):
  each member's multikills this season, and three ways to rank them.

    Total        every multikill, each once at its largest (a pentakill is one multikill, not also
                 a double, a triple and a quadra), double to penta, with no kind weighted above
                 another.
    Rate         multikills per 100 counted games: 100 × total ÷ games.
    Performance  additional multikills per 100 games against the same champions in the same roles:
                 100 × (total − expected) ÷ games, where `expected` adds up, over the member's own
                 games, what the comparison pool made per game on that game's champion in the
                 position Riot recorded (the Baseline: domain/multikill-champion-rates). +12 is
                 twelve more multikills every 100 games than the pool made on the same picks.

  The comparison pool never holds a member (server/leaderboards/multikill-rates-store, readPoolTotals
  excludes every member account), and each member is compared with that pool less every pool row in
  the matches they played (leave-one-out, the owner's rule of 10 Dec 2026: "Players must not be able
  to influence their own comparison baseline"; domain/multikill-champion-rates, leaveOneOutRates):
  their allies and opponents are in the pool, so their own games would otherwise move it.

  Places need enough games (20 counted games for Rate and Performance, MULTIKILL_RANKED_GAMES; 10 to
  19 are listed without a place). Performance also needs enough comparison data: a game counts as
  compared when its champion in its position has COMPARISON_MIN_POOL pool games or more, and a member
  is placed only when at least COMPARISON_MIN_SHARE of their counted games are compared. Below that
  the board says "not enough comparison data" rather than inventing a precise figure. Total and the
  four kinds rank everyone with a counted game: they are counts, not estimates.

  Games whose record carries no counters are left out of everything (never read as zero). Pure
  functions; nothing here reads anything.
*/

/** A champion in a position needs this many comparison games before a game on it counts as compared. */
export const COMPARISON_MIN_POOL = 25;
/** A member's Performance is placed only when this share of their counted games is compared. */
export const COMPARISON_MIN_SHARE = 0.8;

/** What each game is compared with: the pool's multikills per game for its champion in its position, and how many pool games that rests on. */
export interface Baseline {
  /** Multikills per game (each once at its largest) the pool made on this champion in this position. */
  perGame(game: { role: GameRole | null; championId?: string | null }): number;
  /** Pool games behind that figure (zero: none, the role's figure stands in). */
  poolGames(game: { role: GameRole | null; championId?: string | null }): number;
}

export interface PerformanceGame {
  role: GameRole | null;
  championId?: string | null;
  /** Riot's counters for the game; null when the record has none (left out, never zero). */
  counts: MultikillCounts | null;
}

export type ComparisonState = "ok" | "thin" | "none";

export interface MemberMultikills {
  playerId: string;
  /** Season games, with or without counters. */
  games: number;
  /** Games whose record carries the counters: every figure comes from these. */
  counted: number;
  /** Each multikill once at its largest, by kind. */
  events: MultikillCounts;
  total: number;
  /** Multikills per 100 counted games; null without a counted game. */
  rate: number | null;
  /** Multikills the pool made on the same champions and roles over these games; null without a baseline. */
  expected: number | null;
  /** Additional multikills per 100 games: 100 × (total − expected) ÷ counted; null without a baseline or a counted game. */
  performance: number | null;
  /** Counted games whose champion in its position has COMPARISON_MIN_POOL pool games or more. */
  compared: number;
  /** ok: enough of the games are compared; thin: too few are; none: no baseline could be read. */
  comparison: ComparisonState;
  status: "ranked" | "provisional" | "not-enough";
}

const zero = (): MultikillCounts => ({ double: 0, triple: 0, quadra: 0, penta: 0 });

/** One member's figures over their season games, under the counting rule the board reads. */
export function memberMultikills(playerId: string, games: readonly PerformanceGame[], rule: CountingRule, baseline: Baseline | null): MemberMultikills {
  const events = zero();
  let counted = 0;
  let expected = 0;
  let compared = 0;
  for (const g of games) {
    if (!g.counts) continue;
    counted += 1;
    const e = multikillEvents(g.counts, rule);
    for (const k of MULTIKILL_KEYS) events[k] += e[k];
    if (baseline) {
      expected += baseline.perGame(g);
      if (baseline.poolGames(g) >= COMPARISON_MIN_POOL) compared += 1;
    }
  }
  const total = totalMultikills(events);
  const rate = counted > 0 ? (100 * total) / counted : null;
  const performance = baseline && counted > 0 ? (100 * (total - expected)) / counted : null;
  const comparison: ComparisonState = !baseline ? "none" : counted > 0 && compared / counted >= COMPARISON_MIN_SHARE ? "ok" : "thin";
  const status = counted >= MULTIKILL_RANKED_GAMES ? "ranked" : counted >= MULTIKILL_PROVISIONAL_GAMES ? "provisional" : "not-enough";
  return { playerId, games: games.length, counted, events, total, rate, expected: baseline ? expected : null, performance, compared, comparison, status };
}

/** The board's three modes; the four kinds sort the table on their own as well. */
export const MULTIKILL_MODES = ["performance", "total", "rate"] as const;
export type MultikillMode = (typeof MULTIKILL_MODES)[number];
export type MultikillSort = MultikillMode | MultikillKey;
export const DEFAULT_MULTIKILL_SORT: MultikillSort = "performance";

export const isMultikillSort = (v: unknown): v is MultikillSort => typeof v === "string" && ((MULTIKILL_MODES as readonly string[]).includes(v) || (MULTIKILL_KEYS as readonly string[]).includes(v));

/**
 * A figure as the page shows it: a whole number (11 Dec 2026: the margins of error, several per 100
 * games for most members, make a decimal false precision). Places and ties read this, so two rows
 * that read the same share a place. Never −0: a figure that rounds to nothing reads 0, unsigned.
 */
export const shownFigure = (v: number) => Math.sign(v) * Math.round(Math.abs(v)) || 0;

/** Why a row has no place under this sort (null: it has one). */
export type Unplaced = null | "provisional" | "not-enough" | "comparison" | "no-games";

/** What the board ranks and draws: a member's figures without what only the server's checks read (`expected`, `compared`). */
export type MultikillFigures = Omit<MemberMultikills, "expected" | "compared">;

/** A member's figures with their place under a sort. */
export type PlacedMultikills<T extends MultikillFigures = MemberMultikills> = T & {
  place: number | null;
  tied: boolean;
  unplaced: Unplaced;
};

/** The figures the page sends to the browser (expected and compared stay on the server: the board draws neither). A smaller payload, not a privacy measure: expected follows from the others, and none of them is personal data. */
export function multikillFigures({ expected: _expected, compared: _compared, ...figures }: MemberMultikills): MultikillFigures {
  return figures;
}

/** What a sort ranks by (null: nothing to rank by for this member). */
export function sortValue(m: MultikillFigures, sort: MultikillSort): number | null {
  if (sort === "performance") return m.performance === null ? null : shownFigure(m.performance);
  if (sort === "rate") return m.rate === null ? null : shownFigure(m.rate);
  if (m.counted === 0) return null;
  return sort === "total" ? m.total : m.events[sort];
}

/** Why a member has no place under a sort, or null when they have one. */
export function unplacedReason(m: MultikillFigures, sort: MultikillSort): Unplaced {
  if (m.counted === 0) return "no-games";
  if (sort === "performance" || sort === "rate") {
    if (m.status !== "ranked") return m.status;
    if (sort === "performance" && m.comparison !== "ok") return "comparison";
  }
  return null;
}

const UNPLACED_ORDER: Unplaced[] = [null, "provisional", "comparison", "not-enough", "no-games"];

/**
 * The board under one sort: placed members by the figure as shown (highest first), more counted games
 * first on a tie, then by name; equal shown figures share a place (1, 2, 2, 4). Then the members
 * without a place: too few games for a rate (10 to 19, then fewer), or too little comparison data,
 * each group by its figure where it has one, then by counted games, then by name.
 */
export function rankMultikills<T extends MultikillFigures>(rows: readonly T[], sort: MultikillSort, nameOf: (id: string) => string): PlacedMultikills<T>[] {
  const withReason = rows.map((m) => ({ m, reason: unplacedReason(m, sort), value: sortValue(m, sort) }));
  const order = (a: (typeof withReason)[number], b: (typeof withReason)[number]) =>
    UNPLACED_ORDER.indexOf(a.reason) - UNPLACED_ORDER.indexOf(b.reason) ||
    (b.value ?? -Infinity) - (a.value ?? -Infinity) ||
    b.m.counted - a.m.counted ||
    b.m.games - a.m.games ||
    nameOf(a.m.playerId).localeCompare(nameOf(b.m.playerId), "en");
  const sorted = withReason.sort(order);
  const placed = sorted.filter((x) => x.reason === null);
  return sorted.map((x) => {
    if (x.reason !== null) return { ...x.m, place: null, tied: false, unplaced: x.reason };
    const first = placed.findIndex((p) => p.value === x.value);
    const tied = placed.filter((p) => p.value === x.value).length > 1;
    return { ...x.m, place: first + 1, tied, unplaced: null };
  });
}

/** The baseline the stored champion rates give (domain/multikill-champion-rates): each game's champion in its position, and the pool games behind it. */
export function baselineOf(table: Pick<ChampionRateTable, "rate" | "poolOf">): Baseline {
  return {
    perGame: (g) => table.rate({ role: g.role, championId: g.championId ?? null }) / 1000,
    poolGames: (g) => table.poolOf(g.championId ?? null, g.role).games,
  };
}
