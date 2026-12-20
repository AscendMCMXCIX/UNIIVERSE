/*
  The sync's requests (client.md 3.6): each of the three routes through the shell's relay
  (native.ts's serverRequest). The shell allows them as copy-only POSTs (server.rs's PAGE_REQUESTS,
  commands.rs's COPY_ONLY_ROUTES), sends them with the session, and passes each answer on with its
  `disk` mark and, for a 200, its stamp (client.md 3.8), which the page reports once it has applied
  the answer.

  - A reply is an answer, the endpoint's own 200 (`ok` true and a numeric `protocol`), or a failure
    as sync-status.ts classifies it (client.md 3.7). Nothing here retries: the runner halves its
    limit on `tooLarge`, and the cadence (9v) times the next attempt.
  - A limit (the gate's 15 s a request at start) stops the wait: the late answer is dropped, and the
    request reads as no answer.
  - No request goes out while a copy write is open (client.md 3.3): the copy's write paths say when
    one is (refuseWhileCopyWrites).

  The bodies are the protocol's requests (src/sync/protocol.ts, 9h): this module reads none of
  their fields, and passes the answer on as the endpoint gave it.
*/
import { NativeError, serverRequest, type ServerReply } from "./native";
import { classify, type SyncFailure } from "./sync-status";

export type SyncKind = "start" | "snapshot" | "pull";

/** The routes, one per kind (server.md 3.5). */
export const SYNC_PATHS: Readonly<Record<SyncKind, string>> = Object.freeze({
  start: "/api/desktop/sync/start",
  snapshot: "/api/desktop/sync/snapshot",
  pull: "/api/desktop/sync/pull",
});

export type SyncReply<A> = { ok: true; answer: A; disk: boolean; stamp: number | null; status: 200 } | { ok: false; failure: SyncFailure };

export interface SyncRequestOptions {
  /** Stop waiting after this many milliseconds (the gate's 15 s at start); the late answer is dropped. */
  limitMs?: number;
}

let copyWriteOpen: () => boolean = () => false;

/** The copy's write paths say whether one is open (apply.ts's copyWriteOpen, 9s): while one is, no request goes out. */
export function refuseWhileCopyWrites(open: () => boolean): void {
  copyWriteOpen = open;
}

/** Whether `body` is the endpoint's answer: an object with `ok` true and a numeric `protocol`. */
function isAnswer(body: unknown): boolean {
  if (typeof body !== "object" || body === null) return false;
  const { ok, protocol } = body as { ok?: unknown; protocol?: unknown };
  return ok === true && typeof protocol === "number";
}

const LIMIT = Symbol("limit");

/** `sent`, or LIMIT once `limitMs` passes first. */
function within<T>(sent: Promise<T>, limitMs: number | undefined): Promise<T | typeof LIMIT> {
  if (limitMs === undefined) return sent;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<typeof LIMIT>((resolve) => {
    timer = setTimeout(() => resolve(LIMIT), limitMs);
  });
  return Promise.race([sent, limit]).finally(() => clearTimeout(timer));
}

/**
 * Sends one sync request of `kind` with `body`, and gives its answer or its failure. It throws only
 * when called while a copy write is open, which is a fault of the caller's, never the network's.
 */
export async function syncRequest<A>(kind: SyncKind, body: object, options: SyncRequestOptions = {}): Promise<SyncReply<A>> {
  if (copyWriteOpen()) throw new Error("a sync request was made while a copy write is open");
  let reply: ServerReply | typeof LIMIT;
  try {
    reply = await within(serverRequest("POST", SYNC_PATHS[kind], body), options.limitMs);
  } catch (error) {
    if (error instanceof NativeError) return { ok: false, failure: classify({ native: error.kind, detail: error.detail }) };
    throw error;
  }
  if (reply === LIMIT) return { ok: false, failure: classify({ limit: true }) };
  if (reply.status === 200 && isAnswer(reply.body)) return { ok: true, answer: reply.body as A, disk: reply.disk, stamp: reply.stamp, status: 200 };
  return { ok: false, failure: classify({ status: reply.status, body: reply.body, ended: reply.ended }) };
}

/** A sync request's failure, thrown where an answer or nothing is wanted: the runner's port (9t). `tooLarge` halves the runner's limit. */
export class SyncFailed extends Error {
  readonly tooLarge: boolean;

  constructor(readonly failure: SyncFailure) {
    super(`the sync request failed: ${failure.kind ?? failure.stop}`);
    this.name = "SyncFailed";
    this.tooLarge = failure.tooLarge === true;
  }
}

/** The answer of `reply`, with its disk mark and stamp, as the runner's port takes it; a failure throws SyncFailed. */
export function answerOf<A>(reply: SyncReply<A>): { answer: A; disk: boolean; stamp: number | null } {
  if (!reply.ok) throw new SyncFailed(reply.failure);
  return { answer: reply.answer, disk: reply.disk, stamp: reply.stamp };
}
