/*
  Where the session comes from in the desktop: replaces src/server/auth/session-state.ts in the
  desktop build, with the same exports. The guards themselves are the web's own
  (src/server/auth/guards.ts), so every page, loader and guard runs unchanged.

  Who is signed in is decided by the server, never by this app. The desktop signs in through the
  UNIIVERSE server, which issues the session; the native shell keeps the session's token in the
  operating system's credential store. This module holds only a snapshot of the member
  (setDesktopSession): their identity and rights. The snapshot decides only what the device shows
  from what it already holds. Any change it allows is sent to the server, which runs the same guards
  again with the bearer session (docs/2.0/decisions/0012-desktop-action-call.md).

  Today the snapshot is set once, as the app starts (src/platform/start.ts): to nobody in the
  release build (src/platform/start-inputs.ts), and in the test flavor from the local demo
  database, for the account named by ?as= or else the local owner (src/testing/start-inputs.ts).
  Nothing refreshes or clears it. Phase 8 makes it the server's: sent at sign-in and refreshed with
  each sync (phase 9), cleared at sign-out and when the server refuses the session
  (docs/2.0/PLAN.md, phases 7 to 9). It cannot be worked out from the copy, which leaves out the
  columns the rights come from (custom capabilities, access groups, presets, a password still to
  change: src/sync/catalogue.ts).

  Accounts are always required: the web's "open" mode (an automatic local owner) never exists here.
*/
import type { Db } from "@/server/db/types";
import type { UserRecord } from "@/server/repositories/users";
import type { Session } from "@/server/auth/permissions";
import type { SessionClient } from "@/server/auth/token-shape";
import type { SignedInUser } from "@/server/auth/sign-in";
import type * as Web from "../../../../src/server/auth/session-state";
import type * as Self from "./session-state";

export type AuthMode = "accounts" | "setup" | "locked" | "open";

export const SESSION_COOKIE = "uniiverse_session";
export const GUEST_COOKIE = "uniiverse_guest";

let current: Session | null = null;
const listeners = new Set<(session: Session | null) => void>();

/** The server's snapshot of the signed-in member; null when signed out. */
export function setDesktopSession(session: Session | null): void {
  current = session;
  for (const listener of listeners) listener(session);
}

export function desktopSession(): Session | null {
  return current;
}

export function onDesktopSessionChange(listener: (session: Session | null) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Accounts are always required in the desktop. */
export function isProductionDeployment(): boolean {
  return true;
}

export function missingProductionSetup(): string[] {
  return [];
}

export async function signIn(_db: Db, _user: Pick<UserRecord, "id">): Promise<string> {
  throw new Error("The desktop signs in through the UNIIVERSE server, not locally");
}

export async function signInChecked(_db: Db, _user: Pick<SignedInUser, "id" | "passwordHash">): Promise<string | null> {
  throw new Error("The desktop signs in through the UNIIVERSE server, not locally");
}

export async function signOut(_db: Db): Promise<void> {
  setDesktopSession(null);
}

export async function clearSessionCookie(): Promise<void> {}

export interface AuthState {
  mode: AuthMode;
  session: Session | null;
}

/** Tokens are the server's to check; the desktop never holds one in its pages (the shell keeps it). */
export async function sessionForToken(_db: Db, _token: string | null | undefined, _client: SessionClient): Promise<Session | null> {
  return null;
}

/** The desktop's pages never end sessions themselves: that is an action, run on the server. */
export async function currentSessionToken(): Promise<string | null> {
  return null;
}

export async function getAuthState(_db: Db): Promise<AuthState> {
  return { mode: "accounts", session: current };
}

export async function ensureLocalOwnerAccount(_db: Db): Promise<void> {}

export async function getSession(): Promise<Session | null> {
  return current;
}

export function authMode(): "open" | "password" | "locked" {
  return "password";
}

/*
  The replacement must offer everything the web module does, with compatible types: checked when
  the desktop is type-checked (pnpm --dir apps/desktop typecheck), since the web's own modules are
  type-checked against the web module, not this one.
*/
type Provides<T extends typeof Web> = T;
export type ProvidesWebExports = Provides<typeof Self>;
