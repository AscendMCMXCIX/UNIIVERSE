import type { UserRecord } from "@/server/repositories/users";
import { CERTIFICATION_RIGHTS, type Session } from "./permissions";

/*
  A session record built from an account, and whether it is ready for the app. Pure: the same rules
  for every place a session comes from (auth/session-state.ts): the web's cookie, the desktop's
  bearer token on the server, and the desktop's own snapshot of its member.
*/

export function sessionFromUser(user: Pick<UserRecord, "id" | "role" | "displayName" | "playerId" | "username" | "hasPassword" | "mustChangePassword" | "setupCompletedAt"> & Partial<Pick<UserRecord, "capabilities" | "avatarVersion" | "teamMember" | "isAdmin" | "certification">>): Session {
  // The certification account (ADR 0021's D2): a fixed session, whatever its row says. The four views
  // and nothing else, no player profile or picture, set up, never an administrator (permissions.ts reads
  // the mark first). Which of its sessions resolve at all, and where, is session-state.ts's.
  if (user.certification === true) {
    return { userId: user.id, role: "player", label: user.displayName, playerId: null, username: user.username, hasPassword: false, mustChangePassword: false, setupComplete: true, capabilities: [...CERTIFICATION_RIGHTS], avatarVersion: null, teamMember: true, admin: false, certification: true };
  }
  return { userId: user.id, role: user.role, label: user.displayName, playerId: user.playerId, username: user.username, hasPassword: user.hasPassword, mustChangePassword: user.mustChangePassword, setupComplete: user.setupCompletedAt !== null, capabilities: user.capabilities, avatarVersion: user.avatarVersion ?? null, teamMember: user.teamMember ?? true, admin: user.role === "owner" || user.isAdmin === true };
}

/**
 * Signed in but not ready for the app: a temporary password still to replace, or a player who
 * has not chosen roles and champion pools yet. Only /welcome is open to them.
 */
export function needsSetup(session: Session | null): boolean {
  return !!session && (session.mustChangePassword || (!session.setupComplete && !!session.playerId));
}
