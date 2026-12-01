import { notFound } from "next/navigation";
import { getAppDb } from "@/server/bootstrap";
import { getOrCreateTeam } from "@/server/repositories/team";
import { listChampions } from "@/server/repositories/champions";
import { publicRiotDataAllowed } from "@/server/public/access";
import { loadPublicLeaderboardData } from "@/server/public/leaderboards";
import { buildLeaderboardsView, parseLeaderboardsQuery, recordsSeason } from "@/server/leaderboards/recent-view";
import { loadCountingReading } from "@/server/accounts/multikill-counting";
import { loadMultikillRates, prefetchMultikillRates } from "@/server/leaderboards/multikill-rates-store";
import { LeaderboardsDashboard } from "@/components/leaderboards/leaderboards-dashboard";

export const dynamic = "force-dynamic";

/**
 * The public Leaderboards: the members' page (Recent form, the season's records and achievements)
 * among the players the public Team page shows, by display name, linking to no profile or game.
 * Riot data, so it exists only where the deployment allows Riot data on the public pages (a
 * Production key whose registration describes them); otherwise the address is not found.
 */
export default async function PublicLeaderboardsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!publicRiotDataAllowed()) notFound();
  const db = await getAppDb();
  const team = await getOrCreateTeam(db);
  const [data, champions, params, multikillCounting] = await Promise.all([loadPublicLeaderboardData(db, team.id), listChampions(db), searchParams, loadCountingReading(db), prefetchMultikillRates(db)]);
  const query = parseLeaderboardsQuery(params);
  // The multikill score's champion rates, the members' page's own (anonymous counts of the other players in the members' games, one
  // stored row): a public player's score is the score their teammates see.
  const rates = await loadMultikillRates(db, recordsSeason(data, query), multikillCounting.rule);
  const view = buildLeaderboardsView(data, query, null, { basePath: "/public/leaderboards", profiles: false, multikillCounting, multikillRates: rates.table });
  return <LeaderboardsDashboard view={view} champions={Object.fromEntries(champions.map((c) => [c.id, { id: c.id, name: c.name, portraitUrl: c.portraitUrl }]))} />;
}
