import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";

/*
  The website's sign-in on the locked opening (docs/2.0/PLAN.md, phase 8; PLAN-phase8 8f's second
  commit, server design §3.7, step 4b). loginAction checks the password with the shared core
  (auth/sign-in.ts), then opens its session through signInChecked, which runs createSessionForSignIn:
  the session opens only if the password just checked is still the account's and the account may
  still sign in. A change between the check and the opening (a password change, a temporary password
  withdrawn, a deactivation, a deletion) gets the generic refusal after 400 ms and changes nothing in
  the browser, deterministic on both engines. On Postgres, raced on two connections in both orders:
  either the sign-in waits for the change and is refused, or the change waits for the sign-in and its
  revocation ends the new session. This closes for browsers the race the verify job documents
  (src/server/jobs/verify-account.ts). A failure after the INSERT leaves no row and no cookie.
  Synthetic accounts; nothing printed names anyone.
*/

const state = vi.hoisted(() => ({ db: null as unknown, cookies: new Map<string, string>(), redirects: [] as string[] }));
/** Test hooks, each run once for the account named: right after its password is checked, and where the opening reads the account (after its INSERT, before its commit). */
const hooks = vi.hoisted(() => ({
  afterCheck: null as null | { id: string; run: () => Promise<void> },
  getUser: null as null | { id: string; run: () => Promise<void> },
}));

vi.mock("@/server/repositories/users", async (orig) => {
  const real = await orig<typeof import("@/server/repositories/users")>();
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
    getUser: async (db: Parameters<typeof real.getUser>[0], id: string) => {
      const hook = hooks.getUser;
      if (hook && hook.id === id) {
        hooks.getUser = null;
        await hook.run();
      }
      return real.getUser(db, id);
    },
  };
});
vi.mock("@/server/bootstrap", () => ({ getAppDb: async () => state.db }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (state.cookies.has(name) && state.cookies.get(name) !== "" ? { name, value: state.cookies.get(name)! } : undefined),
    set: (name: string, value: string) => void state.cookies.set(name, value),
    delete: (name: string) => void state.cookies.delete(name),
  }),
  headers: async () => new Headers({ "user-agent": "vitest-browser", "x-forwarded-for": "203.0.113.60" }),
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
import { endedDesktopSessions, sessions } from "@/server/db/schema";
import { SESSION_COOKIE, signInChecked } from "@/server/auth/session";
import { createSession, findSession, hashSessionToken } from "@/server/auth/sessions";
import { IDENTITY_COOKIE, identityMarker } from "@/server/auth/account-jar";
import { attemptSignIn } from "@/server/auth/sign-in";
import { resetThrottle } from "@/server/auth/throttle";
import { runAsDesktopRequest } from "@/server/auth/desktop-request";
import { explainLoginFailure } from "@/domain/login-messages";
import { createUser, setPassword, setTemporaryPassword } from "@/server/repositories/users";
import { deleteAccount, setAccountActive, withdrawTemporaryPassword } from "@/server/auth/account-admin";
import { loginAction } from "@/server/actions/auth";

/** Synthetic passwords, random per run and never printed. */
const PASSWORD = `Pw-${randomBytes(12).toString("base64url")}`;
const NEW_PASSWORD = `Pw-${randomBytes(12).toString("base64url")}`;
const onPostgres = !!process.env.TEST_DATABASE_URL;

let handle: DbHandle;
let db: Db;
let ownerId: string;
let otherId: string;
let made = 0;

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => (r as { rows?: Row[] }).rows ?? (r as Row[]);

/** A new member, active, setup done; with `temporary`, holding a temporary password an administrator issued. Returns the password that signs it in. */
async function account(temporary = false): Promise<{ id: string; username: string; password: string }> {
  made += 1;
  const { id, username } = await createUser(db, { username: `web-member-${made}`, password: PASSWORD, role: "player", setupCompletedAt: new Date() });
  if (!temporary) return { id, username, password: PASSWORD };
  return { id, username, password: (await setTemporaryPassword(db, id)).password };
}

/** The browser, already signed in to another account (one browser shared by two members): its session's token. */
async function browserOfOther(): Promise<string> {
  const { token } = await createSession(db, otherId, { userAgent: "vitest-browser" });
  state.cookies.clear();
  state.cookies.set(SESSION_COOKIE, token);
  return token;
}

/** The sign-in form, sent: where it went, or the error it shows. */
async function login(username: string, password: string): Promise<{ redirect?: string; error?: string }> {
  state.redirects = [];
  const form = new FormData();
  form.set("username", username);
  form.set("password", password);
  form.set("next", "/team");
  try {
    const result = await loginAction(undefined, form);
    return { error: result?.error };
  } catch (err) {
    if (String((err as Error).message).startsWith("NEXT_REDIRECT")) return { redirect: state.redirects.at(-1) };
    throw err;
  }
}

const sessionCount = async (userId: string) => (await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, userId))).length;
const noteOf = async (token: string) => (await db.select({ userId: endedDesktopSessions.userId }).from(endedDesktopSessions).where(eq(endedDesktopSessions.tokenHash, hashSessionToken(token))))[0] ?? null;

/** Each change that ends what a checked password may open: the account it needs, and the change. */
const CHANGES = [
  { label: "a password change", temporary: false, change: (id: string) => setPassword(db, id, NEW_PASSWORD) },
  { label: "a temporary password withdrawn", temporary: true, change: (id: string) => withdrawTemporaryPassword(db, ownerId, id) },
  { label: "a deactivation", temporary: false, change: (id: string) => setAccountActive(db, ownerId, id, false) },
  { label: "a deletion", temporary: false, change: (id: string) => deleteAccount(db, ownerId, id) },
] as const;

beforeAll(async () => {
  process.env.UNIIVERSE_REQUIRE_AUTH = "true";
  process.env.DATABASE_URL = process.env.DATABASE_URL || "postgres://test-only";
  process.env.UNIIVERSE_AUTH_SECRET = "test-secret-0123456789abcdef0123456789";
  handle = await testDb();
  db = handle.db;
  state.db = db;
  ownerId = (await createUser(db, { username: "web-owner", password: PASSWORD, role: "owner", setupCompletedAt: new Date() })).id;
  otherId = (await createUser(db, { username: "web-other", password: PASSWORD, role: "player", setupCompletedAt: new Date() })).id;
}, 120_000);
afterAll(async () => {
  await handle?.close();
  delete process.env.UNIIVERSE_REQUIRE_AUTH;
});
beforeEach(async () => {
  hooks.afterCheck = null;
  hooks.getUser = null;
  state.cookies.clear();
  await resetThrottle(db);
});

describe("the website's sign-in opens its session through the locked opening", () => {
  it("opens a website session: its row, its cookie, and the browser's earlier session ended", async () => {
    const { id, username } = await account();
    const earlier = await browserOfOther();
    expect(await login(username, PASSWORD)).toEqual({ redirect: "/team" });
    const token = state.cookies.get(SESSION_COOKIE)!;
    expect(token).toMatch(/^s1\./);
    const [row] = await db.select().from(sessions).where(eq(sessions.tokenHash, hashSessionToken(token)));
    expect(row).toMatchObject({ userId: id, client: null, userAgent: "vitest-browser" });
    expect(state.cookies.get(IDENTITY_COOKIE)).toBe(identityMarker(id));
    expect(await findSession(db, earlier)).toBeNull();
  });

  it("refuses to start in a desktop request", async () => {
    const { username } = await account();
    const checked = await attemptSignIn(db, { username, password: PASSWORD, ip: null });
    expect(checked.ok).toBe(true);
    await expect(runAsDesktopRequest(null, () => signInChecked(db, checked.ok ? checked.user : { id: "", passwordHash: null }))).rejects.toThrow("A desktop request cannot start a browser session.");
  });

  for (const { label, temporary, change } of CHANGES) {
    it(`verify, then ${label}, then the opening: the generic refusal after 400 ms, and nothing changes in the browser`, async () => {
      const { id, username, password } = await account(temporary);
      const earlier = await browserOfOther();
      const before = new Map(state.cookies);
      hooks.afterCheck = { id, run: async () => void (await change(id)) };
      const started = Date.now();
      expect(await login(username, password)).toEqual({ error: explainLoginFailure(username) });
      expect(Date.now() - started).toBeGreaterThanOrEqual(395);
      // The change came between the check and the opening.
      expect(hooks.afterCheck).toBeNull();
      expect(state.cookies).toEqual(before);
      expect(await sessionCount(id)).toBe(0);
      expect(await findSession(db, earlier)).not.toBeNull();
    });
  }

  it("a failure after the INSERT: the sign-in fails with no row and no cookie, and the browser's session stays", async () => {
    const { id, username } = await account();
    const earlier = await browserOfOther();
    const before = new Map(state.cookies);
    hooks.getUser = {
      id,
      run: async () => {
        throw new Error("injected after the INSERT");
      },
    };
    await expect(login(username, PASSWORD)).rejects.toThrow("injected after the INSERT");
    expect(state.cookies).toEqual(before);
    expect(await sessionCount(id)).toBe(0);
    expect(await findSession(db, earlier)).not.toBeNull();
  });
});

describe.skipIf(!onPostgres)("the website's sign-in racing a change (Postgres, two connections, both orders)", () => {
  /*
    As in sign-in-core.test.ts: the sign-in runs on the application's pool, the change on another of
    its connections, and each order is forced, not timed. The change first: right after the password's
    check, the change takes the account's row and waits inside its transaction for the notes' table,
    which a third connection holds, until the sign-in's opening has queued behind that row (a password
    change runs in one transaction with its revocation only so that it holds the row). The sign-in
    first: the getUser hook holds the opening after its INSERT, before its commit, until the change has
    queued behind the account's row.
  */
  type Client = { unsafe: (text: string, params?: unknown[]) => Promise<Row[]>; end: (o?: { timeout?: number }) => Promise<void> };
  let clients: Client[] = [];

  async function connection(): Promise<Client> {
    const [{ name }] = rowsOf(await db.execute(sql`SELECT current_database() AS name`)) as [{ name: string }];
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.pathname = `/${name}`;
    const { default: postgres } = await import("postgres");
    const client = postgres(url.toString(), { max: 1, prepare: false, ssl: false, onnotice: () => {} }) as unknown as Client;
    clients.push(client);
    return client;
  }
  afterAll(async () => {
    for (const c of clients) await c.end({ timeout: 5 });
    clients = [];
  });

  /** What a race that failed half way leaves held (a holder's transaction, a closed gate), let go before the next. */
  const cleanups: Array<() => unknown> = [];
  afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) await cleanup();
  });

  /** Waits until `n` statements of this database wait for a lock (read on its own connection, so each read is fresh). */
  async function waiting(monitor: Client, n: number): Promise<void> {
    for (let i = 0; i < 400; i++) {
      const [row] = await monitor.unsafe("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'");
      if (Number(row!.n) >= n) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`fewer than ${n} statements waited for a lock`);
  }

  /** A promise the test opens when it chooses. */
  function gate() {
    let open!: () => void;
    const opened = new Promise<void>((resolve) => (open = resolve));
    return { open, opened };
  }

  /** `promise`, or a failure once `ms` have passed. */
  function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
    return Promise.race([promise, new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${what} did not happen within ${ms} ms`)), ms))]);
  }

  const RACED = CHANGES.map((c) => (c.label === "a password change" ? { ...c, change: (id: string) => db.transaction((tx) => setPassword(tx, id, NEW_PASSWORD)) } : c));

  for (const { label, temporary, change } of RACED) {
    it(`${label} first: the sign-in waits for it, then gets the generic refusal and sets nothing`, async () => {
      const { id, username, password } = await account(temporary);
      const earlier = await browserOfOther();
      const before = new Map(state.cookies);
      const [holder, monitor] = [await connection(), await connection()];
      await holder.unsafe("BEGIN");
      cleanups.push(() => holder.unsafe("ROLLBACK").catch(() => undefined));
      await holder.unsafe("LOCK TABLE ended_desktop_sessions IN ACCESS EXCLUSIVE MODE");
      let changing: Promise<unknown> = Promise.resolve();
      hooks.afterCheck = {
        id,
        run: async () => {
          // The password is checked: the change takes the account's row, and waits for the notes' table.
          changing = change(id);
          await waiting(monitor, 1);
        },
      };
      const signingIn = login(username, password);
      // The opening's locked read waits for the change's row.
      await waiting(monitor, 2);
      await holder.unsafe("COMMIT");
      await changing;
      expect(await signingIn).toEqual({ error: explainLoginFailure(username) });
      expect(state.cookies).toEqual(before);
      expect(await sessionCount(id)).toBe(0);
      expect(await findSession(db, earlier)).not.toBeNull();
    }, 60_000);

    it(`the sign-in first: ${label} waits for it, and its revocation ends the new session`, async () => {
      const { id, username, password } = await account(temporary);
      await browserOfOther();
      const monitor = await connection();
      const [reached, release] = [gate(), gate()];
      cleanups.push(release.open);
      hooks.getUser = {
        id,
        run: async () => {
          reached.open();
          await release.opened;
        },
      };
      // The opening reads the account's row FOR SHARE and inserts its row, then waits at the gate.
      const signingIn = login(username, password);
      await within(reached.opened, 10_000, "the opening's read of the account");
      const changing = change(id);
      // The change waits for the opening's lock on the account's row.
      await waiting(monitor, 1);
      release.open();
      expect(await signingIn).toEqual({ redirect: temporary ? "/welcome" : "/team" });
      await changing;
      // The browser holds the new cookie, which stands for nothing now; a website row is never noted.
      const token = state.cookies.get(SESSION_COOKIE)!;
      expect(token).toMatch(/^s1\./);
      expect(await findSession(db, token)).toBeNull();
      expect(await sessionCount(id)).toBe(0);
      expect(await noteOf(token)).toBeNull();
    }, 60_000);
  }
});
