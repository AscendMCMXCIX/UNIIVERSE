import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { PLATFORM } from "./platform";

/*
  The platform flag (platform.ts; ADR 0013): "web" here, "desktop" in the desktop's build, which
  swaps this module for apps/desktop/src/platform/platform.ts. Shared code branches on it only where
  the device must behave differently, and each module that does is listed below with its reason, so
  a new difference is never made without being recorded. Each branch is also tested with the flag at
  "desktop": tests/db/desktop-read-paths.test.ts, apps/desktop/e2e/platform.spec.ts and
  src/components/admin/certification-account.test.ts.
*/

const SRC = join(__dirname, "..");

/** The modules that branch on the platform, and why the device differs there. */
const BRANCHES: Record<string, string> = {
  "components/install/install-app.tsx": "the installed app offers no Install App entry",
  "server/repositories/team.ts": "a missing team or lineup is not created on the device: the copy never computes shared data (docs/2.0/SYNC.md §1)",
  "server/accounts/match-summary.ts": "games arrive on the device as the server summarised them",
  "server/leaderboards/multikill-rates-store.ts": "the champion rates are read as the server stored them, never worked out on the device",
  "lib/fallback-name.ts": "where Branding cannot be read (a signed-out desktop reads none), the desktop shows its installation's name, never the website's neutral one (Q2, Q4)",
  "components/admin/certification-account.tsx": "the certification account's switches are the website's alone: switching on answers with the window's password, which never crosses the desktop's action call (ADR 0021's D2; NOT_ON_DESKTOP)",
};

const IMPORTS_THE_FLAG = /\bfrom\s+["'](?:@\/lib\/platform|\.{1,2}\/(?:[\w-]+\/)*platform)["']/;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !/\.(test|d)\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("the platform flag", () => {
  it("is the web's here", () => {
    expect(PLATFORM).toBe("web");
  });

  it("is read only by the modules listed with their reason", () => {
    const readers = sources(SRC)
      .filter((file) => IMPORTS_THE_FLAG.test(readFileSync(file, "utf8")) && !file.endsWith(join("lib", "platform.ts")))
      .map((file) => relative(SRC, file).split("\\").join("/"))
      .sort();
    expect(readers).toEqual(Object.keys(BRANCHES).sort());
  });

  it("the scan sees the import as the app writes it, and not other modules named platform", () => {
    expect(IMPORTS_THE_FLAG.test('import { PLATFORM } from "@/lib/platform";')).toBe(true);
    expect(IMPORTS_THE_FLAG.test("import { PLATFORM } from '../lib/platform';")).toBe(true);
    expect(IMPORTS_THE_FLAG.test('import { PLATFORM } from "./platform";')).toBe(true);
    expect(IMPORTS_THE_FLAG.test('import { PLATFORMS } from "@/domain/platforms";')).toBe(false);
    expect(IMPORTS_THE_FLAG.test('import { RIOT_PLATFORM_LIST } from "@/domain/riot-platforms";')).toBe(false);
  });
});
