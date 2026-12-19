import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";

/*
  The session guards are one implementation (src/server/auth/guards.ts) whatever the session comes
  from (src/server/auth/session-state.ts). Here, the desktop's bearer session on the server: inside
  a desktop request (src/server/auth/desktop-request.ts) the bearer token alone decides who is
  asking, and only a desktop session's token ("d1.", client 'desktop') stands for one. A browser's
  cookie is never read, so a desktop endpoint cannot be used with a cookie session, and neither the
  local-development owner nor the demo viewer applies. The two kinds never stand in for each other,
  even for rows made by hand with the other kind's mark. Every guard gives an account's desktop
  session the answer it gives the same account's website session, for each kind of account the
  guards tell apart (the last block). Next.js cookies are replaced by a small fake, as in
  single-sign-in.test.ts. The cookie session itself is covered by the sign-in tests
  (single-sign-in.test.ts, auth-actions.test.ts) and the desktop's snapshot by the desktop client's
  own tests (apps/desktop/e2e/guards.spec.ts).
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

import { eq } from "drizzle-orm";
import { players, users } from "@/server/db/schema";
import {
  currentSessionToken,
  ensureLocalOwnerAccount,
  getSession,
  requireOpenableProfile,
  requireOwner,
  requirePermission,
  requirePlayerEditor,
  requireRiotAccountEditor,
  requireSession,
  requireSessionForSetup,
  requireTeamMember,
  NotAuthorizedError,
  SESSION_COOKIE,
} from "@/server/auth/session";
import { CAPABILITY_KEYS, type Permission } from "@/server/auth/permissions";
import { desktopRequest, runAsDesktopRequest } from "@/server/auth/desktop-request";
import { createSession, endDesktopSession, findSession, hashSessionToken, revokeSession } from "@/server/auth/sessions";
import { desktopBearer } from "@/server/auth/token-shape";
import { sessionForToken } from "@/server/auth/session";
import { sessions } from "@/server/db/schema";
import { SESSION_MAX_AGE_MS } from "@/server/auth/config";
import { DEMO_SETUP_USERNAMES, DEMO_VIEWER_COOKIE } from "@/server/auth/demo-viewer";
import { getOrCreateTeam } from "@/server/repositories/team";
import { createUser } from "@/server/repositories/users";
import { signOutOtherDevicesAction } from "@/server/actions/account";
import { changeOwnPasswordAction } from "@/server/actions/users";

let handle: DbHandle;
const ids: Record<string, string> = {};
const PASSWORD = "Correct-horse-9";

const asDesktop = <T>(token: string | null, work: () => Promise<T>) => runAsDesktopRequest(token, work);
const who = async () => (await getSession())?.username ?? null;
/** A desktop session, as the desktop's sign-in opens one. */
const desktopSession = (userId: string, options: { now?: Date } = {}) => createSession(handle.db, userId, { client: "desktop", ...options });

/** A promise the test opens when it chooses: requests interleave in a set order, not by timers. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}

beforeAll(async () => {
  handle = await testDb();
  state.db = handle.db;
  for (const name of ["alpha", "bravo", "charlie", "delta"]) ids[name] = (await createUser(handle.db, { username: name, password: PASSWORD, role: name === "alpha" ? "owner" : "player", setupCompletedAt: new Date() })).id;
});
afterAll(async () => {
  await handle.close();
  delete process.env.UNIIVERSE_REQUIRE_AUTH;
});
beforeEach(() => {
  state.cookies.clear();
  delete process.env.UNIIVERSE_REQUIRE_AUTH;
});

describe("a desktop request's session", () => {
  it("comes from its bearer token, and the guards decide with it", async () => {
    const { token } = await desktopSession(ids.bravo!);
    expect(await asDesktop(token, who)).toBe("bravo");
    expect(await asDesktop(token, async () => (await requireSession()).username)).toBe("bravo");
    // bravo is a Standard Player: an owner's permission is refused, as on the web.
    await expect(asDesktop(token, () => requirePermission("manage-users"))).rejects.toBeInstanceOf(NotAuthorizedError);
  });

  it("never reads a cookie: a browser's session neither replaces nor stands in for the token", async () => {
    const browser = await createSession(handle.db, ids.alpha!);
    state.cookies.set(SESSION_COOKIE, browser.token);
    const { token } = await desktopSession(ids.bravo!);
    expect(await asDesktop(token, who)).toBe("bravo");
    // Without a token, or with one that is not a desktop session's, the browser's cookie is not used.
    expect(await asDesktop(null, who)).toBeNull();
    expect(await asDesktop("s1.not-a-session-token-0123456789abcdefghijklmnop", who)).toBeNull();
    // A live website session's token is no desktop session, as a bearer.
    expect(await asDesktop(browser.token, who)).toBeNull();
    await expect(asDesktop(null, requireSession)).rejects.toThrow("Please sign in.");
    // Outside a desktop request the same cookie is the browser's session, as before.
    expect(await who()).toBe("alpha");
  });

  it("ends with its session: ended, past its 24 hours, or its account deactivated", async () => {
    const revoked = await desktopSession(ids.charlie!);
    // The website's sign-out never ends a desktop session; the desktop's own does.
    await revokeSession(handle.db, revoked.token);
    expect(await asDesktop(revoked.token, who)).toBe("charlie");
    expect(await endDesktopSession(handle.db, revoked.token)).toBe(1);
    expect(await asDesktop(revoked.token, who)).toBeNull();

    const old = await desktopSession(ids.charlie!, { now: new Date(Date.now() - SESSION_MAX_AGE_MS - 60_000) });
    expect(await asDesktop(old.token, who)).toBeNull();

    const live = await desktopSession(ids.delta!);
    expect(await asDesktop(live.token, who)).toBe("delta");
    await handle.db.update(users).set({ isActive: false }).where(eq(users.id, ids.delta!));
    expect(await asDesktop(live.token, who)).toBeNull();
    await handle.db.update(users).set({ isActive: true }).where(eq(users.id, ids.delta!));
  });

  it("is never the local-development owner", async () => {
    // Local development without required accounts: a browser with no cookie is the automatic
    // local owner (an administrator). A desktop request with no session is nobody.
    process.env.UNIIVERSE_REQUIRE_AUTH = "false";
    await ensureLocalOwnerAccount(handle.db);
    expect(await who()).toBe("local-owner");
    expect(await asDesktop(null, who)).toBeNull();
  });

  it("is never the demo viewer, even where the demo viewer applies", async () => {
    // The local in-memory demo is the one configuration where a browser's demo viewer cookie
    // chooses who it is (src/server/auth/demo-viewer.ts). There, a browser with the cookie is the
    // demo's newcomer; a desktop request with the same cookie and no session is nobody.
    vi.stubEnv("UNIIVERSE_REQUIRE_AUTH", "false");
    vi.stubEnv("UNIIVERSE_DB_MODE", "memory");
    vi.stubEnv("UNIIVERSE_SEED_DEMO", "true");
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("VERCEL_ENV", "");
    try {
      await createUser(handle.db, { username: DEMO_SETUP_USERNAMES.newcomer, password: PASSWORD, role: "player", setupCompletedAt: null });
      state.cookies.set(DEMO_VIEWER_COOKIE, "newcomer");
      expect(await who()).toBe(DEMO_SETUP_USERNAMES.newcomer);
      expect(await asDesktop(null, who)).toBeNull();
      await expect(asDesktop(null, requireSessionForSetup)).rejects.toThrow("Please sign in.");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("still owes its setup: only the setup's own guard lets it through", async () => {
    const { token } = await desktopSession(ids.charlie!);
    await handle.db.update(users).set({ mustChangePassword: true }).where(eq(users.id, ids.charlie!));
    await expect(asDesktop(token, requireSession)).rejects.toThrow("Finish your first-time setup");
    expect(await asDesktop(token, async () => (await requireSessionForSetup()).username)).toBe("charlie");
    await handle.db.update(users).set({ mustChangePassword: false }).where(eq(users.id, ids.charlie!));
  });

  it("is looked up once per request and kept for the rest of it", async () => {
    const { token } = await desktopSession(ids.bravo!);
    const seen = await asDesktop(token, async () => {
      const first = await who();
      await endDesktopSession(handle.db, token);
      return [first, await who()];
    });
    expect(seen).toEqual(["bravo", "bravo"]);
    // The next request finds the session gone.
    expect(await asDesktop(token, who)).toBeNull();
  });

  it("stays inside its request: a browser's request that runs while it waits sees neither its token nor its session", async () => {
    const browser = await createSession(handle.db, ids.alpha!);
    const desktop = await desktopSession(ids.bravo!);
    state.cookies.set(SESSION_COOKIE, browser.token);
    const waiting = gate();
    const pending = asDesktop(desktop.token, async () => {
      await waiting.opened;
      return [await who(), await currentSessionToken()];
    });
    // The desktop request is suspended; a browser's request runs now.
    const seen = { desktopRequest: desktopRequest() === undefined ? "none" : "present", who: await who(), token: (await currentSessionToken()) === browser.token ? "the browser's" : "another" };
    waiting.open();
    expect(seen).toEqual({ desktopRequest: "none", who: "alpha", token: "the browser's" });
    expect(await pending).toEqual(["bravo", desktop.token]);
  });

  it("keeps overlapping desktop requests apart, whichever resumes first", async () => {
    const a = await desktopSession(ids.alpha!);
    const b = await desktopSession(ids.bravo!);
    const [first, second] = [gate(), gate()];
    const firstRequest = asDesktop(a.token, async () => {
      await first.opened;
      return [await who(), await currentSessionToken()];
    });
    const secondRequest = asDesktop(b.token, async () => {
      await second.opened;
      return [await who(), await currentSessionToken()];
    });
    // The first request resumes while the second is still in flight, then the second.
    first.open();
    expect(await firstRequest).toEqual(["alpha", a.token]);
    second.open();
    expect(await secondRequest).toEqual(["bravo", b.token]);
  });
});

describe("this device's session, when an account's other sessions end", () => {
  it("is the desktop's own when the desktop asks, and the browser's when a browser asks", async () => {
    const desktop = await desktopSession(ids.bravo!);
    const browser = await createSession(handle.db, ids.bravo!);
    state.cookies.set(SESSION_COOKIE, browser.token);
    expect(await asDesktop(desktop.token, signOutOtherDevicesAction)).toEqual({ ok: true, data: null });
    expect(await asDesktop(desktop.token, who)).toBe("bravo");
    expect(await findSession(handle.db, browser.token)).toBeNull();

    // And from a browser, the desktop is one of the other devices.
    const again = await createSession(handle.db, ids.bravo!);
    state.cookies.set(SESSION_COOKIE, again.token);
    expect(await signOutOtherDevicesAction()).toEqual({ ok: true, data: null });
    expect(await findSession(handle.db, again.token)).not.toBeNull();
    expect(await findSession(handle.db, desktop.token)).toBeNull();
  });

  it("stays signed in on the desktop after it changes the password there", async () => {
    const desktop = await desktopSession(ids.charlie!);
    const browser = await createSession(handle.db, ids.charlie!);
    const result = await asDesktop(desktop.token, () => changeOwnPasswordAction({ current: PASSWORD, next: "Another-horse-42", confirm: "Another-horse-42" }));
    expect(result).toEqual({ ok: true, data: null });
    expect(await asDesktop(desktop.token, who)).toBe("charlie");
    expect(await findSession(handle.db, browser.token)).toBeNull();
  });

  it("is the browser's own when a browser changes the password: it stays signed in, and the account's other sessions end", async () => {
    const browser = await createSession(handle.db, ids.delta!);
    const desktop = await desktopSession(ids.delta!);
    state.cookies.set(SESSION_COOKIE, browser.token);
    expect(await changeOwnPasswordAction({ current: PASSWORD, next: "Third-horse-77", confirm: "Third-horse-77" })).toEqual({ ok: true, data: null });
    expect(await findSession(handle.db, browser.token)).not.toBeNull();
    expect(await who()).toBe("delta");
    expect(await findSession(handle.db, desktop.token)).toBeNull();
  });
});

describe("every guard, for every kind of account", () => {
  /*
    The guards decide from the session's fields: the role, the administrator flag, the capabilities
    (a base level, a custom set, access groups), team membership, the player profile and the setup.
    For an account of each kind, a website session's token goes in the browser's cookie and a
    desktop session's in a desktop request's bearer header, and every guard must answer both the
    same: the two answer sets are deep-equal. The web's answers are anchored first, so the comparison
    cannot pass on two equally wrong sessions.
  */
  const PERMISSIONS: readonly Permission[] = [...CAPABILITY_KEYS, "manage-users", "manage-branding", "manage-data"];

  it("answers an account's desktop session as it answers the same account's website session", async () => {
    const team = await getOrCreateTeam(handle.db);
    const profile = async (displayName: string, teamMember = true) => (await handle.db.insert(players).values({ teamId: team.id, displayName, teamMember }).returning({ id: players.id }))[0]!.id;
    const account = async (username: string, playerId: string | null, set: Partial<typeof users.$inferInsert> = {}, setupCompletedAt: Date | null = new Date()) => {
      const { id } = await createUser(handle.db, { username, password: PASSWORD, role: "player", playerId, setupCompletedAt });
      if (Object.keys(set).length) await handle.db.update(users).set(set).where(eq(users.id, id));
      return id;
    };
    const profiles = { administrator: await profile("Parity Admin"), lineup: await profile("Parity Lineup"), custom: await profile("Parity Custom"), personal: await profile("Parity Solo", false), standard: await profile("Parity Standard"), setup: await profile("Parity Newcomer") };
    const accounts: Record<string, string> = {
      owner: ids.alpha!,
      administrator: await account("parity-admin", profiles.administrator, { isAdmin: true }),
      lineup: await account("parity-lineup", profiles.lineup, { accessGroups: ["lineup-manager", "player-manager"] }),
      custom: await account("parity-custom", profiles.custom, { customCapabilities: ["view-team", "manage-matches"] }),
      personal: await account("parity-solo", profiles.personal),
      standard: await account("parity-standard", profiles.standard),
      setup: await account("parity-newcomer", profiles.setup, {}, null),
    };

    const answer = (work: () => Promise<unknown>) => work().then(() => "ok", (err: unknown) => `refused: ${err instanceof Error ? err.message : String(err)}`);
    const guards: [string, () => Promise<unknown>][] = [
      ["requireSession", requireSession],
      ["requireSessionForSetup", requireSessionForSetup],
      ["requireTeamMember", requireTeamMember],
      ["requireOwner", requireOwner],
      ...PERMISSIONS.map((p): [string, () => Promise<unknown>] => [`requirePermission ${p}`, () => requirePermission(p)]),
      ...Object.entries(profiles).flatMap(([kind, playerId]): [string, () => Promise<unknown>][] => [
        [`requirePlayerEditor ${kind}`, () => requirePlayerEditor(playerId)],
        [`requireRiotAccountEditor ${kind}`, () => requireRiotAccountEditor(playerId)],
        [`requireOpenableProfile ${kind}`, async () => requireOpenableProfile((await requireSessionForSetup()), playerId)],
      ]),
    ];

    const web: Record<string, Record<string, string>> = {};
    const desktop: Record<string, Record<string, string>> = {};
    for (const [kind, userId] of Object.entries(accounts)) {
      const cookie = await createSession(handle.db, userId);
      const bearer = await desktopSession(userId);
      web[kind] = {};
      desktop[kind] = {};
      for (const [name, guard] of guards) {
        state.cookies.set(SESSION_COOKIE, cookie.token);
        web[kind]![name] = await answer(guard);
        state.cookies.clear();
        desktop[kind]![name] = await asDesktop(bearer.token, () => answer(guard));
      }
    }

    // The web's answers tell the kinds apart.
    expect(web.owner).toMatchObject({ requireOwner: "ok", "requirePermission manage-users": "ok", "requireOpenableProfile personal": "ok" });
    expect(web.administrator).toMatchObject({ requireOwner: "refused: Only the Owner can do that.", "requirePermission manage-users": "ok", "requirePermission manage-data": "ok", "requireOpenableProfile personal": "ok" });
    expect(web.lineup).toMatchObject({ "requirePermission manage-lineup": "ok", "requirePermission manage-players": "ok", "requirePermission manage-users": "refused: You do not have permission to do that.", "requirePlayerEditor standard": "ok" });
    expect(web.custom).toMatchObject({ "requirePermission manage-matches": "ok", "requirePermission view-players": "refused: You do not have permission to do that.", "requirePermission edit-own-profile": "refused: You do not have permission to do that." });
    expect(web.personal).toMatchObject({ requireSession: "ok", requireTeamMember: expect.stringMatching(/^refused: /), "requirePermission view-team": "refused: You do not have permission to do that.", "requirePlayerEditor personal": "ok" });
    expect(web.standard).toMatchObject({ requireTeamMember: "ok", "requirePlayerEditor standard": "ok", "requirePlayerEditor lineup": "refused: You do not have permission to do that.", "requireRiotAccountEditor standard": "ok", "requireOpenableProfile personal": "refused: Player not found." });
    expect(web.setup).toMatchObject({ requireSession: expect.stringMatching(/^refused: Finish your first-time setup/), requireSessionForSetup: "ok" });

    // And the desktop's are the same, guard by guard.
    const differences = Object.keys(accounts).flatMap((kind) => guards.map(([name]) => name).filter((name) => web[kind]![name] !== desktop[kind]![name]).map((name) => `${kind} / ${name}: web ${web[kind]![name]}, desktop ${desktop[kind]![name]}`));
    expect(differences).toEqual([]);
    expect(desktop).toEqual(web);
    expect(guards.length * Object.keys(accounts).length).toBe((4 + PERMISSIONS.length + 3 * Object.keys(profiles).length) * 7);
  });
});

describe("the bearer header, and the two kinds of token", () => {
  it("is read only in its exact form, and only for a desktop session's token", async () => {
    const { token } = await desktopSession(ids.bravo!);
    expect(desktopBearer(`Bearer ${token}`)).toBe(token);
    const web = await createSession(handle.db, ids.bravo!);
    for (const bad of [null, undefined, "", "Bearer", "Bearer ", `bearer ${token}`, `Basic ${token}`, `Bearer ${token} extra`, ` Bearer ${token}`, `Bearer ${token}\n`, `Bearer ${web.token}`, `Bearer ${"a".repeat(513)}`]) {
      expect(desktopBearer(bad)).toBeNull();
    }
  });

  it("never lets one kind stand for the other, even for a row made by hand with the other kind's mark", async () => {
    const web = await createSession(handle.db, ids.bravo!);
    const desktop = await desktopSession(ids.bravo!);
    expect((await sessionForToken(handle.db, web.token, "web"))?.username).toBe("bravo");
    expect((await sessionForToken(handle.db, desktop.token, "desktop"))?.username).toBe("bravo");
    expect(await sessionForToken(handle.db, web.token, "desktop")).toBeNull();
    expect(await sessionForToken(handle.db, desktop.token, "web")).toBeNull();
    state.cookies.set(SESSION_COOKIE, web.token);
    expect((await getSession())?.username).toBe("bravo");
    // A desktop session's token in the cookie is no session (here, local development: the automatic owner, never bravo).
    state.cookies.set(SESSION_COOKIE, desktop.token);
    expect((await getSession())?.username).not.toBe("bravo");
    // A desktop token whose row is a website session's (client NULL), and a website token whose row is marked 'desktop'.
    await handle.db.update(sessions).set({ client: null }).where(eq(sessions.tokenHash, hashSessionToken(desktop.token)));
    await handle.db.update(sessions).set({ client: "desktop" }).where(eq(sessions.tokenHash, hashSessionToken(web.token)));
    expect(await findSession(handle.db, desktop.token)).toBeNull();
    expect(await findSession(handle.db, web.token)).toBeNull();
    expect(await asDesktop(desktop.token, who)).toBeNull();
    state.cookies.set(SESSION_COOKIE, web.token);
    expect((await getSession())?.username).not.toBe("bravo");
  });
});
