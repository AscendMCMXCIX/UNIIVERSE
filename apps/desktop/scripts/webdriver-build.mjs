/*
  The shell built for the native check on Windows (scripts/native-check.mjs; docs/2.0/TESTING.md §4):
  the release build (tauri build --no-bundle) with one difference, its WebView2 opening a DevTools
  port (--remote-debugging-port=0), so that msedgedriver can start a WebDriver session in it.

  msedgedriver opens that port by giving WebView2 its arguments in WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
  as it starts the app. WebView2 leaves that variable out when the app passes arguments of its own,
  and wry always passes some: in Desktop run 48445835574 (windows-2025, WebView2 158.0.4370.61) the
  release build's web view ran with the app's arguments only, opened no port, and the session failed
  after 60 s with "DevToolsActivePort file doesn't exist". So this build passes the port with the app's
  own arguments, merged into the configuration with tauri build --config: each window's
  additionalBrowserArgs (wry's defaults where tauri.conf.json sets none) and the port. tauri.conf.json,
  and so the installer and the app people install, are unchanged.

  The build lands where the release build does (src-tauri/target/release), and opens a DevTools port
  any program on the computer can use: it is for the check only. Build again with tauri build before
  running that binary as the app; installers are never made from it.

  It also has the native check's cut switch (CUT_FEATURE, the shell's native-check-cuts feature;
  src/commands.rs, CUT_VARIABLE; RV-F2-1): with UNIIVERSE_CUT_AFTER in its environment, a process
  stops after that step of an identity change, as a process cut there would (LM15). The same feature
  compiles the native check's clock offset in (src/clock_steps.rs; kickoff answer 5.3): with
  UNIIVERSE_CLOCK_STEPS in its environment naming a file, a thread reads the steps the harness writes
  there and moves the connection state's clocks (scripts/native-check-clock.mjs). Neither is a
  command or a permission: the configuration below adds the windows' arguments alone. No other build
  has them: the feature is no default, and only these builds name it. D2's check package, which the
  runner packs from this release shell, carries both (RV-F2-R2); the release build, its NSIS
  installer and anything the workflow uploads never do (the release scan's check k holds a release
  shell to it).

    node scripts/webdriver-build.mjs
*/
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * What wry passes to WebView2 when a window sets no arguments of its own, copied from wry WRY_VERSION's
 * src/webview2/mod.rs: its default features, and the autoplay policy (autoplay is on by default, and
 * Tauri sets nothing else). The unit test fails when Cargo.lock locks another wry, so these are checked
 * against that version's source before the WebDriver build can differ from the release build.
 */
export const WRY_DEFAULT_ARGS = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required";
/** The wry version WRY_DEFAULT_ARGS was copied from (src-tauri/Cargo.lock). */
export const WRY_VERSION = "0.58.2";
/** A DevTools port of the system's choosing, written to the DevToolsActivePort file msedgedriver reads. */
export const DEVTOOLS_PORT_ARG = "--remote-debugging-port=0";
/** The shell's Cargo feature that compiles the native check's cut switch in (src-tauri/Cargo.toml; RV-F2-1): the WebDriver builds' alone. */
export const CUT_FEATURE = "native-check-cuts";

/**
 * What the WebDriver build adds to tauri build's arguments: its configuration file (webdriverConfig's, at `file`), merged
 * last, and the cut switch's feature. The feature comes last: tauri build's --features takes every value after it.
 * @param {string} file
 */
export const webdriverArgs = (file) => ["--config", file, "--features", CUT_FEATURE];

/**
 * The configuration tauri build merges for the WebDriver build: every window as tauri.conf.json has it,
 * with the DevTools port added to its WebView2 arguments (a merge replaces the whole list of windows).
 * A window with a proxy and no arguments of its own is refused: wry adds the proxy to its default
 * arguments, which this build would replace without it.
 */
export function webdriverConfig(conf) {
  const windows = conf?.app?.windows ?? [];
  if (windows.length === 0) throw new Error("tauri.conf.json has no window to give the DevTools port");
  for (const window of windows) {
    if ((window.proxyUrl ?? window["proxy-url"]) && (window.additionalBrowserArgs ?? null) === null) {
      throw new Error(`window ${window.label ?? "?"} sets a proxy, which wry adds to its default arguments: the WebDriver build would run without it`);
    }
  }
  return { app: { windows: windows.map((window) => ({ ...window, additionalBrowserArgs: `${window.additionalBrowserArgs ?? WRY_DEFAULT_ARGS} ${DEVTOOLS_PORT_ARG}` })) } };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  const conf = JSON.parse(readFileSync(join(root, "src-tauri", "tauri.conf.json"), "utf8"));
  // In the build's own folder, which git ignores; a path of the repository's, so no spaces to quote.
  const file = join(root, "src-tauri", "target", "webdriver.conf.json");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(webdriverConfig(conf), null, 2)}\n`);
  const args = ["build", "--no-bundle", ...webdriverArgs(file)];
  console.log(`The WebDriver build (the release build with a DevTools port, the cut switch and the clock offset): tauri ${args.join(" ")}`);
  // The Tauri CLI's own entry point through this Node, so no shell parses the arguments.
  const cli = createRequire(import.meta.url).resolve("@tauri-apps/cli/tauri.js");
  const build = spawnSync(process.execPath, [cli, ...args], { cwd: root, stdio: "inherit" });
  if (build.error) console.error(build.error.message);
  process.exit(build.status ?? 1);
}
