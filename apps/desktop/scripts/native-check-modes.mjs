// @ts-check
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { SHELLS, shellBinary } from "./build-shells.mjs";

/*
  The native check's two modes (scripts/native-check.mjs --build release|test; the release build's
  step 7, docs/2.0/TESTING.md §4), one per shell scripts/build-shells.mjs builds:
    - release: the shell people install (src-tauri/tauri.conf.json, the release flavor's dist/);
    - test: the test shell (tauri.test.conf.json merged over it: its own identifier and the test
      flavor's dist-test/, with the test flavor's hooks and demo copy).
  Every check declares the mode it runs in (release, test or both) and whether it needs the test
  flavor's hooks, which only the test shell has. The window checks, driven by script, run in
  release mode, and so do the image, download and clipboard checks, driven by script too (K14); the
  member's pages render only in test mode, since WebKitGTK has no origin-private file system for
  the release build's copy; the shell's own checks (its policy, its IPC, its commands and its server
  calls) run in both. Plain ES module JavaScript, so the check imports it on node alone;
  scripts/native-check-modes.test.ts holds its rules.
*/

/** The modes, by the shell each checks. */
export const MODES = Object.freeze(/** @type {const} */ (["release", "test"]));

/**
 * The mode the check runs in: `--build release|test`, release when not given.
 * @param {readonly string[]} argv
 * @returns {"release" | "test"}
 */
export function buildMode(argv) {
  const at = argv.indexOf("--build");
  if (at < 0) return "release";
  const value = argv[at + 1];
  if (value === "release" || value === "test") return value;
  throw new Error(`--build is release or test, not ${value === undefined ? "nothing" : JSON.stringify(value)}`);
}

/**
 * A JSON Merge Patch (RFC 7396), as tauri build --config merges a file over tauri.conf.json
 * (tauri-codegen's get_config, json_patch::merge): an object merges key by key, null removes a key,
 * and anything else, a list included, replaces what was there.
 * @param {unknown} target
 * @param {unknown} patch
 * @returns {any}
 */
export function mergePatch(target, patch) {
  if (patch === null || typeof patch !== "object" || Array.isArray(patch)) return structuredClone(patch);
  /** @type {Record<string, unknown>} */
  const merged = target !== null && typeof target === "object" && !Array.isArray(target) ? { ...target } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete merged[key];
    else merged[key] = mergePatch(merged[key], value);
  }
  return merged;
}

/**
 * @typedef {object} Shell
 * @property {"release" | "test"} mode
 * @property {any} config the configuration the shell was built with
 * @property {string} identifier its identifier: its data folder's name, and on Windows its window's class
 * @property {string} otherIdentifier the other shell's, which the shell under test must never use
 * @property {string} productName
 * @property {string} app its binary's default path, in release/ in cargo's target directory, where scripts/build-shells.mjs builds it
 * @property {string} dist the folder it embeds, whose policy it serves
 */

/**
 * The shell a mode checks, read from the configuration files as they stand.
 * @param {"release" | "test"} mode
 * @param {{ root: string, windows: boolean, targetDir: string, conf?: unknown, testConf?: unknown }} options the desktop app's folder; cargo's target directory (scripts/build-shells.mjs, targetDirectory: src-tauri/target unless CARGO_TARGET_DIR or build.target-dir moves it); the configurations, read from src-tauri when not given
 * @returns {Shell}
 */
export function shellOf(mode, { root, windows, targetDir, conf, testConf }) {
  const tauriDir = join(root, "src-tauri");
  const release = conf ?? JSON.parse(readFileSync(join(tauriDir, "tauri.conf.json"), "utf8"));
  const test = mergePatch(release, testConf ?? JSON.parse(readFileSync(join(tauriDir, SHELLS.test.config), "utf8")));
  const [own, other] = mode === "test" ? [test, release] : [release, test];
  return {
    mode,
    config: own,
    identifier: own.identifier,
    otherIdentifier: other.identifier,
    productName: own.productName,
    app: join(targetDir, "release", shellBinary(mode, windows)),
    dist: resolve(tauriDir, own.build.frontendDist),
  };
}

/**
 * The local copy's two entries in the web view's origin-private file system, read from the module
 * that names them (src/platform/copy-files.ts): the copy's directory and its seal. Both flavors keep
 * their copy under these names, each in its own shell's profile (the identifier names the data
 * folder); the seal says whose it is (ownCopy).
 * @param {string} root the desktop app's folder
 * @returns {{ copy: string, seal: string }}
 */
export function copyNames(root) {
  const source = readFileSync(join(root, "src", "platform", "copy-files.ts"), "utf8");
  const copy = /^export const COPY_NAME = "([^"]+)";$/m.exec(source)?.[1];
  const seal = /^export const SEAL_NAME = "([^"]+)";$/m.exec(source)?.[1];
  if (!copy || !seal) throw new Error("the copy's names were not found in src/platform/copy-files.ts (COPY_NAME and SEAL_NAME)");
  return { copy, seal };
}

/**
 * Whether the origin-private file system's root holds the local copy of the mode's own build: the
 * copy's directory and its seal, and a seal that says the copy was made as that build makes it. A
 * release build makes its copy empty, and never opens one made from an image (copy-files.ts,
 * openSealed's "image"); the test flavor makes its copy from the demo image at launch. The release
 * shell's profile also holds nothing of the prototype's (its uniiverse-prototype- directories, which
 * never shipped); a test shell's may keep the one an older test build made, never migrated, beside
 * the copy this start opened.
 * @param {"release" | "test"} mode
 * @param {{ copy: string, seal: string }} names copyNames()
 * @param {readonly string[]} roots the names at the root
 * @param {unknown} createdBy the seal's createdBy, or null without a seal that reads
 * @returns {boolean}
 */
export function ownCopy(mode, names, roots, createdBy) {
  const entries = roots.includes(names.copy) && roots.includes(names.seal);
  const prototype = mode === "release" && roots.some((name) => name.startsWith("uniiverse-prototype-"));
  return entries && !prototype && createdBy === (mode === "release" ? "empty" : "image");
}

/**
 * The test build's disk store where the web view has no origin-private file system. WebView2 has
 * one, which the app's local copy needs: on Windows the check fails. WebKitGTK has none, so there the
 * test build's start at launch must show the start screen's unsupported stop screen; only then is the
 * disk store skipped, and held on Windows. Any other outcome fails it (another stop screen, a bare
 * failure, a page, or none within 60 s), so a test shell whose start goes wrong there fails its mode.
 * @param {{ windows: boolean, launched: { stop: string | null, title?: string | null } | null, launchedWith: string }} start what the start at launch showed, as the check read it (null for no outcome within 60 s), and that outcome in words
 * @returns {{ outcome: "fail" | "skip", detail: string }}
 */
export function diskStoreWithoutOpfs({ windows, launched, launchedWith }) {
  if (windows) return { outcome: "fail", detail: `this WebView2 offers no origin-private file system (${launchedWith})` };
  if (launched?.stop === "unsupported") return { outcome: "skip", detail: `WebKitGTK has no origin-private file system, so the start at launch shows the start screen's unsupported stop screen ("${launched.title}"); the disk store is held on Windows` };
  return { outcome: "fail", detail: `without an origin-private file system the test build's start must show the start screen's unsupported stop screen: ${launchedWith}` };
}

/** Why the release mode did not read the origin-private file system's root: the web view offers none (WebKitGTK). */
export const NO_OPFS = "the web view offers no origin-private file system";

/**
 * Whether a document of the release build shows the sign-in form, as the check's startState reads
 * it: at /login, its heading "Sign in" (src/app/login/login-card.tsx), with no alert, stop screen or
 * start failure.
 * @param {{ path: string, heading: string | null, alert: string | null, stop: string | null, failed: boolean } | null} outcome
 * @returns {boolean}
 */
export function showsSignIn(outcome) {
  return outcome !== null && outcome.path === "/login" && outcome.heading === "Sign in" && outcome.alert === null && outcome.stop === null && !outcome.failed;
}

/**
 * What the origin-private file system's root, read outside the app (release mode, 8s), says of a
 * copy: "none" when it holds nothing, "kept" when it holds anything (the copy, its seal, the control
 * check's directory or any other entry), "unsupported" where the web view offers none (WebKitGTK; a
 * fault on Windows, where WebView2 has one and the copy needs it), and "unread" when it was not read
 * for any other reason.
 * @param {{ names: string[] | null, why: string | null }} root its names, or null and why not
 * @returns {"none" | "kept" | "unsupported" | "unread"}
 */
export function copyFound(root) {
  if (root.names !== null) return root.names.length === 0 ? "none" : "kept";
  return root.why === NO_OPFS ? "unsupported" : "unread";
}

/**
 * Phase 8's N1 (CHECK.start, 8s): the release build's start with nobody signed in. "/" goes to
 * /login, whose sign-in form shows (showsSignIn); the page's own call to the private file system is
 * refused (native's status names no copy mode until 8ab, so every start is a Memory start, whose
 * guard throws NotAllowedError: src/platform/opfs-guard.ts); no database worker loads; and the
 * origin's private file system, read outside the app, holds nothing (copyFound). WebView2 lists the
 * app's own loads in the document's resource timings and has an origin-private file system, so on
 * Windows the refusal must be the guard's, the timings must list the app's scripts and no worker,
 * and the root must be read and empty. WebKitGTK lists none of the tauri: scheme's loads and offers
 * no origin-private file system, so there the page's call fails one way or the other, and a root it
 * does not offer is not read.
 * @param {{ windows: boolean, outcome: Parameters<typeof showsSignIn>[0], reach: string | null, appScripts: number, workers: number, root: { names: string[] | null, why: string | null } }} seen
 *   what the start at / showed; what the page's call to the private file system met ("reachable", or
 *   the error's name; null if not read); how many of the app's scripts and database workers the
 *   document's resource timings list; and the root read outside the app
 * @returns {boolean}
 */
export function signedOutStart({ windows, outcome, reach, appScripts, workers, root }) {
  const found = copyFound(root);
  return (
    showsSignIn(outcome) &&
    (windows ? reach === "NotAllowedError" : reach !== null && reach !== "reachable") &&
    workers === 0 &&
    (!windows || appScripts > 0) &&
    (found === "none" || (!windows && found === "unsupported"))
  );
}

/** sign_in's answer for a sign-in the shell keeps (src-tauri/src/commands.rs, sign_in_once): `{ok: true}` and nothing else, never the token. */
export const SIGNED_IN_REPLY = Object.freeze({ status: 200, body: Object.freeze({ ok: true }), restarting: false });

/**
 * Whether `reply` is SIGNED_IN_REPLY: those fields, those values, and nothing more.
 * @param {unknown} reply
 */
function signedInReply(reply) {
  if (typeof reply !== "object" || reply === null) return false;
  const fields = /** @type {Record<string, unknown>} */ (reply);
  const body = fields.body;
  return (
    Object.keys(fields).sort().join() === "body,restarting,status" &&
    fields.status === 200 &&
    fields.restarting === false &&
    typeof body === "object" &&
    body !== null &&
    Object.keys(body).join() === "ok" &&
    /** @type {{ ok?: unknown }} */ (body).ok === true
  );
}

/**
 * @typedef {{ method: string, path: string, userAgent: string | null, authorization: string | null, fetchedAs: string[], typed: boolean }} SeenRequest
 *   a request the synthetic server saw, by what it carried: whether its body held the username and
 *   the password typed at that submit (`typed`), never the values themselves
 */

/**
 * Phase 8's N2 (CHECK.formSignIn, 8t): sign-ins typed into the release build's own form, in the
 * release shell, through WebDriver. First a wrong password: one sign-in request, the form's alert
 * shows the server's own text (refusedText), the page keeps its document at /login, and nothing is
 * stored (the status is none). Then the right one: one sign-in request, sent by the native client
 * (the shell's User-Agent, no Authorization, none of a browser's Fetch Metadata) with what was typed;
 * the page loads `next` as a new document; the shell gives the attempt's outcome again with no
 * request (K11), and it is SIGNED_IN_REPLY; the status is the member's live session; and no token
 * the server gave is in a command's answer or anywhere the page can read (tokenIn names where one was
 * found). What failed, each in words, with counts, codes and the page's own texts: never a username,
 * a password or a token. None when N2 passes.
 * @param {{
 *   version: string,
 *   refusedText: string,
 *   wrong: { requests: SeenRequest[], alert: string | null, stayed: boolean, path: string | null, state: string | null },
 *   right: { requests: SeenRequest[], landed: string | null, next: string, reply: unknown, quiet: boolean, state: string | null, member: boolean, tokenIn: string[] },
 * }} seen
 * @returns {string[]}
 */
export function formSignInProblems({ version, refusedText, wrong, right }) {
  const problems = [];
  /** @param {SeenRequest[]} requests */
  const signIns = (requests) => requests.filter((request) => requestKind(request) === "sign_in");
  const wrongSent = signIns(wrong.requests);
  if (wrongSent.length !== 1) problems.push(`the wrong password made ${wrongSent.length} sign-in requests, not 1`);
  if (wrong.alert !== refusedText) problems.push(wrong.alert === null ? "the wrong password showed no alert" : `the wrong password showed "${wrong.alert.slice(0, 120)}", not the server's text`);
  if (!wrong.stayed || wrong.path !== "/login") problems.push(`after the wrong password the page ${wrong.stayed ? "kept its document" : "left its document"}, at ${wrong.path ?? "no path read"}`);
  if (wrong.state !== "none") problems.push(`after the wrong password the session's state was ${wrong.state ?? "not read"}, not none`);
  const sent = signIns(right.requests);
  if (sent.length !== 1) problems.push(`the sign-in made ${sent.length} sign-in requests, not 1`);
  for (const request of sent) {
    const marks = [
      ...(request.userAgent === userAgentOf(version) ? [] : [request.userAgent === null ? "no User-Agent" : "another User-Agent"]),
      ...(request.authorization === null ? [] : ["an Authorization header"]),
      ...(request.fetchedAs.length ? [`a browser's marks (${request.fetchedAs.join(", ")})`] : []),
      ...(request.typed ? [] : ["a body without what was typed"]),
    ];
    if (marks.length) problems.push(`the sign-in request carried ${marks.join(", ")}`);
  }
  if (right.landed !== right.next) problems.push(`after the sign-in the page ${right.landed === null ? "loaded no new document" : `loaded ${right.landed}`}, not ${right.next}`);
  if (!signedInReply(right.reply)) problems.push("the shell's outcome for the page's attempt was not the sign-in's 200 with {ok: true}, and nothing else");
  if (!right.quiet) problems.push("asking the shell for the attempt's outcome again sent a request (K11)");
  if (right.state !== "live" || !right.member) problems.push(`after the sign-in the session's state was ${right.state ?? "not read"}${right.state === "live" && !right.member ? ", not the member's" : ""}`);
  if (right.tokenIn.length) problems.push(`a token the server gave was in ${right.tokenIn.join(", ")}`);
  return problems;
}

/**
 * @typedef {{ mounted: boolean, landed: string | null, newDocument: boolean, state: string | null, member: boolean }} WatchedEnd
 *   what the window and the shell showed after a session ended while the app showed it: whether the
 *   app's page had shown first, the path the window was at after, whether that was a new document,
 *   and the session's state after, and whether it named the member
 */

/**
 * Where the window must be once the session has ended, and in a document of its own.
 * @param {string} what
 * @param {WatchedEnd} seen
 * @returns {string[]}
 */
function endedAtSignIn(what, seen) {
  const problems = [];
  if (!seen.mounted) return [`${what}: the app's page did not show first`];
  if (seen.landed !== "/login" || !seen.newDocument) problems.push(`${what}: the window was at ${seen.landed ?? "no path read"}${seen.newDocument ? "" : " in the same document"}, not at /login in a new one`);
  if (seen.state !== "ended" || !seen.member) problems.push(`${what}: the session's state was ${seen.state ?? "not read"}${seen.state === "ended" && !seen.member ? ", not the member's" : ""}, not ended`);
  return problems;
}

/** How long after a session's end the open app may take to show the sign-in: the watch's own margin, a check, and a new document's start. */
export const ENDED_SHOWN_WITHIN = 30_000;

/**
 * Phase 8's N5 (CHECK.sessionEnds, 8v): a session that ends while the app shows it, in the release
 * build, in the release shell, through WebDriver. First the server refuses the page's own action with
 * the bearer refusal (`expired`: the action's request, one); then a session whose end a refresh moved
 * to 15 s ahead is waited out with the window left alone (`waited`: `within`, the ms from the end to
 * the sign-in). Either way the window shows /login in a new document, and the session is ended, not
 * signed out. In stub mode the copy is in memory (native's status names no copy mode yet, 8ab), so
 * the copy kept on disk is LM8's. What failed, each in words; none when N5 passes.
 * @param {{ expired: WatchedEnd & { requests: number }, waited: WatchedEnd & { moved: boolean, within: number | null } }} seen
 * @returns {string[]}
 */
export function sessionEndsProblems({ expired, waited }) {
  const problems = endedAtSignIn("after the 401", expired);
  if (expired.mounted && expired.requests !== 1) problems.push(`the page's action made ${expired.requests} requests, not 1`);
  if (!waited.moved) problems.push("the refresh did not move the session's end to 15 s ahead");
  problems.push(...endedAtSignIn("after the session's end", waited));
  if (waited.mounted && waited.landed === "/login" && (waited.within === null || waited.within > ENDED_SHOWN_WITHIN)) {
    problems.push(`the sign-in showed ${waited.within === null ? "at no time read" : `${Math.round(waited.within / 1000)} s`} after the session's end, not within ${ENDED_SHOWN_WITHIN / 1000} s`);
  }
  return problems;
}

/** How soon the long-poll must answer for a version older than the one in force: at once, far inside its 30 s. */
export const SINCE_ANSWERS_WITHIN = 5_000;

/**
 * CHECK.connectionState (9ab; client.md 3.8): the connection state of a process signed out, with no
 * pull applied. `value` is connection_state's answer with neither argument; `since`, its answer to
 * `since` one below that version, which took `sinceTookMs`; `forged`, the outcome of an `applied`
 * the relay never gave ({ ok, kind }); `now`, the harness's clock. What failed, each in words; none
 * when it passes. Only counts and booleans are named: never a time.
 * @param {{ value: any, since: any, sinceTookMs: number, forged: any, now: number }} seen
 * @returns {string[]}
 */
export function connectionStateProblems({ value, since, sinceTookMs, forged, now }) {
  if (typeof value !== "object" || value === null) return ["connection_state did not answer"];
  const whole = (n, least) => Number.isSafeInteger(n) && n >= least;
  const problems = [];
  if (!whole(value.version, 1)) problems.push("no version");
  if (!whole(value.generation, 0)) problems.push("no generation");
  if (value.locked !== true || value.why !== "never") problems.push(`${value.locked === true ? "locked" : "not locked"} as ${value.why}, not as never with no pull applied`);
  if (value.lastAppliedMs !== null || value.ageMs !== null) problems.push("an applied pull, with none made");
  if (value.graceMs !== 600_000) problems.push("a grace other than 600 s");
  if (value.visible !== true) problems.push("the shown window is not in sight");
  if (!whole(value.pageLoads, 1)) problems.push(`${value.pageLoads} page loads`);
  if (!whole(value.bootMs, 1) || value.bootMs > now) problems.push("no boot time before now");
  if (typeof since !== "object" || since === null || !whole(since.version, value.version)) problems.push("the long-poll for an older version gave no state as new");
  else if (!(sinceTookMs < SINCE_ANSWERS_WITHIN)) problems.push(`the long-poll for an older version took ${Math.round(sinceTookMs / 1000)} s, not at once`);
  if (forged?.ok === true) problems.push("a stamp the relay never gave was taken");
  else if (forged?.kind !== "notRelayed") problems.push(`a stamp the relay never gave was refused as ${forged?.kind ?? "nothing"}, not notRelayed`);
  return problems;
}

/**
 * How far the connectionAdvance row steps the shell's clocks (scripts/native-check-clock.mjs): the
 * memory breaker's whole window (src-tauri/src/connection.rs, RECENT_LOADS_WINDOW), so that every page
 * load ages out of `recentLoads`.
 */
export const CLOCK_STEP_MS = 600_000;

/**
 * CHECK.connectionAdvance (9ab's clock offset; kickoff answer 5.3): one step of the native check's
 * clock, CLOCK_STEP_MS, written to the build's step file. `step` is the shell clock's advance (the
 * step acknowledged, or why not); `before` and `after`, connection_state's answers around it, in a
 * process signed out. After it no page load is recent; the page loads, the version, the generation
 * and the lock are as they were, since time alone is no change. What failed, each in words; none when
 * it passes. Only counts are named: never a time.
 * @param {{ before: any, after: any, step: { ok: true, step: number, total: number, ackMs: number } | { ok: false, why: string } }} seen
 * @returns {string[]}
 */
export function connectionAdvanceProblems({ before, after, step }) {
  if (!step.ok) return [`the shell did not take the step: ${step.why}`];
  if (typeof before !== "object" || before === null) return ["connection_state did not answer before the step"];
  if (typeof after !== "object" || after === null) return ["connection_state did not answer after the step"];
  const problems = [];
  if (after.recentLoads !== 0) problems.push(`${after.recentLoads} page load(s) still recent after a step of ${CLOCK_STEP_MS / 60_000} minutes, not 0: the shell's clocks did not move`);
  if (after.pageLoads !== before.pageLoads) problems.push(`the page loads went from ${before.pageLoads} to ${after.pageLoads} with the step`);
  if (after.version !== before.version) problems.push("the version moved with the step: time alone is no change");
  if (after.generation !== before.generation) problems.push("the session's generation changed with the step");
  if (after.locked !== true || after.why !== "never") problems.push(`${after.locked === true ? "locked" : "not locked"} as ${after.why} after the step, not as never: a step applies no pull`);
  if (after.lastAppliedMs !== null || after.ageMs !== null) problems.push("an applied pull after the step, with none made");
  return problems;
}

/**
 * Phase 8's N6 (CHECK.sessionRefreshed, 8v): the refresh while the app shows a session, in the release
 * build, through WebDriver. The window's focus, more than 10 minutes after the last refresh (the
 * page's clock moved on), refreshes the session: a changed label (`changed`) shows after the window
 * reloads itself, in a new document; a refresh that answers for another account (`other`) ends the
 * session, and the window shows /login. `refreshes` counts the session checks the server got from
 * the shell after the focus. What failed, each in words; none when N6 passes.
 * @param {{ changed: { mounted: boolean, before: boolean, refreshes: number, newDocument: boolean, after: boolean }, other: WatchedEnd & { refreshes: number } }} seen
 * @returns {string[]}
 */
export function sessionRefreshProblems({ changed, other }) {
  const problems = [];
  if (!changed.mounted || !changed.before) problems.push(changed.mounted ? "the first label did not show" : "the app's page did not show first");
  else {
    if (changed.refreshes < 1) problems.push("the focus sent no refresh");
    if (!changed.newDocument || !changed.after) problems.push(changed.newDocument ? "the new label did not show after the reload" : "the window did not reload after the refresh");
  }
  if (other.mounted && other.refreshes < 1) problems.push("the focus sent no refresh for the other account's answer");
  problems.push(...endedAtSignIn("after a refresh for another account", other));
  return problems;
}

/**
 * Phase 8's N14 (CHECK.connectionNeeded; 8o, ADR 0022 decision 1): signed in, the sign-in having
 * claimed its web folder for the member (8p), the app ended without a sign-out, the next start, with
 * the server absent, keeps the record (the start's row 8) and sends its early check, which meets no
 * server; the page shows connectionNeeded, its document holding nothing of the member; and native's
 * record is still live.
 * @param {{ signedIn: number | null, claimed: boolean, closed: number, screen: string | null, memberTexts: number | null, state: string | null }} seen
 *   the sign-in's status; whether the sign-in claimed the folder (web-folder.json after it is the
 *   fresh folder's state before it with the member's tag: claimedState); how many connections the
 *   absent server closed; the session screen the page
 *   showed (data-kind); how many of the member's texts the document held (null when not read);
 *   native's state for the record then
 * @returns {boolean}
 */
export function connectionNeededStart({ signedIn, claimed, closed, screen, memberTexts, state }) {
  return signedIn === 200 && claimed && closed > 0 && screen === "connectionNeeded" && memberTexts === 0 && state === "live";
}

/** A value as N15's problems name it: none for a missing one, otherwise as JSON writes it. @param {unknown} value */
const named = (value) => (value === undefined || value === null ? "none" : JSON.stringify(value));

/**
 * Phase 8's N15, the shell's half (CHECK.memoryStart; 8ab, K18 and correction 10): the stub check's
 * starts run as the runner is, in Memory. native's session_status names the copy "memory", and the
 * drive's reading as the platform gives it: on Windows "off" on C (the runner's system drive, which
 * BitLocker does not protect); on Linux, where no reader runs, "unknown" with no drive. The start is
 * not blocked: in Memory the shell blocks it when InPrivate does not read true within 5 s, when the
 * crash reports' folder lies outside the web folder or cannot be read, and when a WebView2 policy
 * sets browser arguments or an executable folder (its log says each, in a debug build only), so
 * a start that is not blocked shows them by its behaviour. `changed` is false: only a Disk process
 * sets it. And after the start used the origin's private file system, the web folder holds no
 * "File System" folder, where WebView2 would keep it on the disk. The start screen's Memory line
 * and no notice, N15's page half, are 8w's.
 * @param {{ windows: boolean, status: unknown, fileSystems: { found: number, unlisted: number } | null }} seen
 *   whether the platform is Windows; native's session_status as a command's answer gave it; the
 *   File System folders under the web folder (foldersNamed), or null when it was not looked in
 * @returns {string[]} what was wrong: none when it passed
 */
export function memoryStartProblems({ windows, status, fileSystems }) {
  if (typeof status !== "object" || status === null) return ["native's status was not read"];
  const seen = /** @type {Record<string, unknown>} */ (status);
  if (seen.state === "blocked") return [`the start was blocked (${String(seen.reason)})`];
  const problems = [];
  if (seen.copy !== "memory") problems.push(`the copy's mode was ${named(seen.copy)}, not memory`);
  const [reason, drive] = windows ? ["off", "C"] : ["unknown", null];
  if (seen.reason !== reason) problems.push(`the drive's reason was ${named(seen.reason)}, not ${named(reason)}`);
  if (seen.drive !== drive) problems.push(`its drive was ${named(seen.drive)}, not ${named(drive)}`);
  if (seen.changed !== false) problems.push("changed was not false");
  if (fileSystems === null) problems.push("the web folder was not looked in");
  else {
    if (fileSystems.found > 0) problems.push(`the web folder held ${fileSystems.found} File System folder(s)`);
    if (fileSystems.unlisted > 0) problems.push(`${fileSystems.unlisted} folder(s) under the web folder could not be listed`);
  }
  return problems;
}

/**
 * The drags' probe (RV-G2-C2), an async function body run in the page, the native check's
 * (CHECK.dragOut, through WebDriver) and release.spec.ts's in Chromium: an image, a link and a
 * paragraph made in the page (the image with a handler of its own that stops a dragstart where it
 * lands, as a page's could), each element's computed -webkit-user-drag, and whether a dragstart
 * dispatched on each, bubbling and cancelable as the web view's own are, comes back cancelled. The
 * elements are removed after. It sends nothing and names no one.
 */
export const DRAG_OUT_PROBE = `const made = [];
  const make = (tag) => {
    const element = document.createElement(tag);
    document.body.append(element);
    made.push(element);
    return element;
  };
  try {
    const image = make("img");
    image.alt = "";
    image.width = 8;
    image.height = 8;
    image.addEventListener("dragstart", (event) => event.stopPropagation());
    const link = make("a");
    link.href = "/team";
    link.textContent = "a link";
    const text = make("p");
    text.textContent = "a selection";
    const userDrag = (element) => getComputedStyle(element).getPropertyValue("-webkit-user-drag").trim() || null;
    const cancelled = (element) => {
      const init = { bubbles: true, cancelable: true };
      const event = typeof DragEvent === "function" ? new DragEvent("dragstart", init) : new Event("dragstart", init);
      return element.dispatchEvent(event) === false && event.defaultPrevented;
    };
    return { image: userDrag(image), link: userDrag(link), cancelled: { image: cancelled(image), link: cancelled(link), text: cancelled(text) } };
  } finally {
    for (const element of made) element.remove();
  }`;

/**
 * RV-G2-C2 (CHECK.dragOut): what the drags' probe found wrong, each in words; none when it passes.
 * An image and a link must not be draggable at all (-webkit-user-drag: none, styles.css), and every
 * dragstart must come back cancelled, the image's despite its own handler (start.ts's listener, in
 * the capture phase on the document: drag-out.ts).
 * @param {unknown} seen the probe's answer
 * @returns {string[]}
 */
export function dragOutProblems(seen) {
  if (typeof seen !== "object" || seen === null) return ["the page's probe gave nothing"];
  const found = /** @type {Record<string, unknown>} */ (seen);
  const problems = [];
  for (const [what, words] of /** @type {const} */ ([
    ["image", "an image's"],
    ["link", "a link's"],
  ])) {
    const value = found[what];
    if (value !== "none") problems.push(`${words} -webkit-user-drag was ${typeof value === "string" ? JSON.stringify(value) : "not given"}, not "none"`);
  }
  const cancelled = typeof found.cancelled === "object" && found.cancelled !== null ? /** @type {Record<string, unknown>} */ (found.cancelled) : {};
  for (const [what, words] of /** @type {const} */ ([
    ["image", "an image (its own handler stopping it)"],
    ["link", "a link"],
    ["text", "a selection's paragraph"],
  ])) {
    if (cancelled[what] !== true) problems.push(`a dragstart on ${words} was not cancelled`);
  }
  return problems;
}

/**
 * @typedef {{ name: string, mode: "release" | "test" | "both", hooks: boolean }} Check
 */

/**
 * Every check of the native check, by a short id: its name as the tally prints it, the mode it runs
 * in, and whether it needs the test flavor's hooks (so only the test shell can run it). A check the
 * platform cannot run is skipped with its reason; one of the mode that ends the run undecided fails.
 * @type {Readonly<Record<string, Readonly<Check>>>}
 */
export const CHECKS = Object.freeze({
  // The window, from outside: release mode.
  shown: { name: "the window starts hidden and is shown by its first page load, before the 5 s fallback", mode: "release", hooks: false },
  close: { name: "closing the window saves its size and position at once, and the app exits", mode: "release", hooks: false },
  // The session and the shell: both modes.
  launch: { name: "the app starts and a WebDriver session opens in its web view: tauri-driver starts it on Linux; on Windows the check starts it and the session attaches (K8)", mode: "both", hooks: false },
  origin: { name: "the page runs from the app's own origin", mode: "both", hooks: false },
  identity: { name: "the shell runs as its own build: its identifier names its data folder and instance lock, and on Windows its window's class", mode: "both", hooks: false },
  title: { name: "the native title stays the product's name while the page's title changes", mode: "release", hooks: false },
  policy: { name: "the page is served with the policy the shell works out for its own folder, its connect-src the IPC sources (in release mode within the budget)", mode: "both", hooks: false },
  transport: { name: "native commands travel by Tauri's custom protocol, not its postMessage fallback", mode: "both", hooks: false },
  isolation: { name: "the web view cannot reach the server or another host itself", mode: "both", hooks: false },
  evaluation: { name: "the page cannot evaluate strings as code", mode: "both", hooks: false },
  injected: { name: "injected inline scripts, handlers, remote scripts and frames are refused", mode: "both", hooks: false },
  srcdoc: { name: "a frame the app writes itself (srcdoc, as Card Studio's previews) still loads", mode: "both", hooks: false },
  // Navigation and new windows: release mode.
  external: { name: "an https address the page goes to opens in the system browser instead, and the page stays", mode: "release", hooks: false },
  refused: { name: "the page cannot go to another scheme, Tauri's own addresses, an http address, an IP address or a local name", mode: "release", hooks: false },
  apiNavigation: {
    name: "the page cannot go to the website's server routes on the app's own origin (location.href = \"/api/auth/logout\", /api and below): it stays, and nothing is sent (phase 8's N8, its script half)",
    mode: "release",
    hooks: false,
  },
  apiForms: {
    name: "a form's POST to the website's server routes on the app's own origin goes nowhere: the page's handler prevents a requestSubmit to /api, and a form.submit() to /api/auth/logout, which escapes the handler, leaves the page where it is; nothing is sent, and the app does not restart (phase 8's N8, its form half)",
    mode: "release",
    hooks: false,
  },
  newWindow: { name: "a link that asks for a new window opens its https address in the system browser, and no window opens", mode: "release", hooks: false },
  // Native commands and server calls: both modes.
  granted: { name: "a granted command answers (session_status)", mode: "both", hooks: false },
  refusedCommands: { name: "every command the capability does not grant is refused", mode: "both", hooks: false },
  updateCheck: { name: "the update check fails cleanly in a build without an update key", mode: "both", hooks: false },
  connectionState: {
    name: "the connection state answers (connection_state, 9ab): locked as never with no pull applied, the shown window in sight, its page load counted and the PC's boot time before now; the long-poll answers at once for an older version, and a stamp the relay never gave is refused as notRelayed",
    mode: "both",
    hooks: false,
  },
  connectionAdvance: {
    name: "the native check's clock offset moves the shell's clocks while the app runs (9ab, kickoff answer 5.3): a step of 10 minutes written to the WebDriver build's step file is acknowledged, and connection_state then finds no page load recent, with the page loads, the version and the lock as they were",
    mode: "both",
    hooks: false,
  },
  refusedCalls: { name: "refused server calls send nothing, and say why by kind", mode: "both", hooks: false },
  wrongSignIn: { name: "a refused sign-in stores nothing", mode: "both", hooks: false },
  signIn: { name: "sign-in keeps the token on the native side", mode: "both", hooks: false },
  bearer: { name: "server calls carry the session as a bearer header, and only the answer returns", mode: "both", hooks: false },
  refusedRoutes: {
    name: "server_request refuses the session's own routes and the action call's other forms (a query, a trailing slash, GET), and sends nothing (phase 8's N9)",
    mode: "both",
    hooks: false,
  },
  outdated: { name: "a 426 (the server's version gate) reaches the page with its status and body, and the session stays signed in", mode: "both", hooks: false },
  redirect: { name: "a redirect is not followed", mode: "both", hooks: false },
  attempt: { name: "two sign_in calls with one attempt id, and a third after them, make one sign-in request, and each gets its outcome (phase 8's N3)", mode: "both", hooks: false },
  heldAnswer: {
    name: "a request held with the first session's token that gets its 401 after a second sign-in leaves the second session live, its token on the next request (phase 8's N4)",
    mode: "both",
    hooks: false,
  },
  expired: { name: "a 401 signed-out on the action call ends the session: the page is told, and the record is kept ended", mode: "both", hooks: false },
  signOut: { name: "sign-out answers {restarting: true} before any network, the app restarts in a new process within 15 s, and that process ends the session at the server (8p, K2)", mode: "both", hooks: false },
  // The image scheme (src-tauri/src/images, ADR 0014), driven by script: release mode.
  imageBranding: { name: "the team's branding loads through the image scheme, and the server received no Authorization for it", mode: "release", hooks: false },
  imageAvatar: {
    name: "a member's picture loads through the image scheme with the session's bearer, and is kept where its process's copy mode puts it (8ab): in a Memory process in the shell's memory alone, no session's folder in the private folder and no file the scan could read in the app's, the web view's or the run's folders holding it; in a Disk process kept in its session's private folder alone: no other file the scan could read in the app's, the web view's or the run's folders holds it (the detail names each file it could not read, by its size and its path under its folder)",
    mode: "release",
    hooks: false,
  },
  imageFromDisk: {
    name: "after a reload, with the server answering 500, both pictures still load, the branding from the disk and the member's picture from where its copy mode keeps it (the shell's memory in a Memory process, the disk in a Disk one), and nothing asks the server for them",
    mode: "release",
    hooks: false,
  },
  imageRefused: { name: "image addresses the allowlist refuses (traversal, another authority, a CommunityDragon file, no version) fire 'error' and send nothing", mode: "release", hooks: false },
  imageFetch: { name: "the page's fetch() of an image address is refused, and sends nothing", mode: "release", hooks: false },
  imageNavigation: { name: "the page cannot go to an image address: it stays, and nothing is sent", mode: "release", hooks: false },
  imageSignOut: {
    name: "sign-out empties the private folder and restarts the app (8p, K2), and within 10 s no file the scan could read in the app's, the web view's or the run's folders holds the member's picture; once the restarted app and its web view have exited, a scan that reads every file and lists every folder there finds none holding it; and in the next launch's document the picture fires 'error' without a request",
    mode: "release",
    hooks: false,
  },
  imageSeeded: { name: "a Data Dragon image kept in the cache loads from it with no network request", mode: "release", hooks: false },
  imageUncached: { name: "a Data Dragon image not in the cache fires 'error' within 10 s when the network refuses it, and nothing is kept", mode: "release", hooks: false },
  credentialGone: {
    name: "with the session's credential deleted behind the app's back while a member's picture is kept (on the disk in a Disk process, in the shell's memory alone in a Memory one), the next start finds no session and leaves the private folder empty (phase 8's N13)",
    mode: "release",
    hooks: false,
  },
  // Files and the clipboard, driven by script: release mode.
  download: { name: "the page's own download (a Blob, a detached <a download>, a click without a gesture) saves the same bytes in the download folder, and the page stays", mode: "release", hooks: false },
  clipboard: { name: "text a page writes to the clipboard on a click reaches the system clipboard: pasted back into the page, and read from outside where a reader is installed", mode: "release", hooks: false },
  dragOut: {
    name: "nothing is dragged out of the window, where a drop could write it as a file on any drive: images and links are not draggable (-webkit-user-drag: none), and a dragstart is cancelled before the page's own handlers, on an image whose handler stops it, a link and a selection's paragraph (RV-G2-C2)",
    mode: "release",
    hooks: false,
  },
  tokenNativeOnly: { name: "the server never received the token from anywhere but the native side", mode: "both", hooks: false },
  userAgent: { name: "every request the server receives carries the shell's User-Agent, UNIIVERSE-Desktop/<the package's version>: sign-in, server calls and sign-out", mode: "both", hooks: false },
  memoryStart: {
    name: "the shell starts as the runner is, in Memory (phase 8's N15, the shell's half): native's status names the copy memory and the drive's reading as the platform gives it (on Windows off, on C; on Linux, with no reader, unknown and no drive), nothing blocks the start (InPrivate read true, the crash reports' folder inside the web folder, no WebView2 policy), and once the start has used the origin's private file system the web folder holds no File System folder",
    mode: "both",
    hooks: false,
  },
  // The release build in the shell: release mode.
  noHooks: { name: "the release build has none of the test flavor's hooks, at launch or at an address that asks for them", mode: "release", hooks: false },
  start: {
    name: "signed out, the release build's start opens no copy: / goes to /login and shows the sign-in form, with no alert, stop screen or failure; the page's private file system is refused, no database worker loads, and the origin's private file system holds nothing (phase 8's N1)",
    mode: "release",
    hooks: false,
  },
  addressParameters: { name: "the address parameters change nothing: /team?as=member&store=memory&riot=on ends where /team does", mode: "release", hooks: false },
  noDemoImage: { name: "the release build holds no demo image and asks for none, nor for a source map", mode: "release", hooks: false },
  copy: { name: "signed out, the release build keeps no copy: /team and its address-parameter twin ask for a sign-in, and after their starts the origin's private file system still holds nothing", mode: "release", hooks: false },
  formSignIn: {
    name: "typed into the release build's own sign-in form, a wrong password shows the server's text and stores nothing, and the right one makes one POST /api/desktop/session with the shell's User-Agent and no bearer, then loads the page it was asked for; the token is in no command's answer, nor in the page's storage, cookies, address or document (phase 8's N2)",
    mode: "release",
    hooks: false,
  },
  sessionEnds: {
    name: "a session that ends while the app shows it: the server's 401 for the page's own action, and a session's end waited out with the window left alone, each show /login in a new document, the session ended (phase 8's N5; in stub mode the copy is in memory, and the copy kept on disk is LM8's)",
    mode: "release",
    hooks: false,
  },
  sessionRefreshed: {
    name: "the window's focus refreshes a session whose last refresh is over 10 minutes old: a changed label shows after the window reloads, and a refresh that answers for another account ends the session and shows /login (phase 8's N6)",
    mode: "release",
    hooks: false,
  },
  connectionNeeded: {
    name: "the sign-in claims its fresh folder for the member (8p), and with the server absent, the start of that live record keeps it, shows connectionNeeded, with nothing of the member in the document, and the record stays live (phase 8's N14)",
    mode: "release",
    hooks: false,
  },
  // The test build in the shell: test mode, with the hooks.
  hooks: { name: "the test build has the test flavor's four hooks, well formed once its first page renders", mode: "test", hooks: true },
  diskStore: { name: "the test build starts on its disk store at launch, in a copy of its own, made from the demo image as its seal says", mode: "test", hooks: true },
  teamHub: { name: "the app's pages render in the shell (the member's Team Hub, with the app's navigation)", mode: "test", hooks: true },
  // One instance, the throttle, and the window's size and position: release mode.
  second: { name: "a second launch exits with 0 and leaves the first instance answering", mode: "release", hooks: false },
  reopen: { name: "a second launch made while the first instance exits carries on as the app's instance", mode: "release", hooks: false },
  throttle: { name: "the system browser opens five addresses in ten seconds at most, and the same address once a second", mode: "release", hooks: false },
  placement: {
    name: "the window opens where its saved state puts it, at least at its minimum size; with a damaged state at the default placement, and centred when the state is off every screen",
    mode: "release",
    hooks: false,
  },
  roundTrip: { name: "a new size and position are saved within a second, and the next launch opens there", mode: "release", hooks: false },
  // Attach mode's probe (PLAN-phase8 K8, F0): release mode, last, once every session has ended, since it starts the app on its own data folder.
  attach: {
    name: "F0, attach mode: the check starts the WebDriver build itself with no WEBVIEW2_* variable, its DevTools port is under the folder in use, a session attached through tauri-driver answers a WebDriver command, the same after a relaunch, and the DevTools protocol fallback, forced once, answers",
    mode: "release",
    hooks: false,
  },
});

/** Each check's name, by its id: what native-check.mjs records and skips under. */
export const CHECK = Object.freeze(Object.fromEntries(Object.entries(CHECKS).map(([id, check]) => [id, check.name])));

/**
 * Whether a check runs in a mode.
 * @param {Readonly<Check>} check
 * @param {"release" | "test"} mode
 */
export const runsIn = (check, mode) => check.mode === "both" || check.mode === mode;

/**
 * The names of the checks a mode runs, in the order the check runs them.
 * @param {"release" | "test"} mode
 * @returns {string[]}
 */
export function checksOf(mode) {
  return Object.values(CHECKS)
    .filter((check) => runsIn(check, mode))
    .map((check) => check.name);
}

/**
 * The checks of a mode that have no outcome among `results`: each is a failure, never a pass.
 * @param {"release" | "test"} mode
 * @param {ReadonlyArray<{ name: string }>} results
 * @returns {string[]}
 */
export function undecided(mode, results) {
  const decided = new Set(results.map((result) => result.name));
  return checksOf(mode).filter((name) => !decided.has(name));
}

/**
 * What the native client's request to the server was for, by its method and path
 * (src-tauri/src/server.rs): sign_in, sign_out, a picture the image scheme fetched (the team's
 * branding, or a member's picture through its bearer route: src-tauri/src/images/route.rs) or a
 * server_request.
 * @param {{ method: string, path: string }} request
 * @returns {"sign_in" | "sign_out" | "picture" | "server_request" | null}
 */
export function requestKind({ method, path }) {
  const pathname = path.split("?")[0];
  if (method === "POST" && pathname === "/api/desktop/session") return "sign_in";
  if (method === "POST" && pathname === "/api/desktop/session/end") return "sign_out";
  if (method === "GET" && (pathname?.startsWith("/api/branding/") || pathname?.startsWith("/api/desktop/images/"))) return "picture";
  if (pathname?.startsWith("/api/desktop/")) return "server_request";
  return null;
}

/** The User-Agent the shell's server client sends: UNIIVERSE-Desktop/<the version in package.json>. @param {string} version */
export const userAgentOf = (version) => `UNIIVERSE-Desktop/${version}`;

/**
 * What breaks the User-Agent rule among the requests the server saw: each that carried another
 * User-Agent, or none (by its kind, its method and what it carried, never its body), and each of
 * sign_in, server_request and sign_out that never came, so that the rule cannot pass on no request.
 * @param {ReadonlyArray<{ method: string, path: string, userAgent: string | null }>} requests
 * @param {string} version
 * @returns {string[]}
 */
export function userAgentProblems(requests, version) {
  const expected = userAgentOf(version);
  const kinds = new Set(requests.map(requestKind));
  return [
    ...requests
      .filter((request) => request.userAgent !== expected)
      .map((request) => `${requestKind(request) ?? "another request"} (${request.method}) carried ${request.userAgent === null ? "no User-Agent" : request.userAgent === "" ? "an empty User-Agent" : `the User-Agent ${JSON.stringify(request.userAgent.slice(0, 80))}`}`),
    ...["sign_in", "server_request", "sign_out"].filter((kind) => !kinds.has(/** @type {any} */ (kind))).map((kind) => `no ${kind} request was seen`),
  ];
}

/**
 * Which layer refused an image address the page drew (the image checks' refused addresses): the
 * page's policy, when one of its img-src refusals seen while that address alone was drawn names it,
 * or else a layer past the policy: the shell's image handler and its allowlist
 * (src-tauri/src/images/route.rs), or the web view itself. A refusal names the address whole, up to
 * its path, query or fragment (one may name only the origin of another origin's address), or, for
 * an address outside http and https, by its scheme alone, as CSP 3's reports name one ("strip URL
 * for use in reports"; WebKitGTK 2.52 names such an address whole).
 * On Windows the policy's img-src names https://imagecache.localhost alone, so an address with
 * another authority or a port never reaches the handler there; on Linux its imagecache: source
 * admits any authority, and the handler refuses those.
 * @param {string} address
 * @param {ReadonlyArray<{ directive: string, blocked: string }>} violations the policy's refusals seen while it alone was drawn
 * @returns {"the page's policy (img-src)" | "past the page's policy"}
 */
export function refusalLayer(address, violations) {
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(address)?.[1].toLowerCase() ?? "";
  const names = (/** @type {string} */ blocked) =>
    blocked !== "" &&
    (address === blocked ||
      (address.startsWith(blocked) && (blocked.endsWith("/") || "/?#".includes(address.charAt(blocked.length)))) ||
      (scheme !== "" && scheme !== "http" && scheme !== "https" && blocked.toLowerCase() === scheme));
  return violations.some(({ directive, blocked }) => directive.startsWith("img-src") && names(blocked)) ? "the page's policy (img-src)" : "past the page's policy";
}
