import { RIOT_REGIONS, regionFor } from "@/domain/riot-platforms";
import { RiotApiClient } from "@/server/riot/api/client";
import { DEFAULT_RATE_LIMITS, RateLimiterPool } from "@/server/riot/api/rate-limiter";
import { LADDER_SHARE, LADDER_SHARE_OC1, REGION_SHARE, type CollectorRiot } from "./run";

/*
  The collector's Riot client (docs/GLOBAL_BUILDS.md, "Budgets"): the app's own RiotApiClient (every
  request to Riot goes through it: endpoints.test.ts), one limiter pool for the run with each host's
  limits as Riot states them, and the collector's share of each: REGION_SHARE of the regional hosts
  for the match lists, matches and timelines, LADDER_SHARE of the platform hosts for the ladder pages
  (LADDER_SHARE_OC1 on oc1). The runner's pool cannot see the app's own traffic on Vercel, so the
  shares leave the rest of each window to it. No request starts after the run's deadline. A match
  list is asked for with the queue the run gives (run.ts MATCH_LISTS: the ranked list of Ranked
  Solo/Duo, queue 420; the normal list with none).
*/

export function collectorRiot(apiKey: string, deadline: number, options: { fetchImpl?: typeof fetch } = {}): CollectorRiot {
  const limiters = new RateLimiterPool(DEFAULT_RATE_LIMITS);
  const client = (limitShare: number) => new RiotApiClient({ apiKey, limiters, adoptReportedLimits: true, limitShare, deadline, ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}) });
  const regional = new Map(RIOT_REGIONS.map((r) => [r, client(REGION_SHARE[r])]));
  const ladder = client(LADDER_SHARE);
  const ladderOc1 = client(LADDER_SHARE_OC1);
  const forMatches = (platform: string) => regional.get(regionFor(platform))!;
  return {
    ladderEntries: (platform, tier, division, page) => (platform === "oc1" ? ladderOc1 : ladder).ladderEntries(platform, tier, division, page),
    matchIds: (platform, puuid, o) => forMatches(platform).matchIdsByPuuid(platform, puuid, o),
    match: (platform, id) => forMatches(platform).match(platform, id),
    timeline: (platform, id) => forMatches(platform).matchTimeline(platform, id),
    requestsByHost: () => {
      const out: Record<string, number> = {};
      for (const c of [...regional.values(), ladder, ladderOc1]) for (const [host, n] of c.requestsByHost) out[host] = (out[host] ?? 0) + n;
      return out;
    },
  };
}
