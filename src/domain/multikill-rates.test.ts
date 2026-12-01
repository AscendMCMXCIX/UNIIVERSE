import { describe, expect, it } from "vitest";
import type { MultikillCounts } from "./multikills";
import { ROLE_RATE, scoreMember, shownScore, type ScoreGame } from "./multikill-score";
import { DRIFT_SE, DRIFT_SHARE, RATE_MIN_GAMES, formulaScore, guardMatches, label, measureRoleRates, rateAuditSummary, rateOrder, spearman, type AuditMember, type PositionTotals } from "./multikill-rates";

/*
  The role averages' check (Data jobs multikill-audit): ROLE_RATE measured again from a SUM and a
  COUNT per position, its drift (more than 5% or 2 standard errors), the order with the measured
  rates under labels, and the guard that the board's scores are the formula's.
*/

const mk = (double: number, triple = 0, quadra = 0, penta = 0): MultikillCounts => ({ double, triple, quadra, penta });
/** A position's totals at a rate of `perGame` multikills a game (all doubles, one a game), as the statement returns them. */
const at = (position: string | null, games: number, perGame: number): PositionTotals => {
  const made = Math.round(games * perGame);
  return { position, games, events: mk(made), sumSquares: made };
};
const PRODUCTION = [at("TOP", 4400, 0.448), at("JUNGLE", 4400, 0.673), at("MIDDLE", 4400, 0.646), at("BOTTOM", 4400, 0.96), at("UTILITY", 4400, 0.145)];
const games = (n: number, role: ScoreGame["role"], made: number): ScoreGame[] => Array.from({ length: n }, (_, i) => ({ role, counts: i < made ? mk(1) : mk(0) }));
const member = (id: string, g: ScoreGame[]): AuditMember => ({ id, games: g, shown: shownScore(scoreMember(id, g, "separate").score!) });

describe("the measured role rates", () => {
  it("are each role's multikills per game from the SUM and COUNT per position (Riot's names and the demo's), with no drift at ROLE_RATE", () => {
    const m = measureRoleRates([...PRODUCTION, at("MID", 100, 0.646), at(null, 50, 0.5), at("", 10, 0.5)]);
    expect(m.comparisonGames).toBe(22_160);
    expect(m.unknownPositionGames).toBe(60);
    expect(m.roles.MID!.games).toBe(4500);
    expect(m.roles.MID!.perGame).toBeCloseTo(0.646, 3);
    for (const role of ["TOP", "JUNGLE", "MID", "ADC", "SUPPORT"] as const) expect(m.roles[role]!.flagged, role).toBe(false);
    expect(m.all).toBeCloseTo(0.574, 3);
    expect(m.rates).toEqual(ROLE_RATE);
  });

  it("gives each kind per game and a standard error from the sum of squares", () => {
    // 1,000 games: 400 with one double, 50 with a triple (each once), 10 with two doubles (2² = 4 each).
    const m = measureRoleRates([{ position: "TOP", games: 1000, events: mk(420, 50), sumSquares: 400 + 50 + 40 }]);
    const top = m.roles.TOP!;
    expect(top.perGame).toBeCloseTo(0.47, 6);
    expect(top.perKind).toEqual([0.42, 0.05, 0, 0]);
    const variance = (490 - 1000 * 0.47 ** 2) / 999;
    expect(top.se).toBeCloseTo(Math.sqrt(variance / 1000), 8);
    expect(top.enough).toBe(true);
  });

  it(`flags a role more than ${DRIFT_SHARE * 100}% from ROLE_RATE, or more than ${DRIFT_SE} standard errors`, () => {
    // Mid 6% high on few games (under 2 SE): flagged by the 5% rule.
    const small = measureRoleRates([at("MIDDLE", 300, 0.646 * 1.06)]).roles.MID!;
    expect(Math.abs(small.z!)).toBeLessThan(2);
    expect(small.flagged).toBe(true);
    // Support 4% low over 40,000 games (over 2 SE): flagged by the standard errors.
    const big = measureRoleRates([at("UTILITY", 40_000, 0.145 * 0.96)]).roles.SUPPORT!;
    expect(Math.abs(big.drift)).toBeLessThan(0.05);
    expect(Math.abs(big.z!)).toBeGreaterThan(2);
    expect(big.flagged).toBe(true);
    // Top 2% high on 2,000 games: neither.
    expect(measureRoleRates([at("TOP", 2000, 0.448 * 1.02)]).roles.TOP!.flagged).toBe(false);
  });

  it(`proposes three-decimal rates, keeping ROLE_RATE for a role under ${RATE_MIN_GAMES.toLocaleString("en")} games; every position is the mean of the five`, () => {
    const m = measureRoleRates([at("TOP", 2000, 0.5), at("JUNGLE", 999, 0.9), at("MIDDLE", 4400, 0.646), at("BOTTOM", 4400, 0.96), at("UTILITY", 4400, 0.145)]);
    expect(m.rates.TOP).toBe(0.5);
    expect(m.rates.JUNGLE).toBe(ROLE_RATE.JUNGLE);
    expect(m.roles.JUNGLE!.enough).toBe(false);
    expect(m.rates.ALL).toBe(Math.round(((0.5 + 0.673 + 0.646 + 0.96 + 0.145) / 5) * 1000) / 1000);
  });
});

describe("the guard and the new order", () => {
  const board = [member("m1", games(100, "SUPPORT", 14)), member("m2", games(60, "MID", 45)), member("m3", games(200, "ADC", 180)), member("m4", games(40, "TOP", 15))].sort((a, b) => b.shown - a.shown);

  it("works the score out again by the formula alone, equal to scoreMember's for every member", () => {
    expect(formulaScore(games(280, "SUPPORT", 49), "separate")).toEqual({ made: 49, average: 40.6, score: 114 });
    // Nested counters: a pentakill once.
    expect(formulaScore([{ role: "MID", counts: mk(1, 1, 1, 1) }, ...games(24, "MID", 0)], "nested")).toEqual({ made: 1, average: 16.2, score: 58 });
    expect(formulaScore(games(5, "MID", 0).map((g) => ({ ...g, counts: null })), "nested")).toBeNull();
    expect(guardMatches(board, "separate")).toEqual({ matches: true, checked: 4, different: 0 });
    expect(guardMatches([{ ...board[0]!, shown: board[0]!.shown + 1 }, ...board.slice(1)], "separate")).toEqual({ matches: false, checked: 4, different: 1 });
  });

  it("with the constants, keeps the board's order; with a role's rate changed, says who would move, under labels only", () => {
    const same = rateOrder(board, "separate", ROLE_RATE);
    expect(same.board.map((b) => b.label)).toEqual(["A", "B", "C", "D"]);
    expect(same.measured.map((b) => b.label)).toEqual(["A", "B", "C", "D"]);
    expect(same).toMatchObject({ sameFirst: true, moved: 0, rankCorrelation: 1 });
    // Supports' rate halved: the support climbs.
    const changed = rateOrder(board, "separate", { ...ROLE_RATE, SUPPORT: 0.0725 });
    const support = board.findIndex((m) => m.id === "m1");
    expect(changed.measured[0]!.label).toBe(label(support));
    expect(changed.moved).toBeGreaterThan(0);
    expect(JSON.stringify(changed)).not.toMatch(/m\d/);
  });

  it("labels A … Z, then AA", () => {
    expect([label(0), label(25), label(26), label(27)]).toEqual(["A", "Z", "AA", "AB"]);
    expect(spearman([1, 2, 3], [3, 2, 1])).toBe(-1);
    expect(spearman([1, 2], [1, 2])).toBeNull();
  });

  it("the summary prints rates, counts, drift and labels: no member id", () => {
    const s = rateAuditSummary({ season: 16, counting: "nested", measured: measureRoleRates(PRODUCTION), members: board, rule: "separate" });
    expect(s.scope).toMatchObject({ membersRanked: 4, comparisonGames: 22_000, ready: true, reason: null });
    expect(s.guard.matches).toBe(true);
    expect(s.drift.flagged).toEqual([]);
    expect(s.drift.proposed).toBeNull();
    expect(Object.keys(s.measured)).toEqual(["TOP", "JUNGLE", "MID", "ADC", "SUPPORT"]);
    expect(s.pool.perGame.MID).toEqual([0.6459, 0, 0, 0]);
    expect(s.constants.source).toBe("season 16, measured 27 Nov 2026 (Data jobs 45983330118), 21,799 player-games");
    expect(JSON.stringify(s)).not.toMatch(/"m\d"/);
    const thin = rateAuditSummary({ season: 16, counting: "nested", measured: measureRoleRates([at("TOP", 500, 0.4)]), members: board, rule: "separate" });
    expect(thin.scope).toMatchObject({ ready: false, reason: "fewer than 1,000 comparison games" });
  });

  it("with the champion rates: the guard works each score out with what the board held its games to, and the summary says the rates' pool, cells, K and age (counts only)", () => {
    // Each game held to 0.5 a game, whatever its role: the board's scores on that basis.
    const flat = () => 500;
    const members = board.map((m) => ({ ...m, shown: Math.round(scoreMember(m.id, m.games, "separate", flat).score!) })).sort((a, b) => b.shown - a.shown);
    const champion = { basis: "champion" as const, stored: true, poolGames: 21_000, cells: 640, pull: 25, computedAt: "2026-12-01T03:00:00.000Z", ageHours: 9 };
    const s = rateAuditSummary({ season: 16, counting: "nested", measured: measureRoleRates(PRODUCTION), members, rule: "separate", boardRates: flat, measuredRates: flat, champion });
    expect(s.guard).toEqual({ matches: true, checked: 4, different: 0 });
    expect(s.order.sameFirst).toBe(true);
    expect(s.championRates).toEqual(champion);
    // Against ROLE_RATE the same shown scores do not reproduce: the guard is reading the champion basis.
    expect(rateAuditSummary({ season: 16, counting: "nested", measured: measureRoleRates(PRODUCTION), members, rule: "separate" }).guard.matches).toBe(false);
  });
});
