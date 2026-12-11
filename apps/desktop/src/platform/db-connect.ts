/*
  Waiting for the local database (local-db.ts). PGlite's client resolves as soon as its worker has
  started, before the database is ready, and waits for the database at its first query: for ever,
  if the worker's start failed, since PGlite's worker reports that to no window (0.6). So the window
  waits here instead, on the worker's own messages (db-messages.ts, db-worker-body.ts):
    - each stage (opening, creating, updating) is told as the worker reaches it, for the start
      screen's line;
    - the database is the window's once both the worker's ready message and the client's waitReady
      are in. They travel on different channels (the worker's port and a BroadcastChannel), so
      either can come first;
    - the worker's failure ends the wait with its report (CopyOpenError, whose message is ADR 0013's
      "The local database could not be opened: <reason>"), and a script that does not load with a
      WorkerLoadError, for the copy's recovery to classify (copy-lifecycle.ts);
    - an opening that goes on for longer than the watchdog allows (60 s, while the stage is
      "opening" and only then: creating and updating take as long as they need) ends the wait with a
      CopyStuckError;
    - once the database is the window's, what the worker meets while the app runs (damage, a full
      disk, a crash) goes to onRuntime, for the worker's life.
  On any failure the worker is stopped, and a client that finishes starting after it is closed.
*/
import { CopyOpenError, CopyStuckError, isDbFailure, isDbReady, isDbRuntime, isDbStage, WorkerLoadError, type DbReady, type DbRuntime, type DbStage } from "./db-messages";

/** The worker as this module uses it. */
export interface WorkerLike {
  addEventListener(type: "message" | "error", listener: (event: Event) => void): void;
  removeEventListener(type: "message" | "error", listener: (event: Event) => void): void;
  terminate(): void;
}

/** The client as this module uses it. */
export interface ClientLike {
  readonly waitReady: Promise<void>;
  close(): Promise<void>;
}

/** How long the window waits for the worker to open the copy, while it says it is opening (ms). */
export const OPEN_WATCHDOG_MS = 60_000;

export interface ConnectHandlers {
  /** Told each stage the worker reaches, in order. */
  onStage?(stage: DbStage): void;
  /** Told what the worker meets once the database is the window's: damage, a full disk, a crash. */
  onRuntime?(message: DbRuntime): void;
  /** The watchdog's limit (ms): OPEN_WATCHDOG_MS unless a test sets another. */
  watchdogMs?: number;
}

/** A database the worker reported ready, with its report. */
export interface Connected<C> {
  client: C;
  report: DbReady;
}

const opening = (reason: string) => `The local database could not be opened: ${reason}`;

/** Starts the client and returns it, with the worker's report, once its database is ready; on a failure, stops the worker and throws why. */
export async function connectLocalDatabase<C extends ClientLike>(worker: WorkerLike, create: () => Promise<C>, { onStage, onRuntime, watchdogMs = OPEN_WATCHDOG_MS }: ConnectHandlers = {}): Promise<Connected<C>> {
  let report: DbReady | null = null;
  let ended = false;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  const stopWatchdog = () => {
    clearTimeout(watchdog);
    watchdog = undefined;
  };

  let fail: (error: Error) => void = () => {};
  let reported: () => void = () => {};
  const failed = new Promise<never>((_resolve, reject) => (fail = reject));
  const readyMessage = new Promise<void>((resolve) => (reported = resolve));

  const onMessage = (event: Event) => {
    const data = (event as MessageEvent).data;
    if (isDbRuntime(data)) {
      // Only a ready database's: the worker arms its watch after its ready message, and a failed start's worker is stopped.
      if (report !== null && !ended) onRuntime?.(data);
      return;
    }
    if (report !== null) return;
    if (isDbStage(data)) {
      stopWatchdog();
      if (data.stage === "opening") watchdog = setTimeout(() => fail(new CopyStuckError(opening(`it was still opening after ${Math.round(watchdogMs / 1000)} s`))), watchdogMs);
      onStage?.(data.stage);
    } else if (isDbReady(data)) {
      stopWatchdog();
      report = data;
      reported();
    } else if (isDbFailure(data)) fail(new CopyOpenError(data));
  };
  const onError = (event: Event) => {
    if (report === null) fail(new WorkerLoadError(opening((event as ErrorEvent).message || "its worker failed to load")));
  };
  worker.addEventListener("message", onMessage);
  worker.addEventListener("error", onError);
  const stopListening = () => {
    worker.removeEventListener("message", onMessage);
    worker.removeEventListener("error", onError);
  };

  const creating = create();
  creating.catch(() => {}); // settled by the race below; this only keeps a late failure from going unhandled
  let client: C | null = null;
  try {
    client = await Promise.race([creating, failed]);
    await Promise.race([Promise.all([client.waitReady, readyMessage]), failed]);
    // The worker's messages keep coming to onRuntime for its life (onMessage); a late error event is ignored.
    return { client, report: report! };
  } catch (error) {
    ended = true;
    stopWatchdog();
    stopListening();
    if (client) await client.close().catch(() => {});
    else {
      // PGlite's client finishes starting after its worker says it is there; one that finishes after
      // the failure would otherwise go on calling for the database every 16 ms.
      void creating.then((late) => late.close(), () => {});
    }
    // Closing the client stops its worker; one that never started, or a watchdog's, is stopped here.
    worker.terminate();
    throw error;
  }
}
