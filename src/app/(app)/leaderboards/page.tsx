import { getAppDb } from "@/server/bootstrap";
import { requirePageAccess } from "@/server/auth/page-access";
import { listChampions } from "@/server/repositories/champions";
import { getOrCreateTeam } from "@/server/repositories/team";
import { loadLeaderboardData, membersDataStatus } from "@/server/leaderboards/service";
import { buildLeaderboardsView, parseLeaderboardsQuery, recordsSeason } from "@/server/leaderboards/recent-view";
import { loadCountingReading } from "@/server/accounts/multikill-counting";
import { loadMultikillRates, prefetchMultikillRates } from "@/server/leaderboards/multikill-rates-store";
import { LeaderboardsDashboard } from "@/components/leaderboards/leaderboards-dashboard";
import { teamFreshness } from "@/server/ops/freshness";
import { FreshnessWatcher } from "@/components/ui/freshness-watcher";
import { cookies } from "next/headers";
import { rowsPerPageCap } from "@/server/demo/test-hooks";

export const dynamic = "force-dynamic";

/**
 * TEAM LEADERBOARDS: team members compared on their own Riot games (docs/LEADERBOARDS_MODEL.md),
 * on one page: Recent form, each member's latest 20 Summoner's Rift games, and the season's records
 * and achievements, both built from the one load of the team's data (cached per team; no query of
 * their own), how Riot's multikill counters count (one cached reading shared with the profiles) and the multikill score's
 * champion rates (one stored row, worked out once a day: multikill-rates-store.ts; never the other players' games on a load,
 * except once for a season with none stored). Teammates' statistics, so the same right as a teammate's season figures (personal-use
 * accounts without the team never hold it; the check runs here on the server, not only in the
 * navigation).
 */
export default async function LeaderboardsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const db = await getAppDb();
  const [team, session] = await Promise.all([getOrCreateTeam(db), requirePageAccess("view-teammate-stats")]);
  const [data, champions, version, params, jar, multikillCounting] = await Promise.all([loadLeaderboardData(db, team.id), listChampions(db), teamFreshness(db), searchParams, cookies(), loadCountingReading(db), prefetchMultikillRates(db)]);
  const query = parseLeaderboardsQuery(params);
  // The records' season's champion rates (the stored row read above, alongside the rest): each game held to its champion in its role.
  const rates = await loadMultikillRates(db, recordsSeason(data, query), multikillCounting.rule);
  const view = buildLeaderboardsView(data, query, session.playerId, { multikillCounting, multikillRates: rates.table });
  return (
    <>
      <FreshnessWatcher scope={{ kind: "team" }} version={version} />
      <LeaderboardsDashboard view={view} cap={rowsPerPageCap(jar)} peekable={data.players.filter((p) => p.primaryRole).map((p) => p.id)} status={membersDataStatus(data)} champions={Object.fromEntries(champions.map((c) => [c.id, { id: c.id, name: c.name, portraitUrl: c.portraitUrl }]))} />
    </>
  );
}
