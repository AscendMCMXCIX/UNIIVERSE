import { and, eq, isNotNull, ne, or, sql } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { lineupSlots, players, riotAccounts, users } from "@/server/db/schema";
import { getOrCreateTeam } from "@/server/repositories/team";
import { avatarUrl, createUser, findUserByUsername, getUser, listUsers, normaliseUsername, setTemporaryPassword, updateUser, UserError, validateUsername, type UserRecord } from "@/server/repositories/users";
import { detachEndedNotes, endAccountSessions, revokeAllSessions } from "./sessions";
import type { IdentityCheck } from "@/server/riot/verify-identity";
import { ERASED_IDENTITY_MESSAGE, erasureFilter } from "@/server/privacy/ledger";
import { isVerificationAccount } from "./verification-account";
import { CERTIFICATION_KEPT, certificationView, type CertificationView } from "./certification-account";

/*
  Account administration, shared by Admin Mode → Users & Permissions.
  Every function here is the single place its rule lives; the server actions only check that
  the caller is an administrator and pass the result on. The rules that keep the site run by
  someone: nobody changes their own account here, the last active administrator stays one, and
  only the Owner changes the Owner account (other administrators cannot reset its password,
  deactivate, delete or demote it, or take its profile off the team). The Production check's
  verification account is kept by its job: Admin may deactivate it (the off switch for the
  signed-in checks) or delete it (the job makes it again), and nothing else.
*/

type VerifiedIdentity = Extract<IdentityCheck, { status: "verified" }>;

export interface CreatedAccount {
  user: UserRecord;
  playerId: string;
  /** The temporary password, returned once for the admin to hand over; only its hash is stored. */
  temporaryPassword: string;
  expiresAt: Date;
  reusedProfile: boolean;
}

/** Placeholder until the player chooses their primary role during first-time setup (the account cannot be used before that). */

/**
 * Creates a player: user account + player profile + primary Riot account (already verified by
 * Riot, so the PUUID is stored at once) + a random temporary password, in one transaction. Any
 * failure leaves nothing behind. A profile archived when its account was deleted is reused for
 * the same Riot identity instead of creating a duplicate.
 */
export async function createVerifiedPlayerAccount(db: Db, input: { username: string; identity: VerifiedIdentity; teamMember?: boolean; createdByUserId: string | null }): Promise<CreatedAccount> {
  const teamMember = input.teamMember ?? true;
  const username = normaliseUsername(input.username);
  const invalid = validateUsername(username);
  if (invalid) throw new UserError(invalid);
  const id = input.identity;
  try {
    return await db.transaction(async (tx) => {
      if (await findUserByUsername(tx, username)) throw new UserError("That username is already taken.");
      // Checked again here: an erasure made since the Riot ID was verified still applies.
      const erased = await erasureFilter(tx);
      if (erased.puuid(id.puuid) || erased.riotId(id.riotId)) throw new UserError(ERASED_IDENTITY_MESSAGE);
      // Re-check the Riot identity inside the transaction: the PUUID is unique across UNIIVERSE.
      const holders = await tx
        .select({ id: riotAccounts.id, playerId: riotAccounts.playerId, ownerType: riotAccounts.ownerType, archivedAt: players.archivedAt, userId: users.id })
        .from(riotAccounts)
        .leftJoin(players, eq(players.id, riotAccounts.playerId))
        .leftJoin(users, eq(users.playerId, riotAccounts.playerId))
        .where(sql`${riotAccounts.puuid} = ${id.puuid} OR (${riotAccounts.puuid} IS NULL AND lower(${riotAccounts.gameName}) = lower(${id.gameName}) AND lower(${riotAccounts.tagLine}) = lower(${id.tagLine}))`);
      let reuse: { playerId: string; accountId: string } | null = null;
      for (const h of holders) {
        if (h.ownerType === "opponent") {
          await tx.delete(riotAccounts).where(eq(riotAccounts.id, h.id)); // scouting row for the same person: the player account replaces it
          continue;
        }
        if (h.playerId && h.archivedAt && !h.userId) {
          reuse = { playerId: h.playerId, accountId: h.id };
          continue;
        }
        throw new UserError(`${id.riotId} already belongs to another player.`);
      }
      const team = await getOrCreateTeam(tx);
      let playerId: string;
      if (reuse) {
        playerId = reuse.playerId;
        await tx.update(players).set({ archivedAt: null, displayName: username, riotId: id.riotId, group: "main", teamMember, updatedAt: new Date() }).where(eq(players.id, playerId));
        // This account becomes the profile's Main; any other Main becomes an Alt (one Main each).
        await tx.update(riotAccounts).set({ label: "alt", updatedAt: new Date() }).where(and(eq(riotAccounts.playerId, playerId), eq(riotAccounts.label, "main"), sql`${riotAccounts.id} <> ${reuse.accountId}`));
        await tx
          .update(riotAccounts)
          .set({ puuid: id.puuid, gameName: id.gameName, tagLine: id.tagLine, platform: id.platform, platformSource: id.platformConfirmed ? "riot" : "user", puuidResolvedAt: new Date(), label: "main", updatedAt: new Date() })
          .where(eq(riotAccounts.id, reuse.accountId));
      } else {
        const [countRow] = await tx.select({ n: sql<number>`count(*)` }).from(players).where(eq(players.teamId, team.id));
        const [row] = await tx
          .insert(players)
          .values({ teamId: team.id, displayName: username, riotId: id.riotId, primaryRole: null, secondaryRole: null, group: "main", teamMember, sortOrder: Number(countRow?.n ?? 0) })
          .returning({ id: players.id });
        playerId = row!.id;
        await tx.insert(riotAccounts).values({
          ownerType: "player",
          playerId,
          gameName: id.gameName,
          tagLine: id.tagLine,
          platform: id.platform,
          platformSource: id.platformConfirmed ? "riot" : "user",
          puuid: id.puuid,
          puuidResolvedAt: new Date(),
          label: "main",
          syncStatus: "never",
        });
      }
      const user = await createUser(tx, { username, password: null, role: "player", playerId, setupCompletedAt: null });
      const issued = await setTemporaryPassword(tx, user.id);
      return { user: (await getUser(tx, user.id))!, playerId, temporaryPassword: issued.password, expiresAt: issued.expiresAt, reusedProfile: !!reuse };
    });
  } catch (err) {
    // A concurrent creation that won the PUUID or username race surfaces as a unique violation.
    if (!(err instanceof UserError) && /duplicate key|unique/i.test(String((err as Error).message))) throw new UserError("That username or Riot account was just taken. Reload and try again.");
    throw err;
  }
}

/** Active administrators (the Owner included) with a password, other than `exceptUserId`: the accounts that can still run UNIIVERSE. */
async function otherActiveAdmins(db: Db, exceptUserId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(users)
    .where(and(or(eq(users.role, "owner"), eq(users.isAdmin, true)), eq(users.isActive, true), isNotNull(users.passwordHash), ne(users.id, exceptUserId)));
  return Number(row?.n ?? 0);
}

/** Refuses a change that would leave no active administrator (the Owner included) able to sign in. */
export async function guardLastAdmin(db: Db, target: UserRecord, what: string): Promise<void> {
  if ((target.role === "owner" || target.isAdmin) && (await otherActiveAdmins(db, target.id)) === 0) {
    throw new UserError(`You cannot ${what} the last active ${target.role === "owner" ? "Owner account" : "administrator"}.`);
  }
}

export function guardSelf(actorId: string | null, targetId: string, what: string): void {
  if (actorId && actorId === targetId) throw new UserError(`You cannot ${what} your own account.`);
}

/**
 * The permission hierarchy (the owner's decisions OD8a–c, 23 Nov 2026): the Owner manages every
 * account; an administrator manages regular members and routine administration, never the Owner
 * and never another administrator; a member manages only their own permitted settings (the
 * self-service actions, which never come here). Enforced on the server for every Admin action that
 * changes another account; the screens only follow it. A call with no actor (a script on the
 * server, a job, never a request) is not refused here; an actor's own account is left to each
 * action's own rule (guardSelf, or Settings for one's own changes).
 */
export async function guardHierarchy(db: Db, actorId: string | null, target: Pick<UserRecord, "role" | "isAdmin"> & { id?: string }, what: string): Promise<void> {
  if (!actorId || (target.id && target.id === actorId)) return;
  if (target.role !== "owner" && !target.isAdmin) return;
  const actor = await getUser(db, actorId);
  if (actor?.role === "owner") return;
  throw new UserError(target.role === "owner" ? `Only the Owner can ${what} the Owner account.` : `Only the Owner can ${what} an administrator.`);
}

/**
 * The certification account (ADR 0021's D2) is managed in its own panel alone
 * (auth/certification-account.ts, actions/certification.ts): every other change Admin offers refuses
 * it, whoever asks, Deactivate and Reactivate included, since only the panel switches it on and off.
 * Deleting it stays allowed.
 */
export function guardCertificationAccount(target: { certification: boolean | null }): void {
  if (target.certification === true) throw new UserError(CERTIFICATION_KEPT);
}

/**
 * The accounts Admin keeps its hands off. The certification account first (guardCertificationAccount),
 * whoever asks. Then the Production check's verification account ("verify", no player profile:
 * jobs/verify-account.ts), kept by its job, which withdraws its password once its access, profile or
 * name changes: so Admin refuses every such change outright (access level, groups, permissions,
 * administrator, role, password reset, rename, erasure) instead of leaving the derived password open
 * until the job's next run. Deactivating it (the documented off switch for the signed-in checks) and
 * deleting it (the job creates it again) stay allowed. For it, a call with no actor (a script on the
 * server, the job itself, never a request) is not refused here.
 */
export function guardKeptAccount(actorId: string | null, target: Pick<UserRecord, "username" | "playerId" | "role"> & { certification: boolean | null }, what: string): void {
  guardCertificationAccount(target);
  if (actorId && isVerificationAccount(target)) throw new UserError(`The Production check's account is kept automatically: you cannot ${what} it. Deactivate it to turn the signed-in checks off.`);
}

/**
 * A profile's changes by someone else follow its account's place in the hierarchy (guardHierarchy):
 * the Owner's and an administrator's only by the Owner (taking the Owner's off the team would drop
 * the Owner from Players and the lineup). The profile's account, if it has one, decides.
 */
export async function guardProfileAccount(db: Db, actorId: string | null, playerId: string, what: string): Promise<void> {
  const [account] = await db.select({ id: users.id, role: users.role, isAdmin: users.isAdmin }).from(users).where(eq(users.playerId, playerId));
  if (account) await guardHierarchy(db, actorId, account, what);
}

/**
 * A profile with a sign-in account is never archived on its own (19 Nov 2026), whoever asks, the
 * Owner included: archiving drops it from Players and the lineup, which is the team membership
 * setTeamMemberAction guards (the Owner's only by the Owner), and Admin offers Archive only for
 * profiles without an account. Deleting the account archives its profile. Restoring stays open: it
 * only brings a profile back.
 */
export async function guardArchiveProfile(db: Db, playerId: string): Promise<void> {
  const [account] = await db.select({ id: users.id }).from(users).where(eq(users.playerId, playerId));
  if (account) throw new UserError("This profile belongs to an account, so it is not archived on its own: change its team membership, or delete the account (Admin Mode → Users & Permissions). Nothing was changed.");
}

/**
 * Deactivating signs the account out everywhere and blocks sign-in; reactivating restores it with the
 * same password. A deactivation ends the account's sessions in the same transaction, noting its desktop
 * sessions, so the desktop app removes the member's data from their PCs at its next contact with the
 * server (docs/2.0/PLAN.md, phase 8, K3). A plain reactivation leaves those notes, so a PC not yet
 * reached keeps its data.
 */
export async function setAccountActive(db: Db, actorId: string | null, userId: string, active: boolean): Promise<{ user: UserRecord; changed: boolean }> {
  const target = await getUser(db, userId);
  if (!target) throw new UserError("Account not found.");
  // Only its panel switches the certification account on and off (its window).
  guardCertificationAccount(target);
  if (!active) {
    guardSelf(actorId, userId, "deactivate");
    await guardLastAdmin(db, target, "deactivate");
  }
  await guardHierarchy(db, actorId, target, active ? "reactivate" : "deactivate");
  // Only a real change is written (and so audited by the caller): one already in that state, or a
  // second call at the same moment, changes nothing. The guards above apply either way.
  const changedRows = await db.transaction(async (tx) => {
    const rows = await tx.update(users).set({ isActive: active, updatedAt: new Date() }).where(and(eq(users.id, userId), eq(users.isActive, !active))).returning({ id: users.id });
    if (!active) await endAccountSessions(tx, userId);
    return rows;
  });
  return { user: (await getUser(db, userId))!, changed: changedRows.length > 0 };
}

/**
 * Reactivates a deactivated account with a new temporary password, for a deactivation made for
 * security (a password that may be known to someone else): the old password never works again.
 * The same guards as Reactivate and Reset password (never your own account, the Owner's only by the
 * Owner, never the Production check's account, whose job keeps its password). In one transaction:
 * the account is never left active with its old password.
 */
export async function reactivateWithTemporaryPassword(db: Db, actorId: string | null, userId: string): Promise<{ password: string; expiresAt: Date }> {
  const target = await getUser(db, userId);
  if (!target) throw new UserError("Account not found.");
  if (actorId && actorId === userId) throw new UserError("Change your own password under Settings instead.");
  guardKeptAccount(actorId, target, "reset the password of");
  await guardHierarchy(db, actorId, target, "reactivate");
  if (target.isActive) throw new UserError("This account is already active: use Reset password instead. Nothing was changed.");
  return db.transaction(async (tx) => {
    // Read again inside: two calls at once, or a Reactivate between, must not issue a second password.
    if ((await getUser(tx, userId))?.isActive) throw new UserError("This account is already active: use Reset password instead. Nothing was changed.");
    const issued = await setTemporaryPassword(tx, userId);
    // Made for security: every desktop session from before stays ended, the member's own included
    // (setTemporaryPassword has just noted any a deactivation by SQL left), so each PC still holding
    // one removes the member's data at its next contact (docs/2.0/PLAN.md, phase 8, K3).
    await detachEndedNotes(tx, userId);
    await updateUser(tx, userId, { isActive: true });
    return issued;
  });
}

/**
 * Deletes the account. By default its player profile is archived, not deleted: statistics keep
 * pointing at the same profile; the same Riot ID can later get a new account, which reuses the
 * profile. `eraseProfile` removes the profile too (pools, Riot accounts, statistics, the retired
 * Ranked Development records), for test or mistaken entries.
 */
export async function deleteAccount(db: Db, actorId: string | null, userId: string, options: { eraseProfile?: boolean } = {}): Promise<void> {
  const target = await getUser(db, userId);
  if (!target) throw new UserError("Account not found.");
  guardSelf(actorId, userId, "delete");
  await guardLastAdmin(db, target, "delete");
  await guardHierarchy(db, actorId, target, "delete");
  await db.transaction(async (tx) => {
    // Its desktop sessions are noted first, so its PCs are told the account ended (the notes lose its id with the row).
    await endAccountSessions(tx, userId);
    await tx.delete(users).where(eq(users.id, userId)); // codes and invites cascade
    if (target.playerId) {
      await tx.delete(lineupSlots).where(eq(lineupSlots.playerId, target.playerId));
      if (options.eraseProfile) await tx.delete(players).where(eq(players.id, target.playerId));
      // Archived: the profile stays for its history, but the person's own social links go with the account.
      else await tx.update(players).set({ archivedAt: new Date(), socialLinks: null, updatedAt: new Date() }).where(eq(players.id, target.playerId));
    }
  });
}

/** Permanently removes a player profile that has no account (a test entry, an old roster placeholder, or what a deleted account left behind). */
export async function deleteProfile(db: Db, playerId: string): Promise<void> {
  const [linked] = await db.select({ id: users.id }).from(users).where(eq(users.playerId, playerId));
  if (linked) throw new UserError("This profile belongs to an account: delete the account instead.");
  const [exists] = await db.select({ id: players.id }).from(players).where(eq(players.id, playerId));
  if (!exists) throw new UserError("Player not found.");
  await db.transaction(async (tx) => {
    await tx.delete(lineupSlots).where(eq(lineupSlots.playerId, playerId));
    await tx.delete(players).where(eq(players.id, playerId)); // pools, Riot accounts, statistics and retired Ranked Development records cascade
  });
}

/**
 * Owner → Player (never the reverse: UNIIVERSE has one Owner, so no account is promoted).
 * Demoting the last active Owner, or yourself, is refused.
 */
export async function setAccountRole(db: Db, actorId: string | null, userId: string, role: "owner" | "player"): Promise<UserRecord> {
  const target = await getUser(db, userId);
  if (!target) throw new UserError("Account not found.");
  if (role === "owner" && target.role !== "owner") throw new UserError("There is one Owner account (the administrative account). Other accounts get access levels and groups instead.");
  guardKeptAccount(actorId, target, "change the role of");
  if (role !== "owner") {
    guardSelf(actorId, userId, "remove Owner access from");
    await guardLastAdmin(db, target, "remove Owner access from");
    await guardHierarchy(db, actorId, target, "demote");
  }
  await updateUser(db, userId, { role });
  return (await getUser(db, userId))!;
}

export interface AccountView {
  userId: string;
  username: string;
  displayName: string;
  role: "owner" | "coach" | "player";
  /** Administrator access (users.is_admin); the Owner is always an administrator whatever this says. */
  isAdmin: boolean;
  isActive: boolean;
  setupComplete: boolean;
  hasPassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  playerId: string | null;
  playerName: string | null;
  /** set = a permanent password · temporary = waiting to be replaced · expired = temporary and expired · none = cannot sign in yet. */
  password: { state: "set" | "temporary" | "expired" | "none"; expiresAt: string | null };
  /** Effective capabilities (players; owners hold all) and how they were chosen. */
  capabilities: string[];
  /** The base level's capabilities, without the additional groups. */
  baseCapabilities: string[];
  /** Additional access groups on top of the base level. */
  accessGroups: string[];
  permissionPresetId: string | null;
  hasCustomCapabilities: boolean;
  avatarUrl: string | null;
  /** Member of the competitive team (accounts without a player profile count as members). */
  teamMember: boolean;
  /** The Production check's verification account, kept by its job: Admin offers only Deactivate and Delete. */
  keptAutomatically: boolean;
  /** The certification account's state, for its panel (auth/certification-account.ts): Admin offers Delete alone, and the Owner its four switches. Null for every other account. */
  certification: CertificationView | null;
}

/** Every account with its status and password state (never the password), for both admin pages. */
export async function listAccountViews(db: Db, now: Date = new Date()): Promise<AccountView[]> {
  const accounts = await listUsers(db);
  const marked = accounts.find((u) => u.certification);
  const certification = marked ? await certificationView(db, marked) : null;
  return accounts.map((u) => ({
    userId: u.id,
    username: u.username,
    displayName: u.displayName,
    role: u.role,
    isAdmin: u.isAdmin,
    isActive: u.isActive,
    setupComplete: u.setupCompletedAt !== null,
    hasPassword: u.hasPassword,
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    createdAt: u.createdAt.toISOString(),
    playerId: u.playerId,
    playerName: u.playerName,
    password: {
      state: !u.hasPassword ? "none" : !u.mustChangePassword ? "set" : u.temporaryPasswordExpiresAt && u.temporaryPasswordExpiresAt <= now ? "expired" : "temporary",
      expiresAt: u.mustChangePassword ? (u.temporaryPasswordExpiresAt?.toISOString() ?? null) : null,
    },
    capabilities: u.capabilities,
    baseCapabilities: u.baseCapabilities,
    accessGroups: u.accessGroups,
    permissionPresetId: u.permissionPresetId,
    hasCustomCapabilities: u.hasCustomCapabilities,
    avatarUrl: avatarUrl(u.id, u.avatarVersion),
    teamMember: u.teamMember,
    keptAutomatically: isVerificationAccount(u),
    certification: u.certification ? certification : null,
  }));
}

/** Admin password reset: a new random temporary password the user must replace at next sign-in. Not for your own account (use Settings). */
export async function resetPasswordToTemporary(db: Db, actorId: string | null, userId: string): Promise<{ password: string; expiresAt: Date }> {
  const target = await getUser(db, userId);
  if (!target) throw new UserError("Account not found.");
  if (actorId && actorId === userId) throw new UserError("Change your own password under Settings instead.");
  guardKeptAccount(actorId, target, "reset the password of");
  await guardHierarchy(db, actorId, target, "reset the password of");
  if (!target.isActive) throw new UserError("This account is deactivated. Reactivate it first.");
  return setTemporaryPassword(db, userId);
}

/**
 * Withdraws a temporary password an administrator issued (Reset password, or Reactivate with a new
 * temporary password) before it is used: it no longer signs in, and the account keeps no usable
 * password until a new one is issued. The same guards as Reset password (never your own account,
 * never the Production check's account, the Owner's only by the Owner), and never the last active
 * administrator, who would be left unable to sign in. Sessions end as after a reset. Only a
 * temporary password (waiting, or expired) is withdrawn: a password the member chose is refused,
 * and an account with no password changes nothing (`changed: false`, so nothing is recorded). Unlike
 * Reset password, a deactivated account is accepted: withdrawing only takes a way in away, so a
 * later plain Reactivate does not reopen a temporary password that may have reached the wrong person.
 */
export async function withdrawTemporaryPassword(db: Db, actorId: string | null, userId: string): Promise<{ changed: boolean }> {
  const target = await getUser(db, userId);
  if (!target) throw new UserError("Account not found.");
  if (actorId && actorId === userId) throw new UserError("Change your own password under Settings instead.");
  guardKeptAccount(actorId, target, "withdraw the password of");
  await guardHierarchy(db, actorId, target, "withdraw the password of");
  if (target.hasPassword && !target.mustChangePassword) throw new UserError("They chose their own password, so there is no temporary password to withdraw. Nothing was changed.");
  if (target.hasPassword) await guardLastAdmin(db, target, "withdraw the password of");
  return db.transaction(async (tx) => {
    // Only a temporary password still in place: a second call, or a password chosen in between, changes nothing.
    const withdrawn = await tx
      .update(users)
      .set({ passwordHash: null, mustChangePassword: false, temporaryPasswordExpiresAt: null, updatedAt: new Date() })
      .where(and(eq(users.id, userId), eq(users.mustChangePassword, true), isNotNull(users.passwordHash)))
      .returning({ id: users.id });
    if (withdrawn.length === 0) return { changed: false };
    await revokeAllSessions(tx, userId);
    return { changed: true };
  });
}

/**
 * Grants or removes administrator access: Admin Mode on top of the account's own player access,
 * which stays exactly as it was (level, groups, profile, Riot accounts, statistics). Only the Owner
 * grants or removes it (OD8b, OD8c); nobody changes their own; the Owner is always one;
 * the last active administrator keeps it. It applies from the account's next request: every
 * request reads it again, so a removal also closes Admin Mode where it is open.
 */
export async function setAdministrator(db: Db, actorId: string | null, userId: string, on: boolean): Promise<{ user: UserRecord; changed: boolean }> {
  const target = await getUser(db, userId);
  if (!target) throw new UserError("Account not found.");
  guardSelf(actorId, userId, "change the administrator access of");
  guardKeptAccount(actorId, target, "change the administrator access of");
  if (target.role === "owner") throw new UserError("The Owner is always an administrator.");
  if (target.isAdmin === on) return { user: target, changed: false };
  // Only the Owner grants or removes it (OD8b, OD8c): an administrator makes no administrators, and changes none.
  if (actorId && (await getUser(db, actorId))?.role !== "owner") throw new UserError(on ? "Only the Owner grants administrator access." : "Only the Owner removes administrator access.");
  if (on && !target.isActive) throw new UserError("This account is deactivated. Reactivate it first.");
  if (!on) await guardLastAdmin(db, target, "remove administrator access from");
  await updateUser(db, userId, { isAdmin: on });
  return { user: (await getUser(db, userId))!, changed: true };
}
