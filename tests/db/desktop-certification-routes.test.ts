import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";

/*
  Every route under src/app/api/desktop/, called with the certification account's desktop token
  (ADR 0021's D2; docs/2.0/PLAN.md, phase 8, 8z). The shared prelude refuses that session 403 before
  a route's work (src/server/desktop/session-call.ts), unless the route lets it through
  (src/app/desktop-routes.test.ts, CERTIFICATION_ALLOWED); each route's answer is listed here with
  why, and a route or method this test does not list fails it until it is. Each call gets a token of
  its own, so the sign-out ending its own session changes no other answer. The routes are the real
  handlers, found on disk, on a real database. The account is synthetic, its password never read,
  and nothing printed holds a token.
*/

const state = vi.hoisted(() => ({ db: null as unknown, cookies: new Map<string, string>() }));

vi.mock("@/server/bootstrap", () => ({ getAppDb: async () => state.db }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (state.cookies.has(name) ? { name, value: state.cookies.get(name)! } : undefined),
    getAll: () => [...state.cookies].map(([name, value]) => ({ name, value })),
    has: (name: string) => state.cookies.has(name),
    set: (name: string, value: string) => void state.cookies.set(name, value),
    delete: (name: string) => void state.cookies.delete(name),
  }),
  headers: async () => new Headers({ "user-agent": "vitest" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), after: () => undefined }));

import { readdirSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { sessions, userAvatars } from "@/server/db/schema";
import { createSession, hashSessionToken } from "@/server/auth/sessions";
import { createCertificationAccount, openCertificationWindow } from "@/server/auth/certification-account";
import { createUser } from "@/server/repositories/users";
import { createPlayer, getOrCreateTeam } from "@/server/repositories/team";
import { encodeWire } from "@/lib/action-wire";

const ROUTES = path.resolve(__dirname, "../../src/app/api/desktop");
const HTTP_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
const AGENT = "UNIIVERSE-Desktop/2.0.0";

interface Listed {
  status: number;
  /** The JSON answer's own fields that are checked, or null for an empty body. */
  body: Record<string, unknown> | null;
  why: string;
}

/** Each route and method, as "<path under api/desktop> <METHOD>", with what it answers the certification account's session. */
const LISTED: Record<string, Listed> = {
  "actions/run POST": { status: 403, body: { ok: false, error: "certification" }, why: "the action call refuses that session every action, before decoding its arguments or loading its module" },
  "images/avatars/[userId] GET": { status: 403, body: null, why: "the prelude's default: a picture's refusal is its status alone" },
  "images/card-banners/[playerId] GET": { status: 403, body: null, why: "the prelude's default: a banner's refusal is its status alone" },
  "session GET": { status: 200, body: { ok: true }, why: "the refresh lets the session through: it reads the account's own fixed session and the server's facts (its session checked below)" },
  "session POST": { status: 400, body: { ok: false, error: "bad-request" }, why: "the sign-in takes no credentials of the request's own: a bearer token refuses it before anything is read" },
  "session/end POST": { status: 200, body: { ok: true }, why: "the sign-out ends the session its token names, the device's own, whoever it is" },
};

let handle: DbHandle;
let db: Db;
let certificationId = "";
const ids: Record<string, string> = {};
const env: Record<string, string | undefined> = {};

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return routeFiles(full);
    return /^route\.(ts|tsx|js|mjs)$/.test(entry.name) ? [full] : [];
  });
}

/** A route's dynamic segments, each given a real id: a member's account or profile. */
function paramsOf(relative: string): Record<string, string> {
  const params: Record<string, string> = {};
  for (const [, name] of relative.matchAll(/\[([A-Za-z]+)\]/g)) params[name!] = name === "playerId" ? ids.player! : ids.member!;
  return params;
}

/** The request a route is called with: the certification account's bearer token, the shell's agent, and a body a POST route can read. */
function requestFor(relative: string, method: string, token: string): Request {
  const url = `http://localhost/api/desktop/${relative.replace(/\[([A-Za-z]+)\]/g, (_, name: string) => paramsOf(relative)[name]!)}?v=1`;
  const headers = { authorization: `Bearer ${token}`, "user-agent": AGENT, "content-type": "application/json" };
  if (method === "GET" || method === "HEAD") return new Request(url, { method, headers });
  const body = relative === "actions/run" ? JSON.stringify({ action: "ownSocialLinksAction", args: encodeWire([]) }) : JSON.stringify({ username: "certification", password: "not-read" });
  return new Request(url, { method, headers, body });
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
  const owner = await createUser(db, { username: "routes-owner", role: "owner", setupCompletedAt: new Date() });
  ids.player = (await createPlayer(db, (await getOrCreateTeam(db)).id, { displayName: "Routes Member", primaryRole: "MID", primaryPool: [] })).id;
  ids.member = (await createUser(db, { username: "routes-member", role: "player", playerId: ids.player, setupCompletedAt: new Date() })).id;
  // A picture the member's team-mates may see, so a refusal is the account's alone.
  await db.insert(userAvatars).values({ userId: ids.member, contentType: "image/png", data: Buffer.from("not read") });
  const actor = { userId: owner.id, username: owner.username };
  certificationId = (await createCertificationAccount(db, actor)).userId;
  await openCertificationWindow(db, actor);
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
});

describe("every desktop route, asked by the certification account's session", () => {
  it("answers 403, or what it lists with why; a route or method it does not list fails here until it is", async () => {
    const answered: Record<string, { status: number; body: Record<string, unknown> | null }> = {};
    const files = routeFiles(ROUTES);
    expect(files.length).toBeGreaterThanOrEqual(5);
    for (const file of files) {
      const relative = path.relative(ROUTES, path.dirname(file)).split(path.sep).join("/");
      const routeModule = (await import(file)) as Record<string, unknown>;
      for (const method of HTTP_METHODS) {
        const handler = routeModule[method];
        if (typeof handler !== "function") continue;
        const { token } = await createSession(db, certificationId, { client: "desktop" });
        const response = (await (handler as (request: Request, context: unknown) => Promise<Response>)(requestFor(relative, method, token), { params: Promise.resolve(paramsOf(relative)) })) as Response;
        const text = await response.text();
        let body: Record<string, unknown> | null = null;
        if (text) {
          try {
            body = JSON.parse(text) as Record<string, unknown>;
          } catch {
            body = { unreadable: text.length };
          }
        }
        // No answer carries a desktop token: none here is a sign-in's 200.
        expect(/d1\.[A-Za-z0-9_-]{43}/.test(text), `${relative} ${method}: a token in the answer`).toBe(false);
        answered[`${relative} ${method}`] = { status: response.status, body };
        if (`${relative} ${method}` === "session GET") {
          const session = body?.session as Record<string, unknown> | undefined;
          expect({ certification: session?.certification, admin: session?.admin, playerId: session?.playerId }).toEqual({ certification: true, admin: false, playerId: null });
        }
        if (`${relative} ${method}` === "session/end POST") expect(await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.tokenHash, hashSessionToken(token)))).toEqual([]);
      }
    }
    expect(Object.keys(answered).sort()).toEqual(Object.keys(LISTED).sort());
    for (const [key, listed] of Object.entries(LISTED)) {
      const got = answered[key]!;
      expect(got.status, `${key}: ${listed.why}`).toBe(listed.status);
      if (listed.body === null) expect(got.body, `${key}: an empty body`).toBeNull();
      else expect(got.body, key).toMatchObject(listed.body);
    }
  });
});
