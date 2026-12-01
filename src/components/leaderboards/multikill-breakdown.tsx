import { RoleIcon } from "@/components/role-icon";
import { cn } from "@/lib/cn";
import type { MultikillBreakdown, MultikillRole, MultikillsView } from "@/server/leaderboards/recent-view";

/*
  How a member's multikill score was worked out (docs/TEAM_LEADERBOARDS.md, "The Score breakdown"):
  the Score button's breakdown on the board (BreakdownPopover, the shared detailed breakdown) and the
  first three of its lines at the top of the player Peek. Four lines, each checkable with a calculator
  (the owner's request of 1 Dec 2026: a score that makes sense at a glance):

    1. made          "49 multikills in 280 games: 44 doubles · 4 triples · 1 quadra" (each once, at its
                     largest; a kind with none left out);
    2. the average   "Average for the same champions and roles: 42.3", then a line per position played,
                     "280 Support games on these champions: 42.3, 0.151 a game", the lines adding up to
                     the total (role rates alone, where the champion rates could not be read: "Role
                     average: 280 Support games × 0.145 = 40.6"); on a board of a season other than
                     the role averages' own, a line saying whose games they were measured on ("Role
                     averages from our Season 2026 games.");
    3. the score     "100 × (49 + 20) ÷ (42.3 + 20) = 111", whose terms reproduce the score shown;
    4. luck          "Luck: about ±11 at this many games", with the games left out (when some carry no
                     counts) and how Riot's counters are read.

  Every number is the score's own (scoreMember's parts, formatted on the server: recent-view.ts); this
  component works nothing out. Plain markup, no state, nothing from src/server at run time: drawn in
  the board's server component and in the Peek's client tree.
*/

/** Line 1: the multikills made, in the games with counts, and each kind ("44 doubles · 4 triples · 1 quadra"). */
export function MadeLine({ breakdown, className }: { breakdown: MultikillBreakdown; className?: string }) {
  const { text, kinds } = breakdown.made;
  return (
    <p className={cn("text-sm text-fg", className)} data-testid="breakdown-made" data-made={breakdown.calculation.made}>
      <span className="font-medium tabular-nums">{text}</span>
      {kinds.length ? (
        <>
          <span className="text-fg-muted">: </span>
          <span className="tabular-nums text-fg-muted">
            {kinds.map((k, i) => (
              <span key={k} className="whitespace-nowrap" data-testid="breakdown-kind">
                {k}
                {i < kinds.length - 1 ? <span className="text-fg-subtle"> · </span> : null}
              </span>
            ))}
          </span>
        </>
      ) : null}
    </p>
  );
}

/**
 * Line 2: the average for the same champions and roles, "Average for the same champions and roles: 42.3", then a line per position
 * played, "280 Support games on these champions: 42.3, 0.151 a game" (the lines add up to the total). On role rates alone (the champion
 * rates could not be read) "Role average: 280 Support games × 0.145 = 40.6"; with two or more positions, the total and a line for each.
 * Each line carries its games, its rate and its figure as data (the Production check adds them up).
 */
export function AverageLines({ breakdown, className }: { breakdown: MultikillBreakdown; className?: string }) {
  const { lines, total, basis, source } = breakdown.average;
  type Line = MultikillBreakdown["average"]["lines"][number];
  const data = (l: Line) => ({ "data-testid": "breakdown-average-line", "data-games": l.count, "data-rate": l.rate, "data-average": l.average });
  // Whose games the rates were measured on, on a board of a season other than the role averages' own (recent-view.ts): the role
  // averages carried over into a new season say they are Season 2026's.
  const from = source ? (
    <p className="mt-0.5 text-xs text-fg-muted" data-testid="breakdown-average-source">
      {source}
    </p>
  ) : null;
  if (basis === "champion")
    return (
      <div className={cn("min-w-0 text-sm tabular-nums text-fg", className)} data-testid="breakdown-average" data-average={total} data-basis={basis}>
        <p>
          <span className="font-medium">Average for the same champions and roles: {total}</span>
        </p>
        <ul className="mt-0.5 flex flex-col gap-0.5 pl-3 text-fg-muted">
          {lines.map((l) => (
            <li key={l.role ?? "unknown"} {...data(l)}>
              {l.games} on these champions: <span className="text-fg">{l.average}</span>, {l.rate} a game
            </li>
          ))}
        </ul>
        {from}
      </div>
    );
  const line = (l: Line) => (
    <>
      {l.games} × {l.rate} = <span className="text-fg">{l.average}</span>
    </>
  );
  return (
    <div className={cn("min-w-0 text-sm tabular-nums text-fg", className)} data-testid="breakdown-average" data-average={total} data-basis={basis}>
      {lines.length === 1 ? (
        <p {...data(lines[0]!)}>
          <span className="font-medium">Role average:</span> <span className="text-fg-muted">{line(lines[0]!)}</span>
        </p>
      ) : (
        <>
          <p>
            <span className="font-medium">Role average: {total}</span>
          </p>
          <ul className="mt-0.5 flex flex-col gap-0.5 pl-3 text-fg-muted">
            {lines.map((l) => (
              <li key={l.role ?? "unknown"} {...data(l)}>
                {line(l)}
              </li>
            ))}
          </ul>
        </>
      )}
      {from}
    </div>
  );
}

/** Line 3, `100 × (49 + 20) ÷ (40.6 + 20) = 114`: its terms as data attributes too (the Production check recomputes it). */
export function CalculationLine({ calculation, className }: { calculation: MultikillBreakdown["calculation"]; className?: string }) {
  const { made, average, cushion, score } = calculation;
  return (
    <p className={cn("text-sm tabular-nums text-fg", className)} data-testid="breakdown-calculation" data-made={made} data-average={average} data-cushion={cushion} data-score={score}>
      <span aria-hidden>
        100 × ({made} + {cushion}) ÷ ({average} + {cushion}) = <span className="text-base font-semibold" data-testid="breakdown-score">{score}</span>
      </span>
      <span className="sr-only">
        100 times {made} plus {cushion}, divided by {average} plus {cushion}, makes a score of {score}
      </span>
    </p>
  );
}

/** Line 4: how far luck moves a score at these games, then the games left out and how Riot's counters are read. */
function LuckLine({ breakdown, ruleText }: { breakdown: MultikillBreakdown; ruleText: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 border-t border-border/70 pt-2" data-testid="breakdown-luck">
      <p className="text-sm text-fg">
        Luck: about <span className="tabular-nums">{breakdown.luck}</span> at this many games
      </p>
      {breakdown.coverage ? (
        <p className="text-xs text-fg-muted" data-testid="breakdown-coverage">
          {breakdown.coverage}
        </p>
      ) : null}
      <p className="text-xs text-fg-muted" data-testid="breakdown-rule">
        {ruleText}
      </p>
    </div>
  );
}

/** A role's icon, or the tied roles' icons side by side ("Split"), or nothing when no game recorded one; named by `label`. */
export function RoleMark({ role, className }: { role: MultikillRole; className?: string }) {
  if (role.kind === "unknown") return null;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-px text-fg-muted", className)} data-role-kind={role.kind} data-roles={role.roles.join(" ")}>
      {role.roles.slice(0, 2).map((r) => (
        <RoleIcon key={r} role={r} decorative className={role.kind === "split" ? "size-3.5" : undefined} />
      ))}
      {role.roles.length > 2 ? <span className="text-2xs text-fg-subtle">+{role.roles.length - 2}</span> : null}
    </span>
  );
}

/** The whole breakdown (the Score button's): its four lines, one under the other. */
export function MultikillBreakdownBody({ breakdown, board }: { breakdown: MultikillBreakdown; board: Pick<MultikillsView, "ruleText"> }) {
  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="multikill-breakdown-body">
      <MadeLine breakdown={breakdown} />
      <AverageLines breakdown={breakdown} />
      <CalculationLine calculation={breakdown.calculation} />
      <LuckLine breakdown={breakdown} ruleText={board.ruleText} />
    </div>
  );
}

/** The player Peek's short form: the breakdown's first three lines (the made, the average, the score), its words the same. */
export function MultikillPeekBreakdown({ breakdown, seasonLabel }: { breakdown: MultikillBreakdown; seasonLabel: string }) {
  return (
    <section aria-labelledby="peek-multikills-title" className="mb-3 flex flex-col gap-1.5 border-b border-border/70 pb-3" data-testid="peek-multikills">
      <h3 id="peek-multikills-title" className="text-xs font-semibold text-fg">
        Multikills · {seasonLabel}
      </h3>
      <MadeLine breakdown={breakdown} />
      <AverageLines breakdown={breakdown} />
      <CalculationLine calculation={breakdown.calculation} />
    </section>
  );
}
