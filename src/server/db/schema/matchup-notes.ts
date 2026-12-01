import { sql } from "drizzle-orm";
import { check, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { users } from "./auth";

/** A note point's levels, as the retired notes stored them ("Levels 1–3", "Level 6", or none). */
type NoteLevels = "1-3" | "6" | null;
/** A note's source, as the retired notes stored it: its kind, title, https address ("" for none) and the patch it was read on. */
interface NoteSource {
  kind: string;
  title: string;
  url: string;
  patch: string;
}

/**
 * The retired MATCHUP INTEL's reviewed notes (migration 0071; docs/MATCHUP_INTEL.md): short
 * observations about two champions' kits in one lane that team administrators wrote and reviewed
 * from 27 Nov 2026, shown in Champion Intel's Compare with that lane. Retired on 1 Dec 2026 (the
 * owner's request: Champion Intel is a quick lookup of abilities and builds and runes): nothing
 * reads or writes the table since, and it is kept as stored with its rows (no destructive
 * migration). Removing this definition would make the next `pnpm db:generate` drop the table, so it
 * stays, its columns exactly as migration 0071 made them.
 *
 * - The three account links (reviewed_by, created_by, updated_by) are still set to NULL by an
 *   erasure (server/privacy/erasure.ts) and by the account's deletion.
 * - History is in Audit Logs (audit_events, action matchup-note.*), whose earlier entries still read.
 * Static and editorial content only: nothing about any player's games.
 */
export const matchupNotes = pgTable(
  "matchup_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** "opponent" | "pair" */
    scope: text("scope").notNull(),
    /** "TOP" | "JUNGLE" | "MID" | "ADC" | "SUPPORT" */
    role: text("role").notNull(),
    /** The lane opponent's Data Dragon id. */
    opponentId: text("opponent_id").notNull(),
    /** The champion played (a pair note); NULL for an opponent note. */
    championId: text("champion_id"),
    /** "draft" | "published" | "retired" */
    status: text("status").notNull().default("draft"),
    points: jsonb("points").$type<Array<{ text: string; refs: string[]; levels: NoteLevels }>>().notNull(),
    sources: jsonb("sources").$type<NoteSource[]>().notNull().default(sql`'[]'::jsonb`),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    /** The patch reviewed on, internal ("16.23"), and its Data Dragon version ("16.23.1"). */
    reviewedPatch: text("reviewed_patch"),
    reviewedVersion: text("reviewed_version"),
    /** Each scope champion's kit hash at the review: { "Darius": "…" }. */
    kitHashes: jsonb("kit_hashes").$type<Record<string, string>>(),
    /** Each scope champion's abilities' hashes at the review, for "what changed" in words: { "Darius": { "E": "…" } }. */
    abilityHashes: jsonb("ability_hashes").$type<Record<string, Record<string, string>>>(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("matchup_notes_scope_check", sql`${t.scope} IN ('opponent', 'pair') AND ((${t.scope} = 'pair') = (${t.championId} IS NOT NULL))`),
    check("matchup_notes_role_check", sql`${t.role} IN ('TOP', 'JUNGLE', 'MID', 'ADC', 'SUPPORT')`),
    check("matchup_notes_status_check", sql`${t.status} IN ('draft', 'published', 'retired')`),
    check("matchup_notes_review_check", sql`${t.status} <> 'published' OR (${t.reviewedAt} IS NOT NULL AND ${t.reviewedPatch} IS NOT NULL AND ${t.kitHashes} IS NOT NULL)`),
    // One live note (a draft or a published one) per scope: retiring one frees its place.
    uniqueIndex("matchup_notes_live_idx").on(t.scope, t.role, t.opponentId, sql`coalesce(${t.championId}, '')`).where(sql`${t.status} <> 'retired'`),
    // The retired band's read: a role's published notes about one opponent (kept with the table).
    index("matchup_notes_read_idx").on(t.role, t.opponentId).where(sql`${t.status} = 'published'`),
  ],
);
