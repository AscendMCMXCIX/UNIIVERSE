/*
  The desktop sync's wire format (docs/2.0/SYNC.md, "Protocol"), shared by the server (pull.ts) and
  the client (apply.ts). Rows travel as arrays in the order of `cols`, keys as arrays in the order
  of the catalogue's key: compact. A client ignores any table or column it does not know. A column
  it has that the server did not send gets its default (or NULL) on a new row and keeps its last
  value on an existing one; where that default or NULL breaks a constraint, the write fails. So a
  table or column added on the server is harmless to an older client only while it stays behind; a
  re-keyed table, or a client ahead of the server, is not (docs/2.0/SYNC.md §14).
*/

export const SYNC_PROTOCOL = 1;

/** Where a client is in the change log: (transaction id, entry id), both decimal strings (64-bit). */
export interface SyncCursor {
  xid: string;
  id: string;
}

export function encodeCursor(cursor: SyncCursor): string {
  return `${cursor.xid}.${cursor.id}`;
}

export function decodeCursor(value: string | null | undefined): SyncCursor | null {
  const m = /^(\d{1,20})\.(\d{1,20})$/.exec(value ?? "");
  return m ? { xid: m[1]!, id: m[2]! } : null;
}

/** One table's changes in a pull: rows to write (upserts) and keys to delete. */
export interface TableChanges {
  t: string;
  cols: string[];
  rows: unknown[][];
  del: unknown[][];
}

export interface ScopeView {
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
  protocol: typeof SYNC_PROTOCOL;
  /** The cursor to send next time. */
  cursor: string;
  /** More changes below the horizon: pull again at once. */
  more: boolean;
  scope: ScopeView;
  changes: TableChanges[];
  /**
   * The cursor cannot continue: "floor", the log no longer reaches back to it (pruned); "foreign",
   * it is from another database (a restore): the client starts again from a snapshot.
   */
  resync?: "floor" | "foreign";
}

export interface StartResult {
  protocol: typeof SYNC_PROTOCOL;
  /** The cursor that follows the snapshot: everything older is in the snapshot's rows. */
  cursor: string;
  scope: ScopeView;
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
