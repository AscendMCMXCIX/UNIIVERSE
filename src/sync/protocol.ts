import type { Permission, Session } from "@/server/auth/permissions";
import type { DesktopServerFacts } from "@/server/desktop/server-facts";

/*
  The desktop sync's contract (docs/2.0/design/phase-9/server.md §3.1; docs/2.0/SYNC.md, "Protocol"):
  one module, imported by the server (src/server/sync) and by the client on the device (src/sync), so
  both read and write the same shapes, and the cursor is parsed and compared by one function on both
  sides. It runs on the device: it imports types only, and hashes with Web Crypto, never node:crypto
  (src/app/client-imports.test.ts). Its tables are frozen; each freeze is marked pure, and the
  helpers that freeze are marked free of side effects, so a bundle that takes only the module's
  numbers leaves the tables out. The desktop's pages bring in src/server/auth/sessions.ts, which
  reads CHANGE_LOG_RETENTION_DAYS and HIDDEN_COPY_MAX_DAYS (apps/desktop/build/protocol-bundle.test.ts).

  The shapes are a contract with installed desktops. Within a protocol, fields are only ever added,
  as optional ones, and an enum only gains values; nothing is renamed, retyped or removed
  (protocol.test.ts holds protocol 2 as 9h wrote it). A shape that cannot change that way needs a new
  protocol: the server answers each one in SUPPORTED_PROTOCOLS (server.md §3.8). A table's key never
  changes in place (PROTOCOL_KEYS): a new key is a new table.

  Rows travel as arrays in the order of `cols`, keys as arrays in the order of the table's key:
  compact. A client ignores any table or column it does not know. A column it has that the server
  did not send gets its default (or NULL) on a new row and keeps its last value on an existing one;
  where that default or NULL breaks a constraint, the write fails. So a table or column added on the
  server is harmless to an older client only while it stays behind; a re-keyed table, or a client
  ahead of the server, is not (docs/2.0/SYNC.md §14).
*/

/** The protocol this build speaks: its requests' `protocol`. */
export const SYNC_PROTOCOL = 2;

/**
 * The protocols this server answers, ascending, each with its own answer builder: one, or two while
 * a raise from N to N+1 is under way (server.md §3.8). A request below the first gets 409 "protocol",
 * one above the last 409 "ahead" (§3.5).
 */
export const SUPPORTED_PROTOCOLS: readonly number[] = /* @__PURE__ */ Object.freeze([2]);

/**
 * How long the server keeps its change log, in days (docs/2.0/PLAN.md, phase 8, K4; ADR 0019's D4 #4
 * and ADR 0022, decision 6). A cache policy: the change log's size against the cost of fresh
 * snapshots. The desktop's shell holds the same default, and a test there requires the two to match.
 */
export const CHANGE_LOG_RETENTION_DAYS = 30;

/**
 * The longest a desktop keeps a hidden copy, in days, whatever the server sends (ADR 0022, decision 5).
 * A hidden copy goes once its hidden time reaches the smaller of this and the change log's retention:
 * the hidden bound. The shell holds the same constant, and a test there requires the two to match.
 */
export const HIDDEN_COPY_MAX_DAYS = 30;

/**
 * The longest wait the sync puts before a member, in milliseconds: 8 minutes. Every `wait` and every
 * `pace` an answer or a refusal carries (in seconds) is capped at it, by the server and again by the
 * device (server.md §3.11; client.md §3.1).
 */
export const MAX_VISIBLE_WAIT_MS = 480_000;

/** Why a desktop syncs in full; each cause's bytes are counted under it (server.md §3.13). */
export type FullCause = "memory-start" | "memory-loss" | "rebuild" | "first" | "resync" | "unknown";

/**
 * Why a Memory start keeps its copy in memory: phase 8's protection reason (ProtectionReason,
 * apps/desktop/src/platform/native.ts), sent as the shell reports it.
 */
export type MemoryReason = "off" | "clearKey" | "converting" | "decrypting" | "suspended" | "locked" | "unknown";

/** The newest migration a build embeds: its index and tag. A client ahead of the server gets 409 "ahead". */
export interface SchemaMark {
  idx: number;
  tag: string;
}

/** The digests of the session, facts and shell a device holds; an answer carries each value only when its digest differs. */
export interface Known {
  session: string;
  facts: string;
  shell: string;
}

/** A full sync's mark: its cause, and for a Memory start why the copy is in memory. */
export interface FullMark {
  cause: FullCause;
  reason?: MemoryReason;
}

/** How often to pull, in seconds: `min` between pulls while `pending` (and the floor of every retry), `idle` while visible. */
export interface Pace {
  min: number;
  idle: number;
}

/** POST /api/desktop/sync/start: a full sync begins. It reads no rows. */
export interface StartRequest {
  protocol: number;
  schema: SchemaMark;
  full: FullMark;
  known?: Known;
}

interface SnapshotRequestFields {
  protocol: number;
  schema: SchemaMark;
  /** The start answer's cursor (a full sync) or the held pull cursor (a refill), verbatim: identity only, never moved. */
  cursor: string;
  table: string;
  /** The previous page's `next`, verbatim. */
  after?: string;
  /** Narrows the table to these owners, intersected with the scope (a growth read). */
  owners?: string[];
  /** Rows: 1,000 when absent, at most 5,000. */
  limit?: number;
}

/**
 * POST /api/desktop/sync/snapshot: one page of one table (K2). Exactly one of `full`, a full sync's
 * page (its bytes count under that cause), and `refill`, a refill's or a growth read's page.
 */
export type SnapshotRequest = SnapshotRequestFields & ({ full: FullMark; refill?: never } | { refill: true; full?: never });

/** POST /api/desktop/sync/pull: the changes since `cursor`, with what the device holds. */
export interface PullRequest {
  protocol: number;
  schema: SchemaMark;
  cursor: string;
  scopeDigest: string;
  tablesDigest: string;
  keyId: string;
  heldFrom: number;
  known: Known;
  /** Entries: 2,000 when absent, at most 5,000. */
  limit?: number;
}

/**
 * The cursor cannot continue: "floor", the log no longer reaches back to it (pruned, or another
 * window for the certification account); "foreign", it is from another database or member, or
 * malformed. The device empties the copy and starts again (server.md §3.3).
 */
export type Resync = "floor" | "foreign";

/** Rows as arrays, in the order of `cols`. */
export interface TableRows {
  cols: string[];
  rows: unknown[][];
}

/** One table's changes in a pull: rows to write (upserts) and keys to delete. */
export interface TableChanges {
  t: string;
  cols: string[];
  rows: unknown[][];
  del: unknown[][];
}

/** The facts a page's shell needs (src/server/ops/shell.ts, loadShellFacts), with its time in milliseconds (phase 8's K5). */
export interface ShellFacts {
  patch: { id: string; isFixture: boolean } | null;
  staticUpdatedAt: number | null;
  warnings: string[];
}

/**
 * What the viewer may hold (catalogue-privacy.md §3.2): the server computes it on every request,
 * and the device never trusts its held copy of it.
 */
export interface ScopeView {
  userId: string;
  /** The viewer's own player. */
  self: string | null;
  admin: boolean;
  /** The scope's rights the viewer holds (SCOPE_RIGHTS). */
  rights: Permission[];
  /** R: the current members, as player ids. */
  roster: string[];
  /** K: the current lineup's players who are not current members (their profile rows only). */
  kept: string[];
  /** D: the profiles that open for the viewer. */
  directory: string[];
  /** St: the players whose statistics the viewer holds. */
  stats: string[];
  /** C: the players of CA's accounts outside R, K, D and self. */
  coPlayers: string[];
  /** L: the accounts of D, St and self, as account ids. */
  linked: string[];
  /** SA: the accounts of St. */
  accounts: string[];
  /** CA: current members' accounts seen in a held game of an SA account (viewers without view-players). */
  coAccounts: string[];
  /** sha256 over every field above, base64url, 22 characters. */
  digest: string;
}

interface AnswerFields {
  ok: true;
  /** The protocol the answer was built for. */
  protocol: number;
  /** The database's now(), in milliseconds (phase 8's K5). */
  serverTime: number;
  schema: SchemaMark;
}

export interface StartAnswer extends AnswerFields {
  cursor: string;
  pace: Pace;
  wait?: number;
  digests: Known;
  /** Members: always (the copy is empty). The certification account: never. */
  session?: Session;
  facts: DesktopServerFacts;
  shell: ShellFacts;
  scope: ScopeView;
  keyId: string;
  heldFrom: number;
  tablesDigest: string;
  tables: Record<string, string>;
  /** With resync, nothing else is applied. */
  resync?: Resync;
  /** The certification account only: the start of the freeze's local day, in milliseconds (server.md §11.8). */
  asOf?: number;
}

export interface SnapshotAnswer extends AnswerFields {
  table: string;
  rows: TableRows;
  /** The key to continue after, for the next request's `after`; null at the end of the table. */
  next: string | null;
  /** base64url(sha256("uniiverse:sync-page:v1" ‖ scopeDigest ‖ tableDigest))[0..22] (server.md §3.4), never the scope's digest. */
  scopeTag: string;
  tableDigest: string;
  /** With resync: no rows. */
  resync?: Resync;
  wait?: number;
}

export interface PullAnswer extends AnswerFields {
  cursor: string;
  /** More changes below the horizon: pull again at once. */
  more: boolean;
  /** Committed entries are held back by an older open transaction. */
  pending: boolean;
  unchanged?: true;
  pace: Pace;
  wait?: number;
  digests: Known;
  session?: Session;
  facts?: DesktopServerFacts;
  shell?: ShellFacts;
  scope?: ScopeView;
  keyId: string;
  heldFrom: number;
  tablesDigest: string;
  tables?: Record<string, string>;
  changes?: TableChanges[];
  games?: string[];
  ranks?: string[];
  reread?: string[];
  resync?: Resync;
  /** The certification account only: the start of the freeze's local day, in milliseconds (server.md §11.8). */
  asOf?: number;
}

const refusal = /* @__NO_SIDE_EFFECTS__ */ <S extends number, C extends string>(status: S, code: C) => Object.freeze({ status, code });

/**
 * Every refusal: its HTTP status and the code in `error`. The names are TypeScript's; the codes are
 * kebab-case on the wire, as phase 8 built them (ADR 0030; the kickoff answers' §5.1). The 401s are
 * the session prelude's, letter for letter: the shell matches "account-ended" exactly (commands.rs).
 * "answer-too-large" is the server's answer over its byte guard, not "too-large", a request's body
 * over its limit. A code is only ever added, and never given another meaning.
 */
export const SYNC_ERRORS = /* @__PURE__ */ Object.freeze({
  badRequest: refusal(400, "bad-request"),
  tooLarge: refusal(413, "too-large"),
  signedOut: refusal(401, "signed-out"),
  accountEnded: refusal(401, "account-ended"),
  browser: refusal(403, "browser"),
  setup: refusal(403, "setup"),
  certification: refusal(403, "certification"),
  protocol: refusal(409, "protocol"),
  ahead: refusal(409, "ahead"),
  slowDown: refusal(429, "slow-down"),
  allowance: refusal(429, "allowance"),
  answerTooLarge: refusal(500, "answer-too-large"),
  failed: refusal(500, "failed"),
  unavailable: refusal(503, "unavailable"),
});

export type SyncErrorKind = keyof typeof SYNC_ERRORS;
export type SyncErrorCode = (typeof SYNC_ERRORS)[SyncErrorKind]["code"];

export interface SyncRefusal {
  ok: false;
  error: SyncErrorCode;
  /** Seconds before trying again ("slow-down", "allowance"). */
  wait?: number;
  /** A 500's digest, which the server's log holds with the error. */
  errorDigest?: string;
  /** "protocol": the lowest and highest protocols the server answers. */
  supported?: [number, number];
}

const key = /* @__NO_SIDE_EFFECTS__ */ (...columns: string[]): readonly string[] => Object.freeze(columns);

/**
 * Each replicated table's key columns, in order (server.md §3.1). Append-only: a table's key never
 * changes in place, and a new key is a new table. app_settings, team_bookmarks and brand_assets are
 * replicated from 9b on (catalogue-privacy.md §3.4 and §3.5).
 */
export const PROTOCOL_KEYS: Readonly<Record<string, readonly string[]>> = /* @__PURE__ */ Object.freeze({
  teams: key("id"),
  patches: key("id"),
  champions: key("id"),
  champion_skins: key("champion_id", "num"),
  players: key("id"),
  users: key("id"),
  player_champion_pools: key("id"),
  player_role_pools: key("player_id", "role", "champion_id"),
  riot_accounts: key("id"),
  account_matches: key("account_id", "match_id"),
  account_mastery: key("account_id", "champion_id"),
  account_champion_history: key("account_id", "champion_id", "role", "queue_group", "patch"),
  rank_snapshots: key("id"),
  lineups: key("id"),
  lineup_slots: key("lineup_id", "role"),
  lineup_substitutes: key("lineup_id", "role"),
  app_settings: key("key"),
  team_bookmarks: key("id"),
  brand_assets: key("kind"),
});

/**
 * Where a copy is in the change log, and whose copy it is (server.md §3.1 and §3.3). On the wire,
 * `"<xid>.<id>.<e8>.<u8>"`: the numbers in decimal, the tags as they are.
 */
export interface SyncCursor {
  /** The entry's transaction id: an xid8, 0 to 2^64 − 1. */
  xid: bigint;
  /** The entry's id in sync_log, 0 to 2^63 − 1; 0 for a horizon. */
  id: bigint;
  /** The database: the first 8 base64url characters of sha256(epoch uuid). */
  e8: string;
  /** The member in that database: the first 8 base64url characters of sha256(epoch uuid ‖ ":" ‖ userId). */
  u8: string;
}

const XID_MAX = 2n ** 64n - 1n;
const ID_MAX = 2n ** 63n - 1n;
const TAG = /^[A-Za-z0-9_-]{8}$/;
/** The canonical decimal only: no sign, no leading zero, no other digits than 0 to 9. */
const DECIMAL = /^(?:0|[1-9][0-9]*)$/;
const CURSOR = /^(0|[1-9][0-9]{0,19})\.(0|[1-9][0-9]{0,18})\.([A-Za-z0-9_-]{8})\.([A-Za-z0-9_-]{8})$/;

function isCursor(value: SyncCursor): boolean {
  const { xid, id, e8, u8 } = value;
  return typeof xid === "bigint" && typeof id === "bigint" && xid >= 0n && xid <= XID_MAX && id >= 0n && id <= ID_MAX && typeof e8 === "string" && TAG.test(e8) && typeof u8 === "string" && TAG.test(u8);
}

/** A cursor's text. RangeError for one parseCursor would refuse. */
export function encodeCursor(cursor: SyncCursor): string {
  if (!isCursor(cursor)) throw new RangeError("not a sync cursor");
  return `${cursor.xid}.${cursor.id}.${cursor.e8}.${cursor.u8}`;
}

/**
 * A cursor's parts, or null for anything else: another form (protocol 1's two parts, a sealed
 * certification cursor), a number out of range or not written canonically, a tag that is not 8
 * base64url characters, or a value that is not a string.
 */
export function parseCursor(value: unknown): SyncCursor | null {
  if (typeof value !== "string") return null;
  const m = CURSOR.exec(value);
  if (!m) return null;
  const xid = BigInt(m[1]!);
  const id = BigInt(m[2]!);
  return xid <= XID_MAX && id <= ID_MAX ? { xid, id, e8: m[3]!, u8: m[4]! } : null;
}

/**
 * Where `a` stands against `b` in the change log: -1 before, 0 at, 1 after. "unknown" unless both
 * are cursors with the same `e8` and `u8`, so cursors of another database or member never compare,
 * whatever their numbers say; nor does a missing, malformed or sealed one.
 */
export function compareCursor(a: SyncCursor | string | null | undefined, b: SyncCursor | string | null | undefined): -1 | 0 | 1 | "unknown" {
  const x = typeof a === "string" ? parseCursor(a) : a && isCursor(a) ? a : null;
  const y = typeof b === "string" ? parseCursor(b) : b && isCursor(b) ? b : null;
  if (!x || !y || x.e8 !== y.e8 || x.u8 !== y.u8) return "unknown";
  if (x.xid !== y.xid) return x.xid < y.xid ? -1 : 1;
  if (x.id !== y.id) return x.id < y.id ? -1 : 1;
  return 0;
}

const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** The first 8 base64url characters of sha256(text's UTF-8): the digest's first 6 bytes, 6 bits a character. */
async function tag8(text: string): Promise<string> {
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  let out = "";
  for (let i = 0; i < 6; i += 3) {
    const n = (digest[i]! << 16) | (digest[i + 1]! << 8) | digest[i + 2]!;
    out += BASE64URL[n >>> 18]! + BASE64URL[(n >>> 12) & 63]! + BASE64URL[(n >>> 6) & 63]! + BASE64URL[n & 63]!;
  }
  return out;
}

/** A cursor's identity in the database whose epoch is `epoch`, for the member `userId`. */
export async function identityTags(epoch: string, userId: string): Promise<{ e8: string; u8: string }> {
  const [e8, u8] = await Promise.all([tag8(epoch), tag8(`${epoch}:${userId}`)]);
  return { e8, u8 };
}

/**
 * The cursor (h, 0) of that database and member: a start's cursor, an answer's horizon, a write's
 * cursor (server.md §3.6 and §3.10). `h` is an xid8, as a bigint or its decimal text; RangeError otherwise.
 */
export async function cursorFrom(h: bigint | string, epoch: string, userId: string): Promise<string> {
  const xid = typeof h === "bigint" ? h : DECIMAL.test(h) ? BigInt(h) : -1n;
  if (xid < 0n || xid > XID_MAX) throw new RangeError("not a transaction id");
  return encodeCursor({ xid, id: 0n, ...(await identityTags(epoch, userId)) });
}
