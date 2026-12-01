import { describe, expect, it } from "vitest";
import { MULTIKILL_CUSHION as CUSHION, ROLE_RATE } from "@/domain/multikill-score";
import {
  averageFrom,
  breakdownKeyboardVerdicts,
  breakdownVerdicts,
  eventsOf,
  MULTIKILL_BASIS,
  MULTIKILL_CUSHION,
  MULTIKILL_HEADS,
  MULTIKILL_LEGEND_PARTS,
  MULTIKILL_ROLE_LABEL,
  MULTIKILL_ROLE_RATES,
  multikillVerdicts,
  roleLabelNamed,
  scoreFrom,
  type BreakdownFocusRead,
  type MultikillBoardRead,
  type MultikillBreakdownRead,
  type MultikillRowRead,
} from "../../../scripts/multikill-facts.mjs";

/*
  The Production check's multikill facts (scripts/multikill-facts.mjs): the readings below are a
  table and a Score's breakdown as the check's own reader sees them (1 Dec 2026: the multikills made
  against the average for the same champions and roles, 100 × (made + 20) ÷ (avg + 20); the role
  averages alone where the champion rates could not be read, said so). The facts pass on them, fail
  the regressions they exist for, and only warn where a team's data cannot show them (or the board
  fell back to the role averages).
*/

/**
 * A row whose shown counts (penta … double) are each multikill once, on `games` of one role at `rate` a game (the champion rates'
 * mean over those games): its part the games' rates added up in thousandths; its Riot counters nested, its score its own.
 */
const row = (place: number, counts: number[], role: keyof typeof MULTIKILL_ROLE_RATES, games: number, rate: number, o: Partial<MultikillRowRead> = {}): MultikillRowRead => {
  const [p, q, t, d] = counts as [number, number, number, number];
  const made = p + q + t + d;
  const parts = [{ role, games, rate: null, thousandths: games * Math.round(rate * 1000) }];
  const average = averageFrom(parts);
  const score = scoreFrom({ made, average, cushion: 20 });
  return { status: "ranked", place, score, shown: String(score), counts, cells: [...counts], drawn: [true, true, true, true], made, madeCell: made, average, averageCell: average, parts, counted: games, games, riot: [d + t + q + p, t + q + p, q + p, p], leader: place === 1, crown: false, roleNamed: true, scoreButton: true, height: 41, ...o };
};
/** The same row on role rates alone: its part games × the role's rate. */
const roleRow = (place: number, counts: number[], role: keyof typeof MULTIKILL_ROLE_RATES, games: number, o: Partial<MultikillRowRead> = {}): MultikillRowRead => {
  const r = row(place, counts, role, games, MULTIKILL_ROLE_RATES[role], o);
  const parts = [{ role, games, rate: MULTIKILL_ROLE_RATES[role], thousandths: games * Math.round(MULTIKILL_ROLE_RATES[role] * 1000) }];
  return { ...r, parts, ...o };
};
// C: 49 multikills in 280 Support games on champions at 0.151 a game (42.3) → 111; G: 22 in 24 Bottom at 0.900 (21.6) → 101;
// B: 192 in 310 Mid at 0.700 (217.0) → 89; A: 181 in 240 Bottom at 1.010 (242.4) → 77.
const ROWS = [row(1, [0, 1, 4, 44], "SUPPORT", 280, 0.151), row(2, [1, 1, 3, 17], "ADC", 24, 0.9), row(3, [1, 5, 26, 160], "MID", 310, 0.7), row(4, [1, 5, 25, 150], "ADC", 240, 1.01)];
const DEMO: MultikillBoardRead = {
  present: true,
  rows: ROWS,
  heads: MULTIKILL_HEADS[0]!,
  basisLine: MULTIKILL_BASIS.champion,
  basis: "champion",
  explained: true,
  legend: [...MULTIKILL_LEGEND_PARTS.champion],
  cushion: 20,
  rule: "nested",
  empty: false,
  folds: 0,
  scrollers: 0,
};
// The worked rows of docs/TEAM_LEADERBOARDS.md on role rates alone (the board's fallback).
const ROLE_ROWS = [roleRow(1, [0, 1, 4, 44], "SUPPORT", 280), roleRow(2, [1, 1, 3, 17], "ADC", 24), roleRow(3, [1, 5, 26, 160], "MID", 310), roleRow(4, [1, 5, 25, 150], "ADC", 240)];
const ROLE_DEMO: MultikillBoardRead = { ...DEMO, rows: ROLE_ROWS, basis: "role", basisLine: MULTIKILL_BASIS.role, legend: [...MULTIKILL_LEGEND_PARTS.role] };
const verdicts = (read: MultikillBoardRead, kind = "desktop") => multikillVerdicts({ kind, read });
const failed = (read: MultikillBoardRead, kind = "desktop") => verdicts(read, kind).filter((v) => v.status === "FAIL").map((v) => v.name.replace(/^(desktop|tablet|phone): /, ""));
const NAMES = {
  said: "the multikill table says what its score is ranked by (the average for the same champions and roles), explains it behind its ⓘ, and how to read a score (100 = that average; scores within about 10 can swap on luck)",
  heads: "the table's columns: place, player, games, the doubles, triples, quadras and pentas, the multikills made, the average and the Score",
  ranking: "the multikill ranking: ranked players only (20+ games with counts), by score, a place shared exactly on equal scores, none skipped; first in gold, no crown",
  button: "every row shows its score as a button that opens its breakdown",
  once: "each row shows each multikill once, at its largest: Riot's counters read by the rule the board states",
  made: "each row's multikills made are its kinds added up (Riot's doubles under nested counting)",
  average: "each row's average is its games' rates on each position added up, over exactly its games with counts",
  roleAverage: "each row's role average is its games on each position × that role's multikills per game",
  score: "each row's score reproduces from its multikills and average: 100 × (made + 20) ÷ (avg + 20)",
  cells: "each row's cells are its own: games, kinds, multikills made and average",
  kinds: "each row draws its doubles, triples, quadras and pentas, and they add up to its Made (2× + 3× + 4× + 5×)",
  role: "each row's role icon is named by the most-played position over the score's games (or split, or unknown)",
  fellBack: "the multikill board holds each game to the average for the same champions and roles (it fell back to the role averages, and says so)",
};

describe("the multikill table facts", () => {
  it("keep the domain's constants: the cushion and every role's rate", () => {
    expect(MULTIKILL_CUSHION).toBe(CUSHION);
    expect(MULTIKILL_ROLE_RATES).toEqual(ROLE_RATE);
  });

  it("pass on a board of the worked rows", () => {
    expect(ROWS.map((r) => [r.made, r.average, r.score])).toEqual([
      [49, 42.3, 111],
      [22, 21.6, 101],
      [192, 217, 89],
      [181, 242.4, 77],
    ]);
    const v = verdicts(DEMO);
    expect(v.filter((x) => x.status !== "PASS")).toEqual([]);
    expect(v.map((x) => x.name.replace(/^desktop: /, ""))).toEqual([NAMES.said, "nothing folded on Leaderboards: no Show all, no fold", "nothing scrolls inside the page: no inner scrollbar", NAMES.heads, NAMES.ranking, NAMES.button, NAMES.once, NAMES.made, NAMES.average, NAMES.score, NAMES.cells, NAMES.kinds, NAMES.role, "compact rows: none taller than 72px"]);
    // A phone draws no headings and no kinds' columns (its rows say the made in words): neither fact is asked there.
    const phone = verdicts({ ...DEMO, heads: null, rows: ROWS.map((r) => ({ ...r, drawn: [false, false, false, false] })) }, "phone");
    expect(phone.filter((x) => x.status !== "PASS")).toEqual([]);
    expect(phone.map((x) => x.name)).not.toContain(`phone: ${NAMES.kinds}`);
    // The tablet's table draws them too.
    expect(verdicts(DEMO, "tablet").map((x) => x.name)).toContain(`tablet: ${NAMES.kinds}`);
  });

  it("on the role averages (the champion rates could not be read): pass the rows' own arithmetic, and warn that the board fell back", () => {
    expect(ROLE_ROWS.map((r) => [r.made, r.average, r.score])).toEqual([
      [49, 40.6, 114],
      [22, 23, 98],
      [192, 200.3, 96],
      [181, 230.4, 80],
    ]);
    const v = verdicts(ROLE_DEMO);
    expect(v.filter((x) => x.status === "FAIL")).toEqual([]);
    expect(v.filter((x) => x.status === "WARN").map((x) => x.name)).toEqual([`desktop: ${NAMES.fellBack}`]);
    expect(v.map((x) => x.name)).toContain(`desktop: ${NAMES.roleAverage}`);
    // A rate that is not the role's fails there.
    expect(failed({ ...ROLE_DEMO, rows: [{ ...ROLE_ROWS[0]!, parts: [{ role: "SUPPORT", games: 280, rate: 0.13, thousandths: 36400 }] }, ...ROLE_ROWS.slice(1)] })).toEqual([NAMES.roleAverage]);
    // The champion basis line on a board that fell back (or the reverse) is not what it says.
    expect(failed({ ...ROLE_DEMO, basisLine: MULTIKILL_BASIS.champion })).toEqual([NAMES.said]);
  });

  it("on the desktop, fail a row whose kinds are not all drawn, or whose drawn kinds do not add up to its drawn Made", () => {
    const rows = DEMO.rows!;
    expect(failed({ ...DEMO, rows: [{ ...rows[0]!, drawn: [true, false, false, false] }, ...rows.slice(1)] })).toEqual([NAMES.kinds]);
    expect(failed({ ...DEMO, rows: [{ ...rows[0]!, madeCell: 48 }, ...rows.slice(1)] })).toEqual([NAMES.cells, NAMES.kinds]);
    expect(failed({ ...DEMO, rows: [{ ...rows[0]!, cells: [0, 1, 4, null] }, ...rows.slice(1)] })).toEqual([NAMES.cells, NAMES.kinds]);
  });

  it("fail a Show all or a fold anywhere on the page, an inner scrollbar, a missing legend, the retired basis line, the retired columns", () => {
    expect(failed({ ...DEMO, folds: 1 })).toEqual(["nothing folded on Leaderboards: no Show all, no fold"]);
    expect(failed({ ...DEMO, scrollers: 1 })).toEqual(["nothing scrolls inside the page: no inner scrollbar"]);
    expect(failed({ ...DEMO, legend: ["Below 100 below typical", "100 typical", "Above 100 above typical"] })).toEqual([NAMES.said]);
    expect(failed({ ...DEMO, basisLine: "Ranked by multikill performance relative to the champions and roles played." })).toEqual([NAMES.said]);
    expect(failed({ ...DEMO, basisLine: "Ranked by multikills against the average for the roles played." })).toEqual([NAMES.said]);
    expect(failed({ ...DEMO, explained: false })).toEqual([NAMES.said]);
    expect(failed({ ...DEMO, heads: ["#", "Player", "Games", "2×", "3×", "4×", "5×", "Score"] })).toEqual([NAMES.heads]);
    // The table of 1 Dec 2026 before the owner's decision: the pentas alone under 40rem.
    expect(failed({ ...DEMO, heads: ["#", "Player", "Games", "5×", "Made", "Avg", "Score"] })).toEqual([NAMES.heads]);
  });

  it("fail a ranking out of score order, a place shared on unequal scores, a skipped place, a crown, an unranked row", () => {
    const rows = DEMO.rows!;
    expect(failed({ ...DEMO, rows: [rows[1]!, rows[0]!, ...rows.slice(2)] })).toEqual([NAMES.ranking]);
    expect(failed({ ...DEMO, rows: [rows[0]!, { ...rows[1]!, place: 1, leader: true }, ...rows.slice(2)] })).toEqual([NAMES.ranking]);
    // An inactive player hidden without ranking again: the places run 1, 3, 4; ranked again, 1, 2, 3 passes.
    expect(failed({ ...DEMO, rows: [rows[0]!, ...rows.slice(2)] })).toEqual([NAMES.ranking]);
    expect(failed({ ...DEMO, rows: [rows[0]!, ...rows.slice(2).map((r) => ({ ...r, place: r.place! - 1 }))] })).toEqual([]);
    expect(failed({ ...DEMO, rows: [{ ...rows[0]!, crown: true }, ...rows.slice(1)] })).toEqual([NAMES.ranking]);
    expect(failed({ ...DEMO, rows: [...rows.slice(0, 3), { ...rows[3]!, status: "provisional", counted: 12, games: 12 }] })).toContain(NAMES.ranking);
  });

  it("read Riot's counters as each multikill once, by the rule the board states", () => {
    expect(eventsOf([4, 2, 1, 1], "nested")).toEqual([1, 0, 1, 2]);
    expect(eventsOf([4, 2, 1, 1], "separate")).toEqual([1, 1, 2, 4]);
    expect(eventsOf([0, 1, 0, 0], "nested")).toEqual([0, 0, 1, 0]);
  });

  it("work an average out as the score does: each position's rates added up in thousandths (or games × the role's rate), rounded half up (25 Mid games: 16.15 → 16.2)", () => {
    expect(averageFrom([{ games: 25, rate: 0.646 }])).toBe(16.2);
    expect(averageFrom([{ games: 60, rate: 0.646 }, { games: 40, rate: 0.448 }])).toBe(56.7);
    expect(averageFrom([{ games: 280, rate: null, thousandths: 42280 }])).toBe(42.3);
    expect(averageFrom([{ games: 25, rate: null, thousandths: 19300 }, { games: 1, rate: null, thousandths: 646 }])).toBe(19.9);
    expect(scoreFrom({ made: 49, average: 40.6, cushion: 20 })).toBe(114);
    expect(scoreFrom({ made: 49, average: 42.3, cushion: 20 })).toBe(111);
  });

  it("fail a score that is not its row's arithmetic, a made that is not its kinds, an average that is not its parts, a wrong cushion", () => {
    const rows = DEMO.rows!;
    const first = rows[0]!;
    expect(failed({ ...DEMO, rows: [{ ...first, score: 115, shown: "115" }, ...rows.slice(1)] })).toEqual([NAMES.score]);
    expect(failed({ ...DEMO, cushion: 40 })).toEqual([NAMES.score]);
    expect(failed({ ...DEMO, rows: [{ ...first, made: 50, madeCell: 50 }, ...rows.slice(1)] })).toEqual([NAMES.made, NAMES.score, NAMES.kinds]);
    // Parts that do not add up to the average, a position's games that are not the row's, no parts, a rate past any game's range.
    expect(failed({ ...DEMO, rows: [{ ...first, parts: [{ role: "SUPPORT", games: 280, rate: null, thousandths: 40600 }] }, ...rows.slice(1)] })).toEqual([NAMES.average]);
    expect(failed({ ...DEMO, rows: [{ ...first, parts: [{ role: "SUPPORT", games: 279, rate: null, thousandths: 42280 }] }, ...rows.slice(1)] })).toEqual([NAMES.average]);
    expect(failed({ ...DEMO, rows: [{ ...first, parts: [] }, ...rows.slice(1)] })).toEqual([NAMES.average]);
    expect(failed({ ...DEMO, rows: [{ ...first, average: 1000, averageCell: 1000, score: 7, shown: "7", parts: [{ role: "SUPPORT", games: 280, rate: null, thousandths: 1_000_000 }] }, ...rows.slice(1)] })).toContain(NAMES.average);
    // Separate counters: the made is still the kinds added up, not Riot's doubles.
    const separate = { ...first, riot: [44, 4, 1, 0] };
    expect(failed({ ...DEMO, rule: "separate", rows: [separate, ...rows.slice(1).map((r) => ({ ...r, riot: [...r.counts].reverse() }))] })).toEqual([]);
  });

  it("fail a row showing Riot's nested counters as they are, a board stating no rule, cells that are not the row's own, an unnamed role icon, a score without its button", () => {
    const rows = DEMO.rows!;
    expect(failed({ ...DEMO, rule: null })).toEqual([NAMES.once]);
    expect(failed({ ...DEMO, rows: [{ ...rows[0]!, cells: [0, 1, 5, 44] }, ...rows.slice(1)] })).toEqual([NAMES.cells, NAMES.kinds]);
    expect(failed({ ...DEMO, rows: [{ ...rows[0]!, games: 281 }, ...rows.slice(1)] })).toEqual([NAMES.cells]);
    expect(failed({ ...DEMO, rows: [{ ...rows[0]!, averageCell: 36.4 }, ...rows.slice(1)] })).toEqual([NAMES.cells]);
    expect(failed({ ...DEMO, rows: [{ ...rows[0]!, roleNamed: false }, ...rows.slice(1)] })).toEqual([NAMES.role]);
    expect(failed({ ...DEMO, rows: [{ ...rows[0]!, scoreButton: false }, ...rows.slice(1)] })).toEqual([NAMES.button]);
    expect(failed({ ...DEMO, rows: [{ ...rows[0]!, height: 90 }, ...rows.slice(1)] })).toEqual(["compact rows: none taller than 72px"]);
    // A phone's two-line rows: up to 96px.
    expect(multikillVerdicts({ kind: "phone", read: { ...DEMO, heads: null, rows: [{ ...rows[0]!, height: 90 }, ...rows.slice(1)] } }).filter((v) => v.status === "FAIL")).toEqual([]);
  });

  it("read a role icon's name as the page writes it: a games count of 1,000 or more with its thousands separator (the review of 25 Nov 2026)", () => {
    for (const label of ["Most played: Mid, 78% of 1,024 games", "Most played: Top, 85% of 60 games", "Most played: Support, 100% of 1 game", "Most played: Bottom, 51% of 12,345 games", "Split: Top and Mid, 45% each", "Split: Top, Mid and Support, 33% each", "Role unknown: no position recorded in these games"])
      expect(roleLabelNamed(label), label).toBe(true);
    for (const label of ["Most played: Fill, 40% of 20 games", "Most played: Mid, 78% of 1024,5 games", "Most played: Mid", "Mid", "", null]) expect(roleLabelNamed(label), String(label)).toBe(false);
    expect(new RegExp(MULTIKILL_ROLE_LABEL).test("Most played: Jungle, 62% of 1,150 games")).toBe(true);
  });

  it("warn, not fail, where the team's data cannot show the table", () => {
    expect(verdicts({ ...DEMO, rows: [], empty: true }).map((v) => v.status)).toEqual(["PASS", "PASS", "PASS", "WARN"]);
    expect(failed({ present: false })).toEqual(["the multikill table is on the page"]);
  });
});

/** C's breakdown: 49 multikills in 280 games (44 doubles, 4 triples, 1 quadra); 280 Support games on these champions: 42.3, 0.151 a game; 100 × 69 ÷ 62.3 = 111. */
const BREAKDOWN: MultikillBreakdownRead = {
  present: true,
  score: 111,
  calc: { made: 49, average: 42.3, cushion: 20, score: 111 },
  made: 49,
  kinds: [44, 4, 1],
  lines: [{ games: 280, rate: 0.151, average: 42.3, digits: 1 }],
  total: 42.3,
  basis: "champion",
  luck: true,
  rule: true,
  scrolls: 0,
  retired: false,
};
const C = { score: 111, made: 49, average: 42.3 };
const BREAKDOWN_NAMES = {
  third: "the breakdown's third line, 100 × (multikills + 20) ÷ (average + 20), is the row's and gives the score shown",
  first: "the breakdown's first line: the multikills made, the kinds adding up to them",
  average: "the breakdown's average: a line per position (its games and their rate a game), adding up to the total the score uses",
  luck: "the breakdown says how far luck moves the score and how Riot's counters are read",
  whole: "the breakdown opens whole, with no scrollbar of its own",
  retired: "the breakdown says nothing of the retired score (points, typical results)",
};
const breakdownFailed = (read: MultikillBreakdownRead, row = C) => breakdownVerdicts({ kind: "desktop", read, row }).filter((v) => v.status === "FAIL").map((v) => v.name.replace(/^desktop: /, ""));
describe("the Score breakdown facts", () => {
  it("pass when the four lines agree with the row and with themselves", () => {
    const v = breakdownVerdicts({ kind: "desktop", read: BREAKDOWN, row: C });
    expect(v.map((x) => [x.name.replace(/^desktop: /, ""), x.status])).toEqual(Object.values(BREAKDOWN_NAMES).map((n) => [n, "PASS"]));
    // A flex player on champions at 0.701 a game in Mid and 0.430 in Top: 42.06 → 42.1 and 17.2 add up to 59.3 (the rate a game is
    // three decimals of each line's own sum, so a line is games × rate within that rounding).
    expect(breakdownFailed({ ...BREAKDOWN, calc: { made: 60, average: 59.3, cushion: 20, score: 101 }, score: 101, made: 60, kinds: [52, 8], lines: [{ games: 60, rate: 0.701, average: 42.1, digits: 1 }, { games: 40, rate: 0.43, average: 17.2, digits: 1 }], total: 59.3 }, { score: 101, made: 60, average: 59.3 })).toEqual([]);
    // On role rates alone: 60 Mid games × 0.646 = 38.8 and 40 Top × 0.448 = 17.9 add up to 56.7; two decimals where one would not add up.
    const roles = { ...BREAKDOWN, basis: "role" };
    expect(breakdownFailed({ ...roles, calc: { made: 60, average: 56.7, cushion: 20, score: 104 }, score: 104, made: 60, kinds: [52, 8], lines: [{ games: 60, rate: 0.646, average: 38.8, digits: 1 }, { games: 40, rate: 0.448, average: 17.9, digits: 1 }], total: 56.7 }, { score: 104, made: 60, average: 56.7 })).toEqual([]);
    expect(breakdownFailed({ ...roles, calc: { made: 20, average: 19.5, cushion: 20, score: 101 }, score: 101, made: 20, kinds: [20], lines: [{ games: 25, rate: 0.646, average: 16.15, digits: 2 }, { games: 5, rate: 0.673, average: 3.37, digits: 2 }], total: 19.5 }, { score: 101, made: 20, average: 19.5 })).toEqual([]);
  });

  it("fail a third line that is not the row's or does not give the score, the retired cushion, kinds that do not add up, lines that are not games × rate or do not add up", () => {
    expect(breakdownFailed(BREAKDOWN, { ...C, score: 115 })).toEqual([BREAKDOWN_NAMES.third]);
    expect(breakdownFailed({ ...BREAKDOWN, calc: { ...BREAKDOWN.calc!, average: 36.4 } })).toEqual([BREAKDOWN_NAMES.third]);
    expect(breakdownFailed({ ...BREAKDOWN, calc: { ...BREAKDOWN.calc!, cushion: 40 } })).toEqual([BREAKDOWN_NAMES.third]);
    expect(breakdownFailed({ ...BREAKDOWN, kinds: [44, 4] })).toEqual([BREAKDOWN_NAMES.first]);
    expect(breakdownFailed({ ...BREAKDOWN, lines: [{ games: 280, rate: 0.13, average: 42.3, digits: 1 }] })).toEqual([BREAKDOWN_NAMES.average]);
    expect(breakdownFailed({ ...BREAKDOWN, lines: [{ games: 200, rate: 0.151, average: 30.2, digits: 1 }, { games: 80, rate: 0.151, average: 11.7, digits: 1 }] })).toEqual([BREAKDOWN_NAMES.average]);
    expect(breakdownFailed({ ...BREAKDOWN, total: 42.4 })).toEqual([BREAKDOWN_NAMES.average]);
  });

  it("fail a missing luck or rule line, a scrolling panel, a word of the retired score, a breakdown that does not open", () => {
    expect(breakdownFailed({ ...BREAKDOWN, luck: false })).toEqual([BREAKDOWN_NAMES.luck]);
    expect(breakdownFailed({ ...BREAKDOWN, scrolls: 1 })).toEqual([BREAKDOWN_NAMES.whole]);
    expect(breakdownFailed({ ...BREAKDOWN, retired: true })).toEqual([BREAKDOWN_NAMES.retired]);
    expect(breakdownFailed({ present: false })).toEqual(["the Score opens its breakdown"]);
  });

  it("warn when there is no Score to open", () => {
    expect(breakdownVerdicts({ kind: "desktop", read: { present: false }, row: null }).map((v) => v.status)).toEqual(["WARN"]);
  });
});

describe("the Score breakdown's keyboard facts", () => {
  const focus = (o: Partial<BreakdownFocusRead>): BreakdownFocusRead => ({ open: false, onTrigger: false, afterTrigger: false, ...o });
  const name = "desktop: the breakdown keeps the keyboard's place: Tab past its end closes it and goes on after the Score, Shift+Tab closes it back on the Score";

  it("pass when Tab past its end goes on after the Score and Shift+Tab goes back to it, closed both times", () => {
    expect(breakdownKeyboardVerdicts({ kind: "desktop", forward: focus({ afterTrigger: true }), back: focus({ onTrigger: true }) })).toEqual([expect.objectContaining({ name, status: "PASS" })]);
  });

  it("fail the review's two regressions: left open when Tab leaves the page, and Shift+Tab landing at the page's end", () => {
    expect(breakdownKeyboardVerdicts({ kind: "desktop", forward: focus({ open: true }), back: focus({ onTrigger: true }) })[0]!.status).toBe("FAIL");
    expect(breakdownKeyboardVerdicts({ kind: "desktop", forward: focus({ afterTrigger: true }), back: focus({ afterTrigger: true }) })[0]!.status).toBe("FAIL");
    expect(breakdownKeyboardVerdicts({ kind: "desktop", forward: focus({}), back: focus({ onTrigger: true }) })[0]!.status).toBe("FAIL");
  });

  it("warn, not fail, when it was not run", () => {
    expect(breakdownKeyboardVerdicts({ kind: "desktop", forward: null, back: null }).map((v) => v.status)).toEqual(["WARN"]);
  });
});
