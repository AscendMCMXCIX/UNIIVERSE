import type { Plugin } from "vite";
import { absoluteId, isInside, pathKey, sourceFile, WINDOWS } from "./paths";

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
    - An export in NOT_ON_DESKTOP becomes a function that refuses (the list gives each reason:
      sign-in, for one, goes through the shell's own command).
    - Any other export fails the build: the lists decide, export by export, and
      src/lib/desktop-actions.test.ts holds them to the modules.
    - A function that starts with "use server" inside any other module (an inline action) fails
      the build: the desktop would run its body itself, against its own copy.
    - At the end of the build: every stub imports the client call alone, no source map names a
      replaced module, and no module of src/server/actions is in the bundle unreplaced.
    - Worker bundles get noServerActions(), which fails the build if a worker reaches an action.

  Paths are compared through build/paths.ts, as the build writes module ids on every host. On
  Windows, node:path's backslashes would make the first check at the end of the build fail falsely,
  and the other two match nothing and pass silently. The last two checks also prove they can see what
  they look for. The bundle's replaced modules must lie in src/server/actions, and its source maps
  must name its modules. Otherwise the build fails rather than passing a check that could not fire.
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

/** The modules the step reads: every script Vite compiles, whatever its extension. */
const SCRIPT = /\.(?:[jt]sx?|[cm][jt]s)$/;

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
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
/** Words a function cannot be named, "default" among them (ECMAScript's reserved words, strict mode's included). */
const RESERVED = new Set(
  "await break case catch class const continue debugger default delete do else enum export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield".split(" "),
);

/** The code that replaces a "use server" module with the given exports. */
export function stubModule(names: string[], file: string, lists: ActionLists, client: string): string {
  const lines = [`import { callServerAction as __call, notOnDesktop as __notOnDesktop } from ${JSON.stringify(client)};`];
  for (const name of new Set(names)) {
    if (!IDENTIFIER.test(name) || RESERVED.has(name)) throw new Error(`${file}: export ${JSON.stringify(name)} in a "use server" module is not an action name`);
    if (Object.hasOwn(lists.callable, name)) {
      lines.push(`export async function ${name}(...args) { return __call(${JSON.stringify(name)}, args); }`);
    } else if (Object.hasOwn(lists.notOnDesktop, name)) {
      lines.push(`export async function ${name}() { return __notOnDesktop(${JSON.stringify(name)}); }`);
    } else {
      throw new Error(`${file}: ${name} is in neither DESKTOP_ACTIONS nor NOT_ON_DESKTOP (src/lib/desktop-actions.ts)`);
    }
  }
  return `${lines.join("\n")}\n`;
}

const bare = (id: string) => id.split("?")[0]!;
const inNodeModules = (file: string, windows: boolean) => pathKey(file, windows).includes("/node_modules/");
const inlineMessage = (file: string) => `${file}: a function that starts with "use server" (an inline server action): the desktop would run it itself, against its own copy. Move it into a module of src/server/actions`;

/**
 * The step. `client` is the module whose callServerAction the stubs call. `actionsDir` is the web
 * app's src/server/actions, which no module may leave unreplaced. `windows` defaults to the host's;
 * the tests pass it.
 */
export function serverActions(options: { lists: ActionLists; client: string; actionsDir?: string; windows?: boolean }): Plugin {
  const windows = options.windows ?? WINDOWS;
  /** The modules replaced: by id, for the module graph, and by pathKey, for source maps and chunks. */
  const stubbed = new Set<string>();
  const stubbedFiles = new Set<string>();
  const client = pathKey(options.client, windows);
  const actionsDir = options.actionsDir ?? null;
  return {
    name: "uniiverse:server-actions",
    // After TypeScript is compiled away, so the module parses as JavaScript; before its imports are
    // followed, so the code it replaces is never loaded.
    enforce: "post",
    buildStart() {
      stubbed.clear();
      stubbedFiles.clear();
    },
    transform(code, id) {
      const file = bare(id);
      if (!SCRIPT.test(file) || inNodeModules(file, windows) || !mayHoldUseServer(code)) return null;
      const program = this.parse(code) as unknown as Program;
      if (isUseServerProgram(program)) {
        stubbed.add(id);
        stubbedFiles.add(pathKey(file, windows));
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
        if (imports.length !== 1 || pathKey(imports[0]!, windows) !== client) {
          this.error(`${id}: the stub of a "use server" module imports ${JSON.stringify(imports)}, not the client call alone: action code would ship in the desktop app`);
        }
      }
      const outDir = absoluteId(outputOptions.dir ?? ".", windows);
      /** The files a map's sources name, as module ids. */
      const files = (sources: readonly (string | null)[], fileName: string) => sources.flatMap((s) => (typeof s === "string" ? [sourceFile(s, fileName, outDir, windows)] : []));
      const named = (list: string[]) => list.filter((f) => stubbedFiles.has(pathKey(f, windows)));
      /** The bundle's modules, its replaced modules among them, and the files its chunks' maps name. */
      const modules = new Set<string>();
      const replaced: string[] = [];
      const mapped: string[] = [];
      for (const output of Object.values(bundle)) {
        if (output.type === "chunk") {
          const ids = Object.keys(output.modules).map(bare);
          for (const m of ids) {
            modules.add(pathKey(m, windows));
            if (stubbedFiles.has(pathKey(m, windows))) replaced.push(m);
          }
          if (actionsDir) {
            const unreplaced = ids.filter((m) => isInside(m, actionsDir, windows) && !stubbedFiles.has(pathKey(m, windows)));
            if (unreplaced.length) this.error(`${output.fileName} holds ${JSON.stringify(unreplaced)} unreplaced: action code would ship in the desktop app`);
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
      if (actionsDir && replaced.length && !replaced.some((m) => isInside(m, actionsDir, windows))) {
        this.error(`none of the bundle's replaced modules (${JSON.stringify(replaced)}) lies inside ${actionsDir}: its path does not match the build's module ids, so the check for unreplaced modules there could not fire`);
      }
      if (mapped.length && !mapped.some((f) => modules.has(pathKey(f, windows)))) {
        this.error(`no source map of the bundle names one of its modules (output directory ${outDir}): the maps' paths are read wrongly, so the check for a replaced module's source could not fire`);
      }
    },
  };
}

/** For worker bundles, which Vite builds with its worker plugins only: a worker never reaches a server action. */
export function noServerActions(): Plugin {
  return {
    name: "uniiverse:no-server-actions",
    enforce: "post",
    transform(code, id) {
      const file = bare(id);
      if (!SCRIPT.test(file) || inNodeModules(file, WINDOWS) || !mayHoldUseServer(code)) return null;
      const program = this.parse(code) as unknown as Program;
      if (isUseServerProgram(program)) this.error(`${file}: a worker bundle reaches a "use server" module: actions run on the server, from the page`);
      if (inlineUseServer(program)) this.error(inlineMessage(file));
      return null;
    },
  };
}
