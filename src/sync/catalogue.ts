import type { AccountSet, IdSet, PlayerSet, ViewerSet } from "./audience";

/*
  What the desktop client may hold in its local database, table by table and column by column
  (docs/2.0/SYNC.md; docs/2.0/design/phase-9/catalogue-privacy.md §3.1–3.6).

  The desktop renders the web app's own pages from a local copy of the data, so the copy holds what
  those pages read for its viewer and nothing more: no device caches information its user is not
  allowed to see. Every table of the schema is classified here once: replicated (REPLICATED), cached
  when a page asks for it (CACHED), or never on the device (NOT_REPLICATED, with why). Every column
  of a table the device stores has a rule. tests/db/sync-catalogue.test.ts fails on a table or a
  column without a decision, so nothing is synced, or kept from syncing, without one.

  The rules name audience sets (src/sync/audience.ts), which the server works out from the stored
  session on every request (src/server/sync/scope.ts). Both sides apply the same rules: the server
  to what it sends, the device again to what it writes and to what it already holds
  (src/sync/rules.ts, src/sync/redact.ts). The device can only remove or blank, never add.
*/

/** The epoch, the fallback for times the viewer may not hold (ISO text, as rows travel in JSON). */
export const EPOCH = "1970-01-01T00:00:00.000Z";

/** A literal a fallback writes: text, a number, a boolean, or the empty JSON array. */
export type FallbackValue = string | number | boolean | readonly [];

/**
 * What the copy holds in place of a value the viewer may not hold. Each one satisfies the copy's
 * NOT NULL, unique and CHECK constraints (the catalogue test writes two fallback rows per table):
 * - `null`: NULL;
 * - `literal`: the value given (where the column has a constant default, that default);
 * - `uniqueText`: the prefix and the row's id ("@" for usernames, "~" for Riot names), unique;
 * - `epochIfSet`: NULL when the value is NULL, otherwise the epoch.
 */
export type Fallback = { null: true } | { literal: FallbackValue } | { uniqueText: "@" | "~" } | { epochIfSet: true };

/**
 * The reductions, each applied by redactRow on both sides (catalogue §3.3, §3.4):
 * - `historyBackfill` (riot_accounts.history_backfill): for L, the season's collection without its
 *   per-queue positions; NULL for everyone else;
 * - `setupDone` (users.setup_completed_at): the value for self; for everyone else NULL when NULL,
 *   otherwise the epoch;
 * - `demoMark` (riot_accounts.label and sync_status): the value for L; for everyone else "demo"
 *   kept, otherwise the rule's `else`;
 * - `publicLinks` (players.social_links): the whole value for self; the links shown publicly for
 *   R, K and D; NULL for everyone else;
 * - `multikillRates` (app_settings.value and updated_at, key "multikill-champion-rates" only):
 *   without the erasure marks, the match counts and the `own` entries outside St; updated_at the epoch.
 */
export type ReduceFn = "historyBackfill" | "setupDone" | "demoMark" | "publicLinks" | "multikillRates";

/** Where a column holds PUUIDs: the column itself, each element's `puuid` ("$[*].puuid") or the keys of `p` ("$.p.keyvalue().key"). */
export type StandInPath = "$[*].puuid" | "$.p.keyvalue().key";

export type ColumnRule =
  /** Sent to every holder of the row. */
  | { kind: "send" }
  /** Never selected or sent; the copy writes the fallback (NULL when none is given). */
  | { kind: "never"; fallback?: Fallback }
  /**
   * The value for holders in one of `sets`, the fallback for the rest. A player set is tested on
   * the table's player column, an account set on its account column; "self" on the player column,
   * or with `by: "user"` on the user column against the viewer's user id.
   */
  | { kind: "to"; sets: readonly IdSet[]; by: "player" | "account" | "user"; else: Fallback }
  /** A PUUID column, or a JSON value holding PUUIDs: stand-ins only (src/server/sync/stand-in.ts). */
  | { kind: "standIn"; path?: StandInPath }
  /** One of the reductions; `else` is demoMark's value for everyone outside L. */
  | { kind: "reduce"; fn: ReduceFn; else?: Fallback };

/**
 * Which rows a viewer holds. Built into SQL once (src/sync/rules.ts rowCondition): the server's
 * filters and the device's DELETE … WHERE NOT (rule) are the same text.
 */
export interface RowRule {
  /** Who holds any row of the table: S, every syncing session, or a viewer set. */
  viewers: ViewerSet;
  /** The sets the row's owner must be in, one of them (tested as in a `to` rule); absent: every row. */
  sets?: readonly IdSet[];
  /** A viewer set whose holders get every row the filter passes, whatever `sets` says. */
  all?: ViewerSet;
  /**
   * A static filter: SQL over the row (alias t) with no parameter and every table qualified with
   * `public.`, so change capture applies it too (it runs with an empty search path).
   */
  filter?: string;
  /** Rows that `where` (static SQL, as `filter`) matches are held only by holders of `viewers`. */
  gates?: ReadonlyArray<{ where: string; viewers: ViewerSet }>;
  /**
   * Rows also held when two players of `members` played the row's match (column `match`) together:
   * account_matches rows with a champion, of player accounts, on two different players (team_bookmarks).
   */
  together?: { members: PlayerSet; match: string };
}

export interface UniqueKey {
  /** Column names, or SQL expressions with "$." before each column ("lower($.username)"). */
  columns: readonly string[];
  /** The index's predicate, for a partial unique index, with "$." before each column. */
  where?: string;
}

/** The columns that say whose a row is: its player, its Riot account and a user it names. */
export interface TableIds {
  player?: string;
  account?: string;
  user?: string;
}

export interface TableRule {
  table: string;
  /** The primary key, or the unique key used as one (the tables without a primary key). */
  key: readonly string[];
  /** The columns the sets are tested on. */
  ids?: TableIds;
  rows: RowRule;
  /** Every column of the table, each with its rule. */
  columns: Readonly<Record<string, ColumnRule>>;
  /** Unique keys besides `key` (the catalogue test holds them equal to the database's). */
  unique?: readonly UniqueKey[];
  /** The retention window (catalogue §3.7): games from heldFrom − 2 days; readings in effect from heldFrom − 21 days. */
  retention?: "games" | "readings";
}

const send = { kind: "send" } as const;
const never = (fallback?: Fallback): ColumnRule => (fallback ? { kind: "never", fallback } : { kind: "never" });
const NULL: Fallback = { null: true };
const literal = (value: FallbackValue): Fallback => ({ literal: value });
const sent = (...names: string[]): Record<string, ColumnRule> => Object.fromEntries(names.map((n) => [n, send]));
const to = (sets: readonly IdSet[], by: "player" | "account" | "user", fallback: Fallback): ColumnRule => ({ kind: "to", sets, by, else: fallback });

/** R ∪ K ∪ D ∪ self: who sees a profile's own fields. */
const PROFILE: readonly PlayerSet[] = ["R", "K", "D", "self"];
const L: readonly AccountSet[] = ["L"];
const SA: readonly AccountSet[] = ["SA"];

/** The current lineup's rows: a static filter (`is_current` is set only when a lineup is made, team.ts:328-334). */
const CURRENT_LINEUP = "EXISTS (SELECT 1 FROM public.lineups l WHERE l.id = t.lineup_id AND l.is_current)";

/** The multikill rates' row (src/server/leaderboards/multikill-rates-row.ts MULTIKILL_RATES_KEY). */
export const MULTIKILL_RATES_KEY = "multikill-champion-rates";

/**
 * The app_settings keys a device holds (catalogue §3.4): the branding, the resources, Riot's static
 * data for every syncing session; the multikill rates for statsHolder. Every other key is never sent
 * (ability_range_review, riot-credential, leases and job marks, privacy:erasures, sync_log_floor).
 */
export const APP_SETTINGS_KEYS = ["branding", "resources", "riot_assets", "riot_build_data", "riot_shard_names", "champion_abilities", MULTIKILL_RATES_KEY] as const;

/**
 * Replicated tables, parents before children: the device writes them in this order and deletes in
 * the reverse.
 */
export const REPLICATED: readonly TableRule[] = [
  {
    table: "teams",
    key: ["id"],
    rows: { viewers: "S" },
    columns: sent("id", "name", "primary_pool_limit", "secondary_pool_limit", "created_at", "updated_at"),
  },
  {
    table: "patches",
    key: ["id"],
    rows: { viewers: "S" },
    columns: sent("id", "ddragon_version", "is_current", "first_seen_at", "sort_key"),
  },
  {
    table: "champions",
    key: ["id"],
    rows: { viewers: "S" },
    columns: sent("id", "key", "name", "title", "tags", "attack_range", "info", "partype", "image_full", "first_seen_version", "last_seen_version", "fingerprint", "source", "is_active", "created_at", "updated_at"),
    unique: [{ columns: ["key"] }],
  },
  {
    table: "champion_skins",
    key: ["champion_id", "num"],
    rows: { viewers: "S" },
    columns: sent("champion_id", "num", "skin_id", "name", "first_seen_version", "last_seen_version", "is_active", "updated_at", "kind", "parent_num", "splash_status", "splash_signature", "splash_checked_at"),
  },
  {
    // A co-player (C) holds only what a game names: the name, the team and the membership.
    table: "players",
    key: ["id"],
    ids: { player: "id" },
    rows: { viewers: "S", sets: ["R", "K", "D", "self", "C"] },
    columns: {
      ...sent("id", "team_id", "display_name", "team_member", "archived_at"),
      primary_role: to(PROFILE, "player", NULL),
      secondary_role: to(PROFILE, "player", NULL),
      additional_roles: to(PROFILE, "player", literal([])),
      group: to(PROFILE, "player", literal("main")),
      sort_order: to(PROFILE, "player", literal(0)),
      created_at: to(PROFILE, "player", literal(EPOCH)),
      featured_champion_id: to(PROFILE, "player", NULL),
      featured_skin_num: to(PROFILE, "player", NULL),
      card_accent: to(PROFILE, "player", NULL),
      card_style: to(PROFILE, "player", NULL),
      card_banner_version: to(PROFILE, "player", NULL),
      updated_at: to(PROFILE, "player", literal(EPOCH)),
      // Read only by the owner's /welcome and by Admin → People, online.
      riot_id: to(["self"], "player", NULL),
      social_links: { kind: "reduce", fn: "publicLinks" },
      // The website shows a profile's notes to no other member (src/app/(app)/players/page.tsx), so
      // no device receives them, the member's own and administrators' included (ADR 0019's D4 #3).
      notes: never(literal("")),
      // Retired: nothing shows them (schema/team.ts).
      public_profile: never(literal(false)),
      public_name: never(NULL),
    },
  },
  {
    // Only accounts linked to a player the viewer may open, and only what pages show of them: never
    // the password, the login history, the onboarding answers, the access settings or the
    // certification account's mark (migration 0077; that account has no player, so no copy holds
    // it). Capabilities reach the desktop in the session snapshot, never from these columns.
    table: "users",
    key: ["id"],
    ids: { player: "player_id", user: "id" },
    rows: { viewers: "S", sets: PROFILE, filter: "t.player_id IS NOT NULL" },
    columns: {
      ...sent("id", "player_id", "avatar_version", "is_active"),
      setup_completed_at: { kind: "reduce", fn: "setupDone" },
      // '@' cannot occur in a username (users.ts:49), so '@' || id is unique and never a real one.
      username: to(["self"], "player", { uniqueText: "@" }),
      display_name: to(["self"], "player", literal("")),
      role: to(["self"], "player", literal("player")),
      is_admin: to(["self"], "player", literal(false)),
      password_hash: never(NULL),
      must_change_password: never(literal(false)),
      temporary_password_expires_at: never(NULL),
      last_login_at: never(NULL),
      setup_progress: never(NULL),
      permission_preset_id: never(NULL),
      custom_capabilities: never(NULL),
      access_groups: never(literal([])),
      draft_lead: never(literal(false)),
      created_at: never(literal(EPOCH)),
      updated_at: never(literal(EPOCH)),
      certification: never(NULL),
    },
    unique: [{ columns: ["player_id"] }, { columns: ["lower($.username)"] }, { columns: ["certification"], where: "$.certification" }],
  },
  {
    table: "player_champion_pools",
    key: ["id"],
    ids: { player: "player_id" },
    rows: { viewers: "S", sets: PROFILE },
    columns: sent("id", "player_id", "slot", "champion_id", "position", "created_at"),
    unique: [{ columns: ["player_id", "slot", "champion_id"] }],
  },
  {
    table: "player_role_pools",
    key: ["player_id", "role", "champion_id"],
    ids: { player: "player_id" },
    rows: { viewers: "S", sets: PROFILE },
    columns: sent("player_id", "role", "champion_id", "position", "created_at"),
  },
  {
    // L's accounts in full but for the rank (SA) and the sync error (D, self); CA's accounts only as
    // a game names them, with the linked Riot ID the web shows for a current member (catalogue §3.2).
    table: "riot_accounts",
    key: ["id"],
    ids: { player: "player_id", account: "id" },
    rows: { viewers: "S", sets: ["L", "CA"], filter: "t.owner_type = 'player'" },
    columns: {
      ...sent("id", "owner_type", "player_id", "platform", "platform_source"),
      puuid: { kind: "standIn" },
      game_name: to(["D", "self", "CA"], "player", { uniqueText: "~" }),
      tag_line: to(["D", "self", "CA"], "player", literal("")),
      // Not the default "main" for everyone else: riot_accounts_one_main_idx holds one main account
      // per player, and a viewer outside L can hold two of one player's accounts (CA).
      label: { kind: "reduce", fn: "demoMark", else: literal("alt") },
      sync_status: { kind: "reduce", fn: "demoMark", else: literal("never") },
      sort_order: to(L, "account", NULL),
      role: to(L, "account", NULL),
      created_at: to(L, "account", literal(EPOCH)),
      resolve_attempts: to(L, "account", literal(0)),
      last_sync_at: to(L, "account", NULL),
      sync_cursor: to(L, "account", NULL),
      // It quotes other Riot IDs (sync.ts:255-260).
      sync_error: to(["D", "self"], "player", NULL),
      history_backfill: { kind: "reduce", fn: "historyBackfill" },
      // The rank, as docs/PROFILE_VISIBILITY.md §1 defines it: with the player's statistics only.
      tier: to(SA, "account", NULL),
      division: to(SA, "account", NULL),
      league_points: to(SA, "account", NULL),
      ranked_wins: to(SA, "account", NULL),
      ranked_losses: to(SA, "account", NULL),
      rank_updated_at: to(SA, "account", NULL),
      rank_queue: to(SA, "account", NULL),
      // Admin diagnostics and server jobs only.
      puuid_resolved_at: never(NULL),
      riot_id_checked_at: never(NULL),
      updated_at: never(literal(EPOCH)),
    },
    unique: [{ columns: ["puuid"] }, { columns: ["platform", "game_name", "tag_line"] }, { columns: ["player_id"], where: "$.label = 'main' AND $.player_id IS NOT NULL" }],
  },
  {
    table: "account_matches",
    key: ["account_id", "match_id"],
    ids: { account: "account_id" },
    rows: { viewers: "S", sets: SA },
    columns: sent(
      "account_id",
      "match_id",
      "game_creation",
      "queue_id",
      "champion_id",
      "role",
      "win",
      "enemy_champion_id",
      "patch",
      "game_duration",
      "kills",
      "deaths",
      "assists",
      "cs",
      "damage",
      "vision_score",
      "team_id",
      "gold",
      "wards_placed",
      "team_kills",
      "team_damage",
      "extra_stats",
      "summarised_at",
    ),
    retention: "games",
  },
  {
    table: "account_mastery",
    key: ["account_id", "champion_id"],
    ids: { account: "account_id" },
    rows: { viewers: "S", sets: SA },
    columns: sent("account_id", "champion_id", "points", "level", "last_played_at"),
  },
  {
    table: "account_champion_history",
    key: ["account_id", "champion_id", "role", "queue_group", "patch"],
    ids: { account: "account_id" },
    rows: { viewers: "S", sets: SA },
    columns: sent("account_id", "champion_id", "role", "queue_group", "patch", "games", "wins", "kills", "deaths", "assists", "last_played_at"),
  },
  {
    table: "rank_snapshots",
    key: ["id"],
    ids: { account: "account_id" },
    rows: { viewers: "S", sets: SA },
    columns: sent("id", "account_id", "queue", "tier", "division", "league_points", "wins", "losses", "captured_at", "confirmed_at"),
    unique: [{ columns: ["account_id", "queue", "captured_at"] }],
    retention: "readings",
  },
  {
    // The current lineup only (getCurrentLineup, team.ts:328-334).
    table: "lineups",
    key: ["id"],
    rows: { viewers: "S", filter: "t.is_current" },
    columns: sent("id", "team_id", "name", "is_current", "created_at", "updated_at", "is_saved", "last_used_at"),
  },
  {
    // LU holds every slot of the current lineup; everyone else only their own.
    table: "lineup_slots",
    key: ["lineup_id", "role"],
    ids: { player: "player_id" },
    rows: { viewers: "S", sets: ["self"], all: "LU", filter: CURRENT_LINEUP },
    columns: sent("lineup_id", "role", "player_id"),
    unique: [{ columns: ["lineup_id", "player_id"] }],
  },
  {
    // The current lineup's substitutes who are current members (the Team page shows only those, roster.ts:125-130).
    table: "lineup_substitutes",
    key: ["lineup_id", "role"],
    ids: { player: "player_id" },
    rows: { viewers: "T", sets: ["R"], filter: CURRENT_LINEUP },
    columns: sent("lineup_id", "role", "player_id"),
  },
  {
    // Allowlisted keys only, filtered at capture too, so lease writes never reach the log.
    table: "app_settings",
    key: ["key"],
    rows: {
      viewers: "S",
      filter: `t.key IN (${APP_SETTINGS_KEYS.map((k) => `'${k}'`).join(", ")})`,
      gates: [{ where: `t.key = '${MULTIKILL_RATES_KEY}'`, viewers: "statsHolder" }],
    },
    columns: {
      key: send,
      value: { kind: "reduce", fn: "multikillRates" },
      updated_at: { kind: "reduce", fn: "multikillRates" },
    },
  },
  {
    // The marks the web's Matches page shows (matches/page.tsx:134-142; played-together.ts:80-110):
    // current members' shares, and marks on games two current members played together.
    table: "team_bookmarks",
    key: ["id"],
    ids: { player: "player_id", user: "created_by_user_id" },
    rows: { viewers: "M", sets: ["R"], together: { members: "R", match: "riot_match_id" } },
    columns: {
      ...sent("id", "team_id", "riot_match_id", "player_id", "created_at"),
      // canRemove compares it with the session (matches/page.tsx:136).
      created_by_user_id: to(["self"], "user", NULL),
      // Nothing reads it.
      note: never(literal("")),
    },
    unique: [{ columns: ["team_id", "riot_match_id"] }],
  },
  {
    // The metadata the image URLs are built from (branding.ts:10-19); the pictures come from the
    // image routes, never from the copy.
    table: "brand_assets",
    key: ["kind"],
    rows: { viewers: "S", filter: "t.kind NOT LIKE '%@web'" },
    columns: {
      ...sent("kind", "animated", "updated_at"),
      content_type: never(literal("")),
      data: never(literal("\\x")),
      width: never(NULL),
      height: never(NULL),
    },
  },
];

/**
 * Rows a device stores only once a page asked for them, through that page's own permission check
 * (catalogue §3.6; the requests are phase 10's): a game's record and timeline, and the cached ranks of
 * its players. Every PUUID in them is a stand-in. The device drops them when the scope's digest or the
 * stand-in key changes, and when a game is invalidated.
 */
export const CACHED: readonly TableRule[] = [
  {
    table: "match_details",
    key: ["match_id"],
    rows: { viewers: "S" },
    columns: {
      ...sent("match_id", "platform", "queue_id", "game_creation", "game_duration", "game_version", "teams", "stored_at"),
      participants: { kind: "standIn", path: "$[*].puuid" },
    },
  },
  {
    table: "match_timelines",
    key: ["match_id"],
    rows: { viewers: "S" },
    columns: {
      ...sent("match_id", "platform", "stored_at"),
      participants: { kind: "standIn", path: "$[*].puuid" },
      // Keyed by PUUID (schema/accounts.ts MatchFrames).
      frames: { kind: "standIn", path: "$.p.keyvalue().key" },
      // Team facts, no player.
      events: send,
    },
  },
  {
    table: "last_known_ranks",
    key: ["puuid"],
    rows: { viewers: "S" },
    columns: {
      puuid: { kind: "standIn" },
      ...sent("tier", "division", "observed_at", "source", "league_points", "flex_tier", "flex_division", "flex_league_points"),
    },
  },
];

export type NotReplicatedReason =
  /** Secrets or security records: never leave the server. */
  | "secret"
  /** The server's own operations and records, read by admin pages or jobs through the server. */
  | "server"
  /** Kept only inside cross-game answers (ADR 0011), never as rows. */
  | "answer"
  /** Pictures, served by their image routes. */
  | "image"
  /** Retired features: kept on the server, read by nothing. */
  | "retired";

/**
 * Tables the desktop never holds a copy of, with the reason (catalogue §3.5). sync_log, the change
 * log, is "server" too: its entry comes with the table, in the capture migration (PLAN-phase9 9j).
 */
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
  // Its fields are shown in Admin Mode only (app-shell.tsx:29, :31).
  data_refresh_status: "server",
  db_egress_daily: "server",
  web_vitals_daily: "server",
  // The copy's own ledger: emptying the copy never touches it.
  uniiverse_migrations: "server",
  static_digests: "server",
  global_build_cursors: "server",
  // Read only by admin/audit/page.tsx and admin/page.tsx.
  audit_events: "server",
  // Read only by the admin people pages; capabilities come in the session snapshot.
  permission_presets: "server",
  // A PUUID per row; read only by multikill-rates-store.ts, multikill-audit.ts and perf-probe.ts.
  match_multikills: "server",
  global_build_names: "answer",
  global_build_population: "answer",
  global_build_totals: "answer",
  global_builds: "answer",
  user_avatars: "image",
  player_card_banners: "image",
  development_objectives: "retired",
  development_plans: "retired",
  ranked_blocks: "retired",
  ranked_games: "retired",
  ranked_profiles: "retired",
  // Nothing reads or writes it since 1 Dec 2026.
  matchup_notes: "retired",
  // No reader in src.
  player_tags: "retired",
};

/** A replicated table's rules, by name. */
export function replicatedTable(name: string): TableRule | undefined {
  return REPLICATED.find((t) => t.table === name);
}

/** A cached table's rules, by name. */
export function cachedTable(name: string): TableRule | undefined {
  return CACHED.find((t) => t.table === name);
}

/** The rules of a table the device stores, replicated or cached. */
export function storedTable(name: string): TableRule | undefined {
  return replicatedTable(name) ?? cachedTable(name);
}
