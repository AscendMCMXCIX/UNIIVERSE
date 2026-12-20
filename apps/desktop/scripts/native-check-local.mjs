// @ts-check
/*
  The native check's local mode (PLAN-phase8 8c, applying K9 and K16; desktop-session.md §3.19):
  the checks that run against the website's production build on this machine (scripts/local-server.mjs,
  with its recording proxy on 127.0.0.1:3000, the WebDriver build's own server), one function each,
  and what they share: the options, the checks of each step, the reset between checks, the credential
  names, and the disk pass's state and status. native-check.mjs runs them with --server local; its
  unit test is scripts/native-check-local.test.ts.

  --server synthetic|local: synthetic, the default, is phase 7's mode, against the check's own
  synthetic server. local starts local-server.mjs with record, seeds its four synthetic members, and
  runs the checks of --step A or B (the Desktop workflow's dispatch-only steps "Local mode A" and
  "Local mode B"). Before 8c --server took the synthetic server's origin; that is --origin now.

  The reset between checks (8c): every process of the app has exited (matched on the app's program
  and its data folder in their command lines, counted only); the app's data folder is removed
  (%LOCALAPPDATA%\<identifier> on Windows; in the disk pass, K18, the mounted folder is emptied
  instead, and its mount point never removed); every credential naming the build's identifier is
  deleted; auth_failures is cleared, except inside LM20. The folder and the credentials are read once
  the app has ended, so what it writes as it ends is cleared too. Outside CI the first reset refuses
  to run if the app's data folder, or a credential naming the identifier, was there before the check
  or appears as the reset ends the app (the check has started nothing yet): it would be a member's.
  What it says is counts and booleans.

  The disk pass (K18, Windows, CI only): scripts/disk-pass.ps1 mounts a BitLocker volume of its own at
  %LOCALAPPDATA%\app.uniiverse.desktop and gives it a drive letter, whose \tmp is the launches' TEMP
  and TMP; its state file names the letter, the mounted folder and that TEMP (diskPassState). The
  status of the app's places is the protection reader's (src-tauri/src/protection.rs), read through
  gate_probe --app (gateReading) until the app's own session_status says it (8ab).
*/
import { randomBytes, randomUUID } from "node:crypto";
import { readdirSync, rmSync } from "node:fs";
import { join, posix, win32 } from "node:path";
import { describeTokenScan, tokenFormsInText } from "./native-check-scan.mjs";

/** --server's modes: the check's own synthetic server (phase 7's), or the local production build. */
export const SERVER_MODES = Object.freeze(/** @type {const} */ (["synthetic", "local"]));

/**
 * The server mode --server gives: synthetic unless --server local. An origin, which --server took
 * before 8c, is refused with the option that took its place, and never repeated.
 * @param {readonly string[]} argv
 * @returns {"synthetic" | "local"}
 */
export function serverMode(argv) {
  const at = argv.indexOf("--server");
  if (at < 0) return "synthetic";
  const value = argv[at + 1];
  if (value === "synthetic" || value === "local") return value;
  if (typeof value === "string" && /^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    throw new Error("--server is synthetic or local: the synthetic server's origin, which --server took before 8c, is given with --origin");
  }
  throw new Error(`--server is synthetic or local, not ${value === undefined ? "nothing" : JSON.stringify(value)}`);
}

/** Local mode's steps: the Desktop workflow's "Local mode A" and "Local mode B". */
export const LOCAL_STEPS = Object.freeze(/** @type {const} */ (["A", "B"]));

/**
 * The step --step gives: A unless --step B, in local mode only; null in synthetic mode.
 * @param {readonly string[]} argv
 * @param {"synthetic" | "local"} server
 * @returns {"A" | "B" | null}
 */
export function localStep(argv, server) {
  const at = argv.indexOf("--step");
  if (server !== "local") {
    if (at >= 0) throw new Error("--step is local mode's: give it with --server local");
    return null;
  }
  if (at < 0) return "A";
  const value = argv[at + 1];
  if (value === "A" || value === "B") return value;
  throw new Error(`--step is A or B, not ${value === undefined ? "nothing" : JSON.stringify(value)}`);
}

/**
 * Local mode's checks, by a short id: the name the tally prints, and the step that runs it. LM1 to
 * LM28 land with their sub-steps (PLAN-phase8 8w's table); the disk pass's two status checks are
 * 8c's (K18).
 */
export const LOCAL_CHECKS = Object.freeze({
  lm0: Object.freeze({
    name: "LM0: the app starts against the local server (the website's production build, through the recording proxy), /login renders, the reset clears the app's processes, its data folder, its credentials and the throttle's rows, and the recording holds the app's request as it went",
    step: "A",
  }),
  diskOn: Object.freeze({
    name: 'the disk pass (K18): with the app\'s folder the mounted BitLocker volume and its launches\' TEMP on that drive, the protection reader\'s status of the app\'s places reads copy "disk"',
    step: "A",
  }),
  diskOff: Object.freeze({
    name: 'the disk pass (K18): once the mounted folder\'s access path is removed, the app\'s folder a plain folder on C:, the status reads copy "memory" with reason "off"; with the access path back on an empty folder of the same name, "disk" again',
    step: "B",
  }),
  lm13: Object.freeze({
    name: "LM13 (F3, R9, R10, N7, L11): a sign-out through the account menu's Sign out (8u): a new process within 15 s, on /login; no owner and a new folder id; the old folder gone within 60 s; the main credential absent; once the server is told (POST /api/desktop/session/end with a bearer) the pending entry absent and the row gone; the picture folders and trash empty",
    step: "B",
  }),
  lm14: Object.freeze({
    name: "LM14 (R11): a sign-out with the server stopped: the main entry gone, the pending entry present, the restarted app signed out; once the server and the app restart, POST /api/desktop/session/end with a bearer, both entries gone, the row gone",
    step: "B",
  }),
  lm15: Object.freeze({
    name: "LM15 (F4; RV-F2-1): ten sign-outs interrupted by WM_CLOSE or TerminateProcess after 0-400 ms, where each stopped counted before the relaunch (not begun, after the state, after the record, done); then a sign-out cut by the WebDriver build's own switch after each of its steps (the state, the record, the pictures), the process exiting with the switch's code where its step says; after each relaunch either signed in, in the same folder, with the credential, or signed out, with no owner, no credential and the old folder gone within 60 s, never a mix, and the one its point gives (the cuts: rows 7, 6 and 6, then the server told, the pending entry and the row gone, the picture folders and the trash empty)",
    step: "B",
  }),
  lm16: Object.freeze({
    name: "LM16 (F5, N11): a member switch: A's markers in A's folder (the control); A's row deleted by SQL ends the session at the next call; B's sign-in through the form restarts the app; B live in a new folder; A's folder gone; the notice again for B; A's markers found nowhere",
    step: "B",
  }),
  lm17: Object.freeze({
    name: "LM17 (F6, N10, L11; D4 #2 and #5): the control finds the markers in the member's folder, whose Web Data holds no autofill row with the username and Login Data no logins row; after a sign-out and the exit of every app process, no marker in the app's folders or TEMP, the picture folders and trash empty, and no such row left",
    step: "B",
  }),
  lm21: Object.freeze({
    name: "LM21 (K3): an account deactivated by the administrator through the action call: at the relaunch the refresh gets 401, a new process within 15 s shows accountEnded, then /login after Continue; no owner, a new folder id, the old folder gone within 60 s; the main credential and the pending entry absent; the marker found nowhere",
    step: "B",
  }),
  lm21b: Object.freeze({
    name: "LM21b (K3): signed out everywhere by the administrator, the relaunch's refresh gets 401 and the session ends with the credential kept; after a deactivation the next launch's end check (GET /api/desktop/session with a bearer) gets 401, and the account's data goes as in LM21",
    step: "B",
  }),
  lm21c: Object.freeze({
    name: "LM21c (K3): deactivated and reactivated before the launch, the end check gets 401 (signed-out) and nothing is deleted: no restart, the same folder and owner, no accountEnded, the credential present, the marker still in that folder",
    step: "B",
  }),
  lm22: Object.freeze({
    name: "LM22 (8z, 8v): the certification account signs in through the form: the session live in a claimed folder, its one row a desktop row; a save on Settings shows the read-only message and leaves the account's row unchanged; the harness closes the window; at the relaunch the refresh gets 401, a new process within 15 s shows accountEnded; no owner, a new folder id, the old folder gone within 60 s; the main credential and the pending entry absent",
    step: "B",
  }),
  // 8ab's: the disk pass's protection rows, in the order they run (encryption-gate.md §7.4), after
  // the identity rows above (native-check.mjs's runProtectionRows, each from a reset of its own).
  lm28: Object.freeze({
    name: 'LM28: the gate\'s paths in the disk pass, each case Memory at its launch: the image cache a junction to C:\\gate-j (reason "off", drive C); TEMP and TMP on C:\\gate-t (reason "off", drive C); the second VHDX, unencrypted and with no drive letter, mounted at the launches\' TEMP (reason "off", as the GUID form reads; no drive)',
    step: "B",
  }),
  lm23: Object.freeze({
    name: 'LM23: a Memory session (the access path removed; WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS set): copy "memory" for "off" on drive C, InPrivate held; markers in local storage, session storage, IndexedDB, Cache Storage and the member\'s name, the page\'s OPFS write refused, a picture shown, Ctrl+S, Ctrl+P, Ctrl+Shift+S and the context menu over a misspelled word; during the session and after exit no marker on disk (Windows\' spelling dictionaries among the places), no picture file, no snapshot, no log, no dialog, no new file, no Save As or Print item and no menu item the shell does not keep (a spelling suggestion or Add to dictionary among them)',
    step: "B",
  }),
  lm27: Object.freeze({
    name: 'LM27: Memory to Disk: the plain folder removed and the access path added back; the next launch reads copy "disk", the encryption notice shows before the first copy, and its Continue makes the copy in the web folder on the VHDX',
    step: "B",
  }),
  lm25: Object.freeze({
    name: 'LM25: Disk to Memory at a start: a Disk session\'s copy holds a marker; Suspend-BitLocker; the next launch reads copy "memory" for "suspended" with removed, the old folder gone within 60 s, no snapshot, no kept picture, and the marker on none of the VHDX\'s files; the account menu\'s Memory line for "suspended", and the panel it opens, not before, for "suspended" with removed and suspended\'s removed text',
    step: "B",
  }),
  lm26: Object.freeze({
    name: 'LM26: a change mid-session: in a Disk session whose reading is stale, Suspend-BitLocker, then a picture not yet kept: changed within 10 s for "suspended", no new picture file then or later, no snapshot, and a renderer crash\'s dump gone from the web folder within 2 minutes; after Resume-BitLocker and a relaunch, copy "disk" with the folder kept; the line under the page header and the account menu\'s for "suspended", with its text, the header\'s within 75 s of changed (8v\'s check every 60 s)',
    step: "B",
  }),
  lm24: Object.freeze({
    name: "LM24: crash reports: on the disk pass's volume a renderer crash's report stays inside the web folder; in Memory one appears and is gone within 2 minutes, none after exit and no marker; the shell's own crash recorded as booleans, never failing the row",
    step: "B",
  }),
  // Step A's rows after the disk pass's first check, in 8w's table's order, each from a reset of its
  // own: 8w's sign-in rows (LM1-LM5, LM9, LM12) among 8v's (the session while the app is open: LM6-
  // LM8, LM10, LM11, LM18), then 8o's LM19. LM1 and LM2 stay signed out (8v's harness); LM3, LM4, LM5,
  // LM9 and LM12 sign in through the form and follow the app as 8p's rows do (attached sessions, K8:
  // Windows only). The status's copy (8o) says where the start keeps the copy: in the disk pass (K18)
  // every start is a Disk start, which goes through the encryption notice once in each fresh web
  // folder, as a member does, and keeps the copy on disk, where the rows' parts about it (kept hidden,
  // not made, made, untouched, the same copyId) are read. A Memory start (outside the disk pass, the
  // app's folder on no volume BitLocker protects, or on Linux) shows no notice and keeps its copy in
  // memory only.
  lm1: Object.freeze({
    name: 'LM1 (L1, N1): signed out, the app\'s start and "/" each show /login, its frame naming the installation; no session and no credential; in a Disk start no copy on disk',
    step: "A",
  }),
  lm2: Object.freeze({
    name: "LM2 (R5, L2): a wrong password through the form: one POST /api/desktop/session as the desktop's (its User-Agent, no Authorization or Cookie), answered 401; the form shows the server's sentence; nothing stored (the credential count unchanged)",
    step: "A",
  }),
  lm3: Object.freeze({
    name: "LM3 (R1, L3, N2, N12, F2): the normal account signs in through the form: one POST /api/desktop/session, with the User-Agent and no Authorization or Cookie; the page's 200 and the session's status hold no token; in a Disk start the encryption notice first, with no copy before its Continue, then the copy sealed for the account; the session live, the folder claimed in place (its tag the member's, as a boolean); one row, its client desktop and its agent UNIIVERSE-Desktop/",
    step: "A",
  }),
  lm4: Object.freeze({
    name: "LM4 (R2, SC12): no desktop token's shape, in any of the four encodings, in the app's folder (the WebView2 folder in use within it), %APPDATA%\\<identifier> or %TEMP%'s files newer than the run, nor in web storage, IndexedDB's names, the cookies, the address, the DOM or the server's output",
    step: "A",
  }),
  lm5: Object.freeze({
    name: "LM5 (R3, L13): the recording of a session (its sign-in, a picture, an action call): no Authorization or Cookie at sign-in; Authorization only under /api/desktop/, and on each of its routes but the sign-in; no Origin, Sec-Fetch-* or Cookie on any request, the picture's included; no token's shape in a target; no Set-Cookie; the desktop's User-Agent on every request",
    step: "A",
  }),
  lm6: Object.freeze({
    name: "LM6: a display name changed by SQL shows after a focus refresh and the reload it brings; the page's server_request refuses GET and POST /api/desktop/session and /session/end, with a query or a trailing slash, and sends nothing",
    step: "A",
  }),
  lm7: Object.freeze({
    name: "LM7: a second desktop session (Node's fetch, no Origin) changes the password through the action call; the app's next call, the focus refresh, gets 401: the session ends, the page's next call goes out with no token (none is sent), and /login shows with no member marker; in a Disk start the copy is kept, hidden: the same copy, sealed for the member",
    step: "A",
  }),
  lm8: Object.freeze({
    name: "LM8: the session's created_at moved back 24 hours by SQL: the next refresh gets 401; the session ends, the page's next call goes out with no token (none is sent), and /login shows with no member marker; in a Disk start the copy is kept, hidden: the same copy, sealed for the member",
    step: "A",
  }),
  lm9: Object.freeze({
    name: "LM9 (L6, F2): the same member after a relaunch, then after a session that ended without a sign-out (its row deleted by SQL, the next call 401): signed in again, live in the same folder, claimed for it, with no notice again; in a Disk start the same copyId each time",
    step: "A",
  }),
  lm10: Object.freeze({
    name: "LM10: a temporary password: /welcome and its form alone, with no copy on disk in a Disk start; the permanent password set through the form refreshes the session, then the start runs again and opens the app, a Disk start making the copy, sealed for the member; the member's other session ends and this one stays",
    step: "A",
  }),
  lm11: Object.freeze({
    name: "LM11: unfinished setup: the setupOnWebsite screen, with Open the website, Continue and Sign out on this PC, and the app not opened, with no copy on disk in a Disk start",
    step: "A",
  }),
  lm12: Object.freeze({
    name: "LM12 (L9, without its deletion half; K3's interim): an inactive member's sign-in gets the server's sentence and stores nothing; a member with a hidden copy, deactivated by SQL (no note): the relaunch's refresh ends the session, its sign-in gets the server's sentence and stores nothing, and one end check follows the refusal, answered 401 (signed-out, so nothing deleted): the same folder and owner, the credential kept; in a Disk start the hidden copy and the markers stay",
    step: "A",
  }),
  lm18: Object.freeze({
    name: "LM18: with the server stopped, a live session's start shows connectionNeeded, with no member marker in the DOM and, in a Disk start, the copy untouched; with the server back, Try again (or the automatic attempt) opens the page with no new sign-in, on the same copy; stopped again, the sign-out answers restarting and a new process comes within 15 s, the old one gone (K2); the next process is signed out, the server still stopped, and its sign-in form shows the connection message",
    step: "A",
  }),
  lm19: Object.freeze({
    name: "LM19 (F1): a launch with WEBVIEW2_USER_DATA_FOLDER runs its web view elsewhere, so sign_in answers dataFolder and no sign-in reaches the server; an attached launch runs on the folder web-folder.json names (its EBWebView there), and the same sign-in goes to the server, one request",
    step: "A",
  }),
  // 8w's: the throttle, last of all (after every other row's sign-ins), from a reset that cleared auth_failures.
  lm20: Object.freeze({
    name: "LM20 (R6, L10): last, from a reset that cleared auth_failures: 8 wrong sign-ins through the form each get 401 and the server's sentence; the 9th gets 429 with Retry-After, and the throttle's sentence with its wait in minutes; nothing stored; a reset inside LM20 keeps the throttle's rows",
    step: "B",
  }),
});

/**
 * The names of a step's checks, in the order they run.
 * @param {"A" | "B"} step
 * @returns {string[]}
 */
export function localChecksOf(step) {
  return Object.values(LOCAL_CHECKS)
    .filter((check) => check.step === step)
    .map((check) => check.name);
}

// ---- Credential names ----------------------------------------------------------------------------
/** What may come before the identifier in a target: phase 7's `desktop-session@<host>.<identifier>`, phase 8's `desktop-session:<identifier>@…`, the Linux keyring's `keyring:<user>@<identifier>`. */
const BEFORE_IDENTIFIER = new Set([":", "@", "."]);
/** What may come after the host: a port, the identifier or `UNIIVERSE` after a dot, the service after an @, or nothing. */
const AFTER_HOST = new Set([":", ".", "@"]);

/**
 * Whether a credential's target (or a Linux keyring entry's description) names the build's
 * identifier as a whole name: after the start, ':', '@' or '.', and before the end or '@'. So the
 * release build's never names the test shell's (`app.uniiverse.desktop.test`), nor the reverse.
 * @param {unknown} target
 * @param {string} identifier
 */
export function namesIdentifier(target, identifier) {
  if (typeof target !== "string" || !identifier) return false;
  for (let at = target.indexOf(identifier); at >= 0; at = target.indexOf(identifier, at + 1)) {
    const before = at === 0 ? "" : target[at - 1];
    const after = target[at + identifier.length] ?? "";
    if ((before === "" || BEFORE_IDENTIFIER.has(before)) && (after === "" || after === "@")) return true;
  }
  return false;
}

/**
 * Whether a target names the server's host (with or without its port) after an '@'.
 * @param {unknown} target
 * @param {string} host
 */
export function namesHost(target, host) {
  if (typeof target !== "string" || !host) return false;
  const needle = `@${host}`;
  for (let at = target.indexOf(needle); at >= 0; at = target.indexOf(needle, at + 1)) {
    const after = target[at + needle.length] ?? "";
    if (after === "" || AFTER_HOST.has(after)) return true;
  }
  return false;
}

// ---- The app's processes -------------------------------------------------------------------------
/** What may end a path in a command line: its end, a quote, a space or tab, a separator. */
const PATH_ENDS = new Set(["", '"', " ", "\t", "\\", "/"]);

/**
 * How many of `lines` (processes' command lines; null for one that could not be read) name one of
 * `paths` as a path: followed by its end, a quote, a space or a separator, so that a longer name
 * (the test shell's folder, `app.uniiverse.desktop.test`) never counts. On Windows compared without
 * case, either slash. A count only: the lines themselves are never printed (they name the account).
 * @param {ReadonlyArray<string | null | undefined>} lines
 * @param {readonly string[]} paths
 * @param {{ windows: boolean }} options
 */
export function processesNaming(lines, paths, { windows }) {
  const fold = (text) => (windows ? text.toLowerCase().replaceAll("/", "\\") : text);
  const wanted = paths.filter(Boolean).map((path) => fold(path).replace(windows ? /\\+$/ : /\/+$/, ""));
  const names = (text, path) => {
    for (let at = text.indexOf(path); at >= 0; at = text.indexOf(path, at + 1)) {
      if (PATH_ENDS.has(text[at + path.length] ?? "")) return true;
    }
    return false;
  };
  let count = 0;
  for (const line of lines) {
    if (typeof line !== "string") continue;
    const text = fold(line);
    if (wanted.some((path) => path && names(text, path))) count += 1;
  }
  return count;
}

// ---- The reset -----------------------------------------------------------------------------------
/** A '.' or '..' segment in a path. */
const DOT_SEGMENT = /(^|[\\/])\.\.?([\\/]|$)/;

/**
 * Why the reset may not remove `folder`, or null: on Windows it must be %LOCALAPPDATA%\<identifier>
 * exactly (compared as Windows compares paths); elsewhere a launch's data folder for the identifier
 * inside the run's own folder. A path with a '.' or '..' segment is refused either way.
 * @param {string} folder
 * @param {{ windows: boolean, localAppData: string, identifier: string, scratch: string }} where
 * @returns {string | null}
 */
export function dataFolderProblem(folder, { windows, localAppData, identifier, scratch }) {
  if (!identifier || /[\\/]/.test(identifier) || identifier === "." || identifier === "..") return "no identifier names the app's data folder";
  if (typeof folder !== "string" || folder === "") return "no folder was given";
  if (DOT_SEGMENT.test(folder)) return "the folder's path holds a '.' or '..' segment";
  if (windows) {
    if (!localAppData || !win32.isAbsolute(localAppData)) return "no %LOCALAPPDATA% to find the app's data folder in";
    const strip = (path) => win32.normalize(path).replace(/\\+$/, "").toLowerCase();
    return strip(folder) === strip(win32.join(localAppData, identifier)) ? null : "the reset removes only %LOCALAPPDATA%\\<identifier>";
  }
  if (!scratch || !posix.isAbsolute(scratch)) return "no run folder to find the launch's data folder in";
  const relative = posix.relative(scratch, folder);
  if (!relative || relative.startsWith("..") || posix.isAbsolute(relative)) return "the reset removes only a launch's data folder inside the run's own folder";
  return posix.basename(folder) === identifier ? null : "the reset removes only a folder named after the build's identifier";
}

/**
 * Why the reset may not run, or null. Outside CI its first run refuses if the app's data folder, or
 * a credential naming the identifier, was there before the check: on a machine of your own they are
 * yours. Every later reset clears what the check made; a CI runner is the check's own.
 * @param {{ ci: boolean, first: boolean, folderThere: boolean, credentials: number }} seen
 * @returns {string | null}
 */
export function resetRefusal({ ci, first, folderThere, credentials }) {
  if (ci || !first) return null;
  if (folderThere) return "the app's data folder was there before the check ran: outside CI the reset removes only what the check made (on a machine of your own, move it away first)";
  if (credentials > 0) return `${credentials} credential(s) naming the build's identifier were there before the check ran: outside CI the reset deletes only what the check made (on a machine of your own, sign the app out first)`;
  return null;
}

/**
 * The reset between local mode's checks, through `ops` (the platform's own, from native-check.mjs):
 * refused first if it may not run (resetRefusal), before anything is touched; then the app's
 * processes ended; then its data folder and the identifier's credentials read again, since an app
 * may write them as it ends (a sign-in that lands, a launch's first files; RV-H-1), and refused on
 * that read too (outside CI, at the first reset, the check has started nothing: what an app writes
 * as it ends is not the check's); then the folder cleared (removed, or in the disk pass emptied), the
 * credentials deleted, and auth_failures cleared unless `keepAuthFailures` (LM20). The processes
 * counted before their end and after it; the folder and the credentials once the app has ended,
 * before their clearing and after it, whatever the first read found: `ok` only once nothing is left.
 * @param {import("./native-check-local.d.mts").ResetOperations} ops
 * @param {{ ci: boolean, first: boolean, keepAuthFailures?: boolean }} options
 * @returns {Promise<import("./native-check-local.d.mts").ResetResult>}
 */
export async function reset(ops, { ci, first, keepAuthFailures = false }) {
  const refused = resetRefusal({ ci, first, folderThere: ops.folderThere(), credentials: await ops.credentials() });
  if (refused) return { ok: false, refused, processes: null, folder: null, credentials: null, authFailures: null };
  const processesBefore = await ops.processes();
  if (processesBefore > 0) await ops.endProcesses();
  const processesAfter = processesBefore > 0 ? await ops.processes() : 0;
  const processes = { before: processesBefore, after: processesAfter };
  // Read again once the app has ended: the first read served the refusal only.
  const folderBefore = ops.folderThere();
  const credentialsBefore = await ops.credentials();
  const late = resetRefusal({ ci, first, folderThere: folderBefore, credentials: credentialsBefore });
  if (late) return { ok: false, refused: late, processes, folder: null, credentials: null, authFailures: null };
  if (folderBefore) await ops.clearFolder();
  const folderAfter = ops.folderThere();
  const deleted = credentialsBefore > 0 ? await ops.deleteCredentials() : 0;
  const credentialsAfter = await ops.credentials();
  const authFailures = keepAuthFailures ? null : await ops.clearAuthFailures();
  return {
    ok: processesAfter === 0 && !folderAfter && credentialsAfter === 0 && (authFailures === null || authFailures.left === 0),
    refused: null,
    processes,
    folder: { before: folderBefore, after: folderAfter },
    credentials: { before: credentialsBefore, deleted, after: credentialsAfter },
    authFailures,
  };
}

/**
 * What a reset did, in counts and booleans.
 * @param {import("./native-check-local.d.mts").ResetResult} result
 */
export function describeReset(result) {
  if (result.refused) return `the reset refused: ${result.refused}`;
  const { processes, folder, credentials, authFailures } = result;
  if (!processes || !folder || !credentials) return "the reset did not run";
  return [
    `the reset: ${processes.before} of the app's processes running, ${processes.after} after`,
    `its data folder ${folder.before ? "there" : "not there"}, ${folder.after ? "still there" : "not there after"}`,
    `${credentials.before} credential(s) naming the identifier, ${credentials.deleted} deleted, ${credentials.after} left`,
    authFailures === null ? "auth_failures kept (LM20)" : `${authFailures.cleared} row(s) of auth_failures cleared, ${authFailures.left} left`,
  ].join("; ");
}

/**
 * The volume's own folder at its root that Windows' access list lets SYSTEM alone into: the
 * shadow copies', the indexer's and BitLocker's own files. The app, which runs as the signed-in
 * account, can neither write nor read it, and nor can the check: every read of it is refused (EPERM).
 * So the scans after the exit leave it out of the app's folder in the disk pass (appFolderPlace), as
 * LM25's scan of the VHDX leaves it out: RV-X-A7's rule failed LM16, LM17, LM21 and LM21b on it in
 * run 50601239016.
 */
export const VOLUME_SYSTEM_FOLDER = "System Volume Information";
/** A mounted volume's own folders at its root, which the reset leaves where they are. */
export const MOUNT_KEEPS = Object.freeze([VOLUME_SYSTEM_FOLDER, "$RECYCLE.BIN"]);
/**
 * The app's folder as a scan's place: in the disk pass (`mounted`), the root of the volume mounted
 * there, without the volume's SYSTEM-only folder (VOLUME_SYSTEM_FOLDER); everything else is read,
 * $RECYCLE.BIN and the launches' TEMP included. Elsewhere, all of it.
 * @param {string} folder
 * @param {{ mounted: boolean }} where
 * @returns {{ place: string, path: string, except?: string[] }}
 */
export function appFolderPlace(folder, { mounted }) {
  const place = { place: "the app's folder", path: folder };
  return mounted ? { ...place, except: [join(folder, VOLUME_SYSTEM_FOLDER)] } : place;
}
/**
 * The launches' TEMP folder in the disk pass (K18): `<letter>:\tmp`, at the root of the volume
 * mounted at the app's folder, so in that folder too. The reset keeps it and empties it: the app's
 * launches and the protection reader need it there.
 */
export const LAUNCH_TEMP = "tmp";
/** Whether `name`, an entry of the mounted folder, is `name` (in any case). */
const named = (name, as) => as !== null && name.toLowerCase() === as.toLowerCase();

/**
 * Removes each entry in `folder`, a link itself and never what it points to, except those `keep`
 * names; counts what it removed, kept and could not remove.
 * @param {string} folder
 * @param {(name: string) => boolean} keep
 * @param {{ readdirSync: typeof readdirSync, rmSync: typeof rmSync }} fs
 */
function removeEntries(folder, keep, fs) {
  let removed = 0;
  let kept = 0;
  let failed = 0;
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    if (keep(entry.name)) {
      kept += 1;
      continue;
    }
    try {
      fs.rmSync(join(folder, entry.name), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      removed += 1;
    } catch {
      failed += 1;
    }
  }
  return { removed, kept, failed };
}

/**
 * Empties `folder` (the disk pass's mounted folder, K18): removes each entry in it, a link itself
 * and never what it points to, except a volume's own folders (MOUNT_KEEPS) and, given its name
 * (`temp`, LAUNCH_TEMP), the launches' TEMP folder, which stays and is emptied in turn; never the
 * folder itself, which is the mount point. Counts only: the TEMP folder is counted as kept, the
 * entries removed from it as removed.
 * @param {string} folder
 * @param {{ temp?: string | null, fs?: { readdirSync: typeof readdirSync, rmSync: typeof rmSync } }} [options]
 */
export function emptyFolder(folder, { temp = null, fs = { readdirSync, rmSync } } = {}) {
  /** @type {import("node:fs").Dirent[]} */
  let entries;
  try {
    entries = fs.readdirSync(folder, { withFileTypes: true });
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT") return { removed: 0, kept: 0, failed: 0 };
    throw error;
  }
  // The TEMP folder only as a folder of its own: a link of that name is removed like anything else.
  const tempFolder = entries.find((entry) => named(entry.name, temp) && entry.isDirectory())?.name ?? null;
  const outer = removeEntries(folder, (name) => MOUNT_KEEPS.some((kept) => named(name, kept)) || named(name, tempFolder), fs);
  if (tempFolder === null) return outer;
  const inner = removeEntries(join(folder, tempFolder), () => false, fs);
  return { removed: outer.removed + inner.removed, kept: outer.kept, failed: outer.failed + inner.failed };
}

// ---- The disk pass (K18) -------------------------------------------------------------------------
/**
 * The disk pass's state, as scripts/disk-pass.ps1 writes it: the BitLocker volume's drive letter (D
 * to Z, never the system's), the mounted folder (%LOCALAPPDATA%\<identifier> exactly) and the
 * launches' TEMP (<letter>:\tmp). Anything else is refused.
 * @param {string} text
 * @param {{ localAppData: string, identifier: string }} where
 * @returns {{ letter: string, mount: string, temp: string }}
 */
export function diskPassState(text, { localAppData, identifier }) {
  let state;
  try {
    state = JSON.parse(text);
  } catch {
    throw new Error("the disk pass's state is not JSON");
  }
  if (!state || typeof state !== "object" || Array.isArray(state)) throw new Error("the disk pass's state is not an object");
  const { letter, mount, temp } = state;
  if (typeof letter !== "string" || !/^[D-Z]$/.test(letter)) throw new Error("the disk pass's drive letter is not one of D to Z");
  if (typeof mount !== "string" || dataFolderProblem(mount, { windows: true, localAppData, identifier, scratch: "" }) !== null) {
    throw new Error("the disk pass's mounted folder is not %LOCALAPPDATA%\\<identifier>");
  }
  if (typeof temp !== "string" || temp.toLowerCase() !== `${letter}:\\${LAUNCH_TEMP}`.toLowerCase()) throw new Error("the disk pass's TEMP is not <letter>:\\tmp");
  return { letter, mount, temp };
}

/**
 * gate_probe --app's line (src-tauri/examples/gate_probe.rs): the status of the app's places as the
 * protection reader gives it. copy "disk" with no reason, or "memory" with its reason; the drive of
 * the first volume not confirmed (a letter) or null; the volumes' counts. Null for anything else.
 * @param {string} line
 */
export function gateReading(line) {
  let value;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { copy, reason, drive, volumes, confirmedVolumes, full, modulePath } = value;
  if (copy === "disk" ? reason !== null : copy !== "memory" || typeof reason !== "string" || reason === "") return null;
  if (drive !== null && !(typeof drive === "string" && /^[A-Z]$/.test(drive))) return null;
  if (!Number.isInteger(volumes) || !Number.isInteger(confirmedVolumes)) return null;
  return { copy, reason, drive, volumes, confirmedVolumes, full: full === true, modulePath: modulePath === true };
}

/**
 * Whether `folder` holds anything but a volume's own folders (MOUNT_KEEPS, in any case) and, given
 * its name (`temp`, LAUNCH_TEMP), the launches' TEMP folder while that is empty: in the disk pass,
 * whether the app's data folder, the mounted volume, is there for the reset. A folder that is not
 * there holds nothing; one that cannot be listed is an error.
 * @param {string} folder
 * @param {{ temp?: string | null, fs?: { readdirSync: (path: string) => string[] } }} [options]
 */
export function folderHolds(folder, { temp = null, fs = { readdirSync: (path) => readdirSync(path) } } = {}) {
  /** @type {string[]} */
  let names;
  try {
    names = fs.readdirSync(folder).map(String);
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT") return false;
    throw error;
  }
  return names.some((name) => {
    if (MOUNT_KEEPS.some((kept) => named(name, kept))) return false;
    if (!named(name, temp)) return true;
    try {
      return fs.readdirSync(join(folder, name)).length > 0;
    } catch {
      // Not a folder that can be listed: something of the app's of that name.
      return true;
    }
  });
}

/**
 * A gate reading as the checks say it: the copy, the reason and drive letter of the first volume not
 * confirmed, the counts, and the reading's own flags. No path.
 * @param {import("./native-check-local.d.mts").GateReading} reading
 */
export function describeReading(reading) {
  const yes = (/** @type {boolean} */ value) => (value ? "yes" : "no");
  return `copy "${reading.copy}"${reading.reason ? `, reason "${reading.reason}"` : ""}${reading.drive ? ` (drive ${reading.drive})` : ""}; ${reading.confirmedVolumes} of ${reading.volumes} volume(s) confirmed; a full reading: ${yes(reading.full)}; the module's path checked: ${yes(reading.modulePath)}`;
}

/** Whether a reading keeps the copy on disk: "disk", every volume of the app's places confirmed. @param {import("./native-check-local.d.mts").GateReading | null} reading */
const onDisk = (reading) => reading !== null && reading.copy === "disk" && reading.reason === null && reading.volumes > 0 && reading.confirmedVolumes === reading.volumes;

/**
 * The disk pass's first check (K18, local mode A): with the app's folder the mounted BitLocker volume
 * and TEMP on its drive, the status of the app's places keeps the copy on disk.
 * @param {import("./native-check-local.d.mts").GateReading | null} reading
 */
export function diskOnVerdict(reading) {
  return { pass: onDisk(reading), detail: reading ? describeReading(reading) : "gate_probe gave no reading" };
}

/**
 * The disk pass's second check (local mode B): once the mounted folder's access path is removed, the
 * app's folder a plain folder on the system drive, the status keeps the copy in memory for "off"; once
 * the access path is back on an empty folder of the same name, on disk again.
 * @param {{ removed: { ok: boolean, note: string }, off: import("./native-check-local.d.mts").GateReading | null, added: { ok: boolean, note: string }, on: import("./native-check-local.d.mts").GateReading | null }} seen
 */
export function diskOffVerdict({ removed, off, added, on }) {
  const memory = off !== null && off.copy === "memory" && off.reason === "off";
  const step = (/** @type {{ ok: boolean, note: string }} */ action, /** @type {string} */ what) => `${what} ${action.ok ? "done" : `FAILED (${action.note})`}`;
  return {
    pass: removed.ok && memory && added.ok && onDisk(on),
    detail: `${step(removed, "the access path removed")}: ${off ? describeReading(off) : "gate_probe gave no reading"}; ${step(added, "the access path added back to an empty folder")}: ${on ? describeReading(on) : "gate_probe gave no reading"}`,
  };
}

// ---- 8ab: the disk pass's protection rows (LM23-LM28) and their calibration ---------------------
/*
  8ab's local-mode rows (PLAN-phase8 8w's table, step B; encryption-gate.md §7.4), written in lane G
  against the disk pass (K18) and run by 8w: LM28 (the gate's paths), LM23 (a Memory session leaves
  no member data on disk), LM27 (Memory to Disk), LM25 (Disk to Memory at a start), LM26 (a change
  mid-session) and LM24 (crash reports), in that order, each from a reset. Each row is a function
  over its harness (ProtectionContext: native-check.mjs gives Windows' in local mode B), which
  gathers what it saw, and a verdict over what it saw, which the unit test takes case by case
  (scripts/native-check-protection.test.ts).
  - The shell's own lines (the variables removed, the InPrivate check, the attempts stopped) are a
    debug build's only (web_folder.rs, note), and the WebDriver build is the release profile: the
    rows show them by what the shell does. A Memory start whose web view reads InPrivate off is
    blocked (protection), so a start not blocked shows InPrivate held; no web view process ran with
    the logging switch and no debug.log was written, so the variable was removed; no dialog opened
    and the menu has no Save As or Print item, so the attempts were stopped; over a misspelled word,
    the menu has no item the shell does not keep, so the spelling group was taken away (RV-G2-B1).
  - Phase 8's release build has no hook into its copy, and keeps there only what the start puts in
    it: the session's own marker is the member's display name, which the server's snapshot carries
    and the page shows.
  - The account menu's line and panel (8u) are read as a member sees them (RV-E-B1): LM25 opens the
    menu after the Memory start, reads its Memory line and clicks it, and reads the panel it opens;
    LM26 waits for the line under the page header, which follows native's `changed` at 8v's next
    check of the status (LINE_WITHIN), and reads the menu's. Each compares their words with
    device-advice.ts's, which it loads as the page does (adviceTexts), and says only whether they
    match.
  What a row says is counts, booleans, the shell's words and kinds: never a marker, a member's name,
  a password, a token or a path. The calibration's record alone names files (each by its place and
  its path under it, the account's folder hidden), as the plan asks.
*/
/** The system drive, where the app's folder is a plain folder once the access path is removed. */
const SYSTEM_DRIVE = "C";
/** The start screen's kind for the encryption notice (src/platform/session-screens.ts). */
const NOTICE = "encryptionNotice";
/**
 * Whether a volume with no drive letter reads through its GUID path (8aa's fve_guid_path: Desktop
 * runs 48903867832 and 48912658378): LM28's third case then reads "off", not "unknown".
 */
export const GUID_FORM_READS = true;
/** LM28's cases, in their order: what each sets up, and the status its launch must read (copy "memory"). */
export const LM28_CASES = Object.freeze([
  Object.freeze({ name: /** @type {const} */ ("junction"), label: "the image cache a junction to a folder on drive C", reason: "off", drive: /** @type {string | null} */ (SYSTEM_DRIVE) }),
  Object.freeze({ name: /** @type {const} */ ("temp"), label: "TEMP and TMP a folder on drive C", reason: "off", drive: /** @type {string | null} */ (SYSTEM_DRIVE) }),
  Object.freeze({
    name: /** @type {const} */ ("second"),
    label: "TEMP the second VHDX's volume, unencrypted and with no drive letter",
    reason: GUID_FORM_READS ? "off" : "unknown",
    drive: /** @type {string | null} */ (null),
  }),
]);
/** What LM23's launch sets WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS to: the shell removes it at the top of main (webview_env.rs, REMOVED_VARIABLES). */
export const BROWSER_LOGGING = "--enable-logging --v=1";
/** The page's stores LM23 writes a marker into, by the marker's name. */
export const STORE_MARKERS = Object.freeze(/** @type {const} */ (["local", "sessionstore", "indexed", "cache"]));
/** The crash switch the calibration adopted (encryption-gate.md §3.4): none until it measures one. */
export const CRASH_SWITCH = /** @type {string | null} */ (null);
/** In Memory, a crash's dump is gone within this (the shell deletes at 5, 30 and 120 s: CLEANUP_AFTER_FAILURE). */
export const CRASH_GONE_WITHIN = 120_000;
/** How long a row waits for a crash's dump to appear. */
export const CRASH_SEEN_WITHIN = 30_000;
/** How often the crash-report folder is read (the plan's 250 ms). */
export const CRASH_POLL_EVERY = 250;
/** In the disk pass, how long a dump must stay once it appeared: past the Memory deletion's first (5 s). */
export const CRASH_STAYS_FOR = 15_000;
/** LM26: the page's picture to `changed`, at most. */
export const CHANGED_WITHIN = 10_000;
/**
 * LM26: native's `changed` to the line under the page header, at most. The page learns `changed`
 * from the status 8v's watch reads (encryption-gate.md §2.5): every 60 s while the window is visible
 * (session-watch.ts, CHECK_EVERY_MS) and at the focus; native pushes nothing to it. So the line
 * follows `changed` by up to the watch's period: that, and 15 s more. The plan's 10 s
 * (CHANGED_WITHIN) is native's own (RV-E-B1).
 */
export const LINE_WITHIN = 75_000;
/** LM25: the old folder gone after the start, at most. */
export const OLD_FOLDER_GONE_WITHIN = 60_000;
/** LM26's wait with no server request, past READING_FRESH_FOR (60 s, src-tauri/src/commands.rs), so that the next write renews the reading. */
export const STALE_AFTER = 65_000;

/** @typedef {import("./native-check-local.d.mts").ProtectionStatus} ProtectionStatus */
/** @typedef {import("./native-check-local.d.mts").DiskPassDone} DiskPassDone */
/** @typedef {import("./native-check-local.d.mts").Observed} Observed */
/** @typedef {import("./native-check-local.d.mts").Opened} Opened */
/** @typedef {{ status: "pass" | "fail", detail: string }} ProtectionVerdict */

/**
 * session_status's protection fields (src-tauri/src/commands.rs, SessionStatus): the copy's mode,
 * the drive's reason and letter, changed and removed. A blocked status's `reason` is its block's
 * (protection, dataFolder), and its drive's reason is left out. Null for anything that is not a
 * status.
 * @param {unknown} status
 * @returns {ProtectionStatus | null}
 */
export function protectionOf(status) {
  if (typeof status !== "object" || status === null || Array.isArray(status)) return null;
  const value = /** @type {Record<string, unknown>} */ (status);
  if (typeof value.state !== "string" || typeof value.changed !== "boolean" || typeof value.removed !== "boolean") return null;
  const copy = value.copy === "disk" || value.copy === "memory" ? value.copy : null;
  const text = (/** @type {unknown} */ field) => (typeof field === "string" ? field : null);
  const blocked = value.state === "blocked";
  return { state: value.state, blocked: blocked ? text(value.reason) : null, copy, reason: blocked ? null : text(value.reason), drive: text(value.drive), changed: value.changed, removed: value.removed };
}

/** @param {boolean} value */
const flag = (value) => (value ? "yes" : "no");

/**
 * A device-advice.ts text as the page shows it (protection-line.tsx, Marked): **a screen's name**
 * and `a command` without their marks.
 * @param {string} text
 */
export function plainText(text) {
  return text
    .split(/(\*\*[^*]+\*\*|`[^`]+`)/)
    .map((part) => (part.startsWith("**") && part.endsWith("**") && part.length > 4 ? part.slice(2, -2) : part.startsWith("`") && part.endsWith("`") && part.length > 2 ? part.slice(1, -1) : part))
    .join("");
}

/**
 * A status as the rows say it: the copy, the drive's reason and letter, changed and removed; a
 * blocked status by its block.
 * @param {ProtectionStatus | null} status
 */
export function describeProtection(status) {
  if (!status) return "no status";
  const copy = `copy ${status.copy === null ? "not named" : `"${status.copy}"`}`;
  if (status.blocked !== null) return `blocked (${status.blocked}), ${copy}`;
  const reason = status.reason === null ? "" : `, reason "${status.reason}" (${status.drive === null ? "no drive" : `drive ${status.drive}`})`;
  return `${copy}${reason}, changed ${flag(status.changed)}, removed ${flag(status.removed)}`;
}

/**
 * How many of a context menu's items save or print, by their names (Active Accessibility's labels).
 * @param {readonly string[]} items
 */
export function savesOrPrints(items) {
  return items.filter((item) => /save|print/i.test(item)).length;
}

/**
 * The labels WebView2 shows, in English, for the items the shell keeps (src-tauri/src/webview_env.rs,
 * MENU_ITEMS_KEPT: commands only, nothing of the spelling group, RV-G2-B1), lower case.
 */
export const KEPT_MENU_LABELS = Object.freeze(["undo", "redo", "cut", "copy", "paste", "paste as plain text", "paste and match style", "select all"]);

/**
 * How many of a context menu's items the shell does not keep, by their labels: anything but
 * KEPT_MENU_LABELS, the spelling group's suggestions and Add to dictionary included. A label is read
 * without an accelerator's ampersand, a shortcut after a tab, or its case.
 * @param {readonly string[]} items
 */
export function notKept(items) {
  return items.filter((item) => !KEPT_MENU_LABELS.includes(item.split("\t")[0].replaceAll("&", "").trim().toLowerCase())).length;
}

/** A Memory start on the system drive for "off", not blocked. @param {ProtectionStatus | null} status */
const memoryOff = (status) => status !== null && status.blocked === null && status.copy === "memory" && status.reason === "off" && status.drive === SYSTEM_DRIVE;
/** A Disk start: every reading confirmed, not blocked. @param {ProtectionStatus | null} status */
const diskStart = (status) => status !== null && status.blocked === null && status.copy === "disk" && status.reason === null;
/** An action's outcome, for a detail. @param {DiskPassDone | null} action @param {string} what */
const acted = (action, what) => `${what}: ${action === null ? "not done" : action.ok ? "done" : `FAILED (${action.note})`}`;
/** Why a row stopped at a reset. @param {import("./native-check-local.d.mts").ResetResult} cleared */
const resetSaid = (cleared) => (cleared.refused ? `the reset refused: ${cleared.refused}` : `the reset left something: ${describeReset(cleared)}`);
/** A launch, for a detail. @param {import("./native-check-local.d.mts").Launched | null} launched */
const describeLaunch = (launched) => (launched === null ? "not launched" : launched.attached ? "a session attached" : `no session attached (${launched.why ?? "no reason given"})`);
/** A sign-in's answer, for a detail. @param {{ status: number | null, kind: string | null } | null} answer */
const describeSignIn = (answer) => (answer === null ? "no sign-in" : answer.status !== null ? `the sign-in answered ${answer.status}` : `the sign-in refused as ${answer.kind ?? "nothing"}`);
/** Where a start left the window, for a detail. @param {Opened | null} opened */
const describeWindow = (opened) =>
  opened === null ? "nothing within its wait" : `at ${opened.path ?? "no path"}: ${opened.screen !== null ? `the ${opened.screen} screen` : opened.opened ? "the app's page opened" : "the app's page not opened"}`;
/** A picture drawn by the page, for a detail. @param {{ loaded: boolean, ms: number | null } | null} drawn */
const describeDrawn = (drawn) => (drawn === null ? "not asked" : drawn.loaded ? `shown${drawn.ms === null ? "" : ` after ${drawn.ms} ms`}` : "NOT shown");
/** The picture files, for a detail. @param {{ private: number, tmp: number } | null} files */
const describeFiles = (files) => (files === null ? "not read" : `${files.private} file(s) under image-cache\\v1\\private, ${files.tmp} under its tmp`);
/** A verdict of problems and notes. @param {string[]} problems @param {string[]} notes @returns {ProtectionVerdict} */
const protectionVerdict = (problems, notes) => ({ status: problems.length ? "fail" : "pass", detail: [...problems, ...notes].join("; ") });

/**
 * What a row read of the machine (`when`: during the session, after exit), as problems and notes: a
 * marker in any place, a picture's file, a snapshot in the credential record, a web view log or a
 * web view process run with the logging switch, a new file in Downloads or Documents, a crash dump.
 * While the app runs, its own open files can refuse a read (said); after exit a file that could not
 * be read may hold a marker (a problem).
 * @param {Observed | null} seen
 * @param {string} when
 * @param {{ running: boolean }} options
 */
function observedProblems(seen, when, { running }) {
  /** @type {string[]} */
  const problems = [];
  /** @type {string[]} */
  const notes = [];
  if (seen === null) return { problems: [`${when}: nothing was read`], notes };
  (seen.markers.found === 0 && (running || seen.markers.unreadable === 0) ? notes : problems).push(`${when}: ${seen.markers.said}`);
  if (seen.pictures.private > 0 || seen.pictures.tmp > 0) problems.push(`${when}: ${describeFiles(seen.pictures)}`);
  if (seen.snapshot !== false) problems.push(`${when}: ${seen.snapshot === null ? "the credential record could not be read" : "the credential record holds a snapshot"}`);
  if (seen.logs.files > 0) problems.push(`${when}: ${seen.logs.files} web view log(s) (debug.log) in the app's folder`);
  if (seen.logs.flagged === true) problems.push(`${when}: a web view process ran with the logging switch`);
  else if (running && seen.logs.flagged === null) problems.push(`${when}: the web view processes' command lines could not be read`);
  if (seen.userFiles > 0) problems.push(`${when}: ${seen.userFiles} new file(s) in Downloads or Documents`);
  if (seen.dumps > 0) problems.push(`${when}: ${seen.dumps} crash dump(s) in the app's folder`);
  if (problems.length === 0) notes.push(`${when}: no picture file, no snapshot, no log${running ? ", no web view process with the logging switch" : ""}, no new file, no dump`);
  return { problems, notes };
}

// ---- LM28 ----
/**
 * LM28's verdict: each case set up, launched, read as Memory with its reason and drive (LM28_CASES)
 * and undone.
 * @param {readonly import("./native-check-local.d.mts").Lm28Seen[]} cases
 * @returns {ProtectionVerdict}
 */
export function lm28Verdict(cases) {
  /** @type {string[]} */
  const problems = [];
  /** @type {string[]} */
  const notes = [];
  for (const spec of LM28_CASES) {
    const seen = cases.find((each) => each.name === spec.name);
    if (!seen) {
      problems.push(`${spec.label}: not run`);
      continue;
    }
    if (seen.problem) problems.push(`${spec.label}: ${seen.problem}`);
    else if (!seen.set?.ok) problems.push(`${spec.label}: ${acted(seen.set ?? null, "its set-up")}`);
    else if (!seen.launched?.attached) problems.push(`${spec.label}: ${describeLaunch(seen.launched ?? null)}`);
    else {
      const status = seen.status ?? null;
      const held = status !== null && status.blocked === null && status.copy === "memory" && status.reason === spec.reason && status.drive === spec.drive;
      if (held) notes.push(`${spec.label}: ${describeProtection(status)}`);
      else problems.push(`${spec.label}: ${describeProtection(status)}, where copy "memory" for "${spec.reason}" (${spec.drive === null ? "no drive" : `drive ${spec.drive}`}) was expected`);
    }
    if (!seen.problem && !seen.undone?.ok) problems.push(`${spec.label}: ${acted(seen.undone ?? null, "its undoing")}`);
  }
  return protectionVerdict(problems, notes);
}

/**
 * LM28 (8aa, 8ab): the gate's paths. Each case from a reset: set up (gateCase), the app launched
 * with the case's variables, its status read, the app closed, and the case undone whatever
 * happened (the second volume is never left at the launches' TEMP).
 * @param {import("./native-check-local.d.mts").ProtectionContext} context
 */
export async function lm28(context) {
  /** @type {import("./native-check-local.d.mts").Lm28Seen[]} */
  const cases = [];
  for (const spec of LM28_CASES) {
    const cleared = await context.reset();
    if (!cleared.ok) {
      cases.push({ name: spec.name, problem: resetSaid(cleared) });
      continue;
    }
    /** @type {import("./native-check-local.d.mts").Lm28Seen} */
    const seen = { name: spec.name, launched: null, status: null };
    try {
      seen.set = await context.gateCase(spec.name, "set");
      if (seen.set.ok) {
        seen.launched = await context.launch({ variables: seen.set.variables });
        if (seen.launched.attached) seen.status = await context.status();
        await context.close();
      }
    } catch (error) {
      seen.problem = `it stopped: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      seen.undone = await context.gateCase(spec.name, "undo");
    }
    cases.push(seen);
  }
  return lm28Verdict(cases);
}

// ---- LM23 ----
/**
 * What the page's writes did, as problems and notes: each store's marker, the member's name shown,
 * the page's own OPFS write refused, and the other document's OPFS write recorded either way.
 * @param {import("./native-check-local.d.mts").MarkersWritten | null} written
 */
function writtenProblems(written) {
  if (written === null) return { problems: ["the markers: not written"], notes: [] };
  const problems = [];
  const notes = [];
  for (const store of STORE_MARKERS) if (written.stores[store] !== true) problems.push(`the ${store} marker could not be written`);
  if (!written.name) problems.push("the member's name (the session's marker) not shown");
  if (written.opfsPage === "written" || written.opfsPage === null) problems.push(`the page's OPFS write ${written.opfsPage === null ? "gave nothing" : "was TAKEN"}, where opfs-guard refuses it`);
  else notes.push(`the page's OPFS write refused (${written.opfsPage})`);
  notes.push(
    `an OPFS write from a document of the origin that runs none of the app's script ${written.opfsOutside === "written" ? "was taken (written)" : written.opfsOutside === null ? "gave nothing" : `was refused (${written.opfsOutside})`}`,
  );
  if (problems.length === 0) notes.unshift(`markers written in ${STORE_MARKERS.length} stores, the member's name shown`);
  return { problems, notes };
}

/**
 * LM23's verdict (see lm23).
 * @param {import("./native-check-local.d.mts").Lm23Seen} seen
 * @returns {ProtectionVerdict}
 */
export function lm23Verdict(seen) {
  /** @type {string[]} */
  const problems = [];
  /** @type {string[]} */
  const notes = [];
  (seen.removed.ok ? notes : problems).push(acted(seen.removed, "the access path removed"));
  if (seen.removed.ok) {
    if (!seen.launched?.attached) problems.push(`the launch: ${describeLaunch(seen.launched)}`);
    else {
      if (memoryOff(seen.status)) notes.push(`the start: ${describeProtection(seen.status)}; InPrivate held: the start was not blocked (an InPrivate reading false blocks a Memory start, protection)`);
      else problems.push(`the start: ${describeProtection(seen.status)}, where copy "memory" for "off" on drive ${SYSTEM_DRIVE} was expected`);
      if (seen.signedIn?.status !== 200) problems.push(describeSignIn(seen.signedIn));
      else if (!seen.opened?.opened) problems.push(`the app's page: ${describeWindow(seen.opened)}`);
      else {
        const written = writtenProblems(seen.written);
        problems.push(...written.problems);
        notes.push(...written.notes);
        (seen.picture?.loaded ? notes : problems).push(`the member's picture: ${describeDrawn(seen.picture)}`);
        const keys = seen.keys;
        if (keys === null) problems.push("Ctrl+S, Ctrl+P and Ctrl+Shift+S: not sent");
        else if (!keys.foreground || keys.sent !== 3) problems.push(`Ctrl+S, Ctrl+P and Ctrl+Shift+S: ${keys.foreground ? `${keys.sent} of 3 sent` : "the window was not the foreground window"}`);
        else if (typeof keys.dialogs !== "number" || keys.dialogs > 0) problems.push(`Ctrl+S, Ctrl+P and Ctrl+Shift+S: ${typeof keys.dialogs === "number" ? `${keys.dialogs} dialog(s) opened` : "the dialogs could not be counted"}`);
        else {
          // The shell takes only the browser's action away (IsBrowserAcceleratorKeyEnabled), so the page still receives the keys it was sent.
          const page = typeof keys.page === "number" ? keys.page : null;
          const received = page === null ? "what the page received not read" : page === 0 ? "the page received none of them, so whether they reached the web view is not shown" : `the page received ${page} of them (the shell takes only the browser's action away)`;
          notes.push(`Ctrl+S, Ctrl+P and Ctrl+Shift+S sent: no dialog; ${received}`);
        }
        const menu = seen.menu;
        if (menu === null || !menu.foreground) problems.push(`the context menu: ${menu === null ? "not opened" : "the window was not the foreground window"}`);
        else if (!menu.opened) {
          const request = menu.requested === true ? "the page received the menu's request (contextmenu)" : menu.requested === false ? "the page received no request for a menu" : "whether the page received the menu's request not read";
          notes.push(`the context menu: no menu item could be read (the menu did not open, or its items have no names); ${request}`);
        }
        else {
          // Over the misspelled word in the check's own field (RV-G2-B1): an item the shell does not
          // keep, a spelling suggestion or Add to dictionary among them, fails as Save As does.
          const [saving, other] = [savesOrPrints(menu.items), notKept(menu.items)];
          const said = other === 0 ? "each one the shell keeps" : `${other} the shell does not keep`;
          const reader = menu.by === "automation" ? " (read through UI Automation)" : menu.by === "accessibility" ? " (read through Active Accessibility)" : "";
          (saving === 0 && other === 0 ? notes : problems).push(`the context menu: ${menu.items.length} item(s)${reader}, ${said}, ${saving} saving or printing`);
        }
      }
      const during = observedProblems(seen.during, "during the session", { running: true });
      problems.push(...during.problems);
      notes.push(...during.notes);
    }
    if (!seen.closed?.exited) problems.push(`the app's exit: ${seen.closed === null ? "not asked" : "not every process exited"}`);
    const after = observedProblems(seen.after, "after exit", { running: false });
    problems.push(...after.problems);
    notes.push(...after.notes);
  }
  return protectionVerdict(problems, notes);
}

/**
 * LM23 (8ab; encryption-gate.md §3.3, §3.10): a Memory session leaves no member data on disk. From a
 * reset: the mounted folder's access path removed (the app's folder a plain folder on C:); a launch
 * with WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=BROWSER_LOGGING; its status read; a new member signed
 * in (its display name the session's marker, a picture of its own); the app's page opened; markers
 * written into the page's stores, OPFS tried from the page and from a document of the origin that
 * runs none of the app's script; the picture shown; Ctrl+S, Ctrl+P and Ctrl+Shift+S sent; the
 * context menu opened and read; the machine read; the app closed; the machine read again. The access
 * path stays removed: LM27 adds it back.
 * @param {import("./native-check-local.d.mts").ProtectionContext} context
 */
export async function lm23(context) {
  const cleared = await context.reset();
  if (!cleared.ok) return { status: /** @type {const} */ ("fail"), detail: resetSaid(cleared) };
  /** @type {import("./native-check-local.d.mts").Lm23Seen} */
  const seen = { removed: await context.diskPass("RemovePath"), launched: null, status: null, signedIn: null, opened: null, written: null, picture: null, keys: null, menu: null, during: null, closed: null, after: null };
  if (!seen.removed.ok) return lm23Verdict(seen);
  seen.launched = await context.launch({ variables: { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: BROWSER_LOGGING } });
  if (seen.launched.attached) {
    seen.status = await context.status();
    seen.signedIn = await context.signIn();
    if (seen.signedIn.status === 200) {
      seen.opened = await context.openApp();
      if (seen.opened?.opened) {
        seen.written = await context.writeMarkers();
        seen.picture = await context.picture();
        seen.keys = await context.keys();
        seen.menu = await context.menu();
      }
    }
    seen.during = await context.observe();
  }
  seen.closed = await context.close();
  seen.after = await context.observe();
  return lm23Verdict(seen);
}

// ---- LM27 ----
/**
 * LM27's verdict (see lm27).
 * @param {import("./native-check-local.d.mts").Lm27Seen} seen
 * @returns {ProtectionVerdict}
 */
export function lm27Verdict(seen) {
  /** @type {string[]} */
  const problems = [];
  /** @type {string[]} */
  const notes = [];
  (seen.added.ok ? notes : problems).push(acted(seen.added, "the plain folder removed and the access path added back"));
  if (!seen.launched?.attached) problems.push(`the launch: ${describeLaunch(seen.launched)}`);
  else {
    (diskStart(seen.status) ? notes : problems).push(`the start: ${describeProtection(seen.status)}`);
    if (seen.signedIn?.status !== 200) problems.push(describeSignIn(seen.signedIn));
    else {
      const notice = seen.first?.screen === NOTICE && !seen.first.opened;
      (notice ? notes : problems).push(`before the first copy: ${describeWindow(seen.first)}`);
      // The start reads the copy's seal through the origin's private file system (copy-window.ts,
      // readCopyFinding, 8s), which makes it: its File System folder may be there before Continue,
      // with no copy in it. The copy itself is judged, read through the page.
      const before = seen.before;
      if (before === null || before.copy === null) problems.push(`before Continue: ${before === null ? "not read" : "the origin's private file system not read"}`);
      else if (before.copy) problems.push("before Continue: the copy already in the origin's private file system");
      else notes.push(`before Continue: no copy in the origin's private file system (${before.fileSystem ? "its File System folder there, as the start's reading of the copy's seal makes it" : "no File System folder yet"})`);
      (seen.after?.opened ? notes : problems).push(`after Continue: ${describeWindow(seen.after)}`);
      const made = seen.made;
      if (made === null || made.copy !== true || !made.fileSystem || !made.onVolume) {
        problems.push(
          `the copy: ${made === null ? "not read" : `in the origin's private file system ${made.copy === null ? "not read" : flag(made.copy)}, a File System folder in the web folder ${flag(made.fileSystem)}, the same files through the VHDX's drive letter ${flag(made.onVolume)}`}`,
        );
      } else notes.push("the copy made: in the origin's private file system, its File System folder in the web folder, on the VHDX (through its drive letter too)");
    }
  }
  return protectionVerdict(problems, notes);
}

/**
 * LM27 (8ab, 8s): Memory to Disk, after LM23. From a reset (the plain folder emptied): the plain
 * folder removed and the access path added back to an empty folder of the same name; a launch, its
 * status read; a new member signed in; the app's page opened, where the encryption notice must show
 * before the first copy; the copy read through the page and on disk (the start has already made the
 * origin's file system, reading the copy's seal: 8s; run 50538638294); Continue; then the copy read
 * again.
 * @param {import("./native-check-local.d.mts").ProtectionContext} context
 */
export async function lm27(context) {
  const cleared = await context.reset();
  // The access path goes back whatever the reset said: the rows after this one need it.
  const added = await context.diskPass("AddPath");
  if (!cleared.ok) return { status: /** @type {const} */ ("fail"), detail: `${resetSaid(cleared)}; ${acted(added, "the access path added back")}` };
  /** @type {import("./native-check-local.d.mts").Lm27Seen} */
  const seen = { added, launched: null, status: null, signedIn: null, first: null, before: null, after: null, made: null };
  if (added.ok) {
    seen.launched = await context.launch();
    if (seen.launched.attached) {
      seen.status = await context.status();
      seen.signedIn = await context.signIn();
      if (seen.signedIn.status === 200) {
        seen.first = await context.openApp();
        seen.before = await context.copyOnDisk({ page: true });
        if (seen.first?.screen === NOTICE) {
          seen.after = await context.continueNotice();
          seen.made = await context.copyOnDisk({ page: true });
        }
      }
    }
    await context.close();
  }
  return lm27Verdict(seen);
}

// ---- LM25 and LM26: a Disk session, then the volume suspended ----
/**
 * A Disk session as LM25 and LM26 begin it: a launch, its status, a new member signed in, the app's
 * page opened at the encryption notice, and Continue, which makes the copy.
 * @param {import("./native-check-local.d.mts").ProtectionContext} context
 * @returns {Promise<import("./native-check-local.d.mts").DiskSession>}
 */
async function diskSessionOf(context) {
  /** @type {import("./native-check-local.d.mts").DiskSession} */
  const session = { launched: await context.launch(), status: null, signedIn: null, notice: null, opened: null };
  if (!session.launched.attached) return session;
  session.status = await context.status();
  session.signedIn = await context.signIn();
  if (session.signedIn.status !== 200) return session;
  session.notice = await context.openApp();
  if (session.notice?.screen === NOTICE) session.opened = await context.continueNotice();
  return session;
}

/** A Disk session's problems and notes. @param {import("./native-check-local.d.mts").DiskSession} session */
function diskSessionProblems(session) {
  /** @type {string[]} */
  const problems = [];
  /** @type {string[]} */
  const notes = [];
  if (!session.launched?.attached) return { problems: [`the Disk session's launch: ${describeLaunch(session.launched)}`], notes };
  (diskStart(session.status) ? notes : problems).push(`the Disk session's start: ${describeProtection(session.status)}`);
  if (session.signedIn?.status !== 200) problems.push(`the Disk session: ${describeSignIn(session.signedIn)}`);
  else if (session.notice?.screen !== NOTICE) problems.push(`the Disk session: ${describeWindow(session.notice)}, where the encryption notice was expected`);
  else (session.opened?.opened ? notes : problems).push(`the Disk session: the encryption notice, then ${describeWindow(session.opened)}`);
  return { problems, notes };
}

/** Whether a Disk session opened the app. @param {import("./native-check-local.d.mts").DiskSession} session */
const diskSessionOpened = (session) => diskSessionProblems(session).problems.length === 0;

/**
 * device-advice.ts's protection texts, from the module the page itself draws them from (RV-E-B1),
 * so that LM25 and LM26 compare what shows with what the page should show; null when they could not
 * be loaded (the row then fails: nothing is compared).
 */
async function adviceTexts() {
  try {
    return (await import("../src/platform/device-advice.ts")).PROTECTION_ADVICE;
  } catch {
    return null;
  }
}

/**
 * LM25's reading of the account menu and the panel (RV-E-B1; encryption-gate.md §5.2, §5.3): the
 * panel not shown before the click (suspended's opens only from the line), the menu's Memory line
 * for "suspended" with §5.2's words, and the panel the line opens for "suspended", removed, with
 * suspended's removed text. Problems and notes are added to the row's.
 * @param {import("./native-check-local.d.mts").ProtectionShown | null} shown
 * @param {{ line: string, removed: string } | null} expected
 * @param {string[]} problems
 * @param {string[]} notes
 */
function panelLines(shown, expected, problems, notes) {
  if (expected === null) return void problems.push("the account menu's line and panel: device-advice.ts's texts could not be loaded, so nothing was compared");
  if (shown === null) return void problems.push("the account menu's line and panel: not read");
  if (!shown.opened?.opened) return void problems.push(`the account menu's line and panel: ${describeWindow(shown.opened)}, where the app's page was expected`);
  if (shown.before !== false) problems.push(`the account menu: the panel ${shown.before === null ? "could not be read before the click" : "showed before the click, where suspended's opens only from the line"}`);
  if (!shown.menu) return void problems.push("the account menu did not open");
  const line = shown.line;
  const words = line !== null && line.text === plainText(expected.line);
  const lineHeld = line !== null && line.reason === "suspended" && words;
  (lineHeld ? notes : problems).push(`the account menu's line ${line === null ? "not there" : `for "${line.reason ?? "none"}"${words ? ", §5.2's words" : ", NOT §5.2's words"}`}${lineHeld ? "" : ' (the Memory line for "suspended" was expected)'}`);
  if (line === null) return;
  const panel = shown.panel;
  const removedText = panel !== null && panel.removedText === plainText(expected.removed);
  const panelHeld = panel !== null && panel.reason === "suspended" && panel.removed === "true" && removedText;
  (panelHeld ? notes : problems).push(
    `the panel, opened by the line: ${panel === null ? "none within its wait" : `for "${panel.reason ?? "none"}", removed ${panel.removed ?? "not read"}, ${panel.removedText === null ? "no removed text" : removedText ? "suspended's removed text" : "NOT suspended's removed text"}`}${panelHeld ? "" : ' (for "suspended", removed, with suspended\'s removed text was expected)'}`,
  );
}

/**
 * LM26's reading of the line under the page header and the account menu's (RV-E-B1;
 * encryption-gate.md §5.4): suspended's words in both, the header's within LINE_WITHIN of native's
 * `changed`. Problems and notes are added to the row's.
 * @param {import("./native-check-local.d.mts").ChangedShown | null} line
 * @param {{ changed: string } | null} expected
 * @param {string[]} problems
 * @param {string[]} notes
 */
function changedLines(line, expected, problems, notes) {
  if (expected === null) return void problems.push("the line under the page header: device-advice.ts's texts could not be loaded, so nothing was compared");
  if (line === null) return void problems.push("the line under the page header: not read");
  const words = plainText(expected.changed);
  const header = line.header;
  const headerHeld = header !== null && header.change === "suspended" && header.text === words && header.ms <= LINE_WITHIN;
  const visibility = line.visible === false ? ", the page's document hidden (8v's watch checks every 60 s only while it is visible)" : line.visible === null ? ", the page's visibility not read" : "";
  (headerHeld ? notes : problems).push(
    `the line under the page header ${header === null ? `not there within ${LINE_WITHIN / 1000} s${visibility}` : `for "${header.change ?? "none"}"${header.text === words ? "" : ", NOT suspended's words"}, ${(header.ms / 1000).toFixed(1)} s after changed`}${headerHeld ? "" : ` (suspended's line within ${LINE_WITHIN / 1000} s was expected)`}`,
  );
  if (!line.menu) return void problems.push("the account menu did not open, so its line was not read");
  const inMenu = line.inMenu;
  const held = inMenu !== null && inMenu.change === "suspended" && inMenu.text === words;
  (held ? notes : problems).push(`the account menu's line ${inMenu === null ? "not there" : `for "${inMenu.change ?? "none"}"${inMenu.text === words ? "" : ", NOT suspended's words"}`}${held ? "" : " (suspended's line was expected)"}`);
}

/**
 * LM25's verdict (see lm25).
 * @param {import("./native-check-local.d.mts").Lm25Seen} seen
 * @returns {ProtectionVerdict}
 */
export function lm25Verdict(seen) {
  const { problems, notes } = diskSessionProblems(seen.session);
  if (problems.length === 0) {
    if (!seen.marked?.written || !seen.marked.found) problems.push(`the control: the copy's marker ${seen.marked === null ? "not written" : !seen.marked.written ? "could not be written" : "was not found in the web folder's files"}, so the scan is not shown to find it`);
    else notes.push("the control: the copy's marker written, and found in the web folder's files");
    if (!seen.kept?.loaded || (seen.keptFiles?.private ?? 0) === 0) problems.push(`the control: the picture ${describeDrawn(seen.kept)}, ${describeFiles(seen.keptFiles)}, where the Disk session keeps it`);
    else notes.push(`the control: the picture kept (${describeFiles(seen.keptFiles)})`);
    if (seen.folder === null) problems.push("the Disk session's web folder could not be told");
  }
  if (seen.claim !== null || seen.suspended !== null) {
    const claim = seen.claim;
    if (claim?.owned === true) notes.push("the folder claimed by the sign-in (8p)");
    else if (claim?.planted) notes.push("the folder claimed for the member once the session ended, as 8p's sign-in will (N14's way: until 8p a sign-in claims nothing)");
    else {
      const why = claim === null ? "not tried" : claim.owned === null ? "web-folder.json not read" : "web-folder.json did not read as a fresh folder's state";
      problems.push(`the folder could not be claimed for the member (${why}), so the next start would end the record and condemn no owned folder (start row 7)`);
    }
  }
  if (seen.suspended === null) {
    if (problems.length === 0) problems.push("the volume was not suspended");
  } else {
    (seen.suspended.ok ? notes : problems).push(acted(seen.suspended, "Suspend-BitLocker on the VHDX"));
    if (seen.suspended.ok) {
      if (!seen.relaunched?.attached) problems.push(`the next launch: ${describeLaunch(seen.relaunched)}`);
      else {
        const status = seen.status;
        const held = status !== null && status.blocked === null && status.copy === "memory" && status.reason === "suspended" && status.removed;
        (held ? notes : problems).push(`the next start: ${describeProtection(status)}${held ? "" : ', where copy "memory" for "suspended" with removed was expected'}`);
        (seen.gone?.gone ? notes : problems).push(`the old folder: ${seen.gone === null ? "not read" : seen.gone.gone ? `gone after ${(seen.gone.ms / 1000).toFixed(1)} s` : `still there after ${(seen.gone.ms / 1000).toFixed(0)} s`}`);
        (seen.pictures !== null && seen.pictures.private === 0 && seen.pictures.tmp === 0 ? notes : problems).push(`the pictures: ${describeFiles(seen.pictures)}`);
        if (seen.snapshot !== false) problems.push(seen.snapshot === null ? "the credential record could not be read" : "the credential record holds a snapshot");
        else notes.push("the credential record holds no snapshot");
        panelLines(seen.shown, seen.expected, problems, notes);
      }
      if (seen.volume === null) problems.push("the VHDX's files: not read");
      // Once the app has closed, a file that could not be read may hold the copy's marker (RV-X-A7).
      else (seen.volume.found === 0 && seen.volume.unreadable === 0 ? notes : problems).push(`the VHDX's files: ${seen.volume.said}`);
    }
  }
  if (seen.suspended !== null) (seen.resumed?.ok ? notes : problems).push(acted(seen.resumed, "Resume-BitLocker"));
  return protectionVerdict(problems, notes);
}

/**
 * LM25 (8ab, 8u): Disk to Memory at a start. From a reset: a Disk session (diskSessionOf); a marker
 * written into its copy, and found in the web folder's files (the control); the member's picture
 * shown and kept (the control); the web folder told; the app closed; the folder claimed for the
 * member as 8p's sign-in will (until 8p a sign-in claims nothing, and the next start would then end
 * the record and condemn no owned folder, start row 7: run 50538638294). Then Suspend-BitLocker on the
 * VHDX; a launch on the same folder: Memory for "suspended" with removed; the old folder gone within
 * OLD_FOLDER_GONE_WITHIN; no kept picture; no snapshot in the record; the panel not shown by itself,
 * and the account menu's Memory line for "suspended", which opens the panel for "suspended" with
 * removed and suspended's removed text (RV-E-B1: panelLines); the app closed, and the VHDX's files
 * scanned for the marker. Resume-BitLocker at the end, whatever happened.
 * @param {import("./native-check-local.d.mts").ProtectionContext} context
 */
export async function lm25(context) {
  const cleared = await context.reset();
  if (!cleared.ok) return { status: /** @type {const} */ ("fail"), detail: resetSaid(cleared) };
  /** @type {import("./native-check-local.d.mts").Lm25Seen} */
  const seen = {
    session: await diskSessionOf(context),
    marked: null,
    kept: null,
    keptFiles: null,
    folder: null,
    claim: null,
    suspended: null,
    relaunched: null,
    status: null,
    gone: null,
    pictures: null,
    snapshot: null,
    volume: null,
    resumed: null,
    shown: null,
    expected: null,
  };
  try {
    if (diskSessionOpened(seen.session)) {
      seen.marked = await context.markCopy();
      seen.kept = await context.picture();
      seen.keptFiles = await context.pictureFiles();
      seen.folder = context.webFolder();
    }
    await context.close();
    if (seen.folder !== null && seen.marked?.found) {
      seen.claim = await context.claimFolder();
      seen.suspended = await context.diskPass("Suspend");
      if (seen.suspended.ok) {
        seen.relaunched = await context.launch({ keep: true });
        if (seen.relaunched.attached) {
          seen.status = await context.status();
          seen.gone = await context.folderGone(seen.folder, OLD_FOLDER_GONE_WITHIN);
          seen.pictures = await context.pictureFiles();
          seen.snapshot = await context.hasSnapshot();
          const advice = await adviceTexts();
          seen.expected = advice === null ? null : { line: advice.line, removed: advice.removed("suspended", seen.status?.drive ?? null) };
          seen.shown = await context.protectionPanel();
        }
        await context.close();
        seen.volume = await context.scanVolume();
      }
    }
  } finally {
    if (seen.suspended !== null) seen.resumed = await context.diskPass("Resume");
  }
  return lm25Verdict(seen);
}

/**
 * LM26's verdict (see lm26).
 * @param {import("./native-check-local.d.mts").Lm26Seen} seen
 * @returns {ProtectionVerdict}
 */
export function lm26Verdict(seen) {
  const { problems, notes } = diskSessionProblems(seen.session);
  if (problems.length === 0) {
    if (!seen.first?.loaded || (seen.before?.private ?? 0) === 0) problems.push(`the control: the first picture ${describeDrawn(seen.first)}, ${describeFiles(seen.before)}, where the Disk session keeps it`);
    else notes.push(`the control: the first picture kept (${describeFiles(seen.before)})`);
    if (seen.folder === null) problems.push("the Disk session's web folder could not be told");
    if (seen.quiet !== null) (seen.quiet.quiet ? notes : problems).push(`${seen.quiet.quiet ? "a stale reading" : "NOT a stale reading"}: ${(seen.quiet.ms / 1000).toFixed(0)} s ${seen.quiet.quiet ? "with no request to the server" : "of waiting, the server asked within each stretch"}`);
  }
  if (seen.suspended === null) {
    if (problems.length === 0) problems.push("the volume was not suspended");
  } else {
    (seen.suspended.ok ? notes : problems).push(acted(seen.suspended, "Suspend-BitLocker on the VHDX"));
    if (seen.suspended.ok) {
      (seen.second?.loaded ? notes : problems).push(`a picture not yet kept, after the suspension: ${describeDrawn(seen.second)}`);
      const changed = seen.changed;
      const at = changed?.ms === null || changed === null ? null : (seen.second?.ms ?? 0) + changed.ms;
      const held = changed !== null && changed.status !== null && changed.status.changed && changed.status.reason === "suspended" && at !== null && at <= CHANGED_WITHIN;
      (held ? notes : problems).push(
        `changed: ${changed === null ? "not read" : `${describeProtection(changed.status)}${at === null ? ", never within its wait" : `, ${(at / 1000).toFixed(1)} s after the picture was asked`}`}${held ? "" : ` (changed for "suspended" within ${CHANGED_WITHIN / 1000} s was expected)`}`,
      );
      // Once native says changed, the page shows it at 8v's next check of the status (RV-E-B1).
      if (changed?.status?.changed) changedLines(seen.line, seen.expected, problems, notes);
      (seen.third?.loaded ? notes : problems).push(`a later picture: ${describeDrawn(seen.third)}`);
      const same = seen.after !== null && seen.before !== null && seen.after.private === seen.before.private && seen.after.tmp === 0;
      (same ? notes : problems).push(`after both: ${describeFiles(seen.after)}${same ? " (no new file)" : `, where ${describeFiles(seen.before)} before them`}`);
      if (seen.snapshot !== false) problems.push(seen.snapshot === null ? "the credential record could not be read" : "the credential record holds a snapshot");
      else notes.push("the credential record holds no snapshot");
      if (held) {
        // Once changed, the web folder's crash reports are deleted as Memory's are (RV-G2-C1).
        const crash = seen.crash;
        const gone = crash !== null && crash.crashed && crash.appeared !== null && crash.gone !== null && crash.gone <= CRASH_GONE_WITHIN && crash.outside === 0;
        (gone ? notes : problems).push(`a renderer crash after changed: ${describeCrash(crash)}${gone ? "" : `, where a dump appears and is gone within ${CRASH_GONE_WITHIN / 1000} s`}`);
      }
    }
    (seen.resumed?.ok ? notes : problems).push(acted(seen.resumed, "Resume-BitLocker"));
    if (seen.resumed?.ok) {
      if (!seen.relaunched?.attached) problems.push(`the relaunch: ${describeLaunch(seen.relaunched)}`);
      else {
        (diskStart(seen.back) ? notes : problems).push(`the relaunch: ${describeProtection(seen.back)}`);
        (seen.kept ? notes : problems).push(`the folder ${seen.kept ? "kept" : "NOT kept"}`);
      }
    }
  }
  return protectionVerdict(problems, notes);
}

/**
 * LM26 (8ab, 8u): a change mid-session. From a reset: a Disk session (diskSessionOf); the member's
 * picture shown and kept (the control); the web folder told; a wait past READING_FRESH_FOR with no
 * request to the server (quiet), so that the next write renews the reading. Then Suspend-BitLocker
 * on the VHDX; a picture not yet kept, after which `changed` must come for "suspended" within
 * CHANGED_WITHIN; once changed, the line under the page header for "suspended" within LINE_WITHIN,
 * and the account menu's (RV-E-B1: changedLines); a later picture; neither picture leaves a file; no
 * snapshot in the record; once changed, a renderer crash (Page.crash), whose dump in the web folder
 * must be gone within CRASH_GONE_WITHIN (RV-G2-C1); the app closed.
 * Resume-BitLocker, whatever happened; a launch on the same folder: Disk, the folder kept.
 * @param {import("./native-check-local.d.mts").ProtectionContext} context
 */
export async function lm26(context) {
  const cleared = await context.reset();
  if (!cleared.ok) return { status: /** @type {const} */ ("fail"), detail: resetSaid(cleared) };
  /** @type {import("./native-check-local.d.mts").Lm26Seen} */
  const seen = {
    session: await diskSessionOf(context),
    first: null,
    before: null,
    folder: null,
    quiet: null,
    suspended: null,
    second: null,
    changed: null,
    third: null,
    after: null,
    snapshot: null,
    crash: null,
    resumed: null,
    relaunched: null,
    back: null,
    kept: null,
    line: null,
    expected: null,
  };
  try {
    if (diskSessionOpened(seen.session)) {
      seen.first = await context.picture();
      seen.before = await context.pictureFiles();
      seen.folder = context.webFolder();
      if (seen.first.loaded && seen.before.private > 0) {
        seen.quiet = await context.quiet(STALE_AFTER);
        seen.suspended = await context.diskPass("Suspend");
        if (seen.suspended.ok) {
          seen.second = await context.picture();
          seen.changed = await context.waitStatus((status) => status.changed && status.reason === "suspended", CHANGED_WITHIN);
          if (seen.changed.status?.changed) {
            const advice = await adviceTexts();
            seen.expected = advice === null ? null : { changed: advice.changed("suspended") };
            seen.line = await context.changedLine(LINE_WITHIN);
          }
          seen.third = await context.picture();
          seen.after = await context.pictureFiles();
          seen.snapshot = await context.hasSnapshot();
          if (seen.changed.status?.changed) seen.crash = await context.crashPage({ until: "gone", within: CRASH_GONE_WITHIN });
        }
      }
    }
    await context.close();
  } finally {
    if (seen.suspended !== null) seen.resumed = await context.diskPass("Resume");
  }
  if (seen.resumed?.ok && seen.folder !== null) {
    seen.relaunched = await context.launch({ keep: true });
    if (seen.relaunched.attached) {
      seen.back = await context.status();
      seen.kept = context.webFolder() === seen.folder && context.folderThere(seen.folder);
    }
    await context.close();
  }
  return lm26Verdict(seen);
}

// ---- LM24 ----
/**
 * Watches the dumps a renderer crash leaves inside the web folder (the harness's crashPage): `count`
 * read at once and every CRASH_POLL_EVERY after, each time counted from the crash. With "gone" it
 * stops once the dump that appeared has gone, or at `within`; with "stays", `within` after the dump
 * appeared, or once it went. Either stops once no dump has appeared within CRASH_SEEN_WITHIN. When
 * the dump appeared and went (null for never), and the most it saw at once.
 * @param {{ count: () => number, now?: () => number, sleep?: (ms: number) => Promise<void> }} io
 * @param {{ until: "gone" | "stays", within: number }} options
 * @returns {Promise<{ appeared: number | null, gone: number | null, most: number }>}
 */
export async function watchCrash({ count, now = Date.now, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }, { until, within }) {
  const started = now();
  /** @type {number | null} */
  let appeared = null;
  /** @type {number | null} */
  let gone = null;
  let most = 0;
  for (;;) {
    const at = now() - started;
    const dumps = count();
    most = Math.max(most, dumps);
    if (appeared === null && dumps > 0) appeared = at;
    else if (appeared !== null && gone === null && dumps === 0) gone = at;
    if (appeared === null) {
      if (at >= CRASH_SEEN_WITHIN) break;
    } else if (until === "gone" ? gone !== null || at >= within : gone !== null || at >= appeared + within) break;
    await sleep(CRASH_POLL_EVERY);
  }
  return { appeared, gone, most };
}

/** A page crash, for a detail. @param {import("./native-check-local.d.mts").PageCrash | null} crash */
const describeCrash = (crash) =>
  crash === null
    ? "not crashed"
    : !crash.crashed
      ? "the renderer did not crash"
      : `a dump ${crash.appeared === null ? "never appeared" : `appeared after ${(crash.appeared / 1000).toFixed(1)} s`}${crash.gone === null ? "" : `, gone after ${(crash.gone / 1000).toFixed(1)} s`}; ${crash.inside} inside the web folder at most, ${crash.outside} outside it`;

/**
 * LM24's verdict (see lm24).
 * @param {import("./native-check-local.d.mts").Lm24Seen} seen
 * @returns {ProtectionVerdict}
 */
export function lm24Verdict(seen) {
  /** @type {string[]} */
  const problems = [];
  /** @type {string[]} */
  const notes = [];
  const disk = seen.disk;
  if (disk === null || !disk.launched?.attached) problems.push(`the Disk launch: ${describeLaunch(disk?.launched ?? null)}`);
  else {
    (diskStart(disk.status) ? notes : problems).push(`the Disk start: ${describeProtection(disk.status)}`);
    const crash = disk.crash;
    const stayed = crash !== null && crash.crashed && crash.appeared !== null && crash.gone === null && crash.inside > 0 && crash.outside === 0;
    (stayed ? notes : problems).push(`the Disk renderer crash: ${describeCrash(crash)}${stayed ? `; it stayed ${CRASH_STAYS_FOR / 1000} s` : ", where its report stays inside the web folder"}`);
  }
  if (seen.removed === null || !seen.removed.ok) problems.push(acted(seen.removed, "the access path removed"));
  else {
    const memory = seen.memory;
    if (memory === null || !memory.launched?.attached) problems.push(`the Memory launch: ${describeLaunch(memory?.launched ?? null)}`);
    else {
      (memoryOff(memory.status) ? notes : problems).push(`the Memory start: ${describeProtection(memory.status)}`);
      if (memory.signedIn?.status !== 200) problems.push(`the Memory session: ${describeSignIn(memory.signedIn)}`);
      else if (memory.written === null || STORE_MARKERS.some((store) => memory.written?.stores[store] !== true)) problems.push("the Memory session's markers were not all written");
      const crash = memory.crash;
      const switched = CRASH_SWITCH !== null;
      const held =
        crash !== null && crash.crashed && crash.outside === 0 && (switched ? crash.appeared === null : crash.appeared !== null && crash.gone !== null && crash.gone <= CRASH_GONE_WITHIN);
      (held ? notes : problems).push(
        `the Memory renderer crash: ${describeCrash(crash)}${held ? "" : switched ? `, where with ${CRASH_SWITCH} no dump appears` : `, where a dump appears and is gone within ${CRASH_GONE_WITHIN / 1000} s`}`,
      );
      if (!memory.closed?.exited) problems.push(`the Memory session's exit: ${memory.closed === null ? "not asked" : "not every process exited"}`);
      const after = memory.after;
      if (after === null) problems.push("after exit: nothing was read");
      else {
        if (after.dumps > 0) problems.push(`after exit: ${after.dumps} crash dump(s) in the app's folder`);
        (after.markers.found === 0 && after.markers.unreadable === 0 ? notes : problems).push(`after exit: ${after.markers.said}`);
      }
    }
  }
  const shell = seen.shell;
  if (shell === null || shell.crash === null) notes.push(`the shell's crash (recorded, never failing the row): not done${shell === null ? "" : ` (${describeLaunch(shell.launched)}; ${describeSignIn(shell.signedIn)})`}`);
  else {
    const crash = shell.crash;
    notes.push(
      `the shell's crash (recorded, never failing the row): a thread at address 0 started: ${flag(crash.started)}; the shell exited: ${flag(crash.exited)}; a new file in CrashDumps or the WER queues: ${flag(crash.files > 0)}; a marker in them: ${flag(crash.marker)}`,
    );
  }
  if (seen.added === null || !seen.added.ok) problems.push(acted(seen.added, "the access path added back"));
  return protectionVerdict(problems, notes);
}

/**
 * LM24 (8ab; encryption-gate.md §3.4): crash reports. From a reset, with the access path in place:
 * a Disk launch, a renderer crash (Page.crash over the DevTools protocol), whose report must stay
 * inside the web folder (CRASH_STAYS_FOR); the app closed. From a reset, the access path removed: a
 * Memory launch, a new member signed in, the page's markers written, a renderer crash, the
 * crash-report folder read every CRASH_POLL_EVERY: a dump appears, then is gone within
 * CRASH_GONE_WITHIN; the app closed; no dump and no marker after exit. From a reset, a Memory launch
 * signed in with a picture shown: the shell crashed by a thread at address 0, and what appeared in
 * CrashDumps and the WER queues recorded. A reset and the access path added back at the end,
 * whatever happened.
 * @param {import("./native-check-local.d.mts").ProtectionContext} context
 */
export async function lm24(context) {
  const cleared = await context.reset();
  if (!cleared.ok) return { status: /** @type {const} */ ("fail"), detail: resetSaid(cleared) };
  /** @type {import("./native-check-local.d.mts").Lm24Seen} */
  const seen = { disk: null, removed: null, memory: null, shell: null, added: null };
  /** Why the row stopped at a reset, if it did. @type {string | null} */
  let stopped = null;
  try {
    const disk = { launched: await context.launch(), status: /** @type {ProtectionStatus | null} */ (null), crash: /** @type {import("./native-check-local.d.mts").PageCrash | null} */ (null) };
    seen.disk = disk;
    if (disk.launched.attached) {
      disk.status = await context.status();
      disk.crash = await context.crashPage({ until: "stays", within: CRASH_STAYS_FOR });
    }
    await context.close();
    const between = await context.reset();
    if (!between.ok) stopped = resetSaid(between);
    else seen.removed = await context.diskPass("RemovePath");
    if (seen.removed?.ok) {
      /** @type {NonNullable<import("./native-check-local.d.mts").Lm24Seen["memory"]>} */
      const memory = { launched: await context.launch(), status: null, signedIn: null, written: null, crash: null, closed: null, after: null };
      seen.memory = memory;
      if (memory.launched.attached) {
        memory.status = await context.status();
        memory.signedIn = await context.signIn();
        if (memory.signedIn.status === 200 && (await context.openApp())?.opened) memory.written = await context.writeMarkers();
        memory.crash = await context.crashPage({ until: "gone", within: CRASH_GONE_WITHIN });
      }
      memory.closed = await context.close();
      memory.after = await context.observe();
      const again = await context.reset();
      if (again.ok) {
        /** @type {NonNullable<import("./native-check-local.d.mts").Lm24Seen["shell"]>} */
        const shell = { launched: await context.launch(), signedIn: null, crash: null };
        seen.shell = shell;
        if (shell.launched.attached) {
          shell.signedIn = await context.signIn();
          if (shell.signedIn.status === 200 && (await context.openApp())?.opened) await context.picture();
          shell.crash = await context.crashShell();
        }
        await context.close();
      }
    }
  } finally {
    await context.reset();
    seen.added = await context.diskPass("AddPath");
  }
  const verdict = lm24Verdict(seen);
  return stopped === null ? verdict : { status: /** @type {const} */ ("fail"), detail: `${stopped}; ${verdict.detail}` };
}

// ---- The calibration of LM23 and LM24 (once, from a throwaway build; never merged) ----
/*
  PLAN-phase8 8w's calibration (encryption-gate.md §7.4): a throwaway commit on
  2.0/windows-check/p8-calibration-memory builds a shell that reads CALIBRATION_VARIABLE at its
  start: "off" turns off `.incognito`, the InPrivate check's enforcement (its log line kept) and the
  crash deletion; "enforce" turns off `.incognito` only; "on" (or nothing) leaves everything on. It
  appends CALIBRATION_ARGUMENTS to its web view's browser arguments, for the crash switches. The
  native check's --calibration runs, in step A, C1 (everything off: LM23's markers must reach the
  disk, and the file that held each is recorded; LM24's dump must appear and stay), the crash
  switches' measurements and the wide scan; in step B, C2 (InPrivate off, the enforcement on: the
  start blocked, no marker) and C3 (everything on: LM23 and LM24 must pass).
*/
/** The variable the throwaway build reads: "off", "enforce" or "on". */
export const CALIBRATION_VARIABLE = /** @type {const} */ ("UNIIVERSE_CALIBRATION");
/** The variable whose switches the throwaway build appends to its web view's browser arguments. */
export const CALIBRATION_ARGUMENTS = /** @type {const} */ ("UNIIVERSE_CALIBRATION_ARGS");
/** The crash switches the calibration measures, in order (encryption-gate.md §3.4). */
export const CRASH_SWITCHES = Object.freeze(/** @type {const} */ (["--disable-crash-reporter", "--disable-breakpad"]));
/** The calibration's own checks, by step (LM23 and LM24 run in step B as C3). */
export const CALIBRATION_CHECKS = Object.freeze({
  off: Object.freeze({
    name: "the calibration, C1 (a throwaway build: InPrivate, its enforcement and the crash deletion off): LM23's markers reach the disk, the file that held each recorded, a store whose marker never does recorded; LM24's dump appears and stays",
    step: /** @type {const} */ ("A"),
  }),
  switches: Object.freeze({
    name: "the calibration, the crash switches (--disable-crash-reporter, then --disable-breakpad, each with a renderer crash): a dump anywhere, and the app still running, recorded",
    step: /** @type {const} */ ("A"),
  }),
  wide: Object.freeze({
    name: "the calibration, the wide scan: every file on C: and D: written since the run started, except the job's workspace, the page file and the local server's database, its markers' holders recorded",
    step: /** @type {const} */ ("A"),
  }),
  enforced: Object.freeze({
    name: "the calibration, C2 (InPrivate off, its enforcement on): the start blocked for protection (with no record the status stays none, and the block shows at the sign-in), the sign-in refused as protection, nothing sent and no marker written",
    step: /** @type {const} */ ("B"),
  }),
});

/**
 * The names of a calibration step's checks, in the order they run: in step B, C2 and then LM23
 * and LM24 with everything on (C3).
 * @param {"A" | "B"} step
 * @returns {string[]}
 */
export function calibrationChecksOf(step) {
  const own = Object.values(CALIBRATION_CHECKS)
    .filter((check) => check.step === step)
    .map((check) => check.name);
  return step === "B" ? [...own, LOCAL_CHECKS.lm23.name, LOCAL_CHECKS.lm24.name] : own;
}

/**
 * A scan's holders, by marker: each file as its place and its path under it (at most five).
 * @param {import("./native-check-local.d.mts").Holders} holders
 * @param {string} none what a marker held by no file says
 */
function describeHolders(holders, none) {
  return Object.entries(holders)
    .map(([name, files]) => {
      if (files.length === 0) return `${name}: ${none}`;
      const named = files.slice(0, 5).map((file) => `${file.place}\\${file.path}`);
      return `${name}: ${files.length} file(s): ${named.join(", ")}${files.length > 5 ? `, and ${files.length - 5} more` : ""}`;
    })
    .join("; ");
}

/**
 * C1's verdict: the throwaway build with everything off must let LM23's markers reach the disk
 * (else the scan is not shown to find them), each holder recorded, a store held by no file recorded
 * (the protection record then drops its claim for it); and LM24's dump appears and stays.
 * @param {import("./native-check-local.d.mts").CalibrationOffSeen} seen
 * @returns {ProtectionVerdict}
 */
export function calibrationOffVerdict(seen) {
  /** @type {string[]} */
  const problems = [];
  /** @type {string[]} */
  const notes = [];
  (seen.removed.ok ? notes : problems).push(acted(seen.removed, "the access path removed"));
  if (!seen.launched?.attached) problems.push(`the launch: ${describeLaunch(seen.launched)}`);
  else {
    const status = seen.status;
    const memory = status !== null && status.blocked === null && status.copy === "memory";
    (memory ? notes : problems).push(`the start: ${describeProtection(status)}${memory ? "" : ', where copy "memory", not blocked (the enforcement off) was expected'}`);
    if (seen.signedIn?.status !== 200) problems.push(describeSignIn(seen.signedIn));
    if (seen.written === null) problems.push("the markers: not written");
    else notes.push(`markers written: ${STORE_MARKERS.filter((store) => seen.written?.stores[store] === true).join(", ") || "none"}; the page's OPFS write ${seen.written.opfsPage ?? "gave nothing"}, the other document's ${seen.written.opfsOutside ?? "gave nothing"}`);
    const crash = seen.crash;
    const stayed = crash !== null && crash.crashed && crash.appeared !== null && crash.gone === null;
    (stayed ? notes : problems).push(stayed && crash ? `the renderer crash: the dump appeared after ${((crash.appeared ?? 0) / 1000).toFixed(1)} s and stayed` : `the renderer crash: ${describeCrash(crash)}, where its dump appears and stays`);
  }
  if (!seen.closed?.exited) problems.push(`the exit: ${seen.closed === null ? "not asked" : "not every process exited"}`);
  if (seen.dumps === null || seen.dumps === 0) problems.push(`after exit: ${seen.dumps === null ? "the dumps not counted" : "no dump in the app's folder"}`);
  else notes.push(`after exit: ${seen.dumps} dump(s) in the app's folder`);
  if (seen.holders === null) problems.push("the holders: not read");
  else {
    const reached = STORE_MARKERS.filter((store) => (seen.holders?.[store]?.length ?? 0) > 0);
    if (reached.length === 0) problems.push("no store's marker reached the disk with InPrivate off: the scan is not shown to find one");
    notes.push(`the holders: ${describeHolders(seen.holders, "never on disk (the record drops its claim for it)")}`);
  }
  return protectionVerdict(problems, notes);
}

/**
 * The crash switches' measurements: each launch with its switch and a renderer crash, a dump
 * anywhere and the app still running, recorded. A switch is a candidate when no dump appeared and
 * the app kept running. Fails only when a measurement could not be made.
 * @param {readonly import("./native-check-local.d.mts").CalibrationSwitchSeen[]} seen
 * @returns {ProtectionVerdict}
 */
export function calibrationSwitchesVerdict(seen) {
  /** @type {string[]} */
  const problems = [];
  /** @type {string[]} */
  const notes = [];
  for (const each of seen) {
    if (!each.launched?.attached) problems.push(`${each.name}: ${describeLaunch(each.launched)}`);
    else if (each.crash === null || !each.crash.crashed || each.dumps === null || each.alive === null) problems.push(`${each.name}: ${describeCrash(each.crash)}; not measured`);
    else {
      const candidate = each.dumps === 0 && each.alive;
      notes.push(`${each.name}: ${each.dumps === 0 ? "no dump anywhere" : `a dump (${each.dumps})`}, the app ${each.alive ? "still running" : "NOT running"}: ${candidate ? "a candidate" : "not a candidate"}`);
    }
  }
  if (seen.length === 0) problems.push("no switch measured");
  return protectionVerdict(problems, notes);
}

/**
 * C2's verdict: with InPrivate off and its enforcement on, the start is blocked (protection), the
 * sign-in refused as protection, and no sign-in reaches the server: nothing of a member comes, so
 * no marker is written. The shell's status waits for the start's checks only when a live or ended
 * record exists (commands.rs, status); with none it answers none at once, so a fresh start reads
 * none with copy "memory" and the block shows at the sign-in (calibration run 50530357965).
 * @param {import("./native-check-local.d.mts").CalibrationEnforcedSeen} seen
 * @returns {ProtectionVerdict}
 */
export function calibrationEnforcedVerdict(seen) {
  /** @type {string[]} */
  const problems = [];
  /** @type {string[]} */
  const notes = [];
  (seen.removed.ok ? notes : problems).push(acted(seen.removed, "the access path removed"));
  if (!seen.launched?.attached) problems.push(`the launch: ${describeLaunch(seen.launched)}`);
  else {
    const status = seen.status;
    const fresh = status !== null && status.state === "none" && status.blocked === null && status.copy === "memory";
    if (status?.blocked === "protection") notes.push(`the start: ${describeProtection(status)}`);
    else if (fresh) notes.push(`the start: ${describeProtection(status)}; no record, so no blocked state: the block shows at the sign-in`);
    else problems.push(`the start: ${describeProtection(status)}, where blocked (protection), or with no record none and copy "memory", was expected`);
    (seen.signedIn !== null && seen.signedIn.status === null && seen.signedIn.kind === "protection" ? notes : problems).push(describeSignIn(seen.signedIn));
    (seen.sent === 0 ? notes : problems).push(`${seen.sent} sign-in request(s) reached the server`);
  }
  return protectionVerdict(problems, notes);
}

/**
 * The wide scan's verdict: what it read, and its markers' holders by place. Fails when it read
 * nothing, or stopped at its deadline (then not every file was read).
 * @param {import("./native-check-local.d.mts").WideScanSeen} seen
 * @returns {ProtectionVerdict}
 */
export function wideScanVerdict(seen) {
  const read = `${seen.files} file(s) written since the run started read (${seen.older} older left out, ${seen.unreadable} could not be read)${seen.unfinished ? "; it stopped at its deadline, unfinished" : ""}`;
  const holders = `the holders: ${describeHolders(seen.holders, "none")}`;
  if (seen.files === 0) return { status: "fail", detail: `${read}: nothing was read` };
  return { status: seen.unfinished ? "fail" : "pass", detail: `${read}; ${holders}` };
}

// ---- LM0 -----------------------------------------------------------------------------------------
/**
 * Whether the app is signed in, from the shell's session_status: phase 8's names the session's
 * state (src-tauri/src/commands.rs, SessionState: none, newer, ended, live), and only live is signed
 * in. Phase 7's signedIn, which LM0 read before the lanes met (8c beside 8k), is not given any more:
 * anything without a state is unknown (null), which LM0 fails.
 * @param {unknown} status
 * @returns {boolean | null}
 */
export function signedInOf(status) {
  if (typeof status !== "object" || status === null || !("state" in status) || typeof status.state !== "string") return null;
  return status.state === "live";
}

/** @param {import("./native-check-local.d.mts").MachineState} state */
const isClear = (state) => state.processes === 0 && !state.folder && state.credentials === 0 && state.authFailures === 0;
/** @param {import("./native-check-local.d.mts").MachineState} state */
const describeState = (state) =>
  `${state.processes} of the app's processes, its data folder ${state.folder ? "there" : "not there"}, ${state.credentials} credential(s) naming the identifier, ${state.authFailures} row(s) of auth_failures`;

/** Why /login cannot render where the web view has no origin-private file system. */
const NO_OPFS = "this web view has no origin-private file system (WebKitGTK), so the app's start stops at its unsupported screen until 8s; /login renders in WebView2";

/**
 * LM0's /login: opened at its address, a new document where the app starts again, then read until
 * it is at /login with a heading, `within` ms at most. The release build's start goes to /public
 * with nobody signed in (the release check's start check; Desktop run 50467563795), so /login is
 * opened, not waited for. What was read last when it never came (null if nothing could be read); a
 * skip with its reason, opening nothing, where the web view has no origin-private file system.
 * @param {import("./native-check-local.d.mts").LoginPage} page
 * @param {{ within?: number, every?: number }} [options]
 */
export async function openLogin(page, { within = 60_000, every = 500 } = {}) {
  if (!(await page.opfs())) return { skip: NO_OPFS };
  await page.open("/login");
  const now = page.now ?? Date.now;
  const by = now() + within;
  /** @type {{ path: string, heading: string | null } | null} */
  let seen = null;
  while (now() < by) {
    // A script cannot run in a document that is still loading: read again.
    const read = await page.read().catch(() => null);
    if (read) {
      seen = read;
      if (read.path === "/login" && read.heading) return read;
    }
    await page.sleep(every);
  }
  return seen;
}

/**
 * LM0 (PLAN-phase8 8w's table; 8c): the app starts against the local server; /login renders; the
 * reset and the recording work. Through `context` (native-check.mjs's local harness):
 * - a reset, after which the machine is clear: none of the app's processes, no data folder, no
 *   credential naming the identifier, no row of auth_failures;
 * - the app started (on Windows attached, K8), /login opened: its heading "Sign in" (where the start
 *   cannot render it, WebKitGTK without OPFS until 8s, the check is skipped with that reason if all
 *   else passed);
 * - a sign-in with a synthetic member's username and a wrong password: refused (401, signed out),
 *   nothing stored (no credential), and recorded as it went: one POST /api/desktop/session, with the
 *   User-Agent and no Authorization or Cookie header, its status the one the page got;
 * - a credential and a row of auth_failures planted, the app still running and its data folder made;
 *   then a reset, after which the machine is clear again: the reset ended the app, removed its
 *   folder, deleted the credential and cleared the row, as the machine reads after it (never only
 *   what the reset says of itself).
 * Its verdict and detail: counts and booleans, no path, no username.
 * @param {import("./native-check-local.d.mts").LocalContext} context
 * @returns {Promise<{ status: "pass" | "fail" | "skip", detail: string }>}
 */
export async function lm0(context) {
  const notes = [];
  const problems = [];
  const first = await context.reset();
  if (!first.ok) return { status: "fail", detail: first.refused ? `the reset refused: ${first.refused}` : `the first reset left something: ${describeReset(first)}` };
  const clean = await context.state();
  if (!isClear(clean)) problems.push(`after the first reset: ${describeState(clean)}`);
  await context.start();
  const mark = context.requests().length;
  const login = await context.login();
  let skipped = null;
  if (login && "skip" in login) {
    skipped = login.skip;
    notes.push(`/login: not rendered here (${login.skip})`);
  } else if (login && login.path === "/login" && login.heading === "Sign in") notes.push('/login: the heading "Sign in"');
  else problems.push(`/login: ${login ? `the page at ${login.path}, its heading ${login.heading === null ? "none" : `"${login.heading}"`}` : "no page within its wait"}`);
  const answer = await context.signInRefused();
  const afterSignIn = await context.state();
  const signIns = context
    .requests()
    .slice(mark)
    .filter((request) => request.method === "POST" && request.path === "/api/desktop/session");
  const headers = signIns[0]?.requestHeaders.map((name) => name.toLowerCase()) ?? [];
  const asWent = signIns.length === 1 && headers.includes("user-agent") && !headers.includes("authorization") && !headers.includes("cookie") && signIns[0]?.status === answer.status;
  if (answer.status !== 401 || answer.signedIn !== false) problems.push(`the wrong sign-in: status ${answer.status ?? "none"}, signed in ${answer.signedIn}`);
  if (afterSignIn.credentials !== 0) problems.push(`the wrong sign-in stored something: ${afterSignIn.credentials} credential(s)`);
  const recorded = `the recording: ${signIns.length} POST /api/desktop/session${
    signIns.length ? `, with the User-Agent ${headers.includes("user-agent") ? "yes" : "NO"}, Authorization ${headers.includes("authorization") ? "YES" : "no"}, Cookie ${headers.includes("cookie") ? "YES" : "no"}, status ${signIns[0]?.status ?? "none"} (the page got ${answer.status ?? "none"})` : ""
  }`;
  (asWent ? notes : problems).push(recorded);
  await context.plant();
  const made = await context.state();
  if (made.processes === 0 || !made.folder || made.credentials === 0 || made.authFailures === 0) problems.push(`before the second reset, not everything a reset clears was there: ${describeState(made)}`);
  const last = await context.reset();
  const after = await context.state();
  if (!last.ok || !isClear(after)) problems.push(`after the second reset: ${describeState(after)} (${describeReset(last)})`);
  else notes.push(`before the second reset ${describeState(made)}; ${describeReset(last)}; after it the machine read clear`);
  const detail = [...problems, ...notes].join("; ");
  return { status: problems.length ? "fail" : skipped ? "skip" : "pass", detail };
}

// ---- LM19 ----------------------------------------------------------------------------------------
/** @param {import("./native-check-local.d.mts").RecordedRequest[]} requests @param {number} from */
const signInsSince = (requests, from) => requests.slice(from).filter((request) => request.method === "POST" && request.path === "/api/desktop/session").length;
/** @param {{ status: number | null, kind: string | null }} answer */
const describeAnswer = (answer) => (answer.status !== null ? `answered ${answer.status}` : answer.kind !== null ? `refused as ${answer.kind}` : "gave nothing");

/**
 * LM19 (PLAN-phase8 8o, F1; local-protection.md §3.3): the web view runs only on the folder the app
 * chose, and nothing of a session is made anywhere else. Through `context` (native-check.mjs's local
 * harness, on Windows):
 * - a reset, then a launch with WEBVIEW2_USER_DATA_FOLDER at a folder of the check's own, its session
 *   attached at the DevTools port under that folder: the shell's folder check finds the web view
 *   elsewhere, so a sign-in with the normal member's password is refused as `dataFolder`, and no
 *   sign-in reaches the server (the recording holds none);
 * - a reset, then an attached launch on the app's own folder (K8): its web view runs on the folder
 *   web-folder.json names (its EBWebView there), the folder check finds it the app's own, and the same
 *   sign-in goes to the server, one request to the sign-in route, and an HTTP answer comes back
 *   (sign_in sends nothing unless the check gave `own`). What the server answered is said, not
 *   judged: that is LM0's and 8g's (the phase branch has no sign-in route before 8g, so 404);
 * - a reset at the end, so the next check starts on a clean machine.
 * The folder check's own line is a debug build's only (web_folder.rs, note), so the release shell's
 * WebDriver build shows its result by what sign_in does. Its verdict and detail: kinds, counts and
 * booleans, no path, no username. Passed on Windows, in the disk pass, in Desktop run 50491256595
 * (19 Dec 2026, at 92a96e5), its attached sign-in answered 404 there (no sign-in route before 8g).
 * @param {import("./native-check-local.d.mts").Lm19Context} context
 * @returns {Promise<{ status: "pass" | "fail", detail: string }>}
 */
export async function lm19(context) {
  const notes = [];
  const problems = [];
  const first = await context.reset();
  if (!first.ok) return { status: "fail", detail: first.refused ? `the reset refused: ${first.refused}` : `the first reset left something: ${describeReset(first)}` };
  const elsewhere = await context.startElsewhere();
  if (!elsewhere.attached) problems.push(`the launch with WEBVIEW2_USER_DATA_FOLDER: no session attached (${elsewhere.why ?? "no reason given"})`);
  else {
    const mark = context.requests().length;
    const answer = await context.signIn();
    const sent = signInsSince(context.requests(), mark);
    const said = `the launch with WEBVIEW2_USER_DATA_FOLDER: its sign-in ${describeAnswer(answer)}, with ${sent} sign-in request(s) recorded`;
    (answer.status === null && answer.kind === "dataFolder" && sent === 0 ? notes : problems).push(said);
  }
  await context.end();
  const between = await context.reset();
  if (!between.ok) problems.push(`the reset after it: ${describeReset(between)}`);
  await context.start();
  const own = context.ownFolder();
  const mark = context.requests().length;
  const answer = await context.signIn();
  const sent = signInsSince(context.requests(), mark);
  const said = `the attached launch: its web view on the folder web-folder.json names ${own ? "yes" : "NO"}; its sign-in ${describeAnswer(answer)}, with ${sent} sign-in request(s) recorded`;
  (own && answer.kind === null && answer.status !== null && sent === 1 ? notes : problems).push(said);
  await context.end();
  const last = await context.reset();
  if (!last.ok) problems.push(`the last reset: ${describeReset(last)}`);
  return { status: problems.length ? "fail" : "pass", detail: [...problems, ...notes].join("; ") };
}

// ---- 8p: the identity changes (LM13-LM17, LM21-LM21c) --------------------------------------------
/*
  PLAN-phase8 8p (K2, K3; local-protection.md §3.4-3.5, F3-F6): a sign-out, a member switch and an
  ended account each write a new folder, change the record, move the pictures and restart the app;
  the restarted process sends the pending end, sweeps the old folder and empties the trash. These
  checks drive the release shell's WebDriver build through `context` (native-check.mjs's local
  harness, on Windows, in the disk pass): sign-ins through the page's own form; LM13's sign-out
  through the account menu's Sign out, as a member signs out (8u: the page takes the form's submit
  and signs out through native), the others' through the page's own invoke, which gives the reply
  they compare. Each starts from a reset and ends with one; its
  verdict and detail are counts, kinds and booleans, never a path, a username or a token.
  LM13 through the account menu passed on Windows, in the disk pass, in Desktop run 50549440525
  (19 Dec 2026, at 5455525), with LM14-LM17 and LM21-LM21c (local mode B, 9 of 9).
*/
/** By when an identity change's restart must bring a new process (LM13's 15 s). */
export const RESTART_WITHIN = 15_000;
/** By when the old folder must be gone once the app restarted (LM13's 60 s). */
export const FOLDER_GONE_WITHIN = 60_000;
/** By when the restarted process must have told the server (its pending end, sent after the window). */
export const SERVER_TOLD_WITHIN = 30_000;
/** LM15's interrupted sign-outs: how many, and the longest wait before the interruption (ms). */
export const INTERRUPTIONS = Object.freeze({ count: 10, longest: 400 });
/**
 * LM15's cut switch (RV-F2-1): the shell's own (src-tauri/src/commands.rs: CUT_VARIABLE, CUT_EXIT_CODE and cut_step),
 * compiled only into the WebDriver builds (scripts/webdriver-build.mjs, CUT_FEATURE). A launch with the variable set to
 * a step stops after that step of an identity change, exiting at once with the code, as a process cut there would stop.
 */
export const CUT_VARIABLE = "UNIIVERSE_CUT_AFTER";
/** The exit code of a process the cut switch stopped. */
export const CUT_EXIT_CODE = 86;
/** The steps the switch can stop after, in the order of an identity change (local-protection §3.5). */
export const CUT_STEPS = Object.freeze(/** @type {const} */ (["state", "record", "pictures"]));
/** By when a sign-out cut at its step must have ended the process. */
export const CUT_WITHIN = 30_000;

/**
 * The environment of a launch: `env` with no cut switch, in any case (Windows does not tell cases apart), and with `cut`
 * the switch at that step.
 * @param {Record<string, string | undefined>} env
 * @param {import("./native-check-local.d.mts").CutStep | null} cut
 * @returns {Record<string, string | undefined>}
 */
export function cutEnvironment(env, cut) {
  if (cut !== null && !CUT_STEPS.includes(cut)) throw new Error(`no step of an identity change is named ${JSON.stringify(cut)}`);
  const kept = Object.fromEntries(Object.entries(env).filter(([key]) => key.toUpperCase() !== CUT_VARIABLE));
  return cut === null ? kept : { ...kept, [CUT_VARIABLE]: cut };
}

/**
 * web-folder.json's fields as the checks compare them: the folder's id, the owner's tag and the
 * notice. Null for a state that does not read as format 1 (webFolderState's rules are the shell's;
 * this reads only what the checks compare).
 * @param {string | null} text
 * @returns {import("./native-check-local.d.mts").WebState | null}
 */
export function webState(text) {
  if (text === null) return null;
  try {
    const state = JSON.parse(text);
    if (!state || typeof state !== "object" || state.format !== 1 || typeof state.folder !== "string") return null;
    return { folder: state.folder, owner: typeof state.owner === "string" ? state.owner : null, notice: typeof state.notice === "string" ? state.notice : null };
  } catch {
    return null;
  }
}

/** A check's outcome as it goes: what passed and what did not, in order. */
function tally() {
  /** @type {string[]} */
  const notes = [];
  /** @type {string[]} */
  const problems = [];
  return {
    problems,
    /** Notes `said` as passed when `ok`, else as a problem; gives `ok` back. @param {boolean} ok @param {string} said */
    check: (ok, said) => {
      (ok ? notes : problems).push(said);
      return ok;
    },
    /** @returns {{ status: "pass" | "fail", detail: string }} */
    verdict: () => ({ status: problems.length ? "fail" : "pass", detail: [...problems, ...notes].join("; ") }),
  };
}

const yesNo = (/** @type {boolean} */ value) => (value ? "yes" : "NO");
/** A restart as the checks say it. @param {import("./native-check-local.d.mts").RestartSeen | null} restart */
export const describeRestartSeen = (restart) =>
  !restart ? "no restart" : restart.process ? `a new process after ${restart.ms} ms${restart.exited ? ", the old one exited" : ", the old one STILL RUNNING"}` : `no new process within ${RESTART_WITHIN / 1000} s`;
/** Whether a restart came as K2 has it: a new process within RESTART_WITHIN, and the old one gone. @param {import("./native-check-local.d.mts").RestartSeen | null} restart */
const restartedWell = (restart) => restart !== null && restart.process && restart.exited && restart.ms <= RESTART_WITHIN;
/** web-folder.json in words: whether it was read, its owner (the member's tag or not) and its notice. @param {import("./native-check-local.d.mts").WebState | null} state @param {string | null} tag */
const describeWeb = (state, tag) =>
  state === null ? "web-folder.json not read" : `web-folder.json: owner ${state.owner === null ? "none" : state.owner === tag ? "the member's tag" : "another tag"}, notice ${state.notice ?? "none"}`;

/**
 * A sign-in of `who` through the page's own form, then the start's outcome (the notice answered with
 * Continue when it shows): whether the session is live for `who` in a folder claimed for it.
 * @param {import("./native-check-local.d.mts").IdentityContext} context
 * @param {string} who
 * @param {ReturnType<typeof tally>} t
 */
async function formSignIn(context, who, t) {
  const answer = await context.signIn(who);
  const notice = answer.status === 200 && !answer.restarting ? await context.notice() : { shown: false, screen: null };
  const status = await context.status();
  const state = context.web();
  const live = status.state === "live" && status.member === who;
  const claimed = state !== null && state.owner === context.tag(who);
  const ok = t.check(
    answer.status === 200 && !answer.restarting && live && claimed,
    `${who}'s sign-in through the form: ${answer.status ?? answer.kind ?? "no answer"}${answer.restarting ? ", restarting" : ""}; the notice ${notice.shown ? "shown, then Continue" : `not shown (${notice.screen ?? "no start screen"})`}; the state ${status.state ?? "not read"}${live ? ", the member's" : ""}; the folder claimed for the member: ${yesNo(claimed)}`,
  );
  return { ok, notice: notice.shown, state };
}

/**
 * The checks after a restart that signed `who` out of the folder `before` (LM13, LM16, LM21): web-folder.json names a
 * new folder with no owner (with the notice `notice`), the old folder is gone within FOLDER_GONE_WITHIN, the main
 * credential is absent.
 * @param {import("./native-check-local.d.mts").IdentityContext} context
 * @param {string} folder the old folder's id
 * @param {{ notice: string | null }} expected
 * @param {ReturnType<typeof tally>} t
 */
async function leftFolder(context, folder, expected, t) {
  const after = context.web();
  t.check(after !== null && after.owner === null && after.notice === expected.notice && after.folder !== folder, `after the restart: ${describeWeb(after, null)}, a new folder id: ${yesNo(after !== null && after.folder !== folder)}`);
  const gone = await context.folderGone(folder, FOLDER_GONE_WITHIN);
  t.check(gone.gone, gone.gone ? `the old folder gone after ${gone.ms} ms` : `the old folder STILL THERE after ${FOLDER_GONE_WITHIN / 1000} s`);
  const credentials = await context.credentials();
  t.check(!credentials.main, `the main credential ${credentials.main ? "STILL THERE" : "absent"}`);
  return { after, credentials };
}

/** A reset that refused or left something, as a check's failure. @param {import("./native-check-local.d.mts").ResetResult} result */
const resetFailed = (result) => ({ status: /** @type {const} */ ("fail"), detail: result.refused ? `the reset refused: ${result.refused}` : `the first reset left something: ${describeReset(result)}` });

/**
 * Runs `body` from a reset, and ends the app and resets again whatever happened: the check's verdict, with the last
 * reset's problem added.
 * @param {import("./native-check-local.d.mts").IdentityContext} context
 * @param {(t: ReturnType<typeof tally>) => Promise<void>} body
 */
async function fromReset(context, body) {
  const first = await context.reset();
  if (!first.ok) return resetFailed(first);
  const t = tally();
  try {
    await body(t);
  } catch (error) {
    t.check(false, `stopped: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    await context.end().catch(() => {});
  }
  const last = await context.reset();
  if (!last.ok) t.check(false, `the last reset: ${describeReset(last)}`);
  return t.verdict();
}

/** A step that must hold for the check to go on: throws its problem (fromReset notes it) when it does not. @param {boolean} ok @param {string} said */
function needed(ok, said) {
  if (!ok) throw new Error(said);
}

/**
 * LM13 (F3, R9, R10, N7, L11; 8p's sign-out, through the account menu since 8u): a sign-out as a
 * member signs out, the account menu's Sign out, whose form the page takes and signs out through
 * native (the menu cannot see native's reply; LM14-LM17 and LM18 compare it, `{restarting: true}`).
 * A new process comes within 15 s, the old one gone, on /login; web-folder.json has no owner and
 * names a new folder; the old folder is gone within 60 s; the main credential is absent; once the
 * recording shows POST /api/desktop/session/end with a bearer, the pending entry is absent and the
 * member's row is gone; the picture folders and the trash are empty.
 * @param {import("./native-check-local.d.mts").IdentityContext} context
 */
export function lm13(context) {
  return fromReset(context, async (t) => {
    const launched = await context.launch();
    needed(launched.attached, `the launch: no session attached (${launched.why ?? "no reason given"})`);
    const signedIn = await formSignIn(context, "normal", t);
    needed(signedIn.ok && signedIn.state !== null, "the sign-in did not give a live session in a claimed folder");
    const folder = /** @type {import("./native-check-local.d.mts").WebState} */ (signedIn.state).folder;
    const mark = context.mark();
    const out = await context.menuSignOut();
    needed(out.problem === null, `the account menu's Sign out could not be used: ${out.problem}`);
    t.check(restartedWell(out.restart), `the account menu's Sign out: ${describeRestartSeen(out.restart)}`);
    const attached = await context.attach();
    const page = attached.attached ? await context.page() : null;
    t.check(page?.path === "/login", `the new process: ${attached.attached ? `its page at ${page?.path ?? "no page"}` : `no session attached (${attached.why ?? "no reason given"})`}`);
    await leftFolder(context, folder, { notice: null }, t);
    const told = await context.told(mark, SERVER_TOLD_WITHIN);
    t.check(told, told ? "the recording shows POST /api/desktop/session/end with a bearer" : `no POST /api/desktop/session/end with a bearer within ${SERVER_TOLD_WITHIN / 1000} s`);
    const pending = await context.pendingGone(SERVER_TOLD_WITHIN);
    t.check(pending, `the pending entry ${pending ? "absent" : "STILL THERE"} once the server was told`);
    const rows = await context.rows("normal");
    t.check(rows === 0, `the member's desktop session rows: ${rows}`);
    const pictures = await context.pictures(SERVER_TOLD_WITHIN);
    t.check(pictures.private === 0 && pictures.trash === 0, `the private picture folders hold ${pictures.private} entr(ies), the trash ${pictures.trash}`);
  });
}

/**
 * LM14 (R11): a sign-out with the server stopped. The main entry is gone, the pending entry present,
 * and the restarted page signed out. Once the server and the app restart: POST
 * /api/desktop/session/end with a bearer, both entries gone, the row gone.
 * @param {import("./native-check-local.d.mts").IdentityContext} context
 */
export function lm14(context) {
  return fromReset(context, async (t) => {
    const launched = await context.launch();
    needed(launched.attached, `the launch: no session attached (${launched.why ?? "no reason given"})`);
    const signedIn = await formSignIn(context, "normal", t);
    needed(signedIn.ok, "the sign-in did not give a live session in a claimed folder");
    await context.server(false);
    try {
      const out = await context.signOut();
      t.check(out.restarting === true && restartedWell(out.restart), `the sign-out with the server stopped: restarting ${out.restarting}; ${describeRestartSeen(out.restart)}`);
      const attached = await context.attach();
      const status = attached.attached ? await context.status() : { state: null, member: null, notice: null };
      t.check(status.state === "none", `the restarted app's state: ${attached.attached ? (status.state ?? "not read") : `no session attached (${attached.why ?? "no reason given"})`}`);
      const credentials = await context.credentials();
      t.check(!credentials.main && credentials.pending, `with the server stopped: the main entry ${credentials.main ? "STILL THERE" : "gone"}, the pending entry ${credentials.pending ? "present" : "ABSENT"}`);
      await context.end();
    } finally {
      await context.server(true);
    }
    const mark = context.mark();
    const relaunched = await context.launch({ keep: true });
    needed(relaunched.attached, `the relaunch: no session attached (${relaunched.why ?? "no reason given"})`);
    const told = await context.told(mark, SERVER_TOLD_WITHIN);
    t.check(told, told ? "after the server and the app restarted, the recording shows POST /api/desktop/session/end with a bearer" : `no POST /api/desktop/session/end with a bearer within ${SERVER_TOLD_WITHIN / 1000} s of the relaunch`);
    const pending = await context.pendingGone(SERVER_TOLD_WITHIN);
    const credentials = await context.credentials();
    t.check(pending && !credentials.main, `then the pending entry ${pending ? "gone" : "STILL THERE"}, the main entry ${credentials.main ? "THERE" : "gone"}`);
    const rows = await context.rows("normal");
    t.check(rows === 0, `the member's desktop session rows: ${rows}`);
  });
}

/**
 * One of LM15's outcomes after the relaunch: signed in, in the same folder, with the credential; or
 * signed out, with no owner, no credential and the old folder gone within 60 s. Anything else is a
 * mix. Its kind, and what was seen, in words.
 * @param {{ state: string | null, member: boolean, web: import("./native-check-local.d.mts").WebState | null, tag: string, folder: string, credential: boolean, gone: boolean | null }} seen
 * @returns {{ kind: "signedIn" | "signedOut" | "mix", said: string }}
 */
export function interruptedOutcome(seen) {
  const said = `the state ${seen.state ?? "not read"}${seen.member ? ", the member's" : ""}; ${describeWeb(seen.web, seen.tag)}; the same folder ${seen.web?.folder === seen.folder ? "yes" : "no"}; the credential ${seen.credential ? "present" : "absent"}${seen.gone === null ? "" : `; the old folder ${seen.gone ? "gone" : "still there"}`}`;
  if (seen.state === "live" && seen.member && seen.web?.folder === seen.folder && seen.web.owner === seen.tag && seen.credential) return { kind: "signedIn", said };
  if (seen.state === "none" && seen.web !== null && seen.web.owner === null && seen.web.folder !== seen.folder && !seen.credential && seen.gone === true) return { kind: "signedOut", said };
  return { kind: "mix", said };
}

/**
 * Where an interrupted sign-out stopped (RV-F2-1), read once no process of the app runs and before the relaunch, from
 * web-folder.json, the record's credential and whether the restart's new process ran: not begun (the member's folder
 * and the credential, as before the sign-out); after the state (a new folder with no owner, the credential still
 * there); after the record (that new folder, the credential gone, and no restart); done (the same, and the restart's
 * process ran). Anything else is no point of the sign-out's order.
 * @param {{ web: import("./native-check-local.d.mts").WebState | null, tag: string, folder: string, main: boolean, restarted: boolean }} seen
 * @returns {import("./native-check-local.d.mts").InterruptedPoint}
 */
export function interruptedPoint({ web, tag, folder, main, restarted }) {
  if (web === null) return "other";
  if (web.owner === tag && web.folder === folder && main && !restarted) return "notBegun";
  if (web.owner !== null || web.folder === folder) return "other";
  if (main) return restarted ? "other" : "afterState";
  return restarted ? "done" : "afterRecord";
}
/** Each point in words. */
const POINT_WORDS = Object.freeze({ notBegun: "not begun", afterState: "after the state", afterRecord: "after the record", done: "done", other: "at NO POINT of the order" });
/** The outcome each point must give after the relaunch: the member kept (row 8) where the sign-out had not begun; signed out after the state (row 7 ends the record), after the record and once done (row 6). */
const OUTCOME_OF_POINT = Object.freeze({ notBegun: "signedIn", afterState: "signedOut", afterRecord: "signedOut", done: "signedOut", other: null });

/**
 * LM15 (F4; RV-F2-1): sign-outs interrupted from outside the app, then cut inside it.
 *
 * Ten, each by WM_CLOSE or TerminateProcess (in turn) after 0 to 400 ms. Where each stopped is read before the relaunch
 * (interruptedPoint) and counted; after a relaunch on the same folder one of two states holds, never a mix
 * (interruptedOutcome), and the one its point gives. An interruption from outside lands before the sign-out's native
 * work or after all of it, never between its steps, which take milliseconds: these rounds show its two ends.
 *
 * Then one per step of the order (CUT_STEPS), cut there by the WebDriver build's own switch: the member, signed in, is
 * launched again with the switch (the start keeps the member: row 8) and signs out. The process must exit with the
 * switch's code, and stop where its step says: after the state, a new folder with no owner and the credential still
 * there; after the record or the pictures, the credential gone and its token pending. The relaunch must sign out (row 7
 * ends the record the state's cut left; row 6 sends the pending end) and take the old folder; the server is told, the
 * pending entry and the member's row go, and the picture folders and the trash are empty.
 *
 * Each sign-out starts signed in, through the page's own invoke when it has to (the form's start and notice are LM13's).
 * @param {import("./native-check-local.d.mts").IdentityContext} context
 * @param {{ random?: () => number }} [options]
 */
export function lm15(context, { random = Math.random } = {}) {
  return fromReset(context, async (t) => {
    const tag = context.tag("normal");
    /** A launch on the folder kept, signed in if the session is not live: the member's folder. @param {string} what */
    const signedIn = async (what) => {
      const launched = await context.launch({ keep: true });
      needed(launched.attached, `${what}: no session attached (${launched.why ?? "no reason given"})`);
      if ((await context.status()).state !== "live") {
        const answer = await context.signIn("normal", { form: false });
        needed(answer.status === 200 && !answer.restarting, `${what}: the sign-in answered ${answer.status ?? answer.kind ?? "nothing"}`);
      }
      const before = context.web();
      needed(before !== null && before.owner === tag, `${what}: the folder was not claimed for the member before the sign-out`);
      return /** @type {import("./native-check-local.d.mts").WebState} */ (before).folder;
    };
    /** The relaunch on the same folder after a sign-out from `folder` stopped: its outcome. @param {string} what @param {string} folder */
    const relaunch = async (what, folder) => {
      const relaunched = await context.launch({ keep: true });
      needed(relaunched.attached, `${what}: the relaunch attached no session (${relaunched.why ?? "no reason given"})`);
      const status = await context.status();
      const web = context.web();
      const credential = (await context.credentials()).main;
      const signedOut = status.state === "none" && web !== null && web.folder !== folder;
      const gone = signedOut ? (await context.folderGone(folder, FOLDER_GONE_WITHIN)).gone : null;
      return interruptedOutcome({ state: status.state, member: status.member === "normal", web, tag, folder, credential, gone });
    };

    const points = { notBegun: 0, afterState: 0, afterRecord: 0, done: 0, other: 0 };
    const outcomes = { signedIn: 0, signedOut: 0, mix: 0 };
    /** @type {string[]} */
    const wrong = [];
    for (let round = 0; round < INTERRUPTIONS.count; round += 1) {
      const how = round % 2 === 0 ? "close" : "terminate";
      const after = Math.floor(random() * (INTERRUPTIONS.longest + 1));
      const what = `round ${round + 1}`;
      const folder = await signedIn(what);
      const interrupted = await context.interruptSignOut(how, after);
      const web = context.web();
      const main = (await context.credentials()).main;
      const point = interruptedPoint({ web, tag, folder, main, restarted: interrupted.restarted });
      points[point] += 1;
      const outcome = await relaunch(what, folder);
      outcomes[outcome.kind] += 1;
      if (outcome.kind !== OUTCOME_OF_POINT[point]) {
        wrong.push(`${what} (${how} after ${after} ms): stopped ${POINT_WORDS[point]} (${describeWeb(web, tag)}; the credential ${main ? "present" : "absent"}; the restart ${interrupted.restarted ? "ran" : "did not run"}), then ${outcome.said}`);
      }
      await context.end();
    }
    t.check(
      wrong.length === 0,
      `${INTERRUPTIONS.count} interrupted sign-outs (WM_CLOSE and TerminateProcess in turn, after 0 to ${INTERRUPTIONS.longest} ms), stopped ${points.notBegun} not begun, ${points.afterState} after the state, ${points.afterRecord} after the record, ${points.done} done, ${points.other} at no point of the order; after the relaunch ${outcomes.signedIn} signed in, in the same folder, with the credential; ${outcomes.signedOut} signed out, the old folder gone; ${outcomes.mix} a mix${wrong.length ? `; ${wrong.length} not as their point gives: ${wrong.join("; ")}` : ""}`,
    );

    for (const step of CUT_STEPS) {
      const what = `the cut after the ${step}`;
      const folder = await signedIn(what);
      // The switch reaches a process from its launch: the member's session is made first, then the app is closed and launched with it.
      await context.end();
      const launched = await context.launch({ keep: true, cut: step });
      needed(launched.attached, `${what}: the launch with the switch attached no session (${launched.why ?? "no reason given"})`);
      const kept = await context.status();
      const keptWeb = context.web();
      const keptCredential = (await context.credentials()).main;
      needed(
        kept.state === "live" && kept.member === "normal" && keptWeb !== null && keptWeb.folder === folder && keptWeb.owner === tag && keptCredential,
        `${what}: the launch with the switch did not keep the member in their folder, as row 8 does (the state ${kept.state ?? "not read"}; ${describeWeb(keptWeb, tag)}; the same folder ${keptWeb?.folder === folder ? "yes" : "no"}; the credential ${keptCredential ? "present" : "absent"})`,
      );
      const mark = context.mark();
      const cut = await context.cutSignOut();
      t.check(cut.exited && cut.code === CUT_EXIT_CODE, `${what}: ${cut.exited ? `the process exited with ${cut.code ?? "no code"} after ${cut.ms} ms` : `the process STILL RAN ${CUT_WITHIN / 1000} s after the sign-out`}`);
      const web = context.web();
      const credentials = await context.credentials();
      const point = interruptedPoint({ web, tag, folder, main: credentials.main, restarted: false });
      const pending = step !== "state";
      t.check(
        point === (step === "state" ? "afterState" : "afterRecord") && credentials.pending === pending,
        `${what}, before the relaunch: stopped ${POINT_WORDS[point]} (${describeWeb(web, tag)}; the credential ${credentials.main ? "present" : "absent"}; the pending entry ${credentials.pending ? "present" : "absent"}${credentials.pending === pending ? "" : ", NOT AS ITS STEP GIVES"})`,
      );
      const outcome = await relaunch(what, folder);
      t.check(outcome.kind === "signedOut", `${what}, after the relaunch (row ${step === "state" ? 7 : 6}): ${outcome.kind === "signedOut" ? "signed out" : outcome.kind === "signedIn" ? "STILL SIGNED IN" : "A MIX"}: ${outcome.said}`);
      const told = await context.told(mark, SERVER_TOLD_WITHIN);
      const gone = await context.pendingGone(SERVER_TOLD_WITHIN);
      const rows = await context.rows("normal");
      // A cut before the pictures leaves them to the relaunch, whose start or first status takes them out.
      const pictures = await context.pictures(SERVER_TOLD_WITHIN);
      t.check(
        told && gone && rows === 0 && pictures.private === 0 && pictures.trash === 0,
        `${what}: ${told ? "the server told (POST /api/desktop/session/end with a bearer)" : `NO POST /api/desktop/session/end with a bearer within ${SERVER_TOLD_WITHIN / 1000} s`}; the pending entry ${gone ? "gone" : "STILL THERE"}; the member's desktop session rows: ${rows}; the private picture folders hold ${pictures.private} entr(ies), the trash ${pictures.trash}`,
      );
      await context.end();
    }
  });
}

/**
 * Whether a scan made once every process of the app exited shows its markers found nowhere: none
 * found, every file read and the walk finished. A file that could not be read may hold a marker
 * (RV-X-A7), as LM23's and LM24's rule has it after an exit (observedProblems).
 * @param {import("./native-check-local.d.mts").MarkersIn} scan
 */
const foundNowhere = (scan) => scan.found === 0 && scan.unreadable === 0 && !scan.unfinished;

/**
 * LM16 (F5, N11): a member switch. A's markers are found in A's folder (the control); A's row is
 * deleted by SQL, and the app's next call ends the session; B signs in through the form, and the app
 * restarts; B is live in a new folder claimed for B; A's folder is gone; the notice shows again for
 * B; once every process of the app has exited, A's markers are found nowhere, every file read
 * (foundNowhere).
 * @param {import("./native-check-local.d.mts").IdentityContext} context
 */
export function lm16(context) {
  return fromReset(context, async (t) => {
    const launched = await context.launch();
    needed(launched.attached, `the launch: no session attached (${launched.why ?? "no reason given"})`);
    const signedIn = await formSignIn(context, "normal", t);
    needed(signedIn.ok && signedIn.state !== null, "A's sign-in did not give a live session in a claimed folder");
    const folder = /** @type {import("./native-check-local.d.mts").WebState} */ (signedIn.state).folder;
    const written = await context.writeMarkers("normal");
    const control = await context.markersIn("normal", folder);
    t.check(written.written === written.of && control.found === written.of, `A's markers: ${written.written} of ${written.of} written through the page; the control found ${control.found} of them in A's folder (${control.said})`);
    const deleted = await context.deleteRows("normal");
    const call = await context.call();
    const ended = await context.status();
    t.check(deleted > 0 && call.status === 401 && ended.state === "ended", `A's row deleted by SQL (${deleted}); the app's next call answered ${call.status ?? "nothing"}; the state then ${ended.state ?? "not read"}`);
    const answer = await context.signIn("second");
    t.check(answer.status === 200 && answer.restarting && answer.restart !== null && restartedWell(answer.restart), `B's sign-in through the form: ${answer.status ?? answer.kind ?? "no answer"}, restarting ${answer.restarting}; ${describeRestartSeen(answer.restart)}`);
    const attached = await context.attach();
    needed(attached.attached, `the restarted app: no session attached (${attached.why ?? "no reason given"})`);
    const notice = await context.notice();
    const status = await context.status();
    const state = context.web();
    t.check(
      status.state === "live" && status.member === "second" && state !== null && state.folder !== folder && state.owner === context.tag("second") && notice.shown,
      `the restarted app: the state ${status.state ?? "not read"}${status.member === "second" ? ", B's" : ""}; ${describeWeb(state, context.tag("second"))}; a new folder: ${yesNo(state !== null && state.folder !== folder)}; the notice shown again: ${yesNo(notice.shown)}`,
    );
    const gone = await context.folderGone(folder, FOLDER_GONE_WITHIN);
    t.check(gone.gone, gone.gone ? `A's folder gone after ${gone.ms} ms` : `A's folder STILL THERE after ${FOLDER_GONE_WITHIN / 1000} s`);
    await context.end();
    const nowhere = await context.markersIn("normal", null);
    t.check(foundNowhere(nowhere), `once every process of the app exited, A's markers found in ${nowhere.found} place(s) (${nowhere.said})`);
  });
}

/**
 * LM17 (F6, N10, L11; D4 #2 and #5): what a sign-out leaves. The member signs in through the form
 * (the username typed is the username marker) and writes markers through the page; the app closes;
 * the control finds every marker in the member's folder; `Web Data` and `Login Data`, copied there and
 * read with node:sqlite after the exit, hold no autofill row with the username and no `logins` row (the
 * calibration run, autofill on, must fail this part). After a relaunch, a sign-out and the exit of
 * every app process: no marker in the app's folder, %APPDATA%\<identifier> or %TEMP%'s files newer
 * than the run, every file read (foundNowhere); image-cache\v1\private and its trash empty; no
 * autofill or `logins` row in any `Web Data` or `Login Data` left there.
 * @param {import("./native-check-local.d.mts").IdentityContext} context
 */
export function lm17(context) {
  return fromReset(context, async (t) => {
    const launched = await context.launch();
    needed(launched.attached, `the launch: no session attached (${launched.why ?? "no reason given"})`);
    const signedIn = await formSignIn(context, "normal", t);
    needed(signedIn.ok && signedIn.state !== null, "the sign-in did not give a live session in a claimed folder");
    const folder = /** @type {import("./native-check-local.d.mts").WebState} */ (signedIn.state).folder;
    const written = await context.writeMarkers("normal");
    await context.close();
    const control = await context.markersIn("normal", folder);
    t.check(written.written === written.of && control.found === written.of, `the markers: ${written.written} of ${written.of} written through the page; once the app closed, the control found ${control.found} of them in the member's folder (${control.said})`);
    const during = await context.webData("normal", folder);
    t.check(during.read > 0 && during.autofill === 0 && during.logins === 0, `the member's folder's Web Data and Login Data, copied and read after the exit: ${during.read} database(s) read; autofill rows with the username: ${during.autofill}; logins rows: ${during.logins}`);
    const relaunched = await context.launch({ keep: true });
    needed(relaunched.attached, `the relaunch: no session attached (${relaunched.why ?? "no reason given"})`);
    const status = await context.status();
    needed(status.state === "live", `the relaunch's state: ${status.state ?? "not read"}`);
    const out = await context.signOut();
    t.check(out.restarting === true && restartedWell(out.restart), `the sign-out: restarting ${out.restarting}; ${describeRestartSeen(out.restart)}`);
    const gone = await context.folderGone(folder, FOLDER_GONE_WITHIN);
    t.check(gone.gone, gone.gone ? `the member's folder gone after ${gone.ms} ms` : `the member's folder STILL THERE after ${FOLDER_GONE_WITHIN / 1000} s`);
    const pictures = await context.pictures(SERVER_TOLD_WITHIN);
    t.check(pictures.private === 0 && pictures.trash === 0, `the private picture folders hold ${pictures.private} entr(ies), the trash ${pictures.trash}`);
    await context.end();
    const nowhere = await context.markersIn("normal", null, { username: true });
    t.check(foundNowhere(nowhere), `after the sign-out and the exit of every app process, the markers found in ${nowhere.found} place(s) (${nowhere.said})`);
    const after = await context.webData("normal", null);
    t.check(after.autofill === 0 && after.logins === 0, `the Web Data and Login Data left: ${after.read} database(s) read; autofill rows with the username: ${after.autofill}; logins rows: ${after.logins}`);
  });
}

/**
 * The end of LM21, LM21b and LM21c's ended account (K3): the restarted process shows accountEnded,
 * then /login after Continue; web-folder.json has no owner, the notice accountEnded and a new folder;
 * the old folder is gone within 60 s; the main credential and the pending entry are absent; once every
 * process of the app has exited, the marker is found nowhere, every file read (foundNowhere).
 * @param {import("./native-check-local.d.mts").IdentityContext} context
 * @param {string} who
 * @param {string} folder
 * @param {import("./native-check-local.d.mts").RestartSeen | null} restart
 * @param {ReturnType<typeof tally>} t
 */
async function accountEndedAfter(context, who, folder, restart, t) {
  t.check(restartedWell(restart), `the restart: ${describeRestartSeen(restart)}`);
  const attached = await context.attach();
  needed(attached.attached, `the restarted app: no session attached (${attached.why ?? "no reason given"})`);
  const shown = await context.page();
  await leftFolder(context, folder, { notice: "accountEnded" }, t);
  const pressed = shown.screen === "accountEnded" ? await context.press("continue") : null;
  t.check(shown.screen === "accountEnded" && pressed?.path === "/login", `the new process shows ${shown.screen ?? "no start screen"}${pressed ? `, then Continue goes to ${pressed.path ?? "no page"}` : ""}`);
  const credentials = await context.credentials();
  t.check(!credentials.pending, `the pending entry ${credentials.pending ? "PRESENT" : "absent"}`);
  await context.end();
  const nowhere = await context.markersIn(who, null);
  t.check(foundNowhere(nowhere), `once every process of the app exited, the marker found in ${nowhere.found} place(s) (${nowhere.said})`);
}

/**
 * LM21, LM21b and LM21c's start: `who` signs in through the form, writes its markers through the page,
 * and the app closes; the control finds them in its folder. The folder's id.
 * @param {import("./native-check-local.d.mts").IdentityContext} context
 * @param {string} who
 * @param {ReturnType<typeof tally>} t
 */
async function markedAndClosed(context, who, t) {
  const launched = await context.launch();
  needed(launched.attached, `the launch: no session attached (${launched.why ?? "no reason given"})`);
  const signedIn = await formSignIn(context, who, t);
  needed(signedIn.ok && signedIn.state !== null, "the sign-in did not give a live session in a claimed folder");
  const folder = /** @type {import("./native-check-local.d.mts").WebState} */ (signedIn.state).folder;
  const written = await context.writeMarkers(who);
  await context.close();
  const control = await context.markersIn(who, folder);
  t.check(written.written === written.of && control.found === written.of, `the markers: ${written.written} of ${written.of} written through the page; once the app closed, the control found ${control.found} in the member's folder (${control.said})`);
  return folder;
}

/**
 * LM21 (K3): an ended account. A normal account signs in through the form, writes a marker, and the
 * app closes; the administrator's desktop session (Node fetch, no Origin) deactivates it through the
 * action call. At the relaunch the start's refresh gets 401 (account-ended): a new process within
 * 15 s shows accountEnded, then /login after Continue (accountEndedAfter).
 * @param {import("./native-check-local.d.mts").IdentityContext} context
 */
export function lm21(context) {
  return fromReset(context, async (t) => {
    const who = "lm21";
    const folder = await markedAndClosed(context, who, t);
    const deactivated = await context.admin("deactivate", who);
    t.check(deactivated, `the administrator's deactivation through the action call: ${deactivated ? "done" : "REFUSED"}`);
    const mark = context.mark();
    const relaunched = await context.launch({ keep: true, restarts: true });
    const refresh = context.refreshes(mark);
    t.check(refresh.includes(401), `the start's refresh: ${refresh.length ? refresh.join(", ") : "none recorded"}`);
    await accountEndedAfter(context, who, folder, relaunched.restart ?? null, t);
  });
}

/**
 * LM21b (K3): the end check after a revocation, with no clock change. As LM21 to the marker; then the
 * administrator signs the account out everywhere. At the relaunch the refresh gets 401 (signed-out):
 * the session ends, the copy kept hidden, the credential still present. The app closes; the
 * administrator deactivates the account. At the next launch the recording shows the end check, a GET
 * /api/desktop/session with a bearer, answered 401 (account-ended); then as LM21 from the new process.
 * @param {import("./native-check-local.d.mts").IdentityContext} context
 */
export function lm21b(context) {
  return fromReset(context, async (t) => {
    const who = "lm21b";
    const folder = await markedAndClosed(context, who, t);
    const revoked = await context.admin("signOutEverywhere", who);
    t.check(revoked, `the administrator's sign-out everywhere: ${revoked ? "done" : "REFUSED"}`);
    let mark = context.mark();
    const relaunched = await context.launch({ keep: true });
    needed(relaunched.attached, `the relaunch: no session attached (${relaunched.why ?? "no reason given"})`);
    const ended = await context.until("ended", 30_000);
    const refresh = context.refreshes(mark);
    const credentials = await context.credentials();
    t.check(refresh.includes(401) && ended && credentials.main && context.web()?.folder === folder, `the relaunch's refresh: ${refresh.length ? refresh.join(", ") : "none recorded"}; the session ended: ${yesNo(ended)}; the credential still present: ${yesNo(credentials.main)}; the same folder: ${yesNo(context.web()?.folder === folder)}`);
    await context.close();
    const deactivated = await context.admin("deactivate", who);
    t.check(deactivated, `the administrator's deactivation: ${deactivated ? "done" : "REFUSED"}`);
    mark = context.mark();
    const next = await context.launch({ keep: true, restarts: true });
    const check = context.refreshes(mark);
    t.check(check.includes(401), `the next launch's end check (GET /api/desktop/session with a bearer): ${check.length ? check.join(", ") : "none recorded"}`);
    await accountEndedAfter(context, who, folder, next.restart ?? null, t);
  });
}

/**
 * LM21c (K3): nothing may be deleted. As LM21b to the deactivation; then the administrator reactivates
 * the account, its password unchanged, before the launch. The end check is answered 401 (signed-out),
 * and the app does not restart: the same folder and owner, no notice, the credential present, and once
 * the app has closed, the marker still in that folder.
 * @param {import("./native-check-local.d.mts").IdentityContext} context
 */
export function lm21c(context) {
  return fromReset(context, async (t) => {
    const who = "lm21c";
    const folder = await markedAndClosed(context, who, t);
    const revoked = await context.admin("signOutEverywhere", who);
    let mark = context.mark();
    const relaunched = await context.launch({ keep: true });
    needed(relaunched.attached, `the relaunch: no session attached (${relaunched.why ?? "no reason given"})`);
    const ended = await context.until("ended", 30_000);
    t.check(revoked && ended && context.refreshes(mark).includes(401), `signed out everywhere: ${yesNo(revoked)}; the relaunch's session ended: ${yesNo(ended)}`);
    await context.close();
    const deactivated = await context.admin("deactivate", who);
    const reactivated = await context.admin("reactivate", who);
    t.check(deactivated && reactivated, `the administrator's deactivation ${deactivated ? "done" : "REFUSED"}, then its reactivation ${reactivated ? "done" : "REFUSED"}`);
    mark = context.mark();
    const next = await context.launch({ keep: true, restarts: true });
    t.check(next.restart === null || !next.restart.process, `the next launch restarted: ${next.restart?.process ? "YES" : "no"}`);
    const check = context.refreshes(mark);
    const attached = await context.attach();
    needed(attached.attached, `the next launch: no session attached (${attached.why ?? "no reason given"})`);
    const state = context.web();
    const status = await context.status();
    const credentials = await context.credentials();
    t.check(
      check.includes(401) && state?.folder === folder && state.owner === context.tag(who) && state.notice === null && status.notice === null && credentials.main,
      `the end check: ${check.length ? check.join(", ") : "none recorded"}; ${describeWeb(state, context.tag(who))}; the same folder: ${yesNo(state?.folder === folder)}; accountEnded reported: ${status.notice === "accountEnded" ? "YES" : "no"}; the credential present: ${yesNo(credentials.main)}`,
    );
    await context.close();
    const kept = await context.markersIn(who, folder);
    t.check(kept.found > 0, `once the app closed, the marker still in that folder: ${yesNo(kept.found > 0)} (${kept.said})`);
  });
}

// ---- 8w: the certification account (LM22) --------------------------------------------------------
/*
  LM22 (8w; the account is 8z's, its message 8v's, the restart and the folder's removal 8p's, the form
  8s's). The harness's certification kind (local-server.mjs) is the account switched on by SQL, as 8z's
  module switches it on, with a window's password random per run: the check signs it in through the
  page's own form, as a tester does. The save is the one its Settings page offers it, the password
  panel (it has no name or links there, and no password of its own: "Set a password"); the server
  refuses it (403 certification, 8z) and the page shows 8v's message for a refused write, as a toast,
  its fields as typed. The window's close is the harness's, by SQL, as the Owner's "Switch off now" does
  (closeSyntheticWindow): the account inactive and its session noted, so the relaunch's refresh is
  told account-ended. The recording keeps statuses alone: the 401's kind is seen in what follows it,
  the restart, the accountEnded screen and web-folder.json's notice. Passed on Windows as a Disk start,
  in the disk pass, in Desktop run 50546160029 (19 Dec 2026, at a34be94), in 24 s: through the notice,
  the message shown, the row unchanged, one session ended and noted, a new process after 509 ms.
*/
/** What the page shows for a refused write of the certification account (8v: apps/desktop/src/platform/server-actions.ts; 8z's CERTIFICATION_VIEW_ONLY). */
export const READ_ONLY_MESSAGE = "This account can only view. Nothing was changed.";

/**
 * LM22 (8z, 8v): the certification account. Signed in through the form: the session live in a claimed
 * folder, and its one row a desktop row. A save on Settings shows the read-only message, and the account's
 * row is unchanged (compared as a boolean). The app closes; the harness closes the window. At the relaunch
 * the refresh gets 401 (account-ended): a new process within 15 s shows accountEnded; web-folder.json has
 * no owner, the notice accountEnded and a new folder; the old folder is gone within 60 s; the main
 * credential and the pending entry are absent.
 * @param {import("./native-check-local.d.mts").CertificationContext} context
 */
export function lm22(context) {
  return fromReset(context, async (t) => {
    const who = "certification";
    const launched = await context.launch();
    needed(launched.attached, `the launch: no session attached (${launched.why ?? "no reason given"})`);
    const signedIn = await formSignIn(context, who, t);
    needed(signedIn.ok && signedIn.state !== null, "the sign-in did not give a live session in a claimed folder");
    const folder = /** @type {import("./native-check-local.d.mts").WebState} */ (signedIn.state).folder;
    const rows = await context.rows(who);
    t.check(rows === 1, `the account's desktop session rows (client desktop): ${rows}`);
    const before = await context.accountRow(who);
    const saved = await context.save();
    const after = await context.accountRow(who);
    t.check(saved.shown, `a save on Settings: the read-only message ${saved.shown ? "shown" : "NOT SHOWN"}`);
    const unchanged = before !== null && before === after;
    t.check(unchanged, `the account's row unchanged by the save: ${yesNo(unchanged)}`);
    await context.close();
    const close = await context.closeWindow();
    if (!t.check(close.closed && close.ended === 1, `the harness closed the window: ${close.closed ? `its ${close.ended} session${close.ended === 1 ? "" : "s"} ended and noted` : "NO"}`)) return;
    const mark = context.mark();
    const relaunched = await context.launch({ keep: true, restarts: true });
    const refresh = context.refreshes(mark);
    t.check(refresh.includes(401), `the relaunch's refresh: ${refresh.length ? refresh.join(", ") : "none recorded"}`);
    t.check(restartedWell(relaunched.restart ?? null), `the restart: ${describeRestartSeen(relaunched.restart ?? null)}`);
    const attached = await context.attach();
    needed(attached.attached, `the restarted app: no session attached (${attached.why ?? "no reason given"})`);
    const shown = await context.page();
    t.check(shown.screen === "accountEnded", `the new process shows ${shown.screen ?? "no start screen"}`);
    await leftFolder(context, folder, { notice: "accountEnded" }, t);
    const credentials = await context.credentials();
    t.check(!credentials.pending, `the pending entry ${credentials.pending ? "PRESENT" : "absent"}`);
  });
}

// ---- 8v: the session while the app is open (LM6, LM7, LM8, LM10, LM11, LM18) ---------------------
/*
  Each check starts from a reset, starts the app, makes a synthetic member of its own (so a password
  one check changes is no other's) and signs it in through the shell's sign_in, as the page's form
  does. Then the app's page is opened, a new document where the start runs, and the window is read
  where a change takes it.

  The start's mode is the one the shell's session_status names (its copy, 8o; K17), which never
  changes within a launch. A Disk start (in the disk pass, K18, every start is one: the app's folder
  is the BitLocker volume) keeps the copy in the window's private file system, so each check reads
  the rows' parts about the copy on disk there: kept hidden (LM7, LM8), none before the app opens
  (LM10, LM11), made for the member (LM10), untouched (LM18). In a fresh web folder (each check's
  reset empties the app's folder) its first start that would open the app shows the encryption
  notice before the first copy (decideStart's row 13, D4 #1): the check presses its own Continue, as
  a member does, and says the notice showed; a later start in the same folder (LM6's reload, LM18's
  return) shows it no more. A Memory start (outside the disk pass, where the app's folder is on no
  volume BitLocker protects, such as the Windows runner's C:; on Linux, which has no protection
  reader) shows no notice and keeps its copy in memory only, its window's private file system taken
  away: the checks then pass on the rest of their rows, and say the copy's part is a Disk start's.
  In the disk pass a Memory start fails each check, since none of the copy's parts could be read.
  Passed on Windows as Disk starts, in the disk pass, in Desktop run 50523062484 (19 Dec 2026, at
  334e5e1): each through the notice where it was due, with the copy's parts read on disk. Their
  Memory path, as reworked there, is tested locally (the unit test's stand-in) and not yet on Windows.
  LM18 under K2 (8u) passed on Windows in Desktop run 50549440525 (19 Dec 2026, at 5455525): the
  restart followed into the next process, signed out with the server still stopped (local mode A, 9 of 9).

  What a check says is paths, counts, booleans, and the start's kinds and statuses: never a name,
  a username, a password, a token, a copy's id or account, or a heading that is not the app's own.
*/
/** The app's page a check opens for a member: Settings, which an empty copy renders. */
export const APP_PAGE = "/settings";
const APP_HEADING = "Settings";
/** How long a check waits for the window to go where a change takes it. */
export const SHOWN_WITHIN = 30_000;
/** How long LM18 waits for the app once the server is back: the start's attempt, by Try again or by itself. */
export const BACK_WITHIN = 60_000;
/** The action call's path, the one the page's server_request may send. */
const ACTION_PATH = "/api/desktop/actions/run";
/** The session's own endpoints, which the page's server_request refuses (K6, N9): with a query and a trailing slash too. */
export const SESSION_PATHS = Object.freeze(["/api/desktop/session", "/api/desktop/session?x=1", "/api/desktop/session/", "/api/desktop/session/end", "/api/desktop/session/end?x=1", "/api/desktop/session/end/"]);
/** The sign-in form's words when no connection could be made (src/platform/sign-in.ts, SIGN_IN_MESSAGES.unreachable). */
export const CONNECTION_MESSAGE = "Signing in needs a connection to the server. Check this PC's internet connection and try again.";
/** setupOnWebsite's buttons, in their order (src/platform/session-screens.ts). */
export const SETUP_BUTTONS = Object.freeze(["Open the website", "Continue", "Sign out on this PC"]);
/** The headings a check's detail may name: the app's own, never a page's that could hold a member's name. */
const OWN_HEADINGS = new Set([APP_HEADING, "Sign in"]);
/** The encryption notice's session screen (session-screens.ts): a Disk start's, before the first copy in a web folder (decideStart's row 13). */
export const NOTICE_SCREEN = "encryptionNotice";
/** The notice's Continue, its first action, by the test id start-screen.tsx gives a session screen's buttons (start-<action>). */
export const NOTICE_CONTINUE = '[data-testid="start-continue"]';
/**
 * How long a check waits for the app once the notice's Continue is pressed: the start makes the
 * folder's first copy before the app opens (about 12 s on the Windows runner, a copy replaced 37 to
 * 46 s), so the longest of the checks' waits.
 */
export const COPY_WITHIN = 90_000;
/** The copy's directory and its seal, in the root of the window's private file system (copy-files.ts, COPY_NAME and SEAL_NAME). */
export const COPY_DIRECTORY = "uniiverse-copy";
export const COPY_SEAL = "uniiverse-copy.json";
/** A Disk start's notice, as a check that opened the app through it says it. */
const NOTICE_ONCE = "a Disk start: the encryption notice showed once, before the first copy, and its Continue opened the app";
/** A Memory start's, as LM6 says it: its row has no part about the copy. */
const NO_NOTICE = "a Memory start: no encryption notice";
/** A new password of the run's own, for a check's member: within the website's rules, and never printed. */
const newPassword = () => randomBytes(18).toString("base64url");

/** A request the recording holds: the session check (GET /api/desktop/session), the sign-in, or the action call. */
const isSessionCheck = (/** @type {import("./local-server.mjs").RecordedRequest} */ request) => request.method === "GET" && request.path === "/api/desktop/session";
const isSignIn = (/** @type {import("./local-server.mjs").RecordedRequest} */ request) => request.method === "POST" && request.path === "/api/desktop/session";
const isActionCall = (/** @type {import("./local-server.mjs").RecordedRequest} */ request) => request.method === "POST" && request.path === ACTION_PATH;

/**
 * Whether the start opened the app's page for a member: at `path`, its heading Settings, the
 * account's name shown, and no session screen, stop screen or failure.
 * @param {import("./native-check-local.d.mts").StartOutcome | null} outcome
 */
export function appOpened(outcome, path = APP_PAGE) {
  return outcome !== null && outcome.path === path && outcome.heading === APP_HEADING && outcome.named && outcome.screen === null && outcome.stop === null && !outcome.failed;
}

/**
 * Where the start left the window, for a detail: its path and what shows, naming only the app's own
 * headings (a page's heading can hold a member's name).
 * @param {import("./native-check-local.d.mts").StartOutcome | null} outcome
 */
export function describeOutcome(outcome) {
  if (!outcome) return "nothing within its wait";
  const at = `at ${outcome.path}`;
  if (outcome.failed) return `${at}: the start failed`;
  if (outcome.stop !== null) return `${at}: the start screen's ${outcome.stop} stop screen`;
  if (outcome.screen !== null) return `${at}: the ${outcome.screen} screen`;
  const heading = outcome.heading === null ? "no heading" : OWN_HEADINGS.has(outcome.heading) ? `the heading "${outcome.heading}"` : "a page's heading";
  return `${at}: ${heading}${outcome.named ? ", the account's name shown" : ""}`;
}

// ---- The copy on disk, as a check reads it -------------------------------------------------------
/**
 * The copy's mode the shell's session_status names (its copy, 8o; K17): "disk" or "memory", or null
 * when it names neither. The page reads a Disk start only from "disk" (start-status.ts).
 * @param {unknown} status
 * @returns {"disk" | "memory" | null}
 */
export function copyModeOf(status) {
  if (typeof status !== "object" || status === null || !("copy" in status)) return null;
  return status.copy === "disk" || status.copy === "memory" ? status.copy : null;
}

/**
 * The copy's two entries in a private file system's root, as the check reads them in the window:
 * whether its directory is there, and its seal's copyId and account when the seal reads as one (JSON
 * of an object with a copyId). As copy-files.ts reads them, NotFoundError is an entry not there
 * (TypeMismatchError too: an entry of the other kind), and a seal that does not read as one is no
 * seal; any other refusal is thrown, and the copy is unread. native-check.mjs runs this function's
 * own source in the window's document, so it closes over nothing of this module.
 * @param {import("./native-check-local.d.mts").CopyEntriesRoot} root
 * @param {string} directoryName
 * @param {string} sealName
 * @returns {Promise<import("./native-check-local.d.mts").CopyEntries>}
 */
export async function copyEntries(root, directoryName, sealName) {
  const absent = (/** @type {unknown} */ error) => {
    const name = typeof error === "object" && error !== null ? /** @type {{ name?: unknown }} */ (error).name : undefined;
    return name === "NotFoundError" || name === "TypeMismatchError";
  };
  let directory = true;
  try {
    await root.getDirectoryHandle(directoryName);
  } catch (error) {
    if (!absent(error)) throw error;
    directory = false;
  }
  /** @type {string | null} */
  let text = null;
  try {
    text = await (await (await root.getFileHandle(sealName)).getFile()).text();
  } catch (error) {
    if (!absent(error)) throw error;
  }
  /** @type {unknown} */
  let seal = null;
  if (text !== null) {
    try {
      seal = JSON.parse(text);
    } catch {
      seal = null;
    }
  }
  const fields = typeof seal === "object" && seal !== null && !Array.isArray(seal) ? /** @type {{ copyId?: unknown, account?: unknown }} */ (seal) : null;
  const copyId = fields !== null && typeof fields.copyId === "string" && fields.copyId !== "" ? fields.copyId : null;
  const account = copyId !== null && fields !== null && typeof fields.account === "string" && fields.account !== "" ? fields.account : null;
  return { directory, sealed: copyId !== null, copyId, account };
}

/**
 * The script native-check.mjs runs in the window's document (WebDriver's execute, its arguments the
 * copy's two names) to read the copy's entries: copyEntries' own source, on the window's private file
 * system. In a Memory start the window's getDirectory throws (opfs-guard.ts), and nothing is read.
 */
export const COPY_READ = `return await (${copyEntries})(await navigator.storage.getDirectory(), arguments[0], arguments[1]);`;

/**
 * The copy on disk for `memberId`, from the entries the window gave (copyEntries): whether its seal
 * names that account. The account itself goes no further.
 * @param {import("./native-check-local.d.mts").CopyEntries} entries
 * @param {string} memberId
 * @returns {import("./native-check-local.d.mts").CopyOnDisk}
 */
export function copyOnDiskFor(entries, memberId) {
  const sealed = entries.sealed === true && typeof entries.copyId === "string" && entries.copyId !== "";
  return { directory: entries.directory === true, sealed, member: sealed && typeof entries.account === "string" && entries.account === memberId, copyId: sealed ? entries.copyId : null };
}

/**
 * Whether the copy on disk is the member's: its directory, and a seal naming the account. Not read
 * (null) is no copy of anyone's.
 * @param {import("./native-check-local.d.mts").CopyOnDisk | null} seen
 */
export function sealedFor(seen) {
  return seen !== null && seen.directory && seen.sealed && seen.member;
}

/**
 * Whether the window's private file system holds no copy: neither its directory nor a seal. Not read
 * (null) is not none.
 * @param {import("./native-check-local.d.mts").CopyOnDisk | null} seen
 */
export function noCopy(seen) {
  return seen !== null && !seen.directory && !seen.sealed;
}

/**
 * Whether two reads are of the same copy, sealed for the member each time: the same copyId.
 * @param {import("./native-check-local.d.mts").CopyOnDisk | null} before
 * @param {import("./native-check-local.d.mts").CopyOnDisk | null} after
 */
export function sameCopy(before, after) {
  return before !== null && after !== null && sealedFor(before) && sealedFor(after) && before.copyId !== null && before.copyId === after.copyId;
}

/**
 * What the copy on disk is, in words alone: never its copyId or the account its seal names.
 * @param {import("./native-check-local.d.mts").CopyOnDisk | null} seen
 */
export function describeCopy(seen) {
  if (seen === null) return "unread";
  if (seen.directory && seen.sealed) return seen.member ? "a copy sealed for the member" : "a copy sealed for another account, or for none";
  if (seen.directory) return "a directory with no seal (a copy never finished)";
  if (seen.sealed) return "a seal with no directory";
  return "none";
}

/**
 * What the copy on disk is, beside the one read before it: another copy when it is sealed for the
 * member under another copyId.
 * @param {import("./native-check-local.d.mts").CopyOnDisk | null} before
 * @param {import("./native-check-local.d.mts").CopyOnDisk | null} after
 */
const describeKept = (before, after) => (sealedFor(after) && after?.copyId !== before?.copyId ? "another copy, sealed for the member" : describeCopy(after));

/** Where a start ended other than at the notice and the app: a failed start, a stop screen, or another session screen. @param {import("./native-check-local.d.mts").StartOutcome} outcome */
const endedElsewhere = (outcome) => outcome.failed || outcome.stop !== null || (outcome.screen !== null && outcome.screen !== NOTICE_SCREEN);

/**
 * A start that would open the app, through the encryption notice as a member goes through it.
 * `shown` is what the start showed; `disk` whether it is a Disk start (the status's copy); `fresh`
 * whether this is the first start in the web folder that would open the app (each check's reset
 * empties the app's folder), so the notice is due; `opened` whether an outcome is the app opened.
 * - The notice in a Memory start, or again in a folder where it showed: that problem, nothing pressed.
 * - The notice due: its own Continue pressed (NOTICE_CONTINUE), then the app waited for, COPY_WITHIN
 *   at most, in the same document: the start makes the copy first. Where the window stops instead
 *   (a failed start, a stop screen, another session screen), or what it shows after the wait, is said.
 * - The app opened with no notice when it was due: that problem.
 * Anything else is left to the check, as it came, with no problem.
 * @param {Pick<import("./native-check-local.d.mts").SessionContext, "click" | "now" | "waitFor">} context
 * @param {import("./native-check-local.d.mts").StartOutcome | null} shown
 * @param {{ disk: boolean, fresh: boolean, opened: (outcome: import("./native-check-local.d.mts").StartOutcome) => boolean }} options
 * @returns {Promise<import("./native-check-local.d.mts").ThroughNotice>}
 */
export async function throughNotice(context, shown, { disk, fresh, opened }) {
  if (shown === null || shown.screen !== NOTICE_SCREEN) {
    const missed = disk && fresh && shown !== null && opened(shown);
    return { outcome: shown, notice: false, problem: missed ? "a Disk start in a fresh web folder opened the app with no encryption notice before the first copy" : null };
  }
  if (!disk) return { outcome: shown, notice: true, problem: "the encryption notice showed in a Memory start" };
  if (!fresh) return { outcome: shown, notice: true, problem: "the encryption notice showed again, in a web folder where it had shown" };
  try {
    await context.click(NOTICE_CONTINUE);
  } catch {
    return { outcome: shown, notice: true, problem: "the encryption notice's Continue could not be pressed" };
  }
  const settled = await context.waitFor(async () => {
    const now = await context.now();
    return now !== null && (opened(now) || endedElsewhere(now)) ? now : null;
  }, COPY_WITHIN);
  if (settled !== null && opened(settled)) return { outcome: settled, notice: true, problem: null };
  if (settled !== null) return { outcome: settled, notice: true, problem: `the encryption notice's Continue did not open the app (${describeOutcome(settled)})` };
  const now = await context.now();
  return { outcome: now, notice: true, problem: `the app did not open within ${COPY_WITHIN / 1000} s of the encryption notice's Continue (${describeOutcome(now)})` };
}

/**
 * A reset, the app started, and a new synthetic member of `kind` signed in through the shell's
 * sign_in: the member and whether its start is a Disk start (the status's copy), or why not. In the
 * disk pass (K18) a start that is not a Disk start is why not: the rows' parts about the copy on disk
 * could not be read.
 * @param {import("./native-check-local.d.mts").SessionContext} context
 * @param {import("./local-server.mjs").MemberKind} kind
 */
async function signedIn(context, kind) {
  const cleared = await context.reset();
  if (!cleared.ok) return { member: null, disk: false, why: cleared.refused ? `the reset refused: ${cleared.refused}` : `the reset left something: ${describeReset(cleared)}` };
  await context.start();
  const member = await context.member(kind);
  const answer = await context.signIn(member);
  if (answer.status !== 200) return { member: null, disk: false, why: `the ${kind} member's sign-in answered ${answer.status ?? answer.error ?? "nothing"}` };
  const { copy } = await context.status(member);
  if (context.inDiskPass() && copy !== "disk") return { member: null, disk: false, why: `the disk pass's start is not a Disk start: the shell's status names ${copy === null ? "no copy" : `its copy "${copy}"`}` };
  return { member, disk: copy === "disk", why: null };
}

/**
 * The member signed in and the app's page opened, through the encryption notice in a Disk start (the
 * reset gave a fresh web folder): the member, the page's document mark and whether the start is a
 * Disk start, or why not.
 * @param {import("./native-check-local.d.mts").SessionContext} context
 * @param {import("./local-server.mjs").MemberKind} kind
 */
async function atTheApp(context, kind) {
  const first = await signedIn(context, kind);
  if (!first.member) return { member: null, document: null, disk: false, why: first.why };
  const shown = await context.open(APP_PAGE);
  const through = await throughNotice(context, shown, { disk: first.disk, fresh: true, opened: (outcome) => appOpened(outcome) });
  if (through.problem) return { member: null, document: null, disk: first.disk, why: through.problem };
  if (!appOpened(through.outcome)) return { member: null, document: null, disk: first.disk, why: `the app's page did not open: ${describeOutcome(through.outcome)}` };
  return { member: first.member, document: await context.mark(), disk: first.disk, why: null };
}

/**
 * A Disk start's copy once the app opened: read in the window, and sealed for the member, or why not.
 * @param {import("./native-check-local.d.mts").SessionContext} context
 * @param {import("./native-check-local.d.mts").CheckMember} member
 */
async function copyMade(context, member) {
  const copy = await context.copyOnDisk(member);
  return { copy, why: sealedFor(copy) ? null : `the Disk start opened the app, but the copy on disk is ${describeCopy(copy)}, not a copy sealed for the member` };
}

/** The verdict of a check's problems and notes. @param {string[]} problems @param {string[]} notes */
const verdictOf = (problems, notes) => ({ status: /** @type {"pass" | "fail"} */ (problems.length ? "fail" : "pass"), detail: [...problems, ...notes].join("; ") });

/**
 * LM6 (8v; L4, R4 with K6, N9). The display name the website keeps, changed by SQL while the app shows
 * the member's page: the window's focus, once the page's clock is past the 10 minutes after which it
 * refreshes rather than checks (session-watch.ts), refreshes the session at the server, and the
 * changed snapshot loads the page again, in a new document, with the new name. Then the page's
 * server_request asks for the session's own endpoints, GET and POST, with a query and a trailing
 * slash: each refused by the shell as not the page's (its kind "path"), and none of them sent. In a
 * Disk start the first start goes through the encryption notice, and the reload's, in the same web
 * folder, shows it no more.
 * @param {import("./native-check-local.d.mts").SessionContext} context
 */
export async function lm6(context) {
  const at = await atTheApp(context, "normal");
  if (!at.member) return { status: "fail", detail: at.why ?? "" };
  const { member, document, disk } = at;
  const problems = [];
  const notes = [];
  if ((await context.shownName()) !== member.username) problems.push("before the change, the app did not show the name the website gave the member");
  const label = await context.rename(member);
  const from = context.requests().length;
  await context.comeBack();
  // The reload's start, in the same web folder: the page with the new name, or the notice again.
  const reloaded = await context.waitFor(async () => {
    const now = await context.now();
    if (!now || now.document === document) return null;
    if (now.screen === NOTICE_SCREEN) return now;
    return now.path === APP_PAGE && (await context.shownName()) === label ? now : null;
  }, SHOWN_WITHIN);
  const checks = context.requests().slice(from).filter(isSessionCheck);
  const refreshed = checks.filter((request) => request.status === 200).length;
  if (refreshed === 0) problems.push(`the focus brought no session check the server answered (${checks.length} recorded, statuses ${checks.map((request) => request.status ?? "none").join(", ") || "none"})`);
  const again = await throughNotice(context, reloaded, { disk, fresh: false, opened: (outcome) => appOpened(outcome) });
  if (again.problem) problems.push(`at the reload, ${again.problem}`);
  else if (reloaded === null) {
    const now = await context.now();
    problems.push(`the new name did not show in a new document within ${SHOWN_WITHIN / 1000} s (${now === null ? "nothing read" : `${describeOutcome(now)}, ${now.document === document ? "the same document" : "a new document"}`})`);
  } else {
    notes.push(disk ? `${NOTICE_ONCE}; not again at the reload, in the same web folder` : NO_NOTICE);
    notes.push(`the focus after the page's clock moved: ${refreshed} session check(s) answered 200, then ${APP_PAGE} in a new document with the new name`);
  }

  const mark = context.requests().length;
  const asked = [];
  for (const method of ["GET", "POST"]) for (const path of SESSION_PATHS) asked.push(await context.pageRequest(method, path));
  const sent = context.requests().slice(mark).filter((request) => request.path.startsWith("/api/desktop/session")).length;
  const refused = asked.filter((answer) => answer.refused && answer.kind === "path").length;
  if (refused !== asked.length) problems.push(`the page's server_request refused ${refused} of the ${asked.length} asks for the session's endpoints as not the page's (kinds: ${asked.map((answer) => (answer.refused ? answer.kind ?? "none" : `answered ${answer.status ?? "none"}`)).join(", ")})`);
  if (sent !== 0) problems.push(`${sent} of those asks reached the server`);
  if (refused === asked.length && sent === 0) notes.push(`the page's server_request refused all ${asked.length} asks for GET and POST ${SESSION_PATHS.length} forms of the session's endpoints, and none reached the server`);
  return verdictOf(problems, notes);
}

/**
 * After a change at the server ended the app's session: the focus (the page's clock past the 10
 * minutes) makes the app's next call, its refresh. What the window and the shell show then, and, in
 * a Disk start (`before`, the copy read once the app opened; null in a Memory start), the copy on
 * disk after it.
 * @param {import("./native-check-local.d.mts").SessionContext} context
 * @param {import("./native-check-local.d.mts").CheckMember} member
 * @param {string} document the app's page's document mark
 * @param {import("./native-check-local.d.mts").CopyOnDisk | null} before
 */
async function endedAtTheNextCall(context, member, document, before) {
  const from = context.requests().length;
  await context.comeBack();
  const landed = await context.waitFor(async () => {
    const now = await context.now();
    return now && now.document !== document && now.path === "/login" ? now : null;
  }, SHOWN_WITHIN);
  const checks = context.requests().slice(from).filter(isSessionCheck);
  const state = await context.status(member);
  // Nothing of the member in the sign-in's document: the copy is kept hidden.
  const marker = landed !== null ? await context.holdsMarker(member) : null;
  // The page's next call: refused as signed out by the shell, and nothing sent (the token is no longer the app's to send).
  const mark = context.requests().length;
  const call = await context.pageRequest("POST", ACTION_PATH);
  const sent = context.requests().slice(mark).filter(isActionCall).length;
  const kept = before === null ? null : await context.copyOnDisk(member);
  return { landed: landed !== null, where: landed ?? (await context.now()), statuses: checks.map((request) => request.status), state: state.state, member: state.member, marker, call, sent, before, kept };
}

/**
 * What endedAtTheNextCall read, against the row: the next call's 401, the session ended for the
 * member, /login in a new document with no marker of the member, the page's next call refused as
 * signed out with nothing sent, and in a Disk start the same copy, sealed for the member, on disk.
 * @param {Awaited<ReturnType<typeof endedAtTheNextCall>>} read
 */
function endedProblems(read) {
  const problems = [];
  if (!read.statuses.includes(401)) problems.push(`the app's next call got no 401 (session checks: ${read.statuses.map((status) => status ?? "none").join(", ") || "none"})`);
  if (read.state !== "ended" || !read.member) problems.push(`the session is ${read.state ?? "unread"}${read.member ? "" : ", not the member's"}, not ended`);
  if (!read.landed) problems.push(`/login did not show in a new document within ${SHOWN_WITHIN / 1000} s (${describeOutcome(read.where)})`);
  else if (read.marker !== false) problems.push("/login holds a marker of the member");
  if (!read.call.refused || read.call.kind !== "signedOut") problems.push(`the page's next call was ${read.call.refused ? `refused as ${read.call.kind ?? "nothing named"}` : `answered ${read.call.status ?? "nothing"}`}, not as signed out`);
  if (read.sent !== 0) problems.push(`the page's next call reached the server (${read.sent})`);
  if (read.before !== null && !sameCopy(read.before, read.kept)) problems.push(`after the session ended, the copy on disk is ${describeKept(read.before, read.kept)}, not the same copy sealed for the member`);
  return problems;
}
const describeEnded = (/** @type {Awaited<ReturnType<typeof endedAtTheNextCall>>} */ read) =>
  `the app's next call got 401 (session checks: ${read.statuses.map((status) => status ?? "none").join(", ")}); the session ended; /login in a new document; no member marker in the document at /login; the page's next call refused as signed out, nothing sent`;
/** LM7's and LM8's copy kept hidden, as a Disk start says it, and as a Memory start says it is a Disk start's. */
const KEPT_ON_DISK = "the copy kept, hidden: the same copy, sealed for the member, still on disk";
const KEPT_IN_MEMORY = "a Memory start: no encryption notice; it keeps its copy in memory only, so the copy kept hidden on disk is a Disk start's (the disk pass, K18)";

/**
 * LM7 (8v; server R7, L5). While the app shows the member's page, a second desktop session of the
 * same member, signed in with Node's fetch (no Origin) straight to the server, changes the password
 * through the action call, which ends the member's other sessions. The app's next call then gets 401.
 * In a Disk start the copy its first start made stays on disk, hidden: the same copy, sealed for the
 * member, with nothing of the member in /login's document.
 * @param {import("./native-check-local.d.mts").SessionContext} context
 */
export async function lm7(context) {
  const at = await atTheApp(context, "normal");
  if (!at.member) return { status: "fail", detail: at.why ?? "" };
  const { member, document, disk } = at;
  const made = disk ? await copyMade(context, member) : null;
  if (made?.why) return { status: "fail", detail: made.why };
  const second = await context.remoteSignIn(member);
  if (second.handle === null) return { status: "fail", detail: `the second desktop session's sign-in answered ${second.status}` };
  const next = newPassword();
  const changed = await context.remoteAction(second.handle, "changeOwnPasswordAction", [{ current: member.password, next, confirm: next }]);
  if (changed.status !== 200 || !changed.ok) return { status: "fail", detail: `the password change through the second session's action call answered ${changed.status}${changed.ok ? "" : ", not ok"}` };
  const read = await endedAtTheNextCall(context, member, document, made?.copy ?? null);
  const problems = endedProblems(read);
  return verdictOf(
    problems,
    problems.length ? [] : [disk ? NOTICE_ONCE : KEPT_IN_MEMORY, "the second session (Node's fetch) signed in (200) and changed the password through the action call (200, ok)", describeEnded(read), ...(disk ? [KEPT_ON_DISK] : [])],
  );
}

/**
 * LM8 (8v; server R8, N5). While the app shows the member's page, its desktop session's created_at is
 * moved back 24 hours by SQL: the server refuses a session 24 hours after its sign-in (D1), so the
 * app's next call gets 401. In a Disk start the copy stays on disk, hidden, as in LM7.
 * @param {import("./native-check-local.d.mts").SessionContext} context
 */
export async function lm8(context) {
  const at = await atTheApp(context, "normal");
  if (!at.member) return { status: "fail", detail: at.why ?? "" };
  const { member, document, disk } = at;
  const made = disk ? await copyMade(context, member) : null;
  if (made?.why) return { status: "fail", detail: made.why };
  const moved = await context.ageSessions(member, 24);
  if (moved !== 1) return { status: "fail", detail: `the SQL moved ${moved} desktop session row(s) of the member back, not its one` };
  const read = await endedAtTheNextCall(context, member, document, made?.copy ?? null);
  const problems = endedProblems(read);
  return verdictOf(problems, problems.length ? [] : [disk ? NOTICE_ONCE : KEPT_IN_MEMORY, "its one desktop session row moved back 24 hours", describeEnded(read), ...(disk ? [KEPT_ON_DISK] : [])]);
}

/**
 * LM10 (8v; L7). A member signed in with a temporary password: the start opens /welcome, with its
 * set-password form, and nothing else of the app. A second desktop session of the member (Node's
 * fetch) is signed in; then the permanent password is typed into the form and saved. The action's
 * redirect refreshes the session (the action call, then the session check), then loads the start
 * again in a new document, which opens the app; the second session ends (401), and the app's stays
 * live for the member, its snapshot no longer asking for a new password. In a Disk start no copy is
 * on disk while /welcome shows (row 11 comes before the notice's and the copy's); the new start, the
 * first in the web folder to open the app, shows the encryption notice, and its Continue makes the
 * copy, sealed for the member, before the app opens.
 * @param {import("./native-check-local.d.mts").SessionContext} context
 */
export async function lm10(context) {
  const first = await signedIn(context, "temporary");
  if (!first.member) return { status: "fail", detail: first.why ?? "" };
  const { member, disk } = first;
  const problems = [];
  const notes = [];
  const welcome = await context.open("/");
  const form = welcome?.path === "/welcome" ? await context.text('[data-testid="set-password-form"] button[type="submit"]') : null;
  if (welcome?.path !== "/welcome" || form === null || welcome.screen !== null) return { status: "fail", detail: `the start did not open /welcome with its form: ${describeOutcome(welcome)}` };
  if (disk) {
    const early = await context.copyOnDisk(member);
    if (!noCopy(early)) return { status: "fail", detail: `at /welcome the copy on disk is ${describeCopy(early)}, not none` };
  }
  const second = await context.remoteSignIn(member);
  if (second.handle === null) return { status: "fail", detail: `the second desktop session's sign-in answered ${second.status}` };
  const document = await context.mark();
  const from = context.requests().length;
  const next = newPassword();
  await context.type("#new-password", next);
  await context.type("#new-confirm", next);
  await context.click('[data-testid="set-password-form"] button[type="submit"]');
  /** The app open, out of /welcome and /login. @param {import("./native-check-local.d.mts").StartOutcome} now */
  const isOpen = (now) => now.named && now.screen === null && !["/welcome", "/login"].includes(now.path);
  // The new start, in a new document: the app, or first the encryption notice in a Disk start.
  const shown = await context.waitFor(async () => {
    const now = await context.now();
    return now && now.document !== document && (now.screen === NOTICE_SCREEN || isOpen(now)) ? now : null;
  }, SHOWN_WITHIN);
  const through = shown === null ? null : await throughNotice(context, shown, { disk, fresh: true, opened: isOpen });
  const opened = through?.outcome && isOpen(through.outcome) ? through.outcome : null;
  const made = disk && opened !== null ? await context.copyOnDisk(member) : null;
  const after = context.requests().slice(from);
  const call = after.findIndex(isActionCall);
  const refresh = call < 0 ? -1 : after.findIndex((request, index) => index > call && isSessionCheck(request));
  const state = await context.status(member);
  const other = await context.remoteCheck(second.handle);
  if (call < 0 || after[call]?.status !== 200) problems.push(`the form's action call was ${call < 0 ? "not recorded" : `answered ${after[call]?.status ?? "nothing"}`}`);
  else if (refresh < 0 || after[refresh]?.status !== 200) problems.push(`no session check the server answered followed the action call (${refresh < 0 ? "none recorded" : `answered ${after[refresh]?.status ?? "nothing"}`})`);
  if (through === null) problems.push(`the app did not open in a new document within ${SHOWN_WITHIN / 1000} s (${describeOutcome(await context.now())})`);
  else if (through.problem) problems.push(through.problem);
  if (disk && opened !== null && !sealedFor(made)) problems.push(`once the app opened, the copy on disk is ${describeCopy(made)}, not a copy sealed for the member`);
  if (state.state !== "live" || !state.member || state.mustChangePassword !== false) problems.push(`the app's session is ${state.state ?? "unread"}${state.member ? "" : ", not the member's"}${state.mustChangePassword === false ? "" : ", its snapshot still asking for a new password"}`);
  if (other !== 401) problems.push(`the member's other session's check answered ${other}, not 401`);
  if (!problems.length) {
    notes.push(
      "/welcome with its form alone",
      `the form's action call (200), then a session check (200), then the app opened in a new document (at ${opened?.path})`,
      "the app's session live for the member, no longer asking for a new password; the other session's check 401",
      disk
        ? "a Disk start: no copy on disk at /welcome; the encryption notice at the start after the password, before the first copy, and its Continue made the copy, sealed for the member, and opened the app"
        : "a Memory start: no encryption notice; it keeps its copy in memory only, so no copy at /welcome and the copy made after are a Disk start's (the disk pass, K18)",
    );
  }
  return verdictOf(problems, notes);
}

/**
 * LM11 (8v; L8, start row 12). A member whose first setup is not finished: the start shows
 * setupOnWebsite, with its three buttons, and opens nothing of the app; the session stays live. In a
 * Disk start no copy is on disk beside it: row 12 comes before the notice's and the copy's.
 * @param {import("./native-check-local.d.mts").SessionContext} context
 */
export async function lm11(context) {
  const first = await signedIn(context, "unfinished");
  if (!first.member) return { status: "fail", detail: first.why ?? "" };
  const { member, disk } = first;
  const shown = await context.open("/");
  const state = await context.status(member);
  const problems = [];
  if (shown?.screen !== "setupOnWebsite") problems.push(`the start did not show setupOnWebsite: ${describeOutcome(shown)}`);
  else if (JSON.stringify(shown.buttons) !== JSON.stringify(SETUP_BUTTONS)) problems.push(`setupOnWebsite's buttons: ${shown.buttons.length} (${shown.buttons.every((label) => SETUP_BUTTONS.includes(label)) ? "its own, in another order or count" : "not its own"})`);
  if (shown?.named) problems.push("the app's account name shows: the app opened");
  if (state.state !== "live" || !state.member) problems.push(`the session is ${state.state ?? "unread"}${state.member ? "" : ", not the member's"}, not live`);
  if (disk) {
    const copy = await context.copyOnDisk(member);
    if (!noCopy(copy)) problems.push(`beside setupOnWebsite the copy on disk is ${describeCopy(copy)}, not none`);
  }
  return verdictOf(
    problems,
    problems.length
      ? []
      : [
          `setupOnWebsite at ${shown?.path}, with ${SETUP_BUTTONS.join(", ")}; the app not opened; the session live`,
          disk ? "a Disk start: no encryption notice (setup comes first), and no copy on disk" : "a Memory start: no encryption notice; it keeps any copy in memory only, so no copy on disk is a Disk start's (the disk pass, K18)",
        ],
  );
}

/**
 * LM18 (8v; L12, ADR 0022 decision 1; K2 since 8u). The member's page open; the server stopped
 * (nothing listens at the app's server address); the page opened again, a new document: the start's
 * check cannot reach the server, so it shows connectionNeeded, and no marker of the member (its
 * username, its display name) is in the document. The server back: Try again (or the start's own
 * attempt) opens the page in the same document, with no sign-in request since the stop. The server
 * stopped again: sign_out completes on this PC, as K2 has it: it answers `{restarting: true}`, and a
 * new process comes within 15 s, the old one gone; the next process is signed out (state none, the
 * server's end left pending), the server still stopped, and its sign-in form, given the member's
 * username and password, shows the connection message. The server is back after. In a Disk start
 * the copy its first start made is untouched: the same copy, sealed for the member, beside
 * connectionNeeded and once the page opened again, with no notice again in the same web folder.
 * The next process is followed where the harness can attach to it (Windows, K8); where it cannot
 * (tauri-driver's launch mode) the check says so and why, and is a skip, never a pass.
 * @param {import("./native-check-local.d.mts").SessionContext} context
 */
export async function lm18(context) {
  const at = await atTheApp(context, "normal");
  if (!at.member) return { status: "fail", detail: at.why ?? "" };
  const { member, disk } = at;
  const made = disk ? await copyMade(context, member) : null;
  if (made?.why) return { status: "fail", detail: made.why };
  const before = made?.copy ?? null;
  const problems = [];
  const notes = disk ? [NOTICE_ONCE] : [];
  /** Why the next process was not followed, when it was not (then the check is a skip). @type {string | null} */
  let unfollowed = null;
  const from = context.requests().length;
  await context.halt();
  let up = false;
  try {
    const down = await context.open(APP_PAGE);
    if (down?.screen !== "connectionNeeded") problems.push(`with the server stopped, the start did not show connectionNeeded: ${describeOutcome(down)}`);
    if (await context.holdsMarker(member)) problems.push("with the server stopped, the document holds a marker of the member");
    if (before !== null) {
      const stopped = await context.copyOnDisk(member);
      if (!sameCopy(before, stopped)) problems.push(`with the server stopped, the copy on disk is ${describeKept(before, stopped)}, not the same copy sealed for the member`);
    }
    const document = await context.mark();
    await context.resume();
    up = true;
    // Try again, unless the start's own attempt came first (its button is then gone).
    if ((await context.now())?.screen === "connectionNeeded") await context.click('[data-testid="start-tryAgain"]').catch(() => undefined);
    // The start's attempt, in the same web folder: the page, or the notice again.
    const back = await context.waitFor(async () => {
      const now = await context.now();
      return now && (appOpened(now) || now.screen === NOTICE_SCREEN) ? now : null;
    }, BACK_WITHIN);
    const again = await throughNotice(context, back, { disk, fresh: false, opened: (outcome) => appOpened(outcome) });
    const signIns = context.requests().slice(from).filter(isSignIn).length;
    if (again.problem) problems.push(`with the server back, ${again.problem}`);
    else if (back === null) problems.push(`with the server back, the page did not open within ${BACK_WITHIN / 1000} s (${describeOutcome(await context.now())})`);
    else if (before !== null) {
      const reopened = await context.copyOnDisk(member);
      if (!sameCopy(before, reopened)) problems.push(`with the server back, the page opened on a copy on disk that is ${describeKept(before, reopened)}, not the same copy sealed for the member`);
    }
    if (signIns !== 0) problems.push(`${signIns} sign-in request(s) since the server stopped`);
    notes.push(`with the server stopped: connectionNeeded, no member marker in the document; back: ${APP_PAGE} opened (${back?.document === document ? "in the same document" : "in a new document"}), no sign-in request`);

    await context.halt();
    up = false;
    // K2: native's sign_out answers restarting, then restarts the app; the harness follows the new process where it can.
    const out = await context.signOut();
    if (out.restarting !== true) problems.push(`with the server stopped, the sign-out answered ${out.restarting === null ? `nothing (${out.problem ?? "no reason given"})` : `restarting ${out.restarting}`}`);
    else if (!restartedWell(out.restart)) problems.push(`with the server stopped, the sign-out's restart: ${describeRestartSeen(out.restart)}`);
    else {
      const restarted = `stopped again: the sign-out answered restarting; ${describeRestartSeen(out.restart)} (K2)`;
      if (!out.followed) {
        notes.push(restarted);
        unfollowed = `the next process not followed (${out.why ?? "no reason given"}): its session and its sign-in form not checked`;
      } else {
        const state = await context.status(member);
        if (state.state !== "none") problems.push(`with the server stopped, the next process's session is ${state.state ?? "unread"}, not none`);
        const form = await context.open("/login");
        if (form?.path !== "/login" || form.heading !== "Sign in") problems.push(`with the server stopped, the next process's sign-in form did not show: ${describeOutcome(form)}`);
        else {
          await context.type("#username", member.username);
          await context.type("#password", member.password);
          await context.click('[data-testid="login-form"] button[type="submit"]');
          const said = await context.waitFor(() => context.text('[data-testid="login-error"]'), SHOWN_WITHIN);
          if (said !== CONNECTION_MESSAGE) problems.push(`with the server stopped, the next process's sign-in form said ${said === null ? "nothing" : "something other than the connection message"}`);
          else notes.push(`${restarted}; the next process signed out (state none), the server still stopped; its sign-in form showed the connection message`);
        }
      }
    }
  } finally {
    if (!up) await context.resume();
  }
  notes.push(
    disk
      ? "the copy untouched: the same copy, sealed for the member, with the server stopped and once the page opened again; no notice again"
      : "a Memory start: no encryption notice; it keeps its copy in memory only, so the copy untouched on disk is a Disk start's (the disk pass, K18)",
  );
  if (problems.length) return verdictOf(problems, []);
  // What could not be followed is never counted as passed.
  return unfollowed ? { status: /** @type {const} */ ("skip"), detail: [unfollowed, ...notes].join("; ") } : verdictOf(problems, notes);
}

// ---- 8w: the sign-in and what it leaves (LM1-LM5, LM9, LM12, LM20) -------------------------------
/*
  PLAN-phase8 8w's sign-in rows, from desktop-session.md's L-rows, server.md's R-rows and
  local-protection.md's F-rows: the signed-out start (LM1: L1, N1), a wrong password (LM2: R5, L2), a
  sign-in through the form (LM3: R1, L3, N2, N12's first half, F2), where the session's token may never
  be (LM4: R2, SC12), what the recording shows of every request (LM5: R3, L13), the same member again
  (LM9: L6, F2), an inactive member and one deactivated by SQL (LM12: L9 without its deletion half),
  and the throttle (LM20: R6, L10), last of step B. LM1, LM2 and LM20 stay signed out, through 8v's
  harness (SessionContext); LM3, LM4, LM5, LM9 and LM12 sign in through the page's own form, through
  8p's (SignInContext: attached sessions, K8, on Windows), each with a fresh normal member of its own,
  keyed by its id, so the server's rows it counts are its own. Each starts from a reset. In the disk
  pass (K18) every start is a Disk start: a fresh web folder's first start that would open the app
  shows the encryption notice before the first copy, and the copy's parts are read on disk
  (COPY_READ); a Memory start keeps its copy in memory only, and those parts are a Disk start's.

  A sign-out removes the member's folder and restarts the app (K2, 8p), so LM9's "the same member
  signs in again: the same folder, the same copyId" is after a relaunch and after a session that ended
  without a sign-out: its row deleted by SQL and the next call refused, the folder still claimed for
  the member (F2), its copy hidden until the member's next sign-in opens it. LM12's member is a normal
  one deactivated by SQL, which writes no note in ended_desktop_sessions (K3's interim): the inactive
  kind (local-server.mjs) never signed in, so it has no copy of its own, and gives L9's first sentence
  at LM12's start. The recording keeps statuses alone: a 401's kind is read in what follows it.

  What a check says is paths, counts, kinds, statuses and booleans: never a name, a username, a
  password, a token, a copy's id, or an alert's text other than the app's own sentences, named.

  Passed on Windows, each a Disk start in the disk pass, in Desktop run 50562713133 (20 Dec 2026, at
  0aa6e7b), local mode A's 15 of 16 (LM18 alone failed, at its sign-out, before 8u) and local mode
  B's 17 of 17. LM1 in 5 s and LM2 in 6 s. LM3 in 21 s, through the notice: the attempt asked again
  answered 200 with no request and no token. LM4 in 24 s: 2202 files read, 1 unreadable (EPERM).
  LM5 in 22 s: 4 requests; its action call, IdentityContext's call(), is refused as no call (args
  null: 400, once the bearer has given a session). LM9 in 36 s: the same copyId after the relaunch
  and after the ended session. LM12 in 31 s: one end check after the refusal, answered 401, and the
  4 markers kept. LM20 last, in 13 s: 16 of the throttle's rows and a wait of 15 minutes.
*/
/** The server's sentence for a wrong username or password (src/domain/login-messages.ts, explainLoginFailure, for a username with no "@"). */
export const GENERIC_REFUSAL = "Username or password not recognised. Forgot your password? Ask an admin to issue a temporary one. Owners who forgot their username or password can use owner recovery (link below).";
/** The throttle's sentence (src/server/auth/sign-in.ts, tooManyAttempts): the wait in whole minutes. */
export const THROTTLE_MESSAGE = /^Too many failed attempts\. Try again in (\d+) minutes?\.$/;
/** The wrong sign-ins the throttle lets through in its window (throttle.ts, MAX_FAILURES): the next one is refused. */
export const THROTTLE_AFTER = 8;
/** The throttle's window in minutes (throttle.ts, WINDOW_MS): no wait is longer. */
export const THROTTLE_WINDOW_MINUTES = 15;
/** The installation's name a signed-out desktop shows (build/installation-name.ts), as the brand's frame writes it (its shortName, in capitals). */
export const INSTALLATION_NAME = "UNIIVERSE";
/** The brand frame's wordmark, which shows it where there is no logo (src/components/auth/brand-frame-view.tsx). */
export const BRAND_NAME = '[data-testid="brand-wordmark-text"]';
/** The sign-in form's alert, its button, and the button's text while no sign-in is pending ("Signing in…" while one is). */
export const LOGIN_ALERT = '[data-testid="login-error"]';
export const LOGIN_SUBMIT = '[data-testid="login-form"] button[type="submit"]';
export const SUBMIT_IDLE = "Sign in";
/** How long a check waits for the end check a refused sign-in starts (commands.rs, Trigger::Refused), then for a second one, which must not come. */
export const END_CHECK_WITHIN = 15_000;
export const END_CHECK_SETTLE = 3_000;
/** How long LM4's scan of the app's files may take: an unfinished scan fails the row. */
export const TOKEN_SCAN_WITHIN = 180_000;
/** The page's places PAGE_TOKENS reads, in its order. */
export const PAGE_PLACES = Object.freeze(["local storage", "session storage", "IndexedDB's databases", "cookies", "the address", "the document"]);
/**
 * Each of the page's places (PAGE_PLACES) with the encodings in which it holds a desktop token's
 * shape (tokenFormsInText, whose own source it runs): web storage's keys and values, IndexedDB's
 * database names, the cookies, the address and the document. native-check.mjs runs it in the window's
 * document, so the texts stay there; only the encodings come back.
 */
export const PAGE_TOKENS = `const forms = ${tokenFormsInText};
  const stored = (storage) => { const all = []; for (let index = 0; index < storage.length; index += 1) { const key = storage.key(index); all.push([key, storage.getItem(key)]); } return JSON.stringify(all); };
  const databases = typeof indexedDB === "object" && indexedDB !== null && typeof indexedDB.databases === "function" ? await indexedDB.databases().catch(() => []) : [];
  const texts = [stored(localStorage), stored(sessionStorage), JSON.stringify(databases.map((database) => database.name ?? "")), document.cookie, location.href, document.documentElement.outerHTML];
  return ${JSON.stringify(PAGE_PLACES)}.map((place, index) => ({ place, forms: forms(texts[index]) }));`;
/** Where the row's copy part stands in a Memory start. */
const MEMORY_COPY = "a Memory start: it keeps its copy in memory only, so the copy's part on disk is a Disk start's (the disk pass, K18)";

/**
 * Whether the window is at the sign-in, signed out: /login, its own heading, nothing of a member, and
 * no session screen, stop screen or failure.
 * @param {import("./native-check-local.d.mts").StartOutcome | null} outcome
 */
export function atSignIn(outcome) {
  return outcome !== null && outcome.path === "/login" && outcome.heading === "Sign in" && !outcome.named && outcome.screen === null && outcome.stop === null && !outcome.failed;
}

/**
 * The throttle's wait, in minutes, from its sentence; null for any other text.
 * @param {string | null} text
 */
export function throttleMinutes(text) {
  const match = text === null ? null : THROTTLE_MESSAGE.exec(text);
  return match ? Number(match[1]) : null;
}

/**
 * The form's alert by what it is, never its text.
 * @param {string | null} text
 */
export function describeAlert(text) {
  if (text === null) return "nothing";
  if (text === GENERIC_REFUSAL) return "the server's sentence for a wrong username or password";
  const minutes = throttleMinutes(text);
  if (minutes !== null) return `the throttle's sentence, ${minutes} minute${minutes === 1 ? "" : "s"} to wait`;
  if (text === CONNECTION_MESSAGE) return "the connection message";
  return "another text";
}

/**
 * Whether a start's page (the identity harness's reading) is the app open: a path, neither the
 * sign-in nor the password step, and no screen.
 * @param {import("./native-check-local.d.mts").PageSeen | null} seen
 */
export function pageOpened(seen) {
  return seen !== null && seen.path !== null && seen.path !== "/login" && seen.path !== "/welcome" && seen.screen === null;
}

/**
 * A start's page in words: its screen, or the path it opened at.
 * @param {import("./native-check-local.d.mts").PageSeen | null} seen
 */
export function describePage(seen) {
  if (seen === null || seen.path === null) return "with no page";
  return seen.screen !== null ? `at the ${seen.screen} screen` : `opened at ${seen.path}`;
}

/**
 * Whether a recorded sign-in went as the desktop's: its User-Agent the desktop's, and no Authorization or Cookie.
 * @param {import("./local-server.mjs").RecordedRequest | null | undefined} request
 */
const sentAsTheDesktop = (request) =>
  !!request && request.requestHeaders.includes("user-agent") && request.desktopAgent && !request.requestHeaders.includes("authorization") && !request.requestHeaders.includes("cookie");
/** A recorded sign-in in words: its status and headers, as booleans. @param {import("./local-server.mjs").RecordedRequest | null | undefined} request */
const describeSignInRequest = (request) =>
  request
    ? `answered ${request.status ?? "nothing"}; the desktop's User-Agent ${yesNo(request.requestHeaders.includes("user-agent") && request.desktopAgent)}, Authorization ${request.requestHeaders.includes("authorization") ? "YES" : "no"}, Cookie ${request.requestHeaders.includes("cookie") ? "YES" : "no"}`
    : "none recorded";
/** Where a Disk start was due and did not come. @param {"disk" | "memory" | null} mode */
const notDisk = (mode) => `the disk pass's start is not a Disk start: the shell's status names ${mode === null ? "no copy" : `its copy "${mode}"`}`;

/**
 * Runs a signed-out row from a reset, and ends the app's session whatever happened: the row's verdict.
 * @param {import("./native-check-local.d.mts").SessionContext} context
 * @param {() => Promise<{ status: "pass" | "fail", detail: string }>} body
 */
async function signedOutFromReset(context, body) {
  const first = await context.reset();
  if (!first.ok) return resetFailed(first);
  try {
    return await body();
  } finally {
    await context.end().catch(() => {});
  }
}

/** A wrong password, random per attempt and never printed. */
const wrongPassword = () => `wrong-${randomBytes(12).toString("hex")}`;

/**
 * Waits until the sign-in form's button is idle (no sign-in pending): whether it came.
 * @param {import("./native-check-local.d.mts").SessionContext} context
 */
const formIdle = async (context) => (await context.waitFor(async () => ((await context.text(LOGIN_SUBMIT)) === SUBMIT_IDLE ? true : null), SHOWN_WITHIN)) === true;

/**
 * The member's username and a wrong password through the form, as a person types them, then its
 * button: the `n`-th sign-in request recorded since `from` once answered (null when none came), and
 * the form's alert once the button is idle again (the alert of the attempt before stays until then).
 * @param {import("./native-check-local.d.mts").SessionContext} context
 * @param {import("./native-check-local.d.mts").CheckMember} member
 * @param {number} from
 * @param {number} n
 * @returns {Promise<import("./native-check-local.d.mts").WrongSignIn>}
 */
async function wrongSignIn(context, member, from, n) {
  await formIdle(context);
  await context.type("#username", member.username);
  await context.type("#password", wrongPassword());
  await context.click(LOGIN_SUBMIT);
  const request = await context.waitFor(async () => {
    const nth = context.requests().slice(from).filter(isSignIn)[n - 1];
    return nth !== undefined && nth.status !== null ? nth : null;
  }, SHOWN_WITHIN);
  const idle = await formIdle(context);
  return { request, alert: idle ? await context.text(LOGIN_ALERT) : null };
}

/**
 * LM1's verdict (L1, N1): the app's start and "/" each at the sign-in, the frame naming the
 * installation, no session and no credential, and in a Disk start no copy on disk.
 * @param {import("./native-check-local.d.mts").Lm1Seen} seen
 */
export function lm1Verdict(seen) {
  const t = tally();
  t.check(atSignIn(seen.landed), `the app's start: ${describeOutcome(seen.landed)}`);
  t.check(atSignIn(seen.opened), `"/" opened: ${describeOutcome(seen.opened)}`);
  t.check(seen.name === INSTALLATION_NAME, `the sign-in's frame names ${seen.name === null ? "nothing" : seen.name === INSTALLATION_NAME ? "the installation" : "something other than the installation"}`);
  t.check(seen.state === "none" && seen.credentials === 0, `signed out: the session ${seen.state ?? "not read"}, ${seen.credentials ?? "unread"} credential(s) naming the identifier`);
  if (seen.inDiskPass && seen.copy !== "disk") t.check(false, notDisk(seen.copy));
  else if (seen.copy === "disk") t.check(noCopy(seen.onDisk), `a Disk start: the copy on disk ${describeCopy(seen.onDisk)}`);
  else t.check(true, MEMORY_COPY);
  return t.verdict();
}

/**
 * LM1 (L1, N1): signed out. From a reset, the app's start lands on /login, the frame naming the
 * installation (no Branding can be read with nobody signed in: fallback-name.ts); "/" opened goes to
 * /login (the router's gate, 8r); the shell's status names no session and no credential is stored; in
 * a Disk start the window's private file system holds no copy.
 * @param {import("./native-check-local.d.mts").SessionContext} context
 */
export function lm1(context) {
  return signedOutFromReset(context, async () => {
    await context.start();
    const landed =
      (await context.waitFor(async () => {
        const now = await context.now();
        return atSignIn(now) ? now : null;
      }, SHOWN_WITHIN)) ?? (await context.now());
    const name = await context.text(BRAND_NAME);
    const opened = await context.open("/");
    // A member who never signed in on this PC: the status names none, and no copy is anyone's.
    const member = await context.member("normal");
    const { state, copy } = await context.status(member);
    const onDisk = copy === "disk" ? await context.copyOnDisk(member) : null;
    const { credentials } = await context.state();
    return lm1Verdict({ landed, opened, name, state, copy, onDisk, credentials, inDiskPass: context.inDiskPass() });
  });
}

/**
 * LM2's verdict (R5, L2): one sign-in request as the desktop's, answered 401; the form shows the
 * server's sentence; nothing stored.
 * @param {import("./native-check-local.d.mts").Lm2Seen} seen
 */
export function lm2Verdict(seen) {
  const t = tally();
  t.check(atSignIn(seen.form), `the sign-in form: ${describeOutcome(seen.form)}`);
  const request = seen.attempt?.request ?? null;
  t.check(seen.sent === 1 && request?.status === 401 && sentAsTheDesktop(request), `the wrong password: ${seen.sent} sign-in request(s), ${describeSignInRequest(request)}`);
  t.check(seen.attempt?.alert === GENERIC_REFUSAL, `the form said ${describeAlert(seen.attempt?.alert ?? null)}`);
  t.check(seen.after.credentials === seen.before.credentials && seen.state === "none", `nothing stored: ${seen.before.credentials} credential(s) naming the identifier before, ${seen.after.credentials} after; the session ${seen.state ?? "not read"}`);
  return t.verdict();
}

/**
 * LM2 (R5, L2): a wrong password through the page's own form, as a person types it: one sign-in
 * request, sent as the desktop's, answered 401; the form shows the server's own sentence; nothing is
 * stored (the credential count unchanged, no session).
 * @param {import("./native-check-local.d.mts").SessionContext} context
 */
export function lm2(context) {
  return signedOutFromReset(context, async () => {
    await context.start();
    const member = await context.member("normal");
    const before = await context.state();
    const form = await context.open("/login");
    const from = context.requests().length;
    const attempt = atSignIn(form) ? await wrongSignIn(context, member, from, 1) : null;
    const sent = context.requests().slice(from).filter(isSignIn).length;
    const after = await context.state();
    const { state } = await context.status(member);
    return lm2Verdict({ form, attempt, sent, before, after, state });
  });
}

/**
 * LM20's verdict (R6, L10): the first THROTTLE_AFTER wrong sign-ins each answered 401 with the
 * server's sentence, the next 429 with Retry-After and the throttle's sentence, its wait within the
 * window; each sent as the desktop's; nothing stored; the throttle's rows none before, some after, and
 * kept by the reset inside LM20.
 * @param {import("./native-check-local.d.mts").Lm20Seen} seen
 */
export function lm20Verdict(seen) {
  const t = tally();
  t.check(atSignIn(seen.form), `the sign-in form: ${describeOutcome(seen.form)}`);
  const refused = seen.attempts.slice(0, THROTTLE_AFTER);
  const generic = refused.filter((attempt) => attempt.request?.status === 401 && sentAsTheDesktop(attempt.request) && attempt.alert === GENERIC_REFUSAL).length;
  t.check(
    refused.length === THROTTLE_AFTER && generic === THROTTLE_AFTER,
    `the first ${THROTTLE_AFTER} wrong sign-ins: ${generic} answered 401 as the desktop's with the server's sentence (statuses ${refused.map((attempt) => attempt.request?.status ?? "none").join(", ") || "none"})`,
  );
  const last = seen.attempts[THROTTLE_AFTER] ?? null;
  const minutes = throttleMinutes(last?.alert ?? null);
  const throttled = last?.request?.status === 429 && last.request.responseHeaders.includes("retry-after") && sentAsTheDesktop(last.request) && minutes !== null && minutes >= 1 && minutes <= THROTTLE_WINDOW_MINUTES;
  t.check(
    throttled,
    `the ${THROTTLE_AFTER + 1}th: ${last ? `${describeSignInRequest(last.request)}, Retry-After ${yesNo(!!last.request?.responseHeaders.includes("retry-after"))}; the form said ${describeAlert(last.alert)}` : "not made"}`,
  );
  t.check(seen.sent === THROTTLE_AFTER + 1, `${seen.sent} sign-in request(s) recorded`);
  t.check(seen.after.credentials === seen.before.credentials && seen.state === "none", `nothing stored: ${seen.before.credentials} credential(s) naming the identifier before, ${seen.after.credentials} after; the session ${seen.state ?? "not read"}`);
  t.check(seen.before.authFailures === 0 && seen.after.authFailures > 0, `the throttle's rows: ${seen.before.authFailures} after the first reset cleared them, ${seen.after.authFailures} after the attempts`);
  t.check(
    seen.kept !== null && seen.kept.ok && seen.kept.authFailures === null && seen.left === seen.after.authFailures,
    seen.kept === null ? "the reset inside LM20 was not made" : `the reset inside LM20: ${describeReset(seen.kept)}; ${seen.left ?? "unread"} row(s) of auth_failures after it`,
  );
  return t.verdict();
}

/**
 * LM20 (R6, L10): the throttle, last of step B. From a reset that cleared auth_failures, the same
 * member's username with a wrong password, THROTTLE_AFTER times through the form, then once more: the
 * 9th is refused before its password is checked, with the throttle's sentence and its wait. Nothing is
 * stored. A reset inside LM20 (keepAuthFailures) then keeps the throttle's rows, and LM20 counts them.
 * @param {import("./native-check-local.d.mts").SessionContext} context
 */
export function lm20(context) {
  return signedOutFromReset(context, async () => {
    await context.start();
    const member = await context.member("normal");
    const before = await context.state();
    const form = await context.open("/login");
    const from = context.requests().length;
    /** @type {import("./native-check-local.d.mts").WrongSignIn[]} */
    const attempts = [];
    if (atSignIn(form)) {
      for (let n = 1; n <= THROTTLE_AFTER + 1; n += 1) {
        const attempt = await wrongSignIn(context, member, from, n);
        attempts.push(attempt);
        if (attempt.request === null) break;
      }
    }
    const sent = context.requests().slice(from).filter(isSignIn).length;
    const after = await context.state();
    const { state } = await context.status(member);
    const kept = await context.reset({ keepAuthFailures: true });
    const left = (await context.state()).authFailures;
    return lm20Verdict({ form, attempts, sent, before, after, state, kept, left });
  });
}

/**
 * LM3's verdict (R1, L3, N2, N12, F2).
 * @param {import("./native-check-local.d.mts").Lm3Seen} seen
 */
export function lm3Verdict(seen) {
  const t = tally();
  const disk = seen.mode === "disk";
  if (seen.inDiskPass && !disk) t.check(false, notDisk(seen.mode));
  t.check(seen.answer.status === 200 && !seen.answer.restarting, `the sign-in through the form: ${seen.answer.status ?? seen.answer.kind ?? "no answer"}${seen.answer.restarting ? ", RESTARTING" : ""}`);
  const request = seen.signIns[0] ?? null;
  t.check(seen.signIns.length === 1 && request?.status === 200 && sentAsTheDesktop(request), `${seen.signIns.length} sign-in request(s): ${describeSignInRequest(request)}`);
  const { replay } = seen;
  t.check(
    replay !== null && replay.status === 200 && replay.restarting === false && replay.tokens.length === 0 && replay.sent === 0,
    `the page's attempt asked of the shell again (K11): ${replay === null ? "not asked" : `answered ${replay.status ?? "nothing"}, restarting ${replay.restarting ?? "unread"}, a token's shape in it: ${replay.tokens.length ? replay.tokens.join(" and ") : "none"}, ${replay.sent} request(s) sent`}`,
  );
  t.check(seen.statusTokens.length === 0 && seen.snapshot === true, `the session's status: a token's shape in it: ${seen.statusTokens.length ? seen.statusTokens.join(" and ") : "none"}; its snapshot the member's: ${seen.snapshot === null ? "NO SNAPSHOT" : yesNo(seen.snapshot)}`);
  const notice = seen.shown?.screen === NOTICE_SCREEN;
  if (disk) {
    t.check(notice && noCopy(seen.atNotice), `a Disk start in a fresh web folder: the encryption notice first: ${yesNo(notice)} (${describePage(seen.shown)}), the copy on disk then ${describeCopy(seen.atNotice)}`);
    t.check(pageOpened(seen.opened) && sealedFor(seen.made), `its Continue: the app ${describePage(seen.opened)}, the copy on disk ${describeCopy(seen.made)}`);
  } else t.check(!notice && pageOpened(seen.opened), `${notice ? "the encryption notice IN A MEMORY START" : "no encryption notice"}; the app ${describePage(seen.opened)}; ${MEMORY_COPY}`);
  t.check(seen.status.state === "live" && seen.status.member === seen.who, `the session ${seen.status.state ?? "not read"}${seen.status.member === seen.who ? ", the member's" : ""}`);
  const sameFolder = seen.before !== null && seen.after !== null && seen.after.folder === seen.before.folder;
  const claimed = seen.before !== null && seen.before.owner === null && seen.after?.owner === seen.tag && sameFolder;
  t.check(claimed, `the folder claimed in place: ${yesNo(claimed)} (before the sign-in ${describeWeb(seen.before, seen.tag)}; after it ${describeWeb(seen.after, seen.tag)}; the same folder id: ${yesNo(sameFolder)})`);
  t.check(seen.rows.rows === 1 && seen.rows.desktop === 1 && seen.rows.agent === 1, `the member's session rows: ${seen.rows.rows}, with client desktop ${seen.rows.desktop}, with the agent UNIIVERSE-Desktop/ ${seen.rows.agent}`);
  return t.verdict();
}

/**
 * LM3 (R1, L3, N2, N12's first half, F2): the normal account signs in through the page's own form,
 * with an attempt id of the check's (the page's crypto.randomUUID). One sign-in request, as the
 * desktop's; the page's 200 holds no token (its attempt asked of the shell again, K11: the same
 * answer, nothing sent); the status's snapshot is the member's and holds no token. In a Disk start the
 * encryption notice shows first, with no copy before its Continue; its Continue opens the app and
 * makes the copy, sealed for the account. The session is live, the folder claimed in place (F2: its
 * owner the member's tag, the same folder id), and the member's one row is a desktop row whose agent
 * is UNIIVERSE-Desktop/.
 * @param {import("./native-check-local.d.mts").SignInContext} context
 */
export function lm3(context) {
  return fromReset(context, async (t) => {
    const who = "lm3";
    const launched = await context.launch();
    needed(launched.attached, `the launch: no session attached (${launched.why ?? "no reason given"})`);
    const before = context.web();
    const mark = context.mark();
    const attempt = randomUUID();
    const answer = await context.signIn(who, { attempt });
    const mode = await context.mode();
    const shown = await context.page();
    const notice = shown.screen === NOTICE_SCREEN;
    const atNotice = notice && mode === "disk" ? await context.copy(who) : null;
    const opened = notice ? await context.press("continue") : shown;
    const made = mode === "disk" ? await context.copy(who) : null;
    const status = await context.status();
    const read = await context.statusRead(who);
    const after = context.web();
    const signIns = context.requests().slice(mark).filter(isSignIn);
    const replay = answer.status === 200 && !answer.restarting ? await context.replay(attempt) : null;
    const rows = await context.sessions(who);
    const verdict = lm3Verdict({
      who,
      tag: context.tag(who),
      inDiskPass: context.inDiskPass(),
      mode,
      before,
      answer,
      signIns,
      replay,
      shown,
      opened,
      atNotice,
      made,
      status: { state: status.state, member: status.member },
      snapshot: read.snapshot,
      statusTokens: read.tokens,
      after,
      rows,
    });
    t.check(verdict.status === "pass", verdict.detail);
  });
}

/**
 * LM4's verdict (R2, SC12): no token's shape in the page's places, the app's files (a scan finished
 * within its time, that read files) or the server's output. A file the scan could not read is said.
 * @param {import("./native-check-local.d.mts").Lm4Seen} seen
 */
export function lm4Verdict(seen) {
  const t = tally();
  const read = seen.page !== null && seen.page.length === PAGE_PLACES.length;
  const holding = (seen.page ?? []).filter((place) => place.forms.length > 0);
  t.check(
    read && holding.length === 0,
    !read ? "the page's places could not be read" : holding.length ? `a token's shape in the page: ${holding.map((place) => `${place.place} as ${place.forms.join(" and ")}`).join("; ")}` : `no token's shape in the page's ${PAGE_PLACES.join(", ")}`,
  );
  t.check(seen.files.holding === 0 && !seen.files.unfinished && seen.files.files > 0, `the app's files: ${describeTokenScan(seen.files)}`);
  t.check(seen.server.length === 0, seen.server.length ? `a token's shape in the server's output, as ${seen.server.join(" and ")}` : "no token's shape in the server's output");
  return t.verdict();
}

/**
 * LM4 (R2, SC12): the token is nowhere it may not be. Signed in through the form, the app open: the
 * page's web storage, IndexedDB's names, cookies, address and document hold no token's shape, in any
 * of the four encodings; once the app has closed, neither do the app's folder (the WebView2 folder in
 * use is inside it), %APPDATA%\<identifier> or %TEMP%'s files newer than the run; nor does anything
 * the server printed.
 * @param {import("./native-check-local.d.mts").SignInContext} context
 */
export function lm4(context) {
  return fromReset(context, async (t) => {
    const who = "lm4";
    const launched = await context.launch();
    needed(launched.attached, `the launch: no session attached (${launched.why ?? "no reason given"})`);
    const signedIn = await formSignIn(context, who, t);
    needed(signedIn.ok, "the sign-in did not give a live session in a claimed folder");
    const opened = await context.page();
    t.check(pageOpened(opened), `the app ${describePage(opened)}`);
    const page = await context.pageTokens();
    await context.close();
    const files = await context.fileTokens();
    const verdict = lm4Verdict({ page, files, server: context.serverTokens() });
    t.check(verdict.status === "pass", verdict.detail);
  });
}

/** The desktop's own routes (src/app/api/desktop): every one but the sign-in takes the session's bearer. */
const DESKTOP_ROUTES = "/api/desktop/";
const IMAGE_ROUTES = "/api/desktop/images/";

/**
 * LM5's verdict (R3, L13): the recording of a session, request by request.
 * @param {readonly import("./local-server.mjs").RecordedRequest[]} requests
 */
export function lm5Verdict(requests) {
  const t = tally();
  const has = (/** @type {import("./local-server.mjs").RecordedRequest} */ request, /** @type {string} */ name) => request.requestHeaders.includes(name);
  const count = (/** @type {(request: import("./local-server.mjs").RecordedRequest) => boolean} */ test) => requests.filter(test).length;
  const signIns = requests.filter(isSignIn);
  const pictures = count((request) => request.method === "GET" && request.path.startsWith(IMAGE_ROUTES));
  const bearer = requests.filter((request) => request.path.startsWith(DESKTOP_ROUTES) && !isSignIn(request));
  t.check(signIns.length > 0 && pictures > 0, `the recording: ${requests.length} request(s), ${signIns.length} sign-in(s), ${pictures} picture fetch(es)`);
  const signInWith = signIns.filter((request) => has(request, "authorization") || has(request, "cookie")).length;
  t.check(signInWith === 0, `sign-ins with Authorization or Cookie: ${signInWith}`);
  const outside = count((request) => has(request, "authorization") && !request.path.startsWith(DESKTOP_ROUTES));
  t.check(outside === 0, `requests with Authorization outside ${DESKTOP_ROUTES}: ${outside}`);
  const withoutBearer = bearer.filter((request) => !has(request, "authorization")).length;
  t.check(withoutBearer === 0, `requests to the desktop's routes but the sign-in without Authorization: ${withoutBearer} of ${bearer.length}`);
  const browserHeaders = count((request) => request.requestHeaders.some((name) => name === "origin" || name === "cookie" || name.startsWith("sec-fetch-")));
  t.check(browserHeaders === 0, `requests with Origin, Cookie or Sec-Fetch-*: ${browserHeaders}`);
  const inTarget = count((request) => request.tokenInTarget);
  t.check(inTarget === 0, `requests with a token's shape in their target: ${inTarget}`);
  const setCookie = count((request) => request.responseHeaders.includes("set-cookie"));
  t.check(setCookie === 0, `answers with Set-Cookie: ${setCookie}`);
  const agentless = count((request) => !has(request, "user-agent") || !request.desktopAgent);
  t.check(agentless === 0, `requests without the desktop's User-Agent: ${agentless}`);
  return t.verdict();
}

/**
 * LM5 (R3, L13): what the recording proxy holds of a session: from before the launch, the app signs
 * in through the form, the page draws a member's picture through the shell's bearer route, and makes
 * an action call. Its verdict is lm5Verdict's, over every request since the launch.
 * @param {import("./native-check-local.d.mts").SignInContext} context
 */
export function lm5(context) {
  return fromReset(context, async (t) => {
    const who = "lm5";
    const mark = context.mark();
    const launched = await context.launch();
    needed(launched.attached, `the launch: no session attached (${launched.why ?? "no reason given"})`);
    const signedIn = await formSignIn(context, who, t);
    needed(signedIn.ok, "the sign-in did not give a live session in a claimed folder");
    const opened = await context.page();
    t.check(pageOpened(opened), `the app ${describePage(opened)}`);
    const drawn = await context.picture(who);
    t.check(drawn.loaded, `the member's picture, drawn by the page through the shell: ${drawn.loaded ? `shown${drawn.ms === null ? "" : ` after ${drawn.ms} ms`}` : "NOT shown"}`);
    const call = await context.call();
    t.check(call.status !== null, `an action call through the page's own invoke: answered ${call.status ?? "nothing"}`);
    const verdict = lm5Verdict(context.requests().slice(mark));
    t.check(verdict.status === "pass", verdict.detail);
  });
}

/**
 * LM9's verdict (L6, F2).
 * @param {import("./native-check-local.d.mts").Lm9Seen} seen
 */
export function lm9Verdict(seen) {
  const t = tally();
  const disk = seen.mode === "disk";
  if (seen.inDiskPass && !disk) t.check(false, notDisk(seen.mode));
  const inFolder = (/** @type {import("./native-check-local.d.mts").WebState | null} */ web) => web !== null && web.folder === seen.folder && web.owner === seen.tag;
  const live = (/** @type {{ state: string | null, member: string | null }} */ status) => status.state === "live" && status.member === seen.who;
  t.check(
    seen.first.notice === disk && pageOpened(seen.first.page) && (!disk || sealedFor(seen.first.made)),
    `the first sign-in: ${seen.first.notice ? "the encryption notice, then its Continue" : "no encryption notice"}${disk === seen.first.notice ? "" : disk ? " (DUE in a Disk start's fresh web folder)" : " (IN A MEMORY START)"}; the app ${describePage(seen.first.page)}${disk ? `; the copy on disk ${describeCopy(seen.first.made)}` : ""}`,
  );
  const { back } = seen;
  t.check(
    pageOpened(back.page) && live(back.status) && inFolder(back.web) && (!disk || sameCopy(seen.first.made, back.copy)),
    `after a relaunch: the app ${describePage(back.page)}; the session ${back.status.state ?? "not read"}${back.status.member === seen.who ? ", the member's" : ""}; the same folder, claimed for the member: ${yesNo(inFolder(back.web))}${disk ? `; the copy on disk ${describeKept(seen.first.made, back.copy)}` : ""}`,
  );
  t.check(seen.ended.deleted > 0 && seen.ended.call === 401 && seen.ended.ended, `a session that ended without a sign-out: ${seen.ended.deleted} row(s) deleted by SQL; the next call answered ${seen.ended.call ?? "nothing"}; the session ended: ${yesNo(seen.ended.ended)}`);
  const { again } = seen;
  t.check(
    again.answer.status === 200 && !again.answer.restarting && pageOpened(again.page) && live(again.status) && inFolder(again.web),
    `the same member's sign-in again: ${again.answer.status ?? again.answer.kind ?? "no answer"}${again.answer.restarting ? ", RESTARTING" : ""}; the app ${describePage(again.page)}; the session ${again.status.state ?? "not read"}${again.status.member === seen.who ? ", the member's" : ""}; the same folder, claimed for the member: ${yesNo(inFolder(again.web))}`,
  );
  if (disk) t.check(sameCopy(seen.first.made, again.copy), `the same copyId: ${yesNo(sameCopy(seen.first.made, again.copy))} (the copy on disk ${describeKept(seen.first.made, again.copy)})`);
  else t.check(true, MEMORY_COPY);
  return t.verdict();
}

/**
 * LM9 (L6, F2): the same member signs in again: the same folder, the same copyId. A sign-out removes
 * the member's folder and restarts the app (K2), so "again" is after a relaunch, then after a session
 * that ended without one. The member signs in through the form (a Disk start through the notice,
 * making the copy); the app closes and is launched again on its folder: live, in the same folder, on
 * the same copy. Its row deleted by SQL, the next call gets 401 and the session ends; its sign-in
 * through the form then claims the same folder in place, with no restart and no notice, and opens the
 * same copy.
 * @param {import("./native-check-local.d.mts").SignInContext} context
 */
export function lm9(context) {
  return fromReset(context, async (t) => {
    const who = "lm9";
    const launched = await context.launch();
    needed(launched.attached, `the launch: no session attached (${launched.why ?? "no reason given"})`);
    const signedIn = await formSignIn(context, who, t);
    needed(signedIn.ok && signedIn.state !== null, "the sign-in did not give a live session in a claimed folder");
    const folder = /** @type {import("./native-check-local.d.mts").WebState} */ (signedIn.state).folder;
    const mode = await context.mode();
    const disk = mode === "disk";
    const first = { notice: signedIn.notice, page: await context.page(), made: disk ? await context.copy(who) : null };
    await context.close();
    const relaunched = await context.launch({ keep: true });
    needed(relaunched.attached, `the relaunch: no session attached (${relaunched.why ?? "no reason given"})`);
    const backPage = await context.page();
    const backStatus = await context.status();
    const back = { page: backPage, status: { state: backStatus.state, member: backStatus.member }, web: context.web(), copy: disk ? await context.copy(who) : null };
    const deleted = await context.deleteRows(who);
    const call = await context.call();
    const ended = { deleted, call: call.status, ended: await context.until("ended", 30_000) };
    const answer = await context.signIn(who);
    const againPage = await context.page();
    const againStatus = await context.status();
    const again = { answer, page: againPage, status: { state: againStatus.state, member: againStatus.member }, web: context.web(), copy: disk ? await context.copy(who) : null };
    const verdict = lm9Verdict({ who, tag: context.tag(who), inDiskPass: context.inDiskPass(), mode, folder, first, back, ended, again });
    t.check(verdict.status === "pass", verdict.detail);
  });
}

/**
 * A sign-in of `who` through the form that the server refuses: the form's alert, the statuses of its
 * sign-in requests, the credentials before and after, the session's state; with `endChecks`, the
 * statuses of the end checks (GET /api/desktop/session with a bearer) recorded after the refused
 * request, the first awaited END_CHECK_WITHIN at most, then END_CHECK_SETTLE more for a second.
 * @param {import("./native-check-local.d.mts").SignInContext} context
 * @param {string} who
 * @param {{ endChecks: boolean }} options
 * @returns {Promise<import("./native-check-local.d.mts").Refusal>}
 */
async function refusedThroughForm(context, who, { endChecks }) {
  const before = await context.credentialCount();
  const from = context.mark();
  const answer = await context.signIn(who);
  const alert = answer.kind === "alert" ? await context.alert() : null;
  const after = await context.credentialCount();
  const recorded = context.requests();
  const statuses = recorded
    .slice(from)
    .filter(isSignIn)
    .map((request) => request.status);
  const { state } = await context.status();
  if (!endChecks) return { alert, statuses, credentials: { before, after }, state, endChecks: null };
  const refused = recorded.findIndex((request, index) => index >= from && isSignIn(request));
  const since = refused < 0 ? recorded.length : refused + 1;
  const checks = () =>
    context
      .requests()
      .slice(since)
      .filter((request) => isSessionCheck(request) && request.requestHeaders.includes("authorization"));
  const first = await context.waitFor(async () => (checks().some((request) => request.status !== null) ? true : null), END_CHECK_WITHIN);
  if (first) await context.sleep(END_CHECK_SETTLE);
  return { alert, statuses, credentials: { before, after }, state, endChecks: checks().map((request) => request.status) };
}

/** A refusal's parts, each a check. @param {ReturnType<typeof tally>} t @param {string} what @param {import("./native-check-local.d.mts").Refusal} refusal @param {string} state */
function refusalChecks(t, what, refusal, state) {
  t.check(refusal.alert === GENERIC_REFUSAL, `${what}: the form said ${describeAlert(refusal.alert)}`);
  t.check(refusal.statuses.length === 1 && refusal.statuses[0] === 401, `${what}: ${refusal.statuses.length} sign-in request(s), answered ${refusal.statuses.map((status) => status ?? "nothing").join(", ") || "nothing"}`);
  t.check(
    refusal.credentials.after === refusal.credentials.before && refusal.state === state,
    `${what}: nothing stored (${refusal.credentials.before} credential(s) naming the identifier before, ${refusal.credentials.after} after; the session ${refusal.state ?? "not read"})`,
  );
}

/**
 * LM12's verdict (L9 without its deletion half; K3's interim and its SQL limit).
 * @param {import("./native-check-local.d.mts").Lm12Seen} seen
 */
export function lm12Verdict(seen) {
  const t = tally();
  const disk = seen.mode === "disk";
  if (seen.inDiskPass && !disk) t.check(false, notDisk(seen.mode));
  refusalChecks(t, "the inactive member's sign-in through the form", seen.inactive, "none");
  t.check(pageOpened(seen.opened) && (!disk || sealedFor(seen.made)), `the member's sign-in: the app ${describePage(seen.opened)}${disk ? `, the copy on disk ${describeCopy(seen.made)}` : ""}`);
  if (disk)
    t.check(
      seen.written.written === seen.written.of && seen.written.of > 0 && seen.control.found === seen.written.of,
      `the markers: ${seen.written.written} of ${seen.written.of} written through the page; once the app closed, the control found ${seen.control.found} in the member's folder (${seen.control.said})`,
    );
  t.check(seen.deactivated.done && seen.deactivated.notes === 0, `deactivated by SQL: ${seen.deactivated.done ? "done" : "NOT DONE"}; ${seen.deactivated.notes} note(s) in ended_desktop_sessions`);
  t.check(seen.ended && seen.refresh.includes(401), `the relaunch's refresh: ${seen.refresh.join(", ") || "none recorded"}; the session ended: ${yesNo(seen.ended)}`);
  if (disk) t.check(sameCopy(seen.made, seen.hidden), `the copy then: ${describeKept(seen.made, seen.hidden)}`);
  refusalChecks(t, "its sign-in through the form", seen.refused, "ended");
  const checks = seen.refused.endChecks ?? [];
  t.check(checks.length === 1 && checks[0] === 401, `the end checks after the refusal: ${checks.length ? checks.map((status) => status ?? "unanswered").join(", ") : "none recorded"}`);
  const { after } = seen;
  const inFolder = after.web !== null && after.web.folder === seen.folder && after.web.owner === seen.tag && after.web.notice === null;
  t.check(
    after.state === "ended" && inFolder && after.credential && (!disk || sameCopy(seen.made, after.copy)),
    `nothing deleted: the session ${after.state ?? "not read"}; the same folder and owner: ${yesNo(inFolder)}; the credential ${after.credential ? "kept" : "GONE"}${disk ? `; the copy on disk ${describeKept(seen.made, after.copy)}` : ""}`,
  );
  if (disk) t.check(seen.kept.found === seen.written.of, `once the app closed, the markers in the member's folder: ${seen.kept.found} of ${seen.written.of} (${seen.kept.said})`);
  else t.check(true, `${MEMORY_COPY}; so are the markers in its folder`);
  return t.verdict();
}

/**
 * LM12 (L9 without its deletion half; K3's interim and its SQL limit). The inactive member's sign-in
 * through the form gets the server's sentence and stores nothing. Then a member with a hidden copy of
 * its own: it signs in through the form (a Disk start making its copy), writes its markers through the
 * page, and the app closes (the control finds them in its folder); deactivated by SQL, which writes no
 * note, the relaunch's refresh gets 401 (signed-out) and the session ends, the copy kept hidden. Its
 * sign-in through the form gets the server's sentence and stores nothing, and the recording shows one
 * end check after the refusal, answered 401: signed-out, since nothing is deleted (an account-ended
 * would end the account and restart the app): the same folder and owner, the credential kept, the
 * hidden copy and, once the app has closed, the markers still in that folder.
 * @param {import("./native-check-local.d.mts").SignInContext} context
 */
export function lm12(context) {
  return fromReset(context, async (t) => {
    const who = "lm12";
    const launched = await context.launch();
    needed(launched.attached, `the launch: no session attached (${launched.why ?? "no reason given"})`);
    const inactive = await refusedThroughForm(context, "inactive", { endChecks: false });
    const signedIn = await formSignIn(context, who, t);
    needed(signedIn.ok && signedIn.state !== null, "the sign-in did not give a live session in a claimed folder");
    const folder = /** @type {import("./native-check-local.d.mts").WebState} */ (signedIn.state).folder;
    const mode = await context.mode();
    const disk = mode === "disk";
    const opened = await context.page();
    const made = disk ? await context.copy(who) : null;
    // The markers live on disk only in a Disk start (a Memory start's web view keeps nothing on disk).
    const written = disk ? await context.writeMarkers(who) : { written: 0, of: 0 };
    await context.close();
    const control = disk ? await context.markersIn(who, folder) : { found: 0, unreadable: 0, unfinished: false, said: "not read: a Memory start" };
    const deactivated = await context.deactivate(who);
    const mark = context.mark();
    const relaunched = await context.launch({ keep: true });
    needed(relaunched.attached, `the relaunch: no session attached (${relaunched.why ?? "no reason given"})`);
    const ended = await context.until("ended", 30_000);
    const refresh = context.refreshes(mark);
    const hidden = disk ? await context.copy(who) : null;
    const refused = await refusedThroughForm(context, who, { endChecks: true });
    const status = await context.status();
    const after = { state: status.state, web: context.web(), credential: (await context.credentials()).main, copy: disk ? await context.copy(who) : null };
    await context.close();
    const kept = disk ? await context.markersIn(who, folder) : { found: 0, unreadable: 0, unfinished: false, said: "not read: a Memory start" };
    const verdict = lm12Verdict({ who, tag: context.tag(who), inDiskPass: context.inDiskPass(), mode, inactive, folder, opened, made, written, control, deactivated, ended, refresh, hidden, refused, after, kept });
    t.check(verdict.status === "pass", verdict.detail);
  });
}
