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
  as ever, and a measure taken on such rows still finds every row room, so the count holds.

  Outside the workspace (phones, tablets, short windows, a larger text size, the public board) every row is drawn, as
  ever, and there is no footer.
*/

/** The achievements' row under the rankings: `[data-ws-after]` on the season records' and the milestones' sections. */
const AFTER = "[data-ws-after]";
/** The board's legend under its rows (the multikills'): `[data-ws-legend]`. */
const LEGEND = "[data-ws-legend]";
/** An element followed by a ranking's footer leaves the line between them to the footer's own rule. */
export const FOOT_NEXT = "[&:has(+[data-ws-foot])]:border-b-0";

export function PagedRanking({ rows, keys, label, testId, className, pagerTestId, region, words, cap, legend }: {
  /** The server's rows, in rank order (DataRow elements). */
  rows: React.ReactNode[];
  /** Each row's key (its player), in the same order. */
  keys: readonly string[];
  /** The list's name for screen readers ("Ranking"). */
  label: string;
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
}) {
  const section = useWorkspaceSection();
  const paged = !!section?.paged;
  const index = React.useMemo(() => keys.map((k, i) => ({ k, i })), [keys]);
  const listRef = React.useRef<HTMLOListElement>(null);
  // The room is the window's foot less everything under the list (`below`), so the hook's own footer is none.
  const none = React.useRef<HTMLDivElement>(null);
  const list = usePagedRows({
    rows: index,
    keyOf: rowKey,
    words,
    testId: pagerTestId,
    probeRem: 2.5,
    active: paged,
    listRef,
    footRef: none,
    cardRef: listRef,
    cap,
    region,
    below: () => [listRef.current?.parentElement?.querySelector(LEGEND), ...document.querySelectorAll(AFTER)],
  });
  const footer = list.paged && list.pages > 1;
  return (
    <>
      <div ref={none} hidden />
      {/* With pages, the footer's own rule under the rows (or the legend), 12px under the last row (the board's divide-y rule steps aside for it). */}
      <ol ref={listRef} aria-label={label} data-testid={testId} className={cn("divide-y divide-border/60", FOOT_NEXT, className, footer && !legend && "pb-3")} data-ws-paged={footer ? "" : undefined} onKeyDown={list.onListKeyDown} {...list.listProps} {...list.regionProps}>
        {list.shown.map(({ i }) => (
          <React.Fragment key={keys[i]}>{rows[i]}</React.Fragment>
        ))}
      </ol>
      {legend}
      {footer ? <PagedFooter footRef={list.footRef} pager={list.pagerProps} testId={list.footTestId} /> : null}
    </>
  );
}

const rowKey = (r: { k: string }) => r.k;
