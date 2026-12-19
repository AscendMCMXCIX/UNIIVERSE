import { statSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";
import { absoluteId, isInside, pathKey, realKey, sourceFile, WINDOWS } from "./paths.ts";

/*
  Server actions in the desktop build (docs/2.0/decisions/0012-desktop-action-call.md).

  On the web a "use server" module never reaches the browser: Next.js gives the browser a reference
  to each export, and calling it runs the action on the server. The desktop draws the same line from
  the same directive: each "use server" module of the web app is replaced, whole, by a stub whose
  exports call the server's action of the same name (src/platform/server-actions.ts, callServerAction).
  So no action's code is in the desktop's bundle, nor in its source maps, and a component that
  imports an action calls the server's, with the member's session, under the action's own guard.

    - The directive is read as Next reads it: anywhere in the module's directive prologue (after
      "use strict", say), by the string's value, whatever its quotes or escapes.
    - An export in DESKTOP_ACTIONS (src/lib/desktop-actions.ts) becomes a call to the server.
    - An export in NOT_ON_DESKTOP becomes a function that refuses (the list gives each reason).
    - An export in NATIVE_ON_DESKTOP becomes a call to the desktop's own function of that name, on
      the device (src/platform/server-actions.ts, onDevice): the sign-in, which goes through the
      shell's own command (PLAN-phase8 8t).
    - Any other export fails the build, and so does an export in two lists: the lists decide, export
      by export, and src/lib/desktop-actions.test.ts holds them to the modules.
    - A function that starts with "use server" inside any other module (an inline action) fails
      the build: the desktop would run its body itself, against its own copy.
    - At the end of the build: every stub imports the client call alone, no source map names a
      replaced module, no module of src/server/actions is in the module graph unreplaced, and no
      file of it is a file of the bundle (a new URL to it, say). The graph, not only the chunks: a
      module whose exports were inlined is in no chunk's list. Its modules, not only its files: a
      second id of a stubbed file (its source as text, with ?raw) is not the stub.
    - No script is inlined as a data URL (assetsInlineLimit), so a file of src/server/actions that
      the code references stays a file of the bundle. A URL that asks for inlining with ?inline is
      not seen here: Vite reads that file outside the plugins' hooks. The release scan refuses the
      data URL it makes, whose type is not an image's or a font's (release-scan.mjs, check c).
    - Worker bundles get noServerActions(), which fails the build if a worker reaches an action, or
      any module of src/server/actions, or holds one of its files.

  Files are compared by their real paths (realKey, build/paths.ts), so how the build writes a file's
  path in an id (its separator, its case, a link, a mapped drive, a fragment) does not decide a
  check. A query makes another module of the file, which must be the stub too. The checks also
  prove they can fire. src/server/actions must exist when a build starts, the bundle's replaced
  modules must lie in it, and its source maps must name its modules. Otherwise the build fails
  rather than passing a check that could not fire.
*/

/** The few ESTree fields read here. */
interface EsNode {
  type: string;
  start?: number;
  name?: string;
  value?: unknown;
  id?: EsNode | null;
  exported?: EsNode | null;
  declaration?: EsNode | null;
  declarations?: EsNode[];
  specifiers?: EsNode[];
  expression?: EsNode;
  body?: EsNode | EsNode[];
}

interface Program {
  body: EsNode[];
}

/** The modules the step reads: every script Vite compiles, whatever its extension, with a fragment (#…) after it or not. */
const SCRIPT = /\.(?:[jt]sx?|[cm][jt]s)(?:#[^/\\]*)?$/;

/**
 * Whether a list of statements opens with a directive prologue that holds "use server", read by
 * value. A parenthesised string, which ends the prologue for Next, counts here: the step then stubs
 * the module or fails the build, and never ships the code.
 */
function prologueHasUseServer(statements: EsNode[]): boolean {
  for (const statement of statements) {
    if (statement.type !== "ExpressionStatement" || statement.expression?.type !== "Literal" || typeof statement.expression.value !== "string") return false;
    if (statement.expression.value === "use server") return true;
  }
  return false;
}

/** Whether a module is a "use server" module, from its ESTree program. */
export function isUseServerProgram(program: Program): boolean {
  return prologueHasUseServer(program.body);
}

const FUNCTION = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);

/** The first function inside a program whose body opens with "use server" (an inline server action), or null. */
export function inlineUseServer(program: Program): EsNode | null {
  const pending: unknown[] = [...program.body];
  while (pending.length) {
    const node = pending.pop();
    if (Array.isArray(node)) {
      pending.push(...node);
      continue;
    }
    if (typeof node !== "object" || node === null) continue;
    const n = node as EsNode;
    if (FUNCTION.has(n.type) && n.body && !Array.isArray(n.body) && n.body.type === "BlockStatement" && Array.isArray(n.body.body) && prologueHasUseServer(n.body.body)) return n;
    for (const value of Object.values(n)) if (typeof value === "object" && value !== null) pending.push(value);
  }
  return null;
}

/**
 * Whether a module needs parsing at all. A string's value is "use server" only if the module holds
 * those words as they are, or writes a character of them with an escape ("use\x20server",
 * "u\se server"), which takes a backslash. A module with neither holds no such directive.
 */
export function mayHoldUseServer(code: string): boolean {
  return code.includes("use server") || code.includes("\\");
}

function nameOf(node: EsNode | null | undefined): string | null {
  if (!node) return null;
  if (node.type === "Identifier" && node.name) return node.name;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  return null;
}

/** The names a module exports, from its ESTree program; throws for exports it cannot name one by one. */
export function exportedNames(program: Program, file: string): string[] {
  const names: string[] = [];
  for (const node of program.body) {
    if (node.type === "ExportAllDeclaration") throw new Error(`${file}: \`export *\` in a "use server" module: export each action by name`);
    if (node.type === "ExportDefaultDeclaration") {
      names.push("default");
      continue;
    }
    if (node.type !== "ExportNamedDeclaration") continue;
    const decl = node.declaration;
    if (decl?.type === "FunctionDeclaration" || decl?.type === "ClassDeclaration") {
      const name = nameOf(decl.id);
      if (name) names.push(name);
    } else if (decl?.type === "VariableDeclaration") {
      for (const d of decl.declarations ?? []) {
        const name = nameOf(d.id);
        if (!name) throw new Error(`${file}: a destructured export in a "use server" module: export each action by name`);
        names.push(name);
      }
    }
    for (const specifier of node.specifiers ?? []) {
      const name = nameOf(specifier.exported);
      if (name) names.push(name);
    }
  }
  return names;
}

export interface ActionLists {
  /** Callable on the server (DESKTOP_ACTIONS). */
  callable: Readonly<Record<string, unknown>>;
  /** Not on the desktop, with the reason (NOT_ON_DESKTOP). */
  notOnDesktop: Readonly<Record<string, string>>;
  /** Done on the device by the desktop's own function, with the reason (NATIVE_ON_DESKTOP). */
  onDevice: Readonly<Record<string, string>>;
}

/** The lists' names in src/lib/desktop-actions.ts, for the build's refusals. */
const LIST_NAMES: Record<keyof ActionLists, string> = { callable: "DESKTOP_ACTIONS", notOnDesktop: "NOT_ON_DESKTOP", onDevice: "NATIVE_ON_DESKTOP" };

/** "a", "a and b", "a, b and c". */
const listed = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
/** Words a function cannot be named, "default" among them (ECMAScript's reserved words, strict mode's included). */
const RESERVED = new Set(
  "await break case catch class const continue debugger default delete do else enum export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield".split(" "),
);

/** The code that replaces a "use server" module with the given exports. */
export function stubModule(names: string[], file: string, lists: ActionLists, client: string): string {
  const lines = [`import { callServerAction as __call, notOnDesktop as __notOnDesktop, onDevice as __onDevice } from ${JSON.stringify(client)};`];
  for (const name of new Set(names)) {
    if (!IDENTIFIER.test(name) || RESERVED.has(name)) throw new Error(`${file}: export ${JSON.stringify(name)} in a "use server" module is not an action name`);
    const inLists = (Object.keys(LIST_NAMES) as (keyof ActionLists)[]).filter((list) => Object.hasOwn(lists[list], name));
    if (inLists.length !== 1) {
      const where = inLists.length ? `in ${listed(inLists.map((list) => LIST_NAMES[list]))}` : `in none of ${listed(Object.values(LIST_NAMES))}`;
      throw new Error(`${file}: ${name} is ${where} (src/lib/desktop-actions.ts): each export must be in exactly one`);
    }
    switch (inLists[0]) {
      case "callable":
        lines.push(`export async function ${name}(...args) { return __call(${JSON.stringify(name)}, args); }`);
        break;
      case "notOnDesktop":
        lines.push(`export async function ${name}() { return __notOnDesktop(${JSON.stringify(name)}); }`);
        break;
      case "onDevice":
        lines.push(`export async function ${name}(...args) { return __onDevice(${JSON.stringify(name)}, args); }`);
        break;
    }
  }
  return `${lines.join("\n")}\n`;
}

const bare = (id: string) => id.split("?")[0]!;
/** A module the build made up, which is no file. */
const virtual = (id: string) => id.startsWith("\0");
const isDirectory = (dir: string) => {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
};
const inNodeModules = (file: string, windows: boolean) => pathKey(file, windows).includes("/node_modules/");
const inlineMessage = (file: string) => `${file}: a function that starts with "use server" (an inline server action): the desktop would run it itself, against its own copy. Move it into a module of src/server/actions`;

/**
 * The step. `client` is the module whose callServerAction the stubs call. `actionsDir` is the web
 * app's src/server/actions, which no module may leave unreplaced. `windows` defaults to the host's;
 * the tests pass it.
 */
export function serverActions(options: { lists: ActionLists; client: string; actionsDir?: string; windows?: boolean }): Plugin {
  const windows = options.windows ?? WINDOWS;
  /** The modules replaced: by id, for the module graph, and by real path, for source maps and chunks. */
  const stubbed = new Set<string>();
  const stubbedFiles = new Set<string>();
  /** Real paths looked up in this build, by id. */
  const keys = new Map<string, string>();
  const fileKey = (id: string) => {
    const file = bare(id);
    let found = keys.get(file);
    if (found === undefined) keys.set(file, (found = realKey(file, windows)));
    return found;
  };
  const client = realKey(options.client, windows);
  const actionsDir = options.actionsDir ?? null;
  let building = false;
  /** The build's root, from which Vite names the files of the bundle it copies (originalFileNames). */
  let root = process.cwd();
  return {
    name: "uniiverse:server-actions",
    // After TypeScript is compiled away, so the module parses as JavaScript; before its imports are
    // followed, so the code it replaces is never loaded.
    enforce: "post",
    configResolved(config) {
      building = config.command === "build";
      root = config.root;
    },
    config(config) {
      // Vite inlines a file smaller than assetsInlineLimit as a data URL in the code, which no check
      // here reads (the release scan refuses, in the release build, a data URL that is not an image
      // or a font). A script stays a file of the bundle, which generateBundle reads.
      const limit = config.build?.assetsInlineLimit;
      return { build: { assetsInlineLimit: (file, content) => (SCRIPT.test(file) ? false : typeof limit === "function" ? limit(file, content) : limit === undefined ? undefined : content.length < limit) } };
    },
    buildStart() {
      stubbed.clear();
      stubbedFiles.clear();
      keys.clear();
      if (building && actionsDir && !isDirectory(actionsDir)) {
        this.error(`${actionsDir}, the web's src/server/actions, is not a directory: the check for its modules shipping unreplaced could not fire`);
      }
    },
    transform(code, id) {
      const file = bare(id);
      if (!SCRIPT.test(file) || inNodeModules(file, windows) || !mayHoldUseServer(code)) return null;
      const program = this.parse(code) as unknown as Program;
      if (isUseServerProgram(program)) {
        stubbed.add(id);
        stubbedFiles.add(fileKey(file));
        // An empty map. With `map: null` Rolldown keeps the map of the steps before (TypeScript's,
        // which carries the module's source), and the action's source would ship in the bundle's
        // source maps; the check at the end of the build fails if it does.
        return { code: stubModule(exportedNames(program, file), file, options.lists, options.client), map: { mappings: "" } };
      }
      if (inlineUseServer(program)) this.error(inlineMessage(file));
      return null;
    },
    generateBundle(outputOptions, bundle) {
      for (const id of stubbed) {
        const info = this.getModuleInfo(id);
        if (!info) continue; // transformed, then left out of the bundle
        const imports = [...info.importedIds, ...info.dynamicallyImportedIds].map(bare);
        if (imports.length !== 1 || fileKey(imports[0]!) !== client) {
          this.error(`${id}: the stub of a "use server" module imports ${JSON.stringify(imports)}, not the client call alone: action code would ship in the desktop app`);
        }
      }
      const actions = actionsDir === null ? null : realKey(actionsDir, windows);
      if (actions !== null) {
        const unreplaced = [...this.getModuleIds()].filter((id) => !virtual(id) && isInside(fileKey(id), actions, windows) && !stubbed.has(id));
        if (unreplaced.length) this.error(`the build holds ${JSON.stringify(unreplaced)} unreplaced: action code would ship in the desktop app`);
        for (const output of Object.values(bundle)) {
          const files = output.type === "asset" ? (output.originalFileNames ?? []).map((name) => resolve(root, name)).filter((file) => isInside(fileKey(file), actions, windows)) : [];
          if (files.length) this.error(`${output.fileName} is ${JSON.stringify(files)}, in src/server/actions, as a file of the bundle: action code would ship in the desktop app`);
        }
      }
      const outDir = absoluteId(outputOptions.dir ?? ".", windows);
      /** The files a map's sources name, as module ids. */
      const files = (sources: readonly (string | null)[], fileName: string) => sources.flatMap((s) => (typeof s === "string" ? [sourceFile(s, fileName, outDir, windows)] : []));
      const named = (list: string[]) => list.filter((f) => stubbedFiles.has(fileKey(f)));
      /** The bundle's modules by real path, its replaced modules among them, and the files its chunks' maps name. */
      const modules = new Set<string>();
      const replaced: string[] = [];
      const mapped: string[] = [];
      for (const output of Object.values(bundle)) {
        if (output.type === "chunk") {
          for (const m of Object.keys(output.modules).map(bare)) {
            modules.add(fileKey(m));
            if (stubbedFiles.has(fileKey(m))) replaced.push(m);
          }
          const sources = output.map ? files(output.map.sources, output.fileName) : [];
          mapped.push(...sources);
          if (named(sources).length) this.error(`${output.fileName}'s source map names ${JSON.stringify(named(sources))}: the action's source would ship in the desktop app`);
        } else if (output.fileName.endsWith(".map")) {
          const map = JSON.parse(typeof output.source === "string" ? output.source : new TextDecoder().decode(output.source)) as { sources?: (string | null)[] };
          const sources = named(files(map.sources ?? [], output.fileName));
          if (sources.length) this.error(`${output.fileName} names ${JSON.stringify(sources)}: the action's source would ship in the desktop app`);
        }
      }
      // The checks above can fire only if they see what they look for.
      if (actions !== null && replaced.length && !replaced.some((m) => isInside(fileKey(m), actions, windows))) {
        this.error(`none of the bundle's replaced modules (${JSON.stringify(replaced)}) lies inside ${actionsDir}: it is not the directory they come from, so the check for unreplaced modules there could not fire`);
      }
      if (mapped.length && !mapped.some((f) => modules.has(fileKey(f)))) {
        this.error(`no source map of the bundle names one of its modules (output directory ${outDir}): the maps' paths are read wrongly, so the check for a replaced module's source could not fire`);
      }
    },
  };
}

/**
 * For worker bundles, which Vite builds with its worker plugins alone: a worker never reaches a
 * server action, nor any other module of src/server/actions (`actionsDir`), nor holds one of its
 * files, found by real path.
 */
export function noServerActions(options: { actionsDir?: string; windows?: boolean } = {}): Plugin {
  const windows = options.windows ?? WINDOWS;
  let building = false;
  /** The build's root, from which Vite names the files of the bundle it copies (originalFileNames). */
  let root = process.cwd();
  return {
    name: "uniiverse:no-server-actions",
    enforce: "post",
    configResolved(config) {
      building = config.command === "build";
      root = config.root;
    },
    transform(code, id) {
      const file = bare(id);
      if (!SCRIPT.test(file) || inNodeModules(file, windows) || !mayHoldUseServer(code)) return null;
      const program = this.parse(code) as unknown as Program;
      if (isUseServerProgram(program)) this.error(`${file}: a worker bundle reaches a "use server" module: actions run on the server, from the page`);
      if (inlineUseServer(program)) this.error(inlineMessage(file));
      return null;
    },
    buildEnd(error) {
      if (!building || error || options.actionsDir === undefined) return;
      const actions = realKey(options.actionsDir, windows);
      const reached = [...this.getModuleIds()].filter((id) => !virtual(id) && isInside(realKey(bare(id), windows), actions, windows));
      if (reached.length) this.error(`a worker bundle reaches ${JSON.stringify(reached.map(bare))}, in src/server/actions: actions and their modules run on the server, from the page`);
    },
    generateBundle(_, bundle) {
      if (options.actionsDir === undefined) return;
      const actions = realKey(options.actionsDir, windows);
      for (const output of Object.values(bundle)) {
        const files = output.type === "asset" ? (output.originalFileNames ?? []).map((name) => resolve(root, name)).filter((file) => isInside(realKey(file, windows), actions, windows)) : [];
        if (files.length) this.error(`a worker bundle holds ${JSON.stringify(files)}, in src/server/actions, as a file: action code would ship in the desktop app`);
      }
    },
  };
}
