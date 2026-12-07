"use client";

import * as React from "react";
import { Undo2 } from "lucide-react";
import type { MatchTimelineResult, TimelinePlayerView } from "@/server/accounts/match-timeline";
import type { DetailParticipant, MatchDetailView } from "@/server/players/match-history";
import type { MatchScores, PlayerScore } from "@/domain/performance-score";
import { buildItemKind, maxOrder, shopVisits } from "@/domain/build-path";
import { ChampionPortrait, type PortraitChampion } from "@/components/champion-portrait";
import { Fold } from "@/components/ui/fold";
import { InfoTip } from "@/components/ui/info-tip";
import { formatCount, formatKilo } from "@/lib/format";
import { cn } from "@/lib/cn";
import { IconImg } from "./icon-img";
import { gameClock } from "./match-format";
import { buildTip, KIND_WORDS, Runes, SkillOrder, timelineWords } from "./participant-panels";
import { ScoreSummary, type TimelineState } from "./performance-panel";
import { laneData, Named, pct, signed, statGroupOrder, statGroups } from "./post-game";

/*
  The post-game view on a phone (the owner's request of 7 Dec 2026: a mobile-first redesign of the
  game window). One vertically scrolling screen in the order a reader wants it, replacing the three
  pages (Player, Build, Scoreboard) a phone's window showed one at a time since 24 Nov 2026: the
  opened game without tabs, OD20's intent. The window's body is the one scroller (nothing scrolls
  inside the view); what is secondary waits in the site's Fold, its summary saying what is in it.

  1. The result and the game's facts: the window's header (match-detail.tsx).
  2. The player inspected: who (name, champion, role, and the way back to the profile's player), the
     portrait with the level, the K/D/A with its ratio, the performance score with its place.
  3. Six figures: CS, gold, damage, vision, kill participation, damage taken.
  4. The lane against the lane opponent at 10:00, 15:00 and the end, in aligned columns, ahead in
     the good colour and behind in the bad one (with the sign, never the colour alone).
  5. The build: spells, runes and the final items; the purchases in order, one shop visit a row with
     its time; the skill order and the rune page in folds (their summaries the order maxed and the
     keystone).
  6. Both teams (the scoreboard's phone rows, scoreboard.tsx `stack`); a tap on a row inspects that
     player, and the view goes back up to them.
  7. The other figures (combat, objectives, utility), in a fold.
  8. The ranks' and groups' notes, the bookmark and OP.GG.

  From a 40rem view (a phone held sideways from about 680px wide; a 667 × 375 phone keeps one column) two columns: 2–5 on the left, 6–8 on the right.
  Everything comes from what the game window already loaded: no request of its own.
*/

/** A section's quiet name over it: a heading under the window's own (its h2), so a screen reader can move section by section through the long view. Its aside wraps to the next line rather than break a word. */
function SectionLabel({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="mb-2 flex min-h-5 flex-wrap items-center gap-x-2 gap-y-1">
      <h3 className="label-text leading-4">{children}</h3>
      {aside}
    </div>
  );
}

function Figure({ label, value, sub, testId }: { label: string; value: string; sub: string | null; testId: string }) {
  return (
    <div className="min-w-0" data-testid={testId}>
      <div className="label-text leading-4 [overflow-wrap:anywhere]">{label}</div>
      <div className="text-lg font-semibold leading-6 tabular-nums text-fg">{value}</div>
      <div className="text-xs leading-4 tabular-nums text-fg-muted">{sub ?? " "}</div>
    </div>
  );
}

/** The six figures under the player: three by two (two by three at a large text size), each figure once in the view. */
function Figures({ p, teamKills }: { p: DetailParticipant; teamKills: number }) {
  return (
    <div className="@container/fig">
      <div className="grid grid-cols-3 gap-x-3 gap-y-3 @max-[17rem]/fig:grid-cols-2" data-testid="post-game-figures">
        <Figure label="CS" value={p.cs === null ? "—" : formatCount(p.cs)} sub={p.csPerMin === null ? null : `${p.csPerMin.toFixed(1)} / min`} testId="figure-cs" />
        <Figure label="Gold" value={p.gold === null ? "—" : formatKilo(p.gold)} sub={p.goldPerMin === null ? null : `${formatCount(Math.round(p.goldPerMin))} / min`} testId="figure-gold" />
        <Figure label="Damage" value={p.damage === null ? "—" : formatKilo(p.damage)} sub={p.damageShare === null ? null : `${pct(p.damageShare)} of team`} testId="figure-damage" />
        <Figure label="Vision" value={p.vision === null ? "—" : formatCount(p.vision)} sub={p.wardsPlaced === null ? null : `${formatCount(p.wardsPlaced)} wards`} testId="figure-vision" />
        <Figure label="KP" value={pct(p.killParticipation)} sub={teamKills > 0 ? `of ${formatCount(teamKills)} kills` : null} testId="figure-kp" />
        <Figure label="Taken" value={p.damageTaken === null ? "—" : formatKilo(p.damageTaken)} sub="damage" testId="figure-taken" />
      </div>
    </div>
  );
}

/** A difference as the lane shows it: signed, ahead in the good colour, behind in the bad one, level and missing quiet. */
function Diff({ v, strong = false }: { v: number | null; strong?: boolean }) {
  if (v === null)
    return (
      <span className="text-fg-subtle" data-tone="none">
        —
      </span>
    );
  const r = Math.round(v);
  const tone = r > 0 ? "text-good" : r < 0 ? "text-bad" : "text-fg-muted";
  return (
    <span className={cn(tone, strong && "font-semibold")} data-tone={r > 0 ? "ahead" : r < 0 ? "behind" : "level"}>
      {signed(v)}
    </span>
  );
}

/** Under 15rem (a phone at a large text size) each row's name takes a line of its own, its figures in three columns under it. */
const LANE_NARROW = "@max-[15rem]/lane:block @max-[15rem]/lane:[&_tbody]:block @max-[15rem]/lane:[&_td]:block @max-[15rem]/lane:[&_th]:block @max-[15rem]/lane:[&_th]:w-auto @max-[15rem]/lane:[&_td]:w-auto @max-[15rem]/lane:[&_thead]:block @max-[15rem]/lane:[&_tr]:grid @max-[15rem]/lane:[&_tr]:grid-cols-3 @max-[15rem]/lane:[&_tr>th:first-child]:col-span-3";

function Lane({ view, champ, me, entry, state }: { view: MatchDetailView; champ: (id: string | null) => PortraitChampion; me: DetailParticipant; entry: TimelinePlayerView | null; state: TimelineState }) {
  const data = laneData(view, me, entry, state);
  if (data.state === "unclear")
    return (
      <section aria-label="Lane" className="min-w-0" data-testid="post-game-lane" data-state="unclear">
        <SectionLabel>Lane</SectionLabel>
        <p className="text-sm text-fg-subtle">Lane opponent not clear in this game</p>
      </section>
    );
  const c = champ(data.them?.championId ?? null);
  const all = view.teams.flatMap((t) => t.participants);
  const name = (slot: number) => champ(all.find((x) => x.slot === slot)?.championId ?? null).name;
  const { rows, timed, pair } = data;
  const col = "w-16 text-right";
  return (
    <section aria-label="Lane" className="@container/lane min-w-0" data-testid="post-game-lane" data-state="clear" data-timed={timed || undefined}>
      <SectionLabel
        aside={
          <span className="flex min-w-0 items-center gap-1.5 text-sm leading-5" data-testid="lane-opponent">
            <span className="text-fg-muted">vs</span>
            <ChampionPortrait champion={c} size="xs" className="h-5 w-5 rounded" />
            <span className="min-w-0 font-semibold text-fg [overflow-wrap:anywhere]">{c.name}</span>
          </span>
        }
      >
        Lane
      </SectionLabel>
      <table className={cn("w-full text-sm leading-5 tabular-nums", LANE_NARROW)}>
        <thead>
          <tr className="label-text">
            <th className="text-left font-medium">
              <span className="sr-only">You minus {c.name}</span>
            </th>
            {timed ? (
              <>
                <th className={cn(col, "font-medium")}>10:00</th>
                <th className={cn(col, "font-medium")}>15:00</th>
              </>
            ) : null}
            <th className={cn(col, "font-medium")}>End</th>
          </tr>
        </thead>
        <tbody className="[&>tr]:border-t [&>tr]:border-border/60">
          {rows.map(([label, a, b, e]) => (
            <tr key={label} className="h-8">
              <th scope="row" className="text-left text-xs font-normal text-fg-muted">
                {label}
              </th>
              {timed ? (
                <>
                  <td className={col}>
                    <Diff v={a} />
                  </td>
                  <td className={col}>
                    <Diff v={b} />
                  </td>
                </>
              ) : null}
              <td className={col}>
                <Diff v={e} strong />
              </td>
            </tr>
          ))}
          {pair ? (
            <tr className="h-8" data-testid="post-game-pair">
              <th scope="row" className="text-left text-xs font-normal text-fg-muted">
                Bot 2v2 gold
                <span className="sr-only">
                  , with {name(pair.allySlot)} against {name(pair.opponentSlots[0])} and {name(pair.opponentSlots[1])}
                </span>
              </th>
              {timed ? (
                <>
                  <td className={col}>
                    <Diff v={pair.gold} />
                  </td>
                  <td className={col} aria-hidden />
                </>
              ) : null}
              <td className={col} aria-hidden />
            </tr>
          ) : null}
        </tbody>
      </table>
    </section>
  );
}

/** Spells and runes two by two, then the six items and the trinket; a tapped icon names itself on the line under them. */
function Loadout({ p }: { p: DetailParticipant }) {
  const [name, setName] = React.useState<string | null>(null);
  const two = p.spells?.length ? p.spells.slice(0, 2) : [null, null];
  return (
    <div data-testid="post-game-loadout">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="grid shrink-0 grid-flow-col grid-rows-2 gap-1" role="group" aria-label="Summoner spells and runes">
          {two.map((s, i) => (
            <Named key={`s${i}`} icon={s} size={24} onName={setName} />
          ))}
          <Named icon={p.keystone} size={24} rounded="rounded-full" onName={setName} />
          <Named icon={p.secondary} size={24} rounded="rounded-full" onName={setName} className="p-0.5" />
        </span>
        <span className="flex flex-wrap items-center gap-1" role="group" aria-label="Items" data-testid="post-game-items">
          {p.items ? (
            [0, 1, 2, 3, 4, 5, 6].map((i) => <Named key={i} icon={p.items![i] ?? null} size={28} rounded={i === 6 ? "rounded-full" : "rounded"} onName={setName} className={i === 6 ? "ml-1" : undefined} />)
          ) : (
            <span className="text-xs text-fg-subtle">Items not recorded</span>
          )}
        </span>
      </div>
      <p className="mt-1 min-h-4 text-xs leading-4 text-fg-muted [overflow-wrap:anywhere]" aria-hidden data-testid="loadout-name">
        {name ?? ""}
      </p>
    </div>
  );
}

/** Shop visits shown before the rest of the path waits in a fold. */
const VISITS_SHOWN = 6;

/** One shop visit: its game time in a fixed column, its items in order (completed ringed, components plain, consumables small, sales faded with a minus). */
function Visit({ visit, kinds }: { visit: Array<TimelinePlayerView["path"][number] & { name: string; url: string | null }>; kinds: boolean }) {
  return (
    <li className="grid min-h-9 grid-cols-[2.75rem_minmax(0,1fr)] items-center gap-x-3 border-t border-border/60 py-1 first:border-t-0" data-testid="build-visit">
      <span className="text-right text-xs leading-4 tabular-nums text-fg-muted">{gameClock(visit[0]!.ms)}</span>
      <span className="flex flex-wrap items-center gap-1">
        {visit.map((x, k) => {
          const kind = buildItemKind(x, kinds);
          return (
            <span key={k} className="relative inline-flex" data-testid="build-item" data-kind={x.kind} data-done={x.done || undefined} data-minor={x.minor || undefined}>
              <IconImg icon={x.url ? { url: x.url, name: x.name } : null} size={kind === "minor" ? 20 : 26} className={cn(kind === "sell" && "opacity-40 grayscale", kind === "done" && "ring-2 ring-fg/75", kind === "minor" && "opacity-80")} />
              {kind === "sell" ? (
                <span className="absolute -right-0.5 -top-1 rounded-sm bg-bg px-0.5 text-4xs font-semibold leading-3 text-fg-muted" aria-hidden>
                  −
                </span>
              ) : null}
              <span className="sr-only">
                {x.url ? "" : x.name}
                {kind ? `, ${KIND_WORDS[kind]}` : ""}
              </span>
            </span>
          );
        })}
      </span>
    </li>
  );
}

/** The purchases in game order, one shop visit a row; after the first six, the rest in a fold. Nothing is filled in from the final items. */
function BuildTimeline({ result, entry }: { result: MatchTimelineResult | null; entry: TimelinePlayerView | null }) {
  const tl = result?.status === "ok" ? result.timeline : null;
  const items = React.useMemo(() => tl?.items ?? {}, [tl]);
  const visits = React.useMemo(() => (entry ? shopVisits(entry.path.map((x) => ({ ...x, name: items[String(x.id)]?.name ?? `Item ${x.id}`, url: items[String(x.id)]?.url ?? null }))) : []), [entry, items]);
  const missing = timelineWords(result, entry);
  const label = (aside?: React.ReactNode) => (
    <div className="flex min-h-6 items-center gap-1.5">
      <span className="text-sm font-medium text-fg">Build path</span>
      {aside}
    </div>
  );
  if (!result)
    return (
      <div data-testid="build-path-box" data-state="loading">
        {label()}
        <div role="status" className="mt-1 h-24 animate-pulse rounded-md bg-surface-2 motion-reduce:animate-none">
          <span className="sr-only">Loading the timeline</span>
        </div>
      </div>
    );
  if (missing)
    return (
      <div data-testid="build-path-box" data-state="missing">
        {label()}
        <p className="text-xs text-fg-subtle" data-testid="panel-timeline-missing">
          {missing}
        </p>
      </div>
    );
  if (!entry!.path.length)
    return (
      <div data-testid="build-path-box" data-state="empty">
        {label()}
        <p className="text-xs text-fg-subtle" data-testid="panel-unavailable">
          No purchases recorded
        </p>
      </div>
    );
  const kinds = !!tl?.itemKinds;
  const rest = visits.slice(VISITS_SHOWN);
  return (
    <div data-testid="build-path-box" data-state="ok" data-visits={visits.length}>
      {label(<InfoTip label="About the build path" testId="build-info" text={buildTip(kinds, !!tl?.sales)} />)}
      <ol className="mt-1" aria-label="Purchases and sales, in order" data-testid="build-path" data-path={entry!.path.length}>
        {visits.slice(0, VISITS_SHOWN).map((v, i) => (
          <Visit key={i} visit={v} kinds={kinds} />
        ))}
      </ol>
      {rest.length ? (
        <Fold variant="inline" tone="accent" testId="build-more" summary={<span>{`Show ${formatCount(rest.length)} later ${rest.length === 1 ? "visit" : "visits"} to the shop`}</span>} bodyClassName="mt-0 pointer-coarse:mt-0">
          <ol className="border-t border-border/60" aria-label="Later purchases and sales, in order" start={VISITS_SHOWN + 1} data-testid="build-path-rest">
            {rest.map((v, i) => (
              <Visit key={i} visit={v} kinds={kinds} />
            ))}
          </ol>
        </Fold>
      ) : null}
    </div>
  );
}

function Build({ p, result, entry }: { p: DetailParticipant; result: MatchTimelineResult | null; entry: TimelinePlayerView | null }) {
  const tl = result?.status === "ok" ? result.timeline : null;
  const skills = entry && tl ? entry.skills : null;
  const order = skills ? maxOrder(skills) : [];
  const page = p.runePage;
  return (
    <section aria-label="Build" className="min-w-0" data-testid="post-game-build">
      <SectionLabel>Build</SectionLabel>
      <div className="space-y-2">
        <Loadout p={p} />
        <BuildTimeline result={result} entry={entry} />
        <div className="border-t border-border/60">
          {skills && skills.length ? (
            <Fold
              variant="row"
              testId="skill-fold"
              summary={
                <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                  <span className="text-sm font-medium text-fg">Skill order</span>
                  {order.length ? (
                    <span className="min-w-0 text-xs font-semibold tabular-nums text-fg-muted" data-testid="skill-max-order">
                      <span className="sr-only">maxed </span>
                      {order.join(" › ")}
                    </span>
                  ) : null}
                </span>
              }
            >
              <SkillOrder entry={entry} />
            </Fold>
          ) : skills ? (
            <p className="py-2.5 text-sm leading-5 text-fg-subtle" data-testid="skill-none">
              No skill points recorded
            </p>
          ) : null}
          <Fold
            variant="row"
            testId="runes-fold"
            className={cn(skills ? "border-t border-border/60" : undefined)}
            summary={
              <span className="flex min-w-0 flex-wrap items-center gap-x-2">
                <span className="text-sm font-medium text-fg">Runes</span>
                {page?.primary[0] ? (
                  <span className="flex min-w-0 items-center gap-1.5 text-xs text-fg-muted">
                    <IconImg icon={page.primary[0]} size={18} rounded="rounded-full" className="bg-black/35" />
                    <span className="min-w-0">
                      {page.primary[0].name}
                      {page.secondaryTree ? ` · ${page.secondaryTree.name}` : ""}
                    </span>
                  </span>
                ) : (
                  <span className="text-xs text-fg-subtle">Not stored</span>
                )}
              </span>
            }
          >
            <div className="@container/pp">
              <Runes page={page} />
            </div>
          </Fold>
        </div>
      </div>
    </section>
  );
}

/** The other figures, by the player's role, in a fold after the scoreboard. */
function MoreStats({ p, support, who }: { p: DetailParticipant; support: boolean; who: string }) {
  const groups = statGroups(p, { taken: false });
  const order = statGroupOrder(support ? "UTILITY" : p.position);
  return (
    <Fold
      variant="row"
      testId="post-game-more-fold"
      className="border-y border-border/60"
      summary={
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className="text-sm font-medium text-fg">More stats</span>
          <span className="min-w-0 text-xs text-fg-muted [overflow-wrap:anywhere]">{who}</span>
        </span>
      }
    >
      <div className="@container/more">
        <div className="grid grid-cols-1 gap-x-4 gap-y-3 @min-[26rem]/more:grid-cols-3" data-testid="post-game-more" data-order={order.join(" ")}>
          {order.map((k) => {
            const g = groups[k];
            return (
              <section key={k} aria-label={g.label} className="min-w-0" data-testid={`more-${k}`}>
                <p className="label-text leading-4" aria-hidden>
                  {g.label}
                </p>
                <dl className="mt-0.5 text-sm leading-6">
                  {g.rows.map(([key, label, value, spoken]) => (
                    <div key={key} className="flex items-baseline justify-between gap-2 border-t border-border/40 first:border-t-0" data-testid={`more-${key}`}>
                      <dt className="min-w-0 text-fg-muted">
                        {spoken ? (
                          <>
                            <span aria-hidden>{label}</span>
                            <span className="sr-only">{spoken}</span>
                          </>
                        ) : (
                          label
                        )}
                      </dt>
                      <dd className="shrink-0 font-medium tabular-nums text-fg">{value}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            );
          })}
        </div>
      </div>
    </Fold>
  );
}

export function MobilePostGame({
  view,
  champ,
  subject,
  position,
  support,
  nameOf,
  onBack,
  heroRef,
  scores,
  score,
  state,
  result,
  entry,
  teamKills,
  scoreboard,
  notes,
}: {
  view: MatchDetailView;
  champ: (id: string | null) => PortraitChampion;
  /** The player inspected. */
  subject: DetailParticipant;
  /** Their role in words, where it is known. */
  position: string | undefined;
  /** Whether their other figures lead with utility (a support). */
  support: boolean;
  nameOf: (p: DetailParticipant) => string;
  /** Back to the profile's own player. */
  onBack: () => void;
  heroRef: React.RefObject<HTMLElement | null>;
  scores: MatchScores | null;
  score: PlayerScore | null;
  state: TimelineState;
  result: MatchTimelineResult | null;
  entry: TimelinePlayerView | null;
  teamKills: number;
  scoreboard: React.ReactNode;
  notes: React.ReactNode;
}) {
  const own = subject.isPlayer;
  const c = champ(subject.championId);
  return (
    <div className="grid gap-x-6 gap-y-6 @min-[40rem]/pg:grid-cols-2" data-testid="post-game-stack">
      <div className="min-w-0 space-y-6">
        <section ref={heroRef as React.RefObject<HTMLElement>} aria-label={own && view.own ? "Your game" : `${nameOf(subject)}'s game`} tabIndex={-1} className="min-w-0 scroll-mt-3 space-y-4 outline-none" data-testid="post-game-yours" data-own={own || undefined}>
          {/* Who is inspected, and the way back to the profile's player. */}
          <div className="flex min-h-7 items-center gap-2 pointer-coarse:min-h-11" data-testid="inspected">
            <p className="min-w-0 flex-1 text-sm leading-5 [overflow-wrap:anywhere]" aria-live="polite">
              <span className="font-semibold text-fg" data-testid="inspected-name">
                {nameOf(subject)}
              </span>
              <span className="text-fg-muted">
                {" "}
                · {c.name}
                {position ? ` · ${position}` : ""}
              </span>
            </p>
            {!own ? (
              <button type="button" onClick={onBack} className="inline-flex min-h-11 max-w-[50%] shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent" data-testid="inspect-back">
                <Undo2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
                <span className="min-w-0 text-left leading-4 [overflow-wrap:anywhere]">Back to {nameOf(view.player)}</span>
              </button>
            ) : null}
          </div>
          {/* The portrait and level, the K/D/A and its ratio, the score and its place: one row (the score under them where the row is too narrow). */}
          <div className="@container/hero flex flex-wrap items-center gap-x-3 gap-y-2" data-testid="post-game-hero">
            <span className="relative shrink-0">
              <ChampionPortrait champion={c} size="lg" className="h-14 w-14 rounded-lg" />
              {subject.champLevel !== null ? (
                <span className="absolute -bottom-1 -right-1 rounded bg-bg px-1 text-xs font-semibold tabular-nums leading-4 text-fg" data-testid="champion-level">
                  <span className="sr-only">Level </span>
                  {subject.champLevel}
                </span>
              ) : null}
            </span>
            <div className="min-w-0 flex-1" data-testid="figure-kda">
              <p className="flex flex-wrap items-baseline whitespace-nowrap text-2xl font-bold leading-7 tabular-nums text-fg @max-[16rem]/hero:text-xl">
                <span className="sr-only">Kills, deaths and assists: </span>
                {subject.kills}
                <span className="px-1 font-normal text-fg-subtle" aria-hidden>
                  /
                </span>
                <span className={subject.deaths > 0 ? "text-bad" : undefined}>{subject.deaths}</span>
                <span className="px-1 font-normal text-fg-subtle" aria-hidden>
                  /
                </span>
                {subject.assists}
              </p>
              <p className="text-xs leading-4 tabular-nums text-fg-muted">{subject.deaths === 0 ? "Perfect KDA" : `${subject.kda.toFixed(2)} KDA`}</p>
            </div>
            <span className="ml-auto shrink-0">
              <ScoreSummary scores={scores} score={score} timeline={state} />
            </span>
          </div>
          <Figures p={subject} teamKills={teamKills} />
        </section>
        <Lane view={view} champ={champ} me={subject} entry={entry} state={state} />
        <Build key={subject.slot} p={subject} result={result} entry={entry} />
      </div>
      <div className="min-w-0 space-y-4">
        <section aria-label="Scoreboard" className="min-w-0" data-testid="post-game-scoreboard-section">
          <SectionLabel>Scoreboard</SectionLabel>
          {scoreboard}
        </section>
        <MoreStats key={subject.slot} p={subject} support={support} who={nameOf(subject)} />
        {notes}
      </div>
    </div>
  );
}
