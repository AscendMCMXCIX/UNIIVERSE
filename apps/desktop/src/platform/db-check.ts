/*
  The local copy's check on every opening: before the copy is migrated, whether its migration
  ledger can be trusted (precheck); after, whether its tables are all there and readable
  (postcheck). db-prepare.ts runs both around the migrations. Each takes a PGliteInterface, so the
  database worker runs them on the copy and Node's tests (tests/db/desktop-local-copy.test.ts) run
  them on PGlite over real files.

  Every failure is a StageError naming the step it happened in, and a verdict where the check itself
  decided: the copy is damaged (rebuild it from the server's data) or incompatible (another version
  of UNIIVERSE made it). The window decides what to do with either (copy-lifecycle.ts).

  What the check misses, recorded so a later fix shows: damage past a table's or an index's first
  page (the runtime watch, watched-pglite.ts, reports reads of it), and a table file cut short or
  replaced by an older valid one, which reads as fewer rows with no error (the test asserts it).
*/
import type { PGliteInterface } from "@electric-sql/pglite";
import { ledgerState, type LedgerRow } from "../../../../src/server/db/migrator";
import type { EmbeddedMigration } from "../../../../src/server/db/migrations.generated";
import { CACHED, NOT_REPLICATED, REPLICATED } from "../../../../src/sync/catalogue";

/** Where an opening failed: before PGlite starts (features), as it starts (open, create), or around the migrations. */
export type CopyStage = "features" | "open" | "create" | "precheck" | "migrate" | "postcheck" | "control";

export type VerdictReason = "no-ledger" | "newer-version" | "changed-migration" | "missing-table";

/** What the check decided about the copy itself, as opposed to an error it met. */
export interface Verdict {
  kind: "damaged" | "incompatible";
  reason: VerdictReason;
}

/**
 * A failure of the opening, with the stage it happened in, the check's verdict when the check
 * decided, and the migration that was running when a migration failed. Its message is the innermost
 * cause's: the database's own reason (Drizzle wraps it as "Failed query: …"), or the verdict's.
 */
export class StageError extends Error {
  readonly stage: CopyStage;
  readonly verdict?: Verdict;
  readonly tag?: string;

  constructor(stage: CopyStage, cause: unknown, verdict?: Verdict, tag?: string) {
    super(innermostMessage(cause), { cause });
    this.name = "StageError";
    this.stage = stage;
    if (verdict) this.verdict = verdict;
    if (tag !== undefined) this.tag = tag;
  }
}

function innermostMessage(error: unknown): string {
  let current = error;
  while (current instanceof Error && current.cause instanceof Error) current = current.cause;
  return current instanceof Error ? current.message : String(current);
}

/** A list in a message, cut short: tags and table names only, never data. */
const listed = (names: readonly string[]) => names.slice(0, 5).join(", ") + (names.length > 5 ? `, and ${names.length - 5} more` : "");

export interface PrecheckOptions {
  /** The window sealed this copy once it was made and checked (copy-files.ts): it must have a ledger. */
  sealed: boolean;
  /** The migrations this build applies: the ledger is compared with them. */
  migrations: readonly EmbeddedMigration[];
}

/**
 * Before migrating: whether the ledger (uniiverse_migrations) can be trusted, and how many
 * migrations will run.
 *  - A sealed copy with no ledger is damaged ("no-ledger"). This is how a silently reset cluster
 *    looks: PGlite's file system replaces an unreadable state file with an empty one, and a lost
 *    PG_VERSION does the same, after which PGlite makes a new, empty cluster. It must be caught
 *    here: migrating would turn the empty cluster into a copy that looks complete. An unsealed
 *    database (one being made, or the control check's) has no ledger yet, and every migration is
 *    pending.
 *  - Ledger tags this build does not have: a newer build made the copy (a rollback release, an
 *    older version reinstalled): incompatible ("newer-version").
 *  - A tag whose hash differs: an applied migration was edited since: incompatible
 *    ("changed-migration").
 * The ledger is compared whenever it exists, sealed or not, so a copy made from an image of
 * another build is refused before it is sealed, rather than at its next opening.
 */
export async function precheck(client: PGliteInterface, { sealed, migrations }: PrecheckOptions): Promise<{ pending: number }> {
  try {
    // Never a SELECT that can fail on a missing table: the ledger is read only once it is found.
    const { rows } = await client.query<{ present: boolean }>("SELECT to_regclass('public.uniiverse_migrations') IS NOT NULL AS present");
    if (rows[0]?.present !== true) {
      if (sealed) throw new StageError("precheck", new Error("the local copy has lost its migration ledger"), { kind: "damaged", reason: "no-ledger" });
      return { pending: migrations.length };
    }
    const ledger = await client.query<LedgerRow>("SELECT tag, hash FROM public.uniiverse_migrations");
    const state = ledgerState(ledger.rows, migrations);
    if (state.unknown.length) {
      throw new StageError("precheck", new Error(`the local copy was made by a newer version of UNIIVERSE (migrations ${listed(state.unknown)})`), { kind: "incompatible", reason: "newer-version" });
    }
    if (state.changed.length) {
      throw new StageError("precheck", new Error(`migrations applied to the local copy have changed since (${listed(state.changed)})`), { kind: "incompatible", reason: "changed-migration" });
    }
    return { pending: state.pending.length };
  } catch (error) {
    throw error instanceof StageError ? error : new StageError("precheck", error);
  }
}

/**
 * Every table the catalogue lists (src/sync/catalogue.ts, held equal to a fresh schema by
 * tests/db/sync-catalogue.test.ts): what must exist once the migrations have run. Extra tables (one
 * a later migration drops, a test's) are not looked at.
 */
const CATALOGUED: readonly string[] = [...REPLICATED.map((table) => table.table), ...CACHED.map((table) => table.table), ...Object.keys(NOT_REPLICATED)];

const MISSING_TABLES = "SELECT n FROM unnest($1::text[]) AS n WHERE to_regclass(format('public.%I', n)) IS NULL";

/*
  The first page of every table and populated materialized view in public, and of each one's toast
  table, and every sequence's value: one statement. With checksums on (PGlite's are), a garbled page
  raises XX001 and a missing file 58P01; planning each SELECT reads every btree index's first page,
  so a missing index file fails too. Sizes are not compared: they miss garbage and missing files.
*/
const FIRST_PAGES = `DO $first_pages$
DECLARE
  rel record;
BEGIN
  FOR rel IN
    SELECT n.nspname AS schema_name, c.relname AS rel_name
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND (c.relkind = 'r' OR (c.relkind = 'm' AND c.relispopulated))
    UNION ALL
    SELECT tn.nspname, t.relname
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_catalog.pg_class t ON t.oid = c.reltoastrelid
    JOIN pg_catalog.pg_namespace tn ON tn.oid = t.relnamespace
    WHERE n.nspname = 'public' AND (c.relkind = 'r' OR (c.relkind = 'm' AND c.relispopulated))
  LOOP
    EXECUTE format('SELECT 1 FROM %I.%I LIMIT 1', rel.schema_name, rel.rel_name);
  END LOOP;
  FOR rel IN
    SELECT n.nspname AS schema_name, c.relname AS rel_name
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'S'
  LOOP
    EXECUTE format('SELECT last_value FROM %I.%I', rel.schema_name, rel.rel_name);
  END LOOP;
END
$first_pages$`;

/**
 * After migrating: every catalogued table exists (else damaged, "missing-table"), and the first page
 * of every table, toast table and sequence can be read (else the database's own error: XX001,
 * XX002, 58P01, 58030). A failure is the postcheck's.
 */
export async function postcheck(client: PGliteInterface): Promise<void> {
  try {
    const missing = await client.query<{ n: string }>(MISSING_TABLES, [CATALOGUED]);
    if (missing.rows.length) {
      throw new StageError("postcheck", new Error(`the local copy is missing tables (${listed(missing.rows.map((row) => row.n))})`), { kind: "damaged", reason: "missing-table" });
    }
    await client.exec(FIRST_PAGES);
  } catch (error) {
    throw error instanceof StageError ? error : new StageError("postcheck", error);
  }
}
