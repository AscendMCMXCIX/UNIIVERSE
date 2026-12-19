import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";

/*
  The revocation suite (docs/2.0/PLAN.md, phase 8; PLAN-phase8 8h; the server design §3.13): one test
  for each way a session ends after phase 8, on a real database (PGlite, and PostgreSQL with
  TEST_DATABASE_URL), naming the rows it keeps and ends by their token's hash. For each desktop token
  that ends, it asserts the token's note in ended_desktop_sessions and what the server then answers it,
  at the refresh, the action call and a member's picture (K3):
    - a deactivation, a deletion and an erasure: noted, and account-ended;
    - a password change on either client, a permanent password after a temporary one, an
      administrator's reset, a withdrawn temporary password, an administrator's "Sign out everywhere",
      "Sign out of other devices", owner recovery and the verify job: noted, signed-out while the
      account is active, and account-ended after a later deactivation;
    - the desktop's own sign-out: no note, and signed-out, even after a later deactivation;
    - an expiry: signed-out; noted when the housekeeping deletes the row a week later (P8-R's
      recommended window), and account-ended after a later deactivation;
    - the certification account's window closed, by the Owner or by the housekeeping (PLAN-phase8
      8z): noted, and account-ended. While its window is open, its session is refused at the action
      call (403 certification) and at the picture (an empty 403), and refreshed; once the window has
      ended it is account-ended, before the housekeeping closes it.
  A website sign-out leaves desktop sessions alone, and a password change on the desktop keeps that
  session and ends the others. A reactivation ends nothing (nothing is left): one with a new temporary
  password detaches the account's notes, so every token from before is told the account ended; a
  plain one leaves them, so those tokens are signed out again. A password changed during a sign-in
  opens no session. Changes made outside the app's code (SQL) write no note: those tokens are signed
  out.

  Desktop sessions are opened as the shell opens them, through the desktop's sign-in
  (POST /api/desktop/session), and with createSession where a test needs a sign-in in the past; a
  browser's sessions with createSession. Each test signs in from an address of its own
  (x-forwarded-for). The accounts are synthetic, their passwords random per run, and nothing printed
  holds a password or a token: answers are reported as their kind, rows and notes by hash.
*/

const state = vi.hoisted(() => ({
  db: null as unknown,
  cookies: new Map<string, string>(),
  /** Cookie jars opened inside a desktop request: none may be (afterEach). */
  desktopCookieReads: 0,
}));
/** Run once for the account named, right after its password is checked at a sign-in. */
const hooks = vi.hoisted(() => ({ afterCheck: null as null | { id: string; run: () => Promise<void> } }));

vi.mock("@/server/bootstrap", () => ({ getAppDb: async () => state.db }));
vi.mock("next/headers", () => ({
  cookies: async () => {
    const { desktopRequest } = await import("@/server/auth/desktop-request");
    if (desktopRequest()) state.desktopCookieReads++;
    return {
      get: (name: string) => (state.cookies.has(name) ? { name, value: state.cookies.get(name)! } : undefined),
      getAll: () => [...state.cookies].map(([name, value]) => ({ name, value })),
      has: (name: string) => state.cookies.has(name),
      set: (name: string, value: string) => void state.cookies.set(name, value),
      delete: (name: string) => void state.cookies.delete(name),
    };
  },
  headers: async () => new Headers({ "user-agent": "vitest" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock("@/server/repositories/users", async (original) => {
  const real = await original<typeof import("@/server/repositories/users")>();
  return {
    ...real,
    authenticate: async (...args: Parameters<typeof real.authenticate>) => {
      const user = await real.authenticate(...args);
      const hook = hooks.afterCheck;
      if (hook && user && hook.id === user.id) {
        hooks.afterCheck = null;
        await hook.run();
      }
      return user;
    },
  };
});

import { randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import type { Db } from "@/server/db/types";
import { endedDesktopSessions, sessions, users } from "@/server/db/schema";
import { GET as refreshRoute, POST as signInRoute } from "@/app/api/desktop/session/route";
import { POST as signOutRoute } from "@/app/api/desktop/session/end/route";
import { POST as actionRoute } from "@/app/api/desktop/actions/run/route";
import { GET as avatarRoute } from "@/app/api/desktop/images/avatars/[userId]/route";
import { POST as logoutRoute } from "@/app/api/auth/logout/route";
import { SESSION_COOKIE } from "@/server/auth/session";
import { ACCOUNTS_COOKIE } from "@/server/auth/account-jar";
import { createSession, hashSessionToken } from "@/server/auth/sessions";
import { SESSION_MAX_AGE_MS } from "@/server/auth/config";
import { createUser, setPassword, setTemporaryPassword, updateUser } from "@/server/repositories/users";
import { deleteAccount, reactivateWithTemporaryPassword, resetPasswordToTemporary, setAccountActive, withdrawTemporaryPassword } from "@/server/auth/account-admin";
import { signOutEverywhere } from "@/server/auth/member-admin";
import { recoverOwnerAccount } from "@/server/auth/recovery";
import { eraseSubject } from "@/server/privacy/erasure";
import { CERTIFICATION_USERNAME, closeCertificationWindow, createCertificationAccount, openCertificationWindow } from "@/server/auth/certification-account";
import { ensureVerificationAccount, VERIFY_USERNAME } from "@/server/jobs/verify-account";
import { changeOwnPasswordAction } from "@/server/actions/users";
import { logoutAction, setPermanentPasswordAction } from "@/server/actions/auth";
import { signOutOtherDevicesAction } from "@/server/actions/account";
import { runJob } from "@/server/jobs";
import { decodeWire, encodeWire } from "@/lib/action-wire";

/** Synthetic passwords, random per run and never printed. */
const PASSWORD = `Pw-${randomBytes(12).toString("base64url")}`;
const NEW_PASSWORD = `Pw-${randomBytes(12).toString("base64url")}`;
const SESSION_URL = "http://localhost/api/desktop/session";
const END_URL = "http://localhost/api/desktop/session/end";
const ACTION_URL = "http://localhost/api/desktop/actions/run";
const AGENT = "UNIIVERSE-Desktop/2.0.0";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

let handle: DbHandle;
let db: Db;
let ownerId: string;
let made = 0;
/** This test's own address: each test takes a new one, so no test's failures count against another's. */
let address = "";
let addresses = 0;
const env: Record<string, string | undefined> = {};

interface Member {
  id: string;
  username: string;
}

/** A session as the tests name it: a label for the messages, its token (never printed), its row's hash, and the end of its 24 hours. */
interface Opened {
  label: string;
  token: string;
  hash: string;
  endsAt: number;
}

/** A synthetic member: active, set up, with PASSWORD. */
async function member(): Promise<Member> {
  made += 1;
  const username = `revocation-member-${made}`;
  return { id: (await createUser(db, { username, password: PASSWORD, role: "player", setupCompletedAt: new Date() })).id, username };
}

const shell = (extra: Record<string, string> = {}) => ({ "user-agent": AGENT, "x-forwarded-for": address, ...extra });

/** The desktop's sign-in, as the shell sends it: the answer's status and body. */
async function signIn(username: string, password: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await signInRoute(new Request(SESSION_URL, { method: "POST", headers: shell({ "content-type": "application/json" }), body: JSON.stringify({ username, password }) }));
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

/** A desktop session opened through the sign-in, as the shell opens one. */
async function desktop(m: Member, label: string, password = PASSWORD): Promise<Opened> {
  const answer = await signIn(m.username, password);
  expect(answer.status, `${label}: the sign-in`).toBe(200);
  const token = String(answer.body.token);
  return { label, token, hash: hashSessionToken(token), endsAt: Number(answer.body.expiresAt) };
}

/** A desktop session signed in `agoMs` ago, its stored end `expiresAt` if given (a row's end can come before its 24 hours). */
async function pastDesktop(m: Member, label: string, agoMs: number, expiresAt?: Date): Promise<Opened> {
  const createdAt = new Date(Date.now() - agoMs);
  const { token, expiresAt: given } = await createSession(db, m.id, { client: "desktop", now: createdAt });
  if (expiresAt) await db.update(sessions).set({ expiresAt }).where(eq(sessions.tokenHash, hashSessionToken(token)));
  return { label, token, hash: hashSessionToken(token), endsAt: Math.min((expiresAt ?? given).getTime(), createdAt.getTime() + SESSION_MAX_AGE_MS) };
}

/** A browser's session (a website session), signed in `agoMs` ago. */
async function browser(m: Member, label: string, agoMs = 0): Promise<Opened> {
  const createdAt = new Date(Date.now() - agoMs);
  const { token, expiresAt } = await createSession(db, m.id, { now: createdAt });
  return { label, token, hash: hashSessionToken(token), endsAt: expiresAt.getTime() };
}

/** The account's session rows, by hash. */
const rowsOf = async (m: Member) => (await db.select({ hash: sessions.tokenHash }).from(sessions).where(eq(sessions.userId, m.id))).map((r) => r.hash).sort();
const hashes = (...opened: Opened[]) => opened.map((o) => o.hash).sort();

type Note = { userId: string | null; endedAt: number } | null;

/** Each session's note, by its token's hash: whose account, and when its 24 hours end. */
async function notesOf(...opened: Opened[]): Promise<Record<string, Note>> {
  const out: Record<string, Note> = {};
  for (const o of opened) {
    const [row] = await db.select().from(endedDesktopSessions).where(eq(endedDesktopSessions.tokenHash, o.hash));
    out[o.label] = row ? { userId: row.userId, endedAt: row.endedAt.getTime() } : null;
  }
  return out;
}
/** The note a deletion leaves (K3): the token's hash, the account's id (or none), and the end of the session's 24 hours, never the deletion's time. */
const noted = (userId: string | null, o: Opened): Note => ({ userId, endedAt: o.endsAt });
const each = <T,>(opened: Opened[], value: (o: Opened) => T): Record<string, T> => Object.fromEntries(opened.map((o) => [o.label, value(o)]));

type Answer = "live" | "certification" | "signed-out" | "account-ended";

/**
 * What the server answers a desktop token, at the refresh, the action call and a member's picture, which
 * must agree: "live" (the refresh and the action call 200, the picture anything but 401), "signed-out" or
 * "account-ended" (401 with that error at both, and the picture's empty 401: the shell never acts on a
 * picture's 401, K3). "certification" is the certification account's live session (PLAN-phase8 8z): the
 * refresh 200, the action call 403 certification, the picture an empty 403. Anything else is reported as
 * its statuses and errors, never a body.
 */
async function answerTo(token: string, pictureOf: string): Promise<Answer | string> {
  const bearer = { authorization: `Bearer ${token}` };
  const refreshed = await refreshRoute(new Request(SESSION_URL, { headers: shell(bearer) }));
  const action = await actionRoute(new Request(ACTION_URL, { method: "POST", headers: shell({ ...bearer, "content-type": "application/json" }), body: JSON.stringify({ action: "ownSocialLinksAction", args: encodeWire([]) }) }));
  const picture = await avatarRoute(new Request(`http://localhost/api/desktop/images/avatars/${pictureOf}?v=1`, { headers: shell(bearer) }), { params: Promise.resolve({ userId: pictureOf }) });
  const errorOf = async (response: Response) => {
    const text = await response.text();
    try {
      return text ? String((JSON.parse(text) as { error?: unknown }).error) : "";
    } catch {
      return "unreadable";
    }
  };
  const [refreshError, actionError, pictureText] = [await errorOf(refreshed), await errorOf(action), await picture.text()];
  if (refreshed.status === 200 && action.status === 200 && picture.status !== 401) return "live";
  if (refreshed.status === 200 && action.status === 403 && actionError === "certification" && picture.status === 403 && pictureText === "") return "certification";
  for (const error of ["signed-out", "account-ended"] as const) {
    if (refreshed.status === 401 && refreshError === error && action.status === 401 && actionError === error && picture.status === 401 && pictureText === "") return error;
  }
  return JSON.stringify({ refresh: [refreshed.status, refreshError], action: [action.status, actionError], picture: [picture.status, pictureText.length] });
}

/** Each session's answer, by its label. */
async function answersOf(m: Member, ...opened: Opened[]): Promise<Record<string, Answer | string>> {
  const out: Record<string, Answer | string> = {};
  for (const o of opened) out[o.label] = await answerTo(o.token, m.id);
  return out;
}

/**
 * The revocations' rule (K3): each desktop session `ended` ended, signed out while its account is
 * active; each `kept` one still live. Then a later deactivation: every one of them noted with the
 * account's id, the kept ones by the deactivation itself, and each told its account ended.
 */
async function expectSignedOutThenEnded(m: Member, ended: Opened[], kept: Opened[] = []): Promise<void> {
  expect(await answersOf(m, ...ended, ...kept), "while the account is active").toEqual({ ...each(ended, () => "signed-out"), ...each(kept, () => "live") });
  await setAccountActive(db, ownerId, m.id, false);
  expect(await rowsOf(m), "the rows left after a later deactivation").toEqual([]);
  expect(await notesOf(...ended, ...kept), "the notes after a later deactivation").toEqual(each([...ended, ...kept], (o) => noted(m.id, o)));
  expect(await answersOf(m, ...ended, ...kept), "after a later deactivation").toEqual(each([...ended, ...kept], () => "account-ended"));
}

/** An action through the desktop's action call, with the session's bearer token: the call's status and its answer, the action's result decoded. */
async function actionCall(o: Opened, name: string, args: unknown[]): Promise<{ status: number; body: Record<string, unknown>; result: unknown }> {
  const response = await actionRoute(new Request(ACTION_URL, { method: "POST", headers: shell({ authorization: `Bearer ${o.token}`, "content-type": "application/json" }), body: JSON.stringify({ action: name, args: encodeWire(args) }) }));
  const body = (await response.json()) as Record<string, unknown>;
  return { status: response.status, body, result: "result" in body ? decodeWire(body.result as never) : undefined };
}

/** The certification account (PLAN-phase8 8z), made afresh and switched on: the account, and its window's password. */
async function certificationAccount(): Promise<{ m: Member; password: string }> {
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.certification, true));
  if (existing) await deleteAccount(db, ownerId, existing.id);
  const actor = { userId: ownerId, username: "revocation-owner" };
  const { userId } = await createCertificationAccount(db, actor);
  const { password } = await openCertificationWindow(db, actor);
  return { m: { id: userId, username: CERTIFICATION_USERNAME }, password };
}

/** Runs `work` as the browser holding `cookies`, and gives what it returned, or the digest of the redirect it threw. */
async function asBrowser<T>(cookies: Record<string, string>, work: () => Promise<T>): Promise<T | string> {
  for (const [name, value] of Object.entries(cookies)) state.cookies.set(name, value);
  try {
    return await work();
  } catch (error) {
    const digest = (error as { digest?: unknown }).digest;
    if (typeof digest === "string" && digest.startsWith("NEXT_REDIRECT;")) return "redirected";
    throw error;
  } finally {
    state.cookies.clear();
  }
}

beforeAll(async () => {
  for (const key of ["UNIIVERSE_REQUIRE_AUTH", "DATABASE_URL", "UNIIVERSE_AUTH_SECRET", "UNIIVERSE_ACCESS_PASSWORD"]) env[key] = process.env[key];
  // As deployed: accounts required and set up.
  process.env.UNIIVERSE_REQUIRE_AUTH = "true";
  process.env.DATABASE_URL = process.env.DATABASE_URL || "postgres://test-only";
  process.env.UNIIVERSE_AUTH_SECRET = "test-secret-0123456789abcdef0123456789";
  handle = await testDb();
  db = handle.db;
  state.db = db;
  ownerId = (await createUser(db, { username: "revocation-owner", password: PASSWORD, role: "owner", setupCompletedAt: new Date() })).id;
}, 120_000);
afterAll(async () => {
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await handle?.close();
});
beforeEach(() => {
  const n = addresses++;
  address = `${["192.0.2", "198.51.100", "203.0.113"][Math.floor(n / 250) % 3]}.${(n % 250) + 1}`;
  state.cookies.clear();
  state.desktopCookieReads = 0;
  hooks.afterCheck = null;
});
afterEach(() => {
  // Nothing a desktop request runs reads a cookie: no cookie decides who is asking, or anything else.
  expect(state.desktopCookieReads, "cookie jars opened inside a desktop request").toBe(0);
});

describe("revocation after phase 8 (the server design §3.13), one test per way a session ends", () => {
  it("a password change on the web: every desktop session ends, noted; the browser's own session stays", async () => {
    const m = await member();
    const [a, b] = [await desktop(m, "desktop A"), await desktop(m, "desktop B")];
    const [own, other] = [await browser(m, "this browser"), await browser(m, "another browser")];
    expect(await asBrowser({ [SESSION_COOKIE]: own.token }, () => changeOwnPasswordAction({ current: PASSWORD, next: NEW_PASSWORD, confirm: NEW_PASSWORD }))).toEqual({ ok: true, data: null });
    expect(await rowsOf(m), "the rows left").toEqual(hashes(own));
    expect(await notesOf(a, b, own, other)).toEqual({ "desktop A": noted(m.id, a), "desktop B": noted(m.id, b), "this browser": null, "another browser": null });
    await expectSignedOutThenEnded(m, [a, b]);
  });

  it("a password change on the desktop keeps that session and ends the others: the other desktop session noted, the browser's not", async () => {
    const m = await member();
    const [a, b] = [await desktop(m, "desktop A"), await desktop(m, "desktop B")];
    const web = await browser(m, "a browser");
    const changed = await actionCall(a, "changeOwnPasswordAction", [{ current: PASSWORD, next: NEW_PASSWORD, confirm: NEW_PASSWORD }]);
    expect({ status: changed.status, ok: changed.body.ok, result: changed.result }).toEqual({ status: 200, ok: true, result: { ok: true, data: null } });
    expect(await rowsOf(m), "the rows left").toEqual(hashes(a));
    expect(await notesOf(a, b, web)).toEqual({ "desktop A": null, "desktop B": noted(m.id, b), "a browser": null });
    // The new password is the account's now: it signs in, and the old one does not.
    const c = await desktop(m, "desktop C, the new password's", NEW_PASSWORD);
    expect((await signIn(m.username, PASSWORD)).body.error).toBe("credentials");
    expect(await rowsOf(m), "the rows after signing in again").toEqual(hashes(a, c));
    await expectSignedOutThenEnded(m, [b], [a, c]);
  });

  it("a permanent password after a temporary one, from the desktop or a browser: that session stays, the others end, the desktop ones noted", async () => {
    // From the desktop, through the action call (its redirect answered as the call answers one).
    const m = await member();
    const temporary = (await setTemporaryPassword(db, m.id)).password;
    const [a, b] = [await desktop(m, "desktop A", temporary), await desktop(m, "desktop B", temporary)];
    const web = await browser(m, "a browser");
    const set = await actionCall(a, "setPermanentPasswordAction", [{ next: NEW_PASSWORD, confirm: NEW_PASSWORD }]);
    expect({ status: set.status, ok: set.body.ok, redirected: typeof (set.body.redirect as { url?: unknown } | undefined)?.url === "string" }).toEqual({ status: 200, ok: true, redirected: true });
    expect(await rowsOf(m), "the rows left").toEqual(hashes(a));
    expect(await notesOf(a, b, web)).toEqual({ "desktop A": null, "desktop B": noted(m.id, b), "a browser": null });
    await expectSignedOutThenEnded(m, [b], [a]);

    // From a browser: its own session stays, and every desktop session ends.
    const n = await member();
    const temporaryN = (await setTemporaryPassword(db, n.id)).password;
    const d = await desktop(n, "desktop D", temporaryN);
    const own = await browser(n, "this browser");
    expect(await asBrowser({ [SESSION_COOKIE]: own.token }, () => setPermanentPasswordAction({ next: NEW_PASSWORD, confirm: NEW_PASSWORD }))).toBe("redirected");
    expect(await rowsOf(n), "the rows left").toEqual(hashes(own));
    expect(await notesOf(d, own)).toEqual({ "desktop D": noted(n.id, d), "this browser": null });
    await expectSignedOutThenEnded(n, [d]);
  });

  it("Sign out of other devices, from the desktop or a browser: every session but the caller's ends, the desktop ones noted", async () => {
    const m = await member();
    const [a, b] = [await desktop(m, "desktop A"), await desktop(m, "desktop B")];
    const web = await browser(m, "a browser");
    const call = await actionCall(a, "signOutOtherDevicesAction", []);
    expect({ status: call.status, result: call.result }).toEqual({ status: 200, result: { ok: true, data: null } });
    expect(await rowsOf(m), "the rows left").toEqual(hashes(a));
    expect(await notesOf(a, b, web)).toEqual({ "desktop A": null, "desktop B": noted(m.id, b), "a browser": null });
    await expectSignedOutThenEnded(m, [b], [a]);

    const n = await member();
    const [c, d] = [await desktop(n, "desktop C"), await desktop(n, "desktop D")];
    const own = await browser(n, "this browser");
    expect(await asBrowser({ [SESSION_COOKIE]: own.token }, () => signOutOtherDevicesAction())).toEqual({ ok: true, data: null });
    expect(await rowsOf(n), "the rows left").toEqual(hashes(own));
    expect(await notesOf(c, d, own)).toEqual({ "desktop C": noted(n.id, c), "desktop D": noted(n.id, d), "this browser": null });
    await expectSignedOutThenEnded(n, [c, d]);
  });

  it("an administrator's password reset ends every session, the desktop ones noted (an account's creation issues its first temporary password the same way, before it has a session)", async () => {
    const m = await member();
    const [a, b] = [await desktop(m, "desktop A"), await desktop(m, "desktop B")];
    const web = await browser(m, "a browser");
    expect((await resetPasswordToTemporary(db, ownerId, m.id)).password).toBeTruthy();
    expect(await rowsOf(m), "the rows left").toEqual([]);
    expect(await notesOf(a, b, web)).toEqual({ "desktop A": noted(m.id, a), "desktop B": noted(m.id, b), "a browser": null });
    await expectSignedOutThenEnded(m, [a, b]);
  });

  it("a reactivation with a new temporary password ends nothing (nothing is left); every note from before loses the account's id, so each of those tokens is told the account ended, the member's own included", async () => {
    const m = await member();
    // Ended by a password change while the account was active, then the rest by the deactivation.
    const early = await desktop(m, "ended earlier");
    await setPassword(db, m.id, PASSWORD);
    const late = await desktop(m, "live until the deactivation");
    await setAccountActive(db, ownerId, m.id, false);
    expect(await answersOf(m, early, late), "deactivated").toEqual({ "ended earlier": "account-ended", "live until the deactivation": "account-ended" });
    const { password } = await reactivateWithTemporaryPassword(db, ownerId, m.id);
    expect(await rowsOf(m), "the rows left").toEqual([]);
    expect(await notesOf(early, late)).toEqual({ "ended earlier": noted(null, early), "live until the deactivation": noted(null, late) });
    expect(await answersOf(m, early, late), "reactivated with a new temporary password").toEqual({ "ended earlier": "account-ended", "live until the deactivation": "account-ended" });
    // A session the new temporary password opens is the account's own again: live, and not noted.
    const after = await desktop(m, "opened after", password);
    expect(await answersOf(m, after)).toEqual({ "opened after": "live" });
    expect(await notesOf(after)).toEqual({ "opened after": null });
  });

  it("a plain reactivation (the same password) ends nothing (nothing is left); the notes keep the account's id, so their tokens are signed out again", async () => {
    const m = await member();
    const a = await desktop(m, "desktop A");
    await setAccountActive(db, ownerId, m.id, false);
    expect(await answersOf(m, a), "deactivated").toEqual({ "desktop A": "account-ended" });
    await setAccountActive(db, ownerId, m.id, true);
    expect(await rowsOf(m), "the rows left").toEqual([]);
    expect(await notesOf(a)).toEqual({ "desktop A": noted(m.id, a) });
    expect(await answersOf(m, a), "reactivated").toEqual({ "desktop A": "signed-out" });
    // The same password signs in again.
    const again = await desktop(m, "signed in again");
    expect(await answersOf(m, again)).toEqual({ "signed in again": "live" });
  });

  it("a temporary password withdrawn ends every session, the desktop ones noted", async () => {
    const m = await member();
    const temporary = (await setTemporaryPassword(db, m.id)).password;
    const [a, b] = [await desktop(m, "desktop A", temporary), await desktop(m, "desktop B", temporary)];
    const web = await browser(m, "a browser");
    expect(await withdrawTemporaryPassword(db, ownerId, m.id)).toEqual({ changed: true });
    expect(await rowsOf(m), "the rows left").toEqual([]);
    expect(await notesOf(a, b, web)).toEqual({ "desktop A": noted(m.id, a), "desktop B": noted(m.id, b), "a browser": null });
    await expectSignedOutThenEnded(m, [a, b]);
  });

  it("a deactivation (setAccountActive, updateUser) ends every session, the desktop ones noted, live or ended, and told the account ended; one through SQL notes nothing, yet refuses the session at once though its row survives", async () => {
    for (const [what, deactivate] of [
      ["setAccountActive", (id: string) => setAccountActive(db, ownerId, id, false)],
      ["updateUser", (id: string) => updateUser(db, id, { isActive: false })],
    ] as const) {
      const m = await member();
      const live = await desktop(m, "live");
      // Ended by its 24 hours, its row not yet deleted by the housekeeping.
      const ended = await pastDesktop(m, "ended", 30 * HOUR);
      const web = await browser(m, "a browser");
      expect(await answersOf(m, live, ended), `${what}: before`).toEqual({ live: "live", ended: "signed-out" });
      await deactivate(m.id);
      expect(await rowsOf(m), `${what}: the rows left`).toEqual([]);
      expect(await notesOf(live, ended, web), what).toEqual({ live: noted(m.id, live), ended: noted(m.id, ended), "a browser": null });
      expect(await answersOf(m, live, ended), what).toEqual({ live: "account-ended", ended: "account-ended" });
    }

    // Through SQL (outside the app's code): no note, the row survives, and the account's state, read on every request, refuses it.
    const m = await member();
    const a = await desktop(m, "desktop A");
    expect(await answersOf(m, a), "SQL: before").toEqual({ "desktop A": "live" });
    await db.execute(sql`UPDATE users SET is_active = false WHERE id = ${m.id}`);
    expect(await rowsOf(m), "SQL: the rows left").toEqual(hashes(a));
    expect(await notesOf(a)).toEqual({ "desktop A": null });
    expect(await answersOf(m, a), "SQL").toEqual({ "desktop A": "signed-out" });
  });

  it("a deletion (deleteAccount, eraseSubject, a deactivation then a deletion) ends every session, the desktop ones noted with no account id and told the account ended; one through SQL cascades with no note", async () => {
    const ends: Array<[string, (id: string) => Promise<unknown>]> = [
      ["deleteAccount", (id) => deleteAccount(db, ownerId, id)],
      ["eraseSubject", (id) => eraseSubject(db, ownerId, { userId: id })],
      ["a deactivation, then deleteAccount", async (id) => {
        await setAccountActive(db, ownerId, id, false);
        await deleteAccount(db, ownerId, id);
      }],
    ];
    for (const [what, end] of ends) {
      const m = await member();
      const [a, b] = [await desktop(m, "desktop A"), await desktop(m, "desktop B")];
      const web = await browser(m, "a browser");
      await end(m.id);
      expect(await rowsOf(m), `${what}: the rows left`).toEqual([]);
      expect(await db.select({ id: users.id }).from(users).where(eq(users.id, m.id)), `${what}: the account's row`).toEqual([]);
      expect(await notesOf(a, b, web), what).toEqual({ "desktop A": noted(null, a), "desktop B": noted(null, b), "a browser": null });
      expect(await answersOf(m, a, b), what).toEqual({ "desktop A": "account-ended", "desktop B": "account-ended" });
    }

    // Through SQL: the foreign key's cascade deletes the rows, with no note.
    const m = await member();
    const a = await desktop(m, "desktop A");
    await db.execute(sql`DELETE FROM users WHERE id = ${m.id}`);
    expect(await rowsOf(m), "SQL: the rows left").toEqual([]);
    expect(await notesOf(a)).toEqual({ "desktop A": null });
    expect(await answersOf(m, a), "SQL").toEqual({ "desktop A": "signed-out" });
  });

  it("an administrator's Sign out everywhere ends every session, the desktop ones noted", async () => {
    const m = await member();
    const [a, b] = [await desktop(m, "desktop A"), await desktop(m, "desktop B")];
    const web = await browser(m, "a browser");
    expect(await signOutEverywhere(db, ownerId, m.id)).toBe(3);
    expect(await rowsOf(m), "the rows left").toEqual([]);
    expect(await notesOf(a, b, web)).toEqual({ "desktop A": noted(m.id, a), "desktop B": noted(m.id, b), "a browser": null });
    await expectSignedOutThenEnded(m, [a, b]);
  });

  it("owner recovery and the verify-account job end every session, the desktop ones noted", async () => {
    // Owner recovery: a new password, and every session of the Owner's account ends.
    const owner: Member = { id: (await createUser(db, { username: "revocation-owner-two", password: PASSWORD, role: "owner", setupCompletedAt: new Date() })).id, username: "revocation-owner-two" };
    const [a, b] = [await desktop(owner, "desktop A"), await desktop(owner, "desktop B")];
    const web = await browser(owner, "a browser");
    await recoverOwnerAccount(db, { ownerId: owner.id, password: NEW_PASSWORD });
    expect(await rowsOf(owner), "recovery: the rows left").toEqual([]);
    expect(await notesOf(a, b, web), "recovery").toEqual({ "desktop A": noted(owner.id, a), "desktop B": noted(owner.id, b), "a browser": null });
    await expectSignedOutThenEnded(owner, [a, b]);

    // The verify job, at each of its revocations. Its account is the job's own: its desktop sessions are rows written here.
    const secret = `cron-${randomBytes(24).toString("base64url")}`;
    const production = { VERCEL_ENV: "production", CRON_SECRET: secret };
    expect((await ensureVerificationAccount(db, production)).summary.state).toBe("created");
    const [row] = await db.select({ id: users.id }).from(users).where(eq(users.username, VERIFY_USERNAME));
    const verify: Member = { id: row!.id, username: VERIFY_USERNAME };
    const ended: Opened[] = [];
    // VERIFY_ACCOUNT_SECRET set but unusable: the password CRON_SECRET gave is withdrawn, and every session ends.
    ended.push(await pastDesktop(verify, "before the withdrawn key", HOUR));
    expect((await ensureVerificationAccount(db, { ...production, VERIFY_ACCOUNT_SECRET: "too-short" })).ok).toBe(false);
    // The key works again: the password is set again (setPassword), and every session ends.
    ended.push(await pastDesktop(verify, "before the password set again", HOUR));
    expect((await ensureVerificationAccount(db, production)).summary.state).toBe("password-updated");
    // Begun within a minute of that change, as a sign-in that checked the old password could have opened it: the next
    // run, unchanged, ends it (endRacedSessions), and a desktop row it ends is noted as any other (RV-S2-1).
    const raced = await pastDesktop(verify, "begun as the password settled", 0);
    ended.push(raced);
    expect((await ensureVerificationAccount(db, production)).summary.state).toBe("unchanged");
    expect({ rows: await rowsOf(verify), notes: await notesOf(raced) }, "the verify job's unchanged run").toEqual({ rows: [], notes: each([raced], (o) => noted(verify.id, o)) });
    // The account changed (given administrator) while its password is the derived one: withdrawn, every session ends.
    ended.push(await pastDesktop(verify, "before the change", HOUR));
    await updateUser(db, verify.id, { isAdmin: true });
    expect((await ensureVerificationAccount(db, production)).summary.state).toBe("withdrawn");
    // Still changed, with no password: each run ends its sessions again (one that slipped through).
    ended.push(await pastDesktop(verify, "slipped through", HOUR));
    expect((await ensureVerificationAccount(db, production)).summary.state).toBe("conflict");
    expect(await rowsOf(verify), "the verify job: the rows left").toEqual([]);
    expect(await notesOf(...ended), "the verify job").toEqual(each(ended, (o) => noted(verify.id, o)));
    await expectSignedOutThenEnded(verify, ended);
  }, 60_000);

  it("a website sign-out (the sign-out route, logoutAction) leaves desktop sessions alone, even when its cookies name one", async () => {
    const m = await member();
    const [a, b] = [await desktop(m, "desktop A"), await desktop(m, "desktop B")];
    const [first, second] = [await browser(m, "the first browser"), await browser(m, "the second browser")];
    // The sign-out route, with the browser's session and the old accounts cookie naming a desktop session's token.
    const response = await logoutRoute(new NextRequest("http://localhost/api/auth/logout", { method: "POST", headers: { cookie: `${SESSION_COOKIE}=${first.token}; ${ACCOUNTS_COOKIE}=${a.token},${b.token}` } }));
    expect(response.status).toBe(303);
    expect(await rowsOf(m), "after the sign-out route").toEqual(hashes(a, b, second));
    // A desktop session's token as the browser's session cookie ends nothing.
    await logoutRoute(new NextRequest("http://localhost/api/auth/logout", { method: "POST", headers: { cookie: `${SESSION_COOKIE}=${b.token}` } }));
    expect(await rowsOf(m), "after a sign-out whose cookie is a desktop token").toEqual(hashes(a, b, second));
    // logoutAction, from the second browser.
    expect(await asBrowser({ [SESSION_COOKIE]: second.token }, () => logoutAction())).toBe("redirected");
    expect(await rowsOf(m), "after logoutAction").toEqual(hashes(a, b));
    expect(await notesOf(a, b, first, second)).toEqual({ "desktop A": null, "desktop B": null, "the first browser": null, "the second browser": null });
    expect(await answersOf(m, a, b)).toEqual({ "desktop A": "live", "desktop B": "live" });
  });

  it("the desktop's own sign-out ends that session alone, with no note: signed out, even after a later deactivation", async () => {
    const m = await member();
    const [a, b] = [await desktop(m, "desktop A"), await desktop(m, "desktop B")];
    const web = await browser(m, "a browser");
    const ended = await signOutRoute(new Request(END_URL, { method: "POST", headers: shell({ authorization: `Bearer ${a.token}` }) }));
    expect({ status: ended.status, body: await ended.json() }).toEqual({ status: 200, body: { ok: true } });
    expect(await rowsOf(m), "the rows left").toEqual(hashes(b, web));
    expect(await notesOf(a)).toEqual({ "desktop A": null });
    expect(await answersOf(m, a, b)).toEqual({ "desktop A": "signed-out", "desktop B": "live" });
    await setAccountActive(db, ownerId, m.id, false);
    expect(await notesOf(a, b, web)).toEqual({ "desktop A": null, "desktop B": noted(m.id, b), "a browser": null });
    expect(await answersOf(m, a, b), "after a later deactivation").toEqual({ "desktop A": "signed-out", "desktop B": "account-ended" });
  });

  it("an expiry refuses the session at once, signed out; the housekeeping deletes its row a week later and notes it; a later deactivation tells it the account ended", async () => {
    const m = await member();
    // Expired by its sign-in alone (24 hours and a minute ago, its stored end ahead), and by its stored end alone.
    const bySignIn = await pastDesktop(m, "by its sign-in", DAY + 60_000, new Date(Date.now() + HOUR));
    const byEnd = await pastDesktop(m, "by its stored end", HOUR, new Date(Date.now() - 1000));
    // Ended more than a week ago: the housekeeping's to delete.
    const old = await pastDesktop(m, "a week ago", 9 * DAY);
    const oldWeb = await browser(m, "a browser, a week ago", 9 * DAY);
    expect(await answersOf(m, bySignIn, byEnd, old)).toEqual({ "by its sign-in": "signed-out", "by its stored end": "signed-out", "a week ago": "signed-out" });
    expect(await rowsOf(m), "before the housekeeping").toEqual(hashes(bySignIn, byEnd, old, oldWeb));
    expect(await notesOf(bySignIn, byEnd, old)).toEqual({ "by its sign-in": null, "by its stored end": null, "a week ago": null });

    const result = await runJob(db, "integrity", "cli");
    expect(result.ok).toBe(true);
    expect(await rowsOf(m), "after the housekeeping").toEqual(hashes(bySignIn, byEnd));
    expect(await notesOf(bySignIn, byEnd, old, oldWeb)).toEqual({ "by its sign-in": null, "by its stored end": null, "a week ago": noted(m.id, old), "a browser, a week ago": null });
    await expectSignedOutThenEnded(m, [bySignIn, byEnd, old]);
  });

  it("the certification account's window switched off by the Owner ends every session, the desktop ones noted, live or ended, and told the account ended (PLAN-phase8 8z)", async () => {
    const { m, password } = await certificationAccount();
    const a = await desktop(m, "desktop A", password);
    const b = await pastDesktop(m, "desktop B, two hours ago", 2 * HOUR);
    const expired = await pastDesktop(m, "desktop C, its stored end passed", HOUR, new Date(Date.now() - 1000));
    expect(await answersOf(m, a, b, expired), "while the window is open").toEqual({ "desktop A": "certification", "desktop B, two hours ago": "certification", "desktop C, its stored end passed": "signed-out" });
    expect(await closeCertificationWindow(db, { userId: ownerId, username: "revocation-owner" }, "owner")).toEqual({ closed: true });
    expect(await rowsOf(m), "the rows left").toEqual([]);
    expect(await notesOf(a, b, expired)).toEqual(each([a, b, expired], (o) => noted(m.id, o)));
    expect(await answersOf(m, a, b, expired)).toEqual(each([a, b, expired], () => "account-ended"));
    // The password went with the window.
    expect((await signIn(m.username, password)).body.error).toBe("credentials");
  });

  it("the certification account's ended window: account-ended from its end, before the housekeeping; the housekeeping's close then notes every desktop session (PLAN-phase8 8z)", async () => {
    const { m, password } = await certificationAccount();
    const a = await desktop(m, "desktop A", password);
    const b = await pastDesktop(m, "desktop B, two hours ago", 2 * HOUR);
    expect(await answersOf(m, a, b), "while the window is open").toEqual(each([a, b], () => "certification"));
    // The window ends, by the database's clock; the housekeeping has not run.
    await db.execute(sql`UPDATE certification_windows SET opened_at = now() - interval '8 days', ends_at = now() - interval '1 second'`);
    expect(await answersOf(m, a, b), "before the housekeeping").toEqual(each([a, b], () => "account-ended"));
    expect(await rowsOf(m), "the rows before the housekeeping").toEqual(hashes(a, b));
    expect(await notesOf(a, b), "the notes before the housekeeping").toEqual(each([a, b], () => null));
    expect((await signIn(m.username, password)).body.error).toBe("credentials");

    const result = await runJob(db, "integrity", "cli");
    expect(result.ok).toBe(true);
    expect(await rowsOf(m), "the rows after the housekeeping").toEqual([]);
    expect(await notesOf(a, b), "the notes after the housekeeping").toEqual(each([a, b], (o) => noted(m.id, o)));
    expect(await answersOf(m, a, b), "after the housekeeping").toEqual(each([a, b], () => "account-ended"));
    expect((await db.select({ active: users.isActive }).from(users).where(eq(users.id, m.id)))[0]?.active).toBe(false);
  });

  it("a password changed during a sign-in: the session is never opened, and nothing is noted", async () => {
    const m = await member();
    hooks.afterCheck = { id: m.id, run: () => setPassword(db, m.id, NEW_PASSWORD) };
    const answer = await signIn(m.username, PASSWORD);
    expect(hooks.afterCheck, "the password changed between the check and the opening").toBeNull();
    expect({ status: answer.status, error: answer.body.error, token: "token" in answer.body }).toEqual({ status: 401, error: "credentials", token: false });
    expect(await rowsOf(m), "the rows left").toEqual([]);
    expect(await db.select({ hash: endedDesktopSessions.tokenHash }).from(endedDesktopSessions).where(eq(endedDesktopSessions.userId, m.id)), "the account's notes").toEqual([]);
    // The new password opens one.
    expect((await signIn(m.username, NEW_PASSWORD)).status).toBe(200);
  });
});
