import { describe, expect, it } from "vitest";
import { MULTIKILL_MODES, shownFigure as boardFigure } from "@/domain/multikill-performance";
import { MULTIKILL_COLUMNS, MULTIKILL_MODE_NAMES, MULTIKILL_NO_COMPARISON, multikillVerdicts, shownFigure, type MultikillBoardRead, type MultikillRowRead } from "../../../scripts/multikill-facts.mjs";

/*
  The Production check's multikill facts (scripts/multikill-facts.mjs): the readings below are the
  Multikills board as the check's own reader sees it (10 Dec 2026: Performance, Total and Rate, each
  multikill once, full labels, no Peek or InfoTip). The facts pass on them, fail the regressions they
  exist for, and only warn where a team's data cannot show them.
*/

const row = (o: Partial<MultikillRowRead> & { counts: number[] }): MultikillRowRead => {
  const counted = o.counted ?? 40;
  const rate = counted > 0 ? shownFigure((100 * o.counts[4]!) / counted) : null;
  return {
    place: 1,
    unplaced: null,
    status: "ranked",
    cells: o.counts,
    cellsDrawn: [true, true, true, true, true],
    labels: [],
    games: counted,
    counted,
    gamesShown: true,
    rate,
    performance: 3,
    comparison: "ok",
    figureKind: "performance",
    figureReason: null,
    figureText: "+3",
    figureValue: 3,
    reasonText: null,
    linked: true,
    opener: false,
    height: 44,
    twoLines: false,
    ...o,
  };
};

const heads = (sorted: string) =>
  ["place", "player", "double", "triple", "quadra", "penta", "total", "figure"].map((col) => ({
    col,
    sort: col === "place" || col === "player" ? null : col === sorted ? "descending" : "none",
    button: col !== "place" && col !== "player",
    shown: col === "place" ? "#" : col === "player" ? "Player" : col === "figure" ? "Extra" : MULTIKILL_COLUMNS[col as keyof typeof MULTIKILL_COLUMNS],
  }));

/** A board on Performance: two placed members, a provisional one and one whose champions the pool lacks. */
const BOARD: MultikillBoardRead = {
  present: true,
  mode: "performance",
  sort: "performance",
  comparison: "champion",
  rule: "nested",
  line: "Extra multikills per 100 games vs. others on the same champion and role.",
  modes: MULTIKILL_MODES.map((m) => ({ value: m, name: MULTIKILL_MODE_NAMES[m], checked: m === "performance" })),
  heads: heads("figure"),
  rows: [
    row({ counts: [20, 4, 1, 1, 26], performance: 12, figureText: "+12", figureValue: 12 }),
    row({ place: 2, counts: [10, 2, 0, 0, 12], counted: 30, performance: -3, figureText: "−3", figureValue: -3 }),
    row({ place: null, unplaced: "provisional", status: "provisional", counts: [3, 0, 0, 0, 3], counted: 12, performance: null, figureReason: "provisional", figureText: null, figureValue: null, reasonText: "12 of 20 games" }),
    row({ place: null, unplaced: "comparison", counts: [9, 1, 0, 0, 10], counted: 25, comparison: "thin", figureReason: "comparison", figureText: null, figureValue: null, reasonText: "Too little data" }),
  ],
  multipliers: false,
  tips: 0,
  peeks: 0,
  publicPage: false,
  empty: false,
};

const verdicts = (read: MultikillBoardRead, kind = "desktop") => multikillVerdicts({ kind, read });
const failed = (read: MultikillBoardRead, kind = "desktop") => verdicts(read, kind).filter((v) => v.status === "FAIL").map((v) => v.name);
const status = (read: MultikillBoardRead, part: string, kind = "desktop") => verdicts(read, kind).find((v) => v.name.includes(part))?.status;
const withRows = (f: (r: MultikillRowRead, i: number) => Partial<MultikillRowRead>): MultikillBoardRead => ({ ...BOARD, rows: BOARD.rows!.map((r, i) => ({ ...r, ...f(r, i) })) });

describe("the Production check's Multikills board facts", () => {
  it("round a figure exactly as the board does, halves away from zero on both sides", () => {
    for (const v of [0.5, -0.5, 1.5, -1.5, 2.5, -2.5, -0.4, 10.04, -9.96, 0]) expect(shownFigure(v), String(v)).toBe(boardFigure(v));
  });

  it("pass on the board as built: modes, headings, Totals, rates, figures and reasons, order, links, no Peek or tip", () => {
    expect(failed(BOARD)).toEqual([]);
    expect(verdicts(BOARD).some((v) => v.status === "WARN")).toBe(false);
  });

  it("fail when the board is missing", () => {
    expect(failed({ present: false })).toEqual(["desktop: the Multikills board is on the page"]);
  });

  it("fail a short multiplier, an InfoTip or a Peek, and a heading not in full or without its sort button", () => {
    expect(status({ ...BOARD, multipliers: true }, "short multiplier")).toBe("FAIL");
    expect(status({ ...BOARD, tips: 1 }, "no InfoTip")).toBe("FAIL");
    expect(status({ ...BOARD, peeks: 1 }, "no InfoTip")).toBe("FAIL");
    expect(status({ ...BOARD, heads: BOARD.heads!.map((h) => (h.col === "double" ? { ...h, shown: "2×" } : h)) }, "the headings")).toBe("FAIL");
    expect(status({ ...BOARD, heads: BOARD.heads!.map((h) => (h.col === "penta" ? { ...h, button: false } : h)) }, "the headings")).toBe("FAIL");
    // A phone hides the figure heading (sr-only): not drawn is not wrong.
    expect(status({ ...BOARD, heads: BOARD.heads!.map((h) => (h.col === "figure" || h.col === "place" ? { ...h, shown: null } : h)) }, "the headings")).toBe("PASS");
  });

  it("fail a mode control without the three modes or with the wrong one chosen", () => {
    expect(status({ ...BOARD, modes: BOARD.modes!.slice(0, 2) }, "mode control")).toBe("FAIL");
    expect(status({ ...BOARD, mode: "rate" }, "mode control")).toBe("FAIL");
  });

  it("fail a Total that is not the kinds added up, a cell not the row's own, a rate not 100 × Total ÷ counted games", () => {
    expect(status(withRows((r, i) => (i === 0 ? { counts: [20, 4, 1, 1, 29], cells: [20, 4, 1, 1, 29] } : {})), "Total is its doubles")).toBe("FAIL");
    expect(status(withRows((r, i) => (i === 1 ? { cells: [10, 2, 0, 1, 12] } : {})), "draws its four kinds")).toBe("FAIL");
    expect(status(withRows((r, i) => (i === 0 ? { rate: 70 } : {})), "rate is 100")).toBe("FAIL");
  });

  it("fail a figure that is not the row's own or not signed, and an unplaced row without an explicit word", () => {
    expect(status(withRows((r, i) => (i === 0 ? { figureValue: 13 } : {})), "figure is its own")).toBe("FAIL");
    expect(status(withRows((r, i) => (i === 0 ? { figureText: "12" } : {})), "figure is its own")).toBe("FAIL");
    expect(status(withRows((r, i) => (i === 3 ? { reasonText: "" } : {})), "figure is its own")).toBe("FAIL");
    // Rate mode: the rate as the figure.
    const rate: MultikillBoardRead = {
      ...BOARD,
      mode: "rate",
      sort: "rate",
      line: "Multikills per 100 games.",
      modes: BOARD.modes!.map((m) => ({ ...m, checked: m.value === "rate" })),
      rows: [row({ counts: [20, 4, 1, 1, 26], figureKind: "rate", figureText: "65", figureValue: 65 }), row({ place: 2, counts: [10, 2, 0, 0, 12], counted: 30, figureKind: "rate", figureText: "40", figureValue: 40 })],
    };
    expect(failed(rate)).toEqual([]);
  });

  it("fail an order not by the sorted figure, a skipped place, or an unplaced row among the placed", () => {
    expect(status(withRows((r, i) => (i === 1 ? { performance: 20, figureValue: 20, figureText: "+20" } : {})), "order under the sort")).toBe("FAIL");
    expect(status(withRows((r, i) => (i === 1 ? { place: 3 } : {})), "order under the sort")).toBe("FAIL");
    expect(status({ ...BOARD, rows: [BOARD.rows![0]!, BOARD.rows![2]!, BOARD.rows![1]!, BOARD.rows![3]!] }, "order under the sort")).toBe("FAIL");
    // Sorted by Penta (the keyboard's second read): placed by pentas, equal pentas sharing a place.
    const byPenta: MultikillBoardRead = { ...BOARD, sort: "penta", heads: heads("penta"), rows: [row({ counts: [20, 4, 1, 1, 26] }), row({ place: 2, counts: [10, 2, 0, 0, 12], counted: 30, performance: -3, figureText: "−3", figureValue: -3 })] };
    expect(failed(byPenta)).toEqual([]);
  });

  it("fail a name without its profile link, and a row that opens a Peek; the public page links none", () => {
    expect(status(withRows((r, i) => (i === 2 ? { linked: false } : {})), "links to the player's profile")).toBe("FAIL");
    expect(status(withRows((r, i) => (i === 0 ? { opener: true } : {})), "opens a Peek")).toBe("FAIL");
    expect(status({ ...withRows(() => ({ linked: false })), publicPage: true }, "public page links no name")).toBe("PASS");
    expect(status({ ...BOARD, publicPage: true }, "public page links no name")).toBe("FAIL");
  });

  it("on a phone, pass two-line rows with the kinds named in full, and fail one line or short labels", () => {
    const phone = withRows(() => ({ labels: Object.values(MULTIKILL_COLUMNS), twoLines: true, height: 64 }));
    expect(failed(phone, "phone")).toEqual([]);
    expect(status(withRows(() => ({ labels: Object.values(MULTIKILL_COLUMNS), twoLines: false })), "phone rows", "phone")).toBe("FAIL");
    expect(status(withRows(() => ({ labels: ["2×", "3×", "4×", "5×", "Total"], twoLines: true })), "phone rows", "phone")).toBe("FAIL");
    expect(status(withRows(() => ({ height: 90 })), "compact rows", "phone")).toBe("FAIL");
  });

  it("warn, not fail, where the comparison data couldn't be read (the line saying so) or no member has a game with counts", () => {
    const none: MultikillBoardRead = { ...withRows(() => ({ comparison: "none", performance: null, place: null, unplaced: "comparison", figureReason: "comparison", figureText: null, figureValue: null, reasonText: "No data" })), comparison: "none", line: MULTIKILL_NO_COMPARISON };
    expect(failed(none)).toEqual([]);
    expect(verdicts(none).filter((v) => v.status === "WARN")).toHaveLength(1);
    // Without the words saying so, it fails.
    expect(status({ ...none, line: BOARD.line }, "line under the heading")).toBe("FAIL");
    const empty: MultikillBoardRead = { ...BOARD, rows: [], empty: true };
    expect(failed(empty)).toEqual([]);
    expect(verdicts(empty).find((v) => v.name.includes("skipped"))?.status).toBe("WARN");
  });

  it("send counts and fixed words only: no name, id or address", () => {
    expect(JSON.stringify(verdicts(BOARD))).not.toMatch(/\/players\/|playerId|href/);
  });
});
