import { getTableColumns, getTableName, is, sql } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import * as schema from "@/server/db/schema";
import type { Db } from "@/server/db/types";
import { CACHED, REPLICATED, type TableRule } from "@/sync/catalogue";
import { rowOwner, sentColumns } from "@/sync/rules";
import { CAPTURE_RULES, RANKS, RANKS_OWNER, TIER_C, type CaptureRule } from "./capture-rules";
import { compiledColumns } from "./schema-columns";

/*
  Change capture for the desktop's sync (docs/2.0/SYNC.md, "The change log"; phase 9's server
  design, §3.2). This module is the single generator: the migration that installs capture and the
  tests both use its output, and the drift test holds the database's functions equal to it.

  Every write to a captured table adds rows to public.sync_log in the same transaction: one per
  changed row, with its key, whether a device should now read it ("u") or drop it ("d"), and its
  owner (the player or the Riot account it belongs to, for the scope check; NULL for rows every
  device of the team may hold). Statement-level triggers read the statement's transition tables, so
  a bulk write logs in one INSERT, and a foreign key's cascade, which PostgreSQL runs as statements
  of its own, logs through the child table's triggers once per cascading statement.

  What is logged, from the catalogue's rule model (src/sync/catalogue.ts, src/sync/rules.ts):
  - a change is found by an explicit column list, the held projection: the compiled schema's
    columns that the catalogue sends to someone (a rule other than never). An update that changes
    no held column logs nothing, a column no device holds is never compared or serialised (a
    branding image's bytes, a password hash), and a quiet column or a bucket of a timestamp makes
    capture log less (src/server/sync/capture-rules.ts);
  - the owner is the column the table's row sets are tested on (rowOwner): the player for a
    profile, its sign-in account, pools, lineup places and bookmarks; the Riot account for
    riot_accounts and the account tables; none for team-wide rows. Who holds an owner's rows is the
    read path's, worked out again on every request; rules that are not one owner's (a lineup's
    whole five for LU, games played together) are the read path's too;
  - the catalogue's static row filter is applied to the old and the new row: an insert that passes
    logs "u"; an update from passing to failing logs "d" under the old owner; a change of owner or
    key logs "d" under the old owner (or key), then "u" under the new one, in that order (the log's
    ids increase within a transaction, and a reader keeps a key's last entry); a delete that passed
    logs "d";
  - Tier C, the games a device caches on demand, logs updates whose content changed and deletes,
    with no owner; the cached ranks log inserts, updates and deletes, with their owner rule;
  - TRUNCATE of a captured table rotates the epoch (the log's single "~epoch" row), so every device
    starts again: a cursor carries its epoch, and one of another epoch is refused.

  The functions run with the caller's rights and an empty search path, name every relation with its
  schema, and write only public.sync_log. A desktop copy migrates with uniiverse.copy on and gets no
  triggers, so nothing it writes is captured.

  The cursor a device keeps is (xid, id): the writing transaction's 64-bit id and the entry's own.
  A pull reads only entries of transactions older than every transaction still running
  (pg_snapshot_xmin of its snapshot), so an entry can never appear below a cursor already handed
  out, whatever order transactions commit in; tests/db/sync-protocol.test.ts holds it with two
  connections on PostgreSQL. The log holds keys, not rows: a pull reads each changed row's current
  state, so a row written ten times since the last pull is sent once.
*/

/** What a captured table's triggers log: every insert, update and delete, or (Tier C) updates and deletes only. */
export type CaptureKind = "replicated" | "tierC" | "ranks";

/** A table as capture sees it. */
export interface CaptureTable {
  table: string;
  kind: CaptureKind;
  /** The key a log entry carries, as a JSON array of these columns' values. Every column is NOT NULL. */
  key: readonly string[];
  /** The row's owner: SQL over the row (alias t) giving a uuid, or null for rows with no owner. */
  owner: string | null;
  /** The static row filter: SQL over the row (alias t); a row it does not pass is not logged. Null: every row. */
  filter: string | null;
  /** The held projection: the columns a device may hold, the key included, in the schema's order. */
  columns: readonly string[];
}

/** The capture rules' type, by table (src/server/sync/capture-rules.ts). */
export type CaptureRules = Readonly<Partial<Record<string, CaptureRule>>>;

type Event = "ins" | "upd" | "del";

const LOG = "public.sync_log";
/** A plain lower-case identifier: the only table and column names capture accepts, so each goes into the SQL as it is, quoted. */
const NAME = /^[a-z][a-z0-9_]*$/;
/** PostgreSQL truncates longer names silently, which could make two functions one. */
const MAX_NAME_BYTES = 63;
/** Names the update's projections add beside the row's columns. */
const COMPUTED = ["pass", "owner"] as const;
/** The trigger names, the same on every table: one per event, and the TRUNCATE trigger. */
export const CAPTURE_TRIGGERS = { ins: "sync_capture_ins", upd: "sync_capture_upd", del: "sync_capture_del", truncate: "sync_capture_truncate" } as const;
/** The function every TRUNCATE trigger runs. */
export const TRUNCATE_FUNCTION = "sync_capture_truncate";
/** The epoch's key: a new random id, and the log table's own OID (a logical restore recreates the table, and changes it). */
const NEW_EPOCH = `jsonb_build_array(gen_random_uuid()::text, '${LOG}'::regclass::oid::text)`;

const fail = (message: string): never => {
  throw new Error(`Change capture: ${message}`);
};
const ident = (name: string): string => `"${name}"`;
const col = (alias: string, column: string): string => `${alias}.${ident(column)}`;

let schemaTables: Map<string, PgTable> | undefined;
function schemaTable(table: string): PgTable | undefined {
  if (!schemaTables) {
    schemaTables = new Map();
    for (const value of Object.values(schema) as unknown[]) if (is(value, PgTable)) schemaTables.set(getTableName(value), value);
  }
  return schemaTables.get(table);
}

/** A schema table's column type, as the schema declares it; undefined for a table outside the schema. */
function schemaType(table: string, column: string): string | undefined {
  const t = schemaTable(table);
  return t ? Object.values(getTableColumns(t)).find((c) => c.name === column)?.getSQLType() : undefined;
}

/**
 * The held projection: the compiled schema's columns that the catalogue sends to someone, in the
 * schema's order (projectedColumns, for these rules). The compiled schema, not the database's
 * columns: the migration's SQL is generated once, and the drift test holds the database to it.
 */
function heldColumns(rule: TableRule): string[] {
  const columns = compiledColumns(rule.table);
  if (!columns.length) fail(`${rule.table} is not a table of the schema.`);
  return sentColumns(rule, columns);
}

const sameKey = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((c, i) => c === b[i]);
const has = (record: object, table: string): boolean => Object.prototype.hasOwnProperty.call(record, table);

/**
 * The tables capture logs, in lock order: the replicated tables parents first (the catalogue's
 * order), then the cached tables, Tier C before the cached ranks. Each table's key, held projection
 * and static filter are the catalogue's; a replicated table's owner is its row sets' column
 * (rowOwner); a cached table is logged as Tier C (no owner) or as the cached ranks (RANKS_OWNER),
 * and a cached table capture has no class for, or a class whose key is not the catalogue's, is
 * refused.
 */
export function captureTables(replicated: readonly TableRule[] = REPLICATED, cached: readonly TableRule[] = CACHED): CaptureTable[] {
  const table = (rule: TableRule, kind: CaptureKind, owner: string | null): CaptureTable => ({ table: rule.table, kind, key: rule.key, owner, filter: rule.rows.filter ?? null, columns: heldColumns(rule) });
  const rows = replicated.map((rule) => {
    const owner = rowOwner(rule);
    return table(rule, "replicated", owner ? col("t", owner.column) : null);
  });
  for (const name of Object.keys(TIER_C)) if (!cached.some((t) => t.table === name)) fail(`${name} is Tier C in the capture rules, but the catalogue does not cache it.`);
  for (const name of Object.keys(RANKS)) if (!cached.some((t) => t.table === name)) fail(`${name} is the cached ranks in the capture rules, but the catalogue does not cache it.`);
  const tierC: CaptureTable[] = [];
  const ranks: CaptureTable[] = [];
  for (const rule of cached) {
    // A cached table's owner is capture's own: none for a game, the ranks' rule for a rank.
    if (rowOwner(rule)) fail(`${rule.table} is cached, and capture cannot honour its row sets: a cached table's owner is capture's (none, or the cached ranks' rule).`);
    const own = has(TIER_C, rule.table)
      ? { kind: "tierC" as const, key: TIER_C[rule.table as keyof typeof TIER_C].key, owner: null }
      : has(RANKS, rule.table)
        ? { kind: "ranks" as const, key: RANKS[rule.table as keyof typeof RANKS].key, owner: RANKS_OWNER }
        : fail(`${rule.table} is cached, but capture logs it neither as Tier C nor as the cached ranks.`);
    if (!sameKey(own.key, rule.key)) fail(`${rule.table}'s key in the capture rules is not the catalogue's.`);
    (own.kind === "tierC" ? tierC : ranks).push(table(rule, own.kind, own.owner));
  }
  return [...rows, ...tierC, ...ranks];
}

const events = (t: CaptureTable): Event[] => (t.kind === "tierC" ? ["upd", "del"] : ["ins", "upd", "del"]);
const functionName = (t: CaptureTable, event: Event): string => `sync_capture_${t.table}_${event}`;

/** Refuses tables and rules the generator cannot capture exactly. */
function check(tables: readonly CaptureTable[], rules: CaptureRules): void {
  const seen = new Set<string>();
  for (const t of tables) {
    if (!NAME.test(t.table)) fail(`"${t.table}" is not a plain table name.`);
    if (seen.has(t.table)) fail(`${t.table} is listed twice.`);
    seen.add(t.table);
    for (const event of events(t)) if (functionName(t, event).length > MAX_NAME_BYTES) fail(`${functionName(t, event)} is longer than ${MAX_NAME_BYTES} bytes.`);
    if (!t.key.length) fail(`${t.table} has no key.`);
    for (const c of t.columns) if (!NAME.test(c)) fail(`${t.table} has a column "${c}" that is not a plain name.`);
    if (new Set(t.columns).size !== t.columns.length) fail(`${t.table} lists a column twice.`);
    for (const c of t.key) if (!t.columns.includes(c)) fail(`${t.table}'s key column ${c} is not in its held projection.`);
    for (const c of COMPUTED) if (t.columns.includes(c)) fail(`${t.table} has a column named ${c}, a name capture's projections use.`);
  }
  for (const [table, rule] of Object.entries(rules)) {
    if (!rule) continue;
    const t = tables.find((x) => x.table === table) ?? fail(`a rule names ${table}, which is not captured.`);
    const held = (c: string, what: string) => {
      if (!t.columns.includes(c)) fail(`${table}'s ${what} ${c} is not in its held projection.`);
    };
    const quiet = rule.quiet ?? [];
    for (const c of quiet) {
      held(c, "quiet column");
      if (t.key.includes(c)) fail(`${table}'s key column ${c} cannot be quiet.`);
    }
    const bucketed = new Set<string>();
    for (const b of rule.buckets ?? []) {
      held(b.column, "bucketed column");
      if (t.key.includes(b.column) || quiet.includes(b.column)) fail(`${table}'s bucketed column ${b.column} is a key or quiet column.`);
      if (bucketed.has(b.column)) fail(`${table} buckets ${b.column} twice.`);
      bucketed.add(b.column);
      if (!Number.isInteger(b.seconds) || b.seconds <= 0) fail(`${table}'s bucket for ${b.column} is not a whole number of seconds.`);
      // A schema table's bucket must be a timestamp: extract(epoch FROM ...) of anything else fails every update.
      const type = schemaType(table, b.column);
      if (type !== undefined && !type.startsWith("timestamp")) fail(`${table}'s bucketed column ${b.column} is not a timestamp.`);
    }
    if (rule.flush) {
      if (t.kind === "tierC") fail(`${table} is Tier C: its inserts are not captured, so it has no flush.`);
      if (!rule.flush.partition.length) fail(`${table}'s flush has no partition.`);
      for (const c of rule.flush.partition) held(c, "flush partition column");
      held(rule.flush.order, "flush order column");
    }
  }
}

/** The key as a JSON array, from a row alias. */
const keyArray = (t: CaptureTable, alias: string): string => `jsonb_build_array(${t.key.map((c) => col(alias, c)).join(", ")})`;
/** Whether the row passes the static filter (a NULL from the filter does not), over alias t. */
const passExpr = (t: CaptureTable): string => `coalesce((${t.filter}), false)`;
const target = (t: CaptureTable): string => (t.owner === null ? `INSERT INTO ${LOG} (tbl, k, op)` : `INSERT INTO ${LOG} (tbl, k, op, owner)`);
const literal = (t: CaptureTable): string => `'${t.table}'`;

/** The held columns an update compares (less the key, which the join holds equal, and the quiet columns), by name. */
function compared(t: CaptureTable, rule: CaptureRule | undefined): string[] {
  const quiet = new Set(rule?.quiet ?? []);
  return t.columns.filter((c) => !t.key.includes(c) && !quiet.has(c));
}

/** One compared column, from a row alias: its value, or its bucket. */
function comparedExpr(alias: string, column: string, rule: CaptureRule | undefined): string {
  const bucket = rule?.buckets?.find((b) => b.column === column);
  return bucket ? `floor(extract(epoch FROM ${col(alias, column)}) / ${bucket.seconds})` : col(alias, column);
}

/** A side of an update: the transition table's rows as key, compared columns, pass and owner. */
function projection(t: CaptureTable, from: "old_rows" | "new_rows", columns: readonly string[]): string {
  const parts = [...t.key, ...columns].map((c) => col("t", c));
  if (t.filter !== null) parts.push(`${passExpr(t)} AS pass`);
  if (t.owner !== null) parts.push(`(${t.owner}) AS owner`);
  return `(SELECT ${parts.join(", ")} FROM ${from} t)`;
}

const keyJoin = (t: CaptureTable, a: string, b: string): string => t.key.map((c) => `${col(a, c)} = ${col(b, c)}`).join(" AND ");
const body = (statements: readonly string[]): string => `\nBEGIN\n${statements.map((s) => `  ${s};\n`).join("")}  RETURN NULL;\nEND\n`;

function insertBody(t: CaptureTable, rule: CaptureRule | undefined): string {
  const owner = t.owner === null ? "" : `, (${t.owner})`;
  const where = t.filter === null ? "" : ` WHERE ${passExpr(t)}`;
  const statements = [`${target(t)} SELECT ${literal(t)}, ${keyArray(t, "t")}, 'u'${owner} FROM new_rows t${where}`];
  if (rule?.flush) {
    // The partition's previous row: the newest one before the new row by the order column (the key
    // breaks ties), not itself one of the statement's new rows, and passing the filter.
    const { flush } = rule;
    const partition = t.columns.filter((c) => flush.partition.includes(c));
    const conditions = [
      ...partition.map((c) => `${col("t", c)} = ${col("n", c)}`),
      `${col("t", flush.order)} < ${col("n", flush.order)}`,
      ...(t.filter === null ? [] : [passExpr(t)]),
      `NOT EXISTS (SELECT 1 FROM new_rows x WHERE ${keyJoin(t, "x", "t")})`,
    ];
    const select = [...t.key.map((c) => col("t", c)), ...(t.owner === null ? [] : [`(${t.owner}) AS owner`])];
    const order = [flush.order, ...t.key].map((c) => `${col("t", c)} DESC`);
    statements.push(
      `${target(t)} SELECT DISTINCT ${literal(t)}, ${keyArray(t, "p")}, 'u'${t.owner === null ? "" : ", p.owner"} FROM new_rows n CROSS JOIN LATERAL (SELECT ${select.join(", ")} FROM public.${ident(t.table)} t WHERE ${conditions.join(" AND ")} ORDER BY ${order.join(", ")} LIMIT 1) p`,
    );
  }
  return body(statements);
}

function updateBody(t: CaptureTable, rule: CaptureRule | undefined): string {
  const first = t.key[0]!;
  const ownerOf = (alias: string) => (t.owner === null ? "" : `, ${alias}.owner`);
  // Gone for whoever could see it before: the key changed, the row left the filter, or its owner changed.
  const gone = [`${col("n", first)} IS NULL`, ...(t.filter === null ? [] : ["NOT n.pass"]), ...(t.owner === null ? [] : ["n.owner IS DISTINCT FROM o.owner"])];
  const goneWhere = [...(t.filter === null ? [] : ["o.pass"]), gone.length > 1 ? `(${gone.join(" OR ")})` : gone[0]!];
  // To read again: a new key, a row that entered the filter, a new owner, or a held column that changed.
  const columns = compared(t, rule);
  const changed = [
    `${col("o", first)} IS NULL`,
    ...(t.filter === null ? [] : ["NOT o.pass"]),
    ...(t.owner === null ? [] : ["o.owner IS DISTINCT FROM n.owner"]),
    ...(columns.length ? [`ROW(${columns.map((c) => comparedExpr("n", c, rule)).join(", ")}) IS DISTINCT FROM ROW(${columns.map((c) => comparedExpr("o", c, rule)).join(", ")})`] : []),
  ];
  const changedWhere = [...(t.filter === null ? [] : ["n.pass"]), changed.length > 1 ? `(${changed.join(" OR ")})` : changed[0]!];
  return body([
    `${target(t)} SELECT ${literal(t)}, ${keyArray(t, "o")}, 'd'${ownerOf("o")} FROM ${projection(t, "old_rows", [])} o LEFT JOIN ${projection(t, "new_rows", [])} n ON ${keyJoin(t, "n", "o")} WHERE ${goneWhere.join(" AND ")}`,
    `${target(t)} SELECT ${literal(t)}, ${keyArray(t, "n")}, 'u'${ownerOf("n")} FROM ${projection(t, "new_rows", columns)} n LEFT JOIN ${projection(t, "old_rows", columns)} o ON ${keyJoin(t, "o", "n")} WHERE ${changedWhere.join(" AND ")}`,
  ]);
}

function deleteBody(t: CaptureTable): string {
  const owner = t.owner === null ? "" : `, (${t.owner})`;
  const where = t.filter === null ? "" : ` WHERE ${passExpr(t)}`;
  return body([`${target(t)} SELECT ${literal(t)}, ${keyArray(t, "t")}, 'd'${owner} FROM old_rows t${where}`]);
}

/** The TRUNCATE function's body: a new epoch in place of the old one (a missing one is written). */
const TRUNCATE_BODY = body([`INSERT INTO ${LOG} (tbl, k, op) VALUES ('~epoch', ${NEW_EPOCH}, 'u') ON CONFLICT (tbl) WHERE tbl = '~epoch' DO UPDATE SET k = EXCLUDED.k, xid = EXCLUDED.xid, at = EXCLUDED.at`]);

/** A capture function: its name (in schema public) and its body, exactly as the database stores it (pg_proc.prosrc). */
export interface CaptureFunction {
  name: string;
  body: string;
}

/** A capture trigger: on which table, its name, the event and the function it runs. */
export interface CaptureTrigger {
  table: string;
  name: string;
  event: "INSERT" | "UPDATE" | "DELETE" | "TRUNCATE";
  function: string;
}

/** The capture functions, table by table in lock order, then the TRUNCATE function. Deterministic. */
export function captureFunctions(tables: readonly CaptureTable[] = captureTables(), rules: CaptureRules = CAPTURE_RULES): CaptureFunction[] {
  check(tables, rules);
  const functions: CaptureFunction[] = [];
  for (const t of tables) {
    const rule = rules[t.table];
    for (const event of events(t)) {
      functions.push({ name: functionName(t, event), body: event === "ins" ? insertBody(t, rule) : event === "upd" ? updateBody(t, rule) : deleteBody(t) });
    }
  }
  functions.push({ name: TRUNCATE_FUNCTION, body: TRUNCATE_BODY });
  return functions;
}

/** The capture triggers, table by table in lock order. */
export function captureTriggers(tables: readonly CaptureTable[] = captureTables()): CaptureTrigger[] {
  const word = { ins: "INSERT", upd: "UPDATE", del: "DELETE" } as const;
  return tables.flatMap((t) => [
    ...events(t).map((event): CaptureTrigger => ({ table: t.table, name: CAPTURE_TRIGGERS[event], event: word[event], function: functionName(t, event) })),
    { table: t.table, name: CAPTURE_TRIGGERS.truncate, event: "TRUNCATE", function: TRUNCATE_FUNCTION },
  ]);
}

function triggerStatement(trigger: CaptureTrigger): string {
  const transition = trigger.event === "INSERT" ? "REFERENCING NEW TABLE AS new_rows " : trigger.event === "UPDATE" ? "REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows " : trigger.event === "DELETE" ? "REFERENCING OLD TABLE AS old_rows " : "";
  return `CREATE OR REPLACE TRIGGER ${trigger.name} AFTER ${trigger.event} ON public.${ident(trigger.table)} ${transition}FOR EACH STATEMENT EXECUTE FUNCTION public.${trigger.function}()`;
}

/**
 * The statements that install capture, one command each, in a migration's order (the server
 * design's capture block):
 * - the functions, which take no table lock;
 * - the lock and statement timeouts saved, then set to 2 s and 5 s for the block that follows, so
 *   it waits at most 5 s in all for its locks and fails the whole migration rather than queue
 *   writes behind it;
 * - the block: nothing on a desktop copy (uniiverse.copy on); otherwise every captured table locked
 *   in one statement, parents first, the triggers created, and the first epoch written;
 * - the timeouts restored.
 * The tables of the log itself are the migration's (installCapture creates them for the tests).
 */
export function captureStatements(tables: readonly CaptureTable[] = captureTables(), rules: CaptureRules = CAPTURE_RULES): string[] {
  const functions = captureFunctions(tables, rules).map((f) => `CREATE OR REPLACE FUNCTION public.${f.name}() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$${f.body}$$`);
  const block = [
    "IF current_setting('uniiverse.copy', true) = 'on' THEN RETURN; END IF;",
    `LOCK TABLE ${tables.map((t) => `public.${ident(t.table)}`).join(", ")} IN SHARE ROW EXCLUSIVE MODE;`,
    ...captureTriggers(tables).map((trigger) => `${triggerStatement(trigger)};`),
    `INSERT INTO ${LOG} (tbl, k, op) VALUES ('~epoch', ${NEW_EPOCH}, 'u') ON CONFLICT DO NOTHING;`,
  ];
  return [
    ...functions,
    "SELECT set_config('uniiverse.saved_lock_timeout', current_setting('lock_timeout'), true)",
    "SELECT set_config('uniiverse.saved_statement_timeout', current_setting('statement_timeout'), true)",
    "SELECT set_config('lock_timeout', '2s', true)",
    "SELECT set_config('statement_timeout', '5s', true)",
    `DO $$\nBEGIN\n${block.map((s) => `  ${s}\n`).join("")}END\n$$`,
    "SELECT set_config('lock_timeout', current_setting('uniiverse.saved_lock_timeout'), true)",
    "SELECT set_config('statement_timeout', current_setting('uniiverse.saved_statement_timeout'), true)",
  ];
}

/**
 * The log's own table, as phase 9's migration creates it: entries ordered by (xid, id), at most one
 * epoch row, Row Level Security on. Idempotent, for the tests and scripts that install capture
 * before the migration exists.
 */
const LOG_TABLE = [
  `CREATE TABLE IF NOT EXISTS ${LOG} (
  xid xid8 DEFAULT pg_current_xact_id() NOT NULL,
  id bigint GENERATED ALWAYS AS IDENTITY (SEQUENCE NAME public.sync_log_id_seq),
  tbl text NOT NULL,
  k jsonb NOT NULL,
  op text NOT NULL CONSTRAINT sync_log_op_check CHECK (op IN ('u', 'd')),
  owner uuid,
  at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT sync_log_pkey PRIMARY KEY (xid, id)
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS sync_log_epoch_idx ON ${LOG} (tbl) WHERE tbl = '~epoch'`,
  `ALTER TABLE ${LOG} ENABLE ROW LEVEL SECURITY`,
];

/** Creates the log and installs capture on a database, in one transaction. */
export async function installCapture(db: Db, tables: readonly CaptureTable[] = captureTables(), rules: CaptureRules = CAPTURE_RULES): Promise<void> {
  const statements = [...LOG_TABLE, ...captureStatements(tables, rules)];
  await db.transaction(async (tx) => {
    for (const statement of statements) await tx.execute(sql.raw(statement));
  });
}
