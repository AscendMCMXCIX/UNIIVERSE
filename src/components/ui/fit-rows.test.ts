import { afterEach, describe, expect, it, vi } from "vitest";
import { FIT_GUARD_REM, bandParents, belowExtent, fitCount, fitGuardPx, fitLimit, measureFit, readLines, rowBudgetEdge, tallestPage, watchBands } from "./fit-rows";
import { lineStartsToRows, pageStarts, startsSizes } from "./row-budget";

/*
  The fitted list's count (fit-rows.tsx, Release 19): as many rows as end at or above the limit the
  page gives it (the window's bottom less the page's bottom padding and the guard band, or the column
  beside it where that runs past the window's bottom less the padding), never fewer than the first.
*/
describe("fitCount", () => {
  // Six rows of 33px under a heading; with every row drawn the list's card ends at 900 (page coordinates).
  const items = [1, 2, 3, 4, 5, 6].map((rank) => ({ rank, h: 33 }));
  const at = (limit: number, cssCount = 3) => fitCount({ items, caps: [], bottomAll: 900, limit, cssCount });

  it("adds rows past the CSS tiers' count while they end at or above the limit, and says how many more stay hidden", () => {
    // Rows 4..6 end at 801, 834, 867, 900 for counts 3..6.
    expect(at(1000)).toEqual({ count: 6, more: 0, ranks: 6 });
    expect(at(834)).toEqual({ count: 4, more: 2, ranks: 6 });
    expect(at(833.9)).toEqual({ count: 3, more: 3, ranks: 6 });
  });

  it("drops rows the CSS tiers drew where even they run past the limit, down to the first", () => {
    expect(at(780, 5)).toEqual({ count: 2, more: 4, ranks: 6 });
    expect(at(0, 5)).toEqual({ count: 1, more: 5, ranks: 6 });
  });

  it("counts a caption with the rows it heads", () => {
    const fit = fitCount({ items, caps: [{ first: 5, h: 20 }], bottomAll: 920, limit: 834, cssCount: 3 });
    // Without rows 5 and 6 and their caption the list ends at 920 - 66 - 20 = 834.
    expect(fit).toEqual({ count: 4, more: 2, ranks: 6 });
  });
});

/*
  The page fitLimit and measureFit read, as minimal stubs (the tests run in Node): the window's height
  and scroll, #content's bottom padding, the root's font size, and a sibling column's box.
*/
type Box = { top?: number; bottom: number; height: number };
function page({ height = 950, pad = 31, root = 16, scrollY = 0, sibling }: { height?: number; pad?: number; root?: number; scrollY?: number; sibling?: Box | null } = {}) {
  const content = { id: "content" };
  const html = { root: true };
  vi.stubGlobal("window", { innerHeight: height, scrollY });
  vi.stubGlobal("getComputedStyle", (el: unknown) => (el === html ? { fontSize: `${root}px` } : el === content ? { paddingBottom: `${pad}px` } : {}));
  vi.stubGlobal("document", {
    documentElement: html,
    getElementById: (id: string) => (id === "content" ? content : null),
    querySelector: (selector: string) => (selector === "[data-testid=overview-pools]" && sibling ? { getBoundingClientRect: () => ({ ...sibling, top: sibling.top ?? sibling.bottom - sibling.height }) } : null),
  });
}

/**
 * A fitted list as measureFit reads it: `rows` rows of `rowH` from `top` (window coordinates), of which
 * the CSS tiers draw `css`; in the `measure` mode every row is drawn. The list is its own card.
 */
function list({ top, rowH, rows, css }: { top: number; rowH: number; rows: number; css: number }) {
  let mode = "css";
  const drawn = (i: number) => mode === "measure" || i < css;
  const rowEls = Array.from({ length: rows }, (_, i) => ({ dataset: { ovRank: String(i + 1) }, getBoundingClientRect: () => ({ height: drawn(i) ? rowH : 0 }) }));
  return {
    getAttribute: () => mode,
    setAttribute: (_: string, value: string) => {
      mode = value;
    },
    querySelectorAll: (selector: string) => (selector === "[data-ov-rank]" ? rowEls : []),
    closest: () => null,
    getBoundingClientRect: () => ({ bottom: top + rowEls.filter((_, i) => drawn(i)).length * rowH }),
  } as unknown as HTMLElement;
}

const POOLS = "[data-testid=overview-pools]";

describe("fitLimit and measureFit: the guard band and the column beside the list", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("ends the first screen the guard band above the window's bottom less the page's padding, at the root's size", () => {
    page();
    expect(fitGuardPx()).toBe(FIT_GUARD_REM * 16);
    expect(FIT_GUARD_REM * 16).toBeGreaterThanOrEqual(12);
    // 950 - 31 - 16.
    expect(fitLimit()).toBe(903);
    // The band follows the root size (1rem: about 17.7px at 1920).
    page({ root: 20 });
    expect(fitLimit()).toBe(950 - 31 - 20);
  });

  it("follows the column beside the list only where that column runs past the window less the padding (the page scrolls anyway)", () => {
    // Past the window: the list may run to that column's bottom.
    page({ sibling: { bottom: 960, height: 600 } });
    expect(fitLimit(POOLS)).toBe(960);
    // Just past the window less the padding (919): the page scrolls for it too.
    page({ sibling: { bottom: 920, height: 600 } });
    expect(fitLimit(POOLS)).toBe(920);
    // In page coordinates: a column drawn 100px up a page scrolled by 100px ends at the same place.
    page({ scrollY: 100, sibling: { bottom: 860, height: 600 } });
    expect(fitLimit(POOLS)).toBe(960);
  });

  it("keeps the guard band where the column beside the list ends inside the window, in the band too (a pool drawn whole an instant before it folds)", () => {
    // The review's case: a six-row pool drawn whole ended at 914 at 1920 × 950, past the band's line but in the window.
    page({ sibling: { bottom: 910, height: 600 } });
    expect(fitLimit(POOLS)).toBe(903);
    // Exactly at the window less the padding: the page does not scroll.
    page({ sibling: { bottom: 919, height: 600 } });
    expect(fitLimit(POOLS)).toBe(903);
    // Above the band's line, hidden, or not on the page: the first screen.
    page({ sibling: { bottom: 700, height: 600 } });
    expect(fitLimit(POOLS)).toBe(903);
    page({ sibling: { bottom: 960, height: 0 } });
    expect(fitLimit(POOLS)).toBe(903);
    page({ sibling: null });
    expect(fitLimit(POOLS)).toBe(903);
  });

  it("measures a list against that limit: a row ending on the band's line shows, one ending 1px into the band does not", () => {
    // Rows of 33px from 705: they end at 738, 771, …, 903 (the sixth), 936 (the seventh). The CSS tiers drew three.
    page();
    expect(measureFit(list({ top: 705, rowH: 33, rows: 7, css: 3 }), "data-fit", "css")).toEqual({ count: 6, more: 1, ranks: 7 });
    // One pixel lower, the sixth ends at 904, inside the band (903 is its line): five.
    expect(measureFit(list({ top: 706, rowH: 33, rows: 7, css: 3 }), "data-fit", "css")).toEqual({ count: 5, more: 2, ranks: 7 });
    // The tiers' rows running past the limit come off, down to the first.
    expect(measureFit(list({ top: 850, rowH: 33, rows: 7, css: 3 }), "data-fit", "css")).toEqual({ count: 1, more: 6, ranks: 7 });
  });

  it("measures the rail beside a pools' column that ends in the band as beside none, and beside one past the window to its end", () => {
    // The rail's rows from 711 end at 876 (the fifth), 909 (the sixth, inside the band: its line is 903) and 942 (the seventh).
    const rail = () => list({ top: 711, rowH: 33, rows: 7, css: 3 });
    page({ sibling: { bottom: 914, height: 600 } });
    expect(measureFit(rail(), "data-fit", "css", undefined, POOLS), "the sixth row would end in the band").toEqual({ count: 5, more: 2, ranks: 7 });
    expect(measureFit(rail(), "data-fit", "css"), "as beside no column").toEqual({ count: 5, more: 2, ranks: 7 });
    // With a column past the window (large text, the page scrolls anyway), the rail runs to its end: the seventh row too.
    page({ sibling: { bottom: 945, height: 600 } });
    expect(measureFit(rail(), "data-fit", "css", undefined, POOLS)).toEqual({ count: 7, more: 0, ranks: 7 });
  });
});

/*
  A paged list's edge (useRowBudget, All Champions' workspace): the window's foot less #content's
  bottom padding and the card's border; inside an open window of a fixed height (the champion picker's
  until 30 Nov 2026), that window's own foot less its border, whatever the page's padding; inside a
  workspace window, as tall as its content (30 Nov 2026), the foot it would have at its tallest (its top
  plus the screen less 2rem), less what it draws under the card: never its own foot, which follows the
  rows (circular).
*/
describe("rowBudgetEdge", () => {
  afterEach(() => vi.unstubAllGlobals());
  /** A card, inside an open dialog whose box ends at `dialogBottom` (or on the page where it is null); `size` the dialog's data-size. */
  function card({ dialogBottom = null, dialogTop = 100, size, cardBottom = 0, cardBorder = 1, dialogBorder = 1 }: { dialogBottom?: number | null; dialogTop?: number; size?: string; cardBottom?: number; cardBorder?: number; dialogBorder?: number }) {
    const dialog = dialogBottom === null ? null : { getBoundingClientRect: () => ({ top: dialogTop, bottom: dialogBottom }), dataset: size ? { size } : {} };
    const el = { closest: (selector: string) => (selector === "dialog[open]" ? dialog : null), getBoundingClientRect: () => ({ bottom: cardBottom }) };
    const content = { id: "content" };
    const root = {};
    vi.stubGlobal("window", { innerHeight: 689, scrollY: 0 });
    vi.stubGlobal("getComputedStyle", (x: unknown) => (x === content ? { paddingBottom: "12px" } : x === el ? { borderBottomWidth: `${cardBorder}px` } : x === dialog ? { borderBottomWidth: `${dialogBorder}px` } : x === root ? { fontSize: "16px" } : {}));
    vi.stubGlobal("document", { getElementById: (id: string) => (id === "content" ? content : null), documentElement: root });
    return el as unknown as HTMLElement;
  }

  it("ends a card on the page at the window's foot less the page's padding and the card's border", () => {
    expect(rowBudgetEdge(card({}))).toBe(689 - 12 - 1);
  });

  it("ends a card inside an open window of a fixed height at that window's foot less its border (the page's padding is not the window's)", () => {
    // A fixed window 1rem from the screen's foot (689 − 16 = 673), its 1px border; the card inside it has none.
    expect(rowBudgetEdge(card({ dialogBottom: 673, cardBorder: 0 }))).toBe(672);
  });

  it("ends a card inside a workspace window at the window's foot at its tallest (its top plus the screen less 2rem), less its border and what it draws under the card, whatever its own height", () => {
    // A window 300px tall, centred (top 194.5), its card ending 16px above its inner foot (the body's padding): 194.5 + 657 − 1 − 16.
    expect(rowBudgetEdge(card({ dialogTop: 194.5, dialogBottom: 494.5, size: "workspace", cardBottom: 477.5, cardBorder: 0 }))).toBe(194.5 + (689 - 32) - 1 - 16);
    // The same window grown by a row (40px), centred again (top 174.5): the same room under its top for the card's rows.
    const grown = rowBudgetEdge(card({ dialogTop: 174.5, dialogBottom: 534.5, size: "workspace", cardBottom: 517.5, cardBorder: 0 }));
    expect(grown - 174.5).toBe(689 - 32 - 1 - 16);
  });

  it("ends a card inside a fixed frame ([data-ws-frame]: the docked Peek's fitted body) at that frame's foot less its border and padding", () => {
    const frame = { getBoundingClientRect: () => ({ bottom: 689 }) };
    const el = { closest: (selector: string) => (selector === "[data-ws-frame]" ? frame : null) };
    vi.stubGlobal("window", { innerHeight: 689, scrollY: 0 });
    vi.stubGlobal("getComputedStyle", (x: unknown) => (x === frame ? { borderBottomWidth: "0px", paddingBottom: "12px" } : x === el ? { borderBottomWidth: "1px" } : { paddingBottom: "28px" }));
    vi.stubGlobal("document", { getElementById: () => ({ id: "content" }), documentElement: {} });
    // The panel reaches the window's foot (689); its body's 12px padding and the card's 1px border come off, not the page's 28px.
    expect(rowBudgetEdge(el as unknown as HTMLElement)).toBe(689 - 12 - 1);
  });
});

describe("fitLimit: a column stretched to the window's end", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("keeps the guard band where the column beside ends at the window's end, give or take half a pixel (the one-screen workspace's pools)", () => {
    // 950 − 31 = 919 is the window's end; the pools stretched to it (919.3 after rounding) do not run past it.
    page({ height: 950, pad: 31, root: 16, sibling: { bottom: 919.3, height: 500 } });
    expect(fitLimit(POOLS)).toBe(919 - 16);
    page({ height: 950, pad: 31, root: 16, sibling: { bottom: 960, height: 500 } });
    expect(fitLimit(POOLS)).toBe(960);
  });

  it("ignores the column beside inside the one-screen workspace, where the page never scrolls and the column grows with the list", () => {
    const html = { root: true };
    const content = { id: "content" };
    vi.stubGlobal("window", { innerHeight: 950, scrollY: 0 });
    vi.stubGlobal("getComputedStyle", (el: unknown) => (el === html ? { fontSize: "16px" } : el === content ? { paddingBottom: "31px" } : {}));
    const pools = { getBoundingClientRect: () => ({ top: 480, bottom: 991, height: 511 }), closest: (s: string) => (s === "[data-workspace]" ? {} : null) };
    vi.stubGlobal("document", { documentElement: html, getElementById: (id: string) => (id === "content" ? content : null), querySelector: () => pools });
    expect(fitLimit(POOLS)).toBe(919 - 16);
  });
});

describe("belowExtent: the room the bands after a list take (useRowBudget's `below` and `belowSlack`)", () => {
  it("is the list's end to the last band's end, 0 with no band, never below 0", () => {
    expect(belowExtent(300, [340, 520])).toBe(220);
    expect(belowExtent(300, [])).toBe(0);
    expect(belowExtent(300, [280])).toBe(0);
  });

  it("leaves a stretched card's free room to its rows: the shorter of two boards in a row counts its own content only", () => {
    // Leaderboards at 1366 × 657 (the 28 Nov 2026 review): the multikills' rows end at 268, its legend at 297, its footer at the
    // card's foot from 325 (the taller board's height), the achievements' row ends at 612. The 28px between the legend and the
    // footer is the board's own spare room: without the slack it counted as taken, and the board showed a row fewer.
    expect(belowExtent(268, [297, 612])).toBe(344);
    expect(belowExtent(268, [297, 612], 28)).toBe(316);
    // No slack, or a negative one, changes nothing (the default is byte-identical).
    expect(belowExtent(268, [297, 612], 0)).toBe(344);
    expect(belowExtent(268, [297, 612], -5)).toBe(344);
    expect(belowExtent(268, [297], 40)).toBe(0);
  });
});

/*
  The hold of a cumulative list of more than one page (usePagedRows, useHeldPage; 30 Nov 2026): its tallest page's height,
  each page as pageHeight draws it (a heading drawn again where a page starts inside a group, the list's tail), so the last,
  shorter page keeps its footer where the others have it.
*/
describe("tallestPage", () => {
  it("is the most of the pages' own heights, a group's heading counted where a page starts inside it", () => {
    // Four lines of 40px under a 24px heading (one group from 0 to 184), the list's tail 8px; pages start at lines 0 and 3.
    const lines = [0, 1, 2, 3].map((i) => ({ top: 24 + i * 40, bottom: 64 + i * 40, divided: i < 3, group: 0 }));
    const groups = [{ top: 0, bottom: 184 }];
    // Page 1: the heading and three lines (0 to 144) and the tail: 152. Page 2: the heading again (24) and one line (40) and the tail: 72.
    expect(tallestPage(lines, groups, [0, 3], 0, 8)).toBe(152);
    // One page holds every line: its height.
    expect(tallestPage(lines, groups, [0], 0, 8)).toBe(192);
    // Pages cut for more lines than there are (a search narrowing while the cut catches up): within the lines.
    expect(tallestPage(lines, groups, [0, 2, 9], 0, 0)).toBe(104);
  });
});

describe("watchBands: the bands above a card followed as they mount and go (bandsAbove's levels)", () => {
  afterEach(() => vi.unstubAllGlobals());
  /** A fake element: its parent, whether it is a workspace section, and whether it is in the document. */
  const node = (parentElement: unknown = null, o: { workspace?: boolean; id?: string } = {}) => ({ parentElement, id: o.id ?? "", isConnected: true, hasAttribute: (n: string) => n === "data-workspace" && !!o.workspace });

  it("names the card's levels from its parent up to its workspace section, or #content", () => {
    const content = node(null, { id: "content" });
    const section = node(content, { workspace: true });
    const column = node(section);
    expect(bandParents(node(column) as unknown as Element)).toEqual([column, section]);
    const plain = node(content);
    expect(bandParents(node(plain) as unknown as Element)).toEqual([plain, content]);
    expect(bandParents(null)).toEqual([]);
  });

  it("watches those levels for their children only, observes each band once, observes a band that mounts later, and lets go of one that goes and asks at once", () => {
    const section = node(null, { workspace: true });
    const column = node(section);
    const card = node(column) as unknown as Element;
    const [a, b, late] = [node(column), node(section), node(column)] as unknown as Element[];
    let bands: Element[] = [a!, b!];
    const observed: Element[] = [];
    const unobserved: Element[] = [];
    const observer = { observe: (el: Element) => void observed.push(el), unobserve: (el: Element) => void unobserved.push(el) };
    let changed: () => void = () => undefined;
    const watched: Array<[unknown, unknown]> = [];
    let stopped = false;
    vi.stubGlobal(
      "MutationObserver",
      class {
        constructor(cb: () => void) {
          changed = cb;
        }
        observe(el: unknown, opts: unknown) {
          watched.push([el, opts]);
        }
        disconnect() {
          stopped = true;
        }
      },
    );
    const afresh = vi.fn();
    const stop = watchBands(card, () => bands, observer, afresh);
    expect(observed).toEqual([a, b]);
    expect(afresh).not.toHaveBeenCalled();
    // Children only (never the subtree: a page turn changes rows inside the card, never these levels).
    expect(watched).toEqual([
      [column, { childList: true }],
      [section, { childList: true }],
    ]);
    // A band mounts after the list measured (the highlights after a filter that kept the count): observed from then on, and the list asked afresh.
    bands = [late!, a!, b!];
    changed();
    expect(observed).toEqual([a, b, late]);
    expect(afresh).toHaveBeenCalledTimes(1);
    // It goes: let go, and the list asked afresh (the room it took is free again).
    (late as unknown as { isConnected: boolean }).isConnected = false;
    bands = [a!, b!];
    changed();
    expect(unobserved).toEqual([late]);
    expect(afresh).toHaveBeenCalledTimes(2);
    // A change at those levels that leaves the bands as they were (a page turn's, were there one): nothing observed again, nothing asked.
    changed();
    expect(observed).toHaveLength(3);
    expect(afresh).toHaveBeenCalledTimes(2);
    stop();
    expect(stopped).toBe(true);
  });
});

/*
  readLines (useRowBreaks' measure, every row drawn at once): the rows side by side are one line (a grid's cells, Players'
  roster), each line with its first row's index, so the pages cut over the lines start at rows. A stub list in page
  coordinates: its rows' boxes, their order (a row after it in its parent: its divider), no groups.
*/
describe("readLines: a grid's cells read as one line each, a column's rows as before", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** A list at y = 100 drawing `cells` ({ top, height } below the list's top, in order), with a bottom padding of `pad`. */
  function drawnList(cells: ReadonlyArray<{ top: number; height: number }>, pad = 0) {
    const html = { root: true };
    const listTop = 100;
    const rows: Array<Record<string, unknown>> = [];
    cells.forEach((c, i) => {
      rows.push({
        getBoundingClientRect: () => ({ top: listTop + c.top, bottom: listTop + c.top + c.height, height: c.height }),
        closest: () => null,
        get nextElementSibling() {
          return rows[i + 1] ?? null;
        },
      });
    });
    const list = {
      getClientRects: () => [{}],
      getBoundingClientRect: () => ({ top: listTop, width: 900 }),
      querySelectorAll: (selector: string) => (selector === "[data-ws-row]" ? rows : []),
      contains: () => true,
    };
    vi.stubGlobal("document", { documentElement: html });
    vi.stubGlobal("getComputedStyle", (el: unknown) => (el === html ? { fontSize: "16px" } : { paddingBottom: `${pad}px`, borderBottomWidth: "0px" }));
    return list as unknown as HTMLElement;
  }
  const read = (list: HTMLElement, total: number, across?: number) => readLines(list, { rowSelector: "[data-ws-row]", groupSelector: "[data-ws-group]", total, probeRem: 4, key: "k", across })!;

  it("a grid of two columns: a line a pair of cells, from its top to its tallest cell, each line's first row its index", () => {
    // Players at 1440 × 900: lines of 64px, then a line of a tagline's rows (97px), then one row alone on the last line.
    const cells = [0, 0, 64, 64, 128, 128, 225].map((top, i) => ({ top, height: i === 4 || i === 5 ? 97 : 64 }));
    const m = read(drawnList(cells, 0), 7, 2);
    expect(m.lines.map((l) => [l.top, l.bottom, l.divided])).toEqual([
      [0, 64, true],
      [64, 128, true],
      [128, 225, true],
      [225, 289, false],
    ]);
    expect(m.firsts).toEqual([0, 2, 4, 6]);
    expect(m.width).toBe(900);
    // Its pages cut over the lines start at rows: in 160px, two lines of 64px (four rows), the taller line alone (two rows), the last row.
    const starts = lineStartsToRows(pageStarts({ lines: m.lines, room: 160 }), m.firsts);
    expect(starts).toEqual([0, 4, 6]);
    expect(startsSizes(starts, 7)).toEqual([4, 2, 1]);
  });

  it("a column of rows: a line a row, the probe's lines for rows not drawn, the list's bottom padding as its tail", () => {
    const m = read(drawnList([0, 50, 100].map((top) => ({ top, height: 50 })), 6), 5);
    expect(m.lines.map((l) => [l.top, l.bottom])).toEqual([
      [0, 50],
      [50, 100],
      [100, 150],
      [150, 214],
      [214, 278],
    ]);
    expect(m.firsts).toEqual([0, 1, 2, 3, 4]);
    expect(m.tail).toBe(6);
    expect(m.lead).toBe(0);
  });

  it("a grid with rows not drawn: they fill the last drawn line, then make lines of `across` at the probe's height", () => {
    const m = read(drawnList([0, 0, 64].map((top) => ({ top, height: 64 }))), 6, 2);
    // Drawn: [0, 1] and [2]; the fourth row fills the second line, the fifth and sixth make a probe line.
    expect(m.firsts).toEqual([0, 2, 4]);
    expect(m.lines.map((l) => [l.top, l.bottom])).toEqual([
      [0, 64],
      [64, 128],
      [128, 192],
    ]);
  });
});
