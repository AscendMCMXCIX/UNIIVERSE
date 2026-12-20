import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";

/*
  The real server actions, called the way a browser (or an attacker with the browser's cookie)
  would call them: each test signs in as someone by setting the session cookie, and the action
  must check that person's rights on the server. Next.js plumbing is replaced by small fakes.
*/

const state = vi.hoisted(() => ({ db: null as unknown, cookies: new Map<string, string>(), cookieMaxAge: new Map<string, number | undefined>(), redirects: [] as string[], passwordChecks: 0 }));

vi.mock("@/server/bootstrap", () => ({ getAppDb: async () => state.db }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (state.cookies.has(name) ? { name, value: state.cookies.get(name)! } : undefined),
    set: (name: string, value: string, options?: { maxAge?: number }) => {
      state.cookies.set(name, value);
      state.cookieMaxAge.set(name, options?.maxAge);
    },
    delete: (name: string) => void state.cookies.delete(name),
  }),
  headers: async () => new Headers({ "user-agent": "vitest", "x-forwarded-for": "203.0.113.7" }),
}));
/** Every password checked: verifyPassword's calls, each running the real check. */
vi.mock("@/server/auth/password", async (orig) => {
  const real = await orig<typeof import("@/server/auth/password")>();
  // Only a real check counts (RV-S3-AR1): a scrypt hash at hashPassword's own cost, with its salt and key.
  // verifyPassword refuses any other hash at once, or checks a cheaper one faster, so the time would tell.
  const cost = (await real.hashPassword("stand-in-cost")).split("$")[1];
  return {
    ...real,
    verifyPassword: async (...args: Parameters<typeof real.verifyPassword>) => {
      const [scheme, n, salt, key] = args[1].split("$");
      if (scheme === "scrypt" && n === cost && salt && key) state.passwordChecks += 1;
      return real.verifyPassword(...args);
    },
  };
});
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), after: () => undefined }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    state.redirects.push(to);
    throw Object.assign(new Error(`NEXT_REDIRECT ${to}`), { digest: `NEXT_REDIRECT;${to}` });
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/server/riot/verify-identity", async (orig) => {
  const real = await orig<typeof import("@/server/riot/verify-identity")>();
  const { RiotApiError } = await import("@/server/riot/api/client");
  return {
    ...real,
    createVerificationClient: () => ({
      async accountByRiotId(_p: string, gameName: string, tagLine: string) {
        if (gameName === "Down") throw new RiotApiError("503", 503, true);
        if (gameName === "Ghost") throw new RiotApiError("404", 404, false);
        return { puuid: `puuid-${gameName.toLowerCase()}`, gameName, tagLine };
      },
      async activePlatformByPuuid() {
        return "oc1";
      },
    }),
  };
});

import { SESSION_COOKIE } from "@/server/auth/session";
import { createSession } from "@/server/auth/sessions";
import { registerAccount } from "@/server/auth/signup";
import { FixtureStaticProvider } from "@/server/riot/static/fixture";
import { syncStaticData } from "@/server/riot/static/sync";
import { getUser } from "@/server/repositories/users";
import { players, sessions, users } from "@/server/db/schema";
import { CERTIFICATION_USERNAME, createCertificationAccount, openCertificationWindow } from "@/server/auth/certification-account";
import { deleteAccount } from "@/server/auth/account-admin";
import { explainLoginFailure } from "@/domain/login-messages";
import { resetThrottle } from "@/server/auth/throttle";
import * as accounts from "@/server/actions/users";
import * as auth from "@/server/actions/auth";
import * as playerActions from "@/server/actions/players";
import * as settingsActions from "@/server/actions/settings";
import * as matchActions from "@/server/actions/matches";
import { listAudit } from "@/server/audit/log";

let handle: DbHandle;
let ownerId: string;
let playerId: string;
let playerProfileId: string;
let otherProfileId: string;

/** Runs a server action that ends in redirect() and returns where it went (or its error result). */
async function expectRedirect(p: Promise<unknown>): Promise<string> {
  try {
    const r = await p;
    return `no redirect: ${JSON.stringify(r)}`;
  } catch (err) {
    return String((err as Error).message).replace("NEXT_REDIRECT ", "");
  }
}

async function signInAs(userId: string | null) {
  state.cookies.clear();
  if (!userId) return;
  const { token } = await createSession(handle.db, userId);
  state.cookies.set(SESSION_COOKIE, token);
}

function form(values: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
}

async function login(username: string, password: string): Promise<{ error?: string; redirect?: string }> {
  state.cookies.clear();
  state.redirects = [];
  try {
    const r = await auth.loginAction(undefined, form({ username, password, next: "/team" }));
    return { error: r?.error };
  } catch (err) {
    if (String((err as Error).message).startsWith("NEXT_REDIRECT")) return { redirect: state.redirects.at(-1) };
    throw err;
  }
}

beforeAll(async () => {
  process.env.UNIIVERSE_REQUIRE_AUTH = "true";
  process.env.DATABASE_URL = process.env.DATABASE_URL || "postgres://test-only";
  process.env.UNIIVERSE_AUTH_SECRET = "test-secret-0123456789abcdef0123456789";
  handle = await testDb();
  state.db = handle.db;
  await syncStaticData(handle.db, new FixtureStaticProvider(), { fingerprint: false });
  const owner = await registerAccount(handle.db, { username: "Ascend", password: "Owner-pass-123", role: "owner", primaryRiot: { riotId: "Owner#OCE", platform: "oc1" }, primaryRole: "MID" });
  ownerId = owner.id;
  const other = await registerAccount(handle.db, { username: "Other", password: null, role: "player", primaryRiot: { riotId: "Other#OCE", platform: "oc1" }, primaryRole: "TOP" });
  otherProfileId = other.playerId!;
});
afterAll(async () => {
  await handle.close();
  delete process.env.UNIIVERSE_REQUIRE_AUTH;
});
beforeEach(async () => {
  await resetThrottle(handle.db);
});

describe("admin account creation through the real actions", () => {
  it("creates a player with a temporary password that only works until the player chooses their own", async () => {
    await signInAs(ownerId);
    // Team access is a deliberate choice: without it nothing is created.
    expect(await accounts.createPlayerAccountAction({ username: "Rookie", riotId: "Rookie#OCE" })).toMatchObject({ ok: false, error: expect.stringMatching(/join the team/) });
    const created = await accounts.createPlayerAccountAction({ username: "Rookie", riotId: "Rookie#OCE", teamMember: true });
    expect(created.ok).toBe(true);
    playerId = created.ok ? created.data.userId : "";
    playerProfileId = created.ok ? created.data.playerId : "";
    const temp = created.ok ? created.data.temporaryPassword : "";
    expect(temp).toMatch(/^[A-Za-z2-9]{5}-[A-Za-z2-9]{5}-[A-Za-z2-9]{4}$/);
    // First sign-in with the temporary password: straight to /welcome.
    expect(await login("Rookie", temp)).toEqual({ redirect: "/welcome" });
    // Setup cannot start before the permanent password, and the password step validates.
    expect(await auth.finishSetupAction({ primaryRole: "ADC", primaryPool: ["Jinx"] })).toMatchObject({ ok: false, error: expect.stringMatching(/permanent password first/) });
    expect(await auth.setPermanentPasswordAction({ next: "Rookie-pass-2024", confirm: "Rookie-pass-2025" })).toMatchObject({ ok: false, error: expect.stringMatching(/do not match/) });
    expect(await auth.setPermanentPasswordAction({ next: "short", confirm: "short" })).toMatchObject({ ok: false });
    expect(await auth.setPermanentPasswordAction({ next: temp, confirm: temp })).toMatchObject({ ok: false, error: expect.stringMatching(/not the temporary one/) });
    expect(await expectRedirect(auth.setPermanentPasswordAction({ next: "Rookie-pass-2024", confirm: "Rookie-pass-2024" }))).toBe("/welcome");
    // The temporary password is dead; the session continues into setup.
    const cookie = state.cookies.get(SESSION_COOKIE);
    expect((await login("Rookie", temp)).error).toBeTruthy();
    state.cookies.set(SESSION_COOKIE, cookie!);
    // The required setup is done: the optional Personalise step opens next ("/", each account's start page, after it).
    expect(await expectRedirect(auth.finishSetupAction({ primaryRole: "ADC", primaryPool: ["Jinx"] }))).toBe("/welcome/personalise");
    // From now on: username + permanent password, straight into the page asked for.
    expect(await login("Rookie", "Rookie-pass-2024")).toEqual({ redirect: "/team" });
  });

  it("a normal player cannot verify, create, reset passwords, deactivate, delete or change roles", async () => {
    await signInAs(playerId);
    for (const r of [
      await accounts.verifyRiotIdAction("Anyone#OCE"),
      await accounts.createPlayerAccountAction({ username: "Sneaky", riotId: "Sneaky#OCE", teamMember: true }),
      await accounts.resetPasswordAction(ownerId),
      await accounts.setAccountActiveAction(ownerId, false),
      await accounts.deleteAccountAction(ownerId),
      await accounts.setAccountRoleAction(playerId, "owner"),
    ]) {
      expect(r.ok).toBe(false);
    }
    expect((await getUser(handle.db, playerId))!.role).toBe("player");
    expect((await getUser(handle.db, ownerId))!.isActive).toBe(true);
    expect(await login("Ascend", "Owner-pass-123")).toEqual({ redirect: "/team" });
    // Site settings and the lineup are admin-only too.
    await signInAs(playerId);
    expect((await settingsActions.runJobAction("auth-audit")).ok).toBe(false);
    expect((await playerActions.setLineupSlotAction("TOP", playerProfileId)).ok).toBe(false);
  });

  it("an admin reset issues a new temporary password; the player must change it at next sign-in", async () => {
    await signInAs(ownerId);
    const reset = await accounts.resetPasswordAction(playerId);
    expect(reset.ok).toBe(true);
    const temp = reset.ok ? reset.data.temporaryPassword : "";
    expect((await login("Rookie", "Rookie-pass-2024")).error).toBeTruthy(); // old password gone
    expect(await login("Rookie", temp)).toEqual({ redirect: "/welcome" });
    expect((await matchActions.setTeamBookmarkAction("OC1_123", true)).ok).toBe(false); // nothing else until changed
    expect(await expectRedirect(auth.setPermanentPasswordAction({ next: "Rookie-new-2025", confirm: "Rookie-new-2025" }))).toBe("/"); // setup already done
    expect(await login("Rookie", "Rookie-new-2025")).toEqual({ redirect: "/team" });
    // Changing your own password in Settings needs the current one and a matching confirmation.
    expect(await accounts.changeOwnPasswordAction({ current: "wrong-one-123", next: "Rookie-third-2026", confirm: "Rookie-third-2026" })).toMatchObject({ ok: false });
    expect(await accounts.changeOwnPasswordAction({ current: "Rookie-new-2025", next: "Rookie-third-2026", confirm: "Rookie-third-2027" })).toMatchObject({ ok: false });
    expect(await accounts.changeOwnPasswordAction({ current: "Rookie-new-2025", next: "Rookie-third-2026", confirm: "Rookie-third-2026" })).toMatchObject({ ok: true });
    expect(await login("Rookie", "Rookie-third-2026")).toEqual({ redirect: "/team" });
  });

  it("refuses to create an account Riot cannot verify, and keeps the admin's input intact on the client", async () => {
    await signInAs(ownerId);
    const down = await accounts.createPlayerAccountAction({ username: "Later", riotId: "Down#OCE", teamMember: true });
    expect(down).toMatchObject({ ok: false });
    expect(!down.ok && down.error).toMatch(/unavailable/i);
    const missing = await accounts.createPlayerAccountAction({ username: "Later", riotId: "Ghost#OCE", teamMember: true });
    expect(!missing.ok && missing.error).toMatch(/no account/i);
    expect(await handle.db.select().from(users).where(eq(users.username, "Later"))).toHaveLength(0);
    const check = await accounts.verifyRiotIdAction("Down#OCE");
    expect(check.ok && check.data.status).toBe("unavailable");
    const okCheck = await accounts.verifyRiotIdAction("Fresh#OCE");
    expect(okCheck.ok && okCheck.data.status).toBe("verified");
  });
});

describe("sign-in", () => {
  it("never accepts a username alone, rejects wrong passwords, and lets the owner keep using their password", async () => {
    expect((await login("Rookie", "")).error).toBeTruthy();
    expect((await login("Rookie", "not-my-password-1")).error).toBeTruthy();
    expect(await login("Ascend", "Owner-pass-123")).toEqual({ redirect: "/team" });
    expect(state.cookies.get(SESSION_COOKIE)).toMatch(/^s1\./);
    // Every sign-in lasts 24 hours; there is no longer "remember this device" option.
    expect(state.cookieMaxAge.get(SESSION_COOKIE)).toBe(86_400);
  });

  it("throttles repeated failures from one address", async () => {
    for (let i = 0; i < 8; i++) await login("Nobody", "wrong-password-1");
    expect((await login("Ascend", "Owner-pass-123")).error).toMatch(/Too many failed attempts/);
  });
});

describe("the certification account on the website (ADR 0021's D2; PLAN-phase8 8z)", () => {
  it("never signs in, even with its open window's own password: the generic refusal after the same wait, no session row and no cookie", async () => {
    const owner = { userId: ownerId, username: "Ascend" };
    const { userId } = await createCertificationAccount(handle.db, owner);
    try {
      const { password } = await openCertificationWindow(handle.db, owner);
      for (const [what, tried] of [["its open window's password", password], ["a wrong password", "Wrong-horse-12345"]] as const) {
        const started = Date.now();
        const checks = state.passwordChecks;
        expect(await login(CERTIFICATION_USERNAME, tried)).toEqual({ error: explainLoginFailure(CERTIFICATION_USERNAME) });
        expect(Date.now() - started).toBeGreaterThanOrEqual(395);
        // One password checked, the stand-in hash's, as for any account that cannot sign in: the wait is
        // after the check, so a skipped check would tell this account from a wrong password (P6).
        expect(state.passwordChecks - checks, `${what}: passwords checked`).toBe(1);
        expect(state.cookies.size, "cookies set").toBe(0);
        expect(state.redirects).toEqual([]);
      }
      expect(await handle.db.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, userId))).toEqual([]);
    } finally {
      await deleteAccount(handle.db, ownerId, userId);
    }
  });
});

describe("mandatory setup is enforced on the server", () => {
  it("blocks every action until setup is finished, then opens normally", async () => {
    await signInAs(ownerId);
    const created = await accounts.createPlayerAccountAction({ username: "Newbie", riotId: "Newbie#OCE", teamMember: true });
    expect(created.ok).toBe(true);
    const newbieId = created.ok ? created.data.userId : "";
    const newbieProfile = created.ok ? created.data.playerId : "";
    await signInAs(newbieId);
    // Team actions, profile edits and Riot account changes are refused while the temporary
    // password and setup are pending.
    expect((await matchActions.setTeamBookmarkAction("OC1_123", true)).ok).toBe(false);
    expect(await expectRedirect(auth.setPermanentPasswordAction({ next: "Newbie-pass-2024", confirm: "Newbie-pass-2024" }))).toBe("/welcome");
    expect((await matchActions.setTeamBookmarkAction("OC1_123", true)).ok).toBe(false);
    expect((await playerActions.saveProfilePatchAction(newbieProfile, { primaryRole: "TOP" }, null)).ok).toBe(false);
    // Saving progress works, and finishing validates on the server.
    expect(await auth.saveSetupProgressAction({ primaryRole: "TOP" })).toEqual({ ok: true });
    expect(await auth.finishSetupAction({ primaryRole: "TOP", primaryPool: [] })).toMatchObject({ ok: false });
    await expect(auth.finishSetupAction({ primaryRole: "TOP", primaryPool: ["Gwen"] })).rejects.toThrow(/NEXT_REDIRECT \/welcome\/personalise$/);
    expect((await playerActions.saveProfilePatchAction(newbieProfile, { primaryRole: "TOP", primaryPool: ["Gwen", "Jax"] }, null)).ok).toBe(true);
  });
});

describe("profiles", () => {
  it("players edit only their own profile (the roles and pools autosave, the one profile-edit action)", async () => {
    await signInAs(playerId);
    expect((await playerActions.saveProfilePatchAction(otherProfileId, { primaryRole: "TOP" }, null)).ok).toBe(false);
    expect((await playerActions.saveProfilePatchAction(playerProfileId, { primaryRole: "ADC", primaryPool: ["Jinx", "Kaisa"] }, null)).ok).toBe(true);
  });

  it("the older profile actions are gone: no unaudited delete or display-name edit left to call", () => {
    // Removed 19 Nov 2026 (admin audit D2): they skipped the display-name rule and left no activity entry.
    expect("updatePlayerAction" in playerActions).toBe(false);
    expect("deletePlayerAction" in playerActions).toBe(false);
  });

  it("deleting an account with its profile takes the username typed, is audited, and protects the admin's own", async () => {
    await signInAs(ownerId);
    const created = await accounts.createPlayerAccountAction({ username: "test", riotId: "reqwym#oc", teamMember: true });
    expect(created.ok).toBe(true);
    const ids = created.ok ? created.data : null;
    // Without the username typed (or with another), nothing is deleted.
    expect(await accounts.deleteAccountAction(ids!.userId, { eraseProfile: true })).toMatchObject({ ok: false, error: expect.stringMatching(/Type their username/) });
    expect(await accounts.deleteAccountAction(ids!.userId, { eraseProfile: true, confirmation: "someone-else" })).toMatchObject({ ok: false });
    expect(await getUser(handle.db, ids!.userId)).not.toBeNull();
    expect((await accounts.deleteAccountAction(ids!.userId, { eraseProfile: true, confirmation: "TEST" })).ok).toBe(true);
    expect(await getUser(handle.db, ids!.userId)).toBeNull();
    expect((await handle.db.select({ id: players.id }).from(players).where(eq(players.id, ids!.playerId))).length).toBe(0);
    expect((await listAudit(handle.db, 5)).find((r) => r.action === "account.delete" && r.targetName === "test")?.details).toEqual({ profileErased: true });
    // The admin's own account, typed or not, and a player's attempt on someone else's.
    const own = (await getUser(handle.db, ownerId))!;
    expect((await accounts.deleteAccountAction(ownerId, { eraseProfile: true, confirmation: own.username })).ok).toBe(false);
    expect(await getUser(handle.db, ownerId)).not.toBeNull();
    await signInAs(playerId);
    const other = (await handle.db.select({ id: users.id, username: users.username }).from(users).where(eq(users.playerId, otherProfileId)))[0]!;
    expect((await accounts.deleteAccountAction(other.id, { eraseProfile: true, confirmation: other.username })).ok).toBe(false);
    expect(await getUser(handle.db, other.id)).not.toBeNull();
  });

  it("signed-out callers get nothing", async () => {
    await signInAs(null);
    expect((await matchActions.setTeamBookmarkAction("OC1_123", true)).ok).toBe(false);
    expect((await accounts.createPlayerAccountAction({ username: "x", riotId: "x#y", teamMember: true })).ok).toBe(false);
  });
});

describe("admin activity record", () => {
  it("records who did what to whom, refused attempts record nothing, and no password is ever kept", async () => {
    await signInAs(ownerId);
    const before = (await listAudit(handle.db, 1000)).length;
    const created = await accounts.createPlayerAccountAction({ username: "Audited", riotId: "Audited#OCE", teamMember: false });
    expect(created.ok).toBe(true);
    const userId = created.ok ? created.data.userId : "";
    const reset = await accounts.resetPasswordAction(userId);
    expect(reset.ok).toBe(true);
    expect((await accounts.setAccountActiveAction(userId, false)).ok).toBe(true);
    // A real group (a capability's name is not one, and would change nothing, so record nothing: tests/db/no-op-audit.test.ts).
    expect((await accounts.setAccessGroupsAction(userId, ["player-manager"])).ok).toBe(true);
    // A player trying the same is refused, and leaves no trace.
    await signInAs(playerId);
    expect((await accounts.resetPasswordAction(userId)).ok).toBe(false);
    await signInAs(ownerId);
    expect((await accounts.deleteAccountAction(userId)).ok).toBe(true);

    const rows = (await listAudit(handle.db, 1000)).slice(0, (await listAudit(handle.db, 1000)).length - before);
    expect(rows.map((r) => r.action)).toEqual(["account.delete", "account.groups", "account.deactivate", "account.password-reset", "account.create"]);
    expect(rows.every((r) => r.actorName === "Ascend")).toBe(true);
    // The deleted account is still named: the name is kept as it was.
    expect(rows.every((r) => r.targetName === "Audited")).toBe(true);
    expect(rows.find((r) => r.action === "account.groups")?.details).toEqual({ groups: "player-manager" });
    const temp = created.ok ? created.data.temporaryPassword : "missing";
    const issued = reset.ok ? reset.data.temporaryPassword : "missing";
    expect(JSON.stringify(rows)).not.toContain(temp);
    expect(JSON.stringify(rows)).not.toContain(issued);
  });
});
