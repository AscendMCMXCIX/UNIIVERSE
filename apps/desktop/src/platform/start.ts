/*
  The desktop's start, the same in both flavors (vite.config.ts), over 7o's (8s; PLAN-phase8 K1, K3,
  K7; ADR 0022 decisions 1 and 2):
    1. native's session status, read strictly (start-status.ts). Its copy mode decides where the copy
       is kept: the disk only when it says "disk", else memory (K17), and in Memory the private file
       system is taken away from the window before anything could ask for it (opfs-guard.ts);
    2. in a Disk start with a live record, what the copy on disk is, from its seal alone
       (copy-window.ts, readCopyFinding); in Memory, nothing of the disk is asked;
    3. the web folder's notice marker (web-folder.ts; K7), in a Disk start only: Memory shows no notice;
    4. decideStart (start-decision.ts), whose first matching row wins;
    5. rows 10-14 wait for the check: the refresh, always awaited, within 15 s. Its failures show
       connectionNeeded, with the reason, Try again and Sign out on this PC, and the start tries again
       by itself (session-screens.ts, retryDelay); 426 shows the update screen; any other answer is
       decided again, from the fresh session;
    6. the session and the server's facts are set (session-state.ts, server-facts.ts);
    7. then the stop screen, the refusing database (refusing-db.ts: signed out, or a temporary
       password), or the copy, opened by its lifecycle for the record's account (copy-lifecycle.ts,
       openCopy, which refuses a copy sealed for another account or none, and never deletes it);
    8. once the app is mounted for a live session (the copy's, or the password step's), the session
       is watched while the app is open (session-watch.ts, 8v): checked on the window's focus and
       visibility, every minute and at its end, refreshed after 10 minutes, and checked at once when
       native reports it ended. A session that is no longer live loads the sign-in; one the server
       changed loads the page again.
  Before anything else, the sign-out forms are taken over (sign-out.ts, 8u): a POST to
  /api/auth/logout signs out through native's sign_out (K2), with the signingOut screen until the
  app restarts, and signOutUnfinished if it does not within 15 s. Sign out on this PC on the start's
  own screens is the same sign-out. Then every drag that starts in the page is cancelled, so nothing
  of it can be dropped out of the window as a file (drag-out.ts, RV-G2-C2). Every status the start
  and the watch read also tells the page what it knows of the drive's protection
  (protection-state.ts), for the account menu's line, its panel and the line under the page header
  (protection-line.tsx, 8u).
  The first page is prepared through the router's gate (router/app.tsx, prepareInitial) only after
  that: nothing is mounted before the check's 200. Until something is rendered, index.html's frame
  stays, with its outline and, after 2 s, "Connecting to the server…" (ADR 0022 decision 1). A start
  that opens the copy shows its line once that takes 1.5 s (start-screen.tsx); in Memory the line is
  encryption-gate.md §5.1's. A failure before anything was rendered is left to the caller
  (main.tsx: showStartFailure); one after it is shown in React's root, in the same words (K21).
  What it starts from comes from src/platform/start-inputs.ts: in the release build, native's status
  and sign-out. The test flavor swaps in src/testing/start-inputs.ts (a stand-in status for the demo
  account, the demo image, the address parameters and the test hooks), so the browser tests run this
  same sequence. It reads nothing from the address or from the window itself (start-inputs.test.ts).
*/
import { createElement, Fragment } from "react";
import { createRoot } from "react-dom/client";
import type { Session } from "@/server/auth/permissions";
import { DesktopApp, prepareInitial } from "../router/app";
import { reportCaught } from "../router/boundaries";
import { loadDocument, toSignIn } from "../router/document";
import type { CopyState } from "./copy-files";
import { CopyStop, openCopy } from "./copy-lifecycle";
import { chooseStore, type CopyMode } from "./copy-store";
import { copyText, readCopyFinding, reloadWindow, stopDetails, windowCopyDeps, windowLog } from "./copy-window";
import { setDbHandle } from "./db-client";
import { openDesktopDb } from "./db-create";
import { stopDragsOut } from "./drag-out";
import { NativeError, onSignedOut } from "./native";
import { ProtectionNotices } from "./protection-line";
import { noteProtection, openPanelIfRemoved, setProtection, setProtectionReader } from "./protection-state";
import { refusingDb } from "./refusing-db";
import DesktopRootLayout, { rootMetadata } from "./root-layout";
import { setServerFacts, type ServerFacts } from "./server-facts";
import { RETRY_FLOOR_MS, retryDelay, type ConnectionReason, type SessionScreenKind } from "./session-screens";
import { setDesktopSession } from "./session-state";
import { watchSession, type SessionWatch } from "./session-watch";
import { installSignOutForms, signOutFlow } from "./sign-out";
import { decideStart, type CopyFinding, type StartDecision } from "./start-decision";
import { startInputs } from "./start-inputs";
import { CopyNotices, StartScreen, startScreen, type SessionActions } from "./start-screen";
import { copyRuntime, runtimeNotices } from "./start-screen-model";
import { readProtection, readStatus, type StatusRead } from "./start-status";
import { hideWindowOpfs, onRestoreOrOnline, online, openWebsite } from "./start-window";
import { markNoticeShown, noticeShown, setFolderMode } from "./web-folder";

/** How long the start waits for the check before it shows connectionNeeded (ADR 0022 decision 1). */
export const CHECK_LIMIT_MS = 15_000;

/** The check's outcome: the status it brought, or why it failed. */
type Checked = { read: StatusRead } | { failed: ConnectionReason };

/** A failed status read: row 1, fail closed. */
const UNREAD: StatusRead = { status: { state: "storeError" }, mode: "memory", facts: null, outdated: false, changed: null, expiresAt: null, protection: readProtection(null) };

/** Why a check that threw failed, by native's error kind (native.ts); null when it is no connection failure at all. */
function reasonOf(error: unknown): ConnectionReason | null {
  if (!(error instanceof NativeError)) return "noAnswer";
  switch (error.kind) {
    case "unreachable":
      return "noConnection";
    case "badResponse":
    case "tooLarge":
      return "notServer";
    case "credentialStore":
      return null;
    default:
      return "noAnswer";
  }
}

export async function start(): Promise<void> {
  // First (8u): a sign-out form's POST signs out through native, and nothing else of the page sees it first.
  installSignOutForms(document, () => void signOutHere());
  // And nothing of the page is dragged out of the window, to be dropped as a file (drag-out.ts; RV-G2-C2).
  stopDragsOut(document);
  const begun = performance.now();
  /** Milliseconds from the start: the copy open (with any image it fetched), the app's handle, the first page prepared. */
  const marks: Record<string, number> = {};
  // What a boundary catches is logged once, by reportCaught; React's defaults stay for the rest.
  // Created now, rendered only when there is something to show.
  const root = createRoot(document.getElementById("app")!, { onCaughtError: reportCaught });
  const inputs = startInputs.copy();
  const log = windowLog();
  const notices = runtimeNotices();
  const runtime = copyRuntime(log, notices);
  const actions = {
    tryAgain: reloadWindow,
    repair: (copyId: string) => {
      log.requestRepair(copyId);
      reloadWindow();
    },
    copy: copyText,
  };

  /** The connectionNeeded retries while they run: stopped by a success, a sign-out or another screen. */
  let retries: { stop(): void; now(): void } | null = null;
  const stopRetries = () => {
    retries?.stop();
    retries = null;
  };

  /** The session the app was mounted for, while it is watched (watch, below). */
  let watching: SessionWatch | null = null;

  /**
   * Sign out on this PC, from a sign-out form or a start screen (sign-out.ts): the retries and the
   * watch stop, then signingOut, then native's sign_out, with nothing sent before it; native restarts
   * the app (K2). signOutUnfinished, whose button signs out again, if it fails or no restart comes.
   */
  const signOutHere = signOutFlow({
    before: () => {
      stopRetries();
      watching?.stop();
    },
    show: (screen, retry) => drawSession(screen, { signOut: retry }),
    signOut: () => startInputs.signOut(),
    toSignIn: () => loadDocument("/login"),
  });

  const sessionActions = (overrides: Partial<SessionActions> = {}): SessionActions => ({
    tryAgain: reloadWindow,
    signOut: () => void signOutHere(),
    continue: () => {},
    openWebsite,
    ...overrides,
  });

  function drawSession(screen: SessionScreenKind, overrides: Partial<SessionActions> = {}, reason?: ConnectionReason): void {
    root.render(createElement(StartScreen, { view: { kind: "session", screen, ...(reason ? { reason } : {}) }, actions: { tryAgain: actions.tryAgain, copy: actions.copy, session: sessionActions(overrides) } }));
  }

  /** The status, read strictly; a read that fails is row 1's stop. */
  const readNative = async (refresh: boolean): Promise<StatusRead> => {
    try {
      return readStatus(await startInputs.sessionStatus({ refresh }), { checking: refresh });
    } catch (error) {
      console.error("[desktop] the session status could not be read:", error instanceof NativeError ? error.kind : "error");
      return UNREAD;
    }
  };

  /** The check: the refresh, awaited, within CHECK_LIMIT_MS. */
  const check = async (): Promise<Checked> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<Checked>((resolve) => {
      timer = setTimeout(() => resolve({ failed: "noAnswer" }), CHECK_LIMIT_MS);
    });
    const asked = (async (): Promise<Checked> => {
      try {
        const raw = await startInputs.sessionStatus({ refresh: true });
        return { read: readStatus(raw, { checking: true }) };
      } catch (error) {
        const reason = reasonOf(error);
        console.error("[desktop] the session check failed:", error instanceof NativeError ? error.kind : "error");
        return reason === null ? { read: UNREAD } : { failed: reason };
      }
    })();
    try {
      return await Promise.race([asked, limit]);
    } finally {
      clearTimeout(timer);
    }
  };

  // 1. The status, and where the copy is kept; what it says of the drive's protection, which the panel reads again as it opens.
  const first = await readNative(false);
  setProtection(first.protection);
  setProtectionReader(() => startInputs.sessionStatus({ refresh: false }));
  const mode: CopyMode = first.mode;
  setFolderMode(mode);
  if (mode === "memory") hideWindowOpfs();

  // 2. The copy on disk, from its seal alone: a Disk start with a live record only.
  const copy: CopyFinding = mode === "disk" && first.status.state === "live" ? await readCopyFinding(inputs.release) : { state: "none" };
  // 3. The notice's marker: Disk only.
  const shown = mode === "disk" ? noticeShown() : true;

  /**
   * The session the app was mounted for, watched while it is open (session-watch.ts): its own status
   * through the start's inputs, and native's report that it ended (an action call's 401 for its token).
   */
  const watch = (read: StatusRead) => {
    const { status } = read;
    if (status.state !== "live" || status.snapshot === null || status.snapshot === "unreadable") return;
    // Each status it reads also tells the page of a change to the drive's protection (8u).
    const watched = watchSession(
      { userId: status.userId, expiresAt: read.expiresAt, snapshot: status.snapshot },
      {
        status: async (options) => {
          const raw = await startInputs.sessionStatus(options);
          noteProtection(raw);
          return raw;
        },
        toSignIn: () => void toSignIn(),
        reload: reloadWindow,
      },
    );
    watching = watched;
    onSignedOut(watched.check);
  };

  /** Signed out, or a temporary password: the refusing database, and the first page through the gate. */
  const withoutCopy = async (session: Session | null, facts: ServerFacts | null, at?: string) => {
    setDesktopSession(session);
    if (facts) setServerFacts(facts);
    setDbHandle(refusingDb());
    const initial = await prepareInitial(at === undefined ? {} : { at });
    root.render(createElement(DesktopApp, { RootLayout: DesktopRootLayout, initial, rootMetadata }));
  };

  /** Row 14: the copy, opened for the account, then the app with the copy's notices. */
  const withCopy = async (account: string, session: Session, read: StatusRead) => {
    let found: CopyState | null = null;
    const store = chooseStore(mode, inputs.store);
    // Its 1.5 s and 15 s count from the start's beginning: the status and its check came first.
    const screen = startScreen(root, actions, { memory: store === "memory", elapsedMs: performance.now() - begun });
    const deps = windowCopyDeps(inputs, store, log, {
      onStage: screen.stage,
      onRuntime: runtime.receive,
      found: (state) => {
        found = state;
        screen.found(state);
      },
      account,
    });
    const opened = await (async () => {
      try {
        const opened = await openCopy(deps);
        marks.fetched = performance.now() - begun;
        runtime.opened(opened.store === "opfs" ? opened.seal.copyId : null);
        startInputs.opened?.(opened.client);
        const handle = openDesktopDb(opened.client, { description: "Local database" });
        setDbHandle(handle);
        const { db } = await handle;
        marks.opened = performance.now() - begun;

        setDesktopSession(startInputs.session ? await startInputs.session(db) : session);
        if (read.facts) setServerFacts(read.facts);

        const initial = await prepareInitial();
        marks.prepared = performance.now() - begun;
        return { opened, initial };
      } catch (error) {
        if (error instanceof CopyStop && error.reason === "foreign") {
          console.error("[desktop] the local copy is sealed for another account: nothing was opened or deleted");
          screen.session("foreignCopy", sessionActions());
          return null;
        }
        if (error instanceof CopyStop) {
          console.error("[desktop] the local copy stopped the start:", error);
          screen.stop(error, () => stopDetails(error, { log, found }));
          return null;
        }
        if (!screen.failed(error)) throw error;
        console.error("[desktop] start failed:", error);
        return null;
      }
    })();
    if (!opened) return;

    screen.done();
    const { opened: copy, initial } = opened;
    root.render(
      createElement(
        Fragment,
        null,
        createElement(DesktopApp, { RootLayout: DesktopRootLayout, initial, rootMetadata }),
        createElement(CopyNotices, { ...(copy.store === "opfs" && copy.repaired ? { replaced: copy.repaired } : {}), notices, restart: reloadWindow }),
        // The line under the page header after a change mid-session, and the protection's panel (8u).
        createElement(ProtectionNotices),
      ),
    );
    // After a Memory start that removed the copy for off or decrypting, the panel opens by itself, once (encryption-gate.md §5.3).
    openPanelIfRemoved();
    startInputs.started?.({
      marks,
      copy: {
        store: copy.store,
        created: copy.report.mode === "create" || copy.report.mode === "memory",
        applied: copy.report.applied,
        checkMs: copy.report.checkMs,
        ...(copy.store === "opfs" ? { copyId: copy.seal.copyId, ...(copy.repaired ? { repaired: copy.repaired } : {}), ...(copy.rebuildMs ? { rebuildMs: copy.rebuildMs } : {}) } : {}),
      },
    });
    watch(read);
  };

  /** What a decision shows or opens. `read` is the status it was made from. */
  const carryOut = async (decision: StartDecision, read: StatusRead): Promise<void> => {
    switch (decision.kind) {
      case "stop":
        switch (decision.stop) {
          case "accountEnded":
            // K3: data from an earlier session was removed; Continue goes to the sign-in.
            drawSession("accountEnded", { continue: () => void withoutCopy(null, null, "/login") });
            return;
          case "foreignCopy":
            drawSession("foreignCopy");
            return;
          default:
            drawSession(decision.stop);
            return;
        }
      case "signingOut":
        drawSession("signingOut");
        return;
      case "signedOut":
        return withoutCopy(null, null);
      case "awaitCheck":
        return awaitCheck();
      case "passwordOnly":
        await withoutCopy(sessionOf(read), read.facts);
        watch(read);
        return;
      case "setupOnWebsite":
        // The first setup is the website's (/welcome); Continue starts again, as a new document, once it is done.
        drawSession("setupOnWebsite", { openWebsite: () => openWebsite("/welcome"), continue: () => void loadDocument("/") });
        return;
      case "notice":
        drawSession("encryptionNotice", {
          continue: () => {
            markNoticeShown();
            void withCopy(liveAccount(read), sessionOf(read)!, read);
          },
        });
        return;
      case "open":
        return withCopy(decision.account, sessionOf(read)!, read);
    }
  };

  /** Rows 10-14: the check, then the decision again from its answer; connectionNeeded until it answers. */
  const awaitCheck = async (): Promise<void> => {
    const answered = await check();
    if ("read" in answered) return afterCheck(answered.read);
    connectionNeeded(answered.failed);
  };

  const afterCheck = async (read: StatusRead): Promise<void> => {
    setProtection(read.protection);
    // 426: the update screen, whatever else the status says.
    if (read.outdated) {
      drawSession("updateNeeded");
      return;
    }
    // A live record the check did not update: the check failed, and native did not say how.
    if (read.status.state === "live" && !read.status.checked) {
      connectionNeeded(online() ? "noAnswer" : "noConnection");
      return;
    }
    return carryOut(decideStart({ status: read.status, copy, noticeShown: shown }), read);
  };

  /** connectionNeeded: the reason, Try again and Sign out on this PC, and the attempts by themselves (ADR 0022 decision 1). */
  const connectionNeeded = (reason: ConnectionReason) => {
    if (retries) return void drawSession("connectionNeeded", { tryAgain: retries.now }, reason);
    const firstFailure = performance.now();
    let lastAttempt = firstFailure;
    let failures = 1;
    let running = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe = () => {};
    const schedule = (delay: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => void attempt(), delay);
    };
    const attempt = async () => {
      if (running || !retries) return;
      running = true;
      clearTimeout(timer);
      lastAttempt = performance.now();
      const answered = await check();
      running = false;
      if (!retries) return;
      if ("read" in answered && !(answered.read.status.state === "live" && !answered.read.status.checked && !answered.read.outdated)) {
        stopRetries();
        await afterCheck(answered.read);
        return;
      }
      failures += 1;
      const next: ConnectionReason = "failed" in answered ? answered.failed : online() ? "noAnswer" : "noConnection";
      drawSession("connectionNeeded", { tryAgain: control.now }, next);
      schedule(retryDelay(failures, performance.now() - firstFailure));
    };
    const control = {
      stop: () => {
        clearTimeout(timer);
        unsubscribe();
      },
      // Try again, restore, online: at once, at most once every 10 s.
      now: () => {
        if (running || !retries) return;
        const since = performance.now() - lastAttempt;
        if (since >= RETRY_FLOOR_MS) void attempt();
        else schedule(RETRY_FLOOR_MS - since);
      },
    };
    retries = control;
    unsubscribe = onRestoreOrOnline(control.now);
    drawSession("connectionNeeded", { tryAgain: control.now }, reason);
    schedule(retryDelay(failures, 0));
  };

  try {
    await carryOut(decideStart({ status: first.status, copy, noticeShown: shown }), first);
  } catch (error) {
    stopRetries();
    throw error;
  }
}

/** The record's account, for a decision made from a live status. */
function liveAccount(read: StatusRead): string {
  if (read.status.state !== "live") throw new Error("the start opens the copy only for a live record");
  return read.status.userId;
}

/** The session a live status brought; null for any other. */
function sessionOf(read: StatusRead): Session | null {
  return read.status.state === "live" && read.status.snapshot !== "unreadable" ? read.status.snapshot : null;
}

/** What the window shows when the start fails before anything was rendered: the reason, in place of the page. */
export function showStartFailure(error: unknown): void {
  console.error("[desktop] start failed:", error);
  document.body.textContent = `UNIIVERSE could not start: ${error instanceof Error ? error.message : String(error)}`;
}
