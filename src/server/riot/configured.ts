import { DEFAULT_RIOT_PLATFORM, isRiotPlatform } from "@/domain/riot-platforms";
import { normaliseRiotKey } from "@/server/riot/api/client";

/*
  What this server's Riot settings mean, by one rule for every page, loader, action and job: whether
  it holds a Riot API key (the key as the Riot client itself reads it, normaliseRiotKey, so a page
  never offers what the client cannot do), and the server the sign-up region selector starts on. The
  desktop's build swaps this module for the server's answers, which come with the member's snapshot
  (apps/desktop/src/platform/server-facts.ts): the device never holds the key
  (docs/2.0/decisions/0007-riot-server-only.md), and reads no setting of the server's.
  src/server/riot/configured.test.ts holds every other module to this one.
*/
export function riotKeyConfigured(): boolean {
  return normaliseRiotKey(process.env.RIOT_API_KEY) !== null;
}

/**
 * Region the sign-up selector starts on. The selector is only a fallback (Riot confirms the
 * actual server during verification), so it defaults to the team's home server: OCE, or
 * RIOT_DEFAULT_PLATFORM when set.
 */
export function defaultPlatform(env: NodeJS.ProcessEnv = process.env): string {
  const configured = (env.RIOT_DEFAULT_PLATFORM ?? "").trim().toLowerCase();
  return isRiotPlatform(configured) ? configured : DEFAULT_RIOT_PLATFORM;
}
