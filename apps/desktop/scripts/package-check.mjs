/*
  D2's MSIX check, run on the Windows runner after scripts/package-check.ps1 -Action Prepare has
  packed both builds as MSIX (.github/workflows/desktop.yml runs it only when started by hand with
  package_checks ticked, never on a pull request). Windows only.

  Both builds are the release flavor (vite.config.ts): no test hooks, the local copy, nobody signed
  in (src/platform/start-inputs.ts). The check build is the WebDriver build (the release build with
  WebView2's DevTools port open, which members never install). It is installed as a package, started
  from it as the runner's account, and checked from inside its web view over the DevTools protocol
  (Playwright's connectOverCDP) and from outside:
  - the package installs, and the app starts from it with package identity;
  - the page is the release flavor on the app's origin, and its start opens the local copy on the
    origin-private file system: "/" goes to /public with the router's alert, as native-check.mjs
    holds for the unpackaged shell;
  - PGlite made its store there (uniiverse-copy: state.txt and its pool of files), and the page
    writes and reads a file of its own there;
  - where the shell's own files and WebView2's profile land (MSIX redirects new folders under
    AppData to the package's own folder), and that they stay there across a restart;
  - Credential Manager from inside the package: sign-in stores the session (seen from outside:
    present, persisted on this machine, its contents never shown), a restart keeps it, sign-out
    deletes it;
  - the updater is off (this build has no update configuration; a Store build would ship without one);
  - what uninstalling leaves behind, by count and location type only: files under %LOCALAPPDATA%
    (the package's own folder, the app's data folder), its execution alias, and Credential Manager
    entries, after a session was stored from inside the package.
  The member's pages (Team Hub) need the test flavor's hooks and demo copy, which no build here has:
  that check is skipped by design, as native-check.mjs skips it.
  The release build is then installed, started from its package and checked from outside only. A7's
  step (scripts/standard-user-check.ps1) installs and starts the same release package again as a new
  standard user.

  The runner may not let its own account start a package (with UAC off, or as the built-in
  Administrator, for instance). It is started as the Start menu starts it (the activation manager),
  or else by its execution alias, or else with Invoke-CommandInDesktopPackage (a process inside the
  package's context, with its identity), and the method is reported. A start that none of them makes
  is reported as inconclusive, with the three answers, and the checks that need the running app are
  skipped; so is a WebView2 that runs inside the package but whose DevTools port cannot be found. An
  inconclusive run exits 2, never 0 (scripts/package-check-verdict.mjs), and says why in the job's
  summary and in a warning on the run.

  It answers as the build's server (http://127.0.0.1:3000) with the native check's synthetic sign-in
  service: a made-up user and token, no account or data. It prints counts, states and anonymous labels.

  Usage: node scripts/package-check.mjs --out <the folder with packages.json>
*/
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { hostname, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { showsSignIn } from "./native-check-modes.mjs";
import { POOL, actionAnswer, anonymize, commandMessage, restartPool, settle, storeVerdict, summaryCell, verdict } from "./package-check-verdict.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const outIndex = process.argv.indexOf("--out");
const out = outIndex > 0 ? process.argv[outIndex + 1] : undefined;
if (process.platform !== "win32" || !out) throw new Error("Windows only: node scripts/package-check.mjs --out <folder>");
const prepared = JSON.parse(readFileSync(join(out, "packages.json"), "utf8").replace(/^\uFEFF/, ""));
const check = prepared.packages.find((p) => p.key === "check");
const release = prepared.packages.find((p) => p.key === "release");

const DATA_FOLDER = "app.uniiverse.desktop";
// The app's origin on Windows (tauri.conf.json: useHttpsScheme), as native-check.mjs holds; the
// page is looked for under any of Tauri's origins, so that a different one is reported, not missed.
const APP_ORIGIN = "https://tauri.localhost";
const ORIGINS = [APP_ORIGIN, "http://tauri.localhost", "tauri://localhost"];
const SESSION_TARGET = "desktop-session:app.uniiverse.desktop@127.0.0.1:3000.UNIIVERSE";
// Kept in step with native-check.mjs (the release start's outcome: showsSignIn, 8s) and src/testing/start-inputs.ts.
const HOOK_NAMES = ["__desktopDb", "__desktopRouter", "__desktopNavTimings", "__desktopBoot"];
// Phase 7's release start, which D2.11's restart still expects (openedCopy, below).
const RELEASE_ALERT = "Something went wrong while opening this page.";
const COPY = "uniiverse-copy";
const realData = join(process.env.LOCALAPPDATA, DATA_FOLDER);
// Kept in step with $Markers in package-check.ps1.
const MARKERS = { shell: "instance.lock", windowState: "window-state.json", webview: join("EBWebView", "Local State") };

// This machine's and this account's names never reach the output (CLAUDE.md: the repository is public).
const runnerAccount = (() => {
  try {
    return userInfo().username;
  } catch {
    return undefined;
  }
})();
const NAMES = { machines: [hostname(), process.env.COMPUTERNAME], accounts: [process.env.USERNAME, runnerAccount] };
const anonymous = (text) => anonymize(text, NAMES);

// ---- The checks and their outcomes (scripts/package-check-verdict.mjs) ---------------------------
const D2 = {
  install: "D2.1 the MSIX package installs (Add-AppxPackage; a certificate made and trusted on this runner only)",
  start: "D2.2 the app starts from its package, with package identity",
  page: "D2.3 the page is the release flavor on the app's origin in WebView2: a secure context, an origin-private file system API, none of the test hooks",
  opened: "D2.4 signed out, the release start inside the package shows the sign-in form: / goes to /login, never an alert, a stop screen or 'UNIIVERSE could not start' (8s: phase 8's N1)",
  store: "D2.5 PGlite made its store on the origin-private file system inside the package, and the page writes and reads a file there",
  places: "D2.6 the shell's own files and WebView2's profile are each in one known place",
  pages: "D2.7 the app's pages render inside the package (the member's Team Hub)",
  signIn: "D2.8 Credential Manager works from inside the package: sign-in stores the session, and server calls carry it",
  stored: "D2.9 the session is in the user's Credential Manager as seen from outside the package, persisted on this machine (its contents never shown)",
  updater: "D2.10 the updater is off in this build (a Store build ships without an update configuration)",
  restart: "D2.11 a restart keeps everything: the page's file, PGlite's store (the same pool files), the start's outcome, the session, and where the data is",
  signOut: "D2.12 sign-out inside the package deletes the session from Credential Manager and ends it on the server",
  release:
    "D2.13 the release build starts from its package (seen from outside): package identity, its window, WebView2, and its own data written (instance.lock, WebView2's profile, window-state.json on close)",
};
const TEAM_HUB = "the member's pages need the test flavor's hooks and demo copy, which neither packaged build has (native-check.mjs skips the same check)";
// The check build's checks, in order; D2.7 is always skipped by design.
const CHECK_BUILD = [D2.install, D2.start, D2.page, D2.opened, D2.store, D2.places, D2.pages, D2.signIn, D2.stored, D2.updater, D2.restart, D2.signOut];
const EXPECTED = 12; // D2.1 to D2.13, less D2.7

const results = [];
const facts = [];
const recorded = (name) => results.some((r) => r.name === name);
function record(name, pass, detail = "") {
  const text = anonymous(detail);
  results.push({ name, outcome: pass ? "pass" : "fail", detail: text });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${text ? `: ${text}` : ""}`);
}
/** The runner did not let this check decide; why, in words. */
function inconclusive(name, why) {
  const text = anonymous(why);
  results.push({ name, outcome: "inconclusive", detail: text });
  console.log(`INCONCLUSIVE  ${name}: ${text}`);
}
/** Not run: by design, or because a check it needs was inconclusive or failed (`after`). */
function skip(name, why, after) {
  const text = anonymous(why);
  results.push({ name, outcome: "skip", after, detail: text });
  console.log(`SKIP  ${name}: ${text}`);
}
/** Skips every check of `list` not yet decided, D2.7 by design and the others after `after`. */
function skipRest(list, why, after) {
  for (const name of list) {
    if (recorded(name)) continue;
    if (name === D2.pages) skip(name, TEAM_HUB, "design");
    else skip(name, why, after);
  }
}
function info(text) {
  facts.push(anonymous(text));
  console.log(`info  ${anonymous(text)}`);
}

/**
 * One action of package-check.ps1 in Windows PowerShell; its last line of JSON is the answer.
 * PSModulePath is removed from its environment: this process inherits pwsh's, whose PowerShell 7
 * module paths would make Windows PowerShell fail to autoload its own modules (about_PSModulePath).
 */
const windowsPowerShellEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== "PSMODULEPATH"));
function helper(action, args = {}) {
  const argv = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", join(here, "package-check.ps1"), "-Action", action];
  // An empty value is left out: Windows PowerShell's -File drops an empty argument and then finds
  // its parameter without a value.
  for (const [key, value] of Object.entries(args)) if (value !== undefined && value !== null && value !== "") argv.push(`-${key}`, String(value));
  const run = spawnSync("powershell.exe", argv, { encoding: "utf8", timeout: 180_000, windowsHide: true, env: windowsPowerShellEnv });
  const lines = (run.stdout ?? "").trim().split(/\r?\n/);
  const answer = actionAnswer(run.stdout, (line) => console.log(`  [${action}] ${line}`), NAMES);
  if (run.status !== 0 || !answer) {
    const why = [run.error?.message, ...lines.slice(-8), (run.stderr ?? "").trim().slice(-800)].filter(Boolean).join(" | ");
    throw new Error(`${action}: ${anonymous(why)}`);
  }
  return JSON.parse(answer);
}

// ---- The synthetic server (as in native-check.mjs) -----------------------------------------
/** A token of its own for each sign-in, in the shape the shell takes (src-tauri/src/session.rs, Token). */
const RUN = randomUUID();
const tokenOf = (n) => `synthetic-session-${RUN}-${n}`;
const USER = { username: "check-user", password: `check-password-${randomUUID()}` };
/** The synthetic member's id, a UUID as the server's are. */
const MEMBER = randomUUID();
/**
 * The action call's route. Page script may reach it through server_request (K6), as it may phase 9's
 * three sync routes, each copy-only (9aa).
 */
const ACTION_ROUTE = "/api/desktop/actions/run";
/** An action call the server answers with 200, as the page makes one ({ action, args }). */
const ECHO = { method: "POST", path: ACTION_ROUTE, body: { action: "echo", args: null } };
const issued = [];
const liveTokens = new Set();
const seen = [];
const mock = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const authorization = typeof req.headers.authorization === "string" ? req.headers.authorization : "";
  const token = authorization.startsWith("Bearer ") && issued.includes(authorization.slice("Bearer ".length)) ? authorization.slice("Bearer ".length) : null;
  const live = token !== null && liveTokens.has(token);
  seen.push({ method: req.method, path: req.url, bearer: token !== null });
  const send = (status, value) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(value));
  };
  let given = {};
  try {
    given = JSON.parse(body || "{}");
  } catch {}
  // The server's own shapes (server.md §3.9-3.12): a grant's times in milliseconds (K5).
  const grant = () => {
    const now = Date.now();
    return { session: { userId: MEMBER, username: USER.username }, facts: { changeLogRetentionDays: 30 }, serverTime: now, expiresAt: now + 24 * 60 * 60 * 1000 };
  };
  if (req.method === "POST" && req.url === "/api/desktop/session") {
    if (given.username !== USER.username || given.password !== USER.password) return send(401, { ok: false, error: "credentials", message: "Wrong username or password." });
    const fresh = tokenOf(issued.length + 1);
    issued.push(fresh);
    liveTokens.add(fresh);
    return send(200, { ok: true, token: fresh, ...grant() });
  }
  // The end is idempotent (K2).
  if (req.method === "POST" && req.url === "/api/desktop/session/end") {
    if (token !== null) liveTokens.delete(token);
    return send(200, { ok: true });
  }
  if (req.method === "GET" && req.url === "/api/desktop/session") return live ? send(200, { ok: true, ...grant() }) : send(401, { ok: false, error: "signed-out" });
  if (!live) return send(401, { ok: false, error: "signed-out" });
  if (req.method === "POST" && req.url === ACTION_ROUTE && given.action === "echo") return send(200, { ok: true });
  return send(404, { ok: false, error: "not-found" });
});
await new Promise((resolve, reject) => {
  mock.once("error", reject);
  mock.listen(3000, "127.0.0.1", resolve);
});

// ---- Where the app's data is -----------------------------------------------------------------
/**
 * Every folder named app.uniiverse.desktop: under the package's own folder (where MSIX puts new
 * folders an app makes under AppData; LocalCache\Local is the usual place, but the search does not
 * assume it) and the real one under %LOCALAPPDATA%. Kept in step with Get-DataFolders in
 * package-check.ps1.
 */
function dataFolders(family) {
  const inPackage = [];
  const walk = (dir, depth) => {
    if (depth > 4) return;
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const full = join(dir, entry.name);
      if (entry.name.toLowerCase() === DATA_FOLDER) inPackage.push(full);
      else walk(full, depth + 1);
    }
  };
  walk(join(process.env.LOCALAPPDATA, "Packages", family), 0);
  return { inPackage, real: existsSync(realData) ? [realData] : [] };
}
function place(family, relative) {
  const folders = dataFolders(family);
  const inPackage = folders.inPackage.some((d) => existsSync(join(d, relative)));
  const real = folders.real.some((d) => existsSync(join(d, relative)));
  return inPackage && real ? "both" : inPackage ? "package" : real ? "real" : "none";
}
const PLACE = {
  package: "the package's own folder (MSIX redirected it)",
  real: "the real AppData folder (not redirected)",
  both: "both the package's folder and the real one",
  none: "nowhere",
};
function fileCount(dirs) {
  let files = 0;
  let bytes = 0;
  for (const dir of dirs) {
    let entries = [];
    try {
      entries = readdirSync(dir, { recursive: true, withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      files += 1;
      try {
        bytes += statSync(join(entry.parentPath, entry.name)).size;
      } catch {}
    }
  }
  return { files, bytes };
}
const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;
/** What Remove found left after the uninstall, by location type and count. */
function describeLeftovers(removed, sessionStored) {
  const left = removed.leftovers;
  const folder = (facts) => (facts?.present ? `${facts.files} file(s)` : "none");
  const session = sessionStored === null ? "" : sessionStored ? ", after a session was stored from inside the package" : ", though no session could be stored from inside the package first";
  return [
    `the package ${removed.removed ? "is gone" : `is still installed${removed.error ? ` (${removed.error})` : ""}`}`,
    `its own folder under %LOCALAPPDATA%\\Packages: ${folder(left.packageFolder)}`,
    `the app's data folder under %LOCALAPPDATA%: ${folder(left.dataFolder)}`,
    `its execution alias: ${left.alias ? "left" : "gone"}`,
    `Credential Manager: ${left.credentials} entr${left.credentials === 1 ? "y" : "ies"} named desktop-session*${session}`,
  ].join("; ");
}
function removeAndReport(pkg, family, sessionStored) {
  const removed = helper("Remove", { Name: pkg.name, Family: family, AliasName: pkg.alias });
  info(`after Remove-AppxPackage of ${pkg.key === "check" ? "the check build" : "the release build"}: ${describeLeftovers(removed, sessionStored)}`);
}

// ---- The packaged app's web view, over the DevTools protocol ---------------------------------
const portFiles = (family) => {
  const folders = dataFolders(family);
  return [...folders.inPackage, ...folders.real].map((d) => join(d, "EBWebView", "DevToolsActivePort"));
};
async function until(probe, ms, every = 500) {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await probe().catch(() => null);
    if (value) return value;
    if (Date.now() > deadline) return null;
    await sleep(every);
  }
}
/** The page over CDP ({ browser, page }), or what the machine shows instead ({ view }) after 60 s. */
async function connect(family, processId) {
  const found = await until(
    async () => {
      const file = portFiles(family).find((f) => existsSync(f));
      const port = file ? Number(readFileSync(file, "utf8").split(/\r?\n/)[0]) : 0;
      if (!(port > 0)) return null;
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 15_000 });
      const page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => ORIGINS.some((o) => p.url().startsWith(o))), 15_000);
      if (page) return { browser, page };
      await browser.close().catch(() => {});
      return null;
    },
    60_000,
    1000,
  );
  return found ?? { view: helper("Inspect", { ProcessId: processId }) };
}
async function inPage(page, fn, arg) {
  try {
    return { ok: true, value: await page.evaluate(fn, arg) };
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error).split("\n")[0] };
  }
}
async function invoke(page, command, args = {}) {
  const outcome = await inPage(
    page,
    ([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a).then((value) => ({ ok: true, value }), (error) => ({ ok: false, error: String(error?.message ?? error) })),
    [command, args],
  );
  return outcome.ok ? outcome.value : outcome;
}
/**
 * The release start's outcome, as native-check.mjs reads it: the start screen's stop screen (its
 * reason and its title: src/platform/start-screen.tsx), a start failure, the router's alert, or a
 * page with its heading (the sign-in form's, signed out: 8s), and a session screen's kind.
 */
const startOutcome = (page) =>
  until(async () => {
    const now = await inPage(page, () => {
      const text = (document.body?.innerText ?? "").trim();
      const stop = document.querySelector('[data-testid="start-stop"]');
      return {
        path: location.pathname,
        failed: text.startsWith("UNIIVERSE could not start"),
        text: text.slice(0, 160),
        alert: document.querySelector('[role="alert"]')?.textContent.trim() ?? null,
        stop: stop?.getAttribute("data-reason") ?? null,
        title: stop?.querySelector("h1")?.textContent.trim() ?? null,
        heading: document.querySelector("h1")?.textContent.trim() || null,
        session: document.querySelector('[data-testid="start-session"]')?.getAttribute("data-kind") ?? null,
      };
    });
    return now.ok && (now.value.failed || now.value.stop !== null || now.value.alert !== null || now.value.heading !== null) ? now.value : null;
  }, 90_000);
/**
 * Phase 7's release start, which opened the copy at launch, with nobody signed in: D2.11's restart
 * still expects it. Since 8s the release build opens a copy only on a signed-in start on a drive
 * native confirms (8ab's copy mode), and on the runner the package's folders are on drive C, which
 * the gate does not confirm. So D2.5 and D2.11 fail on a package_checks dispatch until phase 16,
 * with the gate in a packaged build, re-points them at such a start inside the package (PLAN.md §8).
 */
const openedCopy = (o) => Boolean(o) && !o.failed && o.stop === null && o.path === "/public" && o.alert === RELEASE_ALERT;
const describeOutcome = (o) =>
  o
    ? `at ${o.path}: ${o.stop !== null ? `the start screen's ${o.stop} stop screen, "${o.title}"` : o.failed ? o.text : o.alert !== null ? `alert "${o.alert}"` : o.session !== null ? `the ${o.session} screen, "${o.heading}"` : `heading "${o.heading}"`}`
    : "neither a start failure, a stop screen, an alert nor a page within 90 s";
/** PGlite's store on the origin-private file system: the copy's folder, its state.txt, its pool's file names. */
async function readCopy(page) {
  const state = await inPage(
    page,
    async (name) => {
      const root = await navigator.storage.getDirectory();
      let copy;
      try {
        copy = await root.getDirectoryHandle(name);
      } catch {
        return { copy: false, state: false, names: [] };
      }
      let stateFile = false;
      try {
        await copy.getFileHandle("state.txt");
        stateFile = true;
      } catch {}
      const names = [];
      try {
        const data = await copy.getDirectoryHandle("data");
        for await (const entry of data.keys()) names.push(entry);
      } catch {}
      return { copy: true, state: stateFile, names };
    },
    COPY,
  );
  return state.ok ? state.value : { copy: false, state: false, names: [], error: state.error };
}
/**
 * The copy once its file count has stopped changing (two reads 2 s apart agree), 60 s at most; with
 * the counts read and whether they settled (package-check-verdict.mjs: settle, and PGlite's pool).
 */
const settledCopy = (page) => settle(() => readCopy(page), { sleep });
const writeNonce = async (value) => {
  const root = await navigator.storage.getDirectory();
  const handle = await root.getFileHandle("package-check.txt", { create: true });
  const writable = await handle.createWritable();
  await writable.write(value);
  await writable.close();
  return (await (await handle.getFile()).text()) === value;
};
const readNonce = async (value) => {
  const root = await navigator.storage.getDirectory();
  try {
    return (await (await (await root.getFileHandle("package-check.txt")).getFile()).text()) === value;
  } catch {
    return false;
  }
};

// ---- The checks -------------------------------------------------------------------------------
const account = prepared.facts.builtInAdministrator
  ? `the runner's account is the built-in Administrator (FilterAdministratorToken ${prepared.facts.filterAdministratorToken ?? "unset"})`
  : "the runner's account is not the built-in Administrator";
info(
  `${prepared.facts.windows}; UAC (EnableLUA) ${prepared.facts.enableLUA}; developer mode ${prepared.facts.developerMode ?? "unset"}; ${account}; session ${prepared.facts.session}, explorer ${prepared.facts.explorer} process(es); Windows SDK ${prepared.sdk}; packages version ${prepared.version}, ${check.megabytes} MB and ${release.megabytes} MB`,
);
if (prepared.leftovers?.realDataRemoved === false) info("the unpackaged data folder left by the native check could not be removed before the packaged runs");
let connection = null;

/** Phase A: the check build, from inside and outside. */
async function checkBuild() {
  const installed = helper("Install", { Msix: check.msix, Name: check.name, AliasName: check.alias });
  record(
    D2.install,
    installed.installed && installed.status === "Ok",
    installed.installed
      ? `${installed.signatureKind} signature; status ${installed.status}; execution alias ${installed.aliasExists ? "registered" : "missing"}`
      : `Add-AppxPackage refused it: ${installed.error}`,
  );
  if (!installed.installed) return skipRest(CHECK_BUILD, "the package did not install (D2.1)", "failure");
  const family = installed.family;
  let launched = helper("Launch", { Family: family, AliasName: check.alias, Name: check.name });
  if (!launched.started) {
    inconclusive(
      D2.start,
      `the runner did not start the package for its own account: the activation manager answered ${launched.activation}, its execution alias ${launched.alias}, Invoke-CommandInDesktopPackage ${launched.desktopPackage} (${account}; UAC (EnableLUA) ${prepared.facts.enableLUA}). A7's step starts the release package as a new standard user`,
    );
    skipRest(CHECK_BUILD, "the package could not be started on this runner (D2.2)", "inconclusive");
    return removeAndReport(check, family, null);
  }
  record(
    D2.start,
    launched.packaged && launched.fromPackage,
    `started by ${launched.method}; identity ${launched.packaged ? "the package's" : launched.identity || "none"}; executable ${launched.fromPackage ? "in WindowsApps" : "elsewhere"}; ${launched.elevation}`,
  );
  if (!(launched.packaged && launched.fromPackage)) {
    skipRest(CHECK_BUILD, "the app did not run from its package (D2.2)", "failure");
    helper("Close", { ProcessId: launched.pid });
    return removeAndReport(check, family, null);
  }
  const reached = await connect(family, launched.pid);
  if (!reached.page) {
    const v = reached.view;
    const seenThen = `the app ${v.running ? "is running" : "has exited"}, window ${v.window}, WebView2 processes ${v.webviews}; WebView2's profile in ${PLACE[place(family, MARKERS.webview)]}`;
    // A WebView2 that runs is the app working; its port not being found is this check's reach.
    const reach = v.running && v.webviews > 0;
    if (reach) inconclusive(D2.page, `WebView2 runs inside the package, but its DevTools port was not found in the package's folder or the real one within 60 s, so the page cannot be reached: ${seenThen}`);
    else record(D2.page, false, `no WebView2 is running inside the package after 60 s: ${seenThen}`);
    skipRest(CHECK_BUILD, "no connection to the page (D2.3)", reach ? "inconclusive" : "failure");
    helper("Close", { ProcessId: launched.pid });
    return removeAndReport(check, family, null);
  }
  connection = reached;
  let page = connection.page;
  const view = helper("Inspect", { ProcessId: launched.pid });
  info(
    `WebView2: ${view.webviews} browser process(es) ${view.webviewIdentity && !view.webviewIdentity.startsWith("?") ? "with the package's identity" : `without package identity (${view.webviewIdentity || "none"})`}; the user data folder on its command line: ${view.userDataDir || "not there"}`,
  );
  const shape = await inPage(
    page,
    (names) => ({ origin: location.origin, secure: window.isSecureContext, opfs: typeof navigator.storage?.getDirectory === "function", hooks: names.filter((n) => n in window) }),
    HOOK_NAMES,
  );
  record(
    D2.page,
    shape.ok && shape.value.origin === APP_ORIGIN && shape.value.secure && shape.value.opfs && shape.value.hooks.length === 0,
    shape.ok ? `${shape.value.origin}; secure ${shape.value.secure}; OPFS ${shape.value.opfs}; test hooks ${shape.value.hooks.length ? shape.value.hooks.join(", ") : "none"}` : shape.error,
  );
  const first = await startOutcome(page);
  record(D2.opened, showsSignIn(first), describeOutcome(first));
  const copyBefore = await settledCopy(page);
  const nonce = randomUUID();
  const wrote = await inPage(page, writeNonce, nonce);
  const store = storeVerdict(copyBefore, wrote);
  if (store.outcome === "inconclusive") inconclusive(D2.store, store.detail);
  else record(D2.store, store.outcome === "pass", store.detail);
  const shellPlace = place(family, MARKERS.shell);
  const webviewPlace = place(family, MARKERS.webview);
  const folders = dataFolders(family);
  const counted = fileCount([...folders.inPackage, ...folders.real]);
  record(
    D2.places,
    ["package", "real"].includes(shellPlace) && ["package", "real"].includes(webviewPlace),
    `the shell's instance.lock in ${PLACE[shellPlace]}; WebView2's profile in ${PLACE[webviewPlace]}; ${counted.files} files (${mb(counted.bytes)}) in all`,
  );
  await page.screenshot({ path: join(out, "msix-check.png") }).catch(() => {});
  skip(D2.pages, TEAM_HUB, "design");

  const signIn = await invoke(page, "sign_in", { attempt: randomUUID(), ...USER });
  const status = await invoke(page, "session_status");
  const echo = await invoke(page, "server_request", ECHO);
  record(
    D2.signIn,
    signIn.ok && signIn.value?.status === 200 && status.ok && status.value.state === "live" && echo.ok && echo.value?.status === 200 && seen.some((c) => c.path === ACTION_ROUTE && c.bearer),
    `sign-in ${signIn.ok ? signIn.value?.status : signIn.error}; state ${status.value?.state}; server call ${echo.ok ? echo.value?.status : echo.error}`,
  );
  const stored = helper("Credential", { Target: SESSION_TARGET });
  record(
    D2.stored,
    stored.found && stored.persist === 2 && stored.blobBytes > 0,
    stored.found ? `persist ${stored.persist} (2: this machine); ${stored.blobBytes} bytes` : `not found (error ${stored.error}); ${stored.similar} credential(s) named desktop-session*`,
  );
  const update = await invoke(page, "update_check");
  record(
    D2.updater,
    status.ok && status.value.updates === false && !update.ok && /no safe update configuration/.test(update.error),
    `updates ${status.value?.updates}; update_check ${update.ok ? "answered" : `refused: ${update.error}`}`,
  );

  // A restart: everything written must still be there, in the same place. The app is closed by its
  // window first (the shell saves window-state.json then); the DevTools connection is dropped after.
  const closed = helper("Close", { ProcessId: launched.pid });
  await connection.browser.close().catch(() => {});
  connection = null;
  info(
    `the app closed ${closed.graceful ? "on its window's close" : "only when stopped (it did not close on its window's close within 20 s)"}; window-state.json in ${PLACE[place(family, MARKERS.windowState)]}`,
  );
  for (const file of portFiles(family)) rmSync(file, { force: true });
  launched = helper("Launch", { Family: family, AliasName: check.alias, Name: check.name });
  const again = launched.started ? await connect(family, launched.pid) : null;
  if (!again?.page) {
    const why = launched.started
      ? `no DevTools connection after the restart (the app ${again.view.running ? "is running" : "has exited"}, WebView2 processes ${again.view.webviews})`
      : `the package did not start again: the activation manager answered ${launched.activation}, its execution alias ${launched.alias}, Invoke-CommandInDesktopPackage ${launched.desktopPackage}`;
    record(D2.restart, false, why);
    skipRest(CHECK_BUILD, "the app could not be reached after its restart (D2.11)", "failure");
    if (launched.started) helper("Close", { ProcessId: launched.pid });
    return removeAndReport(check, family, null);
  }
  connection = again;
  page = connection.page;
  const second = await startOutcome(page);
  const keptFile = await inPage(page, readNonce, nonce);
  const copyAfter = await settledCopy(page);
  const pool = restartPool(copyBefore, copyAfter);
  const statusAgain = await invoke(page, "session_status");
  const echoAgain = await invoke(page, "server_request", ECHO);
  const shellAfter = place(family, MARKERS.shell);
  const webviewAfter = place(family, MARKERS.webview);
  // Everything but the store's pool, which can also be inconclusive (still changing at its deadline).
  const kept =
    openedCopy(second) &&
    keptFile.ok &&
    keptFile.value === true &&
    copyAfter.state &&
    statusAgain.ok &&
    statusAgain.value.state === "live" &&
    echoAgain.ok &&
    echoAgain.value?.status === 200 &&
    shellAfter === shellPlace &&
    webviewAfter === webviewPlace;
  const restarted = `start ${describeOutcome(second)}; own file ${keptFile.ok ? keptFile.value : keptFile.error}; ${pool.detail}; state ${statusAgain.value?.state}; server call ${echoAgain.ok ? echoAgain.value?.status : echoAgain.error}; instance.lock in ${PLACE[shellAfter]}, WebView2's profile in ${PLACE[webviewAfter]}`;
  if (kept && pool.outcome === "inconclusive") inconclusive(D2.restart, restarted);
  else record(D2.restart, kept && pool.outcome === "pass", restarted);
  const signOut = await invoke(page, "sign_out");
  const gone = helper("Credential", { Target: SESSION_TARGET });
  // Sign-out answers first, then ends the session at the server (K2): 10 s at most.
  const toldServer = () => seen.some((c) => c.path === "/api/desktop/session/end" && c.bearer);
  for (let waited = 0; waited < 10_000 && !toldServer(); waited += 250) await sleep(250);
  record(
    D2.signOut,
    signOut.ok && !gone.found && toldServer(),
    `sign-out ${signOut.ok ? "answered" : signOut.error}; credential ${gone.found ? "still there" : "gone"}; the server told: ${toldServer()}`,
  );
  // What an uninstall leaves: a session stored from inside the package, then Remove-AppxPackage.
  const signInAgain = await invoke(page, "sign_in", { attempt: randomUUID(), ...USER });
  helper("Close", { ProcessId: launched.pid });
  await connection.browser.close().catch(() => {});
  connection = null;
  removeAndReport(check, family, signInAgain.ok && signInAgain.value?.status === 200);
}

/** Phase B: the release build (no DevTools port), from outside only. */
async function releaseBuild() {
  const installed = helper("Install", { Msix: release.msix, Name: release.name, AliasName: release.alias });
  if (!installed.installed) return record(D2.release, false, `Add-AppxPackage refused the release package: ${installed.error}`);
  const family = installed.family;
  const launched = helper("Launch", { Family: family, AliasName: release.alias, Name: release.name });
  if (!launched.started) {
    inconclusive(
      D2.release,
      `the runner did not start the release package for its own account: the activation manager answered ${launched.activation}, its execution alias ${launched.alias}, Invoke-CommandInDesktopPackage ${launched.desktopPackage}`,
    );
    return removeAndReport(release, family, null);
  }
  let state = null;
  const deadline = Date.now() + 120_000;
  for (;;) {
    const v = helper("Inspect", { ProcessId: launched.pid });
    state = { ...v, lock: place(family, MARKERS.shell), profile: place(family, MARKERS.webview) };
    const ready = state.window && /UNIIVERSE/.test(state.title) && state.webviews > 0 && state.lock !== "none" && state.profile !== "none";
    if (!state.running || ready || Date.now() > deadline) break;
    await sleep(3000);
  }
  // Time for the start to open the local copy before its files are counted (a hint, below).
  if (state.running) await sleep(15_000);
  const releaseFolders = dataFolders(family);
  const releaseCount = fileCount([...releaseFolders.inPackage, ...releaseFolders.real]);
  const closed = helper("Close", { ProcessId: launched.pid });
  const saved = place(family, MARKERS.windowState);
  record(
    D2.release,
    installed.status === "Ok" &&
      launched.packaged &&
      launched.fromPackage &&
      state.running &&
      state.window &&
      /UNIIVERSE/.test(state.title) &&
      state.webviews > 0 &&
      state.lock !== "none" &&
      state.profile !== "none" &&
      saved !== "none",
    `started by ${launched.method}; identity ${launched.packaged ? "the package's" : "none"}; ${launched.elevation}; ${state.running ? "running" : "exited"}; window ${state.window} ("${state.title}"); WebView2 processes ${state.webviews}; instance.lock in ${PLACE[state.lock]}; WebView2's profile in ${PLACE[state.profile]}; window-state.json in ${PLACE[saved]} after ${closed.graceful ? "its window's close" : "a stop"}; ${releaseCount.files} files (${releaseCount.files >= POOL.maintained ? `at least PGlite's maintained pool of ${POOL.maintained}` : `fewer than PGlite's maintained pool of ${POOL.maintained}`}, a hint only)`,
  );
  removeAndReport(release, family, null);
}

const stops = [];
try {
  await checkBuild();
} catch (error) {
  stops.push(`the check build: ${anonymous(error instanceof Error ? error.message : String(error))}`);
  console.error(`check stopped: ${stops.at(-1)}`);
  skipRest(CHECK_BUILD, "the check stopped before it (see Stopped)", "failure");
  if (connection) await connection.browser.close().catch(() => {});
  connection = null;
  try {
    helper("Remove", { Name: check.name, Family: "", AliasName: check.alias });
  } catch {}
}
try {
  helper("ClearData");
  await releaseBuild();
} catch (error) {
  stops.push(`the release build: ${anonymous(error instanceof Error ? error.message : String(error))}`);
  console.error(`check stopped: ${stops.at(-1)}`);
}
mock.close();
const outcome = verdict(results, EXPECTED, stops.length > 0);
const tally = `${outcome.passed} passed, ${outcome.failed} failed, ${outcome.inconclusive} inconclusive, ${outcome.skipped} skipped, of ${EXPECTED} checks (D2.7 skipped by design)${stops.length ? "; the check stopped early" : ""}`;
const why = results.filter((r) => r.outcome === (outcome.code === 2 ? "inconclusive" : "fail")).map((r) => `${r.name.split(" ")[0]}: ${r.detail}`);
console.log(`D2 ${outcome.word}: ${tally}`);
// The reason on the run's page as well: an inconclusive step exits 2, never 0.
if (outcome.code === 2) console.log(`::warning title=D2 inconclusive::${commandMessage(why.join(" / "))}`);
const file = process.env.GITHUB_STEP_SUMMARY;
if (file) {
  const cell = (text) => summaryCell(anonymous(text));
  const verdictLine = { passed: "**Verdict: passed.**", failed: "**Verdict: FAILED.**", inconclusive: "**Verdict: inconclusive** (the runner did not let these checks decide; not a pass)." }[outcome.word];
  const lines = [
    "### D2: MSIX on the Windows runner (Tested on Windows (runner))",
    "",
    `${verdictLine} ${tally}`,
    "",
    ...facts.map((fact) => `- ${cell(fact)}`),
    ...stops.map((stop) => `- **Stopped:** ${cell(stop)}`),
    "",
    "| Check | Result | Detail |",
    "|---|---|---|",
    ...results.map((r) => `| ${cell(r.name)} | ${{ pass: "pass", fail: "**FAIL**", inconclusive: "**inconclusive**", skip: "skipped" }[r.outcome]} | ${cell(r.detail)} |`),
    "",
  ];
  appendFileSync(file, `${lines.join("\n")}\n`);
}
process.exit(outcome.code);
