/*
  The desktop's start, the same in both flavors (vite.config.ts):
    1. the store the local copy is kept in is chosen, once (copy-store.ts);
    2. the copy is opened, checked and brought up to this version, or made, or rebuilt, by its
       lifecycle (copy-lifecycle.ts, openCopy) on the window's dependencies (copy-window.ts), while
       the start screen says what it is doing once that takes 1.5 s (start-screen.tsx). A start that
       stops shows its stop screen, and goes no further;
    3. the copy is made the app's, who is signed in and what the server has said are set, and the
       first page is prepared;
    4. the app renders, with the copy's notices beside it: the toast after a rebuild, and what the
       copy's worker meets while the app runs (the recovery log marked first for damage).
  Nothing is rendered before there is something to show (K6): index.html's first frame stays until
  the line, a stop screen or the app. A failure before anything was rendered is left to the caller
  (main.tsx: showStartFailure); one after it is shown in React's root, in the same words (K21).
  What it starts from comes from src/platform/start-inputs.ts: in the release build, the copy on
  disk with nobody signed in. The test flavor swaps in src/testing/start-inputs.ts (the demo image,
  the address parameters and the test hooks), so the browser tests run this same sequence.
  It reads nothing from the address or from the window itself (start-inputs.test.ts).
*/
import { createElement, Fragment } from "react";
import { createRoot } from "react-dom/client";
import { DesktopApp, prepareInitial } from "../router/app";
import { reportCaught } from "../router/boundaries";
import type { CopyState } from "./copy-files";
import { CopyStop, openCopy } from "./copy-lifecycle";
import { chooseStore } from "./copy-store";
import { copyText, reloadWindow, stopDetails, windowCopyDeps, windowLog } from "./copy-window";
import { setDbHandle } from "./db-client";
import { openDesktopDb } from "./db-create";
import DesktopRootLayout, { rootMetadata } from "./root-layout";
import { setServerFacts } from "./server-facts";
import { setDesktopSession } from "./session-state";
import { startInputs } from "./start-inputs";
import { CopyNotices, startScreen } from "./start-screen";
import { copyRuntime, runtimeNotices } from "./start-screen-model";

export async function start(): Promise<void> {
  const begun = performance.now();
  /** Milliseconds from the start: the copy open (with any image it fetched), the app's handle, the first page prepared. */
  const marks: Record<string, number> = {};
  // What a boundary catches is logged once, by reportCaught; React's defaults stay for the rest.
  // Created now, rendered only when there is something to show.
  const root = createRoot(document.getElementById("app")!, { onCaughtError: reportCaught });
  const inputs = startInputs.copy();
  const store = chooseStore(inputs.store);
  const log = windowLog();
  const notices = runtimeNotices();
  const runtime = copyRuntime(log, notices);
  let found: CopyState | null = null;
  const screen = startScreen(root, {
    tryAgain: reloadWindow,
    repair: (copyId) => {
      log.requestRepair(copyId);
      reloadWindow();
    },
    copy: copyText,
  });
  const deps = windowCopyDeps(inputs, store, log, {
    onStage: screen.stage,
    onRuntime: runtime.receive,
    found: (state) => {
      found = state;
      screen.found(state);
    },
  });

  const opened = await (async () => {
    try {
      const copy = await openCopy(deps);
      marks.fetched = performance.now() - begun;
      runtime.opened(copy.store === "opfs" ? copy.seal.copyId : null);
      startInputs.opened?.(copy.client);
      const handle = openDesktopDb(copy.client, { description: "Local database" });
      setDbHandle(handle);
      const { db } = await handle;
      marks.opened = performance.now() - begun;

      setDesktopSession(await startInputs.session(db));
      const facts = startInputs.serverFacts();
      if (facts) setServerFacts(facts);

      const initial = await prepareInitial();
      marks.prepared = performance.now() - begun;
      return { copy, initial };
    } catch (error) {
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
  const { copy, initial } = opened;
  root.render(
    createElement(
      Fragment,
      null,
      createElement(DesktopApp, { RootLayout: DesktopRootLayout, initial, rootMetadata }),
      createElement(CopyNotices, { ...(copy.store === "opfs" && copy.repaired ? { replaced: copy.repaired } : {}), notices, restart: reloadWindow }),
    ),
  );
  startInputs.started?.({
    marks,
    copy: {
      store: copy.store,
      created: copy.report.mode === "create",
      applied: copy.report.applied,
      checkMs: copy.report.checkMs,
      ...(copy.store === "opfs" ? { copyId: copy.seal.copyId, ...(copy.repaired ? { repaired: copy.repaired } : {}), ...(copy.rebuildMs ? { rebuildMs: copy.rebuildMs } : {}) } : {}),
    },
  });
}

/** What the window shows when the start fails before anything was rendered: the reason, in place of the page. */
export function showStartFailure(error: unknown): void {
  console.error("[desktop] start failed:", error);
  document.body.textContent = `UNIIVERSE could not start: ${error instanceof Error ? error.message : String(error)}`;
}
