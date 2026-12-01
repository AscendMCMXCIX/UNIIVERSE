import { clearLocalCaches, invalidateCache } from "@/server/observability/cache";
import { invalidatePublicTeam } from "@/server/public/team";
import { forgetLaneMatchups } from "@/server/matchup/lane-evidence";
import { forgetMatchupQueue } from "@/server/matchup/queue";
import { forgetMultikillBaseline } from "@/server/leaderboards/multikill-baseline";

/*
  What an erasure (or re-applying the records) clears on this server instance, so that no cache
  here keeps the person: the team and shell facts, the public page and leaderboards, the bytes of
  the public pictures and banners, and every module's own results (clearLocalCaches); and Matchup
  Intel's lane games and its curation queue, and the multikill score's comparison, in Next's data
  cache, shared by every instance (forgetLaneMatchups, forgetMatchupQueue, forgetMultikillBaseline).
  Other instances follow within their cache times.
  Champion Intel's builds hold no one's games since 30 Nov 2026 (anonymous counts of a global
  sample, docs/GLOBAL_BUILDS.md), so they keep their cache. One list for the administrator's
  actions and the jobs that re-apply the records (the integrity job's daily pass among them), so
  they cannot drift apart.
*/
export function clearCachesAfterErasure(): void {
  invalidateCache("team");
  invalidateCache("shell-facts");
  invalidateCache("public-image");
  invalidatePublicTeam();
  clearLocalCaches();
  forgetLaneMatchups();
  forgetMatchupQueue();
  forgetMultikillBaseline();
}
