import { sql, type SQL } from "drizzle-orm";
import { PgTransaction } from "drizzle-orm/pg-core";
import type { Db } from "@/server/db/types";
import type { AudienceSets } from "./audience";
import { CACHED, cachedTable, MULTIKILL_RATES_KEY, REPLICATED, replicatedTable, type TableRule, type UniqueKey } from "./catalogue";
import { tableColumns } from "./columns";
import type { ScopeView, TableChanges, TableRows } from "./protocol";
import { redactRow, type RedactContext, type Row } from "./redact";
import { columnEnforcement, jsReduced, rowCondition } from "./rules";
import { CACHED_TABLES, rowsOf, SYNC_WRITTEN, writeStateSql, type SyncStateV2 } from "./state";

/*
  The copy's write paths (PLAN-phase9 9s; client.md 3.3 and 3.4; catalogue-privacy.md §3.6 and
  §3.8). Written for the desktop's own copy, never for the server's database.

  - Each path is one copyWrite transaction: read-write (the copy's session is read-only,
    db-prepare.ts), with session_replication_role = replica, so the copy computes nothing on the way
    in (its own triggers and foreign-key checks are off; the fingerprint triggers, ENABLE ALWAYS,
    still fire). It writes its rows, ends with enforce, the counts and the state, and commits them
    together (state.ts): an interrupted process leaves the previous commit whole.
  - The guard (WriteGuard) is the copy's: a copy on disk checks the answers' disk marks, its write
    permit before BEGIN and its confirm just before COMMIT (sync-copy.ts, PLAN-phase9 9y); a copy in
    memory allows every path. A refusal throws WriteRefused, and the transaction rolls back.
  - No network inside a path: copyWriteOpen() tells the transport a path is open (client.md 3.3).
  - Every row passes through redactRow before it is written (writeRows; catalogue §3.3), with the
    sets of the scope the path writes under: the device stores only what the rules give that scope,
    whatever a server sends. The stand-in check refuses a PUUID-bearing value that is not a
    stand-in: a single column is stored as NULL, a row whose key or JSON holds one is not stored,
    and an on-demand game is stored whole or not at all (W4). WriteTarget.refused is told of each.
  - enforce is the rules (CopyRules), given by the caller: what the copy may hold for the scope it
    holds. The catalogue's own is enforceCatalogue (CATALOGUE_COPY_RULES). Unique keys stay enforced
    under replica: a row arriving with a unique value a local row still holds means that local row is
    stale, so it is removed first, and its own change arrives in this pull or a later one.
  - There is no pruneRetention (K5): retention is a row rule, applied by the enforce that ends every
    path, under replica, so a copy's deletes never reach a change log.

  | Path | Function           | Writes                                                                  |
  | W1   | applyPull          | a pull's deletes and upserts; on-demand drops; W5 inside it on a new scope |
  | W2   | applySnapshotPage  | one page of a full sync or a growth read; ANALYZE after a table's last full-sync page |
  | W3   | swapRefill         | DELETE FROM t (no cascade), then every fetched page, in one commit (F4)  |
  | W4   | storeOnDemand      | an on-demand answer under the scope it was read for, games whole        |
  | W5   | narrow, verifyCopy | enforce, on-demand drops, refill marks; the fingerprint check (K4)       |
  | W6   | emptyCopy          | TRUNCATE <SYNC_WRITTEN> CASCADE; the fingerprints zeroed; the state reset |
*/

export type WritePath = "W1" | "W2" | "W3" | "W4" | "W5" | "W6";

/** Why a guard refused a path (client.md 3.3). */
export type RefusalReason = "unmarked" | "latched" | "unread" | "stale" | "unverified";

export interface WriteGuard {
  /** Before BEGIN: throws WriteRefused. `marks` are the disk marks of the answers whose data the path writes (W3: one per page). */
  begin(path: WritePath, marks: readonly boolean[]): Promise<void>;
  /** Just before COMMIT: throws WriteRefused, and the transaction rolls back. */
  commit(path: WritePath): Promise<void>;
}

export class WriteRefused extends Error {
  constructor(
    readonly path: WritePath,
    readonly why: RefusalReason,
  ) {
    super(why);
    this.name = "WriteRefused";
  }
}

/** Allows every path: the server's tests, and a copy in memory has its own (MemoryGuard, 9y). */
export const NO_GUARD: WriteGuard = Object.freeze({
  begin: async () => undefined,
  commit: async () => undefined,
});

/**
 * Each path is a transaction of its own. Inside another transaction it would be a savepoint: its
 * request to write would be ignored (and refused inside a read-only transaction), and replica mode
 * would last until the outer transaction ends. So it refuses to run there.
 */
export const NESTED_WRITE = "The sync writes the copy in a transaction of its own, never inside another";

let openWrites = 0;

/** Whether a write path's transaction is open in this process: the transport refuses to send while it is (client.md 3.3). */
export function copyWriteOpen(): boolean {
  return openWrites > 0;
}

/** The one way the sync writes the copy: the guard's begin, then one read-write transaction under replica that ends with the guard's commit. */
export async function copyWrite<T>(db: Db, path: WritePath, guard: WriteGuard, marks: readonly boolean[], write: (tx: Db) => Promise<T>): Promise<T> {
  if (db instanceof PgTransaction) throw new Error(NESTED_WRITE);
  await guard.begin(path, marks);
  openWrites += 1;
  try {
    return await db.transaction(
      async (tx) => {
        await tx.execute(sql`SET LOCAL session_replication_role = replica`);
        const result = await write(tx as unknown as Db);
        await guard.commit(path);
        return result;
      },
      { accessMode: "read write" },
    );
  } finally {
    openWrites -= 1;
  }
}

/**
 * What the paths need from the catalogue's rules (catalogue-privacy.md §3.3–3.8; PLAN-phase9 9b–9d),
 * given by the caller: the rules decide, the paths only run them inside their transaction.
 */
export interface CopyRules {
  /**
   * Removes from these tables, and from their descendants in the catalogue, every row the held
   * scope and retention do not allow, and blanks what its column rules withhold; "all" is every
   * table. A null scope allows nothing that depends on the viewer. Idempotent.
   */
  enforce(tx: Db, held: Held, tables: readonly string[] | "all"): Promise<void>;
}

/** What enforce applies: the scope the copy may hold, and the retention's floor (catalogue §3.7). */
export interface Held {
  scope: ScopeView | null;
  heldFrom: number | null;
}

/** Where the paths write: the copy, its guard, and the rules enforce runs. */
export interface WriteTarget {
  db: Db;
  guard: WriteGuard;
  rules: CopyRules;
  /** Told of each value the stand-in check refused, by table and column: the runner counts them (catalogue §3.3). */
  refused?: (table: string, column: string) => void;
}

// Rows.

const ident = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const texts = (values: readonly string[]): SQL => sql`(SELECT jsonb_array_elements_text(${JSON.stringify(values)}::jsonb))`;
const tableSql = (rule: TableRule): SQL => sql.raw(`public.${ident(rule.table)}`);

/** The sets of a viewer who holds none: a path writing with no scope stores every value at its narrowest, and its enforce removes the rows. */
export const NO_SETS: AudienceSets = Object.freeze({
  userId: "",
  self: null,
  admin: false,
  rights: [],
  roster: [],
  kept: [],
  directory: [],
  stats: [],
  coPlayers: [],
  linked: [],
  accounts: [],
  coAccounts: [],
});

/** A replicated table's rules (`cached` false) or an on-demand one's; undefined for a table the client does not store. */
function storedRule(name: string, cached: boolean): TableRule | undefined {
  return cached ? (CACHED_TABLES.includes(name) ? cachedTable(name) : undefined) : replicatedTable(name);
}

const keyTuple = (rule: TableRule, alias: string): string => `(${rule.key.map((c) => `${alias}.${ident(c)}`).join(", ")})`;

/** A unique key's expression for one alias: "$." marks a column inside an expression; a bare name is a column. */
function uniqueExpr(key: UniqueKey, alias: string): string {
  const parts = key.columns.map((c) => (c.includes("$.") ? c.replaceAll("$.", `${alias}.`) : `${alias}.${ident(c)}`));
  return `(${parts.join(", ")})`;
}

/** Rows as the scope allows them, and those the stand-in check refused whole, as they were sent. */
interface Redacted {
  rows: Row[];
  refused: Row[];
}

/**
 * Each row through redactRow (catalogue §3.3) with the sets the path writes under: only the
 * catalogue's columns come out, a `never` column and a value the viewer may not hold as its
 * fallback, and a PUUID-bearing value that is not a stand-in as NULL, or the row refused where the
 * value is its key or inside its JSON.
 */
function redactRows(rule: TableRule, cols: readonly string[], rows: readonly unknown[][], context: RedactContext): Redacted {
  const out: Redacted = { rows: [], refused: [] };
  for (const values of rows) {
    const row: Row = {};
    cols.forEach((c, i) => (row[c] = values[i]));
    const kept = redactRow(rule, row, context);
    if (kept) out.rows.push(kept);
    else out.refused.push(row);
  }
  return out;
}

/** What redactRow runs with on the device: the sets of the scope the path writes under, and the target's refusal count. */
const contextOf = (target: WriteTarget, scope: ScopeView | null): RedactContext => ({ sets: scope ?? NO_SETS, ...(target.refused ? { refused: target.refused } : {}) });

/**
 * Writes redacted rows over what the copy holds, in the columns the copy has: a newer server's extra
 * columns were dropped by redactRow, as was a column this build's catalogue does not know (ADR 0019's
 * D4 #3); a column not sent keeps its default on a new row and its value on an existing one
 * (docs/2.0/SYNC.md §14), but a `never` column is always written, as its fallback.
 */
async function writeRows(tx: Db, rule: TableRule, rows: readonly Row[]): Promise<number> {
  if (!rows.length) return 0;
  const local = new Set(await tableColumns(tx, rule.table));
  // redactRow gives the rows of one answer the same columns: the catalogue's that were sent, and every `never` one.
  const usable = Object.keys(rows[0]!).filter((c) => local.has(c));
  const objects = JSON.stringify(rows.map((r) => Object.fromEntries(usable.map((c) => [c, r[c]]))));
  const t = ident(rule.table);
  for (const key of rule.unique ?? []) {
    const where = key.where ? ` AND (${key.where.replaceAll("$.", "t.")}) AND (${key.where.replaceAll("$.", "r.")})` : "";
    await tx.execute(
      sql`DELETE FROM ${sql.raw(t)} t USING json_populate_recordset(NULL::${sql.raw(t)}, ${objects}::json) AS r WHERE ${sql.raw(`${uniqueExpr(key, "t")} = ${uniqueExpr(key, "r")}${where} AND NOT (${keyTuple(rule, "t")} = ${keyTuple(rule, "r")})`)}`,
    );
  }
  const names = usable.map(ident);
  const keys = new Set(rule.key);
  const updates = usable.filter((c) => !keys.has(c)).map((c) => `${ident(c)} = EXCLUDED.${ident(c)}`);
  const conflict = updates.length ? `DO UPDATE SET ${updates.join(", ")}` : "DO NOTHING";
  await tx.execute(
    sql`INSERT INTO ${sql.raw(t)} (${sql.raw(names.join(", "))}) SELECT ${sql.raw(names.join(", "))} FROM json_populate_recordset(NULL::${sql.raw(t)}, ${objects}::json) ON CONFLICT (${sql.raw(rule.key.map(ident).join(", "))}) ${sql.raw(conflict)}`,
  );
  return rows.length;
}

/** redactRows, then writeRows, for a replicated table: a row the stand-in check refuses whole is not written (no replicated table holds a PUUID in its key or its JSON). */
async function writeSent(tx: Db, rule: TableRule, rows: Pick<TableRows, "cols" | "rows">, context: RedactContext): Promise<number> {
  return writeRows(tx, rule, redactRows(rule, rows.cols, rows.rows, context).rows);
}

async function deleteKeys(tx: Db, table: TableRule, keys: readonly unknown[][]): Promise<number> {
  if (!keys.length) return 0;
  const t = ident(table.table);
  const objects = JSON.stringify(keys.map((k) => Object.fromEntries(table.key.map((c, i) => [c, k[i]]))));
  await tx.execute(sql`DELETE FROM ${sql.raw(t)} t USING json_populate_recordset(NULL::${sql.raw(t)}, ${objects}::json) AS x WHERE ${sql.raw(`${keyTuple(table, "t")} = ${keyTuple(table, "x")}`)}`);
  return keys.length;
}

/** What a path drops of the on-demand rows (catalogue §3.6). */
export interface OnDemandDrop {
  /** Invalidated games (ADR 0011): their details and timelines. */
  games: readonly string[];
  /** Rank stand-ins: the rank rows, and every cached game whose participants include one. */
  ranks: readonly string[];
  /** Everything on demand: the scope digest or keyId changed, or the rows differ from their fingerprints. */
  all: boolean;
}

export const NO_DROP: OnDemandDrop = Object.freeze({ games: [], ranks: [], all: false });

const dropsAny = (drop: OnDemandDrop) => drop.all || drop.games.length > 0 || drop.ranks.length > 0;

/** The drops, then the garbage collection: a rank row stays only while a cached game's participants hold its stand-in. */
async function dropOnDemand(tx: Db, drop: OnDemandDrop): Promise<void> {
  if (drop.all) {
    for (const t of CACHED_TABLES) await tx.execute(sql.raw(`DELETE FROM ${ident(t)}`));
    return;
  }
  if (drop.games.length) {
    await tx.execute(sql`DELETE FROM match_details WHERE match_id IN ${texts(drop.games)}`);
    await tx.execute(sql`DELETE FROM match_timelines WHERE match_id IN ${texts(drop.games)}`);
  }
  if (drop.ranks.length) {
    await tx.execute(sql`DELETE FROM last_known_ranks WHERE puuid IN ${texts(drop.ranks)}`);
    // Through the copy's GIN index on the participants' stand-ins (match_details_puuids_idx).
    await tx.execute(
      sql`WITH gone AS (DELETE FROM match_details d WHERE jsonb_path_query_array(d.participants, '$[*].puuid') ?| ARRAY${texts(drop.ranks)} RETURNING d.match_id)
          DELETE FROM match_timelines t USING gone WHERE t.match_id = gone.match_id`,
    );
  }
  await tx.execute(
    sql`DELETE FROM last_known_ranks r WHERE NOT EXISTS (SELECT 1 FROM match_details d WHERE jsonb_path_query_array(d.participants, '$[*].puuid') @> jsonb_build_array(r.puuid))`,
  );
}

/** Each replicated table's row count (F8), in one statement. */
export async function countRows(db: Db): Promise<Record<string, number>> {
  const columns = REPLICATED.map((t) => `(SELECT count(*) FROM ${ident(t.table)})::int AS ${ident(t.table)}`).join(", ");
  const [row] = rowsOf<Record<string, number>>(await db.execute(sql.raw(`SELECT ${columns}`)));
  return Object.fromEntries(REPLICATED.map((t) => [t.table, Number(row![t.table])]));
}

/** Whether the copy holds any row the sync writes (F3: a full sync empties it first). */
export async function copyHoldsRows(db: Db): Promise<boolean> {
  const exists = SYNC_WRITTEN.map((t) => `EXISTS (SELECT 1 FROM ${ident(t)})`).join(" OR ");
  const [row] = rowsOf<{ held: boolean }>(await db.execute(sql.raw(`SELECT ${exists} AS held`)));
  return row!.held === true;
}

/** The end of every path but W4 and W6: the counts, then the state with its fingerprints, last. Returns the state as written. */
async function finish(tx: Db, state: SyncStateV2, counts = true): Promise<SyncStateV2> {
  const written: SyncStateV2 = counts ? { ...state, counts: await countRows(tx) } : state;
  const [row] = rowsOf<{ fp: SyncStateV2["client"]["fp"] }>(await tx.execute(sql`${writeStateSql(written)} RETURNING state->'client'->'fp' AS fp`));
  return { ...written, client: { ...written.client, fp: row!.fp } };
}

const unique = (names: readonly string[]): string[] => [...new Set(names)];

// W1.

export interface PullWrite {
  /** The state to commit with the rows, as the runner worked it out: cursor, scope, digests, refills, caughtUpAt. */
  state: SyncStateV2;
  changes: readonly TableChanges[];
  /** The scope the copy may hold after this pull: enforce ends the path with it. */
  scope: ScopeView | null;
  /** The scope changed: enforce runs over every table (W5 inside W1), not only the written ones. */
  narrow: boolean;
  drop: OnDemandDrop;
  /** Tables whose refill this pull starts: narrowed in place now, refilled by W3 later (F4). */
  refill: readonly string[];
  /** Tables the server's build no longer has: emptied in place, and treated as complete. */
  emptied: readonly string[];
}

/** W1: a pull's changes, children's deletes first, parents' upserts first, in one transaction with the state. */
export async function applyPull(target: WriteTarget, marks: readonly boolean[], write: PullWrite): Promise<SyncStateV2> {
  return copyWrite(target.db, "W1", target.guard, marks, async (tx) => {
    if (dropsAny(write.drop)) await dropOnDemand(tx, write.drop);
    for (const name of write.emptied) if (storedRule(name, false)) await tx.execute(sql.raw(`DELETE FROM ${ident(name)}`));
    const byTable = new Map(write.changes.map((c) => [c.t, c]));
    const written: string[] = [];
    for (const name of [...SYNC_WRITTEN].reverse()) {
      const rule = storedRule(name, false);
      const c = byTable.get(name);
      if (rule && c) await deleteKeys(tx, rule, c.del);
    }
    const context = contextOf(target, write.scope);
    for (const name of SYNC_WRITTEN) {
      const rule = storedRule(name, false);
      const c = byTable.get(name);
      if (!rule || !c) continue;
      await writeSent(tx, rule, c, context);
      written.push(name);
    }
    await target.rules.enforce(tx, { scope: write.scope, heldFrom: write.state.heldFrom }, write.narrow ? "all" : unique([...written, ...write.refill, ...write.emptied]));
    return finish(tx, write.state);
  });
}

// W2.

export interface PageWrite {
  state: SyncStateV2;
  table: string;
  rows: TableRows;
  /** The scope the page was read for. */
  scope: ScopeView | null;
  /** A full sync's last page of this table: ANALYZE it in this transaction. */
  analyze: boolean;
}

/** W2: one snapshot page (a full sync's or a growth read's), written over what the copy holds. */
export async function applySnapshotPage(target: WriteTarget, marks: readonly boolean[], page: PageWrite): Promise<SyncStateV2> {
  const rule = storedRule(page.table, false);
  if (!rule) throw new Error("Not a replicated table");
  return copyWrite(target.db, "W2", target.guard, marks, async (tx) => {
    await writeSent(tx, rule, page.rows, contextOf(target, page.scope));
    await target.rules.enforce(tx, { scope: page.scope, heldFrom: page.state.heldFrom }, [rule.table]);
    if (page.analyze) await tx.execute(sql.raw(`ANALYZE ${ident(rule.table)}`));
    return finish(tx, page.state);
  });
}

// W3.

export interface RefillWrite {
  /** The state after the swap: the table's digests recorded, and the table out of refillPending. */
  state: SyncStateV2;
  table: string;
  /** Every page, fetched before this transaction began; none when the server's answer omits the table. */
  pages: readonly TableRows[];
  scope: ScopeView | null;
}

/** W3: the table emptied (no cascade) and every held page written, in one commit (F4). */
export async function swapRefill(target: WriteTarget, marks: readonly boolean[], refill: RefillWrite): Promise<SyncStateV2> {
  const rule = storedRule(refill.table, false);
  if (!rule) throw new Error("Not a replicated table");
  return copyWrite(target.db, "W3", target.guard, marks, async (tx) => {
    // Under replica, a foreign key's cascade does not run: only this table is emptied.
    await tx.execute(sql.raw(`DELETE FROM ${ident(rule.table)}`));
    const context = contextOf(target, refill.scope);
    for (const page of refill.pages) await writeSent(tx, rule, page, context);
    await target.rules.enforce(tx, { scope: refill.scope, heldFrom: refill.state.heldFrom }, [rule.table]);
    return finish(tx, refill.state);
  });
}

// W4.

export interface OnDemandWrite {
  state: SyncStateV2;
  /** The scope digest the answer was computed under: stored only while it equals the held one. */
  scopeDigest: string;
  /** Rows of on-demand tables. */
  tables: readonly { t: string; cols: string[]; rows: unknown[][] }[];
}

/** The tables a cached game is stored in: its record and its timeline, by match id. */
const GAME_TABLES: readonly string[] = Object.freeze(["match_details", "match_timelines"]);

/**
 * W4: an on-demand answer, stored only under the scope it was read for (catalogue §3.6), after the
 * stand-in check (§3.3): a game whose record or timeline holds a PUUID-bearing value that is not a
 * stand-in, "" or NULL is refused whole, and a rank row whose key is one is refused. A rank row
 * stays only while a stored game's participants hold its stand-in (the garbage collection). The read
 * position (`readAt`) is 9v's: until then nothing calls this path. Returns null, writing nothing,
 * when the scope differs.
 */
export async function storeOnDemand(target: WriteTarget, marks: readonly boolean[], answer: OnDemandWrite): Promise<SyncStateV2 | null> {
  const scope = answer.state.scope;
  if (!scope || answer.scopeDigest !== scope.digest) return null;
  return copyWrite(target.db, "W4", target.guard, marks, async (tx) => {
    const context = contextOf(target, scope);
    const redacted: Array<[TableRule, Redacted]> = [];
    for (const name of SYNC_WRITTEN) {
      const rule = storedRule(name, true);
      const rows = answer.tables.find((t) => t.t === name);
      if (rule && rows) redacted.push([rule, redactRows(rule, rows.cols, rows.rows, context)]);
    }
    const refusedGames = new Set(redacted.filter(([rule]) => GAME_TABLES.includes(rule.table)).flatMap(([, r]) => r.refused.map((row) => String(row.match_id))));
    for (const [rule, r] of redacted) await writeRows(tx, rule, GAME_TABLES.includes(rule.table) ? r.rows.filter((row) => !refusedGames.has(String(row.match_id))) : r.rows);
    await target.rules.enforce(tx, { scope, heldFrom: answer.state.heldFrom }, CACHED_TABLES);
    await dropOnDemand(tx, NO_DROP);
    return finish(tx, answer.state, false);
  });
}

// W5.

export interface NarrowWrite {
  /** The state to commit: the scope held, refillPending and caughtUpAt as the runner worked them out. */
  state: SyncStateV2;
  /** The scope the copy may hold. */
  scope: ScopeView | null;
  /** "all", or the tables narrowed in place for a refill (F4 step 2). */
  tables: readonly string[] | "all";
  drop: OnDemandDrop;
}

/** W5: the copy narrowed in place, with no request: enforce, on-demand drops, refill marks; counts; state. */
export async function narrow(target: WriteTarget, write: NarrowWrite): Promise<SyncStateV2> {
  return copyWrite(target.db, "W5", target.guard, [], async (tx) => {
    if (dropsAny(write.drop)) await dropOnDemand(tx, write.drop);
    await target.rules.enforce(tx, { scope: write.scope, heldFrom: write.state.heldFrom }, write.tables);
    return finish(tx, write.state);
  });
}

export interface Verified {
  /** The tables whose rows differ from the state's fingerprints. */
  stale: string[];
  /** The state as written, or null when the copy has none. */
  state: SyncStateV2 | null;
}

/**
 * W5 at each opening of a copy on disk, before any W1–W4 (K4; client.md 3.4). Each table's rows
 * are hashed again and compared with the fingerprints in the state's own row:
 *   - a replicated table that differs is narrowed in place by the rules, joins refillPending, and
 *     caughtUpAt is cleared (catalogue §3.8's refill, step 2);
 *   - an on-demand table that differs loses its rows, and the garbage collection runs;
 * after the accumulator, desktop.table_fp, is set to what the rows hold, so its triggers count the
 * narrowing's deletes. With no state (a new copy) there is nothing to compare.
 */
export async function verifyCopy(target: WriteTarget, held: SyncStateV2 | null): Promise<Verified> {
  return copyWrite(target.db, "W5", target.guard, [], async (tx) => {
    // desktop.fp_table (state.ts) hashes with the settings the triggers pin, whatever the session's.
    const rows = rowsOf<{ tbl: string; fp: string; n: number | string }>(
      await tx.execute(sql`SELECT t.tbl, f.fp, f.n FROM jsonb_array_elements_text(${JSON.stringify(SYNC_WRITTEN)}::jsonb) AS t(tbl), LATERAL desktop.fp_table(t.tbl) f`),
    );
    const computed = new Map(rows.map((r) => [r.tbl, [r.fp, Number(r.n)] as const]));
    await tx.execute(
      sql`INSERT INTO desktop.table_fp AS f (tbl, fp, n) SELECT e.key, (e.value->>0)::bigint, (e.value->>1)::bigint FROM jsonb_each(${JSON.stringify(Object.fromEntries(computed))}::jsonb) e
          ON CONFLICT (tbl) DO UPDATE SET fp = EXCLUDED.fp, n = EXCLUDED.n`,
    );
    if (!held) return { stale: [], state: null };
    const stale = SYNC_WRITTEN.filter((t) => {
      const [fp, n] = held.client.fp[t] ?? ["0", 0];
      const now = computed.get(t);
      return !now || now[0] !== fp || now[1] !== n;
    });
    const replicated = stale.filter((t) => !CACHED_TABLES.includes(t));
    const cached = stale.filter((t) => CACHED_TABLES.includes(t));
    for (const t of cached) await tx.execute(sql.raw(`DELETE FROM ${ident(t)}`));
    if (cached.length) await dropOnDemand(tx, NO_DROP);
    if (replicated.length) await target.rules.enforce(tx, { scope: held.scope, heldFrom: held.heldFrom }, replicated);
    const state: SyncStateV2 = replicated.length ? { ...held, refillPending: unique([...held.refillPending, ...replicated]), caughtUpAt: null } : held;
    return { stale, state: await finish(tx, state) };
  });
}

// W6.

/**
 * W6: every table the sync writes emptied in one TRUNCATE … CASCADE (never the migration ledger,
 * which references nothing and nothing references), the fingerprints zeroed, and the reset state
 * written (the runner's: generation + 1, resyncs kept). No request: local only (P5).
 */
export async function emptyCopy(target: WriteTarget, reset: SyncStateV2): Promise<SyncStateV2> {
  return copyWrite(target.db, "W6", target.guard, [], async (tx) => {
    await tx.execute(sql.raw(`TRUNCATE ${SYNC_WRITTEN.map((t) => `public.${ident(t)}`).join(", ")} CASCADE`));
    await tx.execute(sql`UPDATE desktop.table_fp SET fp = 0, n = 0`);
    return finish(tx, reset, false);
  });
}

// The catalogue's enforce.

/** Every table the device stores, in the catalogue's order: the replicated ones parents first, then the on-demand ones. */
const STORED: readonly TableRule[] = Object.freeze([...REPLICATED, ...CACHED]);

/**
 * Whether `rule`'s rows are tested on rows of `parent`: its player column on players, its account
 * column on riot_accounts, `together` on account_matches and riot_accounts (rules.ts), or a filter or
 * gate that reads the table.
 */
function testsOn(rule: TableRule, parent: string): boolean {
  if (rule.table === parent) return false;
  if ((parent === "players" && rule.ids?.player) || (parent === "riot_accounts" && rule.ids?.account)) return true;
  if (rule.rows.together && (parent === "account_matches" || parent === "riot_accounts")) return true;
  const statics = [rule.rows.filter ?? "", ...(rule.rows.gates ?? []).map((g) => g.where)];
  return statics.some((text) => new RegExp(`\\bpublic\\.${parent}\\b`).test(text));
}

/** Each stored table with its descendants in the catalogue: the tables whose rows are tested on its rows, at any depth. */
const DESCENDANTS: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  STORED.map((rule) => {
    const found = new Set([rule.table]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const other of STORED) {
        if (found.has(other.table) || ![...found].some((t) => testsOn(other, t))) continue;
        found.add(other.table);
        grew = true;
      }
    }
    return [rule.table, found] as const;
  }),
);

/** The stored tables an enforce over these tables covers, in the catalogue's order: them and their descendants, or every one. */
export function enforcedTables(tables: readonly string[] | "all"): TableRule[] {
  if (tables === "all") return [...STORED];
  return STORED.filter((rule) => tables.some((t) => DESCENDANTS.get(t)?.has(rule.table)));
}

/**
 * The multikill rates' row as these sets may hold it (catalogue §3.4, "Narrowing"): read, reduced by
 * redactRow and written back when it differs, one row in the path's own transaction. It is the one
 * column rule the device cannot run as a statement (rules.ts jsReduced); as in redact.ts, it applies
 * to the row of its key alone, so only that row is read.
 */
async function reduceHeld(tx: Db, rule: TableRule, sets: AudienceSets): Promise<void> {
  const columns = jsReduced(rule);
  if (!columns.length) return;
  const t = tableSql(rule);
  const [held] = rowsOf<{ r: Row }>(await tx.execute(sql`SELECT to_jsonb(t) AS r FROM ${t} AS t WHERE t.key = ${MULTIKILL_RATES_KEY}`));
  if (!held) return;
  const out = redactRow(rule, held.r, { sets });
  if (!out) throw new Error(`sync catalogue: ${rule.table}'s held row was refused`);
  const set = sql.raw(columns.map((c) => `${ident(c)} = r.${ident(c)}`).join(", "));
  const differs = sql.raw(columns.map((c) => `t.${ident(c)} IS DISTINCT FROM r.${ident(c)}`).join(" OR "));
  await tx.execute(sql`UPDATE ${t} AS t SET ${set} FROM json_populate_record(NULL::${t}, ${JSON.stringify(out)}::json) AS r WHERE t.key = r.key AND (${differs})`);
}

/**
 * The catalogue's enforce, which ends every path (catalogue §3.8; client.md 3.4): over these tables and
 * their descendants, in the path's transaction, under replica:
 *   1. every row the held scope's row rules do not allow is deleted, parents first, so a row rule that
 *      reads another table (the current lineup, two members' games) reads it narrowed already;
 *   2. each column rule's guarded statements run (rules.ts columnEnforcement): the rows become what
 *      redactRow gives them for these sets, the stand-in check included;
 *   3. the multikill rates' row is read, reduced and written back (reduceHeld).
 * With no scope every row goes. Idempotent. Retention (catalogue §3.7) is PLAN-phase9 9d's
 * (retention.ts): its row rules join step 1 there. The rank rows' garbage collection is the paths'
 * (W1, W4, W5 with their drops): enforce removes an on-demand row only when it fails the stand-in
 * check, which W4 never stores.
 */
export async function enforceCatalogue(tx: Db, held: Held, tables: readonly string[] | "all"): Promise<void> {
  const rules = enforcedTables(tables);
  const sets: AudienceSets | null = held.scope;
  for (const rule of rules) await tx.execute(sql`DELETE FROM ${tableSql(rule)} AS t WHERE NOT ${rowCondition(rule, sets)}`);
  if (!sets) return;
  for (const rule of rules) {
    for (const statement of columnEnforcement(rule, sets)) await tx.execute(statement);
    await reduceHeld(tx, rule, sets);
  }
}

/** The catalogue's rules for the paths: client.ts's CATALOGUE_RULES runs the same enforce, with the growth reads and the client's digests. */
export const CATALOGUE_COPY_RULES: CopyRules = Object.freeze({ enforce: enforceCatalogue });
