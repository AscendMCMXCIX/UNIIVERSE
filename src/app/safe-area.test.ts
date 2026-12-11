import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/*
  The installed app's first frame (launch-frame.ts, globals.css): on a cold launch iOS reports every
  safe-area inset as 0 for the first frames, so the frame reads the insets only through
  --safe-top/-right/-bottom/-left, which fall back to what this screen reported before. A bare
  env(safe-area-inset-*) anywhere else would draw under the clock or above an empty band until iOS
  measures again. Only the variables' own definitions and the launch script's probe read env().
*/
const ALLOWED = new Set(["src/app/globals.css", "src/components/launch-frame.ts"]);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(tsx?|css)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("safe-area insets", () => {
  it("are read through the --safe-* variables, never env() directly", () => {
    const offenders = files("src").filter((f) => !ALLOWED.has(f) && /env\(\s*safe-area-inset-/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("globals.css reads env() only where it defines the four variables", () => {
    const lines = readFileSync("src/app/globals.css", "utf8").split("\n");
    const reads = lines.filter((l) => /env\(\s*safe-area-inset-/.test(l)).map((l) => l.trim());
    expect(reads).toEqual([
      "--safe-top: max(env(safe-area-inset-top), var(--boot-safe-top, 0px));",
      "--safe-right: max(env(safe-area-inset-right), var(--boot-safe-right, 0px));",
      "--safe-bottom: max(env(safe-area-inset-bottom), var(--boot-safe-bottom, 0px));",
      "--safe-left: max(env(safe-area-inset-left), var(--boot-safe-left, 0px));",
    ]);
  });
});
