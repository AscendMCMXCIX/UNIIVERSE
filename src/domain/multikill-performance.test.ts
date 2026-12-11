import { describe, expect, it } from "vitest";
import { COMPARISON_MIN_POOL, COMPARISON_MIN_SHARE, DEFAULT_MULTIKILL_SORT, MULTIKILL_MODES, baselineOf, isMultikillSort, memberMultikills, rankMultikills, shownFigure, sortValue, unplacedReason, type Baseline, type MemberMultikills, type PerformanceGame } from "./multikill-performance";
import type { MultikillCounts } from "./multikills";

const c = (double: number, triple = 0, quadra = 0, penta = 0): MultikillCounts => ({ double, triple, quadra, penta });
const game = (counts: MultikillCounts | null, championId = "Ahri", role: PerformanceGame["role"] = "MID"): PerformanceGame => ({ role, championId, counts });
/** Every game held to `perGame`, each champion with its own pool games. */
const flat = (perGame: number, pool: Record<string, number> = {}, fallbackPool = 100): Baseline => ({ perGame: () => perGame, poolGames: (g) => pool[g.championId ?? ""] ?? fallbackPool });
const games = (n: number, counts: MultikillCounts | null = c(0), championId = "Ahri") => Array.from({ length: n }, () => game(counts, championId));

describe("memberMultikills", () => {
  it("counts each multikill once at its largest under the nested rule, and the counters as they are under the separate one", () => {
    const g = [game(c(2, 1)), game(c(1, 1, 1, 1))];
    const nested = memberMultikills("p", g, "nested", null);
    // 2 doubles and a triple: one double, one triple; a pentakill's counters: one pentakill.
    expect(nested.events).toEqual({ double: 1, triple: 1, quadra: 0, penta: 1 });
    expect(nested.total).toBe(3);
    const separate = memberMultikills("p", g, "separate", null);
    expect(separate.events).toEqual({ double: 3, triple: 2, quadra: 1, penta: 1 });
    expect(separate.total).toBe(7);
  });

  it("leaves games without counters out of everything (never zero), but counts them as games", () => {
    const m = memberMultikills("p", [game(c(1)), game(null), game(c(0))], "nested", flat(0.5));
    expect(m).toMatchObject({ games: 3, counted: 2, total: 1, rate: 50, expected: 1, performance: 0, compared: 2 });
    const none = memberMultikills("p", [game(null)], "nested", flat(0.5));
    expect(none).toMatchObject({ games: 1, counted: 0, rate: null, performance: null, comparison: "thin", status: "not-enough" });
  });

  it("works expected, Performance and Rate out per 100 counted games", () => {
    const m = memberMultikills("p", [...games(15, c(1)), ...games(5)], "nested", flat(0.6));
    expect(m.total).toBe(15);
    expect(m.rate).toBe(75);
    expect(m.expected).toBeCloseTo(12, 10);
    // 100 × (15 − 12) ÷ 20 = 15 additional multikills per 100 games.
    expect(m.performance).toBeCloseTo(15, 10);
    // Without a baseline: Rate stands, Performance and expected do not.
    expect(memberMultikills("p", games(20, c(1)), "nested", null)).toMatchObject({ rate: 100, expected: null, performance: null, comparison: "none", compared: 0 });
  });

  it("counts a game compared from COMPARISON_MIN_POOL pool games, and needs COMPARISON_MIN_SHARE of the games compared", () => {
    expect([COMPARISON_MIN_POOL, COMPARISON_MIN_SHARE]).toEqual([25, 0.8]);
    const pool = { Ahri: COMPARISON_MIN_POOL, Zed: COMPARISON_MIN_POOL - 1 };
    const ok = memberMultikills("p", [...games(16, c(0), "Ahri"), ...games(4, c(0), "Zed")], "nested", flat(0.5, pool));
    expect(ok).toMatchObject({ compared: 16, comparison: "ok" });
    const thin = memberMultikills("p", [...games(15, c(0), "Ahri"), ...games(5, c(0), "Zed")], "nested", flat(0.5, pool));
    expect(thin).toMatchObject({ compared: 15, comparison: "thin" });
  });

  it("is ranked from 20 counted games, provisional from 10, and too few under that", () => {
    const status = (n: number) => memberMultikills("p", [...games(n), game(null)], "nested", null).status;
    expect([status(9), status(10), status(19), status(20)]).toEqual(["not-enough", "provisional", "provisional", "ranked"]);
  });
});

describe("baselineOf", () => {
  it("reads the stored table's rate in thousandths as a per-game figure, and its pool games", () => {
    const b = baselineOf({ rate: ({ championId }) => (championId === "Ahri" ? 822 : 646), poolOf: (championId) => ({ games: championId === "Ahri" ? 75 : 0, made: 0 }) });
    expect(b.perGame({ role: "MID", championId: "Ahri" })).toBeCloseTo(0.822, 10);
    expect(b.perGame({ role: "MID" })).toBeCloseTo(0.646, 10);
    expect(b.poolGames({ role: "MID", championId: "Ahri" })).toBe(75);
    expect(b.poolGames({ role: "MID", championId: null })).toBe(0);
  });
});

const row = (playerId: string, over: Partial<MemberMultikills> = {}): MemberMultikills => ({
  playerId,
  games: 30,
  counted: 30,
  events: { double: 0, triple: 0, quadra: 0, penta: 0 },
  total: 0,
  rate: 0,
  expected: 0,
  performance: 0,
  compared: 30,
  comparison: "ok",
  status: "ranked",
  ...over,
});
const names = (id: string) => id;
const order = (rows: MemberMultikills[], sort: Parameters<typeof rankMultikills>[1]) => rankMultikills(rows, sort, names).map((r) => [r.playerId, r.place, r.unplaced]);

describe("rankMultikills", () => {
  it("offers Performance (the default), Total and Rate, and the four kinds", () => {
    expect(MULTIKILL_MODES).toEqual(["performance", "total", "rate"]);
    expect(DEFAULT_MULTIKILL_SORT).toBe("performance");
    for (const s of ["performance", "total", "rate", "double", "triple", "quadra", "penta"]) expect(isMultikillSort(s)).toBe(true);
    for (const s of ["score", "", null, 3]) expect(isMultikillSort(s)).toBe(false);
  });

  it("sorts by each mode and kind, highest first", () => {
    const a = row("a", { performance: 5, rate: 40, total: 12, events: { double: 9, triple: 2, quadra: 1, penta: 0 } });
    const b = row("b", { performance: 9, rate: 30, total: 15, events: { double: 10, triple: 4, quadra: 0, penta: 1 } });
    const cc = row("c", { performance: -2, rate: 50, total: 9, events: { double: 8, triple: 1, quadra: 0, penta: 0 } });
    const rows = [a, b, cc];
    const ids = (sort: Parameters<typeof rankMultikills>[1]) => rankMultikills(rows, sort, names).map((r) => r.playerId);
    expect(ids("performance")).toEqual(["b", "a", "c"]);
    expect(ids("rate")).toEqual(["c", "a", "b"]);
    expect(ids("total")).toEqual(["b", "a", "c"]);
    expect(ids("double")).toEqual(["b", "a", "c"]);
    expect(ids("triple")).toEqual(["b", "a", "c"]);
    expect(ids("quadra")).toEqual(["a", "b", "c"]);
    expect(ids("penta")).toEqual(["b", "a", "c"]);
  });

  it("rounds halves away from zero on both sides, as Intl does, and never shows −0", () => {
    // 100 × (−0.3) / 20 is exactly −1.5: it reads −2, level with −1.6, not with −1.2.
    expect((100 * -0.3) / 20).toBe(-1.5);
    expect([0.5, -0.5, 1.5, -1.5, 2.5, -2.5, -0.4, 0.4, -1.2, -1.6].map(shownFigure)).toEqual([1, -1, 2, -2, 3, -3, 0, 0, -1, -2]);
    expect(Object.is(shownFigure(-0.4), 0)).toBe(true);
    expect(Object.is(shownFigure(-0), 0)).toBe(true);
    const ranked = rankMultikills([row("a", { performance: -1.2 }), row("b", { performance: -1.5 }), row("c", { performance: -1.6 })], "performance", names);
    expect(ranked.map((r) => [r.playerId, r.place, r.tied])).toEqual([
      ["a", 1, false],
      ["b", 2, true],
      ["c", 2, true],
    ]);
  });

  it("shares a place between figures that read the same (1, 2, 2, 4), on the figure as shown", () => {
    expect(shownFigure(10.04)).toBe(10);
    const rows = [row("a", { performance: 12 }), row("b", { performance: 10.04 }), row("c", { performance: 9.96 }), row("d", { performance: 3 })];
    const ranked = rankMultikills(rows, "performance", names);
    expect(ranked.map((r) => [r.place, r.tied])).toEqual([
      [1, false],
      [2, true],
      [2, true],
      [4, false],
    ]);
    expect(sortValue(rows[1]!, "performance")).toBe(10);
    // Totals tie on the count itself.
    expect(order([row("x", { total: 4 }), row("y", { total: 4 }), row("z", { total: 1 })], "total").map((r) => r[1])).toEqual([1, 1, 3]);
  });

  it("breaks a tie on the shown figure by more counted games, then more games, then name", () => {
    const rows = [row("b", { performance: 5, counted: 30, games: 30 }), row("a", { performance: 5, counted: 30, games: 30 }), row("c", { performance: 5, counted: 40, games: 40 }), row("d", { performance: 5, counted: 30, games: 35 })];
    expect(rankMultikills(rows, "performance", names).map((r) => r.playerId)).toEqual(["c", "d", "a", "b"]);
  });

  it("orders names on an exact tie under one fixed locale, so the server and the browser draw the same order (review M1)", () => {
    // Under Swedish collation "Ä" follows "Z"; under English it sorts with "A". The board ranks in a client component, so a
    // locale left to the runtime could order the server's HTML and the browser's render differently (a hydration mismatch).
    const seen: unknown[] = [];
    const real = String.prototype.localeCompare;
    String.prototype.localeCompare = function (this: string, that: string, locales?: Intl.LocalesArgument, options?: Intl.CollatorOptions) {
      seen.push(locales);
      return real.call(this, that, locales, options);
    };
    try {
      const nameOf = (id: string) => ({ z: "Zed", a: "Äsa" })[id]!;
      const rows = [row("z", { performance: 5, counted: 30, games: 30 }), row("a", { performance: 5, counted: 30, games: 30 })];
      expect(rankMultikills(rows, "performance", nameOf).map((r) => r.playerId)).toEqual(["a", "z"]);
    } finally {
      String.prototype.localeCompare = real;
    }
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((l) => l === "en")).toBe(true);
  });

  it("lists the unplaced after the placed: provisional, then too little comparison data, then too few games, then none counted", () => {
    const rows = [
      row("none", { counted: 0, games: 3, rate: null, performance: null, total: 0, status: "not-enough" }),
      row("few", { counted: 5, games: 5, performance: 50, status: "not-enough" }),
      row("thin", { performance: 40, comparison: "thin", compared: 10 }),
      row("prov", { counted: 12, games: 12, performance: 30, status: "provisional" }),
      row("ok", { performance: 1 }),
    ];
    expect(order(rows, "performance")).toEqual([
      ["ok", 1, null],
      ["prov", null, "provisional"],
      ["thin", null, "comparison"],
      ["few", null, "not-enough"],
      ["none", null, "no-games"],
    ]);
    // Rate needs 20 games but no comparison data; Total and the kinds place everyone with a counted game.
    expect(order(rows, "rate").map((r) => r[2])).toEqual([null, null, "provisional", "not-enough", "no-games"]);
    expect(order(rows, "total").map((r) => r[2])).toEqual([null, null, null, null, "no-games"]);
    expect(unplacedReason(rows[2]!, "rate")).toBeNull();
    expect(unplacedReason(rows[2]!, "performance")).toBe("comparison");
  });

  it("orders each unplaced group by its figure, then counted games", () => {
    const rows = [row("p1", { counted: 12, games: 12, performance: 1, status: "provisional" }), row("p2", { counted: 15, games: 15, performance: 8, status: "provisional" }), row("p3", { counted: 18, games: 18, performance: 1, status: "provisional" })];
    expect(rankMultikills(rows, "performance", names).map((r) => r.playerId)).toEqual(["p2", "p3", "p1"]);
  });
});
