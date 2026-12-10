import { sql } from "drizzle-orm";
import type { Db } from "./types";
import { EMBEDDED_MIGRATIONS, type EmbeddedMigration } from "./migrations.generated";

const LOCK_KEY = 7245017;

/**
 * Applies embedded migrations that have not been applied yet. Idempotent and safe to call from
 * every cold start.
 *
 * On Postgres the whole run happens inside ONE transaction that first takes a transaction-scoped
 * advisory lock (`pg_advisory_xact_lock`). That matters behind transaction-mode poolers such as
 * Supabase's port 6543: a session-level lock could be acquired on one pooled connection and
 * "released" on another, leaving the lock stuck forever. A transaction-scoped lock is always
 * released with the transaction, and DDL is transactional in Postgres, so a crash mid-way leaves
 * nothing half-applied.
 *
 * Without the lock (embedded PGlite: the web's demo and test databases and the desktop's copy, and
 * a caller's own transaction) the pending migrations also apply in ONE transaction, with their
 * ledger rows, so a failed or interrupted upgrade leaves the database exactly as it was.
 */
const CREATE_LEDGER = sql`CREATE TABLE IF NOT EXISTS uniiverse_migrations (
    tag text PRIMARY KEY,
    hash text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`;

/** The rows of a raw `execute`: `.rows` on PGlite, the result itself (an array) on postgres-js. */
function rowsOf<T>(result: unknown): T[] {
  return (result as { rows?: T[] }).rows ?? (Array.isArray(result) ? (result as T[]) : []);
}

/** A row of the ledger (`uniiverse_migrations`), as ledgerState compares it with a build's list. */
export interface LedgerRow {
  tag: string;
  hash: string;
}

/** How a database's ledger stands against a build's list of migrations. */
export interface LedgerState {
  /** The build's tags the ledger lacks, in journal order: what runMigrations applies. */
  pending: string[];
  /** Ledger tags the build does not have, in ledger order: a newer build applied them. */
  unknown: string[];
  /** Tags in both whose hash differs, in journal order: an applied migration was edited since. */
  changed: string[];
}

/**
 * Compares a ledger with a build's migrations, deciding by tag as runMigrations does: pending is
 * every migration whose tag the ledger lacks, wherever it sits in the journal (a held 0066 merged
 * after 0067 is pending, never skipped), in the list's own (journal) order, never sorted by tag.
 * Pure, for the desktop's opening check (phase 7, local copy step 2), which is to read the ledger
 * itself and refuse a copy with unknown tags or changed hashes before migrating it.
 */
export function ledgerState(rows: readonly LedgerRow[], migrations: readonly EmbeddedMigration[] = EMBEDDED_MIGRATIONS): LedgerState {
  const recorded = new Map(rows.map((r) => [r.tag, r.hash]));
  const known = new Set(migrations.map((m) => m.tag));
  return {
    pending: migrations.filter((m) => !recorded.has(m.tag)).map((m) => m.tag),
    unknown: rows.map((r) => r.tag).filter((tag) => !known.has(tag)),
    changed: migrations.filter((m) => recorded.has(m.tag) && recorded.get(m.tag) !== m.hash).map((m) => m.tag),
  };
}

export interface MigrateOptions {
  useAdvisoryLock: boolean;
  /**
   * Called with each migration's tag just before its statements run, in both branches, so a caller
   * can name the migration that failed (the last tag it was given). A throw fails the run.
   */
  onMigration?: (tag: string) => void;
}

/**
 * Which migrations to apply is decided by tag alone: every embedded migration whose tag the ledger
 * lacks is applied, in the embedded (journal) order, wherever it sits. So a migration that lands
 * after a later-numbered one was applied (a held 0066 merged after 0067) is still applied, never
 * skipped; drizzle's journal `when` is not read (tests/db/migrate.test.ts, "out of order").
 * `migrations` is for tests (that one; the desktop copy's, tests/db/desktop-local-copy.test.ts; and
 * the desktop test flavor's ?migrations=, apps/desktop/src/testing/test-migrations.ts); the app
 * always applies the embedded list.
 */
export async function runMigrations(db: Db, options: MigrateOptions, migrations: readonly EmbeddedMigration[] = EMBEDDED_MIGRATIONS): Promise<{ applied: string[] }> {
  const applied: string[] = [];
  const apply = async (executor: Pick<Db, "execute">) => {
    const rows = await executor.execute(sql`SELECT tag FROM uniiverse_migrations`);
    const done = new Set(rowsOf<{ tag: string }>(rows).map((r) => r.tag));
    for (const m of migrations) {
      if (done.has(m.tag)) continue;
      options.onMigration?.(m.tag);
      for (const statement of m.statements) await executor.execute(sql.raw(statement));
      await executor.execute(sql`INSERT INTO uniiverse_migrations (tag, hash) VALUES (${m.tag}, ${m.hash})`);
      applied.push(m.tag);
    }
  };

  if (options.useAdvisoryLock) {
    // Fast path for every ordinary cold start: when the ledger already lists every embedded
    // migration there is nothing to apply, so no transaction and no lock are taken (two
    // instances starting together would otherwise queue behind each other for nothing).
    try {
      const rows = await db.execute(sql`SELECT tag FROM uniiverse_migrations`);
      const done = new Set(rowsOf<{ tag: string }>(rows).map((r) => r.tag));
      if (migrations.every((m) => done.has(m.tag))) return { applied };
    } catch {
      // No ledger yet (first ever start): fall through to the locked path, which creates it.
    }
    // The lock comes first: even CREATE TABLE IF NOT EXISTS races between simultaneous cold
    // starts (a catalog unique-index error), so nothing touches the ledger before holding it.
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${LOCK_KEY})`);
      await tx.execute(CREATE_LEDGER);
      await apply(tx);
    });
  } else {
    // Embedded PGlite (single connection, no concurrency) or a caller's transaction
    // (tests/db/data-api-grants.test.ts). The ledger is read only once to_regclass finds it: a
    // SELECT that fails aborts a caller's transaction even when the error is caught.
    const [ledger] = rowsOf<{ present: boolean }>(await db.execute(sql`SELECT to_regclass('uniiverse_migrations') IS NOT NULL AS present`));
    const present = ledger?.present === true;
    const done = new Set(present ? rowsOf<{ tag: string }>(await db.execute(sql`SELECT tag FROM uniiverse_migrations`)).map((r) => r.tag) : []);
    // Nothing pending (every ordinary start): no transaction is opened. Without a ledger there is
    // always one, even for an empty list, so a run that succeeds leaves the ledger, as it always has
    // (and as the locked branch does).
    if (present && migrations.every((m) => done.has(m.tag))) return { applied };
    // Every pending migration and its ledger row in one transaction (a savepoint inside a caller's
    // transaction); apply() reads the ledger again inside it, so what is applied is decided there.
    await db.transaction(async (tx) => {
      await tx.execute(CREATE_LEDGER);
      await apply(tx);
    });
  }
  return { applied };
}
