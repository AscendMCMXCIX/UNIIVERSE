import type { RowProps } from "@/components/ui/paged-list";
import * as React from "react";
import type { Role } from "@/domain/roles";
import type { CardLook } from "@/domain/card-style";
import type { ProficiencyTier } from "@/domain/proficiency";
import { WIN_RATE_MIN_GAMES, WIN_RATE_TONE_CLASS, winRateSampleNote, winRateTone } from "@/domain/stats/win-rate";
import { SampleNote } from "./sample-note";
import { ChampionPortrait, type PortraitChampion } from "@/components/champion-portrait";
import { RoleIcon } from "@/components/role-icon";
import { cn } from "@/lib/cn";
import { CardAvatar, CardName, CardTagline } from "./card-look";
import { RankInline, type CompactRank } from "./rank-emblem";
import { RoleStatusBadge } from "./role-status-badge";
import { TierBadge } from "./tier-badge";
import { formatCompactCount, formatCount } from "@/lib/format";

/*
  The pieces every player card is made of, so the Team card, its detail panel, the Players
  roster and the Card Studio preview read as one object: the role chip, the identity block
  (avatar, tagline, name, rank, role status), the season figures, a small pool preview and the
  full pool rows. Each page arranges them for its purpose; the pieces themselves look the same.
*/

/**
 * The role chip in the card's top-left corner. `labelClassName` goes on the role's name: the Team
 * card hides it to the eye (sr-only, so it stays the chip's text for screen readers) where the card
 * is too narrow for it, leaving the role's icon.
 */
export function CardRoleChip({ role, label, className, labelClassName }: { role: Role | null; label: string; className?: string; labelClassName?: string }) {
  return (
    // The role's name in sentence case ("Top", "Support": Release 19, the owner's decision D4), its chip and icon as approved.
    <span className={cn("inline-flex items-center gap-1.5 rounded-full bg-bg/85 px-3 py-1 text-sm font-semibold text-fg", className)} data-testid="assigned-role">
      {role ? (
        <span style={{ color: "var(--card-accent)" }} className="inline-flex">
          <RoleIcon role={role} className="h-4 w-4" decorative />
        </span>
      ) : (
        <span style={{ color: "var(--card-accent)" }} aria-hidden>
          ●
        </span>
      )}{" "}
      <span className={labelClassName} data-testid="assigned-role-label">
        {label}
      </span>
    </span>
  );
}

// The name's size on a card: one step up from a 17rem card.
const NAME_SIZE = "text-lg leading-tight @min-[17rem]/card:text-xl";
// A slot sized by its own content and by its row-mates' (align), stacked in one cell: the row-mates
// count only where cards stand side by side (the lineup from @xl), up to two lines.
const SLOT = "grid min-w-0 [&>*]:col-start-1 [&>*]:row-start-1";
const SIZERS = "invisible hidden max-h-[2lh] overflow-hidden @xl/lineup:grid [&>*]:col-start-1 [&>*]:row-start-1";

/**
 * The player's identity at the foot of a card's artwork, the same block on every card (Team, its
 * substitutes, the public page, the Studio and setup previews), in a fixed order:
 * 1. the picture ("You" as a tag on it), with the player's social links on the same row at its far
 *    end: their own place, on a row the name never shares;
 * 2. the name, across the card's whole width, never cut (CardName);
 * 3. the rank, the role status and any other label (the back's "Sub"), wrapping as a group, so no
 *    label is ever cut or drawn over another;
 * 4. the tagline, wrapping (CardTagline).
 * Every row takes the room it needs and the block grows upward into the artwork, shaded by
 * CardArtLayer's `foot` scrim, so it stays readable whatever darkness the player chose. Sizes follow
 * the card's own width (its `@container/card`), not the screen: a narrow card (five across on a
 * desktop) keeps the same order at a smaller size, and from 17rem the name, tagline, labels and
 * icons each take a step up. Nothing is shrunk to fit: a long name or tagline takes another line.
 *
 * `align` (the Team lineup): everyone who can appear in the lineup, starters and substitutes. Where
 * the cards stand side by side, each card's name and tagline take as much height as the tallest
 * of theirs (up to two lines each; drawn invisibly behind its own), so a name that wraps or a
 * tagline that one player has never lifts that card's picture, name and labels above the others'.
 * No room is kept that nobody needs: with every name on one line, names take one line. The tagline
 * comes last, so room kept for one sits at the block's foot, not between the name and its rank.
 *
 * `layout="side"` (the Team player window's header, not a card): the picture beside the same rows.
 * `showRank={false}` leaves the rank out entirely (not "Unranked"): for viewers who may not see the
 * player's statistics.
 */
export function CardIdentity({ look, name, avatarUrl, rank, showRank = true, isYou = false, status, role, size = "lg", nameClassName, tag, social, layout = "stack", align, phoneSide = false }: { look: CardLook | null | undefined; name: string; avatarUrl: string | null; rank: CompactRank | null; showRank?: boolean; isYou?: boolean; status?: "main" | "off" | null; role?: Role | null; size?: "md" | "lg"; nameClassName?: string; /** One more label after the role status (the Team card's substitute side). */ tag?: React.ReactNode; /** The player's social icons (CardSocialIcons), on the picture's row. */ social?: React.ReactNode; layout?: "stack" | "side"; /** Everyone the lineup can show, to keep cards side by side level. */ align?: ReadonlyArray<{ name: string; look: CardLook }>; /** The members' Team lineup on a phone (its track: under 36rem of lineup): the picture beside the name and labels, a shorter card (PHONE_SIDE); "control": the card has one control in its corner, which the name keeps clear of. */ phoneSide?: boolean | "control" }) {
  const avatar = (
    <span className="relative shrink-0">
      {/* Under 12rem of card (five across from a 56rem lineup; larger text on a phone) the picture is 44px, so three links still share its row; 44px too beside the name on a phone (PHONE_SIDE). */}
      <CardAvatar look={look} name={name} src={avatarUrl} size={size} className={size === "lg" ? cn("@max-[12rem]/card:[&>*]:size-11", phoneSide && "@max-xl/lineup:@min-[15rem]/card:[&>*]:size-11") : undefined} />
      {isYou ? (
        // "You" in sentence case, as the Leaderboards' badge (Release 19, D4).
        <span className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 rounded-full bg-accent px-1.5 text-2xs font-bold leading-4 text-bg shadow-sm shadow-black/40" data-testid="card-you">
          You
        </span>
      ) : null}
    </span>
  );
  const shade = "[text-shadow:0_1px_2px_rgb(0_0_0/0.75),0_0_10px_rgb(0_0_0/0.45)]";
  const nameLine = <CardName look={look} name={name} className={cn(NAME_SIZE, "text-fg", shade, nameClassName)} />;
  const taglineShade = "mt-1.5 [text-shadow:0_1px_2px_rgb(0_0_0/0.7)]";
  const labels =
    showRank || (status && role) || tag ? (
      <span className="mt-2 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-fg-muted @min-[17rem]/card:gap-x-2 @min-[17rem]/card:text-sm" data-testid="card-fit">
        {showRank ? <RankInline rank={rank} /> : null}
        {status && role ? <RoleStatusBadge status={status} role={role} className="@min-[17rem]/card:text-xs" /> : null}
        {tag}
      </span>
    ) : null;
  // Drawn over the card's own link or button, so the Team card's turn fades it with the face (data-card-overlay).
  const links = social ? (
    <span className="ml-auto flex min-w-0 justify-end" data-testid="card-identity-social" data-card-overlay>
      {social}
    </span>
  ) : null;
  const taglines = align?.some((m) => m.look.style.identity.tagline) ?? false;
  const nameSlot = align?.length ? (
    <span className={SLOT}>
      {nameLine}
      <span aria-hidden className={cn(SIZERS, NAME_SIZE)}>
        {align.map((m, i) => (
          <CardName key={i} look={m.look} name={m.name} decorative />
        ))}
      </span>
    </span>
  ) : (
    nameLine
  );
  const taglineSlot = taglines ? (
    <span className={SLOT}>
      <CardTagline look={look} className={taglineShade} />
      <span aria-hidden className={cn(SIZERS, "mt-1.5 text-xs leading-snug @min-[17rem]/card:text-sm")}>
        {align!.map((m, i) => (
          <CardTagline key={i} look={m.look} decorative />
        ))}
      </span>
    </span>
  ) : (
    <CardTagline look={look} className={taglineShade} />
  );
  if (layout === "side")
    return (
      <span className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 sm:gap-x-4" data-testid="card-identity" data-layout="side">
        {avatar}
        <span className="flex min-w-0 flex-col">
          {nameLine}
          {labels}
          <CardTagline look={look} className={taglineShade} />
          {links ? <span className="mt-2 flex">{links}</span> : null}
        </span>
      </span>
    );
  const side = phoneSide ? PHONE_SIDE : null;
  return (
    <span className={cn("flex min-w-0 flex-col", side?.root)} data-testid="card-identity" data-layout="stack">
      {/* The links wrap under the picture only where the two cannot share the row. */}
      <span className={cn("mb-2.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-2", side?.row)}>
        {avatar}
        {links}
      </span>
      {side ? <span className={cn(side.name, phoneSide === "control" && side.nameRoom)}>{nameSlot}</span> : nameSlot}
      {side ? <span className={side.labels}>{labels}</span> : labels}
      {side ? <span className={side.rest}>{taglineSlot}</span> : taglineSlot}
    </span>
  );
}

/**
 * The members' Team card on a phone, while the lineup is a track (under 36rem of lineup, its
 * `@container/lineup`): the picture (44px) beside the name, the labels and the tagline under the
 * name, so the card is 60–70px shorter and the whole first card fits 393 × 659 and 375 × 667
 * (docs/MOBILE.md, "Team Overview on a phone"; UM.T1). The grid's cells: the picture's row gives way
 * (display: contents) and the picture spans the rows. The social links are in the player's window
 * there, one tap away: beside the name they left it a few letters on a 375px phone. A card with
 * two controls (your own, with a substitute) keeps the stack. Wider lineups (a tablet, a desktop, a phone held sideways) keep the stack,
 * and so does a card under 15rem (larger text: beside the picture the name would have a few letters a line).
 */
const PHONE_SIDE = {
  root: "@max-xl/lineup:@min-[15rem]/card:grid @max-xl/lineup:@min-[15rem]/card:grid-cols-[auto_minmax(0,1fr)] @max-xl/lineup:@min-[15rem]/card:items-center @max-xl/lineup:@min-[15rem]/card:gap-x-3",
  row: "@max-xl/lineup:@min-[15rem]/card:contents @max-xl/lineup:@min-[15rem]/card:[&>:first-child]:row-span-3 @max-xl/lineup:@min-[15rem]/card:[&>:first-child]:self-center @max-xl/lineup:@min-[15rem]/card:[&>[data-testid=card-identity-social]]:hidden",
  name: "min-w-0 @max-xl/lineup:@min-[15rem]/card:col-start-2 @max-xl/lineup:@min-[15rem]/card:row-start-1",
  /** Clear of the card's corner control (the turn control or Customise: 44px on touch) at its right end. */
  nameRoom: "@max-xl/lineup:@min-[15rem]/card:pr-12",
  labels: "min-w-0 @max-xl/lineup:@min-[15rem]/card:col-start-2 @max-xl/lineup:@min-[15rem]/card:row-start-2 @max-xl/lineup:@min-[15rem]/card:[&>[data-testid=card-fit]]:mt-1",
  rest: "min-w-0 @max-xl/lineup:@min-[15rem]/card:col-start-2 @max-xl/lineup:@min-[15rem]/card:row-start-3",
} as const;

export interface SeasonFigures {
  games: number;
  winRate: number | null;
  kda: number | null;
  csPerMinute: number | null;
  visionPerGame: number | null;
}

/** The season figures a card can show (Team cards have the record and per-game K/D/A too). */
export interface CardSeason extends SeasonFigures {
  wins?: number | null;
  losses?: number | null;
  kills?: number | null;
  deaths?: number | null;
  assists?: number | null;
}

/**
 * The card's season in its role, as one block that continues the artwork: the win rate leads (with
 * the record and a win/loss bar), then KDA (with kills / deaths / assists per game) and CS per minute
 * (average vision for Support). A player with no game in the role this season gets a short, plain
 * note instead of a row of dashes; nothing is estimated. `placeholder` (Card Studio, where the
 * opener did not load figures) keeps the shape with dashes.
 *
 * On a card narrower than 12.5rem (five across a 1366px laptop with the sidebar open) one row of
 * three cannot hold the figures (its middle column shrank to a few pixels and drew "KDACS/MIN"):
 * there the win rate keeps the left with its record, and KDA and CS/min (vision) stand one above
 * the other on the right, each its label over its figure. Same figures, same order.
 *
 * Narrower than 9rem, which only larger text makes (a phone's card at 175% on 320px, 200% up to
 * 393px; every card at the usual size is 10.4rem or wider: five across a 56rem lineup), the right-hand column cannot hold its
 * labels either: "CS/MIN" ran past the card at 175% on 320px and KDA and the vision figure were cut
 * at 200%. There KDA and CS/min (vision) move under the win rate, side by side where the two fit
 * and one above the other where they do not, all on the left; the wins bar keeps at least 2rem,
 * with the game count under it when the two do not fit on one line. Still the same figures, in the
 * same order.
 */
/**
 * A space round the K/D/A line's slashes: dropped in the one-screen workspace where the three figures stand closest
 * (cards of 14.5 to 17.5rem). Outside the gate the line is as it was (docs/RESPONSIVE.md, "One-screen desktop pages").
 */
const KDA_SPACE = "ws:@min-[14.5rem]/card:@max-[17.5rem]/card:hidden";
/** The season block's sides there: 8px, not 12 (with the spaces gone, the line needs 195px of the 199 a folded 1366 window's card leaves). */
const KDA_TIGHT_PAD = "ws:@min-[14.5rem]/card:@max-[17.5rem]/card:px-2";

export function CardPerformance({ season, support, roleLabel, placeholder = false }: { season: CardSeason | null; support: boolean; roleLabel: string; placeholder?: boolean }) {
  const games = season?.games ?? 0;
  if (!placeholder && games === 0)
    return (
      <div className="flex min-h-[5.5rem] flex-col items-center justify-center rounded-lg border border-dashed border-border-strong/60 bg-bg/40 px-3 py-3 text-center" data-testid="card-season" data-empty="true">
        <p className="text-sm font-medium text-fg-muted">No {roleLabel} games this season</p>
        <p className="mt-0.5 text-xs text-fg-subtle">Figures appear after their first {roleLabel} game.</p>
      </div>
    );
  const dash = "—";
  const wr = placeholder || season?.winRate == null ? null : season.winRate;
  const tone = WIN_RATE_TONE_CLASS[winRateTone(season?.winRate, games, WIN_RATE_MIN_GAMES.season)];
  const wins = season?.wins ?? null;
  const losses = season?.losses ?? null;
  const decided = (wins ?? 0) + (losses ?? 0);
  const per = (n: number | null | undefined) => (n == null ? "–" : n.toFixed(1));
  const kdaParts = season && season.kills != null && season.deaths != null && season.assists != null ? [per(season.kills), per(season.deaths), per(season.assists)] : null;
  // A figure's label in sentence case, secondary (Release 19, D4: the capitals were 11px and tertiary; label-text is the 12px floor on desktops).
  const label = "label-text block whitespace-nowrap";
  const sub = "block truncate text-2xs tabular-nums text-fg-subtle";
  // KDA and CS/min (vision) on a narrow card: one above the other in the right-hand column, each its
  // label over its figure, right-aligned (a label and figure side by side did not fit "VISION 79.3").
  // Under 9.75rem they flow under the win rate, aligned on the left like it: the right-hand column
  // holds "CS/MIN" (the widest label, nowrap) beside the win rate from 9.71rem of card, so between 9
  // and 9.75rem, where the flow began at 9rem, it ran up to 18px past the box (a 9.43rem card at 175%
  // on a 320px phone, 9.36rem at 175% on 360px before the carousel; e2e/large-text-lineup.spec.ts).
  const pair = "min-w-0 @max-[12.5rem]/card:col-start-2 @max-[12.5rem]/card:text-right @max-[9.75rem]/card:text-left";
  const figure = "text-lg font-semibold leading-tight tabular-nums text-fg @max-[12.5rem]/card:text-base";
  const narrowHidden = "@max-[12.5rem]/card:hidden";
  return (
    <div className={cn("rounded-lg bg-bg/55 px-3 pb-2.5 pt-2 ring-1 ring-inset ring-white/[0.06] @max-[12.5rem]/card:px-2.5", KDA_TIGHT_PAD)} data-testid="card-season">
      {/* One row, read left to right: how often they win, how they fight, how they farm (vision for
          Support). The outer figures take the room they need and KDA the rest, so nothing is cut off.
          A narrow card: the win rate on the left, KDA over CS/min (vision) on the right. Under 9.75rem:
          a line for the win rate, then KDA and CS/min (vision) wrapping as they fit. */}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-end gap-x-2.5 @min-[14.5rem]/card:@max-[17.5rem]/card:gap-x-1 @max-[12.5rem]/card:grid-cols-[auto_minmax(0,1fr)] @max-[12.5rem]/card:items-center @max-[12.5rem]/card:gap-x-2 @max-[12.5rem]/card:gap-y-1 @max-[9.75rem]/card:flex @max-[9.75rem]/card:flex-wrap @max-[9.75rem]/card:gap-x-3 @max-[9.75rem]/card:gap-y-1.5">
        <div className="min-w-0 @max-[12.5rem]/card:row-span-2 @max-[9.75rem]/card:basis-full">
          <dt className={label}>Win rate</dt>
          <dd className={cn("text-2xl font-bold leading-tight tabular-nums", wr === null ? "text-fg-muted" : tone)} data-testid="card-winrate">
            {wr === null ? dash : `${Math.round(wr * 100)}%`}
            <SampleNote note={winRateSampleNote(season?.winRate, games, WIN_RATE_MIN_GAMES.season)} />
          </dd>
          <dd className={sub}>{!placeholder && wins !== null && losses !== null ? `${wins}W ${losses}L` : "\u00a0"}</dd>
        </div>
        <div className={pair}>
          <dt className={label}>KDA</dt>
          <dd className={figure}>{placeholder || season?.kda == null ? dash : season.kda.toFixed(2)}</dd>
          {/* Kills / deaths / assists per game need about 4.5rem: on a card too narrow for them (five
              across a laptop screen) they stay in the hover text, for screen readers and in the
              player's window, instead of showing cut off. On a card from 14.5rem to 18rem (five
              across most desktops; 18rem since the 12px floor and Team's full column from 1920px)
              the three figures stand 4px apart instead of 10px, so the line fits whole there rather
              than ending in "…". */}
          {/* In the workspace, on cards of 14.5rem to 17.5rem (five across a 1648px window with the sidebar open, a 1366px
              one with it folded), the three figures also drop the spaces round their slashes and the block's sides come in
              to 8px: a support's two-figure assists ("2.1 / 4.4 / 14.2") ran 11px past the 80px column the Vision figure's
              "per game" leaves at 1648, 7px past 68px at 1366 folded, cut to "…" (the one-screen check of every truncation,
              28 Nov 2026). */}
          <dd className={cn(sub, narrowHidden)}>
            {placeholder || !kdaParts ? (
              "\u00a0"
            ) : (
              <>
                <span className="@max-[14.5rem]/card:sr-only">
                  <span className="sr-only">Average kills / deaths / assists: </span>
                  {kdaParts.map((v, i) => (
                    <React.Fragment key={i}>
                      {i ? (
                        <>
                          <span className={KDA_SPACE}> </span>/<span className={KDA_SPACE}> </span>
                        </>
                      ) : null}
                      {v}
                    </React.Fragment>
                  ))}
                </span>
                <span aria-hidden className="hidden @max-[14.5rem]/card:inline">
                  {"\u00a0"}
                </span>
              </>
            )}
          </dd>
        </div>
        {support ? (
          <div className={cn(pair, "text-right")}>
            <dt className={label}>Vision</dt>
            <dd className={figure} data-testid="card-vision">
              {placeholder || season?.visionPerGame == null ? dash : season.visionPerGame.toFixed(1)}
            </dd>
            <dd className={cn(sub, narrowHidden)}>per game</dd>
          </div>
        ) : (
          <div className={cn(pair, "text-right")}>
            <dt className={label}>CS/min</dt>
            <dd className={figure} data-testid="card-cs">
              {placeholder || season?.csPerMinute == null ? dash : season.csPerMinute.toFixed(1)}
            </dd>
            <dd className={cn(sub, narrowHidden)}>&nbsp;</dd>
          </div>
        )}
      </dl>
      {/* Wins against losses (the proportion only, no target line) and the sample beside it. Under
          9rem the bar keeps 2rem (the count left it none at 200% on 320px), the count wrapping under it. */}
      <div className="mt-1.5 flex items-center gap-2 @max-[9rem]/card:flex-wrap @max-[9rem]/card:gap-y-1">
        <span className="flex h-1 flex-1 overflow-hidden rounded-full bg-bad/25 @max-[9rem]/card:min-w-8" aria-hidden>
          {decided > 0 ? <span className="h-full rounded-full bg-good/80" style={{ width: `${((wins ?? 0) / decided) * 100}%` }} /> : null}
        </span>
        <span className="shrink-0 text-2xs tabular-nums text-fg-muted">
          <span className="font-semibold text-fg">{placeholder ? dash : games}</span> game{games === 1 ? "" : "s"}
        </span>
      </div>
    </div>
  );
}

/** A pool champion as a card shows it: the champion, and its season in the role when the viewer may see it. */
export interface CardPoolChampion extends PortraitChampion {
  games?: number | null;
  winRate?: number | null;
  tierLabel?: string | null;
}

/**
 * The card's champion pool for its role: the first choice featured (portrait, name and its season
 * in the role), then the rest of the pool in order, as many as fit, with the pool's size. A role
 * without champions says so plainly.
 *
 * The first choice never shrinks, so on a card narrower than 9.75rem, which only larger text makes,
 * it ran past the card ("Nauti", "12 gam" at 200% on a 320px phone). There it may shrink: its name
 * and line go under the portrait when the three do not fit side by side, and wrap at their spaces
 * instead of being cut. Where they fit, nothing moves.
 */
export function CardPool({ champions, roleLabel, showFigures = true, testId = "pool-preview" }: { champions: CardPoolChampion[]; roleLabel: string; showFigures?: boolean; testId?: string }) {
  const [first, ...rest] = champions;
  if (!first)
    return (
      <div className="rounded-lg border border-dashed border-border-strong/60 px-3 py-2.5 text-center text-xs text-warn" role="group" aria-label={`${roleLabel} champion pool`} data-testid={testId}>
        No {roleLabel} champions chosen yet
      </div>
    );
  const games = first.games ?? 0;
  // The "·" held to the words either side of it by no-break spaces: where the line wraps (a narrow
  // card at larger text) it never ends a line ("14 games ·" over "29%" at 200% on a 320px phone) or
  // starts one, as on Recent form.
  const firstLine = !showFigures ? "First choice" : games > 0 ? `${games} game${games === 1 ? "" : "s"}${first.winRate != null ? ` · ${Math.round(first.winRate * 100)}%` : ""}` : (first.tierLabel ?? "No games this season");
  return (
    <div className="flex min-w-0 items-center gap-2.5" role="group" aria-label={`${roleLabel} champion pool, in order of preference`} data-testid={testId} data-card-pool>
      <span className="flex min-w-0 shrink-0 items-center gap-2 @max-[9.75rem]/card:shrink @max-[9.75rem]/card:flex-wrap" data-testid="pool-first">
        <ChampionPortrait champion={first} size="md" className="ring-1 ring-[color:var(--card-accent)]/50" />
        <span className="min-w-0 max-w-[7.5rem]">
          <span className="block truncate text-sm font-semibold leading-tight text-fg @max-[9.75rem]/card:whitespace-normal">{first.name}</span>
          <span className="block truncate text-2xs text-fg-subtle tabular-nums @max-[9.75rem]/card:whitespace-normal">{firstLine}</span>
        </span>
      </span>
      {rest.length ? (
        <span className="@container ml-auto flex min-w-0 flex-1 justify-end">
          <span className="flex min-w-0 items-center gap-1">
            {rest.slice(0, 5).map((c, i) => (
              <span key={c.id} className={cn("shrink-0", REST_HIDDEN[i])}>
                <ChampionPortrait champion={c} size="xs" />
              </span>
            ))}
          </span>
        </span>
      ) : null}
    </div>
  );
}

// The rest of the pool beside the first choice: portrait i (1.75rem each, 0.25rem apart) is dropped whole when it no longer fits.
const REST_HIDDEN = ["@max-[1.75rem]:hidden", "@max-[3.75rem]:hidden", "@max-[5.75rem]:hidden", "@max-[7.75rem]:hidden", "@max-[9.75rem]:hidden"];

// With `fit`, portrait i (2.25rem each, 0.25rem apart) is dropped whole when the preview is narrower than i + 1 portraits.
const FIT_HIDDEN = ["", "@max-[4.75rem]:hidden", "@max-[7.25rem]:hidden", "@max-[9.75rem]:hidden", "@max-[12.25rem]:hidden", "@max-[14.75rem]:hidden", "@max-[17.25rem]:hidden"];

// With `fit="count"`, portraits (2.25rem, 0.25rem apart) and a count of the same size: k portraits and
// the count need 2.5k + 2.25rem, a whole pool of n needs 2.5n - 0.25rem. Portrait j (from 0) shows from
// 2.5j + 4.75rem wide, so it always leaves room for the count; the count after k portraits shows from
// 2.5k + 2.25rem until the next portrait fits. A pool's last portrait shows with the one before it,
// once the whole pool fits: a count would take its place, so "+1" never shows.
const PORTRAIT_FROM = ["@max-[4.75rem]/pool:hidden", "@max-[7.25rem]/pool:hidden", "@max-[9.75rem]/pool:hidden", "@max-[12.25rem]/pool:hidden", "@max-[14.75rem]/pool:hidden", "@max-[17.25rem]/pool:hidden", "@max-[19.75rem]/pool:hidden", "@max-[22.25rem]/pool:hidden", "@max-[24.75rem]/pool:hidden", "@max-[27.25rem]/pool:hidden", "@max-[29.75rem]/pool:hidden", "@max-[32.25rem]/pool:hidden", "@max-[34.75rem]/pool:hidden", "@max-[37.25rem]/pool:hidden"];
// The count after k portraits; after the last one drawn (a pool longer than PORTRAIT_FROM), at any width beyond.
const COUNT_AFTER = ["@max-[4.75rem]/pool:grid", "@min-[4.75rem]/pool:@max-[7.25rem]/pool:grid", "@min-[7.25rem]/pool:@max-[9.75rem]/pool:grid", "@min-[9.75rem]/pool:@max-[12.25rem]/pool:grid", "@min-[12.25rem]/pool:@max-[14.75rem]/pool:grid", "@min-[14.75rem]/pool:@max-[17.25rem]/pool:grid", "@min-[17.25rem]/pool:@max-[19.75rem]/pool:grid", "@min-[19.75rem]/pool:@max-[22.25rem]/pool:grid", "@min-[22.25rem]/pool:@max-[24.75rem]/pool:grid", "@min-[24.75rem]/pool:@max-[27.25rem]/pool:grid", "@min-[27.25rem]/pool:@max-[29.75rem]/pool:grid", "@min-[29.75rem]/pool:@max-[32.25rem]/pool:grid", "@min-[32.25rem]/pool:@max-[34.75rem]/pool:grid", "@min-[34.75rem]/pool:@max-[37.25rem]/pool:grid", "@min-[37.25rem]/pool:grid"];
// The same for size "xs" (a Players row): portraits of 1.75rem, 0.25rem apart, so a 2rem stride. k
// portraits and the count need 2k + 1.75rem, a whole pool of n 2n - 0.25rem; portrait j shows from
// 2j + 3.75rem. Written out whole, as Tailwind only sees whole class names.
const PORTRAIT_FROM_XS = ["@max-[3.75rem]/pool:hidden", "@max-[5.75rem]/pool:hidden", "@max-[7.75rem]/pool:hidden", "@max-[9.75rem]/pool:hidden", "@max-[11.75rem]/pool:hidden", "@max-[13.75rem]/pool:hidden", "@max-[15.75rem]/pool:hidden", "@max-[17.75rem]/pool:hidden", "@max-[19.75rem]/pool:hidden", "@max-[21.75rem]/pool:hidden", "@max-[23.75rem]/pool:hidden", "@max-[25.75rem]/pool:hidden", "@max-[27.75rem]/pool:hidden", "@max-[29.75rem]/pool:hidden"];
const COUNT_AFTER_XS = ["@max-[3.75rem]/pool:grid", "@min-[3.75rem]/pool:@max-[5.75rem]/pool:grid", "@min-[5.75rem]/pool:@max-[7.75rem]/pool:grid", "@min-[7.75rem]/pool:@max-[9.75rem]/pool:grid", "@min-[9.75rem]/pool:@max-[11.75rem]/pool:grid", "@min-[11.75rem]/pool:@max-[13.75rem]/pool:grid", "@min-[13.75rem]/pool:@max-[15.75rem]/pool:grid", "@min-[15.75rem]/pool:@max-[17.75rem]/pool:grid", "@min-[17.75rem]/pool:@max-[19.75rem]/pool:grid", "@min-[19.75rem]/pool:@max-[21.75rem]/pool:grid", "@min-[21.75rem]/pool:@max-[23.75rem]/pool:grid", "@min-[23.75rem]/pool:@max-[25.75rem]/pool:grid", "@min-[25.75rem]/pool:@max-[27.75rem]/pool:grid", "@min-[27.75rem]/pool:@max-[29.75rem]/pool:grid", "@min-[29.75rem]/pool:grid"];

/** A counted pool's portrait size: "sm" (2.25rem), or "xs" (1.75rem) where a Players row has one line for it. */
export type CountFitSize = "sm" | "xs";

/** Which portraits and which count a `fit="count"` row draws for a pool of `n` (see PORTRAIT_FROM). */
export function countFit(n: number, size: CountFitSize = "sm"): { portraits: string[]; counts: Array<{ shown: number; className: string }> } {
  const [from, after] = size === "xs" ? [PORTRAIT_FROM_XS, COUNT_AFTER_XS] : [PORTRAIT_FROM, COUNT_AFTER];
  // A pool one longer than the table still shows whole: its last portrait takes the table's last width.
  const whole = n <= from.length + 1;
  const drawn = whole ? n : from.length;
  const portraits = Array.from({ length: drawn }, (_, j) => (whole && j === n - 1 ? (j === 0 ? "" : from[j - 1]!) : from[j]!));
  const counts = Array.from({ length: whole ? Math.max(0, n - 1) : drawn + 1 }, (_, k) => ({ shown: k, className: after[k]! }));
  return { portraits, counts };
}

/**
 * A few pool champions as portraits, in the player's order, with the rest counted ("+3"): enough to
 * recognise a pool at a glance. The full pool lives in the detail panel and on the profile.
 *
 * `fit` (Team cards): the preview takes the room beside the pool label and shows only the
 * portraits that fit there, without a "+N" count, because the label already gives the pool's size.
 * Nothing overlaps the label at any card width.
 *
 * `fit="count"` (Players; pass the whole pool): a row of its own, with as many whole portraits as its
 * width holds and the rest counted at its end, the count the size of a portrait. A pool that fits
 * shows whole without a count; a portrait is never cut. Decided by the row's own width (a container
 * query), so it is right from the first paint, at any card width. `size="xs"`: smaller portraits, for
 * the line a Players row gives its pool. The pool's whole size is in `data-pool-size`, each
 * portrait's champion in `data-champion`. The caller's `className` sizes the pool's box (its
 * minimum width and how it grows): a size container takes no width from what it holds. An empty
 * pool is its message alone, outside that box, so it moves whole to another line (wrapping its words
 * only where it is wider than a whole line).
 */
export function PoolPreview({ champions, total, label, max = 4, fit = false, size = "sm", testId = "pool-preview", className }: { champions: PortraitChampion[]; total: number; label: string; max?: number; fit?: boolean | "count"; /** With fit="count". */ size?: CountFitSize; testId?: string; className?: string }) {
  if (fit === "count") {
    if (champions.length === 0)
      return (
        <span role="group" className={cn("text-xs text-warn [overflow-wrap:anywhere]", className)} aria-label={label} data-testid={testId} data-pool-size={0}>
          No champions yet
        </span>
      );
    const { portraits, counts } = countFit(champions.length, size);
    const xs = size === "xs";
    return (
      <div className={cn("@container/pool", className ?? "min-w-0")}>
        <div role="group" className={cn("flex min-w-0 items-center gap-1", xs ? "min-h-7" : "min-h-9")} aria-label={label} data-testid={testId} data-pool-size={champions.length}>
          {portraits.map((hide, j) => (
            <span key={champions[j]!.id} className={cn("shrink-0", hide)} data-testid="pool-portrait" data-champion={champions[j]!.id}>
              <ChampionPortrait champion={champions[j]} size={size} />
            </span>
          ))}
          {counts.map(({ shown, className }) => (
            <span key={shown} className={cn("hidden shrink-0 place-items-center rounded-md border border-border tabular-nums text-fg-muted", xs ? "h-7 w-7 text-2xs" : "h-9 w-9 text-xs", className)} title={`${champions.length - shown} more on the profile`} data-testid={`${testId}-more`}>
              {`+${champions.length - shown}`}
              <span className="sr-only"> more champions</span>
            </span>
          ))}
        </div>
      </div>
    );
  }
  const shown = champions.slice(0, fit ? Math.min(max, FIT_HIDDEN.length) : max);
  const more = total - shown.length;
  const row = (
    <div className="flex min-w-0 items-center gap-1" role="group" aria-label={label} data-testid={testId}>
      {shown.length === 0 ? <span className="text-xs text-warn">No champions yet</span> : null}
      {shown.map((c, i) =>
        fit ? (
          <span key={c.id} className={cn("shrink-0", FIT_HIDDEN[i])}>
            <ChampionPortrait champion={c} size="sm" />
          </span>
        ) : (
          <ChampionPortrait key={c.id} champion={c} size="sm" />
        ),
      )}
      {more > 0 && !fit ? <span className="grid h-9 min-w-9 place-items-center rounded-md border border-border px-1.5 text-xs text-fg-muted">+{more}</span> : null}
    </div>
  );
  return fit ? <div className="@container min-w-0 flex-1">{row}</div> : row;
}

/** One champion of a role pool with its figures in that role. */
export interface PoolRowChampion {
  championId: string;
  tier: string;
  tierLabel: string;
  tierWhy: string;
  evidence: React.ComponentProps<typeof TierBadge>["evidence"];
  games: number;
  winRate: number | null;
  kdaRatio: number | null;
  perfectKda: boolean;
  csPerMinute: number | null;
  visionPerGame: number | null;
  masteryPoints: number | null;
}


/**
 * The pool list's columns (the player Peek and window): the champion, then its figures, right-aligned,
 * where the list is 28rem wide or more; narrower, each champion's figures in a short block. The list's
 * own width decides (a container query, `@container/pool` on its box), not the screen's: the docked
 * Peek at 1280 is 25rem wide, and the columns left the names "A..", their headings run together
 * (until 20 Nov 2026 the columns came from a 640px screen); a 26rem drawer the same.
 */
const POOL_TILE_GRID = "grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 @min-[28rem]/pool:grid-cols-[auto_minmax(0,1fr)_4.75rem_3.5rem_3.25rem_4rem]";

/** The column names over the pool list, where it has the columns (narrower, each champion's figures in a short block). */
export function PoolColumnNames({ support }: { support: boolean }) {
  // Column names are labels: sentence case, the secondary grey (Release 19, D4).
  const head = "label-text whitespace-nowrap text-right";
  return (
    <div className={cn(POOL_TILE_GRID, "hidden border-b border-border/70 bg-bg/30 px-3 py-1.5 @min-[28rem]/pool:grid")} aria-hidden data-testid="pool-columns">
      <span className="w-10" />
      <span className="label-text">Champion</span>
      <span className={head}>Win rate</span>
      <span className={head}>Games</span>
      <span className={head}>KDA</span>
      <span className={head}>{support ? "Vision" : "CS/min"}</span>
    </div>
  );
}

/**
 * One champion of a pool as a row of the Team player window's list: its place, portrait, name and
 * experience label, then the season's figures in this role in aligned columns (a short block in a
 * narrow list). The first choice is marked in its row in the card's own colour, never set apart, so the
 * pool reads as one list. Its test ids are the pool row's.
 */
export function PoolChampionTile({ index, champion, row, support, withStats = true, itemProps, whole = false }: { index: number; champion: PortraitChampion; row: PoolRowChampion; support: boolean; withStats?: boolean; /** Its attributes in a paged list (the fitted Peek's: usePagedRows' rowProps). */ itemProps?: RowProps; /** "First choice" wraps under the name where it does not fit beside it, never clipped (the fitted Peek: nothing hidden on a one-screen page). */ whole?: boolean }) {
  const first = index === 0;
  const rate = row.winRate === null ? "—" : `${Math.round(row.winRate * 100)}%`;
  const kda = row.perfectKda ? "Perfect" : row.kdaRatio === null ? "—" : row.kdaRatio.toFixed(1);
  const third = support ? (row.visionPerGame === null ? "—" : String(Math.round(row.visionPerGame))) : row.csPerMinute === null ? "—" : row.csPerMinute.toFixed(1);
  const tone = WIN_RATE_TONE_CLASS[winRateTone(row.winRate, row.games, WIN_RATE_MIN_GAMES.champion)];
  return (
    <li className={cn(POOL_TILE_GRID, "relative px-3 py-2", first && "bg-[color-mix(in_srgb,var(--card-accent)_8%,transparent)]")} {...itemProps} data-testid="pool-champion" data-champion={row.championId} data-first={first || undefined}>
      {first ? <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-r-full bg-[var(--card-accent)]" aria-hidden /> : null}
      <span className="relative shrink-0">
        <ChampionPortrait champion={champion} size="md" className="h-10 w-10 rounded-lg" />
        <span className="absolute -left-1.5 -top-1.5 grid h-5 min-w-5 place-items-center rounded-full border border-border bg-bg-elevated px-1 text-2xs font-semibold tabular-nums text-fg-muted" aria-hidden>
          {index + 1}
        </span>
      </span>
      {/* In the narrowest list (under 15.5rem: a 320px phone from 125% text, wider phones from 150 to 175%) the row is three lines: the portrait
          and the name, then the experience label, then the figures, each as wide as the row. There the
          name's column alone was narrower than a word of the label ("Played", 0px wide at 200%), which
          ran past the screen's edge. */}
      <span className="min-w-0 @max-[15.5rem]/pool:contents">
        {/* Where the row is too narrow for both (a docked panel), "First choice" gives way (wrapped onto a
            clipped second line), never the name's letters: the row's 1 and its accent bar still mark it. */}
        <span className={cn("flex min-w-0 flex-wrap items-baseline gap-x-2 @max-[15.5rem]/pool:col-span-2 @max-[15.5rem]/pool:self-center", !whole && "max-h-5 overflow-hidden")}>
          <span className="truncate text-sm font-semibold text-fg" data-testid="pool-champion-name">{champion.name}</span>
          {first ? <span className="shrink-0 text-2xs font-semibold text-[var(--card-accent)]">First choice</span> : null}
        </span>
        {withStats ? (
          <span className="mt-0.5 block @max-[15.5rem]/pool:col-span-3 @max-[15.5rem]/pool:col-start-1 @max-[15.5rem]/pool:row-start-2 @max-[15.5rem]/pool:mt-0 @max-[15.5rem]/pool:py-1">
            <TierBadge tier={row.tier as ProficiencyTier} label={row.tierLabel} why={row.tierWhy} evidence={row.evidence} quiet />
          </span>
        ) : null}
      </span>
      {withStats ? (
        row.games ? (
          <>
            {/* A narrow list: the win rate and games, then KDA and CS (vision for supports), in one short block.
                Narrower still, a line of its own, its figures side by side (see the row's lines above). */}
            <span className="text-right leading-tight @min-[28rem]/pool:hidden @max-[15.5rem]/pool:col-span-3 @max-[15.5rem]/pool:col-start-1 @max-[15.5rem]/pool:row-start-3 @max-[15.5rem]/pool:flex @max-[15.5rem]/pool:flex-wrap @max-[15.5rem]/pool:items-baseline @max-[15.5rem]/pool:gap-x-2 @max-[15.5rem]/pool:pt-1 @max-[15.5rem]/pool:text-left" data-testid="pool-champion-stats">
              <span className={cn("block text-sm font-semibold tabular-nums", tone)}>{rate}</span>
              <span className="block text-2xs tabular-nums text-fg-muted">
                {row.games} game{row.games === 1 ? "" : "s"}
              </span>
              <span className="block text-2xs tabular-nums text-fg-muted" data-testid={support ? "pool-champion-kda-vision" : "pool-champion-kda-cs"}>
                {kda} KDA · {third} {support ? "vis" : "CS"}
              </span>
            </span>
            <span className={cn("hidden text-right text-sm font-semibold tabular-nums @min-[28rem]/pool:block", tone)}>{rate}</span>
            {/* Compared statistics: primary (the win rate keeps its tone, a small sample its grey). */}
            <span className="hidden text-right text-sm tabular-nums text-fg @min-[28rem]/pool:block">{row.games}</span>
            <span className="hidden text-right text-sm tabular-nums text-fg @min-[28rem]/pool:block">{kda}</span>
            <span className="hidden text-right text-sm tabular-nums text-fg @min-[28rem]/pool:block">{third}</span>
          </>
        ) : (
          // A note too long for a narrow list's figure column ("189K mastery · no games this season")
          // would leave the name one letter: there it takes a line of its own under the name instead.
          <span className="min-w-0 text-right @max-[28rem]/pool:col-span-2 @max-[28rem]/pool:col-start-2 @max-[28rem]/pool:row-start-2 @max-[28rem]/pool:pt-1 @max-[28rem]/pool:text-left @min-[28rem]/pool:col-span-4 @max-[15.5rem]/pool:col-span-3 @max-[15.5rem]/pool:col-start-1 @max-[15.5rem]/pool:row-start-3" data-testid="pool-champion-stats">
            {row.masteryPoints ? (
              // Two right-aligned lines in the figures' columns (Release 19, the visual review's V10: on one line the note ran left to the
              // name's column, flush against its experience label); one line under the name in a narrow list.
              <span className="text-xs tabular-nums text-fg-muted" title={`${formatCount(row.masteryPoints)} mastery points`}>
                <span className="@min-[28rem]/pool:block">
                  <span className="font-semibold">{formatCompactCount(row.masteryPoints)}</span> mastery (all-time)
                </span>
                <span className="@min-[28rem]/pool:hidden"> · </span>
                <span className="@min-[28rem]/pool:block">no games this season</span>
              </span>
            ) : (
              <span className="text-xs text-fg-subtle">No games this season</span>
            )}
          </span>
        )
      ) : null}
    </li>
  );
}
