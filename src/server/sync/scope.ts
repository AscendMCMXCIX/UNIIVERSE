import { createHash } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { canOpenProfile, canViewPlayerStats, hasPermission, isAdmin, type Permission, type Session } from "@/server/auth/permissions";
import { needsSetup } from "@/server/auth/session-record";
import { RANKED_YEAR_START } from "@/domain/ranked-year";
import { TEAM_VIEW_RIGHTS, type AudienceSets } from "@/sync/audience";
import type { ScopeView } from "@/sync/protocol";

/*
  What one viewer's copy may hold: the audience sets (docs/2.0/design/phase-9/catalogue-privacy.md
  §3.2), worked out on the server from the stored session and the stored data on every request, with
  the functions the pages use, and sent as protocol 2's ScopeView. The catalogue's rules
  (src/sync/catalogue.ts) name the sets, never rights: the server reads them with src/sync/audience.ts
  before it sends a row, and the device reads the ScopeView it holds the same way before it writes one.

    self  the viewer's own player: their own profile always opens;
    R     roster: the team's current members (team_member, not archived: listPlayers), for the team
          workspace's view rights (TEAM_VIEW_RIGHTS) and administrators;
    K     kept: the current lineup's players who are not current members (archived, or personal use),
          as R: the lineup keeps them visible. Their profile rows only: no accounts, no statistics;
    D     directory: the profiles that open (canOpenProfile), with view-players or as an
          administrator: team members, archived ones included; personal-use ones for administrators;
    St    stats: of R ∪ D ∪ self, whose statistics show (canViewPlayerStats): every player for an
          administrator, R ∪ D ∪ self with view-teammate-stats, otherwise self;
    L     linked: the player accounts of D ∪ St ∪ self;
    SA    the accounts of St;
    CA    co-accounts, for non-administrators without view-players: the accounts of current members a
          held game of an SA account names with their linked Riot ID (players/game-audience.ts: a
          team member's games name the members of their team; held games: from heldFrom − 2 days);
    C     co-players: CA's players outside R ∪ K ∪ D ∪ self.

  The viewer sets (S, LU, T, M and statsHolder) follow the rights the view carries (audience.ts).
  view-matches alone opens nothing (Team → Matches shows an empty state without the statistics):
  phase 8's scope let it open every member's profile (the over-share fix, catalogue §3.2).

  A device compares the digest with the one it holds: a change of rights, of team membership, of an
  account's owner, of the lineup or of a co-played game moves the digest, and the device narrows what
  it holds to the new sets (catalogue §3.8).
*/

/** The rights a scope depends on, in their frozen order (protocol 2's ScopeView.rights). */
export const SCOPE_RIGHTS: readonly Permission[] = ["view-team", "view-players", "view-teammate-stats", "view-matches", "manage-lineup", "manage-players", "manage-matches"];

const DAY = 86_400_000;
/**
 * The first game a copy holds: two days before heldFrom (catalogue §3.7, "Games"). heldFrom is the
 * ranked year's start until the retention rules give it a home of its own (PLAN-phase9 9d).
 */
export const HELD_GAMES_FROM = RANKED_YEAR_START - 2 * DAY;

/** What the sets are worked out from, as stored. */
export interface ScopeInputs {
  /** The team the pages show (the first by creation: getOrCreateTeam), or null before there is one. */
  team: string | null;
  /** Every player profile. */
  players: ReadonlyArray<{ id: string; team: string; member: boolean; archived: boolean }>;
  /** Every player-owned Riot account, with its player. */
  accounts: ReadonlyArray<{ id: string; player: string }>;
  /** The players in the team's current lineup's slots (the substitutes are not). */
  lineup: readonly string[];
}

/** A co-account (CA) and its player. */
export interface CoAccount {
  account: string;
  player: string;
}

const sorted = (values: Iterable<string>): string[] => [...new Set(values)].sort();

/** Whether the viewer's co-accounts are worked out: a non-administrator without view-players (catalogue §3.2, "When CA is computed"). */
export function needsCoAccounts(session: Session): boolean {
  return !isAdmin(session) && !hasPermission(session, "view-players");
}

/**
 * The audience sets for a session that may sync, from the stored inputs and, for a viewer
 * needsCoAccounts names, the co-accounts the CA statement found with this session's SA. Pure: the
 * same session and inputs give the same sets.
 */
export function audienceSets(session: Session & { userId: string }, inputs: ScopeInputs, coAccounts: readonly CoAccount[] = []): AudienceSets {
  const admin = isAdmin(session);
  const has = (permission: Permission) => hasPermission(session, permission);
  const self = session.playerId && inputs.players.some((p) => p.id === session.playerId) ? session.playerId : null;
  const own = self ? [self] : [];
  // The Team page, the Players directory and the Leaderboards list the current members and show the lineup.
  const lists = TEAM_VIEW_RIGHTS.some(has);
  const roster = lists && inputs.team ? sorted(inputs.players.filter((p) => p.team === inputs.team && p.member && !p.archived).map((p) => p.id)) : [];
  const inRoster = new Set(roster);
  const kept = lists && inputs.team ? sorted(inputs.lineup.filter((id) => !inRoster.has(id))) : [];
  const directory = has("view-players") ? sorted(inputs.players.filter((p) => canOpenProfile(session, { id: p.id, teamMember: p.member })).map((p) => p.id)) : [];
  const stats = sorted([...roster, ...directory, ...own]).filter((id) => canViewPlayerStats(session, id));
  const accountsOf = (players: readonly string[]) => {
    const wanted = new Set(players);
    return sorted(inputs.accounts.filter((a) => wanted.has(a.player)).map((a) => a.id));
  };
  const co = needsCoAccounts(session) ? coAccounts : [];
  const shown = new Set([...roster, ...kept, ...directory, ...own]);
  return {
    userId: session.userId,
    self,
    admin,
    rights: SCOPE_RIGHTS.filter(has),
    roster,
    kept,
    directory,
    stats,
    coPlayers: sorted(co.filter((a) => !shown.has(a.player)).map((a) => a.player)),
    linked: accountsOf([...directory, ...stats, ...own]),
    accounts: accountsOf(stats),
    coAccounts: sorted(co.map((a) => a.account)),
  };
}

/** The view a device is sent: the sets and their digest, sha256 over every field, base64url, 22 characters. */
export function scopeView(sets: AudienceSets): ScopeView {
  const view: Omit<ScopeView, "digest"> = {
    userId: sets.userId,
    self: sets.self,
    admin: sets.admin,
    rights: [...sets.rights],
    roster: [...sets.roster],
    kept: [...sets.kept],
    directory: [...sets.directory],
    stats: [...sets.stats],
    coPlayers: [...sets.coPlayers],
    linked: [...sets.linked],
    accounts: [...sets.accounts],
    coAccounts: [...sets.coAccounts],
  };
  // In the fields' order, so that the digest depends on their values only.
  const fields = [view.userId, view.self, view.admin, view.rights, view.roster, view.kept, view.directory, view.stats, view.coPlayers, view.linked, view.accounts, view.coAccounts];
  return { ...view, digest: createHash("sha256").update(JSON.stringify(fields)).digest("base64url").slice(0, 22) };
}

const ids = (values: readonly string[]): SQL => sql`(SELECT jsonb_array_elements_text(${JSON.stringify(values)}::jsonb)::uuid)`;

/**
 * CA (catalogue §3.2): the accounts of current members whose PUUID is in a held game of one of these
 * SA accounts whose player is a team member, members of that player's own team, as gameAudience names
 * them (namesMembers; matches/compositions teamMembersByPuuid). It reads the games through the index
 * on their participants' PUUIDs (match_details_puuids_idx) and the games' accounts by match.
 */
export function coAccountsStatement(statsAccounts: readonly string[], from: number = HELD_GAMES_FROM): SQL {
  return sql`
    SELECT ra.id::text AS account, ra.player_id::text AS player
    FROM riot_accounts ra
    JOIN players p ON p.id = ra.player_id
    WHERE ra.owner_type = 'player' AND ra.puuid IS NOT NULL
      AND p.archived_at IS NULL AND p.team_member
      AND EXISTS (
        SELECT 1 FROM match_details d
        WHERE jsonb_path_query_array(d.participants, '$[*].puuid') @> jsonb_build_array(ra.puuid)
          AND d.game_creation >= ${from}::bigint
          AND EXISTS (
            SELECT 1 FROM account_matches am
            JOIN riot_accounts oa ON oa.id = am.account_id
            JOIN players op ON op.id = oa.player_id
            WHERE am.match_id = d.match_id AND am.account_id IN ${ids(statsAccounts)}
              AND op.team_member AND op.team_id = p.team_id))
    ORDER BY ra.id`;
}

const rowsOf = <T,>(result: unknown): T[] => ((result as { rows?: T[] }).rows ?? (result as T[])) as T[];

/** The stored inputs, read-only: the web creates a missing team or lineup on its first read, a scope never does. */
async function readInputs(db: Db): Promise<ScopeInputs> {
  const [team] = rowsOf<{ id: string }>(await db.execute(sql`SELECT id::text AS id FROM teams ORDER BY created_at, id LIMIT 1`));
  const players = rowsOf<{ id: string; team: string; member: boolean; archived: boolean }>(
    await db.execute(sql`SELECT id::text AS id, team_id::text AS team, team_member AS member, archived_at IS NOT NULL AS archived FROM players ORDER BY id`),
  );
  const accounts = rowsOf<{ id: string; player: string }>(await db.execute(sql`SELECT id::text AS id, player_id::text AS player FROM riot_accounts WHERE owner_type = 'player' AND player_id IS NOT NULL ORDER BY id`));
  const lineup = team
    ? rowsOf<{ id: string }>(await db.execute(sql`SELECT DISTINCT s.player_id::text AS id FROM lineup_slots s JOIN lineups l ON l.id = s.lineup_id WHERE l.team_id = ${team.id}::uuid AND l.is_current ORDER BY 1`)).map((r) => r.id)
    : [];
  return { team: team?.id ?? null, players, accounts, lineup };
}

/**
 * The viewer's scope; null for a session that may not sync at all: none, one still in first-time
 * setup (as requirePageAccess), or the certification account's (auth/certification-account.ts;
 * PLAN-phase8 8z), before any query: phase 9 gives that account a scope of its own.
 */
export async function syncScope(db: Db, session: Session | null): Promise<ScopeView | null> {
  if (!session?.userId || session.certification === true || needsSetup(session)) return null;
  const viewer = { ...session, userId: session.userId };
  const inputs = await readInputs(db);
  const sets = audienceSets(viewer, inputs);
  if (!needsCoAccounts(viewer) || !sets.accounts.length) return scopeView(sets);
  const coAccounts = rowsOf<CoAccount>(await db.execute(coAccountsStatement(sets.accounts)));
  return scopeView(audienceSets(viewer, inputs, coAccounts));
}
