import * as React from "react";
import type { PlayerOverviewData } from "@/server/players/overview";
import type { PerformanceSummary } from "@/domain/season-stats";
import { seasonModeInfo, statsQuery } from "@/domain/season-stats";
import type { StatsFilter } from "@/domain/season-stats";
import { seasonLabel } from "@/domain/season";
import { ROLE_LABELS } from "@/domain/roles";
import Link from "next/link";
import type { PortraitChampion } from "@/components/champion-portrait";
import { ChevronRight } from "lucide-react";
import { InfoTip } from "@/components/ui/info-tip";
import { percent, formatCount } from "@/lib/format";
import { cn } from "@/lib/cn";
import { ModeElsewhere, OverviewFilters } from "./overview-filters";
import { WIN_RATE_MIN_GAMES, winRateTone, type WinRateTone } from "@/domain/stats/win-rate";
import { MULTIKILL_KINDS, type MultikillCounts, type MultikillSummary } from "@/domain/multikills";
import type { DataStatus } from "@/domain/data-status";
import { DataStatusNote, RefreshButton, type DataRefreshTarget } from "@/components/ui/data-status";
import { SectionHeader } from "@/components/ui/section-header";
import { WorkspaceSection } from "@/components/ui/workspace";

/** A season win rate is coloured only on enough games (see domain/stats/win-rate). */
const TONE_CLASS: Record<WinRateTone, string> = { good: "text-good", plain: "text-fg", muted: "text-fg-subtle" };

export const fmt = {
  kda: (p: PerformanceSummary) => (p.kdaRatio === null ? "—" : p.kdaRatio.toFixed(2)),
  int: (v: number | null) => (v === null ? "—" : formatCount(v)),
  one: (v: number | null) => (v === null ? "—" : v.toFixed(1)),
  /** CS per minute, one decimal. */
  csm: (p: PerformanceSummary) => (p.csPerMinute === null ? "—" : p.csPerMinute.toFixed(1)),
};

/*
  Season performance as one card in three bands, read in order of importance:
    headline    win rate, KDA and games: the largest figures on the page;
    supporting  CS/min, damage/min and vision: the same reading, a size smaller;
    kills       the four multikill kinds in one line, all alike (total kills is under the KDA).
  Each figure reads label, number, context (the quietest grey). Colour only where it says
  something: a season win rate with enough games, and the record bar's wins and losses. The card's
  own width decides the layout (a container query), so the open or folded sidebar is allowed for.
  Larger text makes the card narrower in rem (17.9rem on a 320px phone at 100%, 13.9rem at 125%,
  11.25rem at 150%, 7.9rem at 200%), and a third of it no longer held a cell's widest word: the
  games' "champions" ran 21px past the card at 150% on a 320px phone (63px at 200%), the win rate
  ran over the line beside it and "Damage/" under its ⓘ. So under 17.5rem each band goes two across
  (a third of the card holds "By champion" with its arrow, and "Damage/" with its ⓘ, from 17.34rem),
  its third figure across both columns (games, vision); and under 11.75rem one across, each figure
  a row from 9rem: its label (and context) at the left, the number at the right, so six figures
  take three quarters of the height they took stacked (913px on a 320px phone at 150%: UM.PO1);
  stacked under 9rem (200% text), where a number beside the label would push it under its ⓘ.
  Nothing changes at 100% text.
*/

/** One across (9 to 11.75rem of card): a figure's cell as a row, the number at its right across its lines. */
const ROW_CELL = "@min-[9rem]/perf:@max-[11.75rem]/perf:grid @min-[9rem]/perf:@max-[11.75rem]/perf:grid-cols-[minmax(0,1fr)_auto] @min-[9rem]/perf:@max-[11.75rem]/perf:items-center @min-[9rem]/perf:@max-[11.75rem]/perf:gap-x-3";
const ROW_VALUE = "@min-[9rem]/perf:@max-[11.75rem]/perf:col-start-2 @min-[9rem]/perf:@max-[11.75rem]/perf:row-span-3 @min-[9rem]/perf:@max-[11.75rem]/perf:row-start-1 @min-[9rem]/perf:@max-[11.75rem]/perf:mt-0";

/** A band's columns (see above): three, two under 17.5rem of card, one under 11.75rem. */
const BAND_COLUMNS = "@max-[17.5rem]/perf:grid-cols-2 @max-[11.75rem]/perf:grid-cols-1";
/** A three-figure band's first figure: no line after it where the band is one across. */
const BAND_FIRST = "@max-[11.75rem]/perf:border-e-0";
/** Its second: at the band's right edge two across (no line there), under the first one across. */
const BAND_SECOND = "@max-[17.5rem]/perf:border-e-0 @max-[11.75rem]/perf:border-t";
/** Its third: across the band, under the first two, wherever the band is narrower than three. */
const BAND_THIRD = "@max-[17.5rem]/perf:col-span-full @max-[17.5rem]/perf:border-t @max-[17.5rem]/perf:border-border/60";

/**
 * A figure's label with a line break allowed after each "/" ("Damage/min" wraps as "Damage/" "min"
 * in a narrow cell rather than running under its ⓘ, with no extra height for the band): a <wbr>,
 * so nothing is added to the text, copied or read out. Never overflow-wrap:anywhere, which breaks
 * inside the word ("Damage/mi" "n"). The ⓘ is named from the label as written.
 */
function breakable(label: string): React.ReactNode {
  const parts = label.split("/");
  return parts.map((part, i) =>
    i < parts.length - 1 ? (
      <React.Fragment key={i}>
        {part}/<wbr />
      </React.Fragment>
    ) : (
      part
    ),
  );
}

/**
 * A figure's label; with an explanation (KDA, Vision score), the label itself opens it: a term with
 * a dotted underline (the Explain container's text trigger, docs/DESIGN_SYSTEM.md §7), not an ⓘ
 * after it. The Overview's first screen had six ⓘ (UD.PO3); it keeps two (the page's data status and
 * Recent form's verdict), every tip's words unchanged. On a touch screen the term is a 44px target
 * (its negative margins keep the line's height), as an ⓘ is. Named by its label; the tip is its
 * description, read without opening it.
 */
function FigureLabel({ label, info }: { label: string; info?: string }) {
  const text = <span className="min-w-0 leading-tight">{breakable(label)}</span>;
  if (!info) return text;
  return (
    <InfoTip text={info} testId="figure-tip" className="min-w-0 text-start pointer-coarse:-my-3.5 pointer-coarse:min-h-11 pointer-coarse:min-w-11">
      {text}
    </InfoTip>
  );
}

/** A headline figure: its label, the number at the size of the page's main figures, its context. */
/*
  The one-screen workspace's short form (a window under 46rem tall, docs/RESPONSIVE.md, "Profile Overview"): a headline
  figure's context stands beside its number instead of under it (the label over both), and the bands' padding is a step
  smaller, so the card is about 50px shorter and the pools under it keep a second row at 1366 × 657. Every figure, label
  and context stays, at its size.
*/
const SHORT_CELL = "ws-short:grid ws-short:grid-cols-[auto_minmax(0,1fr)] ws-short:items-center ws-short:gap-x-3 ws-short:px-3 ws-short:py-2";
const SHORT_LABEL = "ws-short:col-span-2";
const SHORT_VALUE = "ws-short:row-span-2 ws-short:row-start-2 ws-short:mt-0.5";
const SHORT_SUB = "ws-short:col-start-2 ws-short:row-start-2 ws-short:mt-0.5";
const SHORT_EXTRA = "ws-short:col-start-2 ws-short:row-start-3";

function Headline({ label, value, sub, info, tone = "plain", testId, className, children }: { label: string; value: React.ReactNode; sub?: React.ReactNode; info?: string; tone?: WinRateTone; testId: string; className?: string; children?: React.ReactNode }) {
  return (
    <div className={cn("min-w-0 px-3 py-3 @min-[34rem]/perf:px-5", ROW_CELL, SHORT_CELL, className)} data-testid={testId}>
      {/* From a 34rem card (tablets, desktops) the headline labels are a step larger than the
          supporting ones, so the band reads first as a tier, not only by its numbers (23 Nov 2026). */}
      <div className={cn("flex items-center gap-1 text-xs font-medium text-fg-muted @min-[34rem]/perf:text-sm", SHORT_LABEL)}>
        <FigureLabel label={label} info={info} />
      </div>
      <div className={cn("mt-1 text-2xl font-semibold leading-none tracking-tight tabular-nums @min-[34rem]/perf:text-figure", ROW_VALUE, SHORT_VALUE, TONE_CLASS[tone])} data-testid={`${testId}-value`}>
        {value}
      </div>
      {children ? <div className={cn("contents ws-short:block", SHORT_EXTRA)}>{children}</div> : null}
      {/* Its context wraps rather than ends cut short ("4.0 / 4.0 / 4.0" on a 320px phone's third of the card). */}
      {sub ? <div className={cn("mt-1 text-xs leading-snug text-fg-muted", SHORT_SUB)}>{sub}</div> : null}
    </div>
  );
}

/** A supporting figure: the same reading as a headline one, a size smaller, its context beside it where there is room. */
function Supporting({ label, value, sub, info, muted, testId, className }: { label: string; value: React.ReactNode; sub?: string; info?: string; muted?: boolean; testId: string; className?: string }) {
  return (
    <div className={cn("min-w-0 px-3 py-2 @min-[34rem]/perf:px-5 ws-short:px-3 ws-short:py-1.5", ROW_CELL, className)} data-testid={testId}>
      <div className="flex items-center gap-1 text-xs text-fg-muted">
        <FigureLabel label={label} info={info} />
      </div>
      <div className={cn("mt-1 flex min-w-0 items-baseline gap-2", ROW_VALUE)}>
        <span className={cn("text-lg font-semibold leading-tight tabular-nums", muted ? "text-fg-subtle" : "text-fg")} data-testid={`${testId}-value`}>
          {value}
        </span>
        {sub ? <span className="hidden min-w-0 truncate text-xs text-fg-muted @min-[40rem]/perf:inline">{sub}</span> : null}
      </div>
    </div>
  );
}

/** Wins and losses as one bar (blue and red, the colours of a game's result); the numbers under it say the same in words. */
function RecordBar({ wins, losses }: { wins: number; losses: number }) {
  const games = wins + losses;
  if (!games) return null;
  return (
    <span className="mt-2 flex h-1.5 w-full max-w-[10rem] gap-px overflow-hidden rounded-full bg-surface-3 ws-short:mt-1" aria-hidden data-testid="season-record-bar">
      {wins ? <span className="h-full bg-blue" style={{ width: `${(wins / games) * 100}%` }} /> : null}
      {losses ? <span className="h-full flex-1 bg-red/85" /> : null}
    </span>
  );
}

/**
 * The multikills as one line under the season's figures: the four kinds ("Double 19 · Triple 3 ·
 * Quadra 1 · Penta 0", PLAN S8a), every count in the same colour and weight (no kind is highlighted
 * for being rare), and the champions behind them one quiet link away at the line's end. One line on
 * a 375-393px phone; it wraps between counts, never inside one, only on the narrowest phones and at
 * large text. Total kills, which shared the line until 20 Nov 2026 and pushed it onto two lines on
 * those phones, is under the KDA (KillsTotal). The multikills add up Riot's counts over the same games
 * as the figures above. Whether every game has its counts is the page's status, never a mark here.
 * A count no game has yet is a dash, never 0. Screen readers get a heading, with whether the counts
 * come from only some of the games.
 */
function KillsBand({ m, byChampionHref }: { m: MultikillSummary; byChampionHref: string }) {
  const unknown = m.counted === 0;
  const partial = !unknown && m.counted < m.games;
  // What screen readers hear with the heading: whether the counts come from only some of the games.
  const notes = [partial ? `counted in ${formatCount(m.counted)} of ${formatCount(m.games)} games` : null].filter(Boolean);
  const kinds: Record<keyof MultikillCounts, string> = { double: "Double", triple: "Triple", quadra: "Quadra", penta: "Penta" };
  const spoken: Record<keyof MultikillCounts, string> = { double: "Double kills", triple: "Triple kills", quadra: "Quadra kills", penta: "Pentakills" };
  const notYet = (
    <>
      <span aria-hidden>—</span>
      <span className="sr-only">not counted yet</span>
    </>
  );
  const counts: { key: string; label: string; spoken: string; value: React.ReactNode; muted: boolean; testId: string }[] = [
    ...MULTIKILL_KINDS.map((k) => ({ key: k.key, label: kinds[k.key], spoken: spoken[k.key], value: unknown ? notYet : formatCount(m[k.key]), muted: unknown, testId: `multikill-${k.key}` })),
  ];
  return (
    <section aria-labelledby="multikills-heading" className="border-t border-border/70" data-testid="multikills" data-coverage={unknown ? "none" : partial ? "partial" : "complete"}>
      <h3 id="multikills-heading" className="sr-only">
        Multikills{notes.length ? ` (${notes.join("; ")})` : ""}
      </h3>
      <div className="flex items-center gap-x-2 px-3 py-1.5 @min-[34rem]/perf:px-5 ws-short:px-3 ws-short:py-1" data-testid="multikill-tiles">
        <dl className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-sm">
          {counts.map((c, i) => (
            <div key={c.key} className="flex min-w-0 flex-wrap items-baseline gap-x-1" data-testid={c.testId}>
              <dt className="text-xs text-fg-muted">
                <span aria-hidden>{c.label}</span>
                <span className="sr-only">{c.spoken}</span>
              </dt>
              <dd className={cn("font-semibold tabular-nums", c.muted ? "text-fg-subtle" : "text-fg")}>
                <span data-testid={`${c.testId}-value`}>{c.value}</span>
                {/* The separator ends a line where the line wraps, never starts the next. */}
                {i < counts.length - 1 ? (
                  <span aria-hidden className="ms-1.5 font-normal text-fg-subtle">
                    ·
                  </span>
                ) : null}
              </dd>
            </div>
          ))}
        </dl>
        {/* A small link; on touch screens a 44px target (as wide as a finger, the area above and below the line). */}
        <Link href={byChampionHref} className="touch-target ms-auto inline-flex min-h-6 items-center justify-end gap-0.5 whitespace-nowrap rounded-md text-xs font-medium text-fg-muted transition-colors hover:text-accent focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:min-w-11" aria-label="Multikills by champion, in Champion Stats" data-testid="multikills-by-champion">
          {/* The words from 34rem of card; on a phone the chevron alone, leaving the counts the line. */}
          <span className="@max-[34rem]/perf:sr-only">By champion</span> <ChevronRight className="h-3.5 w-3.5" aria-hidden />
        </Link>
      </div>
    </section>
  );
}

/**
 * Total kills over the same games, under the KDA's kills, deaths and assists per game (the win rate
 * beside it has its record bar there, so the row is no taller). Each game's own kill count, added
 * up; from only some of the games when not every game has its details, which screen readers hear.
 */
function KillsTotal({ perf }: { perf: PerformanceSummary }) {
  if (perf.totalKills === null) return null;
  const partial = perf.detailedGames < perf.games;
  return (
    <span className="block" data-testid="stat-total-kills">
      <span className="font-semibold text-fg tabular-nums" data-testid="stat-total-kills-value">
        {formatCount(perf.totalKills)}
      </span>{" "}
      {perf.totalKills === 1 ? "kill" : "kills"}
      {partial ? <span className="sr-only">{`, counted in ${formatCount(perf.detailedGames)} of ${formatCount(perf.games)} games`}</span> : null}
    </span>
  );
}

/** The season's figures as one card (see above), labelled by Season performance's heading. */
function PerformanceCard({ data, basePath }: { data: PlayerOverviewData; basePath: string }) {
  const rec = data.summary.record;
  const perf = data.summary.performance;
  const kda = perf.detailedGames ? (
    <>
      {fmt.one(perf.kills)} / {fmt.one(perf.deaths)} / {fmt.one(perf.assists)}
      {/* "per game" said by the label's tip in the short form, where the line sits beside the number. */}
      <span className="@max-[34rem]/perf:hidden ws-short:hidden"> per game</span>
      {perf.perfectKda ? " · no deaths" : ""}
      <KillsTotal perf={perf} />
    </>
  ) : rec.games ? (
    "details not collected yet"
  ) : undefined;
  return (
    <section aria-labelledby="season-stats" className="@container/perf relative h-full overflow-hidden rounded-card border border-border bg-surface panel-featured" data-testid="season-figures">
      {/* The brand's line along the top edge (panel-featured adds a faint wash of its light in the corner): the card the page leads with. */}
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-accent/80 via-accent-2/60 to-transparent" />
      <div className={cn("grid grid-cols-3 divide-x divide-border/60", BAND_COLUMNS)} data-testid="season-headline">
        <Headline label="Win rate" value={rec.winRate === null ? "—" : percent(rec.winRate, 0)} sub={rec.games ? `${rec.wins}W ${rec.losses}L` : "No games yet"} tone={winRateTone(rec.winRate, rec.games, WIN_RATE_MIN_GAMES.season)} testId="stat-winrate" className={BAND_FIRST}>
          <RecordBar wins={rec.wins} losses={rec.losses} />
        </Headline>
        <Headline label="KDA" value={fmt.kda(perf)} sub={kda} info="Kills plus assists for each death, across all these games." tone={perf.kdaRatio === null ? "muted" : "plain"} testId="stat-kda" className={BAND_SECOND} />
        <Headline label="Games" value={<span data-testid="season-record">{rec.games ? fmt.int(rec.games) : "—"}</span>} sub={rec.games ? `${data.topChampions.length} champion${data.topChampions.length === 1 ? "" : "s"}` : "No games yet"} tone={rec.games ? "plain" : "muted"} testId="stat-games" className={BAND_THIRD} />
      </div>
      <div className={cn("grid grid-cols-3 divide-x divide-border/60 border-t border-border/70 bg-bg/25", BAND_COLUMNS)} data-testid="season-supporting">
        <Supporting label="CS/min" value={fmt.csm(perf)} sub={rec.games ? "minions + monsters" : undefined} muted={perf.csPerMinute === null} testId="stat-cs" className={BAND_FIRST} />
        <Supporting label="Damage/min" value={fmt.int(perf.damagePerMinute)} sub={rec.games ? "to champions" : undefined} muted={perf.damagePerMinute === null} testId="stat-damage" className={BAND_SECOND} />
        <Supporting label="Vision score" value={fmt.int(perf.visionPerGame)} sub={rec.games ? "per game" : undefined} info="Riot's vision score per game: points for placing and clearing wards and spotting enemies." muted={perf.visionPerGame === null} testId="stat-vision" className={BAND_THIRD} />
      </div>
      {/* The kills over the same games; per champion in Champion Stats (same filters, sorted by multikills). */}
      {rec.games > 0 ? <KillsBand m={data.summary.multikills} byChampionHref={`${basePath}/champions?${statsQuery({ season: data.filter.season, mode: data.filter.mode, role: data.filter.role, accountId: data.filter.accountId }, { sort: "multikills" })}`} /> : null}
      {rec.games === 0 && data.filter.mode !== "all" && data.modes.elsewhere.length ? (
        <div className="border-t border-border/70 px-3 pb-3 @min-[34rem]/perf:px-5">
          <ModeElsewhere basePath={basePath} filter={data.filter} elsewhere={data.modes.elsewhere} />
        </div>
      ) : null}
    </section>
  );
}

/*
  The Overview's dashboard, under Season performance's heading (whose filters and Refresh govern
  the season's card, recent form and the pools). The window and the dashboard's own width decide
  the arrangement (a container query, so the sidebar is allowed for):
    2×2 (a window 1440px or wider, and a dashboard of 68rem or more: 1440 with the sidebar open and
                   wider; the owner's choice of 8 Nov 2026, never forced onto smaller screens)
                   the season's card beside a rail of 40% of the dashboard within 20–30rem (28rem at
                   1440 with the sidebar open, 30rem wider): Ranked progress, then Recent form under
                   it (the owner's order of 23 Nov 2026, Release 16: Ranked progress above Recent
                   form), the rail's top level with the season's card; under the card the champion
                   pools. Without Ranked progress, the 58rem arrangement below stays;
    wide (58rem+)  the season's card and, beside it, Ranked progress (or Recent form where there is no
                   Ranked progress), each at its own height; under them Recent form across the whole
                   width, then the champion pools across the whole width;
    narrower       one column in that same order.
  The markup's order (a phone's, and a screen reader's) is always season, ranked, form, pools: Ranked
  progress takes the place Recent form had, and Recent form the place Ranked progress had.
  A card without data is left out (fewer than five games: no recent form; no linked account: no
  ranked progress), and the others close up: nothing is padded out to keep a shape.
*/
const GRID_2X2 = "min-[90rem]:@min-[68rem]/ov:grid-cols-[minmax(0,1fr)_clamp(20rem,40%,30rem)]";
/*
  The one-screen workspace (docs/RESPONSIVE.md, "Profile Overview"; the owner's requirement of 28 Nov 2026, every desktop
  page one screen): from a 1280px window the 2×2 with every side card, its grid the window's remaining height (an invisible
  frame). The season's card at the top left, the pools under it as tall as what they hold (their pages: profile-editor.tsx,
  as many rows as fit above the window's foot; fit, don't fill: 30 Nov 2026, the page's background under a short pool), the
  rail of Ranked progress over Recent form (or Recent form alone) beside them, its own height. Without a side card, one
  column: the season, then the pools. Outside the workspace: the arrangements above, as ever.
*/
const WS_GRID = "ws:min-h-0 ws:flex-1 ws:grid-rows-[auto_minmax(0,1fr)] ws:gap-3.5 ws-short:gap-3";
// Under 46rem (the short form) the rail is at most 26rem: Ranked progress keeps its controls on its title's line (from 24rem
// inside) and draws its narrow chart (under 25.5rem: 6rem tall).
const WS_GRID_SIDE = "ws:grid-cols-[minmax(0,1fr)_clamp(20rem,40%,30rem)]! ws-short:grid-cols-[minmax(0,1fr)_clamp(20rem,40%,26rem)]!";
const WS_PERF = "ws:col-start-1 ws:row-start-1 ws:self-start";
const WS_RAIL = "ws:col-start-2 ws:row-span-2 ws:row-start-1 ws:flex ws:min-w-0 ws:flex-col ws:gap-3.5 ws:self-start ws-short:gap-3";
const WS_POOLS = "ws:col-span-1! ws:col-start-1 ws:row-start-2 ws:self-start";
function OverviewDashboard({ perf, form, ranked, pools }: { perf: React.ReactNode; form?: React.ReactNode; ranked?: React.ReactNode; pools?: React.ReactNode }) {
  // The card beside the season's (Ranked progress, else Recent form), and the one across the width under them (Recent form, with Ranked progress beside the card).
  const side = !!(ranked ?? form);
  const wide = side ? "@min-[58rem]/ov:col-span-2" : undefined;
  // 2×2: only with ranked progress (else the 58rem arrangement stays); the pools go under the
  // season's card, ranked progress and recent form into the rail. The classes are written out whole,
  // for Tailwind to find them.
  const two = !!ranked;
  return (
    <div className="@container/ov ws:flex ws:min-h-0 ws:flex-1 ws:flex-col" data-testid="overview-dashboard">
      {/* In the 2×2 the rail (ranked progress, then recent form straight under it) spans both rows:
          ranked progress ends at its content and recent form follows it, whatever the season card's
          height; the second row takes whatever height the rail has beyond that card, so the card never
          stretches. No card is stretched to even the columns (a Ranked progress filled to the pools'
          end, 23 Nov 2026, made a few LP look like a swing: the UX review of Release 13); the rail is
          balanced by its own data instead: in the 2×2 Recent form, the rail's last card, lists the
          three champions played most in its games (RecentChampions: as many of the three as the window's
          height holds, "and N more" for any left out), and a primary pool of more than six shows its first five
          (PRIMARY_POOL_TOP), so at 1440 × 900, 1920 × 950 and 1920 × 1080 the whole Overview is on the
          first screen (Release 16). Elsewhere the rail's box is display:contents, so its cards are the
          grid's own items. */}
      <div className={cn("grid grid-cols-[minmax(0,1fr)] items-start gap-3 sm:gap-4 min-[90rem]:@min-[68rem]/ov:gap-3.5", side && "@min-[58rem]/ov:grid-cols-[minmax(0,1fr)_minmax(18rem,21rem)]", two && GRID_2X2, two && "min-[90rem]:@min-[68rem]/ov:grid-rows-[auto_1fr]", WS_GRID, side && WS_GRID_SIDE)}>
        <div className={cn("min-w-0 self-stretch", two && "min-[90rem]:@min-[68rem]/ov:col-start-1 min-[90rem]:@min-[68rem]/ov:row-start-1 min-[90rem]:@min-[68rem]/ov:self-start", WS_PERF)}>{perf}</div>
        <div className={cn("contents", two && "min-[90rem]:@min-[68rem]/ov:col-start-2 min-[90rem]:@min-[68rem]/ov:row-span-2 min-[90rem]:@min-[68rem]/ov:row-start-1 min-[90rem]:@min-[68rem]/ov:flex min-[90rem]:@min-[68rem]/ov:min-w-0 min-[90rem]:@min-[68rem]/ov:flex-col min-[90rem]:@min-[68rem]/ov:gap-3.5 min-[90rem]:@min-[68rem]/ov:self-start", side && WS_RAIL)}>
          {ranked ? (
            <div className="min-w-0 self-start min-[90rem]:@min-[68rem]/ov:self-auto ws:self-auto" data-testid="overview-ranked">
              {ranked}
            </div>
          ) : null}
          {form ? (
            <div className={cn("min-w-0", ranked ? wide : "self-start ws:self-auto")} data-testid="overview-form">
              {form}
            </div>
          ) : null}
        </div>
        {pools ? <div className={cn("min-w-0", wide, two && "min-[90rem]:@min-[68rem]/ov:col-span-1 min-[90rem]:@min-[68rem]/ov:col-start-1 min-[90rem]:@min-[68rem]/ov:row-start-2 min-[90rem]:@min-[68rem]/ov:self-start", WS_POOLS)} data-testid="overview-pools">{pools}</div> : null}
      </div>
    </div>
  );
}

/** Which games the figures count, in words: "All champions · All accounts · Season 2026 · All supported games". */
export function scopeLabel(data: PlayerOverviewData, nameOf: (id: string) => string): string {
  const f: StatsFilter = data.filter;
  return [
    f.scope === "champion" && f.championId ? nameOf(f.championId) : f.scope === "pool" ? (f.role ? `Configured ${ROLE_LABELS[f.role]} champions` : "Configured champions") : "All champions",
    f.role ? `played ${ROLE_LABELS[f.role]}` : "all roles",
    f.accountId ? (data.accountOptions.find((a) => a.id === f.accountId)?.riotId ?? "one account") : data.accounts.length > 1 ? `all ${data.accounts.length} accounts` : data.accounts.length === 1 ? "linked account" : null,
    seasonLabel(data.season),
    seasonModeInfo(data.mode).label,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * The refinements in effect (role played, champions, account) in words, or null when there are
 * none: "Top · Rakan · Name#TAG". Recent form shows it, since the same filters narrow it.
 */
export function refinementLabel(data: PlayerOverviewData, nameOf: (id: string) => string): string | null {
  const f: StatsFilter = data.filter;
  const parts = [
    f.role ? ROLE_LABELS[f.role] : null,
    f.scope === "champion" && f.championId ? nameOf(f.championId) : f.scope === "pool" ? "Configured pool" : null,
    f.accountId ? (data.accountOptions.find((a) => a.id === f.accountId)?.riotId ?? "One account") : null,
  ].filter((p): p is string => !!p);
  return parts.length ? parts.join(" · ") : null;
}

/** What the Refine filters narrow on Overview (ranked progress and the champion pools keep their own scope). */
export const REFINE_SCOPE = "Applies to Season performance, its multikills and Recent form.";

/**
 * Season performance: the heading (what the figures count, with the page's data status beside it,
 * and the toolbar: the filters, then Refresh) over the Overview's dashboard (OverviewDashboard): the
 * season's card, recent form, ranked progress and the champion pools, which the same filters narrow
 * where they apply. By default it counts every champion, every linked account and every supported
 * mode this season. How complete the figures are is in the status, not in a banner.
 */
export function SeasonSummary({ data, basePath, championsById, status, refresh, form, ranked, pools }: { data: PlayerOverviewData; basePath: string; championsById: Record<string, PortraitChampion>; /** The page's data status (domain/data-status). */ status?: DataStatus | null; /** Offered to the player and to those who manage Riot accounts, where Riot can be asked. */ refresh?: DataRefreshTarget | null; /** Recent form's card, when there are enough games. */ form?: React.ReactNode; /** Ranked progress's card, when an account is linked. */ ranked?: React.ReactNode; /** The roles and champion pools. */ pools?: React.ReactNode }) {
  const nameOf = (id: string) => championsById[id]?.name ?? id;
  const champions = data.championOptions.map((c) => ({ id: c.id, name: nameOf(c.id), games: c.games, portraitUrl: championsById[c.id]?.portraitUrl }));
  return (
    // The one-screen workspace (docs/RESPONSIVE.md, "Profile Overview"): the section fills the window under the profile's tabs,
    // the dashboard the rest of it (its short form under 46rem: the season's figures and the rail's cards tighter).
    <WorkspaceSection as="div" short className="min-[90rem]:space-y-2.5 ws-short:gap-2" testId="season-summary">
      {/* The profile's one heading layout (as All Champions and Match History). */}
      <SectionHeader
        id="season-stats"
        title="Season performance"
        description={
          <p className="text-sm text-fg-muted" data-testid="stats-population">
            {scopeLabel(data, nameOf)}
          </p>
        }
        statusAfterText
        toolbarBesideScope
        scopeBesideTitle
        status={status ? <DataStatusNote status={status} refresh={refresh} /> : null}
        refresh={status ? <RefreshButton status={status} refresh={refresh} /> : null}
        controls={<OverviewFilters basePath={basePath} filter={data.filter} seasons={data.seasons} currentSeason={data.currentSeason} champions={champions} accounts={data.accountOptions} modeCounts={data.modes.counts} refineScope={REFINE_SCOPE} />}
      />
      <OverviewDashboard perf={<PerformanceCard data={data} basePath={basePath} />} form={form} ranked={ranked} pools={pools} />
    </WorkspaceSection>
  );
}
