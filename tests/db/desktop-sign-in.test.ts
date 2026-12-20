import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";

/*
  The desktop's sign-in, refresh and sign-out on the server (src/server/desktop/session-endpoints.ts,
  behind POST and GET /api/desktop/session and POST /api/desktop/session/end; docs/2.0/PLAN.md,
  phase 8; PLAN-phase8 8g, which applies K3 to K6; the server design §3.8 to §3.12), with the real
  route handlers on a real database:
    - the sign-in: its 200 (a desktop session's token, the web's own session for the account, the
      server's five facts, the server's time and the session's end in milliseconds, never a cookie,
      never cached); every refusal, in the design's order, and which of them come before the
      database, any failure counted or any row; the website's throttle, whose refusal checks no
      password (verifyPassword's calls, counted); one answer, after the same
      wait and the same one password checked, for every account that cannot sign in (SP6), the
      certification account's with no window, an ended one or a closed one included; temporary
      passwords and unfinished setup; the
      certification account in an open window (PLAN-phase8 8z): its fixed session, never an
      administrator;
      a failure on the way (503, nothing written, one line logged that names nobody);
    - who a bearer token is, on the action call, a member's picture and the refresh alike: expired,
      revoked, deactivated, deleted or malformed;
    - the refresh: the session as the server holds it now, its end never moved, and a session that
      vanished under it answered as the prelude answers (K3);
    - the sign-out: idempotent, for any desktop bearer, a noted one's included; it reads no body and
      looks up no session;
    - no leaks: no answer but a sign-in's 200 carries a desktop token, none sets a cookie or opens
      itself to another origin, and a token in the query opens nothing.
  Each test signs in from an address of its own (x-forwarded-for), so no test's failures count against
  another's. Cookie jars are counted: no request here opens one. The accounts are synthetic, their
  passwords random per run, and nothing printed holds a password or a token: checks on them compare,
  and report booleans and counts.
*/

const state = vi.hoisted(() => ({
  db: null as unknown,
  dbFails: false,
  /** Every call to getAppDb: the refusals that come before the database never make one. */
  dbOpened: 0,
  factsFail: false,
  /** Every session lookup through the prelude's getAuthState. */
  authLookups: 0,
  /** Every password checked: verifyPassword's calls, each running the real check. */
  passwordChecks: 0,
  cookies: new Map<string, string>(),
  /** Every cookie jar opened, inside a desktop request or not. */
  cookieReads: 0,
  /** Cookie jars opened inside a desktop request: none may be (afterEach). */
  desktopCookieReads: 0,
  /** Put in every failure the tests make, so a log line that quoted one would show it. */
  canary: "",
}));
/** Test hooks, each run once for the account named. */
const hooks = vi.hoisted(() => ({
  /** Right after the account's password is checked. */
  afterCheck: null as null | { id: string; run: () => Promise<void> },
  /** Where the account is read for a session: before the read (in the opening: after its INSERT), or after it (in the prelude's lookup, before the refresh's own). */
  getUser: null as null | { id: string; when: "before" | "after"; run: () => Promise<void> },
  authenticateFails: false,
}));

vi.mock("@/server/bootstrap", () => ({
  getAppDb: async () => {
    state.dbOpened++;
    if (state.dbFails) throw new Error(`The database is not answering (${state.canary})`);
    return state.db;
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => {
    state.cookieReads++;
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
      if (hooks.authenticateFails) throw new Error(`The password's check failed (${state.canary})`);
      const user = await real.authenticate(...args);
      const hook = hooks.afterCheck;
      if (hook && user && hook.id === user.id) {
        hooks.afterCheck = null;
        await hook.run();
      }
      return user;
    },
    getUser: async (db: Parameters<typeof real.getUser>[0], id: string) => {
      const hook = hooks.getUser;
      if (!hook || hook.id !== id) return real.getUser(db, id);
      hooks.getUser = null;
      if (hook.when === "before") {
        await hook.run();
        return real.getUser(db, id);
      }
      const user = await real.getUser(db, id);
      await hook.run();
      return user;
    },
  };
});
vi.mock("@/server/desktop/server-facts", async (original) => {
  const real = await original<typeof import("@/server/desktop/server-facts")>();
  return {
    ...real,
    desktopServerFacts: () => {
      if (state.factsFail) throw new Error(`The server's facts could not be read (${state.canary})`);
      return real.desktopServerFacts();
    },
  };
});
vi.mock("@/server/auth/session", async (original) => {
  const real = await original<typeof import("@/server/auth/session")>();
  return {
    ...real,
    getAuthState: (db: Parameters<typeof real.getAuthState>[0]) => {
      state.authLookups++;
      return real.getAuthState(db);
    },
  };
});
vi.mock("@/server/auth/password", async (original) => {
  const real = await original<typeof import("@/server/auth/password")>();
  // Only a real check counts (RV-S3-AR1): a scrypt hash at hashPassword's own cost, with its salt and key.
  // verifyPassword refuses any other hash at once, or checks a cheaper one faster, so the time would tell.
  const cost = (await real.hashPassword("stand-in-cost")).split("$")[1];
  return {
    ...real,
    verifyPassword: async (...args: Parameters<typeof real.verifyPassword>) => {
      const [scheme, n, salt, key] = args[1].split("$");
      if (scheme === "scrypt" && n === cost && salt && key) state.passwordChecks++;
      return real.verifyPassword(...args);
    },
  };
});

import { randomBytes } from "node:crypto";
import { format } from "node:util";
import { eq, sql } from "drizzle-orm";
import sharp from "sharp";
import type { Db } from "@/server/db/types";
import { endedDesktopSessions, sessions, userAvatars, users } from "@/server/db/schema";
import { GET as refreshRoute, POST as signInRoute } from "@/app/api/desktop/session/route";
import { POST as signOutRoute } from "@/app/api/desktop/session/end/route";
import { POST as actionRoute } from "@/app/api/desktop/actions/run/route";
import { GET as avatarRoute } from "@/app/api/desktop/images/avatars/[userId]/route";
import { SESSION_COOKIE, getAuthState } from "@/server/auth/session";
import { createSession, hashSessionToken, revokeAllSessions, revokeSession } from "@/server/auth/sessions";
import { tooManyAttempts } from "@/server/auth/sign-in";
import { deleteAccount, setAccountActive, withdrawTemporaryPassword } from "@/server/auth/account-admin";
import { CERTIFICATION_RIGHTS, CERTIFICATION_USERNAME, certificationPassword, closeCertificationWindow, createCertificationAccount, openCertificationWindow } from "@/server/auth/certification-account";
import { createUser, setPassword, setTemporaryPassword, updateUser } from "@/server/repositories/users";
import { createPlayer, getOrCreateTeam } from "@/server/repositories/team";
import { desktopServerFacts } from "@/server/desktop/server-facts";
import { explainLoginFailure } from "@/domain/login-messages";
import { decodeWire, encodeWire } from "@/lib/action-wire";
import { CHANGE_LOG_RETENTION_DAYS } from "@/sync/protocol";

/** Synthetic passwords, random per run and never printed. */
const PASSWORD = `Pw-${randomBytes(12).toString("base64url")}`;
const NEW_PASSWORD = `Pw-${randomBytes(12).toString("base64url")}`;
const WRONG = `Pw-${randomBytes(12).toString("base64url")}`;
const CANARY = `canary-${randomBytes(8).toString("hex")}`;
state.canary = CANARY;

const SESSION_URL = "http://localhost/api/desktop/session";
const END_URL = "http://localhost/api/desktop/session/end";
const ACTION_URL = "http://localhost/api/desktop/actions/run";
/** The shell's agent: its product token and version, with build metadata and a comment, neither of which the row keeps. */
const AGENT = "UNIIVERSE-Desktop/2.0.0-alpha.3+build.9 (Windows NT 10.0; Win64; x64) WebView2/131";
const STORED_AGENT = "UNIIVERSE-Desktop/2.0.0-alpha.3";
const DESKTOP_TOKEN = /^d1\.[A-Za-z0-9_-]{43}$/;
const DESKTOP_TOKENS = /d1\.[A-Za-z0-9_-]{43}/g;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SETUP_FIRST = "Finish your first-time setup (roles and champion pools) first.";
const SIGNED_OUT = { ok: false, error: "signed-out" };
const ACCOUNT_ENDED = { ok: false, error: "account-ended" };
const UNAVAILABLE = { ok: false, error: "unavailable" };
const BAD_REQUEST = { ok: false, error: "bad-request" };

let handle: DbHandle;
let db: Db;
let picturePng: Buffer;
let made = 0;
/** This test's own address: each test (and each sign-in a test needs counted apart) takes a new one. */
let address = "";
let addresses = 0;
const env: Record<string, string | undefined> = {};

/** Addresses from the documentation ranges (RFC 5737), one per call. */
function nextAddress(): string {
  const n = addresses++;
  return `${["192.0.2", "198.51.100", "203.0.113"][Math.floor(n / 250) % 3]}.${(n % 250) + 1}`;
}

type Extra = Record<string, string | null>;

/** Headers: `base`, with `extra` set over them, and those `extra` gives as null removed. */
function headersOf(base: Record<string, string>, extra: Extra): Headers {
  const headers = new Headers(base);
  for (const [name, value] of Object.entries(extra)) {
    if (value === null) headers.delete(name);
    else headers.set(name, value);
  }
  return headers;
}

/** The headers every request here starts from: the shell's agent, and this test's address. */
const shell = () => ({ "user-agent": AGENT, "x-forwarded-for": address });

/** A sign-in as the shell sends it: POST, JSON, from this test's address. */
function signInRequest(body: BodyInit | null, extra: Extra = {}): Request {
  return new Request(SESSION_URL, { method: "POST", headers: headersOf({ "content-type": "application/json", ...shell() }, extra), body, ...(body instanceof ReadableStream ? { duplex: "half" } : {}) } as RequestInit);
}

interface Answer {
  status: number;
  body: Record<string, unknown>;
  headers: Record<string, string>;
  length: number;
}

/**
 * An answer as the device reads it, held to every endpoint's rules on the way: none sets a cookie or
 * opens itself to another origin, and none carries a desktop token but a sign-in's 200, which carries
 * exactly one, its own `token` (compared, never printed).
 */
async function read(response: Response, signIn = false): Promise<Answer> {
  const bytes = Buffer.from(await response.arrayBuffer());
  const text = bytes.toString("utf8");
  const headers = Object.fromEntries(response.headers);
  expect(Object.keys(headers).filter((name) => name === "set-cookie" || name.startsWith("access-control-")), "a cookie or a CORS header").toEqual([]);
  let body: Record<string, unknown> = {};
  try {
    body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    body = {};
  }
  const tokens = text.match(DESKTOP_TOKENS) ?? [];
  if (signIn && response.status === 200) expect(tokens.length === 1 && tokens[0] === body.token, "a sign-in's 200 carries its own token, once").toBe(true);
  else expect(tokens.length, "desktop tokens in an answer that is not a sign-in's 200").toBe(0);
  return { status: response.status, body, headers, length: bytes.length };
}

const signIn = async (username: string, password: string, extra: Extra = {}) => read(await signInRoute(signInRequest(JSON.stringify({ username, password }), extra)), true);
const bearerOf = (token: string): Extra => ({ authorization: `Bearer ${token}` });

/** The refresh, as the shell sends it: GET with these headers. */
const refresh = async (extra: Extra = {}, query = "") => read(await refreshRoute(new Request(`${SESSION_URL}${query}`, { headers: headersOf(shell(), extra) })));

/** The sign-out, as the shell sends it: POST with no body. */
const signOut = async (extra: Extra = {}, query = "") => read(await signOutRoute(new Request(`${END_URL}${query}`, { method: "POST", headers: headersOf(shell(), extra) })));

/** An action call: `name` with `args` through the wire (a read that needs a finished setup, by default). */
async function actionCall(extra: Extra = {}, name = "ownSocialLinksAction", args: unknown[] = [], query = ""): Promise<Answer> {
  const request = new Request(`${ACTION_URL}${query}`, { method: "POST", headers: headersOf({ "content-type": "application/json", ...shell() }, extra), body: JSON.stringify({ action: name, args: encodeWire(args) }) });
  return read(await actionRoute(request));
}

/** A member's picture, as the shell's image cache asks for one. */
const picture = async (userId: string, extra: Extra = {}) => read(await avatarRoute(new Request(`http://localhost/api/desktop/images/avatars/${userId}?v=1`, { headers: headersOf(shell(), extra) }), { params: Promise.resolve({ userId }) }));

interface Member {
  id: string;
  username: string;
  password: string;
}

/** A synthetic member: active, set up, with a password, unless its kind says otherwise; its picture stored with `picture`. */
async function account(kind: "normal" | "temporary" | "unfinished" | "passwordless" = "normal", options: { picture?: boolean } = {}): Promise<Member> {
  made += 1;
  const username = `desk-member-${made}`;
  let playerId: string | null = null;
  if (kind === "unfinished") playerId = (await createPlayer(db, (await getOrCreateTeam(db)).id, { displayName: username, primaryRole: "MID", primaryPool: [] })).id;
  const { id } = await createUser(db, { username, password: kind === "passwordless" ? null : PASSWORD, role: "player", playerId, setupCompletedAt: kind === "unfinished" ? null : new Date() });
  if (options.picture) await db.insert(userAvatars).values({ userId: id, contentType: "image/png", data: picturePng });
  if (kind === "temporary") return { id, username, password: (await setTemporaryPassword(db, id)).password };
  return { id, username, password: PASSWORD };
}

const CERTIFICATION_ACTOR = { userId: null, username: "desktop-sign-in test" };

/**
 * The certification account afresh (an earlier one deleted), its window as asked: none, open, ended
 * (moved back by SQL, not yet closed) or closed. Its password: its window's, or with no window one of
 * a window's form, which it never had.
 */
async function certificationAccount(window: "none" | "open" | "ended" | "closed"): Promise<Member> {
  const [earlier] = await db.select({ id: users.id }).from(users).where(eq(users.certification, true));
  if (earlier) await deleteAccount(db, null, earlier.id);
  const { userId } = await createCertificationAccount(db, CERTIFICATION_ACTOR);
  if (window === "none") return { id: userId, username: CERTIFICATION_USERNAME, password: certificationPassword() };
  const { password } = await openCertificationWindow(db, CERTIFICATION_ACTOR);
  if (window === "ended") await db.execute(sql`UPDATE certification_windows SET opened_at = now() - interval '8 days', ends_at = now() - interval '1 day'`);
  if (window === "closed") await closeCertificationWindow(db, CERTIFICATION_ACTOR, "owner");
  return { id: userId, username: CERTIFICATION_USERNAME, password };
}

/** A member signed in through the endpoint: its desktop token. */
async function signedIn(member: Member): Promise<string> {
  const answer = await signIn(member.username, member.password);
  expect(answer.status, "the sign-in").toBe(200);
  return String(answer.body.token);
}

type Row = Record<string, unknown>;
const rowsOf = (result: unknown): Row[] => (result as { rows?: Row[] }).rows ?? (result as Row[]);
const failureRows = async () => Number(rowsOf(await db.execute(sql`SELECT count(*)::int AS n FROM auth_failures`))[0]!.n);
const sessionRows = async (userId: string) => (await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, userId))).length;
const rowOf = async (token: string) => (await db.select().from(sessions).where(eq(sessions.tokenHash, hashSessionToken(token))))[0] ?? null;
const noted = async (token: string) => (await db.select({ userId: endedDesktopSessions.userId }).from(endedDesktopSessions).where(eq(endedDesktopSessions.tokenHash, hashSessionToken(token)))).length > 0;

/** A desktop session's row for the account, opened at `createdAt` and stored to end at `expiresAt`: its token. */
async function desktopRow(userId: string, createdAt: Date, expiresAt: Date): Promise<string> {
  const { token } = await createSession(db, userId, { client: "desktop", now: createdAt });
  await db.update(sessions).set({ expiresAt }).where(eq(sessions.tokenHash, hashSessionToken(token)));
  return token;
}

/** The account's session as the website resolves it, from a website session's cookie, as JSON carries it. */
async function webSession(userId: string): Promise<unknown> {
  const { token } = await createSession(db, userId);
  state.cookies.set(SESSION_COOKIE, token);
  try {
    return JSON.parse(JSON.stringify((await getAuthState(db)).session));
  } finally {
    state.cookies.clear();
    await revokeSession(db, token);
  }
}

/** Runs `work` with the production setup missing (accounts required, no secret), and restores it. */
async function withoutSetup<T>(work: () => Promise<T>): Promise<T> {
  const kept = { secret: process.env.UNIIVERSE_AUTH_SECRET, access: process.env.UNIIVERSE_ACCESS_PASSWORD };
  delete process.env.UNIIVERSE_AUTH_SECRET;
  delete process.env.UNIIVERSE_ACCESS_PASSWORD;
  try {
    return await work();
  } finally {
    if (kept.secret !== undefined) process.env.UNIIVERSE_AUTH_SECRET = kept.secret;
    if (kept.access !== undefined) process.env.UNIIVERSE_ACCESS_PASSWORD = kept.access;
  }
}

async function timed<T>(work: () => Promise<T>): Promise<{ answer: T; ms: number }> {
  const started = Date.now();
  const answer = await work();
  return { answer, ms: Date.now() - started };
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * One line logged, as every desktop request that stopped logs one (ADR 0025): `stage`, the error's
 * digest and its code, and nothing else: none of `secrets` (a password, a token, a username) and not
 * the failure's own message, which holds the canary. Reported as booleans and counts.
 */
function expectOneStop(logged: MockInstance<typeof console.error>, stage: string, secrets: string[], what: string): void {
  const printed = logged.mock.calls.map((call) => format(...call));
  expect(logged.mock.calls.map((call) => call.length), `${what}: one line, one argument`).toEqual([1]);
  expect(new RegExp(`^${escaped(stage)} \\(digest \\d+\\): [A-Za-z0-9_]+$`).test(printed[0] ?? ""), `${what}: the stage, the digest and the code alone`).toBe(true);
  expect([CANARY, ...secrets].filter((secret) => printed.join("\n").includes(secret)).length, `${what}: secrets or the failure's message in the log`).toBe(0);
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
  picturePng = await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 30, g: 60, b: 220 } } }).png().toBuffer();
}, 120_000);
afterAll(async () => {
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await handle?.close();
});
beforeEach(() => {
  address = nextAddress();
  state.cookies.clear();
  state.dbFails = false;
  state.factsFail = false;
  state.desktopCookieReads = 0;
  hooks.afterCheck = null;
  hooks.getUser = null;
  hooks.authenticateFails = false;
});
afterEach(() => {
  vi.restoreAllMocks();
  // Nothing a desktop request runs reads a cookie: no cookie decides who is asking, or anything else.
  expect(state.desktopCookieReads, "cookie jars opened inside a desktop request").toBe(0);
});

describe("the desktop's sign-in", () => {
  it("answers 200: a desktop session's token, the web's session, the server's five facts, its time and the session's end, never cached, with no cookie read", async () => {
    const member = await account();
    const [reads, lookups, failures] = [state.cookieReads, state.authLookups, await failureRows()];
    const before = Date.now();
    const answer = await signIn(member.username, member.password);
    const after = Date.now();
    // Nothing read a cookie or looked up a session, and a right password leaves no failure counted.
    expect({ cookieReads: state.cookieReads - reads, authLookups: state.authLookups - lookups, failures: (await failureRows()) - failures }).toEqual({ cookieReads: 0, authLookups: 0, failures: 0 });
    expect(answer.status).toBe(200);
    expect(Object.keys(answer.body).sort()).toEqual(["expiresAt", "facts", "ok", "serverTime", "session", "token"]);
    expect(answer.body.ok).toBe(true);
    const token = String(answer.body.token);
    expect(DESKTOP_TOKEN.test(token), "the token's shape").toBe(true);
    // The session: exactly the web's for the same account (sessionFromUser), as JSON carries it.
    expect(answer.body.session).toStrictEqual(await webSession(member.id));
    expect(answer.body.session).toMatchObject({ userId: member.id, username: member.username, mustChangePassword: false, setupComplete: true });
    // The server's five facts, as its pages answer them, the change log's retention among them (K4).
    expect(answer.body.facts).toStrictEqual(JSON.parse(JSON.stringify(desktopServerFacts())));
    expect(Object.keys(answer.body.facts as object).sort()).toEqual(["changeLogRetentionDays", "defaultRiotPlatform", "publicRiotData", "riotConfigured", "timeZone"]);
    expect((answer.body.facts as Record<string, unknown>).changeLogRetentionDays).toBe(CHANGE_LOG_RETENTION_DAYS);
    // Whole milliseconds since the epoch (K5): the server's clock as it answered, and the end of the session's 24 hours.
    const { serverTime, expiresAt } = answer.body as { serverTime: number; expiresAt: number };
    expect(Number.isInteger(serverTime) && Number.isInteger(expiresAt)).toBe(true);
    expect(serverTime).toBeGreaterThanOrEqual(before);
    expect(serverTime).toBeLessThanOrEqual(after);
    expect(expiresAt - serverTime).toBeGreaterThan(DAY - 1000);
    expect(expiresAt - serverTime).toBeLessThanOrEqual(DAY);
    // Never kept by the device's stack or anything between.
    expect(answer.headers).toMatchObject({ "content-type": "application/json", "cache-control": "no-store", pragma: "no-cache" });
    // The row: a desktop session's, whose agent is the shell's product token and version alone, and whose end is the answer's.
    const row = await rowOf(token);
    expect({ found: !!row, account: row?.userId === member.id, client: row?.client, userAgent: row?.userAgent, end: row?.expiresAt.getTime() === expiresAt }).toEqual({
      found: true,
      account: true,
      client: "desktop",
      userAgent: STORED_AGENT,
      end: true,
    });
    // And the token opens the desktop's endpoints.
    expect((await refresh(bearerOf(token))).status).toBe(200);
  });

  it("signs the certification account in with its open window's password: 200, its fixed session (the four views, never an administrator, no profile) and a desktop row", async () => {
    const certification = await certificationAccount("open");
    const answer = await signIn(certification.username, certification.password);
    expect(answer.status).toBe(200);
    const session = answer.body.session as Record<string, unknown>;
    expect({ certification: session.certification, admin: session.admin, playerId: session.playerId, role: session.role, capabilities: session.capabilities, mustChangePassword: session.mustChangePassword, setupComplete: session.setupComplete }).toEqual({
      certification: true,
      admin: false,
      playerId: null,
      role: "player",
      capabilities: [...CERTIFICATION_RIGHTS],
      mustChangePassword: false,
      setupComplete: true,
    });
    const token = String(answer.body.token);
    const row = await rowOf(token);
    expect({ userId: row?.userId, client: row?.client }).toEqual({ userId: certification.id, client: "desktop" });
    // The refresh lets the session through: it reads the account's own fixed session and the facts.
    const refreshed = await refresh(bearerOf(token));
    expect(refreshed.status).toBe(200);
    expect((refreshed.body.session as Record<string, unknown>).certification).toBe(true);
  });

  it("keeps no agent but the shell's product token and version: anything else, or none, leaves the row's agent empty", async () => {
    const member = await account();
    const agents: Array<[string | null, string]> = [
      ["UNIIVERSE-Desktop/2.1.0", "UNIIVERSE-Desktop/2.1.0"],
      [`UNIIVERSE-Desktop/2.0.0 ${"x".repeat(500)}`, "UNIIVERSE-Desktop/2.0.0"],
      ["curl/8.5.0", ""],
      ["UNIIVERSE-Desktop/2.0.0;DROP TABLE sessions", ""],
      ["uniiverse-desktop/2.0.0", ""],
      [null, ""],
    ];
    for (const [agent, stored] of agents) {
      const answer = await signIn(member.username, member.password, { "user-agent": agent });
      expect(answer.status, String(agent)).toBe(200);
      expect((await rowOf(String(answer.body.token)))?.userAgent, String(agent)).toBe(stored);
    }
  });

  it("signs in an account holding an unexpired temporary password: 200 with mustChangePassword, and its ordinary actions then get the setup refusal", async () => {
    const member = await account("temporary");
    const answer = await signIn(member.username, member.password);
    expect(answer.status).toBe(200);
    expect(answer.body.session).toMatchObject({ mustChangePassword: true, setupComplete: true });
    expect(answer.body.session).toStrictEqual(await webSession(member.id));
    const token = String(answer.body.token);
    const ordinary = await actionCall(bearerOf(token));
    expect({ status: ordinary.status, result: decodeWire(ordinary.body.result) }).toEqual({ status: 200, result: { ok: false, error: SETUP_FIRST } });
    expect((await refresh(bearerOf(token))).body.session).toMatchObject({ mustChangePassword: true });
  });

  it("signs in an account whose first-time setup is unfinished: 200 with setupComplete false, and its ordinary actions then get the setup refusal", async () => {
    const member = await account("unfinished");
    const answer = await signIn(member.username, member.password);
    expect(answer.status).toBe(200);
    expect(answer.body.session).toMatchObject({ mustChangePassword: false, setupComplete: false });
    expect(answer.body.session).toStrictEqual(await webSession(member.id));
    const ordinary = await actionCall(bearerOf(String(answer.body.token)));
    expect({ status: ordinary.status, result: decodeWire(ordinary.body.result) }).toEqual({ status: 200, result: { ok: false, error: SETUP_FIRST } });
  });
});

describe("the sign-in's refusals", () => {
  it("refuse, in the design's order and before the database is opened, a browser, credentials of the request's own, a missing setup, another media type, and a body it cannot read; nothing is logged", async () => {
    const member = await account();
    const valid = JSON.stringify({ username: member.username, password: member.password });
    const oversized = JSON.stringify({ username: member.username, password: member.password, padding: "x".repeat(4096) });
    const notUtf8 = new Uint8Array([...new TextEncoder().encode(`{"username":"${member.username}","password":"`), 0xff, ...new TextEncoder().encode('"}')]);
    const cases: Array<{ what: string; request: () => Request; setupMissing?: boolean; status: number; body: object }> = [
      { what: "another site's Origin", request: () => signInRequest(valid, { origin: "https://example.com" }), status: 403, body: { ok: false, error: "browser" } },
      { what: "Origin null", request: () => signInRequest(valid, { origin: "null" }), status: 403, body: { ok: false, error: "browser" } },
      { what: "Sec-Fetch-Site", request: () => signInRequest(valid, { "sec-fetch-site": "same-origin" }), status: 403, body: { ok: false, error: "browser" } },
      { what: "a browser with a bearer token, the setup missing: the browser first", request: () => signInRequest(valid, { origin: "https://example.com", authorization: "Bearer x" }), setupMissing: true, status: 403, body: { ok: false, error: "browser" } },
      { what: "an Authorization header", request: () => signInRequest(valid, { authorization: `Bearer d1.${"A".repeat(43)}` }), status: 400, body: BAD_REQUEST },
      { what: "an empty Authorization header", request: () => signInRequest(valid, { authorization: "" }), status: 400, body: BAD_REQUEST },
      { what: "a Cookie header", request: () => signInRequest(valid, { cookie: "uniiverse_session=anything" }), status: 400, body: BAD_REQUEST },
      { what: "an Authorization header, the setup missing: the header first", request: () => signInRequest(valid, { authorization: "Bearer x" }), setupMissing: true, status: 400, body: BAD_REQUEST },
      { what: "a missing production setup", request: () => signInRequest(valid), setupMissing: true, status: 503, body: UNAVAILABLE },
      { what: "text/plain, the setup missing: the setup first", request: () => signInRequest(valid, { "content-type": "text/plain" }), setupMissing: true, status: 503, body: UNAVAILABLE },
      { what: "text/plain", request: () => signInRequest(valid, { "content-type": "text/plain" }), status: 415, body: BAD_REQUEST },
      // As bytes: a Request given a string body and no type takes text/plain itself.
      { what: "no media type", request: () => signInRequest(new TextEncoder().encode(valid), { "content-type": null }), status: 415, body: BAD_REQUEST },
      { what: "a form", request: () => signInRequest(`username=${member.username}`, { "content-type": "application/x-www-form-urlencoded" }), status: 415, body: BAD_REQUEST },
      { what: "another JSON type", request: () => signInRequest(valid, { "content-type": "application/vnd.api+json" }), status: 415, body: BAD_REQUEST },
      { what: "text/plain over 4 KiB: the media type first", request: () => signInRequest(oversized, { "content-type": "text/plain" }), status: 415, body: BAD_REQUEST },
      { what: "a body over 4 KiB", request: () => signInRequest(oversized), status: 413, body: { ok: false, error: "too-large" } },
      { what: "a body that is not JSON", request: () => signInRequest("username=a&password=b"), status: 400, body: BAD_REQUEST },
      { what: "a JSON array", request: () => signInRequest(JSON.stringify([member.username, member.password])), status: 400, body: BAD_REQUEST },
      { what: "a field that is not a string", request: () => signInRequest(JSON.stringify({ username: member.username, password: 7 })), status: 400, body: BAD_REQUEST },
      { what: "a body that is not UTF-8", request: () => signInRequest(notUtf8), status: 400, body: BAD_REQUEST },
      { what: "no body", request: () => signInRequest(null), status: 400, body: BAD_REQUEST },
    ];
    const logged = [vi.spyOn(console, "error").mockImplementation(() => undefined), vi.spyOn(console, "warn").mockImplementation(() => undefined)];
    for (const c of cases) {
      const [opened, failures, rows, reads] = [state.dbOpened, await failureRows(), await sessionRows(member.id), state.cookieReads];
      const answer = c.setupMissing ? await withoutSetup(async () => read(await signInRoute(c.request()), true)) : await read(await signInRoute(c.request()), true);
      expect({ status: answer.status, body: answer.body }, c.what).toEqual({ status: c.status, body: c.body });
      expect(answer.headers, c.what).toMatchObject({ "content-type": "application/json", "cache-control": "no-store", pragma: "no-cache" });
      expect({ opened: state.dbOpened - opened, failures: (await failureRows()) - failures, rows: (await sessionRows(member.id)) - rows, reads: state.cookieReads - reads }, c.what).toEqual({ opened: 0, failures: 0, rows: 0, reads: 0 });
    }
    expect(logged.map((spy) => spy.mock.calls.length), "lines logged by the refusals").toEqual([0, 0]);
    // And the same request without what was refused signs in.
    expect((await signIn(member.username, member.password)).status).toBe(200);
  });

  it("answers an empty username or password 400 incomplete with the web's sentence, and counts no failure", async () => {
    const member = await account();
    const bodies = [
      { username: "", password: member.password },
      { username: member.username, password: "" },
      { username: "   ", password: member.password },
      { username: member.username },
      {},
    ];
    for (const [n, body] of bodies.entries()) {
      const failures = await failureRows();
      const answer = await read(await signInRoute(signInRequest(JSON.stringify(body))), true);
      expect({ status: answer.status, body: answer.body }, `body ${n}`).toEqual({ status: 400, body: { ok: false, error: "incomplete", message: "Enter your username and your password." } });
      expect(await failureRows(), `body ${n}`).toBe(failures);
    }
    expect(await sessionRows(member.id)).toBe(0);
  });

  it("answers a wrong password 401 credentials with the web's sentence after 400 ms, and counts it as the website does: by username and address, and by address", async () => {
    const member = await account();
    const failures = await failureRows();
    const { answer, ms } = await timed(() => signIn(member.username, WRONG));
    expect({ status: answer.status, body: answer.body }).toEqual({ status: 401, body: { ok: false, error: "credentials", message: explainLoginFailure(member.username) } });
    expect(ms).toBeGreaterThanOrEqual(395);
    expect(await failureRows()).toBe(failures + 2);
    expect(await sessionRows(member.id)).toBe(0);
    // An email address gets the web's sentence for one.
    const email = await signIn("member@example.invalid", WRONG);
    expect(email.body).toEqual({ ok: false, error: "credentials", message: explainLoginFailure("member@example.invalid") });
  });

  it("is the website's throttle: after eight wrong passwords from one address the ninth attempt gets 429 with Retry-After, the right password too, and nothing more is checked, counted or opened", async () => {
    const member = await account();
    const checks = state.passwordChecks;
    for (let n = 1; n <= 8; n++) expect((await signIn(member.username, WRONG)).status, `wrong password ${n}`).toBe(401);
    expect(state.passwordChecks - checks, "passwords checked by the eight wrong ones").toBe(8);
    const failures = await failureRows();
    for (const [what, password] of [["a ninth wrong password", WRONG], ["the right password", member.password]] as const) {
      const before = state.passwordChecks;
      const answer = await signIn(member.username, password);
      // Refused before the check: no password was checked.
      expect(state.passwordChecks - before, `${what}: passwords checked`).toBe(0);
      const retryAfter = answer.body.retryAfter as number;
      expect(answer.status, what).toBe(429);
      expect(Number.isInteger(retryAfter) && retryAfter >= 1 && retryAfter <= 900, `${what}: retryAfter in whole seconds within the window`).toBe(true);
      expect(answer.body, what).toEqual({ ok: false, error: "throttled", message: tooManyAttempts(retryAfter), retryAfter });
      expect(answer.headers["retry-after"], what).toBe(String(retryAfter));
      expect(answer.headers, what).toMatchObject({ "content-type": "application/json", "cache-control": "no-store", pragma: "no-cache" });
    }
    expect(await failureRows()).toBe(failures);
    expect(await sessionRows(member.id)).toBe(0);
    // Another address is counted apart, and its sign-in checks the password.
    address = nextAddress();
    const elsewhere = state.passwordChecks;
    expect((await signIn(member.username, member.password)).status).toBe(200);
    expect(state.passwordChecks - elsewhere, "passwords checked from another address").toBe(1);
  });

  it("gives every account that cannot sign in the wrong password's answer, after the same wait and the same one password checked (SP6), and opens nothing", async () => {
    const reference = await account();
    const referenceChecks = state.passwordChecks;
    const wrong = await signIn(reference.username, WRONG);
    // A wrong password costs one check; so must every refusal below, or its time would tell it apart (P6).
    expect(state.passwordChecks - referenceChecks, "a wrong password: passwords checked").toBe(1);
    const expected = (username: string) => ({ status: 401, body: { ok: false, error: "credentials", message: explainLoginFailure(username) }, headers: wrong.headers });
    expect({ status: wrong.status, body: wrong.body, headers: wrong.headers }).toEqual(expected(reference.username));
    /** Each account that cannot sign in, with the password that would be its own; the changes come between the check and the opening. */
    const changedDuring = (label: string, temporary: boolean, change: (id: string) => Promise<unknown>) => ({
      what: `${label} during the sign-in`,
      arrange: async () => {
        const member = await account(temporary ? "temporary" : "normal");
        hooks.afterCheck = { id: member.id, run: async () => void (await change(member.id)) };
        return member;
      },
    });
    const cases: Array<{ what: string; arrange: () => Promise<{ id?: string; username: string; password: string }> }> = [
      {
        what: "an inactive account, its own password",
        arrange: async () => {
          const member = await account();
          await db.update(users).set({ isActive: false }).where(eq(users.id, member.id));
          return member;
        },
      },
      { what: "an unknown username", arrange: async () => ({ username: `desk-unknown-${++made}`, password: PASSWORD }) },
      {
        what: "an account without a password",
        arrange: async () => {
          const member = await account("passwordless");
          return { ...member, password: PASSWORD };
        },
      },
      {
        what: "an expired temporary password, its own",
        arrange: async () => {
          const member = await account();
          return { ...member, password: (await setTemporaryPassword(db, member.id, { now: new Date(Date.now() - 2 * DAY), days: 1 })).password };
        },
      },
      {
        what: "an account deactivated in the app, whose desktop session is noted (K3), its own password",
        arrange: async () => {
          const member = await account();
          const token = await signedIn(member);
          await setAccountActive(db, null, member.id, false);
          expect(await noted(token), "the deactivation's note").toBe(true);
          return member;
        },
      },
      { what: "the certification account with no window, a password of a window's form", arrange: () => certificationAccount("none") },
      { what: "the certification account whose window has ended, not yet closed, its own password", arrange: () => certificationAccount("ended") },
      { what: "the certification account whose window was closed, its password", arrange: () => certificationAccount("closed") },
      changedDuring("a password changed", false, (id) => setPassword(db, id, NEW_PASSWORD)),
      changedDuring("a temporary password withdrawn", true, (id) => withdrawTemporaryPassword(db, null, id)),
      changedDuring("a deactivation", false, (id) => setAccountActive(db, null, id, false)),
      changedDuring("a deletion", false, (id) => deleteAccount(db, null, id)),
    ];
    for (const c of cases) {
      // Each from an address of its own, so the failures before it never throttle it.
      address = nextAddress();
      const who = await c.arrange();
      const checks = state.passwordChecks;
      const { answer, ms } = await timed(() => signIn(who.username, who.password));
      expect({ status: answer.status, body: answer.body, headers: answer.headers }, c.what).toEqual(expected(who.username));
      // Exactly one password checked, as for the wrong password: against the stand-in hash for an account
      // that cannot sign in (its own hash for an expired temporary password, or a change during the
      // sign-in). The 400 ms is a wait after the check, not a total, so a skipped check would show.
      expect(state.passwordChecks - checks, `${c.what}: passwords checked`).toBe(1);
      expect(ms, c.what).toBeGreaterThanOrEqual(395);
      expect(hooks.afterCheck, `${c.what}: no change left waiting`).toBeNull();
      if (who.id) expect(await sessionRows(who.id), c.what).toBe(0);
    }
  });

  for (const failure of [
    { what: "the database cannot be opened", arrange: () => void (state.dbFails = true) },
    { what: "the password's check fails", arrange: () => void (hooks.authenticateFails = true) },
    { what: "the server's facts cannot be read", arrange: () => void (state.factsFail = true) },
    {
      what: "the opening fails after its INSERT",
      arrange: (member: Member) =>
        void (hooks.getUser = {
          id: member.id,
          when: "before",
          run: async () => {
            throw new Error(`Injected after the INSERT (${CANARY})`);
          },
        }),
    },
  ]) {
    it(`answers 503 when ${failure.what}: no session row, no failure counted, and one line logged that names nobody`, async () => {
      const member = await account();
      const failures = await failureRows();
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      failure.arrange(member);
      const answer = await signIn(member.username, member.password);
      expect({ status: answer.status, body: answer.body }).toEqual({ status: 503, body: UNAVAILABLE });
      expect(answer.headers).toMatchObject({ "content-type": "application/json", "cache-control": "no-store", pragma: "no-cache" });
      expect(await sessionRows(member.id)).toBe(0);
      expect(await failureRows()).toBe(failures);
      expectOneStop(logged, "[desktop session] sign-in stopped", [member.username, member.password], failure.what);
    });
  }
});

describe("a bearer token, on the action call, a member's picture and the refresh alike", () => {
  type Outcome = "accepted" | "signed-out" | "account-ended";

  /** Each endpoint's answer to `extra`: the action call's and the refresh's in JSON, a picture's by its status alone, every 401 of it empty. */
  async function expectEverywhere(extra: () => Promise<Extra> | Extra, pictureOf: string, outcome: Outcome, what: string): Promise<void> {
    const action = await actionCall(await extra());
    const image = await picture(pictureOf, await extra());
    const refreshed = await refresh(await extra());
    if (outcome === "accepted") {
      expect({ action: action.status, picture: image.status, refresh: refreshed.status }, what).toEqual({ action: 200, picture: 200, refresh: 200 });
      return;
    }
    const body = outcome === "account-ended" ? ACCOUNT_ENDED : SIGNED_OUT;
    expect({ action: [action.status, action.body], picture: [image.status, image.length], refresh: [refreshed.status, refreshed.body] }, what).toEqual({ action: [401, body], picture: [401, 0], refresh: [401, body] });
  }

  it("ends 24 hours after sign-in, or at its stored end, whichever comes first, and is accepted 1 second before either", async () => {
    const member = await account("normal", { picture: true });
    // Expired by created_at alone: signed in 24 hours and 1 second ago, stored to end in an hour.
    await expectEverywhere(() => desktopRow(member.id, new Date(Date.now() - DAY - 1000), new Date(Date.now() + HOUR)).then(bearerOf), member.id, "signed-out", "expired by created_at alone");
    // Expired by expires_at alone: signed in an hour ago, stored to end a second ago.
    await expectEverywhere(() => desktopRow(member.id, new Date(Date.now() - HOUR), new Date(Date.now() - 1000)).then(bearerOf), member.id, "signed-out", "expired by expires_at alone");
    // A second before each end, a fresh row for each request: accepted.
    await expectEverywhere(() => desktopRow(member.id, new Date(Date.now() - DAY + 1000), new Date(Date.now() + HOUR)).then(bearerOf), member.id, "accepted", "1 s before 24 hours after sign-in");
    await expectEverywhere(() => desktopRow(member.id, new Date(Date.now() - HOUR), new Date(Date.now() + 1000)).then(bearerOf), member.id, "accepted", "1 s before its stored end");
  });

  it("is signed out once revoked, as a password change revokes it, and its account active", async () => {
    const member = await account("normal", { picture: true });
    const token = await signedIn(member);
    await expectEverywhere(() => bearerOf(token), member.id, "accepted", "before");
    await revokeAllSessions(db, member.id);
    expect(await noted(token)).toBe(true);
    await expectEverywhere(() => bearerOf(token), member.id, "signed-out", "revoked");
  });

  it("is told its account ended once deactivated in the app, and signed out when deactivated with SQL, which writes no note", async () => {
    const inApp = await account("normal", { picture: true });
    const inAppToken = await signedIn(inApp);
    await setAccountActive(db, null, inApp.id, false);
    await expectEverywhere(() => bearerOf(inAppToken), inApp.id, "account-ended", "deactivated through setAccountActive");
    const bySql = await account("normal", { picture: true });
    const bySqlToken = await signedIn(bySql);
    await db.update(users).set({ isActive: false }).where(eq(users.id, bySql.id));
    await expectEverywhere(() => bearerOf(bySqlToken), bySql.id, "signed-out", "deactivated through SQL");
    expect(await noted(bySqlToken)).toBe(false);
  });

  it("is told its account ended once the account is deleted", async () => {
    const member = await account("normal", { picture: true });
    const token = await signedIn(member);
    await deleteAccount(db, null, member.id);
    await expectEverywhere(() => bearerOf(token), member.id, "account-ended", "deleted");
  });

  it("is refused when malformed, of the other kind, or its row of the other kind; the live token it copies still works", async () => {
    const member = await account("normal", { picture: true });
    const live = await signedIn(member);
    const web = (await createSession(db, member.id)).token;
    // A desktop-shaped token whose row is a website session's, and a website token whose row is a desktop session's: no code writes either.
    const crossed = `d1.${randomBytes(32).toString("base64url")}`;
    await db.insert(sessions).values({ userId: member.id, tokenHash: hashSessionToken(crossed), remember: false, userAgent: "", createdAt: new Date(), lastSeenAt: new Date(), expiresAt: new Date(Date.now() + HOUR), client: null });
    const crossedWeb = `s1.${randomBytes(32).toString("base64url")}`;
    await db.insert(sessions).values({ userId: member.id, tokenHash: hashSessionToken(crossedWeb), remember: false, userAgent: "", createdAt: new Date(), lastSeenAt: new Date(), expiresAt: new Date(Date.now() + HOUR), client: "desktop" });
    const malformed: Array<[string, Extra]> = [
      ["no Authorization header", {}],
      ["Bearer abc", { authorization: "Bearer abc" }],
      ["the scheme in lower case", { authorization: `bearer ${live}` }],
      ["the scheme in capitals", { authorization: `BEARER ${live}` }],
      ["two spaces", { authorization: `Bearer  ${live}` }],
      ["over 512 characters", { authorization: `Bearer ${live}${"A".repeat(512)}` }],
      ["the token alone", { authorization: live }],
      ["a live website session's token", bearerOf(web)],
      ["a d1. token whose row is a website session's", bearerOf(crossed)],
      ["an s1. token whose row is a desktop session's", bearerOf(crossedWeb)],
    ];
    for (const [what, extra] of malformed) await expectEverywhere(() => extra, member.id, "signed-out", what);
    await expectEverywhere(() => bearerOf(live), member.id, "accepted", "the live token");
  });
});

describe("the refresh", () => {
  it("answers the session as the server holds it now, the facts and the server's time, and the session's end unmoved; never the token, never cached", async () => {
    const member = await account();
    const signIn200 = await signIn(member.username, member.password);
    const token = String(signIn200.body.token);
    const storedEnd = (await rowOf(token))?.expiresAt.getTime();
    // An administrator changes the account: the refresh carries the change.
    await updateUser(db, member.id, { displayName: "Renamed on the server", isAdmin: true });
    const before = Date.now();
    const answer = await refresh(bearerOf(token));
    const after = Date.now();
    expect(answer.status).toBe(200);
    expect(Object.keys(answer.body).sort()).toEqual(["expiresAt", "facts", "ok", "serverTime", "session"]);
    expect(answer.body.ok).toBe(true);
    expect(answer.body.session).toStrictEqual(await webSession(member.id));
    expect(answer.body.session).toMatchObject({ userId: member.id, label: "Renamed on the server", admin: true });
    expect(answer.body.facts).toStrictEqual(JSON.parse(JSON.stringify(desktopServerFacts())));
    const serverTime = answer.body.serverTime as number;
    expect(Number.isInteger(serverTime) && serverTime >= before && serverTime <= after).toBe(true);
    expect(answer.headers).toMatchObject({ "content-type": "application/json", "cache-control": "no-store", pragma: "no-cache" });
    // Never renewed (D1): the sign-in's end, again and again, and the row's stays.
    expect(answer.body.expiresAt).toBe(signIn200.body.expiresAt);
    expect((await refresh(bearerOf(token))).body.expiresAt).toBe(signIn200.body.expiresAt);
    expect((await rowOf(token))?.expiresAt.getTime()).toBe(storedEnd);
  });

  it("gives the end of the session's 24 hours: its stored end, or 24 hours after sign-in, whichever comes first", async () => {
    const member = await account();
    const now = Date.now();
    const signedInEarlier = await desktopRow(member.id, new Date(now - 23 * HOUR), new Date(now + 5 * DAY));
    expect((await refresh(bearerOf(signedInEarlier))).body.expiresAt).toBe(now - 23 * HOUR + DAY);
    const cutShort = await desktopRow(member.id, new Date(now - HOUR), new Date(now + HOUR));
    expect((await refresh(bearerOf(cutShort))).body.expiresAt).toBe(now + HOUR);
  });

  it("answers a session gone after the prelude's lookup as the prelude answers: account-ended for an account deactivated in the app, signed-out for a revocation (K3)", async () => {
    const changes: Array<[string, (id: string) => Promise<unknown>, object]> = [
      ["a deactivation", (id) => setAccountActive(db, null, id, false), ACCOUNT_ENDED],
      ["a revocation", (id) => revokeAllSessions(db, id), SIGNED_OUT],
    ];
    for (const [what, change, body] of changes) {
      const member = await account();
      const token = await signedIn(member);
      // The prelude reads the account (the session is live), then the change ends it, before the refresh's own lookup.
      hooks.getUser = { id: member.id, when: "after", run: async () => void (await change(member.id)) };
      const answer = await refresh(bearerOf(token));
      expect(hooks.getUser, `${what}: the change ran after the prelude's lookup`).toBeNull();
      expect({ status: answer.status, body: answer.body }, what).toEqual({ status: 401, body });
    }
  });

  it("answers 503 when the server cannot: its database, or its facts, failing; one line logged that names nobody", async () => {
    const member = await account();
    const token = await signedIn(member);
    for (const [what, arrange] of [
      ["the database cannot be opened", () => void (state.dbFails = true)],
      ["the server's facts cannot be read", () => void (state.factsFail = true)],
    ] as const) {
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      arrange();
      const answer = await refresh(bearerOf(token));
      state.dbFails = false;
      state.factsFail = false;
      expect({ status: answer.status, body: answer.body }, what).toEqual({ status: 503, body: UNAVAILABLE });
      expectOneStop(logged, "[desktop session] the snapshot stopped", [member.username, token], what);
      logged.mockRestore();
    }
    // The device kept its token: it still opens the refresh.
    expect((await refresh(bearerOf(token))).status).toBe(200);
  });
});

describe("the sign-out", () => {
  it("ends the device's own session: 200, its row gone with no note, its token refused everywhere after, and a repeat answers 200 again", async () => {
    const member = await account("normal", { picture: true });
    const token = await signedIn(member);
    const answer = await signOut(bearerOf(token));
    expect({ status: answer.status, body: answer.body }).toEqual({ status: 200, body: { ok: true } });
    expect(answer.headers).toMatchObject({ "content-type": "application/json", "cache-control": "no-store", pragma: "no-cache" });
    expect({ row: (await rowOf(token)) !== null, noted: await noted(token) }).toEqual({ row: false, noted: false });
    const action = await actionCall(bearerOf(token));
    const refreshed = await refresh(bearerOf(token));
    const image = await picture(member.id, bearerOf(token));
    expect({ action: [action.status, action.body], refresh: [refreshed.status, refreshed.body], picture: [image.status, image.length] }).toEqual({ action: [401, SIGNED_OUT], refresh: [401, SIGNED_OUT], picture: [401, 0] });
    const again = await signOut(bearerOf(token));
    expect({ status: again.status, body: again.body }).toEqual({ status: 200, body: { ok: true } });
  });

  it("answers 200 for any desktop bearer: an unknown token's, an expired session's (whose row goes too) and a noted one's (whose note stays); a website session's row never matches", async () => {
    const member = await account();
    const unknown = `d1.${randomBytes(32).toString("base64url")}`;
    expect((await signOut(bearerOf(unknown))).status).toBe(200);
    const expired = await desktopRow(member.id, new Date(Date.now() - 2 * DAY), new Date(Date.now() - DAY));
    expect((await signOut(bearerOf(expired))).status).toBe(200);
    expect(await rowOf(expired)).toBeNull();
    const revoked = await signedIn(member);
    await revokeAllSessions(db, member.id);
    expect((await signOut(bearerOf(revoked))).status).toBe(200);
    expect(await noted(revoked), "the revocation's note stays").toBe(true);
    // A website session's row under a desktop-shaped token (no code writes one) is not the desktop's to end.
    const crossed = `d1.${randomBytes(32).toString("base64url")}`;
    await db.insert(sessions).values({ userId: member.id, tokenHash: hashSessionToken(crossed), remember: false, userAgent: "", createdAt: new Date(), lastSeenAt: new Date(), expiresAt: new Date(Date.now() + HOUR), client: null });
    expect((await signOut(bearerOf(crossed))).status).toBe(200);
    expect(await rowOf(crossed)).not.toBeNull();
  });

  it("refuses a browser 403, a request without a desktop bearer 401 signed-out and a missing setup 503, each before the database; it reads no body and looks up no session", async () => {
    const member = await account();
    const token = await signedIn(member);
    const web = (await createSession(db, member.id)).token;
    const cases: Array<[string, Extra, boolean, number, object]> = [
      ["another site's Origin", { ...bearerOf(token), origin: "https://example.com" }, false, 403, { ok: false, error: "browser" }],
      ["Sec-Fetch-Site", { ...bearerOf(token), "sec-fetch-site": "cross-site" }, false, 403, { ok: false, error: "browser" }],
      ["no Authorization header", {}, false, 401, SIGNED_OUT],
      ["Bearer abc", { authorization: "Bearer abc" }, false, 401, SIGNED_OUT],
      ["a website session's token", bearerOf(web), false, 401, SIGNED_OUT],
      ["a missing production setup", bearerOf(token), true, 503, UNAVAILABLE],
    ];
    for (const [what, extra, setupMissing, status, body] of cases) {
      const opened = state.dbOpened;
      const answer = setupMissing ? await withoutSetup(() => signOut(extra)) : await signOut(extra);
      expect({ status: answer.status, body: answer.body, opened: state.dbOpened - opened }, what).toEqual({ status, body, opened: 0 });
    }
    expect(await rowOf(token), "the session refused a sign-out stays").not.toBeNull();
    // A sign-out that ends its session: its body is never read, no session is looked up and no cookie jar opened.
    // A stream with no queue: pulled only when something reads it.
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulled++;
          controller.enqueue(new TextEncoder().encode("{}"));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const [lookups, reads] = [state.authLookups, state.cookieReads];
    const request = new Request(END_URL, { method: "POST", headers: headersOf({ "content-type": "application/json", ...shell() }, bearerOf(token)), body, duplex: "half" } as RequestInit);
    const answer = await read(await signOutRoute(request));
    expect({ status: answer.status, pulled, lookups: state.authLookups - lookups, reads: state.cookieReads - reads }).toEqual({ status: 200, pulled: 0, lookups: 0, reads: 0 });
    expect(await rowOf(token)).toBeNull();
  });

  it("answers 503 when the database fails, logged as one line that names nobody, and the session stays", async () => {
    const member = await account();
    const token = await signedIn(member);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    state.dbFails = true;
    const answer = await signOut(bearerOf(token));
    state.dbFails = false;
    expect({ status: answer.status, body: answer.body }).toEqual({ status: 503, body: UNAVAILABLE });
    expectOneStop(logged, "[desktop session] sign-out stopped", [member.username, token], "the sign-out");
    expect(await rowOf(token)).not.toBeNull();
  });
});

describe("no leaks", () => {
  it("a token in the query opens nothing: the refresh, the action call and the sign-out answer 401, and the session stays", async () => {
    const member = await account();
    const token = await signedIn(member);
    const query = `?token=${encodeURIComponent(token)}`;
    const refreshed = await refresh({}, query);
    const action = await actionCall({}, "ownSocialLinksAction", [], query);
    const ended = await signOut({}, query);
    expect({ refresh: [refreshed.status, refreshed.body], action: [action.status, action.body], end: [ended.status, ended.body] }).toEqual({ refresh: [401, SIGNED_OUT], action: [401, SIGNED_OUT], end: [401, SIGNED_OUT] });
    expect(await rowOf(token)).not.toBeNull();
  });
});
