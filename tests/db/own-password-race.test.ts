import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";

/*
  A member's own password write against an administrator's change committed while the member's action
  checks a password (RV-S3-C1). Settings' change (changeOwnPasswordAction, on the website and through
  the desktop's action call) reads the account's hash, checks the current password against it, and
  checks the new one is different; the first sign-in's permanent password (setPermanentPasswordAction)
  checks the chosen one is not the temporary one. An administrator's Reset password, a withdrawal of the
  temporary password, "Sign out everywhere" or a deactivation that commits during those checks must stay
  in force: the member's write is refused, nothing is written, and the member is told to sign in again.
  Each test checks what the account holds first (the finding's harm), then the action's answer.

  Each order is forced, not timed: verifyPassword pauses at its first call until the administrator's
  change has committed. Both engines. Synthetic accounts, passwords random per run, never printed.

  Two changes leave the caller's session row in place, so a single condition of the write must refuse
  each. Reset password is two statements (setTemporaryPassword: the UPDATE of the hash, then
  revokeAllSessions): a write between them is refused only by its check that the account still holds
  the hash the action read; the reset runs until its revocation, which pauses, and the action answers
  before the revocation goes on. A deactivation by SQL leaves the sessions and the hash: the write is
  refused only by its check that the account is active.

  On PostgreSQL also the other order: the administrator's change comes while the new password is being
  written, after its checks under the account's row lock (repositories/users.ts, setOwnPassword), and
  must wait for that write, then apply on top of it: a Reset password stays in force, a withdrawal finds
  no temporary password left. The write pauses just after checking the caller's session is still
  there; the administrator's change runs until it finishes or waits for a lock (pg_stat_activity).
*/

const state = vi.hoisted(() => ({
  db: null as unknown,
  cookies: new Map<string, string>(),
  ip: "198.51.100.60",
  redirects: [] as string[],
  /** When set, the next verifyPassword call opens `reached` and waits for `release` before checking. */
  pause: null as null | { reached: () => void; release: Promise<void> },
  /** When set, the next sessionStillHeld call, once answered, opens `reached` and waits for `release`. */
  held: null as null | { reached: () => void; release: Promise<void> },
  /** When set, the next revokeAllSessions call opens `reached` and waits for `release` before it revokes. */
  revoke: null as null | { reached: () => void; release: Promise<void> },
}));

vi.mock("@/server/bootstrap", () => ({ getAppDb: async () => state.db }));
vi.mock("@/server/auth/password", async (orig) => {
  const real = await orig<typeof import("@/server/auth/password")>();
  return {
    ...real,
    verifyPassword: async (...args: Parameters<typeof real.verifyPassword>) => {
      const pause = state.pause;
      if (pause) {
        state.pause = null;
        pause.reached();
        await pause.release;
      }
      return real.verifyPassword(...args);
    },
  };
});
vi.mock("@/server/auth/sessions", async (orig) => {
  const real = await orig<typeof import("@/server/auth/sessions")>();
  return {
    ...real,
    sessionStillHeld: async (...args: Parameters<typeof real.sessionStillHeld>) => {
      const answer = await real.sessionStillHeld(...args);
      const pause = state.held;
      if (pause) {
        state.held = null;
        pause.reached();
        await pause.release;
      }
      return answer;
    },
    revokeAllSessions: async (...args: Parameters<typeof real.revokeAllSessions>) => {
      const pause = state.revoke;
      if (pause) {
        state.revoke = null;
        pause.reached();
        await pause.release;
      }
      return real.revokeAllSessions(...args);
    },
  };
});
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (state.cookies.has(name) ? { name, value: state.cookies.get(name)! } : undefined),
    set: (name: string, value: string) => void state.cookies.set(name, value),
    delete: (name: string) => void state.cookies.delete(name),
  }),
  headers: async () => new Headers({ "user-agent": "vitest", "x-forwarded-for": state.ip }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), after: () => undefined }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    state.redirects.push(to);
    throw Object.assign(new Error(`NEXT_REDIRECT ${to}`), { digest: `NEXT_REDIRECT;replace;${to};307;` });
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

import { eq, sql } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { sessions, users } from "@/server/db/schema";
import { SESSION_COOKIE } from "@/server/auth/session";
import { verifyPassword } from "@/server/auth/password";
import { createSession, hashSessionToken } from "@/server/auth/sessions";
import { runAsDesktopRequest } from "@/server/auth/desktop-request";
import { resetThrottle } from "@/server/auth/throttle";
import { authenticate, createUser, PASSWORD_CHANGED_ELSEWHERE, setTemporaryPassword } from "@/server/repositories/users";
import { changeOwnPasswordAction } from "@/server/actions/users";
import { setPermanentPasswordAction } from "@/server/actions/auth";
import { resetPasswordToTemporary, setAccountActive, withdrawTemporaryPassword } from "@/server/auth/account-admin";
import { signOutEverywhere } from "@/server/auth/member-admin";

const PASSWORD = `Pw-${randomBytes(12).toString("base64url")}`;
const NEW_PASSWORD = `Pw-${randomBytes(12).toString("base64url")}`;

let handle: DbHandle;
let db: Db;
let ownerId: string;
let made = 0;

beforeAll(async () => {
  process.env.UNIIVERSE_REQUIRE_AUTH = "true";
  process.env.DATABASE_URL = process.env.DATABASE_URL || "postgres://test-only";
  process.env.UNIIVERSE_AUTH_SECRET = "test-secret-0123456789abcdef0123456789";
  handle = await testDb();
  db = handle.db;
  state.db = db;
  ownerId = (await createUser(db, { username: "own-pw-owner", password: PASSWORD, role: "owner", setupCompletedAt: new Date() })).id;
}, 120_000);
afterAll(async () => {
  await handle?.close();
  delete process.env.UNIIVERSE_REQUIRE_AUTH;
});
beforeEach(async () => {
  state.pause = null;
  state.held = null;
  state.revoke = null;
  state.redirects = [];
  await resetThrottle(db);
});

type Via = "web" | "desktop";

/** A new member, active, setup done, signed in on the website and on a PC; with `temporary`, holding a temporary password an administrator issued (its sessions opened after). */
async function member(temporary = false): Promise<{ id: string; username: string; password: string; web: string; desktop: string; other: string }> {
  made += 1;
  state.ip = `198.51.100.${60 + made}`;
  const { id, username } = await createUser(db, { username: `own-pw-member-${made}`, password: PASSWORD, role: "player", setupCompletedAt: new Date() });
  const password = temporary ? (await setTemporaryPassword(db, id)).password : PASSWORD;
  const web = (await createSession(db, id)).token;
  const desktop = (await createSession(db, id, { client: "desktop" })).token;
  // A third device's session, which a saved password change ends.
  const other = (await createSession(db, id)).token;
  return { id, username, password, web, desktop, other };
}

/** Runs `action` as the member's website session or its PC's. */
function as<T>(via: Via, m: { web: string; desktop: string }, action: () => Promise<T>): Promise<T> {
  state.cookies.clear();
  if (via === "web") {
    state.cookies.set(SESSION_COOKIE, m.web);
    return action();
  }
  return runAsDesktopRequest(m.desktop, action);
}

/** Pauses the next password check until the returned `release`; `reached` resolves once the action is there. */
function pauseNextCheck(): { reached: Promise<void>; release: () => void } {
  let reached!: () => void;
  const reachedP = new Promise<void>((r) => (reached = r));
  let release!: () => void;
  const releaseP = new Promise<void>((r) => (release = r));
  state.pause = { reached, release: releaseP };
  return { reached: reachedP, release };
}

/** Pauses the next revokeAllSessions call (Reset password's second statement) until the returned `release`; `reached` resolves once it is there. */
function pauseNextRevocation(): { reached: Promise<void>; release: () => void } {
  let reached!: () => void;
  const reachedP = new Promise<void>((r) => (reached = r));
  let release!: () => void;
  const releaseP = new Promise<void>((r) => (release = r));
  state.revoke = { reached, release: releaseP };
  return { reached: reachedP, release };
}

/** The permanent password's action, as an answer: its refusal's message, or "saved" (it redirects on success). */
const choosePermanent = (password: string) =>
  setPermanentPasswordAction({ next: password, confirm: password }).then(
    (r) => (r ? r.error : "no answer"),
    (e: unknown) => (String((e as { digest?: string }).digest ?? "").startsWith("NEXT_REDIRECT") ? "saved" : `error ${(e as Error).message}`),
  );

const signsIn = async (username: string, password: string) => !!(await authenticate(db, username, password));
const sessionHeld = async (token: string) => (await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.tokenHash, hashSessionToken(token)))).length === 1;

describe("Settings' password change, raced by an administrator's change during its checks", () => {
  for (const via of ["web", "desktop"] as const) {
    it(`(${via}) a Reset password stays in force: the change is refused, the temporary password signs in, the member's new one does not`, async () => {
      const m = await member();
      const pause = pauseNextCheck();
      const changing = as(via, m, () => changeOwnPasswordAction({ current: PASSWORD, next: NEW_PASSWORD, confirm: NEW_PASSWORD }));
      // The change has read the account's hash and is checking the current password against it.
      await pause.reached;
      const reset = await resetPasswordToTemporary(db, ownerId, m.id);
      pause.release();
      const answer = await changing;
      expect({ temporary: await signsIn(m.username, reset.password), chosen: await signsIn(m.username, NEW_PASSWORD) }).toEqual({ temporary: true, chosen: false });
      const [row] = await db.select({ mustChange: users.mustChangePassword }).from(users).where(eq(users.id, m.id));
      expect(row!.mustChange, "the reset's temporary password still to be replaced").toBe(true);
      expect(answer).toEqual({ ok: false, error: PASSWORD_CHANGED_ELSEWHERE });
    }, 60_000);

    it(`(${via}) Sign out everywhere stays in force: the change is refused, and the old password still signs in`, async () => {
      const m = await member();
      const pause = pauseNextCheck();
      const changing = as(via, m, () => changeOwnPasswordAction({ current: PASSWORD, next: NEW_PASSWORD, confirm: NEW_PASSWORD }));
      await pause.reached;
      await signOutEverywhere(db, ownerId, m.id);
      pause.release();
      const answer = await changing;
      expect({ old: await signsIn(m.username, PASSWORD), chosen: await signsIn(m.username, NEW_PASSWORD) }).toEqual({ old: true, chosen: false });
      expect(answer).toEqual({ ok: false, error: PASSWORD_CHANGED_ELSEWHERE });
    }, 60_000);

    it(`(${via}) a deactivation stays in force: the change is refused and nothing is written`, async () => {
      const m = await member();
      const pause = pauseNextCheck();
      const changing = as(via, m, () => changeOwnPasswordAction({ current: PASSWORD, next: NEW_PASSWORD, confirm: NEW_PASSWORD }));
      await pause.reached;
      await setAccountActive(db, ownerId, m.id, false);
      pause.release();
      const answer = await changing;
      // The account cannot sign in now: its stored hash is checked directly.
      const [row] = await db.select({ hash: users.passwordHash, active: users.isActive }).from(users).where(eq(users.id, m.id));
      expect({ active: row!.active, old: await verifyPassword(PASSWORD, row!.hash!), chosen: await verifyPassword(NEW_PASSWORD, row!.hash!) }).toEqual({ active: false, old: true, chosen: false });
      expect(answer).toEqual({ ok: false, error: PASSWORD_CHANGED_ELSEWHERE });
    }, 60_000);

    it(`(${via}) a deactivation by SQL, which leaves the sessions and the hash (as the server check's SC11 does), stays in force: the change is refused and nothing is written`, async () => {
      const m = await member();
      const pause = pauseNextCheck();
      const changing = as(via, m, () => changeOwnPasswordAction({ current: PASSWORD, next: NEW_PASSWORD, confirm: NEW_PASSWORD }));
      await pause.reached;
      await db.execute(sql`UPDATE users SET is_active = false, updated_at = now() WHERE id = ${m.id}`);
      pause.release();
      const answer = await changing;
      const [row] = await db.select({ hash: users.passwordHash, active: users.isActive }).from(users).where(eq(users.id, m.id));
      expect({ active: row!.active, old: await verifyPassword(PASSWORD, row!.hash!), chosen: await verifyPassword(NEW_PASSWORD, row!.hash!) }).toEqual({ active: false, old: true, chosen: false });
      expect(answer).toEqual({ ok: false, error: PASSWORD_CHANGED_ELSEWHERE });
    }, 60_000);

    it(`(${via}) with nothing in between, the change is saved: the new password signs in, the caller's session stays and the others end`, async () => {
      const m = await member();
      expect(await as(via, m, () => changeOwnPasswordAction({ current: PASSWORD, next: NEW_PASSWORD, confirm: NEW_PASSWORD }))).toEqual({ ok: true, data: null });
      expect({ old: await signsIn(m.username, PASSWORD), chosen: await signsIn(m.username, NEW_PASSWORD) }).toEqual({ old: false, chosen: true });
      const caller = via === "web" ? m.web : m.desktop;
      const elsewhere = via === "web" ? m.desktop : m.web;
      expect({ caller: await sessionHeld(caller), elsewhere: await sessionHeld(elsewhere), other: await sessionHeld(m.other) }).toEqual({ caller: true, elsewhere: false, other: false });
    }, 60_000);
  }
});

describe("the first sign-in's permanent password, raced by an administrator's change during its check", () => {
  for (const via of ["web", "desktop"] as const) {
    it(`(${via}) a withdrawal of the temporary password stays in force: the permanent one is refused and does not sign in`, async () => {
      const m = await member(true);
      const pause = pauseNextCheck();
      const choosing = as(via, m, () => choosePermanent(NEW_PASSWORD));
      // The action has read the account's hash and is checking the chosen password is not the temporary one.
      await pause.reached;
      expect(await withdrawTemporaryPassword(db, ownerId, m.id)).toEqual({ changed: true });
      pause.release();
      const answer = await choosing;
      expect({ temporary: await signsIn(m.username, m.password), chosen: await signsIn(m.username, NEW_PASSWORD) }).toEqual({ temporary: false, chosen: false });
      const [row] = await db.select({ hash: users.passwordHash }).from(users).where(eq(users.id, m.id));
      expect(row!.hash, "the account keeps no password after the withdrawal").toBeNull();
      expect(answer).toBe(PASSWORD_CHANGED_ELSEWHERE);
    }, 60_000);

    it(`(${via}) a second Reset password stays in force: the permanent one is refused, the new temporary password signs in`, async () => {
      const m = await member(true);
      const pause = pauseNextCheck();
      const choosing = as(via, m, () => choosePermanent(NEW_PASSWORD));
      await pause.reached;
      const reset = await resetPasswordToTemporary(db, ownerId, m.id);
      pause.release();
      const answer = await choosing;
      expect({ reset: await signsIn(m.username, reset.password), chosen: await signsIn(m.username, NEW_PASSWORD) }).toEqual({ reset: true, chosen: false });
      expect(answer).toBe(PASSWORD_CHANGED_ELSEWHERE);
    }, 60_000);

    it(`(${via}) with nothing in between, the permanent password is saved: it signs in, the temporary one does not, the caller's session stays`, async () => {
      const m = await member(true);
      expect(await as(via, m, () => choosePermanent(NEW_PASSWORD))).toBe("saved");
      expect({ temporary: await signsIn(m.username, m.password), chosen: await signsIn(m.username, NEW_PASSWORD) }).toEqual({ temporary: false, chosen: true });
      const caller = via === "web" ? m.web : m.desktop;
      expect({ caller: await sessionHeld(caller), other: await sessionHeld(m.other) }).toEqual({ caller: true, other: false });
      const [row] = await db.select({ mustChange: users.mustChangePassword }).from(users).where(eq(users.id, m.id));
      expect(row!.mustChange).toBe(false);
    }, 60_000);
  }
});

describe("a member's own new password whose write comes between Reset password's UPDATE and its revocation", () => {
  for (const via of ["web", "desktop"] as const) {
    it(`(${via}) Settings' change is refused: the reset's temporary password signs in, the member's new one does not`, async () => {
      const m = await member();
      const pause = pauseNextCheck();
      const changing = as(via, m, () => changeOwnPasswordAction({ current: PASSWORD, next: NEW_PASSWORD, confirm: NEW_PASSWORD }));
      await pause.reached;
      const revocation = pauseNextRevocation();
      const resetting = resetPasswordToTemporary(db, ownerId, m.id);
      // The reset's UPDATE has committed; its revocation has not run, so the caller's session row is still there.
      await revocation.reached;
      pause.release();
      const answer = await changing;
      revocation.release();
      const reset = await resetting;
      expect({ temporary: await signsIn(m.username, reset.password), chosen: await signsIn(m.username, NEW_PASSWORD) }).toEqual({ temporary: true, chosen: false });
      expect(answer).toEqual({ ok: false, error: PASSWORD_CHANGED_ELSEWHERE });
    }, 60_000);

    it(`(${via}) the permanent password is refused: the second reset's temporary password signs in, the chosen one does not`, async () => {
      const m = await member(true);
      const pause = pauseNextCheck();
      const choosing = as(via, m, () => choosePermanent(NEW_PASSWORD));
      await pause.reached;
      const revocation = pauseNextRevocation();
      const resetting = resetPasswordToTemporary(db, ownerId, m.id);
      await revocation.reached;
      pause.release();
      const answer = await choosing;
      revocation.release();
      const reset = await resetting;
      expect({ reset: await signsIn(m.username, reset.password), chosen: await signsIn(m.username, NEW_PASSWORD) }).toEqual({ reset: true, chosen: false });
      expect(answer).toBe(PASSWORD_CHANGED_ELSEWHERE);
    }, 60_000);
  }
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("on PostgreSQL: an administrator's change that comes while the new password is written", () => {
  type Row = Record<string, unknown>;
  type Client = { unsafe: (text: string) => Promise<Row[]>; end: (o?: { timeout?: number }) => Promise<void> };
  let monitor: Client;

  beforeAll(async () => {
    const result = (await db.execute(sql`SELECT current_database() AS name`)) as unknown;
    const [{ name }] = ((result as { rows?: Row[] }).rows ?? (result as Row[])) as [{ name: string }];
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.pathname = `/${name}`;
    const { default: postgres } = await import("postgres");
    monitor = postgres(url.toString(), { max: 1, prepare: false, ssl: false, onnotice: () => {} }) as unknown as Client;
  });
  afterAll(async () => {
    await monitor?.end({ timeout: 5 });
  });

  /** Pauses the write just after it checked the caller's session, inside its transaction: the account's row is locked by then. */
  function pauseInsideTheWrite(): { reached: Promise<void>; release: () => void } {
    let reached!: () => void;
    const reachedP = new Promise<void>((r) => (reached = r));
    let release!: () => void;
    const releaseP = new Promise<void>((r) => (release = r));
    state.held = { reached, release: releaseP };
    return { reached: reachedP, release };
  }

  /** Until the action is paused inside its write; throws if it answered without getting there. */
  async function insideTheWrite(pause: { reached: Promise<void> }, action: Promise<unknown>): Promise<void> {
    const first = await Promise.race([pause.reached.then(() => "paused"), action.then(() => "answered", () => "answered")]);
    if (first !== "paused") throw new Error("the action answered without pausing inside its write");
  }

  /** True once `call` waits for a lock (seen on the monitor's own connection), false if it finished first. */
  async function waitsForALock(call: Promise<unknown>): Promise<boolean> {
    let finished = false;
    void call.then(
      () => (finished = true),
      () => (finished = true),
    );
    for (let i = 0; i < 400 && !finished; i++) {
      const [row] = await monitor.unsafe("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'");
      if (Number(row!.n) >= 1) return true;
      await new Promise((r) => setTimeout(r, 25));
    }
    if (!finished) throw new Error("the administrator's change neither finished nor waited for a lock");
    return false;
  }

  for (const via of ["web", "desktop"] as const) {
    it(`(${via}) a Reset password waits for Settings' change being written, then stays in force`, async () => {
      const m = await member();
      const pause = pauseInsideTheWrite();
      const changing = as(via, m, () => changeOwnPasswordAction({ current: PASSWORD, next: NEW_PASSWORD, confirm: NEW_PASSWORD }));
      await insideTheWrite(pause, changing);
      const resetting = resetPasswordToTemporary(db, ownerId, m.id);
      const waited = await waitsForALock(resetting);
      pause.release();
      const answer = await changing;
      const reset = await resetting;
      expect({ waited, temporary: await signsIn(m.username, reset.password), chosen: await signsIn(m.username, NEW_PASSWORD) }).toEqual({ waited: true, temporary: true, chosen: false });
      // The change was saved first; the reset then replaced it.
      expect(answer).toEqual({ ok: true, data: null });
    }, 60_000);

    it(`(${via}) a withdrawal waits for the permanent password being written, then finds no temporary password to withdraw`, async () => {
      const m = await member(true);
      const pause = pauseInsideTheWrite();
      const choosing = as(via, m, () => choosePermanent(NEW_PASSWORD));
      await insideTheWrite(pause, choosing);
      const withdrawing = withdrawTemporaryPassword(db, ownerId, m.id);
      const waited = await waitsForALock(withdrawing);
      pause.release();
      const answer = await choosing;
      expect({ waited, withdrawal: await withdrawing, temporary: await signsIn(m.username, m.password), chosen: await signsIn(m.username, NEW_PASSWORD) }).toEqual({ waited: true, withdrawal: { changed: false }, temporary: false, chosen: true });
      expect(answer).toBe("saved");
    }, 60_000);
  }
});
