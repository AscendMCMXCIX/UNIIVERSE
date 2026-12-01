import { describe, expect, it } from "vitest";
import { CHAMPION_RATE_PULL, CHAMPION_RATES_FORMAT, buildChampionRates, championRateTable, pulledRate, storedRatesUsable, type PoolTotals } from "./multikill-champion-rates";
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
    expect(storedRatesUsable({ ...stored, format: 0 as unknown as 1 }, 16, "nested")).toBe(false);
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
