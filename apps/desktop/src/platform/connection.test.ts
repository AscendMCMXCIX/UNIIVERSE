import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CONNECTION_GRACE_MS, connectionNow, reportApplied, resetConnection, subscribeConnection } from "./connection";
import type { ConnectionSnapshot } from "./native";

/*
  9ab (client.md 3.8): the page's side of the shell's connection state. The shell decides the lock,
  the age, the visibility and the wakes; the page reads them with one long-poll loop while something
  listens, and reports the sync answers it applied by the relay's stamp.
*/

type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;
const g = globalThis as { window?: { __TAURI_INTERNALS__?: { invoke: Invoke } } };

/** The shell's internals, answering connection_state with `answer`; each call recorded with its arguments. */
function shell(answer: (args: Record<string, unknown>) => Promise<unknown>) {
  const calls: Record<string, unknown>[] = [];
  g.window = {
    __TAURI_INTERNALS__: {
      invoke: (command, args = {}) => {
        if (command !== "connection_state") return Promise.reject(new Error(`unexpected command ${command}`));
        calls.push(args);
        return answer(args);
      },
    },
  };
  return calls;
}

/** A state as the shell answers it. */
function state(version: number, fields: Partial<ConnectionSnapshot> = {}): ConnectionSnapshot {
  return {
    version,
    generation: 1,
    lastAppliedMs: null,
    ageMs: null,
    locked: true,
    why: "never",
    graceMs: 600_000,
    visible: true,
    wake: null,
    pageLoads: 1,
    recentLoads: 0,
    bootMs: 1_796_079_600_000,
    ...fields,
  };
}

/** A promise the test resolves itself. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

/** The `index`th of `list`, which the test knows is there. */
function nth<T>(list: readonly T[], index: number): T {
  const item = list[index];
  if (item === undefined) throw new Error(`no item ${index}`);
  return item;
}

/** Lets the loop's awaited calls settle. */
async function settle() {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

afterEach(() => {
  resetConnection();
  delete g.window;
  vi.useRealTimers();
});

describe("the connection state's page side", () => {
  it("keeps the grace equal to the shell's CONNECTION_GRACE", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const rust = readFileSync(resolve(here, "../../src-tauri/src/connection.rs"), "utf8");
    const declared = /pub const CONNECTION_GRACE: Duration = Duration::from_secs\((\d+)\);/.exec(rust);
    expect(declared, "connection.rs declares CONNECTION_GRACE in seconds").not.toBeNull();
    expect(CONNECTION_GRACE_MS).toBe(Number(declared?.[1]) * 1000);
    expect(CONNECTION_GRACE_MS).toBe(600_000);
  });

  it("reads the state at once, then waits for each newer version, while something listens", async () => {
    const answers = [deferred<unknown>(), deferred<unknown>(), deferred<unknown>()];
    const calls = shell(() => nth(answers, calls.length - 1).promise);
    const heard = vi.fn();
    expect(connectionNow()).toBeNull();
    const stop = subscribeConnection(heard);
    await settle();
    expect(calls).toEqual([{}]);
    nth(answers, 0).resolve(state(3));
    await settle();
    expect(connectionNow()).toEqual(state(3));
    expect(heard).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([{}, { since: 3 }]);
    nth(answers, 1).resolve(state(4, { locked: false, why: "none", lastAppliedMs: 1, ageMs: 0 }));
    await settle();
    expect(connectionNow()?.version).toBe(4);
    expect(heard).toHaveBeenCalledTimes(2);
    expect(calls).toEqual([{}, { since: 3 }, { since: 4 }]);
    // No one listens: the loop asks nothing more once its call answers.
    stop();
    nth(answers, 2).resolve(state(5));
    await settle();
    expect(calls).toHaveLength(3);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it("never goes back to an older version", async () => {
    const answers = [deferred<unknown>(), deferred<unknown>()];
    const calls = shell(({ applied }) => (applied === undefined ? nth(answers, calls.length - 1).promise : Promise.resolve(state(9, { locked: false, why: "none" }))));
    subscribeConnection(() => {});
    await settle();
    // The applied report's answer comes first; the long-poll's older one, after it, is not taken.
    expect(await reportApplied(7)).toBe(true);
    expect(connectionNow()?.version).toBe(9);
    nth(answers, 0).resolve(state(8));
    await settle();
    expect(connectionNow()?.version).toBe(9);
    expect(calls.at(-1)).toEqual({ since: 9 });
  });

  it("reports an applied answer by its stamp: true when the shell took it, false when it was not relayed, an error otherwise", async () => {
    const outcomes: Array<() => Promise<unknown>> = [
      () => Promise.resolve(state(6, { locked: false, why: "none", lastAppliedMs: 5, ageMs: 0 })),
      () => Promise.reject({ kind: "notRelayed", message: "m" }),
      () => Promise.reject({ kind: "restarting", message: "m" }),
    ];
    const calls = shell(() => nth(outcomes, calls.length - 1)());
    expect(await reportApplied(41)).toBe(true);
    expect(connectionNow()).toMatchObject({ version: 6, locked: false });
    expect(await reportApplied(41)).toBe(false);
    await expect(reportApplied(42)).rejects.toMatchObject({ name: "NativeError", kind: "restarting" });
    expect(calls).toEqual([{ applied: 41 }, { applied: 41 }, { applied: 42 }]);
    // Not a stamp the relay gives: nothing asked of the shell.
    for (const stamp of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 2]) expect(await reportApplied(stamp), String(stamp)).toBe(false);
    expect(calls).toHaveLength(3);
  });

  it("waits longer after each failure, and stops outside the shell", async () => {
    vi.useFakeTimers();
    const failures = [{ kind: "noAnswer", message: "m" }, { kind: "badResponse", message: "m" }];
    const calls = shell(() => (calls.length <= failures.length ? Promise.reject(nth(failures, calls.length - 1)) : new Promise(() => {})));
    subscribeConnection(() => {});
    await settle();
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(3);
    resetConnection();
    delete g.window;
    // Outside the shell there is no state to read: one try, and no other.
    subscribeConnection(() => {});
    await vi.advanceTimersByTimeAsync(120_000);
    expect(connectionNow()).toBeNull();
  });
});
