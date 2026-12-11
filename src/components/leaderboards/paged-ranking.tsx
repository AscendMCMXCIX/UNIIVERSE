"use client";

import * as React from "react";
import { PagedFooter, usePagedRows } from "@/components/ui/paged-list";
import { useWorkspaceSection } from "@/components/ui/workspace";
import { cn } from "@/lib/cn";

/*
  A ranking board's rows in the one-screen workspace (docs/RESPONSIVE.md, "Leaderboards"): Recent form's and the
  multikills', each in pages of the complete rows that fit above the window's foot (usePagedRows). The rows are the
  server's (each a DataRow carrying data-ws-row and data-row-key), drawn a page at a time in the board's own list; the
  places are the real ranks on every page, and a tie's bracket is drawn whole on each page (data-list.tsx, BRACKET: a
  run cut by a page's edge closes at it). The footer (the range and the pages) is drawn only where there are pages.

  The boards share their row with each other, and the season's records and the milestones are under them, so the
  room is measured to the window's foot less everything under the list (`below`: the legend, the footer, the board's
  foot and the achievements' row), never the board's own box, which grows with its rows. While a board has pages its rows
  keep their own height (board-fill.ts, FILL_LIST); where every row fits, the shorter board's rows share its spare room
  as ever, but they are counted at their own height all the same (`unspread`: for the measure's read the list is drawn as
  in pages, data-ws-unspread), so the count never follows the other board's height. Counted on the spread rows, it did:
  the other board can settle after this one is measured (its own trial, a frame later after a resize with reduced motion),
  and the multikills kept 6 a page where a fresh load gives 5 (1 Dec 2026).

  The footer is inside `below`, so the hook's own footer is an element never drawn (0px) and the footer has a ref of its
  own: were it the hook's footer too, its height came off twice (a row lost at the floor), and once it left the page (every
  row fitting) the hook found no footer and stopped paging for good (28 Nov 2026 review). Whether the rows are drawn in
  pages and with the footer is part of what they are measured for (`measureKey`), so a footer that comes or goes is
  measured with at once. And since the footer takes room only while there are pages, where the rows come to need pages, or
  the window or the rows change size while they have them (once the page has settled), they are measured once without it
  (`trial`: a render never painted, in the layout effects): where every row fits then, every row is drawn with no footer, as a fresh load draws them; else the
  footer comes back and the page holds what fits above it. Once per window size and row height, so it always comes to rest. The shorter
  board is stretched to the taller's height, and the room free in it under its content is its rows' to take (`belowSlack`,
  boardSlack): each board's count depends on its own content and the row under both, never on the other board's height.

  Outside the workspace (phones, tablets, short windows, a larger text size, the public board) every row is drawn, as
  ever, and there is no footer.
*/

/** How long after a resize the trial without the footer waits for the page to settle (its rows' height, the root's size). */
const SETTLE_MS = 150;
/** The achievements' row under the rankings: `[data-ws-after]` on the season records' and the milestones' sections. */
const AFTER = "[data-ws-after]";
/** The board's legend under its rows (the multikills'): `[data-ws-legend]`. */
const LEGEND = "[data-ws-legend]";
/** An element followed by a ranking's footer leaves the line between them to the footer's own rule. */
export const FOOT_NEXT = "[&:has(+[data-ws-foot])]:border-b-0";

export function PagedRanking({ rows, keys, label, pagerLabel, testId, className, pagerTestId, region, words, cap, legend, table, order = null }: {
  /** The server's rows, in rank order (DataRow elements). */
  rows: React.ReactNode[];
  /** Each row's key (its player), in the same order. */
  keys: readonly string[];
  /** The list's name for screen readers ("Ranking"). */
  label: string;
  /**
   * The pager's name, the ranking's own ("Recent form pages"): both rankings page at once in a short window, and two
   * navigation landmarks of one name ("Player pages", from `words`) are one too many (axe's landmark-unique).
   */
  pagerLabel: string;
  testId: string;
  className?: string;
  /** The pager's test ids' stem: `${pagerTestId}-pager`, `-prev`, `-next`, `-foot`. */
  pagerTestId: string;
  /** The list's region name (data-ws-region): "form", "multikills". */
  region: string;
  words: { one: string; many: string };
  /** A browser test's cap on the rows a page (server/demo/test-hooks.ts, rowsPerPageCap). */
  cap?: number | null;
  /** What follows the rows inside the board (the multikills' legend, marked [data-ws-legend] and given FOOT_NEXT), right under them on every page. */
  legend?: React.ReactNode;
  /**
   * The rows as a table (the multikills, whose headings sort them: aria-sort needs a table's column headers): `head` is the
   * header row (role="row", its cells columnheaders, with its own rule under it), drawn above the rows, and `label` names the
   * table; the rows are a rowgroup (each a DataRow with role="row"), then `legend`; `className` is the rows' group's own
   * (its rule under it where a legend follows). Without it the rows are a plain ordered list, as Recent form's.
   */
  table?: { head: React.ReactNode; className?: string };
  /** The rows' order (the multikills' sort): a new order shows page 1. */
  order?: string | null;
}) {
  const section = useWorkspaceSection();
  const paged = !!section?.paged;
  const index = React.useMemo(() => keys.map((k, i) => ({ k, i })), [keys]);
  const listRef = React.useRef<HTMLOListElement & HTMLDivElement>(null);
  // The room is the window's foot less everything under the list (`below`, the footer with it), so the hook's own footer is
  // none, never drawn; the footer's ref is its own (as the hook's too, it counted twice and, once gone, stopped the paging).
  const none = React.useRef<HTMLDivElement>(null);
  const footRef = React.useRef<HTMLDivElement>(null);
  // How the rows were drawn as last measured (in pages, at their own height; with the footer): another way is measured again.
  const [drawn, setDrawn] = React.useState({ pages: false, footer: false });
  // A render with the rows in pages and no footer, measured and never painted: where every row then fits, none is drawn.
  const [trial, setTrial] = React.useState(false);
  const list = usePagedRows({
    rows: index,
    keyOf: rowKey,
    words,
    label: pagerLabel,
    testId: pagerTestId,
    probeRem: 2.5,
    active: paged,
    listRef,
    footRef: none,
    cardRef: listRef,
    cap,
    region,
    below: () => [bodyOf(listRef.current)?.querySelector(LEGEND), ...document.querySelectorAll(AFTER)],
    belowSlack: () => boardSlack(listRef.current, footRef.current),
    unspread: () => unspread(listRef.current),
    measureKey: [drawn.pages, drawn.footer],
    order,
  });
  const pages = list.paged && list.pages > 1;
  const footer = pages && !trial;
  if (drawn.pages !== pages || drawn.footer !== footer) setDrawn({ pages, footer });
  // The trial's measure has run (the hook's layout effects come first): the footer is drawn again where the rows still need
  // pages. The rows come to need pages, or the window or the rows change size while they have them: measured once without
  // the footer, once per window size, row height and place of the list (`tried`), so a resize back and forth never keeps a
  // footer a fresh load would not draw. The row height and the list's place are part of it: after a resize with reduced motion
  // the page is laid out at the old sizes for a frame or more (globals.css' reduced-motion rule gives every element a 0.01ms
  // transition of whatever changes, its rem sizes too), and a frame can have the rows at their new height while what stands
  // above them is not yet where it will be, so a trial measured on that layout is tried again once the rows take their new
  // height and the list its new place (1 Dec 2026: without the place, Recent form kept 6 a page where 7 fit). A trial changes
  // how many rows a page holds, never their height or where the list starts, so it comes to rest.
  const tried = React.useRef("");
  const tryWithout = React.useCallback(() => {
    const el = listRef.current;
    const rows = [...(el?.querySelectorAll<HTMLElement>("[data-ws-row]") ?? [])].map((r) => r.getBoundingClientRect().height);
    const top = el ? el.getBoundingClientRect().top + window.scrollY : 0;
    const at = `${window.innerWidth}x${window.innerHeight}:${half(Math.max(0, ...rows))}:${half(top)}`;
    if (tried.current === at) return;
    tried.current = at;
    setTrial(true);
  }, []);
  React.useLayoutEffect(() => {
    // The layout measure's own second render (useLayoutEffect's measuring pattern, never painted): the trial has been measured.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- ends the unpainted trial render once the hook has measured it
    if (trial) setTrial(false);
    else if (pages) tryWithout();
  }, [trial, pages, tryWithout]);
  React.useEffect(() => {
    if (!pages) return;
    // After the window or the rows change size (the root's size applied after the window's), once the page has settled: the
    // trial measures the layout as it comes to rest, not the frames between.
    let timer = 0;
    const later = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(tryWithout, SETTLE_MS);
    };
    window.addEventListener("resize", later);
    const rows = typeof ResizeObserver === "function" ? new ResizeObserver(later) : null;
    if (rows && listRef.current) rows.observe(listRef.current);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", later);
      rows?.disconnect();
    };
  }, [pages, tryWithout]);
  return (
    <>
      {/* The measure's footer stand-in, pinned (data-ws-pinned): the boards of a grid row share its height (equal-row), so the
          rows' room is measured to the board's foot, the legend, the footer and the bands under the grid off it, as ever. */}
      <div ref={none} hidden data-ws-pinned="" />
      {/* With pages, the footer's own rule under the rows (or the legend), 12px under the last row (the board's divide-y rule steps aside for it). */}
      {table ? (
        // The table's box draws nothing (display: contents): its header row and its rows' group stand in the board's body as the
        // list would (a flex column: the rows' group grows into the board's spare room, FILL_LIST), each drawing its own rule under it.
        <div role="table" aria-label={label} className="contents" data-table-body="">
          {table.head}
          <div ref={listRef} role="rowgroup" data-testid={testId} className={cn("divide-y divide-border/60", className, table.className, footer && !legend && "pb-3")} data-ws-paged={pages ? "" : undefined} onKeyDown={list.onListKeyDown} {...list.listProps} {...list.regionProps}>
            {list.shown.map(({ i }) => (
              <React.Fragment key={keys[i]}>{rows[i]}</React.Fragment>
            ))}
          </div>
        </div>
      ) : (
        <ol ref={listRef} aria-label={label} data-testid={testId} className={cn("divide-y divide-border/60", FOOT_NEXT, className, footer && !legend && "pb-3")} data-ws-paged={pages ? "" : undefined} onKeyDown={list.onListKeyDown} {...list.listProps} {...list.regionProps}>
          {list.shown.map(({ i }) => (
            <React.Fragment key={keys[i]}>{rows[i]}</React.Fragment>
          ))}
        </ol>
      )}
      {legend}
      {footer ? <PagedFooter footRef={footRef} pager={list.pagerProps} testId={list.footTestId} pinned /> : null}
    </>
  );
}

const rowKey = (r: { k: string }) => r.k;

/** The board's body the rows stand in: the list's parent, or a table's box's parent (the multikills' rows are a table's rowgroup). */
const bodyOf = (list: HTMLElement | null): HTMLElement | null => {
  const parent = list?.parentElement ?? null;
  return parent?.dataset.tableBody !== undefined ? parent.parentElement : parent;
};

/** A length to the half pixel. */
const half = (px: number) => Math.round(px * 2) / 2;

/**
 * For the count's read (usePagedRows' `unspread`): a list drawing every row, its rows sharing the board's spare room
 * (FILL_LIST), drawn at their own height as in pages (data-ws-unspread), and what puts it back. A list in pages is as drawn.
 */
function unspread(list: HTMLElement | null): (() => void) | undefined {
  if (!list || list.dataset.wsPaged !== undefined || list.dataset.wsUnspread !== undefined) return undefined;
  list.dataset.wsUnspread = "";
  return () => {
    delete list.dataset.wsUnspread;
  };
}

/**
 * The room free in a ranking's board under its content: between the last thing above its footer (the legend or the rows) and
 * the footer (at the card's foot), or, with no footer, the board's foot. The two boards share a row, so the shorter is
 * stretched to the taller's height: its rows may fill that room without moving the achievements' row under both. Without it
 * the shorter board counted the taller one's extra height as its own and showed a row fewer (the multikills' 1 at 1366 × 657,
 * where 2 fit: the 28 Nov 2026 review). So each board's count depends on its own content only.
 */
function boardSlack(list: HTMLElement | null, foot: HTMLElement | null): number {
  const box = bodyOf(list);
  if (!list || !box) return 0;
  const last = foot?.isConnected ? foot.previousElementSibling : box.lastElementChild;
  if (!last) return 0;
  const s = getComputedStyle(box);
  const end = foot?.isConnected ? foot.getBoundingClientRect().top : box.getBoundingClientRect().bottom - (parseFloat(s.paddingBottom) || 0) - (parseFloat(s.borderBottomWidth) || 0);
  return Math.max(0, end - last.getBoundingClientRect().bottom);
}
