import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";

/*
  The notes of ended desktop sessions (docs/2.0/PLAN.md, phase 8, K3; migration 0077's
  ended_desktop_sessions). Every desktop row the server deletes, other than by that PC's own sign-out,
  leaves a note in the same statement: the token's hash, the account's id and the end of the
  session's 24 hours, never the deletion's time. Web rows are never noted. accountEnded tells the
  desktop's prelude that a token's account has ended: deactivated, deleted, erased, or reactivated with
  a new temporary password since. The daily housekeeping notes the ended desktop rows it deletes, so
  a change made in SQL reaches a PC once its ended session is noted, and deletes notes older than the
  hidden bound (K4). The certification account (PLAN-phase8 8z): once its window has ended, its
  tokens are told account-ended at the refresh, the action call and a picture before the
  housekeeping closes it; the Owner's close and the housekeeping's each note every desktop row; a
  token from an earlier window stays account-ended once the next opens. On both engines; the races
  need a second connection, so they run on Postgres only. Synthetic accounts; nothing printed names
  anyone.
*/

const state = vi.hoisted(() => ({ db: null as unknown, cookies: new Map<string, string>() }));

vi.mock("@/server/bootstrap", () => ({ getAppDb: async () => state.db }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (state.cookies.has(name) ? { name, value: state.cookies.get(name)! } : undefined),
    set: (name: string, value: string) => void state.cookies.set(name, value),
    delete: (name: string) => void state.cookies.delete(name),
  }),
  headers: async () => new Headers({ "user-agent": "vitest" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), after: () => undefined }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${to}`), { digest: `NEXT_REDIRECT;replace;${to};307;` });
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

import { randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { endedDesktopSessions, sessions, users } from "@/server/db/schema";
import { accountEnded, createSession, deleteEndedSessions, deleteOldEndedNotes, endDesktopSession, ENDED_NOTE_KEEP_MS, ENDED_SESSION_KEEP_MS, hashSessionToken, revokeAllSessions, revokeOtherSessions } from "@/server/auth/sessions";
import { SESSION_MAX_AGE_MS } from "@/server/auth/config";
import { CHANGE_LOG_RETENTION_DAYS, HIDDEN_COPY_MAX_DAYS } from "@/sync/protocol";
import { createUser, setPassword, setTemporaryPassword, updateUser } from "@/server/repositories/users";
import { deleteAccount, reactivateWithTemporaryPassword, setAccountActive, withdrawTemporaryPassword } from "@/server/auth/account-admin";
import { signOutEverywhere } from "@/server/auth/member-admin";
import { recoverOwnerAccount } from "@/server/auth/recovery";
import { eraseSubject } from "@/server/privacy/erasure";
import { ensureVerificationAccount, VERIFY_USERNAME } from "@/server/jobs/verify-account";
import { runAsDesktopRequest } from "@/server/auth/desktop-request";
import { SESSION_COOKIE } from "@/server/auth/session";
import { signOutOtherDevicesAction } from "@/server/actions/account";
import { changeOwnPasswordAction } from "@/server/actions/users";
import { setPermanentPasswordAction } from "@/server/actions/auth";
import { runJob } from "@/server/jobs";
import { closeCertificationWindow, createCertificationAccount, openCertificationWindow } from "@/server/auth/certification-account";
import { GET as refreshRoute } from "@/app/api/desktop/session/route";
import { POST as actionRoute } from "@/app/api/desktop/actions/run/route";
import { GET as avatarRoute } from "@/app/api/desktop/images/avatars/[userId]/route";
import { encodeWire } from "@/lib/action-wire";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const PASSWORD = "Correct-horse-9";
const onPostgres = !!process.env.TEST_DATABASE_URL;

let handle: DbHandle;
let db: Db;
let ownerId: string;
let made = 0;

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => (r as { rows?: Row[] }).rows ?? (r as Row[]);

/** A new member, active, setup done. */
async function member(): Promise<string> {
  made += 1;
  return (await createUser(db, { username: `ended-member-${made}`, password: PASSWORD, role: "player", setupCompletedAt: new Date() })).id;
}

interface Opened {
  token: string;
  createdAt: Date;
  expiresAt: Date;
}

/** A session of either kind, signed in `agoMs` ago; `expiresAt` overrides the stored expiry (rows from before the 24-hour rule, or shortened ones). */
async function opened(userId: string, client: "web" | "desktop", agoMs = HOUR, expiresAt?: Date): Promise<Opened> {
  const createdAt = new Date(Date.now() - agoMs);
  const { token, expiresAt: given } = await createSession(db, userId, { client, now: createdAt });
  if (expiresAt) await db.update(sessions).set({ expiresAt }).where(eq(sessions.tokenHash, hashSessionToken(token)));
  return { token, createdAt, expiresAt: expiresAt ?? given };
}

/** The end of a session's 24 hours: its stored expiry, or 24 hours after sign-in, whichever comes first. */
const endOf = (s: Opened) => Math.min(s.expiresAt.getTime(), s.createdAt.getTime() + SESSION_MAX_AGE_MS);

/** Each note, as the hash's owner reads it: whose token, whose account, and when it ended. */
async function noteOf(token: string): Promise<{ userId: string | null; endedAt: number } | null> {
  const [row] = await db.select().from(endedDesktopSessions).where(eq(endedDesktopSessions.tokenHash, hashSessionToken(token)));
  return row ? { userId: row.userId, endedAt: row.endedAt.getTime() } : null;
}
const sessionRows = async (userId: string) => (await db.select({ hash: sessions.tokenHash }).from(sessions).where(eq(sessions.userId, userId))).map((r) => r.hash);
const noteCount = async () => Number(rowsOf(await db.execute(sql`SELECT count(*)::int AS n FROM ended_desktop_sessions`))[0]!.n);
const desktopToken = () => `d1.${randomBytes(32).toString("base64url")}`;

beforeAll(async () => {
  handle = await testDb();
  db = handle.db;
  state.db = db;
  ownerId = (await createUser(db, { username: "ended-owner", password: PASSWORD, role: "owner", setupCompletedAt: new Date() })).id;
}, 120_000);
afterAll(async () => {
  await handle?.close();
});
beforeEach(() => {
  state.cookies.clear();
});

describe("a deactivation", () => {
  for (const [label, deactivate] of [
    ["setAccountActive", (id: string) => setAccountActive(db, ownerId, id, false)],
    ["updateUser", (id: string) => updateUser(db, id, { isActive: false })],
  ] as const) {
    it(`(${label}) notes each of the account's desktop rows, live or ended, with its hash, the account's id and the end of its 24 hours; never a web row`, async () => {
      const id = await member();
      const other = await member();
      const live = await opened(id, "desktop", HOUR);
      // Ended by its 24 hours, not yet deleted by the housekeeping.
      const ended = await opened(id, "desktop", 30 * HOUR);
      // Its stored expiry comes before its 24 hours: the note ends there.
      const short = await opened(id, "desktop", 3 * HOUR, new Date(Date.now() - HOUR));
      // Stored with a long expiry, as rows from before the 24-hour rule were: the note ends 24 hours after sign-in.
      const legacy = await opened(id, "desktop", 2 * HOUR, new Date(Date.now() + 300 * DAY));
      const web = await opened(id, "web");
      const others = await opened(other, "desktop");
      const before = Date.now();

      await deactivate(id);

      expect(await sessionRows(id)).toEqual([]);
      for (const s of [live, ended, short, legacy]) expect(await noteOf(s.token)).toEqual({ userId: id, endedAt: endOf(s) });
      // A live row's note ends at the end of its 24 hours, not at the deactivation.
      expect(endOf(live)).toBeGreaterThan(before + 20 * HOUR);
      expect(endOf(short)).toBe(short.expiresAt.getTime());
      expect(endOf(legacy)).toBe(legacy.createdAt.getTime() + SESSION_MAX_AGE_MS);
      expect(await noteOf(web.token)).toBeNull();
      expect(await noteOf(others.token)).toBeNull();
      expect(await sessionRows(other)).toEqual([hashSessionToken(others.token)]);

      for (const s of [live, ended, short, legacy]) expect(await accountEnded(db, s.token)).toBe(true);
      expect(await accountEnded(db, web.token)).toBe(false);
      expect(await accountEnded(db, others.token)).toBe(false);
    });
  }

  it("then setAccountActive(true): the account's tokens are no longer told it ended, and their notes keep its id", async () => {
    const id = await member();
    const s = await opened(id, "desktop");
    await setAccountActive(db, ownerId, id, false);
    expect(await accountEnded(db, s.token)).toBe(true);
    await setAccountActive(db, ownerId, id, true);
    expect(await accountEnded(db, s.token)).toBe(false);
    expect((await noteOf(s.token))?.userId).toBe(id);
  });

  it("by SQL writes no note: its tokens get today's answer", async () => {
    const id = await member();
    const s = await opened(id, "desktop");
    await db.execute(sql`UPDATE users SET is_active = false WHERE id = ${id}`);
    expect(await noteOf(s.token)).toBeNull();
    expect(await accountEnded(db, s.token)).toBe(false);
  });
});

describe("every other revocation", () => {
  /*
    Each caller of revokeAllSessions, revokeOtherSessions and revokeSessionsBegunBefore (the verify
    job's unchanged run) notes the desktop rows it deletes, with the account's id: a lost device's
    first step is often one of these, and without a note its PC would never hear of a later
    deactivation. While the account is active, nothing is ended.
  */
  async function expectNoted(id: string, gone: Opened[], kept: Opened[] = []) {
    for (const s of gone) {
      expect(await noteOf(s.token)).toEqual({ userId: id, endedAt: endOf(s) });
      expect(await accountEnded(db, s.token)).toBe(false);
    }
    const left = await sessionRows(id);
    for (const s of gone) expect(left).not.toContain(hashSessionToken(s.token));
    for (const s of kept) {
      expect(left).toContain(hashSessionToken(s.token));
      expect(await noteOf(s.token)).toBeNull();
    }
  }

  it("a password set (setPassword), a temporary password (setTemporaryPassword) and one withdrawn (withdrawTemporaryPassword)", async () => {
    const runs: [string, (id: string) => Promise<unknown>, boolean][] = [
      ["setPassword", (id) => setPassword(db, id, "Another-horse-42"), false],
      ["setTemporaryPassword", (id) => setTemporaryPassword(db, id), false],
      ["withdrawTemporaryPassword", (id) => withdrawTemporaryPassword(db, ownerId, id), true],
    ];
    for (const [, run, temporaryFirst] of runs) {
      const id = await member();
      if (temporaryFirst) await setTemporaryPassword(db, id);
      const d = [await opened(id, "desktop"), await opened(id, "desktop", 30 * HOUR)];
      const web = await opened(id, "web");
      await run(id);
      await expectNoted(id, d);
      expect(await noteOf(web.token)).toBeNull();
    }
  });

  it("Sign out everywhere (signOutEverywhere), owner recovery (recoverOwnerAccount) and the verify job", async () => {
    const id = await member();
    const d = await opened(id, "desktop");
    expect(await signOutEverywhere(db, ownerId, id)).toBe(1);
    await expectNoted(id, [d]);

    // Owner recovery reactivates and sets a password: the owner's desktop rows are noted, never detached.
    const owner2 = (await createUser(db, { username: "ended-owner-two", password: PASSWORD, role: "owner", setupCompletedAt: new Date() })).id;
    const o = await opened(owner2, "desktop");
    await recoverOwnerAccount(db, { ownerId: owner2, password: "Recovered-horse-5" });
    await expectNoted(owner2, [o]);

    // The verify job, when its key changes: setPassword signs the account out everywhere.
    const secret = "a-cron-secret-of-some-length-0123456789";
    expect((await ensureVerificationAccount(db, { VERCEL_ENV: "production", CRON_SECRET: secret })).summary.state).toBe("created");
    const [verify] = await db.select({ id: users.id }).from(users).where(eq(users.username, VERIFY_USERNAME));
    const v = await opened(verify!.id, "desktop");
    expect((await ensureVerificationAccount(db, { VERCEL_ENV: "production", CRON_SECRET: `${secret}-rotated` })).summary.state).toBe("password-updated");
    await expectNoted(verify!.id, [v]);
    // Its next run, unchanged, ends a session begun within a minute of that change (endRacedSessions): noted too (RV-S2-1).
    const raced = await opened(verify!.id, "desktop", 0);
    expect((await ensureVerificationAccount(db, { VERCEL_ENV: "production", CRON_SECRET: `${secret}-rotated` })).summary.state).toBe("unchanged");
    await expectNoted(verify!.id, [raced]);
  });

  it("Sign out of other devices, a password change and a finished temporary password, from the desktop: its own row stays", async () => {
    // Sign out of other devices.
    const a = await member();
    const [mine, other] = [await opened(a, "desktop"), await opened(a, "desktop")];
    const web = await opened(a, "web");
    expect(await runAsDesktopRequest(mine.token, signOutOtherDevicesAction)).toEqual({ ok: true, data: null });
    await expectNoted(a, [other], [mine]);
    expect(await noteOf(web.token)).toBeNull();

    // A password change.
    const b = await member();
    const [mineB, otherB] = [await opened(b, "desktop"), await opened(b, "desktop")];
    expect(await runAsDesktopRequest(mineB.token, () => changeOwnPasswordAction({ current: PASSWORD, next: "Changed-horse-31", confirm: "Changed-horse-31" }))).toEqual({ ok: true, data: null });
    await expectNoted(b, [otherB], [mineB]);

    // The first sign-in's permanent password, after a temporary one (which ended every earlier session).
    const c = await member();
    await setTemporaryPassword(db, c);
    const [mineC, otherC] = [await opened(c, "desktop"), await opened(c, "desktop")];
    const redirected = await runAsDesktopRequest(mineC.token, () => setPermanentPasswordAction({ next: "Permanent-horse-8", confirm: "Permanent-horse-8" })).then(
      () => "no redirect",
      (error: unknown) => String((error as { digest?: string }).digest ?? error),
    );
    expect(redirected).toMatch(/^NEXT_REDIRECT;/);
    await expectNoted(c, [otherC], [mineC]);
  });

  it("from a browser, the desktop is one of the other devices; and revokeOtherSessions keeps a keep token of either kind", async () => {
    const id = await member();
    const [web, d] = [await opened(id, "web"), await opened(id, "desktop")];
    state.cookies.set(SESSION_COOKIE, web.token);
    expect(await signOutOtherDevicesAction()).toEqual({ ok: true, data: null });
    await expectNoted(id, [d], [web]);

    const id2 = await member();
    const [w2, d2, d3] = [await opened(id2, "web"), await opened(id2, "desktop"), await opened(id2, "desktop")];
    expect(await revokeOtherSessions(db, id2, d2.token)).toBe(2);
    await expectNoted(id2, [d3], [d2]);
    expect(await noteOf(w2.token)).toBeNull();
    // No keep token, or one that is neither kind: every row goes.
    const d4 = await opened(id2, "desktop");
    expect(await revokeOtherSessions(db, id2, "not-a-token")).toBe(2);
    await expectNoted(id2, [d2, d4]);
    expect(await revokeAllSessions(db, id2)).toBe(0);
  });
});

describe("an account's end after an earlier revocation", () => {
  it("a password change, then a deactivation: the session the password change ended is told the account ended; the same after Sign out everywhere", async () => {
    for (const first of [(id: string) => setPassword(db, id, "Another-horse-42"), (id: string) => signOutEverywhere(db, ownerId, id)]) {
      const id = await member();
      const s = await opened(id, "desktop");
      await first(id);
      expect(await accountEnded(db, s.token)).toBe(false);
      await setAccountActive(db, ownerId, id, false);
      expect(await accountEnded(db, s.token)).toBe(true);
      expect(await noteOf(s.token)).toEqual({ userId: id, endedAt: endOf(s) });
    }
  });

  it("a deactivation, then a reactivation with a new temporary password: every note from before stays ended, a token issued after it does not", async () => {
    const id = await member();
    // Ended by a password change while active, then by the deactivation: both are notes from before.
    const early = await opened(id, "desktop");
    await setPassword(db, id, "Another-horse-42");
    const late = await opened(id, "desktop");
    await setAccountActive(db, ownerId, id, false);
    const { password } = await reactivateWithTemporaryPassword(db, ownerId, id);
    expect(password).toBeTruthy();
    for (const s of [early, late]) {
      expect(await accountEnded(db, s.token)).toBe(true);
      expect(await noteOf(s.token)).toEqual({ userId: null, endedAt: endOf(s) });
    }
    const after = await opened(id, "desktop");
    expect(await accountEnded(db, after.token)).toBe(false);
    // Revoked later while the account is active: noted with its id, and not ended.
    await signOutEverywhere(db, ownerId, id);
    expect(await accountEnded(db, after.token)).toBe(false);
    expect((await noteOf(after.token))?.userId).toBe(id);
  });

  it("a deactivation by SQL, then a reactivation with a new temporary password: the rows SQL left are noted and detached", async () => {
    const id = await member();
    const s = await opened(id, "desktop");
    await db.execute(sql`UPDATE users SET is_active = false WHERE id = ${id}`);
    await reactivateWithTemporaryPassword(db, ownerId, id);
    expect(await noteOf(s.token)).toEqual({ userId: null, endedAt: endOf(s) });
    expect(await accountEnded(db, s.token)).toBe(true);
  });

  it("owner recovery after a deactivation leaves the notes as they are: the reactivated owner's tokens are no longer ended", async () => {
    const owner3 = (await createUser(db, { username: "ended-owner-three", password: PASSWORD, role: "owner", setupCompletedAt: new Date() })).id;
    const s = await opened(owner3, "desktop");
    await updateUser(db, owner3, { isActive: false });
    expect(await accountEnded(db, s.token)).toBe(true);
    await recoverOwnerAccount(db, { ownerId: owner3, password: "Recovered-horse-6" });
    expect(await noteOf(s.token)).toEqual({ userId: owner3, endedAt: endOf(s) });
    expect(await accountEnded(db, s.token)).toBe(false);
  });

  it("deleteAccount, eraseSubject, and a deactivation then a deletion: the notes remain with no account id, and the tokens are told the account ended", async () => {
    const deleted = await member();
    const erased = await member();
    const both = await member();
    const d = [await opened(deleted, "desktop"), await opened(deleted, "desktop", 30 * HOUR)];
    const e = await opened(erased, "desktop");
    const b = await opened(both, "desktop");
    const webs = [await opened(deleted, "web"), await opened(erased, "web")];

    await deleteAccount(db, ownerId, deleted);
    await eraseSubject(db, ownerId, { userId: erased });
    await setAccountActive(db, ownerId, both, false);
    await deleteAccount(db, ownerId, both);

    for (const s of [...d, e, b]) {
      expect(await noteOf(s.token)).toEqual({ userId: null, endedAt: endOf(s) });
      expect(await accountEnded(db, s.token)).toBe(true);
    }
    for (const w of webs) {
      expect(await noteOf(w.token)).toBeNull();
      expect(await accountEnded(db, w.token)).toBe(false);
    }
    expect(await db.select({ id: users.id }).from(users).where(eq(users.id, erased))).toEqual([]);
  });
});

describe("the PC's own sign-out, and tokens with no note", () => {
  it("endDesktopSession deletes the desktop row, live or ended, and leaves no note; it never deletes a web row", async () => {
    const id = await member();
    const live = await opened(id, "desktop");
    const ended = await opened(id, "desktop", 40 * HOUR);
    const web = await opened(id, "web");
    const notes = await noteCount();
    expect(await endDesktopSession(db, live.token)).toBe(1);
    expect(await endDesktopSession(db, ended.token)).toBe(1);
    expect(await endDesktopSession(db, live.token)).toBe(0);
    expect(await endDesktopSession(db, web.token)).toBe(0);
    expect(await noteCount()).toBe(notes);
    expect(await sessionRows(id)).toEqual([hashSessionToken(web.token)]);
    // Then the account ends: the PC that signed out is not told.
    await setAccountActive(db, ownerId, id, false);
    expect(await accountEnded(db, live.token)).toBe(false);
    expect(await accountEnded(db, ended.token)).toBe(false);
  });

  it("accountEnded is false for an unknown, malformed or web token", async () => {
    const id = await member();
    const web = await opened(id, "web");
    await deleteAccount(db, ownerId, id);
    for (const token of [desktopToken(), "d1.short", "", `d1.${"x".repeat(44)}`, web.token, `s1.${"x".repeat(43)}`]) expect(await accountEnded(db, token), token.slice(0, 3)).toBe(false);
  });
});

describe("the housekeeping", () => {
  it("notes the ended desktop rows it deletes and no web row", async () => {
    const id = await member();
    const old = await opened(id, "desktop", 9 * DAY);
    const oldWeb = await opened(id, "web", 9 * DAY);
    const recent = await opened(id, "desktop", 3 * DAY);
    const live = await opened(id, "desktop");
    const result = await runJob(db, "integrity", "cli");
    expect(result.ok).toBe(true);
    const summary = result.summary as { endedSessionsDeleted: number; endedSessionNotesDeleted: number };
    expect(summary.endedSessionsDeleted).toBe(2);
    expect(summary.endedSessionNotesDeleted).toBe(0);
    expect(await noteOf(old.token)).toEqual({ userId: id, endedAt: endOf(old) });
    expect(await noteOf(oldWeb.token)).toBeNull();
    expect(await sessionRows(id)).toEqual(expect.arrayContaining([hashSessionToken(recent.token), hashSessionToken(live.token)]));
    expect(await sessionRows(id)).toHaveLength(2);
    expect(await noteOf(recent.token)).toBeNull();
    // The account is active: its old PC is not told it ended.
    expect(await accountEnded(db, old.token)).toBe(false);
    expect(await deleteEndedSessions(db)).toBe(0);
  });

  it("ended_notes_match_hidden_bound: notes older than the hidden bound go, in bounded batches, and newer ones stay", async () => {
    // The hidden bound (ADR 0022, decision 5): the smaller of HIDDEN_COPY_MAX_DAYS and the change log's retention.
    expect(ENDED_NOTE_KEEP_MS).toBe(Math.min(HIDDEN_COPY_MAX_DAYS, CHANGE_LOG_RETENTION_DAYS) * DAY);
    await db.delete(endedDesktopSessions);
    const now = new Date();
    const at = (msAgo: number) => new Date(now.getTime() - msAgo);
    await db.insert(endedDesktopSessions).values([
      { tokenHash: "bound-just-past", userId: null, endedAt: at(ENDED_NOTE_KEEP_MS + 1_000) },
      { tokenHash: "bound-just-within", userId: null, endedAt: at(ENDED_NOTE_KEEP_MS - 1_000) },
      { tokenHash: "bound-yesterday", userId: ownerId, endedAt: at(DAY) },
      { tokenHash: "bound-future", userId: ownerId, endedAt: at(-20 * HOUR) },
    ]);
    expect(await deleteOldEndedNotes(db, { now })).toBe(1);
    expect((await db.select({ hash: endedDesktopSessions.tokenHash }).from(endedDesktopSessions)).map((r) => r.hash).sort()).toEqual(["bound-future", "bound-just-within", "bound-yesterday"]);

    await db.insert(endedDesktopSessions).values(Array.from({ length: 25 }, (_, i) => ({ tokenHash: `bound-batch-${i}`, userId: null, endedAt: at(ENDED_NOTE_KEEP_MS + (i + 1) * HOUR) })));
    expect(await deleteOldEndedNotes(db, { now, limit: 10 })).toBe(10);
    expect(await deleteOldEndedNotes(db, { now, limit: 10 })).toBe(10);
    expect(await deleteOldEndedNotes(db, { now, limit: 10 })).toBe(5);
    expect(await deleteOldEndedNotes(db, { now, limit: 10 })).toBe(0);
    expect(await noteCount()).toBe(3);

    // The housekeeping runs it: a note past the bound goes in the daily run.
    await db.insert(endedDesktopSessions).values({ tokenHash: "bound-job", userId: null, endedAt: at(ENDED_NOTE_KEEP_MS + HOUR) });
    const result = await runJob(db, "integrity", "cli");
    expect((result.summary as { endedSessionNotesDeleted: number }).endedSessionNotesDeleted).toBe(1);
    expect(await noteCount()).toBe(3);
  });

  it("reaches a change made in SQL once the PC's ended session is noted, by a revocation or by the housekeeping: signed-out before, account-ended after, for a deactivation and for a deletion after the note; a deletion before any note is never reached (RV-X-B6)", async () => {
    /*
      A deactivation or a deletion made directly in the database deletes no row through the app, so it
      writes no note, and the PC's end check is told signed-out (LM12). Once the PC's ended session is
      noted with the account's id, by a revocation or, about a week after the session ends, by the
      daily housekeeping, which deletes that ended row, the end check is told account-ended while the
      note lasts, and the PC removes the copy. A deletion in SQL before any note takes the account's
      rows with it (the foreign key's cascade), unnoted: that PC is never told.
    */
    const told = async (s: Opened) => {
      const response = await refreshRoute(new Request("http://localhost/api/desktop/session", { headers: { authorization: `Bearer ${s.token}`, "user-agent": "UNIIVERSE-Desktop/2.0.0" } }));
      return [response.status, ((await response.json()) as { error?: unknown }).error];
    };
    const deactivated = await member();
    const deleted = await member();
    // Ended 8 days ago: the housekeeping's run deletes the rows and notes them.
    const old = await opened(deactivated, "desktop", 9 * DAY);
    const deletedOld = await opened(deleted, "desktop", 9 * DAY);
    // Ended 3 days ago: the housekeeping keeps the row for its week, and notes nothing.
    const recent = await opened(deactivated, "desktop", 4 * DAY);

    // A revocation's note comes first: a deactivation in SQL is then told at once.
    const revoked = await member();
    const signedIn = await opened(revoked, "desktop");
    await revokeAllSessions(db, revoked);
    expect(await told(signedIn)).toEqual([401, "signed-out"]);
    await db.execute(sql`UPDATE users SET is_active = false WHERE id = ${revoked}`);
    expect(await told(signedIn)).toEqual([401, "account-ended"]);

    await db.execute(sql`UPDATE users SET is_active = false WHERE id = ${deactivated}`);
    for (const s of [old, recent]) {
      expect(await noteOf(s.token)).toBeNull();
      expect(await told(s)).toEqual([401, "signed-out"]);
    }

    expect((await runJob(db, "integrity", "cli")).ok).toBe(true);
    expect(await noteOf(old.token)).toEqual({ userId: deactivated, endedAt: endOf(old) });
    expect(await told(old)).toEqual([401, "account-ended"]);
    expect(await noteOf(recent.token)).toBeNull();
    expect(await told(recent)).toEqual([401, "signed-out"]);
    // An active account's noted session is not ended.
    expect(await noteOf(deletedOld.token)).toEqual({ userId: deleted, endedAt: endOf(deletedOld) });
    expect(await told(deletedOld)).toEqual([401, "signed-out"]);

    // Deletions in SQL: each note loses its account's id and is told the account ended; the row not yet noted goes with its account.
    await db.execute(sql`DELETE FROM users WHERE id IN (${deactivated}, ${deleted})`);
    for (const s of [old, deletedOld]) {
      expect((await noteOf(s.token))?.userId).toBeNull();
      expect(await told(s)).toEqual([401, "account-ended"]);
    }
    expect(await sessionRows(deactivated)).toEqual([]);
    expect(await noteOf(recent.token)).toBeNull();
    expect(await told(recent)).toEqual([401, "signed-out"]);
    // The notes outlast the week the rows wait, and go at the hidden bound (ended_notes_match_hidden_bound).
    expect(ENDED_NOTE_KEEP_MS).toBeGreaterThan(ENDED_SESSION_KEEP_MS);
  });
});

describe("the certification account's window (PLAN-phase8 8z)", () => {
  const OWNER = () => ({ userId: ownerId, username: "ended-owner" });
  /** The account afresh (an earlier one deleted), its window open. */
  async function certification(): Promise<string> {
    const [earlier] = await db.select({ id: users.id }).from(users).where(eq(users.certification, true));
    if (earlier) await deleteAccount(db, ownerId, earlier.id);
    const { userId } = await createCertificationAccount(db, OWNER());
    await openCertificationWindow(db, OWNER());
    return userId;
  }
  /** The window ended a day ago, as if its 7 days had passed; the housekeeping has not run. */
  const endWindow = () => db.execute(sql`UPDATE certification_windows SET opened_at = now() - interval '8 days', ends_at = now() - interval '1 day'`);

  /** What the refresh, the action call and the account's own picture answer a desktop token: each status, the JSON error (null without one), and the picture's body length. */
  async function answers(token: string, pictureOf: string) {
    const headers = { authorization: `Bearer ${token}`, "user-agent": "UNIIVERSE-Desktop/2.0.0" };
    const refreshed = await refreshRoute(new Request("http://localhost/api/desktop/session", { headers }));
    const action = await actionRoute(new Request("http://localhost/api/desktop/actions/run", { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ action: "ownSocialLinksAction", args: encodeWire([]) }) }));
    const picture = await avatarRoute(new Request(`http://localhost/api/desktop/images/avatars/${pictureOf}?v=1`, { headers }), { params: Promise.resolve({ userId: pictureOf }) });
    const errorOf = async (response: Response) => {
      const text = await response.text();
      try {
        const error = text ? (JSON.parse(text) as { error?: unknown }).error : undefined;
        return error === undefined ? null : String(error);
      } catch {
        return "unreadable";
      }
    };
    return { refresh: [refreshed.status, await errorOf(refreshed)], action: [action.status, await errorOf(action)], picture: [picture.status, (await picture.arrayBuffer()).byteLength] };
  }
  const LIVE = { refresh: [200, null], action: [403, "certification"], picture: [403, 0] };
  const ENDED = { refresh: [401, "account-ended"], action: [401, "account-ended"], picture: [401, 0] };

  it("ended, before the housekeeping closes it: its token is told account-ended at the refresh, the action call and a picture (an empty 401); then the housekeeping's close notes it", async () => {
    const id = await certification();
    const live = await opened(id, "desktop");
    expect(await answers(live.token, id)).toEqual(LIVE);
    await endWindow();
    // Still active, its row still there: the window alone has ended.
    expect((await db.select({ active: users.isActive }).from(users).where(eq(users.id, id)))[0]?.active).toBe(true);
    expect(await sessionRows(id)).toEqual([hashSessionToken(live.token)]);
    expect(await accountEnded(db, live.token)).toBe(true);
    expect(await answers(live.token, id)).toEqual(ENDED);
    await runJob(db, "integrity", "cli");
    expect(await sessionRows(id)).toEqual([]);
    expect(await noteOf(live.token)).toEqual({ userId: id, endedAt: endOf(live) });
    expect(await answers(live.token, id)).toEqual(ENDED);
  });

  it("closed by the Owner, or by the housekeeping once ended: each notes every desktop row, live or ended, with the account's id and the end of its 24 hours", async () => {
    const id = await certification();
    const sessionsOf = async () => [await opened(id, "desktop"), await opened(id, "desktop", 2 * DAY)];
    const byOwner = await sessionsOf();
    await closeCertificationWindow(db, OWNER(), "owner");
    for (const s of byOwner) expect(await noteOf(s.token)).toEqual({ userId: id, endedAt: endOf(s) });
    expect(await answers(byOwner[0]!.token, id)).toEqual(ENDED);
    await openCertificationWindow(db, OWNER());
    const byHousekeeping = await sessionsOf();
    await endWindow();
    await runJob(db, "integrity", "cli");
    expect(await sessionRows(id)).toEqual([]);
    for (const s of byHousekeeping) expect(await noteOf(s.token)).toEqual({ userId: id, endedAt: endOf(s) });
    expect(await answers(byHousekeeping[0]!.token, id)).toEqual(ENDED);
  });

  it("a token from an earlier window stays account-ended once the next window opens, whether the earlier one was closed or had only ended; the new window's token is live", async () => {
    const id = await certification();
    const closedFirst = await opened(id, "desktop");
    await closeCertificationWindow(db, OWNER(), "owner");
    await openCertificationWindow(db, OWNER());
    // Its note lost the account's id: the account is active again, and the token is still told it ended.
    expect(await noteOf(closedFirst.token)).toEqual({ userId: null, endedAt: endOf(closedFirst) });
    expect(await answers(closedFirst.token, id)).toEqual(ENDED);
    const endedFirst = await opened(id, "desktop");
    await endWindow();
    await openCertificationWindow(db, OWNER());
    expect(await noteOf(endedFirst.token)).toEqual({ userId: null, endedAt: endOf(endedFirst) });
    expect(await answers(endedFirst.token, id)).toEqual(ENDED);
    const current = await opened(id, "desktop");
    expect(await answers(current.token, id)).toEqual(LIVE);
  });
});

describe.skipIf(!onPostgres)("a sign-in racing an account's end (Postgres, two connections)", () => {
  /*
    The sign-in is the locked opening (server design §3.7, built by 8f as createSessionForSignIn):
    the account's row read FOR SHARE, refused unless active, then the session's row inserted, in one
    transaction. endAccountSessions locks the account's row FOR NO KEY UPDATE first, which conflicts
    with FOR SHARE, so either the sign-in commits first and its row is noted, or the end commits
    first and the sign-in is refused. Each order is forced: a third connection holds
    ended_desktop_sessions, so the end waits inside its transaction, after its lock on the account,
    until the sign-in queues behind it.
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

  /** Waits until `n` statements of this database wait for a lock (read on its own connection, so each read is fresh). */
  async function waiting(monitor: Client, n: number): Promise<void> {
    for (let i = 0; i < 400; i++) {
      const [row] = await monitor.unsafe("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'");
      if (Number(row!.n) >= n) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`fewer than ${n} statements waited for a lock`);
  }

  /** The locked opening's first step, in an open transaction: whether the account may sign in. */
  async function lockAccount(signIn: Client, userId: string): Promise<boolean> {
    const rows = await signIn.unsafe("SELECT is_active FROM users WHERE id = $1 FOR SHARE", [userId]);
    return rows.length === 1 && rows[0]!.is_active === true;
  }
  async function insertDesktopRow(signIn: Client, userId: string, token: string, now: Date) {
    await signIn.unsafe("INSERT INTO sessions (user_id, token_hash, remember, user_agent, created_at, last_seen_at, expires_at, client) VALUES ($1, $2, false, '', $3, $3, $4, 'desktop')", [userId, hashSessionToken(token), now.toISOString(), new Date(now.getTime() + SESSION_MAX_AGE_MS).toISOString()]);
  }

  const ends = [
    ["a deactivation", (id: string) => setAccountActive(db, ownerId, id, false)],
    ["a deletion", (id: string) => deleteAccount(db, ownerId, id)],
  ] as const;

  for (const [label, end] of ends) {
    it(`with ${label}: the sign-in first commits, and its row is noted`, async () => {
      const id = await member();
      const [signIn, monitor] = [await connection(), await connection()];
      const token = desktopToken();
      const now = new Date();
      await signIn.unsafe("BEGIN");
      expect(await lockAccount(signIn, id)).toBe(true);
      await insertDesktopRow(signIn, id, token, now);
      const ending = end(id);
      await waiting(monitor, 1);
      await signIn.unsafe("COMMIT");
      await ending;
      expect(await noteOf(token)).toEqual({ userId: label === "a deletion" ? null : id, endedAt: now.getTime() + SESSION_MAX_AGE_MS });
      expect(await accountEnded(db, token)).toBe(true);
      expect(await sessionRows(id)).toEqual([]);
    }, 60_000);

    it(`with ${label}: the end first commits, and the sign-in is refused`, async () => {
      const id = await member();
      const [holder, signIn, monitor] = [await connection(), await connection(), await connection()];
      const token = desktopToken();
      await holder.unsafe("BEGIN");
      await holder.unsafe("LOCK TABLE ended_desktop_sessions IN ACCESS EXCLUSIVE MODE");
      const ending = end(id);
      // The end holds the account's row and waits for the notes' table.
      await waiting(monitor, 1);
      await signIn.unsafe("BEGIN");
      const locked = lockAccount(signIn, id);
      await waiting(monitor, 2);
      await holder.unsafe("COMMIT");
      await ending;
      expect(await locked).toBe(false);
      if (label === "a deletion") {
        // A sign-in that inserted without the locked read would be refused by the foreign key.
        const code = await insertDesktopRow(signIn, id, token, new Date()).then(
          () => null,
          (error: unknown) => (error as { code?: string }).code ?? "no code",
        );
        expect(code).toBe("23503");
      }
      await signIn.unsafe("ROLLBACK");
      expect(await sessionRows(id)).toEqual([]);
      expect(await noteOf(token)).toBeNull();
    }, 60_000);
  }
});
