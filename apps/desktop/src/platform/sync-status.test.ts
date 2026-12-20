import { describe, expect, it } from "vitest";
import { formatTimeOfDay } from "@/lib/format";
import {
  classify,
  FAULTS_TO_STOP,
  initialSyncStatus,
  MAX_WAIT_MS,
  noteServerAnswered,
  recordApplied,
  recordFailure,
  START_WAIT_MS,
  summarizeSync,
  type SyncFailure,
  type SyncOutcome,
  type SyncStatus,
} from "./sync-status";

/*
  The sync's status (client.md 3.7; ADR 0022's messages): every row of 3.7's table through
  `classify`, the status a run keeps through `recordFailure`, and the line `summarizeSync` gives.
  P11 (client.md §4; premise 11): the action call's JSON 500s never touch the status, and a network
  failure reads as `notApplied` only after `noteServerAnswered()`. Mutant 11: a `wait` not capped.
*/

const NOW = Date.UTC(2026, 11, 20, 3, 4, 0);
const refusal = (status: number, error: string, extra: Record<string, unknown> = {}): SyncOutcome => ({ status, body: { ok: false, error, ...extra }, ended: false });

/** The parts of a failure a row of the table decides. */
function row(failure: SyncFailure) {
  const { kind, stop, hint, fault, tooLarge, waitMs, latch, atStart } = failure;
  return { kind, stop, hint, fault, tooLarge, waitMs, latch, atStart };
}

const expected = (parts: Partial<ReturnType<typeof row>>) => ({ kind: null, stop: null, hint: undefined, fault: undefined, tooLarge: undefined, waitMs: undefined, latch: undefined, ...parts });

describe("client.md 3.7's table, row by row", () => {
  it("native unreachable: noConnection, hinting a captive portal, or the clock when the certificate's dates were refused", () => {
    expect(row(classify({ native: "unreachable" }))).toEqual(expected({ kind: "noConnection", hint: "captivePortal", atStart: "connectionNeeded" }));
    expect(row(classify({ native: "unreachable", detail: "certificateDate" }))).toEqual(expected({ kind: "noConnection", hint: "clock", atStart: "connectionNeeded" }));
    // An unknown detail is no detail.
    expect(classify({ native: "unreachable", detail: "somethingElse" }).hint).toBe("captivePortal");
    expect(classify({ native: "unreachable" }).network).toBe(true);
  });

  it("native noAnswer, or the gate's 15 s limit: noAnswer", () => {
    for (const outcome of [{ native: "noAnswer" }, { limit: true }] as const) {
      const failure = classify(outcome);
      expect(row(failure), JSON.stringify(outcome)).toEqual(expected({ kind: "noAnswer", atStart: "connectionNeeded" }));
      expect(failure.network).toBe(true);
    }
  });

  it("a 5xx that is not the endpoint's JSON, a 503 unavailable, a 200 without ok and protocol: notServer", () => {
    const outcomes: SyncOutcome[] = [
      { status: 502, body: null },
      { status: 500, body: null },
      { status: 504, body: "<html>timeout</html>" },
      { status: 500, body: { ok: false, error: "something-new" } },
      refusal(503, "unavailable"),
      { status: 200, body: null },
      { status: 200, body: { ok: true } },
      { status: 200, body: { protocol: 2 } },
      { status: 200, body: { ok: "true", protocol: 2 } },
      { status: 204, body: null },
      { status: 302, body: null },
      { status: 404, body: null },
      { native: "badResponse" },
    ];
    for (const outcome of outcomes) {
      const failure = classify(outcome);
      expect(row(failure), JSON.stringify(outcome)).toEqual(expected({ kind: "notServer", atStart: "connectionNeeded" }));
      expect(failure.network, JSON.stringify(outcome)).toBeUndefined();
    }
  });

  it("500 failed, or 500 answer-too-large (after the runner's halvings): notApplied", () => {
    expect(row(classify(refusal(500, "failed")))).toEqual(expected({ kind: "notApplied", atStart: "connectionNeeded" }));
    expect(row(classify(refusal(500, "answer-too-large")))).toEqual(expected({ kind: "notApplied", tooLarge: true, atStart: "connectionNeeded" }));
  });

  it("429 slow-down: notApplied, the next attempt after `wait` (at most 480 s); at start a wait within 15 s, otherwise as no answer", () => {
    expect(row(classify(refusal(429, "slow-down", { wait: 12 })))).toEqual(expected({ kind: "notApplied", waitMs: 12_000, atStart: "wait" }));
    expect(row(classify(refusal(429, "slow-down", { wait: 15 })))).toEqual(expected({ kind: "notApplied", waitMs: START_WAIT_MS, atStart: "wait" }));
    expect(row(classify(refusal(429, "slow-down", { wait: 16 })))).toEqual(expected({ kind: "notApplied", waitMs: 16_000, atStart: "connectionNeeded" }));
    // No usable wait: the failure's own retries, and at start as no answer.
    for (const wait of [undefined, -1, "10", Number.NaN, Number.POSITIVE_INFINITY]) {
      const failure = classify(refusal(429, "slow-down", wait === undefined ? {} : { wait }));
      expect(row(failure), String(wait)).toEqual(expected({ kind: "notApplied", atStart: "connectionNeeded" }));
    }
  });

  it("mutant 11: a wait is capped at 480 s, however long the server asks", () => {
    expect(MAX_WAIT_MS).toBe(480_000);
    for (const wait of [480, 481, 10_000, 1e12]) {
      expect(classify(refusal(429, "slow-down", { wait })).waitMs, String(wait)).toBe(MAX_WAIT_MS);
    }
    const status = recordFailure(initialSyncStatus("disk"), classify(refusal(429, "slow-down", { wait: 10_000 })), NOW);
    expect(status.nextAttemptAt).toBe(NOW + MAX_WAIT_MS);
  });

  it("429 allowance: notApplied, the next attempt after 480 s; at start as no answer", () => {
    for (const extra of [{}, { wait: 30 }]) {
      expect(row(classify(refusal(429, "allowance", extra)))).toEqual(expected({ kind: "notApplied", waitMs: MAX_WAIT_MS, atStart: "connectionNeeded" }));
    }
  });

  it("400, 413, 403 browser, 403 certification: notApplied as a fault; at start the fault screen", () => {
    for (const [status, code] of [
      [400, "bad-request"],
      [413, "too-large"],
      [403, "browser"],
      [403, "certification"],
      [400, "something-new"],
      [403, "something-new"],
      [409, "something-new"],
      [404, "not-found"],
    ] as const) {
      const failure = classify(refusal(status, code));
      expect(row(failure), `${status} ${code}`).toEqual(expected({ kind: "notApplied", fault: true, tooLarge: status === 413 ? true : undefined, atStart: "fault" }));
    }
    // A 400 or a 413 that is not JSON is still the request refused.
    expect(row(classify({ status: 413, body: null }))).toEqual(expected({ kind: "notApplied", fault: true, tooLarge: true, atStart: "fault" }));
    // The shell's own limits: an answer over its cap, a request it would not send.
    expect(row(classify({ native: "tooLarge" }))).toEqual(expected({ kind: "notApplied", fault: true, tooLarge: true, atStart: "fault" }));
    for (const native of ["path", "method", "invalid", "origin", "credentialStore", "refused", "unavailable", "dataFolder", "protection", "somethingNew"]) {
      expect(row(classify({ native })), native).toEqual(expected({ kind: "notApplied", fault: true, atStart: "fault" }));
    }
  });

  it("relay protectionUnread, guard unread or stale: notApplied, a failed pull", () => {
    for (const outcome of [{ native: "protectionUnread" }, { guard: "unread" }, { guard: "stale" }, { native: "restarting" }] as const) {
      expect(row(classify(outcome)), JSON.stringify(outcome)).toEqual(expected({ kind: "notApplied", atStart: "connectionNeeded" }));
    }
  });

  it("409 ahead: ahead; at start serverUpdating", () => {
    expect(row(classify(refusal(409, "ahead")))).toEqual(expected({ kind: "ahead", atStart: "serverUpdating" }));
  });

  it("409 protocol, 426: stop update", () => {
    for (const outcome of [refusal(409, "protocol", { supported: [2, 2] }), refusal(426, "outdated"), { status: 426, body: null }]) {
      expect(row(classify(outcome)), JSON.stringify(outcome)).toEqual(expected({ stop: "update", atStart: "updateNeeded" }));
    }
  });

  it("401: stop signedOut, or accountEnded on the exact `account-ended` the shell matches; a 401 that ended no stored session is a failed pull", () => {
    const ended = (body: unknown): SyncOutcome => ({ status: 401, body, ended: true });
    expect(row(classify(ended({ ok: false, error: "signed-out" })))).toEqual(expected({ stop: "signedOut", atStart: "signedOut" }));
    expect(row(classify(ended({ ok: false, error: "account-ended" })))).toEqual(expected({ stop: "accountEnded", atStart: "accountEnded" }));
    for (const body of [{ ok: false, error: "accountEnded" }, { ok: false, error: "Account-Ended" }, null]) {
      expect(row(classify(ended(body))), JSON.stringify(body)).toEqual(expected({ stop: "signedOut", atStart: "signedOut" }));
    }
    // Sent with a session a sign-in has since replaced: nothing ended, and nothing stops.
    for (const error of ["signed-out", "account-ended"]) {
      expect(row(classify(refusal(401, error))), error).toEqual(expected({ kind: "notApplied", atStart: "connectionNeeded" }));
    }
    // No session stored: the shell sent nothing.
    expect(row(classify({ native: "signedOut" }))).toEqual(expected({ stop: "signedOut", atStart: "signedOut" }));
  });

  it("403 setup: stop setup; at start setupOnWebsite", () => {
    expect(row(classify(refusal(403, "setup")))).toEqual(expected({ stop: "setup", atStart: "setupOnWebsite" }));
  });

  it("relay protectionChanged, guard latched: latch, stop protectionChanged", () => {
    for (const outcome of [{ native: "protectionChanged" }, { guard: "latched" }] as const) {
      expect(row(classify(outcome)), JSON.stringify(outcome)).toEqual(expected({ stop: "protectionChanged", latch: true, atStart: "protectionChangedAtStart" }));
    }
  });

  it("the breakers: three resyncs in 24 h stop breaker (the fault screen at start); a third memory loss in 10 minutes, memoryBreaker", () => {
    expect(row(classify({ breaker: "resync" }))).toEqual(expected({ stop: "breaker", atStart: "fault" }));
    expect(row(classify({ breaker: "memory" }))).toEqual(expected({ stop: "memoryBreaker", atStart: "memoryBreaker" }));
  });

  it("keeps the status and the code for Copy details, never the body", () => {
    const failure = classify(refusal(400, "bad-request", { digest: "d1", message: "detail" }));
    expect([failure.status, failure.code]).toEqual([400, "bad-request"]);
    expect(Object.keys(failure)).not.toContain("body");
    expect([classify({ native: "noAnswer" }).status, classify({ native: "noAnswer" }).code]).toEqual([null, null]);
  });
});

describe("the status a run keeps (P11; premise 11)", () => {
  const network = classify({ native: "unreachable" });

  it("an action call's JSON 500, failed or unanswerable, records no failure kind and shows no banner: it only notes the server answered", () => {
    const status = recordApplied(initialSyncStatus("disk"), NOW - 60_000);
    const before = structuredClone(status);
    // server-actions.ts (9v) does this, and only this, for every answer of the action call.
    for (const _code of ["failed", "unanswerable"]) noteServerAnswered();
    expect(status).toEqual(before);
    expect(status.failure).toBeNull();
    expect(summarizeSync(status, NOW)).toBeNull();
    // A sync route's own 500 failed is a pull not applied, never a lost connection.
    const pulled = recordFailure(status, classify(refusal(500, "failed")), NOW);
    expect(pulled.failure?.kind).toBe("notApplied");
    expect(summarizeSync(pulled, NOW)).not.toMatch(/No connection|did not answer/);
  });

  it("a network failure becomes notApplied only after noteServerAnswered(), counted from when the failures began", () => {
    // Answers before the failures began do not count.
    noteServerAnswered();
    let status = recordFailure(recordApplied(initialSyncStatus("disk"), NOW - 60_000), network, NOW);
    expect(status.failure?.kind).toBe("noConnection");
    status = recordFailure(status, classify({ native: "noAnswer" }), NOW + 5_000);
    expect(status.failure?.kind).toBe("noAnswer");
    // The refresh (or an action call) answered since: the server is answering, the pulls are not applied.
    noteServerAnswered();
    status = recordFailure(status, network, NOW + 15_000);
    expect(status.failure).toMatchObject({ kind: "notApplied", since: NOW });
    expect(status.failure?.hint).toBeUndefined();
    expect(summarizeSync(status, NOW + 15_000)).toMatch(/^The server is answering, but this PC's copy could not be brought up to date\./);
    // An applied pull ends the failures; the next ones begin again from no answer.
    status = recordApplied(status, NOW + 20_000);
    expect(status.failure).toBeNull();
    status = recordFailure(status, network, NOW + 30_000);
    expect(status.failure).toMatchObject({ kind: "noConnection", hint: "captivePortal", since: NOW + 30_000 });
  });

  it("three faults in a row stop with fault; any other failure, or an applied pull, starts the count again", () => {
    expect(FAULTS_TO_STOP).toBe(3);
    const fault = classify(refusal(400, "bad-request"));
    let status = recordFailure(initialSyncStatus("memory"), fault, NOW);
    status = recordFailure(status, fault, NOW + 1);
    expect(status.stop).toBeNull();
    status = recordFailure(status, classify(refusal(500, "failed")), NOW + 2);
    status = recordFailure(status, fault, NOW + 3);
    status = recordFailure(status, fault, NOW + 4);
    expect([status.stop, status.failure?.faults]).toEqual([null, 2]);
    status = recordFailure(status, classify(refusal(403, "browser")), NOW + 5);
    expect([status.stop, status.failure?.faults, status.nextAttemptAt]).toEqual(["fault", 3, null]);
    expect(summarizeSync(status, NOW + 5)).toBe("The server refused this PC's request.");
    status = recordApplied(recordFailure(recordApplied(initialSyncStatus("disk"), NOW), fault, NOW + 1), NOW + 2);
    expect(recordFailure(status, fault, NOW + 3).failure?.faults).toBe(1);
  });

  it("a stop stays, with no next attempt; the failure's kind is left as it was", () => {
    const failed = recordFailure(initialSyncStatus("disk"), classify(refusal(500, "failed")), NOW, NOW + 5_000);
    const stopped = recordFailure(failed, classify(refusal(409, "protocol")), NOW + 1_000);
    expect([stopped.stop, stopped.nextAttemptAt, stopped.failure?.kind]).toEqual(["update", null, "notApplied"]);
  });

  it("the next attempt: the caller's, unless the server's wait ends later", () => {
    const status = recordApplied(initialSyncStatus("disk"), NOW - 1_000);
    expect(recordFailure(status, network, NOW, NOW + 5_000).nextAttemptAt).toBe(NOW + 5_000);
    expect(recordFailure(status, network, NOW).nextAttemptAt).toBeNull();
    const slow = classify(refusal(429, "slow-down", { wait: 40 }));
    expect(recordFailure(status, slow, NOW, NOW + 5_000).nextAttemptAt).toBe(NOW + 40_000);
    expect(recordFailure(status, slow, NOW, NOW + 60_000).nextAttemptAt).toBe(NOW + 60_000);
    expect(recordFailure(status, slow, NOW).connection).toBe("retrying");
  });

  it("a locked window stays locked: the lock is the shell's (client.md 3.8)", () => {
    const locked: SyncStatus = { ...initialSyncStatus("disk"), connection: "locked" };
    expect(initialSyncStatus("disk").connection).toBe("locked");
    expect(recordFailure(locked, network, NOW).connection).toBe("locked");
    expect(recordApplied(locked, NOW).connection).toBe("connected");
  });
});

describe("summarizeSync", () => {
  const at = (failure: SyncFailure, lastAppliedAt: number | null, next: number | null = null) =>
    recordFailure(lastAppliedAt === null ? initialSyncStatus("disk") : recordApplied(initialSyncStatus("disk"), lastAppliedAt), failure, NOW, next);
  const since = NOW - 5 * 60_000;
  const copyFrom = `Showing this PC's copy from ${formatTimeOfDay(since)}.`;

  it("says ADR 0022's message for the kind, then the copy's time, then the next attempt", () => {
    expect(summarizeSync(at(classify({ native: "unreachable" }), since, NOW + 40_000), NOW)).toBe(
      `No connection to the server. If this network asks you to sign in, as in a hotel or café, open a web browser first. ${copyFrom} Trying again in 40 s.`,
    );
    expect(summarizeSync(at(classify({ native: "unreachable", detail: "certificateDate" }), since), NOW)).toBe(`No connection to the server. Check this PC's date and time. ${copyFrom}`);
    expect(summarizeSync(at(classify({ native: "noAnswer" }), since), NOW)).toBe(`The server did not answer in time. Check your connection; if it works, the server may be down. ${copyFrom}`);
    expect(summarizeSync(at(classify({ status: 502, body: null }), since), NOW)).toBe(`The server is not answering properly; your internet connection is working. ${copyFrom}`);
    expect(summarizeSync(at(classify(refusal(500, "failed")), since), NOW)).toBe(`The server is answering, but this PC's copy could not be brought up to date. ${copyFrom}`);
    expect(summarizeSync(at(classify(refusal(409, "ahead")), since), NOW)).toBe(`The server is being updated. ${copyFrom}`);
  });

  it("gives the wait in seconds under a minute, else in minutes, rounded up; nothing once it is due", () => {
    const failure = classify({ native: "noAnswer" });
    expect(summarizeSync(at(failure, null, NOW + 1), NOW)).toMatch(/Trying again in 1 s\.$/);
    expect(summarizeSync(at(failure, null, NOW + 59_001), NOW)).toMatch(/Trying again in 60 s\.$/);
    expect(summarizeSync(at(failure, null, NOW + 60_001), NOW)).toMatch(/Trying again in 2 min\.$/);
    expect(summarizeSync(at(failure, null, NOW + MAX_WAIT_MS), NOW)).toMatch(/Trying again in 8 min\.$/);
    expect(summarizeSync(at(failure, null, NOW), NOW)).not.toMatch(/Trying again/);
  });

  it("names no copy while no pull is applied or the window is locked", () => {
    const failure = classify({ native: "noAnswer" });
    expect(summarizeSync(at(failure, null), NOW)).not.toMatch(/Showing/);
    const locked: SyncStatus = { ...at(failure, since), connection: "locked" };
    expect(summarizeSync(locked, NOW)).not.toMatch(/Showing/);
  });

  it("says nothing with no failure and no stop; the breakers' and the fault's own lines; nothing for a stop another screen shows", () => {
    expect(summarizeSync(recordApplied(initialSyncStatus("disk"), since), NOW)).toBeNull();
    const stopped = (outcome: SyncOutcome) => summarizeSync(recordFailure(initialSyncStatus("disk"), classify(outcome), NOW), NOW);
    expect(stopped({ breaker: "resync" })).toBe("This PC's copy could not be kept in step with the server. Try again.");
    expect(stopped({ breaker: "memory" })).toBe("This PC's copy had to be downloaded again three times in ten minutes. Try again to download it.");
    for (const outcome of [refusal(409, "protocol"), { status: 401, body: null, ended: true }, { status: 401, body: { ok: false, error: "account-ended" }, ended: true }, refusal(403, "setup"), { guard: "latched" }] as SyncOutcome[]) {
      expect(stopped(outcome), JSON.stringify(outcome)).toBeNull();
    }
  });

  it("names no product in any line (Q4; client.md §4, P12)", () => {
    const outcomes: SyncOutcome[] = [{ native: "unreachable" }, { native: "unreachable", detail: "certificateDate" }, { native: "noAnswer" }, { status: 502, body: null }, refusal(500, "failed"), refusal(409, "ahead"), { breaker: "resync" }, { breaker: "memory" }];
    for (const outcome of outcomes) {
      const line = summarizeSync(at(classify(outcome), since, NOW + 30_000), NOW) ?? "";
      expect(line.length, JSON.stringify(outcome)).toBeGreaterThan(0);
      expect(line, JSON.stringify(outcome)).not.toMatch(/uniiverse/i);
    }
  });
});
