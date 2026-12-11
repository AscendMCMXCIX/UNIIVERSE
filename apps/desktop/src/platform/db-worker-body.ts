/*
  The database worker's body, shared by its two entries: the release build's (db.worker.ts), which
  applies this build's migrations alone, and the test flavor's (src/testing/db.worker.ts), which also
  applies the test migrations a test asks for. The desktop's database runs here, off the interface
  thread: PGlite stored in the app's private file system (OPFS) through a pool of synchronous access
  handles, so the data stays on disk and survives restarts. The window talks to it through
  PGliteWorker (local-db.ts).

  The window says what to do (LocalDbMeta.mode):
    - open: the sealed copy, checked and migrated before any window reads it (db-prepare.ts);
    - create: a new copy (the window has made sure there is none), from an image when it gives one,
      else empty, at this build's schema (PGlite runs initdb);
    - control: a database in memory, made at this build's schema and checked: it proves this build
      can make a copy, before the window deletes one.
  It tells the window how the start goes (db-messages.ts): the stage at once, then ready or failed;
  after ready, damage, a full disk or a crash met while the app runs.

  Every failure is posted, then rethrown, as PGlite's worker expects of its init.
*/
import { PGlite } from "@electric-sql/pglite";
import { OpfsAhpFS } from "@electric-sql/pglite/opfs-ahp";
import { worker } from "@electric-sql/pglite/worker";
import { EMBEDDED_MIGRATIONS, type EmbeddedMigration } from "../../../../src/server/db/migrations.generated";
import { StageError } from "./db-check";
import { dbFailure, dbReady, dbStage, reportOnce, type DbMode, type DbRuntime } from "./db-messages";
import { prepareLocalDatabase } from "./db-prepare";
import { watchHandles, type HandlePrototypes } from "./handle-watch";
import { retryHeldAccessHandles } from "./opfs-handles";
import { WatchedPGlite } from "./watched-pglite";

/** The test migrations a test build asks for: the first `upto` of this build's, then the named fixtures. */
export interface MigrationRequest {
  upto?: number;
  extra?: string[];
}

/** What the window asks the worker for (local-db.ts passes it as PGliteWorker's meta). */
export interface LocalDbMeta {
  mode: DbMode;
  /** The copy's directory in the OPFS root (open and create). */
  name: string;
  /** The image a new copy starts from: test builds only (create). */
  seed?: Blob;
  /** Test builds only: the test entry turns it into the list of migrations; the release entry ignores it. */
  migrations?: MigrationRequest;
}

/** Turns a test build's request into the list of migrations (src/testing/test-migrations.ts). */
export type MigrationList = (request: MigrationRequest, embedded: readonly EmbeddedMigration[]) => readonly EmbeddedMigration[];

/** The copy's database: PGlite with the runtime watch. */
export interface CopyDatabase extends PGlite {
  armRuntimeWatch(report: (message: DbRuntime) => void): void;
}

export interface DbWorkerDeps {
  /** The worker's postMessage. */
  post(message: unknown): void;
  /** FileSystemDirectoryHandle's, FileSystemFileHandle's and FileSystemSyncAccessHandle's prototypes, which the handle watch wraps. */
  prototypes: HandlePrototypes;
  /** The copy's database over the private file system (open and create). */
  copy(meta: LocalDbMeta): CopyDatabase;
  /** A database in memory (control). */
  memory(): PGlite;
  prepare: typeof prepareLocalDatabase;
  /** The test entry's; without it, meta.migrations is ignored. */
  migrations?: MigrationList;
}

/*
  A Postgres data directory holds about 1,300 files once the schema is in place (tables, indexes,
  their free-space and visibility maps, the catalogue): the pool starts well above that so a fresh
  database, or one restored from an image, never runs short, and keeps a margin for new files.
*/
const AHP_POOL = { initialPoolSize: 3000, maintainedPoolSize: 600 };

/** The OPFS prototypes, where this scope has them (a dedicated worker does; Node does not). */
function opfsPrototypes(): HandlePrototypes {
  const scope = globalThis as { FileSystemDirectoryHandle?: { prototype: object }; FileSystemFileHandle?: { prototype: object }; FileSystemSyncAccessHandle?: { prototype: object } };
  return { directory: scope.FileSystemDirectoryHandle?.prototype, file: scope.FileSystemFileHandle?.prototype, access: scope.FileSystemSyncAccessHandle?.prototype };
}

/** The worker's dependencies: the real ones. */
export function workerDeps(migrations?: MigrationList): DbWorkerDeps {
  return {
    post: (message) => postMessage(message),
    prototypes: opfsPrototypes(),
    copy: (meta) => new WatchedPGlite({ fs: new OpfsAhpFS(meta.name, AHP_POOL), ...(meta.mode === "create" && meta.seed ? { loadDataDir: meta.seed } : {}) }),
    memory: () => new PGlite(),
    prepare: prepareLocalDatabase,
    ...(migrations ? { migrations } : {}),
  };
}

/**
 * Starts the worker: called once by each entry, as its module loads. A test entry passes how to turn
 * meta.migrations into a list; the release entry passes nothing.
 */
export function startDbWorker(deps: DbWorkerDeps = workerDeps(), run: typeof worker = worker): void {
  // After a reload, the old page's worker may still hold the database's files for a moment: each is
  // asked for again until it is free, rather than skipped by PGlite's file system (opfs-handles.ts).
  retryHeldAccessHandles(deps.prototypes.file);
  void run({ init: (options) => startDatabase(options.meta as LocalDbMeta, deps) });
}

/** The start's stage for a mode, as db-failed reports it before a check has said more. */
const startStage = (mode: DbMode) => (mode === "open" ? "open" : mode === "create" ? "create" : "control");

/** One start, for the window's meta: the database once ready, or the failure posted and thrown. */
export async function startDatabase(meta: LocalDbMeta, deps: DbWorkerDeps): Promise<PGlite> {
  // Posted at once, before anything can fail or take long.
  deps.post(dbStage(meta.mode === "open" ? "opening" : "creating"));
  const stage = startStage(meta.mode);
  try {
    const migrations = deps.migrations && meta.migrations ? deps.migrations(meta.migrations, EMBEDDED_MIGRATIONS) : EMBEDDED_MIGRATIONS;
    if (meta.mode === "control") return await control(migrations, deps);
    return await copy(meta, migrations, deps);
  } catch (error) {
    deps.post(dbFailure(meta.mode === "control" ? new StageError("control", error) : error, stage));
    throw error;
  }
}

async function copy(meta: LocalDbMeta, migrations: readonly EmbeddedMigration[], deps: DbWorkerDeps): Promise<PGlite> {
  const stage = meta.mode === "open" ? "open" : "create";
  const file = deps.prototypes.file as { createSyncAccessHandle?: unknown } | undefined;
  if (typeof file?.createSyncAccessHandle !== "function") {
    throw new StageError("features", new DOMException("This web view cannot keep the local copy on disk (no synchronous access handles)", "NotSupportedError"));
  }
  const report = reportOnce((message) => deps.post(message));
  const watch = watchHandles(deps.prototypes, report);
  try {
    const pg = deps.copy(meta);
    const started = (async () => {
      try {
        await pg.waitReady;
      } catch (error) {
        throw new StageError(stage, error);
      }
      return deps.prepare(pg, { sealed: meta.mode === "open", migrations, onStage: (next) => deps.post(dbStage(next)) });
    })();
    // A file that cannot be opened ends the start at once, rather than leaving it waiting for ever.
    const handleFailure = watch.failed.catch((error: unknown) => {
      throw new StageError(stage, error);
    });
    const prepared = await Promise.race([started, handleFailure]);
    // A file refused before this point still ends the start, even one the preparation got past.
    try {
      watch.arm();
    } catch (error) {
      throw new StageError(stage, error);
    }
    deps.post(dbReady(meta.mode, prepared));
    pg.armRuntimeWatch(report);
    return pg;
  } catch (error) {
    // A write the disk refused before, whatever PGlite and PostgreSQL made of it: the start failed for
    // the full disk, at the stage it ended in (handle-watch.ts).
    const refused = watch.refusedWrite();
    if (refused === undefined) throw error;
    throw new StageError(error instanceof StageError ? error.stage : stage, refused);
  }
}

async function control(migrations: readonly EmbeddedMigration[], deps: DbWorkerDeps): Promise<PGlite> {
  const pg = deps.memory();
  await pg.waitReady;
  const prepared = await deps.prepare(pg, { sealed: false, migrations });
  deps.post(dbReady("control", prepared));
  return pg;
}
