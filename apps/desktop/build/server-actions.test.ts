import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { build, parseAst, transformWithOxc, type Plugin } from "vite";
import { afterAll, describe, expect, it } from "vitest";
import { DESKTOP_ACTIONS, NATIVE_ON_DESKTOP, NOT_ON_DESKTOP } from "../../../src/lib/desktop-actions.ts";
import { realDir } from "./paths.ts";
import { exportedNames, inlineUseServer, isUseServerProgram, mayHoldUseServer, noServerActions, serverActions, stubModule, type ActionLists } from "./server-actions.ts";

/*
  The build's server-action step (build/server-actions.ts): every "use server" module of the web app
  becomes a stub that calls the server, refuses, or runs the desktop's own function on the device (the
  sign-in, 8t); no export escapes the three lists, none is in two, and no action's code reaches the
  desktop's bundle, its source maps or its workers.
*/

const SRC = resolve(__dirname, "../../../src");
const CLIENT = "/app/src/platform/server-actions.ts";
const LISTS: ActionLists = { callable: DESKTOP_ACTIONS, notOnDesktop: NOT_ON_DESKTOP, onDevice: NATIVE_ON_DESKTOP };
/** Lists with only the given entries. */
const lists = (given: Partial<ActionLists>): ActionLists => ({ callable: {}, notOnDesktop: {}, onDevice: {}, ...given });

type Program = Parameters<typeof isUseServerProgram>[0];
type Transformed = { code: string; map?: unknown } | null;
type Hook = (this: unknown, code: string, id: string) => Transformed;

/** The plugin context the transform uses: Rollup's parse, and its error, which throws. */
const context = {
  parse: parseAst,
  error(message: string): never {
    throw new Error(message);
  },
};

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return files(path);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [path] : [];
  });
}

/** A module as the step reads it: once TypeScript is compiled away. */
async function program(source: string, file = "/repo/src/m.ts"): Promise<Program> {
  return parseAst((await transformWithOxc(source, file)).code) as unknown as Program;
}

const useServer = async (source: string) => isUseServerProgram(await program(source));

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The build's refusal of an actions folder that is not a directory, naming the folder exactly as it was given. */
const notADirectory = (dir: string) => new RegExp(`${escapeRegExp(dir)}, the web's src/server/actions, is not a directory`);
/**
 * A pattern for a file that a build's refusal names, from its path in the build's root
 * ("src/server/actions/lineup.ts"). The refusal writes the file as node:path resolves it on this host,
 * with "\" on Windows, which the message's JSON doubles.
 */
const fileNamed = (path: string) => path.split("/").map(escapeRegExp).join(process.platform === "win32" ? String.raw`\\\\` : "/");

let webModules: Promise<{ file: string; program: Program }[]> | undefined;
/** Every module of the web app, read as the step reads it (once for the file). */
function parsedWebModules() {
  webModules ??= Promise.all(files(SRC).map(async (file) => ({ file, program: await program(readFileSync(file, "utf8"), file) })));
  return webModules;
}

/** Runs a plugin's transform as the build does: on the module once TypeScript is compiled away. */
async function transformed(source: string, file = "/repo/src/server/actions/example.ts", plugin: Plugin = serverActions({ lists: LISTS, client: CLIENT })): Promise<Transformed> {
  const js = (await transformWithOxc(source, file)).code;
  return (plugin.transform as Hook).call(context, js, file);
}

const transform = async (source: string, file?: string) => (await transformed(source, file))?.code ?? null;

/** Evaluates a stub with stand-ins for the client's calls: what each export does when called. */
function evaluate(stub: string) {
  const calls: { name: string; args: unknown[] }[] = [];
  const onDevice: { name: string; args: unknown[] }[] = [];
  const exports: Record<string, (...args: unknown[]) => Promise<unknown>> = {};
  const body = stub.replace(/^import [^\n]*\n/, "").replace(/export async function (\w+)/g, "exports.$1 = async function $1");
  const call = async (name: string, args: unknown[]) => {
    calls.push({ name, args });
    return { answeredFor: name };
  };
  const refuse = (name: string) => {
    throw new Error(`refused: ${name}`);
  };
  const device = async (name: string, args: unknown[]) => {
    onDevice.push({ name, args });
    return { doneOnDevice: name };
  };
  new Function("exports", "__call", "__notOnDesktop", "__onDevice", body)(exports, call, refuse, device);
  return { exports, calls, onDevice };
}

describe("the directive", () => {
  it("is read from the module's directive prologue, by its value", async () => {
    expect(await useServer(`"use server";\nexport async function a() {}`)).toBe(true);
    expect(await useServer(`'use server'\nexport async function a() {}`)).toBe(true);
    expect(await useServer(`// a note\n/* and another\n "use client" */\n"use server";`)).toBe(true);
    expect(await useServer(`"use strict";\n"use server";\nexport async function a() {}`)).toBe(true);
    expect(await useServer(`#!/usr/bin/env node\n"use server";\nexport async function a() {}`)).toBe(true);
    expect(await useServer(`"use\\x20server";\nexport async function a() {}`)).toBe(true);
    expect(await useServer(`'u\\se \\server'\nexport async function a() {}`)).toBe(true);
  });

  it("is not read anywhere else", async () => {
    expect(await useServer(`"use client";\nexport function A() {}`)).toBe(false);
    expect(await useServer(`import x from "y";\n"use server";\nexport const a = x;`)).toBe(false);
    expect(await useServer(`/* a "use server" module */\nexport const a = 1;`)).toBe(false);
    expect(await useServer(`export const note = "use server";`)).toBe(false);
    expect(await useServer(`export async function a() {\n  "use server";\n}`)).toBe(false);
  });

  it("finds an inline action: a function whose body opens with it", async () => {
    const inline = async (source: string) => inlineUseServer(await program(source)) !== null;
    expect(await inline(`export async function a() {\n  "use server";\n  return 1;\n}`)).toBe(true);
    expect(await inline(`export function Form() {\n  async function save() {\n    "use strict";\n    "use\\u0020server";\n  }\n  return save;\n}`)).toBe(true);
    expect(await inline(`export const a = async () => {\n  'use server';\n};`)).toBe(true);
    expect(await inline(`const o = { async m() { "use server"; } };\nexport default o;`)).toBe(true);
    expect(await inline(`export class C { async m() { "use server"; } }`)).toBe(true);
    expect(await inline(`export async function a() {\n  const s = "use server";\n  return s;\n}`)).toBe(false);
    expect(await inline(`export const a = async () => "use server";`)).toBe(false);
  });

  it("leaves unparsed only modules that cannot hold it", () => {
    expect(mayHoldUseServer(`export const a = "use server";`)).toBe(true);
    expect(mayHoldUseServer(`export function f() { "use\\x20server"; }`)).toBe(true);
    expect(mayHoldUseServer(`"u\\se server";`)).toBe(true);
    expect(mayHoldUseServer(`import x from "y";\nexport const a = 'use client';`)).toBe(false);
  });

  // This test, the next and the stubs' test below have a limit of their own, as the tests that run
  // PowerShell have: whichever of them runs first (a filtered run can start at any) reads and parses
  // every module of the web app (904 ms on the Windows runner
  // in run 48924214429; over vitest's 5 s default once locally, on a busy machine).
  it("finds the modules in src/server/actions, every one the catalogue names, and none elsewhere", async () => {
    // Named from src/ with "/" on every host (the files are listed with the host's own separator).
    const found = (await parsedWebModules()).filter((m) => isUseServerProgram(m.program)).map((m) => relative(SRC, m.file).split(sep).join("/"));
    const actionsDir = join(SRC, "server/actions");
    const inActionsDir = await Promise.all(
      readdirSync(actionsDir)
        .filter((name) => /\.ts$/.test(name) && !name.endsWith(".test.ts"))
        .map(async (name) => ((await useServer(readFileSync(join(actionsDir, name), "utf8"))) ? `server/actions/${name}` : null)),
    );
    expect(found.sort()).toEqual(inActionsDir.filter((name) => name !== null).sort());
    // The catalogue's modules (src/lib/desktop-actions.test.ts finds them with TypeScript's parser).
    for (const name of new Set(Object.values(DESKTOP_ACTIONS).map((a) => a.module))) expect(found).toContain(`server/actions/${name}.ts`);
  }, 60_000);

  it("finds no inline action in the web app", async () => {
    expect((await parsedWebModules()).filter((m) => inlineUseServer(m.program)).map((m) => m.file)).toEqual([]);
  }, 60_000);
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
    const { exports, calls } = evaluate(stubModule(["saveLineupAction", "setTeamBookmarkAction"], "m.ts", lists({ callable: { saveLineupAction: {}, setTeamBookmarkAction: {} } }), CLIENT));
    await expect(exports.setTeamBookmarkAction!("NA1_1", true, { share: false })).resolves.toEqual({ answeredFor: "setTeamBookmarkAction" });
    await exports.saveLineupAction!.bind(null, "bound")("given");
    expect(calls).toEqual([
      { name: "setTeamBookmarkAction", args: ["NA1_1", true, { share: false }] },
      { name: "saveLineupAction", args: ["bound", "given"] },
    ]);
  });

  it("refuses an action the desktop does not use, without calling the server", async () => {
    const { exports, calls, onDevice } = evaluate(stubModule(["setupOwnerAction"], "m.ts", lists({ notOnDesktop: { setupOwnerAction: "web only" } }), CLIENT));
    await expect(exports.setupOwnerAction!({}, {})).rejects.toThrow("refused: setupOwnerAction");
    expect(calls).toEqual([]);
    expect(onDevice).toEqual([]);
  });

  it("runs an action the desktop does on the device there, with every argument, without calling the server", async () => {
    const { exports, calls, onDevice } = evaluate(stubModule(["loginAction"], "m.ts", lists({ onDevice: { loginAction: "the shell signs in" } }), CLIENT));
    const form = { a: "form" };
    await expect(exports.loginAction!(undefined, form)).resolves.toEqual({ doneOnDevice: "loginAction" });
    await exports.loginAction!.bind(null, "bound")(form);
    expect(onDevice).toEqual([
      { name: "loginAction", args: [undefined, form] },
      { name: "loginAction", args: ["bound", form] },
    ]);
    expect(calls).toEqual([]);
  });

  it("imports the client's calls alone and holds nothing of the action", () => {
    const stub = stubModule(["saveLineupAction", "setupOwnerAction", "loginAction"], "m.ts", lists({ callable: { saveLineupAction: {} }, notOnDesktop: { setupOwnerAction: "web only" }, onDevice: { loginAction: "the shell signs in" } }), CLIENT);
    expect(stub.match(/^import .*$/gm)).toEqual([`import { callServerAction as __call, notOnDesktop as __notOnDesktop, onDevice as __onDevice } from ${JSON.stringify(CLIENT)};`]);
    expect(stub).not.toMatch(/require|await import|use server/);
  });

  it("fails the build for an export in none of the lists, in two of them, and for a name no function can have", () => {
    expect(() => stubModule(["newAction"], "/repo/src/server/actions/x.ts", LISTS, CLIENT)).toThrow(/newAction is in none of DESKTOP_ACTIONS, NOT_ON_DESKTOP and NATIVE_ON_DESKTOP/);
    const twice: [Partial<ActionLists>, RegExp][] = [
      [{ callable: { x: {} }, notOnDesktop: { x: "r" } }, /x is in DESKTOP_ACTIONS and NOT_ON_DESKTOP/],
      [{ callable: { x: {} }, onDevice: { x: "r" } }, /x is in DESKTOP_ACTIONS and NATIVE_ON_DESKTOP/],
      [{ notOnDesktop: { x: "r" }, onDevice: { x: "r" } }, /x is in NOT_ON_DESKTOP and NATIVE_ON_DESKTOP/],
      [{ callable: { x: {} }, notOnDesktop: { x: "r" }, onDevice: { x: "r" } }, /x is in DESKTOP_ACTIONS, NOT_ON_DESKTOP and NATIVE_ON_DESKTOP/],
    ];
    for (const [given, message] of twice) expect(() => stubModule(["x"], "/repo/src/server/actions/x.ts", lists(given), CLIENT)).toThrow(message);
    for (const name of ["default", "delete", "await", "a-b", "1a", ""]) {
      expect(() => stubModule([name], "x.ts", lists({ callable: { [name]: {} } }), CLIENT), name).toThrow(/not an action name/);
    }
  });
});

describe("the step over the web app's own modules", () => {
  it("turns every \"use server\" module into a stub: each catalogued export a call, the sign-in done on the device, and each other a refusal", async () => {
    const modules = (await parsedWebModules()).filter((m) => isUseServerProgram(m.program)).map((m) => m.file);
    expect(modules.length).toBeGreaterThanOrEqual(16);
    const called = new Set<string>();
    const refused = new Set<string>();
    const doneOnDevice = new Set<string>();
    for (const file of modules) {
      const stub = await transform(readFileSync(file, "utf8"), file);
      expect(stub, file).not.toBeNull();
      const { exports, calls, onDevice } = evaluate(stub!);
      for (const [name, fn] of Object.entries(exports)) {
        const outcome = await fn("an argument").then(
          (value) => {
            const answer = value as { answeredFor?: string; doneOnDevice?: string };
            return answer.answeredFor === name ? "called" : answer.doneOnDevice === name ? "onDevice" : `answered ${JSON.stringify(value)}`;
          },
          (error: Error) => (error.message === `refused: ${name}` ? "refused" : error.message),
        );
        if (outcome === "called") called.add(name);
        else if (outcome === "refused") refused.add(name);
        else if (outcome === "onDevice") doneOnDevice.add(name);
        else throw new Error(`${file}: ${name}: ${outcome}`);
      }
      expect([...calls, ...onDevice].every((c) => c.args.length === 1 && c.args[0] === "an argument")).toBe(true);
    }
    expect([...called].sort()).toEqual(Object.keys(DESKTOP_ACTIONS).sort());
    expect([...refused].sort()).toEqual(Object.keys(NOT_ON_DESKTOP).sort());
    expect([...doneOnDevice].sort()).toEqual(Object.keys(NATIVE_ON_DESKTOP).sort());
    expect(doneOnDevice).toEqual(new Set(["loginAction"]));
  }, 60_000);

  it("gives a stub no source map of its own, so the action's source is not in the bundle's maps", async () => {
    expect(await transformed(`"use server";\nexport async function changeDisplayNameAction(x: string) { return x; }`)).toEqual({ code: expect.stringContaining('__call("changeDisplayNameAction", args)'), map: { mappings: "" } });
  });

  it("reads every kind of script", async () => {
    for (const file of ["x.mts", "x.cts", "x.js", "x.mjs", "x.jsx", "x.tsx"]) {
      expect(await transform(`"use server";\nexport async function changeDisplayNameAction() {}`, `/repo/src/server/actions/${file}`), file).toContain('__call("changeDisplayNameAction", args)');
    }
  });

  it("fails the build for an inline action in any other module", async () => {
    await expect(transform(`export function Form() {\n  async function save() {\n    "use\\x20server";\n  }\n  return save;\n}`, "/repo/src/components/form.tsx")).rejects.toThrow(/an inline server action/);
  });

  it("leaves every other module as it is", async () => {
    expect(await transform(`"use client";\nexport function A() { return null; }`, "/repo/src/components/a.tsx")).toBeNull();
    expect(await transform(`export async function helper() { return "a\\tb"; }`, "/repo/src/server/x.ts")).toBeNull();
    expect(await transform(`"use server";\nexport async function anything() {}`, "/repo/node_modules/pkg/index.js")).toBeNull();
  });
});

describe("the check at the end of the build", () => {
  const file = "/repo/src/server/actions/example.ts";

  /**
   * Runs the step over one action module, then its end-of-build check over the given bundle, whose
   * chunks' modules are the module graph's, with `inlined` (modules in the graph and in no chunk).
   */
  async function check(bundle: Record<string, object>, imports: string[] = [CLIENT], inlined: string[] = []) {
    const plugin = serverActions({ lists: LISTS, client: CLIENT, actionsDir: "/repo/src/server/actions" });
    (plugin.buildStart as (this: unknown) => void).call(context);
    await transformed(`"use server";\nexport async function changeDisplayNameAction() {}`, file, plugin);
    (plugin.generateBundle as (this: unknown, options: object, bundle: object) => void).call(withGraph(bundle, imports, inlined), { dir: "/repo/apps/desktop/dist" }, bundle);
  }
  /** The plugin context at the end of the build: the module graph of `bundle`, the action's imports. */
  function withGraph(bundle: Record<string, object>, imports: string[], inlined: string[] = []) {
    const chunked = Object.values(bundle).flatMap((o) => Object.keys((o as { modules?: object }).modules ?? {}));
    return {
      ...context,
      getModuleIds: () => new Set([file, ...chunked, ...inlined]).values(),
      getModuleInfo: (id: string) => (id === file ? { importedIds: imports, dynamicallyImportedIds: [] } : null),
    };
  }
  const chunk = (fields: object) => ({ "assets/index.js": { type: "chunk", fileName: "assets/index.js", modules: {}, map: null, ...fields } });

  it("passes a bundle that holds the stub and no action's source", async () => {
    await expect(check(chunk({ modules: { [file]: {}, "/repo/src/app/page.tsx": {} }, map: { sources: ["../../../../src/app/page.tsx"] } }))).resolves.toBeUndefined();
  });

  it("fails it when a stub imports more than the client call", async () => {
    await expect(check(chunk({ modules: { [file]: {} } }), [CLIENT, "/repo/src/server/db/client.ts"])).rejects.toThrow(/not the client call alone/);
  });

  it("fails it when a module of src/server/actions is in the bundle unreplaced", async () => {
    await expect(check(chunk({ modules: { [file]: {}, "/repo/src/server/actions/helpers.ts": {} } }))).rejects.toThrow(/unreplaced/);
  });

  it("fails it when a module of src/server/actions is in the module graph and in no chunk: its exports were inlined", async () => {
    await expect(check(chunk({ modules: { [file]: {} } }), [CLIENT], ["/repo/src/server/actions/labels.ts"])).rejects.toThrow(/\["\/repo\/src\/server\/actions\/labels\.ts"\] unreplaced/);
    await expect(check(chunk({ modules: { [file]: {} } }), [CLIENT], ["\0/repo/src/server/actions/virtual.ts", "/repo/src/server/actions-old/labels.ts"])).resolves.toBeUndefined();
  });

  it("fails it when a replaced module is in the module graph under a second id, whose module is not the stub: ?raw, its source as text", async () => {
    await expect(check(chunk({ modules: { [file]: {} } }), [CLIENT], [`${file}?raw`])).rejects.toThrow(/\["\/repo\/src\/server\/actions\/example\.ts\?raw"\] unreplaced/);
  });

  it("looks up each file's real path once a build, though several checks read it", async () => {
    const page = "/repo/src/app/page.tsx";
    const bundle = chunk({ modules: { [file]: {}, [page]: {} }, map: { sources: ["../../../../src/app/page.tsx"] } });
    const plugin = serverActions({ lists: LISTS, client: CLIENT, actionsDir: "/repo/src/server/actions" });
    const native = realpathSync.native;
    const looked: string[] = [];
    realpathSync.native = ((path: string) => {
      looked.push(path);
      return native(path);
    }) as typeof realpathSync.native;
    try {
      for (const build of ["the first build", "the next"]) {
        looked.length = 0;
        (plugin.buildStart as (this: unknown) => void).call(context);
        await transformed(`"use server";\nexport async function changeDisplayNameAction() {}`, file, plugin);
        (plugin.generateBundle as (this: unknown, options: object, bundle: object) => void).call(withGraph(bundle, [CLIENT]), { dir: "/repo/apps/desktop/dist" }, bundle);
        expect(looked.filter((path) => path === page), build).toHaveLength(1);
      }
    } finally {
      realpathSync.native = native;
    }
  });

  it("fails a build whose src/server/actions is not a directory: its check for unreplaced modules could not fire", () => {
    const step = (actionsDir: string) => {
      const plugin = serverActions({ lists: LISTS, client: CLIENT, actionsDir });
      (plugin.configResolved as (this: unknown, config: object) => void).call(context, { command: "build" });
      return () => (plugin.buildStart as (this: unknown) => void).call(context);
    };
    // The message names the folder as it was given: with the host's own separator.
    expect(step(join(SRC, "server/action"))).toThrow(notADirectory(join(SRC, "server/action")));
    expect(step(join(SRC, "server/actions/audit.ts"))).toThrow(/is not a directory/);
    expect(step(join(SRC, "server/actions"))).not.toThrow();
  });

  it("fails it when a source map names a replaced module", async () => {
    await expect(check(chunk({ map: { sources: ["../../../../src/server/actions/example.ts"] } }))).rejects.toThrow(/source map names/);
    const asset = { "assets/index.js.map": { type: "asset", fileName: "assets/index.js.map", source: JSON.stringify({ sources: ["../../../../src/server/actions/example.ts"] }) } };
    await expect(check(asset)).rejects.toThrow(/assets\/index\.js\.map names/);
  });
});

describe("the check at the end of the build, on Windows", () => {
  /*
    As the build runs there: the step's paths as node:path writes them (backslashes), the module
    ids as Vite writes them (forward slashes, the drive as given), and source maps relative to the
    output.
  */
  const file = "C:/repo/src/server/actions/example.ts";
  const client = "C:\\repo\\apps\\desktop\\src\\platform\\server-actions.ts";

  async function check(bundle: Record<string, object>, options: { imports?: string[]; actionsDir?: string; dir?: string; inlined?: string[] } = {}) {
    const plugin = serverActions({ lists: LISTS, client, actionsDir: options.actionsDir ?? "C:\\repo\\src\\server\\actions", windows: true });
    (plugin.buildStart as (this: unknown) => void).call(context);
    await transformed(`"use server";\nexport async function changeDisplayNameAction() {}`, file, plugin);
    const imports = options.imports ?? ["C:/repo/apps/desktop/src/platform/server-actions.ts"];
    const chunked = Object.values(bundle).flatMap((o) => Object.keys((o as { modules?: object }).modules ?? {}));
    const withInfo = {
      ...context,
      getModuleIds: () => new Set([file, ...chunked, ...(options.inlined ?? [])]).values(),
      getModuleInfo: (id: string) => (id === file ? { importedIds: imports, dynamicallyImportedIds: [] } : null),
    };
    (plugin.generateBundle as (this: unknown, options: object, bundle: object) => void).call(withInfo, { dir: options.dir ?? "C:\\repo\\apps\\desktop\\dist" }, bundle);
  }
  const chunk = (fields: object) => ({ "assets/index.js": { type: "chunk", fileName: "assets/index.js", modules: {}, map: null, ...fields } });
  const clean = { modules: { [file]: {}, "C:/repo/src/app/page.tsx": {} }, map: { sources: ["../../../../src/app/page.tsx"] } };

  it("passes a bundle that holds the stub and no action's source, whichever way the client's id is written", async () => {
    await expect(check(chunk(clean))).resolves.toBeUndefined();
    await expect(check(chunk(clean), { imports: ["c:\\repo\\apps\\desktop\\src\\platform\\server-actions.ts"] })).resolves.toBeUndefined();
  });

  it("fails it when a stub imports more than the client call", async () => {
    await expect(check(chunk(clean), { imports: ["C:/repo/apps/desktop/src/platform/server-actions.ts", "C:/repo/src/server/db/client.ts"] })).rejects.toThrow(/not the client call alone/);
  });

  it("fails it when a module of src/server/actions is in the bundle unreplaced, whichever way its id is written", async () => {
    for (const helper of ["C:/repo/src/server/actions/helpers.ts", "c:\\repo\\src\\server\\actions\\helpers.ts"]) {
      await expect(check(chunk({ ...clean, modules: { ...clean.modules, [helper]: {} } }))).rejects.toThrow(/unreplaced/);
      await expect(check(chunk(clean), { inlined: [helper] })).rejects.toThrow(/unreplaced/);
    }
  });

  it("fails it when a source map names a replaced module, with either separator", async () => {
    for (const source of ["../../../../src/server/actions/example.ts", "..\\..\\..\\..\\src\\server\\actions\\example.ts", "C:\\repo\\src\\server\\actions\\example.ts"]) {
      await expect(check(chunk({ ...clean, map: { sources: ["../../../../src/app/page.tsx", source] } }))).rejects.toThrow(/source map names/);
    }
    const asset = { "assets/index.js.map": { type: "asset", fileName: "assets/index.js.map", source: JSON.stringify({ sources: ["..\\..\\..\\..\\src\\server\\actions\\example.ts"] }) } };
    await expect(check(asset)).rejects.toThrow(/assets\/index\.js\.map names/);
  });

  it("fails the build when no replaced module lies in src/server/actions as it is given: the check for unreplaced modules could not fire", async () => {
    await expect(check(chunk(clean), { actionsDir: "D:\\elsewhere\\src\\server\\actions" })).rejects.toThrow(/none of the bundle's replaced modules .* lies inside/);
  });

  it("fails the build when no source map names a module of the bundle: the check for a replaced module's source could not fire", async () => {
    await expect(check(chunk(clean), { dir: "C:\\repo\\apps\\desktop\\dist\\nested\\deeper" })).rejects.toThrow(/no source map of the bundle names one of its modules/);
  });
});

describe("a build", () => {
  // As vite.config.ts takes its directory: with its links resolved, as the build resolves its modules.
  const root = realDir(mkdtempSync(join(tmpdir(), "uniiverse-server-actions-")));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const ACTION_BODY = "the-action-body-must-not-ship";
  write("src/server/actions/lineup.ts", `"use server";\nconst BODY = ${JSON.stringify(ACTION_BODY)};\nexport async function saveLineupAction(name: string): Promise<string> {\n  return BODY + name;\n}\n`);
  write("src/client.ts", `export async function callServerAction(name: string, args: unknown[]) {\n  return [name, args];\n}\nexport function notOnDesktop(name: string): never {\n  throw new Error(name);\n}\nexport async function onDevice(name: string, args: unknown[]) {\n  return [name, args];\n}\n`);
  write("src/main.ts", `import { saveLineupAction } from "./server/actions/lineup";\nvoid saveLineupAction("x").then((r) => console.log(r));\n`);

  /** Builds an entry with the desktop's step and its worker check, as vite.config.ts sets them. */
  async function bundle(
    entry: string,
    actionsDir = join(root, "src/server/actions"),
    client = join(root, "src/client.ts"),
    options: { preserveSymlinks?: boolean; sourcemap?: boolean; assetsInlineLimit?: number | ((file: string, content: Buffer) => boolean | undefined) } = {},
  ) {
    const step = serverActions({ lists: lists({ callable: { saveLineupAction: {} } }), client, actionsDir });
    const result = await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [step],
      resolve: { preserveSymlinks: options.preserveSymlinks ?? false },
      worker: { format: "es", plugins: () => [noServerActions({ actionsDir })] },
      build: {
        write: false,
        sourcemap: options.sourcemap ?? true,
        outDir: join(root, "dist"),
        rolldownOptions: { input: join(root, entry) },
        ...(options.assetsInlineLimit === undefined ? {} : { assetsInlineLimit: options.assetsInlineLimit }),
      },
    });
    const outputs = Array.isArray(result) ? result : [result];
    return outputs.flatMap((r) => ("output" in r ? r.output : []));
  }

  it("ships the stub, and no action code in the bundle or its source maps", async () => {
    const outputs = await bundle("src/main.ts");
    const chunks = outputs.flatMap((o) => (o.type === "chunk" ? [o] : []));
    expect(chunks.length).toBeGreaterThan(0);
    const code = chunks.map((c) => c.code).join("\n");
    expect(code).toMatch(/["'`]saveLineupAction["'`]/);
    const maps = chunks.flatMap((c) => (c.map ? [c.map] : []));
    expect(maps.length).toBe(chunks.length);
    const assets = outputs.flatMap((o) => (o.type === "asset" ? [typeof o.source === "string" ? o.source : new TextDecoder().decode(o.source)] : []));
    expect([code, ...maps.map((m) => JSON.stringify(m)), ...assets].join("\n")).not.toContain(ACTION_BODY);
    expect(maps.flatMap((m) => m.sources).filter((s) => s?.includes("server/actions/"))).toEqual([]);
    expect(maps.flatMap((m) => m.sourcesContent ?? []).filter((s) => s?.includes("use server"))).toEqual([]);
  });

  it("compares the client call and src/server/actions by real path: given through a link, they are the same files", async () => {
    symlinkSync(root, `${root}-link`, process.platform === "win32" ? "junction" : "dir");
    try {
      const outputs = await bundle("src/main.ts", join(`${root}-link`, "src/server/actions"), join(`${root}-link`, "src/client.ts"));
      expect(outputs.some((o) => o.type === "chunk")).toBe(true);
    } finally {
      rmSync(`${root}-link`, { force: true });
    }
  });

  it("fails when src/server/actions, as it is given, holds none of the modules it replaced", async () => {
    mkdirSync(join(root, "src/server/elsewhere"), { recursive: true });
    await expect(bundle("src/main.ts", join(root, "src/server/elsewhere"))).rejects.toThrow(/none of the bundle's replaced modules .* lies inside/);
  });

  it("fails when src/server/actions, as it is given, is not a directory", async () => {
    await expect(bundle("src/main.ts", join(root, "src/server/gone"))).rejects.toThrow(notADirectory(join(root, "src/server/gone")));
  });

  it("fails for an inline action", async () => {
    write("src/inline.ts", `export async function act() {\n  "use server";\n  return 1;\n}\nvoid act();\n`);
    await expect(bundle("src/inline.ts")).rejects.toThrow(/an inline server action/);
  });

  it("fails when a module of src/server/actions would ship unreplaced", async () => {
    write("src/server/actions/helpers.ts", `export const helper = () => "a helper";\n`);
    write("src/uses-helper.ts", `import { helper } from "./server/actions/helpers";\nconsole.log(helper());\n`);
    await expect(bundle("src/uses-helper.ts")).rejects.toThrow(/unreplaced/);
  });

  it("fails when a module of src/server/actions is folded into the bundle unreplaced, though no chunk lists it", async () => {
    // Rolldown folds the constant into its importer's code and lists the module in no chunk.
    write("src/server/actions/limits.ts", `export const MAX_PLAYERS = 5;\n`);
    write("src/uses-limits.ts", `import { MAX_PLAYERS } from "./server/actions/limits";\nconsole.log([1, 2, 3].length > MAX_PLAYERS);\n`);
    await expect(bundle("src/uses-limits.ts")).rejects.toThrow(/limits\.ts"\] unreplaced/);
  });

  it("fails when a worker reaches any other module of src/server/actions", async () => {
    write("src/server/actions/worker-helper.ts", `export const helper = () => "a worker helper";\n`);
    write("src/helper-worker.ts", `import { helper } from "./server/actions/worker-helper";\nself.onmessage = () => self.postMessage(helper());\n`);
    write("src/starts-helper-worker.ts", `new Worker(new URL("./helper-worker.ts", import.meta.url), { type: "module" });\n`);
    await expect(bundle("src/starts-helper-worker.ts")).rejects.toThrow(/a worker bundle reaches \[".*worker-helper\.ts"\], in src\/server\/actions/);
  });

  it("fails when a worker reaches an action", async () => {
    write("src/worker.ts", `import { saveLineupAction } from "./server/actions/lineup";\nself.onmessage = () => void saveLineupAction("x");\n`);
    write("src/starts-worker.ts", `new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });\n`);
    await expect(bundle("src/starts-worker.ts")).rejects.toThrow(/a worker bundle reaches a "use server" module/);
  });

  it("fails when an action's source is imported as text (?raw) beside the action itself, with source maps or without", async () => {
    write("src/uses-raw.ts", `import { saveLineupAction } from "./server/actions/lineup";\nimport source from "./server/actions/lineup.ts?raw";\nvoid saveLineupAction(source);\n`);
    for (const sourcemap of [true, false]) await expect(bundle("src/uses-raw.ts", undefined, undefined, { sourcemap })).rejects.toThrow(/lineup\.ts\?raw"\] unreplaced/);
  });

  it("fails when an action's source is referenced as a file (new URL), small or large, from the page or from a worker", async () => {
    write("src/server/actions/large.ts", `"use server";\n${"// a line that makes the module larger than Vite's inline limit\n".repeat(80)}export async function saveLineupAction() {}\n`);
    const plain = `import { saveLineupAction } from "./server/actions/lineup";\nvoid saveLineupAction("x");\n`;
    for (const action of ["lineup", "large"]) {
      write(`src/asset-${action}.ts`, `${plain}console.log(new URL("./server/actions/${action}.ts", import.meta.url).href);\n`);
      await expect(bundle(`src/asset-${action}.ts`, undefined, undefined, { sourcemap: false }), action).rejects.toThrow(new RegExp(`assets/${action}-.*\\.ts is \\[".*${fileNamed(`src/server/actions/${action}.ts`)}"\\], in src/server/actions, as a file`));
    }
    write("src/asset-worker.ts", `self.postMessage(new URL("./server/actions/lineup.ts", import.meta.url).href);\n`);
    write("src/starts-asset-worker.ts", `${plain}new Worker(new URL("./asset-worker.ts", import.meta.url), { type: "module" });\n`);
    await expect(bundle("src/starts-asset-worker.ts")).rejects.toThrow(new RegExp(String.raw`a worker bundle holds \[".*${fileNamed("src/server/actions/lineup.ts")}"\], in src/server/actions, as a file`));
  });

  it("still inlines a small asset that is not a script, as Vite does", async () => {
    write("src/note.txt", "a small note\n");
    write("src/asset-note.ts", `import { saveLineupAction } from "./server/actions/lineup";\nvoid saveLineupAction("x");\nconsole.log(new URL("./note.txt", import.meta.url).href);\n`);
    const outputs = await bundle("src/asset-note.ts");
    expect(outputs.flatMap((o) => (o.type === "chunk" ? [o.code] : [])).join("\n")).toContain(`data:text/plain;base64,${Buffer.from("a small note\n").toString("base64")}`);
  });

  it("keeps the inline limit a config sets, for every file but a script, which stays a file", async () => {
    write("src/note.txt", "a small note\n");
    const plain = `import { saveLineupAction } from "./server/actions/lineup";\nvoid saveLineupAction("x");\n`;
    write("src/asset-note-kept.ts", `${plain}console.log(new URL("./note.txt", import.meta.url).href);\n`);
    const kept = await bundle("src/asset-note-kept.ts", undefined, undefined, { assetsInlineLimit: 0 });
    expect(kept.some((o) => o.type === "asset" && o.originalFileNames.includes("src/note.txt"))).toBe(true);
    write("src/asset-lineup-inlined.ts", `${plain}console.log(new URL("./server/actions/lineup.ts", import.meta.url).href);\n`);
    await expect(bundle("src/asset-lineup-inlined.ts", undefined, undefined, { sourcemap: false, assetsInlineLimit: () => true })).rejects.toThrow(/assets\/lineup-.*\.ts is .*, in src\/server\/actions, as a file/);
  });

  it("replaces an action imported with a fragment (#…) after its file, the file Vite loads for it", async () => {
    write("src/uses-fragment.ts", `import { saveLineupAction } from "./server/actions/lineup.ts#frag";\nvoid saveLineupAction("x").then((r) => console.log(r));\n`);
    const outputs = await bundle("src/uses-fragment.ts");
    const code = outputs.flatMap((o) => (o.type === "chunk" ? [o.code] : [])).join("\n");
    expect(code).toMatch(/["'`]saveLineupAction["'`]/);
    expect(code).not.toContain(ACTION_BODY);
  });

  it("finds a worker's modules in src/server/actions by real path: given through a link, or reached through one the build keeps", async () => {
    write("src/server/actions/linked-helper.ts", `export const helper = () => "a linked helper";\n`);
    write("src/linked-helper-worker.ts", `import { helper } from "./linked-actions/linked-helper";\nself.onmessage = () => self.postMessage(helper());\n`);
    write("src/starts-linked-helper-worker.ts", `new Worker(new URL("./linked-helper-worker.ts", import.meta.url), { type: "module" });\n`);
    write("src/plain-helper-worker.ts", `import { helper } from "./server/actions/linked-helper";\nself.onmessage = () => self.postMessage(helper());\n`);
    write("src/starts-plain-helper-worker.ts", `new Worker(new URL("./plain-helper-worker.ts", import.meta.url), { type: "module" });\n`);
    symlinkSync(join(root, "src/server/actions"), join(root, "src/linked-actions"), process.platform === "win32" ? "junction" : "dir");
    await expect(bundle("src/starts-linked-helper-worker.ts", undefined, undefined, { preserveSymlinks: true })).rejects.toThrow(/a worker bundle reaches \[".*src\/linked-actions\/linked-helper\.ts"\], in src\/server\/actions/);
    symlinkSync(root, `${root}-link`, process.platform === "win32" ? "junction" : "dir");
    try {
      await expect(bundle("src/starts-plain-helper-worker.ts", join(`${root}-link`, "src/server/actions"), join(`${root}-link`, "src/client.ts"))).rejects.toThrow(/a worker bundle reaches \[".*src\/server\/actions\/linked-helper\.ts"\], in src\/server\/actions/);
    } finally {
      rmSync(`${root}-link`, { force: true });
    }
  });
});
