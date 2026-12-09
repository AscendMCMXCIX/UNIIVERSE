import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";

/*
  The session guards are one implementation (src/server/auth/guards.ts) whatever the session comes
  from (src/server/auth/session-state.ts). Here, the desktop's bearer session on the server: inside
  a desktop request (src/server/auth/desktop-request.ts) the bearer token alone decides who is
  asking. A browser's cookie is never read, so a desktop endpoint cannot be used with a cookie
  session, and neither the local-development owner nor the demo viewer applies. Next.js cookies
  are replaced by a small fake, as in single-sign-in.test.ts. The cookie session itself is covered
  by the sign-in tests (single-sign-in.test.ts, auth-actions.test.ts) and the desktop's snapshot by
  the desktop client's own tests (apps/desktop/e2e/guards.spec.ts).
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
import { users } from "@/server/db/schema";
import { ensureLocalOwnerAccount, getSession, requirePermission, requireSession, requireSessionForSetup, NotAuthorizedError, SESSION_COOKIE } from "@/server/auth/session";
import { bearerToken, runAsDesktopRequest } from "@/server/auth/desktop-request";
import { createSession, findSession, revokeSession } from "@/server/auth/sessions";
import { SESSION_MAX_AGE_MS } from "@/server/auth/config";
import { DEMO_VIEWER_COOKIE } from "@/server/auth/demo-viewer";
import { createUser } from "@/server/repositories/users";
import { signOutOtherDevicesAction } from "@/server/actions/account";
import { changeOwnPasswordAction } from "@/server/actions/users";

let handle: DbHandle;
const ids: Record<string, string> = {};
const PASSWORD = "Correct-horse-9";

const asDesktop = <T>(token: string | null, work: () => Promise<T>) => runAsDesktopRequest(token, work);
const who = async () => (await getSession())?.username ?? null;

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
    const { token } = await createSession(handle.db, ids.bravo!);
    expect(await asDesktop(token, who)).toBe("bravo");
    expect(await asDesktop(token, async () => (await requireSession()).username)).toBe("bravo");
    // bravo is a Standard Player: an owner's permission is refused, as on the web.
    await expect(asDesktop(token, () => requirePermission("manage-users"))).rejects.toBeInstanceOf(NotAuthorizedError);
  });

  it("never reads a cookie: a browser's session neither replaces nor stands in for the token", async () => {
    const browser = await createSession(handle.db, ids.alpha!);
    state.cookies.set(SESSION_COOKIE, browser.token);
    const { token } = await createSession(handle.db, ids.bravo!);
    expect(await asDesktop(token, who)).toBe("bravo");
    // Without a token, or with one that is not a session's, the browser's cookie is not used.
    expect(await asDesktop(null, who)).toBeNull();
    expect(await asDesktop("s1.not-a-session-token-0123456789abcdefghijklmnop", who)).toBeNull();
    await expect(asDesktop(null, requireSession)).rejects.toThrow("Please sign in.");
    // Outside a desktop request the same cookie is the browser's session, as before.
    expect(await who()).toBe("alpha");
  });

  it("ends with its session: revoked, past its 24 hours, or its account deactivated", async () => {
    const revoked = await createSession(handle.db, ids.charlie!);
    await revokeSession(handle.db, revoked.token);
    expect(await asDesktop(revoked.token, who)).toBeNull();

    const old = await createSession(handle.db, ids.charlie!, { now: new Date(Date.now() - SESSION_MAX_AGE_MS - 60_000) });
    expect(await asDesktop(old.token, who)).toBeNull();

    const live = await createSession(handle.db, ids.delta!);
    expect(await asDesktop(live.token, who)).toBe("delta");
    await handle.db.update(users).set({ isActive: false }).where(eq(users.id, ids.delta!));
    expect(await asDesktop(live.token, who)).toBeNull();
    await handle.db.update(users).set({ isActive: true }).where(eq(users.id, ids.delta!));
  });

  it("is never the local-development owner or the demo viewer", async () => {
    // Local development without required accounts: a browser with no cookie is the automatic
    // local owner (an administrator). A desktop request with no session is nobody.
    process.env.UNIIVERSE_REQUIRE_AUTH = "false";
    await ensureLocalOwnerAccount(handle.db);
    expect(await who()).toBe("local-owner");
    expect(await asDesktop(null, who)).toBeNull();
    state.cookies.set(DEMO_VIEWER_COOKIE, "member");
    expect(await asDesktop(null, who)).toBeNull();
  });

  it("still owes its setup: only the setup's own guard lets it through", async () => {
    const { token } = await createSession(handle.db, ids.charlie!);
    await handle.db.update(users).set({ mustChangePassword: true }).where(eq(users.id, ids.charlie!));
    await expect(asDesktop(token, requireSession)).rejects.toThrow("Finish your first-time setup");
    expect(await asDesktop(token, async () => (await requireSessionForSetup()).username)).toBe("charlie");
    await handle.db.update(users).set({ mustChangePassword: false }).where(eq(users.id, ids.charlie!));
  });

  it("is looked up once per request and kept for the rest of it", async () => {
    const { token } = await createSession(handle.db, ids.bravo!);
    const seen = await asDesktop(token, async () => {
      const first = await who();
      await revokeSession(handle.db, token);
      return [first, await who()];
    });
    expect(seen).toEqual(["bravo", "bravo"]);
    // The next request finds the session gone.
    expect(await asDesktop(token, who)).toBeNull();
  });

  it("keeps separate requests apart, even when they overlap", async () => {
    const a = await createSession(handle.db, ids.alpha!);
    const b = await createSession(handle.db, ids.bravo!);
    const slow = asDesktop(a.token, async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return who();
    });
    const fast = asDesktop(b.token, who);
    expect(await Promise.all([slow, fast])).toEqual(["alpha", "bravo"]);
  });
});

describe("this device's session, when an account's other sessions end", () => {
  it("is the desktop's own when the desktop asks, and the browser's when a browser asks", async () => {
    const desktop = await createSession(handle.db, ids.bravo!);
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
    const desktop = await createSession(handle.db, ids.charlie!);
    const browser = await createSession(handle.db, ids.charlie!);
    const result = await asDesktop(desktop.token, () => changeOwnPasswordAction({ current: PASSWORD, next: "Another-horse-42", confirm: "Another-horse-42" }));
    expect(result).toEqual({ ok: true, data: null });
    expect(await asDesktop(desktop.token, who)).toBe("charlie");
    expect(await findSession(handle.db, browser.token)).toBeNull();
  });
});

describe("the bearer header", () => {
  it("is read only in its exact form", () => {
    expect(bearerToken("Bearer s1.abc-DEF_123")).toBe("s1.abc-DEF_123");
    for (const bad of [null, undefined, "", "Bearer", "Bearer ", "bearer s1.abc", "Basic czE6YWJj", "Bearer s1.abc extra", " Bearer s1.abc", "Bearer s1.a\nb", `Bearer ${"a".repeat(513)}`]) {
      expect(bearerToken(bad)).toBeNull();
    }
  });
});
