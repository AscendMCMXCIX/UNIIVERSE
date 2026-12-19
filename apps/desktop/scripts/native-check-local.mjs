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
import { randomBytes } from "node:crypto";
import { readdirSync, rmSync } from "node:fs";
import { join, posix, win32 } from "node:path";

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
  lm19: Object.freeze({
    name: "LM19 (F1): a launch with WEBVIEW2_USER_DATA_FOLDER runs its web view elsewhere, so sign_in answers dataFolder and no sign-in reaches the server; an attached launch runs on the folder web-folder.json names (its EBWebView there), and the same sign-in goes to the server, one request",
    step: "A",
  }),
  lm13: Object.freeze({
    name: "LM13 (F3, R9, R10, N7, L11): a sign-out through the page answers {restarting: true}; a new process within 15 s, on /login; no owner and a new folder id; the old folder gone within 60 s; the main credential absent; once the server is told (POST /api/desktop/session/end with a bearer) the pending entry absent and the row gone; the picture folders and trash empty",
    step: "B",
  }),
  lm14: Object.freeze({
    name: "LM14 (R11): a sign-out with the server stopped: the main entry gone, the pending entry present, the restarted app signed out; once the server and the app restart, POST /api/desktop/session/end with a bearer, both entries gone, the row gone",
    step: "B",
  }),
  lm15: Object.freeze({
    name: "LM15 (F4): ten sign-outs interrupted by WM_CLOSE or TerminateProcess after 0-400 ms; after each relaunch either signed in, in the same folder, with the credential, or signed out, with no owner, no credential and the old folder gone within 60 s, never a mix",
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
  // 8v's: the session while the app is open, against the website's own server. The status's copy
  // (8o) says where the start keeps the copy: in the disk pass (K18) every start is a Disk start,
  // which goes through the encryption notice once in each fresh web folder, as a member does, and
  // keeps the copy on disk, where the rows' parts about it (kept hidden, not made, made, untouched)
  // are read. A Memory start (outside the disk pass, the app's folder on no volume BitLocker protects,
  // or on Linux) shows no notice and keeps its copy in memory only.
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
  lm10: Object.freeze({
    name: "LM10: a temporary password: /welcome and its form alone, with no copy on disk in a Disk start; the permanent password set through the form refreshes the session, then the start runs again and opens the app, a Disk start making the copy, sealed for the member; the member's other session ends and this one stays",
    step: "A",
  }),
  lm11: Object.freeze({
    name: "LM11: unfinished setup: the setupOnWebsite screen, with Open the website, Continue and Sign out on this PC, and the app not opened, with no copy on disk in a Disk start",
    step: "A",
  }),
  lm18: Object.freeze({
    name: "LM18: with the server stopped, a live session's start shows connectionNeeded, with no member marker in the DOM and, in a Disk start, the copy untouched; with the server back, Try again (or the automatic attempt) opens the page with no new sign-in, on the same copy; stopped again, sign-out completes on this PC and a sign-in shows the connection message",
    step: "A",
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

/** A mounted volume's own folders at its root, which the reset leaves where they are. */
export const MOUNT_KEEPS = Object.freeze(["System Volume Information", "$RECYCLE.BIN"]);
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
  harness, on Windows, in the disk pass): sign-ins through the page's own form, and the sign-out
  through the page's own invoke until 8u's menu. Each starts from a reset and ends with one; its
  verdict and detail are counts, kinds and booleans, never a path, a username or a token.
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
 * LM13 (F3, R9, R10, N7, L11; 8p by the page's invoke, 8u by the menu): a sign-out. The reply is
 * `{restarting: true}`; a new process comes within 15 s, on /login; web-folder.json has no owner and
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
    const out = await context.signOut();
    t.check(out.restarting === true && restartedWell(out.restart), `the sign-out: answered ${out.restarting === null ? `nothing (${out.problem ?? "no reason given"})` : `restarting ${out.restarting}`}; ${describeRestartSeen(out.restart)}`);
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
 * LM15 (F4): ten interrupted sign-outs, each by WM_CLOSE or TerminateProcess (in turn) after 0 to
 * 400 ms. After a relaunch on the same folder, one of two states holds, never a mix
 * (interruptedOutcome). Each round signs in first when it has to (through the page's own invoke: the
 * form's start and notice are LM13's), and the folder must be gone within 60 s only when signed out.
 * @param {import("./native-check-local.d.mts").IdentityContext} context
 * @param {{ random?: () => number }} [options]
 */
export function lm15(context, { random = Math.random } = {}) {
  return fromReset(context, async (t) => {
    const outcomes = { signedIn: 0, signedOut: 0, mix: 0 };
    /** @type {string[]} */
    const mixes = [];
    for (let round = 0; round < INTERRUPTIONS.count; round += 1) {
      const how = round % 2 === 0 ? "close" : "terminate";
      const after = Math.floor(random() * (INTERRUPTIONS.longest + 1));
      const launched = await context.launch({ keep: true });
      needed(launched.attached, `round ${round + 1}: no session attached (${launched.why ?? "no reason given"})`);
      if ((await context.status()).state !== "live") {
        const answer = await context.signIn("normal", { form: false });
        needed(answer.status === 200 && !answer.restarting, `round ${round + 1}: the sign-in answered ${answer.status ?? answer.kind ?? "nothing"}`);
      }
      const before = context.web();
      needed(before !== null && before.owner === context.tag("normal"), `round ${round + 1}: the folder was not claimed for the member before the sign-out`);
      const folder = /** @type {import("./native-check-local.d.mts").WebState} */ (before).folder;
      await context.interruptSignOut(how, after);
      const relaunched = await context.launch({ keep: true });
      needed(relaunched.attached, `round ${round + 1}: the relaunch attached no session (${relaunched.why ?? "no reason given"})`);
      const status = await context.status();
      const web = context.web();
      const credential = (await context.credentials()).main;
      const signedOut = status.state === "none" && web !== null && web.folder !== folder;
      const gone = signedOut ? (await context.folderGone(folder, FOLDER_GONE_WITHIN)).gone : null;
      const outcome = interruptedOutcome({ state: status.state, member: status.member === "normal", web, tag: context.tag("normal"), folder, credential, gone });
      outcomes[outcome.kind] += 1;
      if (outcome.kind === "mix") mixes.push(`round ${round + 1} (${how} after ${after} ms): ${outcome.said}`);
      await context.end();
    }
    t.check(outcomes.mix === 0, `${INTERRUPTIONS.count} interrupted sign-outs (WM_CLOSE and TerminateProcess in turn, after 0 to ${INTERRUPTIONS.longest} ms): ${outcomes.signedIn} signed in, in the same folder, with the credential; ${outcomes.signedOut} signed out, the old folder gone; ${outcomes.mix} a mix${mixes.length ? `: ${mixes.join("; ")}` : ""}`);
  });
}

/**
 * LM16 (F5, N11): a member switch. A's markers are found in A's folder (the control); A's row is
 * deleted by SQL, and the app's next call ends the session; B signs in through the form, and the app
 * restarts; B is live in a new folder claimed for B; A's folder is gone; the notice shows again for
 * B; once every process of the app has exited, A's markers are found nowhere.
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
    t.check(nowhere.found === 0, `once every process of the app exited, A's markers found in ${nowhere.found} place(s) (${nowhere.said})`);
  });
}

/**
 * LM17 (F6, N10, L11; D4 #2 and #5): what a sign-out leaves. The member signs in through the form
 * (the username typed is the username marker) and writes markers through the page; the app closes;
 * the control finds every marker in the member's folder; `Web Data` and `Login Data`, copied there and
 * read with node:sqlite after the exit, hold no autofill row with the username and no `logins` row (the
 * calibration run, autofill on, must fail this part). After a relaunch, a sign-out and the exit of
 * every app process: no marker in the app's folder, %APPDATA%\<identifier> or %TEMP%'s files newer
 * than the run; image-cache\v1\private and its trash empty; no autofill or `logins` row in any
 * `Web Data` or `Login Data` left there.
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
    t.check(nowhere.found === 0, `after the sign-out and the exit of every app process, the markers found in ${nowhere.found} place(s) (${nowhere.said})`);
    const after = await context.webData("normal", null);
    t.check(after.autofill === 0 && after.logins === 0, `the Web Data and Login Data left: ${after.read} database(s) read; autofill rows with the username: ${after.autofill}; logins rows: ${after.logins}`);
  });
}

/**
 * The end of LM21, LM21b and LM21c's ended account (K3): the restarted process shows accountEnded,
 * then /login after Continue; web-folder.json has no owner, the notice accountEnded and a new folder;
 * the old folder is gone within 60 s; the main credential and the pending entry are absent; once every
 * process of the app has exited, the marker is found nowhere.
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
  t.check(nowhere.found === 0, `once every process of the app exited, the marker found in ${nowhere.found} place(s) (${nowhere.said})`);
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
 * LM18 (8v; L12, ADR 0022 decision 1). The member's page open; the server stopped (nothing listens
 * at the app's server address); the page opened again, a new document: the start's check cannot
 * reach the server, so it shows connectionNeeded, and no marker of the member (its username, its
 * display name) is in the document. The server back: Try again (or the start's own attempt) opens
 * the page in the same document, with no sign-in request since the stop. The server stopped again:
 * sign_out completes on this PC (signed out, the server's end left pending); the sign-in form,
 * given the member's username and password, shows the connection message. The server is back after.
 * In a Disk start the copy its first start made is untouched: the same copy, sealed for the member,
 * beside connectionNeeded and once the page opened again, with no notice again in the same web folder.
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
    const out = await context.signOut();
    const state = await context.status(member);
    if (!out.ok || state.state !== "none") problems.push(`with the server stopped, sign-out ${out.ok ? "answered" : `failed (${out.error ?? "no reason"})`}, the session then ${state.state ?? "unread"}`);
    const form = await context.open("/login");
    if (form?.path !== "/login" || form.heading !== "Sign in") problems.push(`with the server stopped, the sign-in form did not show: ${describeOutcome(form)}`);
    else {
      await context.type("#username", member.username);
      await context.type("#password", member.password);
      await context.click('[data-testid="login-form"] button[type="submit"]');
      const said = await context.waitFor(() => context.text('[data-testid="login-error"]'), SHOWN_WITHIN);
      if (said !== CONNECTION_MESSAGE) problems.push(`with the server stopped, the sign-in form said ${said === null ? "nothing" : "something other than the connection message"}`);
      else notes.push("stopped again: sign-out completed on this PC (signed out); the sign-in form showed the connection message");
    }
  } finally {
    if (!up) await context.resume();
  }
  notes.push(
    disk
      ? "the copy untouched: the same copy, sealed for the member, with the server stopped and once the page opened again; no notice again"
      : "a Memory start: no encryption notice; it keeps its copy in memory only, so the copy untouched on disk is a Disk start's (the disk pass, K18)",
  );
  return verdictOf(problems, problems.length ? [] : notes);
}
