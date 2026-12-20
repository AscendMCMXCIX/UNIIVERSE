import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, runnerImport, type Plugin, type UserConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { buildReport } from "./build/build-report.ts";
import { pageChunking, workerChunking } from "./build/chunks.ts";
import { clientBoundaries } from "./build/client-boundaries.ts";
import { demoImage } from "./build/demo-image.ts";
import { serverEnvDefines } from "./build/env.ts";
import { migrationComments } from "./build/migration-comments.ts";
import { DEFAULT_INSTALLATION_NAME } from "./build/installation-name.ts";
import { idPath, realDir } from "./build/paths.ts";
import { noSwappedModules, platformSwap } from "./build/platform-swap.ts";
import { previewPolicy } from "./build/preview-policy.ts";
import { renderCache } from "./build/render-cache.ts";
import { resourceIcons } from "./build/resource-icons.ts";
import { noServerActions, serverActions } from "./build/server-actions.ts";
import { serverOrigin } from "./build/server-origin.ts";

/*
  The desktop client compiles the web app's own src/ (pages, layouts, components, loaders, domain
  code) unchanged. Only the platform seams are swapped, in one place each:
    - modules that bind the web app to its host (database connection, cookie session, background
      ticks, the platform flag, what the server's environment says) are replaced by desktop
      adapters in src/platform (SWAPS, build/platform-swap.ts, by resolved file, so a relative
      import of the same file is swapped too). So are two that only the server may run: the Riot
      client, which calls Riot with the server's key (ADR 0007), and the jobs' index, which brings
      in every job; their seams keep the web modules' other exports and refuse the rest. So is the
      images' seam (src/lib/image-src.ts), whose replacement sends the images of other hosts and of
      the server's image routes through the shell's image scheme (ADR 0014);
    - the server's environment is fixed at build time: process.env is empty, and each server
      variable's name reads as undefined, so a read of one folds away (build/env.ts);
    - the embedded migrations lose their leading comments, which explain the web's changes and
      can name its variables (build/migration-comments.ts, in the page's build and the worker's);
    - Next.js runtime modules are replaced by small shims in src/shims (aliases);
    - Node built-ins that only server-side code paths reach are replaced by stubs that throw if
      called (aliases), so the bundle builds and any unexpected call fails loudly;
    - server actions ("use server" modules) are replaced by calls to the server, so no action's code
      is bundled and every action runs on the server (build/server-actions.ts, ADR 0012);
    - the web's server components are told from its client components, and its cache() calls
      memoise within a render (build/client-boundaries.ts, build/render-cache.ts);
    - each build reports what it put in its folder, module by module, with the server variable
      names each module still holds, beside the folder (build/build-report.ts, build-report/); the
      release scan reads it (scripts/release-scan.mjs, which `pnpm build` runs);
    - the scripts are grouped into a few files, run in the source's order, and the worker is one
      file, so the policy the shell serves, which hashes every script file, keeps to the release
      budget (build/chunks.ts); vite preview serves each flavor's folder with that policy, on its
      HTML responses alone, as the shell does (build/preview-policy.ts);
    - the web's resource icons (public/resource-icons/, which the desktop has no public folder to
      copy) are emitted at their own addresses, and named in the build report for the release
      scan (build/resource-icons.ts).

  Every path here is taken from this directory, with its links resolved, and written with forward
  slashes on Windows too (build/paths.ts). The steps compare files by their real paths, so how the
  build spells a module's id (its separator, its case, a link, a mapped drive) does not decide
  whether a step applies. Each step fails the build when it matches nothing it should. At the end of
  the build, a module the desktop replaces with an importer other than its own replacement (in a
  worker, with any importer), or an unreplaced module of src/server/actions, in the
  page's modules or a worker's fails it too.

  This file imports no web module (webInputs below), and its imports and build/'s name their files'
  extensions, so Vite loads it with no warning (build/config.test.ts).

  Two flavors come from this one config, both production builds (the define below sets NODE_ENV,
  and no code reads Vite's per-mode values: build/config.test.ts):
    - the release flavor, in dist/, the only folder the shell embeds (src-tauri/tauri.conf.json):
      `vite build`, and `vite preview` serves it. No source maps, no demo database, no test hooks
      and no address parameters: it starts on the local copy with nobody signed in
      (src/platform/start-inputs.ts);
    - the test flavor, in dist-test/: `vite build --mode desktop-test` (pnpm build:test), served by
      `vite preview --mode desktop-test`; the development server (`pnpm dev`, `tauri dev`) is this
      flavor too. It differs from the release flavor only in its folder, its source maps, one more
      swap (TEST_SWAPS: the start's inputs become the prototype's, src/testing/start-inputs.ts) and
      the demo database image (build/demo-image.ts). The mode is not called "test", which is
      Vitest's.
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
  [`${webSrc}/lib/time-zone-setting`]: `${platform}/time-zone-setting.ts`,
  [`${webSrc}/lib/website-address`]: `${platform}/website-address.ts`,
  [`${webSrc}/server/riot/api/client`]: `${platform}/riot-client.ts`,
  [`${webSrc}/server/jobs/index`]: `${platform}/jobs.ts`,
  [`${webSrc}/lib/image-src`]: `${platform}/image-src.ts`,
  [`${webSrc}/components/account-menu-line`]: `${platform}/protection-line.tsx`,
};

/**
 * The test flavor's one more swap: the start's inputs (src/platform/start.ts imports them) become
 * the prototype's, with the demo database, the address parameters and the test hooks.
 */
const TEST_SWAPS: Record<string, string> = {
  [`${platform}/start-inputs`]: at("src/testing/start-inputs.ts"),
};

/** The mode that builds the test flavor, and that `vite preview` serves it in. */
const TEST_MODE = "desktop-test";

/** Swaps that may match no import, each with its reason. The build fails for any other swap that matches nothing. */
const STANDING: Record<string, string> = {
  [`${webSrc}/server/db/create`]:
    "the server database's connection. Since the jobs' index is swapped, no module the desktop bundles asks for it: src/server/db/client.ts is swapped, and its replacement imports nothing of it; the TLS check (src/server/jobs/db-tls.ts) and the performance probe's import of it (src/server/observability/perf-probe.ts) come only with the jobs. A module that asks later gets the stand-in, which opens no server database",
  [`${webSrc}/server/auth/desktop-request`]:
    "the server's request scope, on Node's AsyncLocalStorage. No module the desktop bundles asks for it today: the session state is swapped and the server actions are stubbed, src/server/revalidate.ts is reached only from those actions, and src/server/desktop/action-call.ts only from API routes the desktop never bundles. A module that asks later gets the stand-in: there is never a desktop request in the desktop",
};

/** The web modules' values this config reads. */
type WebInputs = typeof import("./build/web-inputs.ts");

/*
  The web's values, read by Vite's module runner rather than imported, so none of the web's modules
  is bundled into this config (build/web-inputs.ts says why that matters). runnerImport resolves a
  config of its own with configFile: false, so it never loads this file again.
    - The development server reads them once, at its start: after editing one of these modules,
      restart it. They are not among the config's own files, whose edits restart it by themselves.
    - runnerImport is marked experimental in Vite 8. If an upgrade drops it, tsx's tsImport (a
      devDependency) can load the same file.
*/
async function webInputs(): Promise<WebInputs> {
  const { module } = await runnerImport<WebInputs>(resolve(here, "build/web-inputs.ts"), { root: here, logLevel: "error" });
  return module;
}

/*
  The web root layout's first script (src/app/layout.tsx), from the same modules, so the page notes
  failed images, early taps and the kind of input from its first moment, before the app's code runs.
  Less the web's install capture: the desktop is the installed app, and never offers to install.
*/
function earlyScripts(web: WebInputs): Plugin {
  const script = web.CAPTURE_IMAGE_ERRORS_SCRIPT + web.EARLY_TAPS_SCRIPT + web.INPUT_KIND_SCRIPT;
  return {
    name: "uniiverse:early-scripts",
    transformIndexHtml: () => [{ tag: "script", children: script, injectTo: "head-prepend" }],
  };
}

/** The embedded migrations, which the page's build and the worker's each rewrite without their comments. */
const migrations = `${webSrc}/server/db/migrations.generated.ts`;

const shim = (file: string) => `${shims}/${file}`;
const stub = (name: string) => shim(`node/${name}.ts`);

export default defineConfig(async ({ command, mode, isPreview }): Promise<UserConfig> => {
  const testFlavor = mode === TEST_MODE || (command === "serve" && !isPreview);
  const swaps = testFlavor ? { ...SWAPS, ...TEST_SWAPS } : SWAPS;
  const web = await webInputs();
  // What each build put in its folder, for the release scan and the parity check (scripts/release-scan.mjs).
  const report = buildReport({ flavor: testFlavor ? TEST_MODE : "release", dir: at("build-report"), root: repo, envExample: `${repo}/.env.example`, swaps });
  return {
    root: here,
    base: "/",
    // No public folder: Vite would copy it into both flavors' folders. A flavor's folder holds only
    // what its build emits (the web's resource icons come from build/resource-icons.ts, in both
    // flavors; the demo image from build/demo-image.ts, in the test flavor only).
    publicDir: false,
    plugins: [
      platformSwap(swaps, { standing: STANDING }),
      migrationComments({ module: migrations }),
      renderCache({ root: webSrc, target: `${platform}/render-cache.ts` }),
      react(),
      tailwindcss(),
      clientBoundaries({ roots: [webSrc, shims], marker: `${platform}/client-marker.ts` }),
      serverActions({ lists: { callable: web.DESKTOP_ACTIONS, notOnDesktop: web.NOT_ON_DESKTOP, onDevice: web.NATIVE_ON_DESKTOP }, client: `${platform}/server-actions.ts`, actionsDir }),
      earlyScripts(web),
      report.page,
      previewPolicy({ tauriConfig: at("src-tauri/tauri.conf.json") }),
      resourceIcons({ dir: `${repo}/public/resource-icons`, assets: web.RESOURCE_ICON_ASSETS }),
      ...(testFlavor ? [demoImage({ file: at("test-data/demo-db.tar.gz") })] : []),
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
    // Server code reads its configuration from process.env; the desktop has none (build/env.ts). The
    // values of the desktop's own: the website's public origin, the server the shell talks to,
    // checked by the shell's rule (build/server-origin.ts; a value the shell would refuse stops here);
    // and the installation's name, shown where Branding cannot be read (build/installation-name.ts).
    define: {
      ...serverEnvDefines({ srcRoot: webSrc, envExample: `${repo}/.env.example` }),
      __UNIIVERSE_SERVER_ORIGIN__: JSON.stringify(serverOrigin()),
      __UNIIVERSE_INSTALLATION_NAME__: JSON.stringify(DEFAULT_INSTALLATION_NAME),
    },
    server: { fs: { allow: [repo] } },
    optimizeDeps: { exclude: ["@electric-sql/pglite"] },
    // The database worker (src/platform/db.worker.ts in the release build, src/testing/db.worker.ts
    // in the test flavor, each over src/platform/db-worker-body.ts) is bundled with these plugins
    // alone (the aliases and `define` above still apply), so no swap applies in it. The build fails
    // if it reaches a module the desktop replaces, or any module of src/server/actions. It migrates
    // the local copy, so it rewrites the embedded migrations as the page's build does. The
    // development server runs the page's plugins on workers too, so only a build shows what a
    // worker's bundle holds.
    worker: { format: "es", plugins: () => [noSwappedModules(swaps), noServerActions({ actionsDir }), migrationComments({ module: migrations }), report.worker()], rolldownOptions: { output: workerChunking() } },
    build: {
      target: "es2022",
      outDir: testFlavor ? "dist-test" : "dist",
      emptyOutDir: true,
      sourcemap: testFlavor,
      chunkSizeWarningLimit: 4096,
      rolldownOptions: { output: pageChunking({ webSrc, desktopSrc: at("src") }) },
    },
  };
});
