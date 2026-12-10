import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultPlatform, riotKeyConfigured } from "./configured";

/*
  One rule says whether the server holds a Riot API key (configured.ts), and every page, loader and
  job asks it, so the desktop's build can answer with the server's own word (it swaps configured.ts
  for apps/desktop/src/platform/riot-configured.ts; the device never holds the key, ADR 0007). A
  module that read the key itself would make the desktop say Riot is not set up while the server is.
  The public Riot data switch is held to its one rule (src/server/public/access.ts) the same way, and
  so is the installation's time zone setting, read only by src/lib/time-zone-setting.ts, which
  format.ts asks each time it writes a date: the desktop is to take that zone from the server's word
  too, and a module that read the setting itself would write dates in a zone the server never said.
  So is the server the sign-up region selector starts on (RIOT_DEFAULT_PLATFORM), read only by
  configured.ts's defaultPlatform(), which the desktop's swap answers from the server's word.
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

/** The modules that read the public Riot data switch itself. */
const READS_THE_SWITCH: Record<string, string> = {
  "server/public/access.ts": "the rule itself, publicRiotDataAllowed(), which the desktop swaps for the server's word",
};

/** The modules that read the default Riot platform setting itself. */
const READS_THE_DEFAULT_PLATFORM: Record<string, string> = {
  "server/riot/configured.ts": "the rule itself, defaultPlatform(), which the desktop swaps for the server's word",
};

/** The modules that read the installation's time zone setting itself. */
const READS_THE_TIME_ZONE: Record<string, string> = {
  "lib/time-zone-setting.ts": "the setting's one read, timeZoneSetting(), which format.ts asks each time it writes a date",
};

/**
 * Whether code reads the variable: `env.NAME`, `env["NAME"]`, or `{ NAME }` / `{ NAME: key }` taken
 * apart from an object (a declaration or an assignment), not the name in a message. A key computed
 * at run time (`env[name]`) cannot be seen; on the desktop it would find nothing, since its build
 * replaces process.env with a fixed object that holds no key (apps/desktop/vite.config.ts).
 */
function readsVariable(code: string, name: string): boolean {
  const named = (n: ts.Node | undefined) => !!n && (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && n.text === name;
  const assigned = (n: ts.Node) => ts.isBinaryExpression(n.parent) && n.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && n.parent.left === n;
  let found = false;
  const visit = (node: ts.Node): void => {
    if (found) return;
    if (ts.isPropertyAccessExpression(node) && node.name.text === name) found = true;
    else if (ts.isElementAccessExpression(node) && named(node.argumentExpression)) found = true;
    else if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent) && named(node.propertyName ?? node.name)) found = true;
    else if (ts.isObjectLiteralExpression(node) && assigned(node) && node.properties.some((p) => (ts.isShorthandPropertyAssignment(p) || ts.isPropertyAssignment(p)) && named(p.name))) found = true;
    else ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("scan.tsx", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
  return found;
}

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

describe("defaultPlatform", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is the setting's platform, as its id, when it names a Riot platform", () => {
    for (const value of ["euw1", " EUW1 ", "Kr"]) {
      vi.stubEnv("RIOT_DEFAULT_PLATFORM", value);
      expect(defaultPlatform(), JSON.stringify(value)).toBe(value.trim().toLowerCase());
    }
  });

  it("is oc1 when the setting is unset, blank or names no Riot platform", () => {
    for (const value of [undefined, "", "   ", "xx", "euw", "oc1x"]) {
      vi.stubEnv("RIOT_DEFAULT_PLATFORM", value);
      expect(defaultPlatform(), JSON.stringify(value)).toBe("oc1");
    }
  });

  it("reads the environment it is given, not the process's, when given one", () => {
    vi.stubEnv("RIOT_DEFAULT_PLATFORM", "euw1");
    expect(defaultPlatform({ NODE_ENV: "test", RIOT_DEFAULT_PLATFORM: "na1" })).toBe("na1");
    expect(defaultPlatform({ NODE_ENV: "test" })).toBe("oc1");
  });
});

describe("who reads the settings the desktop takes from the server's word: the Riot key, the public Riot data switch, the default platform and the time zone", () => {
  const readersOf = (name: string) =>
    sources(SRC)
      .filter((file) => readsVariable(readFileSync(file, "utf8"), name))
      .map((file) => relative(SRC, file).split("\\").join("/"))
      .sort();

  it("only the listed modules read the key; everything else asks riotKeyConfigured()", () => {
    expect(readersOf("RIOT_API_KEY")).toEqual(Object.keys(READS_THE_KEY).sort());
  });

  it("only the switch's rule reads it; everything else asks publicRiotDataAllowed()", () => {
    expect(readersOf("UNIIVERSE_PUBLIC_RIOT_DATA")).toEqual(Object.keys(READS_THE_SWITCH).sort());
  });

  it("only the default platform's rule reads it; everything else asks defaultPlatform()", () => {
    expect(readersOf("RIOT_DEFAULT_PLATFORM")).toEqual(Object.keys(READS_THE_DEFAULT_PLATFORM).sort());
  });

  it("only the setting's one read reads the time zone; format.ts asks timeZoneSetting()", () => {
    expect(readersOf("NEXT_PUBLIC_UNIIVERSE_TIME_ZONE")).toEqual(Object.keys(READS_THE_TIME_ZONE).sort());
  });

  it("the scan sees a read in each of its spellings, and not the name in a message", () => {
    const reads = (code: string) => readsVariable(code, "RIOT_API_KEY");
    expect(reads("const key = process.env.RIOT_API_KEY;")).toBe(true);
    expect(reads("normaliseRiotKey(env.RIOT_API_KEY)")).toBe(true);
    expect(reads('process.env["RIOT_API_KEY"]')).toBe(true);
    expect(reads("process.env[ 'RIOT_API_KEY' ]")).toBe(true);
    expect(reads("const { RIOT_API_KEY } = process.env;")).toBe(true);
    expect(reads("const { RIOT_API_KEY: key = '' } = env;")).toBe(true);
    expect(reads('const { "RIOT_API_KEY": key } = env;')).toBe(true);
    expect(reads("function f({ RIOT_API_KEY }: NodeJS.ProcessEnv) {}")).toBe(true);
    expect(reads("let key; ({ RIOT_API_KEY: key } = process.env);")).toBe(true);
    expect(reads('"RIOT_API_KEY is not configured on the server."')).toBe(false);
    expect(reads("{ key: \"RIOT_API_KEY\", label: \"Riot API key\" }")).toBe(false);
    expect(reads("const stand = { RIOT_API_KEY: '' };")).toBe(false);
  });
});
