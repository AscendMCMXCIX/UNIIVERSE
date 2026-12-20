// @ts-check
/*
  Builds the two shells the native check runs (scripts/native-check.mjs --build release|test;
  docs/2.0/TESTING.md §4), each with tauri build --no-bundle, into release/ in cargo's target
  directory, where the Tauri CLI builds: cargo metadata's target_directory (targetDirectory), which is
  src-tauri/target unless CARGO_TARGET_DIR or build.target-dir moves it:
    1. the test shell: src-tauri/tauri.test.conf.json merged over tauri.conf.json (tauri build
       --config, a JSON Merge Patch): its own identifier, app.uniiverse.desktop.test, so its own
       data folder, instance lock, WebView2 folder, window class and stored session; its own product
       name; the test flavor's folder, dist-test/, which its beforeBuildCommand (pnpm build:test)
       builds; no bundle;
    2. its binary moved to uniiverse-test[.exe], beside the release shell, once it is seen to be that
       build's: written since step 1 started. Any other file there (one an earlier build left, as when
       the CLI built in another target directory) stops the script. Nothing is then left under the
       release shell's name, so a failed step 3 leaves no test shell there;
    3. the release shell, last, so that uniiverse[.exe] is the release build as tauri build makes it.
  The binary is moved rather than named through mainBinaryName, whose renaming by the CLI cannot be
  checked from its source here. It is moved by a copy and the removal of the release shell's name,
  not by a rename: cargo makes release/uniiverse[.exe] a hard link to its own file in release/deps/,
  which step 3's link writes again, and a linker may write it in place.

  --webdriver merges the WebDriver build's configuration into both (scripts/webdriver-build.mjs:
  WebView2's DevTools port, which msedgedriver needs on Windows), and turns on the native check's
  cut switch and clock offset in both (webdriver-build.mjs, CUT_FEATURE; RV-F2-1; kickoff answer
  5.3). Both shells are then for the native check only: build again without it before running
  either as the app, or before release-scan.mjs --binary, whose check (k) finds the clock's names.

    node scripts/build-shells.mjs [--webdriver]
*/
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { webdriverArgs, webdriverConfig } from "./webdriver-build.mjs";

/** Each shell: its binary's name in the target directory's release/, and the configuration merged over tauri.conf.json (none for the release shell). */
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
 * Cargo's target directory for the shell's crate, where tauri build builds, found as the Tauri CLI
 * finds it: cargo metadata's target_directory (src-tauri/target, unless CARGO_TARGET_DIR or
 * build.target-dir moves it). Throws when cargo cannot say, rather than guess.
 * @param {string} tauriDir the shell's crate (src-tauri)
 * @param {typeof spawnSync} [run] runs cargo: spawnSync, or a stand-in in the unit tests
 * @returns {string}
 */
export function targetDirectory(tauriDir, run = spawnSync) {
  const cargo = run("cargo", ["metadata", "--format-version", "1", "--no-deps"], { cwd: tauriDir, encoding: "utf8" });
  /** @param {string} why */
  const failed = (why) => new Error(`cargo metadata in ${tauriDir} did not give the target directory: ${why}`);
  if (cargo.error) throw failed(cargo.error.message);
  if (cargo.status !== 0) throw failed(`exit ${cargo.status}: ${String(cargo.stderr ?? "").trim().slice(0, 400)}`);
  let directory;
  try {
    directory = JSON.parse(String(cargo.stdout)).target_directory;
  } catch (error) {
    throw failed(`its answer is not JSON (${error instanceof Error ? error.message : String(error)})`);
  }
  if (typeof directory !== "string" || !isAbsolute(directory)) throw failed(`its target_directory is ${JSON.stringify(directory)}`);
  return directory;
}

/**
 * @typedef {{ kind: "tauri", what: string, args: string[] } | { kind: "move", what: string, from: string, to: string }} Step
 */

/**
 * The steps that build both shells, in order: the test shell, its binary moved to its own name, then
 * the release shell, all in the target directory's release/. Every configuration file is given by
 * its absolute path.
 * @param {{ root: string, windows: boolean, targetDir: string, webdriverConfig?: string | null }} options the desktop app's folder; cargo's target directory (targetDirectory); with webdriverConfig, the WebDriver build's configuration file, merged into both, and the cut switch's feature on in both (webdriverArgs)
 * @returns {Step[]}
 */
export function shellSteps({ root, windows, targetDir, webdriverConfig: webdriver = null }) {
  const tauriDir = join(root, "src-tauri");
  const release = join(targetDir, "release");
  const extra = webdriver ? webdriverArgs(webdriver) : [];
  return [
    { kind: "tauri", what: "the test shell", args: ["build", "--no-bundle", "--config", join(tauriDir, /** @type {string} */ (SHELLS.test.config)), ...extra] },
    { kind: "move", what: "the test shell's binary, to its own name", from: join(release, shellBinary("release", windows)), to: join(release, shellBinary("test", windows)) },
    { kind: "tauri", what: "the release shell", args: ["build", "--no-bundle", ...extra] },
  ];
}

/**
 * Runs the steps in order, and gives the exit status: 0, or the first failed step's. A tauri step
 * runs through `tauri`, which gives the CLI's exit status. A move takes only a binary the build
 * before it wrote, modified since that build started; it copies it to its own name and removes the
 * release shell's name, whatever the copy's outcome. Throws when the copy or the removal fails.
 * @param {readonly Step[]} steps
 * @param {{ tauri: (args: string[]) => number, note?: string, log?: (line: string) => void, error?: (line: string) => void }} options note: added to each build's line (the WebDriver build)
 * @returns {number}
 */
export function runShellSteps(steps, { tauri, note = "", log = console.log, error = console.error }) {
  /** The last build, and when it started (ms since the epoch). */
  let build = { what: "a build", started: Number.POSITIVE_INFINITY };
  for (const step of steps) {
    if (step.kind === "move") {
      let modified = null;
      try {
        modified = statSync(step.from).mtimeMs;
      } catch {
        // No file: reported below.
      }
      if (modified === null || modified < build.started) {
        const when = (/** @type {number} */ ms) => new Date(ms).toISOString();
        error(
          modified === null
            ? `Shells: ${step.what}: no binary at ${step.from}: this run's build of ${build.what} did not write one there (does the CLI build in another target directory?)`
            : `Shells: ${step.what}: ${step.from} was last written at ${when(modified)}, before this run's build of ${build.what} started at ${when(build.started)}: not written by this run's build of ${build.what}`,
        );
        return 1;
      }
      log(`Shells: ${step.what}: ${step.from} -> ${step.to}`);
      try {
        copyFileSync(step.from, step.to);
      } finally {
        unlinkSync(step.from);
      }
      continue;
    }
    log(`Shells: ${step.what}${note}: tauri ${step.args.join(" ")}`);
    build = { what: step.what, started: Date.now() };
    const status = tauri(step.args);
    if (status !== 0) return status;
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  const options = process.argv.slice(2);
  const unknown = options.filter((option) => option !== "--webdriver");
  if (unknown.length) {
    console.error(`unknown option ${unknown.join(" ")}: node scripts/build-shells.mjs [--webdriver]`);
    process.exit(2);
  }
  const targetDir = targetDirectory(join(root, "src-tauri"));
  console.log(`Shells: in cargo's target directory, ${targetDir}`);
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
  /** @param {string[]} args */
  const tauri = (args) => {
    const build = spawnSync(process.execPath, [cli, ...args], { cwd: root, stdio: "inherit" });
    if (build.error) console.error(build.error.message);
    return build.status ?? 1;
  };
  const steps = shellSteps({ root, windows: process.platform === "win32", targetDir, webdriverConfig: webdriver });
  process.exit(runShellSteps(steps, { tauri, note: webdriver ? ", the WebDriver build" : "" }));
}
