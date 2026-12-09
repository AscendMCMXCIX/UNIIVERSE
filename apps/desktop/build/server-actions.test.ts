import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseAst, transformWithOxc } from "vite";
import { describe, expect, it } from "vitest";
import { DESKTOP_ACTIONS, NOT_ON_DESKTOP } from "../../../src/lib/desktop-actions";
import { exportedNames, isUseServerModule, serverActions, stubModule, type ActionLists } from "./server-actions";

/*
  The build's server-action step (build/server-actions.ts): every "use server" module of the web app
  becomes a stub that calls the server, and no export escapes the two lists.
*/

const SRC = resolve(__dirname, "../../../src");
const CLIENT = "/app/src/platform/server-actions.ts";
const LISTS: ActionLists = { callable: DESKTOP_ACTIONS, notOnDesktop: NOT_ON_DESKTOP };

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return files(path);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [path] : [];
  });
}

/** Runs the plugin's transform as the build does: on the module once TypeScript is compiled away. */
async function transform(source: string, file = "/repo/src/server/actions/example.ts"): Promise<string | null> {
  const plugin = serverActions({ lists: LISTS, client: CLIENT });
  const js = (await transformWithOxc(source, file)).code;
  const hook = plugin.transform as (this: { parse: typeof parseAst }, code: string, id: string) => { code: string } | null;
  return hook.call({ parse: parseAst }, js, file)?.code ?? null;
}

/** Evaluates a stub with a stand-in client call: what each export does when called. */
function evaluate(stub: string) {
  const calls: { name: string; args: unknown[] }[] = [];
  const exports: Record<string, (...args: unknown[]) => Promise<unknown>> = {};
  const body = stub.replace(/^import [^\n]*\n/, "").replace(/export async function (\w+)/g, "exports.$1 = async function $1");
  const call = async (name: string, args: unknown[]) => {
    calls.push({ name, args });
    return { answeredFor: name };
  };
  const refuse = (name: string) => {
    throw new Error(`refused: ${name}`);
  };
  new Function("exports", "__call", "__notOnDesktop", body)(exports, call, refuse);
  return { exports, calls };
}

describe("the directive", () => {
  it("is read as the module's first statement only", () => {
    expect(isUseServerModule(`"use server";\nexport async function a() {}`)).toBe(true);
    expect(isUseServerModule(`'use server'\nexport async function a() {}`)).toBe(true);
    expect(isUseServerModule(`// a note\n/* and another\n "use client" */\n"use server";`)).toBe(true);
    expect(isUseServerModule(`"use client";\nexport function A() {}`)).toBe(false);
    expect(isUseServerModule(`import x from "y";\n"use server";`)).toBe(false);
    expect(isUseServerModule(`/* a "use server" module */\nexport const a = 1;`)).toBe(false);
    expect(isUseServerModule(`export async function a() {\n  "use server";\n}`)).toBe(false);
  });

  it("finds the modules in src/server/actions, every one the catalogue names, and none elsewhere", () => {
    // The catalogue's modules (src/lib/desktop-actions.test.ts finds them with TypeScript's parser).
    const found = files(SRC).filter((file) => isUseServerModule(readFileSync(file, "utf8")));
    const modules = new Set(Object.values(DESKTOP_ACTIONS).map((a) => a.module));
    expect(found.map((file) => file.slice(SRC.length + 1)).sort()).toEqual(
      readdirSync(join(SRC, "server/actions"))
        .filter((name) => /\.ts$/.test(name) && !name.endsWith(".test.ts") && isUseServerModule(readFileSync(join(SRC, "server/actions", name), "utf8")))
        .map((name) => `server/actions/${name}`)
        .sort(),
    );
    for (const name of modules) expect(found).toContain(join(SRC, "server/actions", `${name}.ts`));
  });
});

describe("the names a module exports", () => {
  const names = (code: string) => exportedNames(parseAst(code) as never, "m.js");

  it("covers declarations, lists, renames and re-exports", () => {
    expect(names(`export async function a() {}\nexport const b = async () => {}, c = 1;\nconst d = 1;\nexport { d, d as e };\nexport { f } from "./g";\nexport default async function h() {}`)).toEqual(["a", "b", "c", "d", "e", "f", "default"]);
  });

  it("refuses what cannot be named one by one", () => {
    expect(() => names(`export * from "./other";`)).toThrow(/export \*/);
    expect(() => names(`export const { a, b } = c;`)).toThrow(/destructured/);
  });
});

describe("the stub", () => {
  it("calls the server's action of the same name with every argument, bound ones included", async () => {
    const { exports, calls } = evaluate(stubModule(["saveLineupAction", "setTeamBookmarkAction"], "m.ts", { callable: { saveLineupAction: {}, setTeamBookmarkAction: {} }, notOnDesktop: {} }, CLIENT));
    await expect(exports.setTeamBookmarkAction!("NA1_1", true, { share: false })).resolves.toEqual({ answeredFor: "setTeamBookmarkAction" });
    await exports.saveLineupAction!.bind(null, "bound")("given");
    expect(calls).toEqual([
      { name: "setTeamBookmarkAction", args: ["NA1_1", true, { share: false }] },
      { name: "saveLineupAction", args: ["bound", "given"] },
    ]);
  });

  it("refuses an action the desktop does not use, without calling the server", async () => {
    const { exports, calls } = evaluate(stubModule(["loginAction"], "m.ts", { callable: {}, notOnDesktop: { loginAction: "the shell signs in" } }, CLIENT));
    await expect(exports.loginAction!({}, {})).rejects.toThrow("refused: loginAction");
    expect(calls).toEqual([]);
  });

  it("imports the client call alone and holds nothing of the action", () => {
    const stub = stubModule(["saveLineupAction"], "m.ts", { callable: { saveLineupAction: {} }, notOnDesktop: {} }, CLIENT);
    expect(stub.match(/^import .*$/gm)).toEqual([`import { callServerAction as __call, notOnDesktop as __notOnDesktop } from ${JSON.stringify(CLIENT)};`]);
    expect(stub).not.toMatch(/require|await import|use server/);
  });

  it("fails the build for an export in neither list, and for a default export", () => {
    expect(() => stubModule(["newAction"], "/repo/src/server/actions/x.ts", LISTS, CLIENT)).toThrow(/newAction is in neither DESKTOP_ACTIONS nor NOT_ON_DESKTOP/);
    expect(() => stubModule(["default"], "x.ts", { callable: { default: {} }, notOnDesktop: {} }, CLIENT)).not.toThrow();
    expect(() => stubModule(["default"], "x.ts", LISTS, CLIENT)).toThrow(/default is in neither/);
    expect(() => stubModule(["a-b"], "x.ts", LISTS, CLIENT)).toThrow(/not an action name/);
  });
});

describe("the step over the web app's own modules", () => {
  it("turns every \"use server\" module into a stub, each catalogued export a call and each other a refusal", async () => {
    const modules = files(SRC).filter((file) => isUseServerModule(readFileSync(file, "utf8")));
    expect(modules.length).toBeGreaterThanOrEqual(16);
    const called = new Set<string>();
    const refused = new Set<string>();
    for (const file of modules) {
      const stub = await transform(readFileSync(file, "utf8"), file);
      expect(stub, file).not.toBeNull();
      const { exports, calls } = evaluate(stub!);
      for (const [name, fn] of Object.entries(exports)) {
        const outcome = await fn("an argument").then(
          () => "called",
          (error: Error) => (error.message === `refused: ${name}` ? "refused" : error.message),
        );
        if (outcome === "called") called.add(name);
        else if (outcome === "refused") refused.add(name);
        else throw new Error(`${file}: ${name}: ${outcome}`);
      }
      expect(calls.every((c) => c.args.length === 1 && c.args[0] === "an argument")).toBe(true);
    }
    expect([...called].sort()).toEqual(Object.keys(DESKTOP_ACTIONS).sort());
    expect([...refused].sort()).toEqual(Object.keys(NOT_ON_DESKTOP).sort());
  });

  it("leaves every other module as it is", async () => {
    expect(await transform(`"use client";\nexport function A() { return null; }`, "/repo/src/components/a.tsx")).toBeNull();
    expect(await transform(`export async function helper() { return 1; }`, "/repo/src/server/x.ts")).toBeNull();
  });
});
