import * as React from "react";

/*
  Height-aware pages (All Champions' one-screen workspace, the owner's request of 27 Nov 2026;
  docs/RESPONSIVE.md, "All Champions' workspace"): a list that would grow past the window shows as
  many complete rows as fit between its first row and its footer instead, and a pager reaches the
  rest. Nothing scrolls inside, nothing is clipped, and text never shrinks: a shorter window shows
  fewer rows. The measure itself is useRowBudget (fit-rows.tsx); these are its pure parts, and the
  page a list shows as its rows, its order, its selection or its budget change (usePagedList).

  No record is ever out of reach: every row is on exactly one page (pageRange, slotPages), the pager
  reaches every page, the lists' keys cross pages, and the searches find by name.
*/

/** Complete rows that fit: floor((room + lastLess) / rowPx), at least `min` (1), at most `max`. rowPx ≤ 0 gives min. */
export function rowBudget({ room, rowPx, lastLess = 0, min = 1, max = Infinity }: { room: number; rowPx: number; lastLess?: number; min?: number; max?: number }): number {
  if (!(rowPx > 0) || !Number.isFinite(room)) return min;
  // A hundredth of a pixel absorbs the rounding of fractional layouts (a 16.5px root): never a whole row.
  const fits = Math.floor((room + lastLess + 0.01) / rowPx);
  return Math.max(min, Math.min(max, fits));
}

/** A drawn row as useRowBudget's "cumulative" mode reads it: where it ends below the first row's top, and whether it has its divider. */
export interface DrawnRow {
  /** Its bottom less the first drawn row's top (px, as laid out: the gaps between rows included). */
  bottom: number;
  /** Its height (px, as drawn). */
  height: number;
  /** It has a row after it in the list, so it carries its divider (Tailwind's divide-y: `lastLess` px), which it loses as a page's last row. */
  divided: boolean;
}

/**
 * How many of the drawn rows, in the list's order, make its first column (pure, for the cumulative
 * mode): the leading run whose left edge is the first row's, to the pixel. A one-column list is all of
 * them; a column-major grid of two (usePagedGrid) draws its second column's cells after the first's,
 * their tops starting again from the top, so counting on through them would count a column twice.
 */
export function firstColumnRun(boxes: ReadonlyArray<{ left: number }>): number {
  if (!boxes.length) return 0;
  const left = boxes[0]!.left;
  let n = 1;
  while (n < boxes.length && Math.abs(boxes[n]!.left - left) <= 1) n++;
  return n;
}

/**
 * Complete rows that fit by their own heights (useRowBudget's mode "cumulative", for a list whose rows
 * are not one height: a card with an optional line, a group of fields): the drawn rows in their order,
 * as many as end within `room` (each counted as the page's last: without its divider); where every
 * drawn row fits, more at `pitch` each (the tallest drawn row with its divider, and the gap between
 * rows), as many as still fit. At least `min` (1), at most `max`; no row drawn gives `min`. For rows of
 * one height it is rowBudget's count exactly (row-budget.test.ts).
 */
export function cumulativeRows({ room, rows, gap = 0, lastLess = 0, min = 1, max = Infinity }: { room: number; rows: readonly DrawnRow[]; gap?: number; lastLess?: number; min?: number; max?: number }): number {
  if (!rows.length || !Number.isFinite(room)) return min;
  // The same hundredth of a pixel as rowBudget's, for a fractional layout's rounding.
  const end = (r: DrawnRow) => r.bottom - (r.divided ? lastLess : 0);
  let n = 0;
  while (n < rows.length && end(rows[n]!) <= room + 0.01) n++;
  if (n < rows.length) return Math.max(min, Math.min(max, n));
  const pitch = Math.max(...rows.map((r) => r.height + (r.divided ? 0 : lastLess))) + Math.max(0, gap);
  const more = pitch > 0 ? Math.max(0, Math.floor((room - end(rows[n - 1]!) + 0.01) / pitch)) : 0;
  return Math.max(min, Math.min(max, n + more));
}

/**
 * A line of a cumulative list as the measure reads it, every line drawn at once in its groups
 * (useRowBreaks): its box below the list's top, whether it carries a divider it loses as a page's last
 * line (Tailwind's divide-y: `lastLess` px), and its group's index in `groups`, where the list draws
 * groups.
 */
export interface LineBox {
  top: number;
  bottom: number;
  divided: boolean;
  group?: number | null;
}

/** A group's box below the list's top (the element holding its heading and its lines: data-ws-group). */
export interface GroupBox {
  top: number;
  bottom: number;
}

/** A drawn row of a cumulative list as the measure reads it (readLines): its box below the list's top, its divider (a row after it in its parent) and its group. */
export interface RowBox {
  top: number;
  bottom: number;
  divided: boolean;
  group: number | null;
}

/**
 * A cumulative list's lines from its drawn rows, in their order (pure, for readLines): a row whose top is within 1px of the
 * line's top, in the same group, is on that line (a grid's two or three cells side by side: Players' roster), so a line of a
 * grid is counted once, not once a cell; a list of one row a line (a column of rows, the champion picker's lines, Team
 * Matches' groups) has a line a row, as before. A line's box runs from its top to its tallest row's bottom (a grid's line is as
 * tall as its tallest cell); its divider is its last row's, its group its first row's. `firsts` holds each line's first row (an
 * index into the rows), where its page starts when a page starts on it (lineStartsToRows). Rows past `total` are left out (the
 * render that measures new rows may still draw the old); rows the list did not draw (`total` more than drawn) are counted after
 * the last, `across` a line (the last drawn line filled first), each line `probe` px.
 */
export function rowLines(rows: readonly RowBox[], o: { total: number; across?: number; probe: number }): { lines: LineBox[]; firsts: number[] } {
  const lines: LineBox[] = [];
  const firsts: number[] = [];
  const drawn = rows.slice(0, Math.max(0, o.total));
  drawn.forEach((r, i) => {
    const line = lines[lines.length - 1];
    if (line && Math.abs(r.top - line.top) <= 1 && (r.group ?? null) === (line.group ?? null)) {
      line.top = Math.min(line.top, r.top);
      line.bottom = Math.max(line.bottom, r.bottom);
      line.divided = r.divided;
      return;
    }
    lines.push({ top: r.top, bottom: r.bottom, divided: r.divided, group: r.group ?? null });
    firsts.push(i);
  });
  const across = Math.max(1, Math.floor(o.across ?? 1) || 1);
  let placed = drawn.length;
  // The last drawn line's free cells take the first rows not drawn (a grid's line of one of two).
  if (lines.length && placed < o.total) placed = Math.min(o.total, placed + Math.max(0, across - (placed - firsts[firsts.length - 1]!)));
  while (placed < o.total) {
    const top = lines.length ? lines[lines.length - 1]!.bottom : 0;
    lines.push({ top, bottom: top + o.probe, divided: false, group: null });
    firsts.push(placed);
    placed += across;
  }
  return { lines, firsts };
}

/**
 * Where a cumulative list's pages start as row indexes (pure): pageStarts cuts lines, and a page starting on a line starts at
 * that line's first row (`firsts`: rowLines'), so the list's pages (usePagedRows' startsRange, startsSizes, startsPageOf and its
 * data-starts) count rows, a grid's line of two rows two of them. A list of a line a row is unchanged.
 */
export function lineStartsToRows(starts: readonly number[], firsts: readonly number[]): number[] {
  return starts.map((s) => firsts[s] ?? s);
}

/**
 * The height a page of lines `from`..`to` (0-based, inclusive) is drawn at (pure, for pageStarts):
 * from its first line's top, less the heading its group draws above it (a page that starts inside a
 * group draws that heading again, as tall as where the group starts), to its last line's bottom, less
 * the divider it loses there, plus what its group draws under its lines (a padding) and the list's own
 * `tail` (its bottom padding and border). Between the two, the lines, the headings of the groups that
 * start on the page and the gaps are as the whole list draws them.
 */
export function pageHeight(lines: readonly LineBox[], groups: readonly GroupBox[], from: number, to: number, lastLess = 0, tail = 0): number {
  return heightOf(lines, groups, groupSpans(lines, groups.length), from, to, lastLess, tail);
}

/** Each group's first and last line (indexes into `lines`; -1 where it holds none). */
function groupSpans(lines: readonly LineBox[], count: number): { first: number[]; last: number[] } {
  const first = Array.from({ length: count }, () => -1);
  const last = Array.from({ length: count }, () => -1);
  lines.forEach((l, i) => {
    if (l.group == null || l.group < 0 || l.group >= count) return;
    if (first[l.group] === -1) first[l.group] = i;
    last[l.group] = i;
  });
  return { first, last };
}

function heightOf(lines: readonly LineBox[], groups: readonly GroupBox[], spans: { first: number[]; last: number[] }, from: number, to: number, lastLess: number, tail: number): number {
  const top = lines[from]!;
  const end = lines[to]!;
  const g = top.group != null ? (groups[top.group] && spans.first[top.group]! >= 0 ? top.group : null) : null;
  const h = end.group != null ? (groups[end.group] && spans.last[end.group]! >= 0 ? end.group : null) : null;
  // The heading above the page's first line: its group's, from where the group starts to its first line.
  const head = g !== null ? lines[spans.first[g]!]!.top - groups[g]!.top : 0;
  // What its last line's group draws under its lines (a padding).
  const under = h !== null ? groups[h]!.bottom - lines[spans.last[h]!]!.bottom : 0;
  return end.bottom - (end.divided ? lastLess : 0) + under + tail - (top.top - head);
}

/**
 * Where a cumulative list's pages start (pure; useRowBreaks, usePagedRows' mode "cumulative"): the
 * lines cut once over the whole list, greedily, by their own heights as a page draws them (pageHeight:
 * a line, the group headings the page draws, an empty group's line), each page holding as many lines
 * as end within `room` from the list's top, and at most `max`. A page always holds a line, even one
 * taller than the room (the frame then grows by the deficit, never hiding it). The pages depend on the
 * list and the room only, never on the page drawn, so every line is on exactly one page, Next and
 * Previous walk the same pages, and a resize re-cuts them once. 0-based indexes, the first always 0;
 * [0] for an empty list (one empty page).
 */
export function pageStarts({ lines, groups = [], room, lastLess = 0, tail = 0, max = Infinity }: { lines: readonly LineBox[]; groups?: readonly GroupBox[]; room: number; lastLess?: number; tail?: number; max?: number }): number[] {
  const starts = [0];
  const most = Math.max(1, Math.floor(max) || 1);
  // The same hundredth of a pixel as rowBudget's, for a fractional layout's rounding; a room that is not a number holds a line a page.
  const spans = groupSpans(lines, groups.length);
  const fits = (from: number, to: number) => Number.isFinite(room) && heightOf(lines, groups, spans, from, to, lastLess, tail) <= room + 0.01;
  let from = 0;
  for (let i = 1; i < lines.length; i++) {
    if (i - from + 1 > most || !fits(from, i)) {
      starts.push(i);
      from = i;
    }
  }
  return starts;
}

/** The page (1-based) of `starts` holding the line at `index` (0-based): the last page starting at or before it. */
export function startsPageOf(starts: readonly number[], index: number): number {
  let page = 1;
  for (let p = 1; p < starts.length && starts[p]! <= index; p++) page = p + 1;
  return page;
}

/** The lines page `page` of `starts` holds, 1-based and inclusive ("8–14 of 30"); 0–0 for an empty list. */
export function startsRange(starts: readonly number[], page: number, total: number): { from: number; to: number } {
  if (total <= 0) return { from: 0, to: 0 };
  const p = Math.min(Math.max(1, Math.floor(page) || 1), Math.max(1, starts.length));
  return { from: (starts[p - 1] ?? 0) + 1, to: p < starts.length ? starts[p]! : total };
}

/** The lines each page of `starts` holds, for `total` lines. */
export function startsSizes(starts: readonly number[], total: number): number[] {
  if (total <= 0) return [0];
  return starts.map((s, i) => (i + 1 < starts.length ? starts[i + 1]! : total) - s);
}

/** Pages for `total` rows at `perPage` a page: at least 1 (an empty list is one page). */
export function pageCount(total: number, perPage: number): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / Math.max(1, perPage)));
}

/** The page (1-based) holding the row at `index` (0-based). */
export function pageOf(index: number, perPage: number): number {
  return Math.floor(Math.max(0, index) / Math.max(1, perPage)) + 1;
}

/** The rows a page holds, 1-based and inclusive ("8–14 of 30"); 0–0 for an empty list. */
export function pageRange(page: number, perPage: number, total: number): { from: number; to: number } {
  if (total <= 0) return { from: 0, to: 0 };
  const p = clampPage(page, total, perPage);
  return { from: (p - 1) * perPage + 1, to: Math.min(total, p * perPage) };
}

/** A page that exists for this many rows. */
export function clampPage(page: number, total: number, perPage: number): number {
  return Math.min(Math.max(1, Math.floor(page) || 1), pageCount(total, perPage));
}

/** The page after a change: the selected item's, if any and present; else the page holding `firstShown`. */
export function keepPage({ perPage, firstShown, selected, pageOf: of = (i: number) => pageOf(i, perPage) }: { perPage: number; firstShown: number; selected?: number | null; pageOf?: (index: number) => number }): number {
  return selected != null && selected >= 0 ? of(selected) : of(Math.max(0, firstShown));
}

/** Rows a page's column-major grid needs: min(perColumn, ceil(onPage / columns)), so 4 cells are 2 + 2, not 4 + 0. */
export function columnRows(onPage: number, perColumn: number, columns: 1 | 2): number {
  return Math.max(1, Math.min(perColumn, Math.ceil(Math.max(0, onPage) / columns)));
}

export type Slot<T> = { kind: "row"; item: T; index: number } | { kind: "divider" };

/**
 * Pages of slots in the win-rate orders (the lane opponents' small-sample divider, a slot of its
 * own): the divider goes before the first small sample (`divider`, its index in `rows`), never as a
 * page's last slot (that page ends one slot early), and again at the top of every page that starts
 * inside the small samples, so each page says why its grey rows come last. With divider null (Most
 * games), or pages too small for a divider and a row (perPage under 2), plain pages.
 */
export function slotPages<T>(rows: readonly T[], perPage: number, divider: number | null): Slot<T>[][] {
  const per = Math.max(1, Math.floor(perPage));
  const line = divider !== null && divider >= 0 && divider < rows.length && per >= 2 ? divider : null;
  const pages: Slot<T>[][] = [];
  let page: Slot<T>[] = [];
  let i = 0;
  while (i < rows.length) {
    if (line !== null && i >= line) {
      if (page.length === 0) page.push({ kind: "divider" });
      else if (i === line) {
        // The divider would be this page's last slot: the page ends here, and the next one starts with it.
        if (page.length + 1 >= per) {
          pages.push(page);
          page = [];
          continue;
        }
        page.push({ kind: "divider" });
      }
    }
    page.push({ kind: "row", item: rows[i]!, index: i });
    i += 1;
    if (page.length >= per) {
      pages.push(page);
      page = [];
    }
  }
  if (page.length) pages.push(page);
  if (!pages.length) pages.push([]);
  return pages;
}

/** The page (1-based) of `pages` that holds the row at `index`; 1 when none does. */
export function slotPageOf<T>(pages: ReadonlyArray<ReadonlyArray<Slot<T>>>, index: number): number {
  const at = pages.findIndex((p) => p.some((s) => s.kind === "row" && s.index === index));
  return at < 0 ? 1 : at + 1;
}

/** What a paged list shows from, compared with what it showed (usePagedList). */
export interface PagedInputs {
  /** Rows a page; null while not paged (flow, or not measured yet). */
  perPage: number | null;
  total: number;
  /** The selected item's key (the open champion, the open opponent), or null. */
  selected: string | null;
  /** Its index in the rows now, or -1 where they do not hold it (a search hides it, a filter dropped it). */
  selectedIndex: number;
  /** The search's words: typing goes back to page 1. */
  search: string;
  /** The order: the selected item's page, else page 1. */
  order: unknown;
  /** The data (a filter's new answer): the selected item's page if it is still listed, else page 1. */
  data: unknown;
  /** Anything else that starts the list again (the opponents' position). */
  reset?: unknown;
  /**
   * A cumulative list's pages (where its pages start, joined: usePagedRows' mode "cumulative"), whose
   * pages are not `perPage` each: another layout is another budget, as another `perPage` is.
   */
  layout?: string;
}

export interface PagedState extends PagedInputs {
  page: number;
  /** The index of the first row the page showed. */
  first: number;
}

/**
 * The page a list shows after a change (docs/RESPONSIVE.md, "All Champions' workspace", the page
 * state): `prev` is what it showed and from what, `next` what it shows from now; `pageOfIndex` and
 * `pages` are the new pages' (plain or slot pages). In order:
 *  - another position (`reset`): page 1;
 *  - new data (a filter): the selected item's page if it is listed, else page 1;
 *  - typed in the search: page 1 (the open champion stays open even if its row is hidden);
 *  - another order: the selected item's page, else page 1;
 *  - another item selected (a row, a key, ‹ ›, Back): its page; closing keeps the page;
 *  - another budget (a resize, a zoom, the sidebar, a band wrapping; a cumulative list's pages cut
 *    again: `layout`): the selected item's page, else the page holding the first row shown before;
 *  - else the same page, within the pages there are now.
 */
export function pagedListNext(prev: PagedState, next: PagedInputs, pageOfIndex: (index: number) => number, pages: number): number {
  const clamp = (p: number) => Math.min(Math.max(1, p), Math.max(1, pages));
  const selectedPage = next.selectedIndex >= 0 ? pageOfIndex(next.selectedIndex) : null;
  if (next.perPage === null) return clamp(prev.page);
  if (!Object.is(prev.reset, next.reset)) return 1;
  if (!Object.is(prev.data, next.data)) return clamp(selectedPage ?? 1);
  if (prev.search !== next.search) return 1;
  if (!Object.is(prev.order, next.order)) return clamp(selectedPage ?? 1);
  if (prev.selected !== next.selected && next.selected !== null && selectedPage !== null) return clamp(selectedPage);
  if (prev.perPage !== next.perPage || prev.layout !== next.layout) return clamp(selectedPage ?? pageOfIndex(prev.perPage === null ? 0 : prev.first));
  return clamp(prev.page);
}

/** What a paged list follows (useFollowed): the item open now, and the one just closed while the list comes back. */
export interface Followed {
  open: string | null;
  /** The item just closed, until the list has drawn its pages again. */
  left: string | null;
}

/** The next Followed for the item open now: closing keeps the item just closed as `left`; opening another drops it. */
export function followedNext(prev: Followed, open: string | null): Followed {
  if (prev.open === open) return prev;
  return { open, left: open === null ? prev.open : null };
}

/**
 * The item a paged list follows (usePagedList's `selected`): the open one; once it closes, the one
 * just closed, until the list has drawn its pages (`paged`), so the list comes back on the page
 * holding it (the lane opponents: All opponents or Escape back to the grid on the page holding the
 * opponent just left, docs/MATCHUPS.md), even where its pages are measured only then (a linked
 * opponent: the grid was never drawn). Then it lets go, and later changes keep the page as usual.
 */
export function useFollowed(open: string | null, paged: boolean): string | null {
  const [state, setState] = React.useState<Followed>({ open, left: null });
  let current = state;
  const next = followedNext(state, open);
  if (next !== state) {
    current = next;
    setState(next);
  }
  const followed = current.open ?? current.left;
  // Drawn in its pages: this render shows the page holding it (usePagedList reads it below), and it lets go, so later
  // changes keep the page as usual (decided during render, as usePagedList's page is: never a render late).
  if (current.left !== null && paged) setState({ ...current, left: null });
  return followed;
}

const sameInputs = (a: PagedInputs, b: PagedInputs) =>
  a.perPage === b.perPage && a.total === b.total && a.selected === b.selected && a.selectedIndex === b.selectedIndex && a.search === b.search && Object.is(a.order, b.order) && Object.is(a.data, b.data) && Object.is(a.reset, b.reset) && a.layout === b.layout;

/**
 * A paged list's page (pagedListNext), kept in the component's state: decided during render from
 * what changed (React's "information from previous renders" pattern), so the page drawn is never a
 * render late. `go` is a page the reader chose (the pager, a key). `pageOfIndex(index)`, `firstOf(page)`
 * and `pages` describe the pages at the current budget (plain pages by default).
 */
export function usePagedList(next: PagedInputs, shape?: { pageOfIndex: (index: number) => number; firstOf: (page: number) => number; pages: number }): { page: number; go: (page: number) => void } {
  const per = next.perPage ?? 1;
  const pageOfIndex = shape?.pageOfIndex ?? ((i: number) => pageOf(i, per));
  const firstOf = shape?.firstOf ?? ((p: number) => (p - 1) * per);
  const pages = shape?.pages ?? pageCount(next.total, per);
  const [state, setState] = React.useState<PagedState>(() => {
    const page = next.perPage !== null && next.selectedIndex >= 0 ? pageOfIndex(next.selectedIndex) : 1;
    return { ...next, page, first: firstOf(page) };
  });
  let current = state;
  if (!sameInputs(state, next)) {
    const page = pagedListNext(state, next, pageOfIndex, pages);
    current = { ...next, page, first: firstOf(page) };
    setState(current);
  }
  const page = Math.min(Math.max(1, current.page), Math.max(1, pages));
  const firstRef = React.useRef(firstOf);
  React.useLayoutEffect(() => {
    firstRef.current = firstOf;
  });
  const go = React.useCallback((p: number) => setState((s) => ({ ...s, page: p, first: firstRef.current(p) })), []);
  return { page, go };
}
