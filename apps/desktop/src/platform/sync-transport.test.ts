import { afterEach, describe, expect, it } from "vitest";
import { answerOf, refuseWhileCopyWrites, SYNC_PATHS, SyncFailed, syncRequest, type SyncKind } from "./sync-transport";

/*
  The sync's requests (client.md 3.6) against a stand-in for the shell's internals, as
  native.test.ts drives them: each route a POST through server_request, the endpoint's 200 an
  answer with its disk mark and stamp, every other reply a failure as sync-status.ts classifies it,
  the gate's limit, and no request while a copy write is open (client.md 3.3).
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

const answer = { ok: true, protocol: 2, serverTime: 1, cursor: "c" };

afterEach(() => {
  delete g.window;
  refuseWhileCopyWrites(() => false);
});

describe("syncRequest", () => {
  it("sends each kind as a POST of its body to its own route, through the relay", async () => {
    expect(SYNC_PATHS).toEqual({ start: "/api/desktop/sync/start", snapshot: "/api/desktop/sync/snapshot", pull: "/api/desktop/sync/pull" });
    const calls = shell(async () => ({ status: 200, body: answer, ended: false, disk: true, stamp: 3 }));
    for (const kind of ["start", "snapshot", "pull"] as SyncKind[]) {
      await syncRequest(kind, { protocol: 2, limit: 1_000 });
    }
    expect(calls).toEqual(
      (["start", "snapshot", "pull"] as const).map((kind) => ({ command: "server_request", args: { method: "POST", path: SYNC_PATHS[kind], body: { protocol: 2, limit: 1_000 } } })),
    );
  });

  it("gives the endpoint's 200 as the answer, with the relay's disk mark and stamp", async () => {
    shell(async () => ({ status: 200, body: answer, ended: false, disk: true, stamp: 3 }));
    expect(await syncRequest("pull", {})).toEqual({ ok: true, answer, disk: true, stamp: 3, status: 200 });
    // No mark: not for the drive; no stamp: none to report applied.
    shell(async () => ({ status: 200, body: answer, ended: false }));
    expect(await syncRequest("pull", {})).toEqual({ ok: true, answer, disk: false, stamp: null, status: 200 });
  });

  it("gives every other reply as a failure, classified as client.md 3.7 reads it", async () => {
    const failure = async (reply: unknown) => {
      shell(async () => (reply instanceof Error || (typeof reply === "object" && reply !== null && "kind" in reply) ? Promise.reject(reply) : reply));
      const got = await syncRequest("pull", {});
      if (got.ok) throw new Error("an answer");
      return [got.failure.kind, got.failure.stop, got.failure.hint ?? null];
    };
    expect(await failure({ status: 200, body: { ok: true }, ended: false, disk: true, stamp: 4 })).toEqual(["notServer", null, null]);
    expect(await failure({ status: 200, body: { ok: true, protocol: "2" }, ended: false })).toEqual(["notServer", null, null]);
    expect(await failure({ status: 502, body: null, ended: false })).toEqual(["notServer", null, null]);
    expect(await failure({ status: 500, body: { ok: false, error: "failed" }, ended: false })).toEqual(["notApplied", null, null]);
    expect(await failure({ status: 409, body: { ok: false, error: "ahead" }, ended: false })).toEqual(["ahead", null, null]);
    expect(await failure({ status: 401, body: { ok: false, error: "account-ended" }, ended: true })).toEqual([null, "accountEnded", null]);
    expect(await failure({ status: 401, body: { ok: false, error: "signed-out" }, ended: true })).toEqual([null, "signedOut", null]);
    expect(await failure({ kind: "unreachable", message: "m" })).toEqual(["noConnection", null, "captivePortal"]);
    expect(await failure({ kind: "unreachable", message: "m", detail: "certificateDate" })).toEqual(["noConnection", null, "clock"]);
    expect(await failure({ kind: "noAnswer", message: "m" })).toEqual(["noAnswer", null, null]);
    expect(await failure({ kind: "protectionChanged", message: "m" })).toEqual([null, "protectionChanged", null]);
    expect(await failure({ kind: "protectionUnread", message: "m" })).toEqual(["notApplied", null, null]);
    expect(await failure({ kind: "signedOut", message: "m" })).toEqual([null, "signedOut", null]);
  });

  it("with a limit, stops waiting and reads as no answer; the late answer is dropped", async () => {
    let answerNow: (reply: unknown) => void = () => undefined;
    shell(() => new Promise((resolve) => (answerNow = resolve)));
    const got = await syncRequest("start", {}, { limitMs: 20 });
    expect(got.ok).toBe(false);
    if (!got.ok) expect([got.failure.kind, got.failure.network]).toEqual(["noAnswer", true]);
    answerNow({ status: 200, body: answer, ended: false, disk: true, stamp: 9 });
    // An answer within the limit is the answer.
    shell(async () => ({ status: 200, body: answer, ended: false, disk: false, stamp: 10 }));
    expect(await syncRequest("start", {}, { limitMs: 1_000 })).toMatchObject({ ok: true, stamp: 10 });
  });

  it("sends nothing while a copy write is open (client.md 3.3)", async () => {
    const calls = shell(async () => ({ status: 200, body: answer, ended: false }));
    let open = true;
    refuseWhileCopyWrites(() => open);
    await expect(syncRequest("pull", {})).rejects.toThrow(/copy write/);
    expect(calls).toEqual([]);
    open = false;
    expect((await syncRequest("pull", {})).ok).toBe(true);
    expect(calls).toHaveLength(1);
  });
});

describe("answerOf", () => {
  it("gives an answer as the runner's port takes it, and throws a failure, too large or not", async () => {
    shell(async () => ({ status: 200, body: answer, ended: false, disk: true, stamp: 5 }));
    expect(answerOf(await syncRequest("snapshot", {}))).toEqual({ answer, disk: true, stamp: 5 });
    shell(async () => ({ status: 500, body: { ok: false, error: "answer-too-large" }, ended: false }));
    const tooLarge = await syncRequest("snapshot", {});
    expect(() => answerOf(tooLarge)).toThrow(SyncFailed);
    try {
      answerOf(tooLarge);
    } catch (error) {
      expect(error).toMatchObject({ name: "SyncFailed", tooLarge: true, failure: { kind: "notApplied" } });
    }
    shell(async () => ({ status: 500, body: { ok: false, error: "failed" }, ended: false }));
    const failed = await syncRequest("snapshot", {});
    expect(() => answerOf(failed)).toThrow(expect.objectContaining({ tooLarge: false }));
  });
});
