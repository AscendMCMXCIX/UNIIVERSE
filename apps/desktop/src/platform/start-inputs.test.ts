import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/server/db/types";
import { addressReads, codeNames, pageReads, valueImports } from "../../build/source-scan.ts";

/*
  The release build's start inputs (start-inputs.ts), which src/platform/start.ts runs on: the local
  copy, opened empty, with nobody signed in and nothing known of the server. The test flavor swaps
  them for src/testing/start-inputs.ts (vite.config.ts), so the release build holds no demo
  database, no address parameter and no test hook. The release flavor itself is tested in
  e2e/release.spec.ts.
*/

const client = { kind: "the local copy's client" };
vi.mock(import("./local-db"), async (importOriginal) => ({ ...(await importOriginal()), openLocalDatabase: vi.fn(async () => client as never) }));

const { openLocalDatabase } = await import("./local-db");
const { startInputs } = await import("./start-inputs");

const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");

describe("the release build's start inputs", () => {
  beforeEach(() => vi.mocked(openLocalDatabase).mockClear());

  it("open the local copy, uniiverse-copy, on disk (ahp), with no image to start from", async () => {
    expect(await startInputs.openDatabase()).toBe(client);
    expect(vi.mocked(openLocalDatabase).mock.calls).toStrictEqual([[{ name: "uniiverse-copy", backend: "ahp" }]]);
  });

  it("sign nobody in", async () => {
    expect(await startInputs.session({} as Db)).toBeNull();
  });

  it("know nothing the server has said", () => {
    expect(startInputs.serverFacts()).toBeNull();
  });

  it("set no hook: neither opened nor started is there", () => {
    expect(Object.keys(startInputs).sort()).toEqual(["openDatabase", "serverFacts", "session"]);
  });
});

describe("the start's own source", () => {
  it.each(["start.ts", "start-inputs.ts"])("%s reads nothing from the address or the window, and names no test hook", (file) => {
    expect(pageReads(read(file))).toEqual([]);
  });

  it("the release inputs import only ./local-db: not PGlite on this thread, not db-prepare", () => {
    const loaded = valueImports(read("start-inputs.ts"));
    expect(loaded).toEqual(["./local-db"]);
  });

  it("the start takes its inputs from ./start-inputs, the module the test flavor swaps", () => {
    expect(valueImports(read("start.ts"))).toContain("./start-inputs");
  });
});

/** A folder's modules, tests left out, by their path from it, with forward slashes on Windows too. */
function modulesOf(root: string, dir = root): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) return modulesOf(root, file);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [relative(root, file).split("\\").join("/")] : [];
  });
}
/** The desktop's own modules (apps/desktop/src), by their path from there. */
const desktopSrc = fileURLToPath(new URL("..", import.meta.url));
const desktopModules = () => modulesOf(desktopSrc);
const readModule = (file: string) => readFileSync(join(desktopSrc, file), "utf8");
/** The web's modules (src/), which the desktop compiles too. */
const webSrc = fileURLToPath(new URL("../../../../src", import.meta.url));

describe("one start, for both flavors", () => {
  it("main.tsx is the globals, the styles and the start, and nothing else", () => {
    const source = ts.createSourceFile("main.tsx", readModule("main.tsx"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    expect(source.statements.map((statement) => statement.getText(source))).toEqual([
      'import "./platform/globals";',
      'import "./styles.css";',
      'import { start, showStartFailure } from "./platform/start";',
      "start().catch(showStartFailure);",
    ]);
  });

  it("only start.ts creates the React root: no other module loads react-dom/client", () => {
    const modules = desktopModules();
    expect(modules).toContain("platform/start.ts");
    expect(modules.filter((file) => valueImports(readModule(file)).some((specifier) => specifier.startsWith("react-dom/client")))).toEqual(["platform/start.ts"]);
  });

  it("the test hooks live in src/testing alone: no other module names a __desktop global", () => {
    const modules = desktopModules();
    expect(modules).toContain("testing/start-inputs.ts");
    const named = modules.filter((file) => !file.startsWith("testing/")).flatMap((file) => pageReads(readModule(file)).filter((read) => read.includes("__desktop")).map((read) => `${file}: ${read}`));
    expect(named).toEqual([]);
    // The scan sees them where they are.
    expect(pageReads(readModule("testing/start-inputs.ts")).filter((read) => read.includes("__desktop")).length).toBeGreaterThanOrEqual(4);
  });
});

/**
 * The desktop's modules that read the page's address, each with why. The router owns the address:
 * the web's pages read it through the router (src/router/context.ts), never from the window. The
 * test flavor's inputs (src/testing/) read it too, and the release build holds none of them
 * (scripts/release-scan.mjs --parity). The release start itself runs in start-address.test.ts, on a
 * copy that holds the accounts an address could name.
 */
const ADDRESS_READERS: Record<string, string> = {
  "router/": "the router: it follows the address, keeps its history and gives each page its location",
  "shims/next-link.tsx": "the web's links: whether a link stays in the app is decided against the page's address",
};
const listedReader = (reader: string, file: string) => (reader.endsWith("/") ? file.startsWith(reader) : file === reader);

describe("who is signed in, whatever the address says", () => {
  it("no module reads the address but the router and the links, and the test flavor's inputs: not the start, the session, the server's facts or anything they load", () => {
    const readers = Object.keys(ADDRESS_READERS);
    const found = desktopModules()
      .filter((file) => !file.startsWith("testing/") && !readers.some((reader) => listedReader(reader, file)))
      .flatMap((file) => addressReads(readModule(file)).map((read) => `${file}: ${read}`));
    expect(found).toEqual([]);
  });

  it("each module listed as reading the address still does, and the scan sees the test flavor's reads", () => {
    const modules = desktopModules();
    for (const reader of Object.keys(ADDRESS_READERS)) {
      expect(modules.filter((file) => listedReader(reader, file)).flatMap((file) => addressReads(readModule(file))).length, reader).toBeGreaterThan(0);
    }
    expect(addressReads(readModule("testing/start-inputs.ts")).length).toBeGreaterThan(0);
  });

  it("only the start sets who is signed in and what the server has said: the router, which reads the address, cannot, nor any of the web's modules", () => {
    const web = modulesOf(webSrc).map((file) => ({ file: `src/${file}`, text: readFileSync(join(webSrc, file), "utf8") }));
    expect(web.length).toBeGreaterThan(500);
    const using = (name: string) => [
      ...desktopModules().filter((file) => codeNames(readModule(file)).has(name)),
      ...web.filter(({ text }) => text.includes(name) && codeNames(text).has(name)).map(({ file }) => file),
    ].sort();
    // Each is defined in its own module, where signing out clears the session; the start is their one caller.
    expect(using("setDesktopSession")).toEqual(["platform/session-state.ts", "platform/start.ts"]);
    expect(using("setServerFacts")).toEqual(["platform/server-facts.ts", "platform/start.ts"]);
  });
});
