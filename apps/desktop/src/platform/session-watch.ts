import type { Session } from "@/server/auth/permissions";
import { readStatus } from "./start-status";

/*
  The session while the app is open (8v; desktop-session.md §3.14). The start checks the session once,
  before anything is shown (start.ts); once the app is mounted for a live session, this keeps checking
  it, so a session that ended, expired or changed never stays on screen:
    - a check asks native's status without the server (sessionStatus()): when the window becomes
      visible, when it gets the focus, every 60 s while it is visible, at the session's end (expiresAt,
      by a timer re-armed in steps of at most 2^31 - 1 ms, the longest a timer waits), and when native
      reports the session ended (native.ts, onSignedOut: an action call's 401 for the token native
      still holds). Anything but a live record for the account the page was started for loads the
      sign-in (router/document.ts, toSignIn), in a new document that passes the start's gate again;
    - a refresh asks the server too (sessionStatus({refresh: true})), on the focus or on becoming
      visible, when the last refresh (the start's own check, at first) is more than 10 minutes old.
      A snapshot that differs from the one the page was started with reloads the document, once, so
      the start's gate decides again from the server's session (a changed name, a password set, a
      role changed). A refresh that fails (no connection, no answer) decides nothing: a check of the
      record follows it, and the next focus tries again;
    - one check at a time: what is asked while one runs is done once it ends.
  Native refuses to send an expired token in any case (src-tauri/src/session.rs, settle); the timer
  only makes the page show the sign-in when the session ends, rather than at its next call.
  It reads nothing of the page's address: the sign-in and the reload are given to it.
*/

/** The longest a timer waits: setTimeout runs a longer delay at once (it holds a signed 32-bit count). */
export const MAX_TIMER_MS = 2 ** 31 - 1;
/** How often the session is checked while the window is visible. */
export const CHECK_EVERY_MS = 60_000;
/** A focus, or the window shown again, asks the server once the last refresh is older than this. */
export const REFRESH_AFTER_MS = 10 * 60_000;
/** After the session's end, how long before its check: native settles the record on the same clock. */
export const EXPIRY_MARGIN_MS = 1_000;

/** The session the page was started for: native's live record, as the start's check left it. */
export interface WatchedSession {
  /** The record's account. */
  userId: string;
  /** When the session ends, by this PC's clock (ms since the epoch); null when native gave none. */
  expiresAt: number | null;
  /** The session the page was started with (the check's). */
  snapshot: Session;
}

/** Where the window's visibility and focus come from: the page's own window and document unless given. */
export interface WatchedWindow {
  visible(): boolean;
  /** Calls `listener` on the event; returns the unsubscribe. */
  on(event: "visibilitychange" | "focus", listener: () => void): () => void;
}

export interface WatchDeps {
  /** Native's session status, as it came (start-inputs.ts); with `refresh`, the server is asked. */
  status(options: { refresh: boolean }): Promise<unknown>;
  /** The sign-in, in a new document (router/document.ts, toSignIn). */
  toSignIn(): void;
  /** This page again, in a new document. */
  reload(): void;
  window?: WatchedWindow;
  /** This PC's clock, ms since the epoch (Date.now). */
  now?(): number;
  /** A clock that only moves forward, in ms (performance.now): how long since the last refresh. */
  elapsed?(): number;
}

export interface SessionWatch {
  /** Checks the record now (native reported the session ended). */
  check(): void;
  /** Stops every timer and listener. */
  stop(): void;
}

/** The page's own window and document. */
export function pageWindow(): WatchedWindow {
  return {
    visible: () => typeof document !== "undefined" && document.visibilityState === "visible",
    on(event, listener) {
      const target: EventTarget = event === "focus" ? window : document;
      target.addEventListener(event, listener);
      return () => target.removeEventListener(event, listener);
    },
  };
}

/** A session as one string, to tell whether two are the same (readSession gives its fields in one order). */
const same = (a: Session, b: unknown) => b !== null && typeof b === "object" && JSON.stringify(a) === JSON.stringify(b);

/** Watches the session the page was started for, from now until it ends or the page goes. */
export function watchSession(session: WatchedSession, deps: WatchDeps): SessionWatch {
  const page = deps.window ?? pageWindow();
  const now = deps.now ?? (() => Date.now());
  const elapsed = deps.elapsed ?? (() => performance.now());

  let stopped = false;
  let expiresAt = session.expiresAt;
  /** The start's check was the last refresh. */
  let lastRefresh = elapsed();
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;
  let everyTimer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let wanted: "check" | "refresh" | null = null;
  const unsubscribe: Array<() => void> = [];

  const stop = () => {
    stopped = true;
    clearTimeout(expiryTimer);
    clearTimeout(everyTimer);
    for (const off of unsubscribe.splice(0)) off();
  };
  /** The session is over for this page: the sign-in, once. */
  const end = () => {
    if (stopped) return;
    stop();
    deps.toSignIn();
  };
  /** The page's session no longer matches the server's: this page again, once. */
  const reload = () => {
    if (stopped) return;
    stop();
    deps.reload();
  };

  /** Arms the timer for the session's end, in steps a timer can wait; at the end, a check. */
  const armExpiry = () => {
    clearTimeout(expiryTimer);
    if (stopped || expiresAt === null) return;
    const left = expiresAt + EXPIRY_MARGIN_MS - now();
    if (left <= 0) {
      request("check");
      return;
    }
    expiryTimer = setTimeout(armExpiry, Math.min(left, MAX_TIMER_MS));
  };

  /** The status as read: live for this page's account (with its end and snapshot), or not. */
  const read = (raw: unknown, refresh: boolean) => {
    const { status, expiresAt: end } = readStatus(raw, { checking: refresh });
    if (status.state !== "live" || status.userId !== session.userId) return null;
    return { end, snapshot: status.snapshot, refreshed: status.checked };
  };

  const run = async (kind: "check" | "refresh") => {
    let live: ReturnType<typeof read>;
    if (kind === "refresh") {
      lastRefresh = elapsed();
      try {
        live = read(await deps.status({ refresh: true }), true);
      } catch {
        // No answer from the server decides nothing: the record is checked instead.
        return run("check");
      }
    } else {
      try {
        live = read(await deps.status({ refresh: false }), false);
      } catch {
        // The record could not be read: the page cannot show a session it cannot confirm.
        live = null;
      }
    }
    if (stopped) return;
    if (live === null) return end();
    if (live.refreshed && !same(session.snapshot, live.snapshot)) return reload();
    // A record the timer already waited out stays to the checks: the timer is not armed again for it.
    const before = expiresAt;
    expiresAt = live.end;
    if (expiresAt !== before || expiresAt === null || expiresAt + EXPIRY_MARGIN_MS > now()) armExpiry();
  };

  /** Runs a check or a refresh, one at a time: a refresh asked while one runs is done after it. */
  const request = (kind: "check" | "refresh") => {
    if (stopped) return;
    wanted = wanted === "refresh" || kind === "refresh" ? "refresh" : "check";
    if (running) return;
    running = true;
    void (async () => {
      try {
        while (wanted !== null && !stopped) {
          const next: "check" | "refresh" = wanted;
          wanted = null;
          await run(next);
        }
      } finally {
        running = false;
      }
    })();
  };

  /** A focus, or the window shown again: a refresh when the last one is old, else a check. */
  const attention = () => request(elapsed() - lastRefresh > REFRESH_AFTER_MS ? "refresh" : "check");

  const every = () => {
    everyTimer = setTimeout(() => {
      if (page.visible()) request("check");
      every();
    }, CHECK_EVERY_MS);
  };

  unsubscribe.push(
    page.on("visibilitychange", () => {
      if (page.visible()) attention();
    }),
    page.on("focus", attention),
  );
  every();
  armExpiry();
  return { check: () => request("check"), stop };
}
