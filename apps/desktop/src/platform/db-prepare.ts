/*
  Readies an opened copy before anything reads it: its schema brought up to this version's with the
  web app's own migrations (src/server/db/migrator.ts), then its session made read-only.

  Read-only, because the copy never computes shared data (docs/2.0/SYNC.md §1) and the pages only
  read it: a write that a read path still attempts fails ("cannot execute INSERT in a read-only
  transaction") instead of changing the copy. Every writer asks to write (BEGIN READ WRITE): storing
  what the server sent (src/sync/apply.ts: a pull, a snapshot page, the scope and retention;
  src/sync/client.ts: emptying the copy; later the on-demand rows of docs/2.0/SYNC.md §10), and
  later the outbox (§9) if it is kept in a local database. A safety net, not a security boundary: code in the app could ask to
  write too, and the server stays the authority.

  It runs where the session is created: in the database worker (db.worker.ts) whenever it starts a
  database, so every window of the app, and any later one that takes the database over, works on a
  session already migrated and read-only; and on the interface thread for the test flavor's
  in-memory copy (?store=memory, src/testing/start-inputs.ts).
*/
import type { PGliteInterface } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { runMigrations } from "../../../../src/server/db/migrator";
import type { Db } from "../../../../src/server/db/types";

export async function prepareLocalDatabase(client: PGliteInterface): Promise<void> {
  await runMigrations(drizzle(client as never) as unknown as Db, { useAdvisoryLock: false });
  await client.exec("SET default_transaction_read_only = on");
}
