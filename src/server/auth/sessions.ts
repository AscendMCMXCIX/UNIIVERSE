import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, inArray, isNull, lt, lte, ne, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { certificationWindows, endedDesktopSessions, sessions, users } from "@/server/db/schema";
import { CHANGE_LOG_RETENTION_DAYS, HIDDEN_COPY_MAX_DAYS } from "@/sync/protocol";
import { SESSION_MAX_AGE_MS, SESSION_TOUCH_INTERVAL_MS } from "./config";
import { DESKTOP_TOKEN_PREFIX, SESSION_TOKEN_PREFIX, looksLikeDesktopToken, looksLikeSessionToken, tokenClient, type SessionClient } from "./token-shape";

export { DESKTOP_TOKEN_PREFIX, SESSION_TOKEN_PREFIX, looksLikeDesktopToken, looksLikeSessionToken, tokenClient, type SessionClient } from "./token-shape";

/**
 * Server-side sessions. The browser (or the desktop's shell) only ever holds a random token; the
 * database stores its SHA-256 hash, so neither a database leak nor a log line can be replayed. Logout
 * deletes the row, a password change deletes every row of that user, and expiry is checked on each
 * read. Every session ends 24 hours after sign-in, whatever its stored expiry (rows from before the
 * 24-hour rule carried 30 or 365 days).
 *
 * Two kinds (token-shape.ts): a website session ("s1.", client NULL) and a desktop session ("d1.",
 * client 'desktop'). A token is only ever looked up among the rows of its own kind. Every desktop row
 * the server deletes, but by that PC's own sign-out (endDesktopSession), leaves a note in
 * ended_desktop_sessions, written in the same statement (docs/2.0/PLAN.md, phase 8, K3): the token's
 * hash, the account's id, and the end of the session's 24 hours, never the deletion's time, because a
 * PC's hidden time starts no later than that. The desktop's prelude asks accountEnded whether a token's
 * account has ended since. Web rows are never noted.
 */

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * client defaults to "web", so a forgotten option never mints a desktop token. The certification
 * account (auth/certification-account.ts; PLAN-phase8 8z) never holds a website session: asked for
 * one, this throws and inserts nothing. Its mark is set when the account is created and never changes.
 */
export async function createSession(db: Db, userId: string, options: { client?: SessionClient; userAgent?: string | null; now?: Date } = {}): Promise<{ token: string; expiresAt: Date }> {
  const now = options.now ?? new Date();
  const desktop = options.client === "desktop";
  if (!desktop) {
    const [account] = await db.select({ certification: users.certification }).from(users).where(eq(users.id, userId));
    if (account?.certification === true) throw new Error("The certification account never holds a website session.");
  }
  const token = `${desktop ? DESKTOP_TOKEN_PREFIX : SESSION_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  const expiresAt = new Date(now.getTime() + SESSION_MAX_AGE_MS);
  await db.insert(sessions).values({ userId, tokenHash: hashSessionToken(token), remember: false, userAgent: (options.userAgent ?? "").slice(0, 200), createdAt: now, lastSeenAt: now, expiresAt, client: desktop ? "desktop" : null });
  return { token, expiresAt };
}

/** Sessions created before this moment are over: everyone signs in again every 24 hours. */
function signInCutoff(now: Date): Date {
  return new Date(now.getTime() - SESSION_MAX_AGE_MS);
}

/** The rows of a kind: client = 'desktop' for the desktop's, client IS NULL for the website's. */
function ofKind(client: SessionClient): SQL {
  return client === "desktop" ? eq(sessions.client, "desktop") : isNull(sessions.client);
}

export interface SessionLookup {
  sessionId: string;
  userId: string;
  expiresAt: Date;
  /** When the session ends: its stored expiry, or 24 hours after sign-in, whichever comes first. It never moves (no renewal). */
  endsAt: Date;
}

/** Resolves a token to its live session of the token's own kind, bumping last-seen at most once per interval. */
export async function findSession(db: Db, token: string, now: Date = new Date()): Promise<SessionLookup | null> {
  const client = tokenClient(token);
  if (!client) return null;
  const [row] = await db
    .select({ id: sessions.id, userId: sessions.userId, expiresAt: sessions.expiresAt, createdAt: sessions.createdAt, lastSeenAt: sessions.lastSeenAt })
    .from(sessions)
    .where(and(eq(sessions.tokenHash, hashSessionToken(token)), ofKind(client), gt(sessions.expiresAt, now), gt(sessions.createdAt, signInCutoff(now))));
  if (!row) return null;
  if (now.getTime() - row.lastSeenAt.getTime() > SESSION_TOUCH_INTERVAL_MS) await db.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.id, row.id));
  const endsAt = new Date(Math.min(row.expiresAt.getTime(), row.createdAt.getTime() + SESSION_MAX_AGE_MS));
  return { sessionId: row.id, userId: row.userId, expiresAt: row.expiresAt, endsAt };
}

/** The website's sign-out: a website token's row alone (the browser's own jar, account-jar.ts). */
export async function revokeSession(db: Db, token: string): Promise<void> {
  if (!looksLikeSessionToken(token)) return;
  await db.delete(sessions).where(and(eq(sessions.tokenHash, hashSessionToken(token)), ofKind("web")));
}

/**
 * The desktop's own sign-out (`POST /api/desktop/session/end`): a desktop token's row, live or ended,
 * and no note, because the PC itself ended it. Returns the number of rows deleted.
 */
export async function endDesktopSession(db: Db, token: string): Promise<number> {
  if (!looksLikeDesktopToken(token)) return 0;
  const rows = await db.delete(sessions).where(and(eq(sessions.tokenHash, hashSessionToken(token)), ofKind("desktop"))).returning({ id: sessions.id });
  return rows.length;
}

/** The rows of a raw `execute`: `.rows` on PGlite, the result itself (an array) on postgres-js. */
const rowsOf = <T,>(result: unknown): T[] => ((result as { rows?: T[] }).rows ?? (result as T[])) as T[];

/**
 * Deletes the sessions `which` selects and notes each desktop row among them, in one statement
 * (PLAN-phase8 K3): its hash, its account's id and `ended_at` = the end of its 24 hours (its stored
 * expiry, or 24 hours after sign-in, whichever comes first). A note already there stays as it is.
 * Returns the number of rows deleted, of both kinds.
 */
async function deleteNoting(db: Db, which: SQL): Promise<number> {
  const [row] = rowsOf<{ deleted: number | string }>(
    await db.execute(sql`
      WITH gone AS (
        DELETE FROM ${sessions} WHERE ${which}
        RETURNING ${sessions.tokenHash} AS token_hash, ${sessions.userId} AS user_id, ${sessions.client} AS client, ${sessions.createdAt} AS created_at, ${sessions.expiresAt} AS expires_at
      ), noted AS (
        INSERT INTO ${endedDesktopSessions} (token_hash, user_id, ended_at)
        SELECT token_hash, user_id, least(expires_at, created_at + ${SESSION_MAX_AGE_MS}::double precision * interval '1 millisecond') FROM gone WHERE client = 'desktop'
        ON CONFLICT (token_hash) DO NOTHING
      )
      SELECT count(*)::int AS deleted FROM gone`),
  );
  return Number(row?.deleted ?? 0);
}

/** Signs the user out everywhere (password change, reset, withdrawal, "Sign out everywhere", recovery, the verify job), noting the desktop rows. */
export async function revokeAllSessions(db: Db, userId: string): Promise<number> {
  return deleteNoting(db, eq(sessions.userId, userId));
}

/**
 * Signs the user out of every device except the one holding `keepToken`, whichever kind it is (after
 * choosing a new password, or "Sign out of other devices"), noting the desktop rows it deletes.
 */
export async function revokeOtherSessions(db: Db, userId: string, keepToken: string | null | undefined): Promise<number> {
  const keep = keepToken && tokenClient(keepToken) ? hashSessionToken(keepToken) : null;
  return deleteNoting(db, keep ? and(eq(sessions.userId, userId), ne(sessions.tokenHash, keep))! : eq(sessions.userId, userId));
}

/**
 * Whether `token`'s session row is still there for the account, looked up among its own kind's rows as
 * findSession does: false once a revocation or the account's end deleted it, and for a token of neither
 * kind. The member's own new password requires it (repositories/users.ts, setOwnPassword).
 */
export async function sessionStillHeld(db: Db, userId: string, token: string): Promise<boolean> {
  const client = tokenClient(token);
  if (!client) return false;
  const [row] = await db.select({ id: sessions.id }).from(sessions).where(and(eq(sessions.userId, userId), eq(sessions.tokenHash, hashSessionToken(token)), ofKind(client)));
  return !!row;
}

/**
 * Signs the user out of every session begun at or before `before`, of both kinds, noting the desktop
 * rows it deletes (the verify job's raced sessions: jobs/verify-account.ts, endRacedSessions). Returns
 * the number of rows deleted.
 */
export async function revokeSessionsBegunBefore(db: Db, userId: string, before: Date): Promise<number> {
  return deleteNoting(db, and(eq(sessions.userId, userId), lte(sessions.createdAt, before))!);
}

/**
 * Where an account ends (deactivated, deleted or erased), inside the transaction that ends it (PLAN-phase8
 * K3): locks the account's row FOR NO KEY UPDATE, then deletes all its sessions, noting every desktop row
 * still there, live or ended. The lock comes first, the order the desktop's locked sign-in takes (its FOR
 * SHARE conflicts with this lock), so a sign-in racing the end either commits first and is noted here, or
 * waits and is refused; two ends of one account, and an end and the member's own new password
 * (repositories/users.ts, setOwnPassword), wait for each other the same way.
 * Not FOR UPDATE (RV-S3-C2): a revocation that locks nothing first (revokeAllSessions, revokeOtherSessions
 * and revokeSessionsBegunBefore above, the housekeeping's deleteEndedSessions) deletes its rows, then the
 * foreign key check of its notes takes FOR KEY SHARE on this row. FOR UPDATE would keep that check waiting
 * for the end while the end's DELETE waits for the rows the revocation deleted, a deadlock; FOR NO KEY
 * UPDATE lets the check through, the revocation commits, and the end's DELETE finds those rows gone. A
 * deletion's own DELETE of the account's row still waits for such a check to commit.
 */
export async function endAccountSessions(tx: Db, userId: string): Promise<number> {
  await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("no key update");
  return deleteNoting(tx, eq(sessions.userId, userId));
}

/**
 * A reactivation made for security (reactivateWithTemporaryPassword), inside its transaction, after the
 * new temporary password: the account's notes lose its id, so every desktop token from before the
 * reactivation, the member's own included, keeps being told the account ended. Returns how many.
 */
export async function detachEndedNotes(tx: Db, userId: string): Promise<number> {
  const rows = await tx.update(endedDesktopSessions).set({ userId: null }).where(eq(endedDesktopSessions.userId, userId)).returning({ tokenHash: endedDesktopSessions.tokenHash });
  return rows.length;
}

/**
 * Whether a desktop token's account has ended since its session did: true only for a "d1." token with
 * a note whose account id is gone (deleted, erased, or detached by a reactivation made for security, or
 * by the certification account's next window) or whose account is inactive. Also true for a "d1." token
 * whose own row is still there and belongs to the certification account with no open window, by the
 * database's clock (PLAN-phase8 8z): a window that has ended answers account-ended before the daily
 * housekeeping closes it and notes the row. The desktop's prelude alone asks, for a token with no live
 * session.
 */
export async function accountEnded(db: Db, token: string): Promise<boolean> {
  if (!looksLikeDesktopToken(token)) return false;
  const tokenHash = hashSessionToken(token);
  const [row] = await db
    .select({ userId: endedDesktopSessions.userId, active: users.isActive })
    .from(endedDesktopSessions)
    .leftJoin(users, eq(users.id, endedDesktopSessions.userId))
    .where(eq(endedDesktopSessions.tokenHash, tokenHash));
  if (row && (row.userId === null || row.active !== true)) return true;
  const [ended] = await db
    .select({ userId: sessions.userId })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .leftJoin(certificationWindows, and(eq(certificationWindows.userId, users.id), sql`${certificationWindows.endsAt} > now()`))
    .where(and(eq(sessions.tokenHash, tokenHash), eq(sessions.client, "desktop"), eq(users.certification, true), isNull(certificationWindows.userId)));
  return !!ended;
}

/** How long an ended session is kept before the daily housekeeping deletes it (privacy notice). */
export const ENDED_SESSION_KEEP_MS = 7 * 24 * 3_600_000;

/**
 * Deletes sessions that ended more than ENDED_SESSION_KEEP_MS ago, at most `limit` per call (the
 * daily housekeeping job runs it, so a backlog clears over a few days), noting the desktop rows among
 * them (an account can end weeks after a PC's last session, when that row is already gone). A session
 * ends at its expiry or 24 hours after sign-in, whichever comes first, and findSession refuses it from
 * then on, so deleting it later changes nothing for anyone signed in. Live sessions, and sessions that
 * ended within the week, are never touched.
 */
export async function deleteEndedSessions(db: Db, options: { now?: Date; limit?: number } = {}): Promise<number> {
  const now = options.now ?? new Date();
  const endedBefore = new Date(now.getTime() - ENDED_SESSION_KEEP_MS);
  const ended = or(lt(sessions.expiresAt, endedBefore), lt(sessions.createdAt, signInCutoff(endedBefore)));
  const batch = db.select({ id: sessions.id }).from(sessions).where(ended).limit(options.limit ?? 1000);
  return deleteNoting(db, inArray(sessions.id, batch));
}

/**
 * How long a note of an ended desktop session is kept: the hidden bound (ADR 0022, decision 5;
 * PLAN-phase8 K4), the smaller of HIDDEN_COPY_MAX_DAYS and the change log's retention. A PC's hidden copy
 * lasts no longer, so a note older than that has nothing left to reach.
 */
export const ENDED_NOTE_KEEP_MS = Math.min(HIDDEN_COPY_MAX_DAYS, CHANGE_LOG_RETENTION_DAYS) * 24 * 3_600_000;

/** Deletes notes whose session ended more than ENDED_NOTE_KEEP_MS ago, at most `limit` per call (the daily housekeeping). */
export async function deleteOldEndedNotes(db: Db, options: { now?: Date; limit?: number } = {}): Promise<number> {
  const now = options.now ?? new Date();
  const batch = db
    .select({ tokenHash: endedDesktopSessions.tokenHash })
    .from(endedDesktopSessions)
    .where(lt(endedDesktopSessions.endedAt, new Date(now.getTime() - ENDED_NOTE_KEEP_MS)))
    .limit(options.limit ?? 1000);
  const rows = await db.delete(endedDesktopSessions).where(inArray(endedDesktopSessions.tokenHash, batch)).returning({ tokenHash: endedDesktopSessions.tokenHash });
  return rows.length;
}

export async function countSessions(db: Db, userId: string): Promise<number> {
  const now = new Date();
  return (await db.select({ id: sessions.id }).from(sessions).where(and(eq(sessions.userId, userId), gt(sessions.expiresAt, now), gt(sessions.createdAt, signInCutoff(now))))).length;
}

export async function userExists(db: Db, userId: string): Promise<boolean> {
  const [row] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId));
  return !!row;
}
