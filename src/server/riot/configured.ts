import { normaliseRiotKey } from "@/server/riot/api/client";

/*
  Whether this server holds a Riot API key, by one rule for every page, loader and job: the key as
  the Riot client itself reads it (normaliseRiotKey), so a page never offers what the client
  cannot do. The desktop's build swaps this module for the server's answer, which comes with the
  member's snapshot (apps/desktop/src/platform/server-facts.ts): the device never holds the key
  (docs/2.0/decisions/0007-riot-server-only.md). src/server/riot/configured.test.ts holds every other
  module to this one.
*/
export function riotKeyConfigured(): boolean {
  return normaliseRiotKey(process.env.RIOT_API_KEY) !== null;
}
