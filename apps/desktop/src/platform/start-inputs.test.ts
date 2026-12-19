import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addressReads, codeNames, pageReads, valueImports } from "../../build/source-scan.ts";

/*
  The release build's start inputs (start-inputs.ts), which src/platform/start.ts runs on: native's
  session status and sign-out (8s), and the local copy in the release build's database worker. The
  test flavor swaps them for src/testing/start-inputs.ts (vite.config.ts), so the
  release build holds no demo database, no memory store, no address parameter, no test migration and
  no test hook. The release start runs for real in start-address.test.ts; the release flavor itself
  is tested in e2e/release.spec.ts.
*/

/** What the inputs ask of the shell's commands (native.ts), stood in for. */
const native = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock("./native", () => ({
  sessionStatus: async (options: unknown) => (native.calls.push(["sessionStatus", options]), { state: "none", server: "https://server.invalid", updates: false }),
  signOut: async () => (native.calls.push(["signOut"]), { restarting: false }),
}));

const { startInputs } = await import("./start-inputs");

/** The workers a start inputs' factory starts. */
const started: Array<{ url: string; options: unknown }> = [];
vi.stubGlobal(
  "Worker",
  class {
    constructor(url: URL, options: unknown) {
      started.push({ url: url.href, options });
    }
  },
);

const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");

describe("the release build's start inputs", () => {
  beforeEach(() => {
    started.length = 0;
  });

  it("give the copy a release build and its worker alone: no image, no test migration, no memory store, no store asked for", () => {
    const copy = startInputs.copy();
    expect(Object.keys(copy).sort()).toEqual(["release", "startWorker"]);
    expect(copy.release).toBe(true);
  });

  it("start the release build's database worker, src/platform/db.worker.ts, as a module", () => {
    startInputs.copy().startWorker();
    expect(started).toHaveLength(1);
    expect(started[0]?.url).toMatch(/\/src\/platform\/db\.worker\.ts$/);
    expect(started[0]?.options).toStrictEqual({ type: "module", name: "uniiverse-db" });
  });

  it("ask native for the status, with the check only when the start asks for it, and sign out through native: nothing else decides who is signed in", async () => {
    native.calls.length = 0;
    expect(await startInputs.sessionStatus({ refresh: false })).toEqual({ state: "none", server: "https://server.invalid", updates: false });
    await startInputs.sessionStatus({ refresh: true });
    expect(await startInputs.signOut()).toEqual({ restarting: false });
    expect(native.calls).toEqual([["sessionStatus", { refresh: false }], ["sessionStatus", { refresh: true }], ["signOut"]]);
  });

  it("set no hook and give no session of their own: neither opened, started nor session is there", () => {
    expect(Object.keys(startInputs).sort()).toEqual(["copy", "sessionStatus", "signOut"]);
  });
});

describe("the start's own source", () => {
  it.each(["start.ts", "start-inputs.ts"])("%s reads nothing from the address or the window, and names no test hook", (file) => {
    expect(pageReads(read(file))).toEqual([]);
  });

  it("the release inputs load only what they need when they run: not PGlite on this thread, not db-prepare; the start opens the copy (copy-window.ts)", () => {
    /** The modules the release inputs may load (8s), each with its reason. */
    const allowed: Record<string, string> = {
      "./native": "the shell's own commands: the session status, with the check, and Sign out on this PC",
      "./local-db": "the copy's worker, for inputs that open the database themselves (desktop-session.md §3.7); this build's start opens it in start.ts instead",
    };
    const imports = valueImports(read("start-inputs.ts"));
    expect(imports.filter((specifier) => !(specifier in allowed))).toEqual([]);
    expect(imports).toEqual(["./native"]);
  });

  it("the start takes its inputs from ./start-inputs, the module the test flavor swaps", () => {
    expect(valueImports(read("start.ts"))).toContain("./start-inputs");
  });

  it("the copy's store is chosen in one place, once: chooseStore, called by the start alone", () => {
    const modules = desktopModules();
    expect(modules.filter((file) => codeNames(readModule(file)).has("chooseStore")).sort()).toEqual(["platform/copy-store.ts", "platform/start.ts"]);
    const calls = (file: string) => readModule(file).match(/\bchooseStore\(/g)?.length ?? 0;
    expect(calls("platform/start.ts")).toBe(1);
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
  "platform/copy-window.ts": "the start screen's Try again, Repair and Restart now reload the page (location.reload()); it reads nothing of the address",
  "platform/sign-out.ts":
    "the sign-out forms' listener (8u) resolves a submit's address as the browser does, against the document's address and base, to tell a POST to the app's own /api/auth/logout or /api; whatever the address names, it only prevents the submit or signs out on this PC",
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
