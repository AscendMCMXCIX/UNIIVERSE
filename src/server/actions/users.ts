"use server";

import { revalidatePath } from "@/server/revalidate";
import { headers } from "next/headers";
import { after } from "next/server";
import { getAppDb } from "@/server/bootstrap";
import { currentSessionToken, requireOwner, requirePermission, requireSession } from "@/server/auth/session";
import { isVerificationAccount } from "@/server/auth/verification-account";
import { CERTIFICATION_VIEW_ONLY, isCertificationAccount } from "@/server/auth/certification-account";
import { validatePasswordStrength, verifyPassword } from "@/server/auth/password";
import { claimAttempt, clearFailures, throttleKey } from "@/server/auth/throttle";
import { clientIp, tooManyAttempts } from "@/server/auth/sign-in";
import { getUser, PASSWORD_CHANGED_ELSEWHERE, setOwnPassword, UserError, type UserRecord } from "@/server/repositories/users";
import { groupsOf, levelOf } from "@/server/auth/member-admin";
import { sanitiseAccessGroups } from "@/server/auth/permissions";
import { completeLegacyProfile, type RiotIdInput } from "@/server/auth/signup";
import { defaultPlatform } from "@/server/riot/configured";
import { createVerifiedPlayerAccount, deleteAccount, deleteProfile, guardProfileAccount, reactivateWithTemporaryPassword, resetPasswordToTemporary, setAccountActive, setAccountRole, setAdministrator, withdrawTemporaryPassword } from "@/server/auth/account-admin";
import { createVerificationClient, verifyRiotIdentity, type IdentityCheck } from "@/server/riot/verify-identity";
import { players as playersTable, users as usersTable } from "@/server/db/schema";
import { eq } from "drizzle-orm";
import type { Role } from "@/domain/roles";
import { kickoffAccountSync } from "@/server/accounts/kickoff";
import { auditPlayerName, auditPresetName, auditUserName, recordAudit } from "@/server/audit/log";
import { typedMatches } from "@/domain/typed-confirmation";

/**
 * Runs an Admin change with the account's row locked from the read before it to the read after it,
 * so two calls at once wait for each other and each compares its own before and after: whether the
 * change changed anything (a change that does nothing records nothing; a real one is never missed).
 * The change's own guards run inside, exactly as without the lock.
 */
async function changedUnderLock(db: Awaited<ReturnType<typeof getAppDb>>, userId: string, change: (tx: Awaited<ReturnType<typeof getAppDb>>) => Promise<unknown>, differ: (before: UserRecord, after: UserRecord) => boolean): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, userId)).for("update");
    const before = await getUser(tx, userId);
    await change(tx);
    const after = await getUser(tx, userId);
    return !!before && !!after && differ(before, after);
  });
}

/*
  Account management for administrators (Admin Mode → Users & Permissions). Every action checks
  the caller's rights on the server; the rules themselves (last administrator, self-protection,
  the Owner account, atomic creation) live in auth/account-admin.ts.
*/

type Result<T = null> = { ok: true; data: T } | { ok: false; error: string };

const fail = (err: unknown): Result<never> => ({ ok: false, error: err instanceof UserError || (err as Error).name === "NotAuthorizedError" || (err as Error).name === "PlayerValidationError" ? (err as Error).message : "Something went wrong. Please try again." });

function touchAdmin() {
  for (const path of ["/settings", "/players", "/team", "/admin", "/admin/people", "/admin/audit"]) revalidatePath(path);
}

/** Step 1 of creating a player: ask Riot whether the Riot ID exists and is not already ours. */
export async function verifyRiotIdAction(riotId: string): Promise<Result<IdentityCheck>> {
  try {
    await requirePermission("manage-users");
    const db = await getAppDb();
    return { ok: true, data: await verifyRiotIdentity(db, riotId, createVerificationClient(), { platformHint: defaultPlatform() }) };
  } catch (err) {
    return fail(err);
  }
}

export interface CreatedAccountView {
  userId: string;
  playerId: string;
  username: string;
  riotId: string;
  temporaryPassword: string;
  expiresAt: string;
  reusedProfile: boolean;
  teamMember: boolean;
}

/**
 * Step 2: create the account. Riot is asked again here (a client can be tampered with); only a
 * verified Riot ID creates anything. History, mastery and proficiency follow in the background.
 */
export async function createPlayerAccountAction(input: { username: string; riotId: string; teamMember?: boolean }): Promise<Result<CreatedAccountView>> {
  try {
    const session = await requirePermission("manage-users");
    const db = await getAppDb();
    const identity = await verifyRiotIdentity(db, input.riotId, createVerificationClient(), { platformHint: defaultPlatform() });
    if (identity.status !== "verified") return { ok: false, error: identity.message };
    if (typeof input.teamMember !== "boolean") return { ok: false, error: "Choose whether they join the team or use the app for themselves." };
    const created = await createVerifiedPlayerAccount(db, { username: input.username, identity, teamMember: input.teamMember, createdByUserId: session.userId });
    await recordAudit(db, session, { action: "account.create", target: { type: "user", id: created.user.id, name: created.user.username }, details: { teamMember: input.teamMember } });
    after(() => kickoffAccountSync(db, created.playerId));
    touchAdmin();
    return { ok: true, data: { userId: created.user.id, playerId: created.playerId, username: created.user.username, riotId: identity.riotId, temporaryPassword: created.temporaryPassword, expiresAt: created.expiresAt.toISOString(), reusedProfile: created.reusedProfile, teamMember: input.teamMember } };
  } catch (err) {
    return fail(err);
  }
}

/**
 * Team membership for a player profile (Admin only): the team workspace, the Players directory
 * and the lineup, or personal use only. Nothing of the person's own data changes either way. The
 * Owner's profile only by the Owner (another administrator could otherwise take the Owner out of
 * Players and the lineup).
 */
export async function setTeamMemberAction(playerId: string, member: boolean): Promise<Result> {
  try {
    const session = await requirePermission("manage-users");
    if (typeof member !== "boolean") return { ok: false, error: "Choose team member or personal use." };
    const db = await getAppDb();
    await guardProfileAccount(db, session.userId, playerId, "change the team membership of");
    const { getOrCreateTeam, setTeamMember } = await import("@/server/repositories/team");
    // A change that does nothing (already a team member, or already personal use) records nothing.
    // The profile's row locked from the read to the write: two calls at once each see the other's result.
    const changed = await db.transaction(async (tx) => {
      const [before] = await tx.select({ teamMember: playersTable.teamMember }).from(playersTable).where(eq(playersTable.id, playerId)).for("update");
      await setTeamMember(tx, (await getOrCreateTeam(tx)).id, playerId, member);
      return before?.teamMember !== member;
    });
    if (changed) await recordAudit(db, session, { action: "account.team-member", target: { type: "player", id: playerId, name: await auditPlayerName(db, playerId) }, details: { teamMember: member } });
    touchAdmin();
    revalidatePath("/team");
    revalidatePath("/players");
    return { ok: true, data: null };
  } catch (err) {
    return fail(err);
  }
}

/** Admin password reset: a new random temporary password, shown once. The old password stops working and the account is signed out everywhere. */
export async function resetPasswordAction(userId: string): Promise<Result<{ temporaryPassword: string; expiresAt: string }>> {
  try {
    const session = await requirePermission("manage-users");
    const db = await getAppDb();
    const issued = await resetPasswordToTemporary(db, session.userId, userId);
    await recordAudit(db, session, { action: "account.password-reset", target: { type: "user", id: userId } });
    touchAdmin();
    return { ok: true, data: { temporaryPassword: issued.password, expiresAt: issued.expiresAt.toISOString() } };
  } catch (err) {
    return fail(err);
  }
}

/**
 * Withdraws a temporary password before it is used: it no longer signs in, and the account has no
 * usable password until a new one is issued. One audit row (labels only), none for a withdrawal
 * that changes nothing.
 */
export async function withdrawTemporaryPasswordAction(userId: string): Promise<Result<{ changed: boolean }>> {
  try {
    const session = await requirePermission("manage-users");
    const db = await getAppDb();
    const { changed } = await withdrawTemporaryPassword(db, session.userId, userId);
    if (changed) await recordAudit(db, session, { action: "account.password-withdrawn", target: { type: "user", id: userId } });
    touchAdmin();
    // `changed: false` (another administrator withdrew it first): the dialog says nothing was changed, not that it was withdrawn.
    return { ok: true, data: { changed } };
  } catch (err) {
    return fail(err);
  }
}

export async function setAccountActiveAction(userId: string, active: boolean): Promise<Result> {
  try {
    const session = await requirePermission("manage-users");
    const db = await getAppDb();
    // Reactivating an active account, or deactivating an inactive one, changes nothing and records nothing.
    const { changed } = await setAccountActive(db, session.userId, userId, active);
    if (changed) await recordAudit(db, session, { action: active ? "account.activate" : "account.deactivate", target: { type: "user", id: userId } });
    touchAdmin();
    return { ok: true, data: null };
  } catch (err) {
    return fail(err);
  }
}

/** Reactivate with a new temporary password (a deactivation made for security): shown once; the old password never works again. */
export async function reactivateWithTemporaryPasswordAction(userId: string): Promise<Result<{ temporaryPassword: string; expiresAt: string }>> {
  try {
    const session = await requirePermission("manage-users");
    const db = await getAppDb();
    const issued = await reactivateWithTemporaryPassword(db, session.userId, userId);
    await recordAudit(db, session, { action: "account.activate", target: { type: "user", id: userId }, details: { temporaryIssued: true } });
    touchAdmin();
    return { ok: true, data: { temporaryPassword: issued.password, expiresAt: issued.expiresAt.toISOString() } };
  } catch (err) {
    return fail(err);
  }
}

/**
 * Deletes an account; its profile is archived, or with `eraseProfile` deleted too (pools, Riot
 * accounts and statistics), which needs the account's username typed (`confirmation`), as the
 * dialog asks.
 */
export async function deleteAccountAction(userId: string, options: { eraseProfile?: boolean; confirmation?: string } = {}): Promise<Result> {
  try {
    const session = await requirePermission("manage-users");
    const db = await getAppDb();
    const name = await auditUserName(db, userId);
    if (options.eraseProfile && name === null) return { ok: false, error: "Account not found. Nothing was deleted." };
    if (options.eraseProfile && !typedMatches(options.confirmation, name ?? "")) return { ok: false, error: "Type their username to delete the profile too. Nothing was deleted." };
    await deleteAccount(db, session.userId, userId, { eraseProfile: !!options.eraseProfile });
    await recordAudit(db, session, { action: "account.delete", target: { type: "user", id: userId, name }, details: { profileErased: !!options.eraseProfile } });
    touchAdmin();
    return { ok: true, data: null };
  } catch (err) {
    return fail(err);
  }
}

/** Permanently deletes a player profile that has no account; `confirmation` is the profile's name, typed. */
export async function deleteProfileAction(playerId: string, confirmation: string): Promise<Result> {
  try {
    const session = await requirePermission("manage-users");
    const db = await getAppDb();
    const name = await auditPlayerName(db, playerId);
    if (name === null) return { ok: false, error: "Player not found. Nothing was deleted." };
    if (!typedMatches(confirmation, name)) return { ok: false, error: "Type the profile's name to delete it. Nothing was deleted." };
    await deleteProfile(db, playerId);
    await recordAudit(db, session, { action: "profile.delete", target: { type: "player", id: playerId, name } });
    touchAdmin();
    return { ok: true, data: null };
  } catch (err) {
    return fail(err);
  }
}

/**
 * Administrator access on or off for another account (any administrator; never your own; the
 * Owner always has it). Recorded in the audit log; it applies from that account's next request.
 */
export async function setAdministratorAction(userId: string, on: boolean): Promise<Result> {
  try {
    const session = await requirePermission("manage-users");
    if (typeof on !== "boolean") return { ok: false, error: "Choose whether they are an administrator." };
    const db = await getAppDb();
    const { user, changed } = await setAdministrator(db, session.userId, userId, on);
    if (changed) await recordAudit(db, session, { action: on ? "account.admin-grant" : "account.admin-revoke", target: { type: "user", id: userId, name: user.username } });
    touchAdmin();
    return { ok: true, data: null };
  } catch (err) {
    return fail(err);
  }
}

export async function setAccountRoleAction(userId: string, role: "owner" | "player"): Promise<Result> {
  try {
    const session = await requirePermission("manage-users");
    if (role !== "owner" && role !== "player") return { ok: false, error: "Unknown role." };
    const db = await getAppDb();
    const changed = await changedUnderLock(db, userId, (tx) => setAccountRole(tx, session.userId, userId, role), (before, after) => before.role !== after.role);
    if (changed) await recordAudit(db, session, { action: "account.role", target: { type: "user", id: userId }, details: { role } });
    touchAdmin();
    return { ok: true, data: null };
  } catch (err) {
    return fail(err);
  }
}

/**
 * Change your own password (everyone): the current password re-authenticates the change, the
 * new one is typed twice, and every other device is signed out (this one stays signed in). An
 * account that has no password yet (from the short-lived passwordless sign-in) sets its first
 * one here while its session lasts.
 *
 * Checking the current password is a guess like a sign-in's, so it draws on the sign-in's attempt
 * budget (auth/sign-in.ts): the same two keys, the account with the address and the address alone,
 * claimed before the check, on the website and the desktop alike. A refused attempt checks nothing;
 * a wrong one stays counted and waits 400 ms; a right one is withdrawn and clears the account's
 * failures, as a right sign-in does.
 *
 * The new password is written only if nothing changed the account since it was read here
 * (repositories/users.ts, setOwnPassword; RV-S3-C1): a Reset password, a deactivation or "Sign out
 * everywhere" committed while the passwords were checked stays in force, and the member is told to
 * sign in again.
 */
export async function changeOwnPasswordAction(input: { current: string; next: string; confirm: string }): Promise<Result> {
  try {
    const session = await requireSession();
    if (!session.userId) return { ok: false, error: "No account session." };
    if (isVerificationAccount(session)) return { ok: false, error: "This account's password is kept by the verify-account job; it cannot be changed here." };
    // The certification account has no password of its own: its window's (auth/certification-account.ts).
    if (isCertificationAccount(session)) return { ok: false, error: CERTIFICATION_VIEW_ONLY };
    if (input.next !== input.confirm) return { ok: false, error: "The two new passwords do not match." };
    const weak = validatePasswordStrength(input.next);
    if (weak) return { ok: false, error: weak };
    const db = await getAppDb();
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, session.userId));
    if (!user) return { ok: false, error: "Account not found." };
    if (user.passwordHash) {
      const ip = clientIp(await headers());
      const keys = [throttleKey(user.username, ip), throttleKey("*", ip)];
      const attempt = await claimAttempt(db, keys);
      if (attempt.wait > 0) return { ok: false, error: tooManyAttempts(attempt.wait) };
      const right = await verifyPassword(input.current, user.passwordHash).catch(async (err: unknown) => {
        await attempt.withdraw(); // an error is not a wrong guess
        throw err;
      });
      if (!right) {
        // The attempt's rows stay: they are this failure.
        await new Promise((r) => setTimeout(r, 400));
        return { ok: false, error: "Current password is incorrect." };
      }
      await attempt.withdraw();
      await clearFailures(db, keys[0]!);
    }
    if (user.passwordHash && (await verifyPassword(input.next, user.passwordHash))) return { ok: false, error: "Choose a password different from the current one." };
    if (!(await setOwnPassword(db, user.id, input.next, { was: user.passwordHash, token: await currentSessionToken() }))) return { ok: false, error: PASSWORD_CHANGED_ELSEWHERE };
    await recordAudit(db, session, { action: "password.change", target: { type: "user", id: user.id, name: user.username } });
    revalidatePath("/settings");
    return { ok: true, data: null };
  } catch (err) {
    return fail(err);
  }
}

/**
 * One-time completion for the Owner's account when it has no player profile (an Owner from before
 * automatic profiles, or after a recovery). Every other account gets its profile from an
 * administrator, with the account, and its Riot IDs checked: an account without one (the Production
 * check's verification account) must not give itself a profile, which would put it among the players
 * and start Riot collection for it.
 */
export async function completeProfileAction(input: { riotId: string; platform: string; extraRiot?: RiotIdInput[]; primaryRole: Role; secondaryRole?: Role | null }): Promise<Result<{ playerId: string }>> {
  try {
    const session = await requireOwner();
    if (!session.userId) return { ok: false, error: "No account session." };
    const db = await getAppDb();
    const user = await completeLegacyProfile(db, session.userId, { primaryRiot: { riotId: input.riotId, platform: input.platform }, extraRiot: input.extraRiot ?? [], primaryRole: input.primaryRole, secondaryRole: input.secondaryRole ?? null });
    if (user.playerId) after(() => kickoffAccountSync(db, user.playerId!));
    revalidatePath("/me");
    revalidatePath("/team");
    revalidatePath("/players");
    return { ok: true, data: { playerId: user.playerId! } };
  } catch (err) {
    return fail(err);
  }
}

/* ---------------- Permissions (administrators only: no level or group holds "manage-users") ---------------- */

/** Assign a player a preset (null = the default preset) or a custom set of capabilities. */
export async function setUserPermissionsAction(userId: string, choice: { presetId: string | null } | { custom: string[] }): Promise<Result> {
  try {
    const session = await requirePermission("manage-users");
    const { setUserPermissions } = await import("@/server/repositories/permissions");
    const db = await getAppDb();
    const changed = await changedUnderLock(db, userId, (tx) => setUserPermissions(tx, session.userId, userId, choice), (before, after) => levelOf(before) !== levelOf(after));
    if (changed) await recordAudit(db, session, { action: "account.permissions", target: { type: "user", id: userId }, details: "custom" in choice ? { level: "custom", capabilities: choice.custom.length } : { level: (choice.presetId && (await auditPresetName(db, choice.presetId))) || "default" } });
    touchAdmin();
    return { ok: true, data: null };
  } catch (err) {
    return fail(err);
  }
}

/** Set an account's access level: Owner, a preset level, or Custom (see setAccessLevel for the protections). */
export async function setAccessLevelAction(userId: string, choice: { level: "owner" } | { level: "preset"; presetId: string } | { level: "custom"; capabilities: string[] }): Promise<Result> {
  try {
    const session = await requirePermission("manage-users");
    if (!choice || !["owner", "preset", "custom"].includes(choice.level)) return { ok: false, error: "Choose an access level." };
    const { setAccessLevel } = await import("@/server/repositories/permissions");
    const db = await getAppDb();
    const changed = await changedUnderLock(db, userId, (tx) => setAccessLevel(tx, session.userId, userId, choice), (before, after) => levelOf(before) !== levelOf(after) || before.role !== after.role);
    if (changed) await recordAudit(db, session, { action: "account.access", target: { type: "user", id: userId }, details: { level: choice.level === "preset" ? ((await auditPresetName(db, choice.presetId)) ?? "preset") : choice.level } });
    touchAdmin();
    return { ok: true, data: null };
  } catch (err) {
    return fail(err);
  }
}

/** Additional access groups for an account (administrators only; never your own; groups never include administrator rights). */
export async function setAccessGroupsAction(userId: string, groups: string[]): Promise<Result> {
  try {
    const session = await requirePermission("manage-users");
    if (!Array.isArray(groups)) return { ok: false, error: "Choose the additional access." };
    const { setAccessGroups } = await import("@/server/repositories/permissions");
    const db = await getAppDb();
    const changed = await changedUnderLock(db, userId, (tx) => setAccessGroups(tx, session.userId, userId, groups), (before, after) => groupsOf(before) !== groupsOf(after));
    if (changed) await recordAudit(db, session, { action: "account.groups", target: { type: "user", id: userId }, details: { groups: sanitiseAccessGroups(groups).join(", ") || "none" } });
    touchAdmin();
    return { ok: true, data: null };
  } catch (err) {
    return fail(err);
  }
}

export async function savePermissionPresetAction(input: { id?: string | null; name: string; description?: string; capabilities: string[] }): Promise<Result<{ id: string }>> {
  try {
    const session = await requirePermission("manage-users");
    const { savePermissionPreset } = await import("@/server/repositories/permissions");
    const db = await getAppDb();
    const id = await savePermissionPreset(db, input);
    await recordAudit(db, session, { action: "preset.save", target: { type: "preset", id, name: input.name }, details: { capabilities: input.capabilities.length } });
    touchAdmin();
    return { ok: true, data: { id } };
  } catch (err) {
    return fail(err);
  }
}

export async function deletePermissionPresetAction(id: string): Promise<Result> {
  try {
    const session = await requirePermission("manage-users");
    const { deletePermissionPreset } = await import("@/server/repositories/permissions");
    const db = await getAppDb();
    const name = await auditPresetName(db, id);
    await deletePermissionPreset(db, id);
    await recordAudit(db, session, { action: "preset.delete", target: { type: "preset", id, name } });
    touchAdmin();
    return { ok: true, data: null };
  } catch (err) {
    return fail(err);
  }
}
