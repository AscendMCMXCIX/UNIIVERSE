import { afterEach, describe, expect, it, vi } from "vitest";
import { connectionState, IMAGE_BASE_OUTSIDE_SHELL, inShell, NativeError, onSignedOut, serverRequest, sessionStatus, signIn, signOut, updateCheck } from "./native";
import { serverAnswers } from "./sync-status";

/*
  The native wrapper (src/platform/native.ts) against a stand-in for the shell's internals, which
  @tauri-apps/api's invoke calls: the commands' names and arguments, the errors by kind, the
  signed-out signal, and nothing sent outside the shell.
*/

type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;
const g = globalThis as { window?: { __TAURI_INTERNALS__?: { invoke: Invoke } } };

function shell(invoke: Invoke) {
  const calls: { command: string; args: unknown }[] = [];
  g.window = {
    __TAURI_INTERNALS__: {
      invoke: (command, args) => {
        calls.push({ command, args });
        return invoke(command, args);
      },
    },
  };
  return calls;
}

afterEach(() => {
  delete g.window;
});

describe("the native wrapper", () => {
  it("sends nothing outside the shell", async () => {
    expect(inShell()).toBe(false);
    await expect(serverRequest("GET", "/api/desktop/sync/pull")).rejects.toMatchObject({ name: "NativeError", kind: "unavailable" });
    await expect(sessionStatus()).rejects.toBeInstanceOf(NativeError);
  });

  it("calls the shell's commands by name with their arguments", async () => {
    const status = { state: "none", server: "https://uniiverse.example", updates: false };
    const answers: Record<string, unknown> = {
      server_request: { status: 200, body: { ok: true }, ended: false },
      session_status: status,
      sign_in: { status: 200, body: { ok: true }, restarting: false },
      sign_out: { restarting: false },
    };
    const calls = shell(async (command) => answers[command] ?? null);
    expect(inShell()).toBe(true);
    // A reply without `disk` may not be stored on the disk (8ab), and without `stamp` has none (9aa).
    expect(await serverRequest("POST", "/api/desktop/actions/run", { action: "a", args: [] })).toEqual({ status: 200, body: { ok: true }, ended: false, disk: false, stamp: null });
    await serverRequest("GET", "/api/desktop/sync/pull?cursor=1.0");
    // A status without the copy's mode reads as Memory (K17), and without the protection's fields
    // as nothing changed, nothing removed and no residual place (8ab).
    expect(await sessionStatus()).toEqual({ ...status, copy: "memory", changed: false, removed: false, residual: [] });
    await sessionStatus({ refresh: true });
    const attempt = "0d6f4a52-8c1b-4e7a-9f3d-2b5c6e7f8a90";
    expect(await signIn(attempt, "pat", "a password")).toEqual({ status: 200, body: { ok: true }, restarting: false });
    expect(await signOut()).toEqual({ restarting: false });
    await updateCheck();
    expect(calls).toEqual([
      { command: "server_request", args: { method: "POST", path: "/api/desktop/actions/run", body: { action: "a", args: [] } } },
      // No body: the field is left out, as the command's Option<Value> expects.
      { command: "server_request", args: { method: "GET", path: "/api/desktop/sync/pull?cursor=1.0" } },
      { command: "session_status", args: { refresh: false } },
      { command: "session_status", args: { refresh: true } },
      { command: "sign_in", args: { attempt, username: "pat", password: "a password" } },
      { command: "sign_out", args: {} },
      { command: "update_check", args: {} },
    ]);
  });

  it("turns the shell's { kind, message } into a NativeError of that kind", async () => {
    shell(async () => Promise.reject({ kind: "noAnswer", message: "the server did not answer" }));
    const error = await serverRequest("POST", "/api/desktop/actions/run", {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NativeError);
    expect(error).toMatchObject({ kind: "noAnswer", message: "the server did not answer" });
  });

  it("calls a refusal by the shell itself, or anything unknown, refused", async () => {
    shell(async () => Promise.reject("Command server_request not allowed by ACL"));
    await expect(serverRequest("GET", "/api/desktop/x")).rejects.toMatchObject({ kind: "refused", message: "Command server_request not allowed by ACL" });
    shell(async () => Promise.reject({ kind: "somethingNew", message: "?" }));
    await expect(serverRequest("GET", "/api/desktop/x")).rejects.toMatchObject({ kind: "refused" });
    shell(async () => Promise.reject(new TypeError("internals broke")));
    await expect(serverRequest("GET", "/api/desktop/x")).rejects.toMatchObject({ kind: "refused" });
  });

  it("signals the session's end when an answer ended it, when no session is stored, and on sign-out", async () => {
    const ended = vi.fn();
    const stop = onSignedOut(ended);
    shell(async () => ({ status: 401, body: { ok: false, error: "signed-out" }, ended: true }));
    expect((await serverRequest("POST", "/api/desktop/actions/run", {})).status).toBe(401);
    expect(ended).toHaveBeenCalledTimes(1);
    shell(async () => ({ status: 401, body: { ok: false, error: "account-ended" }, ended: true }));
    await serverRequest("POST", "/api/desktop/actions/run", {});
    expect(ended).toHaveBeenCalledTimes(2);

    shell(async () => Promise.reject({ kind: "signedOut", message: "not signed in" }));
    await expect(serverRequest("POST", "/api/desktop/actions/run", {})).rejects.toMatchObject({ kind: "signedOut" });
    expect(ended).toHaveBeenCalledTimes(3);

    shell(async () => ({ restarting: false }));
    await signOut();
    expect(ended).toHaveBeenCalledTimes(4);

    // Not for a bare 401: one for an older session's token, which a sign-in replaced while the call
    // was out, ends nothing (K3). Nor for an answer, an unreachable server or a refusal.
    shell(async () => ({ status: 401, body: { ok: false, error: "signed-out" }, ended: false }));
    expect((await serverRequest("POST", "/api/desktop/actions/run", {})).status).toBe(401);
    shell(async () => ({ status: 200, body: {}, ended: false }));
    await serverRequest("GET", "/api/desktop/x");
    shell(async () => Promise.reject({ kind: "unreachable", message: "the server could not be reached" }));
    await serverRequest("GET", "/api/desktop/x").catch(() => undefined);
    shell(async () => ({ status: 403, body: null, ended: false }));
    await serverRequest("GET", "/api/desktop/x");
    expect(ended).toHaveBeenCalledTimes(4);

    stop();
    shell(async () => ({ status: 401, body: null, ended: true }));
    await serverRequest("GET", "/api/desktop/x");
    expect(ended).toHaveBeenCalledTimes(4);
  });

  it("knows the shell's every error kind, the sign-in's invalid attempt among them, and the four the sign-in's message names from 8o and 8p", async () => {
    for (const kind of ["origin", "path", "method", "invalid", "signedOut", "credentialStore", "unreachable", "noAnswer", "badResponse", "tooLarge", "update", "dataFolder", "sessionChanged", "storage", "restarting", "protection", "protectionChanged", "protectionUnread", "notRelayed"]) {
      shell(async () => Promise.reject({ kind, message: "m" }));
      await expect(signIn("not-a-uuid", "pat", "pw")).rejects.toMatchObject({ name: "NativeError", kind, message: "m" });
    }
  });

  it("reads the copy's mode as the shell gives it, and anything else as Memory (K17)", async () => {
    const base = { state: "none", server: "https://uniiverse.example", updates: false, reason: "off", drive: "C", changed: false, removed: false, residual: [] };
    for (const [copy, read] of [
      ["disk", "disk"],
      ["memory", "memory"],
      [undefined, "memory"],
      ["Disk", "memory"],
      ["", "memory"],
      [null, "memory"],
      [1, "memory"],
    ] as const) {
      const answer = copy === undefined ? { ...base } : { ...base, copy };
      shell(async () => answer);
      expect(await sessionStatus(), String(copy)).toEqual({ ...base, copy: read });
    }
  });

  it("passes a blocked status on with its own reason, and nothing of the record (8o, 8ab)", async () => {
    for (const reason of ["dataFolder", "protection"] as const) {
      const blocked = { state: "blocked", reason, server: "https://uniiverse.example", updates: false, copy: "memory", drive: null, changed: false, removed: false, residual: [] };
      shell(async () => blocked);
      const status = await sessionStatus({ refresh: true });
      expect(status).toEqual(blocked);
      expect(status.state === "blocked" && status.reason).toBe(reason);
    }
  });

  it("reads the protection's fields as the shell gives them, and anything missing or malformed as nothing to report (8ab)", async () => {
    const base = { state: "live", userId: "u", signedInAt: 1, expiresAt: 2, snapshot: null, facts: null, server: "https://uniiverse.example", updates: false, copy: "disk", reason: null, drive: null };
    const given = { changed: true, removed: true, residual: [{ kind: "pagingFile", drive: "D" }, { kind: "crashDump", drive: null }] };
    shell(async () => ({ ...base, ...given }));
    expect(await sessionStatus()).toEqual({ ...base, ...given });
    for (const odd of [{}, { changed: "true", removed: 1, residual: null }, { changed: null, removed: undefined, residual: "pagingFile" }]) {
      shell(async () => ({ ...base, ...odd }));
      expect(await sessionStatus(), JSON.stringify(odd)).toEqual({ ...base, changed: false, removed: false, residual: [] });
    }
    // Only the entries the shell can give: a known kind with a drive letter or none.
    shell(async () => ({
      ...base,
      residual: [{ kind: "hibernation", drive: "C" }, { kind: "swapFile", drive: "C" }, { kind: "pagingFile", drive: 4 }, null, "crashDump", { kind: "crashDump" }],
    }));
    expect((await sessionStatus()).residual).toEqual([{ kind: "hibernation", drive: "C" }]);
  });

  it("reads a reply's disk mark as the shell gives it, anything else as false, and keeps the rest of the reply (8ab)", async () => {
    for (const [disk, read] of [
      [true, true],
      [false, false],
      [undefined, false],
      ["true", false],
      [1, false],
      [null, false],
    ] as const) {
      const answer = disk === undefined ? { status: 200, body: { ok: true }, ended: false } : { status: 200, body: { ok: true }, ended: false, disk };
      shell(async () => answer);
      expect(await serverRequest("GET", "/api/desktop/sync/pull"), String(disk)).toEqual({ status: 200, body: { ok: true }, ended: false, disk: read, stamp: null });
    }
    // A field the shell adds beside them is passed on as it is.
    shell(async () => ({ status: 200, body: null, ended: false, disk: true, stamp: 2, later: "x" }));
    expect(await serverRequest("GET", "/api/desktop/sync/pull")).toEqual({ status: 200, body: null, ended: false, disk: true, stamp: 2, later: "x" });
  });

  it("reads a reply's stamp as the shell gives it, a positive whole number, and anything else as none (client.md 3.8; X9)", async () => {
    for (const [stamp, read] of [
      [1, 1],
      [7, 7],
      [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
      [undefined, null],
      [null, null],
      [0, null],
      [-1, null],
      [1.5, null],
      [2 ** 53, null],
      ["s", null],
      ["3", null],
      [true, null],
    ] as const) {
      const answer = stamp === undefined ? { status: 200, body: {}, ended: false, disk: true } : { status: 200, body: {}, ended: false, disk: true, stamp };
      shell(async () => answer);
      expect((await serverRequest("POST", "/api/desktop/sync/pull", {})).stamp, String(stamp)).toBe(read);
    }
  });

  it("passes the certificate-date detail of an unreachable server on, and no other detail (client.md 3.7)", async () => {
    shell(async () => Promise.reject({ kind: "unreachable", message: "the server could not be reached", detail: "certificateDate" }));
    const dated = await serverRequest("POST", "/api/desktop/sync/pull", {}).catch((e: unknown) => e);
    expect(dated).toMatchObject({ name: "NativeError", kind: "unreachable", detail: "certificateDate" });
    for (const given of [
      { kind: "unreachable", message: "m" },
      { kind: "unreachable", message: "m", detail: "somethingElse" },
      { kind: "unreachable", message: "m", detail: 1 },
      { kind: "noAnswer", message: "m", detail: "certificateDate" },
    ]) {
      shell(async () => Promise.reject(given));
      const error = await serverRequest("POST", "/api/desktop/sync/pull", {}).catch((e: unknown) => e);
      expect(error, JSON.stringify(given)).toMatchObject({ name: "NativeError", kind: given.kind });
      expect((error as NativeError).detail, JSON.stringify(given)).toBeUndefined();
    }
  });

  it("refuses a copy-only route with the kinds the protection gives, and reports no sign-out (8ab)", async () => {
    const ended = vi.fn();
    onSignedOut(ended);
    for (const kind of ["protectionChanged", "protectionUnread"] as const) {
      shell(async () => Promise.reject({ kind, message: "m" }));
      await expect(serverRequest("GET", "/api/desktop/sync/pull")).rejects.toMatchObject({ name: "NativeError", kind });
    }
    expect(ended).not.toHaveBeenCalled();
  });

  it("passes the restarting status on, and an ended account's notice with none; a sign-out that restarts still reports it (8p)", async () => {
    const restarting = { state: "restarting", server: "https://uniiverse.example", updates: false, copy: "disk", reason: null, drive: null };
    shell(async () => restarting);
    const status = await sessionStatus({ refresh: true });
    expect(status).toEqual({ ...restarting, changed: false, removed: false, residual: [] });
    expect(status.state === "restarting").toBe(true);
    const notice = { state: "none", notice: "accountEnded", server: "https://uniiverse.example", updates: false, copy: "memory", reason: "off", drive: "C" };
    shell(async () => notice);
    const none = await sessionStatus();
    expect(none.state === "none" && none.notice).toBe("accountEnded");
    const ended = vi.fn();
    const stop = onSignedOut(ended);
    shell(async () => ({ restarting: true }));
    expect(await signOut()).toEqual({ restarting: true });
    expect(ended).toHaveBeenCalledTimes(1);
    stop();
  });

  it("refuses a sign-in in a folder that is not the app's own as dataFolder, and reports no sign-out", async () => {
    const ended = vi.fn();
    onSignedOut(ended);
    shell(async () => Promise.reject({ kind: "dataFolder", message: "the app's web data folder is not the one it chose" }));
    await expect(signIn("0d6f4a52-8c1b-4e7a-9f3d-2b5c6e7f8a90", "pat", "pw")).rejects.toMatchObject({ name: "NativeError", kind: "dataFolder" });
    expect(ended).not.toHaveBeenCalled();
  });

  it("asks for a sync write's permit only when asked, and reads it strictly (X8; client.md 3.3)", async () => {
    const base = { state: "live", userId: "u", signedInAt: 1, expiresAt: 2, snapshot: null, facts: null, server: "https://uniiverse.example", updates: false, copy: "disk", reason: null, drive: null, changed: false, removed: false, residual: [] };
    const calls = shell(async () => ({ ...base, write: { ok: true, ageMs: 30_000 } }));
    expect((await sessionStatus({ write: true })).write).toEqual({ ok: true, ageMs: 30_000 });
    // Not asked: the shell is asked for none, and none is passed on.
    expect((await sessionStatus()).write).toBeUndefined();
    await sessionStatus({ refresh: true, write: true });
    expect(calls.map((call) => call.args)).toEqual([{ refresh: false, write: true }, { refresh: false }, { refresh: true, write: true }]);
    for (const write of [undefined, null, { ok: false, ageMs: null }, { ok: true }, { ok: true, ageMs: -1 }, { ok: true, ageMs: 1.5 }, { ok: true, ageMs: "30000" }, { ok: "true", ageMs: 1 }, { ok: false, ageMs: 5 }]) {
      shell(async () => (write === undefined ? base : { ...base, write }));
      expect((await sessionStatus({ write: true })).write, JSON.stringify(write)).toEqual({ ok: false, ageMs: null });
    }
    shell(async () => ({ ...base, write: { ok: true, ageMs: 0 } }));
    expect((await sessionStatus({ write: true })).write).toEqual({ ok: true, ageMs: 0 });
  });

  it("passes the server's time of a refreshed live status on, and nothing else as one (X10)", async () => {
    const base = { state: "live", userId: "u", signedInAt: 1, expiresAt: 2, snapshot: null, facts: null, server: "https://uniiverse.example", updates: false, copy: "disk", reason: null, drive: null, changed: false, removed: false, residual: [] };
    shell(async () => ({ ...base, refreshed: true, serverTime: 1_796_086_800_000 }));
    const status = await sessionStatus({ refresh: true });
    expect(status.state === "live" && status.serverTime).toBe(1_796_086_800_000);
    for (const serverTime of ["1796086800000", 1.5, null, Number.NaN]) {
      shell(async () => ({ ...base, refreshed: true, serverTime }));
      const odd = await sessionStatus({ refresh: true });
      expect(odd.state === "live" && odd.serverTime, String(serverTime)).toBeUndefined();
    }
  });

  it("notes the server answered on any answer of the refresh, and not on a network failure or none (X13; client.md 3.7)", async () => {
    const base = { server: "https://uniiverse.example", updates: false, copy: "disk", reason: null, drive: null, changed: false, removed: false, residual: [] };
    const live = { ...base, state: "live", userId: "u", signedInAt: 1, expiresAt: 2, snapshot: null, facts: null };
    const noted = async (status: unknown, refresh = true) => {
      shell(async () => status);
      const before = serverAnswers();
      await sessionStatus({ refresh });
      return serverAnswers() - before;
    };
    // Any answer: an update, none, a 5xx of the server's, a 401 that ended the session, another account's.
    expect(await noted({ ...live, refreshed: true, answered: true })).toBe(1);
    expect(await noted({ ...live, refreshed: false, answered: true })).toBe(1);
    expect(await noted({ ...live, refreshed: false, outdated: true, answered: true })).toBe(1);
    expect(await noted({ ...base, state: "ended", userId: "u", endedAt: 3, answered: true })).toBe(1);
    expect(await noted({ ...base, state: "none", answered: true })).toBe(1);
    // A network failure, no answer in time, or a page not the server's: no answer.
    expect(await noted({ ...live, refreshed: false, answered: false })).toBe(0);
    // No refresh sent: nothing said.
    expect(await noted({ ...live })).toBe(0);
    expect(await noted({ ...live }, false)).toBe(0);
    expect(await noted({ ...live, answered: "true" })).toBe(0);
    // The command itself failed: nothing came from the server.
    shell(async () => Promise.reject({ kind: "storage", message: "m" }));
    const before = serverAnswers();
    await expect(sessionStatus({ refresh: true })).rejects.toBeInstanceOf(NativeError);
    expect(serverAnswers() - before).toBe(0);
  });

  it("asks for the connection state with the stamp applied, or the version it waits beyond, or neither (client.md 3.8)", async () => {
    const answer = {
      version: 4,
      generation: 2,
      lastAppliedMs: 1_796_083_200_000,
      ageMs: 1_500,
      locked: false,
      why: "none",
      graceMs: 600_000,
      visible: true,
      wake: { seq: 3, kind: "activate" },
      pageLoads: 2,
      recentLoads: 1,
      bootMs: 1_796_079_600_000,
    };
    const calls = shell(async () => answer);
    expect(await connectionState()).toEqual(answer);
    expect(await connectionState({ since: 3 })).toEqual(answer);
    expect(await connectionState({ applied: 17 })).toEqual(answer);
    expect(calls).toEqual([
      { command: "connection_state", args: {} },
      { command: "connection_state", args: { since: 3 } },
      { command: "connection_state", args: { applied: 17 } },
    ]);
  });

  it("reads the connection state strictly: locked unless the shell says unlocked and why none, in sight only when it says so", async () => {
    const base = { version: 4, generation: 2, lastAppliedMs: 5, ageMs: 0, locked: false, why: "none", graceMs: 600_000, visible: true, wake: null, pageLoads: 1, recentLoads: 0, bootMs: 9 };
    let given: Record<string, unknown> = base;
    shell(async () => given);
    const read = async (fields: Record<string, unknown>) => {
      given = { ...base, ...fields };
      return connectionState();
    };
    expect(await read({})).toMatchObject({ locked: false, why: "none", visible: true });
    for (const why of ["never", "grace", "clockBack"]) expect(await read({ why }), why).toMatchObject({ locked: true, why });
    // Locked unless `locked` is false; locked with no reason, or an unknown or missing one, reads as never.
    for (const locked of [true, undefined, "false", 0]) expect(await read({ locked }), String(locked)).toMatchObject({ locked: true, why: "never" });
    for (const why of ["None", undefined, 3]) expect(await read({ why }), String(why)).toMatchObject({ locked: true, why: "never" });
    for (const visible of [undefined, "true", 1]) expect((await read({ visible })).visible, String(visible)).toBe(false);
    // Counts and times: whole numbers as the shell gives them, anything else none.
    expect(await read({ pageLoads: 1.5, recentLoads: -1, ageMs: -2, lastAppliedMs: "5", graceMs: null, bootMs: 0 })).toMatchObject({
      pageLoads: 0,
      recentLoads: 0,
      ageMs: null,
      lastAppliedMs: null,
      graceMs: 0,
      bootMs: null,
    });
    // A wake of a kind the shell gives, numbered from 1; anything else none.
    for (const kind of ["restore", "activate", "unlock", "resume", "shown"]) expect((await read({ wake: { seq: 1, kind } })).wake).toEqual({ seq: 1, kind });
    for (const wake of [{ seq: 0, kind: "shown" }, { seq: 1, kind: "focus" }, { kind: "shown" }, "shown", null]) expect((await read({ wake })).wake, JSON.stringify(wake)).toBeNull();
    // No version, or not an object: not understood, so that no loop asks again at once.
    for (const answer of [{ ...base, version: undefined }, { ...base, version: -1 }, { ...base, version: 1.5 }, null, "state"]) {
      given = answer as Record<string, unknown>;
      await expect(connectionState(), JSON.stringify(answer)).rejects.toMatchObject({ name: "NativeError", kind: "badResponse" });
    }
  });

  it("passes a stamp the shell did not relay on as notRelayed", async () => {
    shell(async () => Promise.reject({ kind: "notRelayed", message: "the answer reported as applied is not one the shell relayed in this session" }));
    await expect(connectionState({ applied: 99 })).rejects.toMatchObject({ name: "NativeError", kind: "notRelayed" });
  });

  it("tells every listener, even when one fails", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const second = vi.fn();
    const stops = [
      onSignedOut(() => {
        throw new Error("listener broke");
      }),
      onSignedOut(second),
    ];
    shell(async () => ({ status: 401, body: null, ended: true }));
    await serverRequest("GET", "/api/desktop/x");
    expect(second).toHaveBeenCalledTimes(1);
    expect(errors).toHaveBeenCalled();
    for (const stop of stops) stop();
    errors.mockRestore();
  });
});

describe("the image base", () => {
  /** A fresh copy of the module, whose base is read once, under `window` (none: outside the shell). */
  async function base(window?: unknown): Promise<string> {
    vi.resetModules();
    if (window !== undefined) (globalThis as { window?: unknown }).window = window;
    return (await import("./native")).imageProtocolBase();
  }

  afterEach(() => {
    vi.resetModules();
  });

  it("is the shell's own address for its image scheme, asked of its internals once, with an empty path", async () => {
    for (const address of ["imagecache://localhost/", "https://imagecache.localhost/"]) {
      const calls: unknown[][] = [];
      vi.resetModules();
      (globalThis as { window?: unknown }).window = { __TAURI_INTERNALS__: { invoke: async () => null, convertFileSrc: (...args: unknown[]) => (calls.push(args), address) } };
      const native = await import("./native");
      expect(native.imageProtocolBase()).toBe(address);
      expect(native.imageProtocolBase()).toBe(address);
      expect(calls).toEqual([["", "imagecache"]]);
    }
  });

  it("is https://imagecache.localhost/ outside the shell, which the page's policy names (K9)", async () => {
    expect(IMAGE_BASE_OUTSIDE_SHELL).toBe("https://imagecache.localhost/");
    expect(await base()).toBe("https://imagecache.localhost/");
  });

  it("is the same where the internals have no convertFileSrc: the browser tests' stand-in has only invoke", async () => {
    expect(await base({ __TAURI_INTERNALS__: { invoke: async () => null } })).toBe("https://imagecache.localhost/");
  });

  it("is the same where convertFileSrc fails or answers anything but an address ending in /", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const broken = () => {
      throw new Error("internals broke");
    };
    expect(await base({ __TAURI_INTERNALS__: { convertFileSrc: broken } })).toBe("https://imagecache.localhost/");
    expect(errors).toHaveBeenCalledTimes(1);
    for (const answer of [undefined, 42, "imagecache://localhost", ""]) {
      expect(await base({ __TAURI_INTERNALS__: { convertFileSrc: () => answer } })).toBe("https://imagecache.localhost/");
    }
    errors.mockRestore();
  });
});
