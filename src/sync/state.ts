import { sql, type SQL } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { CACHED, REPLICATED } from "./catalogue";
import { parseCursor, type FullCause, type FullMark, type MemoryReason, type ScopeView } from "./protocol";

/*
  The sync's state in the copy (PLAN-phase9 K3 and K4; client.md 3.2 and 3.4; catalogue-privacy.md
  §3.8). It runs on the device: SQL and plain data only.

  - One row, desktop.sync_state (id 1), in a schema the desktop makes outside `public`, so the web's
    migrations never touch it. It holds SyncStateV2. Every write path writes it as its last statement,
    in the path's own transaction (apply.ts), so the rows and the state a copy holds always come from
    the same commit.
  - parseSyncState is strict: a state that does not parse is no state, and the runner empties the copy
    and syncs it in full, with cause "rebuild" (client.ts).
  - Fingerprints (K4). PGlite runs PostgreSQL with fsync off, so after a power cut or an OS crash a
    data page can be older than the state's page, which every commit rewrites. Each SYNC_WRITTEN
    table keeps a 64-bit XOR of its rows' hashes in desktop.table_fp, maintained by three
    statement-level triggers per table. They are ENABLE ALWAYS, so they fire under the copy's replica
    mode too, and cover every path, future ones included, with no change to the paths' SQL.
    writeStateSql copies the accumulator into the state's own row in the same statement, so any
    version of that row holds a cursor and fingerprints from the same commit. verifyCopy (apply.ts)
    recomputes them at each opening of a copy on disk, before any other write.
  - A row's hash is md5 of its text, which depends on a few settings (the time zone and date style
    for timestamps, the interval style, float digits, bytea's output). FP_SETTINGS pins them in the
    trigger functions and in desktop.fp_table, which verifyCopy hashes with, so a fingerprint never
    depends on the session.
  - Never in the state: a failure, a backoff, the session, the facts, or the `known` digests.
  - client.tablesDigest amends K3 (RV-C1-1): the tablesDigest of the last start or pull answer the
    copy applied, which every pull sends back verbatim. The server's value is opaque: the designs fix
    no byte encoding for it (server.md §3.7), and the certification account's starts with its
    window's tag (§11.4–11.5), so a value the client worked out for itself would never be the
    server's: no pull would be `unchanged`, and that account's would all be refused or resynced.
*/

/** The on-demand tables the copy caches (catalogue §3.6). */
export const CACHED_TABLES: readonly string[] = Object.freeze(CACHED.map((t) => t.table));

/** Every table the sync writes, parents first: REPLICATED ∪ the cached tables (catalogue §3.8, F1). */
export const SYNC_WRITTEN: readonly string[] = Object.freeze([...REPLICATED.map((t) => t.table), ...CACHED_TABLES]);

/** An interrupted full sync, resumable (client.md 3.11, rule 3). */
export interface SnapshotProgress {
  /** The cause it started with: resumed pages send the same mark. */
  full: FullMark;
  /** The start answer's cursor: identity only, never moved. */
  cursor: string;
  scopeDigest: string;
  tablesDigest: string;
  /** Tables read in full. */
  done: string[];
  /** The table being read, and the key to continue after. */
  table: string | null;
  after: string | null;
  /** Rows per page (1,000, halved on tooLarge). */
  limit: number;
}

/** The client's own part of the state (client.md 3.2). */
export interface ClientState {
  v: 1;
  /** The seal's copyId (copy-lifecycle.ts); null in Memory. */
  copyId: string | null;
  /** +1 at every W6. */
  generation: number;
  /** serverTime (ms) of the first whole catch-up of this generation. */
  firstCaughtUpAt: number | null;
  snapshot: SnapshotProgress | null;
  /** serverTime (ms) of floor and foreign resyncs in the last 24 hours. */
  resyncs: number[];
  /** Per SYNC_WRITTEN table, [fingerprint as decimal text, row count], copied from desktop.table_fp in the same commit. */
  fp: Record<string, [string, number]>;
  /**
   * The tablesDigest of the last answer applied, as the server sent it: written by W1 with the pull's
   * `tables`, and by a full sync's last write with the start's; null until then, and after W6.
   * Each pull sends it back verbatim ("" while null).
   */
  tablesDigest: string | null;
}

/** A table's digests: the server's as last sent (null when its build has no such table), and the client's own. */
export interface TableDigests {
  server: string | null;
  client: string;
}

/** K3: the catalogue's members, the version 2 cursor, caughtUpAt in milliseconds, the client's part, and asOf. */
export interface SyncStateV2 {
  protocol: 2;
  /** The build's newest embedded migration when the state was written, as "idx:tag". */
  schemaLevel: string;
  /** The server's origin this copy syncs with. */
  serverOrigin: string;
  /** The version 2 cursor; null before a full sync ends. */
  cursor: string | null;
  /** The scope the copy holds in full: the server's, or the part of it that both it and an earlier one hold (digest ""). */
  scope: ScopeView | null;
  keyId: string | null;
  heldFrom: number | null;
  tables: Record<string, TableDigests>;
  refillPending: string[];
  /** Per replicated table, its row count after each write path (F8). */
  counts: Record<string, number>;
  /** serverTime (ms) of the last whole catch-up; null while not current. */
  caughtUpAt: number | null;
  /** The certification account only: the freeze's local day (server.md §11.8). */
  asOf: number | null;
  client: ClientState;
}

/** Who a copy is: what every state written for it carries. */
export interface StateIdentity {
  schemaLevel: string;
  serverOrigin: string;
  copyId: string | null;
}

/** A copy's first state: nothing held, generation 0. */
export function newState(identity: StateIdentity): SyncStateV2 {
  return {
    protocol: 2,
    schemaLevel: identity.schemaLevel,
    serverOrigin: identity.serverOrigin,
    cursor: null,
    scope: null,
    keyId: null,
    heldFrom: null,
    tables: {},
    refillPending: [],
    counts: {},
    caughtUpAt: null,
    asOf: null,
    client: { v: 1, copyId: identity.copyId, generation: 0, firstCaughtUpAt: null, snapshot: null, resyncs: [], fp: {}, tablesDigest: null },
  };
}

// The strict parser.

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
/** Exactly these keys (and optionally those), nothing else. */
const hasKeys = (v: Obj, keys: readonly string[], optional: readonly string[] = []) =>
  keys.every((k) => Object.hasOwn(v, k)) && Object.keys(v).every((k) => keys.includes(k) || optional.includes(k));
const isString = (v: unknown): v is string => typeof v === "string";
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every(isString);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
/** A time in milliseconds, as serverTime gives it. */
const isTime = isCount;
const orNull = <T,>(check: (v: unknown) => v is T) => (v: unknown): v is T | null => v === null || check(v);
const isRecord = <T,>(v: unknown, check: (x: unknown) => x is T): v is Record<string, T> => isObj(v) && Object.values(v).every(check);

const FULL_CAUSES: readonly FullCause[] = ["memory-start", "memory-loss", "rebuild", "first", "resync", "unknown"];
const MEMORY_REASONS: readonly MemoryReason[] = ["off", "clearKey", "converting", "decrypting", "suspended", "locked", "unknown"];
const SCOPE_SETS = ["rights", "roster", "kept", "directory", "stats", "coPlayers", "linked", "accounts", "coAccounts"] as const;
/** A bigint as text: what `fp::text` gives. */
const FP_TEXT = /^-?\d{1,19}$/;

const isCursor = (v: unknown): v is string => isString(v) && parseCursor(v) !== null;

function isScope(v: unknown): v is ScopeView {
  return (
    isObj(v) &&
    hasKeys(v, ["userId", "self", "admin", ...SCOPE_SETS, "digest"]) &&
    isString(v.userId) &&
    orNull(isString)(v.self) &&
    typeof v.admin === "boolean" &&
    SCOPE_SETS.every((set) => isStrings(v[set])) &&
    isString(v.digest)
  );
}

const isFullMark = (v: unknown): v is FullMark =>
  isObj(v) && hasKeys(v, ["cause"], ["reason"]) && FULL_CAUSES.includes(v.cause as FullCause) && (v.reason === undefined || MEMORY_REASONS.includes(v.reason as MemoryReason));

const isProgress = (v: unknown): v is SnapshotProgress =>
  isObj(v) &&
  hasKeys(v, ["full", "cursor", "scopeDigest", "tablesDigest", "done", "table", "after", "limit"]) &&
  isFullMark(v.full) &&
  isCursor(v.cursor) &&
  isString(v.scopeDigest) &&
  isString(v.tablesDigest) &&
  isStrings(v.done) &&
  orNull(isString)(v.table) &&
  orNull(isString)(v.after) &&
  isCount(v.limit) &&
  v.limit > 0;

const isFp = (v: unknown): v is [string, number] => Array.isArray(v) && v.length === 2 && isString(v[0]) && FP_TEXT.test(v[0]) && typeof v[1] === "number" && Number.isSafeInteger(v[1]);

const isClient = (v: unknown): v is ClientState =>
  isObj(v) &&
  hasKeys(v, ["v", "copyId", "generation", "firstCaughtUpAt", "snapshot", "resyncs", "fp", "tablesDigest"]) &&
  v.v === 1 &&
  orNull(isString)(v.copyId) &&
  isCount(v.generation) &&
  orNull(isTime)(v.firstCaughtUpAt) &&
  orNull(isProgress)(v.snapshot) &&
  Array.isArray(v.resyncs) &&
  v.resyncs.every(isTime) &&
  isRecord(v.fp, isFp) &&
  orNull(isString)(v.tablesDigest);

const isDigests = (v: unknown): v is TableDigests => isObj(v) && hasKeys(v, ["server", "client"]) && orNull(isString)(v.server) && isString(v.client);

/** The state, or null when it is not exactly a version 2 state: a state that does not parse is treated as none. */
export function parseSyncState(value: unknown): SyncStateV2 | null {
  const ok =
    isObj(value) &&
    hasKeys(value, ["protocol", "schemaLevel", "serverOrigin", "cursor", "scope", "keyId", "heldFrom", "tables", "refillPending", "counts", "caughtUpAt", "asOf", "client"]) &&
    value.protocol === 2 &&
    isString(value.schemaLevel) &&
    isString(value.serverOrigin) &&
    orNull(isCursor)(value.cursor) &&
    orNull(isScope)(value.scope) &&
    orNull(isString)(value.keyId) &&
    orNull(isTime)(value.heldFrom) &&
    isRecord(value.tables, isDigests) &&
    isStrings(value.refillPending) &&
    isRecord(value.counts, isCount) &&
    orNull(isTime)(value.caughtUpAt) &&
    orNull(isTime)(value.asOf) &&
    isClient(value.client);
  return ok ? (structuredClone(value) as unknown as SyncStateV2) : null;
}

// Reading and writing the state.

/** postgres-js returns the rows; PGlite wraps them in { rows }. */
export const rowsOf = <T,>(result: unknown): T[] => ((result as { rows?: T[] }).rows ?? (result as T[])) as T[];

export type ReadState = { state: SyncStateV2; unreadable: false } | { state: null; unreadable: boolean };

/** The copy's state: none (a new copy), or unreadable (it does not parse: the runner empties the copy and syncs in full). */
export async function readState(db: Db): Promise<ReadState> {
  const rows = rowsOf<{ state: unknown }>(await db.execute(sql`SELECT state FROM desktop.sync_state WHERE id = 1`));
  if (!rows.length) return { state: null, unreadable: false };
  const raw = rows[0]!.state;
  // A driver that leaves jsonb as text: parse it here, and a text that is not JSON is unreadable.
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      value = undefined;
    }
  }
  const state = parseSyncState(value);
  return state ? { state, unreadable: false } : { state: null, unreadable: true };
}

/**
 * The last statement of every write path: the state, with the fingerprints copied from
 * desktop.table_fp in the same statement, so the state's row always holds a cursor and fingerprints
 * from the same commit (client.md 3.4; mutant 17 copies them in another statement or commit).
 */
export function writeStateSql(state: SyncStateV2): SQL {
  return sql`INSERT INTO desktop.sync_state (id, state)
    VALUES (1, jsonb_set(${JSON.stringify(state)}::jsonb, '{client,fp}',
      (SELECT coalesce(jsonb_object_agg(tbl, jsonb_build_array(fp::text, n)), '{}'::jsonb) FROM desktop.table_fp)))
    ON CONFLICT (id) DO UPDATE SET state = EXCLUDED.state`;
}

// Fingerprints.

/** The settings a row's text depends on, pinned wherever a fingerprint is computed. */
export const FP_SETTINGS: ReadonlyArray<readonly [name: string, value: string]> = Object.freeze([
  ["TimeZone", "UTC"],
  ["DateStyle", "ISO, YMD"],
  ["IntervalStyle", "postgres"],
  ["extra_float_digits", "1"],
  ["bytea_output", "hex"],
] as const);

/** The one SQL expression for a set of rows' fingerprint: the XOR of each row's md5, its first 64 bits, as a bigint; 0 for no rows. */
export function fpExpr(alias: string): string {
  return `coalesce(bit_xor(('x' || left(md5(${alias}::text), 16))::bit(64)::bigint), 0)`;
}

const ident = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const quoted = (value: string): string => `'${value.replace(/'/g, "''")}'`;
const settingClauses = FP_SETTINGS.map(([name, value]) => `SET ${name} = ${quoted(value)}`).join(" ");

/** The trigger functions: one per event, shared by every table (TG_TABLE_NAME names it). A changed body needs a new name. */
const FP_FUNCTIONS: Readonly<Record<string, string>> = Object.freeze({
  fp_ins: `INSERT INTO desktop.table_fp AS f (tbl, fp, n)
      SELECT TG_TABLE_NAME, ${fpExpr("r")}, count(*) FROM new_rows r HAVING count(*) > 0
      ON CONFLICT (tbl) DO UPDATE SET fp = f.fp # EXCLUDED.fp, n = f.n + EXCLUDED.n;`,
  fp_upd: `INSERT INTO desktop.table_fp AS f (tbl, fp, n)
      SELECT TG_TABLE_NAME, (SELECT ${fpExpr("r")} FROM old_rows r) # (SELECT ${fpExpr("r")} FROM new_rows r), 0
      WHERE EXISTS (SELECT 1 FROM new_rows)
      ON CONFLICT (tbl) DO UPDATE SET fp = f.fp # EXCLUDED.fp;`,
  fp_del: `INSERT INTO desktop.table_fp AS f (tbl, fp, n)
      SELECT TG_TABLE_NAME, ${fpExpr("r")}, -count(*) FROM old_rows r HAVING count(*) > 0
      ON CONFLICT (tbl) DO UPDATE SET fp = f.fp # EXCLUDED.fp, n = f.n + EXCLUDED.n;`,
});

/**
 * A table's fingerprint and row count, recomputed with the same settings (verifyCopy, apply.ts): the
 * one place besides the triggers where fpExpr runs.
 */
const FP_TABLE = `CREATE OR REPLACE FUNCTION desktop.fp_table(t text) RETURNS TABLE (fp text, n bigint) LANGUAGE plpgsql ${settingClauses} AS $fp$
    BEGIN
      RETURN QUERY EXECUTE format(${quoted(`SELECT (${fpExpr("r")})::text, count(*) FROM public.%I r`)}, t);
    END $fp$`;

/** Each table's three triggers: transition tables allow one event per trigger. */
const FP_TRIGGERS = Object.freeze([
  { name: "desktop_fp_ins", event: "INSERT", referencing: "NEW TABLE AS new_rows", fn: "fp_ins" },
  { name: "desktop_fp_upd", event: "UPDATE", referencing: "OLD TABLE AS old_rows NEW TABLE AS new_rows", fn: "fp_upd" },
  { name: "desktop_fp_del", event: "DELETE", referencing: "OLD TABLE AS old_rows", fn: "fp_del" },
]);

/**
 * Makes the sync's schema in a copy, only where missing (one catalog query first): the desktop
 * schema, desktop.sync_state and desktop.table_fp, the fingerprint functions (the triggers' three and
 * verifyCopy's fp_table), and each table's three triggers, ENABLE ALWAYS. Run after the migrations and before the copy turns read-only
 * (db-prepare.ts, PLAN-phase9 9y); it asks for a read-write transaction only when it creates
 * something. Returns how many objects it made.
 */
export async function prepareSyncSchema(db: Db, tables: readonly string[] = SYNC_WRITTEN): Promise<number> {
  const [present] = rowsOf<{ state: boolean; fp: boolean; functions: string[]; triggers: string[] }>(
    await db.execute(sql`SELECT
      to_regclass('desktop.sync_state') IS NOT NULL AS state,
      to_regclass('desktop.table_fp') IS NOT NULL AS fp,
      (SELECT coalesce(jsonb_agg(p.proname), '[]'::jsonb) FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace WHERE s.nspname = 'desktop') AS functions,
      (SELECT coalesce(jsonb_agg(c.relname || ':' || t.tgname::text || ':' || t.tgenabled::text), '[]'::jsonb)
         FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace s ON s.oid = c.relnamespace
         WHERE s.nspname = 'public' AND t.tgname LIKE 'desktop_fp_%' AND NOT t.tgisinternal) AS triggers`),
  );
  const functions = new Set(present!.functions);
  const triggers = new Map(present!.triggers.map((t) => [t.slice(0, t.lastIndexOf(":")), t.slice(t.lastIndexOf(":") + 1)]));
  const statements: string[] = [];
  if (!present!.state || !present!.fp) {
    statements.push(
      "CREATE SCHEMA IF NOT EXISTS desktop",
      "CREATE TABLE IF NOT EXISTS desktop.sync_state (id int PRIMARY KEY CHECK (id = 1), state jsonb NOT NULL)",
      "CREATE TABLE IF NOT EXISTS desktop.table_fp (tbl text PRIMARY KEY, fp bigint NOT NULL DEFAULT 0, n bigint NOT NULL DEFAULT 0)",
    );
  }
  for (const [name, body] of Object.entries(FP_FUNCTIONS)) {
    if (functions.has(name)) continue;
    statements.push(`CREATE OR REPLACE FUNCTION desktop.${name}() RETURNS trigger LANGUAGE plpgsql ${settingClauses} AS $fp$
    BEGIN
      ${body}
      RETURN NULL;
    END $fp$`);
  }
  if (!functions.has("fp_table")) statements.push(FP_TABLE);
  for (const table of tables) {
    for (const trigger of FP_TRIGGERS) {
      const state = triggers.get(`${table}:${trigger.name}`);
      if (state === undefined) {
        statements.push(
          `CREATE TRIGGER ${trigger.name} AFTER ${trigger.event} ON public.${ident(table)} REFERENCING ${trigger.referencing} FOR EACH STATEMENT EXECUTE FUNCTION desktop.${trigger.fn}()`,
        );
      }
      // "A" is ENABLE ALWAYS: it fires under session_replication_role = replica, as the copy's writes run.
      if (state !== "A") statements.push(`ALTER TABLE public.${ident(table)} ENABLE ALWAYS TRIGGER ${trigger.name}`);
    }
  }
  if (!statements.length) return 0;
  await db.transaction(
    async (tx) => {
      for (const statement of statements) await tx.execute(sql.raw(statement));
    },
    { accessMode: "read write" },
  );
  return statements.length;
}
