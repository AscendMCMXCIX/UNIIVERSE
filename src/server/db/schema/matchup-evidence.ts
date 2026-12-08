import { pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

/**
 * One hash per champion, item and rune for each patch Data Dragon was read at (version-check), so
 * Admin's Data & Integrations and /api/health can count what changed between two patches
 * (server/riot/static/digests.ts): a champion's base stats and each ability's cooldown, ranks and
 * text; an item's stats, gold and text; a rune's text. Static data Riot publishes; nothing about any player.
 */
export const staticDigests = pgTable(
  "static_digests",
  {
    /** The patch as stored ("16.22"). */
    patch: text("patch").notNull(),
    /** "champion" | "item" | "rune" */
    kind: text("kind").notNull(),
    /** The champion's Data Dragon id, or the item's or rune's number. */
    key: text("key").notNull(),
    hash: text("hash").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.patch, t.kind, t.key] })],
);
