import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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
    - who asks is the bearer token alone: none, a malformed one, an expired or revoked session or a
      deactivated account's is 401; a cookie never opens the route or changes who asks, and no
      cookie jar is opened inside a desktop request;
    - a server in locked mode, a deployment missing its production setup and a failing database or
      session lookup answer 503; a failure logs its line and its error, never the token or the id.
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

import { format } from "node:util";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { playerCardBanners, userAvatars, users } from "@/server/db/schema";
import * as desktopAvatarRoute from "@/app/api/desktop/images/avatars/[userId]/route";
import * as desktopBannerRoute from "@/app/api/desktop/images/card-banners/[playerId]/route";
import { GET as cookieAvatarGet } from "@/app/api/avatars/[userId]/route";
import { GET as cookieBannerGet } from "@/app/api/card-banners/[playerId]/route";
import { SESSION_COOKIE } from "@/server/auth/session";
import { SESSION_MAX_AGE_MS } from "@/server/auth/config";
import { createSession, revokeSession } from "@/server/auth/sessions";
import { createPlayer, getOrCreateTeam, setTeamMember } from "@/server/repositories/team";
import { makeServedCopy } from "@/server/avatars/served-avatar";

type Kind = "avatar" | "banner";
type Viewer = "ace" | "mate" | "solo" | "owner" | "admin";

let handle: DbHandle;
const player: Record<string, string> = {};
const user: Record<string, string> = {};
/** Each viewer's session token, used as a cookie on the web's routes and as a bearer token on the desktop's. */
const token: Record<string, string> = {};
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
    token[a.name] = (await createSession(db, row!.id)).token;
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
        const fromWeb = await web(target.kind, target.id, token[viewer]!);
        const fromDesktop = await desktop(target.kind, target.id, bearer(token[viewer]!));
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
      const fromWeb = await web(kind, id, token.mate!, "");
      const fromDesktop = await desktop(kind, id, bearer(token.mate!), "");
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
        expectRefusal(await desktop(kind, id, bearer(token.owner!)), 404, `${kind} ${id}`);
        expect(state.dbOpened, `${kind} ${id}`).toBe(opened);
        expect((await web(kind, id, token.owner!)).status, `${kind} ${id}`).toBe(404);
      }
    }
  });

  it("are the bearer token's alone: none, a malformed one, or an ended session is signed out, before the database when there is no token", async () => {
    const expired = await createSession(handle.db, user.ace!, { now: new Date(Date.now() - SESSION_MAX_AGE_MS - 60_000) });
    const revoked = await createSession(handle.db, user.ace!);
    await revokeSession(handle.db, revoked.token);
    const [gone] = await handle.db.insert(users).values({ username: "gone_check", displayName: "Check gone", role: "player", setupCompletedAt: new Date() }).returning({ id: users.id });
    const goneSession = await createSession(handle.db, gone!.id);
    await handle.db.update(users).set({ isActive: false }).where(eq(users.id, gone!.id));
    const signedOut: Array<[string, Record<string, string>]> = [
      ["an expired session", bearer(expired.token)],
      ["a revoked session", bearer(revoked.token)],
      ["a deactivated account's session", bearer(goneSession.token)],
      ["a token that is no session", bearer(`s1.${"x".repeat(43)}`)],
      ["a token that is not a session's shape", bearer("abc")],
    ];
    const noToken: Array<[string, Record<string, string>]> = [
      ["no Authorization header", {}],
      ["another scheme", { authorization: `Basic ${btoa("ace_check:x")}` }],
      ["a token with a space in it", { authorization: `Bearer ${token.ace} x` }],
      ["a token with characters no token has", { authorization: `Bearer <${token.ace}>` }],
      ["an empty token", { authorization: "Bearer " }],
      ["a token over 512 characters", bearer(`s1.${"x".repeat(520)}`)],
    ];
    for (const kind of ["avatar", "banner"] as const) {
      const id = kind === "avatar" ? user.ace! : player.ace!;
      for (const [what, headers] of signedOut) expectRefusal(await desktop(kind, id, headers), 401, `${kind}: ${what}`);
      for (const [what, headers] of noToken) {
        const opened = state.dbOpened;
        expectRefusal(await desktop(kind, id, headers), 401, `${kind}: ${what}`);
        expect(state.dbOpened, `${kind}: ${what} is refused before the database is opened`).toBe(opened);
      }
      // The same member's live session is answered.
      expect((await desktop(kind, id, bearer(token.ace!))).status, kind).toBe(200);
    }
  });

  it("never take a cookie: a browser's session neither opens them nor changes who asks", async () => {
    for (const kind of ["avatar", "banner"] as const) {
      const solo = kind === "avatar" ? user.solo! : player.solo!;
      // A cookie-only request, with the Owner's session in the jar and on the request: signed out.
      state.cookies.set(SESSION_COOKIE, token.owner!);
      expectRefusal(await desktop(kind, solo, { cookie: `${SESSION_COOKIE}=${token.owner}` }), 401, `${kind}: a cookie alone`);
      // Mate's bearer token with the Owner's cookie: the answer is Mate's (not found), never the Owner's.
      state.cookies.set(SESSION_COOKIE, token.owner!);
      expectRefusal(await desktop(kind, solo, { ...bearer(token.mate!), cookie: `${SESSION_COOKIE}=${token.owner}` }), 404, `${kind}: Mate's token, the Owner's cookie`);
      // The web's route, with that cookie, is the Owner's.
      expect((await web(kind, solo, token.owner!)).status, kind).toBe(200);
    }
    // afterEach: no cookie jar was opened inside a desktop request; desktop(): none at all.
  });

  it("say the server is unavailable while it is locked, before any picture is read", async () => {
    state.locked = true;
    for (const kind of ["avatar", "banner"] as const) expectRefusal(await desktop(kind, kind === "avatar" ? user.ace! : player.ace!, bearer(token.ace!)), 503, kind);
  });

  it("say the server is unavailable while the deployment is missing its production setup, before any database is opened", async () => {
    const saved = { url: process.env.DATABASE_URL, secret: process.env.UNIIVERSE_AUTH_SECRET, password: process.env.UNIIVERSE_ACCESS_PASSWORD };
    delete process.env.DATABASE_URL;
    delete process.env.UNIIVERSE_AUTH_SECRET;
    delete process.env.UNIIVERSE_ACCESS_PASSWORD;
    try {
      for (const kind of ["avatar", "banner"] as const) {
        const opened = state.dbOpened;
        expectRefusal(await desktop(kind, kind === "avatar" ? user.ace! : player.ace!, bearer(token.ace!)), 503, kind);
        expect(state.dbOpened, kind).toBe(opened);
      }
    } finally {
      for (const [key, value] of [["DATABASE_URL", saved.url], ["UNIIVERSE_AUTH_SECRET", saved.secret], ["UNIIVERSE_ACCESS_PASSWORD", saved.password]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
    expect((await desktop("avatar", user.ace!, bearer(token.ace!))).status).toBe(200);
  });

  it("say the server is unavailable when the database or the session's lookup fails before the picture, and log only the failure with its digest", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      for (const [failing, message] of [["dbFails", "The database is not answering"], ["authFails", "The session's lookup failed"]] as const) {
        state[failing] = true;
        for (const [kind, id, line] of [["avatar", user.ace!, "[desktop image] the request stopped before its picture (digest "], ["banner", player.ace!, "[desktop image] the request stopped before its banner (digest "]] as const) {
          const what = `${kind}: ${message}`;
          logged.mockClear();
          expectRefusal(await desktop(kind, id, bearer(token.ace!)), 503, what);
          expect(logged, what).toHaveBeenCalledTimes(1);
          const call = logged.mock.calls[0]!;
          // The line, then the error that stopped the request, and nothing else.
          expect(call, what).toHaveLength(2);
          expect(String(call[0]), what).toMatch(new RegExp(`^${line.replace(/[[\]()]/g, "\\$&")}\\d+\\):$`));
          expect(call[1], what).toBeInstanceOf(Error);
          expect((call[1] as Error).message, what).toBe(message);
          // Never the token or the id it asked for, in what console.error prints: there an Error, a
          // Request or its headers print in full, where JSON.stringify would show each as {}.
          const printed = format(...call);
          expect(printed, what).not.toContain(token.ace!);
          expect(printed, what).not.toContain(id);
        }
        state[failing] = false;
      }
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
