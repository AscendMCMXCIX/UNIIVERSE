import type { Plugin } from "vite";
import { pathKey, WINDOWS } from "./paths";

/*
  The platform seams (vite.config.ts, SWAPS). The desktop replaces some web-app modules with its own
  adapters in src/platform: the database connection, the cookie session, the background ticks, the
  platform flag, and what the server's environment says.

    - A swap applies by the file an import resolves to, so a relative import of the same file is
      swapped too.
    - The replacement is resolved by the build itself, so it is the same module that other modules
      import it as.
    - A replacement's own imports are never swapped, so a replacement may build on the module it
      replaces.
    - Paths are compared by pathKey (build/paths.ts), so the swaps hold on Windows.
    - At the start of every build, each swap's module and its replacement are resolved by the build's
      own resolver. The module must resolve to the swap's own path. Otherwise the build fails: the
      module has moved or gone, or the swap's path does not match the build's module ids, and the
      web's module would ship in the adapter's place.
    - A build in which a swap matched no import fails, unless the swap is standing: kept, with its
      reason, for modules that do not import it yet. Any other swap that matches nothing is stale.
*/

/** The extension a resolved module carries, which the swaps' keys leave out. */
const EXTENSION = /\.(?:[jt]sx?|[cm][jt]s)$/;

const bare = (id: string) => id.split("?")[0]!;

export interface SwapOptions {
  /** Swaps (by the module's path, as in `swaps`) that may match no import, each with its reason. */
  standing?: Readonly<Record<string, string>>;
  /** Whether paths follow Windows' rules; the host's by default (the tests pass it). */
  windows?: boolean;
}

/** Replaces each module that `swaps` names (by path, without extension) with its replacement (by path). */
export function platformSwap(swaps: Readonly<Record<string, string>>, options: SwapOptions = {}): Plugin {
  const windows = options.windows ?? WINDOWS;
  const key = (file: string) => pathKey(bare(file), windows).replace(EXTENSION, "");
  const byKey = new Map(Object.entries(swaps).map(([original, replacement]) => [key(original), { original, replacement }]));
  const replacements = new Set(Object.values(swaps).map((replacement) => pathKey(replacement, windows)));
  const standing = new Set(Object.keys(options.standing ?? {}).map(key));
  const strays = Object.keys(options.standing ?? {}).filter((original) => !byKey.has(key(original)));
  if (strays.length) throw new Error(`standing swaps ${JSON.stringify(strays)} are not swaps`);
  const matched = new Set<string>();
  let building = false;
  return {
    name: "uniiverse:platform-swap",
    enforce: "pre",
    configResolved(config) {
      building = config.command === "build";
    },
    async buildStart() {
      matched.clear();
      for (const [swapKey, swap] of byKey) {
        // Resolved as an import of the replacement, whose imports this plugin never swaps. Without
        // an importer, the development server resolves from index.html and does not skip this
        // plugin, which would swap the very module it checks.
        const original = await this.resolve(swap.original, swap.replacement);
        if (!original) this.error(`${swap.original}, which the desktop replaces (vite.config.ts, SWAPS), does not resolve: if the module has moved or gone, change or remove the swap`);
        if (key(original.id) !== swapKey) {
          this.error(`${swap.original}, which the desktop replaces (vite.config.ts, SWAPS), resolves to ${original.id}: the swap's path does not match the build's module ids, so the web's module would ship in place of the desktop's`);
        }
        if (!(await this.resolve(swap.replacement))) this.error(`${swap.replacement}, the desktop's replacement for ${swap.original}, does not resolve`);
      }
    },
    async resolveId(source, importer, resolveOptions) {
      if (!importer || replacements.has(pathKey(bare(importer), windows))) return null;
      const resolved = await this.resolve(source, importer, { ...resolveOptions, skipSelf: true });
      if (!resolved || resolved.external) return null;
      const swapKey = key(resolved.id);
      const swap = byKey.get(swapKey);
      if (!swap) return null;
      matched.add(swapKey);
      const replacement = await this.resolve(swap.replacement, importer, { ...resolveOptions, skipSelf: true });
      if (!replacement) this.error(`${swap.replacement}, the desktop's replacement for ${swap.original}, does not resolve`);
      return replacement;
    },
    buildEnd(error) {
      if (!building || error) return;
      const unmatched = [...byKey].filter(([swapKey]) => !matched.has(swapKey) && !standing.has(swapKey)).map(([, swap]) => swap.original);
      if (unmatched.length) {
        this.error(
          `no import resolved to ${JSON.stringify(unmatched)}, which the desktop replaces (vite.config.ts, SWAPS): the swap is stale. Remove it, or keep it as standing, with its reason, if modules are to import the module later`,
        );
      }
    },
  };
}
