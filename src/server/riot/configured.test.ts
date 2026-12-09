import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { riotKeyConfigured } from "./configured";

/*
  One rule says whether the server holds a Riot API key (configured.ts), and every page, loader and
  job asks it, so the desktop's build can answer with the server's own word (it swaps configured.ts
  for apps/desktop/src/platform/riot-configured.ts; the device never holds the key, ADR 0007). A
  module that read the key itself would make the desktop say Riot is not set up while the server is.
*/

const SRC = join(__dirname, "../..");

/** The modules that read the key itself, each for a reason that never reaches the desktop's pages. */
const READS_THE_KEY: Record<string, string> = {
  "server/riot/api/client.ts": "builds Riot's requests with it, on the server",
  "server/riot/configured.ts": "the rule itself",
  "server/riot/credential.ts": "the key's fingerprint and state for Admin → Data, which the desktop shows as a server snapshot",
  "app/(admin)/admin/system/page.tsx": "Admin → System's Environment panel, which the desktop shows as a server snapshot",
  "server/global-builds/collector/main.ts": "the global builds collector, a GitHub Actions job",
  "server/global-builds/collector/run.ts": "the collector's check that its key is the app's",
  "server/global-builds/ingest.ts": "the server's side of that check, in its ingest route",
  "server/global-builds/switch.ts": "whether the collection is switched on, read by its job and route",
};

/** A read of the key as code: `env.RIOT_API_KEY` or `env["RIOT_API_KEY"]`, not the name in a message. */
const READ = /\.RIOT_API_KEY\b|\[\s*["'`]RIOT_API_KEY["'`]\s*\]/;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("riotKeyConfigured", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is false without a usable key: unset, empty, spaces or quotes alone", () => {
    for (const value of [undefined, "", "   ", '""', "''", ' " " ']) {
      vi.stubEnv("RIOT_API_KEY", value);
      expect(riotKeyConfigured(), JSON.stringify(value)).toBe(false);
    }
  });

  it("is true with a key, as the Riot client reads it (quotes pasted with it stripped)", () => {
    for (const value of ["RGAPI-00000000-0000-0000-0000-000000000000", '"RGAPI-00000000-0000-0000-0000-000000000000"', "not-a-riot-shaped-key"]) {
      vi.stubEnv("RIOT_API_KEY", value);
      expect(riotKeyConfigured(), value).toBe(true);
    }
  });
});

describe("who reads the Riot key", () => {
  it("only the listed modules read it; everything else asks riotKeyConfigured()", () => {
    const readers = sources(SRC)
      .filter((file) => READ.test(readFileSync(file, "utf8")))
      .map((file) => relative(SRC, file).split("\\").join("/"))
      .sort();
    expect(readers).toEqual(Object.keys(READS_THE_KEY).sort());
  });

  it("the scan sees a read in each of its spellings, and not the name in a message", () => {
    expect(READ.test("const key = process.env.RIOT_API_KEY;")).toBe(true);
    expect(READ.test("normaliseRiotKey(env.RIOT_API_KEY)")).toBe(true);
    expect(READ.test('process.env["RIOT_API_KEY"]')).toBe(true);
    expect(READ.test("process.env[ 'RIOT_API_KEY' ]")).toBe(true);
    expect(READ.test('"RIOT_API_KEY is not configured on the server."')).toBe(false);
    expect(READ.test("{ key: \"RIOT_API_KEY\", label: \"Riot API key\" }")).toBe(false);
  });
});
