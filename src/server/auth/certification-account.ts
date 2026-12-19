import { randomInt } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { auditEvents, certificationWindows, sessions, users } from "@/server/db/schema";
import type { AuditAction } from "@/domain/audit";
import { formatDateTime } from "@/lib/format";
import { safeDetails, type AuditActor } from "@/server/audit/log";
import { findUserByUsername, UserError } from "@/server/repositories/users";
import { SESSION_MAX_AGE_MS } from "./config";
import { hashPassword } from "./password";
import { CERTIFICATION_RIGHTS } from "./permissions";
import { detachEndedNotes, endAccountSessions } from "./sessions";

/*
  The certification account (ADR 0021's D2; docs/2.0/PLAN.md, phase 8, 8z; the design filed by 8x as
  docs/2.0/CERTIFICATION.md): the one account Microsoft's testers sign in to the desktop app with,
  while a submission is in certification. One row of users, marked certification (migration 0077),
  which users_certification_plain keeps a plain member with no rights, profile, preset, group,
  temporary password or password_hash of its own, and users_one_certification_idx keeps alone.

    - Its rights are fixed in code (CERTIFICATION_RIGHTS, permissions.ts), its session too
      (session-record.ts): the four views, never an administrator.
    - Its password is its window's: certification_windows holds one row at most, with the hash of a
      random password made for that window, when it opened and when it ends, 7 days after (from the
      database's clock), extended by 7 days at a time up to 21. Between windows the account is
      inactive and has no password at all. 1.0 never reads the window, so after a rollback it can
      never sign the account in.
    - It signs in on the desktop alone, and only against an open window's hash (auth/sign-in.ts);
      the website treats it as an inactive account. Its desktop sessions resolve only while the
      window is open (session-state.ts); once it has ended, its tokens are told account-ended
      (sessions.ts, accountEnded), before the housekeeping closes it.
    - The Owner creates it, switches it on (a window), extends the window and switches it off, from
      the web panel alone (actions/certification.ts, NOT_ON_DESKTOP): switching on shows the
      password once, in the notes for Partner Center (src/lib/certification-notes.ts). The daily
      housekeeping closes an ended window (jobs/integrity.ts). Admin's other changes refuse it
      (guardKeptAccount, auth/account-admin.ts); deleting it is allowed.
    - Each change takes the account's row FOR UPDATE first, the order every other path that ends an
      account's sessions takes (sessions.ts, endAccountSessions) and the desktop's locked sign-in too,
      which then reads the window FOR SHARE. So a sign-in racing a close either commits first, and the
      close notes its session, or waits and finds no open window.
    - Each change is recorded in the activity log in the same transaction, never with the password,
      so the change and its record commit together or not at all.

  Nothing here logs, and nothing makes a request to Riot.
*/

export { CERTIFICATION_RIGHTS };

export const CERTIFICATION_USERNAME = "certification";
export const CERTIFICATION_DISPLAY_NAME = "Certification";
/** A window's length when it opens, and each extension. */
export const WINDOW_DAYS = 7;
/** The longest a window can last, from its opening (certification_windows_check holds the same bound). */
export const WINDOW_MAX_DAYS = 21;
/** 32 characters without look-alikes (no 0, O, 1 or I): 5 bits each. */
export const CERTIFICATION_PASSWORD_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
/** What the account's own changes answer, should one ever reach the server (the desktop's action call refuses each first). */
export const CERTIFICATION_VIEW_ONLY = "This account can only view. Nothing was changed.";
/** What Admin's other changes answer for this account (guardKeptAccount). */
export const CERTIFICATION_KEPT = "This is the certification account: manage it in its own panel. Nothing was changed.";
/** Why a window closed: the Owner's "Switch off now", or its end time passing (the housekeeping, or the next "Switch on"). */
export type CertificationCloseReason = "owner" | "expired";

/** The housekeeping's name in the activity log (src/domain/job-names.ts). */
const HOUSEKEEPING: AuditActor = { userId: null, username: "Housekeeping" };
const NO_ACCOUNT = "There is no certification account yet: create it first. Nothing was changed.";

/** The certification account, as its record or its session marks it. */
export function isCertificationAccount(user: { certification?: boolean | null } | null | undefined): boolean {
  return user?.certification === true;
}

/**
 * A window's password: 20 characters from CERTIFICATION_PASSWORD_ALPHABET (100 bits), in four groups of
 * five joined by dashes (XXXXX-XXXXX-XXXXX-XXXXX), stored and checked exactly as shown.
 */
export function certificationPassword(): string {
  const groups: string[] = [];
  for (let g = 0; g < 4; g++) {
    let group = "";
    for (let i = 0; i < 5; i++) group += CERTIFICATION_PASSWORD_ALPHABET[randomInt(CERTIFICATION_PASSWORD_ALPHABET.length)];
    groups.push(group);
  }
  return groups.join("-");
}

interface LockedAccount {
  id: string;
  username: string;
  isActive: boolean;
}

/** The account's row, locked FOR UPDATE until the transaction ends; null when there is none. */
async function lockAccount(tx: Db): Promise<LockedAccount | null> {
  const [row] = await tx.select({ id: users.id, username: users.username, isActive: users.isActive }).from(users).where(eq(users.certification, true)).for("update");
  return row ?? null;
}

interface WindowRow {
  endsAt: Date;
  /** Whether it is open now, by the database's clock. */
  open: boolean;
}

/** The account's window, read under the account's lock: null when it has none. */
async function windowOf(tx: Db, userId: string): Promise<WindowRow | null> {
  const [row] = await tx.select({ endsAt: certificationWindows.endsAt, open: sql<boolean>`${certificationWindows.endsAt} > now()` }).from(certificationWindows).where(eq(certificationWindows.userId, userId));
  return row ? { endsAt: row.endsAt, open: row.open === true } : null;
}

/**
 * The change's record in the activity log, in its transaction: a failed write rolls the change back
 * (recordAudit, which never throws, would leave a failed statement that turns the commit into a
 * rollback on PostgreSQL, while the caller reports success). Never the password: its details are an
 * end time or a reason, through safeDetails all the same.
 */
async function audit(tx: Db, actor: AuditActor, action: AuditAction, account: Pick<LockedAccount, "id" | "username">, details: Record<string, string | number | boolean | null> = {}): Promise<void> {
  await tx.insert(auditEvents).values({ actorUserId: actor.userId, actorName: actor.username, action, targetType: "user", targetId: account.id, targetName: account.username, details: safeDetails(details) });
}

/** Whether a database error is a unique index's refusal (two creations at once). */
function uniqueViolation(error: unknown): boolean {
  for (let at: unknown = error, depth = 0; at && depth < 5; at = (at as { cause?: unknown }).cause, depth++) {
    if ((at as { code?: unknown }).code === "23505") return true;
  }
  return false;
}

const EXISTS = "The certification account already exists. Nothing was changed.";

/**
 * Creates the account, switched off: inactive, with no window and no password, its setup complete,
 * no profile, no rights of its own (custom capabilities [], which grants nothing). Refused when it
 * exists, or when another account holds its username.
 */
export async function createCertificationAccount(db: Db, actor: AuditActor): Promise<{ userId: string; username: string }> {
  try {
    return await db.transaction(async (tx) => {
      // The username's holder first, told apart by its mark: a creation that commits between two
      // reads (each its own snapshot) is then still the account that exists, never "another account".
      const holder = await findUserByUsername(tx, CERTIFICATION_USERNAME);
      if (holder) throw new UserError(holder.certification === true ? EXISTS : `Another account has the username ${CERTIFICATION_USERNAME}: rename it first. Nothing was changed.`);
      const [existing] = await tx.select({ id: users.id }).from(users).where(eq(users.certification, true));
      if (existing) throw new UserError(EXISTS);
      const [row] = await tx
        .insert(users)
        .values({ username: CERTIFICATION_USERNAME, displayName: CERTIFICATION_DISPLAY_NAME, passwordHash: null, role: "player", playerId: null, isActive: false, mustChangePassword: false, temporaryPasswordExpiresAt: null, setupCompletedAt: new Date(), permissionPresetId: null, customCapabilities: [], accessGroups: [], isAdmin: false, certification: true })
        .returning({ id: users.id, username: users.username });
      await audit(tx, actor, "certification.created", row!);
      return { userId: row!.id, username: row!.username };
    });
  } catch (error) {
    // Two creations at once: the second meets the first's row in one of the unique indexes.
    if (uniqueViolation(error)) throw new UserError(EXISTS);
    throw error;
  }
}

/**
 * "Switch on for certification": a new window, with a new password, for 7 days from now by the
 * database's clock. One transaction: the account's row locked; an ended window not yet closed is
 * closed first (reason expired); an open one refuses; every session of the account from before ends,
 * noted, and the notes lose the account's id, so a PC still holding a token from an earlier window is
 * told account-ended and removes that copy; the account active; the window's row with the password's
 * hash, never users.password_hash; the record. Returns the password, once: it is kept nowhere else.
 */
export async function openCertificationWindow(db: Db, actor: AuditActor): Promise<{ username: string; password: string; endsAt: Date }> {
  // Made before the transaction, so the account's row is held no longer than the writes take.
  const password = certificationPassword();
  const passwordHash = await hashPassword(password);
  return db.transaction(async (tx) => {
    const account = await lockAccount(tx);
    if (!account) throw new UserError(NO_ACCOUNT);
    const window = await windowOf(tx, account.id);
    if (window?.open) throw new UserError(`It is already on until ${formatDateTime(window.endsAt)}. Switch it off first to get a new password.`);
    // Ended, but the housekeeping has not closed it yet: closed now, as it would close it.
    if (window) await closeCertificationWindow(tx, actor, "expired");
    // None is left after a close; one is if a window's row went by SQL while the account stayed active.
    await endAccountSessions(tx, account.id);
    await detachEndedNotes(tx, account.id);
    await tx.update(users).set({ isActive: true, updatedAt: new Date() }).where(eq(users.id, account.id));
    const [opened] = await tx
      .insert(certificationWindows)
      .values({ userId: account.id, passwordHash, openedAt: sql`now()`, endsAt: sql`now() + ${WINDOW_DAYS}::double precision * interval '1 day'` })
      .returning({ endsAt: certificationWindows.endsAt });
    await audit(tx, actor, "certification.opened", account, { endsAt: opened!.endsAt.toISOString() });
    return { username: account.username, password, endsAt: opened!.endsAt };
  });
}

/**
 * "Extend by 7 days", only while the window is open: its end moves 7 days later, at most to 21 days
 * after it opened, in one statement on the locked row; the same password and the same window, so the
 * testers' sign-in is unchanged. Refused when it is off, has ended, or is already at 21 days.
 */
export async function extendCertificationWindow(db: Db, actor: AuditActor): Promise<{ endsAt: Date }> {
  return db.transaction(async (tx) => {
    const account = await lockAccount(tx);
    if (!account) throw new UserError(NO_ACCOUNT);
    const window = await windowOf(tx, account.id);
    if (!window) throw new UserError("It is off: switch it on for certification first. Nothing was changed.");
    if (!window.open) throw new UserError(`Its window ended on ${formatDateTime(window.endsAt)}: switch it off and on for a new one. Nothing was changed.`);
    const [row] = await tx
      .update(certificationWindows)
      .set({ endsAt: sql`least(${certificationWindows.endsAt} + ${WINDOW_DAYS}::double precision * interval '1 day', ${certificationWindows.openedAt} + ${WINDOW_MAX_DAYS}::double precision * interval '1 day')` })
      .where(and(eq(certificationWindows.userId, account.id), sql`${certificationWindows.endsAt} < ${certificationWindows.openedAt} + ${WINDOW_MAX_DAYS}::double precision * interval '1 day'`))
      .returning({ endsAt: certificationWindows.endsAt });
    if (!row) throw new UserError(`It is already at the longest window, ${WINDOW_MAX_DAYS} days. Switch it off and on for a new one.`);
    await audit(tx, actor, "certification.extended", account, { endsAt: row.endsAt.toISOString() });
    return { endsAt: row.endsAt };
  });
}

/**
 * Switches it off: "Switch off now" (reason owner), or an ended window's close (reason expired: the
 * housekeeping's, or the next "Switch on"'s). One transaction: the account's row locked; the account
 * inactive; every session of it ended, each desktop one noted, so its PCs are told account-ended;
 * the window's row deleted, and its password's hash with it; the record, with the reason.
 * Idempotent: an account already off, or none, changes nothing and records nothing. An expired close
 * leaves an open window alone (one switched on or extended since its end was read).
 */
export async function closeCertificationWindow(db: Db, actor: AuditActor, reason: CertificationCloseReason): Promise<{ closed: boolean }> {
  return db.transaction(async (tx) => {
    const account = await lockAccount(tx);
    if (!account) return { closed: false };
    const window = await windowOf(tx, account.id);
    if (reason === "expired" && window?.open) return { closed: false };
    if (!window && !account.isActive) return { closed: false };
    await tx.update(users).set({ isActive: false, updatedAt: new Date() }).where(eq(users.id, account.id));
    await endAccountSessions(tx, account.id);
    await tx.delete(certificationWindows).where(eq(certificationWindows.userId, account.id));
    // The reason alone: how many sessions ended stays on the server, as for "Sign out everywhere" (audit-sentence.test.ts).
    await audit(tx, actor, "certification.closed", account, { reason });
    return { closed: true };
  });
}

/** The daily housekeeping (jobs/integrity.ts): closes an ended window, as the Owner's close does, with the reason expired. Returns how many it closed (0 or 1). */
export async function closeExpiredCertificationWindows(db: Db): Promise<number> {
  const ended = await db.select({ userId: certificationWindows.userId }).from(certificationWindows).where(sql`${certificationWindows.endsAt} <= now()`);
  if (ended.length === 0) return 0;
  return (await closeCertificationWindow(db, HOUSEKEEPING, "expired")).closed ? 1 : 0;
}

/** What Admin → People shows of the account: off, on until its end, or ended and waiting for the housekeeping, and its live desktop sessions. */
export interface CertificationView {
  state: "off" | "on" | "ended";
  /** The window's end (on or ended), as an ISO time. */
  endsAt: string | null;
  /** Desktop sessions of the account still live (within their 24 hours). */
  liveDesktopSessions: number;
}

/** The panel's view of the account (listAccountViews): its window as getUser read it, and its live desktop sessions counted. */
export async function certificationView(db: Db, account: { id: string; certificationWindow: { endsAt: Date; open: boolean } | null }): Promise<CertificationView> {
  const window = account.certificationWindow;
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(sessions)
    .where(and(eq(sessions.userId, account.id), eq(sessions.client, "desktop"), sql`${sessions.expiresAt} > now()`, sql`${sessions.createdAt} > now() - ${SESSION_MAX_AGE_MS}::double precision * interval '1 millisecond'`));
  return { state: !window ? "off" : window.open ? "on" : "ended", endsAt: window ? window.endsAt.toISOString() : null, liveDesktopSessions: Number(row?.n ?? 0) };
}
