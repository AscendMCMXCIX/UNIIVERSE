import { cache } from "react";
import { cookies, headers } from "next/headers";
import type { Db } from "@/server/db/types";
import { countUsers, findUserByUsername, getUser } from "@/server/repositories/users";
import type { UserRecord } from "@/server/repositories/users";
import { randomToken } from "./password";
import { missingProductionSetup as missingProductionSetupFromEnv, requiresAccounts } from "./mode";
import { sessionCookieOptions } from "./config";
import { createSession, findSession, looksLikeSessionToken, tokenClient, type SessionClient } from "./sessions";
import { DEMO_MEMBER_PLAYER, DEMO_SETUP_USERNAMES, DEMO_VIEWER_COOKIE, demoViewerFromCookie, type DemoViewer } from "./demo-viewer";
import { eq } from "drizzle-orm";
import { signOutOfAll } from "./account-jar";
import { clearRemembered, readJarState, writeIdentity } from "./browser-accounts";
import { desktopRequest } from "./desktop-request";
import { sessionFromUser } from "./session-record";
import { createSessionForSignIn, type SignedInUser } from "./sign-in";
import type { Session } from "./permissions";

/**
 * Where the current session comes from, on the server: the web's cookie, or a desktop request's
 * bearer token (auth/desktop-request.ts). The guards that use it are shared (auth/guards.ts); the
 * desktop build replaces this one module with its own snapshot of its member
 * (apps/desktop/src/platform/session-state.ts).
 *
 * Every teammate has their own account, created by an admin together with their player profile,
 * and signs in with username + password. A new account (or an admin reset) gets a temporary
 * password that must be replaced at the next sign-in; until that and the first-time setup are
 * done, only /welcome is open: the app layout redirects there and requireSession /
 * requirePermission refuse every other action. Sessions live in the database
 * (auth/sessions.ts) and end 24 hours after sign-in; the browser holds an opaque HTTP-only
 * cookie. Signed-JWT cookies from before the sessions table are no longer accepted.
 *
 * Modes:
 *   - accounts: normal operation, login required.
 *   - setup:    production with no accounts yet → /setup creates the owner (guarded by the
 *               UNIIVERSE_ACCESS_PASSWORD bootstrap key).
 *   - locked:   production without a real database → /setup explains what to configure.
 *   - open:     local development with no real accounts → an automatic local owner session.
 */
export type AuthMode = "accounts" | "setup" | "locked" | "open";

export const SESSION_COOKIE = "uniiverse_session";
/** Local development only: browse as a visitor without an account instead of the automatic local owner. */
export const GUEST_COOKIE = "uniiverse_guest";
const LOCAL_OWNER_USERNAME = "local-owner";

/** True when accounts are required (any Vercel deployment, or production with a real database). */
export function isProductionDeployment(): boolean {
  return requiresAccounts();
}

/** Production is only usable with a real database and a session secret. */
export function missingProductionSetup(): string[] {
  return missingProductionSetupFromEnv();
}

/**
 * Starts a 24-hour session for an authenticated user and sets the cookie; returns its token. One
 * account per browser: any session this browser held before (and any the old cookie of remembered
 * accounts still names, see account-jar.ts) ends first.
 */
export async function signIn(db: Db, user: Pick<UserRecord, "id">): Promise<string> {
  // The desktop signs in through its own endpoint (phase 8) and never holds a browser session: one
  // started here would send its token to the device in a cookie (docs/2.0/decisions/0012-desktop-action-call.md).
  if (desktopRequest()) throw new Error("A desktop request cannot start a browser session.");
  await signOutOfAll(db, await readJarState());
  const h = await headers();
  const { token } = await createSession(db, user.id, { userAgent: h.get("user-agent") });
  const store = await cookies();
  store.set(SESSION_COOKIE, token, sessionCookieOptions());
  clearRemembered(store);
  writeIdentity(store, user.id);
  return token;
}

/**
 * The website's sign-in after a checked password (auth/sign-in.ts): the session opens only if that
 * password is still the account's and the account may still sign in, under the account's row lock
 * (createSessionForSignIn), so a password change, a withdrawn temporary password, a deactivation or a
 * deletion racing the sign-in either refuses it or ends the new session. Null when it may not: then
 * nothing changes, the browser's own sessions and cookies included. Otherwise as signIn: the browser's
 * earlier sessions end and the cookies are set; returns the token. signIn stays for the requests that
 * set the password themselves (first-owner setup, owner recovery).
 */
export async function signInChecked(db: Db, user: Pick<SignedInUser, "id" | "passwordHash">): Promise<string | null> {
  if (desktopRequest()) throw new Error("A desktop request cannot start a browser session.");
  const h = await headers();
  const opened = await createSessionForSignIn(db, user, { client: "web", userAgent: h.get("user-agent") });
  if (!opened) return null;
  await signOutOfAll(db, await readJarState());
  const store = await cookies();
  store.set(SESSION_COOKIE, opened.token, sessionCookieOptions());
  clearRemembered(store);
  writeIdentity(store, user.id);
  return opened.token;
}

/** Ends every session this browser holds, on the server and in its cookies. */
export async function signOut(db: Db): Promise<void> {
  // Nor can one end a browser session: it would read the request's cookies and answer the device
  // with cookies of its own. The desktop signs out through its shell (phase 8).
  if (desktopRequest()) throw new Error("A desktop request cannot end a browser session.");
  await signOutOfAll(db, await readJarState());
  const store = await cookies();
  store.set(SESSION_COOKIE, "", { path: "/", maxAge: 0 });
  clearRemembered(store);
  writeIdentity(store, null);
}

export async function clearSessionCookie(): Promise<void> {
  if (desktopRequest()) throw new Error("A desktop request has no browser session cookie to clear.");
  const store = await cookies();
  store.set(SESSION_COOKIE, "", { path: "/", maxAge: 0 });
  writeIdentity(store, null);
}

export interface AuthState {
  mode: AuthMode;
  session: Session | null;
}

/**
 * Whether an account's session resolves on a client: an active account, and the certification account
 * (auth/certification-account.ts; PLAN-phase8 8z) on the desktop alone, while its window is open by the
 * database's clock. A window that has ended but is not yet closed resolves nothing, before the
 * housekeeping closes it; the desktop's prelude then answers account-ended (auth/sessions.ts, accountEnded).
 */
function mayResolve(user: UserRecord | null, client: SessionClient): user is UserRecord {
  if (!user || !user.isActive) return false;
  if (user.certification) return client === "desktop" && user.certificationWindow?.open === true;
  return true;
}

/**
 * The session a token stands for: a token of the kind given (auth/token-shape.ts; anything else is
 * refused before any query), its row live (auth/sessions.ts) and its account active (mayResolve). The
 * web's cookie and the desktop's bearer token are checked the same way, each among its own kind's rows.
 */
export async function sessionForToken(db: Db, token: string | null | undefined, client: SessionClient): Promise<Session | null> {
  if (!token || tokenClient(token) !== client) return null;
  const found = await findSession(db, token);
  if (!found) return null;
  const user = await getUser(db, found.userId);
  return mayResolve(user, client) ? sessionFromUser(user) : null;
}

/**
 * Resolves the auth mode and the current session. Sessions are re-validated against the
 * sessions and users tables so logout, role changes and deactivation take effect immediately.
 *
 * A desktop request (auth/desktop-request.ts) is resolved outside React's cache(): its bearer token
 * alone decides, no cookie is read, and the session is looked up once per request and kept on the
 * request itself. The headers() probe first throws where request data cannot be read (inside
 * unstable_cache or "use cache", as the web's cookies() throws there), so a desktop member's session
 * never reaches a cached result. The website's state is memoised per render by cache(), as before.
 */
export async function getAuthState(db: Db): Promise<AuthState> {
  if (missingProductionSetup().length > 0) return { mode: "locked", session: null };
  const desktop = desktopRequest();
  if (desktop) {
    await headers();
    desktop.session ??= sessionForToken(db, desktop.token, "desktop");
    return { mode: "accounts", session: await desktop.session };
  }
  return webAuthState(db);
}

const webAuthState = cache(async function webAuthState(db: Db): Promise<AuthState> {
  return resolveWebAuthState(db);
});

async function resolveWebAuthState(db: Db): Promise<AuthState> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token && looksLikeSessionToken(token)) {
    const found = await findSession(db, token);
    if (found) {
      const user = await getUser(db, found.userId);
      if (mayResolve(user, "web")) return { mode: "accounts", session: sessionFromUser(user) };
      return { mode: "accounts", session: null };
    }
  }
  const total = await countUsers(db);
  if (isProductionDeployment()) {
    return { mode: total === 0 ? "setup" : "accounts", session: null };
  }
  // The in-memory demo only (demo-viewer.ts refuses every other configuration): a browser holding
  // the demo viewer cookie sees the pages as a member with a player profile, or as one of the
  // demo's members still in their first sign-in.
  const demo = demoViewerFromCookie(store.get(DEMO_VIEWER_COOKIE)?.value);
  if (demo) {
    // A viewer whose demo row is missing is signed out, never the automatic local owner (an administrator).
    return { mode: "accounts", session: await demoViewerSession(db, demo) };
  }
  // Local development: a browser holding the guest cookie is a visitor without an account (to
  // try the public pages). It can only take access away, so it needs no production guard.
  if (store.get(GUEST_COOKIE)?.value === "1") return { mode: "accounts", session: null };
  // Local development: an automatic owner session until real accounts exist.
  const local = await ensureLocalOwner(db);
  if (local) return { mode: "open", session: local };
  return { mode: "accounts", session: null };
}

/** The demo viewer's session (demo-viewer.ts; the caller has checked it is allowed here). */
async function demoViewerSession(db: Db, viewer: DemoViewer): Promise<Session | null> {
  if (viewer !== "member") {
    const row = await findUserByUsername(db, DEMO_SETUP_USERNAMES[viewer]);
    const user = row ? await getUser(db, row.id) : null;
    return mayResolve(user, "web") ? sessionFromUser(user) : null;
  }
  // A Standard Player whose profile is the demo's ADC, on the local owner's account row (so the
  // demo's account lists are unchanged): never an administrator.
  const owner = await findUserByUsername(db, LOCAL_OWNER_USERNAME);
  const { players } = await import("@/server/db/schema");
  const [player] = await db.select({ id: players.id }).from(players).where(eq(players.displayName, DEMO_MEMBER_PLAYER)).limit(1);
  if (!owner || !player) return null;
  return { userId: owner.id, role: "player", label: DEMO_MEMBER_PLAYER, playerId: player.id, username: owner.username, hasPassword: true, mustChangePassword: false, setupComplete: true, avatarVersion: owner.avatarVersion ?? null, teamMember: true, admin: false };
}

async function ensureLocalOwner(db: Db): Promise<Session | null> {
  // Local development only (never in production): a browser without a session cookie acts as
  // the automatic local owner, even once teammates have created real accounts locally.
  const existing = await findUserByUsername(db, LOCAL_OWNER_USERNAME);
  if (existing) return { userId: existing.id, role: existing.role, label: "Local owner (no login configured)", playerId: existing.playerId, username: existing.username, hasPassword: true, mustChangePassword: false, setupComplete: true, avatarVersion: existing.avatarVersion ?? null, localDev: true, admin: existing.role === "owner" || existing.isAdmin };
  const total = await countUsers(db);
  if (total > 0) return null;
  // Concurrent first requests may race here; the unique username index makes the insert idempotent.
  await createLocalOwnerIdempotent(db);
  const created = await findUserByUsername(db, LOCAL_OWNER_USERNAME);
  if (!created) return null;
  return { userId: created.id, role: "owner", label: "Local owner (no login configured)", playerId: null, username: created.username, hasPassword: true, mustChangePassword: false, setupComplete: true, localDev: true, admin: true };
}

/**
 * The local owner account, created now rather than on the first request. Demo data that adds
 * accounts of its own (members still in setup) calls it first, so local development stays open.
 */
export async function ensureLocalOwnerAccount(db: Db): Promise<void> {
  if (isProductionDeployment()) return;
  await createLocalOwnerIdempotent(db);
}

async function createLocalOwnerIdempotent(db: Db): Promise<void> {
  const { users } = await import("@/server/db/schema");
  const { hashPassword } = await import("./password");
  await db
    .insert(users)
    .values({ username: LOCAL_OWNER_USERNAME, displayName: "Local owner", passwordHash: await hashPassword(randomToken(16)), role: "owner" })
    .onConflictDoNothing();
}

/**
 * The token of the session making this request: a desktop request's bearer token, or the browser's
 * cookie. Used to keep this device signed in when an account's other sessions end (a new password,
 * "sign out other devices"), so the desktop is kept as a browser is.
 */
export async function currentSessionToken(): Promise<string | null> {
  const desktop = desktopRequest();
  if (desktop) {
    // In request scope only, as getAuthState's desktop branch.
    await headers();
    return desktop.token;
  }
  return (await cookies()).get(SESSION_COOKIE)?.value ?? null;
}

export async function getSession(): Promise<Session | null> {
  const { getAppDb } = await import("@/server/bootstrap");
  const db = await getAppDb();
  return (await getAuthState(db)).session;
}

/** Sync-only mode check for places that cannot touch the database (kept for the proxy). */
export function authMode(): "open" | "password" | "locked" {
  if (missingProductionSetup().length > 0) return "locked";
  return isProductionDeployment() ? "password" : "open";
}
