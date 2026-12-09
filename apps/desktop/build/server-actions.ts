import type { Plugin } from "vite";

/*
  Server actions in the desktop build (docs/2.0/decisions/0012-desktop-action-call.md).

  On the web a "use server" module never reaches the browser: Next.js gives the browser a reference
  to each export, and calling it runs the action on the server. The desktop draws the same line from
  the same directive: each "use server" module of the web app is replaced, whole, by a stub whose
  exports call the server's action of the same name (src/platform/server-actions.ts, callServerAction).
  So no action's code is in the desktop's bundle, and a component that imports an action calls the
  server's, with the member's session, under the action's own guard.

    - An export in DESKTOP_ACTIONS (src/lib/desktop-actions.ts) becomes a call to the server.
    - An export in NOT_ON_DESKTOP becomes a function that refuses (the list gives each reason:
      sign-in, for one, goes through the shell's own command).
    - Any other export fails the build: the lists decide, export by export, and
      src/lib/desktop-actions.test.ts holds them to the modules.
    - At the end of the build every stub is checked again: it imports the client call alone, so
      nothing of the action it replaced is bundled (generateBundle below).
*/

/** The "use server" directive, as the module's first statement (comments before it allowed). */
const USE_SERVER = /^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*["']use server["']/;

export function isUseServerModule(code: string): boolean {
  return USE_SERVER.test(code);
}

/** The few ESTree fields exportedNames reads. */
interface EsNode {
  type: string;
  name?: string;
  value?: unknown;
  id?: EsNode | null;
  exported?: EsNode | null;
  declaration?: EsNode | null;
  declarations?: EsNode[];
  specifiers?: EsNode[];
}

function nameOf(node: EsNode | null | undefined): string | null {
  if (!node) return null;
  if (node.type === "Identifier" && node.name) return node.name;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  return null;
}

/** The names a module exports, from its ESTree program; throws for exports it cannot name one by one. */
export function exportedNames(program: { body: EsNode[] }, file: string): string[] {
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

/** The code that replaces a "use server" module with the given exports. */
export function stubModule(names: string[], file: string, lists: ActionLists, client: string): string {
  const lines = [`import { callServerAction as __call, notOnDesktop as __notOnDesktop } from ${JSON.stringify(client)};`];
  for (const name of new Set(names)) {
    if (!IDENTIFIER.test(name)) throw new Error(`${file}: export ${JSON.stringify(name)} in a "use server" module is not an action name`);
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

export function serverActions(options: { lists: ActionLists; client: string }): Plugin {
  const stubbed = new Set<string>();
  return {
    name: "uniiverse:server-actions",
    // After TypeScript is compiled away, so the module parses as JavaScript; before its imports are
    // followed, so the code it replaces is never loaded.
    enforce: "post",
    buildStart() {
      stubbed.clear();
    },
    transform(code, id) {
      const file = id.split("?")[0]!;
      if (!/\.(t|j)sx?$/.test(file) || file.includes("/node_modules/") || !isUseServerModule(code)) return null;
      const names = exportedNames(this.parse(code) as unknown as { body: EsNode[] }, file);
      stubbed.add(id);
      return { code: stubModule(names, file, options.lists, options.client), map: null };
    },
    generateBundle() {
      for (const id of stubbed) {
        const info = this.getModuleInfo(id);
        if (!info) continue; // transformed, then left out of the bundle
        const imports = [...info.importedIds, ...info.dynamicallyImportedIds].map((i) => i.split("?")[0]);
        if (imports.length !== 1 || imports[0] !== options.client) {
          this.error(`${id}: the stub of a "use server" module imports ${JSON.stringify(imports)}, not the client call alone: action code would ship in the desktop app`);
        }
      }
    },
  };
}
