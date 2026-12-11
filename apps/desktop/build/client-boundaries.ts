import type { Plugin } from "vite";
import { isInside, pathKey, realKey, WINDOWS } from "./paths.ts";

/*
  Server components are the web app's components outside "use client" modules. The desktop renders
  them itself before React sees the tree (src/router/resolve.ts), so it needs to know which component
  functions belong to client modules. Every function a "use client" module exports is registered as
  a client component here (src/platform/client-marker.ts). This is the boundary Next.js draws, read
  from the same directive.

  A module is placed inside the roots by its real path (realKey, build/paths.ts): through a link or
  not, with a query (?…) or a fragment (#…) after it or not. A build in which the step registered no
  module fails: either it reads the roots wrongly, or every client component would render as a
  server component.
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
  const roots = options.roots.map((root) => realKey(root, windows));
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
      if (!/\.(t|j)sx?(?:#[^/\\]*)?$/.test(file) || pathKey(file, windows).includes("/node_modules/") || !DIRECTIVE.test(code)) return null;
      const real = realKey(file, windows);
      if (!roots.some((root) => isInside(real, root, windows))) return null;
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
        `no "use client" module inside ${JSON.stringify(options.roots)} was registered: the step reads them wrongly, and every client component would render as a server component`,
      );
    },
  };
}
