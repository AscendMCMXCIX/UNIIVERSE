// @ts-check
/*
  Attach mode (PLAN-phase8 K8 and 8a; local-protection.md §3.13): how the native check drives the
  app on Windows without moving its web view's data folder, which its unit test holds
  (scripts/native-check-attach.test.ts).

  In launch mode msedgedriver starts the app and gives its web view a profile of its own
  (WEBVIEW2_USER_DATA_FOLDER, under its temporary folder), as the check's own launches do: so the app
  never runs on its own data folder there, and after a restart msedgedriver's session points at a
  process that has gone. In attach mode the check starts the WebDriver build itself, with no
  WEBVIEW2_* variable (attachEnvironment), so its web view runs on the folder the app chose; reads
  that folder (folderInUse: the one web-folder.json names, or on a phase 7 build, which writes none,
  the top-level EBWebView that WebView2 makes under the app's data folder); reads the DevTools port
  the build opened from the DevToolsActivePort file Chromium writes there, once its port answers as
  the browser the file names (waitForPort); and creates a session through tauri-driver with the
  capabilities Microsoft documents for attaching to a WebView2 app (attachCapabilities), which
  tauri-driver passes through unchanged. After a relaunch it waits for a port file of a new browser
  and attaches again. Where msedgedriver will not attach, the check can drive the page over the
  DevTools protocol itself (cdpEvaluate): /json/list, then Runtime.evaluate over Node's own
  WebSocket, which sends no Origin header (Chromium refuses a WebSocket with one unless it was
  started with --remote-allow-origins).

  On the Windows runner F0 passed in Desktop run 48898101090 (12 Dec 2026, phase 7's WebDriver
  build, WebView2 and msedgedriver 158.0.4370.61, Defender's real-time protection off): each
  launch's port file was under the top-level EBWebView 0.3 s into the wait, its browser the one the
  app's web view ran on; the forced fallback answered on the app's origin with Tauri's IPC there; a
  session attached through tauri-driver and its page's address answered on the app's origin, again
  after a relaunch; deleting an attached session left its browser running; F0 took about 5 s.

  The fallback reaches 127.0.0.1 alone, at the port read from the app's own folder, which answered
  as that folder's browser; it opens a socket only to a page of the app's origin listed there, on
  127.0.0.1 at that port; it sends one Runtime.evaluate of the check's own expression and closes its
  socket whatever happens; every step has a deadline. What F0 prints is kinds, counts and booleans:
  never a path (a path names the Windows account; withoutPaths), a browser's id or a page's content.
*/
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The file Chromium writes in its profile folder when its DevTools port opens: the port, then the browser's path. */
export const PORT_FILE = "DevToolsActivePort";
/** The folder WebView2 makes under the user data folder it is given, as the browser's profile (its --user-data-dir). */
export const BROWSER_FOLDER = "EBWebView";
/** Phase 8's record of the web view folder in use (local-protection.md §3.1, web_folder.rs's STATE_FILE). */
export const WEB_FOLDER_STATE = "web-folder.json";
/** Where phase 8 keeps each session's web view folder, under the app's data folder (web_folder.rs's WEB_ROOT). */
export const WEB_ROOT = "webview";
/** The most web_folder.rs reads of its state file. */
export const STATE_AT_MOST = 1024;
/** A web view folder's id (web_folder.rs's FolderId): 8 random bytes, in lowercase hex. */
const FOLDER_ID = /^[0-9a-f]{16}$/;
/** An owner's tag (web_folder.rs's OwnerTag): 16 bytes of SHA-256, in lowercase hex. */
const OWNER_TAG = /^[0-9a-f]{32}$/;
/** What the owner's tag is derived under (web_folder.rs's OWNER_LABEL). */
const OWNER_LABEL = "uniiverse-device-owner";

/** By when the launch's DevTools port must be in its port file and answer: msedgedriver's own wait for the file, in launch mode, is a minute. */
export const PORT_FILE_WITHIN = 60_000;
/** By when tauri-driver must answer the attach session's request. */
export const ATTACH_WITHIN = 60_000;
/** By when one fallback evaluation must have answered: /json/list, the socket and Runtime.evaluate together. */
export const CDP_WITHIN = 15_000;
/** By when one port must answer /json/version. */
export const PROBE_WITHIN = 2_000;
/** How often a wait looks again. */
export const POLL_EVERY = 250;

const sleep = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));
/**
 * `promise`'s outcome, or `late` once `ms` have passed (the promise is then left to settle unread).
 * @template T, L
 * @param {Promise<T>} promise
 * @param {number} ms
 * @param {L} late
 * @returns {Promise<T | L>}
 */
function race(promise, ms, late) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const after = new Promise((resolve) => {
    timer = setTimeout(() => resolve(late), Math.max(0, ms));
  });
  return /** @type {Promise<T | L>} */ (Promise.race([promise, after])).finally(() => clearTimeout(timer));
}
/** @param {unknown} error */
const messageOf = (error) => (error instanceof Error ? error.message : String(error));
/** Seconds, as the check prints them. */
const seconds = (/** @type {number} */ ms) => `${Number((ms / 1000).toFixed(1))} s`;

/**
 * The port and browser a DevToolsActivePort file names, or null for one caught half written or not
 * Chromium's: its first line the port (1 to 65535, in decimal), its second the browser's path
 * (/devtools/browser/<id>), and nothing after them.
 * @param {string} text
 * @returns {{ port: number, browser: string } | null}
 */
export function parsePortFile(text) {
  if (typeof text !== "string") return null;
  const [first = "", second = "", ...rest] = text.split(/\r?\n/);
  if (!/^[1-9]\d{0,4}$/.test(first) || Number(first) > 65535) return null;
  if (!/^\/devtools\/browser\/[0-9A-Za-z-]{1,64}$/.test(second)) return null;
  if (rest.some((line) => line !== "")) return null;
  return { port: Number(first), browser: second };
}

/**
 * The capabilities of a session that attaches to the browser at `port`, as Microsoft documents for
 * a WebView2 app (EdgeOptions.UseWebView and DebuggerAddress): with no tauri:options, which
 * tauri-driver 2.2.0 passes through to msedgedriver unchanged, so nothing is launched.
 * @param {number} port
 */
export function attachCapabilities(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new RangeError(`not a port: ${String(port)}`);
  return { capabilities: { alwaysMatch: { browserName: "webview2", "ms:edgeOptions": { debuggerAddress: `127.0.0.1:${port}` } } } };
}

/**
 * The environment of an attach start: `env` with no WEBVIEW2_* variable, in any case (Windows does
 * not tell cases apart), so that the web view runs on the folder the app chose and with the browser
 * arguments the build carries; and HTTPS_PROXY at the run's refusing proxy, as every launch of the check.
 * @param {Record<string, string | undefined>} env
 * @param {string} proxy
 * @returns {Record<string, string | undefined>}
 */
export function attachEnvironment(env, proxy) {
  const kept = Object.entries(env).filter(([key]) => !key.toUpperCase().startsWith("WEBVIEW2_") && key.toUpperCase() !== "HTTPS_PROXY");
  return { ...Object.fromEntries(kept), HTTPS_PROXY: proxy };
}

/**
 * A file's text, or null when there is no such file; any other failure (a folder, a file held
 * without read sharing) is thrown.
 * @param {string} path
 * @returns {string | null}
 */
export function readText(path) {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error)?.code === "ENOENT") return null;
    throw error;
  }
}

/**
 * The web view folder web-folder.json names, read as web_folder.rs reads it (local-protection.md
 * §3.1; 8n's `State`): at most 1 KiB; format 1 with exactly its six fields (the format, the
 * origin, the folder's id, the owner's tag or null, whether a Disk start used it, and the notice,
 * "accountEnded" or null, never beside an owner); a newer format still names the folder the window
 * uses. Anything else names none, with why.
 * @param {string} text
 * @returns {{ folder: string, newer: boolean } | { folder: null, why: string }}
 */
export function webFolderState(text) {
  if (Buffer.byteLength(text, "utf8") > STATE_AT_MOST) return { folder: null, why: "is over 1 KiB" };
  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { folder: null, why: "does not parse" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { folder: null, why: "is not an object" };
  const state = /** @type {Record<string, unknown>} */ (parsed);
  const format = state.format;
  if (typeof format !== "number" || !Number.isInteger(format) || format < 1) return { folder: null, why: "has no format" };
  const folder = typeof state.folder === "string" && FOLDER_ID.test(state.folder) ? state.folder : null;
  if (format > 1) return folder ? { folder, newer: true } : { folder: null, why: `is of a newer format (${format}) and names no folder` };
  if (Object.keys(state).sort().join(",") !== "disk,folder,format,notice,origin,owner") return { folder: null, why: "has other fields than format 1's" };
  const owner = state.owner === null || (typeof state.owner === "string" && OWNER_TAG.test(state.owner));
  const notice = state.notice === null || (state.notice === "accountEnded" && state.owner === null);
  if (typeof state.origin !== "string" || state.origin === "" || folder === null || !owner || typeof state.disk !== "boolean" || !notice) {
    return { folder: null, why: "does not read as format 1" };
  }
  return { folder, newer: false };
}

/**
 * The owner's tag for the account `userId`, as web_folder.rs's owner_tag derives it: the first 16
 * bytes of SHA-256 over "uniiverse-device-owner", a zero byte and the id, in lowercase hex.
 * @param {string} userId
 */
export function ownerTag(userId) {
  return createHash("sha256").update(OWNER_LABEL).update(Buffer.from([0])).update(userId, "utf8").digest().subarray(0, 16).toString("hex");
}

/**
 * web-folder.json's text with its folder claimed for the owner `tag`, as 8p's sign-in will write it
 * (local-protection.md §3.4, the claim: the state with owner = tag): the same format, origin, folder
 * and disk, no notice, in the shell's field order. Until 8p a sign-in claims nothing, so the native
 * check plants the claim where it needs a relaunch to keep a live record (N14). Null unless `text` is
 * a fresh folder's format 1 state (no owner and no notice: F1, a folder is claimed once) and `tag` a
 * tag.
 * @param {string} text
 * @param {string} tag
 * @returns {string | null}
 */
export function claimedState(text, tag) {
  if (!OWNER_TAG.test(tag)) return null;
  const read = webFolderState(text);
  if (read.folder === null || read.newer) return null;
  const state = JSON.parse(text);
  if (state.owner !== null || state.notice !== null) return null;
  return JSON.stringify({ format: 1, origin: state.origin, folder: state.folder, owner: tag, disk: state.disk, notice: null });
}

/**
 * The browser profile folder the app's web view runs on, under the app's data folder `appFolder`
 * (%LOCALAPPDATA%\<identifier>): on a phase 7 build, which writes no web-folder.json, the top-level
 * EBWebView (Tauri gives WebView2 the app's data folder, and WebView2 makes EBWebView under it); on
 * a phase 8 build, EBWebView under the folder web-folder.json names. None, with why, while
 * web-folder.json does not read as the design's: the check reads again until its deadline.
 * @param {string} appFolder
 * @param {(path: string) => string | null} [read]
 * @returns {{ folder: string, from: "top-level" | "web-folder.json" } | { folder: null, why: string }}
 */
export function folderInUse(appFolder, read = readText) {
  /** @type {string | null} */
  let text;
  try {
    text = read(join(appFolder, WEB_FOLDER_STATE));
  } catch (error) {
    return { folder: null, why: `${WEB_FOLDER_STATE} could not be read (${/** @type {NodeJS.ErrnoException} */ (error)?.code ?? "error"})` };
  }
  if (text === null) return { folder: join(appFolder, BROWSER_FOLDER), from: "top-level" };
  const state = webFolderState(text);
  if (state.folder === null) return { folder: null, why: `${WEB_FOLDER_STATE} ${"why" in state ? state.why : ""}` };
  return { folder: join(appFolder, WEB_ROOT, state.folder, BROWSER_FOLDER), from: "web-folder.json" };
}

/**
 * The folder in use, in words: its kind, never its path.
 * @param {{ from: "top-level" | "web-folder.json" }} found
 */
export const describeFolder = (found) => (found.from === "top-level" ? `the top-level ${BROWSER_FOLDER}` : `the folder ${WEB_FOLDER_STATE} names`);

/**
 * Whether two Windows folders are the same, whatever their case, their separators, a trailing
 * separator or a \\?\ prefix. Short (8.3) names are the caller's to resolve first.
 * @param {string} a
 * @param {string} b
 */
export function sameWindowsFolder(a, b) {
  const normal = (/** @type {string} */ path) =>
    path
      .replace(/\//g, "\\")
      .replace(/^\\\\\?\\/, "")
      .replace(/\\+$/, "")
      .toLowerCase();
  return normal(a) === normal(b);
}

/**
 * `text` with every Windows path in it (a drive's, or a share's) replaced by <path>: what F0 prints
 * from msedgedriver's or the system's errors never names the Windows account.
 * @param {string} text
 */
export const withoutPaths = (text) => String(text).replace(/(?:\b[A-Za-z]:[\\/]|\\\\[^\\\s"']+\\)[^\s"']*/g, (path) => `<path>${/[:;,.)\]]*$/.exec(path)?.[0] ?? ""}`);

/**
 * The browser that answers on `port` (127.0.0.1): the path of the webSocketDebuggerUrl its
 * /json/version gives, which Chromium makes from the same id as its port file's second line; null
 * when nothing answers as a browser there within `within`, or answers for another host or port.
 * @param {number} port
 * @param {{ fetch?: typeof fetch, within?: number }} [options]
 * @returns {Promise<string | null>}
 */
export async function browserOf(port, { fetch: get = fetch, within = PROBE_WITHIN } = {}) {
  try {
    const response = await get(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(within), redirect: "error" });
    if (!response.ok) return null;
    const body = /** @type {{ webSocketDebuggerUrl?: unknown }} */ (await response.json());
    if (typeof body?.webSocketDebuggerUrl !== "string") return null;
    const socket = new URL(body.webSocketDebuggerUrl);
    if (socket.protocol !== "ws:" || socket.hostname !== "127.0.0.1" || socket.port !== String(port)) return null;
    return socket.pathname;
  } catch {
    return null;
  }
}

/**
 * Waits for the DevTools port of the launch's browser, `within` at most: the DevToolsActivePort
 * file under the folder in use (where(), read again at each look, since phase 8's start may write
 * web-folder.json as the window is made), parsed, naming a browser other than `previous` (the last
 * launch's: its file stays until the new browser writes its own), whose port answers as that same
 * browser (browserAt). Ends at once when the launch has exited (gone). Each look at the port is
 * bounded by what is left of the wait, so one that never answers holds it no longer.
 * @param {{
 *   where: () => ({ folder: string, from: "top-level" | "web-folder.json" } | { folder: null, why: string }),
 *   read?: (path: string) => string | null,
 *   browserAt?: (port: number) => Promise<string | null>,
 *   previous?: string | null,
 *   gone?: () => boolean | Promise<boolean>,
 *   within?: number,
 *   every?: number,
 * }} options
 * @returns {Promise<{ ok: true, port: number, browser: string, folder: string, from: "top-level" | "web-folder.json", ms: number } | { ok: false, why: string, ms: number }>}
 */
export async function waitForPort({ where, read = readText, browserAt = (port) => browserOf(port), previous = null, gone = () => false, within = PORT_FILE_WITHIN, every = POLL_EVERY }) {
  const started = Date.now();
  const end = started + within;
  let why = "nothing was read";
  for (;;) {
    const found = where();
    if (found.folder === null) why = `the folder in use could not be told: ${"why" in found ? found.why : ""}`;
    else {
      const under = describeFolder(found);
      /** @type {string | null} */
      let text = null;
      let unreadable = null;
      try {
        text = read(join(found.folder, PORT_FILE));
      } catch (error) {
        unreadable = /** @type {NodeJS.ErrnoException} */ (error)?.code ?? "error";
      }
      const file = text === null ? null : parsePortFile(text);
      if (unreadable !== null) why = `the ${PORT_FILE} under ${under} could not be read (${unreadable})`;
      else if (text === null) why = `no ${PORT_FILE} under ${under}`;
      else if (file === null) why = `a ${PORT_FILE} under ${under} that does not parse`;
      else if (file.browser === previous) why = `only the last launch's ${PORT_FILE} under ${under}`;
      else {
        const answered = await race(
          Promise.resolve()
            .then(() => browserAt(file.port))
            .catch(() => null),
          Math.max(end - Date.now(), every),
          null,
        );
        if (answered === file.browser) return { ok: true, port: file.port, browser: file.browser, folder: found.folder, from: found.from, ms: Date.now() - started };
        why = answered === null ? `the port its ${PORT_FILE} names did not answer` : `the port its ${PORT_FILE} names answered as another browser`;
      }
    }
    if (await gone()) return { ok: false, why: `the app exited before its DevTools port answered (${why})`, ms: Date.now() - started };
    if (Date.now() >= end) return { ok: false, why: `${why}, after ${seconds(within)}`, ms: Date.now() - started };
    await sleep(Math.min(every, Math.max(0, end - Date.now())));
  }
}

/**
 * The page target of the app's origin among the DevTools targets /json/list gave for the browser at
 * `port`: a page whose URL is of `origin`, whose socket is ws://127.0.0.1:<port>/devtools/page/<id>
 * and nothing else (no other host or port, no credentials, no query). Null when there is none.
 * @param {unknown} targets
 * @param {{ port: number, origin: string }} where
 * @returns {{ socket: string } | null}
 */
export function pageTarget(targets, { port, origin }) {
  if (!Array.isArray(targets)) return null;
  for (const target of targets) {
    if (!target || typeof target !== "object") continue;
    const { type, url, webSocketDebuggerUrl } = /** @type {Record<string, unknown>} */ (target);
    if (type !== "page" || typeof url !== "string" || typeof webSocketDebuggerUrl !== "string") continue;
    /** @type {URL} */
    let page;
    /** @type {URL} */
    let socket;
    try {
      page = new URL(url);
      socket = new URL(webSocketDebuggerUrl);
    } catch {
      continue;
    }
    if (page.origin !== origin) continue;
    const own = socket.protocol === "ws:" && socket.hostname === "127.0.0.1" && socket.port === String(port) && !socket.username && !socket.password && !socket.search && !socket.hash;
    if (own && /^\/devtools\/page\/[0-9A-Za-z-]{1,64}$/.test(socket.pathname)) return { socket: socket.href };
  }
  return null;
}

/**
 * The fallback: evaluates `expression` in the app's page over the DevTools protocol, with no
 * WebDriver. Lists the browser's targets (/json/list on 127.0.0.1:<port>), opens a WebSocket to the
 * page of `origin` (pageTarget), sends one Runtime.evaluate (by value, awaiting a promise), and
 * returns its value; its socket is closed whatever happens. Fails with the page's exception or the
 * protocol's error, cut short, or with what it waited for once `within` has passed. Node's own
 * WebSocket sends no Origin header, which Chromium would refuse.
 * @param {number} port
 * @param {string} expression
 * @param {{ origin: string, within?: number, fetch?: typeof fetch, WebSocket?: typeof WebSocket }} options
 * @returns {Promise<unknown>}
 */
export async function cdpEvaluate(port, expression, { origin, within = CDP_WITHIN, fetch: get = fetch, WebSocket: Socket = globalThis.WebSocket }) {
  if (typeof Socket !== "function") throw new Error("this Node has no WebSocket of its own (Node 22 and later have one)");
  const end = Date.now() + within;
  const left = () => Math.max(0, end - Date.now());
  /** @type {unknown} */
  let targets;
  try {
    const response = await get(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(left()), redirect: "error" });
    if (!response.ok) throw new Error(`answered ${response.status}`);
    targets = await response.json();
  } catch (error) {
    const name = /** @type {Error} */ (error)?.name;
    if (name === "TimeoutError" || name === "AbortError") throw new Error(`no answer from /json/list in ${seconds(within)}`);
    const code = /** @type {{ cause?: { code?: unknown } }} */ (error)?.cause?.code;
    throw new Error(`/json/list: ${messageOf(error)}${typeof code === "string" ? ` (${code})` : ""}`);
  }
  const target = pageTarget(targets, { port, origin });
  if (!target) throw new Error("no page of the app's origin among the DevTools targets");
  const socket = new Socket(target.socket);
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no answer over the DevTools protocol in ${seconds(within)}`)), left());
      /** @param {() => void} settle */
      const done = (settle) => {
        clearTimeout(timer);
        settle();
      };
      socket.addEventListener("open", () => {
        socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, returnByValue: true, awaitPromise: true } }));
      });
      socket.addEventListener("message", (event) => {
        /** @type {{ id?: unknown, error?: { message?: unknown }, result?: { result?: { value?: unknown }, exceptionDetails?: { text?: unknown, exception?: { description?: unknown } } } }} */
        let message;
        try {
          message = JSON.parse(String(event.data));
        } catch {
          return;
        }
        if (message?.id !== 1) return;
        if (message.error) return done(() => reject(new Error(`Runtime.evaluate: ${String(message.error?.message).slice(0, 200)}`)));
        const thrown = message.result?.exceptionDetails;
        if (thrown) return done(() => reject(new Error(`the expression threw: ${String(thrown.exception?.description ?? thrown.text).slice(0, 200)}`)));
        done(() => resolve(message.result?.result?.value));
      });
      socket.addEventListener("error", () => done(() => reject(new Error("the DevTools socket failed"))));
      socket.addEventListener("close", () => done(() => reject(new Error("the DevTools socket closed before the answer"))));
    });
  } finally {
    try {
      socket.close();
    } catch {
      // Already closed.
    }
  }
}

/**
 * Crashes the renderer of the app's page over the DevTools protocol (LM24, PLAN-phase8 8w: a
 * renderer crash by Page.crash). Lists the browser's targets (/json/list on 127.0.0.1:<port>), opens
 * a WebSocket to the page of `origin` (pageTarget), enables the Inspector domain, then sends
 * Page.crash, which never answers: the page crashed once Inspector.targetCrashed comes, or its socket
 * fails or closes after Page.crash. Whether it crashed within `within`, and why not; the socket is
 * closed whatever happens. Never throws.
 * @param {number} port
 * @param {{ origin: string, within?: number, fetch?: typeof fetch, WebSocket?: typeof WebSocket }} options
 * @returns {Promise<{ crashed: boolean, why: string | null }>}
 */
export async function cdpCrashPage(port, { origin, within = CDP_WITHIN, fetch: get = fetch, WebSocket: Socket = globalThis.WebSocket }) {
  if (typeof Socket !== "function") return { crashed: false, why: "this Node has no WebSocket of its own (Node 22 and later have one)" };
  const end = Date.now() + within;
  const left = () => Math.max(0, end - Date.now());
  /** @type {unknown} */
  let targets;
  try {
    const response = await get(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(left()), redirect: "error" });
    if (!response.ok) throw new Error(`answered ${response.status}`);
    targets = await response.json();
  } catch (error) {
    const name = /** @type {Error} */ (error)?.name;
    return { crashed: false, why: name === "TimeoutError" || name === "AbortError" ? `no answer from /json/list in ${seconds(within)}` : `/json/list: ${messageOf(error)}` };
  }
  const target = pageTarget(targets, { port, origin });
  if (!target) return { crashed: false, why: "no page of the app's origin among the DevTools targets" };
  const socket = new Socket(target.socket);
  let sent = false;
  try {
    return await new Promise((resolve) => {
      /** @param {{ crashed: boolean, why: string | null }} outcome */
      const done = (outcome) => {
        clearTimeout(timer);
        resolve(outcome);
      };
      const timer = setTimeout(() => done({ crashed: false, why: sent ? `the page did not crash within ${seconds(within)} of Page.crash` : `no answer over the DevTools protocol in ${seconds(within)}` }), left());
      socket.addEventListener("open", () => socket.send(JSON.stringify({ id: 1, method: "Inspector.enable" })));
      socket.addEventListener("message", (event) => {
        /** @type {{ id?: unknown, method?: unknown, error?: { message?: unknown } }} */
        let message;
        try {
          message = JSON.parse(String(event.data));
        } catch {
          return;
        }
        if (message?.method === "Inspector.targetCrashed") return done({ crashed: true, why: null });
        if (message?.id === 1) {
          if (message.error) return done({ crashed: false, why: `Inspector.enable: ${String(message.error.message).slice(0, 200)}` });
          sent = true;
          socket.send(JSON.stringify({ id: 2, method: "Page.crash" }));
        } else if (message?.id === 2 && message.error) done({ crashed: false, why: `Page.crash: ${String(message.error.message).slice(0, 200)}` });
      });
      socket.addEventListener("error", () => done(sent ? { crashed: true, why: null } : { crashed: false, why: "the DevTools socket failed" }));
      socket.addEventListener("close", () => done(sent ? { crashed: true, why: null } : { crashed: false, why: "the DevTools socket closed before Page.crash" }));
    });
  } finally {
    try {
      socket.close();
    } catch {
      // Already closed.
    }
  }
}

/**
 * Tries `attempt` until `accept` takes its value (accept answers true, or why not), `within` at
 * most, `every` apart. Each attempt is bounded by what is left of the wait (`every` at least), so
 * one that never answers holds it no longer. Its answer: the value, or the last reason it was not.
 * @template T
 * @param {() => T | Promise<T>} attempt
 * @param {(value: T) => true | string} accept
 * @param {{ within: number, every?: number }} options
 * @returns {Promise<{ ok: true, value: T, ms: number } | { ok: false, why: string, ms: number }>}
 */
export async function retryUntil(attempt, accept, { within, every = POLL_EVERY }) {
  const started = Date.now();
  const end = started + within;
  let why = "no attempt answered";
  for (;;) {
    const asked = Date.now();
    const bound = Math.max(end - asked, every);
    const outcome = await race(
      Promise.resolve()
        .then(attempt)
        .then(
          (value) => ({ value }),
          (error) => ({ error }),
        ),
      bound,
      null,
    );
    if (outcome === null) {
      why = `an attempt gave no answer in ${seconds(bound)}`;
      // It held the wait to the deadline, so none is left for another. Checked by its own bound, not
      // by Date.now, which can read a millisecond short when the timer fires: a further attempt,
      // bounded only by `every`, would then replace this reason with a shorter one.
      if (asked + bound >= end) return { ok: false, why, ms: Date.now() - started };
    } else if ("error" in outcome) why = messageOf(outcome.error);
    else {
      const taken = accept(outcome.value);
      if (taken === true) return { ok: true, value: outcome.value, ms: Date.now() - started };
      why = taken;
    }
    if (Date.now() >= end) return { ok: false, why, ms: Date.now() - started };
    await sleep(Math.min(every, Math.max(0, end - Date.now())));
  }
}
