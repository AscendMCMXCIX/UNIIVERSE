import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { canOpenProfile, canViewPlayerStats, hasPermission, isAdmin, type Permission, type Session } from "@/server/auth/permissions";
import { needsSetup } from "@/server/auth/session-record";

/*
  What one viewer's desktop may hold (docs/2.0/SYNC.md, "Scope"), computed on the server from the
  stored session on every pull, with the same functions the pages use:

    profile  players whose profile the viewer may open (canOpenProfile), limited to their own
             unless they hold one of the team workspace's view rights or are an administrator;
    stats    of those, players whose statistics the viewer may see (canViewPlayerStats);
    accounts the linked Riot accounts of the stats players: the rows of their games, mastery and
             ranks follow the account.

  A client compares the scope with the one it last received: rows of a player or account that left
  the scope are deleted locally, and one that joined is read in full (src/sync/apply.ts).
  So a change of rights, of team membership or of an account's owner reaches every device, and the
  log never has to describe rows a viewer may no longer see.
*/

/** The team workspace's view rights: any of them opens teammates' profiles in the desktop copy. */
const TEAM_VIEW_RIGHTS: readonly Permission[] = ["view-team", "view-players", "view-teammate-stats", "view-matches"];

/** Permissions the catalogue's team rows are given by (Audience "team"). */
export const SCOPE_RIGHTS: readonly Permission[] = ["view-team", "view-players", "view-teammate-stats", "view-matches", "manage-lineup", "manage-players", "manage-matches"];

export interface SyncScope {
  userId: string;
  /** The viewer's own player, if they have one: the only viewer of its owner-only columns. */
  self: string | null;
  admin: boolean;
  /** The SCOPE_RIGHTS this viewer holds. */
  rights: Permission[];
  profile: string[];
  stats: string[];
  accounts: string[];
  /** A digest of everything above: equal digests, equal scope. */
  digest: string;
}

const rowsOf = <T,>(result: unknown): T[] => ((result as { rows?: T[] }).rows ?? (result as T[])) as T[];

/**
 * Null for a session that may not sync at all: none, one still in first-time setup (as
 * requirePageAccess), or the certification account's (auth/certification-account.ts; PLAN-phase8 8z),
 * before any query: phase 9 gives that account a scope of its own.
 */
export async function syncScope(db: Db, session: Session | null): Promise<SyncScope | null> {
  if (!session?.userId || session.certification === true || needsSetup(session)) return null;
  const players = rowsOf<{ id: string; team_member: boolean }>(await db.execute(sql`SELECT id, team_member FROM players ORDER BY id`));
  const admin = isAdmin(session);
  const teamViewer = admin || TEAM_VIEW_RIGHTS.some((p) => hasPermission(session, p));
  const own = (id: string) => !!session.playerId && session.playerId === id;
  const profile = players.filter((p) => canOpenProfile(session, { id: p.id, teamMember: p.team_member }) && (teamViewer || own(p.id))).map((p) => p.id);
  const stats = profile.filter((id) => canViewPlayerStats(session, id));
  const accounts = stats.length
    ? rowsOf<{ id: string }>(await db.execute(sql`SELECT id FROM riot_accounts WHERE owner_type = 'player' AND player_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(stats)}::jsonb)::uuid) ORDER BY id`)).map((r) => r.id)
    : [];
  const rights = SCOPE_RIGHTS.filter((p) => hasPermission(session, p));
  const self = session.playerId && players.some((p) => p.id === session.playerId) ? session.playerId : null;
  const digest = createHash("sha256").update(JSON.stringify([session.userId, self, admin, rights, profile, stats, accounts])).digest("base64url").slice(0, 22);
  return { userId: session.userId, self, admin, rights, profile, stats, accounts, digest };
}
