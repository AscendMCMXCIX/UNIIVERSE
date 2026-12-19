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
