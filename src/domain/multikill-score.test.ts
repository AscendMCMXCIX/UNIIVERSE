import { describe, expect, it } from "vitest";
import type { GameRole } from "./season-stats";
import type { MultikillCounts } from "./multikills";
import {
  MULTIKILL_CUSHION,
  RATE_ROLES,
  ROLE_RATE,
  ROLE_RATE_SOURCE,
  breaksNestedOrder,
  countingEvidenceOf,
  mostOfKind,
  mostPlayedRole,
  multikillEvents,
  rankMultikillScores,
  readCountingRule,
  roleOfPosition,
  scoreMember,
  shownScore,
  type MemberScore,
  type ScoreGame,
} from "./multikill-score";

/*
  The multikill score (1 Dec 2026, the owner's request): M multikills, each once at its largest,
  against A, the average for the roles played over as many games (ROLE_RATE per game, rounded to one
  decimal), as 100 × (M + 20) ÷ (A + 20). The worked rows are docs/TEAM_LEADERBOARDS.md's, with the
  rates measured on production on 27 Nov 2026.
*/

const mk = (double: number, triple = 0, quadra = 0, penta = 0): MultikillCounts => ({ double, triple, quadra, penta });
/** `n` games on one role, each with the counts `perGame` gives (null: no counts on the record). */
const games = (n: number, role: GameRole | null, perGame: (i: number) => MultikillCounts | null): ScoreGame[] => Array.from({ length: n }, (_, i) => ({ role, counts: perGame(i) }));
/** `n` games on one role holding these multikills (each once, at its largest), one to a game from the first, as nested counters record them. */
function nestedGames(n: number, role: GameRole | null, events: MultikillCounts): ScoreGame[] {
  const list: Array<keyof MultikillCounts> = [...Array(events.penta).fill("penta"), ...Array(events.quadra).fill("quadra"), ...Array(events.triple).fill("triple"), ...Array(events.double).fill("double")];
  if (list.length > n) throw new Error("more multikills than games");
  return games(n, role, (i) => {
    const kind = list[i];
    if (!kind) return mk(0);
    // Nested: a larger multikill also counts every smaller one.
    return { double: mk(1), triple: mk(1, 1), quadra: mk(1, 1, 1), penta: mk(1, 1, 1, 1) }[kind];
  });
}

describe("the role averages (ROLE_RATE)", () => {
  it("are the audit's measured multikills per game, each kind added up, to three decimals: Top 0.448, Jungle 0.673, Mid 0.646, Bottom 0.960, Support 0.145", () => {
    for (const role of RATE_ROLES) {
      const sum = ROLE_RATE_SOURCE.perKind[role].reduce((s, x) => s + x, 0);
      expect(ROLE_RATE[role], role).toBe(Math.round(sum * 1000) / 1000);
    }
    expect([ROLE_RATE.TOP, ROLE_RATE.JUNGLE, ROLE_RATE.MID, ROLE_RATE.ADC, ROLE_RATE.SUPPORT]).toEqual([0.448, 0.673, 0.646, 0.96, 0.145]);
  });

  it("hold a game with no position to every position's rate: the mean of the five (one of each per side), 0.574", () => {
    const mean = RATE_ROLES.reduce((s, r) => s + ROLE_RATE_SOURCE.perKind[r].reduce((a, x) => a + x, 0), 0) / RATE_ROLES.length;
    expect(ROLE_RATE.ALL).toBe(Math.round(mean * 1000) / 1000);
    expect(ROLE_RATE.ALL).toBe(0.574);
  });

  it("say where they come from: season 16, measured 27 Nov 2026 by Data jobs run 45983330118 over 21,799 player-games", () => {
    expect(ROLE_RATE_SOURCE).toMatchObject({ season: 16, measured: "27 Nov 2026", run: "Data jobs 45983330118", playerGames: 21_799 });
    // A rarer kind is rarer in every role; a pentakill never more common than a quadra.
    for (const role of RATE_ROLES) {
      const [d, t, q, p] = ROLE_RATE_SOURCE.perKind[role];
      expect(d > t && t > q && q >= p, role).toBe(true);
    }
  });

  it("the cushion is 20 multikills", () => {
    expect(MULTIKILL_CUSHION).toBe(20);
  });
});

describe("how Riot counts: read from the stored games", () => {
  it("nested when 20+ games have a triple and none breaks the nested order; a stray record (1 in 400) cannot flip it", () => {
    expect(readCountingRule({ withTriple: 20, outOfOrder: 0 })).toEqual({ rule: "nested", shown: true, evidence: { withTriple: 20, outOfOrder: 0 } });
    expect(readCountingRule({ withTriple: 400, outOfOrder: 1 })).toMatchObject({ rule: "nested", shown: true });
  });

  it("separate when 10% or more of the games with a triple break the nested order (40 of 400)", () => {
    expect(readCountingRule({ withTriple: 400, outOfOrder: 40 })).toMatchObject({ rule: "separate", shown: true });
  });

  it("assumed nested, and said to be assumed, with fewer than 20 games with a triple or an unclear 1–10% (19 games; 20 of 400)", () => {
    expect(readCountingRule({ withTriple: 19, outOfOrder: 10 })).toMatchObject({ rule: "nested", shown: false });
    expect(readCountingRule({ withTriple: 400, outOfOrder: 20 })).toMatchObject({ rule: "nested", shown: false });
  });

  it("knows which counters nested counting could never give, and counts them in a set of games", () => {
    expect(breaksNestedOrder(mk(0, 1))).toBe(true); // a triple without a double
    expect(breaksNestedOrder(mk(1, 1, 2))).toBe(true);
    expect(breaksNestedOrder(mk(1, 1, 1, 2))).toBe(true);
    expect(breaksNestedOrder(mk(0), 3)).toBe(true); // a largest multikill of 3 and no double
    expect(breaksNestedOrder(mk(1, 0), 4)).toBe(true);
    expect(breaksNestedOrder(mk(1, 1, 0), 5)).toBe(true);
    expect(breaksNestedOrder(mk(2, 1, 1, 1), 5)).toBe(false);
    expect(breaksNestedOrder(mk(0), 1)).toBe(false);
    expect(countingEvidenceOf([{ counts: mk(2, 1, 1, 1), largest: 5 }, { counts: mk(0, 1) }, { counts: null }, { counts: mk(1) }])).toEqual({ withTriple: 2, outOfOrder: 1 });
  });

  it("reads Riot's positions and the demo's role names", () => {
    expect(roleOfPosition("MIDDLE")).toBe("MID");
    expect(roleOfPosition("UTILITY")).toBe("SUPPORT");
    expect(roleOfPosition("BOTTOM")).toBe("ADC");
    expect(roleOfPosition("SUPPORT")).toBe("SUPPORT");
    expect(roleOfPosition("")).toBeNull();
    expect(roleOfPosition(null)).toBeNull();
  });
});

describe("each multikill once, at its largest", () => {
  it("nested {2, 1, 1, 1} is one double that stopped there and one pentakill", () => {
    expect(multikillEvents(mk(2, 1, 1, 1), "nested")).toEqual(mk(1, 0, 0, 1));
  });

  it("nested {3, 1, 0, 0} is two doubles and a triple; separate counters are already one each", () => {
    expect(multikillEvents(mk(3, 1), "nested")).toEqual(mk(2, 1));
    expect(multikillEvents(mk(3, 1), "separate")).toEqual(mk(3, 1));
  });

  it("never goes below zero on counters out of the nested order", () => {
    expect(multikillEvents(mk(0, 1), "nested")).toEqual(mk(0, 1));
  });

  it("a pentakill counts once, not four times: the same games score the same under either rule, read correctly", () => {
    const asNested = games(30, "MID", (i) => (i === 0 ? mk(1, 1, 1, 1) : i < 10 ? mk(1) : mk(0)));
    const asSeparate = games(30, "MID", (i) => (i === 0 ? mk(0, 0, 0, 1) : i < 10 ? mk(1) : mk(0)));
    const a = scoreMember("a", asNested, "nested");
    const b = scoreMember("a", asSeparate, "separate");
    expect(a.events).toEqual(mk(9, 0, 0, 1));
    expect(b.events).toEqual(mk(9, 0, 0, 1));
    expect(a.made).toBe(10);
    expect(b.made).toBe(10);
    expect(a.score).toBe(b.score);
    // The page still has Riot's own counters (data-riot); the score never counts the penta's smaller kills.
    expect(a.counts).toEqual(mk(10, 1, 1, 1));
    expect(scoreMember("a", asNested, "separate").made, "nested counters read as separate would count the penta four times").toBe(13);
  });
});

describe("the score: 100 × (multikills + 20) ÷ (role average + 20)", () => {
  /** The worked rows: [player, role, games, 2/3/4/5× each once, made, role average, score, luck]. */
  const ROWS: Array<[string, GameRole, number, MultikillCounts, number, number, number, number]> = [
    ["C", "SUPPORT", 280, mk(44, 4, 1, 0), 49, 40.6, 114, 11],
    ["G", "ADC", 24, mk(17, 3, 1, 1), 22, 23.0, 98, 11],
    ["A", "ADC", 240, mk(150, 25, 5, 1), 181, 230.4, 80, 6],
    ["B", "MID", 310, mk(160, 26, 5, 1), 192, 200.3, 96, 6],
  ];
  for (const [who, role, n, events, made, average, score, luck] of ROWS)
    it(`worked row ${who}: ${n} ${role} games, ${made} multikills against ${average} → ${score}, luck ±${luck}`, () => {
      const s = scoreMember(who, nestedGames(n, role, events), "nested");
      expect(s.events).toEqual(events);
      expect(s.made).toBe(made);
      expect(s.average).toBe(average);
      expect(s.roles).toEqual([{ role, games: n, rate: ROLE_RATE[role], average: Math.round(n * ROLE_RATE[role] * 1000) / 1000 }]);
      expect(shownScore(s.score!)).toBe(score);
      // The breakdown's third line, worked as a reader would: it gives the score shown.
      expect(Math.round((100 * (made + 20)) / (average + 20))).toBe(score);
      expect(s.luck).toBe(luck);
      expect(Math.round((100 * Math.sqrt(average)) / (average + 20))).toBe(luck);
      expect(s.status).toBe("ranked");
    });

  it("C, 280 Support games: 49 against 280 × 0.145 = 40.6 → 100 × 69 ÷ 60.6 = 114 (a support is held to supports' multikills, not a mid's)", () => {
    const support = scoreMember("c", nestedGames(280, "SUPPORT", mk(44, 4, 1)), "nested");
    const asMid = scoreMember("c", nestedGames(280, "MID", mk(44, 4, 1)), "nested");
    expect(shownScore(support.score!)).toBe(114);
    // The same 49 multikills over 280 Mid games: 280 × 0.646 = 180.9 → 100 × 69 ÷ 200.9 = 34.
    expect(asMid.average).toBe(180.9);
    expect(shownScore(asMid.score!)).toBe(34);
  });

  it("a flex player is held to each game's own role: 60 Mid and 40 Top games give 38.76 + 17.92 = 56.7, and 60 multikills score 104", () => {
    const s = scoreMember("f", [...nestedGames(60, "MID", mk(30, 6)), ...nestedGames(40, "TOP", mk(20, 3, 1))], "nested");
    expect(s.made).toBe(60);
    expect(s.roles).toEqual([
      { role: "MID", games: 60, rate: 0.646, average: 38.76 },
      { role: "TOP", games: 40, rate: 0.448, average: 17.92 },
    ]);
    expect(s.average).toBe(56.7);
    expect(shownScore(s.score!)).toBe(104);
    // Not the same as holding every game to the most-played role (100 Mid games: 64.6 → 95).
    expect(shownScore(scoreMember("f", nestedGames(100, "MID", mk(50, 9, 1)), "nested").score!)).toBe(95);
  });

  it("a game with no position recorded is held to every position's rate (0.574): 30 Mid and 5 unknown give 19.38 + 2.87 = 22.3", () => {
    const s = scoreMember("u", [...nestedGames(30, "MID", mk(15, 2)), ...nestedGames(5, null, mk(3))], "nested");
    expect(s.roles).toEqual([
      { role: "MID", games: 30, rate: 0.646, average: 19.38 },
      { role: null, games: 5, rate: 0.574, average: 2.87 },
    ]);
    expect(s.average).toBe(22.3);
    expect(s.played).toEqual({ roles: { MID: 30 }, unknown: 5 });
    expect(shownScore(s.score!)).toBe(Math.round((100 * (20 + 20)) / (22.3 + 20)));
  });

  it("rounds the role average to one decimal first: 25 Mid games are 16.15 → 16.2, and 20 multikills score 110 (111 from 16.15 unrounded)", () => {
    const s = scoreMember("r", nestedGames(25, "MID", mk(18, 2)), "nested");
    expect(s.average).toBe(16.2);
    expect(shownScore(s.score!)).toBe(110);
    expect(Math.round((100 * 40) / (16.15 + 20))).toBe(111);
    // 24 Bottom games: 23.04 → 23.0, as the breakdown shows it.
    expect(scoreMember("r", nestedGames(24, "ADC", mk(1)), "nested").average).toBe(23);
  });

  it("exactly the average makes 100, whatever the role and games", () => {
    expect(shownScore(scoreMember("x", nestedGames(200, "MID", mk(110, 15, 4)), "nested").score!)).toBe(Math.round((100 * (129 + 20)) / (129.2 + 20)));
    expect(shownScore(scoreMember("x", nestedGames(200, "MID", mk(110, 15, 4)), "nested").score!)).toBe(100);
    expect(shownScore(scoreMember("x", nestedGames(200, "SUPPORT", mk(26, 3)), "nested").score!)).toBe(100);
  });

  it("one more multikill moves a 20-game mid about 3 points and a 300-game mid about 0.5: one lucky game cannot decide the board", () => {
    const step = (n: number) => scoreMember("m", nestedGames(n, "MID", mk(Math.round(n * 0.6) + 1)), "nested").score! - scoreMember("m", nestedGames(n, "MID", mk(Math.round(n * 0.6))), "nested").score!;
    expect(step(20)).toBeCloseTo(100 / (12.9 + 20), 6);
    expect(step(20)).toBeGreaterThan(2.9);
    expect(step(300)).toBeCloseTo(100 / (193.8 + 20), 6);
    expect(step(300)).toBeLessThan(0.5);
  });

  it("games without counts are left out, never counted as zero: 18 of 36 games give the score of those 18 alone", () => {
    const withGaps = [...nestedGames(18, "MID", mk(12, 2)), ...games(18, "MID", () => null)];
    const s = scoreMember("g", withGaps, "nested");
    expect(s.games).toBe(36);
    expect(s.counted).toBe(18);
    expect(s.score).toBe(scoreMember("g", nestedGames(18, "MID", mk(12, 2)), "nested").score);
  });

  it("20+ games with counts are ranked, 10–19 provisional, fewer (or none) have no score shown", () => {
    expect(scoreMember("a", nestedGames(20, "TOP", mk(5)), "nested").status).toBe("ranked");
    expect(scoreMember("a", nestedGames(19, "TOP", mk(5)), "nested").status).toBe("provisional");
    expect(scoreMember("a", nestedGames(10, "TOP", mk(5)), "nested").status).toBe("provisional");
    expect(scoreMember("a", nestedGames(3, "TOP", mk(3)), "nested").status).toBe("not-enough");
    const none = scoreMember("a", games(5, "TOP", () => null), "nested");
    expect(none).toMatchObject({ counted: 0, score: null, luck: null, status: "not-enough", average: 0 });
  });

  it("the luck shrinks as games rise and is wider where a role makes fewer multikills", () => {
    const luck = (n: number, role: GameRole) => scoreMember("l", nestedGames(n, role, mk(0)), "nested").luck!;
    expect(luck(20, "MID")).toBe(11); // 100 × √12.9 ÷ 32.9
    expect(luck(300, "MID")).toBe(7); // 100 × √193.8 ÷ 213.8
    expect(luck(300, "SUPPORT")).toBeGreaterThan(luck(300, "MID"));
  });

  it("measured rates can stand in for ROLE_RATE (the audit's new order), rounded the same way", () => {
    const measured = { ...ROLE_RATE, MID: 0.7 };
    const s = scoreMember("m", nestedGames(100, "MID", mk(70)), "nested", measured);
    expect(s.average).toBe(70);
    expect(s.roles[0]!.rate).toBe(0.7);
    expect(shownScore(s.score!)).toBe(100);
  });
});

describe("the score's fairness, simulated (seeded)", () => {
  let seed = 20261201;
  const rnd = () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const poisson = (l: number) => {
    const limit = Math.exp(-l);
    let k = 0;
    let p = 1;
    do {
      k += 1;
      p *= rnd();
    } while (p > limit);
    return k - 1;
  };
  /** A mid making multikills at `ratio` × Mid's average over `n` games, as separate counters (each once). */
  const member = (id: string, n: number, ratio = 1): MemberScore => {
    const made = poisson(ROLE_RATE.MID * n * ratio);
    // Spread over the games as doubles (separate counters: each once), however many there are.
    return scoreMember(id, games(n, "MID", (i) => mk(Math.floor(made / n) + (i < made % n ? 1 : 0))), "separate");
  };

  it("centres members at exactly the average on 100, the score's spread at about its luck (20 and 300 games)", () => {
    for (const n of [20, 300]) {
      const scores = Array.from({ length: 2000 }, (_, i) => member(`m${i}`, n).score!);
      const mean = scores.reduce((a, c) => a + c, 0) / scores.length;
      const sd = Math.sqrt(scores.reduce((a, c) => a + (c - mean) ** 2, 0) / scores.length);
      expect(Math.abs(mean - 100), `${n} games: mean`).toBeLessThan(1);
      expect(Math.abs(sd - member("x", n).luck!), `${n} games: spread against the luck shown`).toBeLessThan(1.5);
    }
  });

  it("with equal skill, four 20-game and four 300-game mids: a 20-game member takes first place at most 70% of the time (no bias: 50%; a shorter record is noisier, so some excess stays)", () => {
    const GAMES = [20, 20, 20, 20, 300, 300, 300, 300];
    let short = 0;
    const boards = 2000;
    for (let b = 0; b < boards; b++) {
      const board = rankMultikillScores(
        GAMES.map((n, i) => member(`m${i}`, n)),
        (id) => id,
      );
      if (board[0]!.counted === 20) short += 1;
    }
    expect(short / boards).toBeLessThanOrEqual(0.7);
    expect(short / boards).toBeGreaterThan(0.5);
  });

  it("a truly 30%-better mid climbs toward 130 as games rise, never past it on average", () => {
    const mean = (n: number) => Array.from({ length: 600 }, (_, i) => member(`b${i}`, n, 1.3).score!).reduce((a, c) => a + c, 0) / 600;
    const [m20, m100, m300] = [mean(20), mean(100), mean(300)];
    expect(m20).toBeGreaterThan(108);
    expect(m100).toBeGreaterThan(m20);
    expect(m300).toBeGreaterThan(m100);
    expect(m300).toBeLessThan(130);
  });
});

describe("the board", () => {
  const score = (playerId: string, value: number | null, counted: number, status: MemberScore["status"]) => ({ playerId, games: counted, counted, score: value, status });

  it("ranks by the score as shown; equal shown scores share a place (124.4 and 123.6 are both 124), more games first, then the name; provisional after every ranked member; too few games last", () => {
    const board = rankMultikillScores(
      [score("low", 90, 50, "ranked"), score("prov", 180, 15, "provisional"), score("a", 124.4, 40, "ranked"), score("b", 123.6, 80, "ranked"), score("c", 123.5, 80, "ranked"), score("few", 200, 3, "not-enough")],
      (id) => id,
    );
    expect(board.map((r) => [r.playerId, r.place, r.tied])).toEqual([
      ["b", 1, true],
      ["c", 1, true],
      ["a", 1, true],
      ["low", 4, false],
      ["prov", null, false],
      ["few", null, false],
    ]);
  });

  it("two real members a hair apart share a place when they read the same", () => {
    // 49 against 40.6 (113.86) and 50 against 41.6 (113.64): both 114.
    const a = scoreMember("a", nestedGames(280, "SUPPORT", mk(44, 4, 1)), "nested");
    const b = scoreMember("b", nestedGames(287, "SUPPORT", mk(45, 4, 1)), "nested");
    expect(b.average).toBe(41.6);
    const board = rankMultikillScores([a, b], (id) => id);
    expect(board.map((r) => [r.playerId, r.place, r.tied, shownScore(r.score!)])).toEqual([
      ["b", 1, true, 114],
      ["a", 1, true, 114],
    ]);
  });
});

describe("most of each kind", () => {
  it("counts each multikill once, at its largest, and a shared record names every holder", () => {
    const s = [
      { playerId: "a", events: mk(30, 4, 1, 0) },
      { playerId: "b", events: mk(12, 4, 0, 1) },
      { playerId: "c", events: mk(2) },
    ];
    expect(mostOfKind(s, "double")).toEqual({ count: 30, holders: ["a"] });
    expect(mostOfKind(s, "triple")).toEqual({ count: 4, holders: ["a", "b"] });
    expect(mostOfKind(s, "penta")).toEqual({ count: 1, holders: ["b"] });
    expect(mostOfKind([{ playerId: "c", events: mk(2) }], "penta")).toBeNull();
  });
});

describe("the most-played role over the score's games", () => {
  it("is the position with the most games, with every position's games (Top-to-Support on a tie of shares), the unknown last", () => {
    expect(mostPlayedRole({ roles: { TOP: 51, MID: 7 }, unknown: 2 })).toEqual({ kind: "role", role: "TOP", games: 51, total: 60, rows: [{ role: "TOP", games: 51 }, { role: "MID", games: 7 }, { role: null, games: 2 }] });
  });

  it("is a split when two or more positions share the most games: none is picked, never the role a member chose", () => {
    expect(mostPlayedRole({ roles: { MID: 9, TOP: 9, ADC: 2 }, unknown: 0 })).toEqual({ kind: "split", roles: ["TOP", "MID"], games: 9, total: 20, rows: [{ role: "TOP", games: 9 }, { role: "MID", games: 9 }, { role: "ADC", games: 2 }] });
  });

  it("is unknown when no game recorded a position", () => {
    expect(mostPlayedRole({ roles: {}, unknown: 21 })).toEqual({ kind: "unknown", games: 0, total: 21, rows: [{ role: null, games: 21 }] });
    // More unknown games than any one position: the known position is still the most played of the positions.
    expect(mostPlayedRole({ roles: { SUPPORT: 3 }, unknown: 30 }).kind).toBe("role");
  });
});
