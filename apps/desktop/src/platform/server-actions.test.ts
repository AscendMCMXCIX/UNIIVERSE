import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeWire } from "@/lib/action-wire";
import { desktopAction, NATIVE_ON_DESKTOP } from "@/lib/desktop-actions";
import { registerRouter, type DesktopRouter } from "../router/context";
import { loadDocument } from "../router/document";
import { NotFoundSignal, RedirectSignal } from "../router/signals";
import { NativeError, serverRequest, sessionStatus, type ServerReply } from "./native";
import { ACTION_ENDPOINT, callServerAction, DesktopActionError, notOnDesktop, ON_DEVICE, onDevice, SERVER_ERROR_MESSAGE, SESSION_ACTIONS } from "./server-actions";
import { desktopLoginAction } from "./sign-in";

/*
  The action call on the device (src/platform/server-actions.ts), against a stand-in for the shell:
  what is sent, and what the caller gets for every answer the endpoint gives
  (src/server/desktop/action-call.ts) and every failure on the way. The round trip into the real
  endpoint, with real actions, is tests/db/desktop-action-client.test.ts.
*/

vi.mock("./native", async (original) => ({ ...(await original<typeof import("./native")>()), serverRequest: vi.fn(), sessionStatus: vi.fn() }));
const request = vi.mocked(serverRequest);
const status = vi.mocked(sessionStatus);
// A new document: the page goes away, so the call never settles (router/document.ts).
vi.mock("../router/document", () => ({ loadDocument: vi.fn(() => new Promise<never>(() => {})) }));
const load = vi.mocked(loadDocument);
// The sign-in itself is sign-in.test.ts's; here only which function the build's stub reaches.
vi.mock("./sign-in", () => ({ desktopLoginAction: vi.fn(async () => ({ error: "stand-in" })) }));

const WRITE = "setTeamBookmarkAction"; // a write
const READ = "personActivityAction"; // a read

let order: string[];
let router: DesktopRouter;

/** An answer as the server gives it; the shell adds whether it ended the session, whether it may be kept on the drive (8ab) and a sync route's stamp (9aa), none of which the action call reads. */
type Reply = Omit<ServerReply, "ended" | "disk" | "stamp">;

function answers(reply: Reply | NativeError) {
  request.mockImplementation(async () => {
    if (reply instanceof NativeError) throw reply;
    return { ...reply, ended: reply.status === 401, disk: false, stamp: null };
  });
}

const ok = (fields: Record<string, unknown>): Reply => ({ status: 200, body: { ok: true, refresh: false, ...fields } });

/** What a call rejects with. */
async function failure(name: string, args: unknown[] = []): Promise<unknown> {
  return callServerAction(name, args).then(
    (value) => {
      throw new Error(`resolved with ${JSON.stringify(value)}`);
    },
    (error: unknown) => error,
  );
}

beforeEach(() => {
  request.mockReset();
  status.mockReset();
  load.mockReset();
  load.mockImplementation(() => new Promise<never>(() => {}));
  order = [];
  router = {
    push: vi.fn((href: string) => void order.push(`push ${href}`)),
    replace: vi.fn((href: string) => void order.push(`replace ${href}`)),
    refresh: vi.fn(() => void order.push("refresh")),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
  };
  registerRouter(router);
});
afterEach(() => registerRouter(null));

describe("the call", () => {
  it("sends the action's name and its arguments through the wire, and returns the decoded result", async () => {
    const at = new Date("2026-12-09T10:00:00.000Z");
    answers(ok({ result: encodeWire({ ok: true, data: { at, note: undefined } }) }));
    const result = await callServerAction(WRITE, ["NA1_1", true, { share: false, when: at, skip: undefined }]);
    expect(result).toEqual({ ok: true, data: { at, note: undefined } });
    expect((result as { data: { at: unknown } }).data.at).toBeInstanceOf(Date);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith("POST", ACTION_ENDPOINT, { action: WRITE, args: encodeWire(["NA1_1", true, { share: false, when: at, skip: undefined }]) });
    expect(order).toEqual([]);
  });

  it("returns undefined for an action that returned nothing", async () => {
    answers(ok({ result: encodeWire(undefined) }));
    await expect(callServerAction(WRITE, [])).resolves.toBeUndefined();
  });

  it("renders the page again when the action revalidated", async () => {
    answers(ok({ result: encodeWire(1), refresh: true, cursor: "905.0" }));
    await expect(callServerAction(WRITE, [])).resolves.toBe(1);
    expect(order).toEqual(["refresh"]);
  });

  it("follows a redirect, pushed, after the refresh, and rejects with it marked as handled", async () => {
    answers(ok({ redirect: { url: "/matches?a=1;b=2", type: "push" }, refresh: true }));
    const error = await failure(WRITE);
    expect(error).toBeInstanceOf(RedirectSignal);
    expect(error).toMatchObject({ url: "/matches?a=1;b=2", mode: "push", handled: true });
    // The navigation is the newer of the two, so it renders the new address with fresh layouts.
    expect(order).toEqual(["refresh", "push /matches?a=1;b=2"]);
  });

  it("leaves a redirect to the router's boundary when no router is mounted yet", async () => {
    registerRouter(null);
    answers(ok({ redirect: { url: "/", type: "push" } }));
    expect(await failure(WRITE)).toMatchObject({ url: "/", mode: "push", handled: false });
  });

  it("rejects with the not-found signal for notFound()", async () => {
    answers(ok({ notFound: true, refresh: true }));
    expect(await failure(WRITE)).toBeInstanceOf(NotFoundSignal);
    expect(order).toEqual(["refresh"]);
  });

  it("rejects an action that threw with the web's production error and the server's digest", async () => {
    answers({ status: 500, body: { ok: false, error: "failed", digest: "2873921045", refresh: false } });
    const error = (await failure(WRITE)) as Error & { digest?: string };
    expect(error).not.toBeInstanceOf(DesktopActionError);
    expect(error.message).toBe(SERVER_ERROR_MESSAGE);
    expect(error.digest).toBe("2873921045");
    expect(error.stack).toBe(`Error: ${SERVER_ERROR_MESSAGE}`);
    expect(order).toEqual([]);
  });

  it("renders the page again before rejecting, when the action revalidated and then threw", async () => {
    answers({ status: 500, body: { ok: false, error: "failed", digest: "2873921045", refresh: true, cursor: "905.0" } });
    expect(await failure(WRITE)).toMatchObject({ message: SERVER_ERROR_MESSAGE, digest: "2873921045" });
    expect(order).toEqual(["refresh"]);
  });

  it("rejects as the web does when the action's result cannot cross the wire, after any refresh", async () => {
    answers({ status: 500, body: { ok: false, error: "unanswerable", digest: "771", refresh: true, cursor: "905.0" } });
    const error = await failure(WRITE);
    expect(error).not.toBeInstanceOf(DesktopActionError);
    expect(error).toMatchObject({ message: SERVER_ERROR_MESSAGE, digest: "771" });
    expect(order).toEqual(["refresh"]);
    order.length = 0;
    answers({ status: 500, body: { ok: false, error: "unanswerable", digest: "771", refresh: false } });
    expect(await failure(READ)).toMatchObject({ digest: "771" });
    expect(order).toEqual([]);
  });

  it("follows a redirect to the path it resolves to", async () => {
    answers(ok({ redirect: { url: "/matches/../teams?x=1#top", type: "push" } }));
    expect(await failure(WRITE)).toMatchObject({ url: "/teams?x=1#top", handled: true });
    expect(order).toEqual(["push /teams?x=1#top"]);
  });
});

describe("the failures the web has no counterpart for", () => {
  const cases: [string, Reply | NativeError, string][] = [
    ["no session", { status: 401, body: { ok: false, error: "signed-out" } }, "signed-out"],
    ["no session stored on the device", new NativeError("signedOut", "not signed in"), "signed-out"],
    ["an action the server does not know", { status: 404, body: { ok: false, error: "unknown-action" } }, "outdated"],
    ["a server without the endpoint", { status: 404, body: null }, "outdated"],
    ["a desktop below the server's minimum version", { status: 426, body: { ok: false, error: "outdated" } }, "outdated"],
    ["a 426 that is not the minimum version's answer", { status: 426, body: { ok: false, error: "upgrade-required" } }, "refused"],
    ["a 426 with no body", { status: 426, body: null }, "refused"],
    ["a server without its production setup", { status: 503, body: { ok: false, error: "unavailable" } }, "unavailable"],
    ["a malformed call", { status: 400, body: { ok: false, error: "bad-request" } }, "refused"],
    ["a call too large", { status: 413, body: { ok: false, error: "too-large" } }, "refused"],
    ["a firewall's refusal", { status: 429, body: null }, "refused"],
    ["a redirect the shell does not follow", { status: 307, body: null }, "refused"],
    ["no connection", new NativeError("unreachable", "the server could not be reached"), "offline"],
    ["no shell", new NativeError("unavailable", "not here"), "offline"],
    ["a path the shell refuses", new NativeError("path", "not a desktop endpoint"), "refused"],
    // Sent, and then: the action may have run.
    ["no answer", new NativeError("noAnswer", "the server did not answer"), "no-answer"],
    ["an answer cut off by its size", new NativeError("tooLarge", "too large"), "no-answer"],
    ["an answer that is not JSON", new NativeError("badResponse", "not understood"), "no-answer"],
    ["a crashed function", { status: 500, body: null }, "no-answer"],
    ["a 500 without a digest", { status: 500, body: { ok: false, error: "failed" } }, "no-answer"],
    ["an unanswerable 500 without a digest", { status: 500, body: { ok: false, error: "unanswerable", refresh: true } }, "no-answer"],
    ["a 500 with a digest that is not the endpoint's", { status: 500, body: { ok: false, error: "failed", digest: "abc", refresh: true } }, "no-answer"],
    ["a gateway's timeout", { status: 504, body: null }, "no-answer"],
    ["a platform's 503", { status: 503, body: null }, "no-answer"],
  ];
  for (const [what, reply, kind] of cases) {
    it(`${what}: ${kind}`, async () => {
      answers(reply);
      const error = await failure(WRITE);
      expect(error).toBeInstanceOf(DesktopActionError);
      expect(error).toMatchObject({ name: "DesktopActionError", failure: kind, action: WRITE });
      expect(order).toEqual([]);
    });
  }

  it("says plainly that a change may or may not have been saved, and only for a change", async () => {
    answers(new NativeError("noAnswer", "the server did not answer"));
    expect(((await failure(WRITE)) as Error).message).toMatch(/may or may not have been saved/);
    expect(((await failure(READ)) as Error).message).toBe("The server did not answer. Try again.");
    answers(new NativeError("unreachable", "the server could not be reached"));
    expect(((await failure(WRITE)) as Error).message).toMatch(/nothing was sent/);
  });

  it("tells a desktop below the server's minimum version to update, in the words it uses for an unknown action (ADR 0012)", async () => {
    const outdated = "This version of UNIIVERSE does not match the server's. Update the app to continue.";
    answers({ status: 426, body: { ok: false, error: "outdated" } });
    expect(((await failure(WRITE)) as Error).message).toBe(outdated);
    expect(((await failure(READ)) as Error).message).toBe(outdated);
    answers({ status: 404, body: { ok: false, error: "unknown-action" } });
    expect(((await failure(WRITE)) as Error).message).toBe(outdated);
  });

  const unreadable: [string, unknown][] = [
    ["not an object", "ok"],
    ["an array", []],
    ["not ok", { ok: false, refresh: false, result: 1 }],
    ["no refresh", { ok: true, result: 1 }],
    ["a cursor that is not text", { ok: true, refresh: false, result: 1, cursor: 9 }],
    ["two outcomes", { ok: true, refresh: false, result: 1, notFound: true }],
    ["no outcome", { ok: true, refresh: false }],
    ["a replaced redirect", { ok: true, refresh: false, redirect: { url: "/", type: "replace" } }],
    ["a redirect with no address", { ok: true, refresh: false, redirect: { url: "", type: "push" } }],
    ["a redirect to another site", { ok: true, refresh: true, redirect: { url: "https://evil.example/", type: "push" } }],
    ["a redirect to a protocol-relative address", { ok: true, refresh: false, redirect: { url: "//evil.example", type: "push" } }],
    ["a redirect a browser reads as another site", { ok: true, refresh: false, redirect: { url: "/\\evil.example", type: "push" } }],
    ["a redirect with a control character", { ok: true, refresh: false, redirect: { url: "/\t/evil.example", type: "push" } }],
    ["a redirect to a script", { ok: true, refresh: false, redirect: { url: "javascript:alert(1)", type: "push" } }],
    ["a redirect to a relative address", { ok: true, refresh: false, redirect: { url: "teams", type: "push" } }],
    ["notFound that is not true", { ok: true, refresh: false, notFound: 1 }],
    ["a result that is not a wire value", { ok: true, refresh: false, result: { $: "nope" } }],
  ];
  for (const [what, body] of unreadable) {
    it(`an answer that cannot be read (${what}) leaves open whether the action ran`, async () => {
      answers({ status: 200, body });
      expect(await failure(WRITE)).toMatchObject({ failure: "no-answer" });
      expect(order).toEqual([]);
    });
  }
});

describe("a 401: signed out only when native ended the session (K3)", () => {
  it("is signed-out when the answer ended the session native holds (ended)", async () => {
    request.mockResolvedValue({ status: 401, body: { ok: false, error: "signed-out" }, ended: true, disk: false, stamp: null });
    const error = await failure(WRITE);
    expect(error).toMatchObject({ name: "DesktopActionError", failure: "signed-out", action: WRITE });
    expect((error as Error).message).toBe("Your session has ended. Sign in again to continue.");
  });

  it("is a failure the member can retry when it was for a session native had already replaced (ended false): nothing was done, and the same call goes through after it", async () => {
    request.mockResolvedValueOnce({ status: 401, body: { ok: false, error: "signed-out" }, ended: false, disk: false, stamp: null });
    const error = await failure(WRITE);
    expect(error).toMatchObject({ name: "DesktopActionError", failure: "stale", action: WRITE });
    expect((error as Error).message).toBe("This was sent with an earlier sign-in, so nothing was done. Try again.");
    expect(((await failure(READ)) as Error | undefined)?.message).not.toMatch(/Sign in again/);
    request.mockResolvedValueOnce({ ...ok({ result: encodeWire(7) }), ended: false, disk: false, stamp: null });
    await expect(callServerAction(WRITE, [])).resolves.toBe(7);
    expect(order).toEqual([]);
  });

  it("reads an answer without ended as not ended: never signed out on a bare 401", async () => {
    request.mockResolvedValue({ status: 401, body: null } as ServerReply);
    expect(await failure(WRITE)).toMatchObject({ failure: "stale" });
  });
});

describe("the certification account's refusal (403 certification; ADR 0021's D2)", () => {
  it("is its own failure, with the write's message: the account can only view, and nothing was changed", async () => {
    answers({ status: 403, body: { ok: false, error: "certification" } });
    const error = await failure(WRITE);
    expect(error).toMatchObject({ name: "DesktopActionError", failure: "certification", action: WRITE });
    expect((error as Error).message).toBe("This account can only view. Nothing was changed.");
    expect(order).toEqual([]);
  });

  it("has the read's message for a read: it is not available to this account", async () => {
    answers({ status: 403, body: { ok: false, error: "certification" } });
    const error = await failure(READ);
    expect(error).toMatchObject({ failure: "certification", action: READ });
    expect((error as Error).message).toBe("This isn't available to this account.");
  });

  it("names no product and no member in either message", async () => {
    answers({ status: 403, body: { ok: false, error: "certification" } });
    for (const name of [WRITE, READ]) {
      const message = ((await failure(name)) as Error).message;
      expect(message).not.toMatch(/UNIIVERSE|League|Riot|member|Microsoft|Store/i);
    }
  });

  it.each([
    ["another error", { ok: false, error: "forbidden" }],
    ["no error", { ok: false }],
    ["no body", null],
    ["the word in another field", { ok: false, reason: "certification" }],
  ])("leaves a 403 with %s a refusal, as before", async (_name, body) => {
    answers({ status: 403, body });
    expect(await failure(WRITE)).toMatchObject({ failure: "refused" });
  });
});

describe("the session's own actions (SESSION_ACTIONS; desktop-session.md §3.14)", () => {
  /** Whether a promise settles while the microtasks run out: a call that loads a new document never does. */
  async function settles(promise: Promise<unknown>): Promise<boolean> {
    let settled = false;
    promise.then(
      () => (settled = true),
      () => (settled = true),
    );
    for (let i = 0; i < 50; i++) await Promise.resolve();
    return settled;
  }

  it("are setPermanentPasswordAction and finishSetupAction, both catalogued writes", () => {
    expect([...SESSION_ACTIONS].sort()).toEqual(["finishSetupAction", "setPermanentPasswordAction"]);
    expect(Object.isFrozen(SESSION_ACTIONS)).toBe(true);
    for (const name of SESSION_ACTIONS) expect(desktopAction(name), name).toMatchObject({ kind: "write" });
  });

  it.each([...SESSION_ACTIONS])("%s: after its redirect, the session is refreshed, then the redirect loads as a new document, never pushed", async (name) => {
    answers(ok({ redirect: { url: "/welcome", type: "push" }, refresh: true, cursor: "906.0" }));
    status.mockImplementation(async () => {
      order.push("refresh the session");
      return { state: "live" } as never;
    });
    load.mockImplementation((path: string) => (order.push(`load ${path}`), new Promise<never>(() => {})));
    const call = callServerAction(name, [{ next: "A-new-password-7", confirm: "A-new-password-7" }]);
    expect(await settles(call)).toBe(false);
    expect(status).toHaveBeenCalledTimes(1);
    expect(status).toHaveBeenCalledWith({ refresh: true });
    // The new document renders everything again: no push, and no refresh of this one.
    expect(order).toEqual(["refresh the session", "load /welcome"]);
    expect(router.push).not.toHaveBeenCalled();
  });

  it("loads the redirect as a new document even when the refresh fails: the new document's start checks the session itself", async () => {
    answers(ok({ redirect: { url: "/", type: "push" } }));
    status.mockRejectedValue(new NativeError("unreachable", "no connection"));
    const call = callServerAction("setPermanentPasswordAction", [{ next: "A-new-password-7", confirm: "A-new-password-7" }]);
    expect(await settles(call)).toBe(false);
    expect(load).toHaveBeenCalledWith("/");
    expect(order).toEqual([]);
  });

  it("gives the action's own refusal back as it came, with no refresh and no new document", async () => {
    answers(ok({ result: encodeWire({ error: "Passwords do not match." }) }));
    await expect(callServerAction("setPermanentPasswordAction", [{ next: "a", confirm: "b" }])).resolves.toEqual({ error: "Passwords do not match." });
    expect(status).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
  });

  it("leaves every other action's redirect to the router, pushed, with no refresh of the session", async () => {
    answers(ok({ redirect: { url: "/teams", type: "push" } }));
    expect(await failure(WRITE)).toMatchObject({ url: "/teams", mode: "push", handled: true });
    expect(status).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
  });
});

describe("what is never sent", () => {
  it("an action outside the catalogue", async () => {
    for (const name of ["setAdministratorAction", "loginAction", "constructor", "toString", "__proto__"]) {
      expect(await failure(name)).toMatchObject({ failure: "refused", action: name });
    }
    expect(request).not.toHaveBeenCalled();
  });

  it("arguments the wire cannot carry", async () => {
    const error = await failure(WRITE, [new Map([["a", 1]])]);
    expect(error).toMatchObject({ failure: "refused" });
    expect((error as Error).message).toMatch(/Map values cannot be sent/);
    expect(request).not.toHaveBeenCalled();
  });

  it("an action the desktop does not use", () => {
    expect(() => notOnDesktop("setupOwnerAction")).toThrow(DesktopActionError);
    expect(() => notOnDesktop("setupOwnerAction")).toThrow("setupOwnerAction is not used by the desktop app.");
  });
});

describe("what the desktop does on the device (NATIVE_ON_DESKTOP)", () => {
  it("is a fixed map whose names are NATIVE_ON_DESKTOP's: the sign-in, through the shell's sign_in", () => {
    expect(Object.keys(ON_DEVICE).sort()).toEqual(Object.keys(NATIVE_ON_DESKTOP).sort());
    expect(ON_DEVICE.loginAction).toBe(desktopLoginAction);
    expect(Object.isFrozen(ON_DEVICE)).toBe(true);
  });

  it("runs the action's own function with every argument, and sends nothing through the action call", async () => {
    const form = new FormData();
    await expect(onDevice("loginAction", [undefined, form])).resolves.toEqual({ error: "stand-in" });
    expect(vi.mocked(desktopLoginAction)).toHaveBeenCalledWith(undefined, form);
    expect(request).not.toHaveBeenCalled();
  });

  it("refuses every other name, a catalogued action or a property every object has among them", async () => {
    for (const name of ["setTeamBookmarkAction", "setupOwnerAction", "constructor", "toString", "__proto__", "hasOwnProperty"]) {
      await expect(onDevice(name, [])).rejects.toMatchObject({ name: "DesktopActionError", failure: "refused", action: name });
    }
    expect(request).not.toHaveBeenCalled();
  });
});
