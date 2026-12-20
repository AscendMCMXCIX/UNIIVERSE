import { useSyncExternalStore } from "react";
import { connectionState, NativeError, type ConnectionSnapshot } from "./native";

/*
  The page's side of the shell's connection state (src-tauri/src/connection.rs; client.md 3.8; ADR
  0022, decision 2). The shell decides how old the last applied pull is, whether the window is
  locked, whether it is in sight, and its wakes and page loads; the page reads them and never
  decides the lock from its own clock. Nothing here is kept anywhere but in this document's memory.
    - One loop per document reads the state while something listens (`subscribeConnection`,
      `useConnection`): the state at once, then the long-poll, `connection_state({since})`, which
      the shell answers at every change, or after 30 s as it is. After a failure the loop waits a
      little longer each time before it asks again; outside the shell it stops.
    - `reportApplied(stamp)`: a sync answer the page applied, named by the relay's stamp
      (`ServerReply.stamp`). The shell takes it only if it relayed it in this session; the age then
      runs from that answer's arrival.
  A state is taken only if its version is no older than the one held: answers can cross.
*/

/** How long an applied pull keeps the team's data on screen: the shell's `CONNECTION_GRACE`, which a test holds equal. */
export const CONNECTION_GRACE_MS = 600_000;

/** How long the loop waits after each failure in a row before it asks again; the last, from then on. */
const RETRY_MS: readonly number[] = [1_000, 2_000, 5_000, 10_000, 30_000];
const LAST_RETRY_MS = 30_000;

let current: ConnectionSnapshot | null = null;
const listeners = new Set<() => void>();
/** The running loop's number: a loop whose number is no longer this one stops at its next step. */
let loop = 0;
let running = false;

function publish(next: ConnectionSnapshot): void {
  if (current !== null && next.version < current.version) return;
  current = next;
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch (error) {
      console.error("[desktop] a connection listener failed:", error);
    }
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function run(mine: number): Promise<void> {
  let failures = 0;
  while (mine === loop && listeners.size > 0) {
    try {
      const since = current?.version;
      publish(await connectionState(since === undefined ? {} : { since }));
      failures = 0;
    } catch (error) {
      // Outside the shell there is no state to read.
      if (error instanceof NativeError && error.kind === "unavailable") break;
      failures += 1;
      await wait(RETRY_MS[failures - 1] ?? LAST_RETRY_MS);
    }
  }
  if (mine === loop) running = false;
}

/** Calls `listener` at every new state while it listens; the loop runs while anything does. Returns the unsubscribe. */
export function subscribeConnection(listener: () => void): () => void {
  listeners.add(listener);
  if (!running) {
    running = true;
    loop += 1;
    void run(loop);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      // The loop stops once its call answers; a later listener starts another.
      loop += 1;
      running = false;
    }
  };
}

/** The last state read; null before the first. */
export function connectionNow(): ConnectionSnapshot | null {
  return current;
}

/**
 * Reports the sync answer stamped `stamp` applied. True when the shell took it, and the state it
 * answered is published; false when the shell refused it as not relayed (`notRelayed`), or when it
 * is not a stamp the relay gives (a positive whole number), which is not asked. Any other failure is
 * thrown.
 */
export async function reportApplied(stamp: number): Promise<boolean> {
  if (!Number.isSafeInteger(stamp) || stamp <= 0) return false;
  try {
    publish(await connectionState({ applied: stamp }));
    return true;
  } catch (error) {
    if (error instanceof NativeError && error.kind === "notRelayed") return false;
    throw error;
  }
}

/** The connection state for a component (phase 12's lock and its views): null until the first state is read. */
export function useConnection(): ConnectionSnapshot | null {
  return useSyncExternalStore(subscribeConnection, connectionNow, () => null);
}

/** Forgets the state and its listeners, and stops the loop: for tests. */
export function resetConnection(): void {
  current = null;
  listeners.clear();
  loop += 1;
  running = false;
}
