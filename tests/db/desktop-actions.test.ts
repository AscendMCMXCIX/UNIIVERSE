import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";

/*
  The desktop's action call on the server (src/server/desktop/action-call.ts, behind
  POST /api/desktop/actions/run; docs/2.0/decisions/0012-desktop-action-call.md), with real actions
  on a real database: who may call (the bearer session only, never a cookie), what may be called
  (the allowlist only), the arguments and results through the wire, and every answer: a result, a
  redirect, not found, a failure with its digest, and the refusals. Next.js cookies and the cache
  are replaced by small fakes, as in desktop-session.test.ts.

  The certification account's session (PLAN-phase8 8z) is refused every action on the allowlist with
  403 certification, after the allowlist's lookup and before the arguments are decoded or the
  action's module loads: every export of every action module is counted here, and none is called;
  no table changes (each table's checksum, on both engines).
*/

const state = vi.hoisted(() => ({
  db: null as unknown,
  dbFails: false,
  cookies: new Map<string, string>(),
  /** Cookie jars opened inside a desktop request: none may be (afterEach). */
  desktopCookieReads: 0,
  revalidated: [] as string[],
  bookmark: null as null | "throw" | "throw-unreadable" | "not-found" | "redirect" | "revalidate-then-throw" | "unencodable" | "query-fails",
}));

/** Every call of an action module's export, by name: the certification account's calls must make none. */
const counted = vi.hoisted(() => {
  const calls: string[] = [];
  /** The module's exports, each function counted when called, then run as it is. */
  function wrap<T extends object>(module: T): T {
    return Object.fromEntries(
      Object.entries(module).map(([name, value]) => [
        name,
        typeof value === "function"
          ? (...args: unknown[]) => {
              calls.push(name);
              return (value as (...a: unknown[]) => unknown)(...args);
            }
          : value,
      ]),
    ) as T;
  }
  return { calls, wrap };
});
vi.mock("@/server/actions/account", async (original) => counted.wrap(await original<object>()));
vi.mock("@/server/actions/accounts", async (original) => counted.wrap(await original<object>()));
vi.mock("@/server/actions/audit", async (original) => counted.wrap(await original<object>()));
vi.mock("@/server/actions/auth", async (original) => counted.wrap(await original<object>()));
vi.mock("@/server/actions/branding", async (original) => counted.wrap(await original<object>()));
vi.mock("@/server/actions/champion-preview", async (original) => counted.wrap(await original<object>()));
vi.mock("@/server/actions/match-history", async (original) => counted.wrap(await original<object>()));
vi.mock("@/server/actions/member-admin", async (original) => counted.wrap(await original<object>()));
vi.mock("@/server/actions/player-peek", async (original) => counted.wrap(await original<object>()));
vi.mock("@/server/actions/players", async (original) => counted.wrap(await original<object>()));
vi.mock("@/server/actions/privacy", async (original) => counted.wrap(await original<object>()));
vi.mock("@/server/actions/resources", async (original) => counted.wrap(await original<object>()));
vi.mock("@/server/actions/settings", async (original) => counted.wrap(await original<object>()));
vi.mock("@/server/actions/users", async (original) => counted.wrap(await original<object>()));

vi.mock("@/server/bootstrap", () => ({
  getAppDb: async () => {
    if (state.dbFails) throw new Error("The database is not answering");
    return state.db;
  },
}));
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
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => void state.revalidated.push(path), revalidateTag: () => undefined }));
// One real action that can be told to throw (after a revalidation or not, or a value no text can be made of), to call
// notFound(), to redirect to an address with a ";" in it, or to return what the wire cannot carry.
vi.mock("@/server/actions/matches", async (original) => {
  const real = await original<typeof import("@/server/actions/matches")>();
  const { notFound, redirect } = await import("next/navigation");
  return counted.wrap({
    ...real,
    setTeamBookmarkAction: async (...args: Parameters<typeof real.setTeamBookmarkAction>) => {
      if (state.bookmark === "throw") throw new Error(`Database said no about ${String(args[0])}`);
      // A value no text can be made of: an object with no prototype, or a revoked proxy (args[0] says which).
      if (state.bookmark === "throw-unreadable") {
        if (args[0] !== "revoked") throw Object.create(null);
        const { proxy, revoke } = Proxy.revocable({}, {});
        revoke();
        throw proxy;
      }
      if (state.bookmark === "not-found") notFound();
      if (state.bookmark === "redirect") redirect("/matches?a=1;b=2");
      if (state.bookmark === "revalidate-then-throw") {
        (await import("@/server/revalidate")).revalidatePath("/matches");
        throw new Error("Failed after revalidating");
      }
      if (state.bookmark === "unencodable") return new Map([["kept", true]]) as never;
      // A real query that fails (42P01), given the action's argument: drizzle's error quotes the statement and the value.
      if (state.bookmark === "query-fails") {
        const { sql: q } = await import("drizzle-orm");
        await (state.db as import("@/server/db/types").Db).execute(q`SELECT * FROM no_such_table_here WHERE match_id = ${String(args[0])}`);
      }
      return real.setTeamBookmarkAction(...args);
    },
  });
});

import { format } from "node:util";
import { eq, sql } from "drizzle-orm";
import { players, teams, users } from "@/server/db/schema";
import { POST } from "@/app/api/desktop/actions/run/route";
import { ACTION_ARGS_LIMIT, ACTION_BODY_LIMIT, errorDigest } from "@/server/desktop/action-call";
import { decodeWire, encodeWire } from "@/lib/action-wire";
import { SESSION_COOKIE, clearSessionCookie, signIn, signOut } from "@/server/auth/session";
import { runAsDesktopRequest } from "@/server/auth/desktop-request";
import { createSession, endDesktopSession, findSession, revokeSession } from "@/server/auth/sessions";
import { setAccountActive } from "@/server/auth/account-admin";
import { createUser, getUser } from "@/server/repositories/users";
import { installCapture } from "@/server/sync/capture";
import { decodeCursor } from "@/sync/protocol";
import { AUDIT_BATCH_TEST_COOKIE } from "@/server/demo/test-hooks";
import { DESKTOP_ACTIONS } from "@/lib/desktop-actions";
import { createCertificationAccount, openCertificationWindow } from "@/server/auth/certification-account";

let handle: DbHandle;
const ids: Record<string, string> = {};
const PASSWORD = "Correct-horse-9";
const ENDPOINT = "http://localhost/api/desktop/actions/run";

function request(token: string | null, body: BodyInit | null, headers: Record<string, string> = {}): Request {
  const h = new Headers({ "content-type": "application/json", ...headers });
  if (token) h.set("authorization", `Bearer ${token}`);
  return new Request(ENDPOINT, { method: "POST", headers: h, body, ...(body instanceof ReadableStream ? { duplex: "half" } : {}) } as RequestInit);
}

async function answer(response: Response): Promise<{ status: number; body: Record<string, unknown> }> {
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

/** A desktop session, as the desktop's sign-in opens one: its token is the one the device sends as its bearer. */
const desktopSession = (userId: string) => createSession(handle.db, userId, { client: "desktop" });

/** Calls an action as the desktop does: its exported name and its arguments through the wire. */
const run = async (token: string | null, action: string, args: unknown[]) => answer(await POST(request(token, JSON.stringify({ action, args: encodeWire(args) }))));

beforeAll(async () => {
  handle = await testDb();
  state.db = handle.db;
  await installCapture(handle.db);
  for (const name of ["olive", "pat", "temp"]) ids[name] = (await createUser(handle.db, { username: name, password: PASSWORD, role: name === "olive" ? "owner" : "player", setupCompletedAt: new Date() })).id;
  await handle.db.update(users).set({ mustChangePassword: true }).where(eq(users.id, ids.temp!));
});
afterAll(async () => {
  await handle.close();
});
beforeEach(() => {
  state.cookies.clear();
  state.revalidated.length = 0;
  state.bookmark = null;
  state.dbFails = false;
  state.desktopCookieReads = 0;
});
afterEach(() => {
  // Nothing the call runs reads a cookie: no cookie decides who is asking, or anything else.
  expect(state.desktopCookieReads, "cookie jars opened inside a desktop request").toBe(0);
});

describe("the desktop's action call", () => {
  it("runs a listed action with the bearer token's session, and carries its result", async () => {
    const { token } = await desktopSession(ids.pat!);
    const { status, body } = await run(token, "changeDisplayNameAction", ["Pat on the desktop"]);
    expect(status).toBe(200);
    expect(decodeWire(body.result)).toEqual({ ok: true, data: { displayName: "Pat on the desktop" } });
    expect((await getUser(handle.db, ids.pat!))!.displayName).toBe("Pat on the desktop");
    // It revalidated, so the device refreshes its page; the web's pages were revalidated too.
    expect(body.refresh).toBe(true);
    expect(state.revalidated.length).toBeGreaterThan(0);
  });

  it("answers a write with the cursor that holds it, and a read with none", async () => {
    // A member with a player profile: capture logs only the accounts a device may hold, those linked to a player (src/server/sync/capture.ts).
    const [team] = await handle.db.insert(teams).values({ name: "Cursor test" }).returning({ id: teams.id });
    const [player] = await handle.db.insert(players).values({ teamId: team!.id, displayName: "Lee" }).returning({ id: players.id });
    const lee = await createUser(handle.db, { username: "lee", password: PASSWORD, role: "player", playerId: player!.id, setupCompletedAt: new Date() });
    const desktop = await desktopSession(lee.id);
    // The write's own entries: those after the account's creation and its session.
    const last = (await handle.db.execute(sql`SELECT coalesce(max(id), 0)::text AS before FROM sync_log`)) as unknown as { rows?: { before: string }[] } | { before: string }[];
    const before = (Array.isArray(last) ? last : (last.rows ?? []))[0]!.before;
    const { body } = await run(desktop.token, "changeDisplayNameAction", ["Lee, logged"]);
    const cursor = decodeCursor(body.cursor as string);
    expect(cursor).not.toBeNull();
    // Every change-log entry of the write is below the cursor: a device that pulls past it holds the write.
    const rows = (await handle.db.execute(sql`SELECT xid::text AS xid FROM sync_log WHERE tbl = 'users' AND k = ${JSON.stringify([lee.id])}::jsonb AND id > ${before}::bigint`)) as unknown as { rows?: { xid: string }[] } | { xid: string }[];
    const entries = Array.isArray(rows) ? rows : (rows.rows ?? []);
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) expect(BigInt(e.xid) < BigInt(cursor!.xid)).toBe(true);
    const { token } = await desktopSession(ids.pat!);
    const read = await run(token, "ownSocialLinksAction", []);
    expect(read.status).toBe(200);
    expect(read.body.cursor).toBeUndefined();
    expect(read.body.refresh).toBe(false);
  });

  it("carries undefined, dates and objects of the action's own both ways", async () => {
    // An entry in pat's activity first (a change of their own name is audited).
    const pat = await desktopSession(ids.pat!);
    expect((await run(pat.token, "changeDisplayNameAction", ["Pat, audited"])).status).toBe(200);
    const { token } = await desktopSession(ids.olive!);
    // personActivityAction's entries hold dates; its argument holds an undefined field.
    const { status, body } = await run(token, "personActivityAction", [{ userId: ids.pat, playerId: undefined }]);
    expect(status).toBe(200);
    const result = decodeWire(body.result) as { ok: boolean; data: { entries: Array<{ at: unknown }> } };
    expect(result.ok).toBe(true);
    expect(result.data.entries.length).toBeGreaterThan(0);
    for (const entry of result.data.entries) expect(entry.at).toBeInstanceOf(Date);
  });

  it("sends a redirect for the device to follow, pushed as the web pushes an action's", async () => {
    const { token } = await desktopSession(ids.temp!);
    const other = await desktopSession(ids.temp!);
    const { status, body } = await run(token, "setPermanentPasswordAction", [{ next: "A-new-password-7", confirm: "A-new-password-7" }]);
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true, redirect: { url: "/", type: "push" } });
    // The session that asked stays signed in; the account's other sessions end.
    expect(await findSession(handle.db, token)).not.toBeNull();
    expect(await findSession(handle.db, other.token)).toBeNull();
    state.bookmark = "redirect";
    expect((await run(token, "setTeamBookmarkAction", ["EUW1_1", true, {}])).body).toMatchObject({ ok: true, redirect: { url: "/matches?a=1;b=2", type: "push" } });
  });

  it("sends notFound() as not found", async () => {
    const { token } = await desktopSession(ids.pat!);
    state.bookmark = "not-found";
    expect(await run(token, "setTeamBookmarkAction", ["EUW1_1", true, {}])).toMatchObject({ status: 200, body: { ok: true, notFound: true } });
  });

  it("answers a failure as Next does in production: a digest, never the message, which is logged with it", async () => {
    const { token } = await desktopSession(ids.pat!);
    state.bookmark = "throw";
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { status, body } = await run(token, "setTeamBookmarkAction", ["EUW1_secret_argument", true, {}]);
      expect(status).toBe(500);
      // With what the action had done before it threw: it revalidated nothing; its writes, if any, are below the cursor.
      expect(body).toEqual({ ok: false, error: "failed", digest: expect.stringMatching(/^\d+$/), refresh: false, cursor: expect.any(String) });
      expect(JSON.stringify(body)).not.toContain("Database said no");
      expect(logged).toHaveBeenCalledTimes(1);
      // Everything logged, every argument of the call (ADR 0025): the stage, the digest and the code, nothing of the error.
      const line = format(...logged.mock.calls[0]!);
      expect(line).toBe(`[desktop action] setTeamBookmarkAction failed (digest ${body.digest}): Error`);
      expect(line).not.toContain("EUW1_secret_argument");
      expect(line).not.toContain("Database said no");
    } finally {
      logged.mockRestore();
    }
    expect(errorDigest(new Error("x"))).toMatch(/^\d+$/);
  });

  it("logs a database error the action threw by its code alone, never its statement or the values it was given", async () => {
    const { token } = await desktopSession(ids.pat!);
    state.bookmark = "query-fails";
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { status, body } = await run(token, "setTeamBookmarkAction", ["EUW1_secret_argument", true, {}]);
      expect({ status, error: body.error }).toEqual({ status: 500, error: "failed" });
      expect(logged).toHaveBeenCalledTimes(1);
      const line = format(...logged.mock.calls[0]!);
      expect(line).toBe(`[desktop action] setTeamBookmarkAction failed (digest ${body.digest}): 42P01`);
      for (const value of ["EUW1_secret_argument", "Failed query", "params", "no_such_table_here", "SELECT"]) expect(line, value).not.toContain(value);
      expect(JSON.stringify(body)).not.toContain("EUW1_secret_argument");
    } finally {
      logged.mockRestore();
    }
  });

  it("accepts the desktop bearer token alone: no token, a browser session's, an ended one or a deactivated account's is signed out, and a cookie is never read", async () => {
    const browser = await createSession(handle.db, ids.olive!);
    state.cookies.set(SESSION_COOKIE, browser.token);
    const asked = { action: "ownSocialLinksAction", args: [] };
    const signedOut = { status: 401, body: { ok: false, error: "signed-out" } };
    expect(await answer(await POST(request(null, JSON.stringify(asked))))).toEqual(signedOut);
    expect(await answer(await POST(request(null, JSON.stringify(asked), { cookie: `${SESSION_COOKIE}=${browser.token}` })))).toEqual(signedOut);
    expect(await answer(await POST(request(null, JSON.stringify(asked), { authorization: `Basic ${btoa("olive:x")}` })))).toEqual(signedOut);
    expect(await run("s1.not-a-session-token-0123456789abcdefghijklmnop", "ownSocialLinksAction", [])).toEqual(signedOut);
    // A live browser session's token is no desktop session (docs/2.0/PLAN.md §8, the bearer row).
    expect(await run(browser.token, "ownSocialLinksAction", [])).toEqual(signedOut);
    const revoked = await desktopSession(ids.pat!);
    // The website's sign-out cannot end it; the desktop's own does, and leaves nothing to tell.
    await revokeSession(handle.db, revoked.token);
    expect((await run(revoked.token, "ownSocialLinksAction", [])).status).toBe(200);
    await endDesktopSession(handle.db, revoked.token);
    expect(await run(revoked.token, "ownSocialLinksAction", [])).toEqual(signedOut);
    // Deactivated in SQL: no note, so today's answer.
    const gone = await createUser(handle.db, { username: "gone", password: PASSWORD, role: "player", setupCompletedAt: new Date() });
    const goneSession = await desktopSession(gone.id);
    await handle.db.update(users).set({ isActive: false }).where(eq(users.id, gone.id));
    expect(await run(goneSession.token, "ownSocialLinksAction", [])).toEqual(signedOut);
  });

  it("tells a token whose account was deactivated through the app that the account ended, and only while it stays so", async () => {
    const ended = await createUser(handle.db, { username: "ended", password: PASSWORD, role: "player", setupCompletedAt: new Date() });
    const { token } = await desktopSession(ended.id);
    expect((await run(token, "ownSocialLinksAction", [])).status).toBe(200);
    await setAccountActive(handle.db, ids.olive!, ended.id, false);
    expect(await run(token, "ownSocialLinksAction", [])).toEqual({ status: 401, body: { ok: false, error: "account-ended" } });
    // A plain reactivation withdraws the answer: the token's session is still over.
    await setAccountActive(handle.db, ids.olive!, ended.id, true);
    expect(await run(token, "ownSocialLinksAction", [])).toEqual({ status: 401, body: { ok: false, error: "signed-out" } });
  });

  it("refuses a browser with 403, whatever it carries, before anything else", async () => {
    const { token } = await desktopSession(ids.pat!);
    const asked = JSON.stringify({ action: "changeDisplayNameAction", args: encodeWire(["Never from a browser"]) });
    const browsers: Record<string, string>[] = [{ origin: "https://evil.example" }, { origin: "null" }, { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-origin" }];
    for (const headers of browsers) {
      for (const bearer of [token, null]) {
        const res = await POST(request(bearer, asked, headers));
        expect(res.headers.get("cache-control"), JSON.stringify(headers)).toBe("no-store");
        expect(await answer(res), JSON.stringify(headers)).toEqual({ status: 403, body: { ok: false, error: "browser" } });
      }
    }
    // Node's fetch sends Sec-Fetch-Mode, which says nothing about a browser.
    expect((await answer(await POST(request(token, JSON.stringify({ action: "ownSocialLinksAction", args: [] }), { "sec-fetch-mode": "cors" })))).status).toBe(200);
    expect((await getUser(handle.db, ids.pat!))!.displayName).not.toBe("Never from a browser");
  });

  it("runs nothing outside the allowlist", async () => {
    const { token } = await desktopSession(ids.olive!);
    for (const action of ["setAdministratorAction", "loginAction", "logoutAction", "constructor", "toString", "__proto__", "hasOwnProperty", "nope"]) {
      expect(await run(token, action, []), action).toEqual({ status: 404, body: { ok: false, error: "unknown-action" } });
    }
  });

  it("refuses a request that is not a call, as bad", async () => {
    const { token } = await desktopSession(ids.pat!);
    const bad = async (body: BodyInit) => (await answer(await POST(request(token, body)))).status;
    for (const body of ["", "not json", "[]", "null", '"text"', JSON.stringify({ action: "ownSocialLinksAction" }), JSON.stringify({ action: "ownSocialLinksAction", args: {} }), JSON.stringify({ args: [] }), JSON.stringify({ action: 7, args: [] }), JSON.stringify({ action: "x".repeat(101), args: [] })]) {
      expect(await bad(body), body).toBe(400);
    }
    // Arguments that are not the wire's (an unknown tag, a "__proto__" key) are refused before the action runs.
    expect(await bad(JSON.stringify({ action: "changeDisplayNameAction", args: [{ $: "x" }] }))).toBe(400);
    expect(await bad('{"action": "changeDisplayNameAction", "args": [{"__proto__": {"polluted": true}}]}')).toBe(400);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    // Not UTF-8.
    expect(await bad(new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]))).toBe(400);
  });

  it("refuses a body over the web's own limit for an action, declared or not", async () => {
    const { token } = await desktopSession(ids.pat!);
    const big = JSON.stringify({ action: "changeDisplayNameAction", args: ["x".repeat(ACTION_BODY_LIMIT)] });
    expect(await answer(await POST(request(token, big)))).toEqual({ status: 413, body: { ok: false, error: "too-large" } });
    // Sent in pieces without a length: counted while it is read, and the reading stops past the limit.
    let sent = 0;
    const piece = new Uint8Array(256 * 1024).fill(0x20);
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += piece.byteLength;
        if (sent > ACTION_BODY_LIMIT * 4) controller.close();
        else controller.enqueue(piece);
      },
    });
    expect((await answer(await POST(request(token, stream)))).status).toBe(413);
    expect(sent).toBeLessThan(ACTION_BODY_LIMIT * 2);
    // At the limit, a call is read.
    const fits = JSON.stringify({ action: "changeDisplayNameAction", args: ["Pat"] }).padEnd(ACTION_BODY_LIMIT, " ");
    expect((await answer(await POST(request(token, fits)))).status).toBe(200);
  });

  it("says the server is unavailable, and keeps the token, while the deployment is missing its production setup", async () => {
    const { token } = await desktopSession(ids.pat!);
    const saved = { require: process.env.UNIIVERSE_REQUIRE_AUTH, url: process.env.DATABASE_URL, secret: process.env.UNIIVERSE_AUTH_SECRET, password: process.env.UNIIVERSE_ACCESS_PASSWORD };
    process.env.UNIIVERSE_REQUIRE_AUTH = "true";
    delete process.env.DATABASE_URL;
    delete process.env.UNIIVERSE_AUTH_SECRET;
    delete process.env.UNIIVERSE_ACCESS_PASSWORD;
    try {
      expect(await run(token, "ownSocialLinksAction", [])).toEqual({ status: 503, body: { ok: false, error: "unavailable" } });
    } finally {
      for (const [key, value] of [["UNIIVERSE_REQUIRE_AUTH", saved.require], ["DATABASE_URL", saved.url], ["UNIIVERSE_AUTH_SECRET", saved.secret], ["UNIIVERSE_ACCESS_PASSWORD", saved.password]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
    expect(await findSession(handle.db, token)).not.toBeNull();
  });

  it("leaves the decision to the action's own guard: a Standard Player's call to an owner's action is refused by it", async () => {
    const { token } = await desktopSession(ids.pat!);
    // An owner's browser session in the same jar changes nothing: the bearer alone is who asks.
    state.cookies.set(SESSION_COOKIE, (await createSession(handle.db, ids.olive!)).token);
    const { status, body } = await run(token, "resetPasswordAction", [ids.olive]);
    expect(status).toBe(200);
    expect(decodeWire(body.result)).toMatchObject({ ok: false });
    expect(body.refresh).toBe(false);
  });

  it("never starts a browser session for the device, whatever an action asks", async () => {
    // The three actions that sign in are outside the allowlist; this holds for anything else that would.
    const { token } = await desktopSession(ids.pat!);
    const rows = async () => {
      const result = (await handle.db.execute(sql`SELECT count(*)::int AS n FROM sessions WHERE user_id = ${ids.pat}`)) as unknown as { rows?: { n: number }[] } | { n: number }[];
      return Number((Array.isArray(result) ? result : (result.rows ?? []))[0]?.n);
    };
    const before = await rows();
    await expect(runAsDesktopRequest(token, () => signIn(handle.db, { id: ids.pat! }))).rejects.toThrow("A desktop request cannot start a browser session.");
    expect(await rows()).toBe(before);
    expect(state.cookies.has(SESSION_COOKIE)).toBe(false);
    // Nor ends one: that would read the request's cookies and answer the device with cookies of its own.
    state.cookies.set(SESSION_COOKIE, (await createSession(handle.db, ids.pat!)).token);
    await expect(runAsDesktopRequest(token, () => signOut(handle.db))).rejects.toThrow("A desktop request cannot end a browser session.");
    await expect(runAsDesktopRequest(token, () => clearSessionCookie())).rejects.toThrow("A desktop request has no browser session cookie to clear.");
    expect(await rows()).toBe(before + 1);
    expect(state.cookies.has(SESSION_COOKIE)).toBe(true);
    expect(await findSession(handle.db, token)).not.toBeNull();
  });

  it("reads no cookie for an action that reads one on the web: the audit's older entries come in the web's own batch", async () => {
    const { token } = await desktopSession(ids.olive!);
    state.cookies.set(AUDIT_BATCH_TEST_COOKIE, "1");
    const { status, body } = await run(token, "loadOlderAuditAction", [{}, { at: new Date().toISOString(), id: 2 ** 31 - 1 }]);
    expect(status).toBe(200);
    expect(decodeWire(body.result)).toMatchObject({ ok: true });
    // afterEach: no cookie jar was opened.
  });

  it("refuses more arguments than Next takes for an action, before decoding them or running it", async () => {
    const { token } = await desktopSession(ids.pat!);
    state.bookmark = "throw";
    const many = JSON.stringify({ action: "setTeamBookmarkAction", args: Array.from({ length: ACTION_ARGS_LIMIT + 1 }, () => 0) });
    expect(await answer(await POST(request(token, many)))).toEqual({ status: 400, body: { ok: false, error: "bad-request" } });
    expect(ACTION_ARGS_LIMIT).toBe(1000);
  });

  it("tells the device to refresh after a failure that followed a revalidation, as Next sends the revalidated page with the error", async () => {
    const { token } = await desktopSession(ids.pat!);
    state.bookmark = "revalidate-then-throw";
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await run(token, "setTeamBookmarkAction", ["EUW1_1", true, {}])).toMatchObject({ status: 500, body: { ok: false, error: "failed", refresh: true } });
    } finally {
      logged.mockRestore();
    }
  });

  it("answers an action that threw a value no text can be made of as one that failed, never as one that did not run", async () => {
    // The prelude answers a failure that leaves the call's work 503, "unavailable", which tells the device that nothing
    // ran: so once the action has run, the call answers every failure itself, whatever the action threw.
    const { token } = await desktopSession(ids.pat!);
    state.bookmark = "throw-unreadable";
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      for (const thrown of ["no prototype", "revoked"]) {
        logged.mockClear();
        const { status, body } = await run(token, "setTeamBookmarkAction", [thrown, true, {}]);
        expect({ thrown, status, error: body.error }).toEqual({ thrown, status: 500, error: "failed" });
        expect(body).toEqual({ ok: false, error: "failed", digest: expect.stringMatching(/^\d+$/), refresh: false, cursor: expect.any(String) });
        expect(logged).toHaveBeenCalledTimes(1);
        const line = format(...logged.mock.calls[0]!);
        expect(line).toBe(`[desktop action] setTeamBookmarkAction failed (digest ${body.digest}): unknown`);
        expect(line).not.toContain("stopped before its action");
      }
    } finally {
      logged.mockRestore();
    }
  });

  it("answers an action whose result cannot cross the wire as one that may have run, never as one that failed", async () => {
    const { token } = await desktopSession(ids.pat!);
    state.bookmark = "unencodable";
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { status, body } = await run(token, "setTeamBookmarkAction", ["EUW1_1", true, {}]);
      expect(status).toBe(500);
      expect(body).toEqual({ ok: false, error: "unanswerable", digest: expect.stringMatching(/^\d+$/), refresh: false, cursor: expect.any(String) });
      expect(format(...logged.mock.calls[0]!)).toMatch(new RegExp(`^\\[desktop action\\] setTeamBookmarkAction returned what the wire cannot carry \\(digest ${body.digest}\\): \\w+$`));
    } finally {
      logged.mockRestore();
    }
  });

  it("answers a failure before the action runs as the server's: unavailable, and the device keeps its token", async () => {
    const { token } = await desktopSession(ids.pat!);
    state.dbFails = true;
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await run(token, "changeDisplayNameAction", ["Never saved"])).toEqual({ status: 503, body: { ok: false, error: "unavailable" } });
      expect(format(...logged.mock.calls[0]!)).toMatch(/^\[desktop action\] the call stopped before its action \(digest \d+\): Error$/);
    } finally {
      logged.mockRestore();
    }
    state.dbFails = false;
    expect(await findSession(handle.db, token)).not.toBeNull();
    expect((await getUser(handle.db, ids.pat!))!.displayName).not.toBe("Never saved");
  });

  it("refuses the certification account's session every action on the allowlist: 403 certification, before the arguments are decoded or the module loads; nothing is called, and no table changes", async () => {
    const db = handle.db;
    const actor = { userId: ids.olive!, username: "olive" };
    const { userId } = await createCertificationAccount(db, actor);
    await openCertificationWindow(db, actor);
    const { token } = await desktopSession(userId);
    type Row = Record<string, unknown>;
    const rowsOf = (r: unknown): Row[] => (r as { rows?: Row[] }).rows ?? (r as Row[]);
    /** Each table's checksum: its rows as text, in order. */
    async function checksums(): Promise<Record<string, string>> {
      const tables = rowsOf(await db.execute(sql`SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY table_name`)).map((t) => String(t.table_name));
      const out: Record<string, string> = {};
      for (const table of tables) out[table] = String(rowsOf(await db.execute(sql.raw(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS sum FROM "${table}" t`)))[0]!.sum);
      return out;
    }
    const before = await checksums();
    expect(Object.keys(before)).toEqual(expect.arrayContaining(["users", "sessions", "certification_windows", "audit_events"]));
    counted.calls.length = 0;
    const names = Object.keys(DESKTOP_ACTIONS);
    expect(names.length).toBeGreaterThan(70);
    for (const name of names) expect(await run(token, name, []), name).toEqual({ status: 403, body: { ok: false, error: "certification" } });
    // Arguments the wire cannot decode: refused all the same, so nothing was decoded first.
    const undecodable = [{ $: "no-such-kind", v: 1 }];
    expect(() => decodeWire(undecodable)).toThrow();
    expect(await answer(await POST(request(token, JSON.stringify({ action: "ownSocialLinksAction", args: undecodable }))))).toEqual({ status: 403, body: { ok: false, error: "certification" } });
    // An action off the allowlist is unknown to it, as to anyone: the panel's own included.
    expect(await run(token, "openCertificationWindowAction", [])).toEqual({ status: 404, body: { ok: false, error: "unknown-action" } });
    expect(counted.calls).toEqual([]);
    expect(await checksums()).toEqual(before);
    // The same token's member is still signed in: a refusal ends nothing.
    expect(await findSession(db, token)).not.toBeNull();
  });

  it("gives the game window's reads, which may store what Riot returns, the cursor a write gets", async () => {
    const { token } = await desktopSession(ids.pat!);
    for (const action of ["getMatchDetailAction", "getMatchTimelineAction", "getMatchRanksAction"]) {
      const { status, body } = await run(token, action, [ids.pat, "EUW1_404"]);
      expect(status, action).toBe(200);
      expect(decodeCursor(body.cursor as string), action).not.toBeNull();
    }
  });
});
