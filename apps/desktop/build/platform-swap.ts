import type { Plugin } from "vite";
import { pathKey, realKey, WINDOWS } from "./paths.ts";

/*
  The platform seams (vite.config.ts, SWAPS). The desktop replaces some web-app modules with its own
  adapters in src/platform: the database connection, the cookie session, the background ticks, the
  platform flag, and what the server's environment says.

    - At the start of every build, and when the development server starts, each swap's module and
      its replacement are resolved by the build's own resolver. A module or replacement that does
      not resolve fails the build: it has moved or gone.
    - A swap applies by the file an import resolves to, compared by its real path (realKey,
      build/paths.ts): every import of that file is swapped, relative or through the @/ alias,
      however the build spells its id.
    - The replacement is resolved by the build itself, so it is the same module that other modules
      import it as.
    - A replacement's own imports are never swapped, so a replacement may build on the module it
      replaces.
    - A build in which a swap matched no import fails, unless the swap is standing: kept, with its
      reason, for modules that do not import it yet. Any other swap that matches nothing is stale.
    - At the end of every build, the module graph is read by real path. The build fails if a swapped
      module is in it with an importer other than its replacement, or if one file is in it under two
      ids (which would also give the app two copies of that module's state). So a web module the
      desktop replaces cannot ship by a route the swap missed. The check must first find every
      replacement the build used among the graph's files, so it cannot pass without reading them.
    - Vite bundles a worker with its worker plugins alone, so no swap applies in a worker:
      noSwappedModules() fails the build if a worker reaches a module the desktop replaces.
*/

/** The extension a resolved module carries, which the swaps' keys leave out. */
const EXTENSION = /\.(?:[jt]sx?|[cm][jt]s)$/;

const bare = (id: string) => id.split("?")[0]!;
/** A module the build made up, which is no file. */
const virtual = (id: string) => id.startsWith("\0");

/** What the plugins tell a reader (build/config.test.ts): the swaps they were given. */
export interface SwapApi {
  swaps: Readonly<Record<string, string>>;
}

export interface SwapOptions {
  /** Swaps (by the module's path, as in `swaps`) that may match no import, each with its reason. */
  standing?: Readonly<Record<string, string>>;
  /** Whether paths follow Windows' rules; the host's by default (the tests pass it). */
  windows?: boolean;
}

interface Swap {
  original: string;
  replacement: string;
}

/** Replaces each module that `swaps` names (by path, without extension) with its replacement (by path). */
export function platformSwap(swaps: Readonly<Record<string, string>>, options: SwapOptions = {}): Plugin<SwapApi> {
  const windows = options.windows ?? WINDOWS;
  /** A swap's path as written, which the standing list names. */
  const key = (file: string) => pathKey(bare(file), windows).replace(EXTENSION, "");
  const all: Swap[] = Object.entries(swaps).map(([original, replacement]) => ({ original, replacement }));
  const written = new Set(all.map((swap) => key(swap.original)));
  const strays = Object.keys(options.standing ?? {}).filter((original) => !written.has(key(original)));
  if (strays.length) throw new Error(`standing swaps ${JSON.stringify(strays)} are not swaps`);
  const standing = new Set(Object.keys(options.standing ?? {}).map(key));
  /** Real paths looked up in this build, by id. */
  const keys = new Map<string, string>();
  const fileKey = (id: string) => {
    const file = bare(id);
    let found = keys.get(file);
    if (found === undefined) keys.set(file, (found = realKey(file, windows)));
    return found;
  };
  /** Each swap by the real file its module resolves to, found at the start of each build. */
  const byFile = new Map<string, Swap>();
  /** The replacements' real files: as written, and as the build resolves them. */
  const replacements = new Set(all.map((swap) => realKey(swap.replacement, windows)));
  const matched = new Set<Swap>();
  let building = false;
  return {
    name: "uniiverse:platform-swap",
    api: { swaps: Object.freeze({ ...swaps }) },
    enforce: "pre",
    configResolved(config) {
      building = config.command === "build";
    },
    async buildStart() {
      matched.clear();
      byFile.clear();
      keys.clear();
      for (const swap of all) {
        // Resolved as an import of the replacement, whose imports this plugin never swaps. Without
        // an importer, the development server resolves from index.html and does not skip this
        // plugin, which would swap the very module it checks.
        const original = await this.resolve(swap.original, swap.replacement);
        if (!original || original.external || virtual(original.id)) {
          this.error(`${swap.original}, which the desktop replaces (vite.config.ts, SWAPS), does not resolve to a file: if the module has moved or gone, change or remove the swap`);
        }
        const replacement = await this.resolve(swap.replacement);
        if (!replacement) this.error(`${swap.replacement}, the desktop's replacement for ${swap.original}, does not resolve`);
        const file = fileKey(original.id);
        const twin = byFile.get(file);
        if (twin) this.error(`${twin.original} and ${swap.original}, which the desktop replaces (vite.config.ts, SWAPS), resolve to one file: ${original.id}`);
        byFile.set(file, swap);
        replacements.add(fileKey(replacement.id));
      }
    },
    async resolveId(source, importer, resolveOptions) {
      if (!importer || replacements.has(fileKey(importer))) return null;
      const resolved = await this.resolve(source, importer, { ...resolveOptions, skipSelf: true });
      if (!resolved || resolved.external) return null;
      const swap = byFile.get(fileKey(resolved.id));
      if (!swap) return null;
      matched.add(swap);
      const replacement = await this.resolve(swap.replacement, importer, { ...resolveOptions, skipSelf: true });
      if (!replacement) this.error(`${swap.replacement}, the desktop's replacement for ${swap.original}, does not resolve`);
      return replacement;
    },
    buildEnd(error) {
      if (!building || error) return;
      const unmatched = all.filter((swap) => !matched.has(swap) && !standing.has(key(swap.original))).map((swap) => swap.original);
      if (unmatched.length) {
        this.error(
          `no import resolved to ${JSON.stringify(unmatched)}, which the desktop replaces (vite.config.ts, SWAPS): the swap is stale. Remove it, or keep it as standing, with its reason, if modules are to import the module later`,
        );
      }
      /** The graph's files, by real path: the ids each is in the graph under. */
      const files = new Map<string, Set<string>>();
      const shipped: string[] = [];
      for (const id of this.getModuleIds()) {
        if (virtual(id)) continue;
        const file = fileKey(id);
        files.set(file, (files.get(file) ?? new Set<string>()).add(bare(id)));
        const swap = byFile.get(file);
        const info = swap ? this.getModuleInfo(id) : null;
        if (!swap || !info) continue;
        const importers = [...info.importers, ...info.dynamicImporters].filter((importer) => !replacements.has(fileKey(importer)));
        if (importers.length) shipped.push(`${swap.original}, imported by ${JSON.stringify(importers)}`);
      }
      const unseen = [...matched].filter((swap) => !files.has(realKey(swap.replacement, windows))).map((swap) => swap.replacement);
      if (unseen.length) {
        this.error(`the build's modules do not include ${JSON.stringify(unseen)}, the replacements it used, when read by real path: the module graph is read wrongly, so the check for a swapped module that ships could not fire`);
      }
      if (shipped.length) {
        this.error(`the web's module ships in place of the desktop's: ${shipped.join("; ")}. The desktop replaces it (vite.config.ts, SWAPS), but an import reached it by a route the swap missed`);
      }
      const twice = [...files.values()].filter((ids) => ids.size > 1).map((ids) => [...ids]);
      if (twice.length) {
        this.error(`${JSON.stringify(twice)}: one file under two ids in the build, which gives the app two copies of the module, and lets a step that compares ids miss one of them`);
      }
    },
  };
}

/**
 * For worker bundles, which Vite builds with its worker plugins alone, so no swap applies in them:
 * the build fails if a worker reaches a module the desktop replaces. Modules are found by real path,
 * as in the page's build.
 */
export function noSwappedModules(swaps: Readonly<Record<string, string>>, options: { windows?: boolean } = {}): Plugin<SwapApi> {
  const windows = options.windows ?? WINDOWS;
  /** The swapped modules' real files, found at the start of each worker's build. */
  const originals = new Set<string>();
  let building = false;
  return {
    name: "uniiverse:no-swapped-modules",
    api: { swaps: Object.freeze({ ...swaps }) },
    configResolved(config) {
      building = config.command === "build";
    },
    async buildStart() {
      originals.clear();
      for (const original of Object.keys(swaps)) {
        // A module that does not resolve fails the page's build (platformSwap).
        const resolved = await this.resolve(original);
        if (resolved && !resolved.external && !virtual(resolved.id)) originals.add(realKey(bare(resolved.id), windows));
      }
    },
    buildEnd(error) {
      if (!building || error) return;
      const reached = [...this.getModuleIds()].filter((id) => !virtual(id) && originals.has(realKey(bare(id), windows)));
      if (reached.length) {
        this.error(`a worker bundle reaches ${JSON.stringify(reached)}, which the desktop replaces (vite.config.ts, SWAPS): no swap applies in a worker, so the worker would run the web's module. Import the desktop's own module there`);
      }
    },
  };
}
