import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { powershellEnv, spawnPowerShell } from "./powershell-test-env.ts";

const here = dirname(fileURLToPath(import.meta.url));
const pwsh = process.platform !== "win32" && spawnPowerShell("pwsh", ["-NoProfile", "-NonInteractive", "-Command", "'ran'"], { encoding: "utf8" }).status === 0;

describe("PowerShell in the desktop scripts' tests", () => {
  it("is started only through spawnPowerShell, so that every pwsh keeps its cache in its test file's own folder (runs 48900792056 and 50560463785)", () => {
    const direct = /\b(?:spawnSync|spawn|execFileSync|execFile|execSync|exec)\(\s*(?:["'`](?:pwsh|powershell)|shell\b)/;
    const starters = readdirSync(here)
      .filter((name) => name.endsWith(".test.ts"))
      .filter((name) => direct.test(readFileSync(join(here, name), "utf8")));
    expect(starters).toEqual([]);
  });

  it("gives pwsh a cache folder of the test file's own off Windows: the same for every start, made for this run, never the user's", () => {
    const cache = powershellEnv({ HOME: "/home/someone", XDG_CACHE_HOME: "/home/someone/.cache" }, "linux").XDG_CACHE_HOME;
    expect(cache).toBeDefined();
    expect(powershellEnv(undefined, "linux").XDG_CACHE_HOME).toBe(cache);
    expect(powershellEnv({}, "darwin").XDG_CACHE_HOME).toBe(cache);
    expect(cache!.startsWith(tmpdir())).toBe(true);
    expect(cache).not.toBe(join(homedir(), ".cache"));
    expect(existsSync(cache!)).toBe(true);
  });

  it("keeps the rest of the environment as given, and leaves it whole on Windows, where the scripts under test use %LOCALAPPDATA% themselves", () => {
    expect(powershellEnv({ A: "1", PATH: "/bin" }, "linux")).toEqual({ A: "1", PATH: "/bin", XDG_CACHE_HOME: powershellEnv(undefined, "linux").XDG_CACHE_HOME });
    expect(powershellEnv({ A: "1", XDG_CACHE_HOME: "C:\\cache" }, "win32")).toEqual({ A: "1", XDG_CACHE_HOME: "C:\\cache" });
  });

  it.skipIf(!pwsh)("is where pwsh writes its startup profile, the file a damaged copy of which stopped pwsh at its start (pwsh; not on Windows)", () => {
    const run = spawnPowerShell("pwsh", ["-NoProfile", "-NonInteractive", "-Command", "'ran'"], { encoding: "utf8", timeout: 60_000 });
    expect(run.stdout.trim(), `${run.stdout}${run.stderr}`).toBe("ran");
    expect(existsSync(join(powershellEnv().XDG_CACHE_HOME!, "powershell", "StartupProfileData-NonInteractive"))).toBe(true);
  });
});
