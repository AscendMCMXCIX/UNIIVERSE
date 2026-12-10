import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/server/db/types";
import { pageReads, valueImports } from "../../build/source-scan.ts";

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

/** The desktop's own modules (apps/desktop/src), tests left out, by their path from there. */
const desktopSrc = fileURLToPath(new URL("..", import.meta.url));
function desktopModules(dir = desktopSrc): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) return desktopModules(file);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [relative(desktopSrc, file).split("\\").join("/")] : [];
  });
}
const readModule = (file: string) => readFileSync(join(desktopSrc, file), "utf8");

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
