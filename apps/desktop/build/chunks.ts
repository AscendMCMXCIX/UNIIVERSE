import type { Rolldown } from "vite";
import { isInside, pathKey, WINDOWS } from "./paths.ts";

/*
  How the desktop's scripts are grouped into files (vite.config.ts, build.rolldownOptions.output and
  worker.rolldownOptions.output).

  The shell serves the app's page with a policy that holds the hash of every script file in the
  embedded folder (build/policy.mjs), so the number of files sets the policy's size. Left to itself,
  Rolldown wrote 299 script files for the release build, a policy of 16,522 bytes; the release budget
  is 24 files and 2,048 bytes (RELEASE_BUDGET, held by the release scan). So the modules are grouped,
  each group taking the modules no group before it took:
    - app: every module the start loads, the entry's static imports (Rolldown's $initial tag), in one
      file. Without it, the groups below would take some of them, and the start would load their
      files too;
    - admin: Admin Mode's own modules (src/app/(admin) and src/components/admin) and nothing else. A
      group takes its modules' imports with it unless told not to (includeDependenciesRecursively),
      and Admin Mode's took 400-odd modules the member's pages share with it, so the member's first
      page loaded Admin Mode's files;
    - pages: every other module of the web's src/ and the desktop's own src/ that loads later, with
      the packages they import, in files of about 1 MiB of module source each (maxSize);
    - lazy-vendor: the packages that load later and that no group above took (PGlite's file systems,
      which PGlite imports on demand).
  Each flavor's database worker is one file: its build writes no chunk of its own. There are two
  worker entries over one shared body (src/platform/db-worker-body.ts): the release build's
  (src/platform/db.worker.ts) and the test flavor's (src/testing/db.worker.ts).

  Grouped this way, a file holds modules that load at different times, so the output keeps the
  source's execution order (strictExecutionOrder): each module's body runs when it is first imported,
  in the order the source gives, whichever file holds it. Without it, loading a file would run every
  module body in it at once, before the modules that should run first (the start's globals among
  them, src/platform/globals.ts).

  The groups test module ids by their path (build/paths.ts), so an id spelled the Windows way (either
  separator, any case) lands in the same group. A virtual module's id (\0..., virtual:...) is in no
  folder, so it goes where Rolldown puts it.
*/

/** The folders the groups are drawn from, as module ids (build/paths.ts). */
export interface ChunkRoots {
  /** The web's src/. */
  webSrc: string;
  /** The desktop's own src/ (apps/desktop/src). */
  desktopSrc: string;
  /** Whether ids follow Windows' rules; defaults to the host's. */
  windows?: boolean;
}

/** The most module source a later group puts in one file, before it starts another (Rolldown's maxSize). */
export const GROUP_MAX_SIZE = 1_048_576;

/** Which modules each group may take. */
export function groupTests({ webSrc, desktopSrc, windows = WINDOWS }: ChunkRoots) {
  return {
    /** Admin Mode's pages, layouts and components. */
    inAdmin: (id: string) => isInside(id, `${webSrc}/app/(admin)`, windows) || isInside(id, `${webSrc}/components/admin`, windows),
    /** The web's src/ or the desktop's own. */
    inSrc: (id: string) => isInside(id, webSrc, windows) || isInside(id, desktopSrc, windows),
    /** An installed package. */
    inNodeModules: (id: string) => pathKey(id, windows).includes("/node_modules/"),
  };
}

/** The groups, highest priority first. */
export function chunkGroups(roots: ChunkRoots): Rolldown.CodeSplittingGroup[] {
  const { inAdmin, inSrc, inNodeModules } = groupTests(roots);
  return [
    { name: "app", tags: ["$initial"], priority: 40 },
    { name: "admin", test: inAdmin, priority: 30, maxSize: GROUP_MAX_SIZE, includeDependenciesRecursively: false },
    { name: "pages", test: inSrc, priority: 20, maxSize: GROUP_MAX_SIZE },
    { name: "lazy-vendor", test: inNodeModules, priority: 10, maxSize: GROUP_MAX_SIZE },
  ];
}

/** The page build's output options: the groups, in the source's execution order. */
export function pageChunking(roots: ChunkRoots): Rolldown.OutputOptions {
  return { strictExecutionOrder: true, codeSplitting: { groups: chunkGroups(roots) } };
}

/** The worker build's output options: one file (Vite spreads them into the worker's output). */
export function workerChunking(): Rolldown.OutputOptions {
  return { codeSplitting: false };
}
