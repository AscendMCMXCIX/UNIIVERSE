"use server";

import { publicErrorMessage } from "@/server/errors";
import { releaseLease } from "@/server/jobs/background";
import { revalidatePath } from "@/server/revalidate";
import { getAppDb } from "@/server/bootstrap";
import { requirePermission, requireRiotAccountEditor } from "@/server/auth/session";
import { AccountError, accountForBrowser, addAccount, checkNewAccount, listAccountsForPlayer, listPendingAccounts, removeAccount, reorderAccounts, setMainAccount, withoutRank, type RiotAccountRecord } from "@/server/accounts/repository";
import { syncAccount } from "@/server/accounts/sync";
import { accountSyncLeaseKey, accountSyncRetryIn, claimAccountSync, isSyncableAccount, REFRESH_COOLDOWN_MS, ACCOUNT_ACTION_BUDGET_MS, SCHEDULED_SYNC_LEASE_MS } from "@/server/accounts/refresh";
import { changeAccountRiotId, type RiotIdChange } from "@/server/accounts/change-riot-id";
import { createRiotClient, parsePlatforms } from "@/server/riot/api/client";
import { browserTestRiotClient } from "@/server/riot/browser-test";
import { createVerificationClient, lookupRiotId } from "@/server/riot/verify-identity";
import { checkRiotCredential, riotKeyCheckLimits, type CredentialState } from "@/server/riot/credential";
import { invalidateProficiencyCache } from "@/server/proficiency/service";
import { defaultPlatform } from "@/server/riot/configured";
import { canViewPlayerStats } from "@/server/auth/permissions";
import { auditPlayerName, recordAudit } from "@/server/audit/log";
import type { Session } from "@/server/auth/permissions";
import type { Db } from "@/server/db/types";

type Result<T = null> = { ok: true; data: T } | { ok: false; error: string };
const fail = (err: unknown): Result<never> => ({ ok: false, error: err instanceof AccountError ? err.message : publicErrorMessage(err) });

function touch() {
  revalidatePath("/team");
  revalidatePath("/players");
  revalidatePath("/me");
}

/**
 * A change to someone else's Riot accounts (an administrator's, from Users & Permissions) is
 * recorded; a member's own changes are not (they wait for OD9, as every member's own change does).
 * The record names the profile and the account by its label (Main or Alt), never its Riot ID or
 * PUUID.
 */
async function auditOthers(db: Db, session: Session, playerId: string, action: "riot.link" | "riot.unlink" | "riot.replace" | "riot.main", details: Record<string, string>): Promise<void> {
  if (session.playerId === playerId) return;
  await recordAudit(db, session, { action, target: { type: "player", id: playerId, name: await auditPlayerName(db, playerId) }, details });
  revalidatePath("/admin/audit");
}

/**
 * Links a Riot ID to a player. Only the Riot ID is needed, and Riot must know it: it is asked
 * first, as for an administrator's Add Player Account and with the same messages (lookupRiotId,
 * server/riot/verify-identity.ts). A Riot ID Riot does not know is refused, and so is one Riot
 * cannot be asked about right now (no key, a refused key, a rate limit, Riot down), with a message
 * to try again: nothing is linked unchecked. What needs no request comes first, as before (the
 * format, an erasure, the Riot ID already linked: checkNewAccount), so a Riot ID refused anyway is
 * never sent to Riot. The account is stored under Riot's spelling with the PUUID Riot gave, so the
 * same Riot account already linked under another name is refused too; when it is this profile's
 * own account (renamed in Riot since), the refusal names it and says so. Riot confirms the server
 * during the first sync (the configured default platform is the fallback until then), and
 * accounts carry no type or role of their own: the role belongs to the player profile.
 */
export async function addPlayerAccountAction(playerId: string, input: { riotId: string; platform?: string }): Promise<Result<RiotAccountRecord>> {
  try {
    const session = await requireRiotAccountEditor(playerId);
    const db = await getAppDb();
    const request = { ownerType: "player" as const, playerId, riotId: input.riotId, platform: input.platform?.trim() || defaultPlatform() };
    const { platform } = await checkNewAccount(db, request);
    // One deadline for Riot's check and the first sync (ACCOUNT_ACTION_BUDGET_MS), as for a
    // changed Riot ID: a check it stops is Riot being busy ("try again"), and nothing is linked.
    const deadline = Date.now() + ACCOUNT_ACTION_BUDGET_MS;
    const riot = await lookupRiotId(input.riotId, createVerificationClient({ deadline }), { platformHint: platform });
    if (riot.status !== "found") return { ok: false, error: riot.message };
    // The Riot account may already be this profile's own, stored under its name before a rename in
    // Riot (the stored name follows at the next Riot ID check, sync.ts) or under another server or
    // letter case: said as such, naming that account, which is the profile's own data. Any other
    // holder gets addAccount's words, which name nobody.
    const own = (await listAccountsForPlayer(db, playerId)).find((a) => a.puuid === riot.puuid);
    if (own) return { ok: false, error: own.riotId === riot.riotId ? `${riot.riotId} is already one of your linked accounts.` : `${riot.riotId} is your linked account ${own.riotId}, renamed in Riot. Its name here updates on its own, or now with Change Riot ID in its menu.` };
    const account = await addAccount(db, { ...request, riotId: riot.riotId, puuid: riot.puuid });
    await auditOthers(db, session, playerId, "riot.link", { account: account.label });
    // The first sync at once when a key is available, so the user sees the account's data (under
    // the account's sync lease, like every sync: a view's slice must not start on the new row
    // while this runs). The claim is given back as soon as the sync is done, as the sign-up
    // kickoff does, so the page's own refresh carries the history on at once, not 100 s later. Its
    // Riot client carries the same deadline, so the sync ends inside the lease, never waiting out
    // Riot's limits while the person waits; the next sync carries on.
    const client = createRiotClient({ deadline });
    const claimedAt = new Date();
    if (client && (await claimAccountSync(db, account.id, SCHEDULED_SYNC_LEASE_MS, claimedAt))) {
      try {
        await syncAccount(db, client, account, { maxMatchesPerRun: 20 });
      } finally {
        await releaseLease(db, accountSyncLeaseKey(account.id), claimedAt);
      }
    }
    invalidateProficiencyCache();
    touch();
    const fresh = (await listAccountsForPlayer(db, playerId)).find((a) => a.id === account.id) ?? account;
    // The answer reaches the browser: never the PUUID, and a teammate's rank only for those who may see it.
    return { ok: true, data: canViewPlayerStats(session, playerId) ? accountForBrowser(fresh) : withoutRank(accountForBrowser(fresh)) };
  } catch (err) {
    return fail(err);
  }
}

/**
 * Change the Riot ID of a linked account. A rename of the same Riot account updates the name and
 * keeps everything; a different Riot account needs `confirmReplace` (the UI asks first).
 */
export async function changeRiotIdAction(playerId: string, accountId: string, riotId: string, options: { confirmReplace?: boolean } = {}): Promise<Result<RiotIdChange>> {
  try {
    const session = await requireRiotAccountEditor(playerId);
    const db = await getAppDb();
    // One deadline for the lookup and the replacement's first sync (ACCOUNT_ACTION_BUDGET_MS): a
    // lookup it stops is "Riot is not answering right now, so nothing was changed".
    const client = createRiotClient({ deadline: Date.now() + ACCOUNT_ACTION_BUDGET_MS });
    if (!client) return { ok: false, error: "Riot verification is not available right now, so nothing was changed." };
    const account = (await listAccountsForPlayer(db, playerId)).find((a) => a.id === accountId);
    if (!account) return { ok: false, error: "Account not found." };
    const r = await changeAccountRiotId(db, client, account, riotId, options);
    if (r.kind !== "different-account") {
      // The same Riot ID typed again changes nothing, so nothing is recorded.
      if (r.kind === "replaced" || r.riotId !== account.riotId) await auditOthers(db, session, playerId, "riot.replace", { account: account.label, riotChange: r.kind });
      invalidateProficiencyCache();
      touch();
    }
    return { ok: true, data: r };
  } catch (err) {
    return fail(err);
  }
}

export async function removePlayerAccountAction(playerId: string, accountId: string): Promise<Result> {
  try {
    const session = await requireRiotAccountEditor(playerId);
    const db = await getAppDb();
    // The account must belong to the player the caller may edit (never someone else's).
    const account = (await listAccountsForPlayer(db, playerId)).find((a) => a.id === accountId);
    if (!account) return { ok: false, error: "Account not found." };
    await removeAccount(db, accountId);
    await auditOthers(db, session, playerId, "riot.unlink", { account: account.label });
    invalidateProficiencyCache();
    touch();
    return { ok: true, data: null };
  } catch (err) {
    return fail(err);
  }
}

/** Makes one of the player's linked accounts their Main (the others become Alts; all keep counting). */
export async function setMainAccountAction(playerId: string, accountId: string): Promise<Result> {
  try {
    const session = await requireRiotAccountEditor(playerId);
    const db = await getAppDb();
    // Already the Main (a double click, a stale page): nothing changes, so nothing is recorded.
    const wasMain = (await listAccountsForPlayer(db, playerId)).find((a) => a.id === accountId)?.label === "main";
    await setMainAccount(db, playerId, accountId);
    if (!wasMain) await auditOthers(db, session, playerId, "riot.main", { account: "main" });
    touch();
    return { ok: true, data: null };
  } catch (err) {
    return fail(err);
  }
}

/** Saves the player's order of their linked accounts (the Main stays first). Presentation only. */
export async function reorderAccountsAction(playerId: string, orderedIds: string[]): Promise<Result> {
  try {
    await requireRiotAccountEditor(playerId);
    if (!Array.isArray(orderedIds) || orderedIds.length > 50 || orderedIds.some((id) => typeof id !== "string")) return { ok: false, error: "That order could not be read." };
    const db = await getAppDb();
    await reorderAccounts(db, playerId, orderedIds);
    touch();
    return { ok: true, data: null };
  } catch (err) {
    return fail(err);
  }
}

/**
 * Retry sync, on an account that is Delayed or needs attention: the full sync of that one account,
 * under the same per-account lease and cooldown as a profile's Refresh (server/accounts/refresh.ts),
 * so repeated clicks, or a retry beside a Refresh or the scheduler, never ask Riot twice. It says
 * what the sync found, never "up to date" for the click alone. Its Riot client carries a deadline
 * (ACCOUNT_ACTION_BUDGET_MS), so it ends inside the lease the scheduler respects; a sync stopped by
 * it says so (`outOfTime`), and the next sync carries on.
 */
export async function syncPlayerAccountAction(playerId: string, accountId: string): Promise<Result<{ status: "ok" | "pending" | "unresolved" | "failed"; newGames: number; error?: string; outOfTime?: boolean } | { status: "recent"; retryInSeconds: number }>> {
  try {
    await requireRiotAccountEditor(playerId);
    const db = await getAppDb();
    const client = createRiotClient({ deadline: Date.now() + ACCOUNT_ACTION_BUDGET_MS }) ?? browserTestRiotClient(db);
    if (!client) return { ok: false, error: "RIOT_API_KEY is not configured on the server, so accounts cannot be synced yet." };
    const account = (await listAccountsForPlayer(db, playerId)).find((a) => a.id === accountId);
    if (!account) return { ok: false, error: "Account not found." };
    if (!isSyncableAccount(account)) return { ok: false, error: "Demo accounts are not read from Riot; their games are sample data." };
    if (!(await claimAccountSync(db, account.id, REFRESH_COOLDOWN_MS))) return { ok: true, data: { status: "recent", retryInSeconds: await accountSyncRetryIn(db, [account.id]) } };
    const r = await syncAccount(db, client, account, { maxMatchesPerRun: 60 });
    if (r.matchesFolded > 0 || r.masteryRows > 0) invalidateProficiencyCache();
    touch();
    return { ok: true, data: { status: r.status, newGames: r.matchesFolded, error: r.error, outOfTime: !!r.outOfTime } };
  } catch (err) {
    return fail(err);
  }
}

/** Owner: re-run the sync for every linked account that is not currently synced (bounded). */
export async function retryPendingAccountsAction(): Promise<Result<{ attempted: number; synced: number; pending: number; failed: number; skipped: number }>> {
  try {
    await requirePermission("manage-data");
    const db = await getAppDb();
    const started = Date.now();
    // The client carries the 40-second budget, so no request waits for Riot's rate limits past it.
    const client = createRiotClient({ deadline: started + 40_000 });
    if (!client) return { ok: false, error: "RIOT_API_KEY is not configured on the server." };
    const pending = await listPendingAccounts(db, 20);
    let attempted = 0;
    let skipped = 0;
    let synced = 0;
    let stillPending = 0;
    let failed = 0;
    for (const account of pending) {
      if (Date.now() - started > 40_000) break;
      // An account the scheduler or a Refresh is syncing right now is left to that run.
      if (!(await claimAccountSync(db, account.id, SCHEDULED_SYNC_LEASE_MS))) {
        skipped += 1;
        continue;
      }
      attempted += 1;
      const r = await syncAccount(db, client, account, { maxMatchesPerRun: 20 });
      if (r.status === "ok") synced += 1;
      else if (r.status === "pending") stillPending += 1;
      else failed += 1;
      // Out of time (the account is left as it was): the next one would wait the same way.
      if (r.outOfTime) break;
    }
    invalidateProficiencyCache();
    touch();
    revalidatePath("/settings");
    return { ok: true, data: { attempted, synced, pending: stillPending, failed, skipped } };
  } catch (err) {
    return fail(err);
  }
}

/**
 * Owner: whether the configured key is accepted right now (checkRiotCredential). One platform-status
 * request; while a refusal is recorded, also the requests an account sync makes for at most one
 * linked account per server. Bounded by the key check's deadline (riotKeyCheckLimits: 30 s).
 */
export async function checkRiotKeyAction(): Promise<Result<{ state: CredentialState; message: string; statusCode: number | null }>> {
  try {
    await requirePermission("manage-data");
    const started = Date.now();
    const db = await getAppDb();
    const client = createRiotClient(riotKeyCheckLimits(started));
    if (!client) return { ok: true, data: { state: "not-configured", message: "RIOT_API_KEY is not configured on the server.", statusCode: null } };
    const r = await checkRiotCredential(db, client, parsePlatforms(process.env.RIOT_PLATFORMS)[0] ?? "oc1");
    revalidatePath("/settings");
    return { ok: true, data: { state: r.state, message: r.message, statusCode: r.statusCode } };
  } catch (err) {
    return fail(err);
  }
}
