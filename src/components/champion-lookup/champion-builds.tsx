"use client";

import * as React from "react";
import { ChevronRight } from "lucide-react";
import type { BuildIcon } from "@/domain/build-icons";
import {
  GLOBAL_CATEGORIES,
  rankGroupFromParam,
  riftViewFor,
  shownGlobalRole,
  type AramShownView,
  type ArenaShownView,
  type AugmentValue,
  type GlobalBuildsView,
  type GlobalBuildsViews,
  type GlobalCategory,
  type GlobalOption,
  type GlobalPart,
  type ItemBuildParts,
  type RankGroup,
  type RiftShownView,
  type RunePageValue,
  type SkillOrderValue,
  type StartValue,
} from "@/domain/global-builds";
import {
  ARAM_ONLY,
  ARENA_NO_WIN_RATES,
  BUILDS_TITLE,
  CATEGORY_LABELS,
  CLOSE_TIP,
  CLOSE_WORDS,
  FIRST_POINTS_WORDS,
  GROUP_LABELS,
  RIFT_GROUPS,
  IN_ORDER_WORDS,
  LATER_ITEMS,
  MAYHEM_WORDS,
  MOST_COMMON,
  MOST_COMMON_TIP,
  NO_BOOTS,
  NOT_SPLIT_BY_RANK,
  NOT_SPLIT_TIP,
  NOT_SPLIT_WORDS,
  PART_LABELS,
  RANK_OPTIONS,
  rankChoiceLabel,
  rankTip,
  SHOW_ALL_RANKS,
  RUNE_PAGE_WORDS,
  SMALL_SAMPLE_TIP,
  SMALL_SAMPLE_WORDS,
  sourceLead,
  sourceTip,
  UNAVAILABLE_WORDS,
  whereWords,
  categoryChoiceLabel,
  groupChoiceLabel,
  fewTip,
  fewWords,
  noneTip,
  noneWords,
  optionGamesWords,
  optionTip,
  partEmptyWords,
  roleGamesTip,
  roleGamesWords,
  ROLE_SHARE_SAID,
  roleShareWords,
  roleSwitchLabel,
  sampleGamesWords,
  samplePatchWords,
  shareWords,
  slotWinTip,
  sourceWords,
  winTip,
  winWords,
  type ArenaPartKey,
  type GlobalPartKey,
  type RiftGroup,
  type RiftPartKey,
} from "@/domain/global-builds-words";
import { ROLE_LABELS, type Role } from "@/domain/roles";
import { IconImg, iconInitials } from "@/components/match-history/icon-img";
import { RoleIcon } from "@/components/role-icon";
import { InfoTip } from "@/components/ui/info-tip";
import { Select } from "@/components/ui/select";
import { segmentClass, segmentedGroupClass } from "@/components/ui/segmented";
import { cn } from "@/lib/cn";
import { useBuildsChoice } from "./builds-choice";

/*
  CHAMPION INTEL's builds and runes for one champion (docs/CHAMPION_INTEL.md, "Builds and runes";
  docs/GLOBAL_BUILDS.md, "What the page shows"): what players of every rank play on it, from the
  global sample of public matches of the players on every region's ranked ladders, counted together
  over the last three patches (server/global-builds), never the team's own games.

  - The category: Summoner's Rift (the default), Arena, ARAM or ARAM: Mayhem, one at a time, a
    compact segmented choice in the heading (the page's, build= in the address, so both columns of Compare
    read the same category). Every category's view came with the page: a change reads nothing.
  - Summoner's Rift (Ranked Solo/Duo games only): the champion's most common role by default, the
    others offered beside it with their shares (role= in the address, each column's own; Matchup
    Intel's lane, the default until 1 Dec 2026, was removed with its band). The source line says
    what the sample is (its queue, games, all regions, the rank group, the patches counted: "last 3
    patches") behind its ⓘ: a sample, not every game, the team's own games no part. Its rank control
    sits in that line (All ranks by default, or one rank group: rank= in the address, the page's, so
    both columns of Compare read the same group); a group's roles, shares and win rates are its own,
    and a group with too few games says so with a way back to All ranks. Each part (the rune page with its shards as one configuration, summoner
    spells, skill order, starting items, boots, the first three items in purchase order, the
    completed build, the 4th, 5th and 6th items) shows its most common configuration and up to two
    more, smaller, each with its share and games, and its win rate (with its likely range behind an
    ⓘ) where the view gives one. "Most common" only where the first is clearly ahead; otherwise the
    part is marked "Close".
  - Arena: augments (names), completed items, boots and skill order: shares and games only, with one
    line saying why there are no win rates (Riot's policy). Arena and ARAM are not split by rank (a
    line says why) and have no rank control.
  - ARAM (the Howling Abyss's queue 450, the owner's request of 1 Dec 2026): Summoner's Rift's parts
    with no role choice, win rates included, and one line saying it is that ARAM only, never ARAM:
    Mayhem (Compare's group choice as on the Rift).
  - ARAM: Mayhem, not collected yet, not enough games yet and unavailable: one compact line each.
  Factual statistics only: no advice, no verdict, popularity alone orders the choices.

  Sized to its content (no stretching): two groups of parts side by side where the section is wide
  (one champion on a desktop), one column of parts in Compare and on a phone, each part's label
  over its choices where the part is narrow. In Compare the section takes twelve rows of the board
  as its own (a subgrid, from a 22rem board where the two columns sit side by side): its heading,
  its source line and up to ten parts, so the same part of the two champions' builds sits on one
  line. A part row is its own container (it is an item of the subgrid, never a subgrid itself).
*/

/** A Riot icon at a size in px; one the static data could not name (no URL) is a tile with its initials. */
function Icon({ icon, size, round = false }: { icon: BuildIcon; size: number; round?: boolean }) {
  if (icon.url) return <IconImg icon={icon} size={size} rounded={round ? "rounded-full" : "rounded"} />;
  const side = `${size / 16}rem`;
  return (
    <span role="img" aria-label={icon.name} title={icon.name} className={cn("grid shrink-0 place-items-center bg-surface-3 text-4xs font-semibold leading-none text-fg-muted", round ? "rounded-full" : "rounded")} style={{ width: side, height: side }}>
      <span aria-hidden>{iconInitials(icon.name)}</span>
    </span>
  );
}

const Then = () => <ChevronRight className="h-3 w-3 shrink-0 text-fg-subtle" aria-hidden />;

/** The scale of a choice's icons: the most common full size, the others a step smaller. */
const px = (size: number, lead: boolean) => (lead ? size : Math.round(size * 0.8));

/** A rune page with its shards: each tree's icon, its runes (the keystone first, larger), then the three shards. */
function RunePageIcons({ v, lead }: { v: RunePageValue; lead: boolean }) {
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
      <span className="sr-only">{RUNE_PAGE_WORDS}</span>
      <span className="flex items-center gap-0.5" data-tree="primary">
        <Icon icon={v.primaryTree} size={px(14, lead)} round />
        <Icon icon={v.keystone} size={px(24, lead)} round />
        {v.primary.map((r, i) => (
          <Icon key={i} icon={r} size={px(18, lead)} round />
        ))}
      </span>
      <span className="flex items-center gap-0.5" data-tree="secondary">
        <Icon icon={v.secondaryTree} size={px(14, lead)} round />
        {v.secondary.map((r, i) => (
          <Icon key={i} icon={r} size={px(18, lead)} round />
        ))}
      </span>
      <span className="flex items-center gap-0.5" data-tree="shards">
        {v.shards.map((s, i) => (
          <Icon key={i} icon={s} size={px(14, lead)} round />
        ))}
      </span>
    </span>
  );
}

function SkillKeys({ v, lead }: { v: SkillOrderValue; lead: boolean }) {
  return (
    <span className="flex flex-wrap items-center gap-1" role="img" aria-label={`Skill order: ${v.order.join(", then ")}. First points ${v.first.join(", ")}.`}>
      {v.order.map((k, i) => (
        <React.Fragment key={k}>
          {i ? <Then /> : null}
          <span aria-hidden className={cn("grid place-items-center rounded-md border border-border-strong bg-surface-2 font-bold leading-none text-fg", lead ? "h-6 w-6 text-xs" : "h-5 w-5 text-2xs")}>
            {k}
          </span>
        </React.Fragment>
      ))}
      <span aria-hidden className="ml-1 whitespace-nowrap text-xs text-fg-subtle">
        {FIRST_POINTS_WORDS} {v.first.join(" ")}
      </span>
    </span>
  );
}

function StartIcons({ v, lead }: { v: StartValue; lead: boolean }) {
  return (
    <span className="flex flex-wrap items-center gap-1">
      {v.map((s, i) => (
        <span key={i} className="flex items-center gap-0.5">
          <Icon icon={s.icon} size={px(22, lead)} />
          {s.count > 1 ? <span className="text-xs tabular-nums text-fg-muted">×{s.count}</span> : null}
        </span>
      ))}
    </span>
  );
}

function ItemPath({ items, lead }: { items: readonly BuildIcon[]; lead: boolean }) {
  return (
    <span className="flex flex-wrap items-center gap-1">
      <span className="sr-only">{IN_ORDER_WORDS}</span>
      {items.map((it, i) => (
        <React.Fragment key={i}>
          {i ? <Then /> : null}
          <Icon icon={it} size={px(22, lead)} />
        </React.Fragment>
      ))}
    </span>
  );
}

/** An Arena augment: its name (no icon: the page makes no request to CommunityDragon) and its rarity in words. */
function AugmentName({ v, lead }: { v: AugmentValue; lead: boolean }) {
  return (
    <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
      <span className={cn("min-w-0 font-medium", lead ? "text-sm text-fg" : "text-xs text-fg-muted")}>{v.name}</span>
      {v.rarity ? <span className="text-2xs text-fg-subtle">{v.rarity}</span> : null}
    </span>
  );
}

/** What a part's choice looks like. */
function ChoiceIcons({ part, value, lead }: { part: GlobalPartKey; value: unknown; lead: boolean }) {
  switch (part) {
    case "page":
      return <RunePageIcons v={value as RunePageValue} lead={lead} />;
    case "spells":
      return (
        <span className="flex items-center gap-0.5">
          {(value as BuildIcon[]).map((s, i) => (
            <Icon key={i} icon={s} size={px(22, lead)} />
          ))}
        </span>
      );
    case "skills":
      return <SkillKeys v={value as SkillOrderValue} lead={lead} />;
    case "start":
      return <StartIcons v={value as StartValue} lead={lead} />;
    case "boots":
      return value === "none" ? <span className={cn(lead ? "text-sm text-fg" : "text-xs text-fg-muted")}>{NO_BOOTS}</span> : <Icon icon={value as BuildIcon} size={px(22, lead)} />;
    case "core":
    case "build":
      return <ItemPath items={value as BuildIcon[]} lead={lead} />;
    case "item4":
    case "item5":
    case "item6":
    case "aitems":
      return <Icon icon={value as BuildIcon} size={px(22, lead)} />;
    case "augments":
      return <AugmentName v={value as AugmentValue} lead={lead} />;
  }
}

/**
 * One choice of a part: what it is, then its share, its games and (Summoner's Rift, where the view
 * gives one) its win rate behind an ⓘ with its likely range. Where the part is wide enough (28rem)
 * each choice is a row of the part's grid (a subgrid), so the figures of its choices line up in
 * columns; narrower, its figures follow its icons and wrap under them.
 */
function Option({ part, o, lead, total }: { part: GlobalPartKey; o: GlobalOption<unknown>; lead: boolean; total: number }) {
  return (
    <li
      className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs tabular-nums @min-[28rem]/part:col-span-full @min-[28rem]/part:grid @min-[28rem]/part:grid-cols-subgrid"
      data-testid="lookup-build-option"
      data-key={o.key}
      data-share={o.share.toFixed(4)}
      data-games={Math.round(o.games)}
      data-sample-games={Math.round(o.sampleGames)}
      data-win={o.winRate === null ? undefined : o.winRate.toFixed(4)}
      data-lead={lead ? "true" : undefined}
    >
      <span className="min-w-0" data-testid="lookup-build-choice">
        <ChoiceIcons part={part} value={o.value} lead={lead} />
      </span>
      <span className="sr-only">{optionTip(part, o, total)}</span>
      <span aria-hidden className={cn("@min-[28rem]/part:text-right", lead ? "text-sm font-semibold text-fg" : "font-medium text-fg-muted")} data-testid="lookup-build-share">
        {shareWords(o.share)}
      </span>
      <span aria-hidden className="whitespace-nowrap text-fg-subtle">
        {optionGamesWords(o.games)}
      </span>
      {o.winRate !== null ? (
        <span className={cn("inline-flex items-center whitespace-nowrap pr-1 pointer-coarse:pr-3.5", lead ? "text-fg-muted" : "text-fg-subtle")}>
          <InfoTip text={winTip(o.winRate, o.games, o.winRange)} testId="lookup-build-win">
            {winWords(o.winRate)}
          </InfoTip>
        </span>
      ) : (
        <span aria-hidden className="hidden @min-[28rem]/part:block" />
      )}
    </li>
  );
}

/**
 * One part: its label (with "Most common" where its first choice is clearly ahead, "Close" where
 * the top ones are too close to call), then its choices, one a line, the most common first and
 * larger. The part measures itself (@container/part: it is an item of Compare's subgrid, never a
 * subgrid itself): from 28rem the label sits beside its choices and their figures line up.
 */
function PartRow({ part, built, className }: { part: GlobalPartKey; built: GlobalPart<unknown>; className?: string }) {
  const id = `${React.useId()}-part`;
  const label = PART_LABELS[part];
  return (
    <div role="group" aria-labelledby={id} className={cn("@container/part min-w-0 py-1", className)} data-testid="lookup-build-part" data-part={part} data-status={built.status} data-clear={built.status === "shown" ? String(built.clear) : undefined} data-total={Math.round(built.total)} data-options={built.options.length}>
      <div className="grid min-w-0 gap-x-3 gap-y-0.5 @min-[28rem]/part:grid-cols-[6.5rem_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 @min-[28rem]/part:block">
          <span id={id} className="block text-xs font-medium text-fg-muted">
            {label}
          </span>
          <PartMark built={built} />
        </div>
        {built.status === "shown" ? (
          <ol className="flex min-w-0 flex-col gap-y-0.5 @min-[28rem]/part:grid @min-[28rem]/part:grid-cols-[minmax(0,max-content)_auto_auto_auto] @min-[28rem]/part:justify-start @min-[28rem]/part:items-center @min-[28rem]/part:gap-x-2">
            {built.options.map((o, i) => (
              <Option key={o.key} part={part} o={o} lead={i === 0} total={built.total} />
            ))}
          </ol>
        ) : (
          <p className="text-xs text-fg-subtle @min-[28rem]/part:pt-0.5">{partEmptyWords(built.status, built.total)}</p>
        )}
      </div>
    </div>
  );
}

/**
 * The later items: the 4th, 5th and 6th completed item side by side, each a part of its own (its
 * label, its mark, up to three items with their share and games, the win rate behind the share's ⓘ
 * where the view gives one), in one row of the builds so the item build stays one screen. Narrower
 * than 28rem the three slots stack. In Compare, where the two columns sit side by side but a part is
 * under 28rem (a board from 22rem to 61.25rem: a tablet, a phone of 390px), the row and its grid
 * give way (display: contents) so the label and each slot take a row of the board of their own, level
 * with the other champion's.
 */
function LaterItems({ b, className, compare = false }: { b: ItemBuildParts; className?: string; compare?: boolean }) {
  const id = `${React.useId()}-later`;
  const giveWay = compare ? COMPARE_SLOT_ROWS : undefined;
  return (
    <div role="group" aria-labelledby={id} className={cn("@container/part min-w-0 py-1", className, giveWay)} data-testid="lookup-build-later">
      <div className={cn("grid min-w-0 gap-x-3 gap-y-0.5 @min-[28rem]/part:grid-cols-[6.5rem_minmax(0,1fr)]", giveWay)}>
        <span id={id} className={cn("block text-xs font-medium text-fg-muted", compare && COMPARE_SLOT_ROW)}>
          {LATER_ITEMS}
        </span>
        <div className={cn("grid min-w-0 gap-x-4 gap-y-1.5 @min-[28rem]/part:grid-cols-3", giveWay)}>
          {(["item4", "item5", "item6"] as const).map((slot) => (
            <SlotPart key={slot} part={slot} built={b.alternatives[slot] as GlobalPart<unknown>} className={compare ? COMPARE_SLOT_ROW : undefined} />
          ))}
        </div>
      </div>
    </div>
  );
}
/** Compare with the columns side by side and a part under 28rem: the later items' row gives way to a row of the board per slot. */
const COMPARE_SLOT_ROWS = "@min-[22rem]/board:@max-[61.25rem]/board:contents";
/** Each of those rows: a part row's divider and padding. */
const COMPARE_SLOT_ROW = "@min-[22rem]/board:@max-[61.25rem]/board:border-t @min-[22rem]/board:@max-[61.25rem]/board:border-border/60 @min-[22rem]/board:@max-[61.25rem]/board:py-1";

/** One slot of the later items: its label and mark, then its items, one a line. */
function SlotPart({ part, built, className }: { part: "item4" | "item5" | "item6"; built: GlobalPart<unknown>; className?: string }) {
  const id = `${React.useId()}-slot`;
  return (
    <div role="group" aria-labelledby={id} className={cn("min-w-0", className)} data-testid="lookup-build-part" data-part={part} data-status={built.status} data-clear={built.status === "shown" ? String(built.clear) : undefined} data-total={Math.round(built.total)} data-options={built.options.length}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2">
        <span id={id} className="text-2xs font-medium text-fg-muted">
          {PART_LABELS[part]}
        </span>
        <PartMark built={built} />
      </div>
      {built.status === "shown" ? (
        <ol className="flex min-w-0 flex-col gap-y-0.5">
          {built.options.map((o, i) => {
            const lead = i === 0;
            const share = (
              <span className={cn(lead ? "font-semibold text-fg" : "font-medium text-fg-muted")} data-testid="lookup-build-share">
                {shareWords(o.share)}
              </span>
            );
            return (
              <li key={o.key} className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs tabular-nums" data-testid="lookup-build-option" data-key={o.key} data-share={o.share.toFixed(4)} data-games={Math.round(o.games)} data-sample-games={Math.round(o.sampleGames)} data-win={o.winRate === null ? undefined : o.winRate.toFixed(4)} data-lead={lead ? "true" : undefined}>
                <span className="min-w-0" data-testid="lookup-build-choice">
                  <Icon icon={o.value as BuildIcon} size={px(22, lead)} />
                </span>
                <span className="sr-only">{optionTip(part, o, built.total)}</span>
                {o.winRate !== null ? (
                  <span className="inline-flex items-center pr-1 pointer-coarse:pr-3.5">
                    <InfoTip text={slotWinTip(o.winRate, o.games, o.winRange)} testId="lookup-build-win">
                      {share}
                    </InfoTip>
                  </span>
                ) : (
                  <span aria-hidden>{share}</span>
                )}
                <span aria-hidden className="whitespace-nowrap text-fg-subtle">
                  {optionGamesWords(o.games)}
                </span>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="text-xs text-fg-subtle">{partEmptyWords(built.status, built.total)}</p>
      )}
    </div>
  );
}

/** "Most common" where a part's first choice is clearly ahead, "Close" where the top ones are too close to call (nothing for one choice, or none). */
function PartMark({ built }: { built: GlobalPart<unknown> }) {
  if (built.status !== "shown") return null;
  if (built.clear)
    return (
      <span className="inline-flex pr-1 pointer-coarse:pr-3.5">
        <InfoTip text={MOST_COMMON_TIP} testId="lookup-build-clear">
          <span className="text-2xs font-medium text-fg-subtle">{MOST_COMMON}</span>
        </InfoTip>
      </span>
    );
  if (built.options.length < 2) return null;
  return (
    <span className="inline-flex pr-1 pointer-coarse:pr-3.5">
      <InfoTip text={CLOSE_TIP} testId="lookup-build-close">
        <span className="text-2xs font-medium text-fg-subtle">{CLOSE_WORDS}</span>
      </InfoTip>
    </span>
  );
}

const Sep = () => (
  <span aria-hidden className="text-fg-subtle">
    {" · "}
  </span>
);

function Heading({ id, children, className }: { id: string; children?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-w-0 max-w-full flex-wrap items-center gap-x-4 gap-y-1", className)} data-testid="lookup-build-heading">
      <h3 id={id} className="text-sm font-semibold text-fg">
        {BUILDS_TITLE}
      </h3>
      {children}
    </div>
  );
}

/** A segment never wider than its line: where one is alone on a line too short for it (a narrow phone at a large text size), its words wrap. */
const SEGMENT_WRAPS = "max-w-full whitespace-normal";

/** The category choice: Summoner's Rift, Arena, ARAM, ARAM: Mayhem (the page's: both columns of Compare read it). */
function CategoryChoice({ championName, value, onChange }: { championName: string; value: GlobalCategory; onChange: (c: GlobalCategory) => void }) {
  return (
    <div role="radiogroup" aria-label={categoryChoiceLabel(championName)} className={segmentedGroupClass("-my-1")} data-testid="lookup-build-category">
      {GLOBAL_CATEGORIES.map((c) => (
        <button key={c} type="button" role="radio" aria-checked={value === c} onClick={() => onChange(c)} className={segmentClass(value === c, { className: SEGMENT_WRAPS })} data-value={c}>
          {CATEGORY_LABELS[c]}
        </button>
      ))}
    </div>
  );
}

/** Compare: the group of Summoner's Rift's parts both columns show (the page's). */
function GroupChoice({ championName, value, onChange }: { championName: string; value: RiftGroup; onChange: (g: RiftGroup) => void }) {
  return (
    <div role="radiogroup" aria-label={groupChoiceLabel(championName)} className={segmentedGroupClass("-my-1")} data-testid="lookup-build-group-choice">
      {RIFT_GROUPS.map((g) => (
        <button key={g} type="button" role="radio" aria-checked={value === g} onClick={() => onChange(g)} className={segmentClass(value === g, { className: SEGMENT_WRAPS })} data-value={g}>
          {GROUP_LABELS[g]}
        </button>
      ))}
    </div>
  );
}

/** The role choice: the roles shown, the most common first, each with its share of the champion's games; one role alone is named, not offered. */
function RoleChoice({ view, role, championName, onChange }: { view: RiftShownView; role: Role; championName: string; onChange: (r: Role) => void }) {
  if (view.roles.length < 2) {
    const only = view.roles[0]!;
    return (
      <span className="-my-1 inline-flex min-h-9 max-w-full flex-wrap items-center gap-x-1.5 text-xs font-medium text-fg-muted pointer-coarse:min-h-11" data-testid="lookup-build-one-role" data-value={only.role}>
        <RoleIcon role={only.role} className="h-3.5 w-3.5" decorative />
        {ROLE_LABELS[only.role]}{" "}
        <span className="text-2xs tabular-nums text-fg-subtle">{roleShareWords(only.share)}</span>
        <span className="sr-only">{ROLE_SHARE_SAID}</span>
      </span>
    );
  }
  return (
    <div role="radiogroup" aria-label={roleSwitchLabel(championName)} className={segmentedGroupClass("-my-1")} data-testid="lookup-build-role">
      {view.roles.map((r) => (
        <button key={r.role} type="button" role="radio" aria-checked={role === r.role} onClick={() => onChange(r.role)} className={segmentClass(role === r.role, { className: SEGMENT_WRAPS })} data-value={r.role} data-share={r.share.toFixed(4)} data-games={Math.round(r.games)}>
          <RoleIcon role={r.role} className="h-3.5 w-3.5 shrink-0" decorative />
          <span>{ROLE_LABELS[r.role]}</span>{" "}
          <span className="text-2xs font-medium tabular-nums text-fg-subtle">{roleShareWords(r.share)}</span>
          <span className="sr-only">{ROLE_SHARE_SAID}</span>
        </button>
      ))}
    </div>
  );
}

/** Summoner's Rift's rank control (All ranks, or one rank group: the page's), with its ⓘ: who the group's games are of. */
function RankChoice({ championName, value, onChange }: { championName: string; value: RankGroup | null; onChange: (r: RankGroup | null) => void }) {
  return (
    // Never wider than its line: at a large text size on a narrow phone the control shrinks and its label ends in an ellipsis.
    <span className="inline-flex min-w-0 max-w-full items-center gap-x-1 align-middle" data-testid="lookup-build-rank" data-value={value ?? "all"}>
      <Select aria-label={rankChoiceLabel(championName)} value={value ?? "all"} onValueChange={(v) => onChange(rankGroupFromParam(v))} options={RANK_OPTIONS} className="w-auto max-w-full md:pointer-fine:h-5 md:pointer-fine:py-0 md:pointer-fine:text-xs" data-testid="lookup-build-rank-select" />
      <span className="inline-flex items-center pr-1 pointer-coarse:pr-3.5">
        <InfoTip label="About this rank group" text={rankTip(value)} testId="lookup-build-rank-tip" />
      </span>
    </span>
  );
}

/** The source line: the sample (its queue or Global, its games, all regions, Summoner's Rift's rank control or "all ranks", the patches counted together), then the champion's own games (in the rank group shown) and the small-sample mark. */
function SourceLine({ view, games, observed, small, role, championName, rankControl, extra, className }: { view: RiftShownView | ArenaShownView | AramShownView; games: number; observed: number; small: boolean; role: Role | null; championName: string; rankControl?: React.ReactNode; extra?: React.ReactNode; className?: string }) {
  const s = view.sample;
  return (
    // One flow of text from the row's top (in Compare this row is a subgrid row as tall as the taller column's): the source,
    // the champion's games and the mode's lines follow one another and wrap as words do, so a long source line (Summoner's
    // Rift's, with its rank control) leaves room on its last line for the games rather than taking a row of its own.
    <div className={cn("min-w-0 text-xs text-fg-muted", className)}>
      {/* A div, not a p: the rank control's list opens right after its button, inside it. */}
      <div className="mr-3 inline min-w-0" data-testid="lookup-build-source" data-line={sourceWords(s, view.category)} data-games={s.categoryGames} data-current-patch={s.currentPatch} data-patches={s.patches.join(" ")} data-rank={s.rank ?? "all"}>
        <span className="inline-flex items-center pr-1 pointer-coarse:pr-3.5">
          <InfoTip text={sourceTip(s.platforms, view.category, s.rank)} testId="lookup-build-source-tip">
            {sourceLead(view.category)}
          </InfoTip>
        </span>
        <Sep />
        {sampleGamesWords(s)}
        <Sep />
        <span data-testid="lookup-build-where" data-platforms={s.platforms.length}>
          {whereWords(s.platforms, view.category)}
        </span>
        {rankControl ? (
          <>
            <Sep />
            {rankControl}
          </>
        ) : null}
        <Sep />
        <span data-testid="lookup-build-patch">
          {samplePatchWords(s)}
        </span>
      </div>
      <p className="mr-3 inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-2 align-top" data-testid="lookup-build-role-games" data-games={Math.round(games)} data-observed={observed} data-small={String(small)}>
        <span className="inline-flex items-center pr-1 pointer-coarse:pr-3.5">
          <InfoTip text={roleGamesTip(championName, observed, games, view.category)} testId="lookup-build-games">
            {roleGamesWords(role, games, view.category === "rift" ? view.rank : null)}
          </InfoTip>
        </span>
        {small ? (
          <span className="inline-flex items-center pr-1 pointer-coarse:pr-3.5">
            <InfoTip text={SMALL_SAMPLE_TIP} testId="lookup-build-small">
              <span className="text-2xs font-medium text-warn">{SMALL_SAMPLE_WORDS}</span>
            </InfoTip>
          </span>
        ) : null}
      </p>
      {extra}
    </div>
  );
}

/** Each champion's section its own name (Compare holds two: one landmark each). */
const sectionName = (championName: string) => `${championName}'s builds and runes`;

/** A row of the builds: one part, or the later items' three slots side by side. */
type RiftRow = RiftPartKey | "later";
/** One champion: two columns where wide (the setup, then the items). */
const RIFT_COLUMNS: RiftRow[][] = [
  ["page", "spells", "skills", "start", "boots"],
  ["core", "build", "later"],
];
/** Compare: a group at a time, the same in both columns (ARAM's too). */
const RIFT_PARTS: Record<RiftGroup, RiftRow[]> = {
  runes: ["page", "spells", "skills"],
  early: ["start", "boots", "core"],
  build: ["build", "later"],
};
const ARENA_GROUPS: ArenaPartKey[][] = [
  ["augments", "aitems"],
  ["boots", "skills"],
];

/** A part of Summoner's Rift's builds in a role, or of ARAM's (the same parts). */
function riftPart(b: ItemBuildParts, part: Exclude<RiftPartKey, "item4" | "item5" | "item6">): GlobalPart<unknown> {
  return b[part] as GlobalPart<unknown>;
}

function arenaPart(v: ArenaShownView, part: ArenaPartKey): GlobalPart<unknown> {
  return v[part] as GlobalPart<unknown>;
}

/**
 * The builds section of one champion. `views` come from the server (server/global-builds): every
 * category's view at once; the role (each column's) and the category (the page's) are the page's
 * choices (useBuildsChoice).
 */
export function ChampionBuilds({ views }: { views: GlobalBuildsViews }) {
  const headingId = `${React.useId()}-builds`;
  const { role: asked, setRole, category, setCategory, rank = null, setRank, group = "runes", setGroup, compare = false } = useBuildsChoice();
  // Summoner's Rift in the rank group chosen (only where All ranks has builds to show), every other category as it is.
  const view: GlobalBuildsView = category === "rift" ? riftViewFor(views, rank) : views.views[category];
  const name = views.championName;
  const categoryChoice = <CategoryChoice championName={name} value={category} onChange={setCategory} />;
  const shownRank = view.status === "shown" && view.category === "rift" ? view.rank : view.status === "few" ? view.rank : null;
  const sectionData = { "data-category": category, "data-status": view.status, "data-rank": category === "rift" ? (shownRank ?? "all") : undefined } as const;
  // Compare: twelve rows of the board (the heading, the source line, up to ten parts), as a subgrid.
  const shell = compare ? "@min-[22rem]/board:row-span-12 @min-[22rem]/board:grid @min-[22rem]/board:grid-rows-subgrid" : "@container/builds";

  if (view.status !== "shown") {
    const line =
      view.status === "blocked"
        ? { words: MAYHEM_WORDS, tip: null }
        : view.status === "unavailable"
          ? { words: UNAVAILABLE_WORDS, tip: null }
          : view.status === "none"
            ? { words: noneWords(view.category), tip: noneTip(name, view.patches) }
            : { words: fewWords(view.games, view.patches, view.rank), tip: fewTip(name, view.games, view.role, view.patches, view.rank) };
    // A rank group with too few games: a way back to All ranks (which has builds: riftViewFor).
    const back = view.status === "few" && view.rank && setRank ? () => setRank(null) : null;
    return (
      <section aria-label={sectionName(name)} className={cn("min-w-0 space-y-2", shell)} data-testid="lookup-builds-view" {...sectionData}>
        <Heading id={headingId}>{categoryChoice}</Heading>
        <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm text-fg-muted" data-testid="lookup-build-state" data-state={view.status} data-games={view.status === "few" ? Math.round(view.games) : undefined}>
          <span>{line.words}</span>
          {line.tip ? (
            <span className="inline-flex items-center pr-1 pointer-coarse:pr-3.5">
              <InfoTip label="About these builds" text={line.tip} testId="lookup-build-state-tip" />
            </span>
          ) : null}
          {back ? (
            // The separator and its button wrap together, so no "·" is left at a line's end.
            <span className="inline-flex items-center gap-x-1.5">
              <Sep />
              <button type="button" onClick={back} className="-my-1 min-h-9 font-medium text-accent underline-offset-2 hover:underline pointer-coarse:min-h-11" data-testid="lookup-build-all-ranks">
                {SHOW_ALL_RANKS}
              </button>
            </span>
          ) : null}
        </p>
      </section>
    );
  }

  const rowClass = compare ? "border-t border-border/60" : undefined;
  // ARAM's and Arena's notes beside the source: a step smaller in Compare, where two columns share a desktop window's height.
  const modeNote = compare ? "text-2xs" : "text-xs";
  // ARAM and Arena have no rank groups, and say why: in Compare its first words, the rest behind an ⓘ (one line saved).
  const notSplit = compare ? (
    <p className={cn("inline-flex items-center pr-1 align-top text-fg-subtle pointer-coarse:pr-3.5", modeNote)} data-testid="lookup-build-not-split">
      <InfoTip text={NOT_SPLIT_TIP} testId="lookup-build-not-split-tip">
        {NOT_SPLIT_WORDS}
      </InfoTip>
    </p>
  ) : (
    <p className={cn("inline text-fg-subtle", modeNote)} data-testid="lookup-build-not-split">
      {NOT_SPLIT_BY_RANK}
    </p>
  );
  // Summoner's Rift's parts (the role shown) and ARAM's (no role) are drawn alike.
  const itemParts: ItemBuildParts | null = view.category === "rift" ? view.builds[shownGlobalRole(view, asked)]! : view.category === "aram" ? view : null;
  const groups: React.ReactNode[][] = itemParts
    ? (() => {
        const draw = (row: RiftRow) => (row === "later" ? <LaterItems key="later" b={itemParts} className={rowClass} compare={compare} /> : <PartRow key={row} part={row} built={riftPart(itemParts, row as Exclude<RiftPartKey, "item4" | "item5" | "item6">)} className={rowClass} />);
        // One champion: every part, in two columns where wide. Compare: the group chosen, the same in both columns.
        return (compare ? [RIFT_PARTS[group]] : RIFT_COLUMNS).map((rows) => rows.map(draw));
      })()
    : view.category === "arena"
      ? ARENA_GROUPS.map((g) => g.map((part) => <PartRow key={part} part={part} built={arenaPart(view, part)} className={rowClass} />))
      : [];

  let roleChoice: React.ReactNode = null;
  let source: React.ReactNode;
  let role: Role | null = null;
  if (view.category === "rift") {
    // The champion's most common role is the default, also where the role chosen has none: a role chosen wins only where it has builds.
    const fallback = shownGlobalRole(view, null);
    role = shownGlobalRole(view, asked);
    const b = view.builds[role]!;
    roleChoice = <RoleChoice view={view} role={role} championName={name} onChange={(r) => setRole(r === fallback ? null : r)} />;
    source = <SourceLine view={view} games={b.games} observed={b.observed} small={b.small} role={role} championName={name} rankControl={setRank ? <RankChoice championName={name} value={view.rank} onChange={setRank} /> : null} />;
  } else if (view.category === "aram") {
    source = (
      <SourceLine
        view={view}
        games={view.games}
        observed={view.observed}
        small={view.small}
        role={null}
        championName={name}
        extra={
          <>
            <p className={cn("mr-3 inline text-fg-subtle", modeNote)} data-testid="lookup-build-aram-only">
              {ARAM_ONLY}
            </p>
            {notSplit}
          </>
        }
      />
    );
  } else {
    source = (
      <SourceLine
        view={view}
        games={view.games}
        observed={view.observed}
        small={view.small}
        role={null}
        championName={name}
        extra={
          <>
            <p className={cn("mr-3 inline text-fg-subtle", modeNote)} data-testid="lookup-build-no-win">
              {ARENA_NO_WIN_RATES}
            </p>
            {notSplit}
          </>
        }
      />
    );
  }

  return (
    <section
      aria-label={sectionName(name)}
      className={cn("min-w-0 space-y-2", shell)}
      data-testid="lookup-builds-view"
      data-role={role ?? undefined}
      data-default-role={view.category === "rift" ? view.defaultRole : undefined}
      data-roles={view.category === "rift" ? view.roles.map((r) => `${r.role}:${Math.round(r.games)}:${r.share.toFixed(4)}`).join(",") : undefined}
      data-group={compare && view.category !== "arena" ? group : undefined}
      {...sectionData}
    >
      <Heading id={headingId}>
        {categoryChoice}
        {roleChoice}
        {/* Compare: which group of parts both columns show (Summoner's Rift's and ARAM's), at the heading's end (no row of its own: the board fits a desktop window). */}
        {compare && view.category !== "arena" && setGroup ? (
          <div className="ml-auto min-w-0" data-testid="lookup-build-groups">
            <GroupChoice championName={name} value={group} onChange={setGroup} />
          </div>
        ) : null}
      </Heading>
      {source}
      {/* One champion: two groups side by side where the section is wide. Compare: the parts take the board's rows (the groups are no boxes there). */}
      <div className={cn("min-w-0", compare ? "@min-[22rem]/board:row-span-10 @min-[22rem]/board:grid @min-[22rem]/board:grid-rows-subgrid" : "grid gap-x-8 @min-[56rem]/builds:grid-cols-2")}>
        {groups.map((g, i) => (
          <div key={i} className={compare ? "contents" : "min-w-0"} data-testid="lookup-build-group">
            {g}
          </div>
        ))}
      </div>
    </section>
  );
}

/** The section while its counts are read: its heading and the shape of its rows, so nothing above it moves. */
export function ChampionBuildsLoading() {
  const block = "animate-pulse rounded-md bg-surface-2";
  return (
    <div role="status" aria-live="polite" className="space-y-2" data-testid="lookup-builds-loading">
      <span className="sr-only">Loading builds</span>
      <div aria-hidden className="flex items-center gap-4">
        <span className="text-sm font-semibold text-fg">{BUILDS_TITLE}</span>
        <span className={cn(block, "h-4 w-56 max-w-full")} />
      </div>
      <div aria-hidden className="grid gap-x-8 gap-y-2 sm:grid-cols-2">
        {Array.from({ length: 4 }, (_, i) => (
          <span key={i} className={cn(block, "h-6 w-full")} />
        ))}
      </div>
    </div>
  );
}
