import type { Permission } from "@/server/auth/permissions";

/*
  What the desktop client may hold in its local database, table by table (docs/2.0/SYNC.md).

  The desktop renders the web app's own pages from a local copy of the data, so the copy must hold
  what those pages read for its viewer and nothing more: the directive's rule is that no device
  caches information its user is not allowed to see. Every table of the schema is classified here,
  either replicated (with who receives which rows and columns) or not replicated (with why). A
  table missing from both lists fails `tests/db/sync-catalogue.test.ts`, so a new table is never
  synced, or kept from syncing, without a decision.

  Who receives a row follows the web's own rules (src/server/auth/permissions.ts and
  docs/PROFILE_VISIBILITY.md): a personal-use profile is its own player's and the administrators'
  only (canOpenProfile); a teammate's statistics, their rank included, need "view teammates'
  statistics" (canViewPlayerStats); the admin collections are administrators' only. The scope a
  viewer receives is computed on the server from the stored session (src/server/sync/scope.ts);
  the client is never trusted to say what it may hold.
*/

/** Whose rows: the player the row belongs to, or the Riot account it belongs to (whose player is read through riot_accounts). */
export type RowOwner = { kind: "player"; column: string } | { kind: "account"; column: string };

export type Audience =
  /** Every signed-in account that has finished first-time setup: shared reference data (champions, patches). */
  | { kind: "signed-in" }
  /** The team workspace's own rows (lineup, bookmarks), for holders of any of these permissions. */
  | { kind: "team"; anyOf: readonly Permission[] }
  /** A player's rows: for viewers who may open the profile ("profile") or see its statistics ("stats"). */
  | { kind: "player"; owner: RowOwner; need: "profile" | "stats" }
  /** Administrators only (the Owner and users.is_admin). */
  | { kind: "admin" };

export interface UniqueKey {
  /** Column names, or SQL expressions with "$." before each column ("lower($.username)"). */
  columns: readonly string[];
  /** The index's predicate, for a partial unique index, with "$." before each column. */
  where?: string;
}

export interface ReplicatedTable {
  table: string;
  /** The primary key, or the unique key used as one (the three tables without a primary key). */
  key: readonly string[];
  audience: Audience;
  /**
   * Columns never sent to anyone: secrets, the server's own working state, what the website shows
   * no other member, and retired columns. The copy's column keeps its schema default on new rows;
   * apply.ts never writes it.
   */
  omit?: readonly string[];
  /** Columns sent only with the owner's statistics (canViewPlayerStats): the rank. NULL for other viewers. */
  statsOnly?: readonly string[];
  /**
   * Columns whose whole value only the row's own player receives (the table needs a player owner).
   * Everyone else, administrators included, receives `others`: an SQL expression over the row
   * (alias t) giving the part the web shows them, applied again by the client whenever its scope
   * changes, so it must give the same result when applied to its own output.
   */
  ownerOnly?: ReadonlyArray<{ column: string; others: string }>;
  /** A row filter for every viewer, SQL over the table (alias t). */
  rows?: string;
  /** Unique keys besides `key` (tests/db/sync-catalogue.test.ts holds them equal to the database's). */
  unique?: readonly UniqueKey[];
  /** The row's time, for the local retention window: "ms" an epoch in milliseconds, "time" a timestamp. */
  retention?: { column: string; unit: "ms" | "time" };
}

/** The rank, as docs/PROFILE_VISIBILITY.md §1 defines it: tier, division, LP, queue, ranked wins and losses. */
const RANK_COLUMNS = ["tier", "division", "league_points", "ranked_wins", "ranked_losses", "rank_queue", "rank_updated_at"] as const;

/**
 * A member's YouTube, Twitch and Discord as everyone but the member sees them: only the links
 * switched on to "Show publicly" (domain/social-links isShownPublicly; the web filters them on the
 * server too, src/server/repositories/profile.ts), NULL when none is.
 */
const PUBLIC_SOCIAL_LINKS = `(SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each(CASE WHEN jsonb_typeof(t.social_links) = 'object' THEN t.social_links END) AS e WHERE jsonb_typeof(e.value) = 'object' AND (e.value -> 'public' = 'true'::jsonb OR e.value ->> 'show' = 'public'))`;

/**
 * Replicated tables, parents before children (the applier writes in this order and deletes in the
 * reverse). Provisional for the feasibility prototype (P3): the complete classification, column by
 * column, is part of the sync implementation and its independent review (docs/2.0/PLAN.md).
 */
export const REPLICATED: readonly ReplicatedTable[] = [
  { table: "teams", key: ["id"], audience: { kind: "signed-in" } },
  { table: "patches", key: ["id"], audience: { kind: "signed-in" } },
  { table: "champions", key: ["id"], audience: { kind: "signed-in" }, unique: [{ columns: ["key"] }] },
  { table: "champion_skins", key: ["champion_id", "num"], audience: { kind: "signed-in" } },
  {
    table: "players",
    key: ["id"],
    audience: { kind: "player", owner: { kind: "player", column: "id" }, need: "profile" },
    // public_profile and public_name are retired (nothing shows them; schema/team.ts). notes: the
    // website shows a profile's notes to no other member (src/app/(app)/players/page.tsx), so no
    // device receives them, the member's own and administrators' included (ADR 0019's D4 #3).
    omit: ["public_profile", "public_name", "notes"],
    ownerOnly: [{ column: "social_links", others: PUBLIC_SOCIAL_LINKS }],
  },
  {
    table: "users",
    key: ["id"],
    // Only accounts linked to a player the viewer may open, and only what pages show of them:
    // never the password, the login history, the onboarding answers, the access settings or the
    // certification account's mark (migration 0077; that account has no player, so no copy holds it).
    audience: { kind: "player", owner: { kind: "player", column: "player_id" }, need: "profile" },
    rows: "t.player_id IS NOT NULL",
    omit: ["password_hash", "must_change_password", "temporary_password_expires_at", "last_login_at", "setup_progress", "permission_preset_id", "custom_capabilities", "access_groups", "draft_lead", "certification"],
    unique: [{ columns: ["player_id"] }, { columns: ["lower($.username)"] }, { columns: ["certification"], where: "$.certification" }],
  },
  {
    table: "player_champion_pools",
    key: ["id"],
    audience: { kind: "player", owner: { kind: "player", column: "player_id" }, need: "profile" },
    unique: [{ columns: ["player_id", "slot", "champion_id"] }],
  },
  {
    table: "player_role_pools",
    key: ["player_id", "role", "champion_id"],
    audience: { kind: "player", owner: { kind: "player", column: "player_id" }, need: "profile" },
  },
  {
    table: "riot_accounts",
    key: ["id"],
    // A teammate's linked accounts show on their profile; the rank only with their statistics.
    audience: { kind: "player", owner: { kind: "player", column: "player_id" }, need: "profile" },
    rows: "t.owner_type = 'player'",
    statsOnly: RANK_COLUMNS,
    unique: [{ columns: ["puuid"] }, { columns: ["platform", "game_name", "tag_line"] }, { columns: ["player_id"], where: "$.label = 'main' AND $.player_id IS NOT NULL" }],
  },
  {
    table: "account_matches",
    key: ["account_id", "match_id"],
    audience: { kind: "player", owner: { kind: "account", column: "account_id" }, need: "stats" },
    retention: { column: "game_creation", unit: "ms" },
  },
  { table: "account_mastery", key: ["account_id", "champion_id"], audience: { kind: "player", owner: { kind: "account", column: "account_id" }, need: "stats" } },
  {
    table: "account_champion_history",
    key: ["account_id", "champion_id", "role", "queue_group", "patch"],
    audience: { kind: "player", owner: { kind: "account", column: "account_id" }, need: "stats" },
  },
  {
    table: "rank_snapshots",
    key: ["id"],
    audience: { kind: "player", owner: { kind: "account", column: "account_id" }, need: "stats" },
    unique: [{ columns: ["account_id", "queue", "captured_at"] }],
    retention: { column: "captured_at", unit: "time" },
  },
  { table: "lineups", key: ["id"], audience: { kind: "team", anyOf: ["view-team"] } },
  {
    table: "lineup_slots",
    key: ["lineup_id", "role"],
    audience: { kind: "team", anyOf: ["view-team"] },
    unique: [{ columns: ["lineup_id", "player_id"] }],
  },
  { table: "lineup_substitutes", key: ["lineup_id", "role"], audience: { kind: "team", anyOf: ["view-team"] } },
];

export type NotReplicatedReason =
  /** Secrets or security records: never leave the server. */
  | "secret"
  /** The server's own operations, read by admin pages through the server. */
  | "server"
  /** Too large to copy to every device: read through the server when needed, kept locally once read. */
  | "on-demand"
  /** Pictures, served by their image routes. */
  | "image"
  /** Retired features: kept on the server, read by nothing. */
  | "retired"
  /** Not yet classified by the prototype: decided in the sync implementation. */
  | "undecided";

/** Tables the desktop never holds a copy of, with the reason. */
export const NOT_REPLICATED: Readonly<Record<string, NotReplicatedReason>> = {
  sessions: "secret",
  ended_desktop_sessions: "secret",
  certification_windows: "secret",
  auth_failures: "secret",
  activation_codes: "secret",
  invites: "secret",
  privacy_erasures: "secret",
  brand_upload_chunks: "server",
  job_runs: "server",
  data_refresh_status: "server",
  db_egress_daily: "server",
  web_vitals_daily: "server",
  uniiverse_migrations: "server",
  static_digests: "server",
  global_build_cursors: "server",
  global_build_names: "on-demand",
  global_build_population: "on-demand",
  global_build_totals: "on-demand",
  global_builds: "on-demand",
  match_details: "on-demand",
  match_timelines: "on-demand",
  match_multikills: "on-demand",
  last_known_ranks: "on-demand",
  brand_assets: "image",
  user_avatars: "image",
  player_card_banners: "image",
  development_objectives: "retired",
  development_plans: "retired",
  ranked_blocks: "retired",
  ranked_games: "retired",
  ranked_profiles: "retired",
  app_settings: "undecided",
  audit_events: "undecided",
  permission_presets: "undecided",
  matchup_notes: "undecided",
  player_tags: "undecided",
  team_bookmarks: "undecided",
};

export function replicatedTable(name: string): ReplicatedTable | undefined {
  return REPLICATED.find((t) => t.table === name);
}

/** The columns a table sends, in its column order, given the table's columns as the database lists them. */
export function syncedColumns(table: ReplicatedTable, columns: readonly string[]): string[] {
  const omit = new Set(table.omit ?? []);
  return columns.filter((c) => !omit.has(c));
}
