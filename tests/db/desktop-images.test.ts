import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";

/*
  The desktop's member pictures on the server (src/app/api/desktop/images/avatars/[userId] and
  card-banners/[playerId]): who is asking comes from the prelude every desktop session endpoint
  shares (src/server/desktop/session-call.ts), and the picture, with who may see it, from the web's
  own route bodies (src/server/member-image-response.ts). With real routes on a real database:
    - for every kind of viewer the web's cookie routes tell apart, the desktop route gives the
      cookie route's own answer: the same status, and for a picture the same type, headers and
      bytes. A refusal is its status alone, with an empty body;
    - who asks is the desktop bearer token alone ("Bearer d1.<43 characters>", a desktop session's
      row: docs/2.0/PLAN.md, phase 8): none, a malformed one, a website session's (live or not), an
      expired or ended desktop session or a deactivated account's is 401, and a token whose
      account ended through the app gets that same empty 401 (the shell never acts on a picture's
      401); a cookie never opens the route or changes who asks, and no cookie jar is opened inside a
      desktop request;
    - a browser (an Origin or Sec-Fetch-Site header) is refused 403, before the database is opened;
    - the certification account's session (PLAN-phase8 8z) is refused every picture and banner with
      the prelude's empty 403, before the picture is read, and the responder behind the prelude
      (member-image-response.ts) answers it an empty 404 on its own;
    - a server in locked mode, a deployment missing its production setup, and the database failing,
      in the session's lookup or as the picture is read, answer 503. A failure logs one line, with
      its digest and its code (a SQLSTATE, or the error's kind), never its message: the tests make
      the driver fail for real (drizzle's own errors, whose message carries the query's ids) and
      check what console.error prints for the token, its hash and every member's id.
  Next.js cookies and the cache are replaced by small fakes, as in desktop-actions.test.ts. The
  pictures are made up for the test.
*/

const state = vi.hoisted(() => ({
  db: null as unknown,
  dbFails: false,
  /** Every call to getAppDb: the refusals that come before the database never make one. */
  dbOpened: 0,
  locked: false,
  /** The session's lookup fails after the database opened. */
  authFails: false,
  cookies: new Map<string, string>(),
  /** Every cookie jar opened, inside a desktop request or not. */
  cookieReads: 0,
  /** Cookie jars opened inside a desktop request: none may be (afterEach). */
  desktopCookieReads: 0,
}));

vi.mock("@/server/bootstrap", () => ({
  getAppDb: async () => {
    state.dbOpened++;
    if (state.dbFails) throw new Error("The database is not answering");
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
// Locked mode as the session's lookup reports it. The prelude checks the production setup itself
// first (the test below), so a server whose state changes between the two is the only way to reach it.
// And the lookup failing, as a query to a database that stops answering would.
vi.mock("@/server/auth/session", async (original) => {
  const real = await original<typeof import("@/server/auth/session")>();
  return {
    ...real,
    getAuthState: (db: Parameters<typeof real.getAuthState>[0]) =>
      state.authFails ? Promise.reject(new Error("The session's lookup failed")) : state.locked ? Promise.resolve({ mode: "locked" as const, session: null }) : real.getAuthState(db),
  };
});

import { randomBytes } from "node:crypto";
import { format } from "node:util";
import { eq, sql } from "drizzle-orm";
import sharp from "sharp";
import { playerCardBanners, sessions, userAvatars, users } from "@/server/db/schema";
import * as desktopAvatarRoute from "@/app/api/desktop/images/avatars/[userId]/route";
import * as desktopBannerRoute from "@/app/api/desktop/images/card-banners/[playerId]/route";
import { GET as cookieAvatarGet } from "@/app/api/avatars/[userId]/route";
import { GET as cookieBannerGet } from "@/app/api/card-banners/[playerId]/route";
import { SESSION_COOKIE } from "@/server/auth/session";
import { SESSION_MAX_AGE_MS } from "@/server/auth/config";
import { accountEnded, createSession, endDesktopSession, hashSessionToken, revokeSession } from "@/server/auth/sessions";
import { setAccountActive } from "@/server/auth/account-admin";
import { createPlayer, getOrCreateTeam, setTeamMember } from "@/server/repositories/team";
import { makeServedCopy } from "@/server/avatars/served-avatar";
import { runDesktopSessionCall } from "@/server/desktop/session-call";
import { avatarImageResponse, cardBannerImageResponse } from "@/server/member-image-response";
import { createCertificationAccount, openCertificationWindow } from "@/server/auth/certification-account";
import { deleteAccount } from "@/server/auth/account-admin";
import { sessionFromUser } from "@/server/auth/session-record";
import { getUser } from "@/server/repositories/users";
import { notFound, redirect } from "next/navigation";

type Kind = "avatar" | "banner";
type Viewer = "ace" | "mate" | "solo" | "owner" | "admin";

let handle: DbHandle;
const player: Record<string, string> = {};
const user: Record<string, string> = {};
/** Each viewer's website session token, the cookie on the web's routes. */
const webToken: Record<string, string> = {};
/** Each viewer's desktop session token ("d1.", a row marked 'desktop'), the bearer token on the desktop's routes. */
const desktopToken: Record<string, string> = {};
const stored: Record<string, Buffer> = {};
const env: Record<string, string | undefined> = {};
const MISSING = "00000000-0000-4000-8000-000000000000";

interface Answer {
  status: number;
  headers: Array<[string, string]>;
  bytes: Buffer;
}

async function read(response: Response): Promise<Answer> {
  return { status: response.status, headers: [...response.headers].sort(([a], [b]) => a.localeCompare(b)), bytes: Buffer.from(await response.arrayBuffer()) };
}

const path = (kind: Kind, id: string, query: string) => `${kind === "avatar" ? "avatars" : "card-banners"}/${id}${query}`;
/** A route's parameters: each route reads its own (userId or playerId). */
const params = (id: string) => ({ params: Promise.resolve({ userId: id, playerId: id }) });

/** The web's route, with a browser that holds `browserToken` as its session cookie (or none). */
async function web(kind: Kind, id: string, browserToken: string | null, query = "?v=1"): Promise<Answer> {
  state.cookies.clear();
  if (browserToken) state.cookies.set(SESSION_COOKIE, browserToken);
  const request = new Request(`http://localhost/api/${path(kind, id, query)}`);
  const response = kind === "avatar" ? await cookieAvatarGet(request, params(id)) : await cookieBannerGet(request, params(id));
  state.cookies.clear();
  return read(response);
}

/** The desktop's route, as the shell asks: GET with these headers. It opens no cookie jar, whatever the jar holds. */
async function desktop(kind: Kind, id: string, headers: Record<string, string>, query = "?v=1"): Promise<Answer> {
  const request = new Request(`http://localhost/api/desktop/images/${path(kind, id, query)}`, { headers });
  const before = state.cookieReads;
  const response = kind === "avatar" ? await desktopAvatarRoute.GET(request, params(id)) : await desktopBannerRoute.GET(request, params(id));
  expect(state.cookieReads, "cookie jars opened by the desktop's route").toBe(before);
  return read(response);
}

const bearer = (value: string) => ({ authorization: `Bearer ${value}` });

/** A made-up picture: a plain square (or banner) of one colour, as a PNG. */
const picture = (width: number, height: number, r: number, g: number, b: number) => sharp({ create: { width, height, channels: 3, background: { r, g, b } } }).png().toBuffer();

function expectRefusal(answer: Answer, status: number, what: string) {
  expect(answer.status, what).toBe(status);
  expect(answer.bytes.length, `${what}: an empty body`).toBe(0);
  expect(answer.headers.find(([name]) => name === "content-type"), `${what}: no content type`).toBeUndefined();
}

/**
 * desktop(), as Next serves the route: a handler that throws is answered with an empty 500, and
 * Next logs what it threw in full, with console.error (onRequestError in
 * next/dist/server/route-modules/route-module.js, called from next/dist/build/templates/app-route.js).
 */
async function servedByNext(kind: Kind, id: string, headers: Record<string, string>): Promise<Answer> {
  const request = new Request(`http://localhost/api/desktop/images/${path(kind, id, "?v=1")}`, { headers });
  const before = state.cookieReads;
  const handler = kind === "avatar" ? desktopAvatarRoute.GET : desktopBannerRoute.GET;
  const response = await handler(request, params(id)).catch((error: unknown) => {
    console.error(error);
    return new Response(null, { status: 500 });
  });
  expect(state.cookieReads, "cookie jars opened by the desktop's route").toBe(before);
  return read(response);
}

/**
 * Runs `check` with a table or a column of the real database renamed, so the query that reads it
 * fails in the driver as a real failure does (drizzle's DrizzleQueryError, whose message is the
 * query and its parameters, with the driver's error as its cause), and renames it back afterwards,
 * whatever happened.
 */
async function withRenamed<T>(rename: string, back: string, check: () => Promise<T>): Promise<T> {
  await handle.db.execute(sql.raw(rename));
  try {
    return await check();
  } finally {
    await handle.db.execute(sql.raw(back));
  }
}

/** Which of the made-up members' tokens (of both kinds), token hashes and ids `printed` holds, by label. */
function namedIn(printed: string): string[] {
  const names: Array<[string, string]> = [];
  for (const [kind, tokens] of [["website", webToken], ["desktop", desktopToken]] as const) {
    for (const [who, value] of Object.entries(tokens)) names.push([`${who}'s ${kind} token`, value], [`${who}'s ${kind} token hash`, hashSessionToken(value)]);
  }
  for (const [who, value] of Object.entries(user)) names.push([`${who}'s account id`, value]);
  for (const [who, value] of Object.entries(player)) names.push([`${who}'s player id`, value]);
  return names.filter(([, value]) => printed.includes(value)).map(([label]) => label);
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A request that stopped: 503 with an empty body, and one line logged, `line` with the error's
 * digest and `code`, the failure's code, and nothing of the error besides. What is checked is what
 * console.error prints, where an Error, a Request or its headers print in full (JSON.stringify
 * would show each as {}): no token, no token's hash, and no member's id.
 */
function expectStopped(answer: Answer, logged: MockInstance<typeof console.error>, line: string, code: string, what: string) {
  const printed = logged.mock.calls.map((call) => format(...call));
  // The status and what the log names, side by side, so a failure shows both.
  expect({ status: answer.status, named: namedIn(printed.join("\n")) }, what).toEqual({ status: 503, named: [] });
  expectRefusal(answer, 503, what);
  expect(logged.mock.calls.map((call) => call.length), `${what}: one line, one argument`).toEqual([1]);
  expect(printed[0], what).toMatch(new RegExp(`^${escaped(line)} \\(digest \\d+\\): ${code}$`));
}

beforeAll(async () => {
  for (const key of ["UNIIVERSE_REQUIRE_AUTH", "DATABASE_URL", "UNIIVERSE_AUTH_SECRET", "UNIIVERSE_ACCESS_PASSWORD"]) env[key] = process.env[key];
  // As deployed: accounts required and set up, so the web's route has no local owner to fall back on.
  process.env.UNIIVERSE_REQUIRE_AUTH = "true";
  process.env.DATABASE_URL = process.env.DATABASE_URL || "postgres://test-only";
  process.env.UNIIVERSE_AUTH_SECRET = "test-secret-0123456789abcdef0123456789";
  handle = await testDb();
  state.db = handle.db;
  const db = handle.db;
  const teamId = (await getOrCreateTeam(db)).id;
  // Ace and Mate are team members; Solo's profile is for personal use.
  for (const name of ["ace", "mate", "solo"]) player[name] = (await createPlayer(db, teamId, { displayName: `Check ${name}`, primaryRole: "MID", primaryPool: [] })).id;
  await setTeamMember(db, teamId, player.solo!, false);
  // The Owner and an administrator have no profile.
  const accounts: Array<{ name: Viewer; role: "owner" | "player"; playerId: string | null; isAdmin?: boolean }> = [
    { name: "owner", role: "owner", playerId: null },
    { name: "admin", role: "player", playerId: null, isAdmin: true },
    { name: "ace", role: "player", playerId: player.ace! },
    { name: "mate", role: "player", playerId: player.mate! },
    { name: "solo", role: "player", playerId: player.solo! },
  ];
  for (const a of accounts) {
    const [row] = await db.insert(users).values({ username: `${a.name}_check`, displayName: `Check ${a.name}`, role: a.role, playerId: a.playerId, isAdmin: a.isAdmin ?? false, setupCompletedAt: new Date() }).returning({ id: users.id });
    user[a.name] = row!.id;
    webToken[a.name] = (await createSession(db, row!.id)).token;
    desktopToken[a.name] = (await createSession(db, row!.id, { client: "desktop" })).token;
  }
  // Pictures: Ace's, Solo's and the Owner's (an account without a profile); Mate has none.
  stored.avatarAce = await picture(320, 320, 200, 40, 90);
  stored.avatarSolo = await picture(320, 320, 20, 160, 90);
  stored.avatarOwner = await picture(320, 320, 30, 60, 220);
  await db.insert(userAvatars).values([
    { userId: user.ace!, contentType: "image/png", data: stored.avatarAce },
    { userId: user.solo!, contentType: "image/png", data: stored.avatarSolo },
    { userId: user.owner!, contentType: "image/png", data: stored.avatarOwner },
  ]);
  // Banners: Ace's and Solo's; Mate has none.
  stored.bannerAce = await picture(640, 320, 240, 200, 40);
  stored.bannerSolo = await picture(640, 320, 90, 30, 30);
  await db.insert(playerCardBanners).values([
    { playerId: player.ace!, contentType: "image/png", data: stored.bannerAce },
    { playerId: player.solo!, contentType: "image/png", data: stored.bannerSolo },
  ]);
});
afterAll(async () => {
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await handle.close();
});
beforeEach(() => {
  state.cookies.clear();
  state.dbFails = false;
  state.authFails = false;
  state.locked = false;
  state.desktopCookieReads = 0;
});
afterEach(() => {
  // Nothing a desktop request runs reads a cookie: no cookie decides who is asking, or anything else.
  expect(state.desktopCookieReads, "cookie jars opened inside a desktop request").toBe(0);
});

describe("the desktop's member pictures", () => {
  it("answer each viewer exactly as the web's routes answer the same member: who may see a picture, its type, headers and bytes", async () => {
    // What each viewer may see (mayOpenProfile and the personal-use rule): Solo's pictures only Solo and the administrators.
    const targets: Array<{ name: string; kind: Kind; id: string; seen: Viewer[] }> = [
      { name: "Ace's picture (a team member's)", kind: "avatar", id: user.ace!, seen: ["ace", "mate", "solo", "owner", "admin"] },
      { name: "Solo's picture (a personal-use player's account)", kind: "avatar", id: user.solo!, seen: ["solo", "owner", "admin"] },
      { name: "the Owner's picture (an account without a profile)", kind: "avatar", id: user.owner!, seen: ["ace", "mate", "solo", "owner", "admin"] },
      { name: "Mate's picture (none uploaded)", kind: "avatar", id: user.mate!, seen: [] },
      { name: "an account that does not exist", kind: "avatar", id: MISSING, seen: [] },
      { name: "Ace's banner (a team member's)", kind: "banner", id: player.ace!, seen: ["ace", "mate", "solo", "owner", "admin"] },
      { name: "Solo's banner (a personal-use profile)", kind: "banner", id: player.solo!, seen: ["solo", "owner", "admin"] },
      { name: "Mate's banner (none uploaded)", kind: "banner", id: player.mate!, seen: [] },
      { name: "a profile that does not exist", kind: "banner", id: MISSING, seen: [] },
    ];
    const served = new Map<string, Buffer>();
    for (const target of targets) {
      for (const viewer of ["ace", "mate", "solo", "owner", "admin"] as const) {
        const what = `${target.name}, seen by ${viewer}`;
        const fromWeb = await web(target.kind, target.id, webToken[viewer]!);
        const fromDesktop = await desktop(target.kind, target.id, bearer(desktopToken[viewer]!));
        expect(fromDesktop.status, what).toBe(fromWeb.status);
        if (target.seen.includes(viewer)) {
          expect(fromWeb.status, what).toBe(200);
          // The same answer, header for header and byte for byte.
          expect(fromDesktop.headers, what).toEqual(fromWeb.headers);
          expect(fromDesktop.bytes.equals(fromWeb.bytes), `${what}: the same bytes`).toBe(true);
          const headers = Object.fromEntries(fromDesktop.headers);
          expect(headers["content-type"], what).toMatch(/^image\/(png|webp)$/);
          expect(headers).toMatchObject({ "content-length": String(fromDesktop.bytes.length), "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'" });
          // Every viewer is sent the same picture.
          const first = served.get(target.name);
          if (first) expect(fromDesktop.bytes.equals(first), `${what}: the picture every viewer gets`).toBe(true);
          else served.set(target.name, fromDesktop.bytes);
        } else {
          // Not found, as for a picture that does not exist: the web says so, the desktop answers the status alone.
          expect(fromWeb.status, what).toBe(404);
          expect(fromWeb.bytes.toString(), what).toBe("Not found");
          expectRefusal(fromDesktop, 404, what);
        }
      }
    }
    // A banner is sent as stored; a picture as the screen-sized copy of the stored one (server/avatars/served-avatar.ts).
    expect(served.get("Ace's banner (a team member's)")!.equals(stored.bannerAce!)).toBe(true);
    expect(served.get("Solo's banner (a personal-use profile)")!.equals(stored.bannerSolo!)).toBe(true);
    for (const [name, original] of [["Ace's picture (a team member's)", stored.avatarAce!], ["Solo's picture (a personal-use player's account)", stored.avatarSolo!], ["the Owner's picture (an account without a profile)", stored.avatarOwner!]] as const) {
      expect(served.get(name)!.equals((await makeServedCopy({ contentType: "image/png", data: original })).data), name).toBe(true);
    }
    expect(new Set([...served.values()].map((b) => b.toString("base64"))).size).toBe(served.size);
  });

  it("answer an unversioned address as the web does: the browser checks again each time", async () => {
    for (const [kind, id] of [["avatar", user.ace!], ["banner", player.ace!]] as const) {
      const fromWeb = await web(kind, id, webToken.mate!, "");
      const fromDesktop = await desktop(kind, id, bearer(desktopToken.mate!), "");
      expect(fromDesktop.status, kind).toBe(200);
      expect(fromDesktop.headers, kind).toEqual(fromWeb.headers);
      expect(Object.fromEntries(fromDesktop.headers)["cache-control"], kind).toBe("private, no-cache");
      expect(fromDesktop.bytes.equals(fromWeb.bytes), kind).toBe(true);
    }
  });

  it("refuse a malformed id as not found, before the database is opened, as the web does", async () => {
    for (const kind of ["avatar", "banner"] as const) {
      for (const id of ["not-a-uuid", "../../etc/passwd", `${MISSING}x`]) {
        const opened = state.dbOpened;
        expectRefusal(await desktop(kind, id, bearer(desktopToken.owner!)), 404, `${kind} ${id}`);
        expect(state.dbOpened, `${kind} ${id}`).toBe(opened);
        expect((await web(kind, id, webToken.owner!)).status, `${kind} ${id}`).toBe(404);
      }
    }
  });

  it("are the desktop bearer token's alone: none, a malformed one, a website session's, or an ended desktop session is signed out, before the database when there is no desktop token", async () => {
    const expired = await createSession(handle.db, user.ace!, { client: "desktop", now: new Date(Date.now() - SESSION_MAX_AGE_MS - 60_000) });
    const ended = await createSession(handle.db, user.ace!, { client: "desktop" });
    // The website's sign-out never ends a desktop session; the desktop's own does.
    await revokeSession(handle.db, ended.token);
    expect((await desktop("avatar", user.ace!, bearer(ended.token))).status, "a desktop session after the website's sign-out").toBe(200);
    expect(await endDesktopSession(handle.db, ended.token)).toBe(1);
    const [gone] = await handle.db.insert(users).values({ username: "gone_check", displayName: "Check gone", role: "player", setupCompletedAt: new Date() }).returning({ id: users.id });
    const goneSession = await createSession(handle.db, gone!.id, { client: "desktop" });
    // Deactivated in SQL: no note, so today's answer.
    await handle.db.update(users).set({ isActive: false }).where(eq(users.id, gone!.id));
    // A desktop token whose row is a website session's (client NULL), as rows made by hand could be: no desktop session.
    const unmarked = await createSession(handle.db, user.ace!, { client: "desktop" });
    await handle.db.update(sessions).set({ client: null }).where(eq(sessions.tokenHash, hashSessionToken(unmarked.token)));
    const signedOut: Array<[string, Record<string, string>]> = [
      ["an expired session", bearer(expired.token)],
      ["an ended session", bearer(ended.token)],
      ["a deactivated account's session", bearer(goneSession.token)],
      ["a desktop token that is no session", bearer(`d1.${randomBytes(32).toString("base64url")}`)],
      ["a desktop token whose row is a website session's", bearer(unmarked.token)],
    ];
    const noToken: Array<[string, Record<string, string>]> = [
      ["no Authorization header", {}],
      ["another scheme", { authorization: `Basic ${btoa("ace_check:x")}` }],
      ["the scheme in another case", { authorization: `bearer ${desktopToken.ace}` }],
      ["a token with a space in it", { authorization: `Bearer ${desktopToken.ace} x` }],
      ["a token with characters no token has", { authorization: `Bearer <${desktopToken.ace}>` }],
      ["an empty token", { authorization: "Bearer " }],
      // A live website session's token is no desktop session (docs/2.0/PLAN.md §8, the bearer row).
      ["a website session's live token", bearer(webToken.ace!)],
      ["a website session's shape with no session", bearer(`s1.${"x".repeat(43)}`)],
      ["a token that is not a session's shape", bearer("abc")],
      ["a token over 512 characters", bearer(`d1.${"x".repeat(520)}`)],
    ];
    for (const kind of ["avatar", "banner"] as const) {
      const id = kind === "avatar" ? user.ace! : player.ace!;
      for (const [what, headers] of signedOut) expectRefusal(await desktop(kind, id, headers), 401, `${kind}: ${what}`);
      for (const [what, headers] of noToken) {
        const opened = state.dbOpened;
        expectRefusal(await desktop(kind, id, headers), 401, `${kind}: ${what}`);
        expect(state.dbOpened, `${kind}: ${what} is refused before the database is opened`).toBe(opened);
      }
      // The same member's live desktop session is answered.
      expect((await desktop(kind, id, bearer(desktopToken.ace!))).status, kind).toBe(200);
    }
  });

  it("answer a token whose account ended through the app with the same empty 401 as any ended session: the shell never acts on a picture's 401", async () => {
    // The action call words this 401 "account-ended" (desktop-actions.test.ts); a picture's refusal is its status alone.
    const [ended] = await handle.db.insert(users).values({ username: "ended_check", displayName: "Check ended", role: "player", setupCompletedAt: new Date() }).returning({ id: users.id });
    const session = await createSession(handle.db, ended!.id, { client: "desktop" });
    expect((await desktop("avatar", user.ace!, bearer(session.token))).status).toBe(200);
    await setAccountActive(handle.db, user.owner!, ended!.id, false);
    expect(await accountEnded(handle.db, session.token)).toBe(true);
    for (const [kind, id] of [["avatar", user.ace!], ["banner", player.ace!]] as const) expectRefusal(await desktop(kind, id, bearer(session.token)), 401, `${kind}: the account ended`);
    // A plain reactivation withdraws the account's end; the session is still over.
    await setAccountActive(handle.db, user.owner!, ended!.id, true);
    expect(await accountEnded(handle.db, session.token)).toBe(false);
    for (const [kind, id] of [["avatar", user.ace!], ["banner", player.ace!]] as const) expectRefusal(await desktop(kind, id, bearer(session.token)), 401, `${kind}: reactivated`);
  });

  it("refuse a browser with an empty 403, whatever it carries, before the database is opened", async () => {
    const browsers: Record<string, string>[] = [{ origin: "https://evil.example" }, { origin: "http://localhost" }, { origin: "null" }, { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-origin" }, { "sec-fetch-site": "none" }];
    for (const [kind, id] of [["avatar", user.ace!], ["banner", player.ace!]] as const) {
      for (const browser of browsers) {
        const carried: Record<string, string>[] = [bearer(desktopToken.ace!), {}, { cookie: `${SESSION_COOKIE}=${webToken.ace}` }];
        for (const credentials of carried) {
          const what = `${kind}: ${JSON.stringify(browser)} ${Object.keys(credentials).join(",") || "nothing"}`;
          const opened = state.dbOpened;
          expectRefusal(await desktop(kind, id, { ...browser, ...credentials }), 403, what);
          expect(state.dbOpened, what).toBe(opened);
        }
      }
      // Node's fetch sends Sec-Fetch-Mode, which says nothing about a browser.
      expect((await desktop(kind, id, { ...bearer(desktopToken.ace!), "sec-fetch-mode": "no-cors" })).status, kind).toBe(200);
    }
  });

  it("refuse the certification account's session a real member's picture and banner, and its own, with the prelude's empty 403; the responder alone answers it an empty 404", async () => {
    const db = handle.db;
    const actor = { userId: user.owner!, username: "owner_check" };
    const { userId } = await createCertificationAccount(db, actor);
    try {
      await openCertificationWindow(db, actor);
      const token = (await createSession(db, userId, { client: "desktop" })).token;
      const targets: Array<[string, Kind, string]> = [
        ["Ace's picture (a team member's)", "avatar", user.ace!],
        ["the Owner's picture", "avatar", user.owner!],
        ["its own picture (none)", "avatar", userId],
        ["Ace's banner (a team member's)", "banner", player.ace!],
      ];
      for (const [what, kind, id] of targets) {
        // The web's route, for the same viewer's members, would show Ace's: the refusal is the account's alone.
        expectRefusal(await desktop(kind, id, bearer(token)), 403, what);
      }
      const session = sessionFromUser((await getUser(db, userId))!);
      expect(session.certification).toBe(true);
      const request = () => new Request("http://localhost/api/desktop/images/x?v=1");
      for (const [what, response] of [
        ["Ace's picture", await avatarImageResponse(db, session, user.ace!, request())],
        ["the Owner's picture", await avatarImageResponse(db, session, user.owner!, request())],
        ["Ace's banner", await cardBannerImageResponse(db, session, player.ace!, request())],
      ] as const) {
        expectRefusal(await read(response), 404, `${what}, from the responder alone`);
      }
    } finally {
      await deleteAccount(db, null, userId);
    }
  });

  it("never take a cookie: a browser's session neither opens them nor changes who asks", async () => {
    for (const kind of ["avatar", "banner"] as const) {
      const solo = kind === "avatar" ? user.solo! : player.solo!;
      // A cookie-only request, with the Owner's session in the jar and on the request: signed out.
      state.cookies.set(SESSION_COOKIE, webToken.owner!);
      expectRefusal(await desktop(kind, solo, { cookie: `${SESSION_COOKIE}=${webToken.owner}` }), 401, `${kind}: a cookie alone`);
      // Mate's bearer token with the Owner's cookie: the answer is Mate's (not found), never the Owner's.
      state.cookies.set(SESSION_COOKIE, webToken.owner!);
      expectRefusal(await desktop(kind, solo, { ...bearer(desktopToken.mate!), cookie: `${SESSION_COOKIE}=${webToken.owner}` }), 404, `${kind}: Mate's token, the Owner's cookie`);
      // The web's route, with that cookie, is the Owner's.
      expect((await web(kind, solo, webToken.owner!)).status, kind).toBe(200);
    }
    // afterEach: no cookie jar was opened inside a desktop request; desktop(): none at all.
  });

  it("say the server is unavailable while it is locked, before any picture is read", async () => {
    state.locked = true;
    for (const kind of ["avatar", "banner"] as const) expectRefusal(await desktop(kind, kind === "avatar" ? user.ace! : player.ace!, bearer(desktopToken.ace!)), 503, kind);
  });

  it("say the server is unavailable while the deployment is missing its production setup, before any database is opened", async () => {
    const saved = { url: process.env.DATABASE_URL, secret: process.env.UNIIVERSE_AUTH_SECRET, password: process.env.UNIIVERSE_ACCESS_PASSWORD };
    delete process.env.DATABASE_URL;
    delete process.env.UNIIVERSE_AUTH_SECRET;
    delete process.env.UNIIVERSE_ACCESS_PASSWORD;
    try {
      for (const kind of ["avatar", "banner"] as const) {
        const opened = state.dbOpened;
        expectRefusal(await desktop(kind, kind === "avatar" ? user.ace! : player.ace!, bearer(desktopToken.ace!)), 503, kind);
        expect(state.dbOpened, kind).toBe(opened);
      }
    } finally {
      for (const [key, value] of [["DATABASE_URL", saved.url], ["UNIIVERSE_AUTH_SECRET", saved.secret], ["UNIIVERSE_ACCESS_PASSWORD", saved.password]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
    expect((await desktop("avatar", user.ace!, bearer(desktopToken.ace!))).status).toBe(200);
  });

  it("say the server is unavailable when the database or the session's lookup fails before the picture, and log one line: its digest and the error's kind, never its message", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      for (const [failing, message] of [["dbFails", "The database is not answering"], ["authFails", "The session's lookup failed"]] as const) {
        state[failing] = true;
        for (const [kind, id, line] of [["avatar", user.ace!, "[desktop image] the request stopped before its picture"], ["banner", player.ace!, "[desktop image] the request stopped before its banner"]] as const) {
          const what = `${kind}: ${message}`;
          logged.mockClear();
          // An error with no code is logged by its kind: its message, which a real failure fills
          // with the query and its parameters, never (the next two tests).
          expectStopped(await desktop(kind, id, bearer(desktopToken.ace!)), logged, line, "Error", what);
          expect(format(...logged.mock.calls[0]!), what).not.toContain(message);
        }
        state[failing] = false;
      }
    } finally {
      logged.mockRestore();
    }
  });

  it("say the server is unavailable when the session's lookup fails in the database, and log its code alone, never the member's id the query was given", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      // The session is found by its token's hash (the sessions table), then the account's row
      // cannot be read (getUser, by the member's id): a column of it renamed. The failure is the
      // driver's, and its query's parameter is Ace's account id, the id Ace asks for their own
      // picture by, the commonest request; the banner's request fails the same way.
      for (const [kind, id, line] of [["avatar", user.ace!, "[desktop image] the request stopped before its picture"], ["banner", player.ace!, "[desktop image] the request stopped before its banner"]] as const) {
        const what = `${kind}: the account's row unreadable`;
        logged.mockClear();
        const answer = await withRenamed("alter table users rename column display_name to display_name_gone", "alter table users rename column display_name_gone to display_name", () => servedByNext(kind, id, bearer(desktopToken.ace!)));
        // 42703: undefined_column.
        expectStopped(answer, logged, line, "42703", what);
      }
    } finally {
      logged.mockRestore();
    }
    // Renamed back, Ace is answered again.
    expect((await desktop("avatar", user.ace!, bearer(desktopToken.ace!))).status).toBe(200);
  });

  it("say the server is unavailable when the database fails as the picture is read, and log its code alone, never the id the query was given", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      // Ace asks for their own picture and their own banner. The session's lookup passes; then the
      // picture's own read fails in the driver, its table renamed, with the requested id among the
      // query's parameters: the picture is read by the account's id, the banner by the player's.
      for (const [kind, id, table, line] of [
        ["avatar", user.ace!, "user_avatars", "[desktop image] the request stopped before its picture"],
        ["banner", player.ace!, "player_card_banners", "[desktop image] the request stopped before its banner"],
      ] as const) {
        const what = `${kind}: ${table} unreadable`;
        logged.mockClear();
        const answer = await withRenamed(`alter table ${table} rename to ${table}_gone`, `alter table ${table}_gone rename to ${table}`, () => servedByNext(kind, id, bearer(desktopToken.ace!)));
        // 42P01: undefined_table.
        expectStopped(answer, logged, line, "42P01", what);
      }
    } finally {
      logged.mockRestore();
    }
    // Renamed back, both are served again.
    for (const [kind, id] of [["avatar", user.ace!], ["banner", player.ace!]] as const) expect((await desktop(kind, id, bearer(desktopToken.ace!))).status, kind).toBe(200);
  });

  it("leave Next's own control flow in the work to Next: the prelude answers failures, not a notFound() or a redirect()", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      for (const [what, work, digest] of [
        ["notFound()", () => notFound(), /^NEXT_HTTP_ERROR_FALLBACK;404$/],
        ["redirect()", () => redirect("/players"), /^NEXT_REDIRECT;/],
      ] as const) {
        const request = new Request("http://localhost/api/desktop/images/avatars/x", { headers: bearer(desktopToken.ace!) });
        const call = runDesktopSessionCall(request, async () => work(), (status) => new Response(null, { status }), "[desktop image] the request stopped before its picture");
        // Rejected with Next's own error, which Next answers (404, or the redirect), as it did before the prelude caught failures.
        await expect(call, what).rejects.toMatchObject({ digest: expect.stringMatching(digest) });
      }
      expect(logged).not.toHaveBeenCalled();
    } finally {
      logged.mockRestore();
    }
  });

  it("are GET only and never prerendered", () => {
    for (const route of [desktopAvatarRoute, desktopBannerRoute]) {
      expect(Object.keys(route).sort()).toEqual(["GET", "dynamic"]);
      expect(route.dynamic).toBe("force-dynamic");
    }
  });
});
