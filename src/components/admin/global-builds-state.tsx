import { formatCount, formatDateTime, formatNumber } from "@/lib/format";
import { publicPatchName } from "@/domain/patch";
import type { GlobalBuildTotals } from "@/domain/global-builds";

/*
  Admin's view of Champion Intel's global builds' collection (docs/GLOBAL_BUILDS.md, "Visible
  state"): on or off with each reason the app can see, the last ingest (marked stale when the
  collection is on and no window was counted for STALE_HOURS), the games counted per category and
  patch, and the live data against the cap with the files' size beside it. Counts only. Read-only: the collection
  is switched on by the owner's steps (the enabling pull request and the repository's variable),
  never here; the runner's own switches (the variable, the Riot key secret) are the collector's to
  report in its run.
*/

export interface GlobalBuildsStateView {
  collection: "on" | "off";
  off: Array<"not-registered" | "demo">;
  rows: number;
  bytes: number;
  maxBytes: number;
  diskBytes: number;
  samples: GlobalBuildTotals[];
  cursors: { platforms: number; latest: string | null; lastIngestAt: string | null };
}

const OFF_WORDS: Record<GlobalBuildsStateView["off"][number], string> = {
  "not-registered": "Riot registration: the ladder pages are not registered yet, so nothing is collected or written",
  demo: "In-memory demo: its counts are seeded at every start, never collected",
};
const CATEGORY_WORDS: Record<GlobalBuildTotals["category"], string> = { rift: "Summoner's Rift", arena: "Arena", aram: "ARAM" };

const mb = (bytes: number) => `${formatNumber(bytes / (1024 * 1024), 1)} MB`;
/** The collection runs once a day: with it on, no window counted for this long is a run that failed or did not run. */
export const STALE_HOURS = 36;

/** The lines the card shows, in order (pure, for its test). */
export function globalBuildsLines(s: GlobalBuildsStateView, now = Date.now()): string[] {
  const lines: string[] = s.collection === "off" ? s.off.map((o) => OFF_WORDS[o]) : [];
  const stale = s.collection === "on" && (!s.cursors.lastIngestAt || now - Date.parse(s.cursors.lastIngestAt) > STALE_HOURS * 3_600_000);
  lines.push(`${s.cursors.lastIngestAt ? `Last ingest: ${formatDateTime(s.cursors.lastIngestAt)}, ${formatCount(s.cursors.platforms)} platforms` : "Last ingest: none"}${stale ? ` (stale: no window counted for ${STALE_HOURS} hours; see the Global builds workflow's runs)` : ""}`);
  const patches = [...new Set(s.samples.map((t) => t.patch))];
  for (const patch of patches) {
    // Summoner's Rift's distinct games (its total of the group "all"), or, before it was kept, its rank groups added up.
    const of = s.samples.filter((x) => x.patch === patch);
    const exact = of.some((t) => t.category === "rift" && t.group === "all");
    const games = new Map<GlobalBuildTotals["category"], number>();
    for (const t of of.filter((x) => x.category !== "rift" || (exact ? x.group === "all" : x.group !== "all"))) games.set(t.category, (games.get(t.category) ?? 0) + t.n);
    lines.push(`Patch ${publicPatchName(patch)}: ${[...games].map(([category, n]) => `${CATEGORY_WORDS[category]} ${formatCount(n)} games`).join(", ")}`);
  }
  if (!patches.length) lines.push("Games counted: none");
  lines.push(`Stored: ${formatCount(s.rows)} rows (${mb(s.bytes)} of ${mb(s.maxBytes)}, ${mb(s.diskBytes)} on disk)${s.bytes >= s.maxBytes ? ": over the cap, nothing more is written until the retention deletes a patch" : ""}`);
  return lines;
}

export function GlobalBuildsStateCard({ state }: { state: GlobalBuildsStateView }) {
  const on = state.collection === "on";
  return (
    <div className="min-w-0 rounded-md border border-border bg-surface-2 px-3 py-2 text-sm [overflow-wrap:anywhere]" data-testid="global-builds-state" data-collection={state.collection}>
      <div className="font-semibold text-fg">
        Global builds <span className={on ? "text-good" : "text-fg-muted"}>· {on ? "On" : "Off"}</span>
      </div>
      {globalBuildsLines(state).map((line) => (
        <div key={line} className="text-fg-muted" data-testid="global-builds-line">
          {line}
        </div>
      ))}
      <div className="text-xs text-fg-subtle">Anonymous counts of what players on every region&apos;s ranked ladders play, for the Champions page, shown over the last three patches together; switched on only by the owner (docs/GLOBAL_BUILDS.md).</div>
    </div>
  );
}
