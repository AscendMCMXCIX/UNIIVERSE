import { describe, expect, it } from "vitest";
import { AUDIT_PULLS, cellBand, cellPredictions, deviance, durationBand, factorCheck, fitRates, gapsWithinError, heldOutAccuracy, methodAuditSummary, pearson, performanceOrder, placesChanged, poolSize, rankCorrelation, spearmanBrown, stableHalf, subtractTotals, type FactorGroup, type MethodAuditInput, type MethodAuditMember, type PoolCell } from "./multikill-method-audit";
import type { Baseline } from "./multikill-performance";

const cell = (position: string | null, championId: string | null, half: 0 | 1, games: number, made: number, squares = made, ylny = 0): PoolCell => ({ position, championId, half, games, made, squares, ylny });

describe("bands and halves", () => {
  it("puts game lengths and cell sizes in their bands, and a match id in a stable half", () => {
    expect([1199, 1200, 1499, 1500, 1800, 2099, 2100, null].map(durationBand)).toEqual([0, 1, 1, 2, 3, 3, 4, null]);
    expect([0, 9, 10, 24, 25, 49, 50, 99, 100].map(cellBand)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4]);
    expect(stableHalf("EUW1_123")).toBe(stableHalf("EUW1_123"));
    const halves = Array.from({ length: 400 }, (_, i) => stableHalf(`EUW1_${i}`));
    const ones = halves.filter((h) => h === 1).length;
    expect(ones).toBeGreaterThan(150);
    expect(ones).toBeLessThan(250);
  });
});

describe("fitRates", () => {
  const cells = [cell("MIDDLE", "Ahri", 0, 75, 66, 100), cell("MIDDLE", "Zed", 0, 25, 4), cell("UTILITY", "Lulu", 0, 5, 0), cell("UTILITY", "Nami", 0, 95, 20), cell(null, "Lulu", 0, 4, 1), cell("MIDDLE", "Ahri", 1, 50, 10)];
  it("pulls a champion in a role towards the role's measured rate by K games, and holds an unseen one to it", () => {
    const fit = fitRates(cells, 25, 0);
    // Mid on half 0: 70 multikills in 100 games.
    expect(fit.roleRate.MID).toBeCloseTo(0.7, 10);
    expect(fit.rate("MID", "Ahri")).toBeCloseTo((66 + 25 * 0.7) / 100, 10);
    expect(fit.rate("MID", "Katarina")).toBeCloseTo(0.7, 10);
    expect(fit.games("MID", "Ahri")).toBe(75);
    // K 0 is the raw rate.
    expect(fitRates(cells, 0, 0).rate("SUPPORT", "Lulu")).toBe(0);
    // The other half and both halves differ.
    expect(fitRates(cells, 0, 1).rate("MID", "Ahri")).toBeCloseTo(0.2, 10);
    expect(fitRates(cells, 0).games("MID", "Ahri")).toBe(125);
  });
  it("holds a game with no position to its champion over every position, pulled towards the roles it was played in", () => {
    const fit = fitRates(cells, 25, 0);
    // Lulu: 9 games, 1 multikill over every position; target Support's 20/100.
    expect(fit.rate(null, "Lulu")).toBeCloseTo((1 + 25 * 0.2) / 34, 10);
    expect(fit.rate(null, null)).toBeCloseTo(fit.roleRate.ALL, 10);
  });
  it("gives a cell's variance from its sums of squares, the role's when it has under two games", () => {
    const fit = fitRates([cell("MIDDLE", "Ahri", 0, 4, 4, 8), cell("MIDDLE", "Zed", 0, 1, 2, 4)], 25);
    expect(fit.variance("MID", "Ahri")).toBeCloseTo(8 / 4 - 1, 10);
    // Zed: one game, so Mid's: 5 games, 6 multikills, 12 squares.
    expect(fit.variance("MID", "Zed")).toBeCloseTo(12 / 5 - (6 / 5) ** 2, 10);
  });
});

describe("heldOutAccuracy", () => {
  it("predicts each half from the other at every K, and is perfect on halves that agree exactly", () => {
    // Each champion makes the same per game in both halves; y is 0 or 1 so Σ y ln y = 0.
    const cells = [cell("MIDDLE", "Ahri", 0, 100, 50), cell("MIDDLE", "Ahri", 1, 100, 50), cell("UTILITY", "Lulu", 0, 100, 10), cell("UTILITY", "Lulu", 1, 100, 10)];
    const acc = heldOutAccuracy(cells);
    expect(acc.games).toBe(400);
    expect(acc.perPull.map((p) => p.pull)).toEqual([...AUDIT_PULLS]);
    const k0 = acc.perPull[0]!;
    expect(k0.ratio).toBeCloseTo(1, 10);
    expect(acc.byRole.MID!.ratio).toBeCloseTo(1, 10);
    expect(acc.byQuintile).toHaveLength(5);
    expect(acc.byQuintile.reduce((n, q) => n + q.games, 0)).toBe(400);
    expect(acc.byCellBand[">=100"]!.games).toBe(400);
    // The deviance at K 0 is the halves' own (no pull adds error here): 2 × (0 − O ln μ − O + G μ) per cell.
    const own = 2 * (2 * (-50 * Math.log(0.5) - 50 + 50) + 2 * (-10 * Math.log(0.1) - 10 + 10));
    expect(k0.deviancePerGame).toBeCloseTo(own / 400, 10);
  });
  it("floors a zero prediction before its logarithm", () => {
    expect(Number.isFinite(deviance(10, 2, 0, 0))).toBe(true);
  });
  it("finds a champion the halves disagree on over-predicted from one side and under-predicted from the other", () => {
    const cells = [cell("TOP", "Garen", 0, 50, 5), cell("TOP", "Garen", 1, 50, 25), cell("TOP", "Darius", 0, 50, 15), cell("TOP", "Darius", 1, 50, 15)];
    const acc = heldOutAccuracy(cells);
    const k0 = acc.perPull.find((p) => p.pull === 0)!;
    const k100 = acc.perPull.find((p) => p.pull === 100)!;
    expect(k0.observed).toBe(60);
    // Pulling towards the role helps on noisy cells.
    expect(k100.deviancePerGame).toBeLessThan(k0.deviancePerGame);
  });
});

describe("factorCheck", () => {
  const groups = (lengthEffect: boolean): FactorGroup[] =>
    ([0, 1] as const).flatMap((half) =>
      [0, 4].map((band) => {
        const f = lengthEffect ? (band === 0 ? 0.5 : 1.5) : 1;
        return { queueId: 420, band, half, games: 100, made: 50 * f, expectedIn: 50, expectedOut: 50, expectedFull: 50 };
      }),
    );
  it("measures each factor on the fitting half and lowers the held-out deviance when game length matters", () => {
    const check = factorCheck(groups(true), { deviance: 100, games: 400 });
    expect(check.bandFactors).toEqual({ "<20": 0.5, ">=35": 1.5 });
    expect(check.queueFactors).toEqual({ "420": 1 });
    expect(check.gain.band).toBeGreaterThan(0);
    expect(check.gain.queue).toBeCloseTo(0, 10);
    expect(check.byBand["<20"]!.ratio).toBeCloseTo(0.5, 10);
    expect(Object.keys(check.byBand)).toEqual(["<20", ">=35"]);
  });
  it("changes nothing when the factors are all one", () => {
    const check = factorCheck(groups(false), { deviance: 100, games: 400 });
    expect(check.deviancePerGame).toEqual({ base: 0.25, queue: 0.25, band: 0.25, both: 0.25 });
  });
});

describe("pool size, predictions and leave-one-out totals", () => {
  it("counts the pool by role, its cells and their sizes", () => {
    const size = poolSize([cell("MIDDLE", "Ahri", 0, 20, 1), cell("MIDDLE", "Ahri", 1, 10, 1), cell("UTILITY", "Lulu", 0, 9, 0), cell(null, "Lulu", 0, 3, 0), cell("TOP", null, 0, 2, 0)]);
    expect(size).toMatchObject({ games: 44, noChampion: 2, byRole: { MID: 30, SUPPORT: 9, none: 3 }, cells: 2, cellsAtLeast: { "10": 1, "25": 1, "50": 0, "100": 0 } });
    expect(size.shareInCells25).toBeCloseTo(30 / 39, 10);
  });
  it("lists the pool's roles in the board's order, none last, whatever order the statement's rows come in (Database tests at defdaf7)", () => {
    const cells = [cell("UTILITY", "Lulu", 0, 9, 0), cell(null, "Lulu", 0, 3, 0), cell("MIDDLE", "Ahri", 0, 20, 1), cell("TOP", "Garen", 1, 4, 1)];
    for (const rows of [cells, [...cells].reverse()]) expect(Object.keys(poolSize(rows).byRole)).toEqual(["TOP", "MID", "SUPPORT", "none"]);
  });
  it("predicts each cell on its own half, from the other and from the whole pool, once per position, champion and half", () => {
    const p = cellPredictions([cell("MIDDLE", "Ahri", 0, 100, 80), cell("MIDDLE", "Ahri", 1, 100, 40), cell("", "Ahri", 0, 1, 0), cell(null, "Ahri", 0, 1, 0)]);
    expect(p).toHaveLength(3);
    const a0 = p.find((x) => x.position === "MIDDLE" && x.half === 0)!;
    expect(a0.muIn).toBeGreaterThan(a0.muOut);
    expect(a0.muFull).toBeCloseTo(0.6, 1);
  });
  it("takes a member's matches away from the pool's totals, dropping emptied cells", () => {
    const full = [{ position: "MIDDLE", championId: "Ahri", games: 10, nested: 5, separate: 6 }, { position: "TOP", championId: "Garen", games: 3, nested: 1, separate: 1 }];
    const minus = [{ position: "MIDDLE", championId: "Ahri", games: 4, nested: 2, separate: 2 }, { position: "TOP", championId: "Garen", games: 3, nested: 1, separate: 1 }];
    expect(subtractTotals(full, minus)).toEqual([{ position: "MIDDLE", championId: "Ahri", games: 6, nested: 3, separate: 4 }]);
  });
});

describe("statistics", () => {
  it("correlates, corrects for halves, and counts the pairs", () => {
    expect(pearson([1, 2, 3], [2, 4, 6])).toBeCloseTo(1, 10);
    expect(pearson([1, 1, 1], [1, 2, 3])).toBeNull();
    expect(spearmanBrown(0.5)).toBeCloseTo(2 / 3, 10);
    expect(spearmanBrown(null)).toBeNull();
    expect(rankCorrelation([[1, 10], [2, 20], [3, 30], [null, 5]])).toEqual({ rho: 1, n: 3 });
    expect(gapsWithinError([{ performance: 10, se: 3 }, { performance: 8, se: 3 }, { performance: 0, se: 1 }])).toEqual({ pairs: 2, withinError: 1 });
    expect(placesChanged(["a", "b", "c"], ["b", "a", "c"])).toBe(2);
  });
});

describe("methodAuditSummary", () => {
  const counts = (d: number) => ({ double: d, triple: 0, quadra: 0, penta: 0 });
  // Each member's own baseline (the board's leave-one-out, and the one rebuilt now: the same here); the shared one makes more on Support.
  const board: Baseline = { perGame: (g) => (g.role === "SUPPORT" ? 0.1 : 0.5), poolGames: () => 40 };
  const member = (id: string, n: number, rate: number, role: "MID" | "SUPPORT" = "MID"): MethodAuditMember => ({
    id,
    games: Array.from({ length: n }, (_, i) => ({ matchId: `EUW1_${id}_${i}`, role, championId: role === "MID" ? "Ahri" : "Lulu", queueId: 420, durationS: 1700, counts: counts(i < n * rate ? 1 : 0) })),
    oldScore: Math.round(100 * rate),
    oldRanked: n >= 20,
    baseline: board,
    leaveOneOut: board,
  });
  const shared: Baseline = { perGame: (g) => (g.role === "SUPPORT" ? 0.15 : 0.5), poolGames: () => 40 };
  const cells = [cell("MIDDLE", "Ahri", 0, 100, 50, 60), cell("MIDDLE", "Ahri", 1, 100, 50, 60), cell("UTILITY", "Lulu", 0, 100, 10), cell("UTILITY", "Lulu", 1, 100, 10)];
  const members = [member("secret-a", 40, 0.6), member("secret-b", 30, 0.3, "SUPPORT"), member("secret-c", 12, 0.9)];
  const input: MethodAuditInput = {
    season: 16,
    counting: "nested",
    rule: "nested",
    members,
    nameOf: (id) => `Name ${id}`,
    board: shared,
    fresh: shared,
    variance: () => 0.25,
    cells,
    factorGroups: [],
    availability: { seasonGames: 82, allMembersSeasonGames: 82, withCounters: 82, withoutCounters: 0, noPosition: 0, matchesWithTwoOrMoreMembers: 0, duplicatePlayerMatchOnBoard: 0, rawAccountRows: 82, playerMatchPairs: 82, linkedAccountDuplicates: 0, emptyPuuidRows: 0, poolRowsWithoutMemberRow: 0, poolRowsWhereRecordHasNoMember: 0, matchesWithoutCounters: 0 },
    cost: { totalMs: 1 },
  };
  const summary = methodAuditSummary(input);
  it("labels members P1… in Performance order, with their figures and standard errors", () => {
    expect(performanceOrder(members, "nested", (id) => id)).toEqual(["secret-b", "secret-a", "secret-c"]);
    expect(summary.figures.map((f) => [f.label, f.place, f.unplaced])).toEqual([
      ["P1", 1, null],
      ["P2", 2, null],
      ["P3", null, "provisional"],
    ]);
    // secret-b: 9 of 30 Support games against 0.1 a game: (9 − 3) ÷ 30 → +20 per 100; SE 100 × √(30 × 0.25) ÷ 30.
    expect(summary.figures[0]).toMatchObject({ counted: 30, total: 9, rate: 30, expected: 3, performance: 20, comparedShare: 1, status: "ranked", comparison: "ok" });
    expect(summary.figures[0]!.se).toBeCloseTo((100 * Math.sqrt(7.5)) / 30, 2);
    expect(summary.figures[0]!.sePoisson).toBeCloseTo((100 * Math.sqrt(3)) / 30, 2);
    expect(summary.coverage.overall).toMatchObject({ counted: 82, "25": 1, "100": 0 });
    expect(summary.reliability.adjacentGaps.pairs).toBe(1);
    expect(summary.bias.placesChangedFromOldScore).toEqual({ members: 2, changed: 2 });
  });
  it("reports the board's figure on each member's own (leave-one-out) baseline, the delta from leave-one-out rebuilt now 0, and the shared baseline beside it", () => {
    const b = summary.figures[0]!;
    expect([b.performance, b.leaveOneOut, b.leaveOneOutDelta]).toEqual([20, 20, 0]);
    // The shared baseline makes 0.15 a Support game: (9 − 4.5) ÷ 30 → +15 per 100.
    expect(b.sharedBaseline).toBe(15);
    expect(summary.leaveOneOut).toMatchObject({ members: 3, maxAbsDelta: 0, sharedShiftMaxAbs: 5, storedVsFreshMaxAbs: 0 });
  });
  it("gives the same answer, every key in the same order, whatever order the statement's rows come in (Database tests at defdaf7: the pool's roles came back in another order)", () => {
    const groups: FactorGroup[] = [
      { queueId: 420, band: 1, half: 0, games: 60, made: 30, expectedIn: 28.1, expectedOut: 29.3, expectedFull: 28.7 },
      { queueId: 420, band: 1, half: 1, games: 60, made: 27, expectedIn: 29.4, expectedOut: 28.2, expectedFull: 28.7 },
      { queueId: 440, band: 3, half: 0, games: 40, made: 22, expectedIn: 19.6, expectedOut: 20.9, expectedFull: 20.1 },
      { queueId: 440, band: 3, half: 1, games: 40, made: 18, expectedIn: 20.7, expectedOut: 19.4, expectedFull: 20.1 },
      { queueId: null, band: null, half: 0, games: 10, made: 3, expectedIn: 4.2, expectedOut: 3.9, expectedFull: 4 },
    ];
    const asRead = JSON.stringify(methodAuditSummary({ ...input, factorGroups: groups }));
    expect(JSON.stringify(methodAuditSummary({ ...input, cells: [...cells].reverse(), factorGroups: [...groups].reverse() }))).toBe(asRead);
    expect(JSON.stringify(methodAuditSummary({ ...input, cells: [cells[2]!, cells[0]!, cells[3]!, cells[1]!], factorGroups: [groups[4]!, groups[2]!, groups[0]!, groups[3]!, groups[1]!] }))).toBe(asRead);
  });
  it("prints no id, name or match id, and no champion", () => {
    const text = JSON.stringify(summary);
    expect(text).not.toMatch(/secret|Name |EUW1_|Ahri|Lulu/);
  });
});
