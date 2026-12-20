import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";

/*
  The shared sign-in core (docs/2.0/PLAN.md, phase 8; PLAN-phase8 8f; server design §3.7), which the
  website's sign-in runs and the desktop's will:
    - attemptSignIn: the website's own check, moved unchanged from its sign-in action (the throttle
      claimed first, the stand-in hash for an account that cannot sign in, 400 ms and one message).
      auth-actions.test.ts and throttle.test.ts hold its behaviour on the web, unchanged; here, the
      answer the desktop's sign-in will read, and the passwords it checks (verifyPassword's calls,
      counted): a throttled attempt checks none, and on Postgres a burst of twenty parallel wrong
      attempts checks at most eight (SP5);
    - createSessionForSignIn, the locked opening: one transaction that reads the account's row FOR
      SHARE, opens a session only if the password just checked is still the account's and the
      account may still sign in, and builds the session's snapshot.
  SP7: a change between the password's check and the opening (a password change, a temporary password
  withdrawn, a deactivation, a deletion, and the certification account's window closed: PLAN-phase8
  8z) leaves no session. Deterministic on both engines: verify, then
  change, then the opening returns null. On Postgres, raced on two connections in both orders: either
  the opening waits for the change and refuses, or the change waits for the opening and its revocation
  ends the new session, which is then noted for its PC. SP10: a failure after the INSERT leaves no row.
  Synthetic accounts; nothing printed names anyone.
*/

/** A test hook in getUser, run once for the account named: the opening reads its account there, after its INSERT and before its commit. */
const hooks = vi.hoisted(() => ({ getUser: null as null | { id: string; run: (db: unknown) => Promise<void> } }));

vi.mock("@/server/repositories/users", async (orig) => {
  const real = await orig<typeof import("@/server/repositories/users")>();
  return {
    ...real,
    getUser: async (db: Parameters<typeof real.getUser>[0], id: string) => {
      const hook = hooks.getUser;
      if (hook && hook.id === id) {
        hooks.getUser = null;
        await hook.run(db);
      }
      return real.getUser(db, id);
    },
  };
});
/** Every password checked: verifyPassword's calls, each running the real check. */
const checks = vi.hoisted(() => ({ passwords: 0 }));

vi.mock("@/server/auth/password", async (orig) => {
  const real = await orig<typeof import("@/server/auth/password")>();
  // Only a real check counts (RV-S3-AR1): a scrypt hash at hashPassword's own cost, with its salt and key.
  // verifyPassword refuses any other hash at once, or checks a cheaper one faster, so the time would tell.
  const cost = (await real.hashPassword("stand-in-cost")).split("$")[1];
  return {
    ...real,
    verifyPassword: async (...args: Parameters<typeof real.verifyPassword>) => {
      const [scheme, n, salt, key] = args[1].split("$");
      if (scheme === "scrypt" && n === cost && salt && key) checks.passwords += 1;
      return real.verifyPassword(...args);
    },
  };
});
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }),
  headers: async () => new Headers({ "user-agent": "vitest" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));

import { eq, sql } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { endedDesktopSessions, sessions, users } from "@/server/db/schema";
import { attemptSignIn, createSessionForSignIn, tooManyAttempts, type SignedInUser } from "@/server/auth/sign-in";
import { accountEnded, findSession, hashSessionToken } from "@/server/auth/sessions";
import { resetThrottle } from "@/server/auth/throttle";
import { sessionForToken } from "@/server/auth/session";
import { sessionFromUser } from "@/server/auth/session-record";
import { SESSION_MAX_AGE_MS } from "@/server/auth/config";
import { explainLoginFailure } from "@/domain/login-messages";
import { createUser, getUser, setPassword, setTemporaryPassword } from "@/server/repositories/users";
import { deleteAccount, setAccountActive, withdrawTemporaryPassword } from "@/server/auth/account-admin";
import { CERTIFICATION_USERNAME, closeCertificationWindow, createCertificationAccount, openCertificationWindow } from "@/server/auth/certification-account";
import type { SessionClient } from "@/server/auth/sessions";

/** Synthetic passwords, random per run and never printed. */
const PASSWORD = `Pw-${randomBytes(12).toString("base64url")}`;
const NEW_PASSWORD = `Pw-${randomBytes(12).toString("base64url")}`;
const WRONG = "Wrong-horse-1";
const IP = "198.51.100.23";
const onPostgres = !!process.env.TEST_DATABASE_URL;

let handle: DbHandle;
let db: Db;
let ownerId: string;
let made = 0;

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => (r as { rows?: Row[] }).rows ?? (r as Row[]);

/** A new member, active, setup done; with `temporary`, holding a temporary password an administrator issued. Returns the password that signs it in. */
async function account(temporary = false): Promise<{ id: string; username: string; password: string }> {
  made += 1;
  const { id, username } = await createUser(db, { username: `core-member-${made}`, password: PASSWORD, role: "player", setupCompletedAt: new Date() });
  if (!temporary) return { id, username, password: PASSWORD };
  return { id, username, password: (await setTemporaryPassword(db, id)).password };
}

/** The certification account afresh (an earlier one deleted), its window open: its id, username and the window's password. */
async function certificationAccount(): Promise<{ id: string; username: string; password: string }> {
  const actor = { userId: ownerId, username: "core-owner" };
  const [earlier] = await db.select({ id: users.id }).from(users).where(eq(users.certification, true));
  if (earlier) await deleteAccount(db, ownerId, earlier.id);
  const { userId } = await createCertificationAccount(db, actor);
  return { id: userId, username: CERTIFICATION_USERNAME, password: (await openCertificationWindow(db, actor)).password };
}

/** The password checked, as a sign-in checks it (on the website unless `client` says otherwise): the account's row, with the hash that was verified. */
async function verified(username: string, password: string, client?: SessionClient): Promise<SignedInUser> {
  const result = await attemptSignIn(db, { username, password, ip: IP, ...(client ? { client } : {}) });
  if (!result.ok) throw new Error(`the check refused the account (${result.code})`);
  return result.user;
}

const sessionCount = async (userId: string, on: Db = db) => (await on.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, userId))).length;
const failureRows = async () => Number(rowsOf(await db.execute(sql`SELECT count(*)::int AS n FROM auth_failures`))[0]!.n);
const noteOf = async (token: string) => (await db.select({ userId: endedDesktopSessions.userId }).from(endedDesktopSessions).where(eq(endedDesktopSessions.tokenHash, hashSessionToken(token))))[0] ?? null;
const lastLoginOf = async (id: string) => (await db.select({ at: users.lastLoginAt }).from(users).where(eq(users.id, id)))[0]!.at;

/** What `run` answers, and how many passwords it checked. */
async function counting<T>(run: () => Promise<T>): Promise<[T, number]> {
  const before = checks.passwords;
  const value = await run();
  return [value, checks.passwords - before];
}

/** Each change that ends what a checked password may open: the account it needs, and the change. */
const CHANGES = [
  { label: "a password change", temporary: false, certification: false, change: (id: string) => setPassword(db, id, NEW_PASSWORD) },
  { label: "a temporary password withdrawn", temporary: true, certification: false, change: (id: string) => withdrawTemporaryPassword(db, ownerId, id) },
  { label: "a deactivation", temporary: false, certification: false, change: (id: string) => setAccountActive(db, ownerId, id, false) },
  { label: "a deletion", temporary: false, certification: false, change: (id: string) => deleteAccount(db, ownerId, id) },
  // The certification account's desktop sign-in, checked against its open window's hash; the Owner's "Switch off now".
  { label: "a certification window's close", temporary: false, certification: true, change: (_id: string) => closeCertificationWindow(db, { userId: ownerId, username: "core-owner" }, "owner") },
] as const;

/** The account a change needs, and the password checked as its sign-in checks it: the certification account's on the desktop. */
async function checkedFor(c: { temporary: boolean; certification: boolean }): Promise<{ id: string; user: SignedInUser }> {
  const { id, username, password } = c.certification ? await certificationAccount() : await account(c.temporary);
  return { id, user: await verified(username, password, c.certification ? "desktop" : undefined) };
}

beforeAll(async () => {
  handle = await testDb();
  db = handle.db;
  ownerId = (await createUser(db, { username: "core-owner", password: PASSWORD, role: "owner", setupCompletedAt: new Date() })).id;
}, 120_000);
afterAll(async () => {
  await handle?.close();
});
beforeEach(async () => {
  hooks.getUser = null;
  await resetThrottle(db);
});

describe("attemptSignIn: the website's check, moved unchanged", () => {
  it("answers a right password with the account's row, withdraws its claim and clears the account's failures", async () => {
    const { id, username } = await account();
    expect(await attemptSignIn(db, { username, password: WRONG, ip: IP })).toMatchObject({ ok: false, code: "credentials" });
    // The wrong attempt's claim stays: one row for the account and the address, one for the address alone.
    expect(await failureRows()).toBe(2);
    const result = await attemptSignIn(db, { username: ` ${username.toUpperCase()} `, password: PASSWORD, ip: IP });
    expect(result.ok && result.user.id).toBe(id);
    // The row is the one the password was checked against: the locked opening compares its hash.
    expect(result.ok && result.user.passwordHash).toBe((await db.select({ hash: users.passwordHash }).from(users).where(eq(users.id, id)))[0]!.hash);
    // The account's failures are cleared; the address's own count stays, as on the web.
    expect(await failureRows()).toBe(1);
  });

  it("refuses a wrong password, an unknown, an inactive and a passwordless account alike, each after 400 ms, one password checked, and counted", async () => {
    const wrong = await account();
    const inactive = await account();
    await setAccountActive(db, ownerId, inactive.id, false);
    made += 1;
    const passwordless = await createUser(db, { username: `core-member-${made}`, password: null, role: "player", setupCompletedAt: new Date() });
    for (const [what, username, password] of [
      ["a wrong password", wrong.username, WRONG],
      ["an unknown username", "core-nobody", PASSWORD],
      ["an inactive account's own password", inactive.username, PASSWORD],
      ["an account without a password", passwordless.username, PASSWORD],
    ] as const) {
      const started = Date.now();
      const [answer, checked] = await counting(() => attemptSignIn(db, { username, password, ip: IP }));
      expect(answer).toEqual({ ok: false, code: "credentials", message: explainLoginFailure(username) });
      expect(Date.now() - started).toBeGreaterThanOrEqual(395);
      // One check each, as a wrong password costs: the stand-in hash for an account that cannot sign in.
      expect(checked, `${what}: passwords checked`).toBe(1);
    }
    expect(await failureRows()).toBe(8);
  });

  it("checks exactly one password for every account that cannot sign in, on the desktop as on the website, the certification account's every state included", async () => {
    /*
      The time a refusal takes must not tell an account that exists but cannot sign in from a wrong
      password (P6): the 400 ms is a wait after the check, not a total, so every refusal checks one
      password, the stand-in hash's for an account that cannot sign in. The certification account
      too: on the website with its open window's password, and on the desktop never switched on, after
      its window ended (before the housekeeping closes it) and after its window closed. Each case from
      its own address, so the throttle stays out of it.
    */
    const actor = { userId: ownerId, username: "core-owner" };
    const remove = async () => {
      const [earlier] = await db.select({ id: users.id }).from(users).where(eq(users.certification, true));
      if (earlier) await deleteAccount(db, ownerId, earlier.id);
    };
    const cases: { what: string; client: SessionClient; arrange: () => Promise<{ username: string; password: string }> }[] = [];
    for (const client of ["web", "desktop"] as const) {
      cases.push(
        { what: `a wrong password (${client})`, client, arrange: async () => ({ username: (await account()).username, password: WRONG }) },
        { what: `an unknown username (${client})`, client, arrange: async () => ({ username: "core-nobody", password: PASSWORD }) },
        {
          what: `an inactive account's own password (${client})`,
          client,
          arrange: async () => {
            const a = await account();
            await setAccountActive(db, ownerId, a.id, false);
            return a;
          },
        },
        {
          what: `an account without a password (${client})`,
          client,
          arrange: async () => {
            made += 1;
            const { username } = await createUser(db, { username: `core-member-${made}`, password: null, role: "player", setupCompletedAt: new Date() });
            return { username, password: PASSWORD };
          },
        },
        {
          what: `an expired temporary password (${client})`,
          client,
          arrange: async () => {
            const a = await account(true);
            await db.update(users).set({ temporaryPasswordExpiresAt: new Date(Date.now() - 60_000) }).where(eq(users.id, a.id));
            return a;
          },
        },
      );
    }
    cases.push(
      { what: "the certification account, its open window's password (web)", client: "web", arrange: () => certificationAccount() },
      {
        what: "the certification account, never switched on (desktop)",
        client: "desktop",
        arrange: async () => {
          await remove();
          await createCertificationAccount(db, actor);
          return { username: CERTIFICATION_USERNAME, password: PASSWORD };
        },
      },
      {
        what: "the certification account, its ended window's password (desktop)",
        client: "desktop",
        arrange: async () => {
          const c = await certificationAccount();
          // Ended a day ago, not yet closed: the account still active, its window's row still there.
          await db.execute(sql`UPDATE certification_windows SET opened_at = now() - interval '8 days', ends_at = now() - interval '1 day'`);
          return c;
        },
      },
      {
        what: "the certification account, its closed window's password (desktop)",
        client: "desktop",
        arrange: async () => {
          const c = await certificationAccount();
          await closeCertificationWindow(db, actor, "owner");
          return c;
        },
      },
    );
    for (const [n, c] of cases.entries()) {
      const { username, password } = await c.arrange();
      const ip = `198.51.100.${120 + n}`;
      const started = Date.now();
      const [answer, checked] = await counting(() => attemptSignIn(db, { username, password, ip, client: c.client }));
      expect(answer, `${c.what}: the answer`).toEqual({ ok: false, code: "credentials", message: explainLoginFailure(username) });
      expect(Date.now() - started, `${c.what}: the wait`).toBeGreaterThanOrEqual(395);
      expect(checked, `${c.what}: passwords checked`).toBe(1);
    }
  });

  it("refuses empty fields as incomplete, at once, and counts nothing", async () => {
    const { username } = await account();
    for (const [name, password] of [[username, ""], ["  ", PASSWORD], ["", ""]] as const) {
      expect(await attemptSignIn(db, { username: name, password, ip: IP })).toEqual({ ok: false, code: "incomplete", message: "Enter your username and your password." });
    }
    expect(await failureRows()).toBe(0);
  });

  it("refuses after eight failures from the address, before any check, with the seconds to wait and the throttle's sentence", async () => {
    const { id, username } = await account();
    // Each failure checks one password: an unknown username's against the stand-in hash.
    const [, eight] = await counting(async () => {
      for (let i = 0; i < 8; i++) await attemptSignIn(db, { username: "core-nobody", password: WRONG, ip: IP });
    });
    expect(eight, "passwords checked by the eight failures").toBe(8);
    const [refused, checked] = await counting(() => attemptSignIn(db, { username, password: PASSWORD, ip: IP }));
    expect(refused).toMatchObject({ ok: false, code: "throttled" });
    // Before any check: the right password was not checked, and the account was not marked signed in.
    expect(checked, "passwords checked by the throttled attempt").toBe(0);
    expect(await lastLoginOf(id), "the account's last sign-in after the throttled attempt").toBeNull();
    const retryAfter = refused.ok ? 0 : "retryAfter" in refused ? refused.retryAfter : 0;
    expect(retryAfter).toBeGreaterThan(14 * 60);
    expect(retryAfter).toBeLessThanOrEqual(15 * 60);
    expect(!refused.ok && refused.message).toBe(tooManyAttempts(retryAfter));
    // A refused attempt leaves nothing behind; another address is not refused, and its check is the one made.
    expect(await failureRows()).toBe(16);
    const [other, otherChecked] = await counting(() => attemptSignIn(db, { username, password: PASSWORD, ip: "198.51.100.24" }));
    expect(other.ok).toBe(true);
    expect(otherChecked, "passwords checked from another address").toBe(1);
    expect(await lastLoginOf(id)).not.toBeNull();
  });
});

describe.skipIf(!onPostgres)("SP5: a burst of parallel attempts (Postgres, on the pool's connections)", () => {
  /*
    Twenty wrong attempts for one username from one address, all in flight together: at once, as the
    design's burst; and started 10 ms apart, so that the first ones claim and are counted before the
    later ones claim, and the throttle's bound of eight is reached while the checks run in parallel.
    Whatever the timing, only the attempts let through check a password, at most eight of them, and
    each stays counted on both keys (the account with the address, and the address alone).
  */
  for (const [started, apart] of [["at once", 0], ["10 ms apart", 10]] as const) {
    it(`twenty parallel wrong attempts for one username and address, started ${started}, check at most eight passwords, and keep two rows for each attempt let through`, async () => {
      const { username } = await account();
      const [answers, checked] = await counting(() =>
        Promise.all(
          Array.from({ length: 20 }, async (_, k) => {
            if (apart) await new Promise((resolve) => setTimeout(resolve, k * apart));
            return attemptSignIn(db, { username, password: WRONG, ip: IP });
          }),
        ),
      );
      const through = answers.filter((a) => !a.ok && a.code === "credentials").length;
      // Every attempt is let through and refused as a wrong password, or refused by the throttle unchecked.
      expect(answers.filter((a) => !a.ok && a.code === "throttled").length, "attempts refused by the throttle").toBe(20 - through);
      // At most eight see room (all twenty may be refused, when they all claim before any counts).
      expect(through, "attempts let through").toBeLessThanOrEqual(8);
      // Only the attempts let through checked a password: at most eight checks.
      expect(checked, "passwords checked by the burst, against the attempts let through").toBe(through);
      // Each of them stays counted on both keys; the refused left nothing.
      expect(await failureRows(), "failure rows kept").toBe(2 * through);
    });
  }
});

describe("createSessionForSignIn: the locked opening", () => {
  it("opens a session of the kind asked, for 24 hours, with the website's snapshot of the account", async () => {
    const { id, username, password } = await account();
    const user = await verified(username, password);
    const now = new Date();
    for (const client of ["desktop", "web"] as const) {
      const opened = await createSessionForSignIn(db, user, { client, userAgent: "UNIIVERSE-Desktop/0.0.0-test", now });
      expect(opened).not.toBeNull();
      expect(opened!.token).toMatch(client === "desktop" ? /^d1\.[A-Za-z0-9_-]{43}$/ : /^s1\.[A-Za-z0-9_-]{43}$/);
      expect(opened!.expiresAt.getTime()).toBe(now.getTime() + SESSION_MAX_AGE_MS);
      const [row] = await db.select().from(sessions).where(eq(sessions.tokenHash, hashSessionToken(opened!.token)));
      expect(row).toMatchObject({ userId: id, client: client === "desktop" ? "desktop" : null, userAgent: "UNIIVERSE-Desktop/0.0.0-test" });
      expect(row!.createdAt.getTime()).toBe(now.getTime());
      expect(opened!.session).toEqual(sessionFromUser((await getUser(db, id))!));
      // The snapshot is the one every later request of that session resolves to.
      expect(await sessionForToken(db, opened!.token, client)).toEqual(opened!.session);
    }
    expect(await sessionCount(id)).toBe(2);
  });

  it("opens an unexpired temporary password's session, marked to change it, and refuses one at or past its expiry", async () => {
    const { id, username, password } = await account(true);
    const user = await verified(username, password);
    const [{ expires }] = (await db.select({ expires: users.temporaryPasswordExpiresAt }).from(users).where(eq(users.id, id))) as [{ expires: Date }];
    expect(await createSessionForSignIn(db, user, { client: "desktop", userAgent: null, now: expires })).toBeNull();
    expect(await createSessionForSignIn(db, user, { client: "desktop", userAgent: null, now: new Date(expires.getTime() + 60_000) })).toBeNull();
    expect(await sessionCount(id)).toBe(0);
    const opened = await createSessionForSignIn(db, user, { client: "desktop", userAgent: null, now: new Date(expires.getTime() - 1000) });
    expect(opened?.session.mustChangePassword).toBe(true);
  });

  it("refuses a password other than the one that was checked", async () => {
    const { id, username, password } = await account();
    const user = await verified(username, password);
    expect(await createSessionForSignIn(db, { ...user, passwordHash: null }, { client: "desktop", userAgent: null })).toBeNull();
    expect(await createSessionForSignIn(db, { ...user, passwordHash: `${user.passwordHash}x` }, { client: "desktop", userAgent: null })).toBeNull();
    expect(await sessionCount(id)).toBe(0);
  });

  for (const c of CHANGES) {
    const { label, change } = c;
    it(`SP7, deterministic: verify, then ${label}, then the opening returns null and writes no row`, async () => {
      const { id, user } = await checkedFor(c);
      await change(id);
      for (const client of ["desktop", "web"] as const) expect(await createSessionForSignIn(db, user, { client, userAgent: null })).toBeNull();
      expect(await sessionCount(id)).toBe(0);
    });
  }

  it("SP7, deterministic: a temporary password issued after the check (an administrator's reset) refuses the old one", async () => {
    const { id, username, password } = await account();
    const user = await verified(username, password);
    await setTemporaryPassword(db, id);
    expect(await createSessionForSignIn(db, user, { client: "desktop", userAgent: null })).toBeNull();
    expect(await sessionCount(id)).toBe(0);
  });
});

describe("SP10: a failure after the INSERT", () => {
  it("rolls the session's row back with the rest of the opening, and the account still signs in", async () => {
    const { id, username, password } = await account();
    const user = await verified(username, password);
    let inside = -1;
    hooks.getUser = {
      id,
      run: async (tx) => {
        // Inside the opening's transaction, after its INSERT: its own row is there.
        inside = await sessionCount(id, tx as Db);
        throw new Error("injected after the INSERT");
      },
    };
    await expect(createSessionForSignIn(db, user, { client: "desktop", userAgent: null })).rejects.toThrow("injected after the INSERT");
    expect(inside).toBe(1);
    expect(await sessionCount(id)).toBe(0);
    expect(await createSessionForSignIn(db, user, { client: "desktop", userAgent: null })).not.toBeNull();
    expect(await sessionCount(id)).toBe(1);
  });
});

describe.skipIf(!onPostgres)("SP7: the opening racing a change (Postgres, two connections, both orders)", () => {
  /*
    The opening runs on the application's pool; the change on another of its connections. Each order is
    forced, not timed:
      - the change first: a third connection holds ended_desktop_sessions, so the change waits inside
        its transaction, after it has taken the account's row and before its revocation, until the
        opening has queued behind that row. A password change runs here in one transaction with its
        revocation only so that it holds the row while the opening queues; in production its UPDATE
        commits on its own, and an opening after that commit reads the new password (the deterministic
        case above);
      - the opening first: the getUser hook holds the opening after its INSERT, before its commit,
        until the change has queued behind the account's row.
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

  /** Each change as one transaction that takes the account's row before its revocation (see above for the password change). */
  const RACED = CHANGES.map((c) => (c.label === "a password change" ? { ...c, change: (id: string) => db.transaction((tx) => setPassword(tx, id, NEW_PASSWORD)) } : c));

  for (const c of RACED) {
    const { label, change } = c;
    it(`${label} first: the opening waits for it, then refuses and writes no row`, async () => {
      const { id, user } = await checkedFor(c);
      const [holder, monitor] = [await connection(), await connection()];
      await holder.unsafe("BEGIN");
      cleanups.push(() => holder.unsafe("ROLLBACK").catch(() => undefined));
      await holder.unsafe("LOCK TABLE ended_desktop_sessions IN ACCESS EXCLUSIVE MODE");
      const changing = change(id);
      // The change holds the account's row and waits for the notes' table.
      await waiting(monitor, 1);
      const opening = createSessionForSignIn(db, user, { client: "desktop", userAgent: null });
      // The opening's locked read waits for the change's row.
      await waiting(monitor, 2);
      await holder.unsafe("COMMIT");
      await changing;
      expect(await opening).toBeNull();
      expect(await sessionCount(id)).toBe(0);
    }, 60_000);

    it(`the opening first: ${label} waits for it, and its revocation ends the new session, noted for its PC`, async () => {
      const { id, user } = await checkedFor(c);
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
      const opening = createSessionForSignIn(db, user, { client: "desktop", userAgent: null });
      await reached.opened;
      const changing = change(id);
      // The change waits for the opening's lock on the account's row.
      await waiting(monitor, 1);
      release.open();
      const opened = await opening;
      expect(opened).not.toBeNull();
      await changing;
      // The new session no longer stands for anything; its PC is told the account ended only when it did.
      expect(await findSession(db, opened!.token)).toBeNull();
      expect(await sessionCount(id)).toBe(0);
      expect(await noteOf(opened!.token)).toEqual({ userId: label === "a deletion" ? null : id });
      expect(await accountEnded(db, opened!.token)).toBe(label === "a deactivation" || label === "a deletion" || c.certification);
    }, 60_000);
  }
});
