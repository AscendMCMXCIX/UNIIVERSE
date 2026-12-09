import { sql, type SQL } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { REPLICATED, replicatedTable, syncedColumns, type ReplicatedTable } from "./catalogue";
import type { SyncScope } from "./scope";
import { SYNC_PROTOCOL, decodeCursor, encodeCursor, type PullResult, type ScopeView, type SnapshotPage, type StartResult, type TableChanges } from "./protocol";

/*
  The server's side of a pull (docs/2.0/SYNC.md): what changed since a client's cursor, for that
  viewer's scope, as the rows' current state. Reads only: the log's index range, the changed rows
  by key, and nothing a viewer may not hold (the scope filters both the log and the rows).
*/

const rowsOf = <T,>(result: unknown): T[] => ((result as { rows?: T[] }).rows ?? (result as T[])) as T[];
const ident = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const ids = (values: readonly string[]): SQL => sql`(SELECT jsonb_array_elements_text(${JSON.stringify(values)}::jsonb)::uuid)`;

/** A table's columns as the database lists them, read once per database handle. */
const columnCache = new WeakMap<object, Map<string, string[]>>();
export async function tableColumns(db: Db, table: string): Promise<string[]> {
  let tables = columnCache.get(db);
  if (!tables) {
    tables = new Map();
    columnCache.set(db, tables);
  }
  const cached = tables.get(table);
  if (cached) return cached;
  const rows = rowsOf<{ column_name: string }>(
    await db.execute(sql`SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ${table} ORDER BY ordinal_position`),
  );
  const columns = rows.map((r) => r.column_name);
  tables.set(table, columns);
  return columns;
}

type ScopeSet = "profile" | "stats" | "accounts";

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

/** The WHERE conditions every read of a table carries for this viewer (alias t), or null for none of it. */
function rowConditions(table: ReplicatedTable, scope: SyncScope, since: number | null): SQL[] | null {
  const set = audienceSet(table, scope);
  if (set === null) return null;
  const conditions: SQL[] = [];
  if (set !== "all") conditions.push(sql`t.${sql.raw(ident(set.column))} IN ${ids(scope[set.set])}`);
  if (table.rows) conditions.push(sql.raw(`(${table.rows})`));
  if (since !== null && table.retention) {
    const col = sql.raw(`t.${ident(table.retention.column)}`);
    conditions.push(table.retention.unit === "ms" ? sql`${col} >= ${since}` : sql`${col} >= to_timestamp(${since / 1000})`);
  }
  return conditions;
}

/**
 * The row as a JSON array as this viewer may hold it: statistics-only columns empty for players
 * outside the viewer's statistics, owner-only columns reduced to their shared part except on the
 * viewer's own rows.
 */
function rowJson(table: ReplicatedTable, columns: readonly string[], scope: SyncScope): SQL {
  const statsOnly = new Set(table.statsOnly ?? []);
  const ownerOnly = new Map((table.ownerOnly ?? []).map((o) => [o.column, o.others]));
  const owner = table.audience.kind === "player" && table.audience.owner.kind === "player" ? table.audience.owner.column : null;
  const parts = columns.map((c) => {
    const col = sql.raw(`t.${ident(c)}`);
    const others = ownerOnly.get(c);
    if (!statsOnly.has(c) && others === undefined) return col;
    if (!owner) throw new Error(`sync catalogue: ${table.table}.${c} is redacted but the table has no player owner`);
    const ownerCol = sql.raw(`t.${ident(owner)}`);
    if (others !== undefined) return scope.self ? sql`CASE WHEN ${ownerCol} = ${scope.self}::uuid THEN ${col} ELSE ${sql.raw(`(${others})`)} END` : sql.raw(`(${others})`);
    return sql`CASE WHEN ${ownerCol} IN ${ids(scope.stats)} THEN ${col} END`;
  });
  return sql`json_build_array(${sql.join(parts, sql`, `)})`;
}

const keyJson = (table: ReplicatedTable): SQL => sql.raw(`json_build_array(${table.key.map((c) => `t.${ident(c)}`).join(", ")})`);
const keyTuple = (table: ReplicatedTable, alias: string): string => `(${table.key.map((c) => `${alias}.${ident(c)}`).join(", ")})`;
/** Keys as JSON objects, for json_populate_recordset to type them by the table's own row type. */
const keyObjects = (table: ReplicatedTable, keys: readonly unknown[][]): string => JSON.stringify(keys.map((k) => Object.fromEntries(table.key.map((c, i) => [c, k[i]]))));

function where(conditions: readonly SQL[]): SQL {
  return conditions.length ? sql`WHERE ${sql.join([...conditions], sql` AND `)}` : sql``;
}

function scopeView(scope: SyncScope): ScopeView {
  return { self: scope.self, admin: scope.admin, rights: [...scope.rights], profile: [...scope.profile], stats: [...scope.stats], accounts: [...scope.accounts], digest: scope.digest };
}

/** The tables this viewer receives, parents first. */
export function tablesFor(scope: SyncScope): ReplicatedTable[] {
  return REPLICATED.filter((t) => audienceSet(t, scope) !== null);
}

/** Starts a client: the cursor that follows a snapshot read from now on. */
export async function startSync(db: Db, scope: SyncScope): Promise<StartResult> {
  const [row] = rowsOf<{ horizon: string }>(await db.execute(sql`SELECT pg_snapshot_xmin(pg_current_snapshot())::text AS horizon`));
  return { protocol: SYNC_PROTOCOL, cursor: encodeCursor({ xid: row!.horizon, id: "0" }), scope: scopeView(scope), tables: tablesFor(scope).map((t) => t.table) };
}

export interface SnapshotOptions {
  limit?: number;
  /** Only these owners' rows (players, or accounts for account-owned tables), within the scope: a scope that grew. */
  owners?: readonly string[];
  /** The local retention window's start (epoch ms), for tables with a retention column. */
  since?: number | null;
}

/** One page of a table's rows for this viewer, in key order after `after`. */
export async function snapshotPage(db: Db, scope: SyncScope, tableName: string, after: unknown[] | null, options: SnapshotOptions = {}): Promise<SnapshotPage> {
  const table = replicatedTable(tableName);
  if (!table) throw new Error(`Not a replicated table: ${tableName}`);
  const columns = syncedColumns(table, await tableColumns(db, table.table));
  const conditions = rowConditions(table, scope, options.since ?? null);
  if (!conditions) return { t: table.table, cols: columns, rows: [], next: null };
  if (options.owners) {
    const set = audienceSet(table, scope);
    if (set === "all" || set === null) return { t: table.table, cols: columns, rows: [], next: null };
    conditions.push(sql`t.${sql.raw(ident(set.column))} IN ${ids(options.owners)}`);
  }
  if (after) {
    const typed = `(SELECT ${table.key.map((c) => `a.${ident(c)}`).join(", ")} FROM json_populate_record(NULL::${ident(table.table)}, `;
    conditions.push(sql`${sql.raw(keyTuple(table, "t"))} > ${sql.raw(typed)}${JSON.stringify(Object.fromEntries(table.key.map((c, i) => [c, after[i]])))}::json) a)`);
  }
  const limit = Math.max(1, Math.min(5000, options.limit ?? 1000));
  const result = rowsOf<{ r: unknown[] | string; k: unknown[] | string }>(
    await db.execute(sql`SELECT ${rowJson(table, columns, scope)} AS r, ${keyJson(table)} AS k FROM ${sql.raw(ident(table.table))} t ${where(conditions)} ORDER BY ${sql.raw(table.key.map((c) => `t.${ident(c)}`).join(", "))} LIMIT ${limit}`),
  );
  const parse = (v: unknown[] | string): unknown[] => (typeof v === "string" ? (JSON.parse(v) as unknown[]) : v);
  const rows = result.map((r) => parse(r.r));
  return { t: table.table, cols: columns, rows, next: result.length === limit ? parse(result[result.length - 1]!.k) : null };
}

interface LogEntry {
  id: string;
  xid: string;
  tbl: string;
  k: unknown[] | string;
  op: string;
  owner: string | null;
  horizon: string;
}

/** The log filter for this viewer: entries of tables it receives, and of owners in its scope. */
function logFilter(scope: SyncScope): SQL {
  const groups = new Map<string, { tables: string[]; ids: readonly string[] | null }>();
  for (const table of REPLICATED) {
    const set = audienceSet(table, scope);
    if (set === null) continue;
    const key = set === "all" ? "all" : set.set;
    const group = groups.get(key) ?? { tables: [], ids: set === "all" ? null : scope[set.set] };
    group.tables.push(table.table);
    groups.set(key, group);
  }
  if (!groups.size) return sql`FALSE`;
  const parts = [...groups.values()].map((g) =>
    g.ids === null ? sql`l.tbl IN (SELECT jsonb_array_elements_text(${JSON.stringify(g.tables)}::jsonb))` : sql`(l.tbl IN (SELECT jsonb_array_elements_text(${JSON.stringify(g.tables)}::jsonb)) AND l.owner IN ${ids(g.ids)})`,
  );
  return sql`(${sql.join(parts, sql` OR `)})`;
}

export interface PullOptions {
  /** At most this many log entries per pull (the client pulls again while `more`). */
  limit?: number;
  since?: number | null;
}

/** The changes since `cursorText` for this viewer, as the changed rows' current state. */
export async function pullChanges(db: Db, scope: SyncScope, cursorText: string, options: PullOptions = {}): Promise<PullResult> {
  const base = { protocol: SYNC_PROTOCOL as typeof SYNC_PROTOCOL, scope: scopeView(scope), changes: [] as TableChanges[], more: false };
  const cursor = decodeCursor(cursorText);
  if (!cursor) return { ...base, cursor: cursorText, resync: "floor" };
  const [state] = rowsOf<{ xmax: string; floor: { xid: string; id: string } | null }>(
    await db.execute(sql`SELECT pg_snapshot_xmax(pg_current_snapshot())::text AS xmax, (SELECT value FROM app_settings WHERE key = 'sync_log_floor') AS floor`),
  );
  // A cursor from the future: another database (a restore from a backup), whose log this one is not.
  if (BigInt(cursor.xid) > BigInt(state!.xmax)) return { ...base, cursor: cursorText, resync: "foreign" };
  const floor = state!.floor;
  if (floor && (BigInt(cursor.xid) < BigInt(floor.xid) || (cursor.xid === floor.xid && BigInt(cursor.id) < BigInt(floor.id)))) return { ...base, cursor: cursorText, resync: "floor" };

  const limit = Math.max(1, Math.min(10_000, options.limit ?? 2000));
  const entries = rowsOf<LogEntry>(
    await db.execute(sql`
      WITH h AS (SELECT pg_snapshot_xmin(pg_current_snapshot()) AS x)
      SELECT l.id::text AS id, l.xid::text AS xid, l.tbl, l.k, l.op::text AS op, l.owner::text AS owner, h.x::text AS horizon
      FROM h LEFT JOIN LATERAL (
        SELECT * FROM sync_log l
        WHERE (l.xid, l.id) > (${cursor.xid}::xid8, ${cursor.id}::bigint) AND l.xid < h.x AND ${logFilter(scope)}
        ORDER BY l.xid, l.id
        LIMIT ${limit}
      ) l ON TRUE`),
  );
  const horizon = entries[0]!.horizon;
  const found = entries.filter((e) => e.id !== null);
  const more = found.length === limit;
  const last = found[found.length - 1];
  const next = more && last ? { xid: last.xid, id: last.id } : { xid: horizon, id: "0" };
  // A cursor never moves back (a horizon below it: the cursor was already at the horizon of a later moment).
  const nextCursor = BigInt(next.xid) < BigInt(cursor.xid) || (next.xid === cursor.xid && BigInt(next.id) < BigInt(cursor.id)) ? cursor : next;

  // Each key's last entry: a row written ten times is read once, a row written and deleted is a delete.
  const lastOp = new Map<string, { table: ReplicatedTable; key: unknown[]; op: string }>();
  for (const e of found) {
    const table = replicatedTable(e.tbl);
    if (!table) continue;
    const key = typeof e.k === "string" ? (JSON.parse(e.k) as unknown[]) : e.k;
    lastOp.set(`${e.tbl}\u0000${JSON.stringify(key)}`, { table, key, op: e.op });
  }
  const changes: TableChanges[] = [];
  for (const table of REPLICATED) {
    const mine = [...lastOp.values()].filter((v) => v.table === table);
    if (!mine.length) continue;
    const columns = syncedColumns(table, await tableColumns(db, table.table));
    const upserts = mine.filter((v) => v.op === "u").map((v) => v.key);
    const del = mine.filter((v) => v.op === "d").map((v) => v.key);
    const rows: unknown[][] = [];
    const conditions = rowConditions(table, scope, options.since ?? null);
    if (upserts.length && conditions) {
      const fetched = rowsOf<{ r: unknown[] | string; k: unknown[] | string }>(
        await db.execute(sql`
          SELECT ${rowJson(table, columns, scope)} AS r, ${keyJson(table)} AS k
          FROM ${sql.raw(ident(table.table))} t
          JOIN json_populate_recordset(NULL::${sql.raw(ident(table.table))}, ${keyObjects(table, upserts)}::json) AS x ON ${sql.raw(`${keyTuple(table, "t")} = ${keyTuple(table, "x")}`)}
          ${where(conditions)}`),
      );
      const parse = (v: unknown[] | string): unknown[] => (typeof v === "string" ? (JSON.parse(v) as unknown[]) : v);
      const present = new Set<string>();
      for (const f of fetched) {
        rows.push(parse(f.r));
        present.add(JSON.stringify(parse(f.k)));
      }
      // Changed, and now gone or outside the viewer's rows (a filter or the retention window): a delete.
      for (const k of upserts) if (!present.has(JSON.stringify(k))) del.push(k);
    } else {
      del.push(...upserts);
    }
    changes.push({ t: table.table, cols: columns, rows, del });
  }
  return { ...base, cursor: encodeCursor(nextCursor), more, changes };
}

/**
 * The cursor a device must reach to hold every write committed so far: the snapshot's xmax, one
 * past the newest transaction that has completed, so every committed transaction's id is below
 * it. A desktop write's answer carries it, taken after the action has awaited its writes, so the
 * device pulls until its cursor has passed it (docs/2.0/SYNC.md §9). A pull reaches it only once
 * every older transaction has ended, unrelated ones included (§5's horizon). It reads no table, so
 * it needs no change log.
 */
export async function cursorAfterWrites(db: Db): Promise<string> {
  const [row] = rowsOf<{ xmax: string }>(await db.execute(sql`SELECT pg_snapshot_xmax(pg_current_snapshot())::text AS xmax`));
  return encodeCursor({ xid: row!.xmax, id: "0" });
}

/** Deletes log entries older than `before`, keeping the cursor floor so that an older client resyncs. */
export async function pruneLog(db: Db, before: Date): Promise<number> {
  const [result] = rowsOf<{ n: number; xid: string | null; id: string | null }>(
    await db.execute(sql`
      WITH gone AS (DELETE FROM sync_log WHERE at < ${before.toISOString()}::timestamptz RETURNING xid, id),
      top AS (SELECT xid, id FROM gone ORDER BY xid DESC, id DESC LIMIT 1)
      SELECT (SELECT count(*)::int FROM gone) AS n, (SELECT xid::text FROM top) AS xid, (SELECT id::text FROM top) AS id`),
  );
  if (!result?.xid || !result.id) return 0;
  const top = { xid: result.xid, id: result.id };
  await db.execute(sql`
    INSERT INTO app_settings (key, value, updated_at) VALUES ('sync_log_floor', ${JSON.stringify(top)}::jsonb, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
    WHERE (app_settings.value->>'xid')::xid8 < (EXCLUDED.value->>'xid')::xid8 OR ((app_settings.value->>'xid') = (EXCLUDED.value->>'xid') AND (app_settings.value->>'id')::bigint < (EXCLUDED.value->>'id')::bigint)`);
  return result.n;
}
