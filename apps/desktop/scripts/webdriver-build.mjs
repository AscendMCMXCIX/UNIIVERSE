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

    node scripts/webdriver-build.mjs
*/
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** What wry 0.58 passes to WebView2 when a window sets no arguments of its own (autoplay is on by default). */
export const WRY_DEFAULT_ARGS = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required";
/** A DevTools port of the system's choosing, written to the DevToolsActivePort file msedgedriver reads. */
export const DEVTOOLS_PORT_ARG = "--remote-debugging-port=0";

/**
 * The configuration tauri build merges for the WebDriver build: every window as tauri.conf.json has it,
 * with the DevTools port added to its WebView2 arguments (a merge replaces the whole list of windows).
 */
export function webdriverConfig(conf) {
  const windows = conf?.app?.windows ?? [];
  if (windows.length === 0) throw new Error("tauri.conf.json has no window to give the DevTools port");
  return { app: { windows: windows.map((window) => ({ ...window, additionalBrowserArgs: `${window.additionalBrowserArgs ?? WRY_DEFAULT_ARGS} ${DEVTOOLS_PORT_ARG}` })) } };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  const conf = JSON.parse(readFileSync(join(root, "src-tauri", "tauri.conf.json"), "utf8"));
  // In the build's own folder, which git ignores; a path of the repository's, so no spaces to quote.
  const file = join(root, "src-tauri", "target", "webdriver.conf.json");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(webdriverConfig(conf), null, 2)}\n`);
  console.log(`The WebDriver build (the release build with a DevTools port): tauri build --no-bundle --config ${file}`);
  // The Tauri CLI's own entry point through this Node, so no shell parses the arguments.
  const cli = createRequire(import.meta.url).resolve("@tauri-apps/cli/tauri.js");
  const build = spawnSync(process.execPath, [cli, "build", "--no-bundle", "--config", file], { cwd: root, stdio: "inherit" });
  if (build.error) console.error(build.error.message);
  process.exit(build.status ?? 1);
}
