/*
  Opens the desktop's local database: PGlite in a worker of its own (db-worker-body.ts), stored in the
  app's private file system. The interface thread holds only this client. Each flavor's start inputs
  give the worker to start: the release build's (src/platform/db.worker.ts) or the test flavor's
  (src/testing/db.worker.ts), so the release build never holds the test migrations.
*/
import { PGliteWorker } from "@electric-sql/pglite/worker";
import { connectLocalDatabase } from "./db-connect";
import type { LocalDbMeta } from "./db-worker-body";

/**
 * PGlite's worker elects one leader among the workers that share an id, and by default the id is
 * the worker's address and folder: every window's worker would be a candidate to serve every other
 * window's database. Each opening gets an id of its own instead, so every worker leads only its own
 * window. A second window, or a reload that overlaps a closing worker, then meets the copy's files
 * held: it asks for them again for a while (opfs-handles.ts), then reads as busy, rather than
 * silently following another document's worker, whose later hand-over would run the start's checks
 * under a rendered app.
 */
export const ELECTION_ID_PREFIX = "uniiverse-copy:";

/** The database, once its worker reports it ready; a failure to open or prepare it throws (db-connect.ts). */
export async function openLocalDatabase(startWorker: () => Worker, meta: LocalDbMeta): Promise<PGliteWorker> {
  const worker = startWorker();
  return connectLocalDatabase(worker, () => PGliteWorker.create(worker, { id: ELECTION_ID_PREFIX + crypto.randomUUID(), meta }));
}
