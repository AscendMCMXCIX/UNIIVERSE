import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { CAPTURE_IMAGE_ERRORS_SCRIPT } from "../../src/components/ui/image-errors";
import { EARLY_TAPS_SCRIPT } from "../../src/components/early-taps";
import { INPUT_KIND_SCRIPT } from "../../src/components/ui/input-kind";
import { DESKTOP_ACTIONS, NOT_ON_DESKTOP } from "../../src/lib/desktop-actions";
import { clientBoundaries } from "./build/client-boundaries";
import { idPath, realDir } from "./build/paths";
import { noSwappedModules, platformSwap } from "./build/platform-swap";
import { renderCache } from "./build/render-cache";
import { noServerActions, serverActions } from "./build/server-actions";

/*
  The desktop client compiles the web app's own src/ (pages, layouts, components, loaders, domain
  code) unchanged. Only the platform seams are swapped, in one place each:
    - modules that bind the web app to its host (database connection, cookie session, background
      ticks, the platform flag, what the server's environment says) are replaced by desktop
      adapters in src/platform (SWAPS, build/platform-swap.ts, by resolved file, so a relative
      import of the same file is swapped too);
    - Next.js runtime modules are replaced by small shims in src/shims (aliases);
    - Node built-ins that only server-side code paths reach are replaced by stubs that throw if
      called (aliases), so the bundle builds and any unexpected call fails loudly;
    - server actions ("use server" modules) are replaced by calls to the server, so no action's code
      is bundled and every action runs on the server (build/server-actions.ts, ADR 0012);
    - the web's server components are told from its client components, and its cache() calls
      memoise within a render (build/client-boundaries.ts, build/render-cache.ts).

  Every path here is taken from this directory, with its links resolved, and written with forward
  slashes on Windows too (build/paths.ts). The steps compare files by their real paths, so how the
  build spells a module's id (its separator, its case, a link, a mapped drive) does not decide
  whether a step applies. Each step fails the build when it matches nothing it should. At the end of
  the build, a module the desktop replaces with an importer other than its own replacement (in a
  worker, with any importer), or an unreplaced module of src/server/actions, in the
  page's modules or a worker's fails it too.
*/

/** This directory, as the build's module ids name it. */
const here = idPath(realDir(dirname(fileURLToPath(import.meta.url))));
/** A path from this directory, written as a module id. */
const at = (...parts: string[]) => idPath(resolve(here, ...parts));
const repo = at("../..");
const webSrc = at("../../src");
const platform = at("src/platform");
const shims = at("src/shims");
/** The web's server actions, which no bundle may hold unreplaced. */
const actionsDir = `${webSrc}/server/actions`;

/** Web-app modules the desktop replaces, by resolved path (without extension) → replacement. */
const SWAPS: Record<string, string> = {
  [`${webSrc}/server/bootstrap`]: `${platform}/bootstrap.ts`,
  [`${webSrc}/server/db/client`]: `${platform}/db-client.ts`,
  [`${webSrc}/server/db/create`]: `${platform}/db-create.ts`,
  [`${webSrc}/server/auth/session-state`]: `${platform}/session-state.ts`,
  [`${webSrc}/server/auth/desktop-request`]: `${platform}/desktop-request.ts`,
  [`${webSrc}/server/jobs/background`]: `${platform}/background.ts`,
  [`${webSrc}/lib/platform`]: `${platform}/platform.ts`,
  [`${webSrc}/server/riot/configured`]: `${platform}/riot-configured.ts`,
  [`${webSrc}/server/public/access`]: `${platform}/public-access.ts`,
};

/** Swaps that may match no import, each with its reason. The build fails for any other swap that matches nothing. */
const STANDING: Record<string, string> = {
  [`${webSrc}/server/auth/desktop-request`]:
    "the server's request scope, on Node's AsyncLocalStorage. No module the desktop bundles asks for it today: the session state is swapped and the server actions are stubbed, src/server/revalidate.ts is reached only from those actions, and src/server/desktop/action-call.ts only from API routes the desktop never bundles. A module that asks later gets the stand-in: there is never a desktop request in the desktop",
};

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

const shim = (file: string) => `${shims}/${file}`;
const stub = (name: string) => shim(`node/${name}.ts`);

export default defineConfig({
  root: here,
  base: "/",
  plugins: [
    platformSwap(SWAPS, { standing: STANDING }),
    renderCache({ root: webSrc, target: `${platform}/render-cache.ts` }),
    react(),
    tailwindcss(),
    clientBoundaries({ roots: [webSrc, shims], marker: `${platform}/client-marker.ts` }),
    serverActions({ lists: { callable: DESKTOP_ACTIONS, notOnDesktop: NOT_ON_DESKTOP }, client: `${platform}/server-actions.ts`, actionsDir }),
    earlyScripts(),
  ],
  resolve: {
    alias: [
      { find: /^next\/link$/, replacement: shim("next-link.tsx") },
      { find: /^next\/navigation$/, replacement: shim("next-navigation.ts") },
      { find: /^next\/headers$/, replacement: shim("next-headers.ts") },
      { find: /^next\/server$/, replacement: shim("next-server.ts") },
      { find: /^next\/cache$/, replacement: shim("next-cache.ts") },
      { find: /^next\/dynamic$/, replacement: shim("next-dynamic.tsx") },
      { find: /^next\/web-vitals$/, replacement: shim("next-web-vitals.ts") },
      { find: /^next\/constants$/, replacement: shim("next-constants.ts") },
      { find: /^next\/dist\/client\/components\/unrecognized-action-error$/, replacement: shim("next-unrecognized-action.ts") },
      { find: /^node:crypto$/, replacement: shim("node-crypto.ts") },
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
  // The database worker (src/platform/db.worker.ts) is bundled with these plugins alone (the aliases
  // and `define` above still apply), so no swap applies in it. The build fails if it reaches a
  // module the desktop replaces, or any module of src/server/actions. The development server runs
  // the page's plugins on workers too, so only a build shows what a worker's bundle holds.
  worker: { format: "es", plugins: () => [noSwappedModules(SWAPS), noServerActions({ actionsDir })] },
  build: {
    target: "es2022",
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: true,
    chunkSizeWarningLimit: 4096,
  },
});
