"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Check, ChevronDown, GripVertical, Pencil, Plus, Trash2 } from "lucide-react";
import { ROLES, ROLE_LABELS, type Role } from "@/domain/roles";
import type { PickerChampion } from "@/components/champions/types";
import { ChampionPortrait } from "@/components/champion-portrait";
import { AddChampion } from "./add-champion";
import type { PoolChampionStats, PoolStats } from "./pool-stats";
import { POOL_ROW_CONTROLS, SortablePool } from "@/components/champions/sortable-pool";
import { RoleIcon } from "@/components/role-icon";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/menu";
import { SaveStatusIndicator } from "@/components/ui/save-status";
import { InfoTip } from "@/components/ui/info-tip";
import { PhoneFoldToggle, usePhoneFold } from "@/components/ui/phone-fold";
import { PHONE_HIDDEN } from "@/components/ui/phone-fold-classes";
import { cn } from "@/lib/cn";
import { segmentClass, segmentedGroupClass } from "@/components/ui/segmented";
import { WIN_RATE_MIN_GAMES, WIN_RATE_TONE_CLASS, winRateTone } from "@/domain/stats/win-rate";
import { moveRolePatch, roleOrder, useProfileAutosave, type ProfileState } from "./use-profile-autosave";
import { formatCompactCount } from "@/lib/format";
import { screenHeight } from "@/lib/screen";
import { fitLimit } from "@/components/ui/fit-rows";
import { useWorkspaceSection, wsTierClass } from "@/components/ui/workspace";
import { PagedFooter, usePagedRows, type RowProps } from "@/components/ui/paged-list";
import { DetailModal } from "@/components/ui/detail-modal";

/** Role choice as a row of icon chips; the current choice is highlighted, changes save at once. */
export function RolePicker({
  value,
  onChange,
  allowNone = false,
  exclude,
  label,
  disabled,
}: {
  value: Role | null;
  onChange: (r: Role | null) => void;
  allowNone?: boolean;
  exclude?: Role | null | readonly Role[];
  label: string;
  disabled?: boolean;
}) {
  const excluded = (r: Role) =>
    Array.isArray(exclude) ? exclude.includes(r) : exclude === r;
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={segmentedGroupClass("flex-wrap overflow-visible")}
    >
      {allowNone ? (
        <button
          type="button"
          role="radio"
          aria-checked={value === null}
          disabled={disabled}
          onClick={() => onChange(null)}
          className={segmentClass(value === null, { size: "md", disabled })}
        >
          None
        </button>
      ) : null}
      {ROLES.map((r) => (
        <button
          key={r}
          type="button"
          role="radio"
          aria-checked={value === r}
          disabled={disabled || excluded(r)}
          onClick={() => onChange(r)}
          className={segmentClass(value === r, { size: "md", disabled: disabled || excluded(r), className: "gap-2" })}
        >
          <RoleIcon
            role={r}
            className={cn("h-4 w-4", value === r ? "text-accent" : "")}
          />{" "}
          {ROLE_LABELS[r]}
        </button>
      ))}
    </div>
  );
}

/**
 * A champion pool edited in place: the ordered pool (drag to reorder, × to remove) ending in an
 * "Add" tile that opens a compact search right below it (the role's champions first; type to find
 * any). Clicking a champion adds or removes it; every change autosaves through the parent, so
 * there is no Save button and nothing else on the page moves. Pools have no size limit. Whatever
 * follows the pool (that role's statistics) is passed as children.
 */
/** How many of the primary pool's champions a touch phone shows before its Show all (the player's top choices). */
export const PRIMARY_POOL_PHONE_TOP = 3;
/**
 * How many of the primary pool's champions show on tablets and desktops before its Show all (23 Nov
 * 2026): a pool of 26 made the Overview three screens tall and left the cards beside it far short of
 * it. A pool of up to six shows whole; a longer one its first five and "Show all N" in the sixth row's
 * place (Release 16, the owner's request of 23 Nov 2026: whatever its size, the pool never takes the
 * Overview past one screen at 1440 × 900 and 1920 × 1080; a pool of seven or eight shown whole, as
 * from Release 13, ran 40–80px past it). So the pools are never taller than six rows, and a Show all
 * hides at least two.
 */
export const PRIMARY_POOL_TOP = 5;
/**
 * The longest primary pool shown whole on tablets and desktops (PRIMARY_POOL_TOP), except in the
 * Overview's 2×2 where its six rows would end within the guard band of the window's bottom (Release
 * 19, the owner's decision O1 of 26 Nov 2026: at 1920 × 950 six rows left the page 4px): there it
 * shows five and "Show all 6", as a longer pool does (usePoolFit).
 */
export const PRIMARY_POOL_FOLD_OVER = 6;

export function PoolSection({
  title,
  eyebrow,
  eyebrowClassName,
  role,
  ids,
  champions,
  championsById,
  onChange,
  editable,
  controls,
  testId,
  actions,
  roleControl,
  stats,
  onInspect,
  inspectHref,
  collapsible,
  phoneTop,
  top,
  foldOver,
  fitFold,
  page,
  tierClass,
  bare = false,
  children,
}: {
  /** No heading line (the workspace's pools name the open role in their choice of roles): the column names and the rows. */
  bare?: boolean;
  /**
   * In the one-screen workspace (docs/RESPONSIVE.md, "Profile Overview"), the open pool's page:
   * the champions drawn (usePagedRows' `shown`), the first one's place less one, the rows' attributes,
   * and the list's element, description and keys. No fold then: every champion is on a page.
   */
  page?: { ids: string[]; offset: number; itemProps: (id: string) => RowProps; listRef: React.RefObject<HTMLElement | null>; listProps: { "aria-describedby"?: string }; onKeyDown: (e: React.KeyboardEvent) => void };
  /** The first paint's rows in the workspace, by the window's height (wsTierClass): before the page measures. */
  tierClass?: (index: number) => string | undefined;
  /**
   * On a touch phone, only the first this many champions show until the pool's Show all (a Fold,
   * phone-fold.tsx: the profile's primary pool, 20 Nov 2026). Never while editing, and only with
   * statistics (the profile's rows). Tablets and desktop show the whole pool, up to `top`.
   */
  phoneTop?: number;
  /**
   * At every width, only the first this many champions show until the pool's Show all, drawn at the
   * list's end where the rows stop (the same Fold and state as the phone's). Never while editing, and
   * only with statistics.
   */
  top?: number;
  /** Fold only a pool longer than this (at least `top`), so a Show all never hides one or two rows. */
  foldOver?: number;
  /**
   * In the profile Overview's 2×2 only (the rail beside the pools' column), fold a pool of `foldOver`
   * or fewer past `top` as well where it would end within the guard band of the window's bottom, and
   * only where that brings the column above it (else the page scrolls anyway, and the pool shows
   * whole): usePoolFit. Measured once the page is interactive; the server draws the pool whole.
   */
  fitFold?: boolean;
  /**
   * Shown as a one-line summary (the role, its champions as small portraits) until opened: off
   * roles on the profile, so the page leads with the primary pool. Opening shows the full,
   * editable pool; the portraits still open the champion window while it is closed.
   */
  collapsible?: { open: boolean; onToggle: () => void };
  /** Opens a champion of this pool in the profile's champion window. */
  onInspect?: (championId: string) => void;
  /** That window's address for a champion (the card is then a link). */
  inspectHref?: (championId: string) => string;
  title: string;
  /** A small label above the role (the profile's "Primary role"). */
  eyebrow?: string;
  /** The eyebrow's own look (an off role's: quieter, and on tablets and desktops only, where no "Off roles" heading stands over it). */
  eyebrowClassName?: string;
  role: Role;
  ids: string[];
  champions: PickerChampion[];
  championsById: Map<string, PickerChampion>;
  onChange: (ids: string[]) => void;
  editable: boolean;
  /** The cards' grip and ×: shown on hover and focus (always on touch screens), or always (an explicit edit mode). */
  controls?: "hover" | "always";
  testId: string;
  actions?: React.ReactNode;
  /** Replaces the role icon in the heading (e.g. a menu to change the role). */
  roleControl?: React.ReactNode;
  /** Each champion's statistics in this role (omitted: names only). */
  stats?: Record<string, PoolChampionStats>;
  children?: React.ReactNode;
}) {
  const selected = React.useMemo(() => new Set(ids), [ids]);
  const bodyId = React.useId();
  const closed = !!collapsible && !collapsible.open;
  const fold = usePhoneFold(`pool-${testId}`);
  const sectionRef = React.useRef<HTMLElement>(null);
  const display = top !== undefined && !!stats && !editable && !closed && !page;
  // A pool of up to `foldOver` in the Overview's 2×2: folded past `top` only where its rows would end too near the window's bottom.
  const fitted = usePoolFit(sectionRef, display && !!fitFold && ids.length > top! && ids.length <= Math.max(top!, foldOver ?? top!), ids.length);
  // A long pool folds at every width past `top` (its Show all on its heading's line, for phones too);
  // else a pool longer than `phoneTop` folds on phones only (its Show all by the heading).
  const foldsWide = display && (ids.length > Math.max(top!, foldOver ?? top!) || fitted);
  const folds = !foldsWide && phoneTop !== undefined && !!stats && !editable && !closed && ids.length > phoneTop;
  const grouped = folds || foldsWide;
  const addChampion = (compact: boolean) => <AddChampion role={role} champions={champions} exclude={selected} onAdd={(id) => onChange([...ids, id])} testId={testId} compact={compact} />;
  return (
    <section ref={sectionRef} className={cn("@container/pool space-y-2", closed && "space-y-0", grouped && fold.groupProps.className)} data-testid={testId} data-open={collapsible ? collapsible.open : undefined} data-fold={grouped ? fold.groupProps["data-fold"] : undefined} data-fit-fold={fitted ? "folded" : undefined}>
      {bare ? null : (
      <div className="flex min-h-6 flex-wrap items-center gap-x-3 gap-y-2">
        {/* One line: the role (its menu while editing), how many champions, and what the role is to the player. */}
        <h3 className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-sm font-semibold">
          {roleControl ?? <RoleIcon role={role} className="h-4 w-4 text-accent" />}
          {title ? <span>{title}</span> : null}
          <span className="whitespace-nowrap font-normal text-fg-subtle" data-testid={`${testId}-count`}>
            {ids.length} champion{ids.length === 1 ? "" : "s"}
          </span>
          {/* What the role is to the player, in sentence case as every label (Release 19: it was the page's last pill in capitals). */}
          {eyebrow ? <span className={cn("whitespace-nowrap rounded-full border px-2 py-px text-2xs font-semibold", eyebrowClassName ?? "border-accent-2/40 bg-accent-2/10 text-accent-2")}>{eyebrow}</span> : null}
        </h3>
        {foldsWide ? (
          // The rest of a long pool, on the heading's line (Release 19): at the list's end it took a row of its own, as tall as the
          // row it hid, so a folded pool was no shorter. On a narrow list (a phone) at the line's end, as the phone's own Fold.
          <PoolFoldToggle open={fold.open} onToggle={fold.toggle} controls={bodyId} label={`${ROLE_LABELS[role]} champions`} count={ids.length} testId={`${testId}-fold`} />
        ) : null}
        {closed && ids.length ? <PoolPreview ids={ids} championsById={championsById} onInspect={onInspect} inspectHref={inspectHref} testId={`${testId}-preview`} /> : null}
        {actions || (editable && stats && !closed) || collapsible || folds ? (
          <div className="ml-auto flex items-center gap-1">
            {editable && stats && !closed ? addChampion(true) : null}
            {folds ? <PhoneFoldToggle open={fold.open} onToggle={fold.toggle} controls={bodyId} label={`${ROLE_LABELS[role]} champions`} showText={`All ${ids.length}`} hideText={`Top ${phoneTop}`} testId={`${testId}-fold`} /> : null}
            {actions}
            {collapsible ? (
              <Button size="sm" variant="ghost" onClick={collapsible.onToggle} aria-expanded={collapsible.open} aria-controls={bodyId} data-testid={`${testId}-expand`}>
                {collapsible.open ? "Hide" : "Show"}
                <ChevronDown className={cn("h-4 w-4 transition-transform duration-150 motion-reduce:transition-none", collapsible.open && "rotate-180")} aria-hidden />
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      )}
      <div id={bodyId} hidden={closed} className={cn("@container space-y-2", bare && "ws:space-y-1")} ref={page?.listRef as React.Ref<HTMLDivElement> | undefined} onKeyDown={page?.onKeyDown} {...page?.listProps}>
      {ids.length === 0 && (!editable || stats) ? (
        <p className="rounded-panel border border-dashed border-border px-3 py-4 text-sm text-fg-subtle">{editable ? "No champions in this role yet. Add the ones you play here." : "No champions yet."}</p>
      ) : (
        <>
        {stats ? <PoolColumns role={role} editable={editable} testId={testId} besideHeading={!editable && !collapsible && !bare} toggle={foldsWide} /> : null}
        <SortablePool
          ids={page?.ids ?? ids}
          offset={page?.offset}
          itemProps={page?.itemProps}
          itemClassName={page ? undefined : tierClass}
          championsById={championsById}
          editable={editable}
          onChange={onChange}
          onRemove={(id) => onChange(ids.filter((x) => x !== id))}
          controls={controls}
          testId={`${testId}-list`}
          variant={stats ? "rows" : "cards"}
          phoneFoldFrom={grouped ? phoneTop : undefined}
          foldFrom={foldsWide ? top : undefined}
          renderStats={stats ? (id) => <PoolRowStats s={stats[id]} role={role} editing={editable} /> : undefined}
          onInspect={onInspect}
          inspectHref={inspectHref}
          // With statistics (the profile), adding is a small button by the heading, so the collection
          // never ends in a card-sized blank; the setup form keeps the cell at the end of the list.
          addSlot={editable && !stats ? addChampion(false) : undefined}
        />
        </>
      )}
      {children}
      </div>
    </section>
  );
}

/**
 * A closed pool in one line: its champions as small portraits in order (the first ones; the
 * rest as a count). Each portrait opens that champion's window, like its card would.
 */
function PoolPreview({ ids, championsById, onInspect, inspectHref, testId }: { ids: string[]; championsById: Map<string, PickerChampion>; onInspect?: (id: string) => void; inspectHref?: (id: string) => string; testId: string }) {
  const shown = ids.slice(0, 8);
  return (
    <ol className="order-last flex min-w-0 basis-full flex-wrap items-center gap-1.5 sm:order-none sm:basis-auto sm:flex-1" aria-label="Champions in this role, in order" data-testid={testId}>
      {shown.map((id) => {
        const c = championsById.get(id) ?? { id, name: id, portraitUrl: "" };
        // 28px with a mouse (a folded off role's line is no taller than its Show), 36px on a touch screen.
        const portrait = <ChampionPortrait champion={c} size="sm" className="size-7! rounded-md pointer-coarse:size-9!" />;
        return (
          <li key={id} data-champion={id}>
            {onInspect && inspectHref ? (
              <a
                href={inspectHref(id)}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  onInspect(id);
                }}
                className="block rounded-md transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:hover:translate-y-0"
                title={c.name}
                data-testid="pool-preview-inspect"
              >
                {/* Named by the portrait itself ("Rumble"), so its lettered stand-in never contradicts
                    a label set over it (WCAG 2.5.3, label in name). */}
                {portrait}
                <span className="sr-only">: open its statistics</span>
              </a>
            ) : (
              <span title={c.name}>{portrait}</span>
            )}
          </li>
        );
      })}
      {ids.length > shown.length ? <li className="text-xs text-fg-subtle">+{ids.length - shown.length}</li> : null}
    </ol>
  );
}

/**
 * The figures' columns of a pool's rows, shared with the column names so the two always line up:
 * three in a narrow list, four from 32rem. A fixed width per list width, never shrinking (figures
 * shrunk to a few pixels read as one wrong number): 7.5rem on a phone's list (under 24rem: the
 * champion's name keeps its 4rem beside them from 320px), 10.5rem from 24rem, 17rem from 32rem.
 * Three equal columns there (2.5rem each: "Perfect" at text-2xs is 38.9px, and a 2.375rem KDA
 * column cut it). Where a row cannot hold them beside the name (larger text) they wrap under it,
 * at its end. Where the list is narrower than 8.5rem (larger text only: a 320px phone's list is
 * 16.4rem at 100%, 7.9rem at 175% and 6.4rem at 200%), a row cannot hold the columns at all (7.5rem
 * and its 0.875rem of padding; the KDA column was cut there): the figures take the row's width and
 * name themselves in words ("Games: 14", "Win rate: 29%", "KDA: 2.74"), wrapping, and the column
 * names step aside (PoolColumns).
 */
const STATS_COLUMNS =
  "ml-auto grid w-[7.5rem] shrink-0 grid-cols-3 @sm:w-[10.5rem] @lg:w-[17rem] @lg:grid-cols-4 @max-[8.5rem]:ml-0 @max-[8.5rem]:flex @max-[8.5rem]:w-full @max-[8.5rem]:flex-wrap @max-[8.5rem]:gap-x-3 @max-[8.5rem]:gap-y-0.5";
/** While editing, a phone's list keeps its room for the grip and ×: the figures come back on Done. */
const STATS_HIDDEN_WHILE_EDITING = "@max-sm:hidden";

/**
 * The column names over a pool's rows, once (the rows carry each name for screen readers): the
 * champion, then games, win rate, KDA and CS/min (vision for Support, judged on vision rather than
 * farm). While editing it leaves the room the rows' grip and × take. Each name on one line, in
 * sentence case at every width (label-text; 25 Nov 2026: uppercase from 24rem until then, and
 * uppercase "GAMES" (46.5px) and "WIN %" (43px) fit no 2.5rem column, "Games" is 37px and "Win %"
 * 34.7px). Where the names do not fit beside "Champion" (larger text) they wrap under it, at its
 * end, over the figures, which wrap the same way ("Champion" was cut short from 125% on a 320px
 * phone, and from 175% the names ran past the list); under 8.5rem, where the rows name their
 * figures in words (STATS_COLUMNS), they step aside.
 */
function PoolColumns({ role, editable, testId, besideHeading = false, toggle = false }: { role: Role; editable: boolean; testId: string; /** On the pool's heading line from a 38rem list (BESIDE_HEADING). */ besideHeading?: boolean; /** The heading's line carries the pool's Show all: beside it from a 42rem list only. */ toggle?: boolean }) {
  return (
    // A row's frame (its 1px transparent border too), so the columns sit over the row's figures.
    <div aria-hidden className={cn("label-text flex flex-wrap items-center gap-x-1.5 gap-y-0.5 whitespace-nowrap border-x border-transparent pb-0.5 pl-2 pr-1.5 @2xs:gap-x-2 @sm:gap-x-2.5 @lg:gap-x-3 @lg:pl-2.5 @max-[8.5rem]:hidden", besideHeading && (toggle ? BESIDE_HEADING_WITH_TOGGLE : BESIDE_HEADING))} data-testid={`${testId}-columns`}>
      <span className="w-3 shrink-0 @sm:w-4" />
      <span className={cn("flex-1", besideHeading && (toggle ? "@min-[42rem]:invisible" : "@min-[38rem]:invisible"))}>Champion</span>
      <span className={cn(STATS_COLUMNS, "text-center", editable && STATS_HIDDEN_WHILE_EDITING)}>
        <span>Games</span>
        <span>
          <span className="@lg:hidden">Win %</span>
          <span className="hidden @lg:inline">Win rate</span>
        </span>
        <span>KDA</span>
        <span className="hidden @lg:block">{role === "SUPPORT" ? "Vision" : "CS/min"}</span>
      </span>
      {editable ? <span className={cn("shrink-0", POOL_ROW_CONTROLS)} /> : null}
    </div>
  );
}

/**
 * A display pool's column names on its heading's line, from a 38rem list (Release 16: a line of their
 * own cost the one-screen Overview 28px): drawn up over the heading's 24px line and the 8px under it,
 * at the line's right end, over the figures as ever; "Champion" keeps its room but is not drawn (the
 * heading names the pool). From 38rem the heading ("Support 12 champions Primary role", about 18rem)
 * and the four columns (17rem) fit the line side by side; with large text the list is narrower in rem
 * and the names keep a line of their own. Never while editing or on an off role, whose heading's line
 * holds its buttons at that end.
 */
const BESIDE_HEADING = "pointer-events-none @min-[38rem]:-mt-8 @min-[38rem]:h-6 @min-[38rem]:pb-0";
/**
 * The same with the pool's Show all on the heading's line (Release 19): the heading, the Show all and
 * the columns need about 41rem side by side ("12 champions", "Primary role", "Show all 12" and the four
 * columns, with CI's slightly wider text), so from 42rem; on a narrower list (the 2×2 at 1440 with the
 * sidebar open, 39rem) the names keep a line of their own over the rows.
 */
const BESIDE_HEADING_WITH_TOGGLE = "pointer-events-none @min-[42rem]:-mt-8 @min-[42rem]:h-6 @min-[42rem]:pb-0";

/**
 * The primary pool's Show all and Show fewer on its heading's line (the same Fold, and state, as the
 * phone's: its open state kept on the history entry). A line's height (24px) with a mouse, so the
 * heading's line is no taller and the column names beside it stay level; a 44px target on a touch
 * screen (touch-target). After the heading where the column names stand beside it (from 38rem), at the
 * line's end on a narrower list (a phone), as the phone's own Fold.
 */
function PoolFoldToggle({ open, onToggle, controls, label, count, testId }: { open: boolean; onToggle: () => void; controls: string; label: string; count: number; testId: string }) {
  const words = open ? "Show fewer" : `Show all ${count}`;
  return (
    <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={controls} aria-label={`${words} ${label}`} className="touch-target inline-flex min-h-6 shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md text-xs font-medium text-fg-muted transition-colors duration-150 hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent @max-[38rem]/pool:ml-auto" data-testid={testId}>
      {words}
      <ChevronDown className={cn("h-3.5 w-3.5 transition-transform duration-150 motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
    </button>
  );
}

/**
 * Whether the profile Overview's 2×2 should fold a primary pool of six (or fewer, past `top`): only
 * where the pools' column sits beside the rail (the 2×2), only where its rows, drawn whole, end within
 * the guard band (FIT_GUARD_REM) of the window's bottom less the page's padding, and only where folding
 * brings the column above that line (where it does not, the page scrolls anyway and the pool shows
 * whole). Decided for each window size (and root size): drawn whole first, then folded and measured
 * again; the fonts' loading and a change of the page's width decide again. Changes of the page's
 * height alone (an off role opened) do not, so nothing above it changes under the reader.
 */
function usePoolFit(ref: React.RefObject<HTMLElement | null>, active: boolean, key: unknown): boolean {
  const [state, setState] = React.useState<{ at: string; fold: boolean; settled: boolean } | null>(null);
  const live = React.useRef(state);
  React.useLayoutEffect(() => {
    live.current = state;
  });
  React.useEffect(() => {
    if (!active && live.current) setState(null);
  }, [active]);
  const measure = React.useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const at = `${window.innerWidth}x${window.innerHeight}@${getComputedStyle(document.documentElement).fontSize}|${String(key)}`;
    const s = live.current;
    const column = el.closest<HTMLElement>("[data-testid=overview-pools]");
    const rail = el.closest("[data-testid=overview-dashboard]")?.querySelector<HTMLElement>("[data-testid=overview-ranked]");
    const c = column?.getBoundingClientRect();
    // The 2×2 only: the rail to the right of the pools' column (elsewhere Ranked progress sits above them, or beside the season's card).
    if (!c || !rail || rail.getBoundingClientRect().left < c.right - 1) {
      if (!s || s.fold || s.at !== at) setState({ at, fold: false, settled: true });
      return;
    }
    const bottom = c.bottom + window.scrollY;
    const limit = fitLimit();
    if (!s || s.at !== at) {
      // A new size: decided from the pool drawn whole (unfolded first where it was folded).
      if (s?.fold) setState({ at: "", fold: false, settled: false });
      else setState({ at, fold: bottom > limit, settled: !(bottom > limit) });
      return;
    }
    // Folded for this size: kept only where the column now ends above the line.
    if (s.fold && !s.settled) setState({ at, fold: bottom <= limit, settled: true });
  }, [ref, key]);
  // After every decision, in the same frame: a new one is checked against the layout it drew (two steps at most, then settled).
  React.useLayoutEffect(() => {
    if (active) measure();
  }, [active, state, measure]);
  // What asks for a new decision, subscribed once: a resize, the fonts' loading, the page's width changing (a resize's root size
  // and column widths can settle a frame after its event: fit-rows.tsx, useFit). The page's height alone (an off role opened) never.
  React.useLayoutEffect(() => {
    if (!active) return;
    let gone = false;
    const again = () => {
      if (!gone) setState((s) => (s ? { ...s, at: "" } : s));
    };
    window.addEventListener("resize", measure);
    void document.fonts?.ready.then(again);
    const frame = typeof ResizeObserver === "function" ? document.getElementById("content") : null;
    let width = frame?.clientWidth ?? 0;
    const observer = frame
      ? new ResizeObserver(() => {
          if (frame.clientWidth === width) return;
          width = frame.clientWidth;
          again();
        })
      : null;
    if (frame) observer?.observe(frame);
    return () => {
      gone = true;
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [active, measure]);
  return active && !!state?.fold;
}

/**
 * A champion's season in this role, at its row's end under the column names: games, win rate
 * (coloured only on enough games), KDA, and CS/min or vision. A champion without games this season
 * says so in words across the columns, with its mastery when there is some.
 */
function PoolRowStats({ s, role, editing }: { s: PoolChampionStats | undefined; role: Role; editing: boolean }) {
  const hidden = editing && STATS_HIDDEN_WHILE_EDITING;
  if (!s?.games)
    return (
      <span className={cn(STATS_COLUMNS, "items-center", hidden)} data-testid="pool-card-stats">
        {/* Wraps rather than ends cut short ("No games this season · 104K mas…" on every phone). */}
        <span className="col-span-3 text-center text-xs leading-tight text-fg-subtle @lg:col-span-4 @max-[8.5rem]:text-left">
          No games<span className="hidden @lg:inline"> this season</span>
          {s?.mastery ? ` · ${formatCompactCount(s.mastery)} mastery` : ""}
        </span>
      </span>
    );
  const cell = (label: string, value: React.ReactNode, extra?: { tone?: string; note?: string; testId?: string; className?: string }) => (
    <span className={cn("min-w-0 truncate text-center text-xs font-semibold tabular-nums @sm:text-sm @max-[8.5rem]:overflow-visible @max-[8.5rem]:whitespace-normal @max-[8.5rem]:text-left", extra?.tone ?? "text-fg", extra?.className)} data-testid={extra?.testId}>
      {/* Read out always; shown where the column names step aside (under 8.5rem, STATS_COLUMNS). */}
      <span className="sr-only @max-[8.5rem]:not-sr-only @max-[8.5rem]:font-normal @max-[8.5rem]:text-fg-muted">{label}: </span>
      {value}
      {extra?.note ? <span className="sr-only"> ({extra.note})</span> : null}
    </span>
  );
  return (
    <span className={cn(STATS_COLUMNS, hidden)} data-testid="pool-card-stats">
      {cell(s.games === 1 ? "Game" : "Games", s.games)}
      {cell("Win rate", s.winRate === null ? "—" : `${Math.round(s.winRate * 100)}%`, { tone: WIN_RATE_TONE_CLASS[winRateTone(s.winRate, s.games, WIN_RATE_MIN_GAMES.champion)] })}
      {/* "Perfect" a size smaller in a phone's narrower column, so it stays whole. */}
      {cell("KDA", s.perfectKda ? "Perfect" : s.kdaRatio === null ? "—" : s.kdaRatio.toFixed(2), s.perfectKda ? { className: "@max-sm:text-2xs" } : undefined)}
      {role === "SUPPORT"
        ? cell("Vision", s.visionPerGame === null ? "—" : s.visionPerGame.toFixed(1), { note: s.visionPerGame === null ? "not available for these games" : "average per game", testId: "pool-card-vision", className: "hidden @lg:block" })
        : cell("CS/min", s.csPerMinute === null ? "—" : s.csPerMinute.toFixed(1), { note: s.csPerMinute === null ? "not available for these games" : undefined, className: "hidden @lg:block" })}
    </span>
  );
}

/** The role of a pool, as a compact menu: switch it to a role not yet used, move or remove it. */
function RoleMenu({
  role,
  used,
  onChange,
  onRemove,
  onMove,
}: {
  role: Role;
  used: Role[];
  onChange: (r: Role) => void;
  onRemove?: () => void;
  onMove?: { up?: () => void; down?: () => void };
}) {
  const free = ROLES.filter((r) => !used.includes(r));
  return (
    <Menu
      label={`${ROLE_LABELS[role]} role`}
      align="start"
      className="w-56"
      trigger={(p) => (
        <button
          {...p}
          type="button"
          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border bg-bg-elevated px-2.5 text-sm font-semibold text-fg transition-colors hover:border-border-strong"
          aria-label={`Change the ${ROLE_LABELS[role]} role`}
          title="Change role"
        >
          <RoleIcon role={role} className="h-4 w-4 text-accent" />
          {ROLE_LABELS[role]}
          <ChevronDown className="h-3.5 w-3.5 text-fg-subtle" aria-hidden />
        </button>
      )}
    >
      {free.length ? <MenuLabel>Switch this pool to</MenuLabel> : null}
      {free.map((r) => (
        <MenuItem
          key={r}
          onSelect={() => onChange(r)}
          icon={<RoleIcon role={r} className="h-4 w-4" />}
        >
          {ROLE_LABELS[r]}
        </MenuItem>
      ))}
      {onMove?.up || onMove?.down ? <MenuSeparator /> : null}
      {onMove?.up ? (
        <MenuItem onSelect={onMove.up} icon={<ArrowUp className="h-4 w-4" />}>
          Move up
        </MenuItem>
      ) : null}
      {onMove?.down ? (
        <MenuItem onSelect={onMove.down} icon={<ArrowDown className="h-4 w-4" />}>
          Move down
        </MenuItem>
      ) : null}
      {onRemove ? (
        <>
          <MenuSeparator />
          <MenuItem
            tone="danger"
            onSelect={onRemove}
            icon={<Trash2 className="h-4 w-4" />}
          >
            Remove this role
          </MenuItem>
        </>
      ) : null}
    </Menu>
  );
}

/** Adds an optional role: a button that opens the role choice in place. */
function AddRole({
  label,
  used,
  onAdd,
  testId,
  hint,
}: {
  label: string;
  used: Role[];
  onAdd: (r: Role) => void;
  testId: string;
  hint: string;
}) {
  const [open, setOpen] = React.useState(false);
  if (!open)
    return (
      <Button
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        data-testid={testId}
      >
        <Plus className="h-4 w-4" /> {label}
      </Button>
    );
  return (
    <div
      className="rise-in space-y-2 rounded-panel border border-dashed border-border p-3"
      data-testid={`${testId}-picker`}
    >
      <div className="text-xs font-medium text-fg-muted">{hint}</div>
      <div className="flex flex-wrap items-center gap-1.5">
        <RolePicker
          label={label}
          value={null}
          exclude={used}
          onChange={(r) => {
            if (!r) return;
            onAdd(r);
            setOpen(false);
          }}
        />
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

const EDITING_HELP = "Drag champions or roles to reorder them; the top role is your main role. Changes save automatically.";

/** The workspace's paged pool: its rows' key, its words, and its first paint's rows by the window's height (wsTierClass, before it measures). */
const NO_IDS: readonly string[] = [];
const championKey = (id: string) => id;
const CHAMPION_WORDS = { one: "champion", many: "champions" };
const POOL_TIERS = { gate: 2, mid: 5, tall: 7 };
const poolTier = (index: number) => wsTierClass(index, POOL_TIERS);

/**
 * Roles and champion pools on a profile: the Primary Role's pool as cards, then the Off Roles as
 * one-line summaries (the role, its champions as small portraits) that open in place. The section
 * reads as a display until Edit (the player, or an administrator): then every editing control
 * appears at once (champion grips and ×, Add champion, each role's menu and grip, Add off role)
 * and Done puts them away. The primary role is required; off roles are optional, each with its
 * own ordered pool, and the same champion may sit in several. Every change autosaves; viewers
 * without the right see the same layout without Edit.
 */
export function ProfileEditor({
  playerId,
  initial,
  version,
  champions,
  editable,
  stats,
  heading,
  intro,
  onInspect,
  inspectHref,
  cap,
}: {
  /** A browser test's cap on the workspace's rows a page (server/demo/test-hooks.ts, rowsPerPageCap). */
  cap?: number | null;
  /** Opens a pool champion (in that role) in the profile's champion window. */
  onInspect?: (championId: string, role: Role) => void;
  /** That window's address for a pool champion in a role. */
  inspectHref?: (championId: string, role: Role) => string;
  playerId: string;
  initial: ProfileState;
  version: string;
  champions: PickerChampion[];
  editable: boolean;
  /** Each role's champion statistics, shown on the pool cards. */
  stats?: PoolStats;
  /** The section's heading, on one line with Edit. */
  heading?: React.ReactNode;
  /** What the section shows, under the heading. */
  intro?: React.ReactNode;
}) {
  const router = useRouter();
  const { state, status, error, update, retry } = useProfileAutosave(
    playerId,
    initial,
    version,
    { onSaved: () => router.refresh() },
  );
  const championsById = React.useMemo(
    () => new Map(champions.map((c) => [c.id, c])),
    [champions],
  );
  const [editing, setEditing] = React.useState(false);
  const live = editable && editing;
  const used = [
    state.primaryRole,
    ...(state.secondaryRole ? [state.secondaryRole] : []),
    ...state.additionalRoles.map((a) => a.role),
  ];
  const free = ROLES.filter((r) => !used.includes(r));
  const extras = state.additionalRoles;
  const setExtras = (next: ProfileState["additionalRoles"]) =>
    update({ additionalRoles: next });
  // Removing the secondary role moves the next role (and its pool) up, so the order stays gap-free.
  const removeSecondary = () => {
    const [next, ...rest] = extras;
    update(
      next
        ? {
            secondaryRole: next.role,
            secondaryPool: next.pool,
            additionalRoles: rest,
          }
        : { secondaryRole: null, secondaryPool: [] },
    );
  };
  const removeButton = (role: Role, onRemove: () => void) =>
    live ? (
      <Button
        size="sm"
        variant="ghost"
        aria-label={`Remove the ${ROLE_LABELS[role]} role`}
        title={`Remove the ${ROLE_LABELS[role]} role`}
        onClick={onRemove}
      >
        <Trash2 className="h-4 w-4" />
      </Button>
    ) : null;
  const roleControl = (
    role: Role,
    onChange: (r: Role) => void,
    extra?: { onRemove?: () => void; onMove?: { up?: () => void; down?: () => void } },
  ) =>
    live ? (
      <RoleMenu role={role} used={used} onChange={onChange} {...extra} />
    ) : (
      <ReadOnlyRole role={role} />
    );
  // Every role section in order of preference: the first is the Primary Role, the rest Off Roles.
  const sections = roleOrder(state);
  const moveRole = (from: number, to: number) => {
    const patch = moveRolePatch(state, from, to);
    if (patch) update(patch);
  };
  const onPool = (i: number) => (ids: string[]) => (i === 0 ? update({ primaryPool: ids }) : i === 1 ? update({ secondaryPool: ids }) : setExtras(extras.map((e, j) => (j === i - 2 ? { ...e, pool: ids } : e))));
  const onRole = (i: number) => (r: Role) => (i === 0 ? update({ primaryRole: r }) : i === 1 ? update({ secondaryRole: r }) : setExtras(extras.map((e, j) => (j === i - 2 ? { ...e, role: r } : e))));
  const onRemove = (i: number) => (i === 1 ? removeSecondary() : i > 1 ? setExtras(extras.filter((_, j) => j !== i - 2)) : undefined);
  const addOffRole = (r: Role) => (state.secondaryRole ? setExtras([...extras, { role: r, pool: [] }]) : update({ secondaryRole: r, secondaryPool: [] }));
  const drag = useRoleDrag(sections.length, moveRole, (i) => ROLE_LABELS[sections[i]!.role]);
  const offCount = sections.length - 1;
  // With statistics the off roles start as one-line summaries, so the section leads with the
  // primary pool; each opens in place. While editing they are all open.
  const [openRoles, setOpenRoles] = React.useState<ReadonlySet<Role>>(() => new Set());
  // On a touch phone the off roles are one Fold under their heading (20 Nov 2026, PLAN S8a's Profile
  // Overview heights): the page ends at the primary pool, and Show brings the off roles' rows back.
  // Only with statistics (the profile) and not while editing; tablets and desktop are unchanged.
  const offFold = usePhoneFold("off-roles");
  const offFolds = !!stats && !live && offCount > 0;
  const toggleRole = (r: Role) => setOpenRoles((was) => (was.has(r) ? new Set([...was].filter((x) => x !== r)) : new Set([...was, r])));

  // The one-screen workspace (docs/RESPONSIVE.md, "Profile Overview"): the pools are a card that reaches the window's foot.
  // One role's pool is open at a time (the primary one first), its champions in pages of the rows that fit above the card's
  // footer (usePagedRows); every other role is its one-line summary, whose Show opens it in the open one's place. Editing
  // opens in a window over the page (EDIT_WINDOW), so nothing grows the page. Outside the workspace: as ever.
  const marks = useWorkspaceSection();
  const workspace = !!marks?.workspace && !!stats;
  const paged = !!marks?.paged && !!stats;
  const [openRole, setOpenRole] = React.useState<Role | null>(null);
  const wsOpen = paged && !live ? (sections.find((x) => x.role === openRole) ?? sections[0]!) : null;
  const cardRef = React.useRef<HTMLDivElement>(null);
  const headRef = React.useRef<HTMLDivElement>(null);
  const offRolesRef = React.useRef<HTMLDivElement>(null);
  const list = usePagedRows({
    rows: wsOpen?.pool ?? NO_IDS,
    keyOf: championKey,
    words: CHAMPION_WORDS,
    testId: "pool",
    region: "pool",
    probeRem: 2.5,
    active: !!wsOpen,
    cardRef,
    data: wsOpen?.role ?? null,
    measureKey: [wsOpen?.role ?? null, sections.length],
    cap,
    // The "no off roles" line sits between the rows and the footer; the heading's line (the roles) above them may wrap.
    below: () => [offRolesRef.current],
    observe: () => [headRef.current],
  });

  const renderSection = (o: { role: Role; pool: string[] }, i: number) => (
    <PoolSection
      title=""
      eyebrow={i === 0 ? "Primary role" : stats && !live ? "Off role" : undefined}
      eyebrowClassName={i === 0 ? undefined : "hidden border-border bg-surface-2 text-fg-subtle md:inline short:hidden"}
      role={o.role}
      ids={o.pool}
      champions={champions}
      championsById={championsById}
      onChange={onPool(i)}
      editable={live}
      controls="always"
      testId={i === 0 ? "primary-pool" : i === 1 ? "secondary-pool" : `extra-pool-${o.role.toLowerCase()}`}
      stats={stats?.[o.role]}
      onInspect={onInspect ? (id) => onInspect(id, o.role) : undefined}
      inspectHref={inspectHref ? (id) => inspectHref(id, o.role) : undefined}
      roleControl={
        <span className="flex items-center gap-1">
          {live && sections.length > 1 ? <RoleGrip index={i} role={o.role} drag={drag} /> : null}
          {roleControl(o.role, onRole(i), {
            onRemove: i > 0 ? () => onRemove(i) : undefined,
            onMove: sections.length > 1 ? { up: i > 0 ? () => moveRole(i, i - 1) : undefined, down: i < sections.length - 1 ? () => moveRole(i, i + 1) : undefined } : undefined,
          })}
        </span>
      }
      actions={i > 0 ? removeButton(o.role, () => onRemove(i)) : undefined}
      collapsible={i > 0 && stats && !live ? { open: openRoles.has(o.role), onToggle: () => toggleRole(o.role) } : undefined}
      phoneTop={i === 0 ? PRIMARY_POOL_PHONE_TOP : undefined}
      top={i === 0 ? PRIMARY_POOL_TOP : undefined}
      foldOver={i === 0 ? PRIMARY_POOL_FOLD_OVER : undefined}
      fitFold={i === 0}
      tierClass={i === 0 && workspace && !paged && !live ? poolTier : undefined}
    />
  );

  const editButton = (testId: string | undefined) =>
    editable ? (
      <Button size="sm" variant={live ? "primary" : "outline"} className="col-start-2 row-start-1 shrink-0" onClick={() => setEditing((v) => !v)} aria-label={live ? "Done editing roles and champion pools" : "Edit roles and champion pools"} aria-haspopup={paged && !live ? "dialog" : undefined} data-testid={testId}>
        {live ? <Check className="h-4 w-4" aria-hidden /> : <Pencil className="h-4 w-4" aria-hidden />}
        {live ? "Done" : "Edit"}
      </Button>
    ) : null;
  // The heading and Edit; while editing, how editing works and the save state. In the workspace's editing window the
  // window names the section, so its body leaves the heading out.
  const header = (withHeading: boolean, button: React.ReactNode) =>
    heading || intro || editable ? (
        <div className="space-y-1">
          {/* The heading and Edit share a line on every width; what the figures count goes under both across the width (a phone,
              where beside Edit it took more lines), and from md follows the heading on its line where both fit (1920 wide: Release
              16, 20px of the one-screen Overview), else under the heading. */}
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1">
            <div className="contents md:col-start-1 md:row-start-1 md:flex md:min-w-0 md:flex-wrap md:items-baseline md:gap-x-3 md:gap-y-1 md:pt-1">
              <div className="col-start-1 row-start-1 min-w-0 self-center md:contents">{withHeading ? heading : null}</div>
              {intro ? <div className="col-span-2 row-start-2 min-w-0 md:contents">{intro}</div> : null}
            </div>
            {button}
          </div>
          {live || status !== "idle" ? (
            // While editing: that changes save by themselves, how editing works, and the save state
            // (which stays after Done until the last change is saved).
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-subtle">
              {live ? (
                <span className="inline-flex items-center gap-1">
                  Editing: changes save as you go
                  <InfoTip label="How editing works" text={EDITING_HELP} />
                </span>
              ) : null}
              <SaveStatusIndicator status={status} error={error} onRetry={() => void retry()} />
            </div>
          ) : null}
        </div>
      ) : null;
  const body = (
    <>
      <p className="sr-only" aria-live="assertive" data-testid="role-announce">
        {drag.announce}
      </p>
      <ol className="space-y-1.5" data-testid="role-sections" aria-label="Roles in order of preference">
        {sections.map((o, i) => (
          <React.Fragment key={o.role}>
            {drag.lineBefore(i) ? <li aria-hidden className="h-1 rounded-full bg-accent" data-testid="role-drop-line" /> : null}
            {i === 1 ? (
              <li aria-hidden={offFolds ? undefined : true} className={cn("flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border/70 pt-2.5", offFolds && "md:hidden short:flex")} data-testid="off-roles-heading">
                {/* The words wrap beside the phone's Show while they keep 6rem; with larger text Show goes under them. */}
                <p aria-hidden className="min-w-0 shrink grow basis-24 text-xs font-semibold text-fg-muted">
                  Off roles <span className="font-normal text-fg-subtle">· in order of preference</span>
                </p>
                {offFolds ? <PhoneFoldToggle open={offFold.open} onToggle={offFold.toggle} controls={sections.slice(1).map((x) => `role-section-${x.role.toLowerCase()}`).join(" ")} label={`the ${offCount === 1 ? "off role" : `${offCount} off roles`}`} testId="off-roles-fold" /> : null}
              </li>
            ) : null}
            {/* The primary pool is the section's body; each off role is a row of its own. */}
            <li ref={drag.ref(i)} id={i > 0 ? `role-section-${o.role.toLowerCase()}` : undefined} className={cn("relative", i > 0 && live && "rounded-panel border border-border/70 bg-surface-2/40 px-3 py-2", i === 1 && offFolds && "md:border-t md:border-border/70 md:pt-1.5 short:border-t-0 short:pt-0", i > 0 && offFolds && !offFold.open && PHONE_HIDDEN, drag.dragging === i && "z-20 rounded-card bg-bg-elevated/95 shadow-2xl ring-1 ring-accent/50")} style={drag.style(i)} data-testid="role-section" data-role={o.role} data-dragging={drag.dragging === i || undefined}>
              {renderSection(o, i)}
            </li>
          </React.Fragment>
        ))}
        {drag.lineBefore(sections.length) ? <li aria-hidden className="h-1 rounded-full bg-accent" data-testid="role-drop-line" /> : null}
      </ol>
      {offCount === 0 || live ? (
        <div ref={offRolesRef} className={cn("space-y-2", offCount === 0 && "border-t border-border/70 pt-2")} data-testid="off-roles">
          {offCount === 0 ? (
            // One line where it fits (Release 16: a caption and a line of their own ran the one-screen Overview 9px past 1920 × 950).
            <p className="text-xs text-fg-subtle">
              <span className="font-semibold text-fg-muted">Off roles</span>
              <span aria-hidden>&nbsp;·&nbsp;</span>
              <span className="sr-only">: </span>
              None yet: lineups offer this player for {ROLE_LABELS[state.primaryRole]} only.
            </p>
          ) : null}
          {live && free.length > 0 ? <AddRole label="Add off role" used={used} onAdd={addOffRole} testId="add-off-role" hint="Another role you are happy to play; lineups can place you there too." /> : null}
        </div>
      ) : null}
    </>
  );
  // The flow (outside the workspace), and the workspace's first paint, before the page knows it is one (the server's HTML and the
  // hydration render): the pools as ever, the card reaching the window's foot by the CSS, the primary pool's rows past the
  // window's tier hidden (POOL_TIERS) and the footer drawn by the CSS, so the first paint fits and only gains rows.
  if (!paged)
    return (
      <div ref={workspace ? cardRef : undefined} className={cn("space-y-1.5", workspace && "ws:flex ws:min-h-0 ws:flex-1 ws:flex-col")} data-testid="profile-editor" data-editing={live || undefined}>
        {header(true, editButton("pools-edit"))}
        {body}
        {workspace ? <PagedFooter footRef={list.footRef} pager={list.pagerProps} testId={list.footTestId} className="-mx-3 sm:-mx-4" /> : null}
      </div>
    );
  // The workspace: one line for the heading, the roles (a choice of one: the open pool) and Edit; the open pool's column
  // names and the page of its rows; the "no off roles" line; the footer with the range and the pages. Editing opens in a
  // window over the page, the card keeping its place.
  const offRolesNone =
    offCount === 0 ? (
      <div ref={offRolesRef} className="border-t border-border/70 pt-2" data-testid="off-roles">
        <p className="text-xs text-fg-subtle">
          <span className="font-semibold text-fg-muted">Off roles</span>
          <span aria-hidden>&nbsp;·&nbsp;</span>
          <span className="sr-only">: </span>
          None yet: lineups offer this player for {ROLE_LABELS[state.primaryRole]} only.
        </p>
      </div>
    ) : null;
  const openIndex = wsOpen ? sections.indexOf(wsOpen) : 0;
  return (
    <div ref={cardRef} className="space-y-1.5 ws:flex ws:min-h-0 ws:flex-1 ws:flex-col" data-testid="profile-editor" data-editing={live || undefined} {...list.regionProps}>
      <div ref={headRef} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <div className="min-w-0">{heading}</div>
        {sections.length > 1 || live ? (
          <div role="radiogroup" aria-label="Roles in order of preference: the pool shown" className={segmentedGroupClass("min-w-0 flex-1")} data-testid="pool-roles">
            {sections.map((o, i) => {
              const on = !live && wsOpen?.role === o.role;
              return (
                <button key={o.role} type="button" role="radio" aria-checked={on} disabled={live} onClick={() => setOpenRole(o.role)} className={segmentClass(on, { size: "md", disabled: live })} data-role={o.role} data-testid="pool-role">
                  <RoleIcon role={o.role} className={cn("h-4 w-4", on && "text-accent")} />
                  {ROLE_LABELS[o.role]}
                  <span className="text-xs font-normal tabular-nums text-fg-subtle">{o.pool.length}</span>
                  <span className="sr-only">{`${o.pool.length === 1 ? " champion" : " champions"}, ${i === 0 ? "primary role" : "off role"}`}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <span className="flex-1" />
        )}
        {editButton(live ? undefined : "pools-edit")}
      </div>
      {live || !wsOpen ? (
        <p className="text-sm text-fg-muted" data-testid="pools-editing-elsewhere">
          Editing in the window: changes save as you go.
        </p>
      ) : (
        <PoolSection
          title=""
          bare
          role={wsOpen.role}
          ids={wsOpen.pool}
          champions={champions}
          championsById={championsById}
          onChange={onPool(openIndex)}
          editable={false}
          testId={openIndex === 0 ? "primary-pool" : openIndex === 1 ? "secondary-pool" : `extra-pool-${wsOpen.role.toLowerCase()}`}
          stats={stats?.[wsOpen.role]}
          onInspect={onInspect ? (id) => onInspect(id, wsOpen.role) : undefined}
          inspectHref={inspectHref ? (id) => inspectHref(id, wsOpen.role) : undefined}
          page={{ ids: [...list.shown], offset: list.offset, itemProps: list.rowProps, listRef: list.listRef, listProps: list.listProps, onKeyDown: list.onListKeyDown }}
        />
      )}
      {live ? null : offRolesNone}
      {live ? null : <PagedFooter footRef={list.footRef} pager={list.pagerProps} testId={list.footTestId} className="-mx-3 sm:-mx-4" />}
      {live ? (
        // The editor in a window over the page (the whole screen less 1.5rem around it), its roles one under another as on a
        // phone; the save state and Done in its footer. It fits at the owner's eight sizes with the demo's pools; at the
        // workspace's floor (1366 × 657), or with a much longer pool, its body scrolls (docs/RESPONSIVE.md, "Profile Overview").
        <DetailModal
          open
          size="full"
          title="Roles & champion pools"
          onClose={() => setEditing(false)}
          testId="pools-edit-window"
          footer={
            <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
              <div className="mr-auto flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-subtle">
                <span className="inline-flex items-center gap-1">
                  Editing: changes save as you go
                  <InfoTip label="How editing works" text={EDITING_HELP} />
                </span>
                <SaveStatusIndicator status={status} error={error} onRetry={() => void retry()} />
              </div>
              {editButton("pools-edit")}
            </div>
          }
        >
          <div className="space-y-1.5">{body}</div>
        </DetailModal>
      ) : null}
    </div>
  );
}

type RoleDrag = ReturnType<typeof useRoleDrag>;

/**
 * Whole-role reordering. Pointer: hold a role's grip and drag; the section follows the pointer and
 * a line shows where it will land; releasing saves once (never while moving). Keyboard: focus the
 * grip, Space or Enter to pick up, arrow keys to move, Space or Enter to drop, Escape to cancel.
 * Sections never resize while dragging; champion grips inside a pool are separate.
 */
function useRoleDrag(count: number, onMove: (from: number, to: number) => void, nameOf: (i: number) => string) {
  const els = React.useRef<Array<HTMLElement | null>>([]);
  const [state, setState] = React.useState<{ from: number; to: number; dy: number; mode: "pointer" | "keys" } | null>(null);
  const [announce, setAnnounce] = React.useState("");
  const start = React.useRef<{ y: number; scroll: number; mids: number[] } | null>(null);
  const live = React.useRef(state);
  React.useEffect(() => {
    live.current = state;
  });
  const targetFor = (pageY: number, from: number) => (start.current?.mids ?? []).filter((m, j) => j !== from && m < pageY).length;

  const pointerDown = (i: number) => (e: React.PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    start.current = { y: e.clientY, scroll: window.scrollY, mids: els.current.map((el) => (el ? el.getBoundingClientRect().top + window.scrollY + el.offsetHeight / 2 : 0)) };
    setState({ from: i, to: i, dy: 0, mode: "pointer" });
    setAnnounce(`Moving the ${nameOf(i)} role.`);
  };
  const dragging = state?.mode === "pointer";
  React.useEffect(() => {
    if (!dragging) return;
    const move = (e: PointerEvent) => {
      const s = live.current;
      const st = start.current;
      if (!s || !st) return;
      e.preventDefault();
      const dy = e.clientY - st.y + (window.scrollY - st.scroll);
      setState({ ...s, dy, to: targetFor(e.clientY + window.scrollY, s.from) });
      if (e.clientY < 56) window.scrollBy(0, -12);
      else if (e.clientY > screenHeight() - 56) window.scrollBy(0, 12);
    };
    const up = () => {
      const s = live.current;
      setState(null);
      start.current = null;
      if (s && s.to !== s.from) {
        onMove(s.from, s.to);
        setAnnounce(`${nameOf(s.from)} moved to position ${s.to + 1}${s.to === 0 ? ": now your Primary Role" : ""}.`);
      }
    };
    const cancel = () => {
      setState(null);
      start.current = null;
    };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    document.body.style.userSelect = "none";
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      document.body.style.userSelect = "";
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging]);

  const keyDown = (i: number) => (e: React.KeyboardEvent) => {
    const s = state;
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      if (!s) {
        setState({ from: i, to: i, dy: 0, mode: "keys" });
        setAnnounce(`Picked up the ${nameOf(i)} role, position ${i + 1} of ${count}. Arrow keys to move, Space to drop, Escape to cancel.`);
      } else {
        setState(null);
        if (s.to !== s.from) onMove(s.from, s.to);
        setAnnounce(s.to !== s.from ? `${nameOf(s.from)} dropped at position ${s.to + 1}${s.to === 0 ? ": now your Primary Role" : ""}.` : "Order unchanged.");
      }
    } else if (s && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      const to = Math.max(0, Math.min(count - 1, s.to + (e.key === "ArrowUp" ? -1 : 1)));
      setState({ ...s, to });
      setAnnounce(`Position ${to + 1} of ${count}${to === 0 ? " (Primary Role)" : ""}.`);
    } else if (s && e.key === "Escape") {
      e.preventDefault();
      setState(null);
      setAnnounce("Role move cancelled.");
    }
  };

  return {
    announce,
    dragging: state?.mode === "pointer" ? state.from : null,
    picked: state?.from ?? null,
    ref: (i: number) => (el: HTMLElement | null) => {
      els.current[i] = el;
    },
    style: (i: number): React.CSSProperties | undefined => (state?.mode === "pointer" && state.from === i ? { transform: `translateY(${state.dy}px)` } : undefined),
    /** The drop line sits before section `slot` of the others (or at the end). */
    lineBefore: (slot: number) => {
      if (!state || state.to === state.from) return false;
      const target = state.to > state.from ? state.to + 1 : state.to;
      return slot === target;
    },
    pointerDown,
    keyDown,
  };
}

function RoleGrip({ index, role, drag }: { index: number; role: Role; drag: RoleDrag }) {
  return (
    <button
      type="button"
      onPointerDown={drag.pointerDown(index)}
      onKeyDown={drag.keyDown(index)}
      aria-label={`Move the ${ROLE_LABELS[role]} role (with its champions). Space to pick up, arrows to move.`}
      aria-pressed={drag.picked === index}
      title="Drag to change your role order"
      className={cn("grid h-9 w-7 shrink-0 cursor-grab touch-none place-items-center rounded-md text-fg-subtle hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent active:cursor-grabbing pointer-coarse:h-11 pointer-coarse:w-10", drag.picked === index && "bg-accent/15 text-accent")}
      data-testid="role-grip"
    >
      <GripVertical className="h-4 w-4" aria-hidden />
    </button>
  );
}

/** A role's name on a pool's heading line while not editing: the line's own 24px (36px, the role menu's height, until Release 16 cost the one-screen Overview 12px a pool; Edit opens the menu in its place). */
function ReadOnlyRole({ role }: { role: Role }) {
  return (
    <span className="inline-flex min-h-6 items-center gap-2 text-base font-semibold text-fg">
      <RoleIcon role={role} className="h-[1.125rem] w-[1.125rem] text-accent" />{" "}
      {ROLE_LABELS[role]}
    </span>
  );
}
