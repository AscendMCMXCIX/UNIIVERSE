import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";

/*
  SP15, the password change's attempt limit (docs/2.0/PLAN.md §8, the row on changeOwnPasswordAction;
  PLAN-phase8 8f; server design §3.14). Checking the current password is a guess like a sign-in's, so
  the change claims an attempt on the sign-in's own two keys (the account with the address, and the
  address alone) before it checks: one budget per account and address, shared by the website and the
  desktop, and with sign-in. A refused attempt checks nothing and leaves nothing behind; a wrong one
  stays counted and waits 400 ms; a right one is withdrawn and clears the account's failures. The
  checks that come before the current password's count nothing, and an account with no password yet
  sets its first one as before. Synthetic accounts and addresses; nothing printed names anyone.
*/

const state = vi.hoisted(() => ({
  db: null as unknown,
  cookies: new Map<string, string>(),
  ip: "198.51.100.40",
  redirects: [] as string[],
  /** Every password checked: verifyPassword's calls, each running the real check. */
  passwordChecks: 0,
}));

vi.mock("@/server/bootstrap", () => ({ getAppDb: async () => state.db }));
vi.mock("@/server/auth/password", async (orig) => {
  const real = await orig<typeof import("@/server/auth/password")>();
  return {
    ...real,
    verifyPassword: async (...args: Parameters<typeof real.verifyPassword>) => {
      state.passwordChecks += 1;
      return real.verifyPassword(...args);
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
import { users } from "@/server/db/schema";
import { SESSION_COOKIE } from "@/server/auth/session";
import { createSession } from "@/server/auth/sessions";
import { resetThrottle } from "@/server/auth/throttle";
import { verifyPassword } from "@/server/auth/password";
import { runAsDesktopRequest } from "@/server/auth/desktop-request";
import { createUser } from "@/server/repositories/users";
import { changeOwnPasswordAction } from "@/server/actions/users";
import { loginAction } from "@/server/actions/auth";

/** Synthetic passwords, random per run and never printed. */
const PASSWORD = `Pw-${randomBytes(12).toString("base64url")}`;
const NEW_PASSWORD = `Pw-${randomBytes(12).toString("base64url")}`;
const WRONG = "Wrong-horse-1";
const INCORRECT = { ok: false, error: "Current password is incorrect." };
const THROTTLED = /^Too many failed attempts\. Try again in \d+ minutes?\.$/;

let handle: DbHandle;
let db: Db;
let made = 0;
let addresses = 0;

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => (r as { rows?: Row[] }).rows ?? (r as Row[]);
const failureRows = async () => Number(rowsOf(await db.execute(sql`SELECT count(*)::int AS n FROM auth_failures`))[0]!.n);

/** A member with the website's session in the cookie and a desktop session for the bearer, each test from an address of its own. */
async function member(password: string | null = PASSWORD) {
  made += 1;
  addresses += 1;
  state.ip = `198.51.100.${40 + addresses}`;
  const { id, username } = await createUser(db, { username: `limit-member-${made}`, password, role: "player", setupCompletedAt: new Date() });
  const web = await createSession(db, id);
  const desktop = await createSession(db, id, { client: "desktop" });
  state.cookies.clear();
  state.cookies.set(SESSION_COOKIE, web.token);
  return {
    id,
    username,
    /** The change through the website: its cookie decides who asks. */
    onWeb: (input: { current: string; next: string; confirm: string }) => changeOwnPasswordAction(input),
    /** The change through the desktop's action call: its bearer decides, and no cookie is read. */
    onDesktop: (input: { current: string; next: string; confirm: string }) => runAsDesktopRequest(desktop.token, () => changeOwnPasswordAction(input)),
  };
}

const change = (current: string, next = NEW_PASSWORD) => ({ current, next, confirm: next });

/** The website's sign-in, as its form sends it: the error it shows, or where it went. */
async function login(username: string, password: string): Promise<string> {
  const cookies = new Map(state.cookies);
  try {
    const result = await loginAction(undefined, (() => {
      const form = new FormData();
      form.set("username", username);
      form.set("password", password);
      return form;
    })());
    return result?.error ?? "no answer";
  } catch (err) {
    return String((err as Error).message);
  } finally {
    // The password change's own session stays the browser's.
    state.cookies = cookies;
  }
}

async function holdsPassword(id: string, password: string): Promise<boolean> {
  const [row] = await db.select({ hash: users.passwordHash }).from(users).where(eq(users.id, id));
  return !!row?.hash && (await verifyPassword(password, row.hash));
}

beforeAll(async () => {
  process.env.UNIIVERSE_REQUIRE_AUTH = "true";
  process.env.DATABASE_URL = process.env.DATABASE_URL || "postgres://test-only";
  process.env.UNIIVERSE_AUTH_SECRET = "test-secret-0123456789abcdef0123456789";
  handle = await testDb();
  db = handle.db;
  state.db = db;
}, 120_000);
afterAll(async () => {
  await handle?.close();
  delete process.env.UNIIVERSE_REQUIRE_AUTH;
});
beforeEach(async () => {
  await resetThrottle(db);
});

describe("SP15: the password change shares the sign-in's attempt budget", () => {
  it("on the website and the desktop alike: after eight wrong current passwords, the right one is refused unchecked, and so is the sign-in", async () => {
    const me = await member();
    const checks = state.passwordChecks;
    for (let i = 0; i < 4; i++) expect(await me.onWeb(change(WRONG))).toEqual(INCORRECT);
    for (let i = 0; i < 4; i++) expect(await me.onDesktop(change(WRONG))).toEqual(INCORRECT);
    // Eight failures, each on both keys, each one password checked.
    expect(await failureRows()).toBe(16);
    expect(state.passwordChecks - checks, "passwords checked by the eight wrong ones").toBe(8);
    for (const [where, attempt] of [["website", me.onWeb], ["desktop", me.onDesktop]] as const) {
      const before = state.passwordChecks;
      const refused = await attempt(change(PASSWORD));
      expect(refused.ok, where).toBe(false);
      expect(!refused.ok && refused.error, where).toMatch(THROTTLED);
      // Unchecked: the right current password was not checked.
      expect(state.passwordChecks - before, `${where}: passwords checked`).toBe(0);
    }
    const beforeLogin = state.passwordChecks;
    expect(await login(me.username, PASSWORD)).toMatch(THROTTLED);
    expect(state.passwordChecks - beforeLogin, "the sign-in's passwords checked").toBe(0);
    // A refused attempt leaves nothing behind, and the password was not changed.
    expect(await failureRows()).toBe(16);
    expect(await holdsPassword(me.id, PASSWORD)).toBe(true);
    // The budget is per address: from another, the right password changes it.
    state.ip = "198.51.100.200";
    expect(await me.onDesktop(change(PASSWORD))).toEqual({ ok: true, data: null });
    expect(await holdsPassword(me.id, NEW_PASSWORD)).toBe(true);
  });

  it("the sign-in's failures count against the password change, the address's alone included", async () => {
    const me = await member();
    for (let i = 0; i < 8; i++) expect(await login("limit-nobody", WRONG)).toMatch(/^Username or password not recognised/);
    // Eight failures of another username from this address: the address's own key refuses the change, unchecked.
    const before = state.passwordChecks;
    const refused = await me.onWeb(change(PASSWORD));
    expect(!refused.ok && refused.error).toMatch(THROTTLED);
    expect(state.passwordChecks - before, "passwords checked").toBe(0);
    expect(await holdsPassword(me.id, PASSWORD)).toBe(true);
  });

  it("a wrong current password stays counted and waits 400 ms; a right one withdraws its claim and clears the account's failures", async () => {
    const me = await member();
    const started = Date.now();
    expect(await me.onDesktop(change(WRONG))).toEqual(INCORRECT);
    expect(Date.now() - started).toBeGreaterThanOrEqual(395);
    // One row for the account with the address, one for the address alone.
    expect(await failureRows()).toBe(2);
    expect(await me.onWeb(change(PASSWORD))).toEqual({ ok: true, data: null });
    // As after a right sign-in: the account's failures go, the address's own row stays.
    expect(await failureRows()).toBe(1);
    expect(await holdsPassword(me.id, NEW_PASSWORD)).toBe(true);
  });

  it("the checks before the current password's count nothing, and an account with no password yet sets its first one as before", async () => {
    const me = await member();
    expect(await me.onWeb({ current: WRONG, next: NEW_PASSWORD, confirm: `${NEW_PASSWORD}!` })).toEqual({ ok: false, error: "The two new passwords do not match." });
    expect((await me.onDesktop({ current: WRONG, next: "short", confirm: "short" })).ok).toBe(false);
    expect(await failureRows()).toBe(0);
    const passwordless = await member(null);
    expect(await passwordless.onDesktop(change(""))).toEqual({ ok: true, data: null });
    expect(await failureRows()).toBe(0);
    expect(await holdsPassword(passwordless.id, NEW_PASSWORD)).toBe(true);
  });
});
