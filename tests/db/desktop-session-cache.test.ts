import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";

/*
  A desktop request's session resolves only in its own request's scope (docs/2.0/PLAN.md, phase 8,
  SP12; the server design §3.4; PLAN.md §8's row on unstable_cache and React's cache()). React's
  cache() memoises a function per render, keyed by its arguments, and getAuthState's one argument is
  the database: so a desktop request's session memoised there could be another request's answer, and
  a browser's cookie session could be a desktop request's. Here cache() is replaced by one that
  memoises for each test, which is more than React ever keeps, and headers() by one that throws when
  the test says so, as Next's does inside unstable_cache and "use cache". With them:
    - a browser's session, cached first, is never a desktop request's, and a desktop request's never
      reaches the browser's cached state;
    - each desktop request looks its session up again: an ended one is over for the next request,
      whatever was memoised;
    - where headers() throws (a cached callback), a desktop request resolves no session at all:
      getAuthState, getSession and currentSessionToken throw, so nothing cached holds a member's
      session or token;
    - the website's state still goes through cache(), memoised per render as before.
  Next.js cookies are a small fake, as in desktop-session.test.ts. Synthetic accounts.
*/

const state = vi.hoisted(() => ({
  db: null as unknown,
  cookies: new Map<string, string>(),
  /** As Next's headers() inside unstable_cache or "use cache". */
  headersThrow: false,
  /** Each cache()'s memo, cleared before each test (one render each, as far as React would know). */
  memos: [] as Map<unknown, unknown>[],
}));

vi.mock("react", async (original) => {
  const real = await original<typeof import("react")>();
  return {
    ...real,
    // Memoises by the first argument (getAuthState's database), for as long as the test runs.
    cache: <A extends unknown[], R>(fn: (...args: A) => R) => {
      const memo = new Map<unknown, R>();
      state.memos.push(memo as Map<unknown, unknown>);
      return (...args: A): R => {
        if (!memo.has(args[0])) memo.set(args[0], fn(...args));
        return memo.get(args[0])!;
      };
    },
  };
});
vi.mock("@/server/bootstrap", () => ({ getAppDb: async () => state.db }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (state.cookies.has(name) ? { name, value: state.cookies.get(name)! } : undefined),
    getAll: () => [...state.cookies].map(([name, value]) => ({ name, value })),
    has: (name: string) => state.cookies.has(name),
    set: (name: string, value: string) => void state.cookies.set(name, value),
    delete: (name: string) => void state.cookies.delete(name),
  }),
  headers: async () => {
    if (state.headersThrow) throw new Error("headers() was called inside a cached function");
    return new Headers({ "user-agent": "vitest" });
  },
}));

import { createUser } from "@/server/repositories/users";
import { createSession, endDesktopSession } from "@/server/auth/sessions";
import { runAsDesktopRequest } from "@/server/auth/desktop-request";
import { SESSION_COOKIE, currentSessionToken, getAuthState, getSession } from "@/server/auth/session";

let handle: DbHandle;
const ids: Record<string, string> = {};
const PASSWORD = "Correct-horse-9";
const env: Record<string, string | undefined> = {};

const desktopSession = (userId: string) => createSession(handle.db, userId, { client: "desktop" });
const asDesktop = <T>(token: string | null, work: () => Promise<T>) => runAsDesktopRequest(token, work);
const who = async () => (await getAuthState(handle.db)).session?.username ?? null;

beforeAll(async () => {
  for (const key of ["UNIIVERSE_REQUIRE_AUTH", "DATABASE_URL", "UNIIVERSE_AUTH_SECRET"]) env[key] = process.env[key];
  // As deployed: accounts required and set up, so no browser falls back on the local owner.
  process.env.UNIIVERSE_REQUIRE_AUTH = "true";
  process.env.DATABASE_URL = process.env.DATABASE_URL || "postgres://test-only";
  process.env.UNIIVERSE_AUTH_SECRET = "test-secret-0123456789abcdef0123456789";
  handle = await testDb();
  state.db = handle.db;
  for (const name of ["alpha", "bravo", "charlie"]) ids[name] = (await createUser(handle.db, { username: name, password: PASSWORD, role: "player", setupCompletedAt: new Date() })).id;
}, 120_000);
afterAll(async () => {
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await handle?.close();
});
beforeEach(() => {
  state.cookies.clear();
  state.headersThrow = false;
  for (const memo of state.memos) memo.clear();
});

describe("a desktop request's session and React's cache()", () => {
  it("is never the browser's session cached in the same render, and never reaches the browser's cached state", async () => {
    const browser = await createSession(handle.db, ids.alpha!);
    const desktop = await desktopSession(ids.bravo!);
    state.cookies.set(SESSION_COOKIE, browser.token);
    expect(await who()).toBe("alpha");
    // The browser's state is memoised: another cookie in the same render changes nothing (the memo is real).
    state.cookies.set(SESSION_COOKIE, (await createSession(handle.db, ids.charlie!)).token);
    expect(await who()).toBe("alpha");
    // A desktop request in that render: its own token's session, or none, never the cached cookie's.
    expect(await asDesktop(desktop.token, who)).toBe("bravo");
    expect(await asDesktop(null, who)).toBeNull();
    expect(await asDesktop(browser.token, who)).toBeNull();
    // And the browser's cached state is still its own.
    expect(await who()).toBe("alpha");
  });

  it("first in a render, leaves nothing for the browser's state to take", async () => {
    const desktop = await desktopSession(ids.bravo!);
    expect(await asDesktop(desktop.token, who)).toBe("bravo");
    // No cookie: signed out, not the desktop request's member.
    expect(await who()).toBeNull();
    for (const memo of state.memos) memo.clear();
    state.cookies.set(SESSION_COOKIE, (await createSession(handle.db, ids.alpha!)).token);
    expect(await asDesktop(desktop.token, who)).toBe("bravo");
    expect(await who()).toBe("alpha");
  });

  it("is looked up again by each request: a session ended between two requests is over for the second, whatever was memoised", async () => {
    const desktop = await desktopSession(ids.charlie!);
    expect(await asDesktop(desktop.token, who)).toBe("charlie");
    expect(await endDesktopSession(handle.db, desktop.token)).toBe(1);
    expect(await asDesktop(desktop.token, who)).toBeNull();
    // Two desktop requests at once, of two members: each its own.
    const [a, b] = [await desktopSession(ids.alpha!), await desktopSession(ids.bravo!)];
    expect(await Promise.all([asDesktop(a.token, who), asDesktop(b.token, who), asDesktop(a.token, who)])).toEqual(["alpha", "bravo", "alpha"]);
  });
});

describe("a desktop request inside a cached callback (headers() throws there)", () => {
  it("resolves no session and gives no token: getAuthState, getSession and currentSessionToken throw", async () => {
    const desktop = await desktopSession(ids.bravo!);
    state.headersThrow = true;
    await expect(asDesktop(desktop.token, () => getAuthState(handle.db))).rejects.toThrow("headers() was called inside a cached function");
    await expect(asDesktop(desktop.token, getSession)).rejects.toThrow("headers() was called inside a cached function");
    await expect(asDesktop(desktop.token, currentSessionToken)).rejects.toThrow("headers() was called inside a cached function");
    // Outside a cached callback, the same request is answered.
    state.headersThrow = false;
    expect(await asDesktop(desktop.token, who)).toBe("bravo");
    expect(await asDesktop(desktop.token, currentSessionToken)).toBe(desktop.token);
  });

  it("is refused before its session is looked up, so a throw leaves nothing kept on the request", async () => {
    const desktop = await desktopSession(ids.alpha!);
    const seen = await asDesktop(desktop.token, async () => {
      state.headersThrow = true;
      const thrown = await getAuthState(handle.db).then(
        () => "resolved",
        () => "threw",
      );
      state.headersThrow = false;
      // The session was not looked up while headers() threw, so it is looked up now, in request scope.
      await endDesktopSession(handle.db, desktop.token);
      return [thrown, await who()];
    });
    expect(seen).toEqual(["threw", null]);
  });
});
