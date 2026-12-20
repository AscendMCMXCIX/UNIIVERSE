/*
  What change capture logs beyond the catalogue's rows and columns (docs/2.0/SYNC.md, "The change
  log"; phase 9's server design, §3.2). The catalogue (src/sync/catalogue.ts) decides which tables a
  device holds, their keys, owners and filters, and which columns it receives; these rules only make
  capture log less, for columns a device does hold, and say how each of the catalogue's cached
  tables is logged (TIER_C or RANKS, with the catalogue's key). src/server/sync/capture.ts generates
  the triggers from both, and refuses a cached table that is neither, or a class with another key.
*/

export interface CaptureRule {
  /** Columns whose change alone logs nothing: a device keeps its older value until another column changes. */
  quiet?: readonly string[];
  /** Columns compared by floor(epoch / seconds), so changes within one bucket log nothing. Timestamp columns only. */
  buckets?: readonly { column: string; seconds: number }[];
  /**
   * On insert, also log the partition's previous row (the newest one before the new row by `order`),
   * so a device reads that row's final values, which a bucket may have kept from the log.
   */
  flush?: { partition: readonly string[]; order: string };
}

/**
 * The rules in force: none. Every change to a column a device holds is logged.
 *
 * The lever these exist for (the server design's §5.3, levers at five times the team, the second):
 * `rank_snapshots: { buckets: [{ column: "confirmed_at", seconds: 3600 }], flush: { partition:
 * ["account_id", "queue"], order: "captured_at" } }`. The rank watch moves the newest reading's
 * confirmed_at at every run (288 a day), so a 1-hour bucket logs about a twelfth of those updates;
 * the flush still sends a reading's exact last confirmation, which LP attribution reads
 * (src/server/jobs/rank-watch.ts), once the next reading replaces it. Switching it on is the
 * catalogue's decision, recorded with the scale it is for (docs/HOSTING_USAGE.md).
 */
export const CAPTURE_RULES: Readonly<Partial<Record<string, CaptureRule>>> = {};

/**
 * Tier C, the games a device caches when a page asks for them (ADR 0011; the catalogue's CACHED):
 * updates whose content changed and deletes are logged, as invalidations; inserts are not, since a
 * device never holds a game it was not sent. No owner: a game's invalidation reaches every device
 * that may hold it. The keys are the catalogue's.
 */
export const TIER_C = { match_details: { key: ["match_id"] }, match_timelines: { key: ["match_id"] } } as const;

/**
 * The cached ranks (the catalogue's CACHED): inserts, updates and deletes are logged, under their raw
 * PUUID key, the catalogue's. That key stays on the server: it is turned into a stand-in in the
 * server process before any answer leaves (src/server/sync/stand-in.ts), and an erasure forgets it
 * from the log.
 */
export const RANKS = { last_known_ranks: { key: ["puuid"] } } as const;

/**
 * A cached rank's owner: the linked player account of a current member (team_member, not archived)
 * whose PUUID it is, so it reaches only devices that hold that account's statistics; NULL for anyone
 * else (a stranger, or an archived or personal-use player), the "ranks" group every syncing device of
 * the team receives. SQL over the rank's row (alias t), its tables qualified: capture runs with an
 * empty search path.
 */
export const RANKS_OWNER =
  "(SELECT ra.id FROM public.riot_accounts ra JOIN public.players p ON p.id = ra.player_id WHERE ra.puuid = t.puuid AND ra.owner_type = 'player' AND p.team_member AND p.archived_at IS NULL ORDER BY ra.id LIMIT 1)";
