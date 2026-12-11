/*
  The native check's rules about the app's window that its unit test holds
  (scripts/native-check-window.test.ts), on both systems:

  - whether the window started hidden and was shown before the shell's fallback could show it, from
    what the check saw of it at each look: when the app's own window was first found, how many looks
    found it hidden, and when it was first seen shown;
  - whether the window still holds the app's page after the page was sent to an address (the shell's
    navigation policy): the same document, which the check marks, at the same origin; and what the
    check can say of a hand-off to the system browser, which Windows does not let it observe;
  - the member's window-state.json, which the check's launches share on Windows, set aside on disk
    (renamed beside itself) while the check runs, so that a run that is killed leaves it to be put
    back by the next one, and put back when the check ends or is interrupted.
*/
import { existsSync, renameSync, rmSync, writeFileSync } from "node:fs";

// ---- The window's first appearance ----
/** When the shell shows its window if no page load has (src-tauri/src/window.rs, FALLBACK): its timer starts once setup has built the window. */
export const FALLBACK_SECONDS = 5;
/**
 * How soon after the window was first found its show must come to be the first page load's: the
 * fallback's timer starts after the window is built, so a show sooner than this cannot be the
 * fallback's; the half second covers the looks' own pace (the window may exist a look before it is
 * found).
 */
export const SHOWN_WITHIN = FALLBACK_SECONDS - 0.5;
/**
 * How many looks must find the window hidden before it is shown. A window shown as it is made (as a
 * visible builder makes it) is hidden for less than one look's interval; one that waits for its page
 * waits while its web view starts, much longer than that.
 */
export const HIDDEN_LOOKS = 2;

/** What the check has seen of the window before its first look. */
export const notSeenYet = () => ({ found: null, lastHidden: null, hiddenLooks: 0, shown: null });
/**
 * Adds one look to `seen`: `at` is the process's age when the look began, `window` what it found of
 * the app's own window ("hidden", "shown", or null for none, which says nothing about the window:
 * on Linux the X window exists only once GTK shows it), and `shownAt` the age when a look that found
 * it shown ended. Returns true once the window has been seen shown. (The Win32 tool's watch keeps
 * the same account: scripts/native-check-win32.cs, Watch.)
 */
export function noteLook(seen, { at, window, shownAt = at }) {
  if (window === null) return false;
  if (seen.found === null) seen.found = at;
  if (window === "shown") {
    seen.shown = shownAt;
    return true;
  }
  seen.lastHidden = at;
  seen.hiddenLooks += 1;
  return false;
}

/**
 * Judges the first appearance from what the check saw: `first` has the process's age (in seconds)
 * when the app's own window was first found (`found`), when it was last seen hidden (`lastHidden`),
 * how many looks found it hidden (`hiddenLooks`) and when it was first seen shown (`shown`), with
 * null for what was never seen, and the app's exit code if it exited. A look that finds no window of
 * the app's says nothing about it. `watchedFor` is how long the check watched, in seconds;
 * `hiddenUnseenBecause`, where the platform cannot see a hidden window, says why (the check is then
 * skipped when no look found the window hidden, never passed). Returns { status, detail }.
 */
export function judgeFirstAppearance(first, { watchedFor, hiddenUnseenBecause = null }) {
  const at = (age) => (typeof age === "number" ? `${age.toFixed(2)} s` : "never");
  const exited = typeof first.exitCode === "number" ? `; the app exited with ${first.exitCode}` : "";
  if (typeof first.shown !== "number") {
    return { status: "fail", detail: `not shown within ${watchedFor} s; ${typeof first.found === "number" ? `its window was found hidden at ${at(first.found)}` : "no window of the app's was found"}${exited}` };
  }
  const shownAt = `shown at ${at(first.shown)} of the process's life`;
  const looks = first.hiddenLooks ?? 0;
  if (looks === 0) {
    if (hiddenUnseenBecause) return { status: "skip", detail: `${hiddenUnseenBecause}; its window was first found already ${shownAt}` };
    return { status: "fail", detail: `its window was first found already ${shownAt}: it did not start hidden` };
  }
  const after = first.shown - first.found;
  const seen = `found hidden at ${at(first.found)}, last seen hidden at ${at(first.lastHidden)} (${looks} look${looks === 1 ? "" : "s"}), ${shownAt}: ${after.toFixed(2)} s after it was found`;
  if (looks < HIDDEN_LOOKS) return { status: "fail", detail: `${seen}; hidden for less than one look's interval, as a window shown as it is made is, not until its first page load` };
  if (!(after < SHOWN_WITHIN)) return { status: "fail", detail: `${seen}; not clearly before the fallback, which shows the window ${FALLBACK_SECONDS} s after it is built (due within ${SHOWN_WITHIN} s of its being found)` };
  return { status: "pass", detail: `${seen}, before the fallback could show it (${FALLBACK_SECONDS} s after the window is built)` };
}

// ---- The page the window holds ----
/**
 * Whether the window still holds the page the checks started from: `home` is where the page was,
 * with the mark the check gave its document (window.__nativeCheckDocument), and `at` where it is now,
 * with the mark its document carries (null: none; `at` itself null when the page could not be read).
 * A navigation the shell lets through makes a new document, which carries no mark, whatever its
 * address; one the shell refuses leaves the document as it was. The address is not compared: the
 * app's own router moves it within the document, out of any navigation policy's sight. The release
 * build's start sends "/" to /public once it has opened the copy, which on Windows can come while
 * the checks run (Desktop run 48705294799 took that move for a page that had left).
 */
export function pageStayed(home, at) {
  return typeof home.document === "string" && at?.document === home.document && at.origin === home.origin;
}

/**
 * What a refused navigation's check can say of a hand-off to the system browser: where the check's
 * stand-in opener takes the system browser's place (Linux's xdg-open), how many times it was asked;
 * where it cannot (Windows: the shell's opener is ShellExecuteW, and no stand-in can take the
 * default browser's place), that a hand-off is not observed. A shell that handed such an address to
 * the system browser, instead of refusing it, would then look the same as one that refused it: the
 * page stays, and the browser it started reaches neither the check's server nor the run's proxy. So
 * a Windows result shows the page stayed and nothing was sent, not that the address was refused;
 * src-tauri/src/links.rs's tests hold the refusal, under cargo test on Windows too.
 * @param {boolean} opener whether the stand-in opener is there
 * @param {number} asked how many times it was asked (unused without it)
 * @returns {string}
 */
export function describeHandOff(opener, asked) {
  return opener
    ? `the opener was asked ${asked} time(s)`
    : "a hand-off to the system browser is not observed on Windows (no stand-in opener there), so this shows the page stayed and nothing was sent, not that the shell refused it: src-tauri/src/links.rs's tests hold the refusal, under cargo test";
}

// ---- The member's window state, set aside on disk ----
/** The member's file, renamed beside itself while the check runs. */
export const BACKUP_SUFFIX = ".native-check-backup";
/** Beside the file while the check runs when there was none: the check's own is removed when it is put back. */
export const NONE_SUFFIX = ".native-check-none";

/**
 * Sets the member's `file` aside on disk: renamed beside itself, or, if there is none, a marker that
 * there was none. Whatever ends the check after this, putBack restores it, in the same run or the
 * next. Refuses while something an earlier run set aside is still there: putBack first. Returns
 * whether there was a file.
 */
export function setAside(file) {
  const backup = `${file}${BACKUP_SUFFIX}`;
  const none = `${file}${NONE_SUFFIX}`;
  if (existsSync(backup) || existsSync(none)) throw new Error(`${existsSync(backup) ? backup : none} is still there from an earlier run: put it back first`);
  if (existsSync(file)) {
    renameSync(file, backup);
    return true;
  }
  writeFileSync(none, "");
  return false;
}

/**
 * Puts back what setAside set aside beside `file`: the member's file in place of the check's, or,
 * where there was none, no file. Returns "restored", "removed", or null when nothing was set aside.
 */
export function putBack(file) {
  const backup = `${file}${BACKUP_SUFFIX}`;
  const none = `${file}${NONE_SUFFIX}`;
  if (existsSync(backup)) {
    renameSync(backup, file);
    rmSync(none, { force: true });
    return "restored";
  }
  if (existsSync(none)) {
    rmSync(file, { force: true });
    rmSync(none, { force: true });
    return "removed";
  }
  return null;
}

/**
 * On the first of `signals` (Ctrl+C is SIGINT; Ctrl+Break, SIGBREAK; closing the console window on
 * Windows, SIGHUP), runs `cleanup` once, then exits with 130, as an interrupted command does. A later
 * signal while it runs changes nothing. Returns a function that removes the handlers.
 */
export function onInterrupt(signals, cleanup, { exit = (code) => process.exit(code), log = (text) => console.error(text) } = {}) {
  let started = false;
  const handler = async (signal) => {
    if (started) return;
    started = true;
    log(`check interrupted (${signal})`);
    try {
      await cleanup(signal);
    } catch (error) {
      log(`the cleanup after ${signal} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    exit(130);
  };
  for (const signal of signals) process.on(signal, handler);
  return () => {
    for (const signal of signals) process.off(signal, handler);
  };
}
