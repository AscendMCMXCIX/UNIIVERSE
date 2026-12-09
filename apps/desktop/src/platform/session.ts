/*
  Authentication in the desktop. Replaces src/server/auth/session.ts in the desktop build, with the
  same exports, so every page, loader and guard the web app has runs unchanged.

  Who is signed in is decided by the server, never by this app: the desktop signs in through the
  UNIIVERSE server, which issues the session and returns the account's session record (role,
  capabilities, profile). The native shell keeps the session credential in the operating system's
  credential store; this module only holds the session record it was given (setDesktopSession), and
  every page and action guard reads it, as the web's guards read the cookie session. Accounts are
  always required: the web's "open" mode (an automatic local owner) never exists here. Anything the
  guards allow locally is still checked again by the server when a change is sent to it.
*/
import type { Db } from "@/server/db/types";
import type { UserRecord } from "@/server/repositories/users";
import { hasPermission, isOwner as isOwnerPerm, type Permission, type Session } from "@/server/auth/permissions";

export type { AccessRole, Session } from "@/server/auth/permissions";
export { hasPermission, canEditPlayer, isAdmin, describeAccess, ROLE_LABELS_USER } from "@/server/auth/permissions";

export type AuthMode = "accounts" | "setup" | "locked" | "open";

export const SESSION_COOKIE = "uniiverse_session";
export const GUEST_COOKIE = "uniiverse_guest";

let current: Session | null = null;
const listeners = new Set<(session: Session | null) => void>();

/** The session record the server returned at sign-in or at the last refresh; null when signed out. */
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

export function sessionFromUser(user: Pick<UserRecord, "id" | "role" | "displayName" | "playerId" | "username" | "hasPassword" | "mustChangePassword" | "setupCompletedAt"> & Partial<Pick<UserRecord, "capabilities" | "avatarVersion" | "teamMember" | "isAdmin">>): Session {
  return { userId: user.id, role: user.role, label: user.displayName, playerId: user.playerId, username: user.username, hasPassword: user.hasPassword, mustChangePassword: user.mustChangePassword, setupComplete: user.setupCompletedAt !== null, capabilities: user.capabilities, avatarVersion: user.avatarVersion ?? null, teamMember: user.teamMember ?? true, admin: user.role === "owner" || user.isAdmin === true };
}

export function needsSetup(session: Session | null): boolean {
  return !!session && (session.mustChangePassword || (!session.setupComplete && !!session.playerId));
}

export async function signIn(_db: Db, _user: Pick<UserRecord, "id">): Promise<string> {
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

export async function getAuthState(_db: Db): Promise<AuthState> {
  return { mode: "accounts", session: current };
}

export async function ensureLocalOwnerAccount(_db: Db): Promise<void> {}

export async function getSession(): Promise<Session | null> {
  return current;
}

export function isOwner(session: Session | null): boolean {
  return isOwnerPerm(session);
}

export class NotAuthorizedError extends Error {
  constructor(message = "You do not have permission to do that.") {
    super(message);
    this.name = "NotAuthorizedError";
  }
}

const SETUP_FIRST = "Finish your first-time setup (roles and champion pools) first.";

export async function requireSession(): Promise<Session> {
  const session = await getSession();
  if (!session) throw new NotAuthorizedError("Please sign in.");
  if (needsSetup(session)) throw new NotAuthorizedError(SETUP_FIRST);
  return session;
}

export async function requireSessionForSetup(): Promise<Session> {
  const session = await getSession();
  if (!session) throw new NotAuthorizedError("Please sign in.");
  return session;
}

export async function requireTeamMember(): Promise<Session> {
  const session = await requireSession();
  const { isTeamMember } = await import("@/server/auth/permissions");
  if (!isTeamMember(session)) throw new NotAuthorizedError("That is part of the team workspace, which this account does not use.");
  return session;
}

export async function requirePermission(permission: Permission): Promise<Session> {
  const session = await requireSession();
  if (!hasPermission(session, permission)) throw new NotAuthorizedError();
  return session;
}

export async function requireOwner(): Promise<Session> {
  const session = await requireSession();
  if (!isOwner(session)) throw new NotAuthorizedError("Only the Owner can do that.");
  return session;
}

export async function requireRiotAccountEditor(playerId: string): Promise<Session> {
  const session = await requireSession();
  const { canManageRiotAccounts } = await import("@/server/auth/permissions");
  if (!canManageRiotAccounts(session, playerId)) throw new NotAuthorizedError();
  await requireOpenableProfile(session, playerId);
  if (session.playerId !== playerId) {
    const [{ getAppDb }, { guardProfileAccount }] = await Promise.all([import("./bootstrap"), import("@/server/auth/account-admin")]);
    await guardProfileAccount(await getAppDb(), session.userId, playerId, "change the Riot accounts of");
  }
  return session;
}

export async function requirePlayerEditor(playerId: string): Promise<Session> {
  const session = await requireSession();
  const { canEditPlayer } = await import("@/server/auth/permissions");
  if (!canEditPlayer(session, playerId)) throw new NotAuthorizedError();
  await requireOpenableProfile(session, playerId);
  return session;
}

export async function requireOpenableProfile(session: Session, playerId: string): Promise<void> {
  const [{ getAppDb }, { mayOpenProfile, PROFILE_NOT_FOUND }] = await Promise.all([import("./bootstrap"), import("@/server/auth/profile-access")]);
  if (!(await mayOpenProfile(await getAppDb(), session, playerId))) throw new NotAuthorizedError(PROFILE_NOT_FOUND);
}

export function authMode(): "open" | "password" | "locked" {
  return "password";
}
