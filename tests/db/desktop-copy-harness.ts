import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { expect } from "vitest";
import { CONTROL_NAME, COPY_NAME, SEAL_NAME, type CopyRoot, type Seal, type SealFileHandle } from "../../apps/desktop/src/platform/copy-files";
import { CopyStop, openCopy, type CopyDeps, type OpenedCopy, type OpenedDatabase, type StartStage } from "../../apps/desktop/src/platform/copy-lifecycle";
import { CopyOpenError, CopyStuckError, isDbFailure, isDbReady, isDbStage, WorkerLoadError, type DbStage } from "../../apps/desktop/src/platform/db-messages";
import { prepareLocalDatabase } from "../../apps/desktop/src/platform/db-prepare";
import { startDatabase, type DbWorkerDeps, type LocalDbMeta, type MigrationList, type MigrationRequest } from "../../apps/desktop/src/platform/db-worker-body";
import { parseLog, RECOVERY_KEY, recoveryLog, type LogStorage, type RecoveryLog } from "../../apps/desktop/src/platform/recovery-log";
import { WatchedPGlite } from "../../apps/desktop/src/platform/watched-pglite";

/*
  The desktop's local copy, opened the way the window opens it (copy-lifecycle.ts, openCopy), in Node,
  for tests/db/desktop-local-copy.test.ts (part 2) and tests/db/sync-protocol.test.ts:
    - the app's private file system is a stand-in root (NodeRoot): the seal and any other entries in
      memory; the copy's directory and the control check's real folders, which PGlite reads and
      writes through Node's file system as the worker does through the private file system;
    - each worker is the worker's own body (db-worker-body.ts, startDatabase) run in this process,
      its messages read as the window reads them: ready, or the failure it posted, thrown as a
      CopyOpenError once its database is closed, as the window stops a worker that failed;
    - localStorage (the recovery log) is a map, and the clock is the device's, which tests move.
*/

const notFound = (name: string) => new DOMException(`A requested file or directory could not be found (${name})`, "NotFoundError");

/** The OPFS root in Node: files and other directories in memory; the copy's directory and the control check's real folders. Every call is recorded, and any can be refused. */
export class NodeRoot implements CopyRoot {
  readonly files = new Map<string, string>();
  readonly directories = new Set<string>();
  /** Every call, in order, as "<method> <name>[ create]"; the device adds its log's writes ("setItem <key>"). */
  readonly calls: string[] = [];
  /** Refusals by call ("removeEntry uniiverse-copy"): each gives the error to throw, or null to let the call through. */
  readonly refuse = new Map<string, () => Error | null>();
  /** Entries whose removal reports success but leaves them there. */
  readonly stubborn = new Set<string>();

  constructor(
    readonly copyDir: string,
    readonly controlDir: string,
  ) {}

  /** The real folder of a directory kept as one (the copy's, the control check's); undefined for any other name. */
  folder(name: string): string | undefined {
    return name === COPY_NAME ? this.copyDir : name === CONTROL_NAME ? this.controlDir : undefined;
  }

  private call(call: string) {
    this.calls.push(call);
    const error = this.refuse.get(call)?.();
    if (error) throw error;
  }

  /** The root's entries by name, as a listing of the private file system would give them. */
  entries(): string[] {
    return [...[COPY_NAME, CONTROL_NAME].filter((name) => existsSync(this.folder(name) as string)), ...this.files.keys(), ...this.directories].sort();
  }

  /** The seal on disk, parsed; null when there is none. */
  seal(): Seal | null {
    const text = this.files.get(SEAL_NAME);
    return text === undefined ? null : (JSON.parse(text) as Seal);
  }

  /** The removals asked for, in order. */
  removals(): string[] {
    return this.calls.filter((call) => call.startsWith("removeEntry "));
  }

  async getDirectoryHandle(name: string) {
    this.call(`getDirectoryHandle ${name}`);
    const real = this.folder(name);
    if (real === undefined ? this.directories.has(name) : existsSync(real)) return {};
    throw notFound(name);
  }

  async getFileHandle(name: string, options?: { create?: boolean }): Promise<SealFileHandle> {
    this.call(`getFileHandle ${name}${options?.create ? " create" : ""}`);
    if (!this.files.has(name)) {
      if (!options?.create) throw notFound(name);
      this.files.set(name, "");
    }
    return {
      getFile: async () => ({ text: async () => this.files.get(name) ?? "" }),
      // As Chromium's: written to a swap file, which replaces the file whole on close.
      createWritable: async () => {
        let written = "";
        return {
          write: async (data: string) => void (written += data),
          close: async () => void this.files.set(name, written),
          abort: async () => {},
        };
      },
    };
  }

  async removeEntry(name: string, options?: { recursive?: boolean }) {
    this.call(`removeEntry ${name}`);
    if (this.stubborn.has(name)) return;
    const real = this.folder(name);
    if (real !== undefined) {
      if (!existsSync(real)) throw notFound(name);
      if (!options?.recursive) throw new DOMException("The directory is not empty", "InvalidModificationError");
      await rm(real, { recursive: true, force: true });
      return;
    }
    if (this.files.delete(name) || this.directories.delete(name)) return;
    throw notFound(name);
  }
}

/** localStorage, in memory; each write is also told to `onWrite`. */
export function memoryStorage(onWrite: (key: string) => void = () => {}): LogStorage & { items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      onWrite(key);
      items.set(key, value);
    },
  };
}

/**
 * One worker's start in this process, as the window sees it: the database once ready, with its
 * report; or, once its databases are closed, the failure the worker posted as a CopyOpenError.
 * Each database the worker starts on the private file system (the copy, or the control check's,
 * made then opened again) is PGlite in the folder its meta names. `fault` is thrown inside the worker
 * as it starts its first database, where PGlite or the private file system would throw it; after
 * that, `startFault` is asked for each start.
 */
async function runWorker(root: NodeRoot, meta: LocalDbMeta, migrations: MigrationList | undefined, onStage: (stage: DbStage) => void, fault?: unknown, startFault?: (meta: LocalDbMeta) => unknown): Promise<OpenedDatabase<PGlite>> {
  const posted: unknown[] = [];
  const started: PGlite[] = [];
  let queued = fault;
  const deps: DbWorkerDeps = {
    post: (message) => {
      posted.push(message);
      if (isDbStage(message)) onStage(message.stage);
    },
    // For the worker's features check and its handle watch: PGlite's Node file system never calls them.
    prototypes: { directory: { getFileHandle: async () => ({}) }, file: { createSyncAccessHandle: async () => ({}) } },
    copy: (copyMeta) => {
      const thrown = queued ?? startFault?.(copyMeta);
      queued = undefined;
      if (thrown !== undefined) throw thrown;
      const dir = root.folder(copyMeta.name);
      if (dir === undefined) throw new Error(`the worker was asked for a directory the root does not keep as a folder (${copyMeta.name})`);
      const pg = new WatchedPGlite(dir, copyMeta.mode === "create" && copyMeta.seed ? { loadDataDir: copyMeta.seed } : {});
      started.push(pg);
      return pg as WatchedPGlite;
    },
    // The memory mode (8s): PGlite in memory, from the image when one is given. The worker takes the
    // private file system away first; Node has none, so the root records that it was asked to.
    memory: (memoryMeta) => {
      const thrown = queued ?? startFault?.(memoryMeta);
      queued = undefined;
      if (thrown !== undefined) throw thrown;
      const pg = new PGlite(memoryMeta.seed ? { loadDataDir: memoryMeta.seed } : {});
      started.push(pg);
      return pg;
    },
    hideDisk: () => void root.calls.push("hideDisk"),
    prepare: prepareLocalDatabase,
    ...(migrations ? { migrations } : {}),
  };
  try {
    const client = await startDatabase(meta, deps);
    const report = posted.find(isDbReady);
    if (!report) throw new Error("the worker reported no ready message");
    return { client, report };
  } catch (error) {
    for (const pg of started) if (!pg.closed) await pg.close().catch(() => {});
    const failure = posted.find(isDbFailure);
    throw failure ? new CopyOpenError(failure) : error;
  }
}

/** The account the record names on every device here (8s: openCopy seals a copy for it, and opens only a copy sealed for it). A synthetic id. */
export const DEVICE_ACCOUNT = "00000000-0000-4000-8000-00000000c0de";

/** What a start runs as. */
export interface StartOptions {
  /** A test build, whose new copies start from this image; without one, a release build. */
  image?: Blob;
  /** The test flavor's worker, which turns `migrations` into its list (src/testing/test-migrations.ts). */
  testList?: MigrationList;
  /** The test migrations asked for (?migrations=), for the copy and the control check alike. */
  migrations?: MigrationRequest;
  /** Any other of openCopy's dependencies, for this start: the copy is always on disk here. */
  deps?: Partial<Omit<CopyDeps<PGlite>, "store">>;
}

/** The temporary folders of every device, removed by removeFolders(). */
const folders: string[] = [];

/**
 * A device: its private file system's root, its localStorage and its clock, kept from one start to
 * the next, and what the last start did.
 */
export class Device {
  readonly storage = memoryStorage((key) => this.root.calls.push(`setItem ${key}`));
  /** The device's clock (ms since the epoch). */
  now = Date.parse("2026-12-10T12:00:00Z");
  readonly log = recoveryLog(this.storage, () => this.now);
  /** The last start's workers, by mode, in order. */
  workers: Array<LocalDbMeta["mode"]> = [];
  /** The last start's waits (ms). */
  waited: number[] = [];
  /** The stages the last start told the window: its workers' and its own ("replacing"). */
  stages: StartStage[] = [];
  /** The last start's databases, in the order its workers reported them ready: each closed by the start, or handed to the app as the copy. */
  databases: PGlite[] = [];
  /**
   * What the next workers meet, in order, one each, the control check's included (it starts PGlite
   * on the private file system as the others do): an error PGlite or the private file system throws
   * as the worker starts its first database, or, for the window's own (CopyStuckError,
   * WorkerLoadError), thrown in place of the worker. `undefined` lets a worker through.
   */
  readonly faults: unknown[] = [];
  /**
   * What every start of PGlite on this device's private file system meets, by its meta, once the
   * worker's queued fault is spent: a build or a web view that fails the same way each time (one
   * that cannot open a database again, say). Undefined, or returning undefined, lets it start.
   */
  startFault?: (meta: LocalDbMeta) => unknown;
  /** Every database this device's starts opened, for quit() to close the ones still open. */
  private readonly clients: PGlite[] = [];

  constructor(readonly root: NodeRoot) {}

  /** The log as stored. */
  stored(): RecoveryLog {
    return parseLog(this.storage.items.get(RECOVERY_KEY) ?? null, this.now);
  }

  deps({ image, testList, migrations, deps = {} }: StartOptions = {}): CopyDeps<PGlite> & { store: "opfs" } {
    // The window gives its worker the copy's directory, never the store (copy-window.ts).
    const meta = (copyMeta: object) => {
      const { store: _store, ...rest } = copyMeta as { store?: unknown };
      return { name: COPY_NAME, ...rest };
    };
    return {
      store: "opfs",
      supported: true,
      root: async () => this.root,
      open: async (copyMeta, onStage) => {
        this.workers.push(copyMeta.mode);
        const fault = this.faults.shift();
        if (fault instanceof CopyStuckError || fault instanceof WorkerLoadError) throw fault;
        const opened = await runWorker(this.root, meta(copyMeta) as LocalDbMeta, testList, onStage, fault, this.startFault);
        this.clients.push(opened.client);
        this.databases.push(opened.client);
        return opened;
      },
      control: async (controlMeta) => {
        this.workers.push("control");
        const fault = this.faults.shift();
        if (fault instanceof CopyStuckError || fault instanceof WorkerLoadError) throw fault;
        // The window gives the control check its own directory, never the copy's (copy-window.ts).
        const { client } = await runWorker(this.root, { mode: "control", name: CONTROL_NAME, ...controlMeta }, testList, () => {}, fault, this.startFault);
        await client.close();
      },
      log: this.log,
      now: () => this.now,
      sleep: async (ms) => void this.waited.push(ms),
      estimate: async () => ({ quota: 8 * 1024 ** 3, usage: 1024 ** 3 }),
      release: image === undefined,
      ...(image ? { image: async () => image } : {}),
      ...(migrations ? { migrations } : {}),
      newCopyId: () => randomUUID(),
      app: "2.0.0-test",
      account: DEVICE_ACCOUNT,
      onStage: (stage) => void this.stages.push(stage),
      ...deps,
    };
  }

  /** A start: openCopy on this device, its record kept until the next. */
  async start(options?: StartOptions): Promise<OpenedCopy<PGlite>> {
    this.workers = [];
    this.waited = [];
    this.stages = [];
    this.databases = [];
    this.root.calls.length = 0;
    return openCopy(this.deps(options));
  }

  /**
   * A Memory start's worker (8s; K17): the copy in memory, asked for as copy-window.ts asks for it,
   * under the copy's name and with no seal, never through openCopy.
   */
  async memory({ image, testList, migrations }: StartOptions = {}): Promise<OpenedDatabase<PGlite>> {
    this.workers = ["memory"];
    this.stages = [];
    this.root.calls.length = 0;
    const opened = await runWorker(this.root, { mode: "memory", name: COPY_NAME, ...(image ? { seed: image } : {}), ...(migrations ? { migrations } : {}) }, testList, (stage) => void this.stages.push(stage));
    this.clients.push(opened.client);
    return opened;
  }

  /** A start that must stop: its CopyStop. */
  async stop(options?: StartOptions): Promise<CopyStop> {
    const error = await this.start(options).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(CopyStop);
    return error as CopyStop;
  }

  /**
   * Closes every database this device's starts opened, each written out (CHECKPOINT) and shut down,
   * so the next start in this process finds its copy closed cleanly. The app does neither when it
   * quits: it ends its worker without a shutdown (PGliteWorker.close terminates it, and a closed
   * window ends it), so its next start finds the copy as a crash leaves it and PostgreSQL replays its
   * WAL. desktop-local-copy.test.ts opens a copy left that way too.
   */
  async quit(): Promise<void> {
    for (const client of this.clients.splice(0)) {
      if (client.closed) continue;
      await client.exec("CHECKPOINT").catch(() => {});
      await client.close();
    }
  }
}

/** A new device, its private file system empty. */
export async function newDevice(): Promise<Device> {
  const base = await mkdtemp(join(tmpdir(), "uniiverse-root-"));
  folders.push(base);
  return new Device(new NodeRoot(join(base, COPY_NAME), join(base, CONTROL_NAME)));
}

/** Removes every device's folder; call once their copies are closed. */
export async function removeFolders(): Promise<void> {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
}
