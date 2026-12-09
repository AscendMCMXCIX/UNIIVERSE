/*
  Opens the desktop's local database: PGlite in its worker (src/platform/db.worker.ts), stored in the
  app's private file system. The interface thread holds only this client.
*/
import { PGliteWorker } from "@electric-sql/pglite/worker";
import { connectLocalDatabase } from "./db-connect";
import type { LocalDbMeta } from "./db.worker";

/**
 * The local copy the release build opens (src/platform/start-inputs.ts): its folder in the app's
 * private file system. The local copy's lifecycle (ADR 0017) adds its seal, "uniiverse-copy.json",
 * written beside it once the copy is complete.
 */
export const LOCAL_DATABASE_NAME = "uniiverse-copy";

export async function localDatabaseExists(name: string): Promise<boolean> {
  const root = await navigator.storage.getDirectory();
  try {
    const dir = await root.getDirectoryHandle(name);
    for await (const _ of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) return true;
    return false;
  } catch {
    return false;
  }
}

/** The account's database, once it is ready to answer; a failure to open or prepare it throws (db-connect.ts). */
export async function openLocalDatabase(meta: LocalDbMeta): Promise<PGliteWorker> {
  const worker = new Worker(new URL("./db.worker.ts", import.meta.url), { type: "module", name: "uniiverse-db" });
  return connectLocalDatabase(worker, () => PGliteWorker.create(worker, { meta }));
}

/** Removes an account's local database (sign-out with "remove this computer's copy", or a reset). */
export async function deleteLocalDatabase(name: string): Promise<void> {
  const root = await navigator.storage.getDirectory();
  await root.removeEntry(name, { recursive: true }).catch(() => {});
}
