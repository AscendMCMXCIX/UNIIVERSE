import type { Permission } from "@/server/auth/permissions";
import { replicatedTable as ruleOf, type UniqueKey } from "./catalogue";
import { neverColumns } from "./rules";

/*
  The phase 6 prototype's catalogue model (P3), for the prototype's code until the phase 9 sub-steps
  replace it: the server's read path (src/server/sync/pull.ts, 9m), capture (capture.ts, 9i), the
  device's apply and runner (apply.ts and client.ts, 9s) and the measurement script (9r). New code
  reads the rule model in catalogue.ts.

  Each table's key, unique keys and the columns it never sends come from the rule model, so what the
  prototype leaves out is the catalogue's `never` list (players.notes among them, ADR 0019's D4 #3);
  only its audiences, rank and social-link redaction and retention remain its own.
*/

export type { UniqueKey };

/** Whose rows: the player the row belongs to, or the Riot account it belongs to (whose player is read through riot_accounts). */
export type RowOwner = { kind: "player"; column: string } | { kind: "account"; column: string };

export type Audience =
  /** Every signed-in account that has finished first-time setup: shared reference data (champions, patches). */
  | { kind: "signed-in" }
  /** The team workspace's own rows (lineup), for holders of any of these permissions. */
  | { kind: "team"; anyOf: readonly Permission[] }
  /** A player's rows: for viewers who may open the profile ("profile") or see its statistics ("stats"). */
  | { kind: "player"; owner: RowOwner; need: "profile" | "stats" }
  /** Administrators only (the Owner and users.is_admin). */
  | { kind: "admin" };

export interface ReplicatedTable {
  table: string;
  /** The primary key, or the unique key used as one (the rule model's). */
  key: readonly string[];
  audience: Audience;
  /** The rule model's `never` columns: never sent; the copy's column keeps its schema default on new rows. */
  omit?: readonly string[];
  /** Columns sent only with the owner's statistics (canViewPlayerStats): the rank. NULL for other viewers. */
  statsOnly?: readonly string[];
  /**
   * Columns whose whole value only the row's own player receives (the table needs a player owner).
   * Everyone else, administrators included, receives `others`: an SQL expression over the row
   * (alias t) giving the part the web shows them.
   */
  ownerOnly?: ReadonlyArray<{ column: string; others: string }>;
  /** A row filter for every viewer, SQL over the table (alias t). */
  rows?: string;
  /** Unique keys besides `key` (the rule model's). */
  unique?: readonly UniqueKey[];
  /** The row's time, for the local retention window: "ms" an epoch in milliseconds, "time" a timestamp. */
  retention?: { column: string; unit: "ms" | "time" };
}

/** The rank, as docs/PROFILE_VISIBILITY.md §1 defines it: tier, division, LP, queue, ranked wins and losses. */
const RANK_COLUMNS = ["tier", "division", "league_points", "ranked_wins", "ranked_losses", "rank_queue", "rank_updated_at"] as const;

/** A member's links as everyone but the member sees them: only those shown publicly, NULL when none is. */
const PUBLIC_SOCIAL_LINKS = `(SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each(CASE WHEN jsonb_typeof(t.social_links) = 'object' THEN t.social_links END) AS e WHERE jsonb_typeof(e.value) = 'object' AND (e.value -> 'public' = 'true'::jsonb OR e.value ->> 'show' = 'public'))`;

const profile = (column: string): Audience => ({ kind: "player", owner: { kind: "player", column }, need: "profile" });
const stats = (column: string): Audience => ({ kind: "player", owner: { kind: "account", column }, need: "stats" });

/** The prototype's tables, parents before children (the applier writes in this order and deletes in the reverse). */
const PROTOTYPE: ReadonlyArray<Omit<ReplicatedTable, "key" | "unique" | "omit">> = [
  { table: "teams", audience: { kind: "signed-in" } },
  { table: "patches", audience: { kind: "signed-in" } },
  { table: "champions", audience: { kind: "signed-in" } },
  { table: "champion_skins", audience: { kind: "signed-in" } },
  { table: "players", audience: profile("id"), ownerOnly: [{ column: "social_links", others: PUBLIC_SOCIAL_LINKS }] },
  { table: "users", audience: profile("player_id"), rows: "t.player_id IS NOT NULL" },
  { table: "player_champion_pools", audience: profile("player_id") },
  { table: "player_role_pools", audience: profile("player_id") },
  { table: "riot_accounts", audience: profile("player_id"), rows: "t.owner_type = 'player'", statsOnly: RANK_COLUMNS },
  { table: "account_matches", audience: stats("account_id"), retention: { column: "game_creation", unit: "ms" } },
  { table: "account_mastery", audience: stats("account_id") },
  { table: "account_champion_history", audience: stats("account_id") },
  { table: "rank_snapshots", audience: stats("account_id"), retention: { column: "captured_at", unit: "time" } },
  { table: "lineups", audience: { kind: "team", anyOf: ["view-team"] } },
  { table: "lineup_slots", audience: { kind: "team", anyOf: ["view-team"] } },
  { table: "lineup_substitutes", audience: { kind: "team", anyOf: ["view-team"] } },
];

export const REPLICATED: readonly ReplicatedTable[] = PROTOTYPE.map((table) => {
  const rule = ruleOf(table.table);
  if (!rule) throw new Error(`sync prototype: ${table.table} is not in the catalogue`);
  const omit = neverColumns(rule);
  return { ...table, key: rule.key, ...(rule.unique ? { unique: rule.unique } : {}), ...(omit.length ? { omit } : {}) };
});

export function replicatedTable(name: string): ReplicatedTable | undefined {
  return REPLICATED.find((t) => t.table === name);
}

/** The columns a table sends, in its column order, given the table's columns as the database lists them. */
export function syncedColumns(table: ReplicatedTable, columns: readonly string[]): string[] {
  const omit = new Set(table.omit ?? []);
  return columns.filter((c) => !omit.has(c));
}

/** The sets of player ids the prototype's scope carries, by what a viewer may see of those players. */
export type ScopeSet = "profile" | "stats" | "accounts";

/** Which of the scope's sets a table's rows are filtered by (on which column), or "all" / null (none of it for this viewer). */
export function audienceSet(table: ReplicatedTable, scope: { admin: boolean; rights: readonly string[] }): "all" | null | { column: string; set: ScopeSet } {
  const a = table.audience;
  switch (a.kind) {
    case "signed-in":
      return "all";
    case "admin":
      return scope.admin ? "all" : null;
    case "team":
      return scope.admin || a.anyOf.some((p) => scope.rights.includes(p)) ? "all" : null;
    case "player":
      if (a.owner.kind === "player") return { column: a.owner.column, set: a.need === "stats" ? "stats" : "profile" };
      if (a.need !== "stats") throw new Error(`sync catalogue: ${table.table} is owned by an account, so it needs "stats"`);
      return { column: a.owner.column, set: "accounts" };
  }
}
