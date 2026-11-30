import { describe, expect, it } from "vitest";
import { listKeyTarget } from "./paged-list";
import { lineStartsToRows, pageHeight, pageStarts, pagedListNext, rowBudget, rowLines, startsPageOf, startsRange, startsSizes, type GroupBox, type LineBox, type PagedInputs, type PagedState, type RowBox } from "./row-budget";

/*
  A cumulative list's pages (usePagedRows' mode "cumulative"; useRowBreaks in fit-rows.tsx measures
  the lines, these are its pure parts): the lines cut once over the whole list by their own heights as
  a page draws them, so the pages hold still as the list is walked. Until 28 Nov 2026 the list took
  one count of lines measured on the page drawn, and a page drawing more group headings than the
  first measured fewer: the list moved to the page holding its first line at that count, and a walk
  drew lines twice (CI run 46125624658, Accounts: 16 lines, page 2 began with page 1's last two).

  The lists here are drawn as a model of the page's own layout (heading blocks, rows with a divider
  under each but a group's last, a gap between groups), so a page's height can be worked out both
  from the whole list's boxes (pageHeight, what the measure reads) and by drawing the page itself.
*/

interface ModelGroup {
  /** The heading block above the group's first row (its title and note, and the gap to the rows). */
  head: number;
  rows: number[];
  /** Under the rows, inside the group (a padding). */
  under?: number;
}

const DIVIDER = 1;

/** The whole list drawn at once, as the measure reads it: each line's box, its divider and group, and each group's box. */
function drawAll(model: readonly ModelGroup[], groupGap: number): { lines: LineBox[]; groups: GroupBox[] } {
  const lines: LineBox[] = [];
  const groups: GroupBox[] = [];
  let y = 0;
  model.forEach((g, gi) => {
    const top = y;
    y += g.head;
    g.rows.forEach((h, j) => {
      const divided = j < g.rows.length - 1;
      lines.push({ top: y, bottom: y + h + (divided ? DIVIDER : 0), divided, group: gi });
      y += h + (divided ? DIVIDER : 0);
    });
    y += g.under ?? 0;
    groups.push({ top, bottom: y });
    if (gi < model.length - 1) y += groupGap;
  });
  return { lines, groups };
}

/** A page of lines `from`..`to` drawn on its own: each group it holds with its heading (again where the page starts inside it). */
function drawPage(model: readonly ModelGroup[], groupGap: number, from: number, to: number): number {
  const flat = model.flatMap((g, gi) => g.rows.map((h) => ({ h, gi })));
  const onPage = flat.slice(from, to + 1);
  let height = 0;
  let i = 0;
  let first = true;
  while (i < onPage.length) {
    const gi = onPage[i]!.gi;
    const run = [];
    while (i < onPage.length && onPage[i]!.gi === gi) run.push(onPage[i++]!.h);
    if (!first) height += groupGap;
    first = false;
    height += model[gi]!.head + run.reduce((s, h, j) => s + h + (j < run.length - 1 ? DIVIDER : 0), 0) + (model[gi]!.under ?? 0);
  }
  return height;
}

/** Accounts at 1366 × 657 with CI's 16 lines: team members (6), Personal use empty, Accounts without a profile (a note), Profiles without an account, Kept automatically. */
const ACCOUNTS: ModelGroup[] = [
  { head: 24, rows: [52, 52, 52, 52, 52, 52] },
  { head: 24, rows: [20] },
  { head: 44, rows: [52, 52] },
  { head: 44, rows: [52, 52, 52, 52, 52, 52] },
  { head: 44, rows: [52] },
];
const GROUP_GAP = 12;

/** Every line once, in order: the pages' sizes add up, each page starts where the last ended. */
function expectEveryLineOnce(starts: readonly number[], total: number) {
  expect(starts[0]).toBe(0);
  for (let p = 1; p < starts.length; p++) expect(starts[p]!).toBeGreaterThan(starts[p - 1]!);
  expect(starts[starts.length - 1]!).toBeLessThan(Math.max(1, total));
  expect(startsSizes(starts, total).reduce((s, n) => s + n, 0)).toBe(total);
}

describe("pageHeight: a page as it is drawn, from the whole list's boxes", () => {
  it("is the page drawn on its own, for every page of every list: its headings (again where it starts inside a group), its lines, the divider its last line loses", () => {
    for (const under of [0, 6])
      for (const gap of [0, 12]) {
        const model = ACCOUNTS.map((g) => ({ ...g, under }));
        const { lines, groups } = drawAll(model, gap);
        for (let from = 0; from < lines.length; from++)
          for (let to = from; to < lines.length; to++) expect(pageHeight(lines, groups, from, to, DIVIDER), `lines ${from}–${to}, under ${under}, gap ${gap}`).toBeCloseTo(drawPage(model, gap, from, to), 6);
      }
  });

  it("a heading at a page's start: a page starting at a group's first line draws its heading once; one starting inside it draws the same heading again", () => {
    const { lines, groups } = drawAll(ACCOUNTS, GROUP_GAP);
    // Lines 9 and 10 (0-based) are the fourth group's first and second: the same heading above either.
    expect(pageHeight(lines, groups, 9, 9, DIVIDER)).toBe(44 + 52);
    expect(pageHeight(lines, groups, 10, 10, DIVIDER)).toBe(44 + 52);
    expect(pageHeight(lines, groups, 10, 11, DIVIDER)).toBe(44 + 52 + 1 + 52);
  });

  it("an empty group's line is a line of its group: its heading and the line, as tall as they are", () => {
    const { lines, groups } = drawAll(ACCOUNTS, GROUP_GAP);
    expect(pageHeight(lines, groups, 6, 6, DIVIDER)).toBe(24 + 20);
    // From the team's last member, across to the empty group and the next group's first line.
    expect(pageHeight(lines, groups, 5, 7, DIVIDER)).toBe(24 + 52 + GROUP_GAP + 24 + 20 + GROUP_GAP + 44 + 52);
  });

  it("a list without groups: its lines and the gaps between them", () => {
    const lines: LineBox[] = [
      { top: 0, bottom: 40, divided: false },
      { top: 48, bottom: 100, divided: false },
      { top: 108, bottom: 130, divided: false },
    ];
    expect(pageHeight(lines, [], 0, 2)).toBe(130);
    expect(pageHeight(lines, [], 1, 2)).toBe(82);
    expect(pageHeight(lines, [], 2, 2)).toBe(22);
  });
});

describe("pageStarts: the lines cut once over the whole list", () => {
  it("CI's Accounts (16 lines at the floor's room): every line on exactly one page, each page fitting and as full as it can be", () => {
    const { lines, groups } = drawAll(ACCOUNTS, GROUP_GAP);
    const room = 400;
    const starts = pageStarts({ lines, groups, room, lastLess: DIVIDER });
    expectEveryLineOnce(starts, lines.length);
    const sizes = startsSizes(starts, lines.length);
    starts.forEach((s, p) => {
      const end = s + sizes[p]! - 1;
      expect(drawPage(ACCOUNTS, GROUP_GAP, s, end), `page ${p + 1} fits`).toBeLessThanOrEqual(room);
      // As full as it can be: its next line would not fit.
      if (end + 1 < lines.length) expect(drawPage(ACCOUNTS, GROUP_GAP, s, end + 1), `page ${p + 1} full`).toBeGreaterThan(room);
    });
    // The pages are uneven (a page with more headings holds fewer lines), where one count of lines repeated or skipped some.
    expect(new Set(sizes).size).toBeGreaterThan(1);
  });

  it("a group spanning pages: the next page starts inside it and draws its heading again (counted), never a heading without a line", () => {
    const model: ModelGroup[] = [{ head: 30, rows: Array.from({ length: 10 }, () => 50) }];
    const { lines, groups } = drawAll(model, 0);
    // 30 + 50 + (1 + 50) × 3 = 233, less the last line's divider: 4 lines a page within 240px.
    const starts = pageStarts({ lines, groups, room: 240, lastLess: DIVIDER });
    expect(starts).toEqual([0, 4, 8]);
    expect(drawPage(model, 0, 4, 7)).toBeLessThanOrEqual(240);
    expectEveryLineOnce(starts, 10);
  });

  it("a room that holds one line, or none: a line a page (the frame grows by the deficit, nothing hidden)", () => {
    const { lines, groups } = drawAll(ACCOUNTS, GROUP_GAP);
    expect(pageStarts({ lines, groups, room: 100, lastLess: DIVIDER })).toEqual(Array.from({ length: 16 }, (_, i) => i));
    expect(pageStarts({ lines, groups, room: 10, lastLess: DIVIDER })).toEqual(Array.from({ length: 16 }, (_, i) => i));
    expect(pageStarts({ lines, groups, room: Number.NaN, lastLess: DIVIDER })).toHaveLength(16);
  });

  it("every list and every room: every line on exactly one page, each page fitting (or a single line), each as full as it can be", () => {
    // A small pseudo-random generator: the same lists every run.
    let seed = 7;
    const next = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    for (let n = 0; n < 200; n++) {
      const model: ModelGroup[] = Array.from({ length: 1 + Math.floor(next() * 5) }, () => ({ head: Math.floor(next() * 60), rows: Array.from({ length: 1 + Math.floor(next() * 8) }, () => 18 + Math.floor(next() * 60)), under: Math.floor(next() * 3) * 4 }));
      const gap = Math.floor(next() * 3) * 8;
      const { lines, groups } = drawAll(model, gap);
      const room = 40 + Math.floor(next() * 500);
      const max = next() < 0.2 ? 1 + Math.floor(next() * 4) : Infinity;
      const starts = pageStarts({ lines, groups, room, lastLess: DIVIDER, max });
      expectEveryLineOnce(starts, lines.length);
      const sizes = startsSizes(starts, lines.length);
      starts.forEach((s, p) => {
        const end = s + sizes[p]! - 1;
        expect(sizes[p]!).toBeLessThanOrEqual(max);
        if (sizes[p]! > 1) expect(drawPage(model, gap, s, end)).toBeLessThanOrEqual(room + 0.01);
        if (end + 1 < lines.length && sizes[p]! < max) expect(drawPage(model, gap, s, end + 1)).toBeGreaterThan(room);
      });
    }
  });

  it("a resize cuts them again, for the new room only; the same room cuts the same pages", () => {
    const { lines, groups } = drawAll(ACCOUNTS, GROUP_GAP);
    const short = pageStarts({ lines, groups, room: 400, lastLess: DIVIDER });
    const tall = pageStarts({ lines, groups, room: 620, lastLess: DIVIDER });
    expect(tall.length).toBeLessThan(short.length);
    expect(pageStarts({ lines, groups, room: 400, lastLess: DIVIDER })).toEqual(short);
    expectEveryLineOnce(tall, 16);
  });

  it("a test's cap: at most `max` lines a page; an empty list is one empty page", () => {
    const { lines, groups } = drawAll(ACCOUNTS, GROUP_GAP);
    expect(startsSizes(pageStarts({ lines, groups, room: 5000, lastLess: DIVIDER, max: 3 }), 16)).toEqual([3, 3, 3, 3, 3, 1]);
    expect(pageStarts({ lines: [], room: 400 })).toEqual([0]);
    expect(startsSizes([0], 0)).toEqual([0]);
  });
});

/*
  A grid's lines (Players' roster, 30 Nov 2026): the rows drawn side by side are one line, as tall as its tallest cell, and the
  pages are cut over the lines, then started at their lines' first rows, so the list pages rows. Until then the roster paged as
  uniform rows, its page size measured on the page drawn: CI run 46375908723 at 1440 × 900 measured 18 rows (nine lines of two)
  on a first page of two-line rows, drew a second page with taller rows (a tagline under a long name) past the window, measured
  again there, cut its pages again and came back to the first page: Next did nothing.
*/

/** A grid drawn line by line: `heights` a line, `across` cells each (the last line may hold fewer), every cell as tall as its line. */
function drawGrid(heights: readonly number[], across: number, total: number): RowBox[] {
  const rows: RowBox[] = [];
  let top = 0;
  heights.forEach((h) => {
    for (let c = 0; c < across && rows.length < total; c++) rows.push({ top, bottom: top + h, divided: true, group: null });
    top += h;
  });
  rows[rows.length - 1]!.divided = false;
  return rows;
}

describe("rowLines: a cumulative list's rows read as lines", () => {
  it("a column of rows: a line a row, as the measure read it before (the champion picker's lines, Team Matches' groups)", () => {
    const rows: RowBox[] = [
      { top: 0, bottom: 40, divided: true, group: 0 },
      { top: 41, bottom: 93, divided: false, group: 0 },
      { top: 117, bottom: 169, divided: true, group: 1 },
      { top: 170, bottom: 222, divided: false, group: 1 },
    ];
    const { lines, firsts } = rowLines(rows, { total: 4, probe: 64 });
    expect(lines).toEqual(rows);
    expect(firsts).toEqual([0, 1, 2, 3]);
  });

  it("a grid of two or three columns: a line once, not once a cell, from its top to its tallest cell's bottom, its divider its last cell's", () => {
    // Players at 1440 × 900: two columns, a line of a tagline's rows 97px.
    const { lines, firsts } = rowLines(drawGrid([64, 64, 97, 64], 2, 7), { total: 7, across: 2, probe: 64 });
    expect(lines).toEqual([
      { top: 0, bottom: 64, divided: true, group: null },
      { top: 64, bottom: 128, divided: true, group: null },
      { top: 128, bottom: 225, divided: true, group: null },
      { top: 225, bottom: 289, divided: false, group: null },
    ]);
    expect(firsts).toEqual([0, 2, 4, 6]);
    // A cell that does not stretch to its line (another alignment): the line is as tall as its tallest cell.
    const uneven = rowLines(
      [
        { top: 0, bottom: 64, divided: true, group: null },
        { top: 0, bottom: 97, divided: true, group: null },
        { top: 0, bottom: 80, divided: true, group: null },
      ],
      { total: 3, probe: 64 },
    );
    expect(uneven.lines).toEqual([{ top: 0, bottom: 97, divided: true, group: null }]);
    expect(uneven.firsts).toEqual([0]);
  });

  it("tops within 1px are one line (a fractional layout's rounding); more than 1px, or another group, starts a new one", () => {
    const at = (top: number, group: number | null = null): RowBox => ({ top, bottom: top + 50, divided: true, group });
    expect(rowLines([at(100), at(100.6), at(99.2)], { total: 3, probe: 64 }).firsts).toEqual([0]);
    expect(rowLines([at(100), at(101.5)], { total: 2, probe: 64 }).firsts).toEqual([0, 1]);
    // Two groups side by side (a group of one row beside the next's first): never one line across groups.
    expect(rowLines([at(0, 0), at(0, 1)], { total: 2, probe: 64 }).firsts).toEqual([0, 1]);
  });

  it("rows not drawn while measuring count `across` a line after the last at the probe's height, the last drawn line filled first", () => {
    // Five of nine drawn in two columns: the fifth's line takes the sixth, then the seventh and eighth, then the ninth.
    const { lines, firsts } = rowLines(drawGrid([64, 64, 64], 2, 5), { total: 9, across: 2, probe: 70 });
    expect(firsts).toEqual([0, 2, 4, 6, 8]);
    expect(lines.slice(3)).toEqual([
      { top: 192, bottom: 262, divided: false, group: null },
      { top: 262, bottom: 332, divided: false, group: null },
    ]);
    // A column of rows: a line a row not drawn, as before.
    const column = rowLines(drawGrid([64, 64], 1, 2), { total: 4, probe: 70 });
    expect(column.firsts).toEqual([0, 1, 2, 3]);
    expect(column.lines.map((l) => [l.top, l.bottom])).toEqual([
      [0, 64],
      [64, 128],
      [128, 198],
      [198, 268],
    ]);
    // Nothing drawn: the probe's lines from the top.
    expect(rowLines([], { total: 5, across: 2, probe: 64 }).firsts).toEqual([0, 2, 4]);
  });

  it("rows past the total are left out (the render that measures new rows still drawing the old ones)", () => {
    const { lines, firsts } = rowLines(drawGrid([64, 64, 64], 2, 6), { total: 3, across: 2, probe: 64 });
    expect(firsts).toEqual([0, 2]);
    expect(lines).toHaveLength(2);
  });
});

describe("lineStartsToRows: a grid's pages cut over its lines, started at their rows", () => {
  it("CI's roster (34 players, two columns at 1440 × 900): every page fits the room, every player on exactly one page, pages of whole lines", () => {
    // Nine lines of two-line rows, then lines of taller rows among them (a tagline under a long name: 97px), 34 rows.
    const heights = [...Array.from({ length: 9 }, () => 64), 64, 97, 64, 97, 97, 64, 64, 97];
    const rows = drawGrid(heights, 2, 34);
    const { lines, firsts } = rowLines(rows, { total: 34, across: 2, probe: 64 });
    expect(lines).toHaveLength(17);
    const room = 611;
    const lineStarts = pageStarts({ lines, room });
    const starts = lineStartsToRows(lineStarts, firsts);
    expect(starts[0]).toBe(0);
    for (const s of starts) expect(s % 2, `page starting at row ${s + 1}: a whole line`).toBe(0);
    expect(startsSizes(starts, 34).reduce((a, b) => a + b, 0)).toBe(34);
    lineStarts.forEach((s, p) => {
      const to = (p + 1 < lineStarts.length ? lineStarts[p + 1]! : lines.length) - 1;
      expect(pageHeight(lines, [], s, to), `page ${p + 1} fits`).toBeLessThanOrEqual(room);
    });
    // The first page: nine lines of two (18 rows), as the uniform count measured it; the second holds fewer, taller lines.
    expect(startsSizes(starts, 34)[0]).toBe(18);
    expect(startsSizes(starts, 34)[1]!).toBeLessThan(18);
    // The defect: the first page's count (rowBudget at the two-line rows' 64px) cut the second page past the room.
    const per = rowBudget({ room, rowPx: 64 }) * 2;
    expect(per).toBe(18);
    expect(pageHeight(lines, [], per / 2, Math.min(lines.length, per) - 1)).toBeGreaterThan(room);
    // A row's page, a page's range and the keys read rows.
    expect(startsPageOf(starts, 17)).toBe(1);
    expect(startsPageOf(starts, 18)).toBe(2);
    expect(startsRange(starts, 2, 34).from).toBe(19);
  });

  it("a column of rows is unchanged (firsts are the rows themselves); a start past the lines stays as it was", () => {
    expect(lineStartsToRows([0, 7, 13], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])).toEqual([0, 7, 13]);
    expect(lineStartsToRows([0, 2], [0, 3, 6])).toEqual([0, 6]);
    expect(lineStartsToRows([0], [])).toEqual([0]);
  });
});

describe("a cumulative list's pages: a line's page, a page's range, the keys", () => {
  const starts = [0, 7, 13];

  it("finds the page holding a line and the range each page holds", () => {
    expect([0, 6, 7, 12, 13, 15].map((i) => startsPageOf(starts, i))).toEqual([1, 1, 2, 2, 3, 3]);
    expect(startsRange(starts, 1, 16)).toEqual({ from: 1, to: 7 });
    expect(startsRange(starts, 2, 16)).toEqual({ from: 8, to: 13 });
    expect(startsRange(starts, 3, 16)).toEqual({ from: 14, to: 16 });
    // A page past the last is the last; an empty list is 0–0.
    expect(startsRange(starts, 9, 16)).toEqual({ from: 14, to: 16 });
    expect(startsRange([0], 1, 0)).toEqual({ from: 0, to: 0 });
    expect(startsSizes(starts, 16)).toEqual([7, 6, 3]);
  });

  it("PageDown goes to the next page's first line, PageUp to the previous page's last, by where the pages start", () => {
    const at = (index: number, page: number) => ({ index, page, pages: 3, perPage: 7, total: 16, starts });
    expect(listKeyTarget("PageDown", at(9, 2))).toBe(13);
    expect(listKeyTarget("PageUp", at(9, 2))).toBe(6);
    expect(listKeyTarget("PageUp", at(14, 3))).toBe(12);
    expect(listKeyTarget("PageDown", at(14, 3))).toBeNull();
    expect(listKeyTarget("PageUp", at(2, 1))).toBeNull();
  });
});

describe("pagedListNext with a cumulative list's layout", () => {
  const base: PagedInputs = { perPage: 7, total: 16, selected: null, selectedIndex: -1, search: "", order: null, data: null, layout: "0,7,13" };
  const state = (page: number, first: number, over: Partial<PagedInputs> = {}): PagedState => ({ ...base, ...over, page, first });
  const pageOfIn = (starts: number[]) => (i: number) => startsPageOf(starts, i);

  it("the same layout keeps the page (Next and Previous are the reader's: nothing moves the list under them)", () => {
    expect(pagedListNext(state(2, 7), base, pageOfIn([0, 7, 13]), 3)).toBe(2);
  });

  it("another layout (a resize, the sidebar): the page holding the first line shown, else the selected line's", () => {
    // Page 2 began at line 7; the pages cut again at a taller window start at 0 and 10: line 7 is on page 1.
    expect(pagedListNext(state(2, 7), { ...base, layout: "0,10" }, pageOfIn([0, 10]), 2)).toBe(1);
    // Page 3 began at line 13: on the new page 2.
    expect(pagedListNext(state(3, 13), { ...base, layout: "0,10" }, pageOfIn([0, 10]), 2)).toBe(2);
    // The selected line's page first.
    expect(pagedListNext(state(1, 0, { selected: "p", selectedIndex: 12 }), { ...base, layout: "0,10", selected: "p", selectedIndex: 12 }, pageOfIn([0, 10]), 2)).toBe(2);
  });

  it("a search still goes to page 1, and a uniform list (no layout) is as it was", () => {
    expect(pagedListNext(state(3, 13), { ...base, search: "a" }, pageOfIn([0, 7, 13]), 3)).toBe(1);
    const plain: PagedInputs = { perPage: 7, total: 30, selected: null, selectedIndex: -1, search: "", order: null, data: null };
    expect(pagedListNext({ ...plain, page: 3, first: 14 }, plain, (i) => Math.floor(i / 7) + 1, 5)).toBe(3);
    expect(pagedListNext({ ...plain, page: 3, first: 14 }, { ...plain, perPage: 5 }, (i) => Math.floor(i / 5) + 1, 6)).toBe(3);
  });
});
