"use client";

import * as React from "react";
import { Flame } from "lucide-react";
import { DataList, DataRow, MemberCell, Place, ROW_PAD_X, tieRuns, type TiePosition } from "@/components/ui/data-list";
import { EmptyState } from "@/components/ui/empty-state";
import { choiceIndicatorClass, segmentClass, segmentedGroupClass } from "@/components/ui/segmented";
import { DEFAULT_MULTIKILL_SORT, MULTIKILL_MODES, rankMultikills, shownFigure, unplacedReason, type MultikillMode, type MultikillSort, type PlacedMultikills } from "@/domain/multikill-performance";
import { MULTIKILL_KEYS, type MultikillKey } from "@/domain/multikill-score";
import { cn } from "@/lib/cn";
import { formatCount, formatNumber, formatSigned } from "@/lib/format";
import type { BoardPlayer, MultikillRow, MultikillsView, RecordsView } from "@/server/leaderboards/recent-view";
import { BoardTitle } from "./board-title";
import { FILL_LIST, FILL_ROW, fillRows } from "./board-fill";
import { FOOT_NEXT, PagedRanking } from "./paged-ranking";
import { SECTIONS } from "./sections";

/*
  THE MULTIKILLS BOARD (docs/TEAM_LEADERBOARDS.md, "The Multikills board"; the owner's redesign of
  10 Dec 2026, which retired the 100-based score): every active player with a game this season, a
  competitive board between friends, not a statistics dashboard. Three modes, one control in the
  title row (Performance, the default; Total; Rate), and one short line under the title saying what
  the mode's figure is. Each row: the place, the player (the name, a link to the profile, with their
  games under it), Double, Triple, Quadra, Penta (each multikill once, at its largest), Total (their
  sum) and the figure: Performance's additional multikills per 100 games against other players on
  the same champions and roles ("+12", whole numbers; Total mode shows it too), or Rate's multikills per 100 games.
  The kinds' and Total's headings sort the board (a table's column headers, aria-sort), as do the
  modes; the places follow the sort (domain/multikill-performance, rankMultikills, here in the
  browser: every row's figures came with the page, so sorting asks for nothing).

  Members without a place under the sort sit below the placed ones, their figure cell saying why in
  a few words: "14 of 20 games" (Rate and Performance need 20 counted games; under 10 the same, "5 of 20
  games": beside the games played, "Too few games" read as a contradiction), "Too little data"
  (Performance: too few of their games have enough comparison games).
  No pop-out, no tip, no Peek: the name opens the profile; nothing else on a row is pressed.

  By the board's own width:
    table   (from 27rem: a desktop's board from 1366, a tablet's) one row each: place · player and
            games · Double · Triple · Quadra · Penta · Total · figure, the kinds in narrow fixed
            columns each as wide as its heading (Quadra the widest), 4px apart, so a typical name ("Demo Sub
            (Support)") keeps one line at 1366;
    wide    (from 36rem) the same, roomier;
    narrow  (a phone, 1280's board) two lines: the place, the player with their games and the
            figure; under them "Double 3 · Triple 1 · Quadra 0 · Penta 0 · Total 4", full words,
            wrapping between items only. A tie reads "5=" on the first line alone: its bracket,
            which runs down the row's whole height, is a table's (on two lines it crossed
            "Double": 11 Dec 2026), as Recent form hides its own where its text needs the room. The headings become one wrapping strip of the kinds' sort
            buttons (full words, a finger's height on touch screens).
*/

const PLAYER_WORDS = { one: "player", many: "players" };
const KIND_LABEL: Record<MultikillKey | "total", string> = { double: "Double", triple: "Triple", quadra: "Quadra", penta: "Penta", total: "Total" };
const KIND_SPOKEN: Record<MultikillKey | "total", [string, string]> = {
  double: ["double kill", "double kills"],
  triple: ["triple kill", "triple kills"],
  quadra: ["quadra kill", "quadra kills"],
  penta: ["pentakill", "pentakills"],
  total: ["multikill in all", "multikills in all"],
};
const MODE_LABEL: Record<MultikillMode, string> = { performance: "Performance", total: "Total", rate: "Rate" };
/** The figure column: Performance's (Performance and Total modes) or Rate's, its heading and its words read out. */
const FIGURE: Record<"performance" | "rate", { head: string; spoken: string }> = {
  performance: { head: "Extra", spoken: "Extra multikills per 100 games" },
  rate: { head: "Rate", spoken: "Multikills per 100 games" },
};
const COUNTED = [...MULTIKILL_KEYS, "total"] as const;
type Counted = (typeof COUNTED)[number];

/** The columns: one template for the narrow board's two lines, a table's from 27rem (each kind as wide as its heading in semibold: Double 42px, Triple 34, Quadra 44, Penta 34, Total 32), roomier from 36rem. */
const MK_COLS =
  "flex h-full flex-col [--dl-cols:1.75rem_minmax(0,1fr)_auto] " +
  "@min-[27rem]/list:[--dl-cols:1.25rem_minmax(0,1fr)_2.625rem_2.125rem_2.75rem_2.125rem_2rem_3.125rem] " +
  "@min-[36rem]/list:[--dl-cols:2rem_minmax(0,1fr)_repeat(5,3rem)_4.5rem]";
/** The table's column gap: 4px (the rows' and the headings' alike), 8px from 36rem. */
/** Under 15rem (a 320px phone at 125% text and more): the name takes the row's width, the figure (or its reason) a line of its own under the kinds, level with them. */
const NARROW_FIGURE = "@max-[15rem]/list:col-[1/-1] @max-[15rem]/list:row-[3/4] @max-[15rem]/list:justify-start @max-[15rem]/list:pt-0.5 @max-[15rem]/list:text-left";
const TABLE_GAP = "@min-[27rem]/list:gap-x-1! @min-[36rem]/list:gap-x-2!";
const COL: Record<Counted | "figure", string> = {
  double: "@min-[27rem]/list:col-[3/4]",
  triple: "@min-[27rem]/list:col-[4/5]",
  quadra: "@min-[27rem]/list:col-[5/6]",
  penta: "@min-[27rem]/list:col-[6/7]",
  total: "@min-[27rem]/list:col-[7/8]",
  figure: "col-[3/4] @min-[27rem]/list:col-[8/9]",
};

/** The figure column's mode: Rate's in Rate mode, Performance's otherwise (Total mode's highlighted column is Total itself). */
const figureOf = (mode: MultikillMode): "performance" | "rate" => (mode === "rate" ? "rate" : "performance");

/** The Multikills board; `className` places it on the page. */
export function Multikills({ records, players, className, cap }: { records: RecordsView; players: Record<string, BoardPlayer>; className?: string; /** A browser test's cap on the workspace's rows a page (rowsPerPageCap). */ cap?: number | null }) {
  const board = records.multikills;
  const [{ mode, sort }, setState] = React.useState<{ mode: MultikillMode; sort: MultikillSort }>({ mode: DEFAULT_MULTIKILL_SORT as MultikillMode, sort: DEFAULT_MULTIKILL_SORT });
  const pickMode = (m: MultikillMode) => setState({ mode: m, sort: m });
  const pickSort = (k: Counted) => (k === "total" ? pickMode("total") : setState((s) => ({ ...s, sort: k })));
  const nameOf = (id: string) => players[id]?.name ?? "";
  const ranked = rankMultikills(board.rows, sort, nameOf);
  const ties = tieRuns(ranked.map((r) => r.place));
  const figure = figureOf(mode);
  const hasRows = board.rows.length > 0;
  const head = <MultikillHeads sort={sort} figure={figure} onSort={pickSort} onFigure={() => pickMode(figure)} />;
  const foot = records.multikillShort ? (
    <p className={cn(FOOT_NEXT, "py-1 text-right text-xs text-fg-subtle", ROW_PAD_X)} data-testid="multikill-foot" data-ws-legend="">
      {records.multikillShort}
    </p>
  ) : null;
  return (
    <section
      id={SECTIONS.multikills}
      aria-labelledby="multikills-title"
      className={cn("flex min-w-0 flex-col", className)}
      style={fillRows(board.rows.length)}
      data-testid="multikills"
      data-mode={mode}
      data-sort={sort}
      data-comparison={board.comparison}
      data-counting-rule={board.rule}
      data-counting-shown={board.ruleShown}
      data-ranked-from={board.rankedFrom}
      data-provisional-from={board.provisionalFrom}
    >
      <DataList
        columns={MK_COLS}
        className="flex-auto"
        testId="records-multikills"
        fill="equal-row"
        title={
          <BoardTitle
            id="multikills-title"
            icon={<Flame className="h-4 w-4 shrink-0 text-fg-subtle" aria-hidden />}
            end={hasRows ? <ModeControl mode={mode} onPick={pickMode} /> : null}
            note={<span data-testid="multikill-line">{board.lines[mode]}</span>}
            noteTestId="multikill-note-line"
          >
            Multikills
          </BoardTitle>
        }
      >
        {hasRows ? (
          <PagedRanking
            label="Multikills"
            pagerLabel="Multikill ranking pages"
            testId="multikill-rows"
            className={FILL_LIST}
            pagerTestId="multikills"
            region="multikills"
            words={PLAYER_WORDS}
            cap={cap}
            order={sort}
            keys={ranked.map((r) => r.playerId)}
            rows={ranked.map((r, i) => (
              <MultikillRowItem key={r.playerId} r={r} p={players[r.playerId]!} tie={ties[i] ?? null} mode={mode} sort={sort} comparison={board.comparison} rankedFrom={board.rankedFrom} />
            ))}
            table={{ head, className: foot ? "border-b border-border/70" : "border-b-0" }}
            legend={foot}
          />
        ) : (
          <EmptyState
            variant="row"
            testId="multikills-empty"
            className="flex-auto content-center"
            title={
              <>
                No active player has a game with multikill counts in <span className="whitespace-nowrap">{records.seasonLabel}</span> yet.
              </>
            }
          />
        )}
      </DataList>
    </section>
  );
}

/** The three modes, the shared segmented control (a radio group of text-led choices). */
function ModeControl({ mode, onPick }: { mode: MultikillMode; onPick: (m: MultikillMode) => void }) {
  return (
    <div role="radiogroup" aria-label="Rank the multikills by" className={segmentedGroupClass("-my-1.5 flex-nowrap max-sm:flex-wrap")} data-testid="multikill-modes">
      {MULTIKILL_MODES.map((m) => (
        <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => onPick(m)} className={segmentClass(mode === m, { className: "min-w-11 justify-center px-2" })} data-value={m} data-testid={`multikill-mode-${m}`}>
          {MODE_LABEL[m]}
        </button>
      ))}
    </div>
  );
}

/** A heading's sort button: text-led, the chosen one in the main text colour and semibold over the accent line. */
const sortButtonClass = (on: boolean) =>
  cn(
    "inline-flex shrink-0 items-center whitespace-nowrap rounded-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
    // A phone's strip: a segment's height (44px on touch screens); a table's heading: its line, 44px tall on touch screens.
    "min-h-9 px-1.5 text-xs pointer-coarse:min-h-11 @min-[27rem]/list:min-h-5 @min-[27rem]/list:px-0 @min-[27rem]/list:text-2xs @min-[27rem]/list:pointer-coarse:min-h-11",
    on ? "font-semibold" : "font-medium",
    choiceIndicatorClass(on, { inset: "after:inset-x-1.5 @min-[27rem]/list:after:inset-x-0 @min-[27rem]/list:after:bottom-0.5" }),
  );

/**
 * The header row: a table's column headers (aria-sort on the sorted one), the kinds', Total's and the figure's each a sort
 * button. On a narrow board the place's, the player's and the figure's headings are read out only, and the kinds' and
 * Total's buttons are one wrapping strip of full words.
 */
function MultikillHeads({ sort, figure, onSort, onFigure }: { sort: MultikillSort; figure: "performance" | "rate"; onSort: (k: Counted) => void; onFigure: () => void }) {
  const ariaSort = (on: boolean) => (on ? "descending" : "none");
  return (
    <div role="row" className={cn("flex flex-wrap items-center gap-x-1 py-1 text-fg-muted @min-[27rem]/list:grid @min-[27rem]/list:grid-cols-(--dl-cols) @min-[27rem]/list:items-end @min-[27rem]/list:gap-x-2.5 @min-[27rem]/list:py-1", TABLE_GAP, ROW_PAD_X, "border-b border-border/70")} data-testid="multikill-heads">
      <span role="columnheader" className="sr-only text-right label-text @min-[27rem]/list:not-sr-only @min-[27rem]/list:pr-1" data-testid="multikill-head" data-col="place">
        <span aria-hidden>#</span>
        <span className="sr-only">Place</span>
      </span>
      <span role="columnheader" className="sr-only label-text @min-[27rem]/list:not-sr-only" data-testid="multikill-head" data-col="player">
        Player
      </span>
      <span aria-hidden className="pr-0.5 text-xs @min-[27rem]/list:hidden">
        Sort
      </span>
      {COUNTED.map((k) => (
        <span key={k} role="columnheader" aria-sort={ariaSort(sort === k)} className={cn("flex justify-end", COL[k])} data-testid="multikill-head" data-col={k}>
          <button type="button" onClick={() => onSort(k)} className={sortButtonClass(sort === k)} data-testid={`multikill-sort-${k}`} data-active={sort === k || undefined}>
            {KIND_LABEL[k]}
          </button>
        </span>
      ))}
      <span role="columnheader" aria-sort={ariaSort(sort === figure)} className={cn("sr-only @min-[27rem]/list:not-sr-only @min-[27rem]/list:flex @min-[27rem]/list:justify-end @min-[27rem]/list:pr-1", COL.figure)} data-testid="multikill-head" data-col="figure">
        {/* A button on a table; on a narrow board the heading is read out only (the modes above choose the figure), never an unseen button in the tab order. */}
        <button type="button" onClick={onFigure} className={cn(sortButtonClass(sort === figure), "hidden @min-[27rem]/list:inline-flex")} data-testid="multikill-sort-figure" data-active={sort === figure || undefined}>
          <span aria-hidden>{FIGURE[figure].head}</span>
          <span className="sr-only">{FIGURE[figure].spoken}</span>
        </button>
        <span className="@min-[27rem]/list:hidden">{FIGURE[figure].spoken}</span>
      </span>
    </div>
  );
}

/** Total mode's Extra cell where the row has no Performance figure: a plain dash. */
const DASH = { short: "—", spoken: "No extra figure" };

/** Why a row has no figure under its mode, in a few words (the figure cell), and in a sentence (read out). */
function unplacedWords(r: MultikillRow, why: ReturnType<typeof unplacedReason>, rankedFrom: number, comparison: MultikillsView["comparison"]): { short: string; spoken: string } | null {
  if (why === null) return null;
  if (why === "provisional") return { short: `${formatCount(r.counted)} of ${formatCount(rankedFrom)} games`, spoken: `Not placed yet: ${formatCount(r.counted)} of the ${formatCount(rankedFrom)} games a place needs` };
  if (why === "not-enough") return { short: `${formatCount(r.counted)} of ${formatCount(rankedFrom)} games`, spoken: `Not placed: too few games (a place needs ${formatCount(rankedFrom)})` };
  if (why === "no-games") return { short: "No counts", spoken: "Not placed: no game with multikill counts" };
  if (comparison === "none") return { short: "No data", spoken: "Not placed: the comparison data couldn't be read just now" };
  // This member has no comparison of their own (linked since the comparison was last worked out): never the shared one.
  if (r.comparison === "none") return { short: "No data", spoken: "Not placed: no comparison data for this player yet" };
  return { short: "Too little data", spoken: "Not placed: not enough comparison data for these champions and roles" };
}

/**
 * A row's figure cell under a mode: the mode's figure where the row has one, else a few words. Performance and Rate say why a row
 * has no figure (the reason it has no place). Total mode ranks on counts, so its Extra column shows Performance's figure where
 * there is one and a plain dash otherwise, never a reason (the row is placed; why it has no Performance figure is Performance
 * mode's to say).
 */
export function figureCell(r: MultikillRow, mode: MultikillMode, rankedFrom: number, comparison: MultikillsView["comparison"]) {
  const figure = figureOf(mode);
  const value = figure === "performance" ? r.performance : r.rate;
  const why = unplacedReason(r, figure);
  const words = mode === "total" ? (why === null ? null : DASH) : unplacedWords(r, why, rankedFrom, comparison);
  // Whole numbers (the margins of error make a decimal false precision): Performance signed ("+14", "−3", "0"), Rate plain.
  const shown = value === null || words ? null : figure === "performance" ? formatSigned(shownFigure(value), 0) : formatNumber(shownFigure(value), 0);
  return { figure, why, words, shown };
}

/**
 * One member's row (a table row): the place under the sort, the name (a link to the profile) with the games under it, the
 * four kinds and Total, and the mode's figure, or why there is none.
 */
function MultikillRowItem({ r, p, tie, mode, sort, comparison, rankedFrom }: { r: PlacedMultikills<MultikillRow>; p: BoardPlayer; tie: TiePosition | null; mode: MultikillMode; sort: MultikillSort; comparison: MultikillsView["comparison"]; rankedFrom: number }) {
  const { figure, why, words, shown } = figureCell(r, mode, rankedFrom, comparison);
  // The games played this season (the owner's "games played underneath"); the board's foot says once how many of the season's games carry counts.
  const gamesText = `${formatCount(r.games)} ${r.games === 1 ? "game" : "games"}`;
  const count = (k: Counted) => (k === "total" ? r.total : r.events[k]);
  return (
    <DataRow
      as="div"
      role="row"
      testId="multikill-row"
      data-player-id={r.playerId}
      data-place={r.place ?? undefined}
      data-unplaced={r.unplaced ?? undefined}
      data-status={r.status}
      data-double={r.events.double}
      data-triple={r.events.triple}
      data-quadra={r.events.quadra}
      data-penta={r.events.penta}
      data-total={r.total}
      data-games={r.games}
      data-counted={r.counted}
      data-rate={r.rate === null ? undefined : shownFigure(r.rate)}
      data-performance={r.performance === null ? undefined : shownFigure(r.performance)}
      data-comparison={r.comparison}
      data-you={r.you || undefined}
      data-ws-row=""
      data-row-key={r.playerId}
      own={r.you}
      density="rank"
      className={cn("gap-y-0!", TABLE_GAP, FILL_ROW, "@max-[27rem]/list:py-1.5")}
      lead={
        <span role="cell" className="contents">
          <Place place={r.place} tie={tie} leader={r.place === 1} unplaced="Not placed" testId="multikill-place" className="col-[1/2] row-[1/2] self-center" bracketClassName="@max-[27rem]/list:hidden" />
        </span>
      }
      figures={
        <>
          {/* The kinds and Total: their own columns on a table; on a phone, five equal columns under the name, each its full word over
              its count, so the counts line up down the board and a season's hundreds never wrap the line (11 Dec 2026: production's
              counts wrapped "Total" to a third line). */}
          <span className="col-[1/-1] row-[2/3] grid min-w-0 grid-cols-5 gap-x-1 pt-0.5 text-xs tabular-nums text-fg-muted @min-[27rem]/list:contents" data-testid="multikill-kinds">
            {COUNTED.map((k) => (
              <span
                key={k}
                role="cell"
                className={cn(
                  "flex min-w-0 flex-col gap-y-0.5 whitespace-nowrap leading-none @min-[27rem]/list:block @min-[27rem]/list:leading-normal @min-[27rem]/list:row-[1/2] @min-[27rem]/list:self-center @min-[27rem]/list:text-right @min-[27rem]/list:text-sm",
                  COL[k],
                  k === sort ? "font-semibold text-fg" : k === "total" ? "font-medium text-fg" : count(k) === 0 ? "@min-[27rem]/list:text-fg-subtle" : "@min-[27rem]/list:text-fg-muted",
                )}
                data-testid="multikill-kind"
                data-kind={k}
                data-count={count(k)}
              >
                <span aria-hidden className="@min-[27rem]/list:hidden" data-testid="multikill-kind-label">
                  {KIND_LABEL[k]}{" "}
                </span>
                <span data-testid="multikill-kind-value">{formatCount(count(k))}</span>
                <span className="sr-only"> {KIND_SPOKEN[k][count(k) === 1 ? 0 : 1]}</span>
              </span>
            ))}
          </span>
          <span role="cell" className={cn("row-[1/2] flex min-w-0 justify-end self-center text-right", NARROW_FIGURE, COL.figure)} data-testid="multikill-figure" data-figure={figure} data-unplaced-reason={why ?? undefined}>
            {shown !== null ? (
              <span className={cn("text-base font-semibold leading-6 tabular-nums", sort === figure ? "text-fg" : "text-fg-muted")} data-testid="multikill-figure-value">
                {shown}
                <span className="sr-only"> {FIGURE[figure].spoken.toLowerCase()}</span>
              </span>
            ) : (
              <span className="max-w-[6.5rem] text-2xs leading-tight text-fg-subtle @min-[27rem]/list:max-w-none" data-testid="multikill-figure-reason">
                <span aria-hidden>{words?.short ?? "—"}</span>
                <span className="sr-only">{words?.spoken ?? "No figure"}</span>
              </span>
            )}
          </span>
        </>
      }
    >
      {/* The player as their card names them (the name opens the profile on the members' page), and the games behind the figures under it. */}
      <span role="cell" className="col-[2/3] row-[1/2] flex min-w-0 flex-col self-center @max-[15rem]/list:col-[2/-1]" data-testid="multikill-player">
        <MemberCell look={p.look} name={p.name} avatar={false} you={r.you} nameHref={p.profileHref ?? undefined} nameTestId="board-member-name" nameClassName="*:wrap-break-word" className="min-w-0 leading-5" />
        <span className="text-xs leading-4 tabular-nums text-fg-muted" data-testid="multikill-games">
          {gamesText}
        </span>
      </span>
    </DataRow>
  );
}
