/*
  Readies an opened copy before anything reads it, in four steps, each failure a StageError naming
  its step (db-check.ts):
    1. precheck: whether the copy's migration ledger can be trusted, and how many migrations will run;
    2. its schema brought up to this version's with the web app's own migrations
       (src/server/db/migrator.ts), all of them in one transaction, so a failed or interrupted upgrade
       leaves the copy exactly as it was;
    3. postcheck: every table there, and the first page of each readable;
    4. its session made read-only.

  Read-only, because the copy never computes shared data (docs/2.0/SYNC.md §1) and the pages only
  read it: a write that a read path still attempts fails ("cannot execute INSERT in a read-only
  transaction") instead of changing the copy. Every writer asks to write (BEGIN READ WRITE): storing
  what the server sent (src/sync/apply.ts: a pull, a snapshot page, the scope and retention;
  src/sync/client.ts: emptying the copy; later the on-demand rows of docs/2.0/SYNC.md §10). A safety
  net, not a security boundary: code in the app could ask to write too, and the server stays the
  authority.

  The copy holds nothing the server does not have, so deleting it never loses work. The member's
  unsent changes (the outbox, phase 12) are never kept in a local database, this one or another:
  they go in IndexedDB, in a database of their own ("uniiverse-outbox", every write with strict
  durability), where a damaged copy, and the copy's own SQL, cannot take them with it.

  It runs where the session is created: in the database worker (db-worker-body.ts) whenever it starts
  a database, so every window of the app works on a session already checked, migrated and
  read-only; and on the interface thread for the test flavor's in-memory copy (?store=memory,
  src/testing/start-inputs.ts).
*/
import type { PGliteInterface } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { runMigrations } from "../../../../src/server/db/migrator";
import { EMBEDDED_MIGRATIONS, type EmbeddedMigration } from "../../../../src/server/db/migrations.generated";
import type { Db } from "../../../../src/server/db/types";
import { postcheck, precheck, StageError } from "./db-check";

export interface PrepareOptions {
  /**
   * The window sealed this copy once it was made and checked (copy-files.ts): opening an existing
   * copy. A sealed copy must have its ledger. False for a database being made, and for the control
   * check's.
   */
  sealed?: boolean;
  /** The migrations to apply: this build's (the default), or a test build's list. */
  migrations?: readonly EmbeddedMigration[];
  /** Told "updating" before a sealed copy's pending migrations run, and only then. */
  onStage?: (stage: "updating") => void;
}

export interface Prepared {
  /** The migrations applied now, in order: none on an ordinary opening. */
  applied: string[];
  /** How long the two checks took (ms), the migrations left out. */
  checkMs: number;
}

export async function prepareLocalDatabase(client: PGliteInterface, { sealed = false, migrations = EMBEDDED_MIGRATIONS, onStage }: PrepareOptions = {}): Promise<Prepared> {
  let started = performance.now();
  const { pending } = await precheck(client, { sealed, migrations });
  let checkMs = performance.now() - started;
  if (sealed && pending > 0) onStage?.("updating");

  let running: string | undefined;
  let applied: string[];
  try {
    ({ applied } = await runMigrations(drizzle(client as never) as unknown as Db, { useAdvisoryLock: false, onMigration: (tag) => (running = tag) }, migrations));
  } catch (error) {
    throw new StageError("migrate", error, undefined, running);
  }

  started = performance.now();
  await postcheck(client);
  checkMs += performance.now() - started;

  try {
    await client.exec("SET default_transaction_read_only = on");
  } catch (error) {
    throw new StageError("postcheck", error);
  }
  return { applied, checkMs: Math.round(checkMs * 10) / 10 };
}
