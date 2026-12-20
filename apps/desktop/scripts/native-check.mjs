/*
  Checks a desktop shell from inside its own web view, through WebDriver (tauri-driver), and its
  window from outside: through the X server on Linux, through Win32 on Windows. It has two modes, one
  per shell scripts/build-shells.mjs builds: --build release (the default) checks the release shell,
  the one people install; --build test checks the test shell (src-tauri/tauri.test.conf.json over
  tauri.conf.json: an identifier of its own and the test flavor's dist-test/, with its hooks and demo
  copy). It checks that:

  - the window starts hidden and is shown when its first page has loaded, before the shell's 5 s
    fallback could show it: seen hidden from when it is first found, and shown less than 4.5 s after
    (scripts/native-check-window.mjs); its native title stays the product's name whatever the page's
    title (docs/2.0/decisions/0016-window-and-shell.md);
  - the shell runs as its own build: its identifier names its data folder and its instance lock, and
    on Windows its window's class (the test shell's ends in .test, so it never meets the release
    shell's lock, window or web view storage; its session token is kept apart under the same
    identifier, src-tauri/src/secure.rs, which cargo test holds rather than this check);
  - the page runs from the app's own origin, under the policy the shell works out for the folder it
    embeds (build/policy.mjs: tauri.conf.json's, with the hashes of the folder's scripts; in release
    mode within the release budget), its connect-src the IPC sources and nothing else but 'self': no
    request to another host or straight to the server, no eval, no inline or remote script, no frames;
  - the commands travel by Tauri's custom protocol, which the page's policy must let through on each
    platform, not by the postMessage fallback Tauri switches to for good when that request fails;
  - the page cannot leave the app's origin: an https address it goes to, or opens in a new window,
    opens in the system browser instead and no window opens; every other scheme and address is
    refused; the system browser opens five addresses in ten seconds at most, and the same address
    once a second (src-tauri/src/links.rs); nor can it go to the website's server routes on its own
    origin, /api and below, which Tauri would answer with index.html (phase 8's N8, its script half);
  - a second launch with the same data folder exits with 0 and leaves the first instance running,
    and one made while the first instance exits carries on in its place (src-tauri/src/instance.rs);
  - the window opens where its saved state puts it, at least at its minimum size, centred when that
    state is damaged or off every screen; a new size and position is saved within a second, and the
    next launch opens there; closing the window saves it at once (src-tauri/src/window_state.rs);
  - the commands capabilities/main.json grants answer, and every other native command is refused;
  - the connection state (connection_state, 9ab; client.md 3.8) answers as a process signed out
    gives it: locked as never, the shown window in sight, its page load counted and the PC's boot
    time before now; the long-poll answers at once for an older version; a stamp the relay never
    gave is refused as notRelayed;
  - the native check's clock offset (9ab; kickoff answer 5.3; scripts/native-check-clock.mjs) moves
    the shell's clocks while the app runs: a step of 10 minutes written to the file the main
    session's launch names in CLOCK_VARIABLE is acknowledged, and the connection state then finds
    no page load recent, its page loads, version and lock as they were. The files are removed after
    it, so no later launch reads the step;
  - server calls go through the native side only, to the routes page script may use: the action
    call (POST /api/desktop/actions/run, K6) and phase 9's three sync routes, each copy-only
    (9aa). With the action call: signed out nothing is sent; other methods, paths, the session's
    own routes, a query and a trailing slash are refused, sending nothing (phase 8's N9);
    redirects are not followed; a 401 signed-out ends the session and says so (ended); a 426 (the
    server's version gate, K17) reaches the page with its body while the session stays;
  - a sign-in sent twice with one attempt id makes one request (phase 8's N3, K11); a request held
    with the first session's token whose 401 comes after a second sign-in leaves the second
    session live (phase 8's N4); sign-out answers first and ends the session at the server after
    (K2); with its credential deleted behind the app's back while a member's picture is kept, the
    next start leaves the private pictures' folder empty (phase 8's N13, release mode; in a Memory
    process the picture never reached that folder);
  - the shell starts as the runner is, in Memory (phase 8's N15, its shell's half; 8ab, K18): native's
    status names the copy memory and the drive's reading (on Windows off, on C; on Linux, with no
    reader, unknown and no drive), nothing blocks the start (InPrivate read true, the crash reports'
    folder inside the web folder, no WebView2 policy: each would block a Memory start), and once the
    start has used the origin's private file system, the web folder holds no File System folder,
    where WebView2 would keep it on the disk;
  - the session token never reaches the web view: not in a command's answer, not in its storage;
  - every request the server receives carries the shell's User-Agent, UNIIVERSE-Desktop/<the version
    in package.json>: the sign-in, the server calls, the pictures and the sign-out;
  - images go through the image scheme (src-tauri/src/images, ADR 0014), drawn by img elements the
    check makes in the page with the base convertFileSrc('', 'imagecache') gives: the team's
    branding with no Authorization, a member's picture with the session's bearer and kept where the
    process's copy mode puts it (8ab, by native's status): in a Memory process, as the runner is, in
    the shell's memory alone, with no session's folder in the private folder; in a Disk process in
    that session's private folder alone; either way no other file the scan could read in the app's,
    the web view's or the run's folders holding its bytes (a running web view keeps some files open
    without read sharing: the detail names each by its size and its path under its folder); both
    again after a reload (a new document, which keeps no image of the old one) while the server
    answers 500, with nothing asked of it, the branding from the disk and the member's picture from
    where its copy mode keeps it; addresses the allowlist refuses fire 'error' and send
    nothing, each named with the layer that refused it (the page's policy, or past it); the page can
    neither fetch() nor go to an image address; sign-out empties the private folder and soon leaves
    no file the scan can read holding the picture, which then fails without a request in a new
    document (the check's own reload: phase 7's sign-out reloads nothing, and the document it leaves
    may still draw the picture from memory, which the check reports; phase 8 adds the reload at
    sign-out and sign-in, PLAN.md §8); and once the app and its web view have exited, a scan that
    reads every file and lists every folder finds none holding it (M1-VER-2: the checks after it run
    in a new launch); a Data Dragon image the check seeded in the cache loads from it with no network
    request, and one not in the cache fails within 10 s when the network refuses it (ADR 0022: the
    cache serves what it holds without asking the network);
  - the page's own download (a Blob, a detached <a download>, a click without a gesture, as the
    erasure records' export does it) saves the same bytes in the download folder, and the page stays
    on the app's origin (the window shell's blob rule); text the page writes to the clipboard on a
    click reaches the system clipboard, read back by a paste into the page and from outside (xclip on
    Linux where installed, Get-Clipboard on Windows);
  - release mode: the release build has none of the test flavor's hooks, at launch or at an address
    that asks for them, its address parameters (?as=, ?store=, ?riot=) change nothing, and it holds
    no demo image and asks for none; signed out, its start opens no copy (phase 8's N1, 8s): "/"
    goes to /login and its sign-in form, the page's private file system is refused, no database
    worker loads, and the origin's private file system, read outside the app, holds nothing; and
    typed into its own sign-in form through WebDriver (phase 8's N2, 8t), a wrong password shows the
    server's text and stores nothing, and the right one makes one sign-in request, sent by the native
    client, then loads the page it was asked for, with no token in a command's answer or anywhere
    the page can read;
  - test mode: the test build has the test flavor's four hooks, starts on its disk store in a copy of
    its own where the web view has OPFS (made from the demo image, as its seal says), or, where it has
    none, shows the start screen's unsupported stop screen, and renders the member's Team Hub on the
    in-memory store.

  Each check declares the mode it runs in (scripts/native-check-modes.mjs, CHECKS): the window's own
  checks (its first appearance and title, the links it opens, one instance, the throttle, its size and
  position) and the image, download and clipboard checks, all driven by script, in release mode (K14),
  as attach mode's probe (F0), the app's start in the mode of its shell, and the shell's policy, IPC,
  commands, server calls, User-Agent and Memory start (N15) in both. A check recorded in a mode that
  does not declare it fails, and so does one of the mode that no branch decided. Pointed at the other shell (--app), each
  mode fails: the shell's identity, its policy and the app's own checks tell the two apart.

  It answers as the build's server (UNIIVERSE_SERVER_ORIGIN, by default http://127.0.0.1:3000) with
  a synthetic sign-in service of its own, in the server's own shapes (server.md §3.9-3.12): a
  made-up user and member id, a token made for each sign-in, no real account or data; and synthetic
  pictures (PNGs of a few pixels it makes, each of its own size): the branding, public, and a
  member's picture, only with a live session's bearer. It keeps each request's method, path,
  Authorization header and User-Agent; the output never prints a token. Before the first launch it
  seeds one Data Dragon entry in the app's image cache (v1/public), its key and header made by the
  formulas the shell documents (scripts/native-check-files.mjs).
  As it ends, whatever ended it, it signs the session's app out (best effort), since the platform's
  credential store outlives the run: a run stopped while signed in leaves the build no session.

  Needs the mode's shell (node scripts/build-shells.mjs builds both in cargo's target directory,
  src-tauri/target unless CARGO_TARGET_DIR or build.target-dir moves it: the test shell first, kept
  as release/uniiverse-test, then the release shell, release/uniiverse), tauri-driver (cargo
  install tauri-driver --locked) and the platform's WebDriver:
  - Linux: WebKitWebDriver (webkit2gtk-driver), under a display large enough for the 1440x900
    window (xvfb-run's own screen is 1280x1024) and in a session keyring, as a desktop login gives
    one (without it, each thread's first use of the kernel keyring fails):
      xvfb-run -a -s "-screen 0 1920x1080x24" dbus-run-session -- keyctl session - node scripts/native-check.mjs --build release
  - Windows: the WebDriver builds (node scripts/build-shells.mjs --webdriver: both shells with
    WebView2's DevTools port open, which msedgedriver cannot open in a release build itself), and msedgedriver
    of the same version as the WebView2 runtime the app runs on, all four parts (with another version
    the session can hang as it starts; the launch check fails if the session reports the two apart),
    which tauri-driver is given; Credential Manager is the real one, and
    WebView2's origin-private file system holds the app's local copy:
      node scripts/native-check.mjs --build test --native-driver C:\path\to\msedgedriver.exe

  On Linux the window checks find the app's window by its process (_NET_WM_PID) and read it with
  xwininfo and xprop (x11-utils); without them those checks are skipped, never passed. GTK makes the
  window's X window only when it shows it, so its hidden start cannot be seen there: that check is
  skipped on Linux (with when the window appeared) and runs on Windows. Each run has one temporary
  root, under which each launch gets a fresh data folder (a temporary XDG_DATA_HOME: the app keeps its
  web view's profile in dirs::data_local_dir()/<identifier>), the app and tauri-driver the run's own
  XDG_CACHE_HOME and XDG_CONFIG_HOME, and a stand-in xdg-open first on PATH logs what the shell asks
  the system browser to open, and opens nothing. The run's configuration folder holds a
  user-dirs.dirs that names a download folder under the run's root: wry saves a download in
  dirs::download_dir(), and without that file in the app's current directory. On both platforms
  every launch, and tauri-driver, get HTTPS_PROXY at a proxy of the check's own on loopback, which
  refuses every request at once, so no https request of the app's own leaves the machine; it keeps
  where each was going (a CONNECT's host and port, nothing else), so the image checks can tell
  whether the app asked the network at all. The check's server is plain http on loopback, which the
  setting does not touch. The app holds no test hook for any of this: tauri-driver and
  WebKitWebDriver pass their environment on to it. The checks' addresses are the app's own, on
  loopback, or under example.invalid, which never resolves, with two exceptions: https://example.com
  and the image scheme's other authority (imagecache.elsewhere), named only in requests the page's
  policy, the capability or the shell must refuse before anything is sent; and Data Dragon's host,
  in the image checks' entries and, in test mode, the Team Hub's champion images, whose CONNECTs
  the proxy records and refuses. The output gives counts, never what was opened.

  On Windows the window checks read, move and close the app's window through Win32, found by its
  process and its window's class (the build's identifier), with a small tool the check compiles as it
  starts (scripts/native-check-win32.cs, by the .NET Framework's own csc.exe). The app's data folder
  there is the member's own, %LOCALAPPDATA%\<identifier>: dirs::data_local_dir() is the known folder,
  which no environment variable moves. So every launch shares its instance lock and window-state.json:
  the check runs one app at a time, and ends each one with the processes it started and waits for
  them to exit. It names each process by its id and its creation time, since Windows reuses ids and
  never updates a recorded parent's id, and the tool ends only those still running as themselves
  that run the build under test or WebView2. The member's window-state.json is set aside on disk,
  beside itself, and put back as the check ends or is interrupted (Ctrl+C, Ctrl+Break, a closed
  console); after a run that was killed, the next one puts it back first. Each launch it makes itself gets a web
  view profile of its own (WEBVIEW2_USER_DATA_FOLDER, which WebView2 takes over the app's own folder).
  The app's cache folder is the member's too (dirs::cache_dir() is the same known folder), so the
  image checks there use addresses of the run's own (a picture version and Data Dragon file names
  made for the run), and the check removes the entries it seeded or made as it ends; sign-out
  empties the private folder. The download lands in the member's Downloads folder (WebView2's own
  choice; %USERPROFILE%\Downloads, or the known folder where it is moved), under a name made for the
  run, and is deleted once read. The clipboard is the member's own: the check's text replaces
  whatever it held.
  The checks of what the shell hands the system browser are skipped on Windows: the opener there is
  ShellExecuteW, which would start the runner's real browser, and no stand-in for the default browser
  can be put in its place without changing the computer's protected https association;
  src-tauri/src/links.rs's decision table runs under cargo test on Windows instead. For the same
  reason the checks of refused navigations show on Windows that the page stayed and nothing was
  sent, not that the shell refused the address rather than hand it on, and say so. The image checks'
  scans for the member's picture there read the app's own folder (%LOCALAPPDATA%\<identifier>,
  EBWebView included), the run's, and the profile the session's web view runs on, found by its
  browser process's command line (scripts/native-check-win32.mjs, webViewDataFolders): in an
  attached session the app's own EBWebView. The running WebView2 keeps some of those files open
  without read sharing, so imageSignOut's last scan comes after the app's window has been closed
  and its processes, WebView2's among them, have exited.

  Attach mode's probe (F0: PLAN-phase8 K8 and 8a, local-protection.md §3.13) runs on Windows, last in
  release mode, once every session has ended. msedgedriver's launch mode, like the check's own
  launches, gives the app's web view a profile elsewhere, and after a restart its session points at
  a process that has gone; so the checks of phase 8 that sign in or cross a restart attach instead,
  and F0 shows that this works on the machine (scripts/native-check-attach.mjs). The check starts
  the WebDriver build itself, with no WEBVIEW2_* variable; finds its DevTools port in the
  DevToolsActivePort file under the folder in use (the one web-folder.json names, or on phase 7's
  build, which writes none, the top-level EBWebView under the app's data folder), once the port
  answers as the browser the file names, and checks that the app's web view runs on that folder;
  forces the fallback once, the DevTools protocol over Node's own WebSocket (/json/list, then
  Runtime.evaluate), which drives the page where msedgedriver will not attach; attaches a session
  through tauri-driver ({"browserName": "webview2", "ms:edgeOptions": {"debuggerAddress":
  "127.0.0.1:<port>"}}, which tauri-driver passes through), which must answer one WebDriver command
  on the app's origin; then closes the app (WM_CLOSE) and, for a new launch, finds a new browser's
  port and attaches again. F0 opens only a web view profile it makes, since it opens it with a
  DevTools port: as it starts the app's data folder must hold none (no web-folder.json, webview or
  EBWebView), and what it made there is removed as it ends. Its detail gives kinds, counts and
  booleans: no path, no browser id.

  A check this platform cannot run is skipped with its reason printed, and counted apart from the
  passes. A skip never fails the run; a check the platform can run is never skipped. The closing
  tally names every check under its outcome. With GITHUB_STEP_SUMMARY set (GitHub Actions), the
  results are also written to the job's summary.

  Every wait on an outside process or on the WebDriver has a deadline, at which the step waiting
  fails, saying what it waited for: each WebDriver call (its answer's body included), each call of
  the Win32 tool (which is then ended with every process it started; scripts/native-check-win32.mjs,
  runWin32Tool), each launch the check makes, each poll (until), and each command it runs. A process
  the check starts and leaves running is never handed the check's output pipes, so no wait depends on
  its end (Desktop run 48483374917 hung for 50 minutes on the app that the Win32 tool's watch had
  started with them).

  When tauri-driver cannot start the app on Windows, the check says why it could not, as far as the
  machine shows it: the app's, WebView2's and the drivers' processes with their command lines while
  the session was starting (the browser process's arguments show whether the DevTools port was
  asked for), any DevToolsActivePort file, the Edge and WebView2 policies, and (with --driver-log)
  msedgedriver's own log of the launch.

  Every session on Windows is attached (PLAN-phase8 8c, K8): the check starts the WebDriver build
  itself (startAttached), waits for its DevTools port under the folder in use, and attaches through
  tauri-driver, as F0 does; a session ends with its deletion, which leaves the browser running, and
  then the app's window is closed as a member closes it (endAttached). So the checks that sign in
  (the sign-in, bearer and 426 checks, the image checks) and those that cross a restart run on the
  app's own data folder, where the folder check (8o) will look, and the web view's profile is the
  app's own EBWebView. Each session starts on a new profile, as each of launch mode's did: what the
  last session left of it is removed first. Since the check removes it, it refuses to start where the
  app's data folder already holds a web view profile (web-folder.json, webview or EBWebView), which
  would be a member's; on the runner, a new machine, there is none.

  Local mode (--server local, PLAN-phase8 8c and K9; scripts/native-check-local.mjs) runs the checks
  of --step A or B against the website's production build on this machine instead of the synthetic
  server: scripts/local-server.mjs on a database of the run's own (CHECK_DATABASE_URL, on loopback),
  with its recording proxy on 127.0.0.1:3000, the WebDriver build's own server, and the four
  synthetic members. Between checks a reset ends the app's processes, removes its data folder,
  deletes the credentials naming its identifier and clears auth_failures; outside CI the first reset
  refuses if the folder or such a credential was there before the run. With --disk-pass <file> (the
  state disk-pass.ps1 wrote, Windows and CI only) the app's folder is the mounted BitLocker volume
  (K18): the reset empties it instead, the app's launches get TEMP and TMP on that volume, and the
  disk pass's checks read the protection reader's status of the app's places (gate_probe --app).

  Usage: node scripts/native-check.mjs [--build release|test] [--app <binary>] [--server synthetic|local] [--origin <origin>] [--step A|B] [--disk-pass <file>] [--native-driver <path>] [--driver-log <file>] [--screenshot <file.png>]
*/
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { connectSrcProblems, parsePolicy, RELEASE_BUDGET, samePolicy, servedPolicy, withinBudget } from "../build/policy.mjs";
import { targetDirectory } from "./build-shells.mjs";
import {
  ATTACH_WITHIN,
  attachCapabilities,
  attachEnvironment,
  BROWSER_FOLDER,
  browserOf,
  cdpEvaluate,
  claimedState,
  describeFolder,
  folderInUse,
  ownerTag,
  parsePortFile,
  PORT_FILE,
  readText,
  retryUntil,
  sameWindowsFolder,
  waitForPort,
  WEB_FOLDER_STATE,
  WEB_ROOT,
  withoutPaths,
} from "./native-check-attach.mjs";
import {
  describeHolders,
  fileError,
  filesHolding,
  foldersNamed,
  holderKinds,
  IMAGE_CACHE,
  IMAGE_LAYOUT,
  imageEntry,
  imageEntryPath,
  imageKey,
  imageSession,
  listable,
  pictureKept,
  pictureOnDisk,
  pictureVerdict,
  png,
  removeFiles,
  sweptFrom,
  userDirs,
} from "./native-check-files.mjs";
import {
  appFolderPlace,
  COPY_DIRECTORY,
  COPY_READ,
  COPY_SEAL,
  copyModeOf,
  copyOnDiskFor,
  CUT_VARIABLE,
  CUT_WITHIN,
  cutEnvironment,
  dataFolderProblem,
  describeReset,
  diskOffVerdict,
  diskOnVerdict,
  diskPassState,
  emptyFolder,
  folderHolds,
  gateReading,
  LAUNCH_TEMP,
  lm0,
  lm1,
  lm10,
  lm11,
  lm12,
  lm13,
  lm14,
  lm15,
  lm16,
  lm17,
  lm18,
  lm19,
  lm2,
  lm20,
  lm21,
  lm21b,
  lm21c,
  lm22,
  lm3,
  lm4,
  lm5,
  lm6,
  lm7,
  lm8,
  lm9,
  LOCAL_CHECKS,
  localChecksOf,
  localStep,
  LOGIN_ALERT,
  namesIdentifier,
  openLogin,
  PAGE_TOKENS,
  processesNaming,
  READ_ONLY_MESSAGE,
  reset as resetMachine,
  serverMode,
  signedInOf,
  TOKEN_SCAN_WITHIN,
  VOLUME_SYSTEM_FOLDER,
  webState,
} from "./native-check-local.mjs";
import { describeScan, newMarker, scanForMarkers, scanForTokens, tokenFormsInText } from "./native-check-scan.mjs";
import {
  buildMode,
  CHECK,
  CHECKS,
  CLOCK_STEP_MS,
  connectionAdvanceProblems,
  connectionNeededStart,
  connectionStateProblems,
  copyFound,
  copyNames,
  diskStoreWithoutOpfs,
  DRAG_OUT_PROBE,
  dragOutProblems,
  ENDED_SHOWN_WITHIN,
  formSignInProblems,
  memoryStartProblems,
  NO_OPFS,
  ownCopy,
  refusalLayer,
  requestKind,
  runsIn,
  sessionEndsProblems,
  sessionRefreshProblems,
  shellOf,
  showsSignIn,
  signedOutStart,
  undecided,
  userAgentOf,
  userAgentProblems,
} from "./native-check-modes.mjs";
import { buildWin32Tool, centreOn, defaultPlacement, describeEnd, endProcessTree, fitOn, identity, normalOnScreen, outerRect, placedFromWin32, primaryMonitor, processTree, runWin32Tool, webViewDataFolders } from "./native-check-win32.mjs";
import { describeHandOff, judgeFirstAppearance, noteLook, notSeenYet, onInterrupt, pageStayed, putBack, setAside } from "./native-check-window.mjs";
// 8ab's protection rows and their calibration (lane G): namespaces of their own, beside the lists above.
import * as nodeFs from "node:fs";
import { cdpCrashPage } from "./native-check-attach.mjs";
import { CLOCK_VARIABLE, shellClock } from "./native-check-clock.mjs";
import * as protection from "./native-check-local.mjs";
import * as markerScan from "./native-check-scan.mjs";
import { buildPurgeTool, describeMeasured, firstPageExpression, gateStart, LABEL_LOCAL, measureStarts, PAGE_TIMINGS, runPurge } from "./native-check-measure.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const option = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const windows = process.platform === "win32";
const platform = windows ? "Windows (WebView2)" : process.platform === "linux" ? "Linux (WebKitGTK)" : process.platform;
// The WebDriver builds' cut switch (LM15; native-check-local.mjs, CUT_VARIABLE) reaches only the launch that names it
// (startAttached's cut): no launch inherits it from the check's own environment.
for (const key of Object.keys(process.env)) if (key.toUpperCase() === CUT_VARIABLE) delete process.env[key];
/**
 * The mode, and the shell it checks (scripts/native-check-modes.mjs): the release shell unless --build
 * test, by default in cargo's target directory, where scripts/build-shells.mjs builds it.
 */
const mode = buildMode(process.argv);
const shell = shellOf(mode, { root, windows, targetDir: targetDirectory(join(root, "src-tauri")) });
const app = option("app", shell.app);
/**
 * The server the checks run against (scripts/native-check-local.mjs): the check's own synthetic
 * server (phase 7's checks, at --origin), or with --server local the website's production build on
 * this machine, whose checks run in steps (--step A or B); and the disk pass's state file, if any.
 */
const server = serverMode(process.argv);
const step = localStep(process.argv, server);
const serverOrigin = new URL(option("origin", "http://127.0.0.1:3000"));
const diskPassFile = option("disk-pass", null);
const nativeDriver = option("native-driver", null);
const driverLog = option("driver-log", null);
const screenshot = option("screenshot", null);
const driverPort = 4444;
/** The configuration the mode's shell is built with (the test shell's has tauri.test.conf.json merged over tauri.conf.json): its main window's sizes. */
const mainWindowConfig = shell.config.app.windows.find((window) => window.label === "main");
/** The app's version, from its one source (package.json): the User-Agent its server client sends names it. */
const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;

if (!existsSync(app)) throw new Error(`no ${mode} shell at ${app}: run node scripts/build-shells.mjs first`);
if (nativeDriver && !existsSync(nativeDriver)) throw new Error(`--native-driver: no file at ${nativeDriver}`);
if (serverOrigin.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(serverOrigin.hostname)) {
  throw new Error("--origin must be a loopback http origin (the check answers as the server itself)");
}
if (server === "local") {
  // The WebDriver build's own server, where the local server's recording proxy listens; the release shell, whose folder the disk pass mounts.
  if (process.argv.includes("--origin")) throw new Error("--origin is the synthetic server's: local mode's server is the WebDriver build's own, http://127.0.0.1:3000");
  if (mode !== "release") throw new Error("local mode checks the release shell (--build release)");
}
if (process.argv.includes("--disk-pass") && (server !== "local" || !windows || !diskPassFile)) throw new Error("--disk-pass <file> is local mode's, on Windows: the state disk-pass.ps1 wrote");

/** Each check's outcome: pass, fail, or skip (this platform cannot run it, with the reason printed). */
const results = [];
/**
 * The names of the checks this mode runs (scripts/native-check-modes.mjs, CHECKS). A check of the
 * other mode's recorded here fails, and one of this mode's left without an outcome fails as the
 * check ends: neither can pass unseen.
 */
const ofThisMode = new Set(server === "local" && step ? localChecksOf(step) : Object.values(CHECKS).filter((check) => runsIn(check, mode)).map((check) => check.name));
/** Whether the check of id `id` runs in this mode. */
const runs = (id) => runsIn(CHECKS[id], mode);
function record(name, pass, detail = "") {
  const declared = ofThisMode.has(name);
  const said = declared ? detail : `not a check of the ${mode} mode (scripts/native-check-modes.mjs)${detail ? `; ${detail}` : ""}`;
  results.push({ name, status: pass && declared ? "pass" : "fail", detail: said });
  console.log(`${pass && declared ? "PASS" : "FAIL"}  ${name}${said ? `: ${said}` : ""}`);
}
/** A check that cannot run here: reported, and counted neither as passed nor as failed. */
function skip(name, reason) {
  if (!ofThisMode.has(name)) return record(name, false, reason);
  results.push({ name, status: "skip", detail: reason });
  console.log(`SKIP  ${name}: ${reason}`);
}
/** An error on the way through a check (the Win32 tool's, WebDriver's) fails each of `names` not yet decided, and the checks after them still run. */
function failUndecided(names, error) {
  for (const name of names) {
    if (!results.some((r) => r.name === name)) record(name, false, `stopped: ${error instanceof Error ? error.message : String(error)}`);
  }
}
const facts = [];
const info = (text) => {
  facts.push(text);
  console.log(`info  ${text}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/**
 * The places of a scan that something could not be read in, by their words (never their paths), for
 * a check's detail: each place is read again on its own, as the protection rows' markersOf does
 * (RV-X-A7). Nothing when everything was read.
 * @param {import("./native-check-scan.mjs").MarkerScan} scan
 * @param {readonly import("./native-check-scan.mjs").Place[]} places
 * @param {readonly import("./native-check-scan.mjs").Marker[]} markers
 */
function unreadableIn(scan, places, markers) {
  if (scan.unreadable === 0 || places.length < 2) return "";
  const where = places.map((place) => [place.place, scanForMarkers([place], markers).unreadable]).filter(([, count]) => Number(count) > 0);
  return where.length > 0 ? `; unreadable in ${where.map(([place, count]) => `${place} ${count}`).join(", ")}` : "";
}

// ---- The harness: one temporary root per run, each launch's data folder, the stand-in opener, the window from outside ----
const scratch = mkdtempSync(join(tmpdir(), "uniiverse-native-check-"));
/**
 * The clock offset's step file (src-tauri/src/clock_steps.rs; scripts/native-check-clock.mjs): named
 * in the main session's launch (CLOCK_VARIABLE), on Linux in every launch tauri-driver makes. Only the
 * connectionAdvance row writes it, and removes it after.
 */
const clockSteps = join(scratch, "clock-steps");
const openerLog = join(scratch, "xdg-open.log");
const stubs = join(scratch, "bin");
mkdirSync(stubs);
writeFileSync(openerLog, "");
writeFileSync(join(stubs, "xdg-open"), `#!/bin/sh\nprintf '%s\\n' "$1" >> '${openerLog}'\n`, { mode: 0o755 });
/** On Linux, the run's own cache and configuration folders, for every launch and for tauri-driver: nothing of the member's is read or written there (K14). */
const cacheHome = join(scratch, "cache");
const configHome = join(scratch, "config");
mkdirSync(cacheHome);
mkdirSync(configHome);
/**
 * On Linux, the download folder of every launch: the run's configuration folder names it in its
 * user-dirs.dirs, from which dirs::download_dir() reads it, before any launch. wry saves a download
 * there, and without the file in the app's current directory (webkitgtk/web_context.rs), so the
 * check always writes it. On Windows WebView2 saves in the member's Downloads folder.
 */
const downloads = join(scratch, "downloads");
if (!windows) {
  mkdirSync(downloads);
  writeFileSync(join(configHome, "user-dirs.dirs"), userDirs(downloads));
}
/**
 * The run's proxy, on a loopback port: HTTPS_PROXY for every launch and for tauri-driver (K14). It
 * refuses every request at once (502), so no https request of the app's own leaves the machine: each
 * fails as at a port nothing listens on. It keeps where each request was going (the host and port a
 * CONNECT names, or a plain request's host), and nothing it carried: the image checks read from it
 * whether the app asked the network at all. The check's server is plain http on loopback, which the
 * setting does not touch.
 */
const proxied = [];
const proxy = createServer((req, res) => {
  let host = "?";
  try {
    host = new URL(req.url ?? "").host;
  } catch {
    // Not an absolute address: recorded as unknown.
  }
  proxied.push({ method: req.method ?? "?", target: host });
  res.writeHead(502, { connection: "close", "content-length": "0" });
  res.end();
});
proxy.on("connect", (req, socket) => {
  proxied.push({ method: "CONNECT", target: req.url ?? "?" });
  socket.on("error", () => {});
  socket.end("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
});
proxy.on("clientError", (_error, socket) => socket.destroy());
const refusingProxy = await new Promise((resolve, reject) => {
  proxy.once("error", reject);
  proxy.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${proxy.address().port}`));
});
/** What the network was asked since `from` (an index into `proxied`): how many requests, and where each was going (an app's own upstream host, never a member's data). */
const askedNetworkSince = (from) => {
  const since = proxied.slice(from);
  return `the network was asked ${since.length} time(s)${since.length ? ` (${since.map((r) => `${r.method} ${r.target}`).join("; ")})` : ""}`;
};
/** `env` with the variable `name` set to `value`, in place of any of that name in another case: Windows does not tell them apart. */
function withVariable(env, name, value) {
  return { ...Object.fromEntries(Object.entries(env).filter(([key]) => key.toUpperCase() !== name.toUpperCase())), [name]: value };
}
/**
 * The environment of one launch: HTTPS_PROXY at the run's refusing proxy; on Linux a data folder of
 * its own, the run's cache and configuration folders (whose user-dirs.dirs names the run's download
 * folder), and the stand-in opener first on PATH; on Windows a web view profile of its own (the app's
 * data folder cannot be moved there).
 */
function launchEnvironment(name) {
  const data = join(scratch, name);
  mkdirSync(data, { recursive: true });
  if (windows) return withVariable({ ...process.env, WEBVIEW2_USER_DATA_FOLDER: join(data, "WebView2") }, "HTTPS_PROXY", refusingProxy);
  return {
    ...process.env,
    HTTPS_PROXY: refusingProxy,
    https_proxy: refusingProxy,
    XDG_DATA_HOME: data,
    XDG_CACHE_HOME: cacheHome,
    XDG_CONFIG_HOME: configHome,
    PATH: `${stubs}${delimiter}${process.env.PATH ?? ""}`,
  };
}
const openedAddresses = () => readFileSync(openerLog, "utf8").split("\n").filter(Boolean);
/** Whether what the shell opens can be seen here: the stand-in is Linux's xdg-open. */
const opener = !windows;
const noOpener =
  "on Windows the shell hands an address to ShellExecuteW, which would start the computer's real default browser, and no stand-in can take its place without changing the protected https association; src-tauri/src/links.rs's tests, which hold the decision table and the throttle, run under cargo test on Windows instead";
/** The opener's lines after `mark`, once `count` have come or `ms` have passed, and a moment more for any extra one. */
async function openedSince(mark, count, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end && openedAddresses().length - mark < count) await sleep(100);
  await sleep(400);
  return openedAddresses().slice(mark);
}
/** What the opener was asked, in counts: never the addresses themselves. */
const asked = (added, expected) =>
  `the opener was asked ${added.length} time(s)${added.length ? `, ${added.filter((address) => expected.includes(address)).length} of them with the check's own address` : ""}`;

const output = (command, args) => {
  const result = spawnSync(command, args, { encoding: "utf8", timeout: 10000 });
  return result.status === 0 ? result.stdout : "";
};
const installed = (command) => !windows && spawnSync("sh", ["-c", `command -v ${command}`], { stdio: "ignore", timeout: 10000 }).status === 0;
const x11 = !windows && Boolean(process.env.DISPLAY) && installed("xwininfo") && installed("xprop");
/** Why a window check is skipped on Linux: the X server's tools are missing. Windows reads the window through Win32. */
const noX11 = "needs a display, and xwininfo and xprop (x11-utils)";
const clockTicks = windows ? 100 : Number(output("getconf", ["CLK_TCK"]).trim()) || 100;
/** The window's minimum size (tauri.conf.json): what the app's own window is at least. */
const MIN = { width: mainWindowConfig.minWidth, height: mainWindowConfig.minHeight };

/** How long ago a process started, in seconds: /proc/<pid>/stat's start time against /proc/uptime. */
function processAge(pid) {
  const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
  // The fields after "pid (name)", from the third (the state); the start time is the 22nd.
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  const uptime = Number(readFileSync("/proc/uptime", "utf8").split(" ")[0]);
  return uptime - Number(fields[19]) / clockTicks;
}
/** The running processes of the built app, found by their executable. */
function processesOfApp() {
  const binary = realpathSync(app);
  return readdirSync("/proc")
    .filter((entry) => /^\d+$/.test(entry))
    .map(Number)
    .filter((pid) => {
      try {
        return readlinkSync(`/proc/${pid}/exe`) === binary;
      } catch {
        return false;
      }
    });
}
/** The X windows a process has made (by _NET_WM_PID): whether each is viewable, its size and its title. */
function windowsOf(pid) {
  const ids = [...output("xwininfo", ["-root", "-tree"]).matchAll(/^\s+(0x[0-9a-f]+)\s/gm)].map((m) => m[1]);
  return ids.flatMap((id) => {
    const properties = output("xprop", ["-id", id, "_NET_WM_PID", "_NET_WM_NAME"]);
    if (Number(properties.match(/_NET_WM_PID\(CARDINAL\) = (\d+)/)?.[1]) !== pid) return [];
    const geometry = output("xwininfo", ["-id", id]);
    const title = properties.match(/_NET_WM_NAME\(UTF8_STRING\) = "((?:[^"\\]|\\.)*)"/)?.[1]?.replace(/\\(.)/g, "$1") ?? null;
    const size = (name) => Number(geometry.match(new RegExp(`${name}:\\s+(\\d+)`))?.[1] ?? 0);
    return [{ id, viewable: /Map State:\s+IsViewable/.test(geometry), width: size("Width"), height: size("Height"), title }];
  });
}
/** The app's own window among a process's windows: the largest, at least the minimum size. */
const appWindow = (pid) =>
  windowsOf(pid)
    .filter((w) => w.width >= MIN.width && w.height >= MIN.height)
    .sort((a, b) => b.width * b.height - a.width * a.height)[0] ?? null;
/** The youngest running process of the app: the one the last launch started. */
const youngestApp = () => processesOfApp().sort((a, b) => processAge(a) - processAge(b))[0] ?? null;

/** How long the first launch's window is watched for, in seconds. */
const FIRST_APPEARANCE_WATCH = 12;
/**
 * Why Linux cannot see the window start hidden: GTK makes a window's X window when it first shows
 * it, and tao does not make it before (the probe of 11 Dec 2026: the app's process had only GDK's
 * 10x10 leader window until its 1440x900 window appeared, already viewable).
 */
const noHiddenX11 = "on Linux the app's X window is made only when GTK shows it (tao does not realise a hidden window), so the X server never sees it hidden; the check runs on Windows, where Win32 sees the window from its creation";
/**
 * Launches the app by itself, as a member would (no WebDriver), and looks at its window from outside
 * until it is viewable (scripts/native-check-window.mjs, noteLook): the process's age when the app's
 * window was first found, last found hidden and first found shown, and how many looks found it hidden.
 * A look that finds no window of the app's says nothing about it.
 */
async function firstAppearance() {
  const child = spawn(app, [], { env: launchEnvironment("first-launch"), stdio: "ignore" });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  const seen = { ...notSeenYet(), exitCode: null };
  const deadline = Date.now() + FIRST_APPEARANCE_WATCH * 1000;
  try {
    while (Date.now() < deadline && child.exitCode === null) {
      const at = processAge(child.pid);
      const window = appWindow(child.pid);
      if (noteLook(seen, { at, window: window ? (window.viewable ? "shown" : "hidden") : null, shownAt: window?.viewable ? processAge(child.pid) : at })) break;
      await sleep(40);
    }
    seen.exitCode = child.exitCode;
  } finally {
    child.kill("SIGTERM");
    if ((await Promise.race([exited.then(() => true), sleep(3000).then(() => false)])) === false) child.kill("SIGKILL");
  }
  return seen;
}

/** How long a second launch waits for the first instance at most (src-tauri/src/instance.rs, Wait::SHELL). */
const SECOND_LAUNCH_WAITS = 5;
/** By when a second launch must have exited, its wait and its start included. */
const SECOND_LAUNCH_EXITS_BY = 8;
/**
 * Launches the app again, as a member's second double-click would, with the WebDriver session's
 * data folder (on Windows every launch has the same one), while the session's app runs: its exit
 * code (null if it was still running at the limit, when it is ended), after how long, and how many
 * of the app's processes `count` gave before and after.
 */
async function secondLaunch(count) {
  const before = await count();
  const started = Date.now();
  const child = spawn(app, [], { env: launchEnvironment("session"), stdio: "ignore" });
  const exited = new Promise((resolve) => child.once("exit", (code) => resolve(code)));
  // On Windows, named by its id and creation time while it runs, in case it has to be ended.
  const launched = windows ? identifiedOnWindows(child.pid) : null;
  const code = await Promise.race([exited, sleep(SECOND_LAUNCH_EXITS_BY * 1000).then(() => "running")]);
  const seconds = (Date.now() - started) / 1000;
  if (code === "running") {
    // On Windows with the processes it started (its web view's), as the check ends every launch there.
    if (windows) await endAppsOnWindows([await launched].filter(Boolean), "the second launch");
    else child.kill("SIGKILL");
    await Promise.race([exited, sleep(3000)]);
  }
  return { code: code === "running" ? null : code, seconds, before, after: await count() };
}

/** How long the second launch is left waiting before the first instance is ended, in the reopen check. */
const REOPEN_FIRST_ENDS_AFTER = 2500;
/**
 * A quick reopen: the app is launched with a data folder of its own; once its window is shown (it
 * takes the lock before it builds the window) it is launched again with the same folder, and the
 * first is ended while the second waits for it. The second is to take the lock on a later poll and
 * carry on as the app's instance rather than give up: no window while the first runs, its window
 * shown once the first has gone, and still running when its wait would have ended. Ends both.
 */
async function reopenWhileTheFirstExits() {
  const environment = launchEnvironment("reopen");
  const end = async (child) => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise((resolve) => child.once("exit", resolve));
    child.kill("SIGTERM");
    if ((await Promise.race([exited.then(() => true), sleep(3000).then(() => false)])) === false) child.kill("SIGKILL");
  };
  const running = (child) => child.exitCode === null && child.signalCode === null;
  /** The process's age, or null once it has gone. */
  const ageOf = (pid) => {
    try {
      return processAge(pid);
    } catch {
      return null;
    }
  };
  const seen = { firstShown: false, secondShownBefore: null, endedAt: null, secondShownAt: null, secondRunning: null, secondExitCode: null };
  const first = spawn(app, [], { env: environment, stdio: "ignore" });
  let second = null;
  try {
    const shownBy = Date.now() + 12000;
    while (Date.now() < shownBy && running(first) && !appWindow(first.pid)?.viewable) await sleep(100);
    seen.firstShown = running(first) && Boolean(appWindow(first.pid)?.viewable);
    if (!seen.firstShown) return seen;
    second = spawn(app, [], { env: environment, stdio: "ignore" });
    await sleep(REOPEN_FIRST_ENDS_AFTER);
    if (!running(second)) {
      seen.secondExitCode = second.exitCode;
      return seen;
    }
    seen.secondShownBefore = Boolean(appWindow(second.pid)?.viewable);
    seen.endedAt = ageOf(second.pid);
    if (seen.endedAt === null) {
      seen.secondExitCode = second.exitCode;
      return seen;
    }
    await end(first);
    // Watched until its wait would have ended, its launch counted from: SECOND_LAUNCH_EXITS_BY s.
    const watchUntil = Date.now() + SECOND_LAUNCH_EXITS_BY * 1000 - REOPEN_FIRST_ENDS_AFTER;
    while (Date.now() < watchUntil && running(second)) {
      if (seen.secondShownAt === null && appWindow(second.pid)?.viewable) seen.secondShownAt = ageOf(second.pid);
      await sleep(100);
    }
    seen.secondRunning = running(second);
    seen.secondExitCode = second.exitCode;
  } finally {
    await end(first);
    await end(second);
  }
  return seen;
}

// ---- The window's size and position (src-tauri/src/window_state.rs) ----
/**
 * The identifier of the mode's shell (tauri.conf.json's, or tauri.test.conf.json's for the test
 * shell): the app's data folder (in a launch's XDG_DATA_HOME on Linux, in %LOCALAPPDATA% on Windows)
 * is named after it, and on Windows its window's class.
 */
const IDENTIFIER = shell.identifier;
/** On Windows the app's data folder is the member's own: dirs::data_local_dir() is the known folder, which no environment variable moves. */
const memberDataFolder = windows ? join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), IDENTIFIER) : null;
/** Where a launch with the data folder `name` keeps its window's size and position (on Windows, every launch the same). */
const windowStateFile = (name) => (windows ? join(memberDataFolder, "window-state.json") : join(scratch, name, IDENTIFIER, "window-state.json"));
/** How far a window may be from where it is expected, in pixels. */
const PLACED_WITHIN = 2;
/** By when a new size and position must be in the file: the shell saves them once they have been quiet for 500 ms. */
const SAVED_WITHIN = 1000;
/** tauri.conf.json's main window: its default and minimum inner sizes, as window_state.rs's Sizes has them. */
const SIZES = { default: { width: mainWindowConfig.width, height: mainWindowConfig.height }, minimum: MIN };
/** The app's window as the X server has it: its position on the screen, its size and whether it is shown; null if there is none. */
function placedWindow(pid) {
  const window = pid === null ? null : appWindow(pid);
  if (!window) return null;
  const geometry = output("xwininfo", ["-id", window.id]);
  const number = (name) => Number(geometry.match(new RegExp(`${name}:\\s+(-?\\d+)`))?.[1] ?? Number.NaN);
  return { viewable: window.viewable, x: number("Absolute upper-left X"), y: number("Absolute upper-left Y"), width: number("Width"), height: number("Height") };
}
/** Whether `rect` is `expected`, within PLACED_WITHIN pixels. */
const placedAt = (rect, expected) => Boolean(rect) && ["x", "y", "width", "height"].every((key) => Math.abs(rect[key] - expected[key]) <= PLACED_WITHIN);
const describeRect = (rect) => (rect ? `${rect.width}x${rect.height} at (${rect.x}, ${rect.y})` : "no window");
/** The window the file of the data folder `name` holds, or null if there is no file or it is not JSON. */
function savedWindow(name) {
  try {
    return JSON.parse(readFileSync(windowStateFile(name), "utf8"));
  } catch {
    return null;
  }
}
/** Where a window of `width` x `height` opens when it is centred on the screen. */
function centredOnScreen(width, height) {
  const screen = output("xwininfo", ["-root"]);
  const [screenWidth, screenHeight] = ["Width", "Height"].map((name) => Number(screen.match(new RegExp(`${name}:\\s+(\\d+)`))?.[1] ?? 0));
  return { x: Math.floor((screenWidth - width) / 2), y: Math.floor((screenHeight - height) / 2), width, height };
}
/**
 * Launches the app by itself, with a data folder of its own whose window state file holds
 * `contents` before the launch, and reads where its window opens: once it is shown, until it is at
 * `expected` or two seconds have passed. Ends the app.
 */
async function openedWith(name, contents, expected) {
  const environment = launchEnvironment(name);
  mkdirSync(dirname(windowStateFile(name)), { recursive: true });
  writeFileSync(windowStateFile(name), contents);
  const child = spawn(app, [], { env: environment, stdio: "ignore" });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  let rect = null;
  try {
    const shownBy = Date.now() + 12000;
    while (Date.now() < shownBy && child.exitCode === null && !placedWindow(child.pid)?.viewable) await sleep(100);
    const settledBy = Date.now() + 2000;
    for (;;) {
      rect = child.exitCode === null ? placedWindow(child.pid) : null;
      if (!rect?.viewable || placedAt(rect, expected) || Date.now() > settledBy) break;
      await sleep(100);
    }
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
      if ((await Promise.race([exited.then(() => true), sleep(3000).then(() => false)])) === false) child.kill("SIGKILL");
    }
  }
  return rect?.viewable ? rect : null;
}
/** By when a session's app, and the processes it started, must have exited once the session is deleted. */
const ENDED_WITHIN = 10000;
/** The processes `pid` started, and theirs: on Linux the app's web view runs in processes of its own. */
function startedBy(pid) {
  const parents = new Map();
  for (const entry of readdirSync("/proc").filter((name) => /^\d+$/.test(name))) {
    try {
      const stat = readFileSync(`/proc/${entry}/stat`, "utf8");
      parents.set(Number(entry), Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]));
    } catch {
      /* gone */
    }
  }
  const found = [];
  const queue = [pid];
  while (queue.length) {
    const parent = queue.shift();
    for (const [child, of] of parents) {
      if (of === parent) {
        found.push(child);
        queue.push(child);
      }
    }
  }
  return found;
}
/** Whether a process still runs: one that has gone, or is a zombie, writes nothing more. */
function running(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return !["Z", "X"].includes(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[0]);
  } catch {
    return false;
  }
}
/**
 * Waits until none of `pids` runs, ENDED_WITHIN at most: whether none does. WebDriver ends a
 * session's app at once, and its web view's processes live on for a moment, in which they may still
 * write in its data folder (WebKit's storage of the app's origin), which the check removes as it ends.
 */
async function allExited(pids) {
  const by = Date.now() + ENDED_WITHIN;
  while (pids.some(running) && Date.now() < by) await sleep(50);
  return !pids.some(running);
}

// ---- Windows: the window through Win32, in the member's data folder ----
/** The check's Win32 tool (scripts/native-check-win32.cs), built as the check starts on Windows. */
const win32 = windows ? buildWin32Tool(scratch) : { tool: null, problem: null };
const noWin32 = `the check's Win32 tool could not be built: ${win32.problem}`;
/**
 * Asks the Win32 tool; `env` is the environment of any launch it makes. Each call has a deadline
 * (runWin32Tool: 30 s unless given), at which the tool is ended with every process it started and
 * the call fails, saying so; output a process the tool started still holds is noted, not waited for.
 */
const win = (args, { env, timeout } = {}) => runWin32Tool(win32.tool, args, { env, timeout, note: info });
/**
 * The session record's credential (src-tauri/src/secure.rs): its user is
 * desktop-session:<identifier>@<the server's authority>, its service UNIIVERSE. Credential Manager's
 * target is <user>.<service>; the kernel keyring's key is keyring:<user>@<service>
 * (linux-keyutils-keyring-store's description).
 */
const RECORD_USER = `desktop-session:${IDENTIFIER}@${serverOrigin.host}`;
const RECORD_TARGET = `${RECORD_USER}.UNIIVERSE`;
const RECORD_KEY = `keyring:${RECORD_USER}@UNIIVERSE`;
/**
 * Deletes the session record's credential behind the app's back (phase 8's N13): through the Win32 tool's
 * CredDeleteW on Windows; through keyctl on Linux, where the key is in the run's session keyring and
 * linked into the user's persistent keyring, and invalidated goes from both. Whether it was there,
 * and whether it is gone; never its value.
 */
async function deleteRecordCredential() {
  if (windows) {
    const before = await win(["cred-read", RECORD_TARGET]);
    const deleted = await win(["cred-delete", RECORD_TARGET]);
    const after = await win(["cred-read", RECORD_TARGET]);
    return { was: before.present === true, gone: deleted.deleted === true && after.present === false };
  }
  const search = () => spawnSync("keyctl", ["search", "@s", "user", RECORD_KEY], { encoding: "utf8", timeout: 10_000 });
  const found = search();
  const id = found.status === 0 ? found.stdout.trim() : "";
  if (!/^\d+$/.test(id)) return { was: false, gone: false };
  const invalidated = spawnSync("keyctl", ["invalidate", id], { encoding: "utf8", timeout: 10_000 });
  return { was: true, gone: invalidated.status === 0 && search().status !== 0 };
}
/** The processes of the build under test, youngest first, each with its id and creation time (Windows reuses ids). */
const appProcessesOnWindows = async () => (await win(["processes", app])).sort((a, b) => (a.age ?? Number.POSITIVE_INFINITY) - (b.age ?? Number.POSITIVE_INFINITY));
/** Process `pid` of the build under test, named by its id and creation time; null once it has gone. Asked while the check still holds the process (a launch of its own), so its id cannot have passed on. */
const identifiedOnWindows = (pid) =>
  appProcessesOnWindows()
    .then((processes) => processes.find((process) => process.pid === pid) ?? null)
    .catch(() => null);
/** The youngest process of the build under test: the one the last launch started. */
const youngestAppOnWindows = async () => (await appProcessesOnWindows())[0]?.pid ?? null;
/** The app's window of process `pid` (by its class, the build's identifier), as Win32 describes it; null if it has none. */
const win32Window = async (pid) => (pid === null ? null : ((await win(["windows", pid, IDENTIFIER]).catch(() => []))[0] ?? null));
/**
 * Ends `roots` (processes of the build under test, each named by its id and creation time), every
 * process they started and theirs, and any of `captured` (named the same way, found earlier) still
 * running. Which processes a root started is read from a snapshot taken now, by recorded parent and
 * creation time (processTree); the tool then ends each one only if it still runs as itself and runs
 * the build under test or WebView2, each through a handle opened first, and waits ENDED_WITHIN for
 * them to exit. Its answer says what it ended, what had gone, what it left and what still ran.
 */
async function endOnWindows(roots, captured = []) {
  const snapshot = await win(["snapshot", app]);
  const members = new Map([...processTree(snapshot, roots), ...captured].map((process) => [identity(process), process]));
  if (members.size === 0) return { ended: [], gone: [], refused: [], survived: [], ms: 0 };
  return win(["end", app, ENDED_WITHIN, ...members.keys()], { timeout: ENDED_WITHIN + 15_000 });
}
/** endOnWindows, for a cleanup: anything it could not end, or left, is noted with `what` it was (by id and image file name); whether all ended. */
async function endAppsOnWindows(roots, what, captured = []) {
  if (roots.length === 0 && captured.length === 0) return true;
  const result = await endOnWindows(roots, captured).catch((error) => error);
  if (result instanceof Error) {
    info(`${what} could not be ended: ${result.message}`);
    return false;
  }
  if (result.survived.length || result.refused.length) info(`${what}: ${describeEnd(result)}`);
  return result.survived.length === 0;
}
/**
 * Whether the check has made the member's data folder its own (nothing of the app ran as it started):
 * only then does it end the build's processes and put the member's window-state.json back as it ends
 * or is interrupted. The member's file is set aside on disk, renamed beside itself
 * (scripts/native-check-window.mjs, setAside), so that a run that is killed leaves it for the next
 * run to put back first.
 */
let ownsDataFolder = false;
/**
 * Ends what the check left of the build under test, then puts the member's window state back: the
 * end of every run on Windows, and of an interrupted one (Ctrl+C, Ctrl+Break, a closed console).
 * The app's processes go first, so that none writes the file after it is back.
 */
async function giveBackDataFolder(why) {
  if (!ownsDataFolder) return;
  const apps = await appProcessesOnWindows().catch(() => []);
  await endAppsOnWindows(apps, `the check's own app ${why}`);
  // The web view profile its attached sessions made (K8): the check refused to start where one was there.
  removeProfile(why);
  try {
    const done = putBack(windowStateFile());
    info(`the member's window-state.json: ${done === "restored" ? "put back" : done === "removed" ? "there was none; the check's own was removed" : "nothing was set aside"}`);
  } catch (error) {
    info(`the member's window state was not put back (${fileError(error)}): it is beside window-state.json, and the next run puts it back first`);
  }
}

// ---- The synthetic server ------------------------------------------------------------------
/** The run's own mark in its tokens, so that no token of an earlier run is one of this run's. */
const RUN = randomUUID();
/**
 * The token of the server's n-th session: 40 characters or more of a token's alphabet, as the
 * shell takes them (src-tauri/src/session.rs, Token), and one of its own for each sign-in, so that
 * the check tells which session a request carried (phase 8's N4).
 */
const tokenOf = (n) => `synthetic-session-${RUN}-${n}`;
const USER = { username: "check-user", password: `check-password-${randomUUID()}` };
/** The synthetic member's id, a UUID as the server's are. */
const MEMBER = randomUUID();
/** The tokens the server gave, in order, and those it still holds a session for. */
const issued = [];
const liveTokens = new Set();
/** The token of the last sign-in the server granted: the one the shell holds after it. */
const lastToken = () => issued.at(-1) ?? null;
/** A session's lifetime as the server grants it (the shell takes at most 24 h and 5 min). */
const SESSION_LIFETIME = 24 * 60 * 60 * 1000;
/**
 * The synthetic member's session as the web's Session, which the real server's sign-in and refresh
 * carry (server.md §3.9) and the page reads strictly (src/platform/session-snapshot.ts). The other
 * checks' sign-ins carry the synthetic snapshot below, which the page does not read: a signed-in
 * start or reload there stops at the start's row 8 (updateNeeded) before its check, so the image
 * checks, which count every request the server sees after their reload, meet no start of the app's.
 * N14 signs in with this one (webSnapshot), so that its start goes on to the check.
 */
const webSession = () => ({ userId: MEMBER, role: "player", label: "Check User", playerId: null, username: USER.username, hasPassword: true, mustChangePassword: false, setupComplete: true });
/** While set, a sign-in's or a refresh's grant carries webSession (N14). */
let webSnapshot = false;
/**
 * The second synthetic member (phase 8's N5 and N6, 8v): its snapshot is one the start reads
 * (src/platform/session-snapshot.ts), so the page mounts the app on it and watches its session
 * (src/platform/session-watch.ts), where the first member's stops at the update screen (row 8).
 * The check sets its label, how long its grants last, whether the server refuses its actions with
 * the bearer refusal, and whether a refresh answers for another account.
 */
const APP_USER = { username: "check-app-user", password: `check-password-${randomUUID()}` };
const APP_MEMBER = randomUUID();
const appSession = { label: "Check app member", lifetime: SESSION_LIFETIME, expireActions: false, refreshAs: null };
/** The member each token the server gave was signed in as. */
const memberOf = new Map();
/** The facts a grant carries (server.md §3.9). */
const FACTS = Object.freeze({ riotConfigured: false, publicRiotData: false, timeZone: "UTC", defaultRiotPlatform: "EUW1", changeLogRetentionDays: 30 });
/**
 * A sign-in's or a refresh's grant, as the server sends it (server.md §3.9, §3.10): the session's
 * snapshot, the facts and the times in milliseconds since the epoch (K5). For the second member, a
 * refresh answers for appSession.refreshAs when the check sets one.
 */
const grant = (member = MEMBER, refresh = false) => {
  const now = Date.now();
  if (member !== APP_MEMBER) {
    return { session: webSnapshot ? webSession() : { userId: MEMBER, username: USER.username, label: "Check User", role: "member" }, facts: FACTS, serverTime: now, expiresAt: now + SESSION_LIFETIME };
  }
  const userId = refresh && appSession.refreshAs !== null ? appSession.refreshAs : APP_MEMBER;
  return {
    session: { userId, role: "player", label: appSession.label, playerId: null, username: APP_USER.username, hasPassword: true, mustChangePassword: false, setupComplete: true, capabilities: [], avatarVersion: null, teamMember: true, admin: false },
    facts: FACTS,
    serverTime: now,
    expiresAt: now + appSession.lifetime,
  };
};
/**
 * The synthetic pictures the server answers with, each of a size of its own (scripts/native-check-files.mjs,
 * png), so the page tells which one it was shown. The member's picture is of a colour made for the
 * run, so that its bytes are this run's alone: the image checks look for them in every file the
 * app and its web view could keep a copy in, on Windows in the member's own folders too.
 */
const PICTURES = Object.freeze({ branding: png(4, 2), avatar: png(3, 3, [randomInt(256), randomInt(256), randomInt(256)]) });
/** The member's picture the image checks ask for: an id made for the run, a UUID as the server's are. */
const AVATAR = randomUUID();
/**
 * The pictures' version (?v=), made for the run: on Windows the image cache is the member's own
 * folder, which every run shares, so an entry an earlier run left cannot answer for this one.
 */
const PICTURE_VERSION = String(randomInt(1, 2 ** 31));
/** The team's branding route's assets (src/domain/branding.ts), each public, as the web's route is. */
const BRANDING_ASSET = /^\/api\/branding\/(?:logo|logo-static|background|background-static|appBackground|appBackground-static)\?v=\d{1,15}$/;
/** A member's picture through its bearer route (/api/desktop/images/<folder>/<uuid>?v=). */
const MEMBER_PICTURE = /^\/api\/desktop\/images\/(?:avatars|card-banners)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\?v=\d{1,15}$/;
/**
 * The action call's route. Page script may reach it through server_request (K6), as it may phase 9's
 * three sync routes, each copy-only (9aa).
 */
const ACTION_ROUTE = "/api/desktop/actions/run";
/** While set, the server answers its picture routes with 500, as a server that is down would. */
let picturesFail = false;
/** The action calls the server holds unanswered (the action "hold", N4), until the check answers them. */
const held = [];
/** Answers every held action call with `status` and `value`. */
const answerHeld = (status, value) => {
  for (const answer of held.splice(0)) answer(status, value);
};
/** The bearer's token when it is one the server gave, or null. */
const tokenIn = (authorization) => {
  const token = typeof authorization === "string" && authorization.startsWith("Bearer ") ? authorization.slice("Bearer ".length) : null;
  return token !== null && issued.includes(token) ? token : null;
};
const seen = [];
const mock = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  // A browser's request says what it is for: a navigation's document, a fetch, a prefetch (the
  // Fetch Metadata headers, and Chromium's Sec-Purpose). The native client sends none of them.
  const fetchedAs = ["sec-fetch-dest", "sec-fetch-mode", "sec-fetch-site", "sec-purpose"]
    .filter((name) => typeof req.headers[name] === "string")
    .map((name) => `${name.replace(/^sec-/, "")} ${req.headers[name]}`);
  seen.push({ method: req.method, path: req.url, authorization: req.headers.authorization ?? null, userAgent: req.headers["user-agent"] ?? null, body, fetchedAs });
  const send = (status, value, headers = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(value === undefined ? "" : JSON.stringify(value));
  };
  const picture = (bytes) => {
    if (picturesFail) return send(500, { error: "The server is down." });
    res.writeHead(200, { "content-type": "image/png", "content-length": String(bytes.length) });
    res.end(bytes);
  };
  const parsed = (() => {
    try {
      return JSON.parse(body || "{}");
    } catch {
      return {};
    }
  })();
  const token = tokenIn(req.headers.authorization);
  const live = token !== null && liveTokens.has(token);
  // The bearer refusal (server.md §3.12): 401 signed-out for a token the server holds no session for.
  const signedOut = () => send(401, { ok: false, error: "signed-out" });
  if (req.method === "POST" && req.url === "/api/desktop/session") {
    const member = parsed.username === USER.username && parsed.password === USER.password ? MEMBER : parsed.username === APP_USER.username && parsed.password === APP_USER.password ? APP_MEMBER : null;
    if (member === null) return send(401, { ok: false, error: "credentials", message: "Wrong username or password." });
    const given = tokenOf(issued.length + 1);
    issued.push(given);
    liveTokens.add(given);
    memberOf.set(given, member);
    return send(200, { ok: true, token: given, ...grant(member) });
  }
  // The end is idempotent: 200 whether or not the server still held the session (K2).
  if (req.method === "POST" && req.url === "/api/desktop/session/end") {
    if (token !== null) liveTokens.delete(token);
    return send(200, { ok: true });
  }
  // The session check: the refresh, and K3's end check (GET /api/desktop/session, server.md §3.10).
  if (req.method === "GET" && req.url === "/api/desktop/session") return live ? send(200, { ok: true, ...grant(memberOf.get(token), true) }) : signedOut();
  // The branding is public, as the web's route is (the sign-in page shows it): answered whatever was sent.
  if (req.method === "GET" && BRANDING_ASSET.test(req.url ?? "")) return picture(PICTURES.branding);
  if (!live) return signedOut();
  if (req.method === "GET" && MEMBER_PICTURE.test(req.url ?? "")) return picture(PICTURES.avatar);
  if (req.method === "POST" && req.url === ACTION_ROUTE) {
    // The second member's session ended at the server while the app shows it (N5): any action the page calls gets the bearer refusal.
    if (memberOf.get(token) === APP_MEMBER && appSession.expireActions) {
      liveTokens.delete(token);
      return signedOut();
    }
    // The check's own actions, named as the page names an action ({ action, args }).
    switch (parsed.action) {
      case "echo":
        return send(200, { ok: true, method: req.method, received: parsed.args ?? null });
      // The server's version gate (K17, src/proxy.ts): its answer to a desktop older than it accepts.
      case "outdated":
        return send(426, { ok: false, error: "outdated" });
      // The session ended at the server (an expiry, an end elsewhere): the bearer refusal.
      case "expire":
        liveTokens.delete(token);
        return signedOut();
      case "redirect":
        return send(302, undefined, { location: `${serverOrigin.origin}${ACTION_ROUTE}?followed=1` });
      // Held until the check answers it (phase 8's N4).
      case "hold":
        return void held.push((status, value) => send(status, value));
      default:
        return send(400, { ok: false, error: "unknown-action" });
    }
  }
  return send(404, { ok: false, error: "not-found" });
});
/**
 * While set, the server is absent (phase 8's N14): every connection to it is closed as it is made,
 * before a request is read, as a server that is down would leave it; each one counted.
 */
let serverAbsent = false;
let closedWhileAbsent = 0;
mock.on("connection", (socket) => {
  if (!serverAbsent) return;
  closedWhileAbsent += 1;
  socket.destroy();
});
/** The requests the server saw since `from` (an index into `seen`): how many, then each one's method, path and what a browser said it was for. Only the check's own synthetic paths reach it, never a token or a password. */
const sawSince = (from) => {
  const since = seen.slice(from);
  return `requests the server saw ${since.length}${since.length ? ` (${since.map((r) => `${r.method} ${r.path}${r.fetchedAs.length ? `, ${r.fetchedAs.join(", ")}` : ""}`).join("; ")})` : ""}`;
};
// In local mode the server's port is the local server's recording proxy's: the synthetic server does not listen.
if (server === "synthetic") {
  await new Promise((resolve, reject) => {
    mock.once("error", reject);
    mock.listen(Number(serverOrigin.port || 80), serverOrigin.hostname.replace(/^\[|\]$/g, ""), resolve);
  });
}

// ---- The app's image cache (src-tauri/src/images/store.rs), read and seeded by its formulas ----
/**
 * The app's cache folder (Tauri's app_cache_dir: dirs::cache_dir()/<identifier>), where the image
 * cache lives: on Linux in the run's own XDG_CACHE_HOME; on Windows %LOCALAPPDATA%\<identifier>, the
 * member's own folder, the same known folder as the data folder's.
 */
const cacheFolder = windows ? memberDataFolder : join(cacheHome, IDENTIFIER);
/** The folder of the sessions' member pictures, one folder per session under it. */
const privateFolder = join(cacheFolder, IMAGE_CACHE, IMAGE_LAYOUT, "private");
/** The names in a folder, sorted; none when it is not there. */
const namesIn = (folder) => {
  try {
    return readdirSync(folder).sort();
  } catch {
    return [];
  }
};
/** A Data Dragon champion image of a name made for the run: its address under the image scheme, and the address the shell fetches it from. */
const championImage = (name) => ({ path: `ddragon/cdn/14.24.1/img/champion/${name}.png`, upstream: `https://ddragon.leagueoflegends.com/cdn/14.24.1/img/champion/${name}.png` });
/** The image the check seeds in the cache before the first launch (5x1 pixels), and one no cache holds. */
const SEEDED = championImage(`NativeCheckSeeded${PICTURE_VERSION}`);
const UNCACHED = championImage(`NativeCheckUncached${PICTURE_VERSION}`);
/** Where the shell fetches the member's picture from: the server's bearer route (src-tauri/src/images/route.rs). */
const avatarUpstream = `${serverOrigin.origin}/api/desktop/images/avatars/${AVATAR}?v=${PICTURE_VERSION}`;
/** The token of the image checks' own sign-in, once it is made: its session's private folder is where the member's picture is kept. */
let imagesToken = null;
/** Where each image the image checks ask for is kept, if the app keeps it. */
const kept = {
  seeded: imageEntryPath(cacheFolder, imageKey("ddragon", SEEDED.upstream)),
  uncached: imageEntryPath(cacheFolder, imageKey("ddragon", UNCACHED.upstream)),
  branding: imageEntryPath(cacheFolder, imageKey("branding", `${serverOrigin.origin}/api/branding/logo?v=${PICTURE_VERSION}`)),
  /** The member's picture in the private folder of the image checks' session. */
  get avatar() {
    return imageEntryPath(cacheFolder, imageKey("member", avatarUpstream), imageSession(imagesToken ?? "no session yet"));
  },
  /** The member's picture under its key among the public images, where it must never be: sign-out would leave it there. */
  avatarInPublic: imageEntryPath(cacheFolder, imageKey("member", avatarUpstream)),
};
/** Whether the check has written in the app's image cache: on Windows the member's own, from which it then removes its entries as it ends. */
let seededCache = false;
/**
 * Seeds the Data Dragon entry before the app's first launch (images.md §6): a 5x1 PNG under its key,
 * with the store's header, dated now. A versioned address's entry never expires, so the app answers
 * it from the disk without asking the network.
 */
function seedImageCache() {
  mkdirSync(dirname(kept.seeded), { recursive: true });
  seededCache = true;
  writeFileSync(kept.seeded, imageEntry("png", png(5, 1), Math.floor(Date.now() / 1000)));
}
/**
 * On Windows, the command lines of the system's msedgewebview2.exe processes (Win32_Process, read
 * through PowerShell in UTF-8), from which webViewDataFolders reads the session's web view profile;
 * none when they cannot be read.
 */
function webViewCommandLines() {
  const script = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Get-CimInstance Win32_Process -Filter "Name = 'msedgewebview2.exe'" | ForEach-Object { [string]$_.CommandLine }
`;
  const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], {
    encoding: "utf8",
    timeout: 30_000,
    windowsHide: true,
  });
  return result.status === 0 ? result.stdout.split(/\r?\n/).filter(Boolean) : [];
}
/** On Windows, the session's web view profile folders (found once, while its web view runs); on Linux the web view keeps its storage in the run's XDG folders. */
let webViewFolders = null;
/**
 * Every file of the app's, its web view's and the run's folders that holds the member's picture's
 * bytes (PICTURES.avatar, made for the run), by kind of place, never by path: on Linux the run's
 * root, under which every launch's XDG data, cache and configuration folders are (the app's image
 * cache, and WebKitGTK's storage and caches); on Windows the app's own folder (%LOCALAPPDATA%\<identifier>:
 * its image cache, window state and EBWebView), the profile msedgedriver gave the session's web view
 * and the run's root. `scoped` says whether every place was looked in: on Windows only once the
 * session's web view profile was found and could be listed, or is gone from the app's folder, whose
 * scan covers its place (sweptFrom: since 8o the profile is the app's web folder, which the start
 * after a sign-out sweeps, 8p). A file a running web view keeps open without read sharing cannot be
 * read, nor a folder that refuses its listing: the scan reports each (M1-VER-2), and the detail gives
 * how many, each one's size and its path under its place, never a folder above it. pictureVerdict
 * judges the scan.
 */
function pictureScan() {
  if (windows && webViewFolders === null) webViewFolders = webViewDataFolders(webViewCommandLines(), basename(app));
  const roots = windows ? [memberDataFolder, ...webViewFolders, scratch] : [scratch];
  const places = windows ? ["the app's folder", ...webViewFolders.map(() => "the web view's profile"), "the run's folder"] : ["the run's folder"];
  const scan = filesHolding(roots, PICTURES.avatar);
  const kinds = holderKinds(scan.holding, { entry: kept.avatar, imageCache: join(cacheFolder, IMAGE_CACHE), webViews: webViewFolders ?? [] }, { caseless: windows });
  const found = webViewFolders ?? [];
  const swept = found.filter((profile) => !listable(profile) && sweptFrom(profile, memberDataFolder, { caseless: windows }));
  const scoped = !windows || (found.length > 0 && found.every((profile) => listable(profile) || swept.includes(profile)));
  const unscanned = found.length === 0 ? "was not found (no msedgewebview2.exe of the app's named one)" : "could not be listed";
  const said = describeHolders(scan, kinds, { pictureLength: PICTURES.avatar.length, places });
  const gone = swept.length > 0 ? `; the web view's profile found earlier is gone from the app's folder, whose scan covers its place` : "";
  return { ...scan, kinds, scoped, said: `${said}${gone}${scoped ? "" : `; the web view's profile ${unscanned}, so it was not scanned`}` };
}
/** How long after sign-out the last file holding the member's picture may take to go: sign-out moves the session's folder into the image cache's trash, which the shell then empties in the background. */
const LEFT_WITHIN = 10_000;
// ---- Files and the clipboard, from outside the app (N3, N4) ----
/** By when the page's download must be in the download folder, counted from its click: "within a few seconds" (build-settings N3). */
const DOWNLOAD_WITHIN = 5000;
/** How much longer a download that missed DOWNLOAD_WITHIN is waited for, so that one that comes late is removed too, not left in the member's Downloads folder. */
const LATE_DOWNLOAD = 10_000;
/**
 * On Windows, where WebView2 saves a download: the member's Downloads known folder (wry keeps
 * WebView2's own choice), %USERPROFILE%\Downloads unless the member moved it, which Shell.Application
 * says (shell:Downloads).
 */
function windowsDownloadFolders() {
  const profile = join(process.env.USERPROFILE ?? homedir(), "Downloads");
  const known = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "(New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path"], {
    encoding: "utf8",
    timeout: 30_000,
    windowsHide: true,
  });
  const moved = known.status === 0 ? known.stdout.trim() : "";
  return [...new Set([profile, ...(moved ? [moved] : [])])];
}
/**
 * The system clipboard's text, read from outside the app: PowerShell's Get-Clipboard on Windows,
 * and on Linux xclip on the X server's CLIPBOARD selection where it is installed. reader: null where
 * there is no reader; text: null where it could not read, with why.
 */
function readClipboardOutside() {
  if (windows) {
    const read = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Get-Clipboard -Raw"], { encoding: "utf8", timeout: 30_000, windowsHide: true });
    return read.status === 0
      ? { reader: "PowerShell's Get-Clipboard", text: read.stdout.replace(/\r?\n$/, ""), why: "" }
      : { reader: "PowerShell's Get-Clipboard", text: null, why: (read.stderr || read.error?.message || `exit code ${read.status}`).trim().slice(0, 200) };
  }
  if (!process.env.DISPLAY || !installed("xclip")) return { reader: null, text: null, why: "no outside reader here: xclip is not installed, so the paste above is the read back" };
  const read = spawnSync("xclip", ["-selection", "clipboard", "-o"], { encoding: "utf8", timeout: 10_000 });
  return read.status === 0 ? { reader: "xclip", text: read.stdout, why: "" } : { reader: "xclip", text: null, why: (read.stderr || read.error?.message || `exit code ${read.status}`).trim().slice(0, 200) };
}

/**
 * On Windows, the entries the check seeded or made in the member's image cache, removed as it ends
 * (the private folder goes at sign-out). One that cannot be removed is named, never its folder,
 * which names the member's account.
 */
async function removeCheckEntries() {
  if (!windows || !seededCache) return;
  for (const left of await removeFiles([kept.seeded, kept.uncached, kept.branding])) {
    info(`an entry the check made in the member's image cache was not removed: ${left.name} (${left.code})`);
  }
}

// ---- WebDriver -----------------------------------------------------------------------------
const driverOutput = [];
// On Windows the platform's driver is msedgedriver of the WebView2 runtime's version, passed by path
// (tauri-driver otherwise takes the first msedgedriver.exe on PATH, which may be another version's).
// With --driver-log, tauri-driver starts it through a one-line wrapper that adds msedgedriver's own
// verbose log: what it launched, how it set up WebView2, and where it looked for the DevTools port.
let platformDriver = nativeDriver;
if (windows && nativeDriver && driverLog) {
  platformDriver = join(scratch, "msedgedriver-with-log.cmd");
  writeFileSync(platformDriver, `@"${nativeDriver}" %* --verbose "--log-path=${driverLog}"\r\n`);
}
const driverArgs = ["--port", String(driverPort), ...(platformDriver ? ["--native-driver", platformDriver] : [])];
// The driver's environment reaches the app it starts: the refusing proxy, and on Linux the session's
// own data folder, the run's cache and configuration folders, the stand-in opener and the clock
// offset's step file (a missing file is no step). On Windows msedgedriver gives the app's web view a
// profile of its own, and reads the DevTools port from it, so the check's own
// WEBVIEW2_USER_DATA_FOLDER stays out of its way.
const driver = spawn(process.env.TAURI_DRIVER ?? "tauri-driver", driverArgs, {
  stdio: ["ignore", "pipe", "pipe"],
  env: windows ? withVariable({ ...process.env }, "HTTPS_PROXY", refusingProxy) : withVariable(launchEnvironment("session"), CLOCK_VARIABLE, clockSteps),
});
driver.stdout.on("data", (d) => driverOutput.push(String(d)));
driver.stderr.on("data", (d) => driverOutput.push(String(d)));
/**
 * Ends tauri-driver, and on Windows the native driver and app it started (no signals there: the whole
 * process tree, 30 s at most). Only while it still runs: the check holds it until then, so its id
 * cannot have passed to another process.
 */
function stopDriver() {
  if (driver.exitCode !== null || driver.signalCode !== null) return;
  if (windows && driver.pid) endProcessTree(driver.pid, true);
  else driver.kill();
}
const base = `http://127.0.0.1:${driverPort}`;
/** The key of an element reference in WebDriver's answers. */
const ELEMENT = "element-6066-11e4-a52e-4f735466cecf";
/**
 * A WebDriver call. Each has a deadline, its answer's body included, so a driver that hangs (as
 * msedgedriver can at a version mismatch), or sends its headers and then stalls, stops the check
 * with a reason.
 */
async function wd(method, path, body, ms = 90_000) {
  const failed = (error) => new Error(`WebDriver ${method} ${path}: ${error?.name === "TimeoutError" ? `no answer in ${ms / 1000} s` : String(error?.message ?? error)}`);
  const signal = AbortSignal.timeout(ms);
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  }).catch((error) => {
    throw failed(error);
  });
  const text = await response.text().catch((error) => {
    throw failed(error);
  });
  let json = {};
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object") json = parsed;
  } catch {
    // Not JSON: its status says what went wrong, below.
  }
  if (!response.ok) throw new Error(`WebDriver ${method} ${path}: ${response.status} ${JSON.stringify(json.value ?? json).slice(0, 400)}`);
  return json.value;
}
/**
 * Asks tauri-driver for a session in a new launch of the app: the answer (sessionId, capabilities).
 * On Windows the launch is the check's own and the session attaches to it (K8; startAttachedSession).
 */
const SESSION_STARTS_WITHIN = 180_000;
const startSession = ({ keepProfile = false, variables = {}, cut = null } = {}) => {
  // The cut switch (LM15) reaches a launch of the check's own: an attached one, on Windows.
  if (cut !== null && !windows) throw new Error("the cut switch reaches only an attached launch (Windows)");
  return windows ? startAttachedSession({ keepProfile, variables, cut }) : wd("POST", "/session", { capabilities: { alwaysMatch: { "tauri:options": { application: app } } } }, SESSION_STARTS_WITHIN);
};
/** `promise`'s value, or `fallback` once `ms` have passed (the promise is then left to settle unread). */
function within(promise, ms, fallback) {
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve(fallback), Math.max(0, ms));
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}
/** The least time one attempt of `until` is given, so that a slow answer near the end of a wait still counts. */
const ATTEMPT_GETS_AT_LEAST = 5000;
/**
 * Waits for `test` to give a truthy value, `ms` at most, and fails saying what it waited for. Each
 * attempt is bounded by what is left of the wait (ATTEMPT_GETS_AT_LEAST at least): one that never
 * answers (a driver or a tool that hangs) cannot hold the check more than that past it.
 */
const until = async (what, test, ms = 15000) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = await within(
      Promise.resolve()
        .then(test)
        .catch(() => null),
      Math.max(end - Date.now(), ATTEMPT_GETS_AT_LEAST),
      null,
    );
    if (value) return value;
    if (Date.now() >= end) throw new Error(`timed out waiting for ${what} (${ms / 1000} s)`);
    await sleep(250);
  }
};

// ---- Windows: why a session did not start ---------------------------------------------------
/**
 * The machine as it stands: the app's, WebView2's and the drivers' processes with their command lines,
 * any DevToolsActivePort file WebView2 wrote, and the Edge and WebView2 policies. Runner paths and
 * settings only.
 */
/** A text as a PowerShell string: single-quoted, each quote doubled. */
const psQuote = (text) => `'${String(text).replace(/'/g, "''")}'`;
function windowsSnapshot(label) {
  const script = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
$names = @(${psQuote(basename(app))}, 'msedgewebview2.exe', 'msedgedriver.exe', 'tauri-driver.exe')
$processes = @(Get-CimInstance Win32_Process | Where-Object { $names -contains $_.Name })
if ($processes.Count -eq 0) { 'no process named ' + ($names -join ', ') }
foreach ($p in $processes) {
  $line = [string]$p.CommandLine
  if ($line.Length -gt 900) { $line = $line.Substring(0, 900) + ' ...' }
  'process {0} {1} (parent {2}): {3}' -f $p.Name, $p.ProcessId, $p.ParentProcessId, $line
}
$roots = @($env:TEMP, (Join-Path $env:SystemRoot 'SystemTemp'), (Join-Path $env:LOCALAPPDATA ${psQuote(IDENTIFIER)})) | Where-Object { $_ -and (Test-Path $_) }
$files = @(Get-ChildItem -Path $roots -Recurse -Depth 4 -Filter 'DevToolsActivePort' -File -Force)
if ($files.Count -eq 0) { 'no DevToolsActivePort file under ' + ($roots -join ', ') }
foreach ($f in $files) { 'DevToolsActivePort {0}: {1}' -f $f.FullName, ((Get-Content -LiteralPath $f.FullName -TotalCount 1) -join '') }
foreach ($root in 'HKLM:\SOFTWARE\Policies\Microsoft\Edge', 'HKCU:\SOFTWARE\Policies\Microsoft\Edge') {
  if (-not (Test-Path $root)) { "no policy key $root"; continue }
  foreach ($key in @(Get-Item -Path $root) + @(Get-ChildItem -Path $root -Recurse)) {
    $values = @($key.GetValueNames() | ForEach-Object { '{0}={1}' -f $_, $key.GetValue($_) })
    'policy {0}: {1}' -f $key.Name, ($(if ($values.Count) { $values -join '; ' } else { '(no values)' }))
  }
}
`;
  const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], {
    encoding: "utf8",
    timeout: 30_000,
    windowsHide: true,
  });
  const text = [result.stdout, result.stderr, result.error ? `(${result.error.message})` : ""].filter(Boolean).join("\n").trim();
  return `${label}:\n${text.split(/\r?\n/).map((line) => `  ${line}`).join("\n")}`;
}

/** msedgedriver's own account of the launch (--driver-log): the lines about it, not its DevTools traffic. */
function printDriverLog() {
  if (!driverLog || !existsSync(driverLog)) return;
  const lines = readFileSync(driverLog, "utf8").split(/\r?\n/);
  const about = /launch|DevToolsActivePort|WEBVIEW2|webview|binary|user.?data|remote.?debugging|error|severe|warning|starting|timed? ?out|session not created|exited|crash/i;
  const picked = lines.filter((line) => about.test(line)).slice(0, 80).map((line) => `  ${line.slice(0, 1200)}`);
  console.log(`msedgedriver's log, ${lines.length} lines; those about the launch:\n${picked.join("\n")}`);
}

/**
 * msedgedriver's log cut to its first 512 KB once the check is over, so a failed run's artifact stays
 * small: the launch comes first, then the DevTools traffic of the checks, screenshots included.
 */
function capDriverLog() {
  if (!driverLog || !existsSync(driverLog)) return;
  const limit = 512 * 1024;
  try {
    const size = statSync(driverLog).size;
    if (size <= limit) return;
    const head = readFileSync(driverLog).subarray(0, limit);
    writeFileSync(driverLog, Buffer.concat([head, Buffer.from(`\n[the native check kept the first ${limit} of ${size} bytes]\n`)]));
    console.log(`msedgedriver's log: the first ${limit} of ${size} bytes kept`);
  } catch (error) {
    console.log(`msedgedriver's log left as it was: ${error.message}`);
  }
}

let session = null;
let exitCode = 1;
let stopped = null;
let screenshotTaken = false;
/** The window as the checks left it (the app's own synthetic pages only), once. */
async function takeScreenshot() {
  if (!screenshot || !session || screenshotTaken) return;
  screenshotTaken = true;
  await wd("GET", `/session/${session}/screenshot`, undefined, 20_000)
    .then((png) => {
      writeFileSync(screenshot, Buffer.from(png, "base64"));
      info(`screenshot ${screenshot}`);
    })
    .catch((error) => info(`no screenshot: ${error.message}`));
}
/**
 * Signs the session's app out as the check ends, best effort (20 s at most), whatever ended it. A
 * run stopped between a sign-in and its sign-out would otherwise leave the build's session token in
 * the platform's credential store, which outlives the run (Credential Manager; on Linux the user's
 * persistent keyring, which the shell's kernel keyring store links it into), and the build's next run
 * would start signed in. Through the app, as its page signs out: the shell's own sign_out command,
 * which forgets the token whether or not the server answers, and restarts the app (8p, K2), whose
 * new process is ended here (awaitRestart, endRestarted). Each build keeps its own session
 * (src-tauri/src/secure.rs), so the other shell's run is not affected either way.
 */
async function signOutAtEnd() {
  if (!session) return;
  const before = await appProcesses();
  const script = `const done = arguments[arguments.length - 1];
    window.__TAURI_INTERNALS__.invoke("sign_out", {}).then((reply) => done({ restarting: reply?.restarting === true }), (error) => done({ problem: String(error && error.message ? error.message : error) }));`;
  const answer = await wd("POST", `/session/${session}/execute/async`, { script, args: [] }, 20_000).catch((error) => ({ problem: error.message }));
  if (answer?.problem !== undefined) {
    info(`the session's app could not be signed out as the check ended: ${answer.problem}`);
    return;
  }
  // The sign-out restarts the app (K2): the new process, which no driver holds, is ended here.
  const restart = answer?.restarting ? await awaitRestart(before) : null;
  if (restart) await endRestarted(restart);
  info(`the session's app was signed out as the check ended${restart ? ` (its restart: ${describeRestart(restart)}, then ended)` : ""}`);
}
/**
 * Ends the current session, and waits until its app and the processes it started have exited
 * (ENDED_WITHIN at most): WebDriver ends a session's app at once, and its web view's processes live
 * on for a moment, in which they may still write in its data folder, which the check removes as it
 * ends, and in which a new launch would find the instance lock still held. Whether they all exited
 * within that time. On Windows the session is attached (K8): its deletion leaves the browser
 * running, so the app's window is then closed as a member closes it, and what does not exit is ended
 * (endAttached); any other process of the build under test still running is ended too, and the web
 * view profile the session ran on is removed.
 */
async function endSession({ keepProfile = false } = {}) {
  if (!session) return true;
  if (windows) {
    // The app's every launch shares one instance lock there: the next launch must not find it held.
    const launch = attachedLaunch;
    attachedLaunch = null;
    await wd("DELETE", `/session/${session}`, undefined, 30_000).catch(() => {});
    session = null;
    const closed = launch?.root ? await endAttached(launch.root) : { clean: true, said: "" };
    if (!closed.clean) info(`a session's app did not end as a member ends it: ${closed.said}`);
    const rest = await endAppsOnWindows(await appProcessesOnWindows().catch(() => []), "the build under test, still running once its session ended");
    // Kept only for a relaunch on the same web folder (N14), whose session removes it as it ends.
    if (!keepProfile) removeProfile("once its session ended");
    return closed.clean && rest;
  }
  const pid = youngestApp();
  const processes = pid === null ? [] : [pid, ...startedBy(pid)];
  await wd("DELETE", `/session/${session}`, undefined, 30_000).catch(() => {});
  session = null;
  if (processes.length === 0 || (await allExited(processes))) return true;
  info(`a session's app or its web view still ran ${ENDED_WITHIN / 1000} s after its session ended`);
  return false;
}

// ---- An identity change's restart (8p, K2; local-protection.md §3.4) ----
/** By when the restart brings a new process of the app (LM13's 15 s). */
const RESTART_WITHIN = 15_000;
/** Why a restart is not followed off Windows: what LM18 says when it cannot check the next process. */
const LAUNCH_MODE_RESTART = "launch mode: tauri-driver started this app and cannot attach to the process its restart starts (K8 is Windows' attach mode)";
/** How long LM13's sign-out through the account menu waits for the menu's trigger once the start has settled (it renders with the page's frame). */
const MENU_SHOWS_WITHIN = 30_000;
/** LM25 and LM26 (RV-E-B1): the account menu, once its trigger was clicked, and the panel, once the menu's Memory line was, show within this. */
const PANEL_SHOWS_WITHIN = 10_000;
/** LM25: the panel's own reading of the status (openProtectionPanel, one call to native) comes within this. */
const PANEL_READ_SETTLES = 1_000;
/**
 * The build's app processes now, each with a name a new one cannot share: on Windows its id and
 * creation time (ids are reused), on Linux its id (the app's own binary alone, not its web view's).
 */
const appProcesses = async () =>
  windows ? (await appProcessesOnWindows().catch(() => [])).map((p) => ({ name: identity(p), pid: p.pid, process: p })) : processesOfApp().map((pid) => ({ name: String(pid), pid, process: null }));
/**
 * After an identity change answered `{restarting: true}` (K2): the shell saves the window's state,
 * hides the window and asks for the restart 100 ms later; its process exits and a new one starts,
 * which no driver holds. Waits until none of `before` (appProcesses, taken before the change) runs
 * and a new process of the build does, RESTART_WITHIN at most: the new process (null if none came),
 * whether every old one exited, and after how long.
 */
async function awaitRestart(before) {
  const old = new Set(before.map((p) => p.name));
  const from = Date.now();
  for (;;) {
    const now = await appProcesses();
    const fresh = now.filter((p) => !old.has(p.name));
    const exited = !now.some((p) => old.has(p.name));
    if ((fresh.length > 0 && exited) || Date.now() - from >= RESTART_WITHIN) return { process: fresh[0] ?? null, exited, ms: Date.now() - from };
    await sleep(100);
  }
}
/** A restart as the check reports it: a new process or none, the old one's exit, and the time. */
const describeRestart = (restart) =>
  !restart ? "no restart was asked" : restart.process ? `a new process ${restart.ms} ms later${restart.exited ? "" : ", the old one still running"}` : `no new process within ${RESTART_WITHIN / 1000} s`;
/**
 * Ends the app a restart started, which no driver holds, and lets the session that drove the old
 * process go: on Windows as a member ends it (endAttached: WM_CLOSE, then whatever is left), then any
 * other process of the build; on Linux SIGTERM, then SIGKILL, to it and every process it started.
 * Whether everything exited by itself.
 */
async function endRestarted(restart) {
  let clean = true;
  if (session) await wd("DELETE", `/session/${session}`, undefined, 30_000).catch(() => {});
  session = null;
  attachedLaunch = null;
  const restarted = restart?.process ?? null;
  if (windows) {
    if (restarted) {
      const closed = await endAttached(restarted.process);
      if (!closed.clean) info(`the app a restart started did not end as a member ends it: ${closed.said}`);
      clean = closed.clean;
    }
    return (await endAppsOnWindows(await appProcessesOnWindows().catch(() => []), "the build under test, still running after a restart")) && clean;
  }
  const pids = [...new Set([...(restarted ? [restarted.pid, ...startedBy(restarted.pid)] : []), ...processesOfApp()])];
  for (const signal of ["SIGTERM", "SIGKILL"]) {
    for (const pid of pids) {
      try {
        process.kill(pid, signal);
      } catch {
        // It had exited.
      }
    }
    if (pids.length === 0 || (await allExited(pids))) break;
    clean = false;
  }
  return clean;
}

// ---- Attach mode (PLAN-phase8 K8 and 8a; local-protection.md §3.13): F0, on Windows ----
/** The app's own origin on Windows, where an attached session's page must be. */
const APP_ORIGIN_WINDOWS = "https://tauri.localhost";
/** What the fallback asks the page: its origin, and whether Tauri's IPC is there (the app's own origin and a boolean; nothing of the page's content). */
const ATTACH_PROBE = `({ origin: location.origin, ipc: typeof window.__TAURI_INTERNALS__ === "object" && window.__TAURI_INTERNALS__ !== null })`;
/** An error as F0 prints it: its message with no Windows path in it (a path names the Windows account), cut short. */
const attachError = (error) => withoutPaths(error instanceof Error ? error.message : String(error)).slice(0, 300);
/** A URL's origin, or null for a text that is not a URL. */
const originOf = (url) => {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};
/**
 * An attach start: the build under test started by the check itself, not through tauri-driver,
 * with no WEBVIEW2_* variable (scripts/native-check-attach.mjs, attachEnvironment), so that its web
 * view runs on the folder the app chose, which msedgedriver's launch mode and the check's other
 * launches move; and HTTPS_PROXY at the run's refusing proxy, as every launch. Never handed the
 * check's output pipes. With `cut`, the WebDriver build's cut switch at that step (LM15;
 * cutEnvironment); without, none. A row's own `variables` (8ab) go over the rest (LM23's
 * WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS, which the shell must remove; LM28's TEMP and TMP). The
 * launch, with its process named by its id and creation time (null if it never ran).
 */
async function startAttached({ variables = {}, cut = null } = {}) {
  const env = cutEnvironment(attachEnvironment(process.env, refusingProxy), cut);
  // In the disk pass (K18) its TEMP and TMP are on the mounted volume's drive.
  const temp = launchTemp ? withVariable(withVariable(env, "TEMP", launchTemp), "TMP", launchTemp) : env;
  const child = spawn(app, [], { env: Object.entries(variables).reduce((all, [name, value]) => withVariable(all, name, value), temp), stdio: "ignore" });
  child.on("error", () => {});
  const root = child.pid === undefined ? null : await identifiedOnWindows(child.pid);
  return { child, root };
}
/**
 * Ends an attached launch as a member ends it: WM_CLOSE to its window (the Win32 tool's close),
 * then a wait for it and every process it started (WebView2's, which hold its profile folder) to
 * exit, ENDED_WITHIN at most; any still running is ended (endOnWindows). Whether all exited by
 * themselves, and what happened, in words.
 */
async function endAttached(root) {
  if (!root) return { clean: true, said: "it had not started" };
  const captured = processTree(await win(["snapshot", app]).catch(() => []), [root]);
  const closed = await win(["close", root.pid, IDENTIFIER, ENDED_WITHIN], { timeout: ENDED_WITHIN + 15_000 }).catch(() => null);
  const waited = captured.length ? await win(["wait-exit", ENDED_WITHIN, ...captured.map(identity)], { timeout: ENDED_WITHIN + 15_000 }).catch(() => ({ exited: false })) : { exited: true };
  if (closed?.exited && waited.exited) return { clean: true, said: `closed by WM_CLOSE: it exited after ${closed.exitMs} ms, with the ${captured.length} processes it had` };
  const ended = await endOnWindows([root], captured).then(describeEnd, (error) => `the check could not end it: ${attachError(error)}`);
  const closing = closed === null ? "its window could not be asked to close" : closed.exited ? "it exited after WM_CLOSE, not all its processes did" : `it still ran ${ENDED_WITHIN / 1000} s after WM_CLOSE`;
  return { clean: false, said: `${closing}: ${ended}` };
}
/** On Windows, the launch the current session is attached to (startAttachedSession): the check's own, its process named by its id and creation time. */
let attachedLaunch = null;
/** In the disk pass (K18), the launches' TEMP and TMP: `<letter>:\tmp` on the mounted volume. Null outside it. */
let launchTemp = null;
/** The web view profile's names in the app's data folder (F0's list): what an attached session's app makes there. */
const PROFILE_NAMES = [WEB_FOLDER_STATE, WEB_ROOT, BROWSER_FOLDER];
/** Which of them the app's data folder holds now (Windows). */
const profileThere = () => PROFILE_NAMES.filter((name) => existsSync(join(memberDataFolder, name)));
/**
 * Removes the web view profile an attached session's app made in its data folder (the check refused
 * to start where one was there already), so that each session starts on a new one, as each of launch
 * mode's did, and F0 finds none; what could not be removed is said, `when` naming the moment.
 */
function removeProfile(when) {
  for (const name of profileThere()) {
    try {
      rmSync(join(memberDataFolder, name), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (error) {
      info(`the web view profile's ${name} in the app's data folder could not be removed ${when} (${fileError(error)})`);
    }
  }
}
/**
 * A session attached to a launch of the check's own (K8, as F0 attaches): the profile the last
 * session left is removed first; the WebDriver build is started with no WEBVIEW2_* variable
 * (startAttached); its DevTools port is awaited under the folder in use (waitForPort), and
 * tauri-driver attaches a session to it (attachCapabilities); the port is kept on the launch (LM24's
 * renderer crash). tauri-driver's answer to POST /session. When the session does not start, the
 * launch is ended and the error thrown. `variables` and `cut` are the launch's (startAttached).
 */
async function startAttachedSession({ keepProfile = false, variables = {}, cut = null } = {}) {
  if (!keepProfile) removeProfile("before an attached start");
  const launch = await startAttached({ variables, cut });
  attachedLaunch = launch;
  try {
    if (!launch.root) throw new Error("attach mode: the app did not start");
    const found = await waitForPort({ where: () => folderInUse(memberDataFolder), previous: null, gone: () => launch.child.exitCode !== null });
    if (!found.ok) throw new Error(`attach mode: no DevTools port under the folder in use after ${(found.ms / 1000).toFixed(1)} s (${attachError(found.why)})`);
    launch.port = found.port;
    return await wd("POST", "/session", attachCapabilities(found.port), ATTACH_WITHIN);
  } catch (error) {
    attachedLaunch = null;
    await endAttached(launch.root).catch(() => {});
    throw error;
  }
}
/**
 * Attaches a session to the browser at `port` through tauri-driver (attachCapabilities: no
 * tauri:options, which tauri-driver passes through, so msedgedriver launches nothing), asks it one
 * WebDriver command, the page's address, until it is on the app's origin (30 s at most), and
 * deletes the session whatever happened. Whether the command answered on the app's origin (and why
 * not), and the engine the session reports. Throws when the session does not start.
 */
async function attachAndAsk(port) {
  const started = await wd("POST", "/session", attachCapabilities(port), ATTACH_WITHIN);
  const id = started?.sessionId;
  if (typeof id !== "string") throw new Error("tauri-driver answered the attach session without a session id");
  try {
    const asked = await retryUntil(
      () => wd("GET", `/session/${id}/url`, undefined, 10_000),
      (url) => (originOf(url) === APP_ORIGIN_WINDOWS ? true : `the page was at the origin ${originOf(url) ?? "of no URL"}`),
      { within: 30_000 },
    );
    const capabilities = started.capabilities ?? {};
    const engine = `${capabilities.browserName ?? "?"} ${capabilities.browserVersion ?? "?"}, msedgedriver ${capabilities.msedge?.msedgedriverVersion?.split(" ")[0] ?? "?"}`;
    return { answered: asked.ok, why: asked.ok ? "" : asked.why, engine };
  } finally {
    await wd("DELETE", `/session/${id}`, undefined, 30_000).catch(() => {});
  }
}
/**
 * Whether the app's web view runs on `folder`: one of the profile folders its WebView2 processes
 * name (--user-data-dir, scripts/native-check-win32.mjs, webViewDataFolders), each resolved to its
 * long name first; and how many they name.
 */
function webViewRunsOn(folder) {
  const real = (path) => {
    try {
      return realpathSync.native(path);
    } catch {
      return path;
    }
  };
  const folders = webViewDataFolders(webViewCommandLines(), basename(app));
  return { on: folders.some((each) => sameWindowsFolder(real(each), real(folder))), count: folders.length };
}
/**
 * F0 (local-protection.md §3.13, on phase 7's build): attach mode works on this machine. The check
 * starts the WebDriver build itself twice (startAttached), each time once nothing of the app runs.
 * Each launch's DevTools port must be found under the folder in use (folderInUse: on phase 7's
 * build, which writes no web-folder.json, the top-level EBWebView), answer as the browser its port
 * file names (waitForPort), and be the profile the app's web view runs on; and a session attached
 * through tauri-driver must answer one WebDriver command on the app's origin (attachAndAsk). The
 * second launch's port file must name a new browser. The fallback, the DevTools protocol over
 * Node's own WebSocket (cdpEvaluate), is forced once, on the first launch, before any session
 * attaches. Nothing of a member's is opened: the app's data folder must hold no web view profile as
 * F0 starts (no web-folder.json, webview or EBWebView: F0 opens one only with the WebDriver build's
 * DevTools port), and what F0 made there is removed as it ends. Its verdict and its detail, in
 * kinds, counts and booleans: no path, no browser id.
 */
async function attachProbe() {
  // Every launch shares the instance lock, and a profile folder holds one browser: nothing of the app may run.
  await endSession();
  await endAppsOnWindows(await appProcessesOnWindows().catch(() => []), "an app left running before F0");
  const where = () => folderInUse(memberDataFolder);
  const made = [WEB_FOLDER_STATE, WEB_ROOT, BROWSER_FOLDER].map((name) => join(memberDataFolder, name));
  const there = made.filter((path) => existsSync(path));
  if (there.length) {
    return [
      false,
      `the app's data folder already holds ${there.map((path) => basename(path)).join(", ")}: F0 opens only a web view profile it makes itself, since it opens it with the WebDriver build's DevTools port, and removes it as it ends (on a machine of your own, remove them first)`,
    ];
  }
  const verdict = { attached: false, under: false, answered: false, again: false, fallback: false };
  const notes = [];
  const yes = (value) => (value ? "yes" : "NO");
  const judged = () => [
    Object.values(verdict).every(Boolean),
    `attached: ${yes(verdict.attached)}; its port under the folder in use: ${yes(verdict.under)}; one WebDriver command answered: ${yes(verdict.answered)}; the same after a relaunch: ${yes(verdict.again)}; the fallback, forced: ${yes(verdict.fallback)}. ${notes.join("; ")}`,
  ];
  /** Why a launch's port was not found, in counts and booleans: the app's processes, its web view's profile folders, the port file. */
  const missing = async (folder) => {
    const apps = (await appProcessesOnWindows().catch(() => [])).length;
    const on = folder ? webViewRunsOn(folder) : null;
    const file = folder ? existsSync(join(folder, PORT_FILE)) : false;
    return `${apps} process(es) of the build ran; its web view named ${on ? `${on.count} profile folder(s), the folder in use ${on.on ? "among them" : "not among them"}` : "no folder the check could compare"}; a ${PORT_FILE} ${file ? "was" : "was not"} there`;
  };
  let launch = null;
  try {
    // The first launch: its port under the folder in use, answering as the browser its file names.
    launch = await startAttached();
    const firstLaunch = launch;
    const first = firstLaunch.root ? await waitForPort({ where, previous: null, gone: () => firstLaunch.child.exitCode !== null }) : { ok: false, why: "the app did not start" };
    if (!first.ok) {
      notes.push(`the first launch: ${attachError(first.why)} (${await missing(where().folder)})`);
      return judged();
    }
    const firstOn = webViewRunsOn(first.folder);
    verdict.under = firstOn.on;
    notes.push(
      `the first launch's port was under ${describeFolder(first)} after ${(first.ms / 1000).toFixed(1)} s, answering as the browser it names, ${firstOn.on ? "the profile its web view runs on" : `not the profile its web view runs on (its web view names ${firstOn.count} profile folder(s), not that one)`}`,
    );
    // The fallback, forced: the DevTools protocol over Node's own WebSocket, before any session attaches.
    const fallback = await retryUntil(
      () => cdpEvaluate(first.port, ATTACH_PROBE, { origin: APP_ORIGIN_WINDOWS }),
      (value) => (value?.origin === APP_ORIGIN_WINDOWS ? true : "the page was not on the app's origin"),
      { within: 30_000 },
    );
    verdict.fallback = fallback.ok && fallback.value.ipc === true;
    notes.push(`the fallback: ${fallback.ok ? `Runtime.evaluate over Node's WebSocket answered on the app's origin, Tauri's IPC ${fallback.value.ipc === true ? "there" : "missing"}` : `no answer (${attachError(fallback.why)})`}`);
    // A session attached through tauri-driver: one WebDriver command.
    const one = await attachAndAsk(first.port).catch((error) => ({ error }));
    verdict.attached = !("error" in one);
    verdict.answered = !("error" in one) && one.answered;
    // Whether deleting an attached session leaves the browser running (what the checks that attach after a restart rely on), for the record.
    await sleep(1000);
    const stayed = (await browserOf(first.port)) === first.browser;
    notes.push(
      "error" in one
        ? `no session attached (${attachError(one.error)})`
        : `a session attached (${one.engine}), its page's address ${one.answered ? "on the app's origin" : `not on the app's origin (${attachError(one.why)})`}; its browser ${stayed ? "still answered" : "no longer answered"} once the session was deleted`,
    );
    // A relaunch: the first launch closed as a member closes it, then the app started again, on a new browser.
    const closedFirst = await endAttached(firstLaunch.root);
    launch = null;
    if (!closedFirst.clean) notes.push(`the first launch: ${closedFirst.said}`);
    launch = await startAttached();
    const secondLaunch = launch;
    const second = secondLaunch.root ? await waitForPort({ where, previous: first.browser, gone: () => secondLaunch.child.exitCode !== null }) : { ok: false, why: "the app did not start" };
    if (!second.ok) notes.push(`after a relaunch: ${attachError(second.why)} (${await missing(where().folder)})`);
    else {
      const secondOn = webViewRunsOn(second.folder);
      const again = await attachAndAsk(second.port).catch((error) => ({ error }));
      verdict.again = secondOn.on && !("error" in again) && again.answered;
      const answered = "error" in again ? `no session attached (${attachError(again.error)})` : again.answered ? "attached again, on the app's origin" : `attached again, not on the app's origin (${attachError(again.why)})`;
      notes.push(`after a relaunch: a new browser's port under ${describeFolder(second)} after ${(second.ms / 1000).toFixed(1)} s, ${secondOn.on ? "the profile its web view runs on" : "not the profile its web view runs on"}; ${answered}`);
    }
    const closedSecond = await endAttached(secondLaunch.root);
    launch = null;
    if (!closedSecond.clean) notes.push(`the second launch: ${closedSecond.said}`);
    return judged();
  } finally {
    if (launch?.root) await endAttached(launch.root).catch(() => {});
    // What F0 made in the app's data folder goes: it was not there as F0 started.
    for (const path of made) {
      if (!existsSync(path)) continue;
      try {
        rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      } catch (error) {
        info(`F0 could not remove the ${basename(path)} it made in the app's data folder (${fileError(error)}): the next run's F0 stops until it is gone`);
      }
    }
  }
}
// ---- Local mode (PLAN-phase8 8c, K9 and K18; scripts/native-check-local.mjs) -----------------
/** The app's data folder in local mode: on Windows the member's own (in the disk pass the mounted volume); on Linux the session's own, under the run's root. */
const localDataFolder = windows ? memberDataFolder : join(scratch, "session", IDENTIFIER);
/** Whether the check runs in CI (GitHub Actions): only there may its first reset find the app's folder or credentials already there. */
const inCi = process.env.CI === "true" || process.env.GITHUB_ACTIONS === "true";
/**
 * Every process's command line but the check's own (which names the app with --app), as the system
 * has it: Win32_Process through PowerShell in UTF-8 on Windows, /proc on Linux.
 * @returns {string[]}
 */
function commandLinesOfOthers() {
  if (windows) {
    const script = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Get-CimInstance Win32_Process | ForEach-Object { '{0} {1}' -f $_.ProcessId, [string]$_.CommandLine }
`;
    const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], {
      encoding: "utf8",
      timeout: 60_000,
      windowsHide: true,
    });
    if (result.status !== 0) throw new Error(`the processes' command lines could not be read (${result.error ? result.error.message : `exit ${result.status}`})`);
    return result.stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => ({ pid: Number(line.slice(0, line.indexOf(" "))), line: line.slice(line.indexOf(" ") + 1) }))
      .filter((each) => each.pid !== process.pid)
      .map((each) => each.line);
  }
  const lines = [];
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name) || Number(name) === process.pid) continue;
    try {
      lines.push(readFileSync(`/proc/${name}/cmdline`, "utf8").split("\0").join(" ").trim());
    } catch {
      // It exited while the list was read.
    }
  }
  return lines;
}
/** On Linux, the processes naming the app or its data folder in their command lines (never the check's own). */
function pidsNamingTheApp() {
  const pids = [];
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name) || Number(name) === process.pid) continue;
    try {
      if (processesNaming([readFileSync(`/proc/${name}/cmdline`, "utf8").split("\0").join(" ")], [app, localDataFolder], { windows: false }) > 0) pids.push(Number(name));
    } catch {
      // It exited while the list was read.
    }
  }
  return pids;
}
/** On Linux, the keys this process can see (/proc/keys) whose description names the build's identifier: their ids, in decimal as keyctl takes them. */
function keysNamingTheIdentifier() {
  let text = "";
  try {
    text = readFileSync("/proc/keys", "utf8");
  } catch {
    return [];
  }
  const ids = [];
  for (const line of text.split("\n")) {
    const fields = line.trim().split(/\s+/);
    // <id> <flags> <usage> <timeout> <permissions> <uid> <gid> <type> <description>: <summary>; the description has colons of its own.
    if (fields.length < 9) continue;
    // A key revoked, dead, negative or invalidated (keyctl invalidate, until the collector takes it) is no credential.
    if (/[RDNi]/.test(fields[1])) continue;
    const description = fields.slice(8).join(" ").replace(/: [^:]*$/, "");
    // /proc/keys gives the id in hexadecimal; keyctl reads a bare number as decimal.
    if (namesIdentifier(description, IDENTIFIER)) ids.push(String(Number.parseInt(fields[0], 16)));
  }
  return ids;
}
/** A free port on loopback, for next start behind the recording proxy. */
const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
/** The environment of a PowerShell the check starts for the disk pass: PSModulePath left out, which one inherited from pwsh keeps Windows PowerShell from loading its own modules. */
const powerShellEnvironment = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== "PSMODULEPATH"));
/**
 * One action of scripts/disk-pass.ps1 on the state file (RemovePath, AddPath; 8ab's Suspend, Resume,
 * MountSecond, UnmountSecond): whether it worked, and its note (its last line, which says what it
 * did in counts and booleans).
 */
function diskPassAction(action) {
  const result = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", join(root, "scripts", "disk-pass.ps1"), "-Action", action, "-State", diskPassFile],
    { encoding: "utf8", timeout: 120_000, windowsHide: true, env: powerShellEnvironment() },
  );
  const last = (result.stdout ?? "").trim().split(/\r?\n/).filter(Boolean).pop() ?? "";
  return { ok: result.status === 0, note: result.error ? result.error.message : last.slice(0, 300) };
}
/** gate_probe.exe, which the shell's cargo test builds (src-tauri/examples/gate_probe.rs). */
const gateProbe = join(targetDirectory(join(root, "src-tauri")), "debug", "examples", windows ? "gate_probe.exe" : "gate_probe");
/** The protection reader's status of the app's places (gate_probe --app), TEMP as the app's launches have it in the disk pass; null when it gave none. */
function readGate(temp) {
  if (!existsSync(gateProbe)) throw new Error("gate_probe is not built (the shell's cargo test builds it, src-tauri/examples)");
  const result = spawnSync(gateProbe, ["--app", localDataFolder], { encoding: "utf8", timeout: 60_000, windowsHide: true, env: withVariable(withVariable({ ...process.env }, "TEMP", temp), "TMP", temp) });
  const line = (result.stdout ?? "").trim().split(/\r?\n/).pop() ?? "";
  return result.status === 0 ? gateReading(line) : null;
}

// ---- 8ab: the disk pass's protection rows (LM23-LM28) and their calibration, on Windows ----
/**
 * The calibration's build (PLAN-phase8 8w; encryption-gate.md §7.4): once, from a throwaway commit of
 * lane G's on 2.0/windows-check/p8-calibration-memory (never merged), whose shell reads
 * protection.CALIBRATION_VARIABLE and protection.CALIBRATION_ARGUMENTS and which sets this to true:
 * the run then checks the calibration's own rows (protection.calibrationChecksOf) and skips the rest.
 */
const CALIBRATION_BUILD = false;
if (CALIBRATION_BUILD && server === "local" && step) for (const name of protection.calibrationChecksOf(step)) ofThisMode.add(name);
/**
 * Why 8w's sign-in rows through the form (LM3, LM4, LM5, LM9, LM12) run on Windows only: they follow
 * the app as 8p's rows do, and read its credentials through the Win32 tool.
 */
const SIGN_IN_ATTACHED =
  "8w's sign-in rows follow the app as 8p's do: attached sessions only (K8, WebView2's DevTools port), and LM9 and LM12 launch the app again on its folder; WebKitGTK has no origin-private file system either, so a signed-in start shows its unsupported screen";
/** The picture the rows' members are given: a size of its own, so that the one drawn is told from any other. */
const ROW_PICTURE = Object.freeze({ width: 6, height: 5 });
/**
 * The member's picture (arguments[0], its id) drawn by the page through the shell's image scheme at a
 * version (arguments[1]) not drawn before, so the shell fetches it from the server's bearer route: the
 * outcome ("load", "error", or "none" after 15 s), its size and the time it took.
 */
const PICTURE_DRAW = `const image = document.createElement("img");
  image.alt = "";
  image.style.cssText = "position:fixed;left:0;top:0;width:8px;height:8px;opacity:0;pointer-events:none";
  const started = performance.now();
  const outcome = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve("none"), 15000);
    image.addEventListener("load", () => { clearTimeout(timer); resolve("load"); });
    image.addEventListener("error", () => { clearTimeout(timer); resolve("error"); });
    image.src = window.__TAURI_INTERNALS__.convertFileSrc("", "imagecache") + "server/api/avatars/" + arguments[0] + "?v=" + arguments[1];
    document.body.append(image);
  });
  const drawn = { outcome, width: image.naturalWidth, height: image.naturalHeight, ms: Math.round(performance.now() - started) };
  image.remove();
  return drawn;`;
/** How long the control waits for the copy's marker in the web folder's files (a writer's close puts it there). */
const MARK_FOUND_WITHIN = 15_000;
/** How long after the shell's crash its reports are looked for: Windows Error Reporting writes after the process has gone. */
const SHELL_REPORTS_AFTER = 10_000;
/** How long the calibration's wide scan may read, at most (wideScanVerdict fails one that stops unfinished). */
const WIDE_SCAN_FOR = 8 * 60_000;
/** The local steps' limit (the Desktop workflow's timeout-minutes, which desktop-workflow.test.ts holds), and what the check keeps for its own end. */
const LOCAL_STEP_LIMIT = 15 * 60_000;
const LOCAL_STEP_END = 60_000;
/**
 * What each row is expected to take at most in a run that goes as it should: its fixed waits in full,
 * a wait a good run may still reach at its limit (LM24's dump deletion, up to 2 minutes), and the
 * rest about doubled, with room to spare. Measured on Windows (each row's time is
 * printed, and 8w sets the steps' limits from those times): in the lane's run 50538638294, LM28 9 s,
 * LM23 30 s, LM27 21 s, LM25 24 s, LM26 89 s (65 s of it the stale reading's wait) and LM24 55 s (its
 * Memory dump gone after 5.1 s of the 2 minutes it may take); in run 50546667108, 8 s, 27 s, 19 s,
 * 21 s, 85 s and 50 s; in the calibration run 50530357965, LM23 29 s and LM24 56 s; in run
 * 50601239016, LM25 26 s, LM26 96 s and LM24 57 s. Since RV-E-B1, LM26 also waits for the line
 * under the page header, up to LINE_WITHIN (75 s; a good run reaches up to 8v's 60 s check), and
 * opens the account menu: 4 minutes. LM25 opens the app's page, the menu and the panel: a few
 * seconds within its 150. A row is begun only while the step's limit can hold this much of it; one
 * begun later could be cut by the step's limit, its outcome and the run's tally lost.
 */
const ROW_TAKES = Object.freeze({ lm28: 45_000, lm23: 90_000, lm27: 60_000, lm25: 150_000, lm26: 4 * 60_000, lm24: 210_000 });
/** The encryption notice's screen (src/platform/session-screens.ts) and its Continue. */
const NOTICE_KIND = "encryptionNotice";
const NOTICE_BUTTON = '[data-testid="start-continue"]';
/** The places a renderer's or the shell's crash reports reach outside the web folder: CrashDumps and the two Windows Error Reporting queues, each with the words that name it. */
const crashReportsAt = () => {
  const local = process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local");
  return [
    { path: join(local, "CrashDumps"), place: "CrashDumps" },
    { path: join(local, "Microsoft", "Windows", "WER"), place: "the account's WER queues" },
    { path: join(process.env.ProgramData ?? "C:\\ProgramData", "Microsoft", "Windows", "WER"), place: "the machine's WER queues" },
  ];
};
const crashReportPlaces = () => crashReportsAt().map((each) => each.path);
/**
 * The regular files under `folder` (never through a link), with a name `named` matches and, with
 * `since`, last written then or later; none when the folder is not there. A file that went as it
 * was read is not counted.
 * @param {string} folder
 * @param {{ named?: RegExp, since?: number, except?: string | null }} [options]
 */
function filesUnder(folder, { named = /./, since = null, except = null } = {}) {
  let count = 0;
  const skipped = except === null ? null : except.toLowerCase();
  const visit = (path) => {
    if (skipped !== null && path.toLowerCase() === skipped) return;
    let entries;
    try {
      entries = readdirSync(path, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(path, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.isFile() && named.test(entry.name)) {
        try {
          if (since === null || statSync(full).mtimeMs >= since) count += 1;
        } catch {
          // It went as it was read.
        }
      }
    }
  };
  visit(folder);
  return count;
}
/** Whether a link (or anything) is at `path`, without following it. @param {string} path */
const linkThere = (path) => {
  try {
    nodeFs.lstatSync(path);
    return true;
  } catch {
    return false;
  }
};
/**
 * How long LM23's menu field shows its misspelled word, focused and selected, before the menu opens:
 * Blink's spellchecker marks a field's text once it has been idle for a second (its cold mode), and
 * only a marked word asks the menu for the spelling group (RV-G2-B1).
 */
const MENU_WORD_MARKED_WITHIN = 2500;
/**
 * 8ab's rows' harness (native-check-local.d.mts, ProtectionContext), on Windows in the disk pass:
 * attached launches (K8) of the release shell, the page's writes through WebDriver, and the
 * machine read from outside. `parts` are local mode's own (runLocalMode): its reset, its calls into
 * the page, its reading of the start's outcome, the local server (its database, its recording, a
 * new synthetic member) and the disk pass's state; `base` the variables every launch gets (the
 * calibration's, in its build). The row's markers are made here, random per row (a reset begins
 * them again), and never printed: what a scan says is counts and names.
 */
function protectionHarness({ reset, inPage, invoke, outcomeNow, settledOutcome, localServer, diskPass, base = () => ({}) }) {
  /** The row's markers, its start, its member and the member's name (the session's marker). */
  let row = { started: Date.now(), markers: [], member: null, name: null };
  /** Every marker the run made, for the calibration's wide scan. */
  const made = [];
  /**
   * A new marker of the row's, named `name` in what the scans say; with `letters`, its hexadecimal
   * digits written as the letters a to p, a word no dictionary holds and no spellchecker skips for its
   * digits (LM23's misspelled word). @param {string} name @param {boolean} [letters]
   */
  const marker = (name, letters = false) => {
    const text = letters ? markerScan.newLetterMarker(name) : markerScan.newMarker(name);
    row.markers.push({ name, text });
    made.push({ name, text });
    return text;
  };
  /** The web folder web-folder.json names now (its id), or null. */
  const webFolder = () => {
    const found = folderInUse(memberDataFolder);
    return found.folder !== null && found.from === "web-folder.json" ? basename(dirname(found.folder)) : null;
  };
  /** A web folder's path, under the app's folder. @param {string} id */
  const webFolderPath = (id) => join(memberDataFolder, WEB_ROOT, id);
  /** The member's download folders, read once. */
  let downloads = null;
  const downloadFolders = () => (downloads ??= windowsDownloadFolders());
  const documents = () => join(process.env.USERPROFILE ?? homedir(), "Documents");
  /**
   * The places LM23 reads (its row text's list): the app's folder (every web folder), %APPDATA%\<identifier>, and, written since the row began,
   * Windows' spelling dictionaries (%APPDATA%\Microsoft\Spelling, where Add to dictionary writes a word: RV-G2-B1), %TEMP% and the launches' TEMP,
   * Downloads, CrashDumps, the WER queues and %SystemRoot%\Temp.
   */
  const places = () => {
    const since = row.started;
    return [
      { path: memberDataFolder, place: "the app's folder" },
      ...(process.env.APPDATA ? [{ path: join(process.env.APPDATA, IDENTIFIER), place: "%APPDATA%\\<identifier>" }] : []),
      ...(process.env.APPDATA ? [{ path: join(process.env.APPDATA, "Microsoft", "Spelling"), place: "%APPDATA%\\Microsoft\\Spelling", newerThan: since }] : []),
      { path: tmpdir(), place: "%TEMP%", newerThan: since, except: [scratch] },
      ...(launchTemp ? [{ path: launchTemp, place: "the launches' TEMP", newerThan: since }] : []),
      ...downloadFolders().map((path) => ({ path, place: "Downloads", newerThan: since })),
      ...crashReportsAt().map((each) => ({ ...each, newerThan: since })),
      { path: join(process.env.SystemRoot ?? "C:\\Windows", "Temp"), place: "%SystemRoot%\\Temp", newerThan: since },
    ];
  };
  /**
   * A scan's markers found, for Observed and VolumeScan. When something could not be read, each of
   * the `scanned` places is read again on its own, and those with something unreadable are named
   * (their words, never their paths), so that a run says where.
   */
  const markersOf = (scan, scanned = [], markers = []) => {
    let said = markerScan.describeScan(scan);
    if (scan.unreadable > 0 && scanned.length > 0 && markers.length > 0) {
      const where = scanned.map((place) => [place.place, markerScan.scanForMarkers([place], markers, { caseless: true }).unreadable]).filter(([, count]) => count > 0);
      if (where.length > 0) said += `; unreadable in ${where.map(([place, count]) => `${place} ${count}`).join(", ")}`;
    }
    return { found: Object.values(scan.byMarker).filter((files) => files > 0).length, of: scan.markers, unreadable: scan.unreadable, said };
  };
  const pictureFiles = async () => ({ private: filesUnder(privateFolder), tmp: filesUnder(join(cacheFolder, IMAGE_CACHE, "tmp")) });
  const hasSnapshot = async () => {
    const read = await win(["has-snapshot", IDENTIFIER, localServer.host()]).catch(() => null);
    return read !== null && typeof read.hasSnapshot === "boolean" ? read.hasSnapshot : null;
  };
  /** Whether a web view process of the app runs with the logging switch: null while the app runs and none of its web view's command lines can be read. */
  const loggingSwitch = () => {
    const exe = basename(app).toLowerCase();
    const lines = webViewCommandLines().filter((line) => line.toLowerCase().includes(exe));
    if (lines.length === 0) return session === null ? false : null;
    return lines.some((line) => /--enable-logging\b/i.test(line));
  };
  /** Ends the current session as a member ends it, its web view profile kept. */
  const close = async () => ({ exited: await endSession({ keepProfile: true }).catch(() => false) });
  /** Clicks the element `selector` selects, as a person clicks it. */
  const clickOn = async (selector) => {
    const element = await wd("POST", `/session/${session}/element`, { using: "css selector", value: selector });
    await wd("POST", `/session/${session}/element/${element[ELEMENT]}/click`, {});
  };
  /** Whether the protection panel shows (protection-line.tsx, protection-panel); null when the page could not be read. */
  const panelThere = async () => {
    const read = await inPage(`return document.querySelector('[data-testid="protection-panel"]') !== null;`).catch(() => null);
    return read?.ok && typeof read.value === "boolean" ? read.value : null;
  };
  /** The panel's reason, removed and removed paragraph's words (protection-line.tsx), or null with no panel. Words as Playwright's toHaveText reads them: white space run together. */
  const readPanel = async () => {
    const read = await inPage(`const panel = document.querySelector('[data-testid="protection-panel"]');
      if (!panel) return null;
      const removed = panel.querySelector('[data-testid="protection-removed"]');
      return { reason: panel.getAttribute("data-reason"), removed: panel.getAttribute("data-removed"), removedText: removed ? removed.textContent.replace(/\\s+/g, " ").trim() : null };`).catch(() => null);
    return read?.ok && read.value ? read.value : null;
  };
  /** A line of the page (`selector`): its `attribute` and its words (white space run together), or null when it is not there. */
  const readLine = async (selector, attribute) => {
    const read = await inPage(`const line = document.querySelector(arguments[0]); return line ? { value: line.getAttribute(arguments[1]), text: line.textContent.replace(/\\s+/g, " ").trim() } : null;`, [selector, attribute]).catch(() => null);
    return read?.ok && read.value ? read.value : null;
  };
  /**
   * The account menu opened as a member opens it (LM13's way, menuSignOut): the trigger that shows,
   * marked for WebDriver and clicked; whether the menu then showed (it stays hidden until placed).
   */
  const openAccountMenu = async () => {
    try {
      const shown = await until(
        "the account menu's trigger",
        async () =>
          (
            await inPage(`const trigger = [...document.querySelectorAll('[data-testid="account-menu-button"]')].find((button) => button.getClientRects().length > 0);
          if (trigger) trigger.setAttribute("data-native-check", "account-menu");
          return Boolean(trigger);`)
          ).value === true,
        MENU_SHOWS_WITHIN,
      ).catch(() => false);
      if (!shown) return false;
      await clickOn('[data-native-check="account-menu"]');
      return await until(
        "the account menu",
        async () => (await inPage(`const menu = document.querySelector('[data-testid="account-menu"]'); return menu !== null && getComputedStyle(menu).visibility === "visible";`)).value === true,
        PANEL_SHOWS_WITHIN,
      ).catch(() => false);
    } catch {
      return false;
    }
  };
  /** The app's origin, as the page has it. */
  const origin = async () => (await inPage("return location.origin;")).value;
  /** Where a start left the window, as the rows read it. */
  const openedOf = (outcome) => (outcome === null ? null : { path: outcome.path, screen: outcome.screen, opened: protection.appOpened(outcome) });
  /** The .dmp files under the app's folder; with `web`, those inside that web folder, or outside it. */
  const dumpsIn = (folder, since = null) => filesUnder(folder, { named: /\.dmp$/i, since });
  /** The crash files written since `since` outside the web folder `id`: .dmp in the app's folder, and any in CrashDumps, the WER queues and both TEMPs. */
  const outsideDumps = (id, since) =>
    filesUnder(memberDataFolder, { named: /\.dmp$/i, since, except: id === null ? null : webFolderPath(id) }) +
    [...crashReportPlaces(), tmpdir(), ...(launchTemp ? [launchTemp] : [])].reduce((sum, folder) => sum + filesUnder(folder, { named: /\.(?:dmp|hdmp|mdmp)$/i, since }), 0);
  /** The member's picture, drawn by the page at a version not drawn before. */
  const picture = async () => {
    if (row.member === null) return { loaded: false, ms: null };
    const drawn = await inPage(PICTURE_DRAW, [row.member.id, String(randomInt(1, 2 ** 31))]).catch(() => null);
    const value = drawn?.ok ? drawn.value : null;
    return { loaded: value?.outcome === "load" && value.width === ROW_PICTURE.width && value.height === ROW_PICTURE.height, ms: value?.ms ?? null };
  };
  /** OPFS from a document of the origin that runs none of the app's script (the build's stylesheet, opened as a document): "written", or the error's name; null when it could not be tried. The window is taken back to the app's page. */
  const opfsOutside = async (text) => {
    const stylesheet = (await inPage(`return document.querySelector('link[rel="stylesheet"][href^="/assets/"]')?.getAttribute("href") ?? null;`).catch(() => null))?.value ?? null;
    if (stylesheet === null) return null;
    const at = await origin();
    try {
      await wd("POST", `/session/${session}/url`, { url: `${at}${stylesheet}` });
      await until("the stylesheet as a document", async () => (await inPage("return document.readyState === 'complete' ? location.pathname : null;")).value === stylesheet, 30_000);
      const tried = await inPage(
        `try { const root = await navigator.storage.getDirectory(); const handle = await root.getFileHandle("native-check-outside", { create: true });
          const writer = await handle.createWritable(); await writer.write(arguments[0]); await writer.close(); return "written"; }
        catch (error) { return error && error.name ? error.name : "error"; }`,
        [text],
      );
      return tried.ok ? tried.value : null;
    } catch {
      return null;
    } finally {
      await wd("POST", `/session/${session}/url`, { url: `${at}${protection.APP_PAGE}` }).catch(() => {});
      await settledOutcome();
    }
  };
  return {
    reset: async () => {
      const result = await reset();
      row = { started: Date.now(), markers: [], member: null, name: null };
      return result;
    },
    diskPass: async (action) => (diskPass() === null ? { ok: false, note: "no disk pass" } : diskPassAction(action)),
    launch: async ({ variables = {}, keep = false } = {}) => {
      try {
        if (session) await endSession({ keepProfile: keep });
        session = (await startSession({ keepProfile: keep, variables: { ...base(), ...variables } })).sessionId;
        await wd("POST", `/session/${session}/timeouts`, { script: 30000 });
        await until("the page", async () => (await inPage("return document.readyState === 'complete' && typeof window.__TAURI_INTERNALS__ === 'object';")).value, 60_000);
        return { attached: true, why: null };
      } catch (error) {
        return { attached: false, why: attachError(error) };
      }
    },
    status: async () => {
      const read = await invoke("session_status").catch(() => null);
      return read?.ok ? protection.protectionOf(read.value) : null;
    },
    waitStatus: async (test, within) => {
      const started = Date.now();
      for (;;) {
        const read = await invoke("session_status").catch(() => null);
        const now = read?.ok ? protection.protectionOf(read.value) : null;
        if (now !== null && test(now)) return { status: now, ms: Date.now() - started };
        if (Date.now() - started >= within) return { status: now, ms: null };
        await sleep(250);
      }
    },
    // A new member: its display name the row's session marker, a picture of its own; signed in through sign_in, its password passed apart from the script.
    signIn: async () => {
      const member = await localServer.member();
      row.member = member;
      row.name = marker("name");
      row.markers.push({ name: "username", text: member.username });
      const sql = localServer.sql();
      await sql`UPDATE users SET display_name = ${row.name} WHERE id = ${member.id}`;
      await sql`UPDATE players SET display_name = ${row.name} WHERE id = ${member.playerId}`;
      const avatar = png(ROW_PICTURE.width, ROW_PICTURE.height, [randomInt(256), randomInt(256), randomInt(256)]);
      await sql`INSERT INTO user_avatars (user_id, content_type, data) VALUES (${member.id}, 'image/png', ${avatar})`;
      const answer = await inPage(
        `try { const reply = await window.__TAURI_INTERNALS__.invoke("sign_in", arguments[0]); return { status: typeof reply?.status === "number" ? reply.status : null, kind: null }; }
        catch (error) { return { status: null, kind: error && typeof error === "object" && typeof error.kind === "string" ? error.kind : "unknown" }; }`,
        [{ attempt: randomUUID(), username: member.username, password: member.password }],
      ).catch(() => null);
      return answer?.ok && answer.value ? answer.value : { status: null, kind: null };
    },
    openApp: async () => {
      try {
        await wd("POST", `/session/${session}/url`, { url: `${await origin()}${protection.APP_PAGE}` });
        return openedOf(await settledOutcome());
      } catch {
        return null;
      }
    },
    continueNotice: async () => {
      try {
        const button = (await wd("POST", `/session/${session}/element`, { using: "css selector", value: NOTICE_BUTTON }))[ELEMENT];
        await wd("POST", `/session/${session}/element/${button}/click`, {});
        // The notice stays while the copy is made: what follows it is settled on once it has gone.
        await until("the encryption notice to go", async () => {
          const now = await outcomeNow();
          return now !== null && now.screen !== NOTICE_KIND ? now : null;
        }, 60_000).catch(() => null);
        return openedOf(await settledOutcome());
      } catch {
        return null;
      }
    },
    writeMarkers: async () => {
      const texts = Object.fromEntries(protection.STORE_MARKERS.map((store) => [store, marker(store)]));
      const opfs = marker("opfs");
      const written = await inPage(
        `const [texts, opfs, name] = arguments;
        const stores = {};
        try { localStorage.setItem("native-check", texts.local); stores.local = localStorage.getItem("native-check") === texts.local; } catch { stores.local = false; }
        try { sessionStorage.setItem("native-check", texts.sessionstore); stores.sessionstore = sessionStorage.getItem("native-check") === texts.sessionstore; } catch { stores.sessionstore = false; }
        stores.indexed = await new Promise((resolve) => {
          try {
            const open = indexedDB.open("native-check", 1);
            open.onupgradeneeded = () => open.result.createObjectStore("marks");
            open.onerror = () => resolve(false);
            open.onsuccess = () => {
              const db = open.result;
              const tx = db.transaction("marks", "readwrite");
              tx.objectStore("marks").put(texts.indexed, "mark");
              tx.oncomplete = () => { db.close(); resolve(true); };
              tx.onerror = () => { db.close(); resolve(false); };
            };
          } catch { resolve(false); }
        });
        try { const cache = await caches.open("native-check"); await cache.put(new Request("/native-check-mark"), new Response(texts.cache)); stores.cache = (await (await cache.match("/native-check-mark"))?.text()) === texts.cache; } catch { stores.cache = false; }
        let opfsPage;
        try { const root = await navigator.storage.getDirectory(); const handle = await root.getFileHandle("native-check-page", { create: true });
          const writer = await handle.createWritable(); await writer.write(opfs); await writer.close(); opfsPage = "written"; }
        catch (error) { opfsPage = error && error.name ? error.name : "error"; }
        return { stores, name: name !== null && document.documentElement.outerHTML.includes(name), opfsPage };`,
        [texts, opfs, row.name],
      ).catch(() => null);
      const value = written?.ok ? written.value : null;
      return {
        stores: value?.stores ?? Object.fromEntries(protection.STORE_MARKERS.map((store) => [store, false])),
        name: value?.name === true,
        opfsPage: value?.opfsPage ?? null,
        opfsOutside: await opfsOutside(opfs),
      };
    },
    markCopy: async () => {
      const text = marker("copy");
      const written = await inPage(
        `try { const root = await navigator.storage.getDirectory(); const copy = await root.getDirectoryHandle(arguments[0]);
          const handle = await copy.getFileHandle("native-check-mark", { create: true }); const writer = await handle.createWritable();
          await writer.write(arguments[1]); await writer.close(); return true; } catch { return false; }`,
        [copyNames(root).copy, text],
      ).catch(() => null);
      if (!(written?.ok && written.value === true)) return { written: false, found: false };
      const id = webFolder();
      if (id === null) return { written: true, found: false };
      const end = Date.now() + MARK_FOUND_WITHIN;
      for (;;) {
        const scan = markerScan.scanForMarkers([{ path: webFolderPath(id), place: "the web folder" }], [{ name: "copy", text }], { caseless: true });
        if ((scan.byMarker.copy ?? 0) > 0) return { written: true, found: true };
        if (Date.now() >= end) return { written: true, found: false };
        await sleep(1000);
      }
    },
    copyOnDisk: async ({ page }) => {
      const id = webFolder();
      const pass = diskPass();
      const fileSystem = id !== null && foldersNamed([webFolderPath(id)], "File System", { caseless: true }).found > 0;
      const onVolume = id !== null && pass !== null && foldersNamed([join(`${pass.letter}:\\`, WEB_ROOT, id)], "File System", { caseless: true }).found > 0;
      let copy = null;
      if (page) {
        const read = await inPage(`try { const root = await navigator.storage.getDirectory(); for await (const name of root.keys()) if (name === arguments[0]) return true; return false; } catch { return null; }`, [copyNames(root).copy]).catch(
          () => null,
        );
        copy = read?.ok && typeof read.value === "boolean" ? read.value : null;
      }
      return { fileSystem, copy, onVolume };
    },
    picture,
    pictureFiles,
    hasSnapshot,
    // The shell takes only the browser's action away from these keys (IsBrowserAcceleratorKeyEnabled),
    // so the page still receives them: its keydown events for them are counted (never their text), to
    // tell keys that reached the web view from keys that never did.
    keys: async () => {
      if (!attachedLaunch?.root) return null;
      await inPage(
        `window.__nativeCheckKeys = 0; if (!window.__nativeCheckKeysOn) { window.__nativeCheckKeysOn = true; window.addEventListener("keydown", (event) => { const key = String(event.key).toLowerCase(); if (event.ctrlKey && !event.altKey && (key === "s" || key === "p")) window.__nativeCheckKeys += 1; }, true); } return true;`,
      ).catch(() => null);
      const sent = await win(["keys", identity(attachedLaunch.root), IDENTIFIER, "ctrl+s", "ctrl+p", "ctrl+shift+s"], { timeout: 60_000 }).catch((error) => {
        info(`the keys were not sent: ${attachError(error)}`);
        return null;
      });
      if (sent === null) return null;
      await sleep(500);
      const page = await inPage(`return typeof window.__nativeCheckKeys === "number" ? window.__nativeCheckKeys : null;`).catch(() => null);
      return { ...sent, page: page?.ok && typeof page.value === "number" ? page.value : null };
    },
    // The shell keeps only editing commands (MENU_ITEMS_KEPT): over the page, with nothing editable
    // focused, the menu is empty, WebView2 shows none and nothing can be read (calibration run
    // 50530357965). A field of the check's own, focused first, gives it its editing items. It holds a
    // misspelled word, a marker of the row's in letters only, selected, with time for the spellchecker
    // to mark it: a menu that kept the spelling group would show its suggestions and Add to dictionary
    // (RV-G2-B1), which the verdict fails on, and the after-exit scan looks for the word in Windows'
    // dictionaries too (places). The page's contextmenu events are counted, to tell a menu asked for
    // from a key that never arrived: run 50538638294 read no item with the field focused, and in run
    // 50546667108 the page received the three keys and the menu's request, and still no item was read
    // through Active Accessibility. The tool then reads the menu's window through UI Automation.
    menu: async () => {
      if (!attachedLaunch?.root) return null;
      const word = marker("menu", true);
      const focused = await inPage(
        `const field = document.createElement("textarea"); field.dataset.nativeCheck = "menu"; field.spellcheck = true; field.value = arguments[0]; field.style.position = "fixed"; field.style.left = "16px"; field.style.top = "16px"; document.body.append(field); window.__nativeCheckMenus = 0; if (!window.__nativeCheckMenusOn) { window.__nativeCheckMenusOn = true; window.addEventListener("contextmenu", () => { window.__nativeCheckMenus += 1; }, true); } field.focus(); field.setSelectionRange(0, field.value.length); return document.activeElement === field;`,
        [word],
      ).catch(() => null);
      if (focused?.value !== true) info("the context menu: no field of the check's own could be focused, so it opens over the page");
      else await sleep(MENU_WORD_MARKED_WITHIN);
      try {
        const opened = await win(["menu", identity(attachedLaunch.root), IDENTIFIER, 3000], { timeout: 60_000 }).catch((error) => {
          info(`the context menu was not opened: ${attachError(error)}`);
          return null;
        });
        if (opened === null) return null;
        const requested = await inPage(`return typeof window.__nativeCheckMenus === "number" ? window.__nativeCheckMenus > 0 : null;`).catch(() => null);
        return { ...opened, requested: requested?.ok && typeof requested.value === "boolean" ? requested.value : null };
      } finally {
        await inPage(`for (const field of document.querySelectorAll('textarea[data-native-check="menu"]')) field.remove(); return true;`).catch(() => null);
      }
    },
    // web-folder.json claimed for the row's member once its app has ended, as 8p's sign-in will write
    // the claim (claimedState, N14's way): until 8p a sign-in claims nothing, and the next start then
    // ends the record and condemns no owned folder (start row 7; run 50538638294). A folder that
    // already names an owner is the sign-in's, and is left as it is. The owner is never printed.
    claimFolder: async () => {
      const file = join(memberDataFolder, WEB_FOLDER_STATE);
      const text = readText(file);
      if (text === null || row.member === null) return { planted: false, owned: null };
      let owned = null;
      try {
        const owner = JSON.parse(text)?.owner;
        owned = typeof owner === "string" ? true : owner === null ? false : null;
      } catch {
        owned = null;
      }
      if (owned !== false) return { planted: false, owned };
      const claim = claimedState(text, ownerTag(row.member.id));
      if (claim === null) return { planted: false, owned: false };
      writeFileSync(file, claim);
      return { planted: true, owned: false };
    },
    observe: async () => {
      const scanned = places();
      const scan = row.markers.length > 0 ? markerScan.scanForMarkers(scanned, row.markers, { caseless: true }) : null;
      return {
        markers: scan === null ? { found: 0, of: 0, unreadable: 0, said: "no marker was written, none looked for" } : markersOf(scan, scanned, row.markers),
        pictures: await pictureFiles(),
        snapshot: await hasSnapshot(),
        logs: { files: filesUnder(memberDataFolder, { named: /^(?:chrome_)?debug\.log$/i }), flagged: loggingSwitch() },
        userFiles: [...downloadFolders(), documents()].reduce((sum, folder) => sum + filesUnder(folder, { since: row.started }), 0),
        dumps: dumpsIn(memberDataFolder),
      };
    },
    webFolder,
    folderThere: (folder) => existsSync(webFolderPath(folder)),
    folderGone: async (folder, within) => {
      const started = Date.now();
      while (existsSync(webFolderPath(folder)) && Date.now() - started < within) await sleep(500);
      return { gone: !existsSync(webFolderPath(folder)), ms: Date.now() - started };
    },
    quiet: async (ms) => {
      const started = Date.now();
      for (let stretch = 0; stretch < 2; stretch += 1) {
        const from = localServer.requests().length;
        const end = Date.now() + ms;
        let asked = false;
        while (!asked && Date.now() < end) {
          await sleep(1000);
          asked = localServer.requests().length !== from;
        }
        if (!asked) return { quiet: true, ms: Date.now() - started };
      }
      return { quiet: false, ms: Date.now() - started };
    },
    crashPage: async ({ until: wanted, within }) => {
      const id = webFolder();
      const port = attachedLaunch?.port ?? null;
      const started = Date.now();
      const crash = port === null ? { crashed: false, why: "no DevTools port for the launch" } : await cdpCrashPage(port, { origin: await origin().catch(() => APP_ORIGIN_WINDOWS) });
      if (!crash.crashed) {
        info(`a renderer crash was not made: ${crash.why}`);
        return { crashed: false, appeared: null, gone: null, inside: 0, outside: 0 };
      }
      const watched = await protection.watchCrash({ count: () => (id === null ? 0 : dumpsIn(webFolderPath(id))) }, { until: wanted, within });
      return { crashed: true, appeared: watched.appeared, gone: watched.gone, inside: watched.most, outside: outsideDumps(id, started) };
    },
    crashShell: async () => {
      const launch = attachedLaunch;
      if (!launch?.root) return { started: false, exited: false, files: 0, marker: false };
      const started = Date.now();
      const crash = await win(["crash-thread", identity(launch.root), app], { timeout: 60_000 }).catch(() => null);
      if (!crash?.started) return { started: false, exited: false, files: 0, marker: false };
      await sleep(SHELL_REPORTS_AFTER);
      const files = crashReportPlaces().reduce((sum, folder) => sum + filesUnder(folder, { since: started }), 0);
      const scan = row.markers.length > 0 ? markerScan.scanForMarkers(crashReportsAt().map((each) => ({ ...each, newerThan: started })), row.markers, { caseless: true }) : null;
      return { started: true, exited: crash.exited === true, files, marker: scan !== null && Object.values(scan.byMarker).some((count) => count > 0) };
    },
    // The copy's marker on the VHDX's files (LM25: found nowhere once the folder was removed).
    scanVolume: async () => {
      const pass = diskPass();
      const copies = row.markers.filter((each) => each.name === "copy");
      if (pass === null || copies.length === 0) return { found: 0, files: 0, unreadable: 0, said: pass === null ? "no disk pass" : "no copy marker was written" };
      const volume = `${pass.letter}:\\`;
      const scanned = [{ path: volume, place: "the VHDX", except: [join(volume, VOLUME_SYSTEM_FOLDER)] }];
      // Once the app has closed, a file the scan cannot read may hold the marker: it reads again while one stays unread, 10 s at most (RV-X-A7).
      const { scan } = await markerScan.scanAfterExit(() => markerScan.scanForMarkers(scanned, copies, { caseless: true }), { sleep });
      const read = markersOf(scan, scanned, copies);
      return { found: read.found, files: scan.files, unreadable: scan.unreadable, said: read.said };
    },
    gateCase: async (name, phase) => {
      if (name === "second") return diskPass() === null ? { ok: false, note: "no disk pass" } : diskPassAction(phase === "set" ? "MountSecond" : "UnmountSecond");
      const folder = name === "junction" ? "C:\\gate-j" : "C:\\gate-t";
      const link = join(memberDataFolder, IMAGE_CACHE);
      try {
        if (phase === "set") {
          nodeFs.mkdirSync(folder, { recursive: true });
          if (name === "temp") return { ok: true, note: "TEMP and TMP a folder on drive C", variables: { TEMP: folder, TMP: folder } };
          nodeFs.symlinkSync(folder, link, "junction");
          return { ok: true, note: "the image cache a junction to a folder on drive C" };
        }
        // The junction itself, never what it points to (a link that is not there is nothing to undo).
        if (name === "junction" && linkThere(link)) nodeFs.rmdirSync(link);
        nodeFs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
        return { ok: true, note: "undone" };
      } catch (error) {
        return { ok: false, note: fileError(error) };
      }
    },
    // LM25 (RV-E-B1): the panel looked for in the launch's own document once its start settled, where
    // it would open by itself (§5.3), and on the app's page opened at its address (a new document,
    // whose start could open it again); then the account menu opened, its Memory line read and
    // clicked, and the panel it opened read once its own reading of the status has come. What is read
    // is the app's own words, compared by the row; nothing of them is printed.
    protectionPanel: async () => {
      /** @type {import("./native-check-local.d.mts").ProtectionShown} */
      const shown = { opened: null, before: null, menu: false, line: null, panel: null };
      try {
        const first = (await settledOutcome()) === null ? null : await panelThere();
        await wd("POST", `/session/${session}/url`, { url: `${await origin()}${protection.APP_PAGE}` });
        shown.opened = openedOf(await settledOutcome());
        const here = await panelThere();
        shown.before = first === null || here === null ? null : first || here;
        if (!shown.opened?.opened) return shown;
        shown.menu = await openAccountMenu();
        if (!shown.menu) return shown;
        const line = await readLine('[data-testid="account-menu"] [data-testid="protection-line"]', "data-reason");
        shown.line = line === null ? null : { reason: line.value, text: line.text };
        if (shown.line === null) return shown;
        await clickOn('[data-testid="account-menu"] [data-testid="protection-line"]');
        if (await until("the protection panel", async () => (await readPanel()) !== null, PANEL_SHOWS_WITHIN).catch(() => false)) {
          // The panel reads the status again as it opens (openProtectionPanel): its text once that reading has come.
          await sleep(PANEL_READ_SETTLES);
          shown.panel = await readPanel();
        }
      } catch {
        // What was read stays; the rest is said as not read.
      }
      return shown;
    },
    // LM26 (RV-E-B1): the line under the page header waited for, `within` at most, from native's
    // `changed` (the row asks at once): the page reads the status at 8v's next check, every 60 s while
    // its document is visible, which is read too. Then the account menu's line, and the menu closed.
    changedLine: async (within) => {
      const started = Date.now();
      const visibility = await inPage("return document.visibilityState;").catch(() => null);
      /** @type {import("./native-check-local.d.mts").ChangedShown} */
      const shown = { visible: visibility?.ok && typeof visibility.value === "string" ? visibility.value === "visible" : null, header: null, menu: false, inMenu: null };
      for (;;) {
        const line = await readLine('[data-testid="protection-changed"]', "data-change");
        if (line !== null) {
          shown.header = { change: line.value, text: line.text, ms: Date.now() - started };
          break;
        }
        if (Date.now() - started >= within) break;
        await sleep(500);
      }
      shown.menu = await openAccountMenu();
      if (shown.menu) {
        const line = await readLine('[data-testid="account-menu"] [data-testid="protection-menu-changed"]', "data-change");
        shown.inMenu = line === null ? null : { change: line.value, text: line.text };
        // Closed as a member closes it: Escape (menu.tsx, onMenuKeyDown).
        await inPage(`const menu = document.querySelector('[data-testid="account-menu"]'); if (menu) menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); return true;`).catch(() => null);
      }
      return shown;
    },
    close,
    // The calibration's own reads (the throwaway build's run only).
    made: () => made,
    rowMarkers: () => row.markers,
    places,
    dumpsInApp: () => dumpsIn(memberDataFolder),
    outsideDumps: (since) => outsideDumps(webFolder(), since),
  };
}
/** A scan's holders with the account's name taken out of their paths. @param {Record<string, { place: string, path: string }[]>} holders */
function maskedHolders(holders) {
  const account = process.env.USERNAME ?? "";
  const mask = (path) => (account.length >= 3 ? path.replace(new RegExp(account.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "%USERNAME%") : path);
  return Object.fromEntries(Object.entries(holders).map(([name, files]) => [name, files.map((file) => ({ place: file.place, path: mask(file.path) }))]));
}
/**
 * 8ab's rows in local mode B (native-check-local.mjs: LM28, LM23, LM27, LM25, LM26, LM24 in this
 * order, LM27 after LM23), each from a reset of its own, in the disk pass on Windows. A row is begun
 * only while the step's limit can hold it (ROW_TAKES); one that cannot is failed as not run, with
 * why. How long each took is said, for 8w's step limits.
 */
async function runProtectionRows(harness, decide, inDiskPass) {
  const rows = [
    ["lm28", protection.lm28],
    ["lm23", protection.lm23],
    ["lm27", protection.lm27],
    ["lm25", protection.lm25],
    ["lm26", protection.lm26],
    ["lm24", protection.lm24],
  ];
  if (!windows || !inDiskPass) {
    const why = windows ? "no --disk-pass state: disk-pass.ps1 makes the volume, in the Desktop workflow's dispatch-only steps" : "the disk pass is Windows' (a BitLocker volume mounted at the app's folder), in the Desktop workflow's dispatch-only steps";
    for (const [id] of rows) skip(LOCAL_CHECKS[id].name, why);
    return;
  }
  for (const [id, run] of rows) {
    const name = LOCAL_CHECKS[id].name;
    const into = process.uptime() * 1000;
    if (into + ROW_TAKES[id] > LOCAL_STEP_LIMIT - LOCAL_STEP_END) {
      record(name, false, `not run: ${(into / 60_000).toFixed(1)} minutes into the step, it may take ${ROW_TAKES[id] / 60_000} more, past the step's ${LOCAL_STEP_LIMIT / 60_000} (8w sets the steps' limits)`);
      continue;
    }
    const began = Date.now();
    try {
      decide(name, await run(harness));
    } catch (error) {
      failUndecided([name], error);
    }
    info(`${id.toUpperCase()} took ${Math.round((Date.now() - began) / 1000)} s`);
  }
}
/**
 * C1 (the calibration, step A): with everything off (the throwaway build's "off") in Memory, the
 * access path removed: a member signed in, the page's markers written, a renderer crash whose dump
 * must stay; the app closed; the dumps counted and the file that held each marker named
 * (protection.calibrationOffVerdict).
 */
async function calibrationOff(harness) {
  const cleared = await harness.reset();
  if (!cleared.ok) return { status: "fail", detail: `the reset: ${describeReset(cleared)}` };
  const seen = { removed: await harness.diskPass("RemovePath"), launched: null, status: null, signedIn: null, written: null, crash: null, closed: null, holders: null, dumps: null };
  if (!seen.removed.ok) return protection.calibrationOffVerdict(seen);
  seen.launched = await harness.launch({ variables: { [protection.CALIBRATION_VARIABLE]: "off" } });
  if (seen.launched.attached) {
    seen.status = await harness.status();
    seen.signedIn = await harness.signIn();
    if (seen.signedIn.status === 200 && (await harness.openApp())?.opened) seen.written = await harness.writeMarkers();
    seen.crash = await harness.crashPage({ until: "stays", within: protection.CRASH_STAYS_FOR });
  }
  seen.closed = await harness.close();
  seen.dumps = harness.dumpsInApp();
  if (harness.rowMarkers().length > 0) seen.holders = maskedHolders(markerScan.scanForMarkers(harness.places(), harness.rowMarkers(), { caseless: true, holders: true }).holders ?? {});
  return protection.calibrationOffVerdict(seen);
}
/**
 * The crash switches (the calibration, step A): each launch with everything off and its switch
 * (CALIBRATION_ARGUMENTS), a renderer crash, a dump anywhere counted, and whether the app still ran.
 */
async function calibrationSwitches(harness) {
  const seen = [];
  for (const name of protection.CRASH_SWITCHES) {
    const each = { name, launched: null, crash: null, dumps: null, alive: null };
    seen.push(each);
    const cleared = await harness.reset();
    if (!cleared.ok) {
      each.launched = { attached: false, why: `the reset: ${describeReset(cleared)}` };
      continue;
    }
    each.launched = await harness.launch({ variables: { [protection.CALIBRATION_VARIABLE]: "off", [protection.CALIBRATION_ARGUMENTS]: name } });
    if (each.launched.attached) {
      const root = attachedLaunch?.root ?? null;
      each.crash = await harness.crashPage({ until: "stays", within: protection.CRASH_STAYS_FOR });
      each.dumps = each.crash.crashed ? each.crash.inside + each.crash.outside : null;
      const running = root === null ? null : await appProcessesOnWindows().catch(() => null);
      each.alive = running === null ? null : running.some((process) => identity(process) === identity(root));
    }
    await harness.close();
  }
  return protection.calibrationSwitchesVerdict(seen);
}
/**
 * C2 (the calibration, step B): InPrivate off and its enforcement on (the throwaway build's
 * "enforce"), in Memory: the start blocked for protection (with no record, none: the block shows at
 * the sign-in), the sign-in refused as protection, and no sign-in sent
 * (protection.calibrationEnforcedVerdict). The access path is added back after it.
 */
async function calibrationEnforced(harness, requests) {
  const cleared = await harness.reset();
  if (!cleared.ok) return { status: "fail", detail: `the reset: ${describeReset(cleared)}` };
  const seen = { removed: await harness.diskPass("RemovePath"), launched: null, status: null, signedIn: null, sent: 0 };
  if (!seen.removed.ok) return protection.calibrationEnforcedVerdict(seen);
  try {
    seen.launched = await harness.launch({ variables: { [protection.CALIBRATION_VARIABLE]: "enforce" } });
    if (seen.launched.attached) {
      seen.status = await harness.status();
      const from = requests().length;
      seen.signedIn = await harness.signIn();
      seen.sent = requests()
        .slice(from)
        .filter((request) => request.method === "POST" && request.path === "/api/desktop/session").length;
    }
    await harness.close();
  } finally {
    await harness.reset();
    const added = await harness.diskPass("AddPath");
    if (!added.ok) info(`the access path was not added back after C2: ${added.note}`);
  }
  return protection.calibrationEnforcedVerdict(seen);
}
/**
 * The calibration's run, in place of local mode's own checks (CALIBRATION_BUILD; PLAN-phase8 8w,
 * encryption-gate.md §7.4), on Windows in the disk pass. Step A: C1, the crash switches, the access
 * path added back, then the wide scan: every file on C: and D: written since the step began
 * (markers are made after it), but the job's workspace and the local server's database, for every
 * marker the step made, its holders named. Step B: C2, then LM23 and LM24 with everything on (C3:
 * the build's "on"), the access path added back between them. Each check is decided, a failed one
 * with why.
 */
async function runCalibration(harness, { decide, inDiskPass, requests, dataDirectory }) {
  const checks = protection.CALIBRATION_CHECKS;
  const own = protection.calibrationChecksOf(step);
  if (!windows || !inDiskPass) {
    for (const name of own) record(name, false, "the calibration runs on Windows, in the disk pass");
    return;
  }
  const decided = async (name, run) => {
    try {
      decide(name, await run());
    } catch (error) {
      failUndecided([name], error);
    }
  };
  const stepBegan = Date.now() - process.uptime() * 1000;
  if (step === "A") {
    await decided(checks.off.name, () => calibrationOff(harness));
    await decided(checks.switches.name, () => calibrationSwitches(harness));
    await harness.reset();
    const added = await harness.diskPass("AddPath");
    if (!added.ok) info(`the access path was not added back after the switches: ${added.note}`);
    await decided(checks.wide.name, async () => {
      const markers = harness.made();
      if (markers.length === 0) return { status: "fail", detail: "no marker was made in this step: nothing to look for" };
      const except = [process.env.GITHUB_WORKSPACE, await dataDirectory()].filter((folder) => typeof folder === "string" && folder.length > 0);
      const deadline = Math.min(Date.now() + WIDE_SCAN_FOR, stepBegan + LOCAL_STEP_LIMIT - LOCAL_STEP_END);
      const scan = markerScan.scanForMarkers(
        ["C:\\", "D:\\"].map((path) => ({ path, place: path.slice(0, 2), newerThan: stepBegan, except })),
        markers,
        { caseless: true, holders: true, deadline },
      );
      return protection.wideScanVerdict({ files: scan.files, older: scan.older, unreadable: scan.unreadable, unfinished: scan.unfinished, holders: maskedHolders(scan.holders ?? {}) });
    });
  } else {
    await decided(checks.enforced.name, () => calibrationEnforced(harness, requests));
    await decided(LOCAL_CHECKS.lm23.name, () => protection.lm23(harness));
    await harness.reset();
    const added = await harness.diskPass("AddPath");
    if (!added.ok) info(`the access path was not added back after LM23: ${added.note}`);
    await decided(LOCAL_CHECKS.lm24.name, () => protection.lm24(harness));
  }
  for (const name of own) if (!results.some((r) => r.name === name)) record(name, false, "no outcome: the calibration did not decide it");
}

/**
 * Local mode's run, in place of the synthetic checks, to the check's end: the local server started
 * with its recording proxy on the WebDriver build's own server and its four synthetic members
 * seeded; the step's checks (scripts/native-check-local.mjs); then everything the run made ended or
 * removed: the app's session and processes, and (once the first reset found nothing of a member's)
 * its data folder and the credentials naming its identifier; the server and its database. Never
 * returns: it exits with the run's outcome.
 */
async function runLocalMode() {
  /** @type {Awaited<ReturnType<typeof import("./local-server.mjs").startLocalServer>> | null} */
  let local = null;
  /** The synthetic accounts, by kind (local-server.mjs's six) and by a check's own key (their usernames and passwords never printed). */
  const members = {};
  let firstResetPassed = false;
  let diskPass = null;
  const deleteSession = async () => {
    if (!session) return;
    await wd("DELETE", `/session/${session}`, undefined, 30_000).catch(() => {});
    session = null;
  };
  /** A WebDriver call into the page, its arguments passed apart from the script (never inlined, never printed). */
  const inPage = (body, args = []) =>
    wd("POST", `/session/${session}/execute/async`, {
      script: `const done = arguments[arguments.length - 1];
        Promise.resolve().then(async () => { ${body} }).then(
          (value) => done({ ok: true, value: value === undefined ? null : value }),
          (error) => done({ ok: false, error: typeof error === "string" ? error : String(error && error.message ? error.message : error) }));`,
      args,
    });
  const invoke = (command, args = {}) => inPage(`return await window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)}, arguments[0]);`, [args]);
  /** The platform's side of a reset (native-check-local.mjs, reset). */
  const ops = {
    processes: async () => processesNaming(commandLinesOfOthers(), [app, localDataFolder], { windows }),
    endProcesses: async () => {
      if (windows) {
        await endSession();
        const launch = attachedLaunch;
        attachedLaunch = null;
        if (launch?.root) await endAttached(launch.root);
        await endAppsOnWindows(await appProcessesOnWindows().catch(() => []), "the app, at a reset");
        return;
      }
      await endSession();
      for (const signal of ["SIGTERM", "SIGKILL"]) {
        const pids = pidsNamingTheApp();
        for (const pid of pids) {
          try {
            process.kill(pid, signal);
          } catch {
            // It had exited.
          }
        }
        if (pids.length === 0 || (await allExited(pids))) break;
      }
    },
    // In the disk pass the folder is the mounted volume's root, which holds the launches' TEMP (LAUNCH_TEMP): kept, and emptied.
    folderThere: () => (diskPass ? folderHolds(localDataFolder, { temp: LAUNCH_TEMP }) : existsSync(localDataFolder)),
    clearFolder: async () => {
      if (diskPass) {
        const emptied = emptyFolder(localDataFolder, { temp: LAUNCH_TEMP });
        if (emptied.failed) info(`the reset could not remove ${emptied.failed} of the ${emptied.removed + emptied.failed} entries in the mounted folder`);
        mkdirSync(diskPass.temp, { recursive: true });
      } else rmSync(localDataFolder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
    credentials: async () => (windows ? Number((await win(["cred-count", IDENTIFIER])).count) : keysNamingTheIdentifier().length),
    deleteCredentials: async () => {
      if (windows) {
        const cleared = await win(["cred-clear", IDENTIFIER]);
        if (cleared.failed) info(`the reset could not delete ${cleared.failed} of the ${cleared.found} credential(s) naming the identifier`);
        return Number(cleared.deleted);
      }
      let deleted = 0;
      for (const id of keysNamingTheIdentifier()) if (spawnSync("keyctl", ["invalidate", id], { stdio: "ignore", timeout: 10_000 }).status === 0) deleted += 1;
      return deleted;
    },
    clearAuthFailures: async () => {
      const cleared = (await local.sql`DELETE FROM auth_failures`).count;
      const [row] = await local.sql`SELECT count(*)::int AS left FROM auth_failures`;
      return { cleared, left: Number(row.left) };
    },
  };
  /** LM0's harness (native-check-local.mjs, LocalContext). */
  const context = {
    // keepAuthFailures: LM20's reset at its end, which keeps the throttle's rows it counts.
    reset: async ({ keepAuthFailures = false } = {}) => {
      const result = await resetMachine(ops, { ci: inCi, first: !firstResetPassed, keepAuthFailures });
      if (result.ok) firstResetPassed = true;
      return result;
    },
    state: async () => ({
      processes: await ops.processes(),
      folder: ops.folderThere(),
      credentials: await ops.credentials(),
      authFailures: Number((await local.sql`SELECT count(*)::int AS n FROM auth_failures`)[0].n),
    }),
    start: async () => {
      session = (await startSession()).sessionId;
      await wd("POST", `/session/${session}/timeouts`, { script: 30000 });
      await until("the page", async () => (await inPage("return document.readyState === 'complete' && typeof window.__TAURI_INTERNALS__ === 'object';")).value, 60_000);
    },
    // /login opened at its address, as the release check's start checks open theirs: the release build's start goes to /public.
    login: () =>
      openLogin({
        opfs: async () => (await inPage(`return typeof navigator.storage?.getDirectory === "function";`)).value === true,
        open: async (path) => {
          const origin = (await inPage("return location.origin;")).value;
          await wd("POST", `/session/${session}/url`, { url: `${origin}${path}` });
        },
        read: async () => {
          const page = await inPage(`return { path: location.pathname, heading: document.querySelector("h1")?.textContent?.trim() || null };`);
          return page.ok ? page.value : null;
        },
        sleep,
      }),
    // Phase 8's sign_in takes the page's attempt id (K11), and its status names the session's state (8k).
    signInRefused: async () => {
      const answer = await invoke("sign_in", { attempt: randomUUID(), username: members.normal.username, password: `wrong-${randomBytes(12).toString("hex")}` });
      const after = await invoke("session_status");
      return { status: answer.ok && answer.value ? (answer.value.status ?? null) : null, signedIn: after.ok && after.value ? signedInOf(after.value) : null };
    },
    requests: () => local.requests(),
    plant: async () => {
      // Never the app's own entry, which it would read: a name of the check's, naming the identifier and the host as the app's do.
      const secret = randomBytes(18).toString("hex");
      const added = windows
        ? spawnSync("cmdkey", [`/generic:native-check-plant@127.0.0.1.${IDENTIFIER}`, "/user:native-check", `/pass:${secret}`], { stdio: "ignore", timeout: 30_000, windowsHide: true })
        : spawnSync("keyctl", ["add", "user", `keyring:native-check-plant@127.0.0.1@${IDENTIFIER}`, secret, "@s"], { stdio: "ignore", timeout: 10_000 });
      if (added.status !== 0) throw new Error(`the planted credential could not be added (${added.error ? added.error.message : `exit ${added.status}`})`);
      await local.sql`INSERT INTO auth_failures (key_hash, at) VALUES (${randomBytes(32).toString("hex")}, now())`;
    },
    end: async () => {
      await endSession();
    },
  };
  /** LM19's own web view folder (WEBVIEW2_USER_DATA_FOLDER), in the run's folder, removed as its launch ends. */
  const elsewhere = join(scratch, "lm19-web-view");
  /** LM19's harness (native-check-local.mjs, Lm19Context), on Windows. */
  const lm19Context = {
    reset: context.reset,
    // As startAttached launches, with WEBVIEW2_USER_DATA_FOLDER added: WebView2 then keeps its profile, and its DevTools port file, in EBWebView under that folder.
    startElsewhere: async () => {
      rmSync(elsewhere, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      mkdirSync(elsewhere, { recursive: true });
      const env = withVariable(attachEnvironment(process.env, refusingProxy), "WEBVIEW2_USER_DATA_FOLDER", elsewhere);
      const child = spawn(app, [], { env: launchTemp ? withVariable(withVariable(env, "TEMP", launchTemp), "TMP", launchTemp) : env, stdio: "ignore" });
      child.on("error", () => {});
      const root = child.pid === undefined ? null : await identifiedOnWindows(child.pid);
      attachedLaunch = { child, root };
      if (!root) return { attached: false, why: "the app did not start" };
      const found = await waitForPort({ where: () => ({ folder: join(elsewhere, BROWSER_FOLDER), from: "top-level" }), previous: null, gone: () => child.exitCode !== null });
      if (!found.ok) return { attached: false, why: attachError(found.why) };
      session = (await wd("POST", "/session", attachCapabilities(found.port), ATTACH_WITHIN)).sessionId;
      await wd("POST", `/session/${session}/timeouts`, { script: 30000 });
      await until("the page", async () => (await inPage("return document.readyState === 'complete' && typeof window.__TAURI_INTERNALS__ === 'object';")).value, 60_000);
      return { attached: true, why: null };
    },
    start: context.start,
    ownFolder: () => {
      const found = folderInUse(localDataFolder);
      return found.folder !== null && found.from === "web-folder.json" && existsSync(found.folder);
    },
    // The sign-in's error comes back by its kind (inPage's own catch says the message alone); the password is passed apart from the script, never printed.
    signIn: async () => {
      const answer = await inPage(
        `try { const reply = await window.__TAURI_INTERNALS__.invoke("sign_in", arguments[0]); return { status: typeof reply?.status === "number" ? reply.status : null, kind: null }; }
        catch (error) { return { status: null, kind: error && typeof error === "object" && typeof error.kind === "string" ? error.kind : "unknown" }; }`,
        [{ attempt: randomUUID(), username: members.normal.username, password: members.normal.password }],
      );
      return answer.ok && answer.value ? answer.value : { status: null, kind: null };
    },
    requests: () => local.requests(),
    end: async () => {
      await ops.endProcesses();
      try {
        rmSync(elsewhere, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      } catch (error) {
        info(`LM19's own web view folder was not removed (${fileError(error)})`);
      }
    },
  };
  // ---- 8p's identity checks (LM13-LM17, LM21-LM21c; native-check-local.mjs, IdentityContext), on Windows ----
  /** When the run began: LM17's %TEMP% scan reads only files written since. */
  const runStarted = Date.now();
  /** The record's and the pending end's credentials (src-tauri/src/secure.rs), for the local server's host. */
  const targetsOf = () => {
    const host = new URL(/** @type {NonNullable<typeof local>} */ (local).origin).host;
    return { main: `desktop-session:${IDENTIFIER}@${host}.UNIIVERSE`, pending: `desktop-session-end:${IDENTIFIER}@${host}.UNIIVERSE` };
  };
  /** The key of the member whose account id `userId` is (members' keys), or null. */
  const memberKey = (userId) => Object.entries(members).find(([, member]) => member.id === userId)?.[0] ?? null;
  /** The page's document is loaded and Tauri's IPC is there. */
  const ready = () => until("the page", async () => (await inPage("return document.readyState === 'complete' && typeof window.__TAURI_INTERNALS__ === 'object';")).value, 60_000);
  /** The app to attach to next (after a restart, or a launch that was not attached): an entry of appProcesses. */
  let attachTo = null;
  /** Each member's markers (newMarker): written through the page by writeMarkers, never printed. */
  const markersOf = new Map();
  /** The administrator's desktop session token (Node fetch), never printed. */
  let adminToken = null;
  /** The start's state as the page shows it: its path, its session screen (or stop screen), and whether it is still at work. */
  const readStart = async () => {
    const seen = await inPage(`const session = document.querySelector('[data-testid="start-session"]'); const stop = document.querySelector('[data-testid="start-stop"]');
      return { path: location.pathname, screen: session?.getAttribute("data-kind") ?? (stop ? "stop:" + (stop.getAttribute("data-reason") ?? "") : null),
        busy: document.readyState !== "complete" || !!document.querySelector('[data-testid="start-stage"]') };`).catch(() => null);
    return seen?.ok && seen.value ? seen.value : null;
  };
  /** The start's outcome once settled: the same reading twice, 750 ms apart, and no stage shown (60 s at most); null if it never settled. */
  const settledStart = async () => {
    let last = null;
    const settled = await until(
      "the start's outcome",
      async () => {
        const seen = await readStart();
        const same = seen !== null && !seen.busy && last !== null && last.path === seen.path && last.screen === seen.screen;
        last = seen;
        if (same) return seen;
        await sleep(750);
        return null;
      },
      60_000,
    ).catch(() => null);
    return settled ? { path: settled.path, screen: settled.screen } : null;
  };
  /** Clicks the element `selector` selects, as a person clicks it. */
  const click = async (selector) => {
    const element = await wd("POST", `/session/${session}/element`, { using: "css selector", value: selector });
    await wd("POST", `/session/${session}/element/${element[ELEMENT]}/click`, {});
  };
  /** Clears the field and types `text` into it, key by key (never printed). */
  const typeInto = async (selector, text) => {
    const field = await wd("POST", `/session/${session}/element`, { using: "css selector", value: selector });
    await wd("POST", `/session/${session}/element/${field[ELEMENT]}/clear`, {});
    await wd("POST", `/session/${session}/element/${field[ELEMENT]}/value`, { text });
  };
  /** Lets the current session go (its app has exited or restarted): the next one attaches to `next`. */
  const letGo = async (next = null) => {
    if (session) await wd("DELETE", `/session/${session}`, undefined, 30_000).catch(() => {});
    session = null;
    attachedLaunch = null;
    attachTo = next;
  };
  /** A restart as the checks compare it (awaitRestart's, without the process). */
  const restartSeen = (restart) => (restart ? { process: restart.process !== null, exited: restart.exited, ms: restart.ms } : null);
  /**
   * Where a marker may be after a session (LM17's places): the app's folder, %APPDATA%\<identifier>,
   * and %TEMP%'s files written since the run began, outside the check's own folder, as LM23's places
   * leave it (its stubs, its logs and the copies webData reads and deletes are the check's, not the
   * app's; RV-X-A7). In the disk pass the app's folder is the root of the volume mounted there, which
   * holds the launches' TEMP and the volume's SYSTEM-only folder, left out (appFolderPlace).
   */
  const everywhere = () => [
    appFolderPlace(localDataFolder, { mounted: diskPass !== null }),
    { place: "%APPDATA%\\<identifier>", path: join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), IDENTIFIER) },
    { place: "%TEMP%", path: tmpdir(), newerThan: runStarted, except: [scratch] },
    ...(launchTemp && !launchTemp.toLowerCase().startsWith(localDataFolder.toLowerCase()) ? [{ place: "the launches' TEMP", path: launchTemp, newerThan: runStarted }] : []),
  ];
  /** The status's fields the checks compare. */
  const readStatus = async () => {
    const answer = await invoke("session_status").catch(() => null);
    const value = answer?.ok && answer.value ? answer.value : null;
    return { state: typeof value?.state === "string" ? value.state : null, member: memberKey(value?.userId), notice: typeof value?.notice === "string" ? value.notice : null };
  };
  /** Whether the credential `target` is there (the Win32 tool's CredReadW): a boolean, never its value. */
  const credentialThere = async (target) => (await win(["cred-read", target])).present === true;
  /** The administrator's desktop session (Node fetch to next start itself, no Origin, the app's User-Agent): its token, made once. */
  const adminSession = async () => {
    if (adminToken) return adminToken;
    const answer = await fetch(`${local.serverOrigin}/api/desktop/session`, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": `UNIIVERSE-Desktop/${version}` },
      body: JSON.stringify({ username: members.admin.username, password: members.admin.password }),
      redirect: "manual",
      signal: AbortSignal.timeout(60_000),
    });
    const body = await answer.json().catch(() => null);
    adminToken = answer.status === 200 && typeof body?.token === "string" ? body.token : null;
    return adminToken;
  };
  /**
   * LM13-LM17 and LM21-LM21c's harness (native-check-local.mjs, IdentityContext), and LM22's
   * (CertificationContext: save, accountRow and closeWindow, at its end): Windows only, attached sessions (K8).
   */
  const changes = {
    reset: context.reset,
    launch: async ({ keep = false, restarts = false, cut = null } = {}) => {
      if (!restarts) {
        try {
          session = (await startSession({ keepProfile: keep, cut })).sessionId;
          await wd("POST", `/session/${session}/timeouts`, { script: 30000 });
          await ready();
          return { attached: true, why: null };
        } catch (error) {
          return { attached: false, why: attachError(error) };
        }
      }
      // A launch whose start restarts the app at once (an ended account): its process is watched, not attached.
      if (!keep) removeProfile("before a launch");
      const launch = await startAttached({ cut });
      if (!launch.root) return { attached: false, why: "the app did not start", restart: null };
      const first = { name: identity(launch.root), pid: launch.root.pid, process: launch.root };
      const restart = await awaitRestart([first]);
      attachedLaunch = restart.process ? null : launch;
      attachTo = restart.process ?? (restart.exited ? null : first);
      return { attached: false, why: null, restart: restartSeen(restart) };
    },
    attach: async () => {
      const target = attachTo;
      if (!target) return { attached: false, why: "no app runs to attach to" };
      try {
        const found = await waitForPort({ where: () => folderInUse(localDataFolder), previous: null, gone: async () => !(await appProcesses()).some((p) => p.name === target.name) });
        if (!found.ok) return { attached: false, why: attachError(found.why) };
        session = (await wd("POST", "/session", attachCapabilities(found.port), ATTACH_WITHIN)).sessionId;
        attachedLaunch = { child: null, root: target.process };
        attachTo = null;
        await wd("POST", `/session/${session}/timeouts`, { script: 30000 });
        await ready();
        return { attached: true, why: null };
      } catch (error) {
        return { attached: false, why: attachError(error) };
      }
    },
    // attempt: the page's attempt id for this sign-in (K11), as LM3 asks it of the shell again; a new one otherwise.
    signIn: async (key, { form = true, attempt = null } = {}) => {
      const member = members[key];
      if (!form) {
        const answer = await inPage(
          `try { const reply = await window.__TAURI_INTERNALS__.invoke("sign_in", arguments[0]); return { status: typeof reply?.status === "number" ? reply.status : null, kind: null, restarting: reply?.restarting === true }; }
          catch (error) { return { status: null, kind: error && typeof error === "object" && typeof error.kind === "string" ? error.kind : "unknown", restarting: false }; }`,
          [{ attempt: attempt ?? randomUUID(), username: member.username, password: member.password }],
        );
        return { ...(answer.ok && answer.value ? answer.value : { status: null, kind: null, restarting: false }), restart: null };
      }
      // The page's own form (8t): /login opened at its address, typed into as a person types, then its button.
      const origin = (await inPage("return location.origin;")).value;
      await wd("POST", `/session/${session}/url`, { url: `${origin}/login` });
      await until("the sign-in form", async () => (await inPage(`return document.querySelector('[data-testid="login-form"] #username') !== null;`)).value === true, 60_000);
      await inPage("window.__nativeCheckForm = true; return true;");
      // The form's sign-in takes its attempt id from the document's crypto.randomUUID (desktopLoginAction), as stub mode's N2 sets it.
      if (attempt !== null) {
        const set = await inPage("const id = arguments[0]; crypto.randomUUID = () => id; return crypto.randomUUID() === id;", [attempt]);
        if (!set.ok || set.value !== true) throw new Error("the form's attempt id could not be set in its document");
      }
      await typeInto("#username", member.username);
      await typeInto("#password", member.password);
      const before = await appProcesses();
      await click('[data-testid="login-form"] button[type="submit"]');
      // Then the app restarts (another member's folder, 8p), a new document loads (signed in), or the form's alert shows.
      const by = Date.now() + 60_000;
      while (Date.now() < by) {
        const now = await appProcesses();
        if (now.some((p) => !before.some((b) => b.name === p.name))) {
          const restart = await awaitRestart(before);
          await letGo(restart.process);
          return { status: 200, kind: null, restarting: true, restart: restartSeen(restart) };
        }
        // A window the restart is closing may leave the script unanswered: 5 s at most, then the processes are looked at again.
        const seen = await within(inPage(`return window.__nativeCheckForm === true ? (document.querySelector('[data-testid="login-error"]') ? "alert" : "form") : "loaded";`).catch(() => null), 5000, null);
        if (seen?.ok && seen.value === "alert") return { status: null, kind: "alert", restarting: false, restart: null };
        if (seen?.ok && seen.value === "loaded") {
          await ready();
          const status = await readStatus();
          return { status: status.state === "live" ? 200 : null, kind: status.state === "live" ? null : `state ${status.state ?? "not read"}`, restarting: false, restart: null };
        }
        await sleep(250);
      }
      return { status: null, kind: "no outcome within 60 s", restarting: false, restart: null };
    },
    notice: async () => {
      const outcome = await settledStart();
      if (outcome?.screen !== "encryptionNotice") return { shown: false, screen: outcome?.screen ?? null };
      await click('[data-testid="start-continue"]');
      await until("the notice to go", async () => {
        const seen = await readStart();
        return seen !== null && seen.screen !== "encryptionNotice";
      }, 30_000).catch(() => null);
      return { shown: true, screen: null };
    },
    status: readStatus,
    until: async (state, within) => {
      const by = Date.now() + within;
      for (;;) {
        if ((await readStatus()).state === state) return true;
        if (Date.now() >= by) return false;
        await sleep(500);
      }
    },
    signOut: async () => {
      const before = await appProcesses();
      const answer = await inPage(
        `try { const reply = await window.__TAURI_INTERNALS__.invoke("sign_out"); return { restarting: reply?.restarting === true }; }
        catch (error) { return { problem: error && typeof error === "object" && typeof error.kind === "string" ? error.kind : "unknown" }; }`,
      ).catch(() => null);
      const value = answer?.ok && answer.value ? answer.value : null;
      const restart = value?.restarting ? await awaitRestart(before) : null;
      await letGo(restart?.process ?? null);
      return { restarting: value && typeof value.restarting === "boolean" ? value.restarting : null, problem: value?.problem ?? (value ? null : "no answer"), restart: restartSeen(restart) };
    },
    // The account menu's Sign out, as a member signs out (8u, LM13): the trigger that shows (the sidebar's tile at the
    // window's width, the top bar's avatar in a narrow one), marked for WebDriver, then the open menu's own Sign out,
    // each clicked as a person clicks. The page takes the form's submit and signs out through native, which restarts
    // the app: the restart is what tells (the click may go unanswered as the window goes), and its new process is the
    // next session's.
    menuSignOut: async () => {
      const before = await appProcesses();
      try {
        // The page first: the start settled (a Disk start makes its copy after the notice's Continue), then the frame's
        // trigger, waited for until it shows (it renders with the page).
        const settled = await settledStart();
        const shown = await until("the account menu's trigger", async () => (await inPage(`const trigger = [...document.querySelectorAll('[data-testid="account-menu-button"]')].find((button) => button.getClientRects().length > 0);
          if (trigger) trigger.setAttribute("data-native-check", "account-menu");
          return Boolean(trigger);`)).value === true, MENU_SHOWS_WITHIN).catch(() => false);
        if (!shown) {
          const now = (await readStart()) ?? settled;
          return { problem: `no account menu trigger showed within ${MENU_SHOWS_WITHIN / 1000} s (the page at ${now?.path ?? "no page"}${now?.screen ? `, its ${now.screen} screen` : ""})`, restart: null };
        }
        await click('[data-native-check="account-menu"]');
        await until("the account menu's Sign out", async () => (await inPage(`return document.querySelector('[data-testid="account-menu"] [data-testid="sign-out"]') !== null;`)).value === true, 10_000);
      } catch (error) {
        return { problem: error instanceof Error ? error.message : String(error), restart: null };
      }
      await click('[data-testid="account-menu"] [data-testid="sign-out"]').catch(() => undefined);
      const restart = await awaitRestart(before);
      await letGo(restart.process);
      return { problem: null, restart: restartSeen(restart) };
    },
    interruptSignOut: async (how, after) => {
      const root = attachedLaunch?.root ?? null;
      const captured = root ? processTree(await win(["snapshot", app]).catch(() => []), [root]) : [];
      const before = await appProcesses();
      // The page's own invoke, its answer not awaited (it may never come), then the interruption.
      await inPage(`void window.__TAURI_INTERNALS__.invoke("sign_out").catch(() => {}); return true;`).catch(() => null);
      await sleep(after);
      if (root) {
        if (how === "close") await win(["close", root.pid, IDENTIFIER, 5000], { timeout: 20_000 }).catch(() => null);
        else await win(["end", app, ENDED_WITHIN, identity(root)], { timeout: ENDED_WITHIN + 15_000 }).catch(() => null);
      }
      await letGo();
      // Whatever it left running (the app, a process its restart started, their web views) ends, and its web view's processes are awaited.
      if (captured.length) await win(["wait-exit", ENDED_WITHIN, ...captured.map(identity)], { timeout: ENDED_WITHIN + 15_000 }).catch(() => null);
      // A process of the build the launch had not started, once the launch's own exited: the restart's, which the
      // old process starts as it exits, so the sign-out had finished (LM15's "done").
      const restarted = (await appProcesses()).some((p) => !before.some((b) => b.name === p.name));
      for (let round = 0; round < 2; round += 1) {
        await endAppsOnWindows(await appProcessesOnWindows().catch(() => []), "the app, after an interrupted sign-out");
        await sleep(500);
      }
      return { restarted };
    },
    cutSignOut: async () => {
      const launch = attachedLaunch;
      if (!launch?.child || !launch.root) throw new Error("a cut sign-out needs a launch of the check's own (launch with cut)");
      const { child, root } = launch;
      const captured = processTree(await win(["snapshot", app]).catch(() => []), [root]);
      /** The launch's exit, from Node's own child process: its code (the switch's only if the switch ended it), and when. */
      const exit = new Promise((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) resolve({ code: child.exitCode, at: Date.now() });
        else child.once("exit", (code) => resolve({ code, at: Date.now() }));
      });
      const from = Date.now();
      // The page's own invoke, its answer not awaited: the process ends at the switch's step, before any answer.
      await inPage(`void window.__TAURI_INTERNALS__.invoke("sign_out").catch(() => {}); return true;`).catch(() => null);
      const exited = await within(exit, from + CUT_WITHIN - Date.now(), null);
      await letGo();
      // Whatever is left (the app, had the switch not ended it; its web view's processes) ends, as after an interruption.
      if (captured.length) await win(["wait-exit", ENDED_WITHIN, ...captured.map(identity)], { timeout: ENDED_WITHIN + 15_000 }).catch(() => null);
      for (let round = 0; round < 2; round += 1) {
        await endAppsOnWindows(await appProcessesOnWindows().catch(() => []), "the app, after a cut sign-out");
        await sleep(500);
      }
      return { exited: exited !== null, code: typeof exited?.code === "number" ? exited.code : null, ms: (exited?.at ?? Date.now()) - from };
    },
    page: async () => (await settledStart()) ?? { path: null, screen: null },
    press: async (action) => {
      await click(`[data-testid="start-${action}"]`);
      await until("the next page", async () => {
        const seen = await readStart();
        return seen !== null && seen.screen === null;
      }, 30_000).catch(() => null);
      return (await settledStart()) ?? { path: null, screen: null };
    },
    web: () => {
      try {
        return webState(readText(join(localDataFolder, WEB_FOLDER_STATE)));
      } catch {
        return null;
      }
    },
    tag: (key) => ownerTag(members[key].id),
    folderGone: async (folder, within) => {
      const from = Date.now();
      for (;;) {
        if (!existsSync(join(localDataFolder, WEB_ROOT, folder))) return { gone: true, ms: Date.now() - from };
        if (Date.now() - from >= within) return { gone: false, ms: Date.now() - from };
        await sleep(250);
      }
    },
    credentials: async () => {
      const targets = targetsOf();
      return { main: await credentialThere(targets.main), pending: await credentialThere(targets.pending) };
    },
    pendingGone: async (within) => {
      const by = Date.now() + within;
      for (;;) {
        if (!(await credentialThere(targetsOf().pending))) return true;
        if (Date.now() >= by) return false;
        await sleep(500);
      }
    },
    pictures: async (within) => {
      const entries = (path) => {
        try {
          return readdirSync(path).length;
        } catch {
          return 0;
        }
      };
      const read = () => ({ private: entries(join(localDataFolder, IMAGE_CACHE, IMAGE_LAYOUT, "private")), trash: entries(join(localDataFolder, IMAGE_CACHE, "trash")) });
      const by = Date.now() + within;
      for (;;) {
        const seen = read();
        if ((seen.private === 0 && seen.trash === 0) || Date.now() >= by) return seen;
        await sleep(500);
      }
    },
    rows: async (key) => Number((await local.sql`SELECT count(*)::int AS n FROM sessions WHERE user_id = ${members[key].id} AND client = 'desktop'`)[0].n),
    deleteRows: async (key) => (await local.sql`DELETE FROM sessions WHERE user_id = ${members[key].id} AND client = 'desktop'`).count,
    call: async () => {
      const answer = await invoke("server_request", { method: "POST", path: "/api/desktop/actions/run", body: { action: "ownSocialLinksAction", args: null } });
      return { status: answer.ok && typeof answer.value?.status === "number" ? answer.value.status : null };
    },
    mark: () => local.requests().length,
    told: async (mark, within) => {
      const by = Date.now() + within;
      for (;;) {
        if (local.requests().slice(mark).some((r) => r.method === "POST" && r.path === "/api/desktop/session/end" && r.requestHeaders.includes("authorization") && r.status !== null)) return true;
        if (Date.now() >= by) return false;
        await sleep(500);
      }
    },
    refreshes: (mark) =>
      local
        .requests()
        .slice(mark)
        .filter((r) => r.method === "GET" && r.path === "/api/desktop/session" && r.requestHeaders.includes("authorization"))
        .map((r) => r.status ?? 0),
    writeMarkers: async (key) => {
      const markers = ["local", "indexed", "cache", "opfs"].map((name) => ({ name, text: newMarker(name) }));
      markersOf.set(key, markers);
      const answer = await inPage(
        `const [local, indexed, cache, opfs] = arguments[0]; let written = 0;
        try { localStorage.setItem("native-check", local); written += 1; } catch {}
        try {
          await new Promise((resolve, reject) => {
            const open = indexedDB.open("native-check", 1);
            open.onupgradeneeded = () => open.result.createObjectStore("marks");
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
              const done = open.result.transaction("marks", "readwrite");
              done.objectStore("marks").put(indexed, "mark");
              done.oncomplete = () => { open.result.close(); resolve(null); };
              done.onerror = () => reject(done.error);
            };
          });
          written += 1;
        } catch {}
        try { await (await caches.open("native-check")).put("/native-check-mark", new Response(cache)); written += 1; } catch {}
        try {
          const file = await (await navigator.storage.getDirectory()).getFileHandle("native-check-mark", { create: true });
          const writable = await file.createWritable(); await writable.write(opfs); await writable.close(); written += 1;
        } catch {}
        return written;`,
        [markers.map((marker) => marker.text)],
      );
      return { written: answer.ok && typeof answer.value === "number" ? answer.value : 0, of: markers.length };
    },
    markersIn: async (key, folder, { username = false } = {}) => {
      // The username only where a check asks (LM17's typed username): the synthetic members' display name is their username, which another member's copy of the team's data holds.
      const written = markersOf.get(key) ?? [];
      if (written.length === 0) return { found: 0, said: "no marker was written" };
      const markers = [...written, ...(folder === null && username ? [{ name: "username", text: members[key].username }] : [])];
      const places = folder === null ? everywhere() : [{ place: "the member's folder", path: join(localDataFolder, WEB_ROOT, folder) }];
      /** @param {import("./native-check-scan.mjs").MarkerScan} scan */
      const answer = (scan) => ({
        found: Object.values(scan.byMarker).filter((count) => count > 0).length,
        unreadable: scan.unreadable, unfinished: scan.unfinished,
        said: `${describeScan(scan)}${unreadableIn(scan, places, markers)}`,
      });
      // After the exit (folder null) a file that cannot be read may hold a marker: the scan reads again while one stays unread, 10 s at most (RV-X-A7).
      if (folder === null) return answer((await markerScan.scanAfterExit(() => scanForMarkers(places, markers), { sleep })).scan);
      // The control reads again for what the web view writes late (local storage's commit), 15 s at most.
      const by = Date.now() + 15_000;
      for (;;) {
        const scan = scanForMarkers(places, markers);
        if (answer(scan).found >= markers.length || Date.now() >= by) return answer(scan);
        await sleep(1000);
      }
    },
    webData: async (key, folder) => {
      const { DatabaseSync } = await import("node:sqlite");
      const username = members[key].username;
      const webRoot = join(localDataFolder, WEB_ROOT);
      const roots = folder !== null ? [join(webRoot, folder)] : [localDataFolder, ...(existsSync(webRoot) ? readdirSync(webRoot).map((name) => join(webRoot, name)) : [])];
      const copies = mkdtempSync(join(scratch, "web-data-"));
      let read = 0;
      let autofill = 0;
      let logins = 0;
      try {
        for (const root of roots) {
          for (const [name, query] of [
            ["Web Data", "SELECT count(*) AS n FROM autofill WHERE instr(value, ?) > 0 OR instr(name, ?) > 0"],
            ["Login Data", "SELECT count(*) AS n FROM logins"],
          ]) {
            const file = join(root, BROWSER_FOLDER, "Default", name);
            if (!existsSync(file)) continue;
            const copy = join(copies, String(read));
            try {
              copyFileSync(file, copy);
              const db = new DatabaseSync(copy, { readOnly: true });
              try {
                const count = Number(name === "Web Data" ? db.prepare(query).get(username, username)?.n : db.prepare(query).get()?.n);
                if (name === "Web Data") autofill += count;
                else logins += count;
                read += 1;
              } finally {
                db.close();
              }
            } catch (error) {
              info(`a ${name} database could not be read (${fileError(error)})`);
            }
          }
        }
      } finally {
        rmSync(copies, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      }
      return { read, autofill, logins };
    },
    admin: async (action, key) => {
      const token = await adminSession();
      if (!token) return false;
      const { decodeWire, encodeWire } = await import("../../../src/lib/action-wire.ts");
      const [name, args] = action === "signOutEverywhere" ? ["signOutEverywhereAction", [members[key].id]] : ["setAccountActiveAction", [members[key].id, action === "reactivate"]];
      const answer = await fetch(`${local.serverOrigin}/api/desktop/actions/run`, {
        method: "POST",
        headers: { "content-type": "application/json", "user-agent": `UNIIVERSE-Desktop/${version}`, authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: name, args: encodeWire(args) }),
        redirect: "manual",
        signal: AbortSignal.timeout(60_000),
      });
      const body = await answer.json().catch(() => null);
      return answer.status === 200 && body?.ok === true && decodeWire(body.result)?.ok === true;
    },
    server: async (up) => {
      if (up) await local.resume();
      else await local.halt();
    },
    close: async () => {
      await endSession({ keepProfile: true });
      attachTo = null;
    },
    end: async () => {
      await endSession({ keepProfile: true });
      attachTo = null;
      await endAppsOnWindows(await appProcessesOnWindows().catch(() => []), "the app, at a check's end");
    },
    // LM22 (8w): the certification account's save on Settings, its row, and the window's close by SQL.
    save: async () => {
      // Its Settings page shows the password panel ("Set a password": the account has none), in the address's section.
      const origin = (await inPage("return location.origin;")).value;
      await wd("POST", `/session/${session}/url`, { url: `${origin}/settings?section=password` });
      await until("the password panel", async () => (await inPage("return document.querySelector('#change-password') !== null && document.querySelector('#change-confirm') !== null;")).value === true, 60_000);
      // A new password, random per run and never printed: the server refuses the save before it reads it.
      const password = randomBytes(18).toString("base64url");
      await typeInto("#change-password", password);
      await typeInto("#change-confirm", password);
      // Its button is enabled once both fields hold the same password of 12 characters or more.
      const button = 'form:has(#change-password) button[type="submit"]';
      await until("the panel's button", async () => (await inPage("return document.querySelector(arguments[0])?.disabled === false;", [button])).value === true, 15_000);
      await click(button);
      const shown = await until("the read-only message", async () => (await inPage("return document.body.innerText.includes(arguments[0]);", [READ_ONLY_MESSAGE])).value === true, 30_000).catch(() => false);
      return { shown: shown === true };
    },
    // The row as a fingerprint, compared before and after and never printed.
    accountRow: async (key) => (await local.sql`SELECT md5(to_jsonb(u)::text) AS row FROM users u WHERE u.id = ${members[key].id}`)[0]?.row ?? null,
    closeWindow: async () => {
      const { closeSyntheticWindow } = await import("./local-server.mjs");
      return closeSyntheticWindow(local.sql);
    },
  };
  /** Loaded with the server (local-server.mjs): makes a synthetic member on the run's database. */
  let makeMember = null;
  /** The second desktop sessions' tokens, by their handles: never printed, never in a verdict. */
  const remoteTokens = new WeakMap();
  /** The website's server itself, behind the proxy: the second desktop session's requests are not the app's, and are not recorded. */
  const remote = (path, init = {}) => fetch(`${local.serverOrigin}${path}`, { ...init, headers: { "user-agent": `UNIIVERSE-Desktop/${version} (native-check)`, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(60_000) });
  /** Where the start left the window's document (native-check-local.d.mts, StartOutcome), or null while it starts. */
  const outcomeNow = async () => {
    const read = await inPage(`const stop = document.querySelector('[data-testid="start-stop"]'); const screen = document.querySelector('[data-testid="start-session"]');
      const text = document.body ? document.body.innerText.trim() : "";
      const name = document.querySelector('[data-testid="account-current-name"]')?.textContent.trim();
      const button = document.querySelector('[data-testid="account-menu-button"]')?.getAttribute("aria-label");
      return { path: location.pathname, failed: text.startsWith("UNIIVERSE could not start"), stop: stop?.getAttribute("data-reason") ?? null,
        heading: document.querySelector("h1")?.textContent.trim() || null, alert: document.querySelector('[role="alert"]')?.textContent.trim() || null,
        screen: screen?.getAttribute("data-kind") ?? null, buttons: screen ? [...screen.querySelectorAll("button")].map((b) => b.textContent.trim()) : [],
        named: Boolean(name || button), document: window.__nativeCheckDocument ?? null };`).catch(() => null);
    const now = read?.ok ? read.value : null;
    return now && (now.failed || now.stop !== null || now.alert !== null || now.heading !== null || now.screen !== null) ? now : null;
  };
  /** The start's outcome once it has held for a second, 60 s at most (null after). */
  const settledOutcome = () => {
    let last = null;
    let since = 0;
    return until(
      "the start's outcome",
      async () => {
        const now = await outcomeNow();
        const key = now && JSON.stringify([now.path, now.failed, now.stop, now.heading, now.screen, now.named]);
        if (key !== last) {
          last = key;
          since = Date.now();
          return null;
        }
        return now !== null && Date.now() - since >= 1000 ? now : null;
      },
      60_000,
    ).catch(() => null);
  };
  /** The field or button `selector` of the page, through WebDriver. */
  const element = async (selector) => (await wd("POST", `/session/${session}/element`, { using: "css selector", value: selector }))[ELEMENT];
  /** 8v's harness (native-check-local.d.mts, SessionContext): LM0's, and the session's own. */
  const sessionContext = {
    ...context,
    member: (kind) => makeMember(local.sql, { kind }),
    signIn: async (member) => {
      const answer = await invoke("sign_in", { attempt: randomUUID(), username: member.username, password: member.password });
      return answer.ok ? { status: answer.value?.status ?? null, error: null } : { status: null, error: answer.error };
    },
    open: async (path) => {
      const origin = (await inPage("return location.origin;")).value;
      await wd("POST", `/session/${session}/url`, { url: `${origin}${path}` });
      return settledOutcome();
    },
    now: outcomeNow,
    mark: async () => {
      const mark = randomUUID();
      await inPage(`window.__nativeCheckDocument = ${JSON.stringify(mark)};`);
      return mark;
    },
    waitFor: (test, ms) => until("the window", test, ms).catch(() => null),
    shownName: async () =>
      (
        await inPage(`const name = document.querySelector('[data-testid="account-current-name"]')?.textContent.trim();
          const button = document.querySelector('[data-testid="account-menu-button"]')?.getAttribute("aria-label");
          return name || (button ? button.replace(/^Your account: /, "") : null);`).catch(() => null)
      )?.value ?? null,
    // The page's clock past the 10 minutes after which the focus refreshes (session-watch.ts, REFRESH_AFTER_MS): the release build has no hook for it.
    comeBack: async () => {
      await inPage(`const real = performance.now.bind(performance); performance.now = () => real() + ${11 * 60 * 1000}; window.dispatchEvent(new Event("focus")); return true;`);
    },
    status: async (member) => {
      const now = await invoke("session_status").catch(() => null);
      const value = now?.ok ? now.value : null;
      return { state: value?.state ?? null, member: value?.userId === member.id, mustChangePassword: value?.state === "live" ? (value.snapshot?.mustChangePassword ?? null) : null, copy: copyModeOf(value) };
    },
    // The copy's two entries, read in the window's own document (COPY_READ, copyEntries' source), three looks at most:
    // a document can be between two loads. Its copyId and the account its seal names stay here, never printed.
    copyOnDisk: async (member) => {
      for (let look = 0; look < 3; look += 1) {
        if (look > 0) await sleep(500);
        const read = await inPage(COPY_READ, [COPY_DIRECTORY, COPY_SEAL]).catch(() => null);
        if (read?.ok && read.value) return copyOnDiskFor(read.value, member.id);
      }
      return null;
    },
    inDiskPass: () => diskPass !== null,
    pageRequest: async (method, path) => {
      const asked = await inPage(
        `try { const reply = await window.__TAURI_INTERNALS__.invoke("server_request", arguments[0]); return { refused: false, kind: null, status: reply?.status ?? null }; }
          catch (error) { return { refused: true, kind: typeof error?.kind === "string" ? error.kind : null, status: null }; }`,
        [{ method, path }],
      );
      return asked.ok ? asked.value : { refused: false, kind: null, status: null };
    },
    type: async (selector, text) => {
      const field = await element(selector);
      await wd("POST", `/session/${session}/element/${field}/clear`, {});
      await wd("POST", `/session/${session}/element/${field}/value`, { text });
    },
    click: async (selector) => {
      await wd("POST", `/session/${session}/element/${await element(selector)}/click`, {});
    },
    text: async (selector) => (await inPage("return document.querySelector(arguments[0])?.textContent.trim() || null;", [selector]).catch(() => null))?.value ?? null,
    // The member's username and display name, passed apart from the script and never printed.
    holdsMarker: async (member) => (await inPage("const html = document.documentElement.outerHTML; return arguments[0].some((marker) => html.includes(marker));", [[member.username]])).value === true,
    // K2: native's sign_out answers restarting, then restarts the app (8p). On Windows the session is attached (K8) and
    // follows the new process as the identity checks do (changes.signOut, then attach); tauri-driver (Linux) started
    // this app and cannot attach to the one its restart starts: the restart is seen, its new process ended, and why said.
    signOut: async () => {
      if (windows) {
        const out = await changes.signOut();
        if (out.restarting !== true || !out.restart?.process) return { ...out, followed: false, why: out.restarting === true ? `no new process within ${RESTART_WITHIN / 1000} s` : "no restart was asked" };
        const attached = await changes.attach();
        return { ...out, followed: attached.attached, why: attached.attached ? null : `the new process could not be attached (${attached.why ?? "no reason given"})` };
      }
      const before = await appProcesses();
      const answer = await inPage(
        `try { const reply = await window.__TAURI_INTERNALS__.invoke("sign_out"); return { restarting: reply?.restarting === true }; }
        catch (error) { return { problem: error && typeof error === "object" && typeof error.kind === "string" ? error.kind : "unknown" }; }`,
      ).catch(() => null);
      const value = answer?.ok && answer.value ? answer.value : null;
      const restarting = value && typeof value.restarting === "boolean" ? value.restarting : null;
      const restart = restarting === true ? await awaitRestart(before) : null;
      if (restart) await endRestarted(restart);
      return { restarting, problem: value?.problem ?? (value ? null : "no answer"), restart: restartSeen(restart), followed: false, why: LAUNCH_MODE_RESTART };
    },
    remoteSignIn: async (member) => {
      const answer = await remote("/api/desktop/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: member.username, password: member.password }) });
      const body = await answer.json().catch(() => null);
      if (answer.status !== 200 || typeof body?.token !== "string") return { status: answer.status, handle: null };
      const handle = Object.freeze({});
      remoteTokens.set(handle, body.token);
      return { status: answer.status, handle };
    },
    remoteAction: async (handle, action, args) => {
      const answer = await remote("/api/desktop/actions/run", { method: "POST", headers: { authorization: `Bearer ${remoteTokens.get(handle)}`, "content-type": "application/json" }, body: JSON.stringify({ action, args }) });
      const body = await answer.json().catch(() => null);
      return { status: answer.status, ok: answer.status === 200 && body?.ok === true && body.result?.ok === true };
    },
    remoteCheck: async (handle) => {
      const answer = await remote("/api/desktop/session", { headers: { authorization: `Bearer ${remoteTokens.get(handle)}` } });
      await answer.arrayBuffer().catch(() => undefined);
      return answer.status;
    },
    rename: async (member) => {
      const label = `Check member ${randomBytes(4).toString("hex")}`;
      await local.sql`UPDATE users SET display_name = ${label} WHERE id = ${member.id}`;
      return label;
    },
    ageSessions: async (member, hours) =>
      (await local.sql`UPDATE sessions SET created_at = created_at - make_interval(hours => ${hours}) WHERE user_id = ${member.id} AND client = 'desktop' RETURNING id`).length,
    halt: () => local.halt(),
    resume: () => local.resume(),
  };
  /**
   * 8w's sign-in rows' harness (native-check-local.d.mts, SignInContext): 8p's (changes), with what
   * LM3, LM4, LM5, LM9 and LM12 read besides. Windows only, attached sessions (K8). Each row's member
   * is its own (members[key]); a username, a password, a token or a copy's id is compared here and
   * never printed.
   */
  const signInContext = {
    ...changes,
    inDiskPass: () => diskPass !== null,
    mode: async () => {
      const now = await invoke("session_status").catch(() => null);
      return copyModeOf(now?.ok ? now.value : null);
    },
    // The copy's two entries, read in the window's own document (COPY_READ), three looks at most, as 8v's copyOnDisk reads them.
    copy: async (key) => {
      for (let look = 0; look < 3; look += 1) {
        if (look > 0) await sleep(500);
        const read = await inPage(COPY_READ, [COPY_DIRECTORY, COPY_SEAL]).catch(() => null);
        if (read?.ok && read.value) return copyOnDiskFor(read.value, members[key].id);
      }
      return null;
    },
    // The page's attempt asked of the shell again (K11): the shell answers a known attempt from its cache, before any check of
    // the username or password and with no request, so the reply is the one the page had. It never leaves the page's document.
    replay: async (attempt) => {
      const from = local.requests().length;
      const asked = await inPage(
        `try { const reply = await window.__TAURI_INTERNALS__.invoke("sign_in", arguments[0]); return { reply }; }
        catch (error) { return { reply: null, kind: error && typeof error === "object" && typeof error.kind === "string" ? error.kind : "unknown" }; }`,
        [{ attempt, username: "", password: "" }],
      ).catch(() => null);
      const reply = asked?.ok && asked.value ? asked.value.reply : null;
      const sent = local
        .requests()
        .slice(from)
        .filter((r) => r.method === "POST" && r.path === "/api/desktop/session").length;
      return {
        status: typeof reply?.status === "number" ? reply.status : null,
        restarting: typeof reply?.restarting === "boolean" ? reply.restarting : null,
        tokens: tokenFormsInText(JSON.stringify(reply ?? null)),
        sent,
      };
    },
    statusRead: async (key) => {
      const now = await invoke("session_status").catch(() => null);
      const value = now?.ok ? now.value : null;
      const username = value?.state === "live" && typeof value.snapshot?.username === "string" ? value.snapshot.username : null;
      return { snapshot: username === null ? null : username === members[key].username, tokens: tokenFormsInText(JSON.stringify(value ?? null)) };
    },
    sessions: async (key) => {
      const [row] =
        await local.sql`SELECT count(*)::int AS rows, (count(*) FILTER (WHERE client = 'desktop'))::int AS desktop, (count(*) FILTER (WHERE client = 'desktop' AND user_agent LIKE 'UNIIVERSE-Desktop/%'))::int AS agent FROM sessions WHERE user_id = ${members[key].id}`;
      return { rows: Number(row.rows), desktop: Number(row.desktop), agent: Number(row.agent) };
    },
    alert: async () => (await inPage("return document.querySelector(arguments[0])?.textContent.trim() ?? null;", [LOGIN_ALERT]).catch(() => null))?.value ?? null,
    credentialCount: () => ops.credentials(),
    // Read in the window's document: only the encodings each place holds come back.
    pageTokens: async () => {
      const read = await inPage(PAGE_TOKENS).catch(() => null);
      return read?.ok && Array.isArray(read.value) ? read.value : null;
    },
    // LM17's places (everywhere): the app's folder (the WebView2 folder in use is inside it), %APPDATA%\<identifier>, and %TEMP%'s files newer than the run.
    fileTokens: async () => scanForTokens(everywhere(), { caseless: windows, deadline: Date.now() + TOKEN_SCAN_WITHIN }),
    serverTokens: () => tokenFormsInText(local.output()),
    // The member's picture, of ROW_PICTURE's size, then drawn by the page as lane G's rows draw theirs.
    picture: async (key) => {
      const avatar = png(ROW_PICTURE.width, ROW_PICTURE.height, [randomInt(256), randomInt(256), randomInt(256)]);
      await local.sql`INSERT INTO user_avatars (user_id, content_type, data) VALUES (${members[key].id}, 'image/png', ${avatar})
        ON CONFLICT (user_id) DO UPDATE SET content_type = EXCLUDED.content_type, data = EXCLUDED.data, updated_at = now()`;
      const drawn = await inPage(PICTURE_DRAW, [members[key].id, String(randomInt(1, 2 ** 31))]).catch(() => null);
      const value = drawn?.ok ? drawn.value : null;
      return { loaded: value?.outcome === "load" && value.width === ROW_PICTURE.width && value.height === ROW_PICTURE.height, ms: value?.ms ?? null };
    },
    requests: () => local.requests(),
    // is_active false and nothing else (K3's interim): a deactivation by SQL writes no note.
    deactivate: async (key) => {
      const done = (await local.sql`UPDATE users SET is_active = false WHERE id = ${members[key].id} RETURNING id`).length === 1;
      const [row] = await local.sql`SELECT count(*)::int AS n FROM ended_desktop_sessions WHERE user_id = ${members[key].id}`;
      return { done, notes: Number(row.n) };
    },
    waitFor: (test, ms) => until("the window", test, ms).catch(() => null),
    sleep,
  };
  /** A local check's outcome, as record and skip take it. */
  const decide = (name, verdict) => (verdict.status === "skip" ? skip(name, verdict.detail) : record(name, verdict.status === "pass", verdict.detail));
  /** 8ab's rows' harness (protectionHarness): LM23-LM28 in step B, and the calibration in its build. */
  const harness = protectionHarness({
    reset: context.reset,
    inPage,
    invoke,
    outcomeNow,
    settledOutcome,
    localServer: { sql: () => local.sql, requests: () => local.requests(), member: () => makeMember(local.sql, { kind: "normal" }), host: () => new URL(local.origin).hostname },
    diskPass: () => diskPass,
    base: () => (CALIBRATION_BUILD ? { [protection.CALIBRATION_VARIABLE]: "on" } : {}),
  });
  // ---- 8w's measurements 1-3 (ADR 0022; native-check-measure.mjs, MeasureContext), at step A's end, on Windows in the disk pass ----
  /**
   * The Memory start's kept web view folder (WEBVIEW2_USER_DATA_FOLDER), beside the app's folder, so
   * on the drive the Memory start's own folders are on once the access path is removed: removed at
   * each of the measurements' resets and at their end. Never printed.
   */
  const keptWebView = windows ? join(dirname(memberDataFolder), "uniiverse-measure-kept-web-view") : join(scratch, "measure-kept-web-view");
  const removeKept = () => {
    try {
      rmSync(keptWebView, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (error) {
      info(`the measurements' kept web view folder was not removed (${fileError(error)})`);
    }
  };
  /** The purge tool (native-check-measure.mjs, PURGE_SOURCE), built once into the run's folder. */
  let purgeTool = null;
  /** How long a measured launch's window, its DevTools port and its first page are awaited. */
  const MEASURE_WITHIN = 60_000;
  /** What the page's watch is sent again for: no page of the app's origin yet, or a document that went before its answer. */
  const WATCH_AGAIN = /no page of the app's origin|context was destroyed|Cannot find context|navigated or closed|socket closed before the answer/;
  /** The browser a DevToolsActivePort under `where`'s folder names now (the last launch's: its file stays until the next browser writes its own), or null. */
  const lastBrowser = (where) => {
    try {
      const found = where();
      if (found.folder === null) return null;
      const text = readText(join(found.folder, PORT_FILE));
      return text === null ? null : (parsePortFile(text)?.browser ?? null);
    } catch {
      return null;
    }
  };
  /**
   * One measured launch (8w): the build under test launched by the Win32 tool's watch, which looks
   * for its window every 25 ms, with an attach start's environment (no WEBVIEW2_* variable, the
   * refusing proxy, TEMP and TMP on the volume in the disk pass) and `folder`, when given, as the web
   * view's own (WEBVIEW2_USER_DATA_FOLDER); its DevTools port awaited under the web view's folder; the
   * page's watch for its first page sent as soon as a page of the app's origin is there; its timings
   * read once the first page came; then the app closed as a member closes it (endAttached), and
   * anything of it left ended. Nothing of the page's content is read.
   * @param {{ named: boolean, folder: string | null }} options
   */
  const measuredLaunch = async ({ named, folder }) => {
    await endAppsOnWindows(await appProcessesOnWindows().catch(() => []), "the build under test, before a measured launch");
    let env = attachEnvironment(process.env, refusingProxy);
    if (launchTemp) env = withVariable(withVariable(env, "TEMP", launchTemp), "TMP", launchTemp);
    if (folder) {
      mkdirSync(folder, { recursive: true });
      env = withVariable(env, "WEBVIEW2_USER_DATA_FOLDER", folder);
    }
    const where = () => (folder ? { folder: join(folder, BROWSER_FOLDER), from: /** @type {const} */ ("top-level") } : folderInUse(memberDataFolder));
    const previous = lastBrowser(where);
    let exited = false;
    let why = null;
    const watching = win(["watch", app, IDENTIFIER, MEASURE_WITHIN, 25], { env, timeout: MEASURE_WITHIN + 30_000 }).then(
      (answer) => {
        if (answer?.exitCode !== null && answer?.exitCode !== undefined) exited = true;
        return answer;
      },
      (error) => {
        exited = true;
        why ??= `the Win32 tool's watch: ${attachError(error)}`;
        return null;
      },
    );
    let page = null;
    let timings = null;
    const found = await waitForPort({ where, previous, gone: () => exited, within: MEASURE_WITHIN, every: 50 });
    if (!found.ok) why ??= `no DevTools port: ${attachError(found.why)}`;
    else {
      const until = Date.now() + MEASURE_WITHIN;
      for (;;) {
        try {
          page = await cdpEvaluate(found.port, firstPageExpression({ named, within: MEASURE_WITHIN }), { origin: APP_ORIGIN_WINDOWS, within: MEASURE_WITHIN + 10_000 });
          break;
        } catch (error) {
          const message = attachError(error);
          if (!WATCH_AGAIN.test(message) || exited || Date.now() > until) {
            why ??= `the page's watch: ${message}`;
            break;
          }
          await sleep(50);
        }
      }
      if (page)
        timings = await cdpEvaluate(found.port, PAGE_TIMINGS, { origin: APP_ORIGIN_WINDOWS, within: 15_000 }).catch((error) => {
          why ??= `the page's timings: ${attachError(error)}`;
          return null;
        });
    }
    const watch = await watching;
    const root = watch ? await identifiedOnWindows(watch.pid) : null;
    const ended = root ? await endAttached(root) : { clean: false, said: "its process was not found to close" };
    const rest = await endAppsOnWindows(await appProcessesOnWindows().catch(() => []), "the build under test, still running once a measured launch ended");
    if (!ended.clean) why ??= `it did not close as a member closes it: ${ended.said}`;
    return { watch, page, timings, closed: ended.clean && rest, why };
  };
  /** The measurements' harness (native-check-measure.mjs, MeasureContext). */
  const measureContext = {
    windows,
    inDiskPass: () => diskPass !== null,
    // As runProtectionRows counts the step's time: since the check's process began.
    elapsedMs: () => process.uptime() * 1000,
    limitMs: LOCAL_STEP_LIMIT - LOCAL_STEP_END,
    reset: async () => {
      try {
        const done = await context.reset();
        return { ok: done.ok, why: done.ok ? null : done.refused ? `the reset refused: ${done.refused}` : `the reset left something: ${describeReset(done)}` };
      } finally {
        removeKept();
      }
    },
    diskPass: async (action) => diskPassAction(action),
    // A new normal member signed in and the app's page opened (through the encryption notice in a Disk start, whose web folder the reset left fresh), then the app closed with its web folder kept.
    signIn: async () => {
      try {
        await context.start();
        const member = await makeMember(local.sql, { kind: "normal" });
        const answer = await sessionContext.signIn(member);
        if (answer.status !== 200) return { copy: null, why: `the sign-in answered ${answer.status ?? answer.error ?? "nothing"}` };
        const { copy } = await sessionContext.status(member);
        const shown = await sessionContext.open(protection.APP_PAGE);
        const through = await protection.throughNotice(sessionContext, shown, { disk: copy === "disk", fresh: true, opened: (outcome) => protection.appOpened(outcome) });
        if (through.problem) return { copy, why: through.problem };
        if (!protection.appOpened(through.outcome)) return { copy, why: `the app's page did not open: ${protection.describeOutcome(through.outcome)}` };
        return { copy, why: null };
      } finally {
        await endSession({ keepProfile: true });
      }
    },
    launch: measuredLaunch,
    purge: async () => {
      if (!purgeTool) {
        const built = buildPurgeTool(scratch);
        if (!built.tool) return { ok: false, why: built.problem };
        purgeTool = built.tool;
      }
      return runPurge(purgeTool);
    },
    // gate_probe --start, with TEMP and TMP as the launches have them (readGate's way).
    gate: async () => {
      if (!existsSync(gateProbe) || !diskPass) return null;
      const result = spawnSync(gateProbe, ["--start", localDataFolder, basename(app)], { encoding: "utf8", timeout: 60_000, windowsHide: true, env: withVariable(withVariable({ ...process.env }, "TEMP", diskPass.temp), "TMP", diskPass.temp) });
      const line = (result.stdout ?? "").trim().split(/\r?\n/).pop() ?? "";
      return result.status === 0 ? gateStart(line) : null;
    },
    keptFolder: () => keptWebView,
    note: info,
  };
  /** 8w's measurements 1-3: on Windows in the disk pass only; their figures in the step's output, never a check's verdict, so that the step's result stays its checks'. */
  const runMeasurements = async () => {
    if (!windows || !diskPass) {
      info(
        `8w's measurements (ADR 0022) 1-3: not made here: ${windows ? "no --disk-pass state (disk-pass.ps1 makes the volume, in the Desktop workflow's dispatch-only steps)" : "they are Windows' (the Win32 tool's watch, WebView2's DevTools port, the disk pass's volume)"}`,
      );
      return;
    }
    const began = Date.now();
    // The lines say Defender's real-time protection was off (the local modes run before the package checks turn it on): read, not assumed.
    const defender = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "(Get-MpComputerStatus).RealTimeProtectionEnabled"], { encoding: "utf8", timeout: 60_000, windowsHide: true, env: powerShellEnvironment() });
    const state = (defender.stdout ?? "").trim();
    info(`8w's measurements: Defender's real-time protection ${state === "True" ? "on" : state === "False" ? "off" : "not read"} as they began${state === "False" ? "" : " (their lines say off: read them as not so)"}`);
    try {
      const measured = await measureStarts(measureContext);
      for (const line of describeMeasured(measured)) info(line);
      info(`8w's figures, each launch in ms from its process's creation (JSON; ${LABEL_LOCAL}): ${JSON.stringify({ disk: measured.disk, memory: measured.memory, purges: measured.purges, gateUnread: measured.gateUnread })}`);
    } catch (error) {
      info(`8w's measurements stopped: ${attachError(error)}`);
    } finally {
      removeKept();
    }
    info(`8w's measurements took ${Math.round((Date.now() - began) / 1000)} s`);
  };
  try {
    const problem = dataFolderProblem(localDataFolder, { windows, localAppData: process.env.LOCALAPPDATA ?? "", identifier: IDENTIFIER, scratch });
    if (problem) throw new Error(problem);
    if (diskPassFile) {
      diskPass = diskPassState(readFileSync(diskPassFile, "utf8"), { localAppData: process.env.LOCALAPPDATA ?? "", identifier: IDENTIFIER });
      mkdirSync(diskPass.temp, { recursive: true });
      launchTemp = diskPass.temp;
      info(`the disk pass: the app's folder is the BitLocker volume mounted there, its launches' TEMP on drive ${diskPass.letter}`);
    }
    await until("tauri-driver to answer on its port", async () => (await fetch(`${base}/status`, { signal: AbortSignal.timeout(5000) })).ok);
    const running = await ops.processes();
    if (running) throw new Error(`${running} process(es) of the app already run, and every launch shares its data folder: close it first`);
    // Loaded here only: the harness brings postgres and the website's migrations, which the synthetic mode never needs.
    const { createSyntheticMember, MEMBER_KINDS, startLocalServer } = await import("./local-server.mjs");
    makeMember = createSyntheticMember;
    local = await startLocalServer({
      databaseUrl: process.env.CHECK_DATABASE_URL ?? "postgres://uniiverse:uniiverse@127.0.0.1:5432/uniiverse",
      port: await freePort(),
      record: true,
      note: (line) => info(`the local server: ${line}`),
    });
    info(`the local server: PostgreSQL ${local.version}; next start behind the recording proxy at ${local.origin}, on a database of the run's own (${local.ledger.recorded} of ${local.ledger.migrations} migrations recorded)`);
    for (const kind of Object.keys(MEMBER_KINDS)) members[kind] = await createSyntheticMember(local.sql, { kind });
    info(`the synthetic members: ${Object.keys(members).join(", ")}`);
    // Interrupted (Ctrl+C, the step's limit): the app and the server are ended and the run's database dropped first.
    onInterrupt(["SIGINT", "SIGBREAK", "SIGHUP", "SIGTERM"], async () => {
      await ops.endProcesses().catch(() => {});
      stopDriver();
      await local?.stop().catch(() => {});
    });
    /**
     * A step has 15 minutes (desktop.yml's local-a and local-b; 8w sets the limits from the times
     * measured): a check is not started once 13 have passed since the run began, so that one cut off by
     * the limit cannot take the server's stop and the run's database with it. Each check's time is said, for 8w.
     */
    const STARTS_BY_S = 13 * 60;
    /** Runs one check, failing it with what stopped it when it throws. */
    const run = async (name, decideIt) => {
      const at = process.uptime();
      if (at > STARTS_BY_S) {
        record(LOCAL_CHECKS[name].name, false, `not started: ${Math.round(at)} s of the step's 900 had passed (desktop.yml's local-${step.toLowerCase()}), past the ${STARTS_BY_S} s by which a check may start`);
        return;
      }
      try {
        await decideIt();
      } catch (error) {
        failUndecided([LOCAL_CHECKS[name].name], error);
      }
      info(`${name} took ${Math.round(process.uptime() - at)} s`);
    };
    if (CALIBRATION_BUILD) await runCalibration(harness, { decide, inDiskPass: diskPass !== null, requests: () => local.requests(), dataDirectory: async () => (await local.sql`SHOW data_directory`)[0]?.data_directory ?? null });
    else if (step === "A") {
      await run("lm0", async () => decide(LOCAL_CHECKS.lm0.name, await lm0(context)));
      if (!diskPass) skip(LOCAL_CHECKS.diskOn.name, windows ? "no --disk-pass state: disk-pass.ps1 makes the volume, in the Desktop workflow's dispatch-only steps" : "the disk pass is Windows' (a BitLocker volume mounted at the app's folder), in the Desktop workflow's dispatch-only steps");
      else {
        // Once LM0's last reset has ended the app: its folder and TEMP as its launches had them.
        const verdict = diskOnVerdict(readGate(diskPass.temp));
        record(LOCAL_CHECKS.diskOn.name, verdict.pass, verdict.detail);
      }
      // 8w's sign-in rows through the form, each with a normal account of its own: so each starts from a member never signed in, and the rows it counts are its own.
      if (windows) {
        for (const key of ["lm3", "lm4", "lm5", "lm9", "lm12"]) members[key] = await createSyntheticMember(local.sql, { kind: "normal" });
        info("8w's members: five more normal accounts, their passwords random per run");
      }
      // 8w's and 8v's rows in 8w's table's order, each from a reset of its own (native-check-local.mjs).
      await run("lm1", async () => decide(LOCAL_CHECKS.lm1.name, await lm1(sessionContext)));
      await run("lm2", async () => decide(LOCAL_CHECKS.lm2.name, await lm2(sessionContext)));
      if (windows) await run("lm3", async () => decide(LOCAL_CHECKS.lm3.name, await lm3(signInContext)));
      else skip(LOCAL_CHECKS.lm3.name, SIGN_IN_ATTACHED);
      if (windows) await run("lm4", async () => decide(LOCAL_CHECKS.lm4.name, await lm4(signInContext)));
      else skip(LOCAL_CHECKS.lm4.name, SIGN_IN_ATTACHED);
      if (windows) await run("lm5", async () => decide(LOCAL_CHECKS.lm5.name, await lm5(signInContext)));
      else skip(LOCAL_CHECKS.lm5.name, SIGN_IN_ATTACHED);
      await run("lm6", async () => decide(LOCAL_CHECKS.lm6.name, await lm6(sessionContext)));
      await run("lm7", async () => decide(LOCAL_CHECKS.lm7.name, await lm7(sessionContext)));
      await run("lm8", async () => decide(LOCAL_CHECKS.lm8.name, await lm8(sessionContext)));
      if (windows) await run("lm9", async () => decide(LOCAL_CHECKS.lm9.name, await lm9(signInContext)));
      else skip(LOCAL_CHECKS.lm9.name, SIGN_IN_ATTACHED);
      await run("lm10", async () => decide(LOCAL_CHECKS.lm10.name, await lm10(sessionContext)));
      await run("lm11", async () => decide(LOCAL_CHECKS.lm11.name, await lm11(sessionContext)));
      if (windows) await run("lm12", async () => decide(LOCAL_CHECKS.lm12.name, await lm12(signInContext)));
      else skip(LOCAL_CHECKS.lm12.name, SIGN_IN_ATTACHED);
      await run("lm18", async () => decide(LOCAL_CHECKS.lm18.name, await lm18(sessionContext)));
      // LM19 (F1, 8o), last of step A (8w's table): a launch whose web view runs elsewhere, then one on the app's own folder.
      if (!windows) skip(LOCAL_CHECKS.lm19.name, "WEBVIEW2_USER_DATA_FOLDER and the folder check are WebView2's (ICoreWebView2Environment7's UserDataFolder): elsewhere the shell's check answers its own folder, and WebKitGTK reads no such variable");
      else await run("lm19", async () => decide(LOCAL_CHECKS.lm19.name, await lm19(lm19Context)));
    } else {
      const first = await context.reset();
      info(describeReset(first));
      if (!first.ok) throw new Error(first.refused ? `the reset refused: ${first.refused}` : "the first reset left something");
      if (!diskPass) skip(LOCAL_CHECKS.diskOff.name, windows ? "no --disk-pass state: disk-pass.ps1 makes the volume, in the Desktop workflow's dispatch-only steps" : "the disk pass is Windows' (a BitLocker volume mounted at the app's folder), in the Desktop workflow's dispatch-only steps");
      else {
        const removed = diskPassAction("RemovePath");
        const off = removed.ok ? readGate(diskPass.temp) : null;
        const added = diskPassAction("AddPath");
        const on = added.ok ? readGate(diskPass.temp) : null;
        const verdict = diskOffVerdict({ removed, off, added, on });
        record(LOCAL_CHECKS.diskOff.name, verdict.pass, verdict.detail);
      }
      // 8p's identity changes (K2, K3; local-protection.md §3.4-3.5): each restarts the app, which
      // only an attached session (K8) can follow into its new process.
      const IDENTITY_CHECKS = ["lm13", "lm14", "lm15", "lm16", "lm17", "lm21", "lm21b", "lm21c", "lm22"];
      if (!windows) for (const name of IDENTITY_CHECKS) skip(LOCAL_CHECKS[name].name, "an identity change restarts the app (K2), and only an attached session (K8, WebView2's DevTools port) can follow it into its new process: tauri-driver starts the app here and cannot attach to the one a restart starts; WebKitGTK has no origin-private file system either, so a signed-in start shows its unsupported screen");
      else {
        // LM16's B, LM21-LM21c's accounts (one each, so that each starts from an active account) and their administrator (the harness's administrator kind: is_admin, as the server check's).
        for (const key of ["second", "lm21", "lm21b", "lm21c"]) members[key] = await createSyntheticMember(local.sql, { kind: "normal" });
        members.admin = await createSyntheticMember(local.sql, { kind: "administrator" });
        info("8p's members: four more normal accounts and an administrator (is_admin), their passwords random per run");
        await run("lm13", async () => decide(LOCAL_CHECKS.lm13.name, await lm13(changes)));
        await run("lm14", async () => decide(LOCAL_CHECKS.lm14.name, await lm14(changes)));
        await run("lm15", async () => decide(LOCAL_CHECKS.lm15.name, await lm15(changes)));
        await run("lm16", async () => decide(LOCAL_CHECKS.lm16.name, await lm16(changes)));
        await run("lm17", async () => decide(LOCAL_CHECKS.lm17.name, await lm17(changes)));
        await run("lm21", async () => decide(LOCAL_CHECKS.lm21.name, await lm21(changes)));
        await run("lm21b", async () => decide(LOCAL_CHECKS.lm21b.name, await lm21b(changes)));
        await run("lm21c", async () => decide(LOCAL_CHECKS.lm21c.name, await lm21c(changes)));
        // LM22 (8w): the certification account, the harness's certification kind (switched on at the run's start).
        await run("lm22", async () => decide(LOCAL_CHECKS.lm22.name, await lm22(changes)));
      }
    }
    // 8ab's rows (LM28, LM23, LM27, LM25, LM26, LM24), each from a reset of its own; the calibration's build ran its own checks.
    if (step === "B" && !CALIBRATION_BUILD) await runProtectionRows(harness, decide, diskPass !== null);
    // LM20 (8w), last of step B, after every other row's sign-ins: the throttle, from a reset that cleared auth_failures.
    if (step === "B" && !CALIBRATION_BUILD) await run("lm20", async () => decide(LOCAL_CHECKS.lm20.name, await lm20(sessionContext)));
    // 8w's measurements (ADR 0022) 1-3, at step A's end: figures only, never a check's verdict.
    if (step === "A" && !CALIBRATION_BUILD) await runMeasurements();
    if (CALIBRATION_BUILD) for (const name of localChecksOf(step)) if (!results.some((r) => r.name === name)) skip(name, "a calibration run (lane G's throwaway build): only the calibration's checks run");
    for (const name of localChecksOf(step)) if (!results.some((r) => r.name === name)) record(name, false, "no outcome: no branch of the check decided it");
    exitCode = results.length > 0 && results.every((r) => r.status !== "fail") ? 0 : 1;
  } catch (error) {
    stopped = error instanceof Error ? error.message : String(error);
    console.error(`check stopped: ${stopped}`);
  } finally {
    await signOutAtEnd();
    // What the run made: the app's session and processes; its folder and credentials once the first reset found nothing of a member's there.
    await ops.endProcesses().catch((error) => info(`the app's processes were not all ended: ${error.message}`));
    if (firstResetPassed) {
      await ops.clearFolder().catch((error) => info(`the app's data folder was not cleared: ${fileError(error)}`));
      await ops.deleteCredentials().catch((error) => info(`the credentials naming the identifier were not deleted: ${error.message}`));
    }
    await deleteSession();
    if (local) await local.stop().catch((error) => info(`the local server did not stop cleanly: ${error.message}`));
    stopDriver();
    proxy.close();
    try {
      rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch (error) {
      info(`the check's temporary folder was not removed (${fileError(error)})`);
    }
    if (stopped) for (const name of localChecksOf(step)) if (!results.some((r) => r.name === name)) record(name, false, "not run: the check stopped before it");
    const named = (status) => results.filter((r) => r.status === status);
    for (const [status, label] of [
      ["pass", "passed "],
      ["fail", "failed "],
      ["skip", "skipped"],
    ]) {
      for (const r of named(status)) console.log(`${label}  ${r.name}`);
    }
    const tally = `${named("pass").length} passed, ${named("fail").length} failed, ${named("skip").length} skipped, of ${results.length} checks${stopped ? " (the check stopped early)" : ""}: ${platform}, the ${mode} shell, local mode ${step}`;
    console.log(tally);
    writeSummary(tally);
    process.exit(exitCode);
  }
}
if (server === "local") await runLocalMode();

/** The primary monitor on Windows (the Win32 tool's monitors), once the check has asked. */
let primary = null;
try {
  // ---- On Windows: nothing of the app runs yet, and the member's window state is set aside ----
  // Every launch there shares the member's data folder, its instance lock and its window-state.json.
  if (windows) {
    const running = await appProcessesOnWindows().catch(() => []);
    const shown = await win(["windows", 0, IDENTIFIER]).catch(() => []);
    if (running.length || shown.length) {
      throw new Error(`the app already runs (${running.length} process(es) of the build under test, ${shown.length} window(s) of its class), and every launch shares its data folder and instance lock: close it first`);
    }
    // Every session attaches to the app on its own data folder and removes the web view profile it made there (K8).
    const profile = profileThere();
    if (profile.length) {
      throw new Error(`the app's data folder already holds a web view profile (${profile.join(", ")}): every session attaches to the app on that folder and removes the profile it makes, so it would remove this one (on a machine of your own, move it aside first)`);
    }
    // What a run that was killed set aside goes back first; then the member's file is set aside on
    // disk, and an interrupt (Ctrl+C, Ctrl+Break, a closed console) puts it back before the check exits.
    mkdirSync(memberDataFolder, { recursive: true });
    const left = putBack(windowStateFile());
    if (left) info(`an interrupted run had set the member's window-state.json aside: ${left === "restored" ? "put back" : "there was none; that run's own was removed"} first`);
    const had = setAside(windowStateFile());
    ownsDataFolder = true;
    onInterrupt(["SIGINT", "SIGBREAK", "SIGHUP"], async () => {
      stopDriver();
      await giveBackDataFolder("as the check was interrupted");
    });
    info(`the app's data folder is the member's own (%LOCALAPPDATA%\\${IDENTIFIER}); its window-state.json was ${had ? "set aside beside itself, to be put back as the check ends" : "not there"}`);
  }
  // The image checks' Data Dragon entry, in the cache before any launch (release mode, as the image checks).
  if (runs("imageSeeded")) seedImageCache();

  // ---- The window's first appearance (release mode, as every check of the window: scripts/native-check-modes.mjs) ----
  const shownName = CHECK.shown;
  /**
   * The first appearance's judgement, on either platform (scripts/native-check-window.mjs): seen
   * hidden from when the app's window was first found, for more than one look, and shown before the
   * fallback could show it, which it does 5 s after the window is built. Where the platform cannot
   * see the window hidden (Linux), skipped rather than passed.
   */
  const judgeShown = (first, hiddenUnseenBecause = null) => {
    const verdict = judgeFirstAppearance(first, { watchedFor: FIRST_APPEARANCE_WATCH, hiddenUnseenBecause });
    if (verdict.status === "skip") skip(shownName, verdict.detail);
    else record(shownName, verdict.status === "pass", verdict.detail);
  };
  // Closing the window saves it at once (WindowEvent::CloseRequested), before the 500 ms quiet save.
  const closeName = CHECK.close;
  if (runs("shown")) {
    if (windows) {
      if (!win32.tool) {
        record(shownName, false, noWin32);
        record(closeName, false, noWin32);
      } else {
        try {
          primary = primaryMonitor(await win(["monitors"]));
          info(`screen: the primary monitor ${primary.monitor.width}x${primary.monitor.height}, its work area ${describeRect(primary.work)}, at ${primary.dpi} DPI`);
          // Launched by the tool, which watches its window from its first moment (every 25 ms), with nothing saved.
          const first = await win(["watch", app, IDENTIFIER, FIRST_APPEARANCE_WATCH * 1000, 25], { env: launchEnvironment("first-launch"), timeout: 60_000 });
          judgeShown(first);
          const opened = first.shown === null ? null : await win32Window(first.pid);
          if (!opened?.visible) record(closeName, false, "the first launch's window was never shown, so there was nothing to close");
          else {
            // A rectangle no placement gives, moved to and closed at once: only the save at close can keep it.
            const before = placedFromWin32(opened);
            const scale = before.scale;
            const target = {
              x: primary.work.x + 40,
              y: primary.work.y + 30,
              width: Math.round(800 * scale) + (opened.rect.width - opened.client.width),
              height: Math.round(560 * scale) + (opened.rect.height - opened.client.height),
            };
            const closed = await win(["set-rect", first.pid, IDENTIFIER, target.x, target.y, target.width, target.height, "close"], { timeout: 40_000 });
            const atClose = placedFromWin32(closed.window);
            const saved = savedWindow("first-launch");
            const same = (a, b) => typeof a === "number" && Math.abs(a - b) < 0.01;
            const kept = saved !== null && saved.x === atClose.x && saved.y === atClose.y && same(saved.width, atClose.width) && same(saved.height, atClose.height) && same(saved.scale, atClose.scale) && saved.maximized === false;
            const moved = atClose.x === target.x && atClose.y === target.y && !atClose.zoomed;
            record(
              closeName,
              moved && kept && closed.exited === true && closed.exitCode === 0,
              `opened ${before.zoomed ? "maximised" : describeRect(before)}; moved to ${describeRect(atClose)}${moved ? "" : ` (asked: outer ${describeRect(target)})`} and closed at once: the file holds ${saved ? `${describeRect(saved)}${saved.maximized ? ", maximised" : ""}` : "nothing"}${kept ? ", the window as it was at close" : ""}; the app ${closed.exited ? `exited with ${closed.exitCode} after ${closed.exitMs} ms` : `still ran ${closed.exitMs} ms after`}`,
            );
          }
        } catch (error) {
          failUndecided([shownName, closeName], error);
        }
        // The session's app must find the instance lock free: whatever of this launch still runs is ended.
        await endAppsOnWindows(await appProcessesOnWindows().catch(() => []), "the first launch's app");
      }
    } else {
      if (!x11) skip(shownName, noX11);
      else {
        const screen = output("xwininfo", ["-root"]);
        const [width, height] = ["Width", "Height"].map((name) => Number(screen.match(new RegExp(`${name}:\\s+(\\d+)`))?.[1] ?? 0));
        info(`screen ${width}x${height}${width < 1440 || height < 900 ? ": smaller than the 1440x900 window (see the command above)" : ""}`);
        judgeShown(await firstAppearance(), noHiddenX11);
      }
      skip(
        closeName,
        "on Linux WebKitWebDriver ends the app without closing its window, and Xvfb has no window manager to close it (x11-utils cannot send WM_DELETE_WINDOW); src-tauri/src/window_state.rs's tests hold the save at close, and the check runs on Windows",
      );
    }
  }

  // On Linux tauri-driver starts the app and the platform's driver opens a session in its web view; on
  // Windows the check starts it and the session attaches (K8). There the machine is looked at twice
  // while that runs, so a session that does not start can be explained.
  const launch = CHECK.launch;
  await until("tauri-driver to answer on its port", async () => (await fetch(`${base}/status`, { signal: AbortSignal.timeout(5000) })).ok).catch((error) => {
    record(launch, false, `${error.message}${driverOutput.length ? `; tauri-driver said: ${driverOutput.join("").replace(/\s+/g, " ").trim().slice(-400)}` : ""}`);
    throw error;
  });
  const snapshots = [];
  const looks = windows ? [20, 50].map((s) => setTimeout(() => snapshots.push(windowsSnapshot(`${s} s into the session's start`)), s * 1000)) : [];
  let started;
  try {
    // The main session's launch names the clock offset's step file (CHECK.connectionAdvance): on
    // Windows here, on Linux in tauri-driver's environment.
    started = await startSession({ variables: { [CLOCK_VARIABLE]: clockSteps } });
  } catch (error) {
    // On Windows, the two usual causes: a release build rather than the WebDriver build, whose
    // WebView2 opens no DevTools port (scripts/webdriver-build.mjs), and an msedgedriver of another
    // version than the WebView2 runtime. What the machine showed while the session started says which.
    const reason = `${error.message}${windows ? " (the app must be the WebDriver build, node scripts/webdriver-build.mjs, and msedgedriver the WebView2 runtime's version, --native-driver)" : ""}`;
    record(launch, false, reason);
    if (windows) {
      for (const snapshot of snapshots) console.log(snapshot);
      printDriverLog();
    }
    throw new Error(reason);
  } finally {
    looks.forEach(clearTimeout);
  }
  session = started.sessionId;
  // The engine the session drives (on Windows, the WebView2 runtime the app runs on) and, where the
  // driver says, its own version. On Windows the two must be the same version, all four parts (the
  // Desktop workflow gives tauri-driver the msedgedriver of the runtime's own version), so the launch
  // fails there when they differ, or when the session does not say; the checks after it still run.
  const capabilities = started.capabilities ?? {};
  const browserVersion = capabilities.browserVersion ?? null;
  const driverVersion = capabilities.msedge?.msedgedriverVersion?.split(" ")[0] ?? null;
  const engine = `${capabilities.browserName ?? "?"} ${browserVersion ?? "?"}${driverVersion ? `, driven by msedgedriver ${driverVersion}` : ""}`;
  info(`WebDriver session: ${engine}`);
  const sameVersion = !windows || (browserVersion !== null && driverVersion === browserVersion);
  record(
    launch,
    sameVersion,
    `${app.split(/[\\/]/).pop()} ${windows ? "started by the check, its session attached through tauri-driver (K8)" : "started by tauri-driver"}; ${engine}${sameVersion ? "" : `: msedgedriver must be the WebView2 runtime's own version (${browserVersion ?? "not reported"}), not ${driverVersion ?? "a version it did not report"}`}`,
  );
  await wd("POST", `/session/${session}/timeouts`, { script: 30000 });

  // Runs an async function body in the page; returns { ok, value } or { ok: false, error }.
  const inPage = (body) =>
    wd("POST", `/session/${session}/execute/async`, {
      script: `const done = arguments[arguments.length - 1];
        Promise.resolve().then(async () => { ${body} }).then(
          (value) => done({ ok: true, value: value === undefined ? null : value }),
          (error) => done({ ok: false, kind: error && typeof error === "object" && typeof error.kind === "string" ? error.kind : null, error: typeof error === "string" ? error : String(error && error.message ? error.message : error) }));`,
      args: [],
    });
  /** Where the page is: its origin, its path, and the mark the navigation checks gave its document (null: none, as in any new document). */
  const where = async () => (await inPage("return { origin: location.origin, path: location.pathname, document: window.__nativeCheckDocument ?? null };")).value;
  const invoke = (command, args = {}) => inPage(`return await window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)});`);
  const status = async () => (await invoke("session_status")).value;
  const settle = () => inPage("await new Promise((r) => setTimeout(r, 400));");
  const pageReady = () => until("the page", async () => (await inPage("return document.readyState === 'complete' && typeof window.__TAURI_INTERNALS__ === 'object';")).value, 30_000);

  await pageReady();
  const page = (await inPage(`return { origin: location.origin, secure: window.isSecureContext, opfs: typeof navigator.storage?.getDirectory === "function", agent: navigator.userAgent };`)).value;
  info(`origin ${page.origin}; secure context ${page.secure}; OPFS ${page.opfs ? "available" : "not available"}`);
  info(`web view ${page.agent}`);

  // ---- The page and its security policy ----
  // The app protocol's origin: https on Windows (useHttpsScheme), tauri: elsewhere.
  record(CHECK.origin, page.origin === (windows ? "https://tauri.localhost" : "tauri://localhost"), page.origin);

  // ---- The native title ----
  // The session's app: on Windows the youngest process of the build under test (msedgedriver launched it).
  // Read again when a later session starts (nextSession, after imageSignOut ends this one).
  let sessionApp = windows ? await youngestAppOnWindows().catch(() => null) : youngestApp();
  if (sessionApp !== null && !windows) {
    const environment = readFileSync(`/proc/${sessionApp}/environ`, "utf8").split("\0");
    info(`the app runs with the check's own data folder: ${environment.includes(`XDG_DATA_HOME=${join(scratch, "session")}`)}`);
  }

  // ---- The shell's identity (K24) ----
  // Each shell has an identifier of its own (tauri.test.conf.json gives the test shell
  // app.uniiverse.desktop.test), which names its data folder, where it takes its instance lock and
  // keeps its web view's storage, and on Windows its window's class, by which a second launch finds
  // it (src-tauri/src/instance.rs). The session's app must run as the mode's shell, never as the
  // other: pointed at the other shell, the check fails here. On Linux the session's data folder is the
  // check's own, so the lock found there is this launch's; on Windows it is the member's, and the
  // window's class is what tells the two shells apart.
  {
    const lockFile = "instance.lock";
    if (windows) {
      if (!win32.tool || sessionApp === null) record(CHECK.identity, false, win32.tool ? "the session's app is not among the processes of the build under test" : noWin32);
      else {
        const own = await win(["windows", sessionApp, IDENTIFIER]).catch(() => []);
        const other = await win(["windows", sessionApp, shell.otherIdentifier]).catch(() => []);
        const locked = existsSync(join(memberDataFolder, lockFile));
        record(
          CHECK.identity,
          own.length > 0 && other.length === 0 && locked,
          `the session's app has ${own.length} window(s) of the class ${IDENTIFIER} and ${other.length} of ${shell.otherIdentifier}; %LOCALAPPDATA%\\${IDENTIFIER}\\${lockFile} ${locked ? "is there" : "is missing"}`,
        );
      }
    } else {
      const data = join(scratch, "session");
      const locked = existsSync(join(data, IDENTIFIER, lockFile));
      const other = existsSync(join(data, shell.otherIdentifier));
      record(CHECK.identity, locked && !other, `the session's data folder holds ${IDENTIFIER}/${lockFile}: ${locked ? "yes" : "no"}; a folder of ${shell.otherIdentifier}: ${other ? "yes" : "no"}`);
    }
  }
  /** The session's window from outside: whether it is shown, and its title (X11's _NET_WM_NAME, Win32's window text). */
  const sessionWindow = async () => {
    if (windows) {
      const window = await win32Window(sessionApp);
      return window ? { shown: window.visible && !window.iconic, title: window.title } : null;
    }
    const window = appWindow(sessionApp);
    return window ? { shown: window.viewable, title: window.title } : null;
  };
  /**
   * The start's outcome in the window's document, held for a second with the page's title: a page
   * with its heading, a stop screen, the router's alert or the start's failure; null if none came
   * within 30 s. Since 8s the start renders the router only once native's status answered
   * (src/platform/start.ts), and the router then sets the page's title (src/router/metadata.ts), so
   * a check that sets the title comes after it. `first`: the outcome was there at the first look.
   */
  const startSettled = async () => {
    let last = null;
    let since = 0;
    let first = null;
    const outcome = await until(
      "the start's outcome",
      async () => {
        const now =
          (
            await inPage(`const stop = document.querySelector('[data-testid="start-stop"]')?.getAttribute("data-reason") ?? null;
              const heading = document.querySelector("h1")?.textContent.trim() || null;
              const alert = document.querySelector('[role="alert"]')?.textContent.trim() ?? null;
              const failed = document.body.innerText.trim().startsWith("UNIIVERSE could not start");
              return failed || stop !== null || heading !== null || alert !== null ? { path: location.pathname, failed, stop, heading, alert, title: document.title } : null;`)
          ).value ?? null;
        if (first === null) first = now !== null;
        const key = JSON.stringify(now);
        if (key !== last) {
          last = key;
          since = Date.now();
          return null;
        }
        return now !== null && Date.now() - since >= 1000 ? now : null;
      },
      30_000,
    ).catch(() => null);
    return { outcome, first: first === true };
  };
  const titleName = CHECK.title;
  if (runs("title")) {
    if (windows && !win32.tool) record(titleName, false, noWin32);
    else if (windows && sessionApp === null) record(titleName, false, "the session's app is not among the processes of the build under test");
    else if (!windows && (!x11 || sessionApp === null)) skip(titleName, noX11);
    else {
      try {
        // The window is read once it is shown (by the fallback at the latest), so this checks the title alone.
        await until("the app's window", async () => (await sessionWindow())?.shown, 10000);
        // The page sets its own title when its router renders, at the end of its start (8s): the
        // check's titles come after that, or the router's would replace the first of them.
        const start = await startSettled();
        const titles = ["Native check: one page title", "Native check: another page title"];
        const seenTitles = [];
        for (const title of titles) {
          await inPage(`document.title = ${JSON.stringify(title)};`);
          await settle();
          seenTitles.push({ page: (await inPage("return document.title;")).value, native: (await sessionWindow())?.title ?? null });
        }
        record(
          titleName,
          seenTitles.every((seen, i) => seen.page === titles[i] && seen.native === "UNIIVERSE"),
          `the start's outcome ${start.outcome ? `at ${start.outcome.path}, ${start.first ? "there at the check's first look" : "after the check began"}` : "not within 30 s"}; ` +
            seenTitles.map((seen) => `page "${seen.page}", window "${seen.native}"`).join("; "),
        );
      } catch (error) {
        if (!windows) throw error;
        failUndecided([titleName], error);
      }
    }
  }
  // ---- The page's policy: the one the shell works out for the folder it embeds (build/policy.mjs) ----
  // Tauri sends it with each HTML response: tauri.conf.json's policy with the hashes of the folder's
  // scripts, its directives in a HashMap's order, so compared as sets. The folder is the mode's shell's
  // own, as it was built for it (dist/, or dist-test/ for the test shell): the other's has other
  // scripts, so pointed at the other shell this fails. The release build also keeps to its budget.
  const policy = (await inPage(`const r = await fetch(location.href); return r.headers.get("content-security-policy") ?? document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content ?? "";`)).value ?? "";
  const directives = Object.fromEntries(policy.split(";").map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map(([name, ...sources]) => [name, sources]));
  const scriptSources = directives["script-src"] ?? [];
  // connect-src must hold the IPC sources, and nothing else but 'self' (build/policy.mjs, CONNECT_SRC).
  const connectProblems = connectSrcProblems(policy);
  /** The policy the shell serves with its folder's index.html, or why it could not be worked out. */
  const built = (() => {
    try {
      return servedPolicy(shell.dist, shell.config.app.security.csp);
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  })();
  const served = parsePolicy(policy);
  const differing = built.error ? [] : [...new Set([...Object.keys(served), ...Object.keys(built.sets)])].filter((name) => JSON.stringify(served[name]) !== JSON.stringify(built.sets[name]));
  const asBuilt = !built.error && samePolicy(policy, built.header);
  const policyBytes = Buffer.byteLength(policy, "utf8");
  const inBudget = mode !== "release" || (!built.error && withinBudget({ scripts: built.scripts, bytes: policyBytes }));
  const folder = `${basename(shell.dist)}/`;
  record(
    CHECK.policy,
    asBuilt &&
      inBudget &&
      connectProblems.length === 0 &&
      scriptSources.length > 0 &&
      scriptSources.every((s) => ["'self'", "'wasm-unsafe-eval'"].includes(s) || /^'(sha256|sha384|sha512|nonce)-/.test(s)) &&
      (directives["object-src"] ?? []).join(" ") === "'none'" &&
      (directives["frame-src"] ?? []).join(" ") === "'none'",
    [
      built.error ? `the policy for ${folder} could not be worked out (${built.error})` : asBuilt ? `the policy worked out for ${folder}` : `not the policy worked out for ${folder}: ${differing.join(", ")} differ`,
      `${policyBytes} bytes${mode === "release" ? `, ${built.scripts ?? "?"} script files (the release budget: ${RELEASE_BUDGET.policyBytes} bytes, ${RELEASE_BUDGET.scripts} files)` : ""}`,
      `script-src ${scriptSources.filter((s) => !s.startsWith("'sha")).join(" ")} and ${scriptSources.filter((s) => s.startsWith("'sha")).length} hashes of the app's own scripts`,
      `connect-src ${(directives["connect-src"] ?? []).join(" ")}${connectProblems.length ? ` (${connectProblems.join(", ")})` : ""}`,
    ].join("; "),
  );
  /** Keeps the policy's refusals in the page's document (again in each new one: a reload makes one). */
  const watchViolations = () =>
    inPage(`window.__check = { violations: [] };
    document.addEventListener("securitypolicyviolation", (e) => window.__check.violations.push({ directive: e.effectiveDirective || e.violatedDirective, blocked: String(e.blockedURI) }));`);
  await watchViolations();
  const violations = async () => (await inPage("return window.__check.violations.splice(0);")).value ?? [];

  // ---- Tauri's IPC transport ----
  // Tauri's IPC script posts each command to its custom protocol: ipc://localhost/<command> on Linux,
  // https://ipc.localhost/<command> on Windows (the main window uses the https scheme). If that request
  // fails (refused by the page's policy, or a blocked scheme), Tauri warns once and sends every later
  // command by postMessage for the rest of the page's life: the commands still answer, so no other
  // check would show it. This is the page's first command, watched from inside the page: the request
  // to the custom protocol and its outcome, Tauri's warning, and any policy refusal. Then a request
  // of the page's own to the same origin (without Tauri's invoke key, so Tauri refuses it with a 500
  // and runs nothing) shows whether the policy lets the origin through even if the app's own first
  // command had already switched to the fallback before the check began. On Windows the policy's
  // http://ipc.localhost is what lets https://ipc.localhost through (CSP 3 lets an http source match
  // the same host over https; nothing else in connect-src matches it): Desktop run 48451022675
  // (WebView2 158.0.4370.45) had the command answered by the custom protocol, with no fallback and no
  // refusal, so the policy needs no https entry and must keep that one.
  const transport = (
    await inPage(`const requests = [];
      const warnings = [];
      const fetchBefore = window.fetch;
      const warnBefore = console.warn;
      window.fetch = function (input, init) {
        const url = typeof input === "string" ? input : input && typeof input.url === "string" ? input.url : String(input);
        const answer = fetchBefore.apply(window, arguments);
        if (/^(ipc:|https?:\\/\\/ipc\\.localhost\\/)/.test(url)) {
          const request = { url, outcome: "pending" };
          requests.push(request);
          answer.then(
            (response) => { request.outcome = "answered"; request.status = response.status; request.tauri = response.headers.get("Tauri-Response"); },
            (error) => { request.outcome = "failed"; request.error = String(error && error.message ? error.message : error); });
        }
        return answer;
      };
      console.warn = function (...args) {
        warnings.push(args.map((a) => String(a && a.message ? a.message : a)).join(" "));
        return warnBefore.apply(console, args);
      };
      let outcome;
      try {
        outcome = { answered: true, value: await window.__TAURI_INTERNALS__.invoke("session_status", {}) };
      } catch (error) {
        outcome = { answered: false, error: String(error && error.message ? error.message : error) };
      } finally {
        window.fetch = fetchBefore;
        console.warn = warnBefore;
      }
      const probeUrl = window.__TAURI_INTERNALS__.convertFileSrc("native_check_probe", "ipc");
      const probe = await fetchBefore.call(window, probeUrl, { method: "POST", body: "{}", headers: { "Content-Type": "application/json" } }).then(
        (response) => ({ url: probeUrl, outcome: "answered", status: response.status }),
        (error) => ({ url: probeUrl, outcome: "failed", error: String(error && error.message ? error.message : error) }));
      return { ...outcome, requests, warnings, probe };`)
  ).value;
  await settle();
  const ipcRefusals = (await violations()).filter((v) => /ipc/i.test(v.blocked));
  const ipcRequests = transport.requests.filter((r) => /\/session_status$/.test(r.url));
  const fellBack = transport.warnings.some((w) => w.includes("IPC custom protocol failed"));
  record(
    CHECK.transport,
    transport.answered && ipcRequests.length === 1 && ipcRequests[0].outcome === "answered" && ipcRequests[0].tauri === "ok" && !fellBack && ipcRefusals.length === 0 && transport.probe.outcome === "answered",
    [
      ipcRequests.length
        ? ipcRequests.map((r) => `${r.url.replace(/\/session_status$/, "")} ${r.outcome}${r.status ? ` (${r.status}, ${r.tauri ?? "no Tauri-Response"})` : ""}${r.error ? ` (${r.error})` : ""}`).join(", ")
        : "no custom-protocol request (the fallback was already in use)",
      transport.answered ? "the command answered" : `the command failed: ${transport.error}`,
      fellBack ? "Tauri warned that the custom protocol failed and switched to postMessage" : "no fallback warning",
      ipcRefusals.length ? `policy refusals: ${ipcRefusals.map((v) => `${v.directive} ${v.blocked}`).join(", ")}` : "no policy refusal",
      `the page's own request to ${transport.probe.url.replace(/\/native_check_probe$/, "")} ${transport.probe.outcome}${transport.probe.status ? ` (${transport.probe.status})` : ""}${transport.probe.error ? ` (${transport.probe.error})` : ""}`,
    ].join("; "),
  );

  const before = seen.length;
  const direct = await inPage(`try { await fetch(${JSON.stringify(`${serverOrigin.origin}/api/desktop/echo`)}); return "sent"; } catch (e) { return "refused"; }`);
  const other = await inPage(`try { await fetch("https://example.com/"); return "sent"; } catch (e) { return "refused"; }`);
  await settle();
  const connect = await violations();
  record(
    CHECK.isolation,
    direct.value === "refused" && other.value === "refused" && seen.length === before && connect.filter((v) => v.directive.startsWith("connect-src")).length >= 2,
    `server ${direct.value}, other host ${other.value}, connect-src violations ${connect.filter((v) => v.directive.startsWith("connect-src")).length}, ${sawSince(before)}`,
  );
  // Code from strings, tried in a task of the page's own (a timer). A WebDriver script is a DevTools
  // evaluation, and on Chromium, so in WebView2, eval and new Function run inside one whatever the
  // page's policy says: in Desktop run 48451022675 both ran inside the script, and Chromium 158 gave
  // the same locally, with EvalError from a timer under the same policy. So the script's own attempt
  // tests the driver, not the page: it is shown, not judged.
  const fromTimer = (code) => `return await new Promise((resolve) => setTimeout(() => { try { ${code}; resolve("ran"); } catch (e) { resolve(e.name); } }, 0));`;
  const inScript = (code) => `try { ${code}; return "ran"; } catch (e) { return e.name; }`;
  const evaluated = (await inPage(fromTimer(`eval("1 + 1")`))).value;
  const constructed = (await inPage(fromTimer(`new Function("return 1")()`))).value;
  await settle();
  const evalRefusals = (await violations()).filter((v) => v.blocked === "eval").length;
  const scripted = [(await inPage(inScript(`eval("1 + 1")`))).value, (await inPage(inScript(`new Function("return 1")()`))).value];
  await settle();
  await violations();
  record(
    CHECK.evaluation,
    evaluated === "EvalError" && constructed === "EvalError",
    `in the page's own task: eval ${evaluated}, Function ${constructed}, policy refusals of eval ${evalRefusals}; inside the WebDriver script itself: eval ${scripted[0]}, Function ${scripted[1]}`,
  );
  // A frame is refused by the policy's frame-src, or by the shell: WebKitGTK asks the navigation
  // handler about frames too, so on Linux a frame's https address could reach the opener. Either
  // way no document loads in it; which one refused it is recorded. WebKitGTK leaves a refused frame
  // on about:blank; Chromium, so WebView2, puts its own error page in it, of an opaque origin the
  // page cannot read (Chromium 158 locally: contentDocument null), so on Windows the frame must be
  // unreadable and the policy's frame-src refusal must name the frame's own address.
  const frameMark = openedAddresses().length;
  const frameAddress = "https://native-check-8.example.invalid/frame";
  await inPage(`const inline = document.createElement("script"); inline.textContent = "window.__inlineRan = true"; document.head.append(inline);
    const remote = document.createElement("script"); remote.src = "https://example.com/x.js"; document.head.append(remote);
    const frame = document.createElement("iframe"); frame.id = "native-check-8"; frame.src = ${JSON.stringify(frameAddress)}; document.body.append(frame);
    const image = document.createElement("img"); image.setAttribute("onerror", "window.__handlerRan = true"); image.src = "data:image/png;base64,AAAA"; document.body.append(image);`);
  await settle();
  await sleep(300);
  const injected = await violations();
  const ran = (
    await inPage(`const ran = { inline: window.__inlineRan === true, handler: window.__handlerRan === true, frame: document.getElementById("native-check-8")?.contentDocument?.URL ?? null };
      document.querySelectorAll("iframe, img[onerror]").forEach((e) => e.remove()); return ran;`)
  ).value;
  const kinds = new Set(injected.map((v) => v.directive.replace(/-(elem|attr)$/, "")));
  const frameOpened = opener ? openedAddresses().length - frameMark : 0;
  const frameRefusedBy = [kinds.has("frame-src") && "the policy's frame-src", frameOpened > 0 && "the shell, which handed its address to the opener"].filter(Boolean);
  const frameOrigin = new URL(frameAddress).origin;
  const frameRefusal = injected.some((v) => v.directive === "frame-src" && v.blocked.startsWith(frameOrigin));
  const frameEmpty = windows ? ran.frame === null && frameRefusal : ran.frame === "about:blank";
  const frameHolds = ran.frame === "about:blank" ? "loaded no document" : ran.frame === null ? `holds an unreadable document${windows ? " (Chromium's error page for a refused frame)" : ""}` : "holds a document";
  record(
    CHECK.injected,
    !ran.inline && !ran.handler && kinds.has("script-src") && frameRefusedBy.length > 0 && frameEmpty,
    `inline ran ${ran.inline}, handler ran ${ran.handler}, violations ${[...new Set(injected.map((v) => v.directive))].join(", ")}; the frame ${frameHolds}, refused by ${frameRefusedBy.join(" and ") || "nothing"}${windows ? `, ${frameRefusal ? "a frame-src refusal of its own address" : "no frame-src refusal of its own address"}` : ""}${opener ? `; the opener was asked ${frameOpened} time(s)` : ""}`,
  );
  // The shell refuses about:blank but lets a frame the app writes itself load: WebKitGTK asks about frames too.
  const written = (
    await inPage(`const frame = document.createElement("iframe"); frame.srcdoc = '<!doctype html><html><head><meta charset="utf-8"></head><body><p id="native-check">written</p></body></html>'; document.body.append(frame);
      for (let i = 0; i < 40 && !frame.contentDocument?.getElementById("native-check"); i++) await new Promise((r) => setTimeout(r, 50));
      const seen = { url: frame.contentDocument?.URL ?? null, text: frame.contentDocument?.getElementById("native-check")?.textContent ?? null }; frame.remove(); return seen;`)
  ).value;
  record(
    CHECK.srcdoc,
    written?.url === "about:srcdoc" && written?.text === "written",
    `the frame's document ${written?.url ?? "unreadable"}, its content ${written?.text === "written" ? "there" : "missing"}`,
  );

  // ---- Navigation and new windows: the shell's policy (src-tauri/src/links.rs) ----
  // The page has stayed while the window holds the same document, which the check marks
  // (native-check-window.mjs, pageStayed): not while its address is the same, since the app's own
  // router moves the address within the document (the release build's start sends "/" to /login
  // while signed out, 8s, and before 8s sent it to /public, on Windows at times while these checks
  // run: Desktop run 48705294799).
  /** Gives the page's document a mark of its own: a new document, at any address, has none. */
  const markDocument = async () => {
    const mark = randomUUID();
    await inPage(`window.__nativeCheckDocument = ${JSON.stringify(mark)};`);
    return mark;
  };
  const home = { ...(await where()), document: await markDocument() };
  const stayed = (at) => pageStayed(home, at);
  /** Back to the page the checks started from if a navigation took the web view elsewhere (a failed check), so the checks after it still run in the app. */
  const backHome = async () => {
    if (stayed(await where().catch(() => null))) return;
    await wd("POST", `/session/${session}/url`, { url: `${home.origin}${home.path}` });
    await until("the app's page again", async () => (await inPage("return document.readyState === 'complete' && typeof window.__TAURI_INTERNALS__ === 'object';")).value);
    home.document = await markDocument();
  };
  const windowCount = async () => (await wd("GET", `/session/${session}/window/handles`)).length;

  const externalName = CHECK.external;
  if (runs("external")) {
    if (!opener) skip(externalName, noOpener);
    else {
      const address = "https://native-check-4.example.invalid/a/page?q=1";
      const mark = openedAddresses().length;
      await inPage(`location.href = ${JSON.stringify(address)};`);
      const added = await openedSince(mark, 1);
      const at = await where().catch(() => null);
      const count = await windowCount();
      record(externalName, added.length === 1 && added[0] === address && stayed(at) && count === 1, `${asked(added, [address])}; the page ${stayed(at) ? "stayed" : "left"}; ${count} window(s)`);
      await backHome();
    }
  }

  const refusedName = CHECK.refused;
  // Staying is not enough: no refused address may receive anything. The check's own server is one
  // of them, so it would see a request that left. WebView2 may send a navigation's GET while the
  // shell's navigation handler is still answering (Windows run 48666020174: the page stayed for all
  // 13, and the server saw 1), so on Windows the shell answers such requests itself (src/links.rs).
  if (runs("refused")) {
    const refused = [
      windows ? "file:///C:/Windows/win.ini" : "file:///etc/hostname",
      "mailto:native-check-6@example.invalid",
      "data:text/plain,x",
      "http://native-check-6.example.invalid/",
      "https://127.0.0.1/",
      "https://localhost./",
      `${serverOrigin.origin}/native-check-6`,
      "ms-settings:display",
      "about:blank",
      // Tauri counts pages of its own schemes as the app's for IPC: the IPC and the image scheme,
      // as Linux and as Windows address them.
      "ipc://localhost/native-check-6",
      "https://ipc.localhost/native-check-6",
      "imagecache://localhost/native-check-6.png",
      "https://imagecache.localhost/native-check-6.png",
    ];
    const mark = openedAddresses().length;
    const requests = seen.length;
    const left = [];
    for (const address of refused) {
      await inPage(`location.href = ${JSON.stringify(address)};`);
      await sleep(600);
      if (!stayed(await where().catch(() => null))) {
        left.push(address);
        await backHome();
      }
    }
    await sleep(400);
    const added = openedAddresses().slice(mark);
    record(
      refusedName,
      left.length === 0 && added.length === 0 && seen.length === requests,
      `the page stayed for ${refused.length - left.length} of ${refused.length}${left.length ? ` (it left for ${left.join(", ")})` : ""}; ${describeHandOff(opener, added.length)}; ${sawSince(requests)}`,
    );
  }

  // ---- Phase 8's N8, its script half: the website's server routes on the app's own origin ----
  // Tauri answers a path the bundle does not hold with index.html, so a script's location.href to
  // /api/auth/logout would load the app there. The shell refuses the app's origin at /api and below
  // (src-tauri/src/links.rs, classify), and on Windows also answers their document requests itself;
  // the page stays, and nothing reaches the server. A sign-out form's POST that escaped the page's
  // handler is N8's other half, with the page's sign-out.
  if (runs("apiNavigation")) {
    const routes = ["/api/auth/logout", "/api", "/api/desktop/session?x=1#y"];
    const mark = openedAddresses().length;
    const requests = seen.length;
    const left = [];
    for (const route of routes) {
      await inPage(`location.href = ${JSON.stringify(route)};`);
      await sleep(600);
      if (!stayed(await where().catch(() => null))) {
        left.push(route);
        await backHome();
      }
    }
    await sleep(400);
    const added = openedAddresses().slice(mark);
    record(
      CHECK.apiNavigation,
      left.length === 0 && added.length === 0 && seen.length === requests,
      `the page stayed for ${routes.length - left.length} of ${routes.length}${left.length ? ` (it left for ${left.join(", ")})` : ""}; ${opener ? `the opener was asked ${added.length} time(s)` : "the app's own origin is never one the shell hands to the system browser"}; ${sawSince(requests)}`,
    );
  }

  // ---- Phase 8's N8, its form half (8u): a form's POST on the app's own origin ----
  // The page takes a form's submit in the capture phase, before anything of it (src/platform/sign-out.ts): a POST to
  // the app's own /api is prevented, and /api/auth/logout's then signs out through native, which restarts the app, so
  // this check never submits that one through the handler. form.submit() fires no submit event and escapes the
  // handler: the shell refuses the app's origin at /api and below (src-tauri/src/links.rs), and the page stays, with
  // nothing sent. The handler's own part, on this web view: a requestSubmit to another of the app's /api routes,
  // prevented, the page staying. A sign-out would restart the app: the same processes before and after say none came.
  if (runs("apiForms")) {
    const escaped = "/api/auth/logout";
    const handled = "/api/native-check-n8";
    const mark = openedAddresses().length;
    const requests = seen.length;
    const processes = (await appProcesses()).map((p) => p.name).sort();
    const prevented = (
      await inPage(`const form = document.createElement("form"); form.method = "post"; form.action = ${JSON.stringify(handled)}; form.hidden = true; document.body.append(form);
        let prevented = null; const look = (event) => { prevented = event.defaultPrevented; };
        // The document's bubble phase: after the page's capture listener, which comes first.
        document.addEventListener("submit", look);
        try { form.requestSubmit(); } finally { document.removeEventListener("submit", look); form.remove(); }
        return prevented;`).catch(() => null)
    )?.value;
    await sleep(600);
    const afterHandled = await where().catch(() => null);
    if (!stayed(afterHandled)) await backHome();
    await inPage(`const form = document.createElement("form"); form.method = "post"; form.action = ${JSON.stringify(escaped)}; form.hidden = true; form.id = "native-check-n8"; document.body.append(form); form.submit(); return true;`).catch(() => null);
    await sleep(600);
    const afterEscaped = await where().catch(() => null);
    if (stayed(afterEscaped)) await inPage(`document.getElementById("native-check-n8")?.remove(); return true;`).catch(() => null);
    else await backHome();
    await sleep(400);
    const added = openedAddresses().slice(mark);
    const restarted = JSON.stringify((await appProcesses()).map((p) => p.name).sort()) !== JSON.stringify(processes);
    record(
      CHECK.apiForms,
      prevented === true && stayed(afterHandled) && stayed(afterEscaped) && added.length === 0 && seen.length === requests && !restarted,
      `a requestSubmit to ${handled}: ${prevented === true ? "prevented by the page's handler" : prevented === false ? "NOT prevented" : "not seen"}, the page ${stayed(afterHandled) ? "stayed" : "left"}; form.submit() to ${escaped}: the page ${stayed(afterEscaped) ? "stayed" : "left"}; ${restarted ? "the app's processes CHANGED (a sign-out restarts it)" : "the app's processes the same"}; ${opener ? `the opener was asked ${added.length} time(s)` : "the app's own origin is never one the shell hands to the system browser"}; ${sawSince(requests)}`,
    );
  }

  const newWindowName = CHECK.newWindow;
  if (runs("newWindow")) {
    if (!opener) skip(newWindowName, noOpener);
    else {
      // A real click (WebDriver's Element Click), as a member's: WebKitGTK opens windows from a
      // script only during a user's gesture.
      const address = "https://native-check-5.example.invalid/new-window";
      await inPage(`const link = document.createElement("a"); link.id = "native-check-5"; link.href = ${JSON.stringify(address)}; link.target = "_blank"; link.rel = "noopener noreferrer"; link.textContent = "Native check 5";
        link.style.cssText = "position:fixed;left:8px;top:8px;z-index:2147483647;display:block;padding:12px 16px;background:#fff;color:#000"; document.body.append(link);`);
      const element = await wd("POST", `/session/${session}/element`, { using: "css selector", value: "#native-check-5" });
      const mark = openedAddresses().length;
      await wd("POST", `/session/${session}/element/${element[ELEMENT]}/click`, {});
      const added = await openedSince(mark, 1);
      const at = await where().catch(() => null);
      const count = await windowCount();
      await inPage(`document.getElementById("native-check-5")?.remove();`).catch(() => {});
      record(newWindowName, added.length === 1 && added[0] === address && stayed(at) && count === 1, `${asked(added, [address])}; the page ${stayed(at) ? "stayed" : "left"}; ${count} window(s)`);
      await backHome();
    }
  }

  // ---- Native commands ----
  const first = await invoke("session_status");
  record(
    CHECK.granted,
    first.ok && first.value.state === "none" && first.value.server === serverOrigin.origin && first.value.updates === false,
    first.ok ? `state ${first.value.state}; the server ${first.value.server === serverOrigin.origin ? "the build's" : "another"}; updates ${first.value.updates}` : first.error,
  );
  const refusedCommands = [
    ["plugin:window|set_title", { label: "main", value: "changed" }],
    // The window is the shell's: the page can neither show, move, resize nor focus it, open
    // another, or reach the plugins the shell does without (opener, window state).
    ["plugin:window|show", { label: "main" }],
    ["plugin:window|set_size", { label: "main", value: { Logical: { width: 800, height: 600 } } }],
    ["plugin:window|set_position", { label: "main", value: { Logical: { x: 0, y: 0 } } }],
    ["plugin:window|set_focus", { label: "main" }],
    ["plugin:webview|create_webview_window", { options: { label: "second", url: "https://example.com/" } }],
    ["plugin:opener|open_url", { url: "https://example.com/" }],
    ["plugin:window-state|restore_state", { label: "main", flags: 63 }],
    ["plugin:webview|set_webview_zoom", { label: "main", value: 2 }],
    ["plugin:path|resolve_directory", { directory: 1 }],
    ["plugin:app|version", {}],
    ["plugin:event|emit", { event: "x", payload: null }],
    ["plugin:updater|check", {}],
    ["plugin:fs|read_text_file", { path: windows ? "C:\\Windows\\win.ini" : "/etc/hostname" }],
    ["plugin:shell|open", { path: "https://example.com/" }],
    ["plugin:http|fetch", { clientConfig: { method: "GET", url: "https://example.com/" } }],
    ["no_such_command", {}],
  ];
  const answered = [];
  for (const [command, args] of refusedCommands) {
    const result = await invoke(command, args);
    if (result.ok) answered.push(command);
  }
  record(CHECK.refusedCommands, answered.length === 0, answered.length ? `answered: ${answered.join(", ")}` : `${refusedCommands.length} refused`);
  const update = await invoke("update_check");
  record(CHECK.updateCheck, !update.ok && update.kind === "update" && typeof update.error === "string", update.ok ? "answered" : `${update.kind}: ${update.error}`);
  // The connection state (9ab; client.md 3.8): signed out, so no pull applied in the session.
  const connection = await invoke("connection_state");
  const state = connection.ok ? connection.value : null;
  const sinceStarted = Date.now();
  const since = Number.isSafeInteger(state?.version) ? await invoke("connection_state", { since: state.version - 1 }) : null;
  const sinceTookMs = Date.now() - sinceStarted;
  const forged = await invoke("connection_state", { applied: 4_000_000_000 });
  const connectionProblems = connectionStateProblems({ value: state, since: since?.ok ? since.value : null, sinceTookMs, forged, now: Date.now() });
  record(
    CHECK.connectionState,
    connectionProblems.length === 0,
    connectionProblems.length
      ? connectionProblems.join("; ")
      : `locked as never, in sight, ${state.pageLoads} page load(s), the boot time before now; the long-poll for an older version answered in ${sinceTookMs} ms; a forged stamp refused as notRelayed`,
  );
  // The native check's clock offset (9ab; kickoff answer 5.3): one step of the shell's clocks through
  // the WebDriver build's step file, which the main session's launch names. Its files are removed
  // after it, so that no later launch reads the step; this process keeps its clocks moved, which no
  // later row reads.
  const beforeStep = (await invoke("connection_state")).value ?? null;
  const shellSteps = shellClock(clockSteps);
  const stepped = await shellSteps.advance(CLOCK_STEP_MS).then(
    (value) => ({ ok: /** @type {const} */ (true), ...value }),
    (error) => ({ ok: /** @type {const} */ (false), why: error instanceof Error ? error.message : String(error) }),
  );
  const afterStep = stepped.ok ? ((await invoke("connection_state")).value ?? null) : null;
  shellSteps.remove();
  const stepProblems = connectionAdvanceProblems({ before: beforeStep, after: afterStep, step: stepped });
  record(
    CHECK.connectionAdvance,
    stepProblems.length === 0,
    stepProblems.length
      ? stepProblems.join("; ")
      : `step ${stepped.step} of ${CLOCK_STEP_MS / 60_000} minutes acknowledged in ${stepped.ackMs} ms; ${beforeStep.recentLoads} recent page load(s) before it, none after; ${afterStep.pageLoads} page load(s), the version and the lock as they were`,
  );

  // ---- Server calls through the native side (page script may use the action call, K6, and phase 9's three sync routes, each copy-only, 9aa; these rows send the action call) ----
  /** A sign-in through the shell's command, with an attempt id of its own unless one is given (K11). */
  const signIn = (password = USER.password, attempt = randomUUID()) => invoke("sign_in", { attempt, username: USER.username, password });
  /** An action call through server_request, as the page makes one (src/platform/server-actions.ts: { action, args }). */
  const action = (name, args = null) => invoke("server_request", { method: "POST", path: ACTION_ROUTE, body: { action: name, args } });
  /** Whether a token the server gave is anywhere in `value`, as JSON. */
  const holdsToken = (value) => {
    const text = JSON.stringify(value) ?? "";
    return issued.some((token) => text.includes(token));
  };
  /** The requests since `mark` that carried `token` as their bearer. */
  const bearing = (mark, token) => seen.slice(mark).filter((request) => token !== null && request.authorization === `Bearer ${token}`);
  const quiet = seen.length;
  const signedOut = await action("echo");
  const method = await invoke("server_request", { method: "DELETE", path: ACTION_ROUTE });
  const outside = await invoke("server_request", { method: "POST", path: "/api/auth/session" });
  const elsewhere = await invoke("server_request", { method: "POST", path: `https://example.com${ACTION_ROUTE}` });
  const climbing = await invoke("server_request", { method: "POST", path: "/api/desktop/../auth/session" });
  // Native errors reach the page as { kind, message } (src-tauri/src/error.rs): the kind for code, the message for people.
  record(
    CHECK.refusedCalls,
    signedOut.kind === "signedOut" && signedOut.error === "not signed in" &&
      method.kind === "method" && /^method not allowed/.test(method.error ?? "") &&
      [outside, elsewhere, climbing].every((r) => r.kind === "path" && /^not a desktop endpoint/.test(r.error ?? "")) &&
      seen.length === quiet,
    `signed out: ${signedOut.kind}; DELETE: ${method.kind}; outside: ${outside.kind}; other host: ${elsewhere.kind}; "..": ${climbing.kind}; ${sawSince(quiet)}`,
  );

  // A refused sign-in reaches the page as the server's code and text, and changes nothing (K3).
  const wrong = await signIn("not-the-password");
  const afterWrong = await status();
  record(
    CHECK.wrongSignIn,
    wrong.ok && wrong.value.status === 401 && wrong.value.body?.ok === false && wrong.value.body?.error === "credentials" && wrong.value.restarting === false && afterWrong?.state === "none",
    wrong.ok ? `status ${wrong.value.status}; code ${wrong.value.body?.error}; state after ${afterWrong?.state}` : wrong.error,
  );

  // The 200's token goes to the credential store alone: the page gets { ok: true } and the state.
  const signedIn = await signIn();
  const afterSignIn = await status();
  const stored = (await inPage("return JSON.stringify({ cookie: document.cookie, local: { ...localStorage }, session: { ...sessionStorage } });")).value ?? "";
  record(
    CHECK.signIn,
    signedIn.ok &&
      signedIn.value.status === 200 &&
      JSON.stringify(signedIn.value.body) === JSON.stringify({ ok: true }) &&
      signedIn.value.restarting === false &&
      afterSignIn?.state === "live" &&
      afterSignIn.userId === MEMBER &&
      issued.length > 0 &&
      !holdsToken([signedIn, afterSignIn, stored]),
    signedIn.ok
      ? `status ${signedIn.value.status}; answer fields ${Object.keys(signedIn.value.body ?? {}).join(", ")}; state after ${afterSignIn?.state}${afterSignIn?.userId === MEMBER ? ", the member's" : ""}; a token in the answer, the state or the page's storage: ${holdsToken([signedIn, afterSignIn, stored])}`
      : signedIn.error,
  );

  // The action call's route, POST alone, with the session's bearer; GET on it sends nothing.
  let mark = seen.length;
  const post = await action("echo", { probe: 1 });
  const get = await invoke("server_request", { method: "GET", path: ACTION_ROUTE });
  const calls = seen.slice(mark);
  record(
    CHECK.bearer,
    post.ok && post.value.status === 200 && post.value.body?.received?.probe === 1 && post.value.ended === false && !get.ok && get.kind === "method" && calls.length === 1 && bearing(mark, lastToken()).length === 1 && !holdsToken([post, get]),
    `POST ${post.value?.status ?? post.error}; GET ${get.ok ? `answered ${get.value?.status}` : `refused (${get.kind})`}; bearer on ${bearing(mark, lastToken()).length} of ${calls.length}`,
  );

  // ---- Phase 8's N9: the session's own routes, and the action call's other forms, are refused and send nothing (K6) ----
  // Signed in, so that only the allowlist can refuse them: the path and its query (a path the
  // allowlist does not name, a query, a trailing slash), then the method.
  const routes = [
    ["GET", "/api/desktop/session"],
    ["POST", "/api/desktop/session"],
    ["GET", "/api/desktop/session?x=1"],
    ["POST", "/api/desktop/session?x=1"],
    ["GET", "/api/desktop/session/"],
    ["POST", "/api/desktop/session/"],
    ["POST", "/api/desktop/session/end"],
    ["POST", "/api/desktop/session/end?x"],
    ["POST", `${ACTION_ROUTE}?x=1`],
    ["POST", `${ACTION_ROUTE}/`],
    ["GET", ACTION_ROUTE],
  ];
  mark = seen.length;
  const notRefused = [];
  for (const [verb, path] of routes) {
    const result = await invoke("server_request", { method: verb, path, body: { action: "echo", args: null } });
    const expected = verb === "GET" && path === ACTION_ROUTE ? "method" : "path";
    if (result.ok || result.kind !== expected) notRefused.push(`${verb} ${path}: ${result.ok ? `answered ${result.value?.status}` : result.kind}`);
  }
  const afterRoutes = await status();
  record(
    CHECK.refusedRoutes,
    notRefused.length === 0 && seen.length === mark && afterRoutes?.state === "live",
    `${routes.length - notRefused.length} of ${routes.length} refused by their kind${notRefused.length ? ` (not: ${notRefused.join("; ")})` : ""}; ${sawSince(mark)}; the session ${afterRoutes?.state === "live" ? "stayed live" : `is ${afterRoutes?.state}`}`,
  );

  // ---- N2: the server's version gate (K17) ----
  // The server refuses a desktop older than it accepts with 426 and { ok: false, error: "outdated" },
  // the body being the authority (src/proxy.ts). server_request hands both to the page as any other
  // answer, and keeps the session: only a 401 ends it (src-tauri/src/commands.rs).
  const gate = seen.length;
  const gatedPost = await action("outdated", { probe: 2 });
  const gated = seen.slice(gate);
  const afterGate = await status();
  /** Whether a server_request's outcome is the gate's answer, its status and its body as the server sent them, the session kept. */
  const gateAnswer = (result) =>
    result.ok && result.value?.status === 426 && result.value.ended === false && JSON.stringify(Object.entries(result.value.body ?? {}).sort()) === JSON.stringify([["error", "outdated"], ["ok", false]]);
  const describeGated = (result) => (result.ok ? `${result.value.status} ${JSON.stringify(result.value.body)}, ended ${result.value.ended}` : `${result.kind}: ${result.error}`);
  record(
    CHECK.outdated,
    gateAnswer(gatedPost) && gated.length === 1 && bearing(gate, lastToken()).length === 1 && afterGate?.state === "live",
    `POST ${describeGated(gatedPost)}; bearer on ${bearing(gate, lastToken()).length} of ${gated.length}; state after: ${afterGate?.state}`,
  );
  // A gate that ended the session has failed above: signed in again, so the checks after it still run.
  if (afterGate?.state !== "live") await signIn();

  const hop = seen.length;
  const redirect = await action("redirect");
  record(CHECK.redirect, redirect.ok && redirect.value.status === 302 && seen.length - hop === 1, `status ${redirect.value?.status ?? redirect.error}, requests ${seen.length - hop}`);

  // ---- Phase 8's N3: one attempt id, one sign-in (K11) ----
  // Two sign_in calls with one attempt id at once, and a third with it after them: the server sees
  // one sign-in (one at a time, and the repeated attempt gets the first one's outcome), and each
  // call gets that outcome.
  mark = seen.length;
  const attempt = randomUUID();
  const attemptArgs = JSON.stringify({ attempt, username: USER.username, password: USER.password });
  const atOnce = await inPage(`const call = () => window.__TAURI_INTERNALS__.invoke("sign_in", ${attemptArgs}).then((value) => ({ ok: true, value }), (error) => ({ ok: false, error: String(error && error.message ? error.message : error) }));
    return await Promise.all([call(), call()]);`);
  const after = await signIn(USER.password, attempt);
  const outcomes = [...(atOnce.ok && Array.isArray(atOnce.value) ? atOnce.value : [{ ok: false, error: atOnce.error }]), after];
  const signIns = seen.slice(mark).filter((request) => requestKind(request) === "sign_in");
  const afterAttempt = await status();
  record(
    CHECK.attempt,
    signIns.length === 1 && outcomes.length === 3 && outcomes.every((o) => o.ok && o.value?.status === 200 && o.value.body?.ok === true) && afterAttempt?.state === "live" && !holdsToken(outcomes),
    `${signIns.length} sign-in request(s) for three calls with one attempt id; their outcomes ${outcomes.map((o) => (o.ok ? o.value?.status : `an error (${o.error})`)).join(", ")}; state after ${afterAttempt?.state}`,
  );

  // ---- Phase 8's N4: a 401 for an earlier session's token changes nothing (K12, forget_if) ----
  // An action call is held at the server with the session's token; a second sign-in replaces the
  // session (the earlier token goes to the pending end); then the held call gets its 401. The
  // second session stays live, and the next request carries its token.
  try {
    // The earlier sessions' ends, which sign-in sends in the background (K12), first.
    const holder = lastToken();
    await until("the earlier sessions' ends at the server", () => issued.every((token) => token === holder || !liveTokens.has(token)), 10_000).catch(() => null);
    mark = seen.length;
    await inPage(`window.__nativeCheckHeld = window.__TAURI_INTERNALS__.invoke("server_request", ${JSON.stringify({ method: "POST", path: ACTION_ROUTE, body: { action: "hold", args: null } })})
      .then((value) => ({ ok: true, value }), (error) => ({ ok: false, kind: error && typeof error.kind === "string" ? error.kind : null, error: String(error && error.message ? error.message : error) }));`);
    await until("the held action call at the server", () => held.length === 1, 15_000);
    const heldWith = bearing(mark, holder).length === 1;
    const again = await signIn();
    const second = lastToken();
    answerHeld(401, { ok: false, error: "signed-out" });
    const heldReply = (await inPage("return await window.__nativeCheckHeld;")).value;
    const refreshMark = seen.length;
    const refreshed = await invoke("session_status", { refresh: true });
    const refreshedWith = bearing(refreshMark, second).filter((request) => request.method === "GET" && request.path === "/api/desktop/session").length;
    record(
      CHECK.heldAnswer,
      heldWith &&
        again.ok &&
        again.value?.status === 200 &&
        second !== holder &&
        heldReply?.ok === true &&
        heldReply.value?.status === 401 &&
        heldReply.value.ended === false &&
        refreshed.ok &&
        refreshed.value.state === "live" &&
        refreshedWith === 1,
      `held with the first session's token: ${heldWith}; the second sign-in ${again.ok ? again.value?.status : again.error}; the held call's answer ${heldReply?.ok ? `${heldReply.value?.status}, ended ${heldReply.value?.ended}` : `an error (${heldReply?.kind ?? heldReply?.error})`}; then the state ${refreshed.ok ? refreshed.value.state : refreshed.error}, its refresh with the second session's token: ${refreshedWith === 1}`,
    );
  } catch (error) {
    failUndecided([CHECK.heldAnswer], error);
  } finally {
    answerHeld(401, { ok: false, error: "signed-out" });
    await inPage("delete window.__nativeCheckHeld;").catch(() => {});
  }

  // A 401 signed-out on the action call ends the session: the page is told (ended), and the record
  // is kept ended, its token kept for the end check (K3) and, once a sign-out or a sign-in lets the
  // record go, the server's end (K2); no other request carries it.
  if ((await status())?.state !== "live") await signIn();
  const expired = await action("expire");
  const afterExpiry = await status();
  record(
    CHECK.expired,
    expired.ok && expired.value.status === 401 && expired.value.ended === true && afterExpiry?.state === "ended" && afterExpiry.userId === MEMBER,
    `status ${expired.value?.status ?? expired.error}; ended ${expired.value?.ended}; state after ${afterExpiry?.state}`,
  );

  /**
   * The next session, once the last has ended (imageSignOut's last scan, or a sign-out's restart): a
   * new launch of the app, its page ready, the policy's refusals watched and its document the checks'
   * home; the session's app read again, whose window the second launch's check reads on Windows; and
   * there the web view's profile looked for again, since each session's is its own.
   */
  const nextSession = async () => {
    session = (await startSession()).sessionId;
    await wd("POST", `/session/${session}/timeouts`, { script: 30000 });
    await pageReady();
    await watchViolations();
    Object.assign(home, await where(), { document: await markDocument() });
    sessionApp = windows ? await youngestAppOnWindows().catch(() => null) : youngestApp();
    webViewFolders = null;
  };
  /**
   * Signs out through the shell (K2): the app restarts by itself, outside the driver, and its next
   * process ends the session at the server. The sign-out's answer and the restart (awaitRestart, null
   * when none was asked). The session that drove the old process is over: the caller ends the new
   * one (endRestarted) and goes on in the next session.
   */
  const signOutRestarting = async () => {
    const before = await appProcesses();
    const answer = await invoke("sign_out");
    const restart = answer.ok && answer.value?.restarting === true ? await awaitRestart(before) : null;
    return { answer, restart };
  };
  /**
   * Signs out where a check needs no more of it (a cleanup): the app signed out if its session still
   * answers, then, unless it went on in the same process, whatever runs ended and the checks' next
   * session started.
   */
  const signOutAndGoOn = async () => {
    const signedOut = await signOutRestarting().catch(() => null);
    if (signedOut?.answer.ok && !signedOut.restart) return;
    await endRestarted(signedOut?.restart ?? { process: null });
    await nextSession();
  };
  // Sign-out answers before any network (K2), then the app restarts: its next process ends the
  // session at the server, in the background. That process is ended once it has, and the checks go
  // on in the next session, which finds no session.
  await signIn();
  const leaving = lastToken();
  const end = seen.length;
  const { answer: signOut, restart: signOutRestart } = await signOutRestarting();
  const endedAtServer =
    signOutRestart?.process != null &&
    (await until("the session's end at the server", () => bearing(end, leaving).some((c) => c.method === "POST" && c.path === "/api/desktop/session/end"), 10_000).then(
      () => true,
      () => false,
    ));
  if (signOutRestart) {
    await endRestarted(signOutRestart);
    await nextSession();
  }
  const afterSignOut = await status();
  record(
    CHECK.signOut,
    signOut.ok && JSON.stringify(signOut.value) === JSON.stringify({ restarting: true }) && signOutRestart?.process != null && signOutRestart.exited && endedAtServer && afterSignOut?.state === "none",
    signOut.ok
      ? `answered ${JSON.stringify(signOut.value)}; the restart: ${describeRestart(signOutRestart)}; the server told by the next process within 10 s: ${endedAtServer}; the state in the next session ${afterSignOut?.state}`
      : signOut.error,
  );

  // ---- Images through the image scheme (src-tauri/src/images, ADR 0014; images.md §6): release mode ----
  // The page draws each image as the app's own pages do, in an img element, at the base the shell
  // gives (convertFileSrc('', 'imagecache'): imagecache://localhost/ on Linux, https://imagecache.localhost/
  // on Windows). The check's server answers the branding and the member's picture (synthetic PNGs,
  // each of a size of its own), and the run's proxy shows whether the network was asked at all.
  const imageIds = ["imageBranding", "imageAvatar", "imageFromDisk", "imageRefused", "imageFetch", "imageNavigation", "imageSignOut", "imageSeeded", "imageUncached", "credentialGone"];
  /**
   * Opens the page again, with the policy's refusals watched and the document marked. Whether that
   * made a new document, which carries none of the old one's marks: only a new document has
   * forgotten the images the old one drew, which a document may keep whatever their headers (HTML's
   * list of available images, and the web view's memory cache), so a picture drawn again in the same
   * one proves nothing of the disk or the shell.
   */
  const reloadPage = async () => {
    await wd("POST", `/session/${session}/refresh`, {});
    await pageReady();
    const fresh = (await where())?.document === null;
    await watchViolations();
    home.document = await markDocument();
    return fresh;
  };
  /**
   * Draws `address` in an img element the check makes in the page, and waits for its load or error
   * event (`ms` at most): which came, the picture's size, and after how long.
   */
  const drawImage = async (address, ms = 15_000) =>
    (
      await inPage(`const image = document.createElement("img");
        image.alt = "";
        image.style.cssText = "position:fixed;left:0;top:0;width:8px;height:8px;opacity:0;pointer-events:none";
        const started = performance.now();
        const outcome = await new Promise((resolve) => {
          const timer = setTimeout(() => resolve("none"), ${ms});
          image.addEventListener("load", () => { clearTimeout(timer); resolve("load"); });
          image.addEventListener("error", () => { clearTimeout(timer); resolve("error"); });
          image.src = ${JSON.stringify(address)};
          document.body.append(image);
        });
        const drawn = { outcome, width: image.naturalWidth, height: image.naturalHeight, ms: Math.round(performance.now() - started) };
        image.remove();
        return drawn;`)
    ).value;
  const describeDrawn = (drawn) =>
    !drawn ? "not drawn" : drawn.outcome === "load" ? `loaded, ${drawn.width}x${drawn.height}, in ${drawn.ms} ms` : drawn.outcome === "error" ? `'error' after ${drawn.ms} ms` : `no load or error within ${drawn.ms} ms`;
  /** Whether `drawn` loaded the picture of `width` x `height`: which one it was. */
  const loaded = (drawn, width, height) => drawn?.outcome === "load" && drawn.width === width && drawn.height === height;
  /**
   * imageSignOut's last scan (M1-VER-2). While the app runs, its web view keeps some of its files
   * open without read sharing (WebView2: 14 in run 48780772937), which no scan can read. So the
   * session's app is ended, and once it and the processes it started have exited, when nothing holds
   * a file open, the app's, the web view's and the run's folders are scanned again: scanned again
   * while a file could not be read, LEFT_WITHIN at most. On Windows the app's window is asked to close
   * (WM_CLOSE, as its close button does), its processes and those it started (WebView2's) are waited
   * for, ENDED_WITHIN at most, and ended if still running; the session, attached (K8), is deleted
   * after the scan, and the profile its web view ran on, the app's own, is scanned with the app's
   * folder. On Linux
   * WebKitWebDriver ends the app (endSession: the check cannot close its window, as the close check
   * says) and the profile is in the run's own folders. After a sign-out (8p) the app that runs is the
   * one its restart started, which no driver holds: `restart` names it, and endRestarted ends it. The
   * session is over once it returns: the next checks run in the next one (nextSession).
   */
  const scanOnceExited = async (restart = null) => {
    let ended;
    if (restart) {
      // A sign-out's restart (K2): the app that runs is the new process, which no driver holds.
      ended = (await endRestarted(restart)) ? "the app the sign-out restarted was ended, and it and its web view's processes exited" : "the app the sign-out restarted, or one of its processes, had to be ended";
    } else if (windows) {
      const apps = await appProcessesOnWindows().catch(() => []);
      const captured = apps.length ? processTree(await win(["snapshot", app]).catch(() => []), apps) : [];
      const closed = sessionApp === null ? null : await win(["close", sessionApp, IDENTIFIER, ENDED_WITHIN], { timeout: ENDED_WITHIN + 15_000 }).catch(() => null);
      const waited = captured.length ? await win(["wait-exit", ENDED_WITHIN, ...captured.map(identity)], { timeout: ENDED_WITHIN + 15_000 }).catch(() => ({ exited: false })) : { exited: true };
      const closing =
        closed === null
          ? "its window could not be asked to close"
          : closed.exited
            ? `its window was closed and the app exited after ${closed.exitMs} ms`
            : `the app had not exited ${ENDED_WITHIN / 1000} s after its window was asked to close`;
      const rest = waited.exited
        ? `all ${captured.length} of its processes, WebView2's among them, had exited`
        : `some of its ${captured.length} processes still ran ${ENDED_WITHIN / 1000} s on: ${await endOnWindows(apps, captured).then(describeEnd, (error) => `the check could not end them: ${error.message}`)}`;
      ended = `${closing}; ${rest}`;
    } else {
      ended = (await endSession()) ? "WebKitWebDriver ended the app, and its web view's processes exited" : `the app or its web view still ran ${ENDED_WITHIN / 1000} s after WebKitWebDriver ended it`;
    }
    const from = Date.now();
    let scan = pictureScan();
    let scans = 1;
    while (scan.unreadable > 0 && Date.now() - from < LEFT_WITHIN) {
      await sleep(500);
      scan = pictureScan();
      scans += 1;
    }
    if (windows && session) {
      await wd("DELETE", `/session/${session}`, undefined, 30_000).catch(() => {});
      session = null;
      attachedLaunch = null;
    }
    return { ...scan, ended: `${ended}${scans > 1 ? `; ${scans} scans, ${Date.now() - from} ms` : ""}` };
  };
  if (runs("imageBranding")) {
    try {
      const base = (await inPage(`return window.__TAURI_INTERNALS__.convertFileSrc("", "imagecache");`)).value;
      // The scheme's address on the other platform: neither platform's page may reach it either.
      const otherBase = String(base).startsWith("imagecache:") ? "https://imagecache.localhost/" : "imagecache://localhost/";
      info(`the image scheme's base in this web view: ${base}`);
      const brandingAt = `server/api/branding/logo?v=${PICTURE_VERSION}`;
      const avatarAt = `server/api/avatars/${AVATAR}?v=${PICTURE_VERSION}`;
      // Signed in, so that a bearer sent with the branding would be seen.
      const signedInForImages = await signIn();
      if (!signedInForImages.ok || signedInForImages.value?.status !== 200) {
        throw new Error(`the image checks' sign-in failed (${signedInForImages.ok ? signedInForImages.value?.status : signedInForImages.error})`);
      }
      imagesToken = lastToken();
      const sessionFolder = imageSession(imagesToken);
      // Where a member's picture is kept follows the process's copy mode (8ab; encryption-gate.md
      // §3.6), which native's status names: a Memory process keeps it in the shell's memory alone, a
      // Disk process in its session's private folder alone. The stub check's starts run in Memory, as
      // the runner is (K18, correction 10); the disk pass's in Disk.
      const imagesStatus = await invoke("session_status");
      const imagesCopy = imagesStatus.ok ? (imagesStatus.value?.copy ?? null) : null;
      const avatarOnDisk = pictureOnDisk(imagesCopy);
      const copySaid = `the process's copy mode: ${imagesCopy === null ? "not named" : imagesCopy}`;

      // The branding: public, fetched with no credential while a session is stored.
      let mark = seen.length;
      let network = proxied.length;
      const branding = await drawImage(`${base}${brandingAt}`);
      const brandingAsked = seen.slice(mark);
      record(
        CHECK.imageBranding,
        loaded(branding, 4, 2) && brandingAsked.length === 1 && brandingAsked[0].path === `/api/branding/logo?v=${PICTURE_VERSION}` && brandingAsked[0].authorization === null && proxied.length === network,
        `${describeDrawn(branding)}; ${sawSince(mark)}, ${brandingAsked.filter((r) => r.authorization !== null).length} of them with an Authorization header; ${askedNetworkSince(network)}`,
      );

      // A member's picture: through its bearer route, and kept where its copy mode puts it: in a
      // Disk process in its session's folder alone, in a Memory process in the shell's memory alone
      // (pictureKept). Alone means no other file holds its bytes, under any name: not among the
      // public images, not in the image cache's tmp or trash, not in the web view's own caches
      // (WebKitGTK's in the run's XDG folders; WebView2's profile on Windows, which no other check
      // reads).
      mark = seen.length;
      network = proxied.length;
      const avatar = await drawImage(`${base}${avatarAt}`);
      const avatarAsked = seen.slice(mark);
      // The handler keeps a picture once it has answered with it: a moment for the write, which a
      // Memory process never makes (it is given the same 5 s, so that one it made would be seen).
      await until("the member's picture in its session's folder", () => existsSync(kept.avatar), 5000).catch(() => null);
      const sessions = namesIn(privateFolder);
      const inSession = namesIn(join(privateFolder, sessionFolder));
      const avatarInPublic = existsSync(kept.avatarInPublic);
      const keptScan = pictureScan();
      record(
        CHECK.imageAvatar,
        loaded(avatar, 3, 3) &&
          avatarAsked.length === 1 &&
          avatarAsked[0].path === `/api/desktop/images/avatars/${AVATAR}?v=${PICTURE_VERSION}` &&
          avatarAsked[0].authorization === `Bearer ${imagesToken}` &&
          pictureKept({ copy: imagesCopy, sessions, sessionFolder, inSession, entryName: basename(kept.avatar), scan: keptScan }) &&
          !avatarInPublic &&
          proxied.length === network,
        `${copySaid}; ${describeDrawn(avatar)}; ${sawSince(mark)}, ${avatarAsked.filter((r) => r.authorization === `Bearer ${imagesToken}`).length} of them with the session's bearer; the private folder holds ${sessions.length} session folder(s)${sessions.length ? (sessions.includes(sessionFolder) ? ", this session's among them" : ", none of them this session's") : ""}; this session's holds ${inSession.length} entr${inSession.length === 1 ? "y" : "ies"}${inSession.length === 1 && inSession[0] === basename(kept.avatar) ? ", the picture's" : ""}; ${avatarInPublic ? "a copy among the public images" : "none among the public images"}; the app's, the web view's and the run's folders: ${keptScan.said}; ${askedNetworkSince(network)}`,
      );

      // A reload while the server is down: both again, with nothing asked of the server: the branding
      // from the disk, the member's picture from where its copy mode keeps it (the shell's memory in a
      // Memory process, the disk in a Disk one). In a new document: the old one can draw them again
      // from its own memory, asking no one.
      await until("the branding in the cache", () => existsSync(kept.branding), 5000).catch(() => null);
      const onDisk = { branding: existsSync(kept.branding), avatar: existsSync(kept.avatar) };
      let again = { branding: null, avatar: null };
      let reloaded = false;
      picturesFail = true;
      try {
        reloaded = await reloadPage();
        mark = seen.length;
        network = proxied.length;
        again = { branding: await drawImage(`${base}${brandingAt}`), avatar: await drawImage(`${base}${avatarAt}`) };
      } finally {
        picturesFail = false;
      }
      record(
        CHECK.imageFromDisk,
        onDisk.branding && onDisk.avatar === avatarOnDisk && reloaded && loaded(again.branding, 4, 2) && loaded(again.avatar, 3, 3) && seen.length === mark && proxied.length === network,
        `${copySaid}; kept: the branding ${onDisk.branding ? "in v1/public" : "nowhere"}, the member's picture ${onDisk.avatar ? "in its session's folder" : "in no session's folder"} (its copy mode keeps it ${avatarOnDisk === null ? "where the check cannot tell" : avatarOnDisk ? "on the disk" : "in the shell's memory"}); after a reload (${reloaded ? "a new document" : "it left the same document, which keeps what it drew"}), with the server answering 500: the branding ${describeDrawn(again.branding)}, the member's picture ${describeDrawn(again.avatar)}; ${sawSince(mark)}; ${askedNetworkSince(network)}`,
      );

      // Addresses the allowlist refuses (src-tauri/src/images/route.rs): each fires 'error', and
      // nothing is sent to the server or the network. The web view's own URL parser resolves "." and
      // ".." segments, so a traversal has to hide its separators from it. The traversals are
      // end-to-end defence in depth, not a test of route.rs's segment rule: its shape rules (a
      // picture's UUID, the branding's names) refuse them too, so they pass whichever of the two
      // holds; the segment rule's own tests are route.rs's unit tests. Each address is named with
      // the layer that refused it (refusalLayer): the page's policy, when an img-src refusal named
      // it, or past the policy, the shell. On Windows the policy's img-src names
      // https://imagecache.localhost alone, so another authority and a port are refused before the
      // shell sees them, and the shell's authority rule is not tested there; on Linux the policy's
      // imagecache: source admits any authority, and the shell refuses them.
      const otherAuthority = windows ? "https://imagecache.elsewhere/" : "imagecache://elsewhere/";
      const withPort = windows ? "https://imagecache.localhost:4999/" : "imagecache://localhost:4999/";
      const refusedImages = [
        ["a traversal by encoded slashes", `${base}server/api/avatars/..%2F..%2Fbranding%2Flogo?v=${PICTURE_VERSION}`],
        ["a traversal by double encoding", `${base}server/api/%252e%252e/branding/logo-static?v=${PICTURE_VERSION}`],
        ["a traversal by encoded backslashes", `${base}server/api/avatars/..%5C..%5Cbranding%5Clogo?v=${PICTURE_VERSION}`],
        ["another authority", `${otherAuthority}server/api/branding/background?v=${PICTURE_VERSION}`],
        ["the authority with a port", `${withPort}server/api/branding/background-static?v=${PICTURE_VERSION}`],
        ["a CommunityDragon file (refused until D9)", `${base}cdragon/latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/gold.svg`],
        ["a member's picture without its version", `${base}server/api/avatars/${AVATAR}`],
        ["a server path that is no picture's", `${base}server/api/desktop/echo?v=${PICTURE_VERSION}`],
        ["a Data Dragon image with a query", `${base}${UNCACHED.path}?v=1`],
      ];
      await violations();
      mark = seen.length;
      network = proxied.length;
      // Each address is drawn on its own, and the policy's refusals seen while it was drawn are kept
      // with it: a refusal names an address outside http and https by its scheme alone (on Linux,
      // imagecache), which would name every address of the batch.
      const refusedDrawn = [];
      for (const [what, address] of refusedImages) {
        const drawn = await drawImage(address, 10_000);
        await settle();
        refusedDrawn.push([what, address, drawn, await violations()]);
      }
      const notRefused = refusedDrawn.filter(([, , drawn]) => drawn?.outcome !== "error");
      record(
        CHECK.imageRefused,
        notRefused.length === 0 && seen.length === mark && proxied.length === network,
        `${refusedDrawn.length - notRefused.length} of ${refusedDrawn.length} fired 'error'${notRefused.length ? ` (not ${notRefused.map(([what, , drawn]) => `${what}: ${describeDrawn(drawn)}`).join("; ")})` : ""}; refused by ${refusedDrawn.map(([what, address, , refusals]) => `${what}: ${refusalLayer(address, refusals)}`).join("; ")}; ${sawSince(mark)}; ${askedNetworkSince(network)}`,
      );

      // The page's own fetch() of an image address, which a page could read: the policy's connect-src
      // names no image scheme, so it is refused before anything is sent (no-cors, so that CORS is not
      // what stops it).
      const fetchedAddresses = [`${base}server/api/branding/background?v=${PICTURE_VERSION}`, `${otherBase}server/api/branding/background?v=${PICTURE_VERSION}`, `${base}${UNCACHED.path}`];
      await violations();
      mark = seen.length;
      network = proxied.length;
      const fetchedImages =
        (
          await inPage(`const outcomes = [];
            for (const address of ${JSON.stringify(fetchedAddresses)}) {
              try {
                const response = await fetch(address, { mode: "no-cors", cache: "no-store" });
                outcomes.push("answered (" + response.type + ", " + response.status + ")");
              } catch (error) {
                outcomes.push("refused");
              }
            }
            return outcomes;`)
        ).value ?? [];
      await settle();
      const fetchRefusals = (await violations()).filter((v) => v.directive.startsWith("connect-src"));
      record(
        CHECK.imageFetch,
        fetchedImages.length === fetchedAddresses.length && fetchedImages.every((outcome) => outcome === "refused") && fetchRefusals.length > 0 && seen.length === mark && proxied.length === network,
        `${fetchedImages.filter((outcome) => outcome === "refused").length} of ${fetchedAddresses.length} refused (${fetchedImages.join(", ")}); connect-src refusals ${fetchRefusals.length}; ${sawSince(mark)}; ${askedNetworkSince(network)}`,
      );

      // A navigation to an image address, as Linux and as Windows write it: the shell refuses it
      // (src-tauri/src/links.rs), so the page stays and nothing is fetched or opened. On Windows a
      // hand-off to the system browser is not observed (describeHandOff), and the detail says so.
      const goneTo = [`${base}server/api/branding/logo-static?v=${PICTURE_VERSION}`, `${otherBase}server/api/branding/logo-static?v=${PICTURE_VERSION}`];
      mark = seen.length;
      network = proxied.length;
      const openerMark = openedAddresses().length;
      const leftFor = [];
      for (const address of goneTo) {
        await inPage(`location.href = ${JSON.stringify(address)};`);
        await sleep(800);
        if (!stayed(await where().catch(() => null))) {
          leftFor.push(address);
          await backHome();
        }
      }
      await sleep(400);
      const openedFor = opener ? openedAddresses().length - openerMark : 0;
      record(
        CHECK.imageNavigation,
        leftFor.length === 0 && seen.length === mark && proxied.length === network && openedFor === 0,
        `the page stayed for ${goneTo.length - leftFor.length} of ${goneTo.length}; ${sawSince(mark)}; ${askedNetworkSince(network)}; ${describeHandOff(opener, openedFor)}`,
      );

      // Sign-out moves the session's folder out of the private folder before the command answers,
      // then restarts the app (8p, K2): no document of the old process is left to draw the picture.
      // The next process ends the session at the server and, at its image store's first use (its
      // first status), empties the trash the folder went into: then no file the scan can read in the
      // app's, the web view's or the run's folders holds the picture, and once that app has exited,
      // when the scan can read every file, none at all (scanOnceExited). In the next launch's
      // document the picture fails, asked of no one.
      const { answer: signedOutForImages, restart: imagesRestart } = await signOutRestarting();
      const leftInPrivate = namesIn(privateFolder);
      const leftInPublic = existsSync(kept.avatarInPublic);
      // The next process ends the session at the server (K2): that end first, so that the requests
      // counted below are the picture's alone.
      await until("the image checks' session's end at the server", () => !liveTokens.has(imagesToken), 10_000).catch(() => null);
      const scanFrom = Date.now();
      let leftScan = pictureScan();
      let scans = 1;
      while (leftScan.holding.length > 0 && Date.now() - scanFrom < LEFT_WITHIN) {
        await sleep(500);
        leftScan = pictureScan();
        scans += 1;
      }
      const scannedFor = Date.now() - scanFrom;
      const exitedScan = await scanOnceExited(imagesRestart ?? { process: null });
      // The checks after it run in a new launch of the app: the restarted one was ended.
      await nextSession();
      mark = seen.length;
      network = proxied.length;
      const afterSignOut = await drawImage(`${base}${avatarAt}`);
      const askedNothing = seen.length === mark && proxied.length === network;
      const askedSaid = `${sawSince(mark)}; ${askedNetworkSince(network)}`;
      record(
        CHECK.imageSignOut,
        signedOutForImages.ok &&
          signedOutForImages.value?.restarting === true &&
          imagesRestart?.process != null &&
          leftInPrivate.length === 0 &&
          !leftInPublic &&
          pictureVerdict(leftScan, { holders: "none" }) &&
          pictureVerdict(exitedScan, { holders: "none", complete: true }) &&
          afterSignOut?.outcome === "error" &&
          askedNothing,
        `sign-out ${signedOutForImages.ok ? `answered ${JSON.stringify(signedOutForImages.value)}` : `failed (${signedOutForImages.error})`}; the restart: ${describeRestart(imagesRestart)}; the private folder then held ${leftInPrivate.length} session folder(s), and the public images ${leftInPublic ? "a copy of the member's picture" : "none of it"}; the app's, the web view's and the run's folders${scans > 1 ? ` (${scans} scans, ${scannedFor} ms)` : ""}: ${leftScan.said}; once the restarted app had exited (${exitedScan.ended}): ${exitedScan.said}; in the next launch's document the member's picture ${describeDrawn(afterSignOut)}; ${askedSaid}`,
      );

      // Data Dragon (ADR 0022: the cache serves what it holds): the seeded entry from the disk with no
      // request, and an image no cache holds failing within 10 s when the network refuses it.
      mark = seen.length;
      network = proxied.length;
      const seeded = await drawImage(`${base}${SEEDED.path}`);
      record(CHECK.imageSeeded, loaded(seeded, 5, 1) && proxied.length === network && seen.length === mark, `${describeDrawn(seeded)}; ${askedNetworkSince(network)}; ${sawSince(mark)}`);
      mark = seen.length;
      network = proxied.length;
      const uncached = await drawImage(`${base}${UNCACHED.path}`, 15_000);
      const askedFor = proxied.slice(network);
      const keptUncached = existsSync(kept.uncached);
      record(
        CHECK.imageUncached,
        uncached?.outcome === "error" && uncached.ms < 10_000 && askedFor.length > 0 && askedFor.every((request) => request.target === "ddragon.leagueoflegends.com:443") && !keptUncached && seen.length === mark,
        `${describeDrawn(uncached)} (due within 10 s); ${askedNetworkSince(network)}; ${keptUncached ? "an entry was kept" : "nothing was kept"}; ${sawSince(mark)}`,
      );

      // ---- Phase 8's N13: the credential deleted behind the app's back while a member's picture is kept ----
      // Signed in again and the member's picture drawn, so that it is kept: in a Disk process in its
      // session's private folder, in a Memory process (the stub check's, as the runner is) in the
      // shell's memory alone, so never in that folder (8ab); then the session record's credential is
      // deleted from outside (CredDeleteW on Windows, keyctl on Linux), and the app ends without a
      // sign-out. The next start finds no session, and its first session_status leaves the private
      // folder empty: the first status of a process reconciles the members' pictures with the record
      // (P20, P8D-09). Only a Disk process has a kept picture there for it to remove.
      if (windows && !win32.tool) skip(CHECK.credentialGone, noWin32);
      else if (!windows && !installed("keyctl")) skip(CHECK.credentialGone, "needs keyctl (keyutils), and the run's session keyring");
      else {
        const signedAgain = await signIn();
        const n13Status = await invoke("session_status");
        const n13Copy = n13Status.ok ? (n13Status.value?.copy ?? null) : null;
        const keptForN13 = imageEntryPath(cacheFolder, imageKey("member", avatarUpstream), imageSession(lastToken()));
        const drawnForN13 = await drawImage(`${base}${avatarAt}`);
        // A moment for the write, which a Memory process never makes (the same 5 s, so that one it made would be seen).
        const cached = await until("the member's picture in its session's folder", () => existsSync(keptForN13), 5000).then(
          () => true,
          () => false,
        );
        const removed = await deleteRecordCredential();
        const exited = await endSession();
        await nextSession();
        const restarted = await invoke("session_status");
        const emptiedFrom = Date.now();
        const emptied = await until("an empty private folder", () => namesIn(privateFolder).length === 0, 5000).then(
          () => true,
          () => false,
        );
        record(
          CHECK.credentialGone,
          signedAgain.ok && signedAgain.value?.status === 200 && loaded(drawnForN13, 3, 3) && cached === pictureOnDisk(n13Copy) && removed.was && removed.gone && restarted.ok && restarted.value.state === "none" && emptied,
          `sign-in ${signedAgain.ok ? signedAgain.value?.status : signedAgain.error}; the process's copy mode: ${n13Copy === null ? "not named" : n13Copy}; the member's picture ${describeDrawn(drawnForN13)}, kept in its session's folder: ${cached}; the record's credential there before: ${removed.was}, gone after: ${removed.gone}; the app ${exited ? "exited" : "still ran"} before the next start; that start's state ${restarted.ok ? restarted.value.state : restarted.error}; the private folder ${emptied ? `empty ${Date.now() - emptiedFrom} ms after its first status answered` : `still holds ${namesIn(privateFolder).length} session folder(s) 5 s after its first status answered`}`,
        );
      }
    } catch (error) {
      failUndecided(
        imageIds.map((id) => CHECK[id]),
        error,
      );
      picturesFail = false;
      await signOutAndGoOn().catch(() => {});
      await backHome().catch(() => {});
    }
  }

  // ---- N3: the page's own download (src/components/admin/erasure-records.tsx's export): release mode ----
  // The component's own sequence: a Blob, a detached <a download>, and a.click() from a script, with
  // no gesture. The shell lets the blob: address of its own origin through (src-tauri/src/links.rs),
  // and wry saves the download: on Linux in the run's download folder (user-dirs.dirs, above), on
  // Windows where WebView2 puts it, the member's Downloads folder.
  const downloadName = CHECK.download;
  if (runs("download")) {
    const fileName = `native-check-${randomUUID()}.json`;
    const content = `${JSON.stringify({ format: "native-check", nonce: randomUUID() }, null, 2)}\n`;
    const folders = windows ? windowsDownloadFolders() : [downloads];
    /** Where wry would save it without a download folder: the app's current directory, which tauri-driver and the platform's driver hand on from the check. */
    const fallback = join(process.cwd(), fileName);
    const candidates = [...folders.flatMap((folder) => [join(folder, fileName), join(folder, `${fileName}.crdownload`)]), fallback];
    let found = null;
    try {
      const startedAt = Date.now();
      await inPage(`const blob = new Blob([${JSON.stringify(content)}], { type: "application/json" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = ${JSON.stringify(fileName)};
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10_000);`);
      let other = null;
      while (found === null && Date.now() - startedAt < DOWNLOAD_WITHIN) {
        for (const folder of folders) {
          try {
            const bytes = readFileSync(join(folder, fileName));
            if (bytes.equals(Buffer.from(content))) found = { folder, ms: Date.now() - startedAt };
            else other = bytes.length;
          } catch {
            // Not there yet.
          }
        }
        if (found === null) await sleep(100);
      }
      const at = await where().catch(() => null);
      const strayed = existsSync(fallback);
      const landedIn = found === null ? null : windows ? (found.folder === folders[0] ? "%USERPROFILE%\\Downloads" : "the Downloads known folder, moved from %USERPROFILE%\\Downloads") : "the run's download folder";
      record(
        downloadName,
        found !== null && !strayed && stayed(at),
        `${found ? `the same ${Buffer.byteLength(content)} bytes in ${landedIn} after ${found.ms} ms` : other !== null ? `a file of ${other} bytes, not the page's ${Buffer.byteLength(content)}, within ${DOWNLOAD_WITHIN / 1000} s` : `no file within ${DOWNLOAD_WITHIN / 1000} s`}${strayed ? "; a file landed in the app's current directory" : ""}; the page ${stayed(at) ? `stayed, on ${at.origin}` : at ? `left, now on ${at.origin}` : "could not be read"}`,
      );
    } catch (error) {
      failUndecided([downloadName], error);
    } finally {
      // A download that came after the wait, or that is still being written (.crdownload), is
      // waited for a while more, so that it goes too: on Windows the folder is the member's own
      // Downloads. A file that cannot be removed (in use, a folder at its name) is named, never its
      // folder, and stops nothing: the checks after this one still run.
      if (found === null) {
        const lateBy = Date.now() + LATE_DOWNLOAD;
        while (Date.now() < lateBy && !folders.some((folder) => existsSync(join(folder, fileName)))) await sleep(250);
      }
      for (const left of await removeFiles(candidates)) info(`the check's download was not removed from the download folder: ${left.name} (${left.code})`);
      await backHome().catch(() => {});
    }
  }

  // ---- N4: the clipboard (the account details an administrator copies, src/components/admin/account-actions.tsx): release mode ----
  // A button whose click writes the text and a textarea to paste it into, made by the check's script
  // with addEventListener, so the page's policy (no inline handlers) is untouched. The click is
  // WebDriver's Element Click, a gesture as a member's is, which the clipboard asks for; the paste is
  // Control+V through WebDriver's key actions, as a member pastes; and the system clipboard is read
  // from outside too where there is a reader.
  const clipboardName = CHECK.clipboard;
  if (runs("clipboard")) {
    const text = `native-check-clipboard-${randomUUID()}`;
    try {
      await inPage(`window.__nativeCheckClipboard = null;
        const button = document.createElement("button");
        button.id = "native-check-copy";
        button.type = "button";
        button.textContent = "Copy";
        button.style.cssText = "position:fixed;left:8px;top:8px;z-index:2147483647;display:block;padding:12px 16px;background:#fff;color:#000";
        button.addEventListener("click", () => {
          navigator.clipboard.writeText(${JSON.stringify(text)}).then(
            () => { window.__nativeCheckClipboard = "written"; },
            (error) => { window.__nativeCheckClipboard = "refused (" + (error && error.name ? error.name : String(error)) + ")"; });
        });
        const area = document.createElement("textarea");
        area.id = "native-check-paste";
        area.style.cssText = "position:fixed;left:8px;top:72px;z-index:2147483647;display:block;width:480px;height:48px;background:#fff;color:#000";
        document.body.append(button, area);`);
      const button = await wd("POST", `/session/${session}/element`, { using: "css selector", value: "#native-check-copy" });
      await wd("POST", `/session/${session}/element/${button[ELEMENT]}/click`, {});
      const written = await until("the page's clipboard write", async () => (await inPage("return window.__nativeCheckClipboard;")).value, 5000).catch(() => null);
      const area = await wd("POST", `/session/${session}/element`, { using: "css selector", value: "#native-check-paste" });
      await wd("POST", `/session/${session}/element/${area[ELEMENT]}/click`, {});
      const control = "\uE009"; // WebDriver's Control key
      await wd("POST", `/session/${session}/actions`, {
        actions: [
          {
            type: "key",
            id: "native-check-keyboard",
            actions: [
              { type: "keyDown", value: control },
              { type: "keyDown", value: "v" },
              { type: "keyUp", value: "v" },
              { type: "keyUp", value: control },
            ],
          },
        ],
      });
      await wd("DELETE", `/session/${session}/actions`).catch(() => {});
      const pasted = await until("the paste", async () => (await inPage(`return document.getElementById("native-check-paste")?.value || null;`)).value, 5000).catch(() => null);
      const outside = readClipboardOutside();
      const outsideHolds = outside.text === null ? null : outside.text === text;
      record(
        clipboardName,
        written === "written" && pasted === text && (outside.reader === null || outsideHolds === true),
        `the click's write: ${written ?? "never settled"}; the paste ${pasted === text ? "gave the text back" : pasted === null ? "gave nothing" : `gave ${pasted.length} other characters`}; ${outside.reader === null ? outside.why : `${outside.reader} ${outsideHolds === null ? `could not read it (${outside.why})` : outsideHolds ? "read the same text" : "read other text"}`}`,
      );
    } catch (error) {
      failUndecided([clipboardName], error);
    } finally {
      await inPage(`document.getElementById("native-check-copy")?.remove(); document.getElementById("native-check-paste")?.remove();`).catch(() => {});
    }
  }

  // ---- RV-G2-C2: nothing is dragged out of the window: release mode ----
  // tauri.conf.json turns the shell's own drop handling off (dragDropEnabled: false), so the web view
  // runs drags as a browser does, and a drag started on a picture or a link could be dropped on any
  // folder, where the system writes it as a file. The page makes nothing draggable: styles.css gives
  // images and links -webkit-user-drag: none, and start.ts cancels every dragstart in the capture
  // phase on the document (drag-out.ts), before the page's own handlers. The probe (native-check-
  // modes.mjs) makes an image, a link and a paragraph, reads their computed -webkit-user-drag,
  // dispatches a dragstart on each and removes them; that a real drag onto a folder then makes no
  // file is a look by hand on the runner.
  const dragOutName = CHECK.dragOut;
  if (runs("dragOut")) {
    try {
      const probe = await inPage(DRAG_OUT_PROBE);
      const problems = probe.ok ? dragOutProblems(probe.value) : [`the probe failed (${String(probe.error)})`];
      record(dragOutName, problems.length === 0, problems.length === 0 ? "images and links not draggable; a dragstart on each element cancelled, the image's despite its own handler" : problems.join("; "));
    } catch (error) {
      failUndecided([dragOutName], error);
    }
  }

  // No request carried a token but in its Authorization header: not in its body, not in its address.
  const carriedElsewhere = seen.filter((c) => issued.some((token) => c.body.includes(token) || String(c.path).includes(token))).length;
  record(CHECK.tokenNativeOnly, issued.length > 0 && carriedElsewhere === 0, `${seen.length} requests, ${issued.length} sessions; a token in a body or an address: ${carriedElsewhere}`);
  // ---- The User-Agent (K15): every request the server received names the app and its version ----
  // The native client sends UNIIVERSE-Desktop/<the version in package.json> with each request
  // (src-tauri/src/server.rs), by which the server can refuse an outdated app: sign-in, the server
  // calls and sign-out each came above. No request reaches the server from the web view (the checks
  // above), so a web view's own User-Agent here fails this too.
  const agentProblems = userAgentProblems(seen, version);
  const ofKind = (kind) => seen.filter((request) => requestKind(request) === kind).length;
  record(
    CHECK.userAgent,
    agentProblems.length === 0,
    agentProblems.length
      ? agentProblems.join("; ")
      : `all ${seen.length} carried ${userAgentOf(version)}: ${ofKind("sign_in")} sign-in, ${ofKind("server_request")} server calls, ${ofKind("picture")} pictures, ${ofKind("sign_out")} sign-out`,
  );

  // ---- The app itself in the shell ----
  /** The test flavor's four hooks (src/testing/start-inputs.ts): the test shell's, never the release shell's. */
  const hookNames = ["__desktopDb", "__desktopRouter", "__desktopNavTimings", "__desktopBoot"];
  /** The names at the root of the web view's origin-private file system, where the copy lives. */
  const originPrivateRoot = async () =>
    (await inPage(`const root = await navigator.storage.getDirectory(); const names = []; for await (const name of root.keys()) names.push(name); return names.sort();`)).value ?? [];
  const names = copyNames(root);
  /**
   * Phase 8's N15, the shell's half (8ab; K18, correction 10): the start ran in Memory, as the runner
   * is, by native's status, and by the web folder, which holds no File System folder once the start
   * has used the origin's private file system (memoryStartProblems). On Windows the web folder is
   * under the app's own folder (web-folder.json's, its EBWebView), with the profile the session's
   * web view runs on; on Linux the run's root, where WebKitGTK keeps its storage.
   */
  const memoryStart = async () => {
    try {
      const status = await invoke("session_status");
      if (windows && webViewFolders === null) webViewFolders = webViewDataFolders(webViewCommandLines(), basename(app));
      const fileSystems = foldersNamed(windows ? [memberDataFolder, ...webViewFolders] : [scratch], "File System", { caseless: windows });
      const value = status.ok ? status.value : null;
      const problems = memoryStartProblems({ windows, status: value, fileSystems });
      record(CHECK.memoryStart, problems.length === 0, problems.length ? problems.join("; ") : `copy ${value.copy}, the drive's reason ${value.reason}, its drive ${value.drive ?? "none"}; the web folder holds no File System folder`);
    } catch (error) {
      record(CHECK.memoryStart, false, `it could not be decided: ${error instanceof Error ? error.message : error}`);
    }
  };
  /**
   * How the copy at the root was made, as its seal says (src/platform/copy-files.ts, createdBy):
   * "empty" by a release build, "image" by the test flavor; null without a seal that reads.
   */
  const sealMadeBy = async () =>
    (
      await inPage(`const root = await navigator.storage.getDirectory(); let seal = null;
        try { seal = JSON.parse(await (await (await root.getFileHandle(${JSON.stringify(names.seal)})).getFile()).text()); } catch { return null; }
        return typeof seal?.createdBy === "string" ? seal.createdBy : null;`)
    ).value ?? null;
  /**
   * Where the app's start has come to in the window's document: the start screen's stop screen
   * (src/platform/start-screen.tsx: its reason, data-reason, and its title), the start's failure in
   * place of the page, a page with its heading (a session screen's with its kind, data-kind: 8s), or
   * the router's alert; with the test flavor's hooks
   * the window holds and the paths the document's resource timings list. Null while it is still
   * starting.
   */
  const startState = async () => {
    const now = (
      await inPage(`const text = document.body.innerText.trim(); const stop = document.querySelector('[data-testid="start-stop"]');
        return { path: location.pathname, failed: text.startsWith("UNIIVERSE could not start"), text: text.slice(0, 160),
          stop: stop?.getAttribute("data-reason") ?? null, title: stop?.querySelector("h1")?.textContent.trim() ?? null,
          heading: document.querySelector("h1")?.textContent.trim() || null, alert: document.querySelector('[role="alert"]')?.textContent.trim() ?? null,
          session: document.querySelector('[data-testid="start-session"]')?.getAttribute("data-kind") ?? null,
          hooks: ${JSON.stringify(hookNames)}.filter((name) => name in window),
          resources: performance.getEntriesByType("resource").map((entry) => { try { return new URL(entry.name).pathname; } catch { return entry.name; } }) };`)
    ).value;
    return now && (now.failed || now.stop !== null || now.alert !== null || now.heading !== null) ? now : null;
  };
  /** Waits for the start's outcome in the window's document, held for a second; null after 60 s. */
  const settled = (what) => {
    let last = null;
    let since = 0;
    return until(
      `the start's outcome ${what}`,
      async () => {
        const now = await startState();
        const key = now && JSON.stringify([now.path, now.failed, now.stop, now.heading, now.alert]);
        if (key !== last) {
          last = key;
          since = Date.now();
          return null;
        }
        return now !== null && Date.now() - since >= 1000 ? now : null;
      },
      60000,
    ).catch(() => null);
  };
  /** Opens `address` of the app's origin in the session's window, a new document where the app starts again, and waits for an outcome held for a second. */
  const openedAt = async (address) => {
    await wd("POST", `/session/${session}/url`, { url: `${page.origin}${address}` });
    return settled(`at ${address}`);
  };
  const describeOutcome = (seen) =>
    seen
      ? `at ${seen.path}: ${seen.stop !== null ? `the start screen's ${seen.stop} stop screen, "${seen.title}"` : seen.failed ? seen.text : seen.alert !== null ? `alert "${seen.alert}"` : seen.session !== null ? `the ${seen.session} screen, "${seen.heading}"` : `heading "${seen.heading}"`}`
      : "no start failure, stop screen, alert or page within 60 s";
  /** An outcome as the address-parameter check compares two: what came, and where. */
  const endedWith = (seen) =>
    seen === null
      ? "nothing"
      : `${seen.stop !== null ? `the ${seen.stop} stop screen` : seen.failed ? "the start stopped" : seen.alert !== null ? `the alert "${seen.alert}"` : `"${seen.heading}"`} at ${seen.path}`;
  if (mode === "release") {
    // The release shell embeds the release build (vite.config.ts's release flavor): no test hooks,
    // and the session's status from native (src/platform/start-inputs.ts, 8s). The run's session was
    // signed out above, so a start opens no copy: "/" goes to /login, whose sign-in form shows with no
    // alert, stop screen or failure (phase 8's N1, signedOutStart; e2e/release.spec.ts holds the
    // same in Chromium). Native's status names the copy's mode (its copy, 8o; K17; 8ab adds the
    // reading's fields): Memory here, as the app's folder is on no volume BitLocker protects (the
    // Windows runner's C:, this step having no disk pass, K18 and correction 10; on Linux there is no
    // protection reader; N15 below). So every start of it is a Memory start: the page's private file
    // system is refused (src/platform/opfs-guard.ts), no database worker loads (WebView2's resource
    // timings list the app's own loads; WebKitGTK's list none of the tauri: scheme's), and the
    // origin's private file system, read from a document of the origin that runs none of the app's
    // script (the build's stylesheet, opened as a document), holds nothing, after the start at / and
    // again after /team's two. The test flavor's address parameters (?as=, ?store=, ?riot=) are not
    // the release build's, so /team ends where /team?as=member&store=memory&riot=on does; and the
    // release shell holds no demo image, nor does any document of it ask for one.
    const launched = await openedAt("/");
    /** What the page's own call to the private file system meets: "reachable", or the error's name. */
    const reach = (await inPage(`try { await navigator.storage.getDirectory(); return "reachable"; } catch (error) { return error?.name ?? "error"; }`).catch(() => null))?.value ?? null;
    const stylesheet = (await inPage(`return document.querySelector('link[rel="stylesheet"][href^="/assets/"]')?.getAttribute("href") ?? null;`).catch(() => null))?.value ?? null;
    /**
     * The origin-private file system's root, read in the build's stylesheet opened as a document: the
     * origin's, where none of the app's script runs, so no start hides it. Its names, or null and why
     * they were not read (NO_OPFS where the web view offers none). The window is left there.
     */
    const rootOutside = async () => {
      if (stylesheet === null) return { names: null, why: "the page names no stylesheet of the build" };
      try {
        await wd("POST", `/session/${session}/url`, { url: `${page.origin}${stylesheet}` });
        await until("the stylesheet as a document", async () => (await inPage("return document.readyState === 'complete' ? location.pathname : null;")).value === stylesheet, 30_000);
        const read = await inPage(`if (typeof navigator.storage?.getDirectory !== "function") return { opfs: false };
          const root = await navigator.storage.getDirectory(); const names = []; for await (const name of root.keys()) names.push(name); return { opfs: true, names: names.sort() };`);
        if (!read.ok) return { names: null, why: `the root could not be read there (${read.error})` };
        return read.value.opfs ? { names: read.value.names, why: null } : { names: null, why: NO_OPFS };
      } catch (error) {
        return { names: null, why: `the stylesheet did not open as a document (${error instanceof Error ? error.message : error})` };
      }
    };
    const rootSaid = (root) => (root.names === null ? `not read: ${root.why}` : root.names.length ? `holds ${root.names.join(", ")}` : "holds nothing");
    const afterLaunch = await rootOutside();
    const asking = "/team?as=member&store=memory&riot=on";
    const plain = await openedAt("/team");
    const asked = await openedAt(asking);
    const documents = [
      ["/", launched],
      ["/team", plain],
      [asking, asked],
    ];
    // The resource timings of each document: the demo image, which only the test flavor fetches, and
    // source maps, which no release build ships; and the app's own scripts, which show that the
    // timings list the app's own loads. WebView2's do; WebKitGTK's list none of the tauri: scheme's
    // (only the document's navigation), so on Linux the timings cannot show what the app asked for,
    // and e2e/release.spec.ts holds that in Chromium. On both, the shell's own folder must hold no demo
    // image: its address then gets the app's page (Tauri's fallback for an asset it does not have),
    // where the test shell's gets the image itself. The probe comes after the timings were read, in
    // the last document.
    const held = (
      await inPage(`const response = await fetch("/demo-db.tar.gz"); const bytes = new Uint8Array(await response.arrayBuffer());
        return { status: response.status, type: response.headers.get("content-type"), bytes: bytes.length, gzip: bytes[0] === 0x1f && bytes[1] === 0x8b };`).catch(() => null)
    )?.value ?? null;
    const afterTeam = await rootOutside();
    // Back in the app's own document for the checks after these.
    await backHome().catch(() => {});

    const scriptsAt = (seen) => (seen?.resources ?? []).filter((path) => /^\/assets\/[^/]+\.js$/.test(path)).length;
    const workersAt = (seen) => (seen?.resources ?? []).filter((path) => /^\/assets\/db\.worker-[^/]+\.js$/.test(path)).length;
    record(
      CHECK.start,
      signedOutStart({ windows, outcome: launched, reach, appScripts: scriptsAt(launched), workers: workersAt(launched), root: afterLaunch }),
      [
        `/: ${describeOutcome(launched)}`,
        `the page's call to the private file system: ${reach === null ? "not read" : reach === "reachable" ? "answered" : `refused (${reach})`}`,
        windows ? `its resource timings list ${scriptsAt(launched)} of the app's scripts and ${workersAt(launched)} database worker(s)` : "WebKitGTK's resource timings list none of the app's own (tauri:) loads",
        `the origin-private file system, read outside the app: ${rootSaid(afterLaunch)}`,
      ].join("; "),
    );
    record(CHECK.addressParameters, plain !== null && asked !== null && endedWith(plain) === endedWith(asked), `/team: ${describeOutcome(plain)}; ${asking}: ${describeOutcome(asked)}`);
    record(
      CHECK.noHooks,
      documents.every(([, seen]) => seen !== null && seen.hooks.length === 0),
      documents.map(([address, seen]) => `${address}: ${seen === null ? "not read" : seen.hooks.length ? seen.hooks.join(", ") : `none of ${hookNames.length}`}`).join("; "),
    );
    const unwanted = documents.flatMap(([address, seen]) => (seen?.resources ?? []).filter((path) => path.endsWith("/demo-db.tar.gz") || path.endsWith(".map")).map((path) => `${address}: ${path}`));
    const scriptsSeen = documents.map(([address, seen]) => [address, seen === null ? null : scriptsAt(seen)]);
    const timingsListLoads = scriptsSeen.every(([, count]) => count !== null && count > 0);
    record(
      CHECK.noDemoImage,
      unwanted.length === 0 && (timingsListLoads || !windows) && held !== null && !held.gzip,
      [
        unwanted.length ? `asked for ${unwanted.join(", ")}` : "no demo image and no source map in the documents' resource timings",
        timingsListLoads || windows
          ? `the app's scripts in them: ${scriptsSeen.map(([address, count]) => `${address} ${count ?? "not read"}`).join(", ")}`
          : "WebKitGTK's resource timings list none of the app's own (tauri:) loads",
        `the shell's /demo-db.tar.gz: ${held === null ? "not read" : held.gzip ? `a gzip image of ${held.bytes} bytes` : `no image (${held.status}, ${held.type ?? "no type"}, ${held.bytes} bytes)`}`,
      ].join("; "),
    );
    // Signed out, the release build keeps no copy (8s), whatever the address asks: both flavors keep
    // theirs under the same names, each in its own shell's profile; the test shell's is held in test
    // mode (diskStore), and the release build's, made empty and sealed with the account, by
    // e2e/release.spec.ts in Chromium and by the local mode's disk pass (LM3).
    const kept = copyFound(afterTeam);
    const teamSaid = `/team: ${describeOutcome(plain)}; ${asking}: ${describeOutcome(asked)}; the origin-private file system, read outside the app after them: ${rootSaid(afterTeam)}`;
    if (kept === "unsupported" && !windows) skip(CHECK.copy, `WebKitGTK has no origin-private file system, so no copy could be kept (${teamSaid}); held on Windows, and by e2e/release.spec.ts in Chromium`);
    else record(CHECK.copy, kept === "none" && showsSignIn(plain) && showsSignIn(asked), teamSaid);
    // N15, once the starts above have used the origin's private file system (rootOutside).
    await memoryStart();

    // ---- Phase 8's N2: sign-ins typed into the release build's own form (8t) ----
    // The page signs in through the shell's sign_in (src/platform/sign-in.ts), from the web's own
    // form, typed into through WebDriver as a person types: a wrong password first, then the run's.
    // The page makes each submit's attempt id with crypto.randomUUID, which the check sets in the
    // page before each submit; asked again with the right one's id, the shell gives the outcome the
    // page got, with no request (K11). That is the command's answer as the page had it, read without
    // wrapping the shell's invoke, which Tauri defines unwritable. The run's member has the synthetic
    // server's snapshot, which the start cannot read (K16), so the new document shows the update
    // screen (row 8): where the page went is checked, not what the start then decided. The session
    // is signed out at the end through the shell's own command, so the checks after these start
    // signed out, as before.
    const NEXT = "/privacy";
    /** The synthetic server's text for a wrong password (its POST /api/desktop/session). */
    const REFUSED_TEXT = "Wrong username or password.";
    /** An error's message for the tally, with the run's password and tokens taken out. */
    const hidden = (error) => issued.reduce((text, token) => text.replaceAll(token, "[a token]"), String(error instanceof Error ? error.message : error).replaceAll(USER.password, "[the run's password]"));
    try {
      const shown = await openedAt(`/login?next=${encodeURIComponent(NEXT)}`);
      if (!showsSignIn(shown)) throw new Error(`the sign-in form did not show (${describeOutcome(shown)})`);
      const formDocument = await markDocument();
      /** Clears the field and types `text` into it, key by key. */
      const typeInto = async (selector, text) => {
        const field = await wd("POST", `/session/${session}/element`, { using: "css selector", value: selector });
        await wd("POST", `/session/${session}/element/${field[ELEMENT]}/clear`, {});
        await wd("POST", `/session/${session}/element/${field[ELEMENT]}/value`, { text });
      };
      /** Types the run's username and `password` and clicks the form's own button; the page's attempt id is `attempt`. */
      const submit = async (password, attempt) => {
        const set = await inPage(`crypto.randomUUID = () => ${JSON.stringify(attempt)}; return crypto.randomUUID() === ${JSON.stringify(attempt)};`);
        if (set.value !== true) throw new Error(`the page's crypto.randomUUID could not be set (${set.ok ? "it gave another id" : set.error})`);
        await typeInto("#username", USER.username);
        await typeInto("#password", password);
        const button = await wd("POST", `/session/${session}/element`, { using: "css selector", value: '[data-testid="login-form"] button[type="submit"]' });
        await wd("POST", `/session/${session}/element/${button[ELEMENT]}/click`, {});
      };
      /** A request the server saw, by what it carried: whether its body held the run's username and `password`, never the body. */
      const carried = (password) => (request) => {
        let body = null;
        try {
          body = JSON.parse(request.body || "null");
        } catch {
          // Not JSON: it carried neither.
        }
        return {
          method: request.method,
          path: request.path,
          userAgent: request.userAgent,
          authorization: request.authorization,
          fetchedAs: request.fetchedAs,
          typed: body?.username === USER.username && body?.password === password,
        };
      };

      // A wrong password: the server's text in the form's alert, the page as it was, nothing stored.
      const wrongPassword = `not-${USER.password}`;
      let from = seen.length;
      await submit(wrongPassword, randomUUID());
      const alert = await until("the form's alert", async () => (await inPage(`return document.querySelector('[data-testid="login-error"]')?.textContent.trim() || null;`)).value, 30_000).catch(() => null);
      const afterWrong = await where().catch(() => null);
      const wrong = {
        requests: seen.slice(from).map(carried(wrongPassword)),
        alert,
        stayed: afterWrong?.document === formDocument,
        path: afterWrong?.path ?? null,
        state: (await status().catch(() => null))?.state ?? null,
      };

      // The run's password: one request from the native client, then the page it was asked for.
      const attempt = randomUUID();
      from = seen.length;
      await submit(USER.password, attempt);
      const landed = await until(
        "the document the sign-in loads",
        async () => {
          const at = await where();
          return at && at.document === null ? at : null;
        },
        60_000,
      ).catch(() => null);
      const outcome = landed === null ? null : await settled("after the typed sign-in");
      const requests = seen.slice(from).map(carried(USER.password));
      // The page's own attempt, asked again: the shell's outcome for it, and no sign-in request (K11).
      const askedFrom = seen.length;
      const again = await invoke("sign_in", { attempt, username: USER.username, password: "" });
      const quiet = !seen.slice(askedFrom).some((request) => requestKind(request) === "sign_in");
      const afterSignIn = await status().catch(() => null);
      const readable =
        (
          await inPage(`return { cookies: document.cookie, local: JSON.stringify({ ...localStorage }), session: JSON.stringify({ ...sessionStorage }),
            address: location.href, document: document.documentElement.outerHTML };`)
        ).value ?? null;
      const places = [
        ["the sign-in's answer", again],
        ["the session's status", afterSignIn],
        ["the page's cookies", readable?.cookies],
        ["its local storage", readable?.local],
        ["its session storage", readable?.session],
        ["its address", readable?.address],
        ["its document", readable?.document],
      ];
      const problems = formSignInProblems({
        version,
        refusedText: REFUSED_TEXT,
        wrong,
        right: {
          requests,
          landed: landed?.path ?? null,
          next: NEXT,
          reply: again.ok ? again.value : null,
          quiet,
          state: afterSignIn?.state ?? null,
          member: afterSignIn?.userId === MEMBER,
          tokenIn: places.filter(([, value]) => holdsToken(value)).map(([where]) => where),
        },
      });
      if (readable === null) problems.push("the page's cookies, storage, address and document could not be read");
      record(
        CHECK.formSignIn,
        problems.length === 0,
        problems.length
          ? problems.join("; ")
          : `a wrong password: 1 sign-in request, the server's text in the form's alert, the page kept, nothing stored; the run's: 1 sign-in request from the native client with what was typed, then ${describeOutcome(outcome)}; the shell gave the attempt's outcome again with no request; no token in the ${places.length} places read`,
      );
    } catch (error) {
      failUndecided([CHECK.formSignIn], new Error(hidden(error)));
    } finally {
      // Signed out again for the checks after these: the app restarts, and they run in the next session.
      await signOutAndGoOn().catch(() => {});
      await backHome().catch(() => {});
    }

    // ---- Phase 8's N5 and N6: the session while the app shows it (8v) ----
    // The second synthetic member's snapshot is one the start reads, so the page mounts the app on
    // it (in Memory: the app's folder here is on no volume BitLocker protects, so native's status
    // names Memory, 8o) and the start watches its session
    // (src/platform/session-watch.ts). Each part signs that member in through the shell's sign_in,
    // opens the app's page and waits for it; then the server, or the page's clock, moves, and the
    // check waits for where the window goes. The page's clock is moved by WebDriver's own script
    // (performance.now), past the 10 minutes after which the window's focus refreshes the session
    // rather than checks it: the release build has no hook for it. Labels and passwords are the
    // run's own; the tally prints paths, counts and booleans.
    /** The app's page the member is shown: Settings, which an empty copy renders, opened at its password section. */
    const APP_PAGE = "/settings";
    const APP_ADDRESS = `${APP_PAGE}?section=password`;
    /** How far ahead a refresh moves the session's end (N5's 15 s session). */
    const MOVED_END = 15_000;
    /** The page's clock, moved past the 10 minutes after which the window's focus refreshes (session-watch.ts, REFRESH_AFTER_MS). */
    const LATER = 11 * 60 * 1000;
    /** The account's name the app shows (src/components/account-menu.tsx), or null. */
    const shownName = async () =>
      (
        await inPage(`const name = document.querySelector('[data-testid="account-current-name"]')?.textContent.trim();
          const button = document.querySelector('[data-testid="account-menu-button"]')?.getAttribute("aria-label");
          return name || (button ? button.replace(/^Your account: /, "") : null);`)
      ).value ?? null;
    /** Signs the second member in, opens the app's page and waits for it: whether it showed (and if not, why), and the document's mark. */
    const appShown = async () => {
      const signedIn = await invoke("sign_in", { attempt: randomUUID(), username: APP_USER.username, password: APP_USER.password });
      if (!signedIn.ok || signedIn.value?.status !== 200) return { mounted: false, document: null, why: `the sign-in answered ${signedIn.ok ? signedIn.value?.status : signedIn.error}` };
      const shown = await openedAt(APP_ADDRESS);
      if (shown?.heading !== "Settings" || shown.path !== APP_PAGE) return { mounted: false, document: null, why: describeOutcome(shown) };
      return { mounted: true, document: await markDocument(), why: null };
    };
    /** The window at `path` in a document other than `document`, or null after `ms`. */
    const newDocumentAt = (path, document, ms) =>
      until(
        `${path} in a new document`,
        async () => {
          const at = await where();
          return at && at.document !== document && at.path === path ? at : null;
        },
        ms,
      ).catch(() => null);
    /** Where the window is now: its path, or null. */
    const pathNow = async () => (await where().catch(() => null))?.path ?? null;
    /** Moves the page's clock past the 10 minutes, then focuses its window, as a member coming back to the app does. */
    const comeBack = () => inPage(`const real = performance.now.bind(performance); performance.now = () => real() + ${LATER}; window.dispatchEvent(new Event("focus")); return true;`);
    /** The session's state, and whether it names the second member. */
    const appState = async () => {
      const now = await status().catch(() => null);
      return { state: now?.state ?? null, member: now?.userId === APP_MEMBER };
    };
    /** Session checks the server got with the second member's tokens since `from`. */
    const appRefreshes = (from) => seen.slice(from).filter((request) => request.method === "GET" && request.path === "/api/desktop/session" && memberOf.get(tokenIn(request.authorization)) === APP_MEMBER).length;
    /**
     * Back to the second member's defaults, signed out, in the app's own document. The sign-out
     * restarts the app (8p, K2): the checks go on in the next session (signOutAndGoOn).
     */
    const appReset = async () => {
      Object.assign(appSession, { label: "Check app member", lifetime: SESSION_LIFETIME, expireActions: false, refreshAs: null });
      await signOutAndGoOn().catch(() => {});
      await backHome().catch(() => {});
    };

    if (runs("sessionEnds")) {
      try {
        await appReset();
        // The server's 401 for the page's own action: Settings' password change, typed as a member types it.
        const first = await appShown();
        const expired = { mounted: first.mounted, landed: null, newDocument: false, state: null, member: false, requests: 0 };
        if (first.mounted) {
          appSession.expireActions = true;
          const from = seen.length;
          const typed = `check-${randomUUID()}`;
          for (const [selector, text] of [
            ["#current", typed],
            ["#change-password", `${typed}-new`],
            ["#change-confirm", `${typed}-new`],
          ]) {
            const field = await wd("POST", `/session/${session}/element`, { using: "css selector", value: selector });
            await wd("POST", `/session/${session}/element/${field[ELEMENT]}/value`, { text });
          }
          const button = await wd("POST", `/session/${session}/element`, { using: "css selector", value: '#password form button[type="submit"]' });
          await wd("POST", `/session/${session}/element/${button[ELEMENT]}/click`, {});
          const landed = await newDocumentAt("/login", first.document, ENDED_SHOWN_WITHIN);
          Object.assign(expired, { landed: landed?.path ?? (await pathNow()), newDocument: landed !== null, ...(await appState()) });
          expired.requests = seen.slice(from).filter((request) => request.method === "POST" && request.path === ACTION_ROUTE).length;
          appSession.expireActions = false;
        }
        // A session's end, moved to 15 s ahead by a refresh (a refresh only ever moves it earlier), waited out with the window left alone.
        const second = await appShown();
        const waited = { mounted: second.mounted, landed: null, newDocument: false, state: null, member: false, moved: false, within: null };
        if (second.mounted) {
          appSession.lifetime = MOVED_END;
          const from = seen.length;
          await comeBack();
          await until("the refresh at the server", () => appRefreshes(from) > 0, 15_000).catch(() => null);
          await settle();
          const live = await status().catch(() => null);
          appSession.lifetime = SESSION_LIFETIME;
          const endsAt = typeof live?.expiresAt === "number" ? live.expiresAt : null;
          waited.moved = live?.state === "live" && endsAt !== null && endsAt - Date.now() <= MOVED_END;
          const landed = await newDocumentAt("/login", second.document, MOVED_END + ENDED_SHOWN_WITHIN + 5_000);
          const shownAt = landed === null ? null : Date.now();
          Object.assign(waited, { landed: landed?.path ?? (await pathNow()), newDocument: landed !== null, ...(await appState()) });
          waited.within = shownAt === null || endsAt === null ? null : Math.max(0, shownAt - endsAt);
        }
        const problems = sessionEndsProblems({ expired, waited });
        const whys = [first, second].filter((part) => !part.mounted).map((part) => part.why);
        record(
          CHECK.sessionEnds,
          problems.length === 0,
          problems.length
            ? [...problems, ...whys].join("; ")
            : `the server's 401 for the page's own action (${expired.requests} request): /login in a new document, the session ended; the session's end moved ${MOVED_END / 1000} s ahead by a refresh: /login in a new document ${Math.round((waited.within ?? 0) / 1000)} s after it, the session ended`,
        );
      } catch (error) {
        failUndecided([CHECK.sessionEnds], error);
      } finally {
        await appReset();
      }
    }

    if (runs("sessionRefreshed")) {
      try {
        await appReset();
        const shown = await appShown();
        const changed = { mounted: shown.mounted, before: false, refreshes: 0, newDocument: false, after: false };
        const other = { mounted: false, landed: null, newDocument: false, state: null, member: false, refreshes: 0 };
        if (shown.mounted) {
          // A label the server changed shows once the focus has refreshed the session and the window has reloaded itself.
          changed.before = (await shownName()) === appSession.label;
          appSession.label = `Check app member ${randomInt(1000, 10_000)}`;
          let from = seen.length;
          await comeBack();
          const reloaded = await until(
            "the app's page in a new document, with the new label",
            async () => {
              const at = await where();
              return at && at.document !== shown.document && at.path === APP_PAGE && (await shownName()) === appSession.label ? at : null;
            },
            ENDED_SHOWN_WITHIN,
          ).catch(() => null);
          Object.assign(changed, { refreshes: appRefreshes(from), newDocument: reloaded !== null || (await where().catch(() => null))?.document !== shown.document, after: reloaded !== null });
          // A refresh that answers for another account ends the session: the sign-in shows.
          if (reloaded !== null) {
            const document = await markDocument();
            appSession.refreshAs = randomUUID();
            from = seen.length;
            await comeBack();
            const landed = await newDocumentAt("/login", document, ENDED_SHOWN_WITHIN);
            Object.assign(other, { mounted: true, landed: landed?.path ?? (await pathNow()), newDocument: landed !== null, ...(await appState()), refreshes: appRefreshes(from) });
          }
        }
        const problems = sessionRefreshProblems({ changed, other });
        record(
          CHECK.sessionRefreshed,
          problems.length === 0,
          problems.length
            ? [...problems, ...(shown.mounted ? [] : [shown.why])].join("; ")
            : `the focus after the page's clock moved ${LATER / 60_000} minutes on: ${changed.refreshes} refresh, then the new label in a new document; a refresh for another account: /login in a new document, the session ended`,
        );
      } catch (error) {
        failUndecided([CHECK.sessionRefreshed], error);
      } finally {
        await appReset();
      }
    }

    // ---- Phase 8's N14 (8o; ADR 0022 decision 1): a live record's start with the server absent ----
    // Signed in, the sign-in having claimed its fresh web folder for the member (8p: web-folder.json
    // is then the state before it with the member's tag, claimedState), the app ends without a
    // sign-out (on Windows its web view profile kept). With every connection to the server closed as
    // it is made, the next launch on the same folder keeps the record (row 8) and its early check
    // meets no server: the page shows connectionNeeded, its document holding none of the member's
    // username, label and id (counted in the check, never printed), and native's record is still
    // live. Then the server is back and the session signed out, which restarts the app (K2).
    // Passed on Windows in Desktop runs 50486773444 and 50491256595 (19 Dec 2026, at b9db218 and
    // 92a96e5), with the claim then planted by the check.
    // It comes after N5 and N6 (8v), which each start from and leave what N2 leaves, signed out in the
    // run's app at home (appReset): N14 starts from that too, then ends that app and relaunches it.
    try {
      const stateFile = join(localDataFolder, WEB_FOLDER_STATE);
      const unclaimed = readText(stateFile);
      let signedIn = null;
      webSnapshot = true;
      try {
        signedIn = await signIn();
      } finally {
        webSnapshot = false;
      }
      const token = lastToken();
      const exited = await endSession({ keepProfile: true });
      const fresh = readText(stateFile);
      const claimed = unclaimed !== null && fresh !== null && fresh === claimedState(unclaimed, ownerTag(MEMBER));
      const closedBefore = closedWhileAbsent;
      let shown = null;
      let memberTexts = null;
      let native = null;
      serverAbsent = true;
      try {
        session = (await startSession({ keepProfile: true })).sessionId;
        await wd("POST", `/session/${session}/timeouts`, { script: 30000 });
        await pageReady();
        shown = await until(
          "the start's session screen",
          async () => (await inPage(`const screen = document.querySelector('[data-testid="start-session"]'); return screen ? { kind: screen.getAttribute("data-kind"), reason: screen.getAttribute("data-reason") } : null;`)).value,
          30_000,
        ).catch(() => null);
        const html = (await inPage("return document.documentElement.outerHTML;")).value;
        const { username, label } = grant().session;
        memberTexts = typeof html === "string" ? [username, label, MEMBER].filter((text) => html.includes(text)).length : null;
        native = await invoke("session_status");
      } finally {
        serverAbsent = false;
      }
      const closed = closedWhileAbsent - closedBefore;
      const { answer: signedOut, restart } = await signOutRestarting();
      if (restart?.process) await until("N14's session's end at the server", () => !liveTokens.has(token), 10_000).catch(() => null);
      await endRestarted(restart ?? { process: null });
      await nextSession();
      const state = native?.ok ? (native.value?.state ?? null) : null;
      record(
        CHECK.connectionNeeded,
        connectionNeededStart({ signedIn: signedIn.ok ? (signedIn.value?.status ?? null) : null, claimed, closed, screen: shown?.kind ?? null, memberTexts, state }),
        [
          `sign-in ${signedIn.ok ? signedIn.value?.status : `failed (${signedIn.kind ?? "no kind"})`}; the app ${exited ? "exited" : "still ran"} once its session ended, with no sign-out`,
          `web-folder.json ${unclaimed === null || fresh === null ? "was not there" : claimed ? "claimed for the member by the sign-in, the folder kept" : "was not the fresh folder's state claimed for the member"}`,
          `with the server absent ${closed} connection(s) to it closed`,
          `the page showed ${shown ? `the ${shown.kind} screen${shown.reason ? ` (${shown.reason})` : ""}` : "no session screen within 30 s"}, its document holding ${memberTexts === null ? "(not read)" : memberTexts} of the member's 3 texts`,
          `native's record then ${state ?? (native?.ok === false ? `unread (${native.kind ?? "no kind"})` : "unread")}`,
          `then, the server back, sign-out ${signedOut.ok ? "answered" : `failed (${signedOut.kind ?? "no kind"})`}, the restart: ${describeRestart(restart)}, and the server ${liveTokens.has(token) ? "still held" : "no longer held"} the session`,
        ].join("; "),
      );
    } catch (error) {
      serverAbsent = false;
      failUndecided([CHECK.connectionNeeded], error);
      // The checks after it need a session: a new one, on a profile of its own, signed out.
      if (!session) await nextSession().catch(() => {});
      await signOutAndGoOn().catch(() => {});
    }
  } else {
    // The test shell embeds the test flavor (src/testing/start-inputs.ts): the web app's synthetic
    // demo database, ?as= and ?store=memory, and the hooks the checks read. At launch its start makes
    // its copy from the demo image in the origin-private file system, in the test shell's own profile
    // and under the copy's names (both flavors use them; its seal says it was made from the image),
    // and opens it there; WebKitGTK has none, so there the start shows the start screen's unsupported
    // stop screen, and the member's Team Hub is rendered on the in-memory store (?store=memory) on
    // both platforms.
    const atLaunch = (await inPage(`return ${JSON.stringify(hookNames)}.filter((name) => name in window);`)).value ?? [];
    /** The start at launch: its first page rendered (the boot hook), the start screen's stop screen, or the start's failure. */
    const launched = await until(
      "the start's outcome",
      async () =>
        (
          await inPage(`const text = document.body.innerText.trim(); const boot = window.__desktopBoot ?? null; const stop = document.querySelector('[data-testid="start-stop"]');
            return boot || stop || text.startsWith("UNIIVERSE could not start")
              ? { boot, stop: stop?.getAttribute("data-reason") ?? null, title: stop?.querySelector("h1")?.textContent.trim() ?? null, text: text.slice(0, 160) }
              : null;`)
        ).value,
      60000,
    ).catch(() => null);
    const launchedWith = launched === null ? "no outcome within 60 s" : launched.stop !== null ? `the start screen's ${launched.stop} stop screen, "${launched.title}"` : launched.text;
    if (page.opfs) {
      const roots = await originPrivateRoot();
      const madeBy = await sealMadeBy();
      const boot = launched?.boot ?? null;
      const onDisk = boot !== null && typeof boot.existing === "number";
      record(
        CHECK.diskStore,
        onDisk && ownCopy("test", names, roots, madeBy),
        `${onDisk ? `the copy was ${boot.existing === 1 ? "opened" : "made from the demo image"}, its database ready at ${Math.round(boot.opened)} ms` : launchedWith}; the origin-private file system holds ${roots.length ? roots.join(", ") : "nothing"}; its seal says the copy was made ${madeBy === null ? "(no seal read)" : `"${madeBy}"`}`,
      );
    } else {
      const withoutOpfs = diskStoreWithoutOpfs({ windows, launched, launchedWith });
      if (withoutOpfs.outcome === "skip") skip(CHECK.diskStore, withoutOpfs.detail);
      else record(CHECK.diskStore, false, withoutOpfs.detail);
    }
    // N15, once the start has made its copy in the origin's private file system: in memory, not in the web folder.
    await memoryStart();
    await wd("POST", `/session/${session}/url`, { url: `${page.origin}/team?as=member&store=memory` });
    const shown = await until(
      "the Team Hub page",
      async () =>
        (
          await inPage(`const heading = document.querySelector("h1");
            return window.__desktopBoot && heading?.textContent.trim() === "Team Hub" ? { boot: window.__desktopBoot, links: document.querySelectorAll("nav a[href]").length } : null;`)
        ).value,
      60000,
    ).catch(() => null);
    const instead = shown ? null : await startState().catch(() => null);
    record(
      CHECK.teamHub,
      shown !== null && shown.links > 0,
      shown ? `${shown.links} navigation links; database ready at ${Math.round(shown.boot.opened)} ms, first page prepared at ${Math.round(shown.boot.prepared)} ms` : `no Team Hub page within 60 s (${describeOutcome(instead)})`,
    );
    // Two hooks from the module's load, there at launch; all four, each of its kind, once a page has rendered.
    const formed =
      (
        await inPage(`return { __desktopDb: typeof window.__desktopDb === "object" && window.__desktopDb !== null,
          __desktopBoot: typeof window.__desktopBoot === "object" && window.__desktopBoot !== null && typeof window.__desktopBoot.opened === "number",
          __desktopNavTimings: Array.isArray(window.__desktopNavTimings),
          __desktopRouter: typeof window.__desktopRouter === "object" && window.__desktopRouter !== null && typeof window.__desktopRouter.push === "function" };`)
      ).value ?? {};
    const fromLoad = ["__desktopRouter", "__desktopNavTimings"];
    record(
      CHECK.hooks,
      fromLoad.every((name) => atLaunch.includes(name)) && hookNames.every((name) => formed[name] === true),
      `at launch: ${atLaunch.length ? atLaunch.join(", ") : "none"}; once Team Hub rendered: ${hookNames.map((name) => `${name} ${formed[name] ? "well formed" : "missing or malformed"}`).join(", ")}`,
    );
  }
  await takeScreenshot();

  // ---- One instance (src-tauri/src/instance.rs): a second launch while the session's app runs ----
  // It finds the lock held, and exits with 0: on Windows once it has brought the first window
  // forward (found by its class, so before its wait is over), on Linux once its wait is over. On
  // Windows the first instance's window is read through Win32 before and after: the same window,
  // still shown.
  const secondName = CHECK.second;
  if (runs("second")) {
    if (windows && (!win32.tool || sessionApp === null)) record(secondName, false, win32.tool ? "the session's app is not among the processes of the build under test" : noWin32);
    else {
      try {
        const windowBefore = windows ? await win32Window(sessionApp) : null;
        const second = await secondLaunch(windows ? async () => (await appProcessesOnWindows()).length : async () => processesOfApp().length);
        const windowAfter = windows ? await win32Window(sessionApp) : null;
        const after = await invoke("session_status");
        const at = await where().catch(() => null);
        const answers = after.ok && at?.origin === page.origin;
        const inTime = windows ? second.seconds < SECOND_LAUNCH_WAITS : second.seconds >= SECOND_LAUNCH_WAITS && second.seconds < SECOND_LAUNCH_EXITS_BY;
        const windowStayed = !windows || (windowBefore !== null && windowAfter !== null && windowAfter.hwnd === windowBefore.hwnd && windowAfter.visible && !windowAfter.iconic);
        const firstWindow = !windows
          ? ""
          : windowBefore === null
            ? "the first instance had no window of its class; "
            : `the first instance's window ${windowAfter === null ? "gone" : windowAfter.hwnd !== windowBefore.hwnd ? "another one" : windowAfter.visible && !windowAfter.iconic ? "the same, still shown" : "the same, no longer shown"}; `;
        record(
          secondName,
          second.code === 0 && inTime && answers && second.after === second.before && windowStayed,
          `exit code ${second.code ?? `none: still running at ${SECOND_LAUNCH_EXITS_BY} s, ended`} after ${second.seconds.toFixed(1)} s (${windows ? `due under ${SECOND_LAUNCH_WAITS} s: finding the first window by its class ends the wait` : `due after its ${SECOND_LAUNCH_WAITS} s wait: there is no window to bring forward here`}); the app's processes ${second.before} before, ${second.after} after; ${firstWindow}the first instance ${answers ? "answers" : "does not answer"}`,
        );
      } catch (error) {
        if (!windows) throw error;
        failUndecided([secondName], error);
      }
    }
  }
  // A quick reopen: the first instance ends while a second launch waits for it, which then takes
  // the lock and carries on. On Windows the first window is shown, so a second launch brings it
  // forward and exits at once: the wait for an exiting first instance is held there by cargo test.
  const reopenName = CHECK.reopen;
  if (runs("reopen")) {
    if (windows) {
      skip(
        reopenName,
        "on Windows a second launch finds the first instance's window by its class and exits once that window is shown (the check above), so it waits only while that window is still hidden or already gone, which no launch from outside can hold open; src-tauri/src/instance.rs's tests hold that wait (the lock taken at the poll after the first instance exits, a hidden window left for the next poll) and run under cargo test on Windows",
      );
    } else if (!x11) skip(reopenName, noX11);
    else {
      const reopen = await reopenWhileTheFirstExits();
      const at = (age) => (age === null ? "never" : `${age.toFixed(1)} s`);
      record(
        reopenName,
        reopen.firstShown && reopen.secondShownBefore === false && reopen.secondShownAt !== null && reopen.secondShownAt > reopen.endedAt && reopen.secondRunning === true,
        reopen.firstShown
          ? reopen.endedAt === null
            ? `the second launch exited (code ${reopen.secondExitCode}) before the first was ended`
            : `the second launch had ${reopen.secondShownBefore ? "a window" : "no window"} while the first ran; the first was ended ${at(reopen.endedAt)} into the second's life, whose window was then shown at ${at(reopen.secondShownAt)}, and which was ${reopen.secondRunning ? "still running" : `gone (exit code ${reopen.secondExitCode})`} when its wait would have ended`
          : "the first launch's window was never shown",
      );
    }
  }

  // ---- The throttle, in a session of its own: a fresh app, so nothing it opened before counts ----
  const throttleName = CHECK.throttle;
  if (runs("throttle")) {
    if (!opener) skip(throttleName, noOpener);
    else {
      await endSession();
      session = (await startSession()).sessionId;
      await wd("POST", `/session/${session}/timeouts`, { script: 30000 });
      await pageReady();
      const goTo = (addresses, gap) =>
        inPage(`for (const [i, address] of ${JSON.stringify(addresses)}.entries()) { if (i) await new Promise((r) => setTimeout(r, ${gap})); location.href = address; }`);
      // Six addresses at once (100 ms apart, so each is its own navigation): five open.
      const burst = Array.from({ length: 6 }, (_, i) => `https://native-check-9.example.invalid/burst/${i + 1}`);
      let mark = openedAddresses().length;
      const startedAt = Date.now();
      await goTo(burst, 100).catch(() => null);
      const fromBurst = await openedSince(mark, 6, 2500);
      // Once ten seconds have passed, the same address twice, 100 ms apart: it opens once.
      await sleep(Math.max(0, startedAt + 10500 - Date.now()));
      const again = "https://native-check-9.example.invalid/again";
      mark = openedAddresses().length;
      await goTo([again, again], 100).catch(() => null);
      const fromAgain = await openedSince(mark, 2, 2500);
      const firstFive = new Set(burst.slice(0, 5));
      record(
        throttleName,
        fromBurst.length === 5 && fromBurst.every((address) => firstFive.has(address)) && new Set(fromBurst).size === 5 && fromAgain.length === 1 && fromAgain[0] === again,
        `six at once: ${asked(fromBurst, burst.slice(0, 5))}; ten seconds on, one address twice: ${asked(fromAgain, [again])}`,
      );
    }
  }

  // ---- The window's size and position (src-tauri/src/window_state.rs) ----
  // Launches of their own, each with a window state file written first: on Linux in a data folder of
  // its own, on Windows in the member's (the session's app, which holds the lock there, is ended first).
  const placementName = CHECK.placement;
  if (runs("placement")) {
    if (windows) {
      if (!win32.tool || primary === null) record(placementName, false, win32.tool ? "the primary monitor was not read" : noWin32);
      else {
        try {
          await endSession();
          const { work } = primary;
          const state = (fields) => JSON.stringify({ version: 1, x: work.x + 100, y: work.y + 80, width: 800, height: 560, scale: primary.scale, maximized: false, ...fields });
          const kept = { x: work.x + 100, y: work.y + 80 };
          // Each expectation takes the window's frame, measured as the shell measures it (outer size less
          // inner size), on the first case's window: a maximised window's can differ.
          const cases = [
            { name: "a saved window", contents: state({}), expect: (frame) => ({ zoomed: false, rect: { ...kept, ...fitOn({ width: 800, height: 560 }, primary, frame, MIN) } }) },
            { name: "a window saved below the minimum size", contents: state({ width: 500, height: 300 }), expect: (frame) => ({ zoomed: false, rect: { ...kept, ...fitOn(MIN, primary, frame, MIN) } }) },
            {
              name: "a damaged file",
              contents: '{"version":1,"x":100,"y":',
              expect: (frame) => {
                const placed = defaultPlacement(primary, frame, SIZES);
                return placed.maximized ? { zoomed: true, normal: outerRect(primary, placed.position, placed.size, frame) } : { zoomed: false, rect: { ...placed.position, ...placed.size } };
              },
            },
            {
              name: "a window saved off every screen",
              contents: state({ x: -5000 }),
              expect: (frame) => {
                const size = fitOn({ width: 800, height: 560 }, primary, frame, MIN);
                return { zoomed: false, rect: { ...centreOn(primary, size, frame), ...size } };
              },
            },
            { name: "a window saved maximised", contents: state({ maximized: true }), expect: (frame) => ({ zoomed: true, normal: outerRect(primary, kept, fitOn({ width: 800, height: 560 }, primary, frame, MIN), frame) }) },
          ];
          const matches = (placed, expected) =>
            Boolean(placed?.viewable) && placed.zoomed === expected.zoomed && (expected.zoomed ? placedAt(normalOnScreen(placed.normal, primary), expected.normal) : placedAt(placed, expected.rect));
          const described = (placed) => (!placed ? "never shown" : placed.zoomed ? `maximised, its normal bounds ${describeRect(normalOnScreen(placed.normal, primary))}` : describeRect(placed));
          const expectedAs = (expected) => (expected.zoomed ? `maximised, its normal bounds ${describeRect(expected.normal)}` : describeRect(expected.rect));
          let frame = null;
          const opened = [];
          mkdirSync(memberDataFolder, { recursive: true });
          for (const [i, c] of cases.entries()) {
            writeFileSync(windowStateFile(), c.contents);
            const child = spawn(app, [], { env: launchEnvironment(`window-state-${i + 1}`), stdio: "ignore" });
            // Named by its id and creation time while the check still holds it, for its end below.
            const launched = identifiedOnWindows(child.pid);
            let placed = null;
            let expected = null;
            try {
              const shownBy = Date.now() + 12000;
              while (Date.now() < shownBy && child.exitCode === null && !(placed = placedFromWin32(await win32Window(child.pid)))?.viewable) await sleep(100);
              const settledBy = Date.now() + 2000;
              for (;;) {
                placed = child.exitCode === null ? placedFromWin32(await win32Window(child.pid)) : null;
                if (!placed?.viewable) break;
                if (frame === null && !placed.zoomed) frame = placed.frame;
                expected = c.expect(frame ?? placed.frame);
                if (matches(placed, expected) || Date.now() > settledBy) break;
                await sleep(100);
              }
            } finally {
              await endAppsOnWindows([await launched].filter(Boolean), `the placement's launch for ${c.name}`);
            }
            opened.push({ ...c, placed, expected });
          }
          if (frame) info(`the window's frame: ${frame.width}x${frame.height} logical pixels (its outer size less its inner size)`);
          record(
            placementName,
            opened.every((o) => o.expected !== null && matches(o.placed, o.expected)),
            opened.map((o) => `${o.name}: ${described(o.placed)}${o.expected && matches(o.placed, o.expected) ? "" : `, expected ${o.expected ? expectedAs(o.expected) : "a shown window"}`}`).join("; "),
          );
        } catch (error) {
          failUndecided([placementName], error);
        }
      }
    } else if (!x11) skip(placementName, noX11);
    else {
      const state = (fields) => JSON.stringify({ version: 1, x: 100, y: 80, width: 1000, height: 700, scale: 1, maximized: false, ...fields });
      const cases = [
        { name: "a saved window", contents: state({}), expected: { x: 100, y: 80, width: 1000, height: 700 } },
        { name: "a window saved below the minimum size", contents: state({ width: 500, height: 300 }), expected: { x: 100, y: 80, ...MIN } },
        { name: "a damaged file", contents: '{"version":1,"x":100,"y":', expected: centredOnScreen(1440, 900) },
        { name: "a window saved off every screen", contents: state({ x: -5000 }), expected: centredOnScreen(1000, 700) },
      ];
      const opened = [];
      for (const [i, c] of cases.entries()) opened.push({ ...c, rect: await openedWith(`window-state-${i + 1}`, c.contents, c.expected) });
      record(
        placementName,
        opened.every((o) => placedAt(o.rect, o.expected)),
        opened.map((o) => `${o.name}: ${o.rect ? describeRect(o.rect) : "never shown"}${placedAt(o.rect, o.expected) ? "" : `, expected ${describeRect(o.expected)}`}`).join("; "),
      );
    }
  }
  // Moved and resized in the session's app (on Linux through WebDriver, on Windows through Win32, in
  // a new session: the placement above ended the last one); then a new session launches the app
  // again on the same data folder, and is ended once read.
  const roundTripName = CHECK.roundTrip;
  if (runs("roundTrip")) {
    const pageAt = (page, target) => Boolean(page) && Math.abs(page.width - target.width) <= PLACED_WITHIN && Math.abs(page.height - target.height) <= PLACED_WITHIN;
    if (windows) {
      if (!win32.tool || primary === null) record(roundTripName, false, win32.tool ? "the primary monitor was not read" : noWin32);
      else {
        // As the file holds a window: its outer corner (physical pixels) and its inner size (logical).
        const target = { x: primary.work.x + 60, y: primary.work.y + 40, width: 820, height: 560 };
        /** The outer size that gives `window` the target's inner size, with its frame as it is. */
        const outerFor = (window) => [Math.round(target.width * primary.scale) + (window.rect.width - window.client.width), Math.round(target.height * primary.scale) + (window.rect.height - window.client.height)];
        try {
          session = (await startSession()).sessionId;
          await wd("POST", `/session/${session}/timeouts`, { script: 30000 });
          await pageReady();
          const first = await youngestAppOnWindows();
          const shown = await until("the app's window", async () => {
            const window = await win32Window(first);
            return window?.visible ? window : null;
          });
          let movedAt = Date.now();
          let moved = await win(["set-rect", first, IDENTIFIER, target.x, target.y, ...outerFor(shown)]);
          if (!placedAt(placedFromWin32(moved.window), target)) {
            // A frame read while the window was maximised can differ from its restored one: once more with the latter.
            movedAt = Date.now();
            moved = await win(["set-rect", first, IDENTIFIER, target.x, target.y, ...outerFor(moved.window)]);
          }
          const movedTo = placedFromWin32(moved.window);
          let savedAfter = null;
          while (savedAfter === null && Date.now() - movedAt < 3000) {
            const saved = savedWindow("session");
            if (placedAt(saved, target) && saved.maximized === false) savedAfter = Date.now() - movedAt;
            else await sleep(25);
          }
          await endSession();
          session = (await startSession()).sessionId;
          await wd("POST", `/session/${session}/timeouts`, { script: 30000 });
          await pageReady();
          const reopened = await youngestAppOnWindows();
          const read = async () => ({ outside: placedFromWin32(await win32Window(reopened)), page: (await inPage("return { width: innerWidth, height: innerHeight };")).value });
          const there = (seen) => Boolean(seen.outside?.viewable) && !seen.outside.zoomed && placedAt(seen.outside, target) && pageAt(seen.page, target);
          let restored = await read();
          const settledBy = Date.now() + 3000;
          while (!there(restored) && Date.now() < settledBy) {
            await sleep(100);
            restored = await read();
          }
          // What msedgedriver says of the window, for the record: its window commands drive the web view's browser, not the app's window.
          const driverRect = await wd("GET", `/session/${session}/window/rect`).then(
            (rect) => describeRect(rect),
            (error) => `no rectangle (${String(error.message).slice(0, 160)})`,
          );
          info(`msedgedriver's window rectangle for the reopened app: ${driverRect}`);
          record(
            roundTripName,
            placedAt(movedTo, target) && savedAfter !== null && savedAfter <= SAVED_WITHIN && there(restored),
            `moved to ${describeRect(movedTo)}${placedAt(movedTo, target) ? "" : ` (asked ${describeRect(target)})`}: in the file after ${savedAfter === null ? "more than 3000" : savedAfter} ms (due within ${SAVED_WITHIN}, counted from the move's request); the next launch's window ${restored.outside ? (restored.outside.zoomed ? "maximised" : describeRect(restored.outside)) : "not found"} through Win32, its page ${restored.page ? `${restored.page.width}x${restored.page.height}` : "unread"}`,
          );
        } catch (error) {
          failUndecided([roundTripName], error);
        } finally {
          await endSession();
        }
      }
    } else if (!x11 || session === null) skip(roundTripName, noX11);
    else {
      const target = { x: 300, y: 200, width: 1100, height: 760 };
      const moved = await wd("POST", `/session/${session}/window/rect`, target).then(
        () => null,
        (error) => (error instanceof Error ? error.message : String(error)),
      );
      if (moved !== null) skip(roundTripName, `WebKitWebDriver did not move this window: ${moved}`);
      else {
        const movedAt = Date.now();
        let savedAfter = null;
        while (savedAfter === null && Date.now() - movedAt < 3000) {
          const saved = savedWindow("session");
          if (placedAt(saved, target) && saved.maximized === false) savedAfter = Date.now() - movedAt;
          else await sleep(25);
        }
        await endSession();
        session = (await startSession()).sessionId;
        let reopened = null;
        try {
          await wd("POST", `/session/${session}/timeouts`, { script: 30000 });
          await pageReady();
          reopened = youngestApp();
          const read = async () => ({
            outside: placedWindow(reopened),
            driver: await wd("GET", `/session/${session}/window/rect`).catch(() => null),
            page: (await inPage("return { width: innerWidth, height: innerHeight };")).value,
          });
          let restored = await read();
          const settledBy = Date.now() + 3000;
          while (!(placedAt(restored.outside, target) && placedAt(restored.driver, target) && pageAt(restored.page, target)) && Date.now() < settledBy) {
            await sleep(100);
            restored = await read();
          }
          record(
            roundTripName,
            savedAfter !== null && savedAfter <= SAVED_WITHIN && placedAt(restored.outside, target) && placedAt(restored.driver, target) && pageAt(restored.page, target),
            `moved to ${describeRect(target)}: in the file after ${savedAfter === null ? "more than 3000" : savedAfter} ms (due within ${SAVED_WITHIN}); the next launch's window ${describeRect(restored.outside)} on the X server, ${describeRect(restored.driver)} to WebDriver, its page ${restored.page ? `${restored.page.width}x${restored.page.height}` : "unread"}`,
          );
        } finally {
          // This session's app is seconds old, its page still starting, when the checks end: it is ended
          // here, and the check goes on once it and the processes it started have exited. Ended by the
          // check's last step instead, its web view's network process once wrote WebKit's storage back
          // into the session's data folder while that step removed it, and the run failed.
          await endSession();
        }
      }
    }
  }
  // ---- F0, attach mode's probe (PLAN-phase8 K8 and 8a): last, once every session has ended ----
  // On Windows the check starts the WebDriver build itself, on its own data folder, and attaches.
  // Linux has nothing to attach to, and nothing that launch mode moves.
  const attachName = CHECK.attach;
  if (runs("attach")) {
    if (!windows) {
      skip(
        attachName,
        "attach mode is WebView2's: WebKitWebDriver attaches to no running browser, and WebKitGTK writes no DevToolsActivePort; on Linux each launch's web view keeps its data in that launch's own data folder already (XDG_DATA_HOME), which launch mode does not move. scripts/native-check-attach.test.ts holds the port file's parsing, the capabilities and the deadlines here, and F0 runs on Windows",
      );
    } else if (!win32.tool) record(attachName, false, noWin32);
    else {
      try {
        record(attachName, ...(await attachProbe()));
      } catch (error) {
        failUndecided([attachName], error);
      }
    }
  }
  // Every check of the mode has an outcome: one that none of its branches decided fails.
  for (const name of undecided(mode, results)) record(name, false, "no outcome: no branch of the check decided it");
  exitCode = results.length > 0 && results.every((r) => r.status !== "fail") ? 0 : 1;
} catch (error) {
  stopped = error instanceof Error ? error.message : String(error);
  console.error(`check stopped: ${stopped}`);
  if (driverOutput.length) console.error(driverOutput.join("").slice(-2000));
} finally {
  // The window as the checks left it, if the check stopped before its own screenshot.
  await takeScreenshot();
  await signOutAtEnd();
  await endSession();
  stopDriver();
  // Any process of the build under test still running is the check's own (none ran as it started),
  // and is ended before the member's window state is put back, so that none writes it after.
  if (windows) await giveBackDataFolder("at its end");
  // On Windows the image cache is the member's: the entries the check seeded or made there go.
  await removeCheckEntries();
  capDriverLog();
  mock.close();
  proxy.close();
  if (opener) info(`the stand-in opener was asked to open ${openedAddresses().length} addresses`);
  // Where each went: the app's own upstream hosts and the check's example.invalid, never a member's data.
  const proxiedTo = new Map();
  for (const request of proxied) proxiedTo.set(`${request.method} ${request.target}`, (proxiedTo.get(`${request.method} ${request.target}`) ?? 0) + 1);
  info(`the run's proxy refused ${proxied.length} request(s) to the network${proxiedTo.size ? ` (${[...proxiedTo].map(([to, count]) => `${to}: ${count}`).join("; ")})` : ""}`);
  try {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (error) {
    // The check's own temporary folder: its outcome stands, and the folder is left for the system.
    info(`the check's temporary folder was not removed (${fileError(error)})`);
  }
  // A run that stopped early leaves checks of its mode without an outcome: each is counted as failed.
  if (stopped) for (const name of undecided(mode, results)) record(name, false, "not run: the check stopped before it");
  const named = (status) => results.filter((r) => r.status === status);
  for (const [status, label] of [
    ["pass", "passed "],
    ["fail", "failed "],
    ["skip", "skipped"],
  ]) {
    for (const r of named(status)) console.log(`${label}  ${r.name}`);
  }
  const tally = `${named("pass").length} passed, ${named("fail").length} failed, ${named("skip").length} skipped, of ${results.length} checks${stopped ? " (the check stopped early)" : ""}: ${platform}, the ${mode} shell`;
  console.log(tally);
  writeSummary(tally);
  process.exit(exitCode);
}

/** The results in the GitHub Actions job's summary, when it runs there (synthetic data only, as on the console). */
function writeSummary(tally) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (!file) return;
  const cell = (text) => String(text).replace(/\r?\n/g, " ").replace(/\|/g, "\\|").slice(0, 400);
  const label = { pass: "pass", fail: "**FAIL**", skip: "skip" };
  const lines = [
    `### Native check: ${platform}, the ${mode} shell`,
    "",
    tally,
    "",
    ...facts.map((fact) => `- ${cell(fact)}`),
    ...(stopped ? [`- **Stopped:** ${cell(stopped)}`] : []),
    "",
    "| Check | Result | Detail |",
    "|---|---|---|",
    ...results.map((r) => `| ${cell(r.name)} | ${label[r.status]} | ${cell(r.detail)} |`),
    "",
  ];
  try {
    appendFileSync(file, `${lines.join("\n")}\n`);
  } catch (error) {
    console.error(`could not write the job summary: ${error.message}`);
  }
}
