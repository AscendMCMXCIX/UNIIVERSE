"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import type { ChampionRow, PlayerOverviewData } from "@/server/players/overview";
import type { ChampionPreviewData, PairingGamesData } from "@/server/players/champion-preview";
import { ROLE_LABELS, type Role } from "@/domain/roles";
import { seasonLabel } from "@/domain/season";
import { seasonModeInfo } from "@/domain/season-stats";
import { ChampionPortrait, type PortraitChampion } from "@/components/champion-portrait";
import { normalise } from "@/components/champions/types";
import { ModeElsewhere, OverviewFilters } from "./overview-filters";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { percent, formatCount, formatCompactCount } from "@/lib/format";
import { cn } from "@/lib/cn";
import { WIN_RATE_MIN_GAMES, WIN_RATE_TONE_CLASS, winRateSampleNote, winRateTone } from "@/domain/stats/win-rate";
import { SampleNote } from "./sample-note";
import { ArrowDown, ArrowUp, ArrowUpDown, X } from "lucide-react";
import { useAddressItem } from "@/components/ui/address-item";
import { WS_QUERY, isTyping, keepsEscape, modalOpen, onRootSize, rootPx, useWindowPosture, useWorkspace, useWorkspaceShort, useWorkspaceShortNarrow } from "@/components/ui/posture";
import { Pager } from "@/components/ui/pager";
import { pageCount, pageOf, pageRange, usePagedList } from "@/components/ui/row-budget";
import { PreviewWindow, SiblingSteps, type PreviewSiblings } from "@/components/ui/preview-window";
import { pageLockGap, type CloseRequest } from "@/components/ui/detail-modal";
import { LABELLED_CLOSE } from "@/components/ui/window-control";
import { PreviewContent, selectionFor, usePreviewAddress, usePreviewData, type ListScope } from "./champion-preview";
import { listSignature, useAnswer } from "./preview-data";
import { RoleIcons, roleFigures, roleMarkAt } from "./champion-roles";
import { focusCounterpart, markFocus, sameControl, type FocusMark } from "./preview-focus";
import { MatchDetailModal } from "@/components/match-history/match-detail";
import { MULTIKILL_KINDS, compareMultikills, multikillCoverage, rarestMultikill, type MultikillCounts, type MultikillSummary } from "@/domain/multikills";
import { MULTIKILL_HELP, MULTIKILL_SHORT } from "./multikill-summary";
import { InfoTip } from "@/components/ui/info-tip";
import { DataStatusNote, RefreshButton, type DataRefreshTarget } from "@/components/ui/data-status";
import { SectionHeader } from "@/components/ui/section-header";
import { COMPACT_SEARCH, FiltersControl, PageToolbar } from "@/components/ui/page-toolbar";
import { ChampionRowArt } from "@/components/champions/champion-row-art";
import type { DataStatus } from "@/domain/data-status";

type KindKey = keyof MultikillCounts;
type SortKey = "champion" | "games" | "win" | "kda" | "cs" | "kills" | "multikills" | KindKey | "mastery";
type Dir = "asc" | "desc";
/**
 * The table's columns, in order. Multikills are one column ("multikills": the rarest kind each
 * champion has) where the list is of medium width, and four (double, triple, quadra, penta) where
 * it is wide; phones sort by any of them from Sort by, which names them as the headings do. Figures
 * are right-aligned, so they compare down the column.
 */
const COLUMNS: Array<{ key: SortKey; label: string; layout?: "medium" | "wide" }> = [
  { key: "champion", label: "Champion" },
  { key: "games", label: "Games" },
  { key: "win", label: "Win rate" },
  { key: "kda", label: "KDA" },
  { key: "cs", label: "CS/min" },
  { key: "kills", label: "Kills", layout: "medium" },
  { key: "multikills", label: "Multikills", layout: "medium" },
  ...MULTIKILL_KINDS.map((k) => ({ key: k.key, label: MULTIKILL_SHORT[k.key], layout: "wide" as const })),
  { key: "mastery", label: "Mastery" },
];
const isSortKey = (v: string | null): v is SortKey => !!v && COLUMNS.some((c) => c.key === v);
/** Which layout a column belongs to: shown only in that one (phones show neither as a column). */
const LAYOUT_CLASS = { medium: "@min-[76rem]:hidden", wide: "hidden @min-[76rem]:block" } as const;
const FIRST = 20;
/*
  The list's columns follow its own width (a container query), so the open or collapsed sidebar is
  taken into account. Below 44rem: phones and narrow windows, one compact row per champion (its win
  rate and games at the right, the other figures as labelled pairs under it). From 44rem: Champion,
  Games, Win rate, KDA, CS/min, Kills, Multikills (the rarest kind) and Mastery, each column wide
  enough for its name, so headings are never cut. From 76rem the four multikills get their own
  columns (Double, Triple, Quadra, Penta). The champion's column grows to a cap (18rem, 21rem from
  76rem: the portrait, the name and five positions on one line) and the figures sit right after it,
  near the name (2 Dec 2026, the owner's request: "easier to scan and compare champions without
  moving your eyes across the whole page"; until then it took every spare rem, a dead gap of up to
  15rem between the name and the games). The room past the cap goes to each group's first column
  (KDA, Multikills or Double, Mastery: `1fr` each), whose figures are right-aligned, so it shows as
  the space before the group: the groups read apart (record, play, multikills, mastery) and the
  table still fills its card.

  The 44rem tier holds tablets from 752px wide and computers up to 1535px with the sidebar open. A
  grid grows its fixed columns to their maxima before a 1fr column gets anything, so the champion
  column keeps its minimum until the figures are full: 11.75rem, room for the portrait, the name
  and "Support · In pool" on one line (rows of about 51px for every role, in Chromium and WebKit
  from 752 to 891px). Each figure column's minimum is its heading plus room for the sort arrow
  beside it (0.875rem with its margin): at least 0.375rem more than the heading, which with the
  0.5rem gap keeps the arrow clear of the heading before it (Games follows the champion column,
  whose heading sits at its far left). With a 0.75rem padding the minimums add up to exactly 44rem,
  the card's border included, so the champion column cannot take more without a heading's arrow
  or a figure ("Perfect") losing its room.

  From 76rem the figures are grouped, as they are read: the record (Games, Win rate), the play (KDA,
  CS/min, Kills), the four multikills, and Mastery. Inside a group the columns are 0.5rem apart and
  little wider than their heading and its sort arrow (Win rate 4.75rem, each kind 4rem); the first
  column of the next group is 2rem wider, so the space before a group's first heading and figure is
  clearly larger than any space inside a group. In the workspace the win rate's column also holds the
  record after it ("58% 57W 41L", ten a page): from 76rem it is 6–6.5rem (a long record clear of the
  games' count), which puts Win rate's heading about 4rem from Games, and Double's and Mastery's columns
  are 0.75rem wider than elsewhere (7.25 and 7.5rem), so the space before KDA, Double and Mastery stays
  about 1rem larger than that (1 Dec 2026: a 7.5rem win-rate column left its heading about as far from
  Games as KDA's from the record). The groups' first columns grow past these widths with the room the
  champion's cap leaves (above), so their space only grows.
*/
const GRID =
  "@min-[44rem]:grid-cols-[minmax(11.75rem,18rem)_minmax(3.25rem,4.5rem)_minmax(4.5rem,6rem)_minmax(3.25rem,1fr)_minmax(3.5rem,4.5rem)_minmax(3rem,4.25rem)_minmax(5.25rem,1fr)_minmax(4.375rem,1fr)] @min-[44rem]:gap-x-2 @min-[44rem]:px-3 @min-[76rem]:grid-cols-[minmax(14rem,21rem)_minmax(4rem,4.5rem)_minmax(4.75rem,5.25rem)_minmax(5.5rem,1fr)_minmax(4rem,4.5rem)_minmax(6rem,1fr)_repeat(3,minmax(4rem,4.5rem))_minmax(6.5rem,1fr)] @min-[76rem]:gap-x-2 @min-[76rem]:px-5" +
  // The workspace's one-line rows put the record after the win rate ("58% 57W 41L"): its column is wider there (a list of 62rem
  // or more in the workspace, so the 44rem tier's least widths still fit), so a long record never runs into the games beside it;
  // from 76rem the next groups' first columns (Double, Mastery) widen with it, so the groups stay apart (above).
  " ws:@min-[44rem]:@max-[76rem]:grid-cols-[minmax(11.75rem,18rem)_minmax(3.25rem,4.5rem)_minmax(6rem,7.5rem)_minmax(3.25rem,1fr)_minmax(3.5rem,4.5rem)_minmax(3rem,4.25rem)_minmax(5.25rem,1fr)_minmax(4.375rem,1fr)]! ws:@min-[76rem]:grid-cols-[minmax(14rem,21rem)_minmax(4rem,4.5rem)_minmax(6rem,6.5rem)_minmax(5.5rem,1fr)_minmax(4rem,4.5rem)_minmax(6.75rem,1fr)_repeat(3,minmax(4rem,4.5rem))_minmax(6.75rem,1fr)]!";
/*
  A linked preview's first paint (the server's HTML and the hydration render) draws the list beside the pane. In the
  workspace a section under 64.75rem (1280–1355px wide with the sidebar open) gets the workspace window once hydrated, and until
  then its CSS hides the pane's column and gives the list the whole frame: there the rows and the heading row keep the
  wide table's template (GRID's 44rem tier: a section that narrow never reaches 76rem), so the list is drawn as the
  workspace window will leave it and nothing moves when it opens.
*/
const SHEET_FIRST_PAINT_GRID = "ws:@max-[64.75rem]/section:@min-[44rem]:grid-cols-[minmax(11.75rem,18rem)_minmax(3.25rem,4.5rem)_minmax(6rem,7.5rem)_minmax(3.25rem,1fr)_minmax(3.5rem,4.5rem)_minmax(3rem,4.25rem)_minmax(5.25rem,1fr)_minmax(4.375rem,1fr)] ws:@max-[64.75rem]/section:@min-[44rem]:gap-x-2";
/**
 * The list and the open champion's pane side by side (the list's 22.5rem to 24rem, a third of the section at most, and the
 * pane the rest). The first paint draws it where the CSS's bounds allow (from md in a window taller than 30rem, in a section of
 * 47.5rem, or 64.75rem in the workspace, as PANE_COLUMN_SHOWN); once hydrated, wherever the page opened the pane. The workspace's
 * first-paint classes are marked important: the flow's (an arbitrary media variant) come later in the stylesheet.
 */
const SPLIT_FIRST_PAINT = "grid items-start gap-4 md:[@media(min-height:30.0625rem)]:@min-[47.5rem]:grid-cols-[minmax(22.5rem,min(32%,24rem))_minmax(0,1fr)] ws:flex-1 ws:grid-cols-1! ws:items-stretch ws:@min-[64.75rem]/section:grid-cols-[minmax(22.5rem,min(32%,24rem))_minmax(0,1fr)]!";
const SPLIT_OPEN = "grid items-start gap-4 grid-cols-[minmax(22.5rem,min(32%,24rem))_minmax(0,1fr)] ws:flex-1 ws:items-stretch";
/*
  The rows' height in the workspace (1 Dec 2026, the owner's report: "the Champion Stats page no longer occupies a reasonable
  proportion of the available screen space"; docs/RESPONSIVE.md, "All Champions' workspace", the rows' height). Ten rows a page
  share the room the frame gives the list, within limits, in CSS alone (so the server's HTML is drawn at its final size):
  - the list's layout is a size container (ws-rows): the flex remainder of the window-tall frame, whatever lies above it (the
    profile's band, its tabs, a section header of one or two lines);
  - a row is clamp(the form's least row, (100cqh − WS_ROWS_CHROME) / the page's rows, 3.5rem): at least today's one-line
    row (2rem and its divider, 1.5rem in the short form, so ten fit the gate's least window as before), at most 3.5rem
    (FILL_ROW_MAX_REM, Leaderboards' rows), so on a tall window the card ends at its rows and the page shows under it
    (fit, don't fill), never a stretched table;
  - the chrome is what the card draws besides its rows, and the guard under it: the toolbar (3.25rem and its border), the
    heading row (2.375rem and its border), the footer (2.75rem), the card's two borders, and the 1rem guard (FIT_GUARD_REM),
    so the card ends at least 1rem above #content's padding;
  - a shorter page (the last, or a list of fewer than ten) keeps a full page's rows (the page's rows are CHAMPIONS_PER_PAGE,
    `--ws-per`, however many are drawn), and the card ends at its last row, the pager right under it: no filler.
  The portrait and the type step up with the rows (globals.css, ws-rows-md and ws-rows-lg: rows of 2.75rem and 3.25rem):
  the portrait 1.25rem (rows under 2rem and the divider: the short form's) → 1.5rem → 2rem → 2.5rem, the figures text-sm → text-md → text-base,
  the name a step above them (text-md → text-base → text-lg), mastery a step under as they grow (text-sm → text-sm → text-md), the record text-2xs → text-xs.
  Beside the pane the list keeps its type (its one line holds five positions in 22.5rem); its portrait steps up.
*/
/** What the card draws besides its rows, with the guard, in rem (and 4px of borders): see above; posture.test.ts recomputes it. */
export const WS_ROWS_CHROME_REM = 9.375;
/** The rows' room: the list's layout as a size container in the workspace (its height is the frame's remainder). */
const WS_ROWS_ROOM = "ws:@container-size/ws-rows";
/** The rows' height (the list's custom properties, read by each row: a row's 100cqh is its ws-rows container's height). */
export const WS_ROW_SIZE = "ws:[--ws-row-min:calc(2rem_+_1px)] ws-short:[--ws-row-min:calc(1.5rem_+_1px)] ws:[--ws-row:clamp(var(--ws-row-min),calc((100cqh_-_9.375rem_-_4px)_/_var(--ws-per)),3.5rem)]";
/** The wide table's type as its rows grow (not beside the pane). */
const ROW_TYPE = "ws-rows-md:text-md! ws-rows-lg:text-base!";
/** The champion's name a step above the figures as the rows grow (not beside the pane): the row's identity leads (2 Dec 2026). */
const NAME_TYPE = "ws-rows-md:text-base! ws-rows-lg:text-lg!";
/** Mastery, the quietest figure, a step under the others as the rows grow (text-sm in the least rows, as they are). */
const QUIET_TYPE = "ws-rows-md:text-sm! ws-rows-lg:text-md!";
/** The portrait as the rows grow (the list and beside the pane). */
const ROW_PORTRAIT = "ws-rows-xs:h-5! ws-rows-xs:w-5! ws-rows-md:h-8! ws-rows-md:w-8! ws-rows-lg:h-10! ws-rows-lg:w-10! ws-rows-lg:rounded-lg";
/** A sortable number, or null when the figure is missing (missing rows always sort last). */
function sortValue(c: ChampionRow, key: SortKey): number | null {
  switch (key) {
    case "games":
      return c.selected.games;
    case "win":
      return c.selected.games > 0 ? c.selected.winRate : null;
    case "kda":
      return c.performance.kdaRatio;
    case "cs":
      return c.performance.csPerMinute;
    case "kills":
      return c.performance.totalKills;
    case "mastery":
      return c.mastery?.points ?? null;
    default:
      return null;
  }
}
/** A champion's multikills when any of its games has counts, else null (unknown, never zero). */
const countedMultikills = (c: ChampionRow): MultikillSummary | null => (c.multikills?.counted ? c.multikills : null);
const isKind = (key: SortKey): key is KindKey => MULTIKILL_KINDS.some((k) => k.key === key);
/** Sorting by the rarest multikill and by pentakills give the same order: either heading shows it. */
const sortsAs = (column: SortKey, key: SortKey) => column === key || (column === "penta" && key === "multikills") || (column === "multikills" && key === "penta");

/** A champion's multikills in words, for screen readers (the champion's window shows each kind). */
function multikillText(c: ChampionRow): string {
  const m = c.multikills;
  if (!m || !m.games) return "No games";
  const coverage = multikillCoverage(m);
  if (!m.counted) return coverage.label;
  return `${MULTIKILL_KINDS.map((k) => `${m[k.key]} ${k.label.toLowerCase()}`).join(", ")} · ${coverage.label}`;
}

/** Marks a figure from only some of the champion's games (the rest still to come from Riot). */
function PartialMark() {
  return (
    <>
      <span className="ml-0.5 align-super text-2xs font-semibold text-warn ws:leading-none" aria-hidden>
        *
      </span>
      <span className="sr-only"> (from some of its games only)</span>
    </>
  );
}

/** A champion's kills in words, for screen readers. */
function killsText(c: ChampionRow): string {
  const p = c.performance;
  if (p.totalKills === null) return "Not counted yet: these games are still loading from Riot";
  const loading = c.selected.games - p.detailedGames;
  return `${formatCount(p.totalKills)} kill${p.totalKills === 1 ? "" : "s"} in ${formatCount(p.detailedGames)} game${p.detailedGames === 1 ? "" : "s"}${loading > 0 ? ` (${formatCount(loading)} game${loading === 1 ? "" : "s"} still loading)` : ""}`;
}

/** Every kill on the champion in these games (each game's own count added up), in both layouts. */
function TotalKills({ c, strong }: { c: ChampionRow; strong: boolean }) {
  const p = c.performance;
  return (
    <span className={cn("hidden text-right text-sm tabular-nums @min-[44rem]:block", ROW_TYPE, LAYOUT_CLASS.medium, p.totalKills === null ? "text-fg-subtle" : cn("text-fg", strong && "font-semibold"))} data-testid="champion-kills">
      <span aria-hidden>
        {p.totalKills === null ? "—" : formatCount(p.totalKills)}
        {p.totalKills !== null && p.detailedGames < c.selected.games ? <span className="ml-0.5 align-super text-2xs font-semibold text-warn ws:leading-none">*</span> : null}
      </span>
      <span className="sr-only">{killsText(c)}</span>
    </span>
  );
}

/** Narrow rows: the kills as a labelled figure ("65", "65*" from some games, "—" not counted yet). */
function killsValue(c: ChampionRow): string {
  const p = c.performance;
  if (p.totalKills === null) return "—";
  return `${formatCount(p.totalKills)}${p.detailedGames < c.selected.games ? "*" : ""}`;
}

/** The medium layout's one Multikills column: the rarest kind with its count ("1 penta"). */
function RarestMultikill({ c, strong }: { c: ChampionRow; strong: boolean }) {
  const m = countedMultikills(c);
  const top = m ? rarestMultikill(m) : null;
  return (
    <span className={cn("hidden min-w-0 whitespace-nowrap text-right text-sm @min-[44rem]:block", LAYOUT_CLASS.medium)} data-testid="champion-multikills">
      <span aria-hidden>
      {!m ? (
        <span className="text-fg-subtle">
          <span aria-hidden>—</span>
          <span className="sr-only">Not counted yet</span>
        </span>
      ) : top ? (
        <>
          <span className={cn("tabular-nums text-fg", strong && "font-semibold")}>{formatCount(top.count)}</span> <span className="text-xs text-fg-muted">{MULTIKILL_SHORT[top.key].toLowerCase()}</span>
        </>
      ) : (
        <span className="text-xs text-fg-subtle">None</span>
      )}
      {m && m.counted < m.games ? <span className="ml-0.5 align-super text-2xs font-semibold text-warn ws:leading-none">*</span> : null}
      </span>
      <span className="sr-only">{multikillText(c)}</span>
    </span>
  );
}

/** The wide layout's four columns: each kind's count, a dash when none of the games has counts. */
function KindCount({ c, kind, strong }: { c: ChampionRow; kind: KindKey; strong: boolean }) {
  const m = countedMultikills(c);
  return (
    <span className={cn("text-right text-sm tabular-nums", LAYOUT_CLASS.wide, m && m[kind] ? cn("text-fg", strong && "font-semibold") : "text-fg-subtle")} data-testid={`champion-${kind}`}>
      {m ? (
        formatCount(m[kind])
      ) : (
        <>
          <span aria-hidden>—</span>
          <span className="sr-only">Not counted yet</span>
        </>
      )}
      {m && m.counted < m.games ? <PartialMark /> : null}
    </span>
  );
}

/** Narrow rows: the rarest multikill ("1 triple", "none", "—" not counted yet), with * from some games only. */
function multikillValue(c: ChampionRow): string | null {
  const m = c.multikills;
  if (!m || !m.games) return null;
  if (!m.counted) return "—";
  const top = rarestMultikill(m);
  const partial = m.counted < m.games ? "*" : "";
  return top ? `${formatCount(top.count)} ${MULTIKILL_SHORT[top.key].toLowerCase()}${partial}` : `none${partial}`;
}

/** Narrow rows, sorted by one kind: that kind's count ("3", "3*" from some games, "—" not counted yet). */
function kindValue(c: ChampionRow, kind: KindKey): string | null {
  const m = c.multikills;
  if (!m || !m.games) return null;
  if (!m.counted) return "—";
  return `${formatCount(m[kind])}${m.counted < m.games ? "*" : ""}`;
}

const kdaText = (p: ChampionRow["performance"]) => (p.perfectKda ? "Perfect" : p.kdaRatio === null ? "—" : p.kdaRatio.toFixed(2));
const csText = (p: ChampionRow["performance"]) => (p.csPerMinute === null ? "—" : p.csPerMinute.toFixed(1));

/** One labelled figure under a narrow row's champion; `sorted` when the list is sorted by it. */
export interface SummaryPair {
  key: string;
  label: string;
  value: string;
  sorted: boolean;
}

/**
 * Narrow rows: the figures that are not at the row's right, as labelled pairs. The pair the list is
 * sorted by comes first (in semibold where it is drawn): KDA, CS/min, Kills, the rarest multikill
 * (also for pentakills, which sort the same) or Mastery; sorted by double, triple or quadra kills,
 * that kind's own count leads, before the others. Sorted by champion, games or win rate (the name,
 * and the figures at the row's right), the pairs are as they always were.
 */
export function summaryPairs(c: ChampionRow, sorted: SortKey): SummaryPair[] {
  const p = c.performance;
  const multi = multikillValue(c);
  const pairs: Array<Omit<SummaryPair, "sorted"> & { sortKeys: readonly SortKey[] }> = [
    { key: "kda", label: "KDA", value: kdaText(p), sortKeys: ["kda"] },
    { key: "cs", label: "CS/min", value: csText(p), sortKeys: ["cs"] },
    { key: "kills", label: "Kills", value: killsValue(c), sortKeys: ["kills"] },
    // A champion without any game to count multikills in has no Multikills pair at all.
    ...(multi === null ? [] : [{ key: "multikills", label: "Multikills", value: multi, sortKeys: ["multikills", "penta"] as const }]),
    { key: "mastery", label: "Mastery", value: masteryText(c.mastery?.points), sortKeys: ["mastery"] },
  ];
  if (sorted === "double" || sorted === "triple" || sorted === "quadra") {
    const value = kindValue(c, sorted);
    if (value !== null) pairs.unshift({ key: sorted, label: MULTIKILL_KINDS.find((k) => k.key === sorted)!.label, value, sortKeys: [sorted] });
  }
  const lead = pairs.findIndex((pair) => pair.sortKeys.includes(sorted));
  const ordered = lead > 0 ? [pairs[lead]!, ...pairs.slice(0, lead), ...pairs.slice(lead + 1)] : pairs;
  return ordered.map(({ sortKeys, ...pair }) => ({ ...pair, sorted: sortKeys.includes(sorted) }));
}

/** A champion's games as a share of every game in the list's filters (0 when there are none), for the bar under Games. */
export function gamesShare(games: number, total: number): number {
  return total > 0 ? Math.min(1, Math.max(0, games / total)) : 0;
}

/**
 * A share in words, a whole percent, but never "0%" or "100%" for a share that is neither: a
 * champion played once in 250 games is "under 1%" of them, not 0%, and one that missed a single
 * game of 250 is "over 99%".
 */
export function shareWords(share: number): string {
  if (share > 0 && share < 0.005) return "under 1%";
  if (share < 1 && share >= 0.995) return "over 99%";
  return percent(share, 0);
}

/** Sorts within the rows already filtered; stable, ties by champion name. */
export function sortChampions(rows: readonly ChampionRow[], key: SortKey, dir: Dir, nameOf: (id: string) => string): ChampionRow[] {
  const sign = dir === "asc" ? 1 : -1;
  const byName = (a: ChampionRow, b: ChampionRow) => nameOf(a.championId).localeCompare(nameOf(b.championId)) || a.championId.localeCompare(b.championId);
  return [...rows].sort((a, b) => {
    if (key === "champion") return sign * byName(a, b);
    if (key === "multikills" || isKind(key)) {
      // One kind, ties broken by the rarer kinds; "multikills" is the rarest kind first (so the
      // same order as pentakills). A champion without counts is unknown, not zero: last.
      const ma = countedMultikills(a);
      const mb = countedMultikills(b);
      if (!ma || !mb) return ma === mb ? byName(a, b) : !ma ? 1 : -1;
      return sign * ((isKind(key) ? ma[key] - mb[key] : 0) || compareMultikills(ma, mb)) || byName(a, b);
    }
    const va = sortValue(a, key);
    const vb = sortValue(b, key);
    if (va === null || vb === null) return va === vb ? byName(a, b) : va === null ? 1 : -1;
    return sign * (va - vb) || byName(a, b);
  });
}
/** An upright phone, as the sm breakpoint (below 40rem): Filters and Refresh join the list's search and sort row there. */
const PHONE_QUERY = "(width < 40rem)";
function subscribePhone(change: () => void) {
  const query = window.matchMedia(PHONE_QUERY);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
}
const isPhone = () => window.matchMedia(PHONE_QUERY).matches;
const notPhone = () => false;
/**
 * Whether a request closes the workspace window (its canClose). Escape goes innermost first (map3
 * §8.3): with an opponent's games open it brings the grid back and leaves the window open; the next
 * closes it. Anything else closes it at once, opponent and all, as the sheet before it did: a click
 * on the dimmed page around it (until 28 Nov 2026 the first click only went back to the grid).
 */
export function closesWorkspaceWindow(via: CloseRequest, opponentOpen: boolean): boolean {
  return !(via === "escape" && opponentOpen);
}

/** Hydrated or not, for useSyncExternalStore: false on the server and while hydrating, true after. */
const subscribeNothing = () => () => undefined;
const isClient = () => true;
const notClient = () => false;

/**
 * The least width of the section for the list and the preview side by side (the list's 22.5rem, the
 * 1rem gap, a 24rem preview); narrower (a large text size on a tablet), the preview opens as the sheet.
 * The same width as the pane's CSS, which keeps it from a narrower section before hydration. The
 * list's 22.5rem holds a row's rank, portrait, name line and figures with five 24px position buttons
 * and "In pool" on one line (the 25 Nov 2026 review: at 20rem, 1366px with the sidebar open, "In
 * pool" took a second line as the pane opened and every row below moved).
 */
export const PANE_ROOM_REM = 47.5;
/**
 * In the one-screen workspace the pane needs the opponents' two columns beside the list: the list's
 * 22.5rem, the 1rem gap, the pane's 2.5rem of padding and two opponent columns (38.625rem) with the
 * cards' borders. A narrower workspace section (1280–1355px with the sidebar open, or a larger root)
 * opens the preview in the workspace window over the paginated list: the pane's own content, paged,
 * in a window as tall as the screen less 1rem above and below (docs/RESPONSIVE.md, "All Champions'
 * workspace"; until 28 Nov 2026 the sheet, whose unpaged preview scrolled inside it). Below it the
 * opponents would get one column, the identity and the toolbar wrap.
 */
export const WS_PANE_SECTION_REM = 64.75;
/**
 * Where the CSS draws the pane's column in the first paint (the server's HTML and the hydration render,
 * before the page can measure): from md in a window taller than 30rem, in a section of PANE_ROOM_REM or
 * more (the flow), and in the workspace in a section of WS_PANE_SECTION_REM or more (all-champions.test.ts
 * holds the classes to the two numbers). Once hydrated the page decides (paneFits, useRoomForPane) and the
 * column, drawn only where it opened the pane, carries PANE_COLUMN_OPEN: one decision, which the CSS follows.
 */
export const PANE_COLUMN_SHOWN = "hidden md:[@media(min-height:30.0625rem)]:@min-[47.5rem]:block ws:hidden! ws:@min-[64.75rem]/section:flex!";
/** The pane's column once hydrated: drawn wherever the page opened the pane (useRoomForPane decided it). */
export const PANE_COLUMN_OPEN = "block ws:flex";
/** The media part of PANE_COLUMN_SHOWN (md, a window taller than 30rem), which the page asks as the CSS did. */
const PANE_MEDIA = "(min-width: 48rem) and (min-height: 30.0625rem)";
/**
 * Whether the section holds the pane beside the list (pure, for its unit test). `room` is the section's
 * width with the page's own scrollbar given back, `bar` the width that scrollbar takes where scrollbars are
 * classic (0 where they overlay the page), `root` the root's size, all in px.
 *  - The flow scrolls, and what it holds decides whether it does, so the pane needs its 47.5rem with the
 *    page's scrollbar in the section: room − bar. Until 28 Nov 2026 the CSS decided from the section as it
 *    was, and with classic scrollbars the two took turns: a pane that made the page scroll narrowed the
 *    section under its bound, the column went, the sheet left the page short again, the scrollbar went and
 *    the pane came back, about every 140ms, the champion mostly not drawn (Demo ADC at 1085 × 768 with the
 *    sidebar open, a 765px section with no scrollbar and 755 with it).
 *  - The workspace never scrolls, so it allows for no scrollbar: its 64.75rem of the room. A moment's
 *    scrollbar (a list's first render before it measures, at an 18px root) no longer takes the pane away.
 * The room, and so the answer, is the same whether or not the page scrolls, or a window over it holds it.
 */
export function paneFits({ room, bar, root, workspace }: { room: number; bar: number; root: number; workspace: boolean }): boolean {
  return workspace ? room >= WS_PANE_SECTION_REM * root : room - bar >= PANE_ROOM_REM * root;
}
/**
 * The section's width with the page's own scrollbar given back: its content box, the width the page's
 * scrollbar takes now (the window's width less the root's box; at most a scrollbar's 24px, as lockPage
 * believes) and the padding lockPage gives the body in its place while a window holds the page.
 */
function sectionRoom(section: HTMLElement): number {
  const style = getComputedStyle(section);
  const inner = section.getBoundingClientRect().width - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0) - (parseFloat(style.borderLeftWidth) || 0) - (parseFloat(style.borderRightWidth) || 0);
  const gap = window.innerWidth - document.documentElement.getBoundingClientRect().width;
  return inner + (gap >= 1 ? Math.min(24, gap) : 0) + pageLockGap();
}
/**
 * The width a classic scrollbar takes (as lockPage believes it, at most 24px), whether or not the page scrolls now, from a box
 * that always has one: overflow-y scroll, out of the page's flow and outside its content, with no height, invisible, its
 * scrollbar styled as the root's (globals.css: thin). 0 where scrollbars overlay the page (phones, tablets, a Mac's default,
 * Playwright's hidden scrollbars).
 */
function scrollbarProbe(): { width: () => number; remove: () => void } {
  const el = document.createElement("div");
  el.setAttribute("aria-hidden", "true");
  el.dataset.scrollbarProbe = "";
  el.style.cssText = "position:absolute;top:0;left:0;width:6rem;height:0;overflow-y:scroll;visibility:hidden;pointer-events:none";
  document.body.appendChild(el);
  return { width: () => Math.max(0, Math.min(24, el.offsetWidth - el.clientWidth)), remove: () => el.remove() };
}
/**
 * Whether the section holds the pane (paneFits), read again as the section resizes (the sidebar, the
 * page's scrollbar), the window resizes (a zoom fires one), the root's size moves (the browser's text
 * size, onRootSize) or the workspace comes or goes. One decision: the page opens the pane where it says
 * so and the column then carries PANE_COLUMN_OPEN, so the CSS never hides a pane the page opened, and
 * the same window always gets the same presentation, however it was reached (no hold, nothing
 * remembered). Until 28 Nov 2026 the column's container query decided and the page read its answer from
 * a probe, so with classic scrollbars the page's own scrollbar decided (paneFits); before that the page
 * compared a rounded clientWidth with the bound less half a pixel, which opened panes the container
 * query hid (an 18px root at 1525px with the sidebar open, 1165 against 1165.5): here every width is
 * the layout's own, fractional, and the CSS follows the answer.
 */
function useRoomForPane(sectionRef: React.RefObject<HTMLElement | null>, ws: boolean | null): boolean {
  const [roomy, setRoomy] = React.useState(true);
  React.useLayoutEffect(() => {
    const section = sectionRef.current;
    if (!section) return;
    const bar = scrollbarProbe();
    const check = () =>
      setRoomy(
        window.matchMedia(PANE_MEDIA).matches &&
          // While hydrating (ws null) the CSS's gate says which posture the section is drawn in.
          paneFits({ room: sectionRoom(section), bar: bar.width(), root: rootPx(), workspace: ws ?? window.matchMedia(WS_QUERY).matches }),
      );
    check();
    const observer = new ResizeObserver(check);
    observer.observe(section);
    window.addEventListener("resize", check);
    const offRoot = onRootSize(check);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", check);
      offRoot();
      bar.remove();
    };
  }, [sectionRef, ws]);
  return roomy;
}

/**
 * The champions a page in the workspace (the owner's request of 1 Dec 2026: "All Champions should only display 10 per
 * page, adjust sizing accordingly to previous rulesets we've created"): ten, fewer only on the last page, at every
 * workspace size. The rows are sized so that ten fit under the one-screen rules at the workspace's least height
 * (docs/RESPONSIVE.md, "All Champions' workspace", the rows): one line each, 33px from 46 of the page's own rem (48 in a
 * narrow section) and 25px in the short form below it, scaling with the root (posture.test.ts recomputes it per band).
 * A browser test's cap (server/demo/test-hooks.ts) can lower it.
 */
export const CHAMPIONS_PER_PAGE = 10;
/** A row's first-paint class in the workspace (the server's HTML and the hydration render): the first page's ten rows only. */
export function wsTierClass(i: number): string | undefined {
  return i >= CHAMPIONS_PER_PAGE ? "ws:hidden" : undefined;
}

/** The room the pane leaves under itself at the window's foot when it is taller than the window (px). */
const PANE_FOOT = 12;

/**
 * Where the pane stands in the page (the 25 Nov 2026 review: the page is the one thing that scrolls;
 * the pane has no scroll box of its own). It is a sticky box in a column as tall as the list:
 *  - where it fits the window, it is pinned under the section tabs while the page scrolls;
 *  - where it is taller, it scrolls with the page, held between two lines: its top no lower than
 *    under the tabs and its bottom no higher than the window's foot (sticky `top` and `bottom`, both
 *    computed from its height). A spacer above it in the column keeps its place in the page where it
 *    is shown, so whichever way the page then scrolls it moves with it, and it is held only at those
 *    lines: reading down a long pane takes its bottom up into view, scrolling back takes its top
 *    down to its place under the tabs, and nothing ever scrolls inside it. The browser moves it (CSS
 *    sticky); this only sets the lines and the spacer when its height, the window or the list change,
 *    and the spacer while it is held at a line.
 * Opened, or showing another champion, its top (the champion's name, its positions, ‹ › and Close) is
 * placed under the tabs, wherever the list is scrolled (beside a shorter list the page grows below
 * for it, and shrinks back as it scrolls up). Its header is pinned too (the --preview-head it sets
 * gives the scroll margin that keeps what the opponents' table brings into view clear of it).
 */
function usePanePlacement(columnRef: React.RefObject<HTMLElement | null>, spacerRef: React.RefObject<HTMLElement | null>, paneRef: React.RefObject<HTMLElement | null>, listRef: React.RefObject<HTMLElement | null>, active: boolean): () => void {
  const anchorRef = React.useRef<(() => void) | null>(null);
  React.useLayoutEffect(() => {
    const col = columnRef.current;
    const gap = spacerRef.current;
    const el = paneRef.current;
    const list = listRef.current;
    if (!active || !col || !gap || !el || !list) return;
    let pinned = 0;
    let frame = 0;
    const setGap = (px: number) => {
      const next = `${Math.max(0, Math.round(px))}px`;
      if (gap.style.height !== next) gap.style.height = next;
    };
    // The line it is pinned under (the CSS's: the bars and the tabs, and a margin), read with the inline lines off.
    const readPinned = () => {
      el.style.top = "";
      el.style.bottom = "";
      pinned = parseFloat(getComputedStyle(el).top) || 0;
      const head = el.querySelector<HTMLElement>("[data-testid=champion-preview-header]");
      const headTop = head ? parseFloat(getComputedStyle(head).top) || 0 : pinned;
      el.style.setProperty("--preview-head", `${Math.round(headTop + (head?.offsetHeight ?? 0) + 8)}px`);
    };
    // How far the spacer may reach past the list's foot: placed under the tabs as it opens beside a
    // list shorter than itself, the pane makes the page that much longer, and gives the room back as
    // the page scrolls up and it settles beside the list (never more: no page that grows as it scrolls).
    let extra = 0;
    const place = (anchor = false) => {
      frame = 0;
      const h = el.offsetHeight;
      const screen = window.innerHeight;
      // Its top no higher than where its bottom meets the window's foot (no lower than the tabs while it
      // fits), and no lower than under the tabs.
      el.style.top = `${Math.min(pinned, screen - PANE_FOOT - h)}px`;
      el.style.bottom = `${screen - pinned - h}px`;
      const colTop = col.getBoundingClientRect().top;
      // Opened or switched: its top under the tabs; else its place in the page where it is shown now.
      const at = anchor ? pinned - colTop : el.getBoundingClientRect().top - colTop;
      const room = Math.max(0, list.offsetHeight - h);
      if (anchor) extra = Math.max(0, at - room);
      const gapPx = Math.max(0, Math.min(room + extra, at));
      extra = Math.max(0, Math.min(extra, gapPx - room));
      setGap(gapPx);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(() => place());
    };
    const onResize = () => {
      readPinned();
      place();
    };
    readPinned();
    place(true);
    anchorRef.current = () => place(true);
    const observer = new ResizeObserver(() => place());
    observer.observe(el);
    observer.observe(list);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      anchorRef.current = null;
      gap.style.height = "";
      el.style.top = "";
      el.style.bottom = "";
    };
  }, [columnRef, spacerRef, paneRef, listRef, active]);
  // Its top under the tabs again (for another champion: a position or an opponent chosen inside it leaves it where it is).
  return React.useCallback(() => anchorRef.current?.(), []);
}

/** How to read the list's marks: "*" from some games only, "—" not counted yet. */
function MultikillLegend({ multikills, kills, className }: { multikills: boolean; kills: boolean; className?: string }) {
  return (
    <p className={cn("flex flex-wrap items-center gap-x-1.5 text-xs text-fg-muted", className)} data-testid="multikill-legend">
      <span>
        {multikills && kills ? "Kills and multikills" : kills ? "Kills" : "Multikills"}: <span className="font-semibold text-warn">*</span> only some games counted so far · <span className="text-fg-subtle">—</span> not counted yet (never shown as zero)
      </span>
      {multikills ? <InfoTip text={MULTIKILL_HELP} label="About multikills" /> : null}
    </p>
  );
}

/** What a filter change writes back: the sort the address held and, while one is open, the champion and its position (never the opponent). */
function keepFor(sort: string | null, champion: string | null, role: Role | null): Record<string, string> | undefined {
  const k: Record<string, string> = {};
  if (isSortKey(sort)) k.sort = sort;
  if (champion) {
    k.champion = champion;
    if (role) k.crole = role;
  }
  return Object.keys(k).length ? k : undefined;
}

const defaultDir = (key: SortKey): Dir => (key === "champion" ? "asc" : "desc");
const masteryText = (n: number | null | undefined) => (n == null ? "—" : formatCompactCount(n));

/**
 * My Profile → All Champions: one row per champion in the filtered games (season, mode, role played,
 * account), configured or not, with the icon of every position it was played in (champion-roles.tsx).
 * Search by name or position; click any column heading to sort (again to reverse); phones get a Sort
 * by control. The first twenty, then the rest one click away. The pools on Overview stay the main
 * view; this is for exploring. A champion opens its preview (champion-preview.tsx) in the same scope,
 * in a position it was played in: a pane beside the narrowed list on a computer (no row moves, nothing
 * covers the list), a sheet on a phone; it lives in the URL, so it can be linked, and Back closes it.
 */
export function AllChampions({ data, basePath, championsById, playerId, isOwn, initialPreview, initialPairing, status, refresh, firstRows = FIRST, opponentSearchFrom, pageCaps, accent }: { data: PlayerOverviewData; basePath: string; championsById: Record<string, PortraitChampion>; playerId: string; /** The viewer's own profile: the preview says "you". */ isOwn: boolean; /** The server's render of a linked preview (?champion=), so it opens without a request. */ initialPreview?: ChampionPreviewData | null; initialPairing?: PairingGamesData | null; /** The page's data status (domain/data-status). */ status?: DataStatus | null; /** Offered to the player and to those who manage Riot accounts, where Riot can be asked. */ refresh?: DataRefreshTarget | null; /** The rows shown before Show all (FIRST; smaller only for a browser test on the demo, server/demo/test-hooks.ts). */ firstRows?: number; /** The opponents from which the preview offers its search (OPPONENT_SEARCH_FROM; smaller only for a browser test on the demo). */ opponentSearchFrom?: number; /** The workspace's pages capped (the champions' ten, the opponents' measured count), for a browser test on the demo (server/demo/test-hooks.ts). */ pageCaps?: { champions: number | null; opponents: number | null }; /** The player's card accent (CSS colour), for the preview's identity beside the list. */ accent?: string }) {
  const [query, setQuery] = React.useState("");
  // The table's own search: once it has gone up under the pinned tabs, the row offers a copy (PageToolbar).
  const searchRef = React.useRef<HTMLInputElement>(null);
  // Opened from Overview's multikills (?sort=multikills) or any other link with a sort: that order first.
  const initialSort = useSearchParams().get("sort");
  const [sort, setSort] = React.useState<{ key: SortKey; dir: Dir }>(() => (isSortKey(initialSort) ? { key: initialSort, dir: defaultDir(initialSort) } : { key: "games", dir: "desc" }));
  const [all, setAll] = React.useState(false);
  // Phones: Filters (the bar's own button, drawn here) and Refresh join the search and sort row
  // instead of a row of their own above the scope line (PLAN §S2b). Before the page knows it is a
  // phone (the server's render) they are not drawn below sm, and their place here keeps its room.
  const phone = React.useSyncExternalStore(subscribePhone, isPhone, notPhone);
  const [toolsHost, setToolsHost] = React.useState<HTMLElement | null>(null);
  // Refresh is offered (RefreshButton draws nothing otherwise): the phone's row keeps room for it beside Filters.
  const refreshHere = !!status && !!refresh && status.state !== "none";
  // Only where the list has its row (it has champions): else Filters and Refresh keep the header's row.
  const toolsInRow = data.topChampions.length > 0;
  const toggleOnPhones = React.useMemo(() => (toolsInRow ? { host: phone ? toolsHost : null } : undefined), [toolsInRow, phone, toolsHost]);
  // A row too narrow for the search and the tools side by side (a large text size on a small phone):
  // the tools end the visible "Sort by" line instead of taking a line of their own.
  const toolbarRef = React.useRef<HTMLDivElement>(null);
  const [toolsBesideSort, setToolsBesideSort] = React.useState(false);
  // Before paint, so the row is drawn once where it belongs.
  React.useLayoutEffect(() => {
    const row = toolbarRef.current;
    if (!row || !phone) return setToolsBesideSort(false);
    const check = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const style = getComputedStyle(row);
      const room = row.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      // The search's least (4.5rem), a gap, Filters (2.75rem), and Refresh and its gap where offered.
      setToolsBesideSort(room < (4.5 + 0.5 + 2.75 + (refreshHere ? 3.25 : 0)) * rem - 0.5);
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(row);
    return () => observer.disconnect();
  }, [phone, refreshHere, toolsInRow]);
  const champ = React.useCallback((id: string): PortraitChampion => championsById[id] ?? { id, name: id, portraitUrl: "" }, [championsById]);
  const q = normalise(query.trim());
  // Sorting only reorders the champions in the current filters (season, mode, role, account, search).
  const rows = React.useMemo(
    () =>
      sortChampions(
        // A champion's name or a position it was played in ("mid" finds every champion played Mid).
        data.topChampions.filter((c) => !q || normalise(champ(c.championId).name).includes(q) || c.roles.some((r) => normalise(ROLE_LABELS[r.role]).startsWith(q))),
        sort.key,
        sort.dir,
        (id) => champ(id).name,
      ),
    [data.topChampions, q, sort, champ],
  );
  const cardRef = React.useRef<HTMLDivElement>(null);
  const listRef = React.useRef<HTMLUListElement>(null);
  // All Champions' one-screen workspace (docs/RESPONSIVE.md, "All Champions' workspace"): null on the
  // server and while hydrating (the CSS gate, the `ws` variant, decides the first paint), then whether
  // the window holds it. `data-workspace` marks the section while it may (ws !== false); the lists
  // show their pages once it does (paged: the champions ten a page, the preview's lists measured).
  const ws = useWorkspace();
  const workspace = ws !== false;
  const paged = ws === true;
  // The short form (docs/RESPONSIVE.md, "the short form"): the CSS bands decide the first paint; once hydrated the section
  // is marked where the page's own rem is short and the CSS cannot tell (a larger browser text size).
  const short = useWorkspaceShort();
  // And under 48 of the page's own rem, the short form of a narrow section (the CSS's container query decides the width).
  const shortNarrow = useWorkspaceShortNarrow();
  const sortBy = (key: SortKey) => setSort((cur) => (cur.key === key ? { key, dir: cur.dir === "asc" ? "desc" : "asc" } : { key, dir: defaultDir(key) }));
  const label = COLUMNS.find((c) => c.key === sort.key)!.label;
  // Some champions' multikills come from only some of their games (or none yet): the list says how to read them.
  const multikillsIncomplete = rows.some((c) => !!c.multikills && c.multikills.counted < c.multikills.games);
  // Kills come from each game's full record: a champion with games still without it is marked the same way.
  const killsIncomplete = rows.some((c) => c.performance.detailedGames < c.selected.games);
  const f = data.filter;
  // The chosen season holds no game of any account (a new season's first days): the empty list says so and names the seasons with games.
  const seasonEmpty = data.modes.counts.all === 0 && !f.accountId;
  // Every game in the filters, the whole each champion's games are a share of (the Games cell's title, and read out).
  const total = data.summary.record.games;

  // The preview: its state lives in the URL; its data comes from two light actions, kept per page.
  const address = usePreviewAddress();
  const scope = React.useMemo<ListScope>(() => ({ season: data.season, mode: data.mode, account: f.accountId ?? "all" }), [data.season, data.mode, f.accountId]);
  // What the list's data says of the answers names their generation (listSignature): a refresh with new games asks
  // again rather than keep answers the figures outgrew; one that changed none of them keeps the answers in hand.
  const generation = React.useMemo(() => listSignature(scope, data.topChampions), [scope, data.topChampions]);
  const previewData = usePreviewData(playerId, scope, React.useMemo(() => ({ preview: initialPreview ?? null, pairing: initialPairing ?? null }), [initialPreview, initialPairing]), generation);
  // The open champion and the position it shows (the address's, where it was played in it, else its most played).
  const picked = address.sel ? selectionFor(data.topChampions, address.sel) : null;
  const selected = picked?.row ?? null;
  const selRole = picked?.role ?? null;
  const selectedKey = selected?.championId ?? null;
  // A filter changed keeps the champion open (the owner's success criterion of 27 Nov 2026, "select
  // any champion … change filters"; decision O2), never the opponent, and the sort the address held
  // (Overview's ?sort=multikills): the filters write them back as they are.
  const keep = keepFor(initialSort, selectedKey, selRole);
  // The champion has no game in the new filters: its preview's keys go, by a replace, and the list shows its first page.
  const dropRef = React.useRef<(() => void) | null>(null);
  React.useLayoutEffect(() => {
    dropRef.current = address.drop;
  });
  const orphan = !!address.sel && !picked;
  React.useEffect(() => {
    if (orphan) dropRef.current?.();
  }, [orphan]);
  const sectionRef = React.useRef<HTMLElement>(null);
  // A row to focus once it is drawn (a key that turned the page).
  const focusRow = React.useRef<string | null>(null);
  // A game opened from the preview (an opponent's games): the match window, with the game in the
  // address (`?match=`) by the one history rule, so it has a history entry of its own: Back closes
  // the game and leaves the preview as it was, and Back from a page a link in it opened comes back
  // to the game (docs/MOBILE.md, "Back").
  const game = useAddressItem("match");
  const match = game.id;
  // The game window is Match History's own (the owner's report of 30 Nov 2026: a game opened from an opponent's
  // games showed the old window): in the one-screen workspace the wide game window, headless, its pages fitted and
  // its Previous and Next in its header line; elsewhere the phone's and the tablet's window with its steps below.
  // Its steps go through the opponent's games the preview lists, in their order: the same answer the pane drew
  // (the preview's cache, seeded by the server's render of a linked one), so stepping asks nothing again.
  // Where it opens (the owner's request of 25 Nov 2026: no panel over the table): beside the list, in
  // a pane of its own, the list narrowing to the champions, their positions, games and win rates;
  // a sheet on a touch phone, in a window under 768px (the phone's frame) or a short one (posture.ts),
  // and where the section is too narrow for both (an upright tablet, a large text size: PANE_ROOM_REM). The server knows the
  // address, so a linked preview is beside the list in the first HTML; CSS keeps that pane from the
  // windows that get the sheet until the page has hydrated and opens it.
  const hydrated = React.useSyncExternalStore(subscribeNothing, isClient, notClient);
  const windowed = useWindowPosture();
  // Whether the section holds the pane beside the list, the page's own scrollbar given back (and, in the flow, allowed for).
  const roomy = useRoomForPane(sectionRef, ws);
  const sheet = !!selected && hydrated && (windowed || !roomy);
  // The workspace's section too narrow for the pane (1280–1355px with the sidebar open, a larger root): the workspace window.
  // Touch phones, tablets and the flow (windowed, or a section under PANE_ROOM_REM) keep the sheet.
  const workspaceWindow = sheet && paged && !windowed;
  const split = !!selected && !sheet;
  // Ten champions a page in the workspace (CHAMPIONS_PER_PAGE; a browser test's cap can lower it), never a count measured
  // from the window: the rows are sized so that ten fit at every workspace size (the row classes below).
  const perPage = paged && rows.length > 0 ? Math.max(1, Math.min(CHAMPIONS_PER_PAGE, pageCaps?.champions ?? CHAMPIONS_PER_PAGE)) : null;
  const selectedIndex = selectedKey ? rows.findIndex((c) => c.championId === selectedKey) : -1;
  // The filters the list shows (a refresh with new games keeps the page; another filter starts again).
  const filterKey = `${data.season}|${data.mode}|${f.role ?? ""}|${f.accountId ?? ""}`;
  const { page, go } = usePagedList({ perPage, total: rows.length, selected: selectedKey, selectedIndex, search: q, order: sort, data: filterKey });
  const pages = perPage === null ? 1 : pageCount(rows.length, perPage);
  const range = perPage === null ? null : pageRange(page, perPage, rows.length);
  // The card is as tall as its rows (fit, don't fill), the last page's too: its rows keep a full page's height (WS_ROW_SIZE),
  // and the card ends at its last row, the pager right under it (until 1 Dec 2026 the list was held to a full page's height,
  // a band of nothing under the last rows).
  // The rows drawn: a page of them in the workspace once hydrated; else the first twenty, then all (Show all), as always; in
  // the workspace before hydration, the first twenty with the first page's ten shown (wsTierClass).
  const offset = range && range.from > 0 ? range.from - 1 : 0;
  const shown = React.useMemo(() => (range ? rows.slice(offset, offset + (perPage ?? 0)) : all || q ? rows : rows.slice(0, firstRows)), [range, rows, offset, perPage, all, q, firstRows]);
  // Read out after a page change the reader made (the pager, the keys), never after a resize.
  const [live, setLive] = React.useState("");
  const pageWords = (p: number) => {
    if (perPage === null) return "";
    const r = pageRange(p, perPage, rows.length);
    return `Champions ${formatCount(r.from)} to ${formatCount(r.to)} of ${formatCount(rows.length)}`;
  };
  const turn = (p: number) => {
    go(p);
    setLive(pageWords(p));
  };
  const paneRef = React.useRef<HTMLElement>(null);
  const paneColumnRef = React.useRef<HTMLDivElement>(null);
  const paneSpacerRef = React.useRef<HTMLDivElement>(null);
  // The flow's pane placement (the page scrolls the pane); in the workspace nothing scrolls, and the pane fills the frame.
  const anchorPane = usePanePlacement(paneColumnRef, paneSpacerRef, paneRef, cardRef, split && hydrated && ws === false);
  // Another champion in the pane: its top (name, ‹ › and Close) under the tabs, wherever the list is scrolled.
  React.useLayoutEffect(() => {
    if (selectedKey) anchorPane();
  }, [selectedKey, anchorPane]);
  const rowOf = (id: string) => cardRef.current?.querySelector<HTMLElement>(`[data-testid=top-champion][data-champion="${id}"]`) ?? null;
  const rowButton = (id: string) => rowOf(id)?.querySelector<HTMLButtonElement>("[data-open-champion]") ?? null;
  /** Where the focus goes as the preview closes: the champion's row; where the list was paged away from it (the pane keeps
   *  its champion), the first row of the page shown, so the focus is never left on the page's body and the list stays on its page. */
  const returnButton = (id: string) => rowButton(id) ?? cardRef.current?.querySelector<HTMLButtonElement>("[data-testid=top-champion] [data-open-champion]") ?? null;
  const [viaKeys, setViaKeys] = React.useState(false);
  const show = (c: ChampionRow, role: Role | null, keys: boolean) => {
    setViaKeys(keys);
    address.show(c.championId, role);
  };
  /** The champion's own button: opens it in its most played position, or closes it when it is the one open. */
  const choose = (c: ChampionRow, keys: boolean) => (selectedKey === c.championId ? close() : show(c, c.role, keys));
  /** A position's icon: opens the champion in that position (switches to it when the champion is open; the open one again closes it). */
  const chooseRole = (c: ChampionRow, role: Role, keys: boolean) => {
    if (selectedKey !== c.championId) return show(c, role, keys);
    if (selRole === role) return close();
    address.setRole(role);
  };
  const close = () => {
    const back = selectedKey;
    address.close();
    // The focus goes back to its row where it was in the preview or on the row (a click elsewhere keeps its own).
    const at = document.activeElement;
    if (back && (!at || at === document.body || !!at.closest("[data-preview-pane]") || !!at.closest("[data-testid=top-champion]"))) returnButton(back)?.focus({ preventScroll: true });
  };
  const closeRef = React.useRef(close);
  const chooseRef = React.useRef(choose);
  const chooseRoleRef = React.useRef(chooseRole);
  React.useLayoutEffect(() => {
    closeRef.current = close;
    chooseRef.current = choose;
    chooseRoleRef.current = chooseRole;
  });
  // Escape closes the pane (a window opened over it closes first, by itself; the sheet is a window
  // and closes itself; a field being typed in or an open menu keeps its Escape). In the workspace an
  // opponent's games, open in the grid's place, go first: Escape brings the grid back (its page, the
  // focus on that opponent's cell: champion-matchups.tsx), and again closes the pane.
  const vsRef = React.useRef<string | null>(null);
  const setVsRef = React.useRef<((vs: string | null) => void) | null>(null);
  React.useLayoutEffect(() => {
    vsRef.current = paged ? (address.sel?.vs ?? null) : null;
    setVsRef.current = address.setVs;
  });
  React.useEffect(() => {
    if (!split) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || modalOpen() || isTyping(e.target)) return;
      e.preventDefault();
      if (vsRef.current) setVsRef.current?.(null);
      else closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [split]);
  // The workspace window: Escape on an opponent's games brings the grid back and leaves the window open (its key is taken
  // before it can ask the window to close; the window's canClose does the same where the focus is on nothing in it).
  React.useEffect(() => {
    if (!workspaceWindow) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || !vsRef.current || keepsEscape(e.target)) return;
      if (!(e.target as Element | null)?.closest?.("dialog[data-size=workspace]")) return;
      e.preventDefault();
      setVsRef.current?.(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [workspaceWindow]);
  // Opened from the keyboard, the pane's heading takes the focus (a click or a tap leaves it on the row).
  React.useEffect(() => {
    if (split && viaKeys && selectedKey) document.getElementById("champion-preview-title")?.focus({ preventScroll: true });
  }, [split, viaKeys, selectedKey]);
  // Closed by the address (Back): the focus, left on the page when the pane went, goes back to the row.
  const shownRef = React.useRef(selectedKey);
  React.useEffect(() => {
    const was = shownRef.current;
    shownRef.current = selectedKey;
    const at = document.activeElement;
    // Its row, or where the list was paged away from it the first row of the page shown (as close() does).
    const card = cardRef.current;
    if (was && !selectedKey && (!at || at === document.body)) (card?.querySelector<HTMLButtonElement>(`[data-testid=top-champion][data-champion="${was}"] [data-open-champion]`) ?? card?.querySelector<HTMLButtonElement>("[data-testid=top-champion] [data-open-champion]"))?.focus({ preventScroll: true });
  }, [selectedKey]);
  // The preview's windows (the workspace window, the sheet) put the focus back themselves (DetailModal's refocus), not on
  // the row they were opened from: ‹ › may have stepped since. What had the focus in the window is kept for a pane that
  // takes its place.
  const windowMark = React.useRef<FocusMark | null>(null);
  React.useEffect(() => {
    if (!sheet) return;
    windowMark.current = null;
    const onFocus = (e: FocusEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      // Its controls only: the window itself (focused as a tap or a click opens it) is nothing to find again.
      if (el && !el.matches("dialog") && el.closest("dialog[data-testid=champion-preview]")) windowMark.current = markFocus(el);
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, [sheet]);
  /**
   * The pane took the window's place (a wider window, the sidebar folded, a tablet turned sideways): the focus stays in the
   * preview, on the same control in the pane, as across a switch between the workspace and the flow (useFocusAcrossLayouts
   * in champion-matchups.tsx). The pane's opponents and games come in a moment later (their answer, then their pages), so
   * the control is looked for frame by frame until it is drawn, or until they are (then the nearest: the opponent's heading,
   * the first opponent drawn, the pane's heading), a second at most; never once the focus is somewhere the reader put it.
   * Until 28 Nov 2026 it went to the row the window had been opened from.
   */
  const focusInPane = (pane: HTMLElement, mark: FocusMark | null) => {
    const title = pane.querySelector<HTMLElement>("#champion-preview-title");
    const settled = () => pane.querySelector<HTMLElement>("[data-testid=champion-preview-opponents]")?.dataset.state !== "loading" && [...pane.querySelectorAll<HTMLElement>("[data-ws-region]")].every((r) => r.dataset.per !== undefined);
    // About a second of frames.
    let frames = 60;
    const attempt = () => {
      const at = document.activeElement;
      // Only the focus the window's going left behind (the page's body), or the pane's heading a keyboard's open gives it.
      if (!pane.isConnected || (at && at !== document.body && at !== title)) return;
      const same = mark ? sameControl(pane, mark) : null;
      // Kept only where it took the focus; else the nearest below, never the page's body (until 28 Nov 2026 a pager's button the
      // pane drew on another page, or disabled there, left the focus on the body).
      if (same) {
        same.focus({ preventScroll: true });
        if (document.activeElement === same) return;
      }
      if (mark && !settled() && --frames > 0) return void requestAnimationFrame(attempt);
      const inOpponents = !!mark?.el.closest("[data-testid=champion-preview-opponents]");
      focusCounterpart(pane, mark, [inOpponents ? pane.querySelector<HTMLElement>("[data-testid=champion-preview-pairing] h4") : null, inOpponents ? pane.querySelector<HTMLElement>("[data-opponent-row]") : null, title]);
    };
    attempt();
  };
  /** The preview's window gone (closed, or the pane in its place), on the next frame: where the focus goes. */
  const refocusAfterWindow = (shown: string) => {
    // A game's window opened in its place has the focus (the preview's window steps aside for it).
    if (modalOpen()) return;
    const pane = paneRef.current;
    if (pane?.isConnected) return focusInPane(pane, windowMark.current);
    // Closed (Escape, its Close, a click beside it, Back): the row of the champion it showed, as the pane's close does, or
    // where the list was paged away from it the first row of the page shown (returnButton). Until 28 Nov 2026 the row it had
    // been opened from, whichever champion ‹ › had stepped to.
    returnButton(shown)?.focus({ preventScroll: true });
  };
  // The rows a step walks: every row in the workspace (its pages turn as it crosses them), the drawn ones in the flow.
  const walk = range ? rows : shown;
  /** ↑/↓ (or K/J) on the list, and ‹ › in the preview, move it to the row above or below, in that champion's most played position. */
  const step = (fromId: string, d: -1 | 1, focus: boolean) => {
    const i = walk.findIndex((c) => c.championId === fromId);
    if (i < 0) return;
    const next = walk[(i + d + walk.length) % walk.length];
    if (!next || next.championId === fromId) return;
    // A step keeps the focus where it is (the list, or ‹ › in the preview): the heading takes it only on a keyboard's open.
    // The pane's ‹ › are drawn again with the next champion (its body cross-fades in), so the arrow pressed is found again.
    const at = document.activeElement as HTMLElement | null;
    const arrow = at?.closest<HTMLElement>("[data-preview-pane] [data-testid=champion-preview-prev], [data-preview-pane] [data-testid=champion-preview-next]");
    if (arrow) stepArrow.current = arrow.dataset.testid === "champion-preview-next" ? "next" : "prev";
    setViaKeys(false);
    address.show(next.championId, next.role);
    if (range && perPage !== null) {
      // Across a page's edge the page turns (the selection's page) and the focus follows once the row is drawn.
      const to = rows.findIndex((c) => c.championId === next.championId);
      if (focus) focusRow.current = next.championId;
      if (to >= 0 && pageOf(to, perPage) !== page) setLive(pageWords(pageOf(to, perPage)));
      return;
    }
    if (focus) {
      const b = rowButton(next.championId);
      b?.focus({ preventScroll: true });
      b?.closest("li")?.scrollIntoView({ block: "nearest" });
    }
  };
  // The pane's ‹ › pressed: the focus on the same arrow of the next champion's controls, or the other where it is now
  // disabled at an end (as an opponent's ‹ › keep it).
  const stepArrow = React.useRef<"prev" | "next" | null>(null);
  React.useLayoutEffect(() => {
    const which = stepArrow.current;
    if (!which) return;
    stepArrow.current = null;
    const at = document.activeElement as HTMLButtonElement | null;
    if (at && at !== document.body && at.isConnected && !at.disabled) return;
    // The pane, or the workspace window's body (the same controls in its P1).
    const pane = paneRef.current ?? sectionRef.current?.querySelector<HTMLElement>("dialog[open] [data-preview-pane]");
    const same = pane?.querySelector<HTMLButtonElement>(`[data-testid=champion-preview-${which}]`);
    const other = pane?.querySelector<HTMLButtonElement>(`[data-testid=champion-preview-${which === "next" ? "prev" : "next"}]`);
    (same && !same.disabled ? same : other && !other.disabled ? other : same)?.focus({ preventScroll: true });
  }, [selectedKey]);
  // Focus a row a key moved to once its page is drawn.
  React.useLayoutEffect(() => {
    const id = focusRow.current;
    if (!id) return;
    const b = rowButton(id);
    if (b) {
      b.focus({ preventScroll: true });
      focusRow.current = null;
    }
  });
  const at = selectedKey ? walk.findIndex((c) => c.championId === selectedKey) : -1;
  const siblings: PreviewSiblings = {
    prev: selectedKey && at > 0 ? () => step(selectedKey, -1, false) : null,
    next: selectedKey && at >= 0 && at < walk.length - 1 ? () => step(selectedKey, 1, false) : null,
    label: "Champion",
    prevTestId: "champion-preview-prev",
    nextTestId: "champion-preview-next",
  };
  /** The workspace's page keys: a row to go to (its page shown, the focus on it once drawn). */
  const goToRow = (index: number) => {
    if (perPage === null || index < 0 || index >= rows.length) return;
    const p = pageOf(index, perPage);
    focusRow.current = rows[index]!.championId;
    if (p !== page) turn(p);
    else rowButton(rows[index]!.championId)?.focus({ preventScroll: true });
  };
  const onListKey = (e: React.KeyboardEvent) => {
    // Keys inside the open preview are its own (its positions, its opponents, its games, its links).
    if (e.altKey || e.ctrlKey || e.metaKey || (e.target as Element).closest?.("#champion-preview, [data-preview-pane]")) return;
    if (range && perPage !== null) {
      // PageUp/PageDown: a page (the focus on its first row; PageUp its last); Home/End: the first or last row overall.
      if (e.key === "PageDown" || e.key === "PageUp") {
        e.preventDefault();
        const p = e.key === "PageDown" ? Math.min(pages, page + 1) : Math.max(1, page - 1);
        if (p === page) return;
        const r = pageRange(p, perPage, rows.length);
        goToRow(e.key === "PageDown" ? r.from - 1 : r.to - 1);
        return;
      }
      if (e.key === "Home" || e.key === "End") {
        e.preventDefault();
        goToRow(e.key === "Home" ? 0 : rows.length - 1);
        return;
      }
    }
    if (!selectedKey) return;
    const d = e.key === "ArrowDown" || e.key === "j" ? 1 : e.key === "ArrowUp" || e.key === "k" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    // In the workspace from the focused row (else the open one); in the flow from the open one, as always.
    const focused = range ? ((e.target as Element).closest?.("[data-testid=top-champion]") as HTMLElement | null)?.dataset.champion : null;
    step(focused ?? selectedKey, d, true);
  };
  const listKeyRef = React.useRef(onListKey);
  React.useLayoutEffect(() => {
    listKeyRef.current = onListKey;
  });
  const sorted = sort.key;
  // The rows, kept while nothing they show changes.
  const rowItems = React.useMemo(
    () =>
      shown.map((c, n) => {
          // Its place on the whole list (the rank drawn, and read out with the list's size).
          const i = (range ? offset : 0) + n;
          const ch = champ(c.championId);
          const r = c.selected;
          const p = c.performance;
          // The row reads in the owner's order (2 Dec 2026): the champion (the name a step larger), then the record (games, then
          // the win rate: semibold, the lead figures), the play (KDA, CS/min, kills: regular, growing with the rows), the
          // multikills (regular, text-sm at every row height) and mastery (a step smaller as the rows grow, at the end), the
          // groups apart. Every table figure stays primary in colour (the owner's readability rule of 25 Nov 2026: grey
          // columns read as less important, not as unsorted; scripts/type-facts.mjs holds it on production); the sorted
          // column's figures stand out, in semibold beside its heading's arrow; a dash (not counted yet) is tertiary
          // (docs/STANDARDS.md, Tables and rankings).
          const strong = (key: SortKey) => sortsAs(key, sorted);
          const kda = kdaText(p);
          const cs = csText(p);
          const figure = (key: SortKey, value: string) => cn("hidden text-right text-sm tabular-nums @min-[44rem]:block", ROW_TYPE, value === "—" ? "text-fg-subtle" : cn("text-fg", strong(key) && "font-semibold"));
          const mastery = masteryText(c.mastery?.points);
          const share = gamesShare(r.games, total);
          const pool = c.poolRoles.length ? ` (their own pick as ${c.poolRoles.map((x) => ROLE_LABELS[x]).join(" and ")})` : null;
          // Narrow rows: sorted by a figure other than games or win rate, that figure replaces "In pool".
          // Not beside the pane: there a row keeps the table's line (its positions and "In pool"), so no
          // row changes height as the pane opens, and the heading row says what the list is sorted by.
          const narrowFigure = split || sorted === "champion" || sorted === "games" || sorted === "win" ? null : (summaryPairs(c, sorted).find((pair) => pair.sorted) ?? null);
          return (
            // A row lights up while pointed at or focused (a quiet tint; the whole row opens the champion's window).
            <li key={c.championId} data-role={c.role ?? ""} aria-setsize={rows.length} aria-posinset={i + 1} className={cn("group/row relative isolate grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-3 py-2 ws:py-1! ws-short:py-0.5! ws:min-h-[var(--ws-row)] @max-[17rem]:grid-cols-[minmax(0,1fr)] transition-colors duration-150 hover:bg-surface-2/50 has-[[data-open-champion]:focus-visible]:bg-surface-2/50 has-[[data-open-champion]:focus-visible]:outline has-[[data-open-champion]:focus-visible]:outline-2 has-[[data-open-champion]:focus-visible]:-outline-offset-2 has-[[data-open-champion]:focus-visible]:outline-accent @min-[44rem]:py-1.5 md:group-data-[split]/list:py-1.5 data-[selected=true]:bg-surface-3 data-[selected=true]:hover:bg-surface-3 data-[selected=true]:has-[[data-open-champion]:focus-visible]:bg-surface-3 data-[selected=true]:before:absolute data-[selected=true]:before:inset-y-0 data-[selected=true]:before:left-0 data-[selected=true]:before:w-0.5 data-[selected=true]:before:bg-accent", split ? (hydrated ? undefined : SHEET_FIRST_PAINT_GRID) : GRID, !range && wsTierClass(i))} data-selected={selectedKey === c.championId || undefined} data-testid="top-champion" data-champion={c.championId} data-games={r.games} data-roles={c.roles.map((x) => x.role).join(",")} data-no-role={c.noRole || undefined} data-kills={p.totalKills ?? ""} data-mastery={c.mastery?.points ?? ""} data-multikills={c.multikills?.counted ? MULTIKILL_KINDS.map((k) => c.multikills![k.key]).join(",") : ""} data-multikill-coverage={c.multikills ? multikillCoverage(c.multikills).state : ""}>
              <span className="flex min-w-0 items-center gap-3 ws:gap-2">
                <span className="hidden w-5 shrink-0 text-right text-xs tabular-nums text-fg-subtle @4xl/section:block ws:hidden!" aria-hidden>
                  {i + 1}
                </span>
                <ChampionPortrait champion={ch} size="sm" className={`h-10 w-10 rounded-lg shadow-md shadow-black/30 ring-1 ring-border-strong/60 transition-[box-shadow] duration-150 group-hover/row:ring-fg-subtle/60 @min-[44rem]:h-9 @min-[44rem]:w-9 @min-[44rem]:rounded-md md:group-data-[split]/list:h-9 md:group-data-[split]/list:w-9 md:group-data-[split]/list:rounded-md ws:h-6! ws:w-6! ${ROW_PORTRAIT}`} />
                {/* In the workspace the name and its positions share one line (ten rows a page: CHAMPIONS_PER_PAGE). */}
                <span className="min-w-0 ws:flex ws:flex-wrap ws:items-center ws:gap-x-2">
                  {/* The whole row opens the champion (the button covers it), in its most played position. */}
                  {/* The row opens the preview: the pointer says so, and the name underlines while pointed at, as the pools' cards do.
                      Its size and the portrait's are the same beside the pane in the flow, so no row moves as the pane opens; the
                      workspace's one-line rows beside the pane keep text-sm (five positions on the name's line in 22.5rem).
                      A soft shadow under its letters keeps it clear of the brightest splash behind it (the art at 40% while pointed at). */}
                  <button type="button" onClick={(e) => {
                    // A touch screen's tap on a position mark opens that position (roleMarkAt; with a mouse the icons are their own buttons, above this one).
                    const tapped = e.detail > 0 ? roleMarkAt(e.currentTarget.closest("li"), e.clientX, e.clientY) : null;
                    if (tapped) chooseRoleRef.current(c, tapped, false);
                    else chooseRef.current(c, e.detail === 0);
                  }} onPointerDown={(e) => e.pointerType === "mouse" && c.role && void previewData.preview(c.championId, c.role)} aria-controls={selectedKey === c.championId ? "champion-preview" : undefined} aria-expanded={selectedKey === c.championId} aria-current={selectedKey === c.championId || undefined} className={cn("block max-w-full cursor-pointer truncate text-left ws:shrink-0 text-md font-semibold leading-tight text-fg outline-none [text-shadow:0_1px_2px_rgb(0_0_0/0.6)] @max-[17rem]:whitespace-normal @max-[17rem]:break-words after:absolute after:inset-0 after:content-[''] focus-visible:underline group-hover/row:underline group-hover/row:decoration-fg-subtle group-hover/row:underline-offset-2 ws:group-data-[split]/list:text-sm", !split && NAME_TYPE)} aria-label={`${ch.name}${c.role ? `, ${ROLE_LABELS[c.role]}` : ""}: preview its games and lane opponents`} data-open-champion data-testid="open-champion">
                    {ch.name}
                  </button>
                  {/* The positions it was played in, most games first (each opens the champion in it: a
                      button with a mouse, a mark a tap honours on a touch screen), on one line under the name. */}
                  {/* In the workspace every row is one height (the role line's 1rem and 2px, whatever it holds), so a page of rows
                      measures the same as the next and the pages never shift as they turn. */}
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-fg-muted ws:mt-0 ws:min-h-[calc(1rem+2px)]" data-testid="champion-role-line">
                    <RoleIcons row={c} champion={ch.name} active={selectedKey === c.championId ? selRole : null} onPick={(role, keys) => chooseRoleRef.current(c, role, keys)} onAhead={(role) => void previewData.preview(c.championId, role)} />
                    {/* Kept on one line, except in a list under 17rem (a large text size), where it wraps inside the phone. */}
                    {narrowFigure ? (
                      <span className="shrink-0 whitespace-nowrap font-medium text-fg @max-[17rem]:min-w-0 @max-[17rem]:shrink @max-[17rem]:whitespace-normal @max-[17rem]:[overflow-wrap:anywhere] @min-[44rem]:hidden" data-testid="champion-sorted-figure">
                        · {narrowFigure.label} {narrowFigure.value}
                      </span>
                    ) : null}
                    {/* "In pool" is read out, not drawn (2 Dec 2026: a chip on nearly every row was clutter); the preview shows it. */}
                    {pool ? (
                      <span className="sr-only" data-testid="in-pool">
                        In pool{pool}
                      </span>
                    ) : null}
                  </span>
                </span>
              </span>
              {/* Narrow rows: the win rate and the games at the right, as the columns put them first.
                  Under a 17rem list (a large text size on a phone) everything stacks under the name. */}
              <span className="text-right tabular-nums @max-[17rem]:pl-[3.25rem] @max-[17rem]:text-left @min-[44rem]:hidden ws:@max-[44rem]:flex ws:flex-row-reverse ws:items-baseline ws:gap-2.5">
                <span className={cn("block text-base font-semibold leading-tight md:group-data-[split]/list:text-sm", WIN_RATE_TONE_CLASS[winRateTone(r.winRate, r.games, WIN_RATE_MIN_GAMES.champion)])}>
                  {r.winRate === null ? "—" : percent(r.winRate, 0)}
                  <SampleNote note={winRateSampleNote(r.winRate, r.games, WIN_RATE_MIN_GAMES.champion)} />
                </span>
                <span className="block text-xs text-fg-muted">
                  {/* Sorted by games: the count drawn strong, as the desktop's Games column. */}
                  <span className="font-semibold text-fg" data-testid="champion-row-games">
                    {formatCount(r.games)}
                    {/* In the workspace the heading row names the column ("Games"): the count alone on screen, its word read out. */}
                    <span className="ws:sr-only"> game{r.games === 1 ? "" : "s"}</span>
                  </span>
                  {/* Beside the preview the games alone (the record is the preview's and the position icons'). */}
                  {r.games > 0 ? <span className="md:group-data-[split]/list:hidden">{` · ${r.wins}W ${r.games - r.wins}L`}</span> : null}
                </span>
              </span>
              {/* Games, the record's first figure: the count alone, semibold (2 Dec 2026: the share bar before every count, and its
                  key in the toolbar, were clutter). The champion's share of every game in the filters stays in its title and read out. */}
              <span className="hidden text-right text-sm @min-[44rem]:block" title={`${formatCount(r.games)} game${r.games === 1 ? "" : "s"} · ${shareWords(share)} of the ${formatCount(total)} game${total === 1 ? "" : "s"} in these filters`} data-testid="champion-games">
                <span className={cn("block font-semibold tabular-nums text-fg", ROW_TYPE)}>{formatCount(r.games)}</span>
                <span className="sr-only">, {shareWords(share)} of the games in these filters</span>
              </span>
              {/* In the workspace's one-line rows the record follows the win rate on its baseline. */}
              <span className="hidden min-w-0 text-right @min-[44rem]:block ws:@min-[44rem]:flex! ws:items-baseline ws:justify-end ws:gap-1 ws:whitespace-nowrap">
                <span className={cn("block text-sm font-semibold tabular-nums leading-tight", ROW_TYPE, WIN_RATE_TONE_CLASS[winRateTone(r.winRate, r.games, WIN_RATE_MIN_GAMES.champion)])}>
                  {r.winRate === null ? "—" : percent(r.winRate, 0)}
                  <SampleNote note={winRateSampleNote(r.winRate, r.games, WIN_RATE_MIN_GAMES.champion)} />
                </span>
                {r.games > 0 ? (
                  <span className="block text-2xs tabular-nums text-fg-muted ws-rows-lg:text-xs!">
                    {r.wins}W {r.games - r.wins}L
                  </span>
                ) : null}
              </span>
              <span className={figure("kda", kda)} data-testid="champion-kda">{kda}</span>
              <span className={figure("cs", cs)} data-testid="champion-cs">{cs}</span>
              <TotalKills c={c} strong={strong("kills")} />
              <RarestMultikill c={c} strong={strong("multikills")} />
              {MULTIKILL_KINDS.map((k) => (
                <KindCount key={k.key} c={c} kind={k.key} strong={strong(k.key)} />
              ))}
              {/* Mastery, the quietest, at the end: a step smaller than the figures as the rows grow (still primary: below). */}
              <span className={cn("hidden text-right text-sm tabular-nums @min-[44rem]:block", QUIET_TYPE, mastery === "—" ? "text-fg-subtle" : cn("text-fg", strong("mastery") && "font-semibold"))} title={c.mastery?.points ? `${formatCount(c.mastery.points)} mastery points` : undefined} data-testid="mastery-points">
                {mastery}
              </span>
              {/* The champion's splash behind its entry (the pools' recipe, champion-row-art.tsx): three fifths of a narrow row; in the
                  table the champion's column and a little past it (at most 36% of the row, so a narrow table's record stays clear),
                  fading out before the figures. Last, so the row's cells keep their order. */}
              <ChampionRowArt championId={c.championId} group="row" className="@min-[44rem]:w-[min(24rem,36%)] @min-[76rem]:w-[min(27rem,36%)] [li:last-child>&]:rounded-bl-card" testId="champion-row-art" />
            </li>
          );
        }),
    [shown, champ, sorted, total, selectedKey, selRole, split, hydrated, previewData, range, offset, rows.length],
  );
  const pairingVs = match ? (address.sel?.vs ?? null) : null;
  const pairingKey = selected && selRole && pairingVs ? `${previewData.scopeKey}|${selected.championId}|${selRole}|${pairingVs}` : null;
  const pairingSeed = previewData.initial.pairing;
  const { result: pairingAnswer } = useAnswer<PairingGamesData>(
    pairingKey,
    previewData.generation,
    selected && selRole && pairingVs ? () => previewData.pairing(selected.championId, selRole, pairingVs) : null,
    pairingSeed && selected && pairingSeed.champion === selected.championId && pairingSeed.role === selRole && pairingSeed.vs === pairingVs ? pairingSeed : null,
    selected && selRole && pairingVs ? () => previewData.pairingNow(selected.championId, selRole, pairingVs) : null,
  );
  const gameIds = React.useMemo(() => (pairingAnswer?.status === "ok" ? pairingAnswer.data.games.map((g) => g.matchId) : []), [pairingAnswer]);
  const gameAt = match ? gameIds.indexOf(match) : -1;
  const gameNav = gameAt >= 0 ? { prev: gameIds[gameAt - 1] ?? null, next: gameIds[gameAt + 1] ?? null, go: game.open, index: gameAt, total: gameIds.length } : null;
  const contentProps = (c: ChampionRow, role: Role | null) => ({ playerId, isOwn, row: c, role, vs: address.sel?.vs ?? null, champ, data: previewData, onVs: address.setVs, onRole: address.setRole, titleId: "champion-preview-title", onMatch: game.open, searchFrom: opponentSearchFrom, paged, perColumnCap: pageCaps?.opponents ?? null, accent });
  // What the preview shows, read out as it opens or switches (polite: the focus stays where it is).
  const announce = (c: ChampionRow, role: Role | null) => {
    const fig = roleFigures(c, role)?.selected ?? c.selected;
    return `${champ(c.championId).name}${role ? `, ${ROLE_LABELS[role]}` : ""}. ${formatCount(fig.games)} games${fig.winRate === null ? "" : `, ${percent(fig.winRate, 0)} win rate`}.`;
  };
  /** A column's heading: it sorts by the column (again to reverse), its arrow beside it without taking its width. */
  const heading = (c: (typeof COLUMNS)[number]) => {
    const active = sortsAs(c.key, sort.key);
    const right = c.key !== "champion";
    const Arrow = active ? (sort.dir === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
    return (
      <span key={c.key} className={cn("min-w-0", right && "text-right", c.layout && LAYOUT_CLASS[c.layout])} data-sort={active ? sort.dir : undefined}>
        <button type="button" onClick={() => sortBy(c.key)} className={cn("group/sort relative inline-flex items-center whitespace-nowrap rounded py-2.5 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-accent", active ? "text-2xs font-semibold text-fg" : "label-text hover:text-fg")} data-testid={`sort-${c.key}`}>
          {/* The arrow sits beside the name without taking its width: the name always fits its column. */}
          <Arrow className={cn("absolute top-1/2 h-3 w-3 -translate-y-1/2", right ? "right-full mr-0.5" : "left-full ml-0.5", active ? "opacity-100" : "opacity-0 transition-opacity duration-150 group-hover/sort:opacity-60 group-focus-visible/sort:opacity-60")} aria-hidden />
          {c.label}
          {active ? <span className="sr-only">, sorted {sort.dir === "asc" ? "ascending" : "descending"}</span> : null}
        </button>
      </span>
    );
  };
  // Phones: Filters (the bar's button is drawn in the host: OverviewFilters' toggleOnPhones; the host keeps its room until then) and Refresh.
  const phoneTools = (
    <div className="flex shrink-0 items-center gap-2 sm:hidden" data-testid="all-champions-phone-tools">
      <span ref={setToolsHost} className="flex min-h-11 min-w-11" />
      {status && phone ? <RefreshButton status={status} refresh={refresh} compact /> : null}
    </div>
  );
  return (
    // The workspace (ws:, globals.css): the section is the rest of the shell's window-tall column, its cards reaching the frame's foot.
    // Its parts 12px apart: space-y in the flow; a gap in the workspace's flex column, which only its laid-out parts take (a
    // margin would also go to the layout before a closed or top-layer dialog, or the flow's hidden legend, and shorten the frame).
    <section ref={sectionRef} className="@container/section space-y-3 ws:flex ws:flex-1 ws:flex-col ws:gap-3 ws:space-y-0" aria-labelledby="all-champions" data-testid="all-champions" data-workspace={workspace ? "" : undefined} data-ws-short={workspace && short === true ? "" : undefined} data-ws-short-narrow={workspace && shortNarrow === true ? "" : undefined}>
      {/* The profile's one heading layout (as Season performance and Match History). */}
      <SectionHeader
        id="all-champions"
        title="Champion Stats"
        // On a phone (upright, or held sideways) the current tab says "Champion Stats": the title is left to screen readers.
        titleOnPhones="tab"
        description={
          <p className="text-sm text-fg-muted" data-testid="all-champions-scope">
            {formatCount(data.topChampions.length)} champion{data.topChampions.length === 1 ? "" : "s"} · {seasonLabel(data.season)} · {seasonModeInfo(data.mode).label}
            {f.role ? ` · as ${ROLE_LABELS[f.role]}` : ""}
          </p>
        }
        statusAfterText
        // Phones: Filters (and Refresh) on the title's line, the scope under them (SectionHeader's toolbarBesideScope, as Season performance).
        toolbarBesideScope
        // From xl the scope follows the title on its line where both fit (36px instead of 54: the workspace's rows have it).
        scopeBesideTitle
        status={status ? <DataStatusNote status={status} refresh={refresh} /> : null}
        // Below sm Refresh is in the list's row (with Filters); its place here is drawn from sm only.
        refresh={status && !(phone && toolsInRow) ? <RefreshButton status={status} refresh={refresh} className={toolsInRow ? "max-sm:hidden" : undefined} /> : null}
        controls={<OverviewFilters basePath={basePath} filter={f} seasons={data.seasons} currentSeason={data.currentSeason} champions={[]} accounts={data.accountOptions} showChampions={false} modeCounts={data.modes.counts} testId="all-champions-filters" toggleOnPhones={toggleOnPhones} keep={keep} />}
      />
      <PageToolbar anchor={searchRef} label="Champion Stats controls" land="[data-testid=top-champion]">
        <SearchInput value={query} onChange={setQuery} placeholder="Find a champion…" label="Find a champion or a role" className={COMPACT_SEARCH} testId="toolbar-all-champions-search" />
        <FiltersControl />
      </PageToolbar>
      {/* One card: its toolbar (the search, how many champions, Sort by on phones), the column
          names (each sorts, again to reverse), the rows, then the rest one click away. */}
      {/* The list, and beside it the open champion's pane (from md in a window taller than 480px, in a
          section of 47.5rem or more: PANE_ROOM_REM): the list narrows to its champions, their positions,
          games and win rates (its own width then sets its layout: the card becomes the container its
          rows and toolbar read), and the pane takes the rest. */}
      {/* The workspace: the layout fills the frame; beside the pane both cards reach its foot (stretched), their footers on one
          baseline. The pane only where the section holds the opponents' two columns beside the list (WS_PANE_SECTION_REM). The
          workspace's grid and column classes are marked important: the flow's (an arbitrary media variant) come later in the
          stylesheet, and the workspace's must win wherever it applies. */}
      {/* Once hydrated the grid is split wherever the page opened the pane (useRoomForPane decided it); the bounds' queries draw the first paint only. */}
      <div className={cn(split ? (hydrated ? SPLIT_OPEN : SPLIT_FIRST_PAINT) : "ws:flex ws:flex-1 ws:flex-col", WS_ROWS_ROOM)} data-testid="all-champions-layout" data-split={split || undefined}>
      <div ref={cardRef} className={cn("group/list relative min-w-0 rounded-card border border-border bg-surface panel-depth ws:flex ws:flex-col", split && "@container ws:self-start")} data-split={split || undefined} data-testid="all-champions-table" data-ws-card={workspace ? "" : undefined} data-ws-region={range ? "list" : undefined} data-per={perPage ?? undefined} data-page={range ? page : undefined} data-pages={range ? pages : undefined} data-total={range ? rows.length : undefined}>
        {data.topChampions.length ? (
          // Below 76rem the toolbar has the rows' padding, so the search lines up with the champions.
          // From a 20.5rem card (a 360px phone) the search and Sort by share one row; on a narrower
          // card the search takes its own line above Sort by. From 44rem the row holds the search
          // and the count, wrapping only if a larger text size leaves no room.
          // Phones (below sm): the search and Filters (and Refresh, where it is offered) keep together,
          // and Sort by joins them where the row has room (8.5rem for the search and Filters: the
          // search then shows its short placeholder "Find…" whole, from a 375px phone, its padding there 4px
          // less beside the icon and 6px at the end while empty: 52px of room for the word's 47), else takes the next line; the search keeps
          // at least 4.5rem and the tools take the line under it only when it would not (a large text size).
          <div ref={(el) => {
            toolbarRef.current = el;
          }} className="flex flex-wrap items-center gap-2 border-b border-border/70 px-3 py-2.5 sm:@min-[20.5rem]:flex-nowrap @min-[44rem]:flex-wrap @min-[76rem]:px-4 ws:py-2" data-testid="all-champions-toolbar">
            <div className={cn("flex min-w-0 flex-[1_1_12rem] flex-wrap items-center gap-2 max-sm:flex-[1_1_0%] @min-[44rem]:max-w-xs", refreshHere ? "max-sm:min-w-[min(11.75rem,100%)]" : "max-sm:min-w-[min(8.5rem,100%)]")}>
              <SearchInput ref={searchRef} value={query} onChange={setQuery} placeholder={phone || split ? "Find…" : "Find a champion or role…"} label="Find a champion or a role" className="flex-[1_1_4.5rem] max-sm:[&_input]:pl-8 max-sm:[&_input:placeholder-shown]:pr-1.5" testId="all-champions-search" />
              {toolsBesideSort ? null : phoneTools}
            </div>
            {/* The workspace's footer gives the range, so its count is drawn only while searching ("3 of 30 champions"). */}
            <span className={cn("ml-auto hidden text-xs tabular-nums text-fg-subtle @min-[44rem]:inline", !q && "ws:hidden")} aria-live="polite" data-testid="all-champions-count">
              {q ? `${rows.length} of ${data.topChampions.length}` : data.topChampions.length} champion{(q ? rows.length : data.topChampions.length) === 1 ? "" : "s"}
            </span>
            {/* Phones: the table's columns as one compact Sort by control and a direction toggle. */}
            {/* Sharing the search's row (from a 20.5rem card), the words "Sort by" are read out only,
                and from sm the control shows the sort mark in their place, before the column's short
                name (the names keep it narrow); on a phone, where Filters shares the row too, the
                direction button beside it says what it is. At a large text size Sort by takes a line of its own over the
                control and its arrow, and the control narrows, so the toolbar is never wider than the
                phone. */}
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 @min-[20.5rem]:shrink-0 @min-[20.5rem]:flex-nowrap @min-[44rem]:hidden md:group-data-[split]/list:hidden" data-testid="all-champions-sort-mobile">
              {toolsBesideSort ? (
                <div className="flex w-full items-center justify-between gap-2">
                  <label htmlFor="all-champions-sort-by" className="text-xs text-fg-muted">
                    Sort by
                  </label>
                  {phoneTools}
                </div>
              ) : (
                <label htmlFor="all-champions-sort-by" className="text-xs text-fg-muted @min-[20.5rem]:sr-only">
                  Sort by
                </label>
              )}
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="relative flex min-w-0">
                  <ArrowUpDown className="pointer-events-none absolute left-2 top-1/2 hidden h-4 w-4 -translate-y-1/2 text-fg-subtle sm:@min-[20.5rem]:block" aria-hidden data-testid="all-champions-sort-mark" />
                  <Select id="all-champions-sort-by" value={sort.key} onValueChange={(v) => setSort({ key: v as SortKey, dir: defaultDir(v as SortKey) })} className="w-auto sm:@min-[20.5rem]:pl-7" options={COLUMNS.map((c) => ({ value: c.key, label: c.label }))} />
                </span>
                <button type="button" onClick={() => setSort((cur) => ({ ...cur, dir: cur.dir === "asc" ? "desc" : "asc" }))} className="grid h-11 w-11 shrink-0 place-items-center rounded-md border border-border-control bg-bg-elevated text-fg transition-colors hover:border-fg-subtle" aria-label={`${label}, ${sort.dir === "asc" ? "ascending" : "descending"}: reverse`} data-testid="all-champions-sort-dir">
                  {sort.dir === "asc" ? <ArrowUp className="h-4 w-4" /> : <ArrowDown className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>
        ) : null}
        {rows.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-fg-muted" data-testid="all-champions-empty">
            {/* A season with no game at all (a new season's first days) says so, not "these filters", and names the seasons with games. */}
            {q ? `No champion matches “${query}”.` : !data.hasHistory ? "No stored games yet: they appear after the first account sync." : seasonEmpty ? `No games stored for ${seasonLabel(f.season)}.` : "No games match these filters."}
            {q ? null : <ModeElsewhere basePath={basePath} filter={f} elsewhere={data.modes.elsewhere} seasonEmpty={seasonEmpty} />}
          </p>
        ) : (
          <>
            {/* Pinned under the profile's section tabs, which stay pinned above it (globals.css: --bar-top, --tabs-top).
                Beside the preview the list keeps a heading row of the same height, so no row moves as it
                opens: the champion, and its games and win rate at the right (the figures it shows). */}
            {split && !hydrated ? (
              // The first paint of a linked preview where the workspace window will take it (SHEET_FIRST_PAINT_GRID): the wide heading row.
              <div className={cn("hidden items-center border-b border-border/70 bg-surface px-3 ws:@max-[64.75rem]/section:@min-[44rem]:grid!", GRID)} role="group" aria-label="Sort the champions">
                {COLUMNS.map((c) => heading(c))}
              </div>
            ) : null}
            {split ? (
              <div className={cn("sticky top-[calc(var(--bar-top)+var(--tabs-top))] z-[1] hidden items-center justify-between gap-4 border-b border-border/70 bg-surface px-3 md:flex ws:static", !hydrated && "ws:@max-[64.75rem]/section:hidden!")} role="group" aria-label="Sort the champions" data-testid="all-champions-header">
                <span className="flex min-w-0 items-center gap-3">
                  {heading(COLUMNS[0]!)}
                  {/* Sorted by a figure the narrowed list does not show (KDA, mastery…): said here, once, instead of under every row. */}
                  {sort.key !== "champion" && sort.key !== "games" && sort.key !== "win" ? (
                    <span className="label-text inline-flex min-w-0 items-center gap-1 whitespace-nowrap" data-testid="all-champions-sorted-by">
                      {sort.dir === "asc" ? <ArrowUp className="h-3 w-3 shrink-0" aria-hidden /> : <ArrowDown className="h-3 w-3 shrink-0" aria-hidden />}
                      <span className="truncate">
                        Sorted by {label}
                        <span className="sr-only">, {sort.dir === "asc" ? "ascending" : "descending"}</span>
                      </span>
                    </span>
                  ) : null}
                </span>
                <span className="flex items-center gap-5">
                  {heading(COLUMNS.find((c) => c.key === "games")!)}
                  {heading(COLUMNS.find((c) => c.key === "win")!)}
                </span>
              </div>
            ) : (
              <div className={cn("sticky top-[calc(var(--bar-top)+var(--tabs-top))] z-[1] hidden items-center border-b border-border/70 bg-surface px-3 @min-[44rem]:grid ws:static", GRID)} role="group" aria-label="Sort the champions" data-testid="all-champions-header">
                {COLUMNS.map((c) => heading(c))}
              </div>
            )}
            <ul ref={listRef} className={cn("divide-y divide-border/60", WS_ROW_SIZE)} style={{ "--ws-per": perPage ?? CHAMPIONS_PER_PAGE } as React.CSSProperties} onKeyDown={(e) => listKeyRef.current(e)} aria-label="Champions" aria-describedby={workspace ? "all-champions-range" : undefined}>
              {rowItems}
            </ul>
            {/* Show all is the flow's (the workspace pages instead, and hides it until it knows). */}
            {!range && !all && !q && rows.length > firstRows ? (
              <button type="button" onClick={() => setAll(true)} className="flex min-h-11 w-full items-center justify-center rounded-b-card border-t border-border/70 text-sm font-medium text-accent transition-colors hover:bg-accent/5 ws:hidden" data-testid="all-champions-more">
                Show all {rows.length} champions
              </button>
            ) : null}
          </>
        )}
        {workspace && rows.length ? (
          // The workspace's footer, under the rows (the card is as tall as its page, the last page held to a full one's height):
          // the multikill legend (the wide list, where its marks are drawn), then the range and the pager. Before hydration, the total only.
          <div className="hidden min-h-11 items-center gap-3 border-t border-border/70 px-3 ws:flex @min-[76rem]:px-4" data-ws-foot="" data-testid="all-champions-foot">
            {range && !split && (multikillsIncomplete || killsIncomplete) ? <MultikillLegend multikills={multikillsIncomplete} kills={killsIncomplete} className="min-w-0 flex-[0_1_auto]" /> : null}
            <Pager
              layout="inline"
              label="Champion pages"
              page={range ? page : 1}
              pages={range ? pages : 1}
              onPage={turn}
              range={
                range && pages > 1 ? (
                  <>
                    <span className="sr-only">Champions </span>
                    {formatCount(range.from)}–{formatCount(range.to)} of {formatCount(rows.length)}
                  </>
                ) : (
                  `${formatCount(rows.length)} champion${rows.length === 1 ? "" : "s"}`
                )
              }
              widest={`${rows.length}–${rows.length} of ${rows.length}`}
              rangeId="all-champions-range"
              prevLabel="Previous page"
              nextLabel="Next page"
              live={live}
              testId="all-champions-pager"
              prevTestId="all-champions-prev"
              nextTestId="all-champions-next"
            />
          </div>
        ) : null}
      </div>
      {split && selected ? (
        // The pane's column, as tall as the list (the grid's row): a spacer, then the pane, which the page
        // scrolls (usePanePlacement: pinned under the section tabs while it fits the window; taller, it
        // moves with the page between the tabs and the window's foot). Nothing in it scrolls on its own;
        // its header (portrait, name, ‹ › and Close) stays pinned under the tabs while the pane passes.
        <div ref={paneColumnRef} className={cn(hydrated ? PANE_COLUMN_OPEN : PANE_COLUMN_SHOWN, "min-w-0 self-stretch [overflow-anchor:none] ws:flex-col")} data-testid="champion-preview-column">
          <div ref={paneSpacerRef} aria-hidden data-pane-spacer />
          {/* The workspace: in the frame, not pinned, its overflow visible (a flex item that clips gets no least height and would cut silently). */}
          <aside ref={paneRef} className="sticky top-[calc(var(--bar-top)+var(--tabs-top)+0.75rem)] min-w-0 overflow-clip rounded-card border border-border bg-surface panel-depth ws:static ws:flex ws:flex-1 ws:flex-col ws:overflow-visible" aria-labelledby="champion-preview-title" data-preview-pane data-ws-fill="panes" data-testid="champion-preview">
            <span className="sr-only" aria-live="polite" data-testid="champion-preview-announce">
              {announce(selected, selRole)}
            </span>
            {/* Another champion cross-fades in (120ms; at once with reduced motion). */}
            <div key={selected.championId} className="px-5 pb-5 motion-safe:swap-in ws:flex ws:flex-auto ws:flex-col ws:pb-0">
              <PreviewContent
                {...contentProps(selected, selRole)}
                chrome="pane"
                layout={workspace ? "workspace" : "flow"}
                controls={
                  <div className="flex shrink-0 items-center gap-1" data-testid="champion-preview-controls">
                    <SiblingSteps siblings={siblings} />
                    <button type="button" onClick={() => closeRef.current()} className={cn(LABELLED_CLOSE, "ml-1")} aria-label="Close the champion" data-testid="champion-preview-close">
                      <X className="h-4 w-4" aria-hidden />
                      Close
                    </button>
                  </div>
                }
              />
            </div>
          </aside>
        </div>
      ) : null}
      </div>
      {/* The flow's legend under the list (the workspace moves it into the list's footer, or beside the pane into P4). */}
      {!range && rows.length && (multikillsIncomplete || killsIncomplete) ? <MultikillLegend multikills={multikillsIncomplete} kills={killsIncomplete} className="px-1 ws:hidden" /> : null}
      {/* Touch phones, the phone's frame and short windows: the same content in a sheet (the phone
          window shell), its ‹ › and its Close in its header: the pane's labelled Close, not the quiet ✕
          of other windows (the owner's request: a prominent, easily accessible close action). While a
          game's window is open over it, the sheet steps aside (never two windows) and comes back when
          the game closes. Closed, it gives the focus to the row of the champion it shows, as the
          workspace window does (refocusAfterWindow). */}
      {/* The workspace window (1280–1355px with the sidebar open): the pane's content in a window as tall as the screen less
          1rem above and below, its P1 the title bar (‹ › and the labelled Close), its opponents and an opponent's games paged
          in place, nothing scrolling. Escape goes innermost first (an opponent's games back to the grid, then the window); a
          click beside it and Back close it; the native modal holds the focus, and gives it back to the row of the champion it
          shows (refocusAfterWindow), or to the same control in the pane where the pane takes its place. */}
      {workspaceWindow && selected ? (
        <PreviewWindow
          open={!match}
          onClose={() => closeRef.current()}
          canClose={(via) => {
            if (closesWorkspaceWindow(via, !!vsRef.current)) return true;
            // An opponent's games go back to the grid (the focus on its cell); the window closes at the next Escape.
            setVsRef.current?.(null);
            return false;
          }}
          title={champ(selected.championId).name}
          titleId="champion-preview-title"
          size="workspace"
          headless
          testId="champion-preview"
          returnFocus={() => returnButton(selected.championId)}
          refocus={() => refocusAfterWindow(selected.championId)}
        >
          {/* The live region outside the keyed body, as the pane's: it stays as ‹ › step champions and its words change in place,
              so the champion stepped to is read (a live region inserted with its words already in it is never read). */}
          <span className="sr-only" aria-live="polite" data-testid="champion-preview-announce">
            {announce(selected, selRole)}
          </span>
          {/* Another champion cross-fades in (120ms; at once with reduced motion), as in the pane. */}
          <div key={selected.championId} className="flex flex-auto flex-col px-5 motion-safe:swap-in" data-preview-pane="" data-testid="champion-preview-window-body">
            <PreviewContent
              {...contentProps(selected, selRole)}
              chrome="pane"
              layout="workspace"
              controls={
                <div className="flex shrink-0 items-center gap-1" data-testid="champion-preview-controls">
                  <SiblingSteps siblings={siblings} />
                  <button type="button" onClick={() => closeRef.current()} className={cn(LABELLED_CLOSE, "ml-1")} aria-label="Close the champion" data-testid="champion-preview-close">
                    <X className="h-4 w-4" aria-hidden />
                    Close
                  </button>
                </div>
              }
            />
          </div>
        </PreviewWindow>
      ) : sheet && selected ? (
        <PreviewWindow open={!match} onClose={() => closeRef.current()} title={champ(selected.championId).name} size="sheet" siblings={siblings} testId="champion-preview" closeTestId="champion-preview-close" closeLabel="Close" refocus={() => refocusAfterWindow(selected.championId)}>
          <span className="sr-only" aria-live="polite">
            {announce(selected, selRole)}
          </span>
          <PreviewContent {...contentProps(selected, selRole)} chrome="sheet" />
        </PreviewWindow>
      ) : null}
      {match ? <MatchDetailModal playerId={playerId} matchId={match} championsById={championsById} onClose={game.close} nav={gameNav} workspace={ws === true && !windowed} /> : null}
    </section>
  );
}
