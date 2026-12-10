/*
  The desktop's database runs here, in a dedicated worker: PGlite (Postgres compiled to WebAssembly)
  stored in the app's private file system (OPFS) through a pool of synchronous access handles, so
  the data stays on disk rather than in memory and survives restarts. Queries run off the interface
  thread; the app talks to this worker through PGliteWorker (src/platform/local-db.ts). Each database
  it starts is migrated and turned read-only first (db-prepare.ts).
*/
import { PGlite } from "@electric-sql/pglite";
import { OpfsAhpFS } from "@electric-sql/pglite/opfs-ahp";
import { Memfs2OpfsFS } from "@electric-sql/pglite/memfs2opfs";
import { worker } from "@electric-sql/pglite/worker";
import { dbFailure } from "./db-messages";
import { prepareLocalDatabase } from "./db-prepare";
import { retryHeldAccessHandles } from "./opfs-handles";

// After a reload, the old page's worker may still hold the database's files for a moment: each is
// asked for again until it is free, rather than skipped by PGlite's file system (opfs-handles.ts).
retryHeldAccessHandles((globalThis as { FileSystemFileHandle?: { prototype: object } }).FileSystemFileHandle?.prototype);

export interface LocalDbMeta {
  /** OPFS directory name: one per signed-in account, so accounts on one computer never share data. */
  name: string;
  /** A database image to start from when the directory is empty (prototype: the demo database). */
  seed?: Blob;
  /** "ahp": files stay on disk behind a pool of access handles; "mirror": in memory, mirrored to disk. */
  backend?: "ahp" | "mirror";
}

/*
  A Postgres data directory holds about 1,300 files once the schema is in place (tables, indexes,
  their free-space and visibility maps, the catalogue): the pool starts well above that so a fresh
  database, or one restored from an image, never runs short, and keeps a margin for new files.
*/
const AHP_POOL = { initialPoolSize: 3000, maintainedPoolSize: 600 };

async function hasDatabase(name: string): Promise<boolean> {
  const root = await navigator.storage.getDirectory();
  try {
    const dir = await root.getDirectoryHandle(name);
    for await (const _ of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) return true;
    return false;
  } catch {
    return false;
  }
}

worker({
  async init(options) {
    try {
      const meta = options.meta as LocalDbMeta;
      const existing = await hasDatabase(meta.name);
      const started = performance.now();
      const fs = meta.backend === "mirror" ? new Memfs2OpfsFS(meta.name) : new OpfsAhpFS(meta.name, AHP_POOL);
      const pg = new PGlite({ fs, ...(existing || !meta.seed ? {} : { loadDataDir: meta.seed }) });
      await pg.waitReady;
      // Migrated and read-only before any window reads it (db-prepare.ts).
      await prepareLocalDatabase(pg);
      console.info(`[db.worker] ${existing ? "opened" : meta.seed ? "created from image" : "created empty"} in ${Math.round(performance.now() - started)} ms`);
      return pg;
    } catch (error) {
      // PGlite's worker tells no window that its start failed: each would wait for the database
      // for ever (0.6). This window hears it here, closes the worker and says so (local-db.ts).
      postMessage(dbFailure(error));
      throw error;
    }
  },
});
