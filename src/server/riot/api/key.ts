/*
  The shape of a Riot key, as the server reads it from RIOT_API_KEY: trimmed of what a paste brings,
  checked against the shape Riot issues, and named by its last characters. Only the server holds a
  key; the Riot client (client.ts, which re-exports this module) reads it, as do the modules that
  src/server/riot/configured.test.ts lists. Kept apart from the client so a build without the
  client keeps these: the desktop's (apps/desktop/src/platform/riot-client.ts; ADR 0007).
*/

/** Trims whitespace and stray quotes that sometimes come along when a key is pasted into a dashboard. */
export function normaliseRiotKey(raw: string | undefined): string | null {
  const key = (raw ?? "").trim().replace(/^["']+|["']+$/g, "").trim();
  return key || null;
}

export const RIOT_KEY_PATTERN = /^RGAPI-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Riot keys (development, personal and production alike) are "RGAPI-" followed by a UUID. */
export function riotKeyWarning(key: string): string | undefined {
  return RIOT_KEY_PATTERN.test(key) ? undefined : "RIOT_API_KEY does not look like a Riot key (expected RGAPI-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx); check the value in the host's environment variables.";
}

/** The key's last four characters, enough to tell which key a deployment is using without revealing it. */
export function riotKeyFingerprint(key: string): string {
  return `…${key.slice(-4)}`;
}
