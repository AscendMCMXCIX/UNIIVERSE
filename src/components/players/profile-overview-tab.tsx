import type { Db } from "@/server/db/types";
import type { Session } from "@/server/auth/permissions";
import { canEditPlayer, hasPermission } from "@/server/auth/permissions";
import { isSeasonMode, seasonModeInfo } from "@/domain/season-stats";
import { profileVersion } from "@/server/repositories/team";
import { getPlayerOverview } from "@/server/players/overview";
import { redirect } from "next/navigation";
import { type ProfileHeaderData } from "@/server/players/profile-header";
import { loadPickerChampions } from "@/server/champions/picker";
import { getMatchSyncStatus } from "@/server/accounts/refresh";
import { dataStatus } from "@/domain/data-status";
import { SeasonSummary, refinementLabel } from "@/components/players/player-overview";
import { seasonLabel } from "@/domain/season";
import { ProfilePools } from "./profile-pools";
import { FirstRole } from "@/components/profile/first-role";
import { loadRankHistory } from "@/server/accounts/rank-history";
import { RankedProgress, type RankedProgressHref } from "@/components/players/ranked-progress";
import { RecentFormStrip } from "@/components/players/recent-form";
import { FORM_MIN_GAMES } from "@/domain/recent-form";
import type { PoolStats } from "@/components/profile/pool-stats";
import type { OverviewCard } from "@/server/players/overview";
import { championMap, IdentitySync, refreshFor, type ProfileSearch } from "./profile-sections";
import { InfoTip } from "@/components/ui/info-tip";
import { cookies } from "next/headers";
import { rowsPerPageCap } from "@/server/demo/test-hooks";
import { riotKeyConfigured } from "@/server/riot/configured";

/* The player profile's Overview tab (components/players/profile-sections.tsx has the frame shared by every tab). */

/** The pool rows' statistics, per role and champion, from the overview's per-role cards. */
function poolStats(cards: OverviewCard[]): PoolStats {
  const out: PoolStats = {};
  for (const c of cards) {
    (out[c.role] ??= {})[c.championId] = {
      games: c.selected.games,
      winRate: c.selected.winRate,
      kdaRatio: c.performance.kdaRatio,
      perfectKda: c.performance.perfectKda,
      csPerMinute: c.performance.csPerMinute,
      visionPerGame: c.performance.visionPerGame,
      mastery: c.mastery?.points ?? null,
    };
  }
  return out;
}

/**
 * Overview: season performance (with its filters), then the player's roles and champion pools,
 * each champion once, with its statistics in that role; the owner and admins edit them in place.
 */
export async function ProfileOverviewTab(props: { db: Db; header: ProfileHeaderData; session: Session | null; basePath: string; search: ProfileSearch }) {
  return (
    <>
      <IdentitySync header={props.header} session={props.session} />
      <ProfileOverviewTabBody {...props} />
    </>
  );
}

async function ProfileOverviewTabBody({ db, header, session, basePath, search }: { db: Db; header: ProfileHeaderData; session: Session | null; basePath: string; search: ProfileSearch }) {
  const player = header.player;
  // An old link to a pool champion's window (?champ=): All Champions with its preview open.
  if (search.champ) {
    const q = new URLSearchParams(Object.entries({ season: search.season, mode: search.mode, account: search.account, champion: search.champ, crole: search.crole, vs: search.vs }).filter((e): e is [string, string] => typeof e[1] === "string" && !!e[1]));
    redirect(`${basePath}/champions?${q.toString()}`);
  }
  const self = session?.playerId === player.id;
  const editable = canEditPlayer(session, player.id);
  const showStats = self || hasPermission(session, "view-teammate-stats");
  const [overview, championsById, picker, rankHistory, sync, jar] = await Promise.all([
    getPlayerOverview(db, player, { season: Number(search.season) || null, mode: isSeasonMode(search.mode) ? search.mode : "all", role: search.role ?? null, scope: search.scope ?? null, championId: search.champion ?? null, accountId: search.account ?? null, riotConfigured: riotKeyConfigured() }),
    championMap(db),
    editable ? loadPickerChampions(db) : Promise.resolve([]),
    // Rank history is part of the player's statistics: the same access rule.
    showStats ? loadRankHistory(db, player.id) : Promise.resolve({ accounts: [], readAt: 0 }),
    // When the accounts were last read and the newest game: the page's one status line (two small queries).
    showStats ? getMatchSyncStatus(db, player.id) : Promise.resolve(null),
    cookies(),
  ]);
  // All Champions with a pool champion's preview open, in this page's scope (the season, mode and
  // account chosen here; the role is the pool's own).
  const scopeQuery = Object.entries({ season: search.season, mode: search.mode, account: search.account }).filter((e): e is [string, string] => typeof e[1] === "string" && !!e[1]);
  const championsScope = new URLSearchParams(scopeQuery).toString();
  // Ranked progress opens on the queue the header's rank comes from (Solo/Duo unless only Flex is ranked).
  const defaultQueue = header.rank?.queue === "flex" ? "flex" : "solo";
  const rankQueue = search.rq === "flex" || search.rq === "solo" ? search.rq : defaultQueue;
  const rankHref: RankedProgressHref = (change) => {
    const q = new URLSearchParams(Object.entries(search).filter((e): e is [string, string] => typeof e[1] === "string" && !!e[1]));
    if (change.rq === defaultQueue) q.delete("rq");
    else if (change.rq) q.set("rq", change.rq);
    if (change.ra) q.set("ra", change.ra);
    else if (change.ra === null) q.delete("ra");
    // The period views (rv) are gone: Ranked progress always shows what was read, so old links drop it.
    q.delete("rv");
    const query = q.toString();
    return `${basePath}${query ? `?${query}` : ""}#ranked-progress`;
  };
  const scope = `${seasonLabel(overview.season)} · ${seasonModeInfo(overview.mode).label}${overview.accounts.length > 1 ? ` · all ${overview.accounts.length} accounts` : ""}`;
  // The page's one status: the accounts, the season's completeness and every figure below that
  // comes from only some of the games (multikills, game details), instead of a mark beside each.
  // Season performance shows it as one ⓘ beside its Refresh, under its heading.
  const perf = overview.summary.performance;
  const m = overview.summary.multikills;
  const status = sync
    ? dataStatus({ accounts: overview.accounts.map((a) => a.sync), checkedAt: sync.checkedAt, attemptedAt: sync.attemptedAt, newestGameAt: sync.newestGameAt, season: overview.completeness, multikills: m, details: { games: perf.games, detailed: perf.detailedGames, unavailable: perf.unavailableGames }, unknownRole: overview.summary.unknownRole })
    : null;
  // The pools' heading (Edit sits at the end of its line), what the figures on the cards count behind its ⓘ (Release 19: a line
  // of its own under the heading repeated the section header's scope, and cost the one-screen Overview 20px at 1440 × 900).
  const poolsHeading = (
    <span className="flex min-w-0 items-center gap-1.5">
      <h2 id="champion-pools" className="text-base font-semibold text-fg">
        Roles &amp; champion pools
      </h2>
      {showStats ? <InfoTip label="What the pools' figures count" text={`Each champion's figures count its games in that role: ${scope}.`} testId="pool-scope" /> : null}
    </span>
  );
  // The pools (the player's own choice of roles and champions, in order), with each champion's
  // figures in that role over the page's games; the owner and admins edit them in place.
  const pools = (
    // The section's border turns to the accent while its pools are being edited.
    // In the one-screen workspace (docs/RESPONSIVE.md, "Profile Overview") the card is as tall as the open pool's page, its
    // footer right under the rows (the footer is the card's last line: no padding under it).
    <section aria-labelledby="champion-pools" className="space-y-3 rounded-card border border-border bg-surface p-3 panel-depth transition-colors duration-150 has-[[data-editing]]:border-accent/50 sm:p-4 ws:flex ws:flex-col ws:pt-3! ws:pb-0!" data-testid="champion-pools" data-ws-card="">
      {player.primaryRole ? (
        <div data-testid={editable ? "pool-editor" : "pool-cards"} className="ws:flex ws:flex-col">
          <ProfilePools
            editor={{
              playerId: player.id,
              initial: { primaryRole: player.primaryRole, secondaryRole: player.secondaryRole, primaryPool: player.primaryPool, secondaryPool: player.secondaryPool, additionalRoles: player.additionalRoles },
              version: profileVersion(player),
              champions: picker.length ? picker : Object.values(championsById),
              editable,
              stats: showStats ? poolStats(overview.cards) : undefined,
              heading: poolsHeading,
              cap: rowsPerPageCap(jar),
            }}
            championsPath={`${basePath}/champions`}
            championsScope={championsScope}
            inspect={showStats}
          />
        </div>
      ) : (
        <>
          {poolsHeading}
          <FirstRole playerId={player.id} name={player.displayName} self={self} editable={editable} />
        </>
      )}
      {/* In the workspace it leads the card (the pools' pages end at the card's footer). */}
      {showStats && !overview.hasHistory ? <p className="text-xs text-fg-muted ws:order-first">{overview.accounts.length === 0 ? "No Riot account linked: games and win rates appear once an account is linked and synced." : "No stored games yet: figures appear after the first account sync, a few minutes after linking; this page updates by itself."}</p> : null}
    </section>
  );
  if (!showStats)
    return (
      <div className="space-y-4">
        <p className="rounded-panel border border-border bg-surface p-4 text-sm text-fg-muted">Season statistics of teammates are not part of your access; their roles and champions are below.</p>
        {pools}
      </div>
    );
  return (
    <SeasonSummary
      data={overview}
      basePath={basePath}
      championsById={championsById}
      status={status}
      refresh={refreshFor(session, player.id, sync, m.games - m.counted - m.unavailable > 0)}
      form={overview.form.season.games >= FORM_MIN_GAMES ? <RecentFormStrip form={overview.form} championsById={championsById} historyHref={`${basePath}/matches`} narrowed={refinementLabel(overview, (id) => championsById[id]?.name ?? id)} champions={rankHistory.accounts.length > 0} fewer={rankHistory.accounts.length > 1} /> : null}
      ranked={rankHistory.accounts.length ? <RankedProgress accounts={rankHistory.accounts} queue={rankQueue} accountId={search.ra ?? null} href={rankHref} now={rankHistory.readAt} /> : null}
      pools={pools}
    />
  );
}
