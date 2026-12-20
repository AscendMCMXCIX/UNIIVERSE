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
import { CONTROL_NAME, COPY_NAME, currentCopy, type CopyRoot, type CopyState } from "./copy-files";
import type { CopyDeps, CopyMeta, CopyStop, OpenedDatabase, StartStage } from "./copy-lifecycle";
import type { CopyStore } from "./copy-store";
import type { DbRuntime, DbStage } from "./db-messages";
import type { LocalDbMeta, MigrationRequest } from "./db-worker-body";
import { openLocalDatabase } from "./local-db";
import { recoveryLog, type LogStorage, type RecoveryLogStore } from "./recovery-log";
import type { CopyFinding } from "./start-decision";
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
  /**
   * Makes the copy in memory on the window's thread, where the flavor asks to (test builds: WebKitGTK
   * has no Web Locks for PGlite's worker). Without it, the copy's worker makes it in its "memory"
   * mode (db-worker-body.ts; encryption-gate.md §3.5).
   */
  openMemory?(meta: CopyMeta, onStage: (stage: DbStage) => void): Promise<OpenedDatabase<PGliteInterface>>;
}

export interface CopyHandlers {
  /** Each stage of the start (copy-lifecycle.ts, StartStage), for the start screen. */
  onStage(stage: StartStage): void;
  /** What the copy's worker meets once the app runs. */
  onRuntime(message: DbRuntime): void;
  /** Where the copy stood before the start touched it. */
  found?(state: CopyState): void;
  /** The account the start opens the copy for (copy-lifecycle.ts, CopyDeps.account). */
  account: string;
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
export function windowCopyDeps(inputs: CopyInputs, store: CopyStore, log: RecoveryLogStore, { onStage, onRuntime, found, account }: CopyHandlers): CopyDeps<PGliteInterface> {
  const storage = typeof navigator === "undefined" ? undefined : navigator.storage;
  return {
    store,
    supported: typeof storage?.getDirectory === "function" && typeof Worker === "function",
    root: async () => (await navigator.storage.getDirectory()) as unknown as CopyRoot,
    open: async (meta, onWorkerStage) => {
      if (meta.store === "memory") {
        if (inputs.openMemory) return inputs.openMemory(meta, onWorkerStage);
        return openLocalDatabase(inputs.startWorker, { ...workerMeta(meta), mode: "memory" }, { onStage: onWorkerStage, onRuntime });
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
    account,
    onStage,
    // Async, so a web view without persist() rejects rather than throws: openCopy reads its answer only into the details.
    persist: async () => navigator.storage.persist(),
    ...(found ? { found } : {}),
  };
}

/**
 * What the start finds of the copy on disk, from its seal alone (8s; start-decision.ts, CopyFinding):
 * asked only in a Disk start with a live record. A root or a seal that cannot be read is
 * "unreadable" (row 7). A web view with no private file system at all (WebKitGTK) holds no copy:
 * "none", so the copy's opening stops as unsupported (copy-lifecycle.ts), as it did before 8s,
 * rather than as storage that cannot be read. A seal of this format passes on the account it names
 * even when this build cannot open its copy, so that row 9 stops another account's before the check
 * (RV-P-1).
 */
export async function readCopyFinding(release: boolean): Promise<CopyFinding> {
  if (typeof navigator === "undefined" || typeof navigator.storage?.getDirectory !== "function") return { state: "none" };
  try {
    const state = await currentCopy((await navigator.storage.getDirectory()) as unknown as CopyRoot, { release });
    if (state.state === "sealed") return { state: "sealed", account: state.seal.account };
    if (state.state === "incompatible" && state.reason !== "format") return { state: "incompatible", account: state.account };
    return { state: state.state };
  } catch (error) {
    console.error("[desktop] the local copy's seal could not be read:", error instanceof Error ? error.name : "error");
    return { state: "unreadable" };
  }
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
