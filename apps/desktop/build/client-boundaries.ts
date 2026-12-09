import type { Plugin } from "vite";
import { isInside, pathKey, WINDOWS } from "./paths";

/*
  Server components are the web app's components outside "use client" modules. The desktop renders
  them itself before React sees the tree (src/router/resolve.ts), so it needs to know which component
  functions belong to client modules. Every function a "use client" module exports is registered as
  a client component here (src/platform/client-marker.ts). This is the boundary Next.js draws, read
  from the same directive.

  Paths are compared by pathKey (build/paths.ts), so the step holds on Windows. A build in which it
  registered no module fails: either the roots it reads do not match the build's module ids, or
  every client component would render as a server component.
*/

/** The few ESTree fields the step reads. */
interface EsNode {
  type: string;
  start: number;
  end: number;
  source?: unknown;
  name?: string;
  id?: EsNode | null;
  local?: EsNode;
  declaration?: EsNode | null;
  declarations?: EsNode[];
  specifiers?: EsNode[];
}

const DIRECTIVE = /^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*["']use client["']/;

/**
 * Registers the exports of every "use client" module inside `roots` with `marker`'s markClient.
 * `windows` defaults to the host's; the tests pass it.
 */
export function clientBoundaries(options: { roots: readonly string[]; marker: string; windows?: boolean }): Plugin {
  const windows = options.windows ?? WINDOWS;
  let building = false;
  let registered = 0;
  return {
    name: "uniiverse:client-boundaries",
    enforce: "post",
    configResolved(config) {
      building = config.command === "build";
    },
    buildStart() {
      registered = 0;
    },
    transform(code, id) {
      const file = id.split("?")[0]!;
      if (!/\.(t|j)sx?$/.test(file) || pathKey(file, windows).includes("/node_modules/")) return null;
      if (!options.roots.some((root) => isInside(file, root, windows))) return null;
      if (!DIRECTIVE.test(code)) return null;
      const ast = this.parse(code) as unknown as { body: EsNode[] };
      const names: string[] = [];
      let out = code;
      for (const node of ast.body) {
        if (node.type === "ExportNamedDeclaration" && !node.source) {
          const decl = node.declaration;
          if ((decl?.type === "FunctionDeclaration" || decl?.type === "ClassDeclaration") && decl.id?.name) names.push(decl.id.name);
          else if (decl?.type === "VariableDeclaration") for (const d of decl.declarations ?? []) if (d.id?.type === "Identifier" && d.id.name) names.push(d.id.name);
          for (const s of node.specifiers ?? []) if (s.local?.type === "Identifier" && s.local.name) names.push(s.local.name);
        } else if (node.type === "ExportDefaultDeclaration" && node.declaration) {
          const decl = node.declaration;
          if ((decl.type === "FunctionDeclaration" || decl.type === "ClassDeclaration") && decl.id?.name) names.push(decl.id.name);
          else if (decl.type === "Identifier" && decl.name) names.push(decl.name);
          else {
            // `export default <expression>`: give it a name so it can be registered.
            out = `${out.slice(0, node.start)}const __clientDefault = ${out.slice(decl.start, decl.end)};\nexport default __clientDefault;${out.slice(node.end)}`;
            names.push("__clientDefault");
          }
        }
      }
      if (names.length === 0) return null;
      registered += 1;
      return { code: `${out}\nimport { markClient as __markClient } from ${JSON.stringify(options.marker)};\n__markClient(${[...new Set(names)].join(", ")});\n`, map: null };
    },
    buildEnd(error) {
      if (!building || error || registered > 0) return;
      this.error(
        `no "use client" module inside ${JSON.stringify(options.roots)} was registered: their paths do not match the build's module ids, and every client component would render as a server component`,
      );
    },
  };
}
