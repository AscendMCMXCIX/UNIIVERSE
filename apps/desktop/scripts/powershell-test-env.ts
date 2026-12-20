import { type SpawnSyncOptionsWithStringEncoding, type SpawnSyncReturns, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";

/*
  PowerShell as the desktop scripts' tests start it. Off Windows, every pwsh a test starts keeps its
  cache (XDG_CACHE_HOME) in a folder of its test file's own, made for the run, never the shared
  ~/.cache/powershell.

  Why: pwsh records the assemblies it loads at start, each by its full name, in a startup profile in
  that cache (StartupProfileData-NonInteractive), writes it as it exits and reads it as it starts. The
  unit tests run in several workers at once, each starting pwsh many times, and with one shared file
  two exits can write it at once. Runs 48900792056 and 50560463785 (Linux runners, pwsh on .NET 10)
  stopped pwsh at its start with "The given assembly name was invalid", on a name of the kind that
  file records with its PublicKeyToken one character short, which is most likely such a damaged
  file. pwsh 7.4 on .NET 8 starts despite a damaged profile, so the crash itself is not reproduced
  here.

  On Windows the environment is left as given: PowerShell's cache is under %LOCALAPPDATA% there,
  which the scripts under test use themselves, and no run there has shown the crash.
*/

let cache: string | undefined;

// Each test file imports this module afresh (Vitest isolates them), so the folder is the file's own,
// removed after the file's tests (a handler on the process's exit left the folders behind).
afterAll(() => {
  if (cache !== undefined) rmSync(cache, { recursive: true, force: true });
  cache = undefined;
});

/** The test file's own PowerShell cache folder, made at its first use. */
function fileCache(): string {
  cache ??= mkdtempSync(join(tmpdir(), "uniiverse-pwsh-cache-"));
  return cache;
}

/** The environment for a PowerShell a test starts: the given one (the test's own by default), with the test file's own cache off Windows. */
export function powershellEnv(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
  return platform === "win32" ? { ...env } : { ...env, XDG_CACHE_HOME: fileCache() };
}

/** spawnSync for pwsh or Windows PowerShell, with powershellEnv applied to the options' environment. */
export function spawnPowerShell(shell: string, args: readonly string[], options: SpawnSyncOptionsWithStringEncoding): SpawnSyncReturns<string> {
  return spawnSync(shell, args, { ...options, env: powershellEnv(options.env) });
}
