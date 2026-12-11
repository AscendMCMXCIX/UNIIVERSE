import type { Plugin } from "vite";
import { isInside, realKey, WINDOWS } from "./paths.ts";

/*
  React's `cache()` only memoises inside React's server renderer. In the browser build it is a
  plain pass-through. The desktop renders server components itself, so the web app's `cache()` calls
  are pointed at a per-render cache with the same contract (src/platform/render-cache.ts).

  A module is placed inside the root by its real path (realKey, build/paths.ts): through a link or
  not, with a query (?…) or a fragment (#…) after it or not. A build in which the step pointed no
  module at the render cache fails: either it reads the root wrongly, or no module imports `cache`
  from React any more (then remove the step).
*/

const IMPORT = /import \{ cache \} from "react";/;

/**
 * Points every module inside `root` that imports React's cache at `target`. `windows` defaults to
 * the host's; the tests pass it.
 */
export function renderCache(options: { root: string; target: string; windows?: boolean }): Plugin {
  const windows = options.windows ?? WINDOWS;
  const root = realKey(options.root, windows);
  let building = false;
  let pointed = 0;
  return {
    name: "uniiverse:render-cache",
    enforce: "pre",
    configResolved(config) {
      building = config.command === "build";
    },
    buildStart() {
      pointed = 0;
    },
    transform(code, id) {
      const file = id.split("?")[0]!;
      if (!/\.(t|j)sx?(?:#[^/\\]*)?$/.test(file) || !IMPORT.test(code) || !isInside(realKey(file, windows), root, windows)) return null;
      pointed += 1;
      return { code: code.replace(IMPORT, `import { cache } from ${JSON.stringify(options.target)};`), map: null };
    },
    buildEnd(error) {
      if (!building || error || pointed > 0) return;
      this.error(
        `no module inside ${JSON.stringify(options.root)} imports cache from react: if none does any more, remove this step; otherwise the step reads its root wrongly, and cache() would not memoise within a render`,
      );
    },
  };
}
