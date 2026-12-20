import type { TableChanges } from "./protocol";

/*
  The phase 6 prototype's version 1 shapes, which protocol.ts no longer holds (phase 9 replaced them
  with protocol 2: docs/2.0/design/phase-9/PLAN-phase9.md, 9h). They stay only so that the
  prototype's server (src/server/sync/pull.ts), its client (apply.ts, client.ts) and their tests keep
  compiling until each moves to protocol 2: 9c and 9m on the server, 9s on the device. Nothing new
  imports them (protocol.test.ts lists the modules that may), and the module goes with its last user.
  No desktop has ever spoken protocol 1.
*/

export const PROTOTYPE_PROTOCOL = 1;

/** Where a client is in the change log: (transaction id, entry id), both decimal strings (64-bit). */
export interface PrototypeCursor {
  xid: string;
  id: string;
}

export function encodePrototypeCursor(cursor: PrototypeCursor): string {
  return `${cursor.xid}.${cursor.id}`;
}

export function decodePrototypeCursor(value: string | null | undefined): PrototypeCursor | null {
  const m = /^(\d{1,20})\.(\d{1,20})$/.exec(value ?? "");
  return m ? { xid: m[1]!, id: m[2]! } : null;
}

export interface PrototypeScopeView {
  /** The viewer's own player (owner-only columns arrive whole for its rows alone). */
  self: string | null;
  admin: boolean;
  rights: string[];
  profile: string[];
  stats: string[];
  accounts: string[];
  digest: string;
}

export interface PullResult {
  protocol: typeof PROTOTYPE_PROTOCOL;
  /** The cursor to send next time. */
  cursor: string;
  /** More changes below the horizon: pull again at once. */
  more: boolean;
  scope: PrototypeScopeView;
  changes: TableChanges[];
  /**
   * The cursor cannot continue: "floor", the log no longer reaches back to it (pruned); "foreign",
   * it is from another database (a restore): the client starts again from a snapshot.
   */
  resync?: "floor" | "foreign";
}

export interface StartResult {
  protocol: typeof PROTOTYPE_PROTOCOL;
  /** The cursor that follows the snapshot: everything older is in the snapshot's rows. */
  cursor: string;
  scope: PrototypeScopeView;
  /** Tables to read in full, in order. */
  tables: string[];
}

export interface SnapshotPage {
  t: string;
  cols: string[];
  rows: unknown[][];
  /** The key to continue after, or null at the end of the table. */
  next: unknown[] | null;
  /**
   * The digest of the scope this page was filtered by. The server computes the scope on every call,
   * so a page read after the scope changed says so, and the client reads it again (client.ts).
   */
  digest: string;
}
