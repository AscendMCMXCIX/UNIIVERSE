import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";

/*
  The certification account (ADR 0021's D2; docs/2.0/PLAN.md, phase 8, 8z; auth/certification-account.ts),
  on both engines:
    - migration 0077's rules for its row: users_certification_plain refuses every right, profile or
      password of its own (23514), users_one_certification_idx a second one (23505);
    - creating it: switched off, no window, no password, set up, recorded;
    - its window: switched on with a new password of four groups of five from the 32-character
      alphabet (100 bits, the strength rule passed), hashed into the window's row alone, for 7 days by
      the database's clock; refused while open; over an ended window not yet closed, that window is
      closed first; Extend to 21 days and its refusals; switched off by the Owner and by the
      housekeeping, the desktop sessions noted; idempotent;
    - Admin's other changes refuse it at each of their sites, the activation paths included, and change
      no row; the erasure refuses it; its own changes refuse it; deleting it works;
    - the panel's four actions: the Owner's alone;
    - its sessions and sign-in (8e, 8f): never a website session (createSession refuses one, and a
      website token of it resolves nothing); a desktop one only while its window is open; the
      sign-in on the desktop alone, against the open window's hash alone, never the users row's;
      switching on over an ended window tells the old token account-ended, and the old password fails;
    - Admin → People's view of it, and the account audit's two counts;
    - the password: in the opening's answer alone, never in a log line, the activity log or any table;
    - no request to Riot, from the Owner's side and along the account's own path on the desktop: its
      sign-in, the refresh, every action the desktop may call, both pictures and its sign-out.
  The accounts are synthetic, their passwords random per run, and nothing printed holds a password:
  checks compare, and report booleans and counts.
*/

const state = vi.hoisted(() => ({ db: null as unknown, cookies: new Map<string, string>(), session: undefined as unknown, afters: [] as unknown[] }));

vi.mock("@/server/bootstrap", () => ({ getAppDb: async () => state.db }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (state.cookies.has(name) ? { name, value: state.cookies.get(name)! } : undefined),
    getAll: () => [...state.cookies].map(([name, value]) => ({ name, value })),
    has: (name: string) => state.cookies.has(name),
    set: (name: string, value: string) => void state.cookies.set(name, value),
    delete: (name: string) => void state.cookies.delete(name),
  }),
  headers: async () => new Headers({ "user-agent": "vitest", "x-forwarded-for": "192.0.2.77" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), after: (task: unknown) => void state.afters.push(task) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${to}`), { digest: `NEXT_REDIRECT;replace;${to};307;` });
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
// A session given outright, for the account's own changes, which no cookie of it can reach (its website
// sessions never resolve); undefined leaves the cookie's.
vi.mock("@/server/auth/session-state", async (orig) => {
  const real = await orig<typeof import("@/server/auth/session-state")>();
  return { ...real, getSession: async () => (state.session === undefined ? real.getSession() : state.session) };
});

import { randomBytes, randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { auditEvents, certificationWindows, endedDesktopSessions, sessions, users } from "@/server/db/schema";
import { GUEST_COOKIE, SESSION_COOKIE, getSession } from "@/server/auth/session";
import { accountEnded, createSession, hashSessionToken } from "@/server/auth/sessions";
import { sessionForToken } from "@/server/auth/session";
import { attemptSignIn, createSessionForSignIn } from "@/server/auth/sign-in";
import { resetThrottle } from "@/server/auth/throttle";
import { explainLoginFailure } from "@/domain/login-messages";
import { sessionFromUser } from "@/server/auth/session-record";
import { hashPassword, validatePasswordStrength, verifyPassword } from "@/server/auth/password";
import { CERTIFICATION_KEPT, CERTIFICATION_PASSWORD_ALPHABET, CERTIFICATION_RIGHTS, CERTIFICATION_USERNAME, CERTIFICATION_VIEW_ONLY, WINDOW_DAYS, WINDOW_MAX_DAYS, closeCertificationWindow, closeExpiredCertificationWindows, createCertificationAccount, extendCertificationWindow, openCertificationWindow } from "@/server/auth/certification-account";
import { deleteAccount, listAccountViews, reactivateWithTemporaryPassword, resetPasswordToTemporary, setAccountActive, setAccountRole, setAdministrator, withdrawTemporaryPassword } from "@/server/auth/account-admin";
import { moderateAvatar, saveAccess, setMemberDisplayName, setMemberUsername, signOutEverywhere } from "@/server/auth/member-admin";
import { listPermissionPresets, setAccessGroups, setAccessLevel, setUserPermissions } from "@/server/repositories/permissions";
import { createUser, getUser, UserError } from "@/server/repositories/users";
import { eraseSubject } from "@/server/privacy/erasure";
import { closeCertificationWindowAction, createCertificationAccountAction, extendCertificationWindowAction, openCertificationWindowAction } from "@/server/actions/certification";
import { changeDisplayNameAction, changeUsernameAction } from "@/server/actions/account";
import { changeOwnPasswordAction } from "@/server/actions/users";
import { GET as refreshRoute, POST as signInRoute } from "@/app/api/desktop/session/route";
import { POST as signOutRoute } from "@/app/api/desktop/session/end/route";
import { POST as actionRoute } from "@/app/api/desktop/actions/run/route";
import { GET as avatarRoute } from "@/app/api/desktop/images/avatars/[userId]/route";
import { GET as bannerRoute } from "@/app/api/desktop/images/card-banners/[playerId]/route";
import { encodeWire } from "@/lib/action-wire";
import { DESKTOP_ACTIONS } from "@/lib/desktop-actions";
import { runJob } from "@/server/jobs";

/** Synthetic passwords, random per run and never printed. */
const PASSWORD = `Pw-${randomBytes(12).toString("base64url")}`;
const DAY_S = 86_400;
const onPostgres = !!process.env.TEST_DATABASE_URL;
const OWNER_ONLY = "Only the Owner can do that.";

let handle: DbHandle;
let db: Db;
let ownerId: string;
let adminId: string;
let memberId: string;
const OWNER = { userId: "", username: "cert-owner" };

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => (r as { rows?: Row[] }).rows ?? (r as Row[]);

/** The SQLSTATE of a statement's failure (a driver error, or its cause), or null when it ran. */
async function codeOf(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (error) {
    for (let at: unknown = error, depth = 0; at && depth < 5; at = (at as { cause?: unknown }).cause, depth++) {
      const code = (at as { code?: unknown }).code;
      if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    }
    return "no code";
  }
}

const accountRow = async () => (await db.select().from(users).where(eq(users.certification, true)))[0] ?? null;
const windowRow = async () => (await db.select().from(certificationWindows))[0] ?? null;
/** The window's length now, in seconds, by the database. */
const windowSeconds = async () => Number(rowsOf(await db.execute(sql`SELECT extract(epoch FROM ends_at - opened_at)::float8 AS s FROM certification_windows`))[0]?.s ?? -1);
const auditOf = async (action: string) => db.select().from(auditEvents).where(eq(auditEvents.action, action));
/** The window's ends moved back by SQL: opened 8 days ago, ended a day ago, as if 7 days had passed. */
const endWindow = async () => db.execute(sql`UPDATE certification_windows SET opened_at = now() - interval '8 days', ends_at = now() - interval '1 day'`);
/** Everything of the account a refused change must leave as it was: its row and its window. */
const snapshot = async () => JSON.stringify({ account: await accountRow(), window: await windowRow() });

/** Signs this test's browser in to an account (a real website session). */
async function signInAs(userId: string) {
  state.cookies.clear();
  const { token } = await createSession(db, userId);
  state.cookies.set(SESSION_COOKIE, token);
}

/** A fresh certification account, switched off; any earlier one deleted first. */
async function freshAccount(): Promise<string> {
  const existing = await accountRow();
  if (existing) await deleteAccount(db, ownerId, existing.id);
  return (await createCertificationAccount(db, OWNER)).userId;
}

beforeAll(async () => {
  handle = await testDb();
  db = handle.db;
  state.db = db;
  ownerId = (await createUser(db, { username: "cert-owner", password: PASSWORD, role: "owner", setupCompletedAt: new Date() })).id;
  OWNER.userId = ownerId;
  adminId = (await createUser(db, { username: "cert-admin", password: PASSWORD, role: "player", setupCompletedAt: new Date() })).id;
  await db.update(users).set({ isAdmin: true }).where(eq(users.id, adminId));
  memberId = (await createUser(db, { username: "cert-member", password: PASSWORD, role: "player", setupCompletedAt: new Date() })).id;
}, 120_000);
afterAll(async () => {
  await handle?.close();
});
beforeEach(() => {
  state.cookies.clear();
  state.session = undefined;
  state.afters.length = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("its row (migration 0077)", () => {
  it("is created switched off: inactive, no window, no password, set up, no rights or profile of its own, and recorded", async () => {
    const id = await freshAccount();
    const row = (await accountRow())!;
    expect(row.id).toBe(id);
    expect({ username: row.username, displayName: row.displayName, role: row.role, isActive: row.isActive, isAdmin: row.isAdmin, playerId: row.playerId, passwordHash: row.passwordHash, customCapabilities: row.customCapabilities, accessGroups: row.accessGroups, mustChangePassword: row.mustChangePassword, certification: row.certification }).toEqual({ username: CERTIFICATION_USERNAME, displayName: "Certification", role: "player", isActive: false, isAdmin: false, playerId: null, passwordHash: null, customCapabilities: [], accessGroups: [], mustChangePassword: false, certification: true });
    expect(row.setupCompletedAt).not.toBeNull();
    expect(await windowRow()).toBeNull();
    const record = await getUser(db, id);
    expect({ certification: record!.certification, window: record!.certificationWindow, capabilities: record!.capabilities }).toEqual({ certification: true, window: null, capabilities: [] });
    const [created] = (await auditOf("certification.created")).filter((e) => e.targetId === id);
    expect({ actor: created?.actorUserId, target: created?.targetName }).toEqual({ actor: ownerId, target: CERTIFICATION_USERNAME });
  });

  it("is one at most: a second creation is refused, and so is the username held by another account", async () => {
    await freshAccount();
    await expect(createCertificationAccount(db, OWNER)).rejects.toThrow("The certification account already exists. Nothing was changed.");
    const id = (await accountRow())!.id;
    await deleteAccount(db, ownerId, id);
    const holder = await createUser(db, { username: CERTIFICATION_USERNAME, password: PASSWORD, role: "player", setupCompletedAt: new Date() });
    await expect(createCertificationAccount(db, OWNER)).rejects.toThrow(`Another account has the username ${CERTIFICATION_USERNAME}: rename it first. Nothing was changed.`);
    expect(await accountRow()).toBeNull();
    await deleteAccount(db, ownerId, holder.id);
    // By SQL: the unique index refuses a second marked row.
    await freshAccount();
    const other = await createUser(db, { username: "cert-second", role: "player", setupCompletedAt: new Date() });
    await db.update(users).set({ customCapabilities: [] }).where(eq(users.id, other.id));
    expect(await codeOf(() => db.update(users).set({ certification: true }).where(eq(users.id, other.id)))).toBe("23505");
    await deleteAccount(db, ownerId, other.id);
  });

  it("refuses a password_hash of its own (23514), and every right, profile or temporary password, by SQL too", async () => {
    const id = await freshAccount();
    const presetId = (await listPermissionPresets(db))[0]!.id;
    const changes: Array<[string, Partial<typeof users.$inferInsert>]> = [
      ["password_hash", { passwordHash: "scrypt$anything" }],
      ["role owner", { role: "owner" }],
      ["administrator", { isAdmin: true }],
      ["Draft Lead", { draftLead: true }],
      ["preset", { permissionPresetId: presetId }],
      ["custom capabilities NULL (the preset's)", { customCapabilities: null }],
      ["custom capabilities", { customCapabilities: ["view-team"] }],
      ["access groups", { accessGroups: ["lineup-manager"] }],
      ["temporary password", { mustChangePassword: true }],
      ["temporary expiry", { temporaryPasswordExpiresAt: new Date(Date.now() + DAY_S * 1000) }],
      ["the verification account's username", { username: "Verify" }],
    ];
    const [team] = rowsOf(await db.execute(sql`INSERT INTO teams (name) VALUES ('Cert Team') RETURNING id`));
    const [player] = rowsOf(await db.execute(sql`INSERT INTO players (team_id, display_name) VALUES (${team!.id as string}, 'Cert Profile') RETURNING id`));
    changes.push(["player profile", { playerId: player!.id as string }]);
    const before = await snapshot();
    for (const [label, patch] of changes) expect(await codeOf(() => db.update(users).set(patch).where(eq(users.id, id))), label).toBe("23514");
    expect(await snapshot()).toBe(before);
  });
});

describe("its window", () => {
  it("switches on with a new password of four groups of five from the 32-character alphabet, hashed into the window alone, for 7 days by the database's clock", async () => {
    const id = await freshAccount();
    const opened = await openCertificationWindow(db, OWNER);
    expect(opened.username).toBe(CERTIFICATION_USERNAME);
    expect(opened.password).toMatch(new RegExp(`^[${CERTIFICATION_PASSWORD_ALPHABET}]{5}(-[${CERTIFICATION_PASSWORD_ALPHABET}]{5}){3}$`));
    expect(CERTIFICATION_PASSWORD_ALPHABET).toHaveLength(32);
    expect(/[01OI]/.test(CERTIFICATION_PASSWORD_ALPHABET)).toBe(false);
    expect(validatePasswordStrength(opened.password)).toBeNull();
    const window = (await windowRow())!;
    expect(window.passwordHash).toMatch(/^scrypt/);
    expect(window.passwordHash.includes(opened.password)).toBe(false);
    expect(window.endsAt.getTime()).toBe(opened.endsAt.getTime());
    expect(await windowSeconds()).toBe(WINDOW_DAYS * DAY_S);
    // opened_at is the database's now(), within the test's own minute.
    expect(Math.abs(window.openedAt.getTime() - Date.now())).toBeLessThan(60_000);
    const row = (await accountRow())!;
    expect({ isActive: row.isActive, passwordHash: row.passwordHash }).toEqual({ isActive: true, passwordHash: null });
    const record = (await getUser(db, id))!;
    expect(record.certificationWindow).toEqual({ windowId: window.windowId, endsAt: window.endsAt, open: true });
    const [audit] = (await auditOf("certification.opened")).slice(-1);
    expect(audit?.details).toEqual({ endsAt: opened.endsAt.toISOString() });
    // Two windows never share a password.
    await closeCertificationWindow(db, OWNER, "owner");
    expect((await openCertificationWindow(db, OWNER)).password).not.toBe(opened.password);
  });

  it("is refused while open, and nothing changes", async () => {
    await freshAccount();
    await openCertificationWindow(db, OWNER);
    const before = await snapshot();
    await expect(openCertificationWindow(db, OWNER)).rejects.toThrow(/^It is already on until .+\. Switch it off first to get a new password\.$/);
    expect(await snapshot()).toBe(before);
  });

  it("over an ended window not yet closed: closes that one first (expired), then opens a new one", async () => {
    const id = await freshAccount();
    await openCertificationWindow(db, OWNER);
    const first = (await windowRow())!;
    const { token } = await createSession(db, id, { client: "desktop" });
    await endWindow();
    expect((await getUser(db, id))!.certificationWindow?.open).toBe(false);
    await openCertificationWindow(db, OWNER);
    const second = (await windowRow())!;
    expect(second.windowId).not.toBe(first.windowId);
    expect(second.passwordHash).not.toBe(first.passwordHash);
    expect(await windowSeconds()).toBe(WINDOW_DAYS * DAY_S);
    const [closed] = (await auditOf("certification.closed")).slice(-1);
    expect(closed?.details).toEqual({ reason: "expired" });
    // The earlier window's desktop session is gone, noted, and the note has lost the account's id.
    expect(await db.select().from(sessions).where(eq(sessions.userId, id))).toEqual([]);
    const [note] = await db.select().from(endedDesktopSessions).where(eq(endedDesktopSessions.tokenHash, hashSessionToken(token)));
    expect(note?.userId).toBeNull();
  });

  it("extends by 7 days to 21 at most, with the same password and window, and refuses beyond, once ended, or while off", async () => {
    await freshAccount();
    await expect(extendCertificationWindow(db, OWNER)).rejects.toThrow("It is off: switch it on for certification first. Nothing was changed.");
    await openCertificationWindow(db, OWNER);
    const window = (await windowRow())!;
    const first = await extendCertificationWindow(db, OWNER);
    expect(await windowSeconds()).toBe(2 * WINDOW_DAYS * DAY_S);
    expect(first.endsAt.getTime()).toBe(window.endsAt.getTime() + WINDOW_DAYS * DAY_S * 1000);
    await extendCertificationWindow(db, OWNER);
    expect(await windowSeconds()).toBe(WINDOW_MAX_DAYS * DAY_S);
    const before = await snapshot();
    await expect(extendCertificationWindow(db, OWNER)).rejects.toThrow("It is already at the longest window, 21 days. Switch it off and on for a new one.");
    expect(await snapshot()).toBe(before);
    const after = (await windowRow())!;
    expect({ windowId: after.windowId, passwordHash: after.passwordHash }).toEqual({ windowId: window.windowId, passwordHash: window.passwordHash });
    expect((await auditOf("certification.extended")).slice(-2).map((e) => typeof e.details.endsAt)).toEqual(["string", "string"]);
    // A window 18 days long reaches 21, not 25.
    await db.execute(sql`UPDATE certification_windows SET opened_at = now() - interval '10 days', ends_at = now() + interval '8 days'`);
    await extendCertificationWindow(db, OWNER);
    expect(await windowSeconds()).toBe(WINDOW_MAX_DAYS * DAY_S);
    // The database's own bound refuses a longer one by SQL.
    expect(await codeOf(() => db.execute(sql`UPDATE certification_windows SET ends_at = opened_at + interval '22 days'`))).toBe("23514");
    await endWindow();
    await expect(extendCertificationWindow(db, OWNER)).rejects.toThrow(/^Its window ended on .+: switch it off and on for a new one\. Nothing was changed\.$/);
  });

  it("switches off by the Owner: inactive, the window and its hash gone, every desktop session noted, recorded; again changes nothing", async () => {
    const id = await freshAccount();
    await openCertificationWindow(db, OWNER);
    const tokens = [(await createSession(db, id, { client: "desktop" })).token, (await createSession(db, id, { client: "desktop" })).token];
    // Its state and end alone: Admin never shows how many sessions an account has (docs/PRIVACY.md, "Sign-in sessions in Admin").
    expect((await listAccountViews(db)).find((a) => a.userId === id)!.certification).toEqual({ state: "on", endsAt: (await windowRow())!.endsAt.toISOString() });
    expect(await closeCertificationWindow(db, OWNER, "owner")).toEqual({ closed: true });
    expect((await accountRow())!.isActive).toBe(false);
    expect(await windowRow()).toBeNull();
    expect(await db.select().from(sessions).where(eq(sessions.userId, id))).toEqual([]);
    for (const token of tokens) {
      const [note] = await db.select().from(endedDesktopSessions).where(eq(endedDesktopSessions.tokenHash, hashSessionToken(token)));
      expect(note?.userId).toBe(id);
    }
    const [closed] = (await auditOf("certification.closed")).slice(-1);
    expect({ actor: closed?.actorUserId, details: closed?.details }).toEqual({ actor: ownerId, details: { reason: "owner" } });
    const records = (await auditOf("certification.closed")).length;
    expect(await closeCertificationWindow(db, OWNER, "owner")).toEqual({ closed: false });
    expect((await auditOf("certification.closed")).length).toBe(records);
    expect((await listAccountViews(db)).find((a) => a.userId === id)!.certification).toEqual({ state: "off", endsAt: null });
  });

  it("is closed by the daily housekeeping once ended (expired, its sessions noted), and left alone while open", async () => {
    const id = await freshAccount();
    await openCertificationWindow(db, OWNER);
    await createSession(db, id, { client: "desktop" });
    const open = await runJob(db, "integrity", "cli");
    expect((open.summary as Record<string, unknown>).certificationWindowsClosed).toBe(0);
    expect(await windowRow()).not.toBeNull();
    await endWindow();
    expect((await listAccountViews(db)).find((a) => a.userId === id)!.certification?.state).toBe("ended");
    const ended = await runJob(db, "integrity", "cli");
    expect((ended.summary as Record<string, unknown>).certificationWindowsClosed).toBe(1);
    expect(await windowRow()).toBeNull();
    expect((await accountRow())!.isActive).toBe(false);
    const [closed] = (await auditOf("certification.closed")).slice(-1);
    expect({ actor: closed?.actorUserId, name: closed?.actorName, details: closed?.details }).toEqual({ actor: null, name: "Housekeeping", details: { reason: "expired" } });
    expect(await closeExpiredCertificationWindows(db)).toBe(0);
  });

  it("is counted by the account audit: one account, and its window open or not", async () => {
    await freshAccount();
    const off = await runJob(db, "auth-audit", "cli");
    expect((off.summary as Record<string, unknown>).certification).toEqual({ accounts: 1, openWindows: 0 });
    await openCertificationWindow(db, OWNER);
    const on = await runJob(db, "auth-audit", "cli");
    expect((on.summary as Record<string, unknown>).certification).toEqual({ accounts: 1, openWindows: 1 });
    await closeCertificationWindow(db, OWNER, "owner");
  });
});

describe("its sessions and sign-in (8e, 8f)", () => {
  const IP = "198.51.100.61";
  const refusal = { ok: false, code: "credentials", message: explainLoginFailure(CERTIFICATION_USERNAME) };
  const signIn = (password: string, client?: "web" | "desktop") => attemptSignIn(db, { username: CERTIFICATION_USERNAME, password, ip: IP, ...(client ? { client } : {}) });
  /** A website session's row for the account, written by SQL (createSession refuses one): its token. */
  async function webRow(userId: string): Promise<string> {
    const token = `s1.${randomBytes(32).toString("base64url")}`;
    const now = new Date();
    await db.insert(sessions).values({ userId, tokenHash: hashSessionToken(token), remember: false, userAgent: "", createdAt: now, lastSeenAt: now, expiresAt: new Date(now.getTime() + 3_600_000), client: null });
    return token;
  }

  beforeEach(async () => {
    await resetThrottle(db);
  });

  it("never holds a website session: createSession refuses one and inserts nothing; a desktop one is made", async () => {
    const id = await freshAccount();
    await openCertificationWindow(db, OWNER);
    await expect(createSession(db, id)).rejects.toThrow();
    await expect(createSession(db, id, { client: "web" })).rejects.toThrow();
    expect(await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, id))).toEqual([]);
    const { token } = await createSession(db, id, { client: "desktop" });
    expect((await db.select({ client: sessions.client }).from(sessions).where(eq(sessions.tokenHash, hashSessionToken(token))))[0]?.client).toBe("desktop");
  });

  it("resolves no session from a website token, by the cookie or by sessionForToken; a desktop token only while its window is open", async () => {
    const id = await freshAccount();
    await openCertificationWindow(db, OWNER);
    const web = await webRow(id);
    expect(await sessionForToken(db, web, "web")).toBeNull();
    state.cookies.set(SESSION_COOKIE, web);
    expect(await getSession()).toBeNull();
    state.cookies.clear();
    const { token } = await createSession(db, id, { client: "desktop" });
    const live = await sessionForToken(db, token, "desktop");
    expect({ certification: live?.certification, admin: live?.admin, capabilities: live?.capabilities }).toEqual({ certification: true, admin: false, capabilities: [...CERTIFICATION_RIGHTS] });
    // Its window ended, not yet closed: the account is still active, its row still there, and nothing resolves.
    await endWindow();
    expect((await accountRow())!.isActive).toBe(true);
    expect(await sessionForToken(db, token, "desktop")).toBeNull();
    expect(await accountEnded(db, token)).toBe(true);
  });

  it("signs in on the desktop alone, with its open window's password; the website refuses it as an inactive account, after the same check", async () => {
    const id = await freshAccount();
    const { password } = await openCertificationWindow(db, OWNER);
    expect(await signIn(password)).toEqual(refusal);
    expect(await signIn(password, "web")).toEqual(refusal);
    const checked = await signIn(password, "desktop");
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    // The hash checked is the window's.
    expect(checked.user.passwordHash).toBe((await windowRow())!.passwordHash);
    expect(await createSessionForSignIn(db, checked.user, { client: "web", userAgent: null })).toBeNull();
    const opened = await createSessionForSignIn(db, checked.user, { client: "desktop", userAgent: null });
    expect({ certification: opened?.session.certification, admin: opened?.session.admin, playerId: opened?.session.playerId }).toEqual({ certification: true, admin: false, playerId: null });
    expect(await db.select({ client: sessions.client }).from(sessions).where(eq(sessions.userId, id))).toEqual([{ client: "desktop" }]);
    // Each window's password alone: a wrong one, and none at all once it is off.
    expect(await signIn(`${password.slice(0, -1)}${password.endsWith("2") ? "3" : "2"}`, "desktop")).toEqual(refusal);
    await closeCertificationWindow(db, OWNER, "owner");
    expect(await signIn(password, "desktop")).toEqual(refusal);
  });

  it("opens nothing for a password checked in a window that has ended since, though the window is not yet closed", async () => {
    const id = await freshAccount();
    const { password } = await openCertificationWindow(db, OWNER);
    const checked = await signIn(password, "desktop");
    expect(checked.ok).toBe(true);
    await endWindow();
    // The window's row and hash are still there: the opening reads that it has ended, by the database's clock.
    expect((await windowRow())!.passwordHash).toBe(checked.ok ? checked.user.passwordHash : "");
    expect(await createSessionForSignIn(db, checked.ok ? checked.user : { id, passwordHash: null }, { client: "desktop", userAgent: null })).toBeNull();
    expect(await signIn(password, "desktop")).toEqual(refusal);
    expect(await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, id))).toEqual([]);
  });

  it("switching on over an ended window not yet closed: the old token is told account-ended, and the old password fails; the new one signs in", async () => {
    await freshAccount();
    const first = await openCertificationWindow(db, OWNER);
    const old = await signIn(first.password, "desktop");
    const opened = old.ok ? await createSessionForSignIn(db, old.user, { client: "desktop", userAgent: null }) : null;
    expect(opened).not.toBeNull();
    await endWindow();
    const second = await openCertificationWindow(db, OWNER);
    expect(await accountEnded(db, opened!.token)).toBe(true);
    expect(await sessionForToken(db, opened!.token, "desktop")).toBeNull();
    expect(await signIn(first.password, "desktop")).toEqual(refusal);
    // A sign-in checked against the old window cannot open a session in the new one.
    expect(await createSessionForSignIn(db, old.ok ? old.user : { id: "", passwordHash: null }, { client: "desktop", userAgent: null })).toBeNull();
    expect((await signIn(second.password, "desktop")).ok).toBe(true);
  });

  it("never signs in with a hash on the users row (users_certification_plain lifted in this test's database alone): only the open window's", async () => {
    const id = await freshAccount();
    const { password } = await openCertificationWindow(db, OWNER);
    const [definition] = rowsOf(await db.execute(sql`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'users_certification_plain'`));
    expect(String(definition?.def ?? "")).toContain("password_hash IS NULL");
    const rowPassword = `Row-${randomBytes(9).toString("base64url")}`;
    const rowHash = await hashPassword(rowPassword);
    await db.execute(sql`ALTER TABLE users DROP CONSTRAINT users_certification_plain`);
    try {
      await db.update(users).set({ passwordHash: rowHash }).where(eq(users.id, id));
      expect(await signIn(rowPassword, "web")).toEqual(refusal);
      expect(await signIn(rowPassword, "desktop")).toEqual(refusal);
      // A check that verified the users row's hash cannot open a session either.
      expect(await createSessionForSignIn(db, { id, passwordHash: rowHash }, { client: "desktop", userAgent: null })).toBeNull();
      expect(await createSessionForSignIn(db, { id, passwordHash: rowHash }, { client: "web", userAgent: null })).toBeNull();
      // The window's password still signs in, checked against the window's hash.
      const checked = await signIn(password, "desktop");
      expect(checked.ok && checked.user.passwordHash === (await windowRow())!.passwordHash).toBe(true);
      expect(await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, id))).toEqual([]);
    } finally {
      await db.update(users).set({ passwordHash: null }).where(eq(users.id, id));
      await db.execute(sql.raw(`ALTER TABLE users ADD CONSTRAINT users_certification_plain ${String(definition!.def)}`));
    }
    expect(await codeOf(() => db.update(users).set({ passwordHash: rowHash }).where(eq(users.id, id)))).toBe("23514");
  });
});

describe("Admin's other changes", () => {
  it("refuse it at each site that refused the Production check's account, the activation paths included, and change no row", async () => {
    const id = await freshAccount();
    await openCertificationWindow(db, OWNER);
    const presetId = (await listPermissionPresets(db))[0]!.id;
    const sites: Array<[string, () => Promise<unknown>]> = [
      ["setAccountActive (off)", () => setAccountActive(db, ownerId, id, false)],
      ["setAccountActive (on)", () => setAccountActive(db, ownerId, id, true)],
      ["reactivateWithTemporaryPassword", () => reactivateWithTemporaryPassword(db, ownerId, id)],
      ["resetPasswordToTemporary", () => resetPasswordToTemporary(db, ownerId, id)],
      ["withdrawTemporaryPassword", () => withdrawTemporaryPassword(db, ownerId, id)],
      ["setAccountRole", () => setAccountRole(db, ownerId, id, "player")],
      ["setAdministrator", () => setAdministrator(db, ownerId, id, true)],
      ["setMemberDisplayName", () => setMemberDisplayName(db, ownerId, id, "Renamed")],
      ["setMemberUsername", () => setMemberUsername(db, ownerId, id, "renamed")],
      ["signOutEverywhere", () => signOutEverywhere(db, ownerId, id)],
      ["moderateAvatar", () => moderateAvatar(db, ownerId, id, null)],
      ["saveAccess", () => saveAccess(db, ownerId, id, { level: { level: "preset", presetId }, groups: [], administrator: false })],
      ["setUserPermissions", () => setUserPermissions(db, ownerId, id, { presetId })],
      ["setAccessLevel", () => setAccessLevel(db, ownerId, id, { level: "preset", presetId })],
      ["setAccessGroups", () => setAccessGroups(db, ownerId, id, ["lineup-manager"])],
      // With no actor too: a script on the server is refused as well.
      ["setAccessGroups, no actor", () => setAccessGroups(db, null, id, ["lineup-manager"])],
    ];
    const { token } = await createSession(db, id, { client: "desktop" });
    const before = await snapshot();
    for (const [label, change] of sites) {
      const error = await change().then(
        () => null,
        (e: unknown) => e,
      );
      expect(error instanceof UserError ? error.message : String(error), label).toBe(CERTIFICATION_KEPT);
      expect(await snapshot(), `${label}: changed nothing`).toBe(before);
    }
    expect((await db.select().from(sessions).where(eq(sessions.userId, id))).map((s) => s.tokenHash)).toEqual([hashSessionToken(token)]);
    await expect(eraseSubject(db, ownerId, { userId: id })).rejects.toThrow(CERTIFICATION_KEPT);
    expect(await snapshot()).toBe(before);
    await closeCertificationWindow(db, OWNER, "owner");
  });

  it("refuse its own changes, should a session of it ever reach them: password, username and display name", async () => {
    const id = await freshAccount();
    await openCertificationWindow(db, OWNER);
    const before = await snapshot();
    state.session = sessionFromUser((await getUser(db, id))!);
    expect(await changeOwnPasswordAction({ current: "", next: PASSWORD, confirm: PASSWORD })).toEqual({ ok: false, error: CERTIFICATION_VIEW_ONLY });
    expect(await changeUsernameAction("renamed")).toEqual({ ok: false, error: CERTIFICATION_VIEW_ONLY });
    expect(await changeDisplayNameAction("Renamed")).toEqual({ ok: false, error: CERTIFICATION_VIEW_ONLY });
    state.session = undefined;
    expect(await snapshot()).toBe(before);
    await closeCertificationWindow(db, OWNER, "owner");
  });

  it("delete it: the account, its window and its sessions go, each desktop one noted", async () => {
    const id = await freshAccount();
    await openCertificationWindow(db, OWNER);
    const { token } = await createSession(db, id, { client: "desktop" });
    await deleteAccount(db, ownerId, id);
    expect(await accountRow()).toBeNull();
    expect(await windowRow()).toBeNull();
    expect(await db.select().from(sessions).where(eq(sessions.userId, id))).toEqual([]);
    const [note] = await db.select().from(endedDesktopSessions).where(eq(endedDesktopSessions.tokenHash, hashSessionToken(token)));
    expect(note).toBeDefined();
    expect(note!.userId).toBeNull();
  });
});

describe("the panel's four actions", () => {
  it("are the Owner's alone: an administrator, a member and a signed-out visitor are refused, and nothing changes", async () => {
    const existing = await accountRow();
    if (existing) await deleteAccount(db, ownerId, existing.id);
    const actions: Array<[string, () => Promise<{ ok: boolean; error?: string }>]> = [
      ["create", () => createCertificationAccountAction()],
      ["switch on", () => openCertificationWindowAction()],
      ["extend", () => extendCertificationWindowAction()],
      ["switch off", () => closeCertificationWindowAction()],
    ];
    for (const [who, userId, error] of [
      ["an administrator", adminId, OWNER_ONLY],
      ["a member", memberId, OWNER_ONLY],
      ["signed out", null, "Please sign in."],
    ] as const) {
      if (userId) await signInAs(userId);
      else {
        state.cookies.clear();
        state.cookies.set(GUEST_COOKIE, "1");
      }
      for (const [label, action] of actions) expect(await action(), `${who}: ${label}`).toEqual({ ok: false, error });
      expect(await accountRow(), who).toBeNull();
    }
    await signInAs(ownerId);
    const created = await createCertificationAccountAction();
    expect(created.ok).toBe(true);
    const opened = await openCertificationWindowAction();
    expect(opened.ok && opened.data.username === CERTIFICATION_USERNAME && /^[2-9A-Z]{5}(-[2-9A-Z]{5}){3}$/.test(opened.data.password)).toBe(true);
    const extended = await extendCertificationWindowAction();
    expect(extended.ok && opened.ok && Date.parse(extended.data.endsAt) - Date.parse(opened.data.endsAt)).toBe(WINDOW_DAYS * DAY_S * 1000);
    // An administrator cannot switch it off either; the Owner can, once.
    await signInAs(adminId);
    expect(await closeCertificationWindowAction()).toEqual({ ok: false, error: OWNER_ONLY });
    expect((await accountRow())!.isActive).toBe(true);
    await signInAs(ownerId);
    expect(await closeCertificationWindowAction()).toEqual({ ok: true, data: { closed: true } });
    expect(await closeCertificationWindowAction()).toEqual({ ok: true, data: { closed: false } });
    // Its refusals come back as the panel's sentences.
    expect(await createCertificationAccountAction()).toEqual({ ok: false, error: "The certification account already exists. Nothing was changed." });
  });
});

describe("the password", () => {
  it("is in the opening's answer alone: never in a log line, the activity log or any table, and no request goes to Riot", async () => {
    const keptKey = process.env.RIOT_API_KEY;
    process.env.RIOT_API_KEY = "RGAPI-00000000-0000-0000-0000-000000000000";
    onTestFinished(() => { if (keptKey === undefined) delete process.env.RIOT_API_KEY; else process.env.RIOT_API_KEY = keptKey; });
    let fetches = 0;
    vi.stubGlobal("fetch", async () => {
      fetches++;
      throw new Error("No request leaves this test.");
    });
    // The app's logger (observability/log.ts) writes through console.log and console.error.
    const lines: string[] = [];
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(" ")));
    }
    await freshAccount();
    await signInAs(ownerId);
    const opened = await openCertificationWindowAction();
    expect(opened.ok).toBe(true);
    const password = opened.ok ? opened.data.password : "";
    expect(password.length).toBe(23);
    // Its one copy on the server is the window's hash, which verifies it.
    expect(await verifyPassword(password, (await windowRow())!.passwordHash)).toBe(true);
    await extendCertificationWindowAction();
    await runJob(db, "integrity", "cli");
    await runJob(db, "auth-audit", "cli");
    await listAccountViews(db);
    // Every table, every row, as text: the password is nowhere (only its hash is, in the window's row).
    const tables = rowsOf(await db.execute(sql`SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'`)).map((t) => String(t.table_name));
    expect(tables).toContain("certification_windows");
    const holding: string[] = [];
    for (const table of tables) {
      const rows = rowsOf(await db.execute(sql.raw(`SELECT * FROM "${table}"`)));
      if (JSON.stringify(rows).includes(password)) holding.push(table);
    }
    expect(holding).toEqual([]);
    expect(JSON.stringify(await db.select().from(auditEvents)).includes(password)).toBe(false);
    expect(lines.some((line) => line.includes(password))).toBe(false);
    await closeCertificationWindowAction();
    expect(lines.some((line) => line.includes(password))).toBe(false);
    expect(fetches).toBe(0);
  });
});

describe("its own path on the desktop (the design's last row: no request to Riot)", () => {
  it("signs in with its window's password, refreshes, is refused every action and both pictures, and signs out, with no request leaving the server", async () => {
    const kept = Object.fromEntries(["UNIIVERSE_REQUIRE_AUTH", "DATABASE_URL", "UNIIVERSE_AUTH_SECRET", "RIOT_API_KEY"].map((key) => [key, process.env[key]]));
    // As deployed: accounts required and set up.
    process.env.UNIIVERSE_REQUIRE_AUTH = "true";
    process.env.DATABASE_URL = process.env.DATABASE_URL || "postgres://test-only";
    process.env.UNIIVERSE_AUTH_SECRET = "test-secret-0123456789abcdef0123456789";
    // As deployed, a Riot key is configured (a stand-in, as account-payload.test.ts sets one): without it, createRiotClient answers null and no Riot request can reach the counter.
    process.env.RIOT_API_KEY = "RGAPI-00000000-0000-0000-0000-000000000000";
    try {
      // Every request the server would make, to Riot or anywhere: counted, and none leaves.
      let fetches = 0;
      vi.stubGlobal("fetch", async () => {
        fetches++;
        throw new Error("No request leaves this test.");
      });
      await freshAccount();
      const { password } = await openCertificationWindow(db, OWNER);
      await resetThrottle(db);
      const shell = { "user-agent": "UNIIVERSE-Desktop/2.0.0 (Windows NT 10.0; Win64; x64) WebView2/131", "x-forwarded-for": "192.0.2.78" };
      const signedIn = await signInRoute(new Request("http://localhost/api/desktop/session", { method: "POST", headers: { ...shell, "content-type": "application/json" }, body: JSON.stringify({ username: CERTIFICATION_USERNAME, password }) }));
      const opened = (await signedIn.json()) as { ok?: boolean; token?: string; session?: { certification?: boolean } };
      expect({ status: signedIn.status, ok: opened.ok, certification: opened.session?.certification }, "the sign-in").toEqual({ status: 200, ok: true, certification: true });
      const bearer = { ...shell, authorization: `Bearer ${opened.token}` };
      const refreshed = await refreshRoute(new Request("http://localhost/api/desktop/session", { headers: bearer }));
      expect(refreshed.status, "the refresh").toBe(200);
      // Every action the desktop may call, each refused as the certification account's before anything of it runs.
      const names = Object.keys(DESKTOP_ACTIONS);
      expect(names.length).toBeGreaterThan(0);
      const notRefused: Record<string, unknown> = {};
      for (const name of names) {
        const answer = await actionRoute(new Request("http://localhost/api/desktop/actions/run", { method: "POST", headers: { ...bearer, "content-type": "application/json" }, body: JSON.stringify({ action: name, args: encodeWire([]) }) }));
        const body = (await answer.json()) as { ok?: boolean; error?: string };
        if (answer.status !== 403 || body.ok !== false || body.error !== "certification") notRefused[name] = [answer.status, body.error ?? null];
      }
      expect(notRefused, "actions not refused as the certification account's").toEqual({});
      const playerId = randomUUID();
      const avatar = await avatarRoute(new Request(`http://localhost/api/desktop/images/avatars/${memberId}?v=1`, { headers: bearer }), { params: Promise.resolve({ userId: memberId }) });
      const banner = await bannerRoute(new Request(`http://localhost/api/desktop/images/card-banners/${playerId}`, { headers: bearer }), { params: Promise.resolve({ playerId }) });
      expect({ avatar: avatar.status, banner: banner.status }, "the pictures").toEqual({ avatar: 403, banner: 403 });
      const ended = await signOutRoute(new Request("http://localhost/api/desktop/session/end", { method: "POST", headers: bearer }));
      expect(ended.status, "the sign-out").toBe(200);
      // What the path left to after() runs too, as it would after each answer.
      for (const task of state.afters.splice(0)) await (typeof task === "function" ? (task as () => unknown)() : task);
      expect(fetches, "requests made along the account's own path").toBe(0);
    } finally {
      for (const [key, value] of Object.entries(kept)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});

describe.skipIf(!onPostgres)("on PostgreSQL", () => {
  it("two creations at once leave one account, and the other is told it exists, in every interleaving", async () => {
    // Rounds, so the second's checks also run on either side of the first's commit.
    for (let round = 0; round < 12; round++) {
      const existing = await accountRow();
      if (existing) await deleteAccount(db, ownerId, existing.id);
      const results = await Promise.allSettled([createCertificationAccount(db, OWNER), createCertificationAccount(db, OWNER)]);
      expect(results.filter((r) => r.status === "fulfilled"), `round ${round}`).toHaveLength(1);
      const refused = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect((refused.reason as Error).message, `round ${round}`).toBe("The certification account already exists. Nothing was changed.");
      expect((await db.select().from(users).where(eq(users.certification, true))).length).toBe(1);
    }
  });
});
