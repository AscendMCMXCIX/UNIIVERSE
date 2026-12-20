import { sql } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { REPLICATED, type ReplicatedTable } from "@/sync/prototype-catalogue";

/*
  Change capture for the desktop's sync (docs/2.0/SYNC.md, "The change log").

  Every write to a replicated table adds rows to sync_log in the same transaction: one per changed
  row, with its key, whether it now exists ("u") or is gone ("d"), and its owner (the player or the
  Riot account it belongs to, for the scope check). Statement-level triggers read the statement's
  transition tables, so a bulk write logs in one INSERT, and an update that changes nothing a
  client holds logs nothing.

  The cursor a client keeps is (xid, id): the writing transaction's 64-bit id and the row's own.
  A pull returns only entries of transactions older than every transaction still running
  (pg_snapshot_xmin of the current snapshot): an entry can then never appear below a cursor
  already handed out, whatever order transactions commit in. That is the whole correctness
  argument, and tests/db/sync-protocol.test.ts holds it with two connections on Postgres.

  The log holds keys, not rows: a pull reads each changed row's current state, so a row written
  ten times since the last pull is sent once. Additive only: one table, one index, and triggers
  that never fail a write they observe (they read only the transition tables).
*/

const ident = (name: string): string => `"${name.replace(/"/g, '""')}"`;

/** The key as a JSON array, from a row alias. */
function keyExpr(table: ReplicatedTable, alias: string): string {
  return `jsonb_build_array(${table.key.map((c) => `${alias}.${ident(c)}`).join(", ")})`;
}

function ownerExpr(table: ReplicatedTable, alias: string): string {
  return table.audience.kind === "player" ? `${alias}.${ident(table.audience.owner.column)}` : "NULL::uuid";
}

function keyJoin(table: ReplicatedTable, a: string, b: string): string {
  return table.key.map((c) => `${a}.${ident(c)} = ${b}.${ident(c)}`).join(" AND ");
}

/** What a client holds of a row, for "did anything change": the row less the columns never sent. */
function heldExpr(table: ReplicatedTable, alias: string): string {
  const omit = table.omit ?? [];
  return omit.length ? `(to_jsonb(${alias}) - ARRAY[${omit.map((c) => `'${c}'`).join(", ")}]::text[])` : `to_jsonb(${alias})`;
}

function functionName(table: ReplicatedTable): string {
  return `sync_capture_${table.table}`;
}

function tableCapture(table: ReplicatedTable): string[] {
  const name = `'${table.table}'`;
  const fn = functionName(table);
  const t = ident(table.table);
  return [
    `CREATE OR REPLACE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO sync_log (tbl, k, op, owner) SELECT ${name}, ${keyExpr(table, "n")}, 'u', ${ownerExpr(table, "n")} FROM new_rows n;
  ELSIF TG_OP = 'UPDATE' THEN
    -- A key that is gone, or a row whose owner changed: a delete for whoever could see it before.
    INSERT INTO sync_log (tbl, k, op, owner)
      SELECT ${name}, ${keyExpr(table, "o")}, 'd', ${ownerExpr(table, "o")} FROM old_rows o
      WHERE NOT EXISTS (SELECT 1 FROM new_rows n WHERE ${keyJoin(table, "n", "o")} AND ${ownerExpr(table, "n")} IS NOT DISTINCT FROM ${ownerExpr(table, "o")});
    INSERT INTO sync_log (tbl, k, op, owner)
      SELECT ${name}, ${keyExpr(table, "n")}, 'u', ${ownerExpr(table, "n")} FROM new_rows n
      LEFT JOIN old_rows o ON ${keyJoin(table, "n", "o")}
      WHERE o.${ident(table.key[0]!)} IS NULL OR ${heldExpr(table, "n")} IS DISTINCT FROM ${heldExpr(table, "o")};
  ELSE
    INSERT INTO sync_log (tbl, k, op, owner) SELECT ${name}, ${keyExpr(table, "o")}, 'd', ${ownerExpr(table, "o")} FROM old_rows o;
  END IF;
  RETURN NULL;
END
$$`,
    `DROP TRIGGER IF EXISTS sync_capture_insert ON ${t}`,
    `DROP TRIGGER IF EXISTS sync_capture_update ON ${t}`,
    `DROP TRIGGER IF EXISTS sync_capture_delete ON ${t}`,
    `CREATE TRIGGER sync_capture_insert AFTER INSERT ON ${t} REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION ${fn}()`,
    `CREATE TRIGGER sync_capture_update AFTER UPDATE ON ${t} REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION ${fn}()`,
    `CREATE TRIGGER sync_capture_delete AFTER DELETE ON ${t} REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION ${fn}()`,
  ];
}

/**
 * The statements that create the log and its triggers, one command each, idempotent. Run by the
 * tests today (installCapture); the sync implementation turns them into a migration with the
 * grants block of docs/DATABASE_PERMISSIONS.md.
 */
export function captureStatements(tables: readonly ReplicatedTable[] = REPLICATED): string[] {
  return [
    `CREATE TABLE IF NOT EXISTS sync_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  tbl text NOT NULL,
  k jsonb NOT NULL,
  op "char" NOT NULL CHECK (op IN ('u', 'd')),
  owner uuid,
  at timestamptz NOT NULL DEFAULT now()
)`,
    `CREATE INDEX IF NOT EXISTS sync_log_cursor_idx ON sync_log (xid, id)`,
    `ALTER TABLE sync_log ENABLE ROW LEVEL SECURITY`,
    ...tables.flatMap(tableCapture),
  ];
}

/** Creates the log and its triggers on a database, in one transaction. */
export async function installCapture(db: Db, tables: readonly ReplicatedTable[] = REPLICATED): Promise<void> {
  await db.transaction(async (tx) => {
    for (const statement of captureStatements(tables)) await tx.execute(sql.raw(statement));
  });
}
