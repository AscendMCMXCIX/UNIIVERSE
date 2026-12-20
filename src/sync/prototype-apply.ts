import { sql, type SQL } from "drizzle-orm";
import { PgTransaction } from "drizzle-orm/pg-core";
import type { Db } from "@/server/db/types";
import { REPLICATED, replicatedTable, syncedColumns, type ReplicatedTable, type UniqueKey } from "./catalogue";
import { audienceSet } from "./audience";
import { tableColumns } from "./columns";
import type { TableChanges } from "./protocol";
import type { PrototypeScopeView as ScopeView, SnapshotPage } from "./prototype-protocol";

/*
  The phase 6 prototype's client side, kept as it was (with prototype-client.ts) only for its
  importers until each is ported to protocol 2: tests/db/sync-protocol.test.ts, which runs the
  prototype end to end against src/server/sync/pull.ts until 9m moves it to the route transport, and
  phase 8's memory prototype (apps/desktop/src/testing/memory-prototype.ts, scripts/memory-levers.ts).
  The device's sync is apply.ts, client.ts and state.ts (PLAN-phase9 9s): one transaction per write
  path with the state in it, and no pruneRetention (K5). Nothing new imports this module, and it
  goes with its last importer.

  The client's side of a pull (docs/2.0/SYNC.md, "Applying"): writes what the server sent into the
  local copy, exactly. Written for the desktop's own PGlite database (the desktop imports it in phase
  9; today it runs in the tests, in Node), never for the server's.

  The copy mirrors the server's rows, so the local database must not compute anything on the way
  in: within the apply transaction, session_replication_role = replica turns off its triggers and
  the foreign keys' checks and cascades (rows arrive in any order, and a parent may be outside the
  viewer's scope). Unique keys stay enforced: a row arriving with a unique value a local row still
  holds means that local row is stale (the server had them apart when it read the new one), so it
  is removed, and its own change arrives in this pull or a later one.

  The sync's writes to the copy are here and in client.ts (clearCopy). The device's session is
  read-only (docs/2.0/SYNC.md §1; apps/desktop/src/platform/db-prepare.ts), so each asks to write:
  through copyWrite, or in pruneRetention's own read-write transaction.
*/

const ident = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const ids = (values: readonly string[]): SQL => sql`(SELECT jsonb_array_elements_text(${JSON.stringify(values)}::jsonb)::uuid)`;
const keyTuple = (table: ReplicatedTable, alias: string): string => `(${table.key.map((c) => `${alias}.${ident(c)}`).join(", ")})`;

/** A unique key's expression for one alias: "$." marks a column inside an expression; a bare name is a column. */
function uniqueExpr(key: UniqueKey, alias: string): string {
  const parts = key.columns.map((c) => (c.includes("$.") ? c.replaceAll("$.", `${alias}.`) : `${alias}.${ident(c)}`));
  return `(${parts.join(", ")})`;
}

/**
 * Each of the sync's writes is a transaction of its own. Inside another transaction it would be a
 * savepoint: its request to write would be ignored (and refused inside a read-only transaction), and
 * replica mode would last until the outer transaction ends. So it refuses to run there.
 */
export const NESTED_WRITE = "The sync writes the copy in a transaction of its own, never inside another";

function ownTransaction(db: Db): void {
  if (db instanceof PgTransaction) throw new Error(NESTED_WRITE);
}

/**
 * A transaction that writes into the copy: read-write, with the copy's triggers and foreign-key
 * checks off. Called with the copy's database, never inside another transaction (ownTransaction).
 */
export async function copyWrite<T>(db: Db, write: (tx: Db) => Promise<T>): Promise<T> {
  ownTransaction(db);
  return db.transaction(
    async (tx) => {
      await tx.execute(sql`SET LOCAL session_replication_role = replica`);
      return write(tx as unknown as Db);
    },
    { accessMode: "read write" },
  );
}

export interface ApplyStats {
  upserted: number;
  deleted: number;
}

async function writeRows(db: Db, table: ReplicatedTable, cols: readonly string[], rows: readonly unknown[][]): Promise<number> {
  if (!rows.length) return 0;
  // Only columns both sides know, less those the catalogue omits (syncedColumns, as a server picks the
  // columns it sends): a newer server's extra columns are ignored, and so is an omitted column that a
  // server built with an older catalogue still sends, which the copy never stores (ADR 0019's D4 #3).
  // A column not written gets its default on a new row and keeps its value on an existing one, and a
  // newer client's column fails the write where that default (or NULL) breaks a constraint, which is
  // checked before ON CONFLICT (docs/2.0/SYNC.md §14).
  const local = new Set(syncedColumns(table, await tableColumns(db, table.table)));
  const usable = cols.map((c, i) => [c, i] as const).filter(([c]) => local.has(c));
  const objects = JSON.stringify(rows.map((r) => Object.fromEntries(usable.map(([c, i]) => [c, r[i]]))));
  const t = ident(table.table);
  for (const key of table.unique ?? []) {
    const where = key.where ? ` AND (${key.where.replaceAll("$.", "t.")}) AND (${key.where.replaceAll("$.", "r.")})` : "";
    await db.execute(
      sql`DELETE FROM ${sql.raw(t)} t USING json_populate_recordset(NULL::${sql.raw(t)}, ${objects}::json) AS r WHERE ${sql.raw(`${uniqueExpr(key, "t")} = ${uniqueExpr(key, "r")}${where} AND NOT (${keyTuple(table, "t")} = ${keyTuple(table, "r")})`)}`,
    );
  }
  const names = usable.map(([c]) => ident(c));
  const keys = new Set(table.key);
  const updates = usable.filter(([c]) => !keys.has(c)).map(([c]) => `${ident(c)} = EXCLUDED.${ident(c)}`);
  const conflict = updates.length ? `DO UPDATE SET ${updates.join(", ")}` : "DO NOTHING";
  await db.execute(
    sql`INSERT INTO ${sql.raw(t)} (${sql.raw(names.join(", "))}) SELECT ${sql.raw(names.join(", "))} FROM json_populate_recordset(NULL::${sql.raw(t)}, ${objects}::json) ON CONFLICT (${sql.raw(table.key.map(ident).join(", "))}) ${sql.raw(conflict)}`,
  );
  return rows.length;
}

async function deleteKeys(db: Db, table: ReplicatedTable, keys: readonly unknown[][]): Promise<number> {
  if (!keys.length) return 0;
  const t = ident(table.table);
  const objects = JSON.stringify(keys.map((k) => Object.fromEntries(table.key.map((c, i) => [c, k[i]]))));
  await db.execute(sql`DELETE FROM ${sql.raw(t)} t USING json_populate_recordset(NULL::${sql.raw(t)}, ${objects}::json) AS x WHERE ${sql.raw(`${keyTuple(table, "t")} = ${keyTuple(table, "x")}`)}`);
  return keys.length;
}

/** Applies a pull's changes in one transaction: deletes children first, writes parents first. */
export async function applyChanges(db: Db, changes: readonly TableChanges[]): Promise<ApplyStats> {
  const byTable = new Map(changes.map((c) => [c.t, c]));
  const stats: ApplyStats = { upserted: 0, deleted: 0 };
  await copyWrite(db, async (tx) => {
    for (const table of [...REPLICATED].reverse()) {
      const c = byTable.get(table.table);
      if (c) stats.deleted += await deleteKeys(tx, table, c.del);
    }
    for (const table of REPLICATED) {
      const c = byTable.get(table.table);
      if (c) stats.upserted += await writeRows(tx, table, c.cols, c.rows);
    }
  });
  return stats;
}

/** Writes one snapshot page (rows read in full: written over what the copy holds). */
export async function applySnapshotPage(db: Db, page: SnapshotPage): Promise<number> {
  const table = replicatedTable(page.t);
  if (!table) throw new Error(`Not a replicated table: ${page.t}`);
  return copyWrite(db, (tx) => writeRows(tx, table, page.cols, page.rows));
}

/**
 * Brings the copy within a scope: removes every row the viewer may no longer hold (a player, an
 * account or a whole table that left the scope, a row outside a table's filter) and empties the
 * statistics-only columns of players outside the viewer's statistics. Idempotent: run after every
 * pull with the scope it returned.
 */
export async function enforceScope(db: Db, scope: ScopeView): Promise<number> {
  let removed = 0;
  await copyWrite(db, async (tx) => {
    for (const table of [...REPLICATED].reverse()) {
      const t = sql.raw(ident(table.table));
      const set = audienceSet(table, scope);
      const run = async (q: SQL) => {
        const result = (await tx.execute(q)) as unknown as { affectedRows?: number; count?: number };
        removed += result.affectedRows ?? result.count ?? 0;
      };
      if (set === null) {
        await run(sql`DELETE FROM ${t}`);
        continue;
      }
      if (set !== "all") {
        const col = sql.raw(`${ident(set.column)}`);
        await run(sql`DELETE FROM ${t} t WHERE t.${col} IS NULL OR t.${col} NOT IN ${ids(scope[set.set])}`);
      }
      if (table.rows) await run(sql`DELETE FROM ${t} t WHERE NOT (${sql.raw(table.rows)})`);
      const owner = table.audience.kind === "player" && table.audience.owner.kind === "player" ? table.audience.owner.column : null;
      if (table.statsOnly?.length && owner) {
        const cols = table.statsOnly.map(ident);
        await tx.execute(
          sql`UPDATE ${t} SET ${sql.raw(cols.map((c) => `${c} = NULL`).join(", "))} WHERE (${sql.raw(ident(owner))} IS NULL OR ${sql.raw(ident(owner))} NOT IN ${ids(scope.stats)}) AND (${sql.raw(cols.map((c) => `${c} IS NOT NULL`).join(" OR "))})`,
        );
      }
      // Owner-only columns keep their whole value on the viewer's own rows alone (the expression is idempotent).
      for (const { column, others } of owner ? (table.ownerOnly ?? []) : []) {
        const col = sql.raw(ident(column));
        await tx.execute(sql`UPDATE ${t} t SET ${col} = ${sql.raw(`(${others})`)} WHERE t.${sql.raw(ident(owner!))} IS DISTINCT FROM ${scope.self}::uuid AND t.${col} IS DISTINCT FROM ${sql.raw(`(${others})`)}`);
      }
    }
  });
  return removed;
}

/** A scope that holds nothing that depends on the viewer: the next pull reads every such table again. */
export const NOTHING_HELD: ScopeView = Object.freeze({ self: null, admin: false, rights: [], profile: [], stats: [], accounts: [], digest: "" }) as ScopeView;

/**
 * What the copy still holds in full of `held` once it is narrowed to `next`: what both scopes hold
 * (the viewer's own player only if it did not change). The client saves it before it narrows the
 * copy (client.ts), so a run that stops after removing rows has not claimed to hold them, and they
 * are read again in full if they return. `held` itself when `next` takes nothing from it.
 */
export function heldScope(held: ScopeView, next: ScopeView): ScopeView {
  const keep = (set: "rights" | "profile" | "stats" | "accounts") => {
    const allowed = new Set(next[set]);
    return held[set].filter((id) => allowed.has(id));
  };
  const both: ScopeView = { self: held.self === next.self ? held.self : null, admin: held.admin && next.admin, rights: keep("rights"), profile: keep("profile"), stats: keep("stats"), accounts: keep("accounts"), digest: "" };
  const unchanged = both.self === held.self && both.admin === held.admin && (["rights", "profile", "stats", "accounts"] as const).every((set) => both[set].length === held[set].length);
  return unchanged ? held : both;
}

export interface ScopeGrowth {
  /** Whole tables newly allowed (team rights, administrator). */
  tables: string[];
  /** Per table, the owners whose rows to read in full (players or accounts newly in scope). */
  owners: Array<{ table: string; owners: string[] }>;
}

/** What a scope added since the previous one: the rows to read in full (snapshotPage with `owners`). */
export function scopeGrowth(previous: ScopeView | null, next: ScopeView): ScopeGrowth {
  const growth: ScopeGrowth = { tables: [], owners: [] };
  const added = (set: "profile" | "stats" | "accounts") => next[set].filter((id) => !(previous?.[set] ?? []).includes(id));
  for (const table of REPLICATED) {
    const now = audienceSet(table, next);
    const before = previous ? audienceSet(table, previous) : null;
    if (now === null) continue;
    if (now === "all") {
      if (before === null) growth.tables.push(table.table);
      continue;
    }
    // A table with statistics-only columns is read again for players who joined the viewer's statistics,
    // one with owner-only columns for the viewer's own player when that changed.
    const owners = new Set(added(now.set));
    if (table.statsOnly?.length) for (const id of added("stats")) if (next.profile.includes(id)) owners.add(id);
    if (table.ownerOnly?.length && next.self && next.self !== (previous?.self ?? null) && next.profile.includes(next.self)) owners.add(next.self);
    if (owners.size) growth.owners.push({ table: table.table, owners: [...owners] });
  }
  return growth;
}

/**
 * Removes rows older than the local retention window (the copy only: the server keeps everything).
 * In one read-write transaction (the device's session is read-only), with the copy's own rules on:
 * the deletes cascade locally as they would on any database.
 */
export async function pruneRetention(db: Db, since: number): Promise<number> {
  ownTransaction(db);
  let removed = 0;
  await db.transaction(
    async (tx) => {
      for (const table of REPLICATED) {
        if (!table.retention) continue;
        const col = sql.raw(ident(table.retention.column));
        const cutoff = table.retention.unit === "ms" ? sql`${since}` : sql`to_timestamp(${since / 1000})`;
        const result = (await tx.execute(sql`DELETE FROM ${sql.raw(ident(table.table))} WHERE ${col} < ${cutoff}`)) as unknown as { affectedRows?: number; count?: number };
        removed += result.affectedRows ?? result.count ?? 0;
      }
    },
    { accessMode: "read write" },
  );
  return removed;
}
