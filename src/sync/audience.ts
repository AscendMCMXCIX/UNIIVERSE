import type { Permission } from "@/server/auth/permissions";

/*
  The audience sets (docs/2.0/design/phase-9/catalogue-privacy.md §3.2), as both sides read them.

  The server works the sets out from the stored session on every request (src/server/sync/scope.ts)
  and sends them as the ScopeView (src/sync/protocol.ts). The catalogue's rules (catalogue.ts) name
  sets, never rights: this file says what each name holds. The server reads its own sets with it
  before it sends a row, and the device reads the ScopeView it holds with it before it writes one, so
  the two sides can disagree only about the sets, which the server decides.

  - Player sets hold player ids. A rule tests them on the row's player column.
  - Account sets hold Riot account ids. A rule tests them on the row's account column.
  - Viewer sets hold the viewer or not, by the viewer's rights; S holds every session that may sync
    (a ScopeView exists only for one).
*/

/** Sets of players, by player id: self (the viewer's own player), R roster, K kept lineup players, D directory, St statistics, C co-players. */
export const PLAYER_SETS = ["self", "R", "K", "D", "St", "C"] as const;
/** Sets of Riot accounts, by account id: L linked, SA statistics accounts, CA co-accounts. */
export const ACCOUNT_SETS = ["L", "SA", "CA"] as const;
/** Sets that hold the viewer or not: S every syncing session, LU every lineup slot, T substitutes, M bookmarks, statsHolder the multikill rates. */
export const VIEWER_SETS = ["S", "LU", "T", "M", "statsHolder"] as const;

export type PlayerSet = (typeof PLAYER_SETS)[number];
export type AccountSet = (typeof ACCOUNT_SETS)[number];
export type ViewerSet = (typeof VIEWER_SETS)[number];
export type SetName = PlayerSet | AccountSet | ViewerSet;
/** A set of ids: what a rule tests a row's player or account column against. */
export type IdSet = PlayerSet | AccountSet;

/**
 * What the sets are read from: the ScopeView's fields (protocol 2), without its digest. The server
 * fills them (scope.ts); the device holds the last ones it was sent.
 */
export interface AudienceSets {
  /** The viewer's user id (a rule "to self, by user" compares a user column with it). */
  userId: string;
  /** The viewer's own player id, if the account has one. */
  self: string | null;
  admin: boolean;
  /** The rights the scope depends on, as the server read them. */
  rights: readonly Permission[];
  /** R: current members (team_member, not archived). */
  roster: readonly string[];
  /** K: the current lineup's players who are not current members. */
  kept: readonly string[];
  /** D: the profiles the viewer may open. */
  directory: readonly string[];
  /** St: the players whose statistics the viewer holds. */
  stats: readonly string[];
  /** C: the players of CA's accounts outside R, K, D and self. */
  coPlayers: readonly string[];
  /** L: the accounts of D, St and self. */
  linked: readonly string[];
  /** SA: the accounts of St. */
  accounts: readonly string[];
  /** CA: current members' accounts seen in a held game of an SA account (viewers without view-players). */
  coAccounts: readonly string[];
}

export function isPlayerSet(name: SetName): name is PlayerSet {
  return (PLAYER_SETS as readonly string[]).includes(name);
}

export function isAccountSet(name: SetName): name is AccountSet {
  return (ACCOUNT_SETS as readonly string[]).includes(name);
}

/** The ids a player or account set holds. */
export function members(sets: AudienceSets, name: IdSet): readonly string[] {
  switch (name) {
    case "self":
      return sets.self ? [sets.self] : [];
    case "R":
      return sets.roster;
    case "K":
      return sets.kept;
    case "D":
      return sets.directory;
    case "St":
      return sets.stats;
    case "C":
      return sets.coPlayers;
    case "L":
      return sets.linked;
    case "SA":
      return sets.accounts;
    case "CA":
      return sets.coAccounts;
  }
}

const memberSets = new WeakMap<AudienceSets, Map<IdSet, ReadonlySet<string>>>();

/** members() as a Set, kept per sets object: redactRow tests every row against it. */
export function memberSet(sets: AudienceSets, name: IdSet): ReadonlySet<string> {
  let byName = memberSets.get(sets);
  if (!byName) memberSets.set(sets, (byName = new Map()));
  let found = byName.get(name);
  if (!found) byName.set(name, (found = new Set(members(sets, name))));
  return found;
}

/**
 * The team workspace's view rights that list the current members and show the lineup: the Team page
 * (view-team), the Players directory (view-players) and the Leaderboards (view-teammate-stats). R, K
 * and LU follow them. view-matches is not one of them: alone it opens nothing, as Team → Matches shows
 * an empty state without the statistics (src/app/(app)/matches/page.tsx; catalogue-privacy.md §3.2,
 * "The over-share fix").
 */
export const TEAM_VIEW_RIGHTS: readonly Permission[] = ["view-team", "view-players", "view-teammate-stats"];

const any = (sets: AudienceSets, rights: readonly Permission[]) => sets.admin || rights.some((r) => sets.rights.includes(r));

/**
 * Whether a viewer set holds the viewer (catalogue-privacy.md §3.2's gates): LU as R (TEAM_VIEW_RIGHTS),
 * T with view-team, M with view-matches and view-teammate-stats together, statsHolder with
 * view-teammate-stats; administrators hold each.
 */
export function holds(sets: AudienceSets, name: ViewerSet): boolean {
  switch (name) {
    case "S":
      return true;
    case "LU":
      return any(sets, TEAM_VIEW_RIGHTS);
    case "T":
      return any(sets, ["view-team"]);
    case "M":
      return sets.admin || (sets.rights.includes("view-matches") && sets.rights.includes("view-teammate-stats"));
    case "statsHolder":
      return any(sets, ["view-teammate-stats"]);
  }
}
