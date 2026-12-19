"use client";

import * as React from "react";
import { workspaceWindowMax } from "./posture";
import { layoutHeight } from "@/lib/screen";
import { cumulativeRows, firstColumnRun, lineStartsToRows, pageHeight, pageStarts, rowBudget, rowLines, type DrawnRow, type GroupBox, type LineBox } from "./row-budget";

/*
  Fit rows (Release 16, round 3): a list on a one-screen page that shows as many rows as fit above the
  window's bottom, the rest behind its Show all or "and N more" (Leaderboards' multikills and
  milestones, the Overview's recent champions). The server draws the conservative overview, by the
  window's height in tiers of CSS (globals.css, board-at-*), so the first paint fits the windows they
  are tuned for and rows are only added there; once the page is interactive, the list measures the room under it and
  shows more rows where they fit, at its own end (the last part of its column, so nothing under it
  moves); where even the tiers' rows run past the window (a larger team), it shows fewer, down to the
  first row, so nothing runs past it.

  Since Release 19 every fitted list keeps a guard band above the window's bottom (FIT_GUARD_REM), and
  the server's tiers draw one row fewer than fit the windows they are tuned for, so neither the first
  paint nor the fitted list ends within a few pixels of the window (CI's browser sets text a little
  wider than this container's, and two one-screen specs flipped on it in Release 18).

  The rows carry `data-ov-rank` (1-based: the order in which they are shown), a caption that heads some
  of them `data-ov-caption` (the rank of its first row). The list's element carries the mode in
  `attribute`: its CSS value ("closed" for a board, "css" for the champions), where the tiers' classes
  apply; "measure" for the instant it is measured, every row drawn (never painted: it is put back in
  the same task); "fit" once measured, where every row is drawn but those past the count, hidden by a
  rule the component writes (FitStyle).
*/

/** The fitted count, how many rows stay hidden, and the highest rank (for the rule that hides them). */
export interface Fit {
  count: number;
  more: number;
  ranks: number;
}

/**
 * The guard band (Release 19, the owner's request of 26 Nov 2026: no layout that depends on 2px of
 * spare room): a fitted list never ends within this much of the window's bottom (above the page's
 * own bottom padding), so a wider run of glyphs (CI's browser sets text about 0.5% wider than this
 * container's), a late font swap or a chart that loads late cannot push the page past the window.
 * 1rem: 16px at 1440, about 17.7px at 1920. It costs at most one row, which the list's "and N more"
 * counts. The profile's primary pool folds by the same margin (profile-editor.tsx, usePoolFit).
 */
export const FIT_GUARD_REM = 1;

/** The guard band in px at the page's root size. */
export function fitGuardPx(): number {
  return FIT_GUARD_REM * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
}

/**
 * Where the first screen ends for a list, in the page's coordinates: the window's bottom less the
 * page's bottom padding (`#content`'s, so the page does not scroll) and the guard band. With a
 * `sibling` (the column beside the list's, the Overview's pools) that itself runs past the window's
 * bottom less that padding, the page scrolls anyway, and the list may run to that column's bottom
 * instead: it then shows every row that fits beside it, rather than one or two while the page scrolls
 * past them (large text). A sibling that ends inside the window, in the guard band included, leaves
 * the first screen's limit: the page does not scroll for it, so the band stands (a six-row pool drawn
 * whole for an instant before it folds, after a live resize, ended there and took the rail's last
 * row into the band: the review of Release 19).
 */
export function fitLimit(sibling?: string): number {
  const main = document.getElementById("content");
  const pad = main ? parseFloat(getComputedStyle(main).paddingBottom) || 0 : 0;
  // The rows' bottoms are read in the page's coordinates (their box plus the scroll), and the first screen is the page's top.
  const windowEnd = layoutHeight() - pad;
  const firstScreen = windowEnd - fitGuardPx();
  const found = sibling ? document.querySelector(sibling) : null;
  // In the one-screen workspace the page never scrolls, and the column beside is stretched to the grid it shares with the list
  // (it grows with the list): it never licenses the list to run past the window (docs/RESPONSIVE.md, "Profile Overview").
  const beside = found && !(typeof found.closest === "function" && found.closest("[data-workspace]")) ? found : null;
  const besideBottom = beside && beside.getBoundingClientRect().height > 0 ? beside.getBoundingClientRect().bottom + window.scrollY : -Infinity;
  // A column that ends at the window's end (the one-screen workspace's pools, stretched to the frame's foot) does not run
  // past it: half a pixel of rounding is not a scroll.
  return besideBottom > windowEnd + 0.5 ? besideBottom : firstScreen;
}

/**
 * The count the rows fit at (pure, for its unit test): from the CSS tiers' count, as many more as
 * still end at or above `limit`, then fewer, down to the first, while the list ends past it.
 * `items` are the rows' ranks and heights, `caps` the captions' (each with the rank of its first
 * row), `bottomAll` where the list (or its card) ends with every row drawn.
 */
export function fitCount({ items, caps, bottomAll, limit, cssCount }: { items: ReadonlyArray<{ rank: number; h: number }>; caps: ReadonlyArray<{ first: number; h: number }>; bottomAll: number; limit: number; cssCount: number }): Fit {
  const ranks = Math.max(...items.map((i) => i.rank));
  const bottomFor = (k: number) => bottomAll - items.filter((i) => i.rank > k).reduce((s, i) => s + i.h, 0) - caps.filter((c) => c.first > k).reduce((s, c) => s + c.h, 0);
  let count = Math.max(1, Math.min(cssCount, ranks));
  while (count < ranks && bottomFor(count + 1) <= limit) count++;
  // Where even the tiers' rows run past the limit (a larger team lengthening the column above), fewer, down to the first.
  while (count > 1 && bottomFor(count) > limit) count--;
  return { count, more: items.filter((i) => i.rank > count).length, ranks };
}

const shown = (el: Element) => el.getBoundingClientRect().height > 0;

/**
 * How many rows fit: every row drawn for a moment (the `measure` mode), each row's and caption's
 * height read, then the most rows whose list ends at or above the first screen's end (fitLimit: the
 * window's bottom less the page's bottom padding and the guard band, or the sibling column's bottom
 * where the page scrolls anyway): more than the CSS tiers show where there is room, fewer (down to
 * the first row) where even theirs run past it.
 */
export function measureFit(el: HTMLElement, attribute: string, cssMode: string, outer?: string, sibling?: string): Fit | null {
  const before = el.getAttribute(attribute);
  el.setAttribute(attribute, cssMode);
  const rows = [...el.querySelectorAll<HTMLElement>("[data-ov-rank]")];
  if (!rows.length) {
    if (before !== null) el.setAttribute(attribute, before);
    return null;
  }
  const cssCount = Math.max(0, ...rows.filter(shown).map((r) => Number(r.dataset.ovRank)));
  el.setAttribute(attribute, "measure");
  // The card the list ends (its padding and border under the list count too): the list itself where it is the card.
  const bottomAll = ((outer ? el.closest(outer) : null) ?? el).getBoundingClientRect().bottom + window.scrollY;
  const items = rows.map((r) => ({ rank: Number(r.dataset.ovRank), h: r.getBoundingClientRect().height }));
  const caps = [...el.querySelectorAll<HTMLElement>("[data-ov-caption]")].map((c) => ({ first: Number(c.dataset.ovCaption), h: c.getBoundingClientRect().height }));
  if (before !== null) el.setAttribute(attribute, before);
  return fitCount({ items, caps, bottomAll, limit: fitLimit(sibling), cssCount });
}

/** The rule hiding the rows past the fitted count, scoped to the list (`selector`) in its `fit` mode. */
export function FitStyle({ selector, fit }: { selector: string; fit: Fit }) {
  if (fit.count >= fit.ranks) return null;
  const past = Array.from({ length: fit.ranks - fit.count }, (_, i) => fit.count + 1 + i);
  const css = `${selector} :is(${past.map((r) => `[data-ov-rank="${r}"],[data-ov-caption="${r}"]`).join(",")}){display:none!important}`;
  return <style>{css}</style>;
}

/**
 * Measures `ref`'s list while `active()` holds (else null: the CSS tiers stand), again on every resize,
 * whenever `key` changes (the fold opened or closed, the list's size), once the fonts have loaded, and
 * whenever the page's frame or the `sibling` column changes size. In a layout effect, so the fitted rows are drawn before the browser
 * paints the interactive page.
 */
export function useFit(ref: React.RefObject<HTMLElement | null>, attribute: string, cssMode: string, active: (el: HTMLElement) => boolean, key: unknown, outer?: string, sibling?: string): Fit | null {
  const [fit, setFit] = React.useState<Fit | null>(null);
  // The test of whether to measure, kept current without re-subscribing (it is a function of the element only).
  const activeRef = React.useRef(active);
  React.useLayoutEffect(() => {
    activeRef.current = active;
  });
  const measure = React.useCallback(() => {
    const el = ref.current;
    if (!el || !activeRef.current(el)) return setFit(null);
    const next = measureFit(el, attribute, cssMode, outer, sibling);
    setFit((was) => (was && next && was.count === next.count && was.more === next.more && was.ranks === next.ranks ? was : next));
  }, [ref, attribute, cssMode, outer, sibling]);
  React.useLayoutEffect(() => {
    measure();
    window.addEventListener("resize", measure);
    void document.fonts?.ready.then(measure);
    // The page's frame changing size measures again as well: a resize's root size and column widths can settle a frame or
    // more after its event (seen in Chromium with reduced motion emulated: the Production check read 1920 × 950 with the rows
    // fitted for the root size of 1440, the milestones 16px past the window). Measuring leaves the layout as it was, and the
    // fitted rows change it once, to a size that measures the same, so this settles.
    const frame = typeof ResizeObserver === "function" ? document.getElementById("content") : null;
    const observer = frame ? new ResizeObserver(() => measure()) : null;
    if (frame) observer?.observe(frame);
    // The column beside the list as well (the Overview's pools): it changes height without the frame changing size while
    // the page fits (a six-row pool folding a commit after a resize was measured, an off role opened, Show all), and the
    // list measures again against it. No loop: the list's rows never change that column's height (the 2×2's pools sit
    // under the season's card, self-start, whatever the rail beside them holds).
    const beside = observer && sibling ? document.querySelector(sibling) : null;
    if (beside) observer?.observe(beside);
    return () => {
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [measure, key, sibling]);
  return fit;
}

/** A page of 59rem or more (Leaderboards' two columns), measured by the page's own element. */
export function wideBoard(el: HTMLElement): boolean {
  const page = el.closest<HTMLElement>("[data-testid=leaderboards]");
  return !!page && page.clientWidth / parseFloat(getComputedStyle(document.documentElement).fontSize) >= 59;
}

/**
 * The Overview's recent champions as a fitted list: the heading with "and N more" (the CSS tiers' words
 * until measured, then the fitted count's), and the rows. Only where the list is drawn (the 2×2).
 */
export function FitChampions({ total, heading, cssMore, children }: { total: number; heading: React.ReactNode; /** "and N more" by the CSS tiers, until measured. */ cssMore: React.ReactNode; children: React.ReactNode }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const id = React.useId().replace(/:/g, "");
  // Beside the pools' column: where it ends past the window (large text, an off role opened), the page scrolls anyway and the list runs to its bottom.
  const fit = useFit(ref, "data-fit", "css", shown, total, "[data-testid=recent-form]", "[data-testid=overview-pools]");
  return (
    <div ref={ref} data-fit={fit ? "fit" : "css"} data-fit-id={id} className="group/fit" data-testid="recent-form-champions-fit">
      {fit ? <FitStyle selector={`[data-fit-id="${id}"][data-fit="fit"]`} fit={fit} /> : null}
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
        {heading}
        {fit ? (
          fit.more ? (
            <p className="text-xs text-fg-subtle" data-testid="recent-form-champions-more">
              and {fit.more} more
            </p>
          ) : null
        ) : (
          cssMore
        )}
      </div>
      {children}
    </div>
  );
}

/**
 * Reads the layout with the heights held on purpose let go for the moment (`fn`): a paged list held to its tallest page and a
 * workspace window that only grows while it is open (data-ws-held, an inline min-height). The measures read what the rows
 * themselves take, so a held height never feeds back into the count it was held for. Synchronous: put back before anything
 * is painted.
 */
export function readNatural<T>(els: ReadonlyArray<Element | null | undefined>, fn: () => T): T {
  const held = els.filter((el): el is HTMLElement => el instanceof HTMLElement && !!el.style.minHeight).map((el) => [el, el.style.minHeight] as const);
  for (const [el] of held) el.style.minHeight = "";
  try {
    return fn();
  } finally {
    for (const [el, h] of held) el.style.minHeight = h;
  }
}

/**
 * Reads the layout (`fn`) with the root given no scrollbar for the moment, for a cumulative list's measuring render
 * (useRowBreaks): it draws every row at once, and the document runs past the window for that one render. Where scrollbars
 * take room (Chrome or Edge on Windows, a Mac set to always show them) the root's scrollbar would come off the list's width
 * for that read alone (a roster just over 84rem read two across while it is drawn three across). The page drawn has none: a
 * cumulative list pages only where the root never scrolls (the one-screen workspace, a window over a page it locks, a
 * fitted frame), so the read is taken at the width the page is drawn at. Synchronous: put back before anything is painted.
 */
export function withoutRootScrollbar<T>(fn: () => T): T {
  const root = document.documentElement;
  const was = root.style.overflow;
  root.style.overflow = "hidden";
  try {
    return fn();
  } finally {
    root.style.overflow = was;
  }
}

/**
 * Where a paged list's card may end (its border box's foot, in the page's coordinates as the rows' tops are read): the
 * window's foot less #content's bottom padding; inside a fixed frame marked [data-ws-frame] (the docked Peek's fitted body),
 * that frame's content box's foot; inside an open workspace window (DetailModal size "workspace", as tall as its content up
 * to the screen less 1rem above and below), the foot the window would have at its tallest, less what the window draws
 * under the card (its body's padding): the window's top, its most height and what lies under the card do not depend on the
 * rows, so this is never circular (the window's own foot would be: it follows the rows). Inside another open window (a fixed
 * height: the champion picker's), that window's foot less its bottom border. Read with nothing held (readNatural).
 */
export function cardEdge(card: HTMLElement): number {
  const box = card.closest<HTMLElement>("dialog[open]");
  if (box) {
    const r = box.getBoundingClientRect();
    const bb = parseFloat(getComputedStyle(box).borderBottomWidth) || 0;
    if (box.dataset.size === "workspace") {
      // Under the card: what the window draws after it (its body's padding), 0 where the card runs past the window's foot.
      const under = Math.max(0, r.bottom - bb - card.getBoundingClientRect().bottom);
      return r.top + workspaceWindowMax() - bb - under + window.scrollY;
    }
    return r.bottom - bb + window.scrollY;
  }
  // A frame of a fixed height that holds the card (the docked Peek's fitted body, [data-ws-frame]): its content box's foot.
  const frame = card.closest("[data-ws-frame]");
  if (frame) {
    const s = getComputedStyle(frame);
    return frame.getBoundingClientRect().bottom - (parseFloat(s.borderBottomWidth) || 0) - (parseFloat(s.paddingBottom) || 0) + window.scrollY;
  }
  const main = document.getElementById("content");
  const pad = main ? parseFloat(getComputedStyle(main).paddingBottom) || 0 : 0;
  return layoutHeight() - pad;
}

/** Where a paged list's card ends inside its bottom border (cardEdge less that border): the edge a footer pinned to the card's foot stands on. */
export function rowBudgetEdge(card: HTMLElement): number {
  return cardEdge(card) - (parseFloat(getComputedStyle(card).borderBottomWidth) || 0);
}

/**
 * A footer pinned to its card's foot (data-ws-pinned: WorkspaceFoot `pinned`, in an equal-height layout), not following the rows.
 * Not in a workspace window: the window is as tall as its content, so a pinned footer there follows the rows all the same (All
 * Champions' pane in its window).
 */
const pinnedFoot = (foot: Element) => foot.hasAttribute("data-ws-pinned") && !foot.closest("dialog[open][data-size=workspace]");

/**
 * What a card's top follows (for useRowBudget's `observe`): the elements drawn above it in its column, from the card up to its
 * workspace section ([data-workspace]): a filters row or a summary that wraps moves the list's first row. Observed for their
 * size, they ask the list to measure again. Never the card itself: as tall as its page (fit, don't fill), it changes height with
 * every page of rows of other heights, and a cumulative list measured again on each page would change its page size as it is
 * walked (Team Matches' pages, 30 Nov 2026).
 */
export function bandsAbove(card: Element | null): Element[] {
  const out: Element[] = [];
  for (let el: Element | null = card; el && el.parentElement; el = el.parentElement) {
    for (let sib = el.previousElementSibling; sib; sib = sib.previousElementSibling) out.push(sib);
    if (el.parentElement.hasAttribute("data-workspace") || el.parentElement.id === "content") break;
  }
  return out;
}

/** The elements whose children are a card's bands (bandsAbove's levels): from the card's parent up to its workspace section or #content. */
export function bandParents(card: Element | null): Element[] {
  const out: Element[] = [];
  for (let el: Element | null = card?.parentElement ?? null; el; el = el.parentElement) {
    out.push(el);
    if (el.hasAttribute("data-workspace") || el.id === "content") break;
  }
  return out;
}

/**
 * Observes a list's bands for their size (`observer`: the list's own ResizeObserver) and follows them as they mount and go: the
 * card's levels (bandParents) are watched for their children only, never deeper, so a page turn (rows changing inside the card)
 * never wakes it; on a change the bands are read again (`bands`), each new one observed, each one gone let go (the size it last
 * had no longer comes off), and `changed` called once: the list measures again, afresh (useRowBudget forgets the counts it took,
 * so the count a band took away comes back once it goes). A band that mounts after the list measured (Encounters' highlights,
 * after a filter that kept the count) is then followed like the ones that were there. Returns the way to stop watching (the
 * observer is the caller's to disconnect).
 */
export function watchBands(card: Element | null, bands: () => ReadonlyArray<Element | null | undefined>, observer: Pick<ResizeObserver, "observe" | "unobserve">, changed: () => void): () => void {
  const watched = new Set<Element>();
  const add = () => {
    let added = false;
    for (const band of bands())
      if (band && !watched.has(band)) {
        watched.add(band);
        observer.observe(band);
        added = true;
      }
    return added;
  };
  add();
  if (!card || typeof MutationObserver !== "function") return () => undefined;
  const changes = new MutationObserver(() => {
    let left = false;
    for (const band of [...watched])
      if (!band.isConnected) {
        watched.delete(band);
        observer.unobserve(band);
        left = true;
      }
    if (add() || left) changed();
  });
  for (const parent of bandParents(card)) changes.observe(parent, { childList: true });
  return () => changes.disconnect();
}

/**
 * What a card draws after its list that moves with the list (the DOM it reads, for listLimit): from the list up to the card,
 * at each level the elements stacked under it in its parent (a band, the footer, a gap: those whose top is at or below its
 * foot) and each parent's bottom padding and border, the card's own included. An element beside it (an ability's pane next
 * to the rows, a grid cell stretched to that pane's height) does not follow the rows, so it is not counted: the rows may run
 * down beside it. A footer drawn under the card (outside it) counts from the card's foot.
 */
export function followingExtent(list: HTMLElement, card: HTMLElement, foot?: HTMLElement | null): number {
  let sum = 0;
  for (let el: HTMLElement | null = list; el && el !== card; el = el.parentElement) {
    const parent: HTMLElement | null = el.parentElement;
    if (!parent) break;
    const bottom = el.getBoundingClientRect().bottom;
    let lowest = bottom;
    for (let sib = el.nextElementSibling; sib; sib = sib.nextElementSibling) {
      const r = sib.getBoundingClientRect();
      if (r.height <= 0 && r.width <= 0) continue;
      if (/absolute|fixed/.test(getComputedStyle(sib).position)) continue;
      if (r.top >= bottom - 1) lowest = Math.max(lowest, r.bottom);
    }
    sum += Math.max(0, lowest - bottom);
    const ps = getComputedStyle(parent);
    sum += (parseFloat(ps.paddingBottom) || 0) + (parseFloat(ps.borderBottomWidth) || 0);
  }
  if (foot && !card.contains(foot)) sum += Math.max(0, foot.getBoundingClientRect().bottom - card.getBoundingClientRect().bottom);
  return sum;
}

/**
 * Where a paged list's content may end (its own box's foot for the cumulative mode; with `rows`, its last row's foot), in the
 * page's coordinates, read with nothing held (readNatural): the card's edge less the guard band and what the card draws after
 * the list. A footer that follows the rows (fit, don't fill): what follows the list to the card's foot (the bands under it, the
 * footer, the paddings and borders: followingExtent) moves with it, so it comes off as measured, and the card ends at least the
 * guard above its edge. A footer pinned to the card's foot (an equal-height layout): the footer's height and the `below` bands,
 * less their slack, as before; the room between the rows and that footer is the card's own.
 */
export function listLimit(list: HTMLElement, o: { foot: HTMLElement; card: HTMLElement; below?: () => ReadonlyArray<Element | null | undefined>; belowSlack?: () => number; rows?: readonly HTMLElement[] }): number {
  const { foot, card } = o;
  if (pinnedFoot(foot)) return rowBudgetEdge(card) - fitGuardPx() - foot.getBoundingClientRect().height - belowRoom(list, o.below, o.belowSlack);
  // The card the list ends: the nearest data-ws-card round the measured one (a card's inner column: the profile's pools), its border included.
  const outer = card.closest<HTMLElement>("[data-ws-card]") ?? card;
  const end = list.getBoundingClientRect().bottom;
  // Under the last row inside the list (its padding, a group's): it follows the row.
  const drawn = o.rows?.filter((r) => r.getBoundingClientRect().height > 0) ?? [];
  const tail = drawn.length ? Math.max(0, end - Math.max(...drawn.map((r) => r.getBoundingClientRect().bottom))) : 0;
  return cardEdge(outer) - fitGuardPx() - followingExtent(list, outer, foot) - tail;
}

/**
 * The room the bands drawn after a list take (pure, for its unit test): from the list's end to the last band's end, less the
 * `slack` (room inside the card under its content that rows may take without moving the bands: useRowBudget's `belowSlack`),
 * never below 0; 0 with no band drawn.
 */
export function belowExtent(listBottom: number, bandBottoms: readonly number[], slack = 0): number {
  return bandBottoms.length ? Math.max(0, Math.max(...bandBottoms) - listBottom - Math.max(0, slack)) : 0;
}

/**
 * The room the bands drawn after a list take before its card's footer (useRowBudget's and useRowBreaks' `below`, less their
 * `belowSlack`): belowExtent of the drawn bands.
 */
function belowRoom(list: HTMLElement, below?: () => ReadonlyArray<Element | null | undefined>, slack?: () => number): number {
  const bands = (below?.() ?? []).filter((b): b is Element => !!b && b.getBoundingClientRect().height > 0);
  return belowExtent(list.getBoundingClientRect().bottom, bands.map((b) => b.getBoundingClientRect().bottom), bands.length ? (slack?.() ?? 0) : 0);
}

/** The drawn rows as the cumulative mode reads them: each one's bottom below the first's top (page coordinates), its height, its divider. */
function drawnRows(drawn: readonly HTMLElement[], top: number): DrawnRow[] {
  return drawn.map((r) => {
    const box = r.getBoundingClientRect();
    return { bottom: box.bottom + window.scrollY - top, height: box.height, divided: !!r.nextElementSibling };
  });
}

/** The gap between the list's rows: the widest drawn between two rows, else the list's own row gap (a flex or grid gap). */
function rowGap(list: HTMLElement, drawn: readonly HTMLElement[]): number {
  let gap = -Infinity;
  for (let i = 1; i < drawn.length; i++) gap = Math.max(gap, drawn[i]!.getBoundingClientRect().top - drawn[i - 1]!.getBoundingClientRect().bottom);
  if (gap > -Infinity) return Math.max(0, gap);
  return parseFloat(getComputedStyle(list).rowGap) || 0;
}

/**
 * Rows a paged list's column shows (All Champions' one-screen workspace, docs/RESPONSIVE.md): the
 * complete rows that fit between its first row and its card's footer, less the guard band
 * (FIT_GUARD_REM), measured against the window, never the frame's box (the frame grows with its
 * content wherever that is taller, so its box would be circular: fitLimit's rule). Null while not
 * measured yet. While inactive (flow, or the list not drawn: an opponent's games in its place) it
 * keeps returning the last count it measured, so a list that gives way and comes back finds its
 * pages as they were (callers gate it on the workspace themselves).
 *
 *   limit = innerHeight − #content's bottom padding − the guard − the footer − the card's bottom border
 *           (inside an open window: the window's foot less its border − the guard − the footer: rowBudgetEdge)
 *   top   = the first drawn row's top (the list's own where none is drawn)
 *   rows  = rowBudget(limit − top, the row's height, lastLess, at least 1, at most `cap`)
 *
 * It measures in a layout effect (the first interactive paint already shows the right page), on every
 * resize (a zoom fires one), once the fonts have loaded, and whenever the frame (#content: the
 * sidebar, the root), the footer or a band above the rows (`observe`: a line that wraps) changes
 * size. It never observes the rows: a new count changes only what lies below `top`, and the
 * footer's height does not depend on it, so it settles. The floor is one row: where even that does
 * not fit (below the workspace's least height), the card is taller than the frame, the frame grows,
 * and the page scrolls by exactly the deficit, never hiding anything.
 */
export function useRowBudget(
  listRef: React.RefObject<HTMLElement | null>,
  o: {
    footRef: React.RefObject<HTMLElement | null>;
    cardRef: React.RefObject<HTMLElement | null>;
    /** The list's row (the drawn ones are measured): `[data-ws-row]` by default (ui/workspace.tsx's data contract). */
    rowSelector?: string;
    /** The row's height in rem when none is drawn. */
    probeRem: number;
    /** 1 for a divided list whose last row has no border (Tailwind's divide-y). */
    lastLess?: number;
    active: boolean;
    /** The bands above the rows (read when it subscribes, and again as the card's column changes: watchBands): a wrap there moves the first row. */
    observe?: () => ReadonlyArray<Element | null | undefined>;
    /**
     * The bands drawn after the list, between its rows and the footer inside the card (read at each measure, and
     * observed): the room from the list's end to the last band's end comes off as the footer's height does (the
     * profile's closed pools under the open one). They follow the list, so that room does not change with the rows.
     */
    below?: () => ReadonlyArray<Element | null | undefined>;
    /**
     * Room inside the card under its content that rows may take without moving the `below` bands (read at each measure): it
     * comes off their room. A card stretched to a taller neighbour's height (Leaderboards' rankings, side by side in one row)
     * has that much free under its content; its rows may fill it before the row under both moves.
     */
    belowSlack?: () => number;
    /** What the rows are (their count, the champion, the position, the search, the order: primitives): measured again when it changes. */
    key: ReadonlyArray<string | number | boolean | null | undefined>;
    /** A browser test's cap on the measured count (server/demo/test-hooks.ts). */
    cap?: number | null;
    /**
     * For the read only (the same task, never painted): undoes what spreads spare room among the rows and returns what puts it
     * back, so they are counted at their own height, as a page draws them. A board whose rows share the room a taller neighbour
     * leaves it (Leaderboards' rankings, board-fill.ts) would otherwise be counted at a height that follows the neighbour's,
     * which can settle after this list was measured.
     */
    unspread?: () => (() => void) | void;
    /**
     * "uniform" (the default, All Champions' lists): rows of one height, counted at the tallest drawn row.
     * "cumulative": rows of several heights, the drawn rows counted by their own heights in order, then more
     * at the tallest drawn row's pitch where they all fit (cumulativeRows). The count is the page size of
     * every page, measured on the page drawn: a page whose rows are taller (more group headings) measures
     * another count, so a list cut by it client side would repeat or skip rows as it is walked (CI run
     * 46125624658). Only for a list cut elsewhere and keyed to measure once per list (a server-paged list's
     * `per`, usePagedGrid's cells); a client list of rows of several heights pages with usePagedRows' mode
     * "cumulative" (useRowBreaks: its pages cut once over the whole list).
     */
    mode?: "uniform" | "cumulative";
  },
): number | null {
  const [rows, setRows] = React.useState<number | null>(null);
  const opts = React.useRef(o);
  React.useLayoutEffect(() => {
    opts.current = o;
  });
  const { active, cap } = o;
  const key = JSON.stringify(o.key);
  // The count as last set, and the counts it took: a measure that would flip back to the count before the last (a row
  // whose height depends on what the page holds) settles on the smaller of the two, which fits either way, so the
  // measure always comes to rest.
  const current = React.useRef<number | null>(null);
  const taken = React.useRef<number[]>([]);
  const measure = React.useCallback(() => {
    const { footRef, cardRef, rowSelector = "[data-ws-row]", probeRem, lastLess = 0, mode = "uniform" } = opts.current;
    const list = listRef.current;
    const foot = footRef.current;
    const card = cardRef.current;
    if (!opts.current.active || !list || !foot || !card) return setRows(null);
    // A list not drawn at all (a column its first paint's CSS hides) has no rows or top to measure: the count it has stands
    // until it is drawn (its footer then resizes). Measured, it came out as every row fitting from the window's top.
    if (!list.getClientRects().length) return;
    const root = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    // Read with nothing held (the list held to its tallest page, the window that only grows) and nothing spread (`unspread`):
    // the rows' own room, at their own height.
    const spread = opts.current.unspread?.();
    let next: number;
    try {
      next = readNatural([list, card.closest("dialog[open]")], () => {
        const drawn = [...list.querySelectorAll<HTMLElement>(rowSelector)].filter((r) => r.getBoundingClientRect().height > 0);
        const limit = listLimit(list, { foot, card, below: opts.current.below, belowSlack: opts.current.belowSlack, rows: drawn });
        const first = drawn[0] ?? list;
        const top = first.getBoundingClientRect().top + window.scrollY;
        // The tallest drawn row (they are one height), a divided list's last row counted with its border.
        const rowPx = drawn.length ? Math.max(...drawn.map((r) => r.getBoundingClientRect().height + (r.nextElementSibling ? 0 : lastLess))) : probeRem * root;
        // The cumulative mode reads the drawn rows of the first column (a two-column grid's second column starts again from
        // the top: counted on, it would double the column); with none drawn yet, both count at the probe's height.
        const column = mode === "cumulative" ? drawn.slice(0, firstColumnRun(drawn.map((r) => r.getBoundingClientRect()))) : drawn;
        return mode === "cumulative" && column.length ? cumulativeRows({ room: limit - top, rows: drawnRows(column, top), gap: rowGap(list, column), lastLess, min: 1, max: opts.current.cap ?? Infinity }) : rowBudget({ room: limit - top, rowPx, lastLess, min: 1, max: opts.current.cap ?? Infinity });
      });
    } finally {
      spread?.();
    }
    const was = current.current;
    if (next === was) return;
    const t = taken.current;
    if (was !== null && t.length >= 2 && t[t.length - 2] === next && t[t.length - 1] === was) next = Math.min(was, next);
    t.push(next);
    if (t.length > 6) t.shift();
    if (next === was) return;
    current.current = next;
    setRows(next);
  }, [listRef]);
  // A band above or below the rows mounted or went (watchBands): the room changed from outside the list, so the counts taken
  // before are forgotten (a count a band took away, measured again once it goes, is not a flip back) and the list measures afresh.
  const afresh = React.useCallback(() => {
    taken.current = [];
    measure();
  }, [measure]);
  React.useLayoutEffect(() => {
    // Inactive (the list not drawn: an opponent's games in its place), the last count is kept for when it comes back.
    if (!active) return;
    taken.current = [];
    measure();
    // A resize of the window is never a flip back: the counts taken at the other size are forgotten (afresh), so a window
    // made smaller and then as large again shows as many rows as fit (until 30 Nov 2026 the guard kept the smaller count
    // where no later measure followed: a maximise, a restore, a snap). The guard still settles a count that flips at one size.
    window.addEventListener("resize", afresh);
    void document.fonts?.ready.then(measure);
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(() => measure()) : null;
    const frame = document.getElementById("content");
    let unwatch: () => void = () => undefined;
    if (observer) {
      if (frame) observer.observe(frame);
      if (opts.current.footRef.current) observer.observe(opts.current.footRef.current);
      // The bands, followed as they mount and go (watchBands).
      unwatch = watchBands(opts.current.cardRef.current, () => [...(opts.current.observe?.() ?? []), ...(opts.current.below?.() ?? [])], observer, afresh);
    }
    return () => {
      window.removeEventListener("resize", afresh);
      unwatch();
      observer?.disconnect();
    };
  }, [active, key, cap, measure, afresh]);
  // The last count measured, also while inactive: a list that gives way to an opponent's games, and comes back, keeps its
  // pages (and the page it was on) rather than starting again from none.
  return rows;
}

/** The tallest of a cumulative list's pages (pure, for its unit test): pageHeight of each page `starts` cuts, the most of them. */
export function tallestPage(lines: readonly LineBox[], groups: readonly GroupBox[], starts: readonly number[], lastLess = 0, tail = 0): number {
  let most = 0;
  for (let p = 0; p < starts.length; p++) {
    const from = starts[p]!;
    const to = Math.min(lines.length, p + 1 < starts.length ? starts[p + 1]! : lines.length) - 1;
    if (to >= from && from < lines.length) most = Math.max(most, pageHeight(lines, groups, from, to, lastLess, tail));
  }
  return most;
}

/** The lines of a cumulative list as measured with every line drawn (useRowBreaks), and what they were drawn at. */
interface MeasuredLines {
  lines: LineBox[];
  /** Each line's first row (an index into the rows): where a page starting on that line starts (rowLines). */
  firsts: number[];
  groups: GroupBox[];
  /** The list's own bottom padding and border, under a page's last line. */
  tail: number;
  /** Over a page's first line (or its group's heading): the list's own top padding and border, as the first page draws them. */
  lead: number;
  /** The list's width and the root's size they were drawn at, and the rows' key: another of any is measured again. */
  width: number;
  root: number;
  key: string;
}

const rootPx = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;

const sameLines = (a: MeasuredLines | null, b: MeasuredLines) => !!a && a.key === b.key && a.width === b.width && a.root === b.root && a.tail === b.tail && a.lead === b.lead && JSON.stringify([a.lines, a.firsts, a.groups]) === JSON.stringify([b.lines, b.firsts, b.groups]);

/**
 * A cumulative list's lines as drawn, every line at once (pure but for the DOM it reads, for
 * useRowBreaks): each row's box below the list's top, its divider (a row after it in its parent), and
 * its group (the nearest `groupSelector` inside the list round it), with each group's box; the rows
 * side by side on one line (a grid's cells: Players' roster) made one line, as tall as its tallest
 * row, with the index of its first row (rowLines). Rows the list did not draw (it must draw every row
 * while measuring) are counted after the last at the probe's height, `across` a line. Null where the
 * list is not drawn.
 */
export function readLines(list: HTMLElement, o: { rowSelector: string; groupSelector: string; total: number; probeRem: number; key: string; across?: number }): MeasuredLines | null {
  if (!list.getClientRects().length) return null;
  const box = list.getBoundingClientRect();
  const groupEls = [...list.querySelectorAll<HTMLElement>(o.groupSelector)];
  const groupOf = new Map(groupEls.map((g, i) => [g, i] as const));
  const groups: GroupBox[] = groupEls.map((g) => {
    const r = g.getBoundingClientRect();
    return { top: r.top - box.top, bottom: r.bottom - box.top };
  });
  const rows = [...list.querySelectorAll<HTMLElement>(o.rowSelector)].filter((r) => r.getBoundingClientRect().height > 0);
  const { lines, firsts } = rowLines(
    rows.map((row) => {
      const r = row.getBoundingClientRect();
      const g = row.closest<HTMLElement>(o.groupSelector);
      return { top: r.top - box.top, bottom: r.bottom - box.top, divided: !!row.nextElementSibling, group: g && g !== list && list.contains(g) ? (groupOf.get(g) ?? null) : null };
    }),
    { total: o.total, across: o.across, probe: o.probeRem * rootPx() },
  );
  const style = getComputedStyle(list);
  const tail = (parseFloat(style.paddingBottom) || 0) + (parseFloat(style.borderBottomWidth) || 0);
  const first = lines[0];
  const lead = first ? Math.max(0, first.group != null && groups[first.group] ? groups[first.group]!.top : first.top) : 0;
  return { lines, firsts, groups, tail, lead, width: box.width, root: rootPx(), key: o.key };
}

/**
 * Where a cumulative list's pages start (usePagedRows' mode "cumulative"; docs/RESPONSIVE.md,
 * "One-screen desktop pages"): its lines cut once over the whole list (row-budget.ts, pageStarts), by
 * their own heights as a page draws them, into the room between the list's top and its card's footer
 * less the guard band (the same edge as useRowBudget's: rowBudgetEdge). Null until measured.
 *
 * The lines are measured with every row drawn at once: while `measuring` is true the caller draws every
 * row (usePagedRows' `shown`), in its groups as a page draws them, for one render that is never painted
 * (the measure runs in a layout effect, and the page it decides is drawn in the same task), read without
 * the root scrollbar that render alone would give the page (withoutRootScrollbar). That render
 * comes when the rows change (`key`), the list's width or the root's size change (a resize, the
 * sidebar, a zoom) and once the fonts have loaded. A change of height alone (a resize, a band above
 * wrapping, the footer) reads the room again and cuts the same lines again, drawing nothing more. The
 * pages depend on the list and the room only, never on the page drawn, so they hold still as the list
 * is walked.
 *
 * A line is the rows drawn side by side (readLines, rowLines): one row in a column of rows, a grid's
 * two or three cells filled line by line (Players' roster), as tall as its tallest cell. The pages are
 * cut over the lines and start at their lines' first rows (`starts` are row indexes), so a page holds
 * whole lines and a grid's line is counted once, not once a cell.
 *
 * A group is the element holding a group's heading and its rows, marked `data-ws-group`
 * (`groupSelector`): a page that starts inside a group draws its heading again, and the measure counts
 * it (pageHeight). Rows key by their own key, so a focused row survives the measuring render.
 */
export function useRowBreaks(
  listRef: React.RefObject<HTMLElement | null>,
  o: {
    footRef: React.RefObject<HTMLElement | null>;
    cardRef: React.RefObject<HTMLElement | null>;
    /** The list's row: `[data-ws-row]` by default. */
    rowSelector?: string;
    /** A group's element (its heading and its rows): `[data-ws-group]` by default. */
    groupSelector?: string;
    /** A row's height in rem, for a row the list did not draw while measuring. */
    probeRem: number;
    /** 1 for a divided list whose last row has no border (Tailwind's divide-y). */
    lastLess?: number;
    active: boolean;
    /** The bands above the rows (read when it subscribes, and again as the card's column changes: watchBands): a wrap there moves the list's top. */
    observe?: () => ReadonlyArray<Element | null | undefined>;
    /** The bands drawn after the list, before the card's footer (useRowBudget's `below`): the room from the list's end to the last one's end comes off. */
    below?: () => ReadonlyArray<Element | null | undefined>;
    /** Room inside the card under its content that rows may take without moving the `below` bands (useRowBudget's `belowSlack`). */
    belowSlack?: () => number;
    /** What the rows are (their count, the search, the order, the caller's measureKey: primitives): measured again when it changes. */
    key: ReadonlyArray<string | number | boolean | null | undefined>;
    /** A browser test's cap on the lines a page (server/demo/test-hooks.ts). */
    cap?: number | null;
    /** The rows there are. */
    total: number;
    /** Rows a line holds where the list is a grid filled line by line (Players' roster: 1, 2 or 3), for the rows it did not draw while measuring. 1 by default. */
    across?: number;
  },
): { starts: number[] | null; measuring: boolean; tallest: number | null } {
  const opts = React.useRef(o);
  React.useLayoutEffect(() => {
    opts.current = o;
  });
  const { active, cap, total, lastLess = 0 } = o;
  const key = JSON.stringify(o.key);
  const [lines, setLines] = React.useState<MeasuredLines | null>(null);
  const [room, setRoom] = React.useState<number | null>(null);
  const [asked, setAsked] = React.useState(false);
  const linesRef = React.useRef<MeasuredLines | null>(null);
  React.useLayoutEffect(() => {
    linesRef.current = lines;
  });
  // Every row drawn for this render: asked for, or never measured, or measured for other rows.
  const measuring = active && total > 0 && (asked || lines === null || lines.key !== key);

  const readRoom = React.useCallback((): number | null => {
    const list = listRef.current;
    const foot = opts.current.footRef.current;
    const card = opts.current.cardRef.current;
    if (!list || !foot || !card || !list.getClientRects().length) return null;
    // The list's own foot is the limit (a page's height counts its tail: pageHeight), read with nothing held.
    return readNatural([list, card.closest("dialog[open]")], () => listLimit(list, { foot, card, below: opts.current.below, belowSlack: opts.current.belowSlack }) - (list.getBoundingClientRect().top + window.scrollY));
  }, [listRef]);
  const keepRoom = React.useCallback((next: number | null) => {
    if (next !== null) setRoom((was) => (was !== null && Math.abs(was - next) < 0.01 ? was : next));
  }, []);

  // The measuring render: every row is drawn; read them, then the page is cut and drawn before the browser paints.
  React.useLayoutEffect(() => {
    if (!measuring) return;
    const list = listRef.current;
    const { rowSelector = "[data-ws-row]", groupSelector = "[data-ws-group]", probeRem, across } = opts.current;
    // Read as the page is drawn, without the root's scrollbar the whole list drawn at once would give it (withoutRootScrollbar).
    const read = list ? withoutRootScrollbar(() => ({ lines: readLines(list, { rowSelector, groupSelector, total, probeRem, key, across }), room: readRoom() })) : null;
    const next = read?.lines ?? null;
    if (next) {
      keepRoom(read!.room);
      setLines((was) => (sameLines(was, next) ? was : next));
      // Known at once to the triggers below (their first check runs in this same commit).
      linesRef.current = next;
    }
    // Not drawn (a column its first paint's CSS hides): measured once it is (its frame or footer resizes, asking again).
    setAsked(false);
  }, [measuring, asked, lines, key, total, keepRoom, readRoom, listRef]);

  // The triggers: the room read again; the lines drawn again where the list's width or the root's size changed.
  const check = React.useCallback(() => {
    if (!opts.current.active) return;
    const list = listRef.current;
    if (!list || !list.getClientRects().length) return;
    keepRoom(readRoom());
    const m = linesRef.current;
    if (!m || Math.abs(m.width - list.getBoundingClientRect().width) > 0.5 || m.root !== rootPx()) setAsked(true);
  }, [listRef, readRoom, keepRoom]);

  React.useLayoutEffect(() => {
    if (!active) return;
    check();
    window.addEventListener("resize", check);
    // A font that loads late changes how lines wrap: drawn again once they have.
    if (document.fonts && document.fonts.status !== "loaded")
      void document.fonts.ready.then(() => {
        if (opts.current.active) setAsked(true);
      });
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(() => check()) : null;
    let unwatch: () => void = () => undefined;
    if (observer) {
      const frame = document.getElementById("content");
      if (frame) observer.observe(frame);
      if (opts.current.footRef.current) observer.observe(opts.current.footRef.current);
      // The list itself for its width (a page turn changes its height only: the width is compared, the room read again).
      if (listRef.current) observer.observe(listRef.current);
      // The bands, followed as they mount and go (watchBands).
      unwatch = watchBands(opts.current.cardRef.current, () => [...(opts.current.observe?.() ?? []), ...(opts.current.below?.() ?? [])], observer, check);
    }
    return () => {
      window.removeEventListener("resize", check);
      unwatch();
      observer?.disconnect();
    };
  }, [active, key, cap, check, listRef]);

  // The pages cut over the lines (a browser test's cap counts lines, as the uniform mode's count does), then started at their
  // lines' first rows: the list pages rows (a grid's line of two rows is two of them).
  const lineStarts = React.useMemo(() => (lines && room !== null ? pageStarts({ lines: lines.lines, groups: lines.groups, room, lastLess, tail: lines.tail, max: cap ?? Infinity }) : null), [lines, room, lastLess, cap]);
  const starts = React.useMemo(() => (lines && lineStarts ? lineStartsToRows(lineStarts, lines.firsts) : null), [lines, lineStarts]);
  // The tallest page's height as drawn (the list's box: its lead, the page, its tail), for the hold of a list of more than one page.
  const tallest = React.useMemo(() => (lines && lineStarts && lineStarts.length > 1 ? lines.lead + tallestPage(lines.lines, lines.groups, lineStarts, lastLess, lines.tail) : null), [lines, lineStarts, lastLess]);
  return { starts, measuring, tallest };
}
