import { clearLocalCaches, invalidateCache } from "@/server/observability/cache";
import { invalidatePublicTeam } from "@/server/public/team";

/*
  What an erasure (or re-applying the records) clears on this server instance, so that no cache
  here keeps the person: the team and shell facts, the public page and leaderboards, the bytes of
  the public pictures and banners, and every module's own results (clearLocalCaches). Other
  instances follow within their cache times. Champion Intel's builds hold no one's games since
  30 Nov 2026 (anonymous counts of a global sample, docs/GLOBAL_BUILDS.md), so they keep their
  cache. Matchup Intel's lane games and curation queue, once kept in Next's data cache, went with
  Matchup Intel's band on 1 Dec 2026 (docs/MATCHUP_INTEL.md): nothing caches them any more. One list
  for the administrator's actions and the jobs that re-apply the records (the integrity job's daily
  pass among them), so they cannot drift apart.
*/
export function clearCachesAfterErasure(): void {
  invalidateCache("team");
  invalidateCache("shell-facts");
  invalidateCache("public-image");
  invalidatePublicTeam();
  clearLocalCaches();
}
