import { describe, expect, it } from "vitest";
import { CHAMPION_RATE_PULL, CHAMPION_RATES_FORMAT, buildChampionRates, championRateTable, leaveOneOutRates, ownMatchCounts, ownMatchesStale, ownRowsOf, poolTotalsOf, pulledRate, storedRatesUsable, subtractTotals, type PoolTotals } from "./multikill-champion-rates";
import { baselineOf, memberMultikills, rankMultikills, type PerformanceGame } from "./multikill-performance";
import { ROLE_RATE, scoreMember, type ScoreGame } from "./multikill-score";
import { formulaScore, guardMatches } from "./multikill-rates";
import type { MultikillCounts } from "./multikills";

/*
  The multikill score's champion rates (1 Dec 2026, the owner's decision: fair across champions and
  roles; docs/TEAM_LEADERBOARDS.md, "The multikill score"): each game held to its champion in its
  position over the comparison pool, pulled towards its role's rate by K pool games, the role's rate
  where the pool has none, the champion over every position for a game with none. Worked examples
  with K 25 (CHAMPION_RATE_PULL, chosen with the seeded simulation).
*/

const NOW = new Date(Date.UTC(2026, 11, 1, 12));
const ZERO: MultikillCounts = { double: 0, triple: 0, quadra: 0, penta: 0 };
/** `n` games on one champion and position, `made` of them with one double each (each multikill once). */
const games = (n: number, role: ScoreGame["role"], championId: string | null, made = 0): ScoreGame[] => Array.from({ length: n }, (_, i) => ({ role, championId, counts: i < made ? { ...ZERO, double: 1 } : { ...ZERO } }));
const POOL: PoolTotals[] = [
  // Katarina in Mid: 75 pool games, 66 multikills (nested; 70 read as separate counters).
  { position: "MIDDLE", championId: "Katarina", games: 75, nested: 66, separate: 70 },
  // Lulu in Support: 5 games, none.
  { position: "UTILITY", championId: "Lulu", games: 5, nested: 0, separate: 0 },
  // Thresh in Support: 400 games, 48 multikills.
  { position: "UTILITY", championId: "Thresh", games: 400, nested: 48, separate: 50 },
  // Katarina with no position recorded: only her rate over every position counts them.
  { position: null, championId: "Katarina", games: 5, nested: 4, separate: 4 },
  // A player with no champion recorded counts nowhere.
  { position: "TOP", championId: null, games: 9, nested: 9, separate: 9 },
];
const stored = buildChampionRates(POOL, { season: 16, rule: "nested", now: NOW, current: true });
const table = championRateTable(stored);

describe("the champion rates", () => {
  it("pull a champion's rate in a position towards its role's by K pool games: Katarina in Mid (66 + 25 × 0.646) ÷ (75 + 25) = 0.822", () => {
    expect(CHAMPION_RATE_PULL).toBe(25);
    expect(pulledRate(75, 66, "MID")).toBe(822);
    expect(table.rate({ role: "MID", championId: "Katarina" })).toBe(822);
  });

  it("keep a champion seen in few pool games close to its role: Lulu in Support, 5 games with none, (0 + 25 × 0.145) ÷ 30 = 0.121", () => {
    expect(table.rate({ role: "SUPPORT", championId: "Lulu" })).toBe(121);
    // …and one seen in hundreds close to its own: Thresh, 48 in 400 (0.120 a game) → (48 + 3.625) ÷ 425 = 0.121.
    expect(table.rate({ role: "SUPPORT", championId: "Thresh" })).toBe(Math.round((1000 * (48 + 25 * 0.145)) / 425));
  });

  it("hold a champion-position the pool has not seen to its role's rate: exactly ROLE_RATE", () => {
    expect(table.rate({ role: "TOP", championId: "Ahri" })).toBe(448);
    expect(table.rate({ role: "ADC", championId: null })).toBe(960);
    expect(table.rate({ role: "JUNGLE", championId: undefined })).toBe(673);
  });

  it("hold a game with no position to its champion over every position (ALL), pulled towards the role rates of the positions the pool plays it in", () => {
    // Katarina over every position: her 75 Mid games and 5 with none, 70 multikills, pulled towards Mid's 0.646 (her only known
    // position) → (70 + 25 × 0.646) ÷ 105 = 0.820.
    expect(table.rate({ role: null, championId: "Katarina" })).toBe(Math.round((1000 * (70 + 25 * 0.646)) / 105));
    // Lulu, a support champion seen in 5 games: towards Support's 0.145, not every position's 0.574 → 3.625 ÷ 30 = 0.121.
    expect(table.rate({ role: null, championId: "Lulu" })).toBe(121);
    // A champion the pool never saw: every position's rate.
    expect(table.rate({ role: null, championId: "Ahri" })).toBe(574);
    // Seen only with no position: towards every position's rate.
    const unplaced = championRateTable(buildChampionRates([{ position: "", championId: "Zed", games: 10, nested: 8, separate: 8 }], { season: 16, rule: "nested", now: NOW, current: true }));
    expect(unplaced.rate({ role: null, championId: "Zed" })).toBe(Math.round((1000 * (8 + 25 * 0.574)) / 35));
    expect(unplaced.rate({ role: "MID", championId: "Zed" })).toBe(646);
  });

  it("count the multikills under the board's counting rule: separate counters give Katarina 70 in Mid", () => {
    const separate = championRateTable(buildChampionRates(POOL, { season: 16, rule: "separate", now: NOW, current: true }));
    expect(separate.rate({ role: "MID", championId: "Katarina" })).toBe(pulledRate(75, 70, "MID"));
  });

  it("store anonymous counts per champion and position only: the pool's size, the champion-positions, K, the rule and when", () => {
    expect(stored).toMatchObject({ format: CHAMPION_RATES_FORMAT, season: 16, pull: 25, rule: "nested", computedAt: NOW.toISOString(), current: true, poolGames: 485 });
    expect(stored.rows).toEqual([
      ["MID", "Katarina", 75, 66, 822],
      ["SUPPORT", "Lulu", 5, 0, 121],
      ["SUPPORT", "Thresh", 400, 48, 121],
      ["ALL", "Katarina", 80, 70, 820],
      ["ALL", "Lulu", 5, 0, 121],
      ["ALL", "Thresh", 400, 48, 121],
    ]);
    expect(table.cells).toBe(3);
    expect(table.poolOf("Katarina", "MID")).toEqual({ games: 75, made: 66 });
    expect(table.poolOf("Ahri", "TOP")).toEqual({ games: 0, made: 0 });
  });

  it("are used as stored only for their own season, this format and K, and the board's counting rule; otherwise worked out again", () => {
    expect(storedRatesUsable(stored, 16, "nested")).toBe(true);
    expect(storedRatesUsable(stored, 17, "nested")).toBe(false);
    expect(storedRatesUsable(stored, 16, "separate")).toBe(false);
    expect(storedRatesUsable({ ...stored, pull: 50 }, 16, "nested")).toBe(false);
    expect(storedRatesUsable({ ...stored, format: 1 as unknown as 2 }, 16, "nested")).toBe(false);
    expect(storedRatesUsable(null, 16, "nested")).toBe(false);
  });

  it("can be pulled towards other role rates (the audit's new order): each worked out again from the stored counts", () => {
    const measured = { ...ROLE_RATE, MID: 0.7 };
    const again = championRateTable(stored, measured);
    expect(again.rate({ role: "MID", championId: "Katarina" })).toBe(Math.round((1000 * (66 + 25 * 0.7)) / 100));
    expect(again.rate({ role: "MID", championId: "Ahri" })).toBe(700);
    expect(again.rate({ role: null, championId: "Katarina" })).toBe(Math.round((1000 * (70 + 25 * 0.7)) / 105));
  });
});

describe("the score with the champion rates", () => {
  it("a Katarina mid's 80 multikills in 100 games: against 100 × 0.822 = 82.2 → 100 × 100 ÷ 102.2 = 98, where the role average alone (64.6) gave 118", () => {
    const g = games(100, "MID", "Katarina", 80);
    const withChampions = scoreMember("kat", g, "nested", table.rate);
    expect(withChampions.average).toBe(82.2);
    expect(Math.round(withChampions.score!)).toBe(98);
    const roleOnly = scoreMember("kat", g, "nested");
    expect(roleOnly.average).toBe(64.6);
    expect(Math.round(roleOnly.score!)).toBe(118);
  });

  it("a support on low-multikill champions is held to them: 280 Thresh games, 49 multikills, 280 × 0.121 = 33.9 → 100 × 69 ÷ 53.9 = 128", () => {
    const g = games(280, "SUPPORT", "Thresh", 49);
    const s = scoreMember("c", g, "nested", table.rate);
    expect(s.average).toBe(Math.round((280 * table.rate({ role: "SUPPORT", championId: "Thresh" })) / 100) / 10);
    expect(Math.round(s.score!)).toBe(Math.round((100 * 69) / (s.average + 20)));
  });

  it("gives the breakdown a line per position: the games' rates added up and their rate a game, adding up to the total", () => {
    const g = [...games(60, "MID", "Katarina", 40), ...games(40, "TOP", "Ahri", 10), ...games(5, null, "Katarina", 2)];
    const s = scoreMember("flex", g, "nested", table.rate);
    // Mid: 60 × 0.822 = 49.32; Top (no pool games): 40 × 0.448 = 17.92; no position: 5 × 0.820 = 4.1 → 71.34 → 71.3.
    expect(s.roles).toEqual([
      { role: "MID", games: 60, rate: 0.822, average: 49.32 },
      { role: "TOP", games: 40, rate: 0.448, average: 17.92 },
      { role: null, games: 5, rate: 0.82, average: 4.1 },
    ]);
    expect(s.average).toBe(71.3);
  });

  it("matches the formula worked out again by the audit's guard", () => {
    const members = [
      { id: "a", games: games(100, "MID", "Katarina", 80), shown: 98 },
      { id: "b", games: [...games(30, "SUPPORT", "Lulu", 6), ...games(10, "SUPPORT", "Thresh", 1)], shown: 0 },
    ];
    members[1]!.shown = Math.round(scoreMember("b", members[1]!.games, "nested", table.rate).score!);
    expect(formulaScore(members[0]!.games, "nested", table.rate)).toEqual({ made: 80, average: 82.2, score: 98 });
    expect(guardMatches(members, "nested", table.rate)).toEqual({ matches: true, checked: 2, different: 0 });
    // The role averages alone would not give the board's scores: the guard says so.
    expect(guardMatches(members, "nested").matches).toBe(false);
  });

  it("with no pool games at all, is the role-average score exactly", () => {
    const empty = championRateTable(buildChampionRates([], { season: 17, rule: "nested", now: NOW, current: true }));
    const g = [...games(25, "MID", "Ahri", 20), ...games(5, "JUNGLE", "Viego", 3)];
    expect(scoreMember("x", g, "nested", empty.rate)).toEqual(scoreMember("x", g, "nested"));
  });
});

describe("each member's leave-one-out baseline (the owner's rule of 10 Dec 2026: nobody influences their own comparison)", () => {
  it("rebuilds the stored rows exactly from what is stored (the pool's totals by role, a champion's games with no position from its ALL row)", () => {
    const again = buildChampionRates(poolTotalsOf(stored), { season: 16, rule: "nested", now: NOW, current: true });
    expect(again.rows).toEqual(stored.rows);
    expect(again.poolGames).toBe(stored.poolGames);
  });

  it("stores a member's own rows by role, positions Riot names two ways merged, under the stored rule", () => {
    const own = ownRowsOf(
      [
        { position: "MIDDLE", championId: "Katarina", games: 20, nested: 18, separate: 19 },
        { position: "MID", championId: "Katarina", games: 2, nested: 1, separate: 1 },
        { position: null, championId: "Katarina", games: 1, nested: 1, separate: 1 },
        { position: "TOP", championId: null, games: 4, nested: 4, separate: 4 },
      ],
      "nested",
    );
    expect(own).toEqual([
      [null, "Katarina", 1, 1],
      ["MID", "Katarina", 22, 19],
    ]);
  });

  it("is the pool less the member's own rows, rebuilt the board's way: the same as working the rates out on that pool", () => {
    const withOwn = buildChampionRates(POOL, { season: 16, rule: "nested", now: NOW, current: true, own: { kat: [["MID", "Katarina", 50, 50], [null, "Katarina", 5, 4]], none: [] } });
    const loo = leaveOneOutRates(withOwn, "kat")!;
    const direct = buildChampionRates(subtractTotals(POOL, [{ position: "MIDDLE", championId: "Katarina", games: 50, nested: 50, separate: 50 }, { position: null, championId: "Katarina", games: 5, nested: 4, separate: 4 }]), { season: 16, rule: "nested", now: NOW, current: true });
    expect(loo.rows).toEqual(direct.rows);
    // Katarina in Mid: 25 games and 16 multikills left → (16 + 25 × 0.646) ÷ 50; her games with no position all left the pool.
    expect(championRateTable(loo).rate({ role: "MID", championId: "Katarina" })).toBe(pulledRate(25, 16, "MID"));
    expect(championRateTable(loo).poolOf("Katarina", null)).toEqual({ games: 25, made: 16 });
    // A member with nothing of their own in the pool: the pool as it is. A member with no entry: none, never the shared rates.
    expect(leaveOneOutRates(withOwn, "none")!.rows).toEqual(withOwn.rows);
    expect(leaveOneOutRates(withOwn, "linked-since")).toBeNull();
    const t = championRateTable(withOwn);
    expect(t.forMember("linked-since")).toBeNull();
    expect(t.forMember("kat")!.rate({ role: "MID", championId: "Katarina" })).toBe(pulledRate(25, 16, "MID"));
    // Worked out once per stored season on this instance.
    expect(t.forMember("kat")).toBe(championRateTable(withOwn).forMember("kat"));
  });

  it("matters where a member's own games dominate the pool: their teammates and opponents on their champion lower it, and leave-one-out removes that", () => {
    // Ahri in Mid: 60 pool games, 50 of them in Dom's own matches, where Dom's lane opponents on Ahri made almost nothing (5 of
    // 50: Dom wins the lane); the other 10 games made 9. Shared, Ahri's rate is pulled down by Dom's own matches.
    const pool: PoolTotals[] = [
      { position: "MIDDLE", championId: "Ahri", games: 60, nested: 14, separate: 14 },
      { position: "UTILITY", championId: "Lulu", games: 200, nested: 30, separate: 30 },
    ];
    const rates = buildChampionRates(pool, { season: 16, rule: "nested", now: NOW, current: true, own: { dom: [["MID", "Ahri", 50, 5]], sup: [] } });
    const t = championRateTable(rates);
    const domGames: PerformanceGame[] = Array.from({ length: 40 }, (_, i) => ({ role: "MID", championId: "Ahri", counts: { double: i < 24 ? 1 : 0, triple: 0, quadra: 0, penta: 0 } }));
    const shared = memberMultikills("dom", domGames, "nested", baselineOf(t));
    const own = memberMultikills("dom", domGames, "nested", baselineOf(t.forMember("dom")!));
    // Shared: (14 + 25 × 0.646) ÷ 85 = 0.355 a game; without Dom's matches: (9 + 25 × 0.646) ÷ 35 = 0.719.
    expect(t.rate({ role: "MID", championId: "Ahri" })).toBe(pulledRate(60, 14, "MID"));
    expect(t.forMember("dom")!.rate({ role: "MID", championId: "Ahri" })).toBe(pulledRate(10, 9, "MID"));
    expect(shared.performance!).toBeCloseTo(100 * (24 - 40 * 0.355) / 40, 6);
    expect(own.performance!).toBeCloseTo(100 * (24 - 40 * 0.719) / 40, 6);
    // Dom's own matches had lifted him by over 36 per 100; his comparison coverage falls too (10 Ahri games left, under 25).
    expect(shared.performance! - own.performance!).toBeGreaterThan(36);
    expect([shared.comparison, own.comparison]).toEqual(["ok", "thin"]);
    // A support beside him keeps the pool as it is.
    expect(t.forMember("sup")!.rate({ role: "SUPPORT", championId: "Lulu" })).toBe(t.rate({ role: "SUPPORT", championId: "Lulu" }));
    expect(rankMultikills([own], "performance", (id) => id)[0]!.unplaced).toBe("comparison");
  });
});

describe("when a past season's leave-one-out is worked out again (ownMatchesStale)", () => {
  const games = [
    { playerId: "p1", matchId: "m1" },
    { playerId: "p1", matchId: "m1" }, // a second account in the same match counts once
    { playerId: "p1", matchId: "m2" },
    { playerId: "p2", matchId: "m2" },
    { playerId: "gone", matchId: "m3" },
  ];
  const at = (matches: Record<string, number> | undefined, own: Record<string, []>) => ({ ...buildChampionRates([], { season: 16, rule: "nested", now: new Date(0), current: false, own }), ...(matches ? { matches } : {}) });

  it("counts each member's distinct matches, members only", () => {
    expect(ownMatchCounts(games, ["p1", "p2", "p3"])).toEqual({ p1: 2, p2: 1 });
  });

  it("keeps a season whose members' matches are as stored", () => {
    expect(ownMatchesStale(at({ p1: 2, p2: 1 }, { p1: [], p2: [], p3: [] }), { p1: 2, p2: 1 })).toBe(false);
  });

  it("works it out again for a member linked since (no own rows), an account added (more matches), a member gone, or rates stored without counts", () => {
    expect(ownMatchesStale(at({ p1: 2 }, { p1: [] }), { p1: 2, p2: 1 })).toBe(true);
    expect(ownMatchesStale(at({ p1: 2, p2: 1 }, { p1: [] }), { p1: 2, p2: 1 })).toBe(true);
    expect(ownMatchesStale(at({ p1: 2, p2: 1 }, { p1: [], p2: [] }), { p1: 3, p2: 1 })).toBe(true);
    expect(ownMatchesStale(at({ p1: 2, p2: 1 }, { p1: [], p2: [] }), { p1: 2 })).toBe(true);
    expect(ownMatchesStale(at(undefined, { p1: [], p2: [] }), { p1: 2, p2: 1 })).toBe(true);
  });
});
