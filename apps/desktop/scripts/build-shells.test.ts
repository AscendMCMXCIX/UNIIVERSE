import { spawnSync } from "node:child_process";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { runShellSteps, SHELLS, shellBinary, shellSteps, type Step, targetDirectory } from "./build-shells.mjs";

/*
  The two shells' build (build-shells.mjs): the test shell first, its binary moved to its own name,
  the release shell last, so that the release binary is the release build as tauri build makes it,
  all in cargo's target directory, where the Tauri CLI builds. The builds themselves, and both shells
  under the native check, run locally (docs/2.0/TESTING.md §4) and in the Desktop workflow's Windows
  job; here the runner's steps run with a stand-in for the CLI.
*/

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const tauriDir = join(root, "src-tauri");
const targetDir = join(tauriDir, "target");
const release = join(targetDir, "release");

const tauriStep = (step: Step | undefined) => {
  if (step?.kind !== "tauri") throw new Error(`not a tauri step: ${JSON.stringify(step)}`);
  return step;
};
const moveStep = (step: Step | undefined) => {
  if (step?.kind !== "move") throw new Error(`not a move step: ${JSON.stringify(step)}`);
  return step;
};

describe("the shells' build", () => {
  it("builds the test shell with tauri.test.conf.json given by its absolute path, moves its binary to its own name, and builds the release shell last", () => {
    const steps = shellSteps({ root, windows: false, targetDir });
    expect(steps.map((step) => step.kind)).toEqual(["tauri", "move", "tauri"]);
    const test = tauriStep(steps[0]);
    const config = join(tauriDir, "tauri.test.conf.json");
    expect(test.args).toEqual(["build", "--no-bundle", "--config", config]);
    expect(isAbsolute(config)).toBe(true);
    expect(existsSync(config)).toBe(true);
    expect(moveStep(steps[1])).toMatchObject({ from: join(release, "uniiverse"), to: join(release, "uniiverse-test") });
    // The release shell: tauri.conf.json alone, so nothing of the test shell's configuration reaches it.
    expect(tauriStep(steps[2]).args).toEqual(["build", "--no-bundle"]);
  });

  it("takes the binary from cargo's target directory, wherever CARGO_TARGET_DIR or build.target-dir puts it", () => {
    const elsewhere = join(tmpdir(), "another-target");
    expect(moveStep(shellSteps({ root, windows: false, targetDir: elsewhere })[1])).toMatchObject({
      from: join(elsewhere, "release", "uniiverse"),
      to: join(elsewhere, "release", "uniiverse-test"),
    });
  });

  it("names the binaries with .exe on Windows", () => {
    expect(moveStep(shellSteps({ root, windows: true, targetDir })[1])).toMatchObject({ from: join(release, "uniiverse.exe"), to: join(release, "uniiverse-test.exe") });
    expect([shellBinary("release", true), shellBinary("test", true), shellBinary("release", false), shellBinary("test", false)]).toEqual(["uniiverse.exe", "uniiverse-test.exe", "uniiverse", "uniiverse-test"]);
  });

  it("with the WebDriver build's configuration, merges it into both shells, after the test shell's own, and turns the cut switch on in both (RV-F2-1)", () => {
    const webdriver = join(targetDir, "webdriver.conf.json");
    const steps = shellSteps({ root, windows: true, targetDir, webdriverConfig: webdriver });
    expect(tauriStep(steps[0]).args).toEqual(["build", "--no-bundle", "--config", join(tauriDir, "tauri.test.conf.json"), "--config", webdriver, "--features", "native-check-cuts"]);
    expect(tauriStep(steps[2]).args).toEqual(["build", "--no-bundle", "--config", webdriver, "--features", "native-check-cuts"]);
    // Without --webdriver, no feature: the shells people run have no cut switch.
    for (const step of shellSteps({ root, windows: true, targetDir })) if (step.kind === "tauri") expect(step.args).not.toContain("--features");
  });

  it("moves the binary Cargo builds: the release shell's name is Cargo.toml's one binary", () => {
    const cargo = readFileSync(join(tauriDir, "Cargo.toml"), "utf8");
    const binaries = [...cargo.matchAll(/^\[\[bin\]\]\s*\nname\s*=\s*"([^"]+)"/gm)].map((match) => match[1]);
    expect(binaries).toEqual([SHELLS.release.binary]);
    expect(SHELLS.test.binary).not.toBe(SHELLS.release.binary);
    expect(SHELLS.release.config).toBeNull();
  });
});

describe("cargo's target directory", () => {
  /** A stand-in for spawnSync that answers as cargo would, and keeps what it was asked. */
  const cargoAnswering = (answer: Partial<ReturnType<typeof spawnSync>>) => {
    const asked: unknown[][] = [];
    const run = ((...args: unknown[]) => {
      asked.push(args);
      return { status: 0, stdout: "", stderr: "", ...answer };
    }) as unknown as typeof spawnSync;
    return { run, asked };
  };

  it("is cargo metadata's target_directory, as the Tauri CLI finds where it builds", () => {
    const { run, asked } = cargoAnswering({ stdout: JSON.stringify({ packages: [], target_directory: "/somewhere/else/target", workspace_root: tauriDir }) });
    expect(targetDirectory(tauriDir, run)).toBe("/somewhere/else/target");
    expect(asked).toHaveLength(1);
    expect(asked[0]?.slice(0, 2)).toEqual(["cargo", ["metadata", "--format-version", "1", "--no-deps"]]);
    expect(asked[0]?.[2]).toMatchObject({ cwd: tauriDir });
  });

  // A limit of its own, as the tests that run PowerShell have: cargo's own run took 18.6 s on the
  // Windows runner in run 50452794601, past vitest's 5 s default.
  it("follows CARGO_TARGET_DIR, by cargo itself", () => {
    const elsewhere = mkdtempSync(join(tmpdir(), "uniiverse-shells-target-"));
    try {
      const withTarget = ((command: string, args: string[], options: object) =>
        spawnSync(command, args, { ...options, env: { ...process.env, CARGO_TARGET_DIR: elsewhere } })) as unknown as typeof spawnSync;
      // Compared as real paths: a temporary folder may be reached through a link or a short name.
      expect(realpathSync(targetDirectory(tauriDir, withTarget))).toBe(realpathSync(elsewhere));
    } finally {
      rmSync(elsewhere, { recursive: true, force: true });
    }
  }, 60_000);

  it("refuses to guess when cargo cannot say", () => {
    expect(() => targetDirectory(tauriDir, cargoAnswering({ status: 101, stderr: "error: could not find `Cargo.toml`" }).run)).toThrow(/cargo metadata.*could not find `Cargo\.toml`/);
    expect(() => targetDirectory(tauriDir, cargoAnswering({ status: null, error: new Error("spawnSync cargo ENOENT") }).run)).toThrow(/cargo metadata.*ENOENT/);
    expect(() => targetDirectory(tauriDir, cargoAnswering({ stdout: "not json" }).run)).toThrow(/cargo metadata/);
    expect(() => targetDirectory(tauriDir, cargoAnswering({ stdout: JSON.stringify({ target_directory: "relative/target" }) }).run)).toThrow(/cargo metadata/);
  });
});

describe("the shells' build, step by step", () => {
  const folders: string[] = [];
  afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  });

  /**
   * A target directory, and a stand-in for the Tauri CLI that builds into it as cargo does: it writes
   * the binary in deps/ and hard-links it to release/uniiverse, writing over deps/'s file in place
   * as a linker may. Each build is the text it is given, in the order of the tauri steps; a build
   * given as null fails without writing anything, and one given as "elsewhere" succeeds but writes
   * here nothing, as when the CLI builds into another target directory.
   */
  function target(builds: (string | null)[]) {
    const dir = mkdtempSync(join(tmpdir(), "uniiverse-shells-"));
    folders.push(dir);
    mkdirSync(join(dir, "release", "deps"), { recursive: true });
    const steps = shellSteps({ root, windows: false, targetDir: dir });
    // Never run against another folder: a step outside this one could move a real build.
    for (const step of steps) {
      if (step.kind === "move" && ![step.from, step.to].every((path) => path.startsWith(join(dir, "release")))) {
        throw new Error(`a step outside the test's target directory: ${step.from} -> ${step.to}`);
      }
    }
    const built = join(dir, "release", "uniiverse");
    const deps = join(dir, "release", "deps", "uniiverse-0123456789abcdef");
    const asked: string[][] = [];
    const tauri = (args: string[]) => {
      asked.push(args);
      const build = builds[asked.length - 1];
      if (build === null || build === undefined) return 1;
      if (build === "elsewhere") return 0;
      writeFileSync(deps, build);
      // Written now: the file system's clock may run a little behind the runner's.
      utimesSync(deps, new Date(), new Date(Date.now() + 1000));
      rmSync(built, { force: true });
      linkSync(deps, built);
      return 0;
    };
    const lines: string[] = [];
    const log = (line: string) => lines.push(line);
    return { dir, steps, built, deps, test: join(dir, "release", "uniiverse-test"), tauri, asked, lines, log };
  }

  it("leaves the test shell under its own name and the release shell under its name, each a file of its own", () => {
    const run = target(["the test shell's build", "the release shell's build"]);
    expect(runShellSteps(run.steps, { tauri: run.tauri, log: run.log, error: run.log })).toBe(0);
    expect(run.asked).toHaveLength(2);
    expect(readFileSync(run.test, "utf8")).toBe("the test shell's build");
    expect(readFileSync(run.built, "utf8")).toBe("the release shell's build");
    // Not a second name of cargo's file: the release build, written over it, did not reach it.
    expect(statSync(run.test).nlink).toBe(1);
  });

  it("leaves no binary under the release shell's name when the release build fails", () => {
    const run = target(["the test shell's build", null]);
    expect(runShellSteps(run.steps, { tauri: run.tauri, log: run.log, error: run.log })).toBe(1);
    expect(readFileSync(run.test, "utf8")).toBe("the test shell's build");
    expect(existsSync(run.built)).toBe(false);
  });

  it("refuses a binary the test shell's build did not write, and builds nothing more", () => {
    const run = target(["elsewhere", "the release shell's build"]);
    // A file left from an earlier build, as when the CLI builds into another target directory.
    writeFileSync(run.built, "stale: not a build of this run");
    const hourAgo = new Date(Date.now() - 3_600_000);
    utimesSync(run.built, hourAgo, hourAgo);
    expect(runShellSteps(run.steps, { tauri: run.tauri, log: run.log, error: run.log })).not.toBe(0);
    expect(run.asked).toHaveLength(1);
    expect(existsSync(run.test)).toBe(false);
    expect(run.lines.join("\n")).toMatch(/not written by this run's build of the test shell/);
  });

  it("refuses when the test shell's build left no binary there at all", () => {
    const run = target(["elsewhere"]);
    expect(runShellSteps(run.steps, { tauri: run.tauri, log: run.log, error: run.log })).not.toBe(0);
    expect(run.asked).toHaveLength(1);
    expect(existsSync(run.test)).toBe(false);
    expect(run.lines.join("\n")).toMatch(/no binary at .*uniiverse/);
  });
});
