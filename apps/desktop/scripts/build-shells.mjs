// @ts-check
/*
  Builds the two shells the native check runs (scripts/native-check.mjs --build release|test;
  docs/2.0/TESTING.md §4), each with tauri build --no-bundle, into src-tauri/target/release:
    1. the test shell: src-tauri/tauri.test.conf.json merged over tauri.conf.json (tauri build
       --config, a JSON Merge Patch): its own identifier, app.uniiverse.desktop.test, so its own
       data folder, instance lock, WebView2 folder and window class; its own product name; the test
       flavor's folder, dist-test/, which its beforeBuildCommand (pnpm build:test) builds; no bundle;
    2. its binary copied to uniiverse-test[.exe], beside the release shell;
    3. the release shell, last, so that uniiverse[.exe] is the release build as tauri build makes it.
  The binary is copied rather than named through mainBinaryName, whose renaming by the CLI cannot be
  checked from its source here.

  --webdriver merges the WebDriver build's configuration into both (scripts/webdriver-build.mjs:
  WebView2's DevTools port, which msedgedriver needs on Windows). Both shells are then for the
  native check only: build again without it before running either as the app.

    node scripts/build-shells.mjs [--webdriver]
*/
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { webdriverConfig } from "./webdriver-build.mjs";

/** Each shell: its binary's name in src-tauri/target/release, and the configuration merged over tauri.conf.json (none for the release shell). */
export const SHELLS = Object.freeze({
  release: Object.freeze({ binary: "uniiverse", config: null }),
  test: Object.freeze({ binary: "uniiverse-test", config: "tauri.test.conf.json" }),
});

/**
 * A shell's binary's file name on the platform.
 * @param {"release" | "test"} mode
 * @param {boolean} windows
 */
export const shellBinary = (mode, windows) => `${SHELLS[mode].binary}${windows ? ".exe" : ""}`;

/**
 * @typedef {{ kind: "tauri", what: string, args: string[] } | { kind: "copy", what: string, from: string, to: string }} Step
 */

/**
 * The steps that build both shells, in order: the test shell, its binary copied to its own name,
 * then the release shell. Every configuration file is given by its absolute path.
 * @param {{ root: string, windows: boolean, webdriverConfig?: string | null }} options the desktop app's folder; with webdriverConfig, the WebDriver build's configuration file, merged into both
 * @returns {Step[]}
 */
export function shellSteps({ root, windows, webdriverConfig: webdriver = null }) {
  const tauriDir = join(root, "src-tauri");
  const release = join(tauriDir, "target", "release");
  const extra = webdriver ? ["--config", webdriver] : [];
  return [
    { kind: "tauri", what: "the test shell", args: ["build", "--no-bundle", "--config", join(tauriDir, /** @type {string} */ (SHELLS.test.config)), ...extra] },
    { kind: "copy", what: "the test shell's binary, to its own name", from: join(release, shellBinary("release", windows)), to: join(release, shellBinary("test", windows)) },
    { kind: "tauri", what: "the release shell", args: ["build", "--no-bundle", ...extra] },
  ];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  const options = process.argv.slice(2);
  const unknown = options.filter((option) => option !== "--webdriver");
  if (unknown.length) {
    console.error(`unknown option ${unknown.join(" ")}: node scripts/build-shells.mjs [--webdriver]`);
    process.exit(2);
  }
  let webdriver = null;
  if (options.includes("--webdriver")) {
    // As scripts/webdriver-build.mjs writes it: in the build's own folder, which git ignores.
    const conf = JSON.parse(readFileSync(join(root, "src-tauri", "tauri.conf.json"), "utf8"));
    webdriver = join(root, "src-tauri", "target", "webdriver.conf.json");
    mkdirSync(dirname(webdriver), { recursive: true });
    writeFileSync(webdriver, `${JSON.stringify(webdriverConfig(conf), null, 2)}\n`);
  }
  // The Tauri CLI's own entry point through this Node, so no shell parses the arguments.
  const cli = createRequire(import.meta.url).resolve("@tauri-apps/cli/tauri.js");
  for (const step of shellSteps({ root, windows: process.platform === "win32", webdriverConfig: webdriver })) {
    if (step.kind === "copy") {
      console.log(`Shells: ${step.what}: ${step.from} -> ${step.to}`);
      copyFileSync(step.from, step.to);
      continue;
    }
    console.log(`Shells: ${step.what}${webdriver ? ", the WebDriver build" : ""}: tauri ${step.args.join(" ")}`);
    const build = spawnSync(process.execPath, [cli, ...step.args], { cwd: root, stdio: "inherit" });
    if (build.error) console.error(build.error.message);
    if (build.status !== 0) process.exit(build.status ?? 1);
  }
}
