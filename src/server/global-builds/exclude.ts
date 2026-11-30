import { createHmac } from "node:crypto";

/*
  The team's own accounts, left out of the global builds' sample (docs/GLOBAL_BUILDS.md, "Members
  excluded"): the collector runs on GitHub's runner with no database access, so the app's state
  answer (GET /api/global-builds, under CRON_SECRET) gives it a keyed digest of each member's PUUID,
  never the PUUID. The collector makes the same digest of each ladder entry and match seat it reads
  and drops the ones that match. Keyed with CRON_SECRET, which only the app and the collector hold,
  so the list says nothing to anyone without it; 128 bits, so two players never share one in practice;
  kept in memory for the run only and never printed.
*/

/** One account's digest: HMAC-SHA-256 of its PUUID under the shared secret, its first 32 hex digits. */
export function excludeToken(secret: string, puuid: string): string {
  return createHmac("sha256", secret).update(`uniiverse-global-builds-exclude|${puuid}`, "utf8").digest("hex").slice(0, 32);
}

/** The shape of a digest (what the collector accepts from the app). */
export const EXCLUDE_TOKEN = /^[0-9a-f]{32}$/;

/** A membership test over the digests the app sent: whether a PUUID read from Riot is one of the team's own. */
export function excludedBy(secret: string, tokens: readonly string[]): (puuid: string) => boolean {
  const set = new Set(tokens.filter((t) => EXCLUDE_TOKEN.test(t)));
  if (!set.size) return () => false;
  return (puuid) => set.has(excludeToken(secret, puuid));
}
