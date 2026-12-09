import { getSession } from "./session-state";
import { needsSetup } from "./session-record";
import { hasPermission, isOwner as isOwnerPerm, type Permission, type Session } from "./permissions";

/*
  The session guards: who may do what, decided from the current session wherever it came from
  (auth/session-state.ts). One implementation for the web (the cookie session), for the desktop's
  requests to the server (the bearer session) and for the desktop's own pages (its snapshot of its
  member). On the desktop the snapshot only decides what the device shows from what it already
  holds: any change it allows is sent to the server, which runs these same guards again with the
  bearer session.

  src/server/actions/guards.test.ts holds every server action to calling one of these first.
*/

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

/** Signed in and set up. Use for everything except the setup itself. */
export async function requireSession(): Promise<Session> {
  const session = await getSession();
  if (!session) throw new NotAuthorizedError("Please sign in.");
  if (needsSetup(session)) throw new NotAuthorizedError(SETUP_FIRST);
  return session;
}

/** Signed in, setup finished or not: only the first-time setup actions use this. */
export async function requireSessionForSetup(): Promise<Session> {
  const session = await getSession();
  if (!session) throw new NotAuthorizedError("Please sign in.");
  return session;
}

/** Signed in, set up, and in the team workspace (Team, Players, Matches): personal-use accounts are refused. */
export async function requireTeamMember(): Promise<Session> {
  const session = await requireSession();
  const { isTeamMember } = await import("./permissions");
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

/**
 * Own Riot accounts (with the capability) or any team member's as a player manager. A personal-use
 * profile's only for its player and administrators (requireOpenableProfile).
 */
export async function requireRiotAccountEditor(playerId: string): Promise<Session> {
  const session = await requireSession();
  const { canManageRiotAccounts } = await import("./permissions");
  if (!canManageRiotAccounts(session, playerId)) throw new NotAuthorizedError();
  await requireOpenableProfile(session, playerId);
  // Someone else's profile follows its account's place in the hierarchy (OD8): the Owner's and an administrator's, only the Owner's to change.
  if (session.playerId !== playerId) {
    const [{ getAppDb }, { guardProfileAccount }] = await Promise.all([import("@/server/bootstrap"), import("./account-admin")]);
    await guardProfileAccount(await getAppDb(), session.userId, playerId, "change the Riot accounts of");
  }
  return session;
}

/** Own profile (with the capability) or any team member's as a player manager; a personal-use one only for its player and administrators. */
export async function requirePlayerEditor(playerId: string): Promise<Session> {
  const session = await requireSession();
  const { canEditPlayer } = await import("./permissions");
  if (!canEditPlayer(session, playerId)) throw new NotAuthorizedError();
  await requireOpenableProfile(session, playerId);
  return session;
}

/**
 * A personal-use profile (not on the team) is its player's and the administrators' only: anyone
 * else, whatever their capabilities, is told it does not exist (auth/profile-access.ts). Its own
 * player and administrators pass without a query.
 */
export async function requireOpenableProfile(session: Session, playerId: string): Promise<void> {
  const [{ getAppDb }, { mayOpenProfile, PROFILE_NOT_FOUND }] = await Promise.all([import("@/server/bootstrap"), import("./profile-access")]);
  if (!(await mayOpenProfile(await getAppDb(), session, playerId))) throw new NotAuthorizedError(PROFILE_NOT_FOUND);
}
