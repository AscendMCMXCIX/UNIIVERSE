import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SHELLS, shellBinary, shellSteps, type Step } from "./build-shells.mjs";

/*
  The two shells' build (build-shells.mjs): the test shell first, its binary copied to its own name,
  the release shell last, so that the release binary is the release build as tauri build makes it.
  The builds themselves, and both shells under the native check, run locally (docs/2.0/TESTING.md §4)
  and in the Desktop workflow's Windows job.
*/

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const tauriDir = join(root, "src-tauri");
const release = join(tauriDir, "target", "release");

const tauriStep = (step: Step | undefined) => {
  if (step?.kind !== "tauri") throw new Error(`not a tauri step: ${JSON.stringify(step)}`);
  return step;
};
const copyStep = (step: Step | undefined) => {
  if (step?.kind !== "copy") throw new Error(`not a copy step: ${JSON.stringify(step)}`);
  return step;
};

describe("the shells' build", () => {
  it("builds the test shell with tauri.test.conf.json given by its absolute path, copies its binary to its own name, and builds the release shell last", () => {
    const steps = shellSteps({ root, windows: false });
    expect(steps.map((step) => step.kind)).toEqual(["tauri", "copy", "tauri"]);
    const test = tauriStep(steps[0]);
    const config = join(tauriDir, "tauri.test.conf.json");
    expect(test.args).toEqual(["build", "--no-bundle", "--config", config]);
    expect(isAbsolute(config)).toBe(true);
    expect(existsSync(config)).toBe(true);
    expect(copyStep(steps[1])).toMatchObject({ from: join(release, "uniiverse"), to: join(release, "uniiverse-test") });
    // The release shell: tauri.conf.json alone, so nothing of the test shell's configuration reaches it.
    expect(tauriStep(steps[2]).args).toEqual(["build", "--no-bundle"]);
  });

  it("names the binaries with .exe on Windows", () => {
    expect(copyStep(shellSteps({ root, windows: true })[1])).toMatchObject({ from: join(release, "uniiverse.exe"), to: join(release, "uniiverse-test.exe") });
    expect([shellBinary("release", true), shellBinary("test", true), shellBinary("release", false), shellBinary("test", false)]).toEqual(["uniiverse.exe", "uniiverse-test.exe", "uniiverse", "uniiverse-test"]);
  });

  it("with the WebDriver build's configuration, merges it into both shells, after the test shell's own", () => {
    const webdriver = join(release, "..", "webdriver.conf.json");
    const steps = shellSteps({ root, windows: true, webdriverConfig: webdriver });
    expect(tauriStep(steps[0]).args).toEqual(["build", "--no-bundle", "--config", join(tauriDir, "tauri.test.conf.json"), "--config", webdriver]);
    expect(tauriStep(steps[2]).args).toEqual(["build", "--no-bundle", "--config", webdriver]);
  });

  it("copies the binary Cargo builds: the release shell's name is Cargo.toml's one binary", () => {
    const cargo = readFileSync(join(tauriDir, "Cargo.toml"), "utf8");
    const binaries = [...cargo.matchAll(/^\[\[bin\]\]\s*\nname\s*=\s*"([^"]+)"/gm)].map((match) => match[1]);
    expect(binaries).toEqual([SHELLS.release.binary]);
    expect(SHELLS.test.binary).not.toBe(SHELLS.release.binary);
    expect(SHELLS.release.config).toBeNull();
  });
});
