/*
  Waiting for the local database (local-db.ts). PGlite's client resolves as soon as its worker has
  started, before the database is ready, and waits for the database at its first query: for ever,
  if the worker's start failed, since PGlite's worker reports that to no window (0.6). So the window
  waits here instead, where the worker's own report (db.worker.ts) or its failure to load ends the
  wait with the reason, and start-up shows it rather than an empty window.
*/
import { isDbFailure } from "./db-messages";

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

const opening = (reason: string) => new Error(`The local database could not be opened: ${reason}`);

/** Starts the client and returns it once its database is ready; on a failure, stops the worker and throws its reason. */
export async function connectLocalDatabase<C extends ClientLike>(worker: WorkerLike, create: () => Promise<C>): Promise<C> {
  let stopListening = () => {};
  const failed = new Promise<never>((_resolve, reject) => {
    const onMessage = (event: Event) => {
      const data = (event as MessageEvent).data;
      if (isDbFailure(data)) reject(opening(data.message));
    };
    const onError = (event: Event) => reject(opening((event as ErrorEvent).message || "its worker failed to load"));
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
    stopListening = () => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
    };
  });
  const creating = create();
  creating.catch(() => {}); // settled by the race below; this only keeps a late failure from going unhandled
  let client: C | null = null;
  try {
    client = await Promise.race([creating, failed]);
    await Promise.race([client.waitReady, failed]);
    return client;
  } catch (error) {
    if (client) await client.close();
    else {
      worker.terminate();
      // PGlite's client finishes starting after its worker says it is there; one that finishes after
      // the failure would otherwise go on calling for the database every 16 ms.
      void creating.then((late) => late.close(), () => {});
    }
    throw error;
  } finally {
    stopListening();
  }
}
