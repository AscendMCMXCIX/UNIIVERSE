import { doublePrecision, integer, jsonb, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";
import type { GlobalKinds } from "@/domain/global-builds";

/*
  Champion Intel's global builds (docs/GLOBAL_BUILDS.md, "Storage"; migration 0073): anonymous
  weighted counts of what the ranked ladders' players of every tier (the frame, Iron IV to
  Challenger: domain/global-builds FRAME_FLOOR) in every region play, from a sample of public
  matches, PREPARED AND SWITCHED OFF (server/global-builds/switch.ts): nothing writes here until the
  owner's steps are done. Tiers are text: the frame's tiers are held by the ingestion route's
  schemas, not here. Counts only: no column can hold a player, a match id or a Riot ID, every value
  has its kind's strict format (domain/global-builds validKindValue), and
  tests/db/global-builds.test.ts refuses any identifier column in a `global_build*` table. Stored per
  patch; only the current patch and the two before it are kept, and the page reads the three
  together (server/global-builds/store.ts).
*/

/**
 * One row per patch, category, champion, role and rank group (migration 0075): n the seats observed, w, w2 and ww the weighted
 * sums (Σw, Σw², Σw of the seats that won), tl the seats whose timeline was read, and kinds every
 * counted kind's values packed ({ kind: [[value, n, w, w2, ww], …] }, each kind's total entry first,
 * its 40 heaviest values after it). The key leads with the champion, so the page's read (one
 * champion, the three patches kept, every category) is a range of it.
 */
export const globalBuilds = pgTable(
  "global_builds",
  {
    /** Internal patch ("16.23"). */
    patch: text("patch").notNull(),
    /** "rift", "arena" or "aram" (ARAM: Mayhem is never collected). */
    category: text("category").notNull(),
    /** Riot's numeric champion key. */
    champion: integer("champion").notNull(),
    /** A Rift position (TOP, JUNGLE, MIDDLE, BOTTOM, UTILITY), or "all". */
    role: text("role").notNull(),
    /** Summoner's Rift's rank group (iron-silver, gold-platinum, emerald-diamond, master-plus: the drawn player's ladder tier, kept only as this group), or "all" (ARAM, Arena). Migration 0075. */
    rankGroup: text("rank_group").notNull().default("all"),
    n: integer("n").notNull(),
    w: doublePrecision("w").notNull(),
    w2: doublePrecision("w2").notNull(),
    ww: doublePrecision("ww").notNull(),
    tl: integer("tl").notNull().default(0),
    kinds: jsonb("kinds").$type<GlobalKinds>().notNull().default({}),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: "global_builds_pk", columns: [t.champion, t.patch, t.category, t.role, t.rankGroup] })],
);

/** A category's sample on a patch, per rank group (Summoner's Rift's; "all" in ARAM and Arena): games (matches) observed and their Σ weight, the servers and tiers seen, the first and last window: the page's source line. */
export const globalBuildTotals = pgTable(
  "global_build_totals",
  {
    patch: text("patch").notNull(),
    category: text("category").notNull(),
    /** As global_builds.rank_group. Migration 0075. */
    rankGroup: text("rank_group").notNull().default("all"),
    n: integer("n").notNull().default(0),
    w: doublePrecision("w").notNull().default(0),
    /** Platform routing values ("euw1"): servers, not people. */
    platforms: jsonb("platforms").$type<string[]>().notNull().default([]),
    /** The frame's ladder tiers seen ("GOLD"). */
    tiers: jsonb("tiers").$type<string[]>().notNull().default([]),
    firstWindow: timestamp("first_window", { withTimezone: true }),
    lastWindow: timestamp("last_window", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: "global_build_totals_pk", columns: [t.patch, t.category, t.rankGroup] })],
);

/** Each platform's window cursor: the end of the last window counted, so every window is counted once (moved in the same transaction as its counts). */
export const globalBuildCursors = pgTable("global_build_cursors", {
  /** Riot's platform routing value ("euw1"): a server, not a person. */
  platform: text("platform").primaryKey(),
  windowEnd: timestamp("window_end", { withTimezone: true }).notNull(),
  windows: integer("windows").notNull().default(0),
  games: integer("games").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Each stratum of the frame's player count on a patch (Iron IV to Challenger, 31 per platform; its last page found once a patch): the weights' population. Counts only: the ladders are never stored. */
export const globalBuildPopulation = pgTable(
  "global_build_population",
  {
    patch: text("patch").notNull(),
    platform: text("platform").notNull(),
    /** IRON … CHALLENGER (the frame's tiers; text, so a change of the frame needs no migration). */
    tier: text("tier").notNull(),
    /** I … IV ("I" for Master and above). */
    division: text("division").notNull(),
    players: integer("players").notNull(),
    /** The stratum's pages (its last page's number): a sampled page is drawn uniformly from 1 to this. */
    pages: integer("pages").notNull(),
    readAt: timestamp("read_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ name: "global_build_population_pk", columns: [t.patch, t.platform, t.tier, t.division] })],
);

/** Arena augment names (and rarity) per patch, from CommunityDragon's cherry-augments.json, read by the collector once a patch: names only, no icons. */
export const globalBuildNames = pgTable(
  "global_build_names",
  {
    patch: text("patch").notNull(),
    /** "augment". */
    kind: text("kind").notNull(),
    id: integer("id").notNull(),
    name: text("name").notNull(),
    /** silver, gold, prismatic, or "" where unknown. */
    rarity: text("rarity").notNull().default(""),
  },
  (t) => [primaryKey({ name: "global_build_names_pk", columns: [t.patch, t.kind, t.id] })],
);
