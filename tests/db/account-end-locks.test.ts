import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";

/*
  An account's end racing a revocation that locks nothing first (RV-S3-C2). PostgreSQL only: PGlite has
  one connection, so nothing races there.

  Every path that ends an account's sessions locks the account's row first, then deletes its sessions
  and notes the desktop ones in one statement (auth/sessions.ts, endAccountSessions: a deactivation, a
  deletion, an erasure; auth/certification-account.ts, lockAccount: the certification account's close,
  and its next window over an ended one). A revocation locks nothing first (revokeAllSessions,
  revokeOtherSessions, revokeSessionsBegunBefore, and the housekeeping's deleteEndedSessions): its
  statement deletes the rows, then the foreign key check of its notes asks for FOR KEY SHARE on the
  account's row. A lock FOR UPDATE makes that check wait for the end, while the end's DELETE waits for the
  rows the revocation deleted: a deadlock (40P01), one of the two rolled back. FOR NO KEY UPDATE lets the
  check through, and still makes two ends of one account, and an end and the locked sign-in (FOR SHARE),
  wait for each other (ended-desktop-sessions.test.ts and sign-in-core.test.ts hold the sign-in's orders).

  Each order is forced, not timed: the end runs on a handle whose transaction pauses at its notes'
  statement, after its lock; the revocation runs until it has finished or waits for a lock; then the
  end goes on. In the housekeeping's own case, a third connection holding the certification windows'
  table keeps the Owner's "Switch off now" waiting after its lock, and the housekeeping must not wait
  for it. Synthetic accounts, passwords random per run, nothing printed.
*/

const state = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("@/server/bootstrap", () => ({ getAppDb: async () => state.db }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }),
  headers: async () => new Headers({ "user-agent": "vitest" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), after: () => undefined }));

import { eq, sql } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { endedDesktopSessions, sessions, users } from "@/server/db/schema";
import { createSession, deleteEndedSessions, hashSessionToken, revokeAllSessions, revokeOtherSessions, revokeSessionsBegunBefore } from "@/server/auth/sessions";
import { createUser } from "@/server/repositories/users";
import { deleteAccount, setAccountActive } from "@/server/auth/account-admin";
import { eraseSubject } from "@/server/privacy/erasure";
import { closeCertificationWindow, createCertificationAccount, openCertificationWindow } from "@/server/auth/certification-account";
import { runJob } from "@/server/jobs";

const PASSWORD = `Pw-${randomBytes(12).toString("base64url")}`;
const DAY = 24 * 3_600_000;
const onPostgres = !!process.env.TEST_DATABASE_URL;

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => (r as { rows?: Row[] }).rows ?? (r as Row[]);
type Client = { unsafe: (text: string, params?: unknown[]) => Promise<Row[]>; end: (o?: { timeout?: number }) => Promise<void> };

/** A promise and the function that settles it. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}

/**
 * `base`, whose transactions pause once, at the statement that writes the notes (deleteNoting's, the
 * first that names ended_desktop_sessions), until `release` opens: the end has taken its lock on the
 * account's row and has not yet deleted a session. Nested transactions (savepoints) pause the same way.
 */
function pausingAtNotes(base: Db, reached: { open: () => void }, release: { opened: Promise<void> }): Db {
  let paused = false;
  const wrap = (target: object, inTransaction: boolean): object =>
    new Proxy(target, {
      get(t, key, receiver) {
        const value = Reflect.get(t, key, receiver);
        if (key === "execute" && inTransaction)
          return async (query: unknown) => {
            const chunks = (query as { queryChunks?: unknown[] }).queryChunks ?? [];
            if (!paused && chunks.includes(endedDesktopSessions)) {
              paused = true;
              reached.open();
              await release.opened;
            }
            return (value as (q: unknown) => unknown).call(t, query);
          };
        if (key === "transaction") return (run: (tx: object) => unknown, ...rest: unknown[]) => (value as (r: (tx: object) => unknown, ...a: unknown[]) => unknown).call(t, (tx: object) => run(wrap(tx, true)), ...rest);
        return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(t) : value;
      },
    });
  return wrap(base as object, false) as Db;
}

/** The SQLSTATE of a database error, through its causes; null for anything else. */
function codeOf(error: unknown): string | null {
  for (let at: unknown = error, depth = 0; at && depth < 5; at = (at as { cause?: unknown }).cause, depth++) {
    const code = (at as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return null;
}

/** "ok", or "failed" with the SQLSTATE: what a racing call came to. */
const outcome = (p: Promise<unknown>): Promise<string> =>
  p.then(
    () => "ok",
    (error: unknown) => `failed ${codeOf(error) ?? (error as Error)?.message ?? "error"}`,
  );

describe.skipIf(!onPostgres)("an account's end racing a revocation that locks nothing first (Postgres)", () => {
  let handle: DbHandle;
  let db: Db;
  let ownerId: string;
  let made = 0;
  const OWNER = () => ({ userId: ownerId, username: "lock-owner" });
  let clients: Client[] = [];
  let monitor: Client;
  const cleanups: Array<() => unknown> = [];

  async function connection(): Promise<Client> {
    const [{ name }] = rowsOf(await db.execute(sql`SELECT current_database() AS name`)) as [{ name: string }];
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.pathname = `/${name}`;
    const { default: postgres } = await import("postgres");
    const client = postgres(url.toString(), { max: 1, prepare: false, ssl: false, onnotice: () => {} }) as unknown as Client;
    clients.push(client);
    return client;
  }

  beforeAll(async () => {
    handle = await testDb();
    db = handle.db;
    state.db = db;
    ownerId = (await createUser(db, { username: "lock-owner", password: PASSWORD, role: "owner", setupCompletedAt: new Date() })).id;
    monitor = await connection();
  }, 120_000);
  afterEach(async () => {
    for (const c of cleanups.splice(0)) await c();
  });
  afterAll(async () => {
    for (const c of clients) await c.end({ timeout: 5 });
    clients = [];
    await handle?.close();
  });

  /** How many statements of this database wait for a lock now (read on its own connection, so each read is fresh). */
  const lockWaits = async () => Number((await monitor.unsafe("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'"))[0]!.n);

  /** Waits until `n` statements of this database wait for a lock. */
  async function waiting(n: number): Promise<void> {
    for (let i = 0; i < 400; i++) {
      if ((await lockWaits()) >= n) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`fewer than ${n} statements waited for a lock`);
  }

  /** Until `call` has finished (nothing in its way) or waits for a lock (something in its way). */
  async function finishedOrQueued(call: Promise<string>): Promise<void> {
    let finished = false;
    void call.then(() => (finished = true));
    for (let i = 0; i < 400 && !finished; i++) {
      if ((await lockWaits()) >= 1) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    if (!finished) throw new Error("the revocation neither finished nor waited for a lock");
  }

  interface Account {
    id: string;
    /** The live session revokeOtherSessions keeps: a member's website one; the certification account's other desktop one, as it never holds a website session. */
    kept: string;
    /** A live desktop session's token, and a desktop session's that ended 8 days ago (older than the week the housekeeping keeps one). */
    desktop: string;
    old: string;
  }

  async function sessionsOf(id: string, certification = false): Promise<Account> {
    const kept = (await createSession(db, id, certification ? { client: "desktop" } : {})).token;
    const desktop = (await createSession(db, id, { client: "desktop" })).token;
    const old = (await createSession(db, id, { client: "desktop", now: new Date(Date.now() - 9 * DAY) })).token;
    return { id, kept, desktop, old };
  }

  /** A new member, active, setup done, with its three sessions. */
  async function member(): Promise<Account> {
    made += 1;
    const { id } = await createUser(db, { username: `lock-member-${made}`, password: PASSWORD, role: "player", setupCompletedAt: new Date() });
    return sessionsOf(id);
  }

  /** The certification account afresh (an earlier one deleted), its window open, or ended a day ago and not yet closed, with its three sessions. */
  async function certification(window: "open" | "ended"): Promise<Account> {
    const [earlier] = await db.select({ id: users.id }).from(users).where(eq(users.certification, true));
    if (earlier) await deleteAccount(db, ownerId, earlier.id);
    const { userId } = await createCertificationAccount(db, OWNER());
    await openCertificationWindow(db, OWNER());
    if (window === "ended") await db.execute(sql`UPDATE certification_windows SET opened_at = now() - interval '8 days', ends_at = now() - interval '1 day'`);
    return sessionsOf(userId, true);
  }

  const sessionRows = async (id: string) => (await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, id))).length;
  const noted = async (token: string) => (await db.select({ hash: endedDesktopSessions.tokenHash }).from(endedDesktopSessions).where(eq(endedDesktopSessions.tokenHash, hashSessionToken(token)))).length === 1;

  const ENDS: Array<{ label: string; account: "member" | "open" | "ended"; end: (on: Db, id: string) => Promise<unknown> }> = [
    { label: "a deactivation (setAccountActive)", account: "member", end: (on, id) => setAccountActive(on, ownerId, id, false) },
    { label: "a deletion (deleteAccount)", account: "member", end: (on, id) => deleteAccount(on, ownerId, id) },
    { label: "an erasure (eraseSubject)", account: "member", end: (on, id) => eraseSubject(on, ownerId, { userId: id }) },
    { label: "the certification account's Switch off now (closeCertificationWindow)", account: "open", end: (on) => closeCertificationWindow(on, OWNER(), "owner") },
    { label: "the certification account's Switch on over an ended window (openCertificationWindow)", account: "ended", end: (on) => openCertificationWindow(on, OWNER()) },
  ];
  const REVOCATIONS: Array<{ label: string; revoke: (a: Account) => Promise<unknown> }> = [
    { label: "revokeAllSessions (a password change or reset, Sign out everywhere)", revoke: (a) => revokeAllSessions(db, a.id) },
    { label: "revokeOtherSessions (Sign out of other devices, one session kept)", revoke: (a) => revokeOtherSessions(db, a.id, a.kept) },
    { label: "revokeSessionsBegunBefore (the verify job's raced sessions)", revoke: (a) => revokeSessionsBegunBefore(db, a.id, new Date()) },
    { label: "deleteEndedSessions (the housekeeping)", revoke: () => deleteEndedSessions(db) },
  ];

  for (const e of ENDS)
    for (const r of REVOCATIONS)
      it(`${e.label}, paused between its lock and its delete, then ${r.label}: both complete, neither a deadlock, and no session is left`, async () => {
        const account = e.account === "member" ? await member() : await certification(e.account);
        const [reached, release] = [gate(), gate()];
        cleanups.push(release.open);
        const ending = outcome(e.end(pausingAtNotes(db, reached, release), account.id));
        cleanups.push(() => ending);
        // The end holds the account's row and is about to delete its sessions (it must not end before that).
        const early = await Promise.race([reached.opened.then(() => null), ending]);
        if (early !== null) throw new Error(`the end finished before its notes' statement: ${early}`);
        const revoking = outcome(r.revoke(account));
        cleanups.push(() => revoking);
        // The revocation has deleted its rows; its notes' key check either went through or waits for the account's row.
        await finishedOrQueued(revoking);
        release.open();
        expect({ end: await ending, revocation: await revoking }).toEqual({ end: "ok", revocation: "ok" });
        // Every session of the account is gone, whoever deleted it, and each desktop one is noted once.
        expect(await sessionRows(account.id)).toBe(0);
        expect({ desktop: await noted(account.desktop), old: await noted(account.old) }).toEqual({ desktop: true, old: true });
      }, 60_000);

  /** The certification account with its window open, the Owner's "Switch off now" waiting after its lock on a third connection's hold of the windows' table, and that hold's release. */
  async function closeHeldUp(): Promise<{ account: Account; closing: Promise<{ closed: boolean } | string>; letGo: () => Promise<void> }> {
    const account = await certification("open");
    const holder = await connection();
    await holder.unsafe("BEGIN");
    await holder.unsafe("LOCK TABLE certification_windows IN ACCESS EXCLUSIVE MODE");
    let held = true;
    const letGo = async () => {
      if (!held) return;
      held = false;
      await holder.unsafe("COMMIT");
    };
    cleanups.push(letGo);
    const closing = closeCertificationWindow(db, OWNER(), "owner").catch((error: unknown) => `failed ${codeOf(error) ?? "error"}`);
    cleanups.push(() => closing);
    // The close holds the account's row and waits for the windows' table.
    await waiting(1);
    return { account, closing, letGo };
  }

  it("the housekeeping's deleteEndedSessions finishes within 3 seconds while the certification account's close waits after its lock, and the close then completes", async () => {
    const { account, closing, letGo } = await closeHeldUp();
    const housekeeping = outcome(deleteEndedSessions(db));
    cleanups.push(() => housekeeping);
    const within = await Promise.race([housekeeping, new Promise<string>((resolve) => setTimeout(() => resolve("still waiting after 3 seconds"), 3_000))]);
    expect(within, "the housekeeping, while the close waits").toBe("ok");
    expect(await noted(account.old), "the ended session's note").toBe(true);
    await letGo();
    expect(await closing).toEqual({ closed: true });
    expect(await sessionRows(account.id)).toBe(0);
    expect(await noted(account.desktop)).toBe(true);
  }, 60_000);

  it("the integrity job racing the same close answers ok, and the close completes", async () => {
    const { account, closing, letGo } = await closeHeldUp();
    const job = runJob(db, "integrity", "cli");
    cleanups.push(() => job.catch(() => undefined));
    // The job waits too: for the account's row, or (its sessions deleted) for the windows' table, at its certification step.
    await waiting(2);
    await letGo();
    const result = await job;
    expect({ ok: result.ok, error: result.error ?? null }).toEqual({ ok: true, error: null });
    expect(await closing).toEqual({ closed: true });
    expect(await sessionRows(account.id)).toBe(0);
    expect({ desktop: await noted(account.desktop), old: await noted(account.old) }).toEqual({ desktop: true, old: true });
  }, 60_000);
});
