import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NativeError } from "./native";
import { CHECK_EVERY_MS, EXPIRY_MARGIN_MS, MAX_TIMER_MS, REFRESH_AFTER_MS, watchSession, type SessionWatch, type WatchedSession, type WatchedWindow } from "./session-watch";

/*
  The session while the app is open (session-watch.ts; desktop-session.md §3.14), on fake timers and a
  stand-in window: the timer for the session's end in steps a timer can wait, the checks on the
  window's visibility and focus and every minute while it is visible, the refresh after 10 minutes,
  and what each answer does: anything but a live record for the page's account loads the sign-in, a
  snapshot the server changed reloads the page once, and a refresh that fails decides nothing.
*/

const ACCOUNT = "0b7e2c4a-6d1f-4e3a-9c8b-5a4d3c2b1e0f";
const OTHER = "9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f";
const SESSION = { userId: ACCOUNT, role: "player", label: "Check member", playerId: null, username: "check-member", hasPassword: true, mustChangePassword: false, setupComplete: true } as const;
const COMMON = { server: "https://server.invalid", updates: false };

let start: number;
let status: (options: { refresh: boolean }) => Promise<unknown>;
let asked: boolean[];
let signIns: number;
let reloads: number;
let shown: boolean;
let listeners: Map<string, Set<() => void>>;
let watches: SessionWatch[];

/** A live record for the account, ending at `expiresAt`, with the snapshot given. */
const live = (fields: Record<string, unknown> = {}) => ({ ...COMMON, state: "live", userId: ACCOUNT, signedInAt: start, expiresAt: start + 24 * 3_600_000, snapshot: SESSION, ...fields });

const page: WatchedWindow = {
  visible: () => shown,
  on(event, listener) {
    const set = listeners.get(event) ?? new Set();
    listeners.set(event, set);
    set.add(listener);
    return () => set.delete(listener);
  },
};
const fire = (event: "visibilitychange" | "focus") => {
  for (const listener of [...(listeners.get(event) ?? [])]) listener();
};
const listening = () => [...listeners.values()].reduce((count, set) => count + set.size, 0);

function watch(fields: Partial<WatchedSession> = {}): SessionWatch {
  const watching = watchSession(
    { userId: ACCOUNT, expiresAt: start + 24 * 3_600_000, snapshot: SESSION, ...fields },
    {
      status: (options) => {
        asked.push(options.refresh);
        return status(options);
      },
      toSignIn: () => void (signIns += 1),
      reload: () => void (reloads += 1),
      window: page,
      now: () => Date.now(),
      elapsed: () => Date.now() - start,
    },
  );
  watches.push(watching);
  return watching;
}

/** Lets the watch's promises settle, without moving the clock. */
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(new Date("2026-12-19T12:00:00.000Z"));
  start = Date.now();
  status = async () => live();
  asked = [];
  signIns = 0;
  reloads = 0;
  shown = true;
  listeners = new Map();
  watches = [];
});
afterEach(() => {
  for (const watching of watches) watching.stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the session's end", () => {
  it("is waited for in steps of at most 2^31 - 1 ms, and checked once it has passed: a session 60 days long is never checked early", async () => {
    shown = false;
    const delays: number[] = [];
    const setTimer = globalThis.setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((handler: () => void, delay?: number) => {
      delays.push(delay ?? 0);
      return setTimer(handler, delay);
    }) as typeof setTimeout);
    const ends = start + 60 * 24 * 3_600_000;
    status = async () => live({ expiresAt: ends });
    watch({ expiresAt: ends });
    // 2^31 - 1 ms is about 24.9 days: a longer delay would run at once.
    await vi.advanceTimersByTimeAsync(2 * MAX_TIMER_MS);
    expect(asked).toEqual([]);
    await vi.advanceTimersByTimeAsync(ends - Date.now() + EXPIRY_MARGIN_MS - 1);
    expect(asked).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(asked).toEqual([false]);
    expect(Math.max(...delays)).toBe(MAX_TIMER_MS);
    expect(delays.filter((delay) => delay === MAX_TIMER_MS).length).toBeGreaterThanOrEqual(2);
  });

  it("at the end, a record native has ended loads the sign-in: a 15 s session waited out while the page is open", async () => {
    shown = false;
    const ends = start + 15_000;
    let over = false;
    status = async () => (over ? { ...COMMON, state: "ended", userId: ACCOUNT, endedAt: ends } : live({ expiresAt: ends }));
    watch({ expiresAt: ends });
    await vi.advanceTimersByTimeAsync(15_000);
    over = true;
    await vi.advanceTimersByTimeAsync(EXPIRY_MARGIN_MS);
    expect(asked).toEqual([false]);
    expect(signIns).toBe(1);
  });

  it("is waited for again when a live answer moves it, and a record still live past its end is left to the checks, not checked in a loop", async () => {
    shown = false;
    const first = start + 30_000;
    const moved = start + 20_000;
    status = async () => live({ expiresAt: moved });
    watch({ expiresAt: first });
    // A check before the end brings an earlier end (a refresh only moves it earlier): the timer follows it.
    watches[0]!.check();
    await settle();
    expect(asked).toEqual([false]);
    await vi.advanceTimersByTimeAsync(20_000 + EXPIRY_MARGIN_MS);
    expect(asked).toEqual([false, false]);
    // Native still says live after the end (a clock that disagrees): no new timer for that end.
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(asked).toEqual([false, false]);
    expect(signIns).toBe(0);
  });

  it("is checked at once when it has already passed as the watch starts", async () => {
    status = async () => ({ ...COMMON, state: "ended", userId: ACCOUNT, endedAt: start });
    watch({ expiresAt: start - 5_000 });
    await settle();
    expect(asked).toEqual([false]);
    expect(signIns).toBe(1);
  });

  it("without an end from native, the checks alone watch the session", async () => {
    shown = false;
    watch({ expiresAt: null });
    await vi.advanceTimersByTimeAsync(MAX_TIMER_MS);
    expect(asked).toEqual([]);
  });
});

describe("the checks", () => {
  it("run every 60 s while the window is visible, and not while it is hidden", async () => {
    watch();
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS - 1);
    expect(asked).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(asked).toEqual([false]);
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
    expect(asked).toEqual([false, false]);
    shown = false;
    await vi.advanceTimersByTimeAsync(5 * CHECK_EVERY_MS);
    expect(asked).toEqual([false, false]);
    shown = true;
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
    expect(asked).toEqual([false, false, false]);
  });

  it("run when the window becomes visible and when it gets the focus; hidden, nothing", async () => {
    watch();
    shown = false;
    fire("visibilitychange");
    await settle();
    expect(asked).toEqual([]);
    shown = true;
    fire("visibilitychange");
    await settle();
    fire("focus");
    await settle();
    expect(asked).toEqual([false, false]);
  });

  it("run when native reports the session ended (an action call's 401 for its token)", async () => {
    status = async () => ({ ...COMMON, state: "ended", userId: ACCOUNT, endedAt: start });
    const watching = watch();
    watching.check();
    await settle();
    expect(asked).toEqual([false]);
    expect(signIns).toBe(1);
  });

  it.each([
    ["no session", { ...COMMON, state: "none" }],
    ["an ended record", { ...COMMON, state: "ended", userId: ACCOUNT, endedAt: 1 }],
    ["another account's live record", { ...COMMON, state: "live", userId: OTHER, signedInAt: 1, expiresAt: 9e15, snapshot: { ...SESSION, userId: OTHER } }],
    ["a newer app's record", { ...COMMON, state: "newer" }],
    ["a restart under way", { ...COMMON, state: "restarting" }],
    ["a status that does not read", { state: "live" }],
    ["no status at all", null],
  ])("load the sign-in, once, for anything but a live record for the page's account: %s; then the watch stops", async (_name, answer) => {
    status = async () => answer;
    watch();
    fire("focus");
    fire("focus");
    await settle();
    expect(signIns).toBe(1);
    expect(reloads).toBe(0);
    expect(listening()).toBe(0);
    await vi.advanceTimersByTimeAsync(10 * CHECK_EVERY_MS);
    expect(asked).toEqual([false]);
  });

  it("load the sign-in when the record cannot be read: the page cannot show a session it cannot confirm", async () => {
    status = async () => Promise.reject(new NativeError("credentialStore", "the store did not answer"));
    watch();
    fire("focus");
    await settle();
    expect(signIns).toBe(1);
  });

  it("run one at a time: what is asked while one runs is done once, after it", async () => {
    let answer!: (value: unknown) => void;
    status = () => new Promise((resolve) => (answer = resolve));
    watch();
    fire("focus");
    fire("focus");
    fire("visibilitychange");
    await settle();
    expect(asked).toEqual([false]);
    status = async () => live();
    answer(live());
    await settle();
    expect(asked).toEqual([false, false]);
    await settle();
    expect(asked).toEqual([false, false]);
  });

  it("stop with the page: no timer and no listener is left", async () => {
    const watching = watch({ expiresAt: start + 5_000 });
    expect(listening()).toBe(2);
    watching.stop();
    expect(listening()).toBe(0);
    await vi.advanceTimersByTimeAsync(10 * CHECK_EVERY_MS);
    expect(asked).toEqual([]);
  });
});

describe("the refresh", () => {
  it("is asked on the focus, or on the window shown again, once the last one (the start's check, at first) is more than 10 minutes old", async () => {
    shown = false;
    watch();
    await vi.advanceTimersByTimeAsync(REFRESH_AFTER_MS);
    shown = true;
    fire("focus");
    await settle();
    expect(asked).toEqual([false]);
    await vi.advanceTimersByTimeAsync(1);
    asked.length = 0;
    shown = false;
    fire("visibilitychange");
    shown = true;
    fire("visibilitychange");
    await settle();
    expect(asked).toEqual([true]);
    // Just refreshed: the next focus is a check.
    fire("focus");
    await settle();
    expect(asked).toEqual([true, false]);
    await vi.advanceTimersByTimeAsync(REFRESH_AFTER_MS + 1);
    asked.length = 0;
    fire("focus");
    await settle();
    expect(asked).toEqual([true]);
  });

  /** Starts the watch, then lets more than 10 minutes pass with the window hidden: no check in between. */
  async function watchedAWhile() {
    const watching = watch();
    shown = false;
    await vi.advanceTimersByTimeAsync(REFRESH_AFTER_MS + 1);
    shown = true;
    expect(asked).toEqual([]);
    return watching;
  }

  it("reloads the page once when the server's snapshot differs from the one it was started with (a changed name)", async () => {
    status = async ({ refresh }) => live({ snapshot: { ...SESSION, label: "Renamed member" }, ...(refresh ? { refreshed: true } : {}) });
    await watchedAWhile();
    fire("focus");
    fire("focus");
    await settle();
    expect(asked).toEqual([true]);
    expect(reloads).toBe(1);
    expect(signIns).toBe(0);
    expect(listening()).toBe(0);
  });

  it("leaves the page as it is when the server's snapshot is the same, or when the record was not updated by the server", async () => {
    status = async ({ refresh }) => live(refresh ? { refreshed: true } : {});
    await watchedAWhile();
    fire("focus");
    await settle();
    expect(asked).toEqual([true]);
    shown = false;
    await vi.advanceTimersByTimeAsync(REFRESH_AFTER_MS + 1);
    shown = true;
    // Not updated (refreshed false): the stored snapshot is no answer from the server.
    status = async () => live({ snapshot: { ...SESSION, label: "Stored" }, refreshed: false });
    fire("focus");
    await settle();
    expect(reloads).toBe(0);
    expect(signIns).toBe(0);
  });

  it("loads the sign-in when the server ended the session (a refresh that answered another account ends the record)", async () => {
    status = async () => ({ ...COMMON, state: "ended", userId: ACCOUNT, endedAt: Date.now() });
    await watchedAWhile();
    fire("focus");
    await settle();
    expect(asked).toEqual([true]);
    expect(signIns).toBe(1);
    expect(reloads).toBe(0);
  });

  it("that fails decides nothing: the record is checked instead, and the next focus after 10 minutes tries again", async () => {
    status = async ({ refresh }) => (refresh ? Promise.reject(new NativeError("unreachable", "no connection")) : live());
    await watchedAWhile();
    fire("focus");
    await settle();
    expect(asked).toEqual([true, false]);
    expect(signIns).toBe(0);
    expect(reloads).toBe(0);
    // The failed refresh counts as the last: the next focus is a check, until 10 minutes have passed again.
    fire("focus");
    await settle();
    expect(asked).toEqual([true, false, false]);
    shown = false;
    await vi.advanceTimersByTimeAsync(REFRESH_AFTER_MS + 1);
    shown = true;
    fire("focus");
    await settle();
    expect(asked).toEqual([true, false, false, true, false]);
  });
});
