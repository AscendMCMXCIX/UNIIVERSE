import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { CAPTURE_IMAGE_ERRORS_SCRIPT } from "../../src/components/ui/image-errors";
import { EARLY_TAPS_SCRIPT } from "../../src/components/early-taps";
import { INPUT_KIND_SCRIPT } from "../../src/components/ui/input-kind";
import { DESKTOP_ACTIONS, NOT_ON_DESKTOP } from "../../src/lib/desktop-actions";
import { noServerActions, serverActions } from "./build/server-actions";

/*
  The desktop client compiles the web app's own src/ (pages, layouts, components, loaders, domain
  code) unchanged. Only the platform seams are swapped, in one place each:
    - modules that bind the web app to its host (database connection, cookie session, background
      ticks, the platform flag, what the server's environment says) are replaced by desktop
      adapters in src/platform (platformSwap, by resolved file, so a relative import of the same
      file is swapped too);
    - Next.js runtime modules are replaced by small shims in src/shims (aliases);
    - Node built-ins that only server-side code paths reach are replaced by stubs that throw if
      called (aliases), so the bundle builds and any unexpected call fails loudly;
    - server actions ("use server" modules) are replaced by calls to the server, so no action's code
      is bundled and every action runs on the server (build/server-actions.ts, ADR 0012).
*/

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../..");
const webSrc = resolve(repo, "src");
const platform = resolve(here, "src/platform");
const shims = resolve(here, "src/shims");

/** Web-app modules the desktop replaces, by resolved path (without extension) → replacement. */
const SWAPS: Record<string, string> = {
  [resolve(webSrc, "server/bootstrap")]: resolve(platform, "bootstrap.ts"),
  [resolve(webSrc, "server/db/client")]: resolve(platform, "db-client.ts"),
  [resolve(webSrc, "server/db/create")]: resolve(platform, "db-create.ts"),
  [resolve(webSrc, "server/auth/session-state")]: resolve(platform, "session-state.ts"),
  [resolve(webSrc, "server/auth/desktop-request")]: resolve(platform, "desktop-request.ts"),
  [resolve(webSrc, "server/jobs/background")]: resolve(platform, "background.ts"),
  [resolve(webSrc, "lib/platform")]: resolve(platform, "platform.ts"),
  [resolve(webSrc, "server/riot/configured")]: resolve(platform, "riot-configured.ts"),
  [resolve(webSrc, "server/public/access")]: resolve(platform, "public-access.ts"),
};
const REPLACEMENTS = new Set(Object.values(SWAPS));

function platformSwap(): Plugin {
  return {
    name: "uniiverse:platform-swap",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (!importer || REPLACEMENTS.has(importer.split("?")[0]!)) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (!resolved) return null;
      const bare = resolved.id.split("?")[0]!.replace(/\.(tsx?|jsx?)$/, "");
      const swap = SWAPS[bare];
      return swap ? { id: swap } : null;
    },
  };
}

/*
  Server components are the web app's components outside "use client" modules. The desktop renders
  them itself before React sees the tree (src/router/resolve.ts), so it needs to know which component
  functions belong to client modules: every function a "use client" module exports is registered as
  a client component here. The same boundary Next.js draws, read from the same directive.
*/
/** The few ESTree fields clientBoundaries reads. */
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

function clientBoundaries(): Plugin {
  const marker = resolve(platform, "client-marker.ts");
  return {
    name: "uniiverse:client-boundaries",
    enforce: "post",
    transform(code, id) {
      const file = id.split("?")[0]!;
      if (!/\.(t|j)sx?$/.test(file) || file.includes("/node_modules/")) return null;
      if (!(file.startsWith(webSrc) || file.startsWith(shims))) return null;
      if (!/^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*["']use client["']/.test(code)) return null;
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
      return { code: `${out}\nimport { markClient as __markClient } from ${JSON.stringify(marker)};\n__markClient(${[...new Set(names)].join(", ")});\n`, map: null };
    },
  };
}

/*
  React's `cache()` only memoises inside React's server renderer; in the browser build it is a plain
  pass-through. The desktop renders server components itself, so the web app's `cache()` calls are
  pointed at a per-render cache with the same contract (src/platform/render-cache.ts).
*/
function renderCache(): Plugin {
  const target = resolve(platform, "render-cache.ts");
  return {
    name: "uniiverse:render-cache",
    enforce: "pre",
    transform(code, id) {
      const file = id.split("?")[0]!;
      if (!file.startsWith(webSrc) || !/\.(t|j)sx?$/.test(file)) return null;
      if (!/import \{ cache \} from "react";/.test(code)) return null;
      return { code: code.replace(/import \{ cache \} from "react";/, `import { cache } from ${JSON.stringify(target)};`), map: null };
    },
  };
}

/*
  The web root layout's first script (src/app/layout.tsx), from the same modules, so the page notes
  failed images, early taps and the kind of input from its first moment, before the app's code runs.
  Less the web's install capture: the desktop is the installed app, and never offers to install.
*/
function earlyScripts(): Plugin {
  const script = CAPTURE_IMAGE_ERRORS_SCRIPT + EARLY_TAPS_SCRIPT + INPUT_KIND_SCRIPT;
  return {
    name: "uniiverse:early-scripts",
    transformIndexHtml: () => [{ tag: "script", children: script, injectTo: "head-prepend" }],
  };
}

const stub = (name: string) => resolve(shims, `node/${name}.ts`);

export default defineConfig({
  root: here,
  base: "/",
  plugins: [
    platformSwap(),
    renderCache(),
    react(),
    tailwindcss(),
    clientBoundaries(),
    serverActions({ lists: { callable: DESKTOP_ACTIONS, notOnDesktop: NOT_ON_DESKTOP }, client: resolve(platform, "server-actions.ts"), actionsDir: resolve(webSrc, "server/actions") }),
    earlyScripts(),
  ],
  resolve: {
    alias: [
      { find: /^next\/link$/, replacement: resolve(shims, "next-link.tsx") },
      { find: /^next\/navigation$/, replacement: resolve(shims, "next-navigation.ts") },
      { find: /^next\/headers$/, replacement: resolve(shims, "next-headers.ts") },
      { find: /^next\/server$/, replacement: resolve(shims, "next-server.ts") },
      { find: /^next\/cache$/, replacement: resolve(shims, "next-cache.ts") },
      { find: /^next\/dynamic$/, replacement: resolve(shims, "next-dynamic.tsx") },
      { find: /^next\/web-vitals$/, replacement: resolve(shims, "next-web-vitals.ts") },
      { find: /^next\/constants$/, replacement: resolve(shims, "next-constants.ts") },
      { find: /^next\/dist\/client\/components\/unrecognized-action-error$/, replacement: resolve(shims, "next-unrecognized-action.ts") },
      { find: /^node:crypto$/, replacement: resolve(shims, "node-crypto.ts") },
      { find: /^node:(fs|path|os|net|tls|zlib|stream|child_process|module)$/, replacement: stub("unavailable") },
      { find: /^(postgres|sharp)$/, replacement: stub("unavailable") },
      { find: /^@\//, replacement: `${webSrc}/` },
    ],
    dedupe: ["react", "react-dom", "drizzle-orm", "zod", "lucide-react", "clsx", "@electric-sql/pglite"],
  },
  define: {
    // Server code reads its configuration from process.env; the desktop's is fixed at build time.
    "process.env.NODE_ENV": JSON.stringify("production"),
    "process.env.NEXT_PHASE": JSON.stringify(""),
    "process.env.VERCEL": "undefined",
    "process.env": JSON.stringify({ UNIIVERSE_DESKTOP: "1", UNIIVERSE_SEED_DEMO: "false", UNIIVERSE_BACKGROUND_REFRESH: "false", UNIIVERSE_FIELD_METRICS: "off" }),
  },
  server: { fs: { allow: [repo] } },
  optimizeDeps: { exclude: ["@electric-sql/pglite"] },
  // The database worker (src/platform/db.worker.ts) is bundled with these plugins alone: it never
  // reaches a server action, and noServerActions fails the build if it does.
  worker: { format: "es", plugins: () => [noServerActions()] },
  build: {
    target: "es2022",
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: true,
    chunkSizeWarningLimit: 4096,
  },
});
