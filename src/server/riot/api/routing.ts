import { DEFAULT_RIOT_PLATFORM, parsePlatforms as parsePlatformList, regionFor as regionForPlatform, type RiotRegion } from "@/domain/riot-platforms";

/*
  Riot's routing: a platform's regional host, and the platform list. The Riot client (client.ts)
  routes its requests with these, and re-exports them. They are kept apart from the client, which
  builds Riot's requests with the server's key, so a build without the client keeps them: the
  desktop's (apps/desktop/src/platform/riot-client.ts; ADR 0007).
*/

export type Region = RiotRegion;

/** Regional routing host for a platform (see src/domain/riot-platforms.ts for the registry). */
export function regionFor(platform: string): Region {
  return regionForPlatform(platform);
}

/** RIOT_PLATFORMS parser (list, "all" or regional shorthands); defaults to the OCE server. */
export function parsePlatforms(spec: string | undefined, fallback: string[] = [DEFAULT_RIOT_PLATFORM]): string[] {
  return parsePlatformList(spec, fallback);
}
