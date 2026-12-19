/** Types of scripts/server-check-verdicts.mjs, for its unit test and the server check. */

/** A synthetic account's row as the server check reads it (server-check.mjs, storedKinds). */
export interface KindRow {
  id: string;
  active: boolean;
  must_change: boolean;
  expires_ahead: boolean;
  set_up: boolean;
  /** role = 'player'. */
  player: boolean;
  /** A player profile (player_id names a players row). */
  profile: boolean;
  /** password_hash in the website's format; null when there is none. */
  hashed: boolean | null;
  /** password_hash IS NULL. */
  no_hash: boolean;
  admin: boolean;
  certification: boolean;
  /** Its certification_windows rows. */
  windows: number;
  /** The window's password_hash in the website's format; null with no window. */
  window_hashed: boolean | null;
  /** The window open by the database's clock. */
  open: boolean;
  /** The window ends 7 days after it opened. */
  week: boolean;
}
export interface KindDetail {
  kind: string;
  found: boolean;
  ok: boolean;
  [part: string]: unknown;
}
export declare function kindsVerdict(
  members: ReadonlyArray<{ id: string; kind: string }>,
  rows: ReadonlyArray<KindRow>,
  kinds: Readonly<Record<string, Readonly<{ active: boolean; temporary: boolean; setUp: boolean; admin: boolean; certification: boolean }>>>,
): { ok: boolean; detail: KindDetail[] };

/** An answer on the session's paths as the server check reads it: its status, its body, and whether its headers are the plain ones (no-store, Pragma, no cookie, no CORS header). */
export interface SessionAnswer {
  status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
  plain: boolean;
}
export interface Sc15Seen {
  signIn: SessionAnswer;
  refresh: SessionAnswer;
  accountId: string;
  /** The sign-in's row's client, read by its token's hash. */
  rowClient: string | null;
  rights: readonly string[];
}
export declare function sc15Verdict(seen: Sc15Seen): { ok: boolean; detail: Record<string, boolean> };

export declare function sc16Calls(playerId: string): Array<{ what: string; action: string; args: unknown[] }>;
export interface Sc16Seen {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  calls: ReadonlyArray<{ what: string; status: number; body: any; cookie: boolean }>;
  pictures: ReadonlyArray<{ what: string; status: number; length: number; cookie: boolean }>;
  /** The account's row's fingerprint before and after the calls (never printed). */
  row: { before: string | null; after: string | null };
  /** Each table's row count before and after the calls. */
  counts: { before: Readonly<Record<string, number>>; after: Readonly<Record<string, number>> };
}
export declare function sc16Verdict(seen: Sc16Seen): {
  ok: boolean;
  detail: {
    calls: Array<{ what: string; status: number; refused: boolean }>;
    every: boolean;
    pictures: Array<{ what: string; status: number; empty: boolean }>;
    rowUnchanged: boolean;
    tables: number;
    changed: string[];
    noCookie: boolean;
  };
};

export interface Sc17Seen {
  /** What the harness's close did (local-server.mjs, closeSyntheticWindow). */
  close: { closed: boolean; ended: number };
  /** The account after the close: active, its windows, its sessions, and the notes of SC15's session with its id. */
  after: { active: boolean; windows: number; sessions: number; noted: number };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  refresh: { status: number; body: any };
  /** The sign-in with the window's old password, and with a wrong one: status, body, text and header names (sorted, no date). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  old: { status: number; body: any; text: string; names: string };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  wrong: { status: number; body: any; text: string; names: string };
}
export declare function sc17Verdict(seen: Sc17Seen): { ok: boolean; detail: Record<string, unknown> };
