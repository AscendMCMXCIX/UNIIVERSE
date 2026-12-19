import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";

/*
  The desktop's action call end to end, in one process: the desktop's own client
  (apps/desktop/src/platform/server-actions.ts) and native wrapper (native.ts), through a stand-in
  for the shell's server_request command, into the server's real endpoint
  (POST /api/desktop/actions/run) running real actions on a real database. What a component on the
  desktop gets back is what it would get on the web: the result, a redirect followed, the
  production error with the digest the server logged; and a session that is over ends on the device.

  The stand-in does what the shell does (apps/desktop/src-tauri/src/server.rs): it sends the body as
  JSON with the stored token as a bearer header, forgets the token on a 401 for the token it still
  holds, and passes the answer's JSON back (null when there is none) with `ended`, true for that 401
  alone; and it answers session_status with the session it holds, read again from the server's
  database when asked with `refresh` (8v: after a session action, the page refreshes the session,
  then loads the redirect as a new document, which the stand-in window records). The shell's own
  checks of paths, methods and redirects are tested in its Rust tests and the native check.
*/

const state = vi.hoisted(() => ({
  db: null as unknown,
  revalidated: [] as string[],
  bookmark: null as null | "throw",
}));

vi.mock("@/server/bootstrap", () => ({ getAppDb: async () => state.db }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => undefined, delete: () => undefined }),
  headers: async () => new Headers({ "user-agent": "vitest" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => void state.revalidated.push(path), revalidateTag: () => undefined }));
vi.mock("@/server/actions/matches", async (original) => {
  const real = await original<typeof import("@/server/actions/matches")>();
  return {
    ...real,
    setTeamBookmarkAction: async (...args: Parameters<typeof real.setTeamBookmarkAction>) => {
      if (state.bookmark === "throw") throw new Error(`Database said no about ${String(args[0])}`);
      return real.setTeamBookmarkAction(...args);
    },
  };
});

import { eq } from "drizzle-orm";
import { users } from "@/server/db/schema";
import { POST } from "@/app/api/desktop/actions/run/route";
import { createSession, endDesktopSession, findSession } from "@/server/auth/sessions";
import { setAccountActive } from "@/server/auth/account-admin";
import { createUser, getUser } from "@/server/repositories/users";
import { installCapture } from "@/server/sync/capture";
import { registerRouter, type DesktopRouter } from "../../apps/desktop/src/router/context";
import { onSignedOut } from "../../apps/desktop/src/platform/native";
import { callServerAction, DesktopActionError, SERVER_ERROR_MESSAGE } from "../../apps/desktop/src/platform/server-actions";

let handle: DbHandle;
const ids: Record<string, string> = {};
const PASSWORD = "Correct-horse-9";

/** The stand-in shell: the token it holds, every request it sent, and every answer's status and body. */
const shell = {
  token: null as string | null,
  sent: [] as { method: string; path: string; authorization: string }[],
  statuses: [] as number[],
  bodies: [] as unknown[],
  async invoke(command: string, args: { method: string; path: string; body?: unknown; refresh?: boolean }) {
    if (command === "session_status") {
      navigation.push(`session_status refresh=${args.refresh === true}`);
      const found = shell.token ? await findSession(handle.db, shell.token) : null;
      return found ? { state: "live", refreshed: args.refresh === true, mustChangePassword: (await getUser(handle.db, found.userId))!.mustChangePassword } : { state: "none" };
    }
    if (command !== "server_request") throw `Command ${command} not allowed by ACL`;
    if (!shell.token) throw { kind: "signedOut", message: "not signed in" };
    const sentWith = shell.token;
    const authorization = `Bearer ${sentWith}`;
    shell.sent.push({ method: args.method, path: args.path, authorization });
    const response = await POST(new Request(`http://localhost${args.path}`, { method: args.method, headers: { authorization, "content-type": "application/json" }, body: JSON.stringify(args.body) }));
    // As the shell does (src-tauri/src/commands.rs, PageReply): a 401 for the token it still holds
    // ends that session, and the reply says so (`ended`, K3); the page acts on `ended` alone.
    const ended = response.status === 401 && shell.token === sentWith;
    if (ended) shell.token = null;
    const text = await response.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    shell.statuses.push(response.status);
    shell.bodies.push(body);
    return { status: response.status, body, ended };
  },
};

const navigation: string[] = [];
const router: DesktopRouter = {
  push: (href) => void navigation.push(`push ${href}`),
  replace: (href) => void navigation.push(`replace ${href}`),
  refresh: () => void navigation.push("refresh"),
  back: () => undefined,
  forward: () => undefined,
  prefetch: () => undefined,
};

async function signInAs(name: string): Promise<string> {
  // A desktop session, as the desktop's sign-in opens one.
  const { token } = await createSession(handle.db, ids[name]!, { client: "desktop" });
  shell.token = token;
  return token;
}

beforeAll(async () => {
  handle = await testDb();
  state.db = handle.db;
  await installCapture(handle.db);
  for (const name of ["olive", "pat", "temp"]) ids[name] = (await createUser(handle.db, { username: name, password: PASSWORD, role: name === "olive" ? "owner" : "player", setupCompletedAt: new Date() })).id;
  await handle.db.update(users).set({ mustChangePassword: true }).where(eq(users.id, ids.temp!));
  // A new document: location.replace, recorded (apps/desktop/src/router/document.ts, loadDocument).
  (globalThis as { window?: unknown }).window = { __TAURI_INTERNALS__: shell, location: { replace: (path: string) => void navigation.push(`load ${path}`) } };
  registerRouter(router);
});
afterAll(async () => {
  registerRouter(null);
  delete (globalThis as { window?: unknown }).window;
  await handle.close();
});
beforeEach(() => {
  state.revalidated.length = 0;
  state.bookmark = null;
  navigation.length = 0;
  shell.sent.length = 0;
  shell.statuses.length = 0;
  shell.bodies.length = 0;
  shell.token = null;
});

describe("the desktop's action call, client to server", () => {
  it("runs the server's action with the device's session and gives the component its result", async () => {
    const token = await signInAs("pat");
    const result = await callServerAction("changeDisplayNameAction", ["Pat through the client"]);
    expect(result).toEqual({ ok: true, data: { displayName: "Pat through the client" } });
    expect((await getUser(handle.db, ids.pat!))!.displayName).toBe("Pat through the client");
    expect(shell.sent).toEqual([{ method: "POST", path: "/api/desktop/actions/run", authorization: `Bearer ${token}` }]);
    // It revalidated: the web's pages were, and the device renders its page again.
    expect(state.revalidated.length).toBeGreaterThan(0);
    expect(navigation).toEqual(["refresh"]);
  });

  it("carries undefined fields there and dates back", async () => {
    await signInAs("pat");
    await callServerAction("changeDisplayNameAction", ["Pat, audited through the client"]);
    await signInAs("olive");
    const result = (await callServerAction("personActivityAction", [{ userId: ids.pat, playerId: undefined }])) as { ok: boolean; data: { entries: { at: unknown }[] } };
    expect(result.ok).toBe(true);
    expect(result.data.entries.length).toBeGreaterThan(0);
    for (const entry of result.data.entries) expect(entry.at).toBeInstanceOf(Date);
    // A read: nothing to render again.
    expect(navigation).toEqual(["refresh"]);
  });

  it("after a temporary password is made permanent, refreshes the session, then loads the redirect as a new document; the device's own session goes on (8v)", async () => {
    const token = await signInAs("temp");
    const call = callServerAction("setPermanentPasswordAction", [{ next: "A-new-password-7", confirm: "A-new-password-7" }]);
    let settled = false;
    call.then(
      () => (settled = true),
      () => (settled = true),
    );
    await vi.waitFor(() => expect(navigation.at(-1)).toBe("load /"));
    // The session, asked of the server once the password was set; then the new document; never a push.
    expect(navigation).toEqual(["session_status refresh=true", "load /"]);
    expect(shell.sent.map(({ path }) => path)).toEqual(["/api/desktop/actions/run"]);
    expect(settled).toBe(false);
    // The password is set and the device's own session goes on, with the new password's state.
    expect((await getUser(handle.db, ids.temp!))!.mustChangePassword).toBe(false);
    expect(await findSession(handle.db, token)).not.toBeNull();
  });

  it("gives the component the action's own refusal, as the web does", async () => {
    await signInAs("pat");
    const result = await callServerAction("resetPasswordAction", [ids.olive]);
    expect(result).toMatchObject({ ok: false });
    expect(navigation).toEqual([]);
  });

  it("rejects an action that threw with the web's production error, carrying the digest the server logged", async () => {
    await signInAs("olive");
    state.bookmark = "throw";
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const error = (await callServerAction("setTeamBookmarkAction", ["NA1_42", true, { share: false }]).catch((e: unknown) => e)) as Error & { digest?: string };
      expect(error).not.toBeInstanceOf(DesktopActionError);
      expect(error.message).toBe(SERVER_ERROR_MESSAGE);
      expect(error.digest).toMatch(/^\d+$/);
      expect(String(logged.mock.calls[0]?.[0])).toContain(`digest ${error.digest}`);
      // One line, the digest and the error's code (ADR 0025): nothing of the error itself.
      expect(logged.mock.calls[0]).toHaveLength(1);
      // The server's message stays on the server.
      expect(JSON.stringify(error)).not.toContain("Database said no");
      expect(error.message).not.toContain("NA1_42");
    } finally {
      logged.mockRestore();
    }
  });

  it("ends the session on the device when the server has ended it, and sends nothing more", async () => {
    const token = await signInAs("pat");
    await endDesktopSession(handle.db, token);
    const ended = vi.fn();
    const stop = onSignedOut(ended);
    try {
      expect(await callServerAction("ownSocialLinksAction", []).catch((e: unknown) => e)).toMatchObject({ name: "DesktopActionError", failure: "signed-out" });
      expect(shell.token).toBeNull();
      expect(ended).toHaveBeenCalledTimes(1);
      // The next call finds no session on the device: nothing is sent.
      expect(await callServerAction("ownSocialLinksAction", []).catch((e: unknown) => e)).toMatchObject({ failure: "signed-out" });
      expect(shell.sent).toHaveLength(1);
      expect(ended).toHaveBeenCalledTimes(2);
    } finally {
      stop();
    }
  });

  it("ends the session on the device when the account ended, as for any 401 (the shell acts on account-ended itself)", async () => {
    const ended = (await createUser(handle.db, { username: "client-ended", password: PASSWORD, role: "player", setupCompletedAt: new Date() })).id;
    ids["client-ended"] = ended;
    await signInAs("client-ended");
    await setAccountActive(handle.db, ids.olive!, ended, false);
    const signedOut = vi.fn();
    const stop = onSignedOut(signedOut);
    try {
      expect(await callServerAction("ownSocialLinksAction", []).catch((e: unknown) => e)).toMatchObject({ name: "DesktopActionError", failure: "signed-out" });
      expect(shell.token).toBeNull();
      expect(signedOut).toHaveBeenCalledTimes(1);
      expect(shell.statuses).toEqual([401]);
      expect(shell.bodies).toEqual([{ ok: false, error: "account-ended" }]);
    } finally {
      stop();
    }
  });

  it("sends nothing for an action outside the catalogue", async () => {
    await signInAs("olive");
    expect(await callServerAction("setAdministratorAction", [ids.pat, true]).catch((e: unknown) => e)).toMatchObject({ failure: "refused" });
    expect(shell.sent).toEqual([]);
    expect((await getUser(handle.db, ids.pat!))!.role).toBe("player");
  });
});
