"use client";

import * as React from "react";
import { Check, Search, X } from "lucide-react";
import type { ChampionChoice } from "@/domain/champion-lookup/types";
import { ChampionGrid } from "@/components/champions/champion-grid";
import type { PickerChampion } from "@/components/champions/types";
import { ChampionPortrait } from "@/components/champion-portrait";
import { AfterOpen, DetailModal, useModalClose } from "@/components/ui/detail-modal";
import { PagedFooter, rangeText, rangeWords, useFocusOnceDrawn, usePagedRows } from "@/components/ui/paged-list";
import { rootPx, useWorkspace } from "@/components/ui/posture";
import { cn } from "@/lib/cn";
import { searchChampions } from "./search";

/*
  Champion Intel's window of every champion (docs/CHAMPION_INTEL.md, "Choosing a champion"),
  opened by a champion's name (to change it), by Compare, and by All champions beside the
  search where no champion is chosen: the whole screen on a phone, a centred window wider up
  (DetailModal "standard", as tall as its content: the grid grows with it and the window's body
  scrolls). A search field first, 16px so a phone never zooms into it, that filters as you type;
  with nothing typed, the champions looked up lately on this device, then every champion on the
  roster, every name whole under its portrait. Enter takes the first match; ArrowDown goes into the grid, whose arrows move between
  portraits; Escape clears what was typed before it closes the window. A task dialog: no history
  entry of its own (DESIGN_SYSTEM.md §7).

  In the one-screen workspace (a desktop window: docs/CHAMPION_INTEL.md, "One screen on a desktop")
  the window is wide and of a fixed height (DetailModal "wide"), and its grid shows pages of the
  complete rows of portraits that fit under the search and the Recent row (usePagedRows, the
  cumulative cut: a name on two lines makes a taller row; each page draws its own lines from
  `shown`), the pager in its footer: nothing
  scrolls inside it. The arrows cross pages (the focus follows to the portrait on the next page),
  PageUp and PageDown turn a page, Home and End go to the first and the last champion, and a search
  shows its first page. Outside the workspace the window is as it always was.
*/

const portraitOf = (c: ChampionChoice): PickerChampion => ({ id: c.id, name: c.name, portraitUrl: c.portrait });

/** The champions looked up lately, as a short row of buttons. */
function RecentRow({ choices, selected, onPick }: { choices: readonly ChampionChoice[]; selected: string | null; onPick: (id: string) => void }) {
  const id = React.useId();
  if (!choices.length) return null;
  return (
    <section aria-labelledby={id} data-testid="lookup-picker-recent">
      <h3 id={id} className="mb-2 text-sm font-semibold text-fg">
        Recent
      </h3>
      <ul className="flex flex-wrap gap-2">
        {choices.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              onClick={() => onPick(c.id)}
              aria-pressed={selected === c.id}
              className={cn("flex min-h-11 min-w-0 max-w-full items-center gap-2 rounded-md border bg-surface py-1 pl-1 pr-3 text-left text-sm font-medium text-fg transition-colors hover:border-border-strong", selected === c.id ? "border-accent/60" : "border-border")}
              data-champion={c.id}
            >
              <span aria-hidden className="shrink-0">
                <ChampionPortrait champion={portraitOf(c)} size="sm" />
              </span>
              <span className="min-w-0 break-words">{c.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * What the grid shows while the window opens (its portraits render once the motion is over), in the grid's own columns: a
 * placeholder, never content (data-ws-loading: the workspace window's grow-only height does not hold it).
 */
function GridSkeleton() {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(6rem,1fr))] gap-1" aria-hidden data-ws-loading="">
      {Array.from({ length: 18 }, (_, i) => (
        <div key={i} className="h-24 animate-pulse rounded-lg bg-surface-2" />
      ))}
    </div>
  );
}

/** A grid's gap (gap-1) and a column's least width (6rem: ChampionGrid's wholeNames), in rem. */
const GRID_GAP_REM = 0.25;
const COLUMN_REM = 6;

/** The columns the portraits' grid draws at a width (auto-fill of 6rem columns 0.25rem apart): ChampionGrid's own count, as a number. */
export function portraitColumns(widthPx: number, root: number): number {
  return Math.max(1, Math.floor((widthPx + GRID_GAP_REM * root) / ((COLUMN_REM + GRID_GAP_REM) * root)));
}

/** The width of an element, followed as it resizes (0 until measured). */
function useWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = React.useState(0);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setWidth(el.clientWidth);
    read();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(read) : null;
    observer?.observe(el);
    return () => observer?.disconnect();
  }, [ref]);
  return width;
}

/** A portrait's button, as ChampionGrid draws it with every name whole (wholeNames). In the workspace's pages it is a record of the region (`data-ws-row`). */
function PortraitButton({ champion, selected, onPick, onKeyDown }: { champion: PickerChampion; selected: boolean; onPick: (id: string) => void; onKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>) => void }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={() => onPick(champion.id)}
      onKeyDown={onKeyDown}
      className={cn("group relative flex flex-col items-center gap-1 rounded-lg p-1.5 text-center transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent", selected && "bg-accent/10")}
      data-champion={champion.id}
      data-row-key={champion.id}
      data-ws-row=""
    >
      <span className="relative" aria-hidden>
        <ChampionPortrait champion={champion} size="lg" className={cn("transition-shadow", selected && "ring-2 ring-accent")} />
        {selected ? (
          <span className="pop-in absolute -right-1 -top-1 grid h-5 w-5 place-items-center rounded-full bg-accent text-bg shadow" aria-hidden>
            <Check className="h-3.5 w-3.5" strokeWidth={3} />
          </span>
        ) : null}
      </span>
      <span className="w-full break-words text-xs leading-tight text-fg">{champion.name}</span>
    </button>
  );
}

const CHAMPION_WORDS = { one: "champion", many: "champions" } as const;
const lineKey = (line: PortraitLine) => line.key;
/** A line of the grid: as many portraits as the window's width draws (the last may hold fewer). */
interface PortraitLine {
  key: string;
  champions: PickerChampion[];
  /** Its first champion's index in the list. */
  first: number;
}
/** The grid's line, as the cut measures it (the region's records are the portraits: `data-ws-row`). */
const LINE = "[data-ws-line]";

/** A cut of the grid's lines (0-based line indexes) as the champions' (every line but the last holds `columns`): the region's `data-starts`. */
export function championStarts(lineStarts: readonly number[], columns: number): number[] {
  return lineStarts.map((s) => s * columns);
}

/**
 * The workspace's grid of portraits: lines of as many columns as the window's width draws, in pages of
 * the lines that fit (the window's height is fixed, so the measure is never circular). The pages are
 * cut once over every line by its own height (usePagedRows' cumulative mode: a name on two lines makes
 * a taller line), and a page draws its own lines from `shown`. The region's figures are in champions
 * (`data-starts` the lines' starts times the columns), the range and the pager in its footer, the
 * arrows across pages.
 */
function PagedPortraits({ list, selected, onPick, onExitTop, query }: { list: readonly PickerChampion[]; selected: string | null; onPick: (id: string) => void; onExitTop: () => void; query: string }) {
  const cardRef = React.useRef<HTMLDivElement | null>(null);
  const listRef = React.useRef<HTMLDivElement | null>(null);
  const footRef = React.useRef<HTMLDivElement | null>(null);
  const width = useWidth(listRef);
  const columns = width > 0 ? portraitColumns(width, rootPx()) : 1;
  const lines = React.useMemo(() => {
    const out: PortraitLine[] = [];
    for (let i = 0; i < list.length; i += columns) out.push({ key: `r${i / columns}`, champions: list.slice(i, i + columns), first: i });
    return out;
  }, [list, columns]);
  const selectedIndex = selected ? list.findIndex((c) => c.id === selected) : -1;
  const paged = usePagedRows({
    rows: lines,
    keyOf: lineKey,
    words: CHAMPION_WORDS,
    testId: "lookup-picker",
    label: "Champion pages",
    region: "champions",
    rowSelector: LINE,
    probeRem: 6.5,
    mode: "cumulative",
    active: width > 0,
    cardRef,
    listRef,
    footRef,
    selected: selectedIndex >= 0 ? `r${Math.floor(selectedIndex / columns)}` : null,
    search: query,
    measureKey: [columns],
  });
  // The lines drawn: the page's own (every line for the one render that measures them, never painted); none before the width is known.
  const drawn = paged.paged || paged.measuring ? paged.shown : [];
  const shown = drawn.flatMap((line) => line.champions);
  const from = drawn[0]?.first ?? 0;
  const range = paged.paged && list.length ? { from: from + 1, to: from + shown.length } : null;
  const focusOnce = useFocusOnceDrawn(listRef, paged.paged, paged.measuring);
  // The first champion of page `p` (1-based), as the lines are cut.
  const pageFirst = (p: number) => (paged.starts ? (paged.starts[p - 1] ?? 0) : (p - 1) * Math.max(1, paged.perPage ?? 1)) * columns;
  const goTo = (i: number) => {
    const to = Math.max(0, Math.min(list.length - 1, i));
    focusOnce(list[to]!.id);
    const p = paged.pageOf(Math.floor(to / columns));
    if (p !== paged.page) paged.turn(p);
  };
  const onKey = (at: number) => (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const to =
      e.key === "ArrowRight" ? at + 1
      : e.key === "ArrowLeft" ? at - 1
      : e.key === "ArrowDown" ? at + columns
      : e.key === "ArrowUp" ? at - columns
      : e.key === "Home" ? 0
      : e.key === "End" ? list.length - 1
      : e.key === "PageDown" ? (paged.page < paged.pages ? pageFirst(paged.page + 1) : null)
      : e.key === "PageUp" ? (paged.page > 1 ? pageFirst(paged.page - 1) : null)
      : undefined;
    if (to === undefined) return;
    e.preventDefault();
    if (to === null) return;
    // Up or left from the first row goes back to the window's search.
    if (to < 0) return onExitTop();
    if (to >= list.length) {
      // Down from a last row that is not full: the last champion.
      if (e.key === "ArrowDown" && Math.floor(at / columns) < Math.floor((list.length - 1) / columns)) goTo(list.length - 1);
      return;
    }
    goTo(to);
  };
  // The region's figures in champions (a page's champions at most, the total, where each page starts), so its pages read as the list's.
  const regionProps = paged.paged && paged.starts ? { "data-ws-region": "champions", "data-per": (paged.perPage ?? 1) * columns, "data-page": paged.page, "data-pages": paged.pages, "data-total": list.length, "data-starts": championStarts(paged.starts, columns).join(",") } : {};
  const pager = {
    ...paged.pagerProps,
    range: rangeText(CHAMPION_WORDS, range, paged.pages, list.length),
    widest: `${list.length}–${list.length} of ${list.length}`,
    live: paged.live && range ? rangeWords(CHAMPION_WORDS, range.from, range.to, list.length) : "",
  };
  return (
    // The card reaches the window body's edges (its padding given back to the rows), so its footer, from edge to edge, is inside it;
    // as tall as its page (the window follows it: fit, don't fill), its footer right under the portraits.
    <div ref={cardRef} className="-mx-4 -mb-4 flex flex-col sm:-mx-6 sm:-mb-5" data-ws-card="" data-testid="lookup-picker-grid" data-columns={columns} {...regionProps}>
      <div className="px-4 sm:px-6">
        <div ref={listRef} className="flex flex-col" aria-describedby={paged.paged ? pager.rangeId : undefined}>
          {drawn.map((line) => (
            <div key={line.key} className="grid gap-1 pb-1" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }} data-ws-line="">
              {line.champions.map((c, j) => (
                <PortraitButton key={c.id} champion={c} selected={c.id === selected} onPick={onPick} onKeyDown={onKey(line.first + j)} />
              ))}
            </div>
          ))}
        </div>
      </div>
      <PagedFooter footRef={footRef} pager={pager} testId="lookup-picker-foot" />
    </div>
  );
}

function PickerBody({ champions, selected, recent, inputRef, onPick, paged = false }: { champions: readonly ChampionChoice[]; selected: string | null; recent: readonly ChampionChoice[]; inputRef: React.RefObject<HTMLInputElement | null>; onPick: (id: string) => void; /** The workspace's pages (PagedPortraits) in place of the grid that grows the window. */ paged?: boolean }) {
  const close = useModalClose();
  const [query, setQuery] = React.useState("");
  const gridRef = React.useRef<HTMLDivElement>(null);
  const typed = query.trim() !== "";
  const results = React.useMemo(() => searchChampions(champions, query), [champions, query]);
  const all = React.useMemo(() => champions.map(portraitOf), [champions]);
  const found = React.useMemo(() => results.map(portraitOf), [results]);
  const selectedIds = React.useMemo(() => new Set(selected ? [selected] : []), [selected]);
  const pick = (id: string) => {
    onPick(id);
    close();
  };
  const grid = (list: PickerChampion[]) =>
    paged ? (
      <div ref={gridRef} className="flex flex-col">
        <PagedPortraits list={list} selected={selected} onPick={pick} onExitTop={() => inputRef.current?.focus()} query={query} />
      </div>
    ) : (
    <div ref={gridRef}>
      {/* ArrowUp (or ArrowLeft) from the first portraits goes back to the search, which is this window's, not the grid's. */}
      <ChampionGrid champions={list} toolbar={false} maxHeight="auto" selectedIds={selectedIds} onPick={pick} onExitTop={() => inputRef.current?.focus()} testId="lookup-picker-grid" wholeNames />
    </div>
    );
  return (
    <div className={paged ? "flex flex-col gap-4" : "space-y-4"}>
      {/* The search stays at the top of the window while the roster scrolls under it (not in a short
          window, which scrolls as one under its own pinned title); its band covers the window
          body's top padding too, so no strip of portraits shows above it. Its clear button is 44px,
          gives the focus back to the field, and Escape clears what was typed before it closes. */}
      <div className={paged ? "relative" : "sticky -top-4 z-10 -mx-4 -mt-4 border-t border-transparent bg-bg-elevated bg-clip-padding px-4 pb-1 pt-5 sm:-top-5 sm:-mx-6 sm:-mt-5 sm:px-6 sm:pt-6 short:static"} data-testid="lookup-picker-band">
        <div className="relative">
          <label className="block">
            <span className="sr-only">Search for a champion by name</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
            <input
              ref={inputRef}
              type="search"
              // No width of its own (an input is 20 characters wide by default, which at 200% text made the window wider than a phone held sideways): its box sets it.
              size={1}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && results[0]) {
                  e.preventDefault();
                  pick(results[0].id);
                } else if (e.key === "ArrowDown") {
                  const first = gridRef.current?.querySelector<HTMLButtonElement>("button[data-champion]:not(:disabled)");
                  if (first) {
                    e.preventDefault();
                    first.focus();
                  }
                } else if (e.key === "Escape" && query) {
                  e.preventDefault();
                  e.stopPropagation();
                  setQuery("");
                }
              }}
              placeholder="Search champions"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="go"
              className="h-11 w-full rounded-md border border-border-control bg-bg-elevated pl-9 pr-11 text-base text-fg placeholder:text-fg-subtle hover:border-fg-subtle focus:border-accent focus:outline-none [&::-webkit-search-cancel-button]:hidden"
              data-testid="lookup-picker-search"
            />
          </label>
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              className="absolute right-0 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-md text-fg-subtle hover:text-fg"
              aria-label="Clear search"
              data-testid="lookup-picker-clear"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          ) : null}
        </div>
      </div>
      {/* What a search found, said as it is typed (the live region is there from the opening, empty until something is typed). */}
      <p className={typed ? "text-sm text-fg-muted" : "sr-only"} aria-live="polite" data-testid="lookup-picker-count">
        {typed ? (results.length ? `${results.length} ${results.length === 1 ? "champion" : "champions"} found` : `No champion matches “${query.trim()}”.`) : ""}
      </p>
      {/* In the workspace a column of the grid's pages, as tall as they are: no zero-basis flex child in a window sized to its
          content (Safari 26 draws them empty: detail-modal.tsx, BODY_SCROLLS), and the skeleton keeps its own grid (a flex
          column over it stacked its 18 tiles 1.8k px tall, which the window, growing only while open, then kept). */}
      <div className={paged ? "flex flex-col" : "contents"}>
      <AfterOpen fallback={<GridSkeleton />}>
        {typed ? (
          <section aria-label="Search results" className={paged ? "flex flex-col" : "space-y-2"}>
            {results.length ? grid(found) : null}
          </section>
        ) : (
          <div className={paged ? "flex flex-col gap-5" : "space-y-5"}>
            <RecentRow choices={recent} selected={selected} onPick={pick} />
            <section aria-label="All champions" className={paged ? "flex flex-col gap-2" : "space-y-2"}>
              <h3 className="text-sm font-semibold text-fg" data-testid="lookup-picker-all-title">
                All champions <span className="font-normal text-fg-muted">· {all.length}</span>
              </h3>
              {champions.length ? grid(all) : <p className="text-sm text-fg-muted">The champion list arrives with the first game-data update.</p>}
            </section>
          </div>
        )}
      </AfterOpen>
      </div>
    </div>
  );
}

/** The window of every champion, for Champion Intel: a champion's name (to change it), Compare, and All champions where none is chosen. */
export function ChampionPickerWindow({ champions, selected, recent, onPick, onClose, title = "All champions" }: { champions: readonly ChampionChoice[]; selected: string | null; recent: readonly ChampionChoice[]; onPick: (id: string) => void; onClose: () => void; title?: string }) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  // The workspace's window: a workspace window (a game's width), as tall as its grid's page up to the screen less 1rem above and
  // below, its grid in pages of the portraits that fit (known once the page runs: the window opens from a click). A search that
  // narrows the grid leaves the window as tall as it was while it is open (it only grows: DetailModal's useGrowOnly).
  const paged = useWorkspace() === true;
  return (
    <DetailModal
      open
      onClose={onClose}
      size={paged ? "workspace" : "standard"}
      workspaceWidth={paged ? "game" : undefined}
      bodyClassName={paged ? "flex flex-col" : undefined}
      title={title}
      description="Choose a champion."
      testId="lookup-picker"
      headerTestId="lookup-picker-header"
      closeTestId="lookup-picker-close"
      // With a mouse or a trackpad the search takes the focus once the window is open; a touch
      // screen keeps its keyboard down until the field is tapped, so the portraits stay in view.
      onSettled={() => {
        if (window.matchMedia("(pointer: fine)").matches) inputRef.current?.focus({ preventScroll: true });
      }}
    >
      <PickerBody champions={champions} selected={selected} recent={recent} inputRef={inputRef} onPick={onPick} paged={paged} />
    </DetailModal>
  );
}
