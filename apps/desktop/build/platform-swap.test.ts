import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { build, createServer, type Plugin, type ViteDevServer } from "vite";
import { afterAll, describe, expect, it } from "vitest";
import { idPath, realDir } from "./paths.ts";
import { noSwappedModules, platformSwap } from "./platform-swap.ts";

/*
  The platform seams (build/platform-swap.ts): an import of a swapped module gets the desktop's
  adapter, by whatever route and spelling it reaches the file (with Windows' rules, and in real
  builds on this host), and a swap that cannot apply, or never does, fails the build, as does a build
  in which a swapped module ships anyway, in the page's modules or a worker's.
*/

type ResolvedId = { id: string; external?: boolean };
type Resolve = (source: string, importer?: string) => ResolvedId | null;
/** A module graph at the end of a build: each module's id, with the modules that import it. */
type Graph = Record<string, { importers?: string[]; dynamicImporters?: string[] }>;

/**
 * The plugin context the hooks use: the build's resolver (here a table), the module graph, and its
 * error, which throws.
 */
function contextFor(resolve: Resolve, graph: Graph = {}) {
  return {
    resolve: async (source: string, importer?: string) => resolve(source, importer),
    getModuleIds: () => Object.keys(graph).values(),
    getModuleInfo: (id: string) => (graph[id] ? { importers: graph[id].importers ?? [], dynamicImporters: graph[id].dynamicImporters ?? [] } : null),
    error(message: string): never {
      throw new Error(message);
    },
  };
}

type Hooks = {
  configResolved: (this: unknown, config: { command: string }) => void;
  buildStart: (this: unknown) => Promise<void>;
  resolveId: (this: unknown, source: string, importer: string | undefined, options: object) => Promise<ResolvedId | null>;
  buildEnd: (this: unknown, error?: Error) => void;
};
const hooks = (plugin: Plugin) => plugin as unknown as Hooks;

/*
  Windows, as the build sees it there. The swaps are written as node:path gives paths
  (backslashes), and the build's ids as Vite writes them (forward slashes, the drive as given).
*/
const WEB_DB = "C:\\repo\\src\\server\\db\\client";
const DESKTOP_DB = "C:\\repo\\apps\\desktop\\src\\platform\\db-client.ts";
const WEB_FLAG = "C:\\repo\\src\\lib\\platform";
const DESKTOP_FLAG = "C:\\repo\\apps\\desktop\\src\\platform\\platform.ts";
const IDS: Record<string, string> = {
  [WEB_DB]: "C:/repo/src/server/db/client.ts",
  [DESKTOP_DB]: "C:/repo/apps/desktop/src/platform/db-client.ts",
  [WEB_FLAG]: "C:/repo/src/lib/platform.ts",
  [DESKTOP_FLAG]: "C:/repo/apps/desktop/src/platform/platform.ts",
  "./client": "C:/repo/src/server/db/client.ts",
  "@/server/db/client": "c:/repo/src/server/db/client.ts",
  "@/lib/platform": "C:/repo/src/lib/platform.ts",
  "./other": "C:/repo/src/server/db/other.ts",
  "../db/client": "C:\\repo\\src\\server\\db\\client.ts",
  "./platform.tsx": "C:/repo/src/lib/platform.tsx",
  "@/lib/platform.mjs": "c:\\repo\\src\\lib\\Platform.mjs",
  "./platform.css": "C:/repo/src/lib/platform.css",
  "./platform.test": "C:/repo/src/lib/platform.test.ts",
  "C:\\repo\\apps\\desktop\\src\\platform\\db-client": "C:/repo/apps/desktop/src/platform/db-client.ts",
};
const windowsResolver: Resolve = (source) => (IDS[source] ? { id: IDS[source] } : null);

function windowsSwap(standing?: Record<string, string>) {
  return hooks(platformSwap({ [WEB_DB]: DESKTOP_DB, [WEB_FLAG]: DESKTOP_FLAG }, { windows: true, standing }));
}

describe("a swap, on Windows", () => {
  it("gives an import of the swapped module the desktop's adapter, as the build resolves it", async () => {
    const swap = windowsSwap();
    const context = contextFor(windowsResolver);
    await swap.buildStart.call(context);
    expect(await swap.resolveId.call(context, "./client", "C:/repo/src/server/db/index.ts", {})).toEqual({ id: "C:/repo/apps/desktop/src/platform/db-client.ts" });
    expect(await swap.resolveId.call(context, "@/server/db/client", "C:/repo/src/app/page.tsx", {})).toEqual({ id: "C:/repo/apps/desktop/src/platform/db-client.ts" });
    expect(await swap.resolveId.call(context, "../db/client", "C:/repo/src/server/jobs/tick.ts", {})).toEqual({ id: "C:/repo/apps/desktop/src/platform/db-client.ts" });
    expect(await swap.resolveId.call(context, "./other", "C:/repo/src/server/db/index.ts", {})).toBeNull();
  });

  it("leaves a replacement's own imports alone, whichever way its id is written", async () => {
    const swap = windowsSwap();
    const context = contextFor(windowsResolver);
    await swap.buildStart.call(context);
    expect(await swap.resolveId.call(context, "@/server/db/client", "C:/repo/src/app/page.tsx", {})).not.toBeNull();
    expect(await swap.resolveId.call(context, "@/server/db/client", "C:/repo/apps/desktop/src/platform/db-client.ts", {})).toBeNull();
    expect(await swap.resolveId.call(context, "@/server/db/client", "c:\\repo\\apps\\desktop\\src\\platform\\db-client.ts?v=1", {})).toBeNull();
  });

  it("swaps a replacement's imports of another swap's module, which is not the module it replaces", async () => {
    const swap = windowsSwap();
    const context = contextFor(windowsResolver);
    await swap.buildStart.call(context);
    expect(await swap.resolveId.call(context, "@/lib/platform", "C:/repo/apps/desktop/src/platform/db-client.ts", {})).toEqual({ id: "C:/repo/apps/desktop/src/platform/platform.ts" });
    expect(await swap.resolveId.call(context, "@/server/db/client", "C:/repo/apps/desktop/src/platform/platform.ts", {})).toEqual({ id: "C:/repo/apps/desktop/src/platform/db-client.ts" });
    expect(await swap.resolveId.call(context, "@/lib/platform", "C:/repo/apps/desktop/src/platform/platform.ts", {})).toBeNull();
  });

  it("leaves a replacement's own imports alone when the swap writes it without its extension, as the build resolves it", async () => {
    const swap = hooks(platformSwap({ [WEB_DB]: "C:\\repo\\apps\\desktop\\src\\platform\\db-client" }, { windows: true }));
    const context = contextFor(windowsResolver);
    await swap.buildStart.call(context);
    expect(await swap.resolveId.call(context, "./client", "C:/repo/src/server/db/index.ts", {})).toEqual({ id: "C:/repo/apps/desktop/src/platform/db-client.ts" });
    expect(await swap.resolveId.call(context, "@/server/db/client", "C:/repo/apps/desktop/src/platform/db-client.ts", {})).toBeNull();
  });

  it("swaps a script beside the swapped module with its name and another extension, and no other file", async () => {
    const swap = windowsSwap();
    const context = contextFor(windowsResolver);
    await swap.buildStart.call(context);
    for (const sibling of ["./platform.tsx", "@/lib/platform.mjs"]) {
      expect(await swap.resolveId.call(context, sibling, "C:/repo/src/app/page.tsx", {}), sibling).toEqual({ id: "C:/repo/apps/desktop/src/platform/platform.ts" });
    }
    for (const other of ["./platform.css", "./platform.test"]) expect(await swap.resolveId.call(context, other, "C:/repo/src/app/page.tsx", {}), other).toBeNull();
  });

  it("fails the build when its module does not resolve", async () => {
    const swap = windowsSwap();
    const context = contextFor((source) => (source === WEB_DB ? null : windowsResolver(source)));
    await expect(swap.buildStart.call(context)).rejects.toThrow(/db\\client, which the desktop replaces .* does not resolve/);
  });

  it("fails the build when its module resolves to no file: one the build made up, or an external", async () => {
    for (const answer of [{ id: "\0virtual:db" }, { id: "C:/repo/src/server/db/client.ts", external: true }]) {
      const swap = windowsSwap();
      const context = contextFor((source) => (source === WEB_DB ? answer : windowsResolver(source)));
      await expect(swap.buildStart.call(context)).rejects.toThrow(/db\\client, which the desktop replaces .* does not resolve to a file/);
    }
  });

  it("swaps the file its module resolves to, wherever that is", async () => {
    const swap = windowsSwap();
    const context = contextFor((source) => (source === WEB_DB ? { id: "D:/elsewhere/src/server/db/client.ts" } : source === "./moved" ? { id: "d:\\elsewhere\\src\\server\\db\\client.ts" } : windowsResolver(source)));
    await swap.buildStart.call(context);
    expect(await swap.resolveId.call(context, "./moved", "D:/elsewhere/src/server/db/index.ts", {})).toEqual({ id: "C:/repo/apps/desktop/src/platform/db-client.ts" });
    expect(await swap.resolveId.call(context, "./client", "C:/repo/src/server/db/index.ts", {})).toBeNull();
  });

  it("fails the build when two swaps resolve to one file", async () => {
    const swap = hooks(platformSwap({ [WEB_DB]: DESKTOP_DB, "C:\\repo\\src\\server\\db\\Client": DESKTOP_FLAG }, { windows: true }));
    const context = contextFor((source) => (source === "C:\\repo\\src\\server\\db\\Client" ? { id: "c:/repo/src/server/db/client.ts" } : windowsResolver(source)));
    await expect(swap.buildStart.call(context)).rejects.toThrow(/db\\client and .*db\\Client, which the desktop replaces .* resolve to one file/);
  });

  it("fails the build when its replacement does not resolve", async () => {
    const swap = windowsSwap();
    const context = contextFor((source) => (source === DESKTOP_FLAG ? null : windowsResolver(source)));
    await expect(swap.buildStart.call(context)).rejects.toThrow(/platform\.ts, the desktop's replacement for .* does not resolve/);
  });

  it("fails a build in which it matched no import, unless it is standing", async () => {
    const context = contextFor(windowsResolver, { "C:/repo/apps/desktop/src/platform/db-client.ts": { importers: ["C:/repo/src/server/db/index.ts"] } });
    const swap = windowsSwap();
    swap.configResolved.call(context, { command: "build" });
    await swap.buildStart.call(context);
    await swap.resolveId.call(context, "./client", "C:/repo/src/server/db/index.ts", {});
    expect(() => swap.buildEnd.call(context)).toThrow(/no import resolved to \["C:\\\\repo\\\\src\\\\lib\\\\platform"\].*the swap is stale/);

    const standing = windowsSwap({ "C:/repo/src/lib/platform": "kept for later importers" });
    standing.configResolved.call(context, { command: "build" });
    await standing.buildStart.call(context);
    await standing.resolveId.call(context, "./client", "C:/repo/src/server/db/index.ts", {});
    expect(() => standing.buildEnd.call(context)).not.toThrow();
  });

  it("is not held to an import while the development server runs, or after a failed build", async () => {
    const context = contextFor(windowsResolver);
    const swap = windowsSwap();
    swap.configResolved.call(context, { command: "serve" });
    await swap.buildStart.call(context);
    expect(() => swap.buildEnd.call(context)).not.toThrow();
    swap.configResolved.call(context, { command: "build" });
    await swap.buildStart.call(context);
    expect(() => swap.buildEnd.call(context, new Error("an earlier failure"))).not.toThrow();
  });

  /** Runs a build that imported the swapped module once, then the end-of-build check over `graph`. */
  async function endOfBuild(graph: Graph) {
    const context = contextFor(windowsResolver, graph);
    const swap = windowsSwap({ "C:/repo/src/lib/platform": "kept for later importers" });
    swap.configResolved.call(context, { command: "build" });
    await swap.buildStart.call(context);
    await swap.resolveId.call(context, "./client", "C:/repo/src/server/db/index.ts", {});
    return () => swap.buildEnd.call(context);
  }
  const DESKTOP_DB_ID = "C:/repo/apps/desktop/src/platform/db-client.ts";
  const used = { [DESKTOP_DB_ID]: { importers: ["C:/repo/src/server/db/index.ts"] } };

  it("passes a build whose swapped modules only their replacements import", async () => {
    expect(await endOfBuild({ ...used, "C:/repo/src/server/db/client.ts": { importers: ["c:\\repo\\apps\\desktop\\src\\platform\\db-client.ts"] } })).not.toThrow();
  });

  it("fails a build in which a swapped module ships: an import reached it by a route the swap missed", async () => {
    for (const shipped of [{ importers: ["C:/repo/src/server/db/index.ts"] }, { importers: [DESKTOP_DB_ID], dynamicImporters: ["C:/repo/src/app/page.tsx"] }]) {
      expect(await endOfBuild({ ...used, "c:\\repo\\src\\server\\db\\client.ts": shipped })).toThrow(/the web's module ships in place of the desktop's: .*db\\client, imported by/);
    }
  });

  it("fails a build that holds one file under two ids", async () => {
    expect(await endOfBuild({ ...used, "C:/repo/src/app/page.tsx": {}, "c:\\repo\\src\\app\\page.tsx?v=1": {} })).toThrow(/one file under two ids/);
    expect(await endOfBuild({ ...used, "C:/repo/src/app/page.tsx": {}, "C:/repo/src/app/page.tsx?v=1": {}, "\0C:/repo/src/app/page.tsx": {} })).not.toThrow();
  });

  it("does not count modules the build made up as files, though their ids differ only in case", async () => {
    expect(await endOfBuild({ ...used, "\0virtual:Labels": {}, "\0virtual:labels": {} })).not.toThrow();
  });

  it("fails a build in which another swap's replacement imports a swapped module: only its own replacement may", async () => {
    expect(await endOfBuild({ ...used, "C:/repo/src/lib/platform.ts": { importers: [DESKTOP_DB_ID] } })).toThrow(/the web's module ships in place of the desktop's: .*lib\\platform, imported by \["C:\/repo\/apps\/desktop\/src\/platform\/db-client\.ts"\]/);
    expect(await endOfBuild({ ...used, "C:/repo/src/lib/platform.ts": { importers: ["C:/repo/apps/desktop/src/platform/platform.ts"] } })).not.toThrow();
  });

  it("fails a build in which a script beside a swapped module, with its name and another extension, ships", async () => {
    expect(await endOfBuild({ ...used, "C:/repo/src/server/db/client.tsx": { importers: ["C:/repo/src/app/page.tsx"] } })).toThrow(/the web's module ships in place of the desktop's: .*db\\client, imported by/);
  });

  it("fails a build in whose module graph it cannot find a replacement the build used: it could not see a swapped module ship", async () => {
    expect(await endOfBuild({ "C:/repo/src/server/db/client.ts": { importers: ["C:/repo/src/app/page.tsx"] } })).toThrow(/do not include \["C:\\\\repo.*db-client\.ts"\], the replacements it used/);
  });

  it("fails it so even when nothing ships: the check stands on its own", async () => {
    for (const graph of [{}, { "C:/repo/src/app/page.tsx": {} }] as Graph[]) expect(await endOfBuild(graph)).toThrow(/do not include \["C:\\\\repo.*db-client\.ts"\], the replacements it used/);
  });

  it("refuses a standing swap that is not a swap", () => {
    expect(() => windowsSwap({ "C:/repo/src/server/jobs/background": "a reason" })).toThrow(/are not swaps/);
  });
});

/**
 * A pattern for a file that a build's refusal names, from its path in the build's root
 * ("src/server/db/client.ts"). The refusal writes the file as node:path resolves it on this host, with
 * "\" on Windows, which the message's JSON doubles.
 */
const fileNamed = (path: string) => path.split("/").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(process.platform === "win32" ? String.raw`\\\\` : "/");

describe("a build with swaps", () => {
  const root = realDir(mkdtempSync(join(tmpdir(), "uniiverse-platform-swap-")));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  write("src/server/db/client.ts", `export const where = "the-web-database";\n`);
  write("src/server/db/unused.ts", `export const unused = "never imported";\n`);
  write("platform/db-client.ts", `export const where = "the-desktop-database";\nexport const instance = { id: "one-adapter" };\n`);
  write("src/server/db/index.ts", `export { where } from "./client";\n`);
  write("src/pages/page.ts", `import { where } from "../server/db/client";\nexport const page = where;\n`);
  write("src/main.ts", `import { where } from "./server/db";\nimport { page } from "./pages/page";\nimport { instance } from "../platform/db-client";\nconsole.log(where, page, instance.id);\n`);
  write("src/server/db/other.ts", `export const other = "one-other-module";\n`);
  // A route to the same files through a link, which the build keeps as written when it preserves links.
  symlinkSync(join(root, "src/server/db"), join(root, "src/linked-db"), process.platform === "win32" ? "junction" : "dir");
  write("src/via-link.ts", `import { where } from "./linked-db/client";\nimport { where as direct } from "./server/db/client";\nconsole.log(where, direct);\n`);
  write("src/via-link-twice.ts", `import { where } from "./server/db/client";\nimport { other } from "./linked-db/other";\nimport { other as direct } from "./server/db/other";\nconsole.log(where, other, direct);\n`);
  // A route the swap does not see: a plugin ahead of it resolves this import to the web's module.
  write("src/missed-route.ts", `import { where } from "web-db-directly";\nimport { page } from "./pages/page";\nconsole.log(where, page);\n`);
  const missedRoute = (): Plugin => ({ name: "missed-route", enforce: "pre", resolveId: (source) => (source === "web-db-directly" ? join(root, "src/server/db/client.ts") : null) });
  // Workers: one that reaches the swapped module, one that does not.
  write("src/workers/reaches-db.ts", `import { where } from "../server/db/client";\nself.postMessage(where);\n`);
  write("src/workers/plain.ts", `import { other } from "../server/db/other";\nself.postMessage(other);\n`);
  for (const worker of ["reaches-db", "plain"]) write(`src/starts-${worker}.ts`, `import { where } from "./server/db/client";\nconsole.log(where);\nnew Worker(new URL("./workers/${worker}.ts", import.meta.url), { type: "module" });\n`);
  // Two swaps, whose replacements import each other's module: directly, and by a route the swap does not see.
  write("src/lib/platform.ts", `export const PLATFORM = "web-platform-module";\n`);
  write("platform/platform.ts", `export const PLATFORM = "desktop-platform-module";\n`);
  write("platform/db-client-crossing.ts", `import { PLATFORM } from "../src/lib/platform";\nexport const where = "the-desktop-database:" + PLATFORM;\n`);
  write("platform/db-client-missed.ts", `import { PLATFORM } from "web-platform-directly";\nexport const where = "the-desktop-database:" + PLATFORM;\n`);
  write("src/crossing.ts", `import { where } from "./server/db/client";\nimport { PLATFORM } from "./lib/platform";\nconsole.log(where, PLATFORM);\n`);
  const missedPlatform = (): Plugin => ({ name: "missed-platform", enforce: "pre", resolveId: (source) => (source === "web-platform-directly" ? join(root, "src/lib/platform.ts") : null) });
  // A script beside a swapped module, with its name and another extension; and imports with a fragment (#…).
  write("src/lib/platform.tsx", `export const PLATFORM = "web-platform-sibling";\n`);
  write("src/sibling.ts", `import { PLATFORM } from "./lib/platform";\nimport { PLATFORM as SIBLING } from "./lib/platform.tsx";\nconsole.log(PLATFORM, SIBLING);\n`);
  write("src/fragment.ts", `import { where } from "./server/db/client";\nimport { where as again } from "./server/db/client.ts#frag";\nconsole.log(where, again);\n`);
  write("src/fragment-twice.ts", `import { where } from "./server/db/client";\nimport { other } from "./server/db/other";\nimport { other as again } from "./server/db/other.ts#frag";\nconsole.log(where, other, again);\n`);
  // The swapped module's source referenced as an asset, from the page and from a worker.
  write("src/asset-of-original.ts", `import { where } from "./server/db/client";\nconsole.log(where, new URL("./server/db/client.ts", import.meta.url).href);\n`);
  write("src/workers/asset-of-original.ts", `self.postMessage(new URL("../server/db/client.ts", import.meta.url).href);\n`);
  // Workers that reach the swapped module by other spellings: a sibling, a fragment, a link the build keeps.
  write("src/workers/reaches-sibling.ts", `import { PLATFORM } from "../lib/platform.tsx";\nself.postMessage(PLATFORM);\n`);
  write("src/workers/reaches-db-fragment.ts", `import { where } from "../server/db/client.ts#frag";\nself.postMessage(where);\n`);
  write("src/workers/reaches-db-via-link.ts", `import { where } from "../linked-db/client";\nself.postMessage(where);\n`);
  for (const worker of ["asset-of-original", "reaches-sibling", "reaches-db-fragment", "reaches-db-via-link"]) {
    write(`src/starts-${worker}.ts`, `import { where } from "./server/db/client";\nimport { PLATFORM } from "./lib/platform";\nconsole.log(where, PLATFORM);\nnew Worker(new URL("./workers/${worker}.ts", import.meta.url), { type: "module" });\n`);
  }

  /** Builds an entry (src/main.ts by default) with the given swaps, and the worker check as vite.config.ts sets it. */
  async function bundle(
    swaps: Record<string, string>,
    options: Parameters<typeof platformSwap>[1] = {},
    build_: { entry?: string; preserveSymlinks?: boolean; before?: Plugin[]; assetsInlineLimit?: number | ((file: string, content: Buffer) => boolean | undefined) } = {},
  ) {
    const result = await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [...(build_.before ?? []), platformSwap(swaps, options)],
      resolve: { preserveSymlinks: build_.preserveSymlinks ?? false },
      worker: { format: "es", plugins: () => [noSwappedModules(swaps)] },
      build: {
        write: false,
        outDir: join(root, "dist"),
        rolldownOptions: { input: join(root, build_.entry ?? "src/main.ts") },
        ...(build_.assetsInlineLimit === undefined ? {} : { assetsInlineLimit: build_.assetsInlineLimit }),
      },
    });
    return (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : []));
  }
  const chunksOf = async (...args: Parameters<typeof bundle>) => (await bundle(...args)).flatMap((o) => (o.type === "chunk" ? [o] : []));
  const at = (path: string) => idPath(join(root, path));
  const DB_SWAP = () => ({ [at("src/server/db/client")]: at("platform/db-client.ts") });
  const PLATFORM_SWAP = () => ({ [at("src/lib/platform")]: at("platform/platform.ts") });
  const codeOf = async (...args: Parameters<typeof bundle>) => (await chunksOf(...args)).map((c) => c.code).join("\n");

  it("ships the adapter for every import of the swapped module, and one copy of it", async () => {
    const chunks = await chunksOf(DB_SWAP());
    const code = chunks.map((c) => c.code).join("\n");
    expect(code).toContain("the-desktop-database");
    expect(code).not.toContain("the-web-database");
    expect(code.split("one-adapter").length - 1).toBe(1);
    expect(chunks.flatMap((c) => Object.keys(c.modules)).filter((m) => m.endsWith("db-client.ts"))).toHaveLength(1);
  });

  it("fails when a swap matches no import", async () => {
    await expect(chunksOf({ [at("src/server/db/client")]: at("platform/db-client.ts"), [at("src/server/db/unused")]: at("platform/db-client.ts") })).rejects.toThrow(/db\/unused"\], which the desktop replaces .*the swap is stale/);
  });

  it("passes when the swap that matches no import is standing", async () => {
    const chunks = await chunksOf({ [at("src/server/db/client")]: at("platform/db-client.ts"), [at("src/server/db/unused")]: at("platform/db-client.ts") }, { standing: { [at("src/server/db/unused")]: "for later importers" } });
    expect(chunks.map((c) => c.code).join("\n")).toContain("the-desktop-database");
  });

  it("fails when a swap's module is gone", async () => {
    await expect(chunksOf({ [at("src/server/db/client")]: at("platform/db-client.ts"), [at("src/server/db/gone")]: at("platform/db-client.ts") })).rejects.toThrow(/db\/gone, which the desktop replaces .* does not resolve/);
  });

  /** Starts a development server with the swaps, as `vite` does, and runs `check` with it. */
  async function serve(swaps: Record<string, string>, check: (server: ViteDevServer) => Promise<void> = async () => {}) {
    const server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      appType: "custom",
      plugins: [platformSwap(swaps)],
      server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    });
    try {
      await server.environments.client.pluginContainer.buildStart({});
      await check(server);
    } finally {
      await server.close();
    }
  }

  it("swaps under the development server too, whose check does not swap the modules it checks", async () => {
    await serve({ [at("src/server/db/client")]: at("platform/db-client.ts") }, async (server) => {
      const page = await server.transformRequest("/src/pages/page.ts");
      expect(page?.code).toContain("/platform/db-client.ts");
      expect(page?.code).not.toContain("/src/server/db/client.ts");
    });
  });

  it("checks the swaps when the development server starts", async () => {
    await expect(serve({ [at("src/server/db/client")]: at("platform/db-client.ts"), [at("src/server/db/gone")]: at("platform/db-client.ts") })).rejects.toThrow(
      /db\/gone, which the desktop replaces .* does not resolve/,
    );
  });

  it("applies when the swaps are written through a link: a swap is the file its path resolves to", async () => {
    symlinkSync(root, `${root}-link`, process.platform === "win32" ? "junction" : "dir");
    try {
      const linked = (path: string) => idPath(join(`${root}-link`, path));
      const code = (await chunksOf({ [linked("src/server/db/client")]: linked("platform/db-client.ts") })).map((c) => c.code).join("\n");
      expect(code).toContain("the-desktop-database");
      expect(code).not.toContain("the-web-database");
    } finally {
      rmSync(`${root}-link`, { force: true });
    }
  });

  it("swaps an import whose id the build spells through a link, as the same file", async () => {
    const chunks = await chunksOf(DB_SWAP(), {}, { entry: "src/via-link.ts", preserveSymlinks: true });
    const code = chunks.map((c) => c.code).join("\n");
    expect(code).toContain("the-desktop-database");
    expect(code).not.toContain("the-web-database");
  });

  it("fails a build that holds one file under two ids", async () => {
    await expect(chunksOf(DB_SWAP(), {}, { entry: "src/via-link-twice.ts", preserveSymlinks: true })).rejects.toThrow(/linked-db\/other\.ts.*server\/db\/other\.ts|server\/db\/other\.ts.*linked-db\/other\.ts/);
    await expect(chunksOf(DB_SWAP(), {}, { entry: "src/via-link-twice.ts", preserveSymlinks: true })).rejects.toThrow(/one file under two ids/);
  });

  it("fails a build in which an import reaches the swapped module by a route the swap misses", async () => {
    await expect(chunksOf(DB_SWAP(), {}, { entry: "src/missed-route.ts", before: [missedRoute()] })).rejects.toThrow(/the web's module ships in place of the desktop's: .*db\/client, imported by .*missed-route\.ts/);
  });

  it("fails when a worker reaches a swapped module, which no swap replaces in a worker", async () => {
    await expect(bundle(DB_SWAP(), {}, { entry: "src/starts-reaches-db.ts" })).rejects.toThrow(/a worker bundle reaches \[".*src\/server\/db\/client\.ts"\], which the desktop replaces/);
  });

  it("builds a worker that reaches no swapped module", async () => {
    const outputs = await bundle(DB_SWAP(), {}, { entry: "src/starts-plain.ts" });
    const assets = outputs.flatMap((o) => (o.type === "asset" ? [typeof o.source === "string" ? o.source : new TextDecoder().decode(o.source)] : []));
    expect(assets.join("\n")).toContain("one-other-module");
  });

  it("gives a replacement's import of another swap's module that swap's replacement", async () => {
    const code = await codeOf({ [at("src/server/db/client")]: at("platform/db-client-crossing.ts"), ...PLATFORM_SWAP() }, {}, { entry: "src/crossing.ts" });
    expect(code).toContain("the-desktop-database:");
    expect(code).toContain("desktop-platform-module");
    expect(code).not.toContain("web-platform-module");
  });

  it("fails a build in which a replacement reaches another swap's module by a route the swap misses", async () => {
    await expect(codeOf({ [at("src/server/db/client")]: at("platform/db-client-missed.ts"), ...PLATFORM_SWAP() }, {}, { entry: "src/crossing.ts", before: [missedPlatform()] })).rejects.toThrow(
      /the web's module ships in place of the desktop's: .*lib\/platform, imported by .*platform\/db-client-missed\.ts/,
    );
  });

  it("swaps a script beside the swapped module, with its name and another extension", async () => {
    const code = await codeOf(PLATFORM_SWAP(), {}, { entry: "src/sibling.ts" });
    expect(code).toContain("desktop-platform-module");
    expect(code).not.toContain("web-platform-sibling");
    expect(code).not.toContain("web-platform-module");
  });

  it("swaps an import whose id ends in a fragment (#…), as the file Vite loads for it", async () => {
    const code = await codeOf(DB_SWAP(), {}, { entry: "src/fragment.ts" });
    expect(code).toContain("the-desktop-database");
    expect(code).not.toContain("the-web-database");
  });

  it("fails a build that holds one file under a second id that only adds a fragment", async () => {
    await expect(codeOf(DB_SWAP(), {}, { entry: "src/fragment-twice.ts" })).rejects.toThrow(/server\/db\/other\.ts#frag.*one file under two ids/);
  });

  it("fails a build that ships a swapped module's source as an asset, from the page or from a worker", async () => {
    await expect(bundle(DB_SWAP(), {}, { entry: "src/asset-of-original.ts" })).rejects.toThrow(new RegExp(String.raw`assets/client-.*\.ts is \[".*${fileNamed("src/server/db/client.ts")}"\], which the desktop replaces .* as a file`));
    await expect(bundle({ ...DB_SWAP(), ...PLATFORM_SWAP() }, {}, { entry: "src/starts-asset-of-original.ts" })).rejects.toThrow(new RegExp(String.raw`a worker bundle holds \[".*${fileNamed("src/server/db/client.ts")}"\] as a file`));
  });

  it("keeps the inline limit a config sets, for every file but a script, which stays a file", async () => {
    write("src/note.txt", "a small note\n");
    write("src/asset-note.ts", `import { where } from "./server/db/client";\nconsole.log(where, new URL("./note.txt", import.meta.url).href);\n`);
    const kept = await bundle(DB_SWAP(), {}, { entry: "src/asset-note.ts", assetsInlineLimit: 0 });
    expect(kept.some((o) => o.type === "asset" && o.originalFileNames.includes("src/note.txt"))).toBe(true);
    await expect(bundle(DB_SWAP(), {}, { entry: "src/asset-of-original.ts", assetsInlineLimit: () => true })).rejects.toThrow(/assets\/client-.*\.ts is .*, which the desktop replaces .* as a file/);
  });

  it("fails when a worker reaches a swapped module by another spelling: a sibling, a fragment, a link the build keeps", async () => {
    const swaps = { ...DB_SWAP(), ...PLATFORM_SWAP() };
    await expect(bundle(swaps, {}, { entry: "src/starts-reaches-sibling.ts" })).rejects.toThrow(/a worker bundle reaches \[".*src\/lib\/platform\.tsx"\], which the desktop replaces/);
    await expect(bundle(swaps, {}, { entry: "src/starts-reaches-db-fragment.ts" })).rejects.toThrow(/a worker bundle reaches \[".*src\/server\/db\/client\.ts#frag"\], which the desktop replaces/);
    await expect(bundle(swaps, {}, { entry: "src/starts-reaches-db-via-link.ts", preserveSymlinks: true })).rejects.toThrow(/a worker bundle reaches \[".*src\/linked-db\/client\.ts"\], which the desktop replaces/);
  });

  it("swaps in a project under a folder whose name holds a '#', which Vite builds as it is", async () => {
    const hashed = join(root, "C#work");
    const put = (path: string, text: string) => {
      mkdirSync(dirname(join(hashed, path)), { recursive: true });
      writeFileSync(join(hashed, path), text);
    };
    put("src/server/db/client.ts", `export const where = "the-web-database";\n`);
    put("src/lib/platform.ts", `export const PLATFORM = "web-platform-module";\n`);
    put("platform/db-client.ts", `export const where = "the-desktop-database";\n`);
    put("platform/platform.ts", `export const PLATFORM = "desktop-platform-module";\n`);
    put("src/main.ts", `import { where } from "./server/db/client";\nimport { PLATFORM } from "./lib/platform";\nconsole.log(where, PLATFORM);\n`);
    const of = (path: string) => idPath(join(hashed, path));
    const swaps = { [of("src/server/db/client")]: of("platform/db-client.ts"), [of("src/lib/platform")]: of("platform/platform.ts") };
    const result = await build({
      root: hashed,
      configFile: false,
      logLevel: "silent",
      plugins: [platformSwap(swaps)],
      build: { write: false, outDir: join(hashed, "dist"), rolldownOptions: { input: join(hashed, "src/main.ts") } },
    });
    const code = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : [])).flatMap((o) => (o.type === "chunk" ? [o.code] : [])).join("\n");
    expect(code).toContain("the-desktop-database");
    expect(code).toContain("desktop-platform-module");
    expect(code).not.toContain("the-web-database");
    expect(code).not.toContain("web-platform-module");
  });

  it("fails the build when two swaps, one written through a link, resolve to one file", async () => {
    await expect(chunksOf({ ...DB_SWAP(), [at("src/linked-db/client")]: at("platform/platform.ts") })).rejects.toThrow(/db\/client and .*linked-db\/client, which the desktop replaces .* resolve to one file/);
  });
});
