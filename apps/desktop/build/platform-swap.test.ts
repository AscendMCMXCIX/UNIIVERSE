import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { build, createServer, type Plugin, type ViteDevServer } from "vite";
import { afterAll, describe, expect, it } from "vitest";
import { idPath, realDir } from "./paths";
import { platformSwap } from "./platform-swap";

/*
  The platform seams (build/platform-swap.ts): an import of a swapped module gets the desktop's
  adapter, on Windows as on POSIX, and a swap that cannot apply, or never does, fails the build.
*/

type ResolvedId = { id: string; external?: boolean };
type Resolve = (source: string, importer?: string) => ResolvedId | null;

/** The plugin context the hooks use: the build's resolver (here a table) and its error, which throws. */
function contextFor(resolve: Resolve) {
  return {
    resolve: async (source: string, importer?: string) => resolve(source, importer),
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
    expect(await swap.resolveId.call(context, "./other", "C:/repo/src/server/db/index.ts", {})).toBeNull();
  });

  it("leaves a replacement's own imports alone, whichever way its id is written", async () => {
    const swap = windowsSwap();
    const context = contextFor(windowsResolver);
    expect(await swap.resolveId.call(context, "@/server/db/client", "C:/repo/apps/desktop/src/platform/db-client.ts", {})).toBeNull();
    expect(await swap.resolveId.call(context, "@/server/db/client", "c:\\repo\\apps\\desktop\\src\\platform\\db-client.ts?v=1", {})).toBeNull();
  });

  it("fails the build when its module does not resolve", async () => {
    const swap = windowsSwap();
    const context = contextFor((source) => (source === WEB_DB ? null : windowsResolver(source)));
    await expect(swap.buildStart.call(context)).rejects.toThrow(/db\\client, which the desktop replaces .* does not resolve/);
  });

  it("fails the build when its module resolves to another path than the swap's", async () => {
    const swap = windowsSwap();
    const context = contextFor((source) => (source === WEB_DB ? { id: "D:/elsewhere/src/server/db/client.ts" } : windowsResolver(source)));
    await expect(swap.buildStart.call(context)).rejects.toThrow(/resolves to D:\/elsewhere\/src\/server\/db\/client\.ts: the swap's path does not match/);
  });

  it("fails the build when its replacement does not resolve", async () => {
    const swap = windowsSwap();
    const context = contextFor((source) => (source === DESKTOP_FLAG ? null : windowsResolver(source)));
    await expect(swap.buildStart.call(context)).rejects.toThrow(/platform\.ts, the desktop's replacement for .* does not resolve/);
  });

  it("fails a build in which it matched no import, unless it is standing", async () => {
    const context = contextFor(windowsResolver);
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

  it("refuses a standing swap that is not a swap", () => {
    expect(() => windowsSwap({ "C:/repo/src/server/jobs/background": "a reason" })).toThrow(/are not swaps/);
  });
});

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

  /** Builds src/main.ts with the given swaps, written from `base` (the build's directory by default). */
  async function bundle(swaps: Record<string, string>, options: Parameters<typeof platformSwap>[1] = {}) {
    const result = await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [platformSwap(swaps, options)],
      build: { write: false, outDir: join(root, "dist"), rolldownOptions: { input: join(root, "src/main.ts") } },
    });
    const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : []));
    return outputs.flatMap((o) => (o.type === "chunk" ? [o] : []));
  }
  const at = (path: string) => idPath(join(root, path));

  it("ships the adapter for every import of the swapped module, and one copy of it", async () => {
    const chunks = await bundle({ [at("src/server/db/client")]: at("platform/db-client.ts") });
    const code = chunks.map((c) => c.code).join("\n");
    expect(code).toContain("the-desktop-database");
    expect(code).not.toContain("the-web-database");
    expect(code.split("one-adapter").length - 1).toBe(1);
    expect(chunks.flatMap((c) => Object.keys(c.modules)).filter((m) => m.endsWith("db-client.ts"))).toHaveLength(1);
  });

  it("fails when a swap matches no import", async () => {
    await expect(bundle({ [at("src/server/db/client")]: at("platform/db-client.ts"), [at("src/server/db/unused")]: at("platform/db-client.ts") })).rejects.toThrow(/db\/unused"\], which the desktop replaces .*the swap is stale/);
  });

  it("passes when the swap that matches no import is standing", async () => {
    const chunks = await bundle({ [at("src/server/db/client")]: at("platform/db-client.ts"), [at("src/server/db/unused")]: at("platform/db-client.ts") }, { standing: { [at("src/server/db/unused")]: "for later importers" } });
    expect(chunks.map((c) => c.code).join("\n")).toContain("the-desktop-database");
  });

  it("fails when a swap's module is gone", async () => {
    await expect(bundle({ [at("src/server/db/client")]: at("platform/db-client.ts"), [at("src/server/db/gone")]: at("platform/db-client.ts") })).rejects.toThrow(/db\/gone, which the desktop replaces .* does not resolve/);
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

  it("fails when the swaps are written through a link the build resolves", async () => {
    symlinkSync(root, `${root}-link`, process.platform === "win32" ? "junction" : "dir");
    try {
      const linked = (path: string) => idPath(join(`${root}-link`, path));
      await expect(bundle({ [linked("src/server/db/client")]: linked("platform/db-client.ts") })).rejects.toThrow(/resolves to .*: the swap's path does not match the build's module ids/);
    } finally {
      rmSync(`${root}-link`, { force: true });
    }
  });
});
