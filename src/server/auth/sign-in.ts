import { eq, sql } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { certificationWindows, users } from "@/server/db/schema";
import { explainLoginFailure } from "@/domain/login-messages";
import { authenticate, getUser } from "@/server/repositories/users";
import { claimAttempt, clearFailures, throttleKey } from "./throttle";
import { createSession, type SessionClient } from "./sessions";
import { sessionFromUser } from "./session-record";
import type { Session } from "./permissions";

/*
  The sign-in core, shared by the website's sign-in (src/server/actions/auth.ts) and the desktop's
  (docs/2.0/PLAN.md, phase 8; server design §3.7), and the password change's attempt limit:
    - attemptSignIn checks a username and a password exactly as the website always has: the attempt
      is claimed on the throttle before the password is checked, an account that cannot sign in is
      checked against the stand-in hash, and a failure waits 400 ms and gets one message;
    - createSessionForSignIn opens the session only if the password just checked is still the
      account's and the account may still sign in, in one transaction that holds the account's row,
      so a password change, a withdrawn temporary password, a deactivation or a deletion that races the
      sign-in either waits for it (and its revocation ends the new session) or refuses it.
  The certification account (auth/certification-account.ts; PLAN-phase8 8z) signs in on the desktop
  alone, against its open window's hash alone: the website's check treats it as an inactive account,
  whatever the password, and the opening reads its window FOR SHARE after its row, so a close that
  races the sign-in is waited for, or waits, as a deactivation is.
  Not a "use server" module: every export of one becomes an action anyone can call.
*/

/** The client's address an attempt counts against: the first x-forwarded-for entry, else x-real-ip. */
export function clientIp(headers: Pick<Headers, "get">): string | null {
  return headers.get("x-forwarded-for")?.split(",")[0]?.trim() || headers.get("x-real-ip") || null;
}

/** The throttle's refusal, in whole minutes rounded up. */
export function tooManyAttempts(waitSeconds: number): string {
  return `Too many failed attempts. Try again in ${Math.ceil(waitSeconds / 60)} minute${waitSeconds > 60 ? "s" : ""}.`;
}

/** The account whose password was just checked: its row as read for the check, with the hash that was verified. */
export type SignedInUser = NonNullable<Awaited<ReturnType<typeof authenticate>>>;

export type SignInRefusal =
  | { ok: false; code: "throttled"; message: string; retryAfter: number }
  | { ok: false; code: "incomplete" | "credentials"; message: string };

/**
 * Username and password, as the website's sign-in has always checked them. Failures are counted per
 * username and address, and per address alone, before the password is checked, so parallel attempts
 * cannot all slip through; a refused attempt checks nothing. Every account that cannot sign in (unknown,
 * inactive, without a password) gets the answer a wrong password gets, after the same check and the same
 * 400 ms. `retryAfter` is in seconds. `client` is where the session would open, the website unless the
 * desktop's sign-in says so: the certification account can sign in on the desktop alone.
 */
export async function attemptSignIn(db: Db, input: { username: string; password: string; ip: string | null; client?: SessionClient }): Promise<{ ok: true; user: SignedInUser } | SignInRefusal> {
  const { username, password, ip } = input;
  const keys = [throttleKey(username, ip), throttleKey("*", ip)];
  // Counted before the password is checked, so parallel attempts cannot all slip through.
  const attempt = await claimAttempt(db, keys);
  if (attempt.wait > 0) return { ok: false, code: "throttled", message: tooManyAttempts(attempt.wait), retryAfter: attempt.wait };
  if (!username.trim() || !password) {
    await attempt.withdraw(); // nothing was tried
    return { ok: false, code: "incomplete", message: "Enter your username and your password." };
  }
  const user = await authenticate(db, username, password, new Date(), input.client ?? "web").catch(async (err: unknown) => {
    await attempt.withdraw(); // an error is not a wrong guess
    throw err;
  });
  if (!user) {
    // The attempt's rows stay: they are this failure.
    await new Promise((r) => setTimeout(r, 400));
    return { ok: false, code: "credentials", message: explainLoginFailure(username) };
  }
  await attempt.withdraw();
  await clearFailures(db, keys[0]!);
  return { ok: true, user };
}

/**
 * Opens a session only if the password just checked is still the account's, and the account may still
 * sign in: null otherwise, with nothing written. One transaction:
 *   1. the account's row, read by its id alone and locked FOR SHARE: it must exist and be active, hold the
 *      very hash that was verified, and not hold a temporary password at or past its expiry. For the
 *      certification account, a desktop session alone, and the hash is its window's: the window's row,
 *      read FOR SHARE after the account's, must be open and hold the very hash that was verified (the
 *      account's own row never holds one);
 *   2. the session's row (its token's hash, never the token);
 *   3. the session's snapshot, built from the account as the website builds it.
 * A change of the account that commits first is waited for, then read, and refuses the opening. One that
 * comes after waits for this commit, and its revocation ends the new session. The lock is the account's row
 * alone, FOR SHARE, which every path that ends an account's sessions takes first, FOR NO KEY UPDATE, or
 * waits for (auth/sessions.ts, endAccountSessions), so no wait can go round in a cycle. Anything that
 * throws rolls the row back.
 */
export async function createSessionForSignIn(db: Db, user: { id: string; passwordHash: string | null }, o: { client: SessionClient; userAgent: string | null; now?: Date }): Promise<{ token: string; expiresAt: Date; session: Session } | null> {
  const now = o.now ?? new Date();
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ passwordHash: users.passwordHash, isActive: users.isActive, mustChangePassword: users.mustChangePassword, temporaryPasswordExpiresAt: users.temporaryPasswordExpiresAt, certification: users.certification })
      .from(users)
      .where(eq(users.id, user.id))
      .for("share");
    if (!row || !row.isActive) return null;
    let hash = row.passwordHash;
    if (row.certification === true) {
      if (o.client !== "desktop") return null;
      const [window] = await tx
        .select({ passwordHash: certificationWindows.passwordHash, open: sql<boolean>`${certificationWindows.endsAt} > now()` })
        .from(certificationWindows)
        .where(eq(certificationWindows.userId, user.id))
        .for("share");
      if (!window || window.open !== true) return null;
      hash = window.passwordHash;
    }
    if (hash === null || hash !== user.passwordHash) return null;
    if (row.mustChangePassword && row.temporaryPasswordExpiresAt && row.temporaryPasswordExpiresAt <= now) return null;
    const { token, expiresAt } = await createSession(tx, user.id, { client: o.client, userAgent: o.userAgent, now });
    const account = await getUser(tx, user.id);
    if (!account) throw new Error("The account was not found while its session was opened.");
    return { token, expiresAt, session: sessionFromUser(account) };
  });
}
