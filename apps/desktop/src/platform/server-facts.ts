/*
  What the web's pages read from the server's environment, which the device cannot know: whether
  the server holds a Riot API key, whether its public pages may show Riot data, the time zone its
  pages write dates in, and the server the sign-up region selector starts on. The server sends them
  with the member's snapshot (docs/2.0/PLAN.md: the session in phase 8, each sync in phase 9), as
  src/server/desktop/server-facts.ts builds them; the desktop's swaps of src/server/riot/configured.ts,
  src/server/public/access.ts and src/lib/time-zone-setting.ts read them here.

  Until the server has said, the two switches read as off: the pages then show the web's notice that
  Riot data is not available, with no Refresh or rank checks, rather than offering what the server
  may not be able to do. The link form stays, as on the web; its action runs on the server, which may
  hold a key and link the account while the notice says it cannot (docs/2.0/PLAN.md §8, until the
  server's word arrives). The server decides again for any action they lead to. The time zone and
  the platform read as the web's defaults until then (src/lib/format.ts: Sydney; oc1).

  The facts are a contract with installed desktops (ADR 0013): a field is never renamed or given
  another meaning, a new field is optional, and a field a desktop does not know is ignored. So an
  older server's answer, without the optional fields, still reads, and a newer one's extra fields are
  dropped (readServerFacts).
*/
import { isRiotPlatform } from "@/domain/riot-platforms";
import type { desktopServerFacts } from "@/server/desktop/server-facts";

export interface ServerFacts {
  /** The server holds a Riot API key (src/server/riot/configured.ts). */
  riotConfigured: boolean;
  /** The server's public pages may show Riot data (src/server/public/access.ts). */
  publicRiotData: boolean;
  /**
   * The time zone the server's pages write dates in (src/lib/format.ts, displayTimeZone()): an IANA
   * name or a UTC offset (ZONE). format.ts applies its own rule to it on the device too, so a zone
   * this runtime does not know gives UTC, as on the server. Absent: the web's default zone.
   */
  timeZone?: string;
  /** The server the sign-up region selector starts on (defaultPlatform(), src/server/riot/configured.ts). Absent: oc1. */
  defaultRiotPlatform?: string;
}

/**
 * A time zone as the server can send it, at most 64 characters: an IANA name's shape ("UTC",
 * "Australia/Sydney", "Etc/GMT+10", "America/Argentina/Buenos_Aires", "America/Port-au-Prince"), or
 * a UTC offset as Intl takes one ("+05:30", "-0300", "+10"), whose minus may also be U+2212 MINUS
 * SIGN, as offsets are written in print (Node's and Chromium's Intl take it, and no other sign).
 * The server sends its setting as format.ts resolved it (displayTimeZone()): trimmed, but as
 * written, and its Intl takes all of these. Only the shape is checked here: whether this runtime
 * knows the zone is format.ts's rule.
 */
const ZONE = /^(?:[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+){0,2}|[-+\u2212]\d{2}(?::?\d{2})?)$/;
const ZONE_MAX = 64;

/**
 * The server's facts from what it sent: a plain object whose riotConfigured and publicRiotData are
 * booleans, otherwise null (the server has not said). Of the optional facts, a time zone is kept
 * only in the shape of a zone's name or a UTC offset (ZONE), and a platform only if it is a Riot
 * platform (as its id, lower-case). Unknown fields are not copied.
 */
export function readServerFacts(raw: unknown): ServerFacts | null {
  if (typeof raw !== "object" || raw === null) return null;
  const prototype: unknown = Object.getPrototypeOf(raw);
  if (prototype !== Object.prototype && prototype !== null) return null;
  const fields = raw as Record<string, unknown>;
  if (typeof fields.riotConfigured !== "boolean" || typeof fields.publicRiotData !== "boolean") return null;
  const facts: ServerFacts = { riotConfigured: fields.riotConfigured, publicRiotData: fields.publicRiotData };
  const zone = fields.timeZone;
  if (typeof zone === "string" && zone.length <= ZONE_MAX && ZONE.test(zone)) facts.timeZone = zone;
  const platform = fields.defaultRiotPlatform;
  if (typeof platform === "string" && isRiotPlatform(platform)) facts.defaultRiotPlatform = platform.toLowerCase();
  return facts;
}

let facts: ServerFacts | null = null;

export function setServerFacts(next: ServerFacts | null): void {
  facts = next;
}

export function serverFacts(): ServerFacts | null {
  return facts;
}

/**
 * What the server's own producer sends is what the device reads: checked when the desktop is
 * type-checked, through a type-only import, so nothing of the server enters the bundle.
 */
type Takes<T extends ServerFacts> = T;
export type TakesServerFacts = Takes<ReturnType<typeof desktopServerFacts>>;
