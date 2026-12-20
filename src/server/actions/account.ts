"use server";

import { revalidatePath } from "@/server/revalidate";
import { getAppDb } from "@/server/bootstrap";
import { requireSession } from "@/server/auth/session";
import { getUser, UserError } from "@/server/repositories/users";
import { recordAudit } from "@/server/audit/log";
import { changeUsername, loadSocialLinks, removeAvatar, setAvatar, setDisplayName, setSocialLinks } from "@/server/repositories/profile";
import { invalidatePublicTeam } from "@/server/public/team";
import { normaliseSocialLinks, SOCIAL_LABELS, type SocialKind, type SocialLinks } from "@/domain/social-links";
import { decodeDataUrl } from "@/server/images";
import { isVerificationAccount } from "@/server/auth/verification-account";
import { CERTIFICATION_VIEW_ONLY, isCertificationAccount } from "@/server/auth/certification-account";
import { currentSessionToken } from "@/server/auth/session";
import { revokeOtherSessions } from "@/server/auth/sessions";

/** The verification account keeps the name its job gives it (server/jobs/verify-account.ts). */
const KEPT_BY_JOB = "This account's name and password are kept by the verify-account job; they cannot be changed here.";

/*
  Self-service account details (everyone, for their own account only): display name, username and
  profile picture. The account is always the session's own; no id is accepted from the page. Passwords live in users.ts (changeOwnPasswordAction) and always need the current one.
*/

type Result<T = null> = { ok: true; data: T } | { ok: false; error: string };

const fail = (err: unknown): Result<never> => ({ ok: false, error: err instanceof UserError || (err as Error).name === "NotAuthorizedError" ? (err as Error).message : "Something went wrong. Please try again." });

/** Every change here shows on the public team page too: it refreshes on the next request instead of within its cache's minute. */
function touch() {
  invalidatePublicTeam();
  for (const path of ["/settings", "/players", "/team", "/overview"]) revalidatePath(path);
  revalidatePath("/", "layout");
}

export async function changeUsernameAction(username: string): Promise<Result<{ username: string }>> {
  try {
    const session = await requireSession();
    if (!session.userId) return { ok: false, error: "No account session." };
    if (isVerificationAccount(session)) return { ok: false, error: KEPT_BY_JOB };
    if (isCertificationAccount(session)) return { ok: false, error: CERTIFICATION_VIEW_ONLY };
    const db = await getAppDb();
    const r = await changeUsername(db, session.userId, username);
    // Members' own changes are in the activity log since OD9 (23 Nov 2026), without the names themselves.
    if (r.username !== session.username) await recordAudit(db, session, { action: "self.username", target: { type: "user", id: session.userId } });
    touch();
    return { ok: true, data: r };
  } catch (err) {
    return fail(err);
  }
}

/** The visible name (Team, Players, profiles, cards…). The username stays as it is. */
export async function changeDisplayNameAction(displayName: string): Promise<Result<{ displayName: string }>> {
  try {
    const session = await requireSession();
    if (!session.userId) return { ok: false, error: "No account session." };
    if (isVerificationAccount(session)) return { ok: false, error: KEPT_BY_JOB };
    if (isCertificationAccount(session)) return { ok: false, error: CERTIFICATION_VIEW_ONLY };
    if (typeof displayName !== "string") return { ok: false, error: "Enter a display name." };
    const db = await getAppDb();
    const before = await getUser(db, session.userId);
    const r = await setDisplayName(db, session.userId, displayName);
    if (r.displayName !== before?.displayName) await recordAudit(db, session, { action: "self.display-name", target: { type: "user", id: session.userId } });
    touch();
    return { ok: true, data: r };
  } catch (err) {
    return fail(err);
  }
}

/**
 * The member's own YouTube, Twitch and Discord as stored, shown publicly or not, for the Player
 * Card Studio's Links step (it loads them when it opens). Always the session's own profile.
 */
export async function ownSocialLinksAction(): Promise<Result<{ links: SocialLinks | null }>> {
  try {
    const session = await requireSession();
    if (!session.playerId) return { ok: false, error: "Social links belong to a player profile, and this account has none." };
    const links = (await loadSocialLinks(await getAppDb(), [session.playerId])).get(session.playerId) ?? null;
    return { ok: true, data: { links } };
  } catch (err) {
    return fail(err);
  }
}

/**
 * The member's own YouTube, Twitch and Discord, each with "Show publicly" (Settings, the welcome
 * step and the Player Card Studio). Always the session's own profile; every value is checked again
 * here, and a link is public only when the form says so in so many words (isShownPublicly).
 */
export async function saveSocialLinksAction(input: Partial<Record<SocialKind, { value?: unknown; public?: unknown }>>): Promise<Result<{ links: SocialLinks | null }>> {
  try {
    const session = await requireSession();
    if (!session.playerId) return { ok: false, error: "Social links belong to a player profile, and this account has none." };
    if (!input || typeof input !== "object") return { ok: false, error: "Nothing to save." };
    const r = normaliseSocialLinks(input);
    if (!r.ok) return { ok: false, error: `${SOCIAL_LABELS[r.kind]}: ${r.error}` };
    await setSocialLinks(await getAppDb(), session.playerId, r.links);
    touch();
    return { ok: true, data: { links: r.links } };
  } catch (err) {
    return fail(err);
  }
}

/** Upload a picture as a data URL (the browser has already cropped it to a 256×256 square). */
export async function uploadAvatarAction(dataUrl: string): Promise<Result<{ url: string }>> {
  try {
    const session = await requireSession();
    if (!session.userId) return { ok: false, error: "No account session." };
    if (typeof dataUrl !== "string" || dataUrl.length > 600_000) return { ok: false, error: "That picture is too large (400 KB at most)." };
    const data = decodeDataUrl(dataUrl);
    if (!data) return { ok: false, error: "Use a PNG, JPEG or WebP picture." };
    const db = await getAppDb();
    const version = await setAvatar(db, session.userId, data);
    await recordAudit(db, session, { action: "self.picture", target: { type: "user", id: session.userId } });
    touch();
    return { ok: true, data: { url: `/api/avatars/${session.userId}?v=${version}` } };
  } catch (err) {
    return fail(err);
  }
}

export async function removeAvatarAction(): Promise<Result> {
  try {
    const session = await requireSession();
    if (!session.userId) return { ok: false, error: "No account session." };
    const db = await getAppDb();
    const removed = await removeAvatar(db, session.userId);
    if (removed) await recordAudit(db, session, { action: "self.picture-remove", target: { type: "user", id: session.userId } });
    touch();
    return { ok: true, data: null };
  } catch (err) {
    return fail(err);
  }
}

/**
 * Settings → Sign out of other devices: ends every session of the account except this one. Not
 * audited (OD9 records members' own username, display name and picture changes, not their
 * sign-ins), and no count is returned.
 */
export async function signOutOtherDevicesAction(): Promise<Result> {
  try {
    const session = await requireSession();
    if (!session.userId) return { ok: false, error: "No account session." };
    const token = await currentSessionToken();
    if (!token) return { ok: false, error: "No account session." };
    await revokeOtherSessions(await getAppDb(), session.userId, token);
    return { ok: true, data: null };
  } catch (err) {
    return fail(err);
  }
}
