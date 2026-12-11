/*
  The local copy in the window: what openCopy (copy-lifecycle.ts) is given in a real start, and the
  start screen's web actions. This is where the window itself is read, so that the start (start.ts)
  and the release start inputs read nothing of it (start-inputs.test.ts):
    - the app's private file system (navigator.storage), its estimate and persist(), asked only for
      a copy made on disk (copy-lifecycle.ts);
    - the flavor's database worker (local-db.ts), for the copy and for the control check, which
      makes its database in a directory of its own, never the copy's (CONTROL_NAME), and is closed
      once ready;
    - localStorage, for the recovery log (recovery-log.ts);
    - the app's version (package.json, as the shell's own: tauri.conf.json), for the seal;
    - Try again, Repair and Restart now, which reload the page: web APIs, not commands (ADR 0002).
  Which store the copy is kept in is given, never decided here (copy-store.ts).
*/
import type { PGliteInterface } from "@electric-sql/pglite";
import { version } from "../../package.json";
import { CONTROL_NAME, COPY_NAME, type CopyRoot, type CopyState } from "./copy-files";
import type { CopyDeps, CopyMeta, CopyStop, OpenedDatabase, StartStage } from "./copy-lifecycle";
import type { CopyStore } from "./copy-store";
import type { DbRuntime, DbStage } from "./db-messages";
import type { LocalDbMeta, MigrationRequest } from "./db-worker-body";
import { openLocalDatabase } from "./local-db";
import { recoveryLog, type LogStorage, type RecoveryLogStore } from "./recovery-log";
import { detailsFor, detailsText } from "./start-screen-model";

/** What a flavor's start inputs give for the copy (start-inputs.ts). */
export interface CopyInputs {
  /** A release build: a new copy is empty, and one made from an image is incompatible. */
  release: boolean;
  /** Starts the flavor's database worker. */
  startWorker(): Worker;
  /** Test builds: the image a new copy starts from, fetched only when one is made. */
  image?(): Promise<Blob>;
  /** Test builds: the test migrations asked for (?migrations=), for the copy and the control check. */
  migrations?: MigrationRequest;
  /** Test builds: the store asked for (?store=memory). The start's choice is copy-store.ts's. */
  store?: CopyStore;
  /** Makes the copy in memory, where the flavor can: test builds, on the window's thread. */
  openMemory?(meta: CopyMeta, onStage: (stage: DbStage) => void): Promise<OpenedDatabase<PGliteInterface>>;
}

export interface CopyHandlers {
  /** Each stage of the start (copy-lifecycle.ts, StartStage), for the start screen. */
  onStage(stage: StartStage): void;
  /** What the copy's worker meets once the app runs. */
  onRuntime(message: DbRuntime): void;
  /** Where the copy stood before the start touched it. */
  found?(state: CopyState): void;
}

/** localStorage, read only inside the recovery log's own guard: a page whose storage refuses only loses the log's advice. */
const windowStorage: LogStorage = {
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
};

/** The recovery log in this window's localStorage. */
export const windowLog = (): RecoveryLogStore => recoveryLog(windowStorage);

/** What the worker is asked for: the copy's directory, and the image and migrations a test build gives. */
const workerMeta = (meta: CopyMeta): LocalDbMeta => ({ mode: meta.mode, name: COPY_NAME, ...(meta.seed ? { seed: meta.seed } : {}), ...(meta.migrations ? { migrations: meta.migrations } : {}) });

/** openCopy's dependencies in this window, for the store the start chose. */
export function windowCopyDeps(inputs: CopyInputs, store: CopyStore, log: RecoveryLogStore, { onStage, onRuntime, found }: CopyHandlers): CopyDeps<PGliteInterface> {
  const storage = typeof navigator === "undefined" ? undefined : navigator.storage;
  return {
    store,
    supported: typeof storage?.getDirectory === "function" && typeof Worker === "function",
    root: async () => (await navigator.storage.getDirectory()) as unknown as CopyRoot,
    open: async (meta, onWorkerStage) => {
      if (meta.store === "memory") {
        if (!inputs.openMemory) throw new Error("this build keeps the local copy on disk only");
        return inputs.openMemory(meta, onWorkerStage);
      }
      return openLocalDatabase(inputs.startWorker, workerMeta(meta), { onStage: onWorkerStage, onRuntime });
    },
    control: async ({ migrations }) => {
      const { client } = await openLocalDatabase(inputs.startWorker, { mode: "control", name: CONTROL_NAME, ...(migrations ? { migrations } : {}) });
      await client.close();
    },
    log,
    now: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    estimate: async () => (await storage?.estimate?.()) ?? {},
    release: inputs.release,
    ...(inputs.image ? { image: inputs.image } : {}),
    ...(inputs.migrations ? { migrations: inputs.migrations } : {}),
    newCopyId: () => crypto.randomUUID(),
    app: version,
    onStage,
    // Async, so a web view without persist() rejects rather than throws: openCopy reads its answer only into the details.
    persist: async () => navigator.storage.persist(),
    ...(found ? { found } : {}),
  };
}

/** Copy details for a stop: the allowlist (start-screen-model.ts), with what the window knows. */
export async function stopDetails(stop: CopyStop, { log, found }: { log: RecoveryLogStore; found: CopyState | null }): Promise<string> {
  const persisted = await Promise.resolve(navigator.storage?.persisted?.()).catch(() => undefined);
  return detailsText(
    detailsFor(stop.reason, stop.failure, {
      app: version,
      userAgent: navigator.userAgent,
      ...(typeof persisted === "boolean" ? { persisted } : {}),
      ...(found?.state === "sealed" ? { sealedAt: found.seal.createdAt } : {}),
      now: Date.now(),
      rebuilds: log.read().rebuilds.length,
    }),
  );
}

/** Copy details' writing: the clipboard, as the web gives it. */
export const copyText = (text: string): Promise<void> => navigator.clipboard.writeText(text);

/** Try again, Repair (once the request is in the log) and Restart now: the page loads again, and the start runs from the beginning. */
export function reloadWindow(): void {
  location.reload();
}
