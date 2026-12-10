import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build, type Rolldown } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chunkGroups, GROUP_MAX_SIZE, groupTests, pageChunking, workerChunking } from "./chunks.ts";
import { idPath, realDir } from "./paths.ts";

/*
  How the desktop's scripts are grouped into files (build/chunks.ts): which modules each group takes,
  by their path on either host's rules; and, in a real build of a small app laid out like the desktop
  (an entry with its globals, member pages, Admin Mode's page and component, a package loaded on
  demand, a worker that imports on demand), that the files hold what the groups say and that every
  module's body still runs when it is first imported, in the source's order.
*/

describe("which modules each group takes", () => {
  const posix = groupTests({ webSrc: "/repo/src", desktopSrc: "/repo/apps/desktop/src", windows: false });
  const windows = groupTests({ webSrc: "C:/Users/dev/uniiverse/src", desktopSrc: "C:/Users/dev/uniiverse/apps/desktop/src", windows: true });

  it("admin: Admin Mode's pages, layouts and components, and nothing beside them", () => {
    expect(posix.inAdmin("/repo/src/app/(admin)/admin/data/page.tsx")).toBe(true);
    expect(posix.inAdmin("/repo/src/app/(admin)/layout.tsx")).toBe(true);
    expect(posix.inAdmin("/repo/src/components/admin/erasure-records.tsx")).toBe(true);
    expect(posix.inAdmin("/repo/src/app/(app)/team/page.tsx")).toBe(false);
    expect(posix.inAdmin("/repo/src/components/administration.tsx")).toBe(false);
    expect(posix.inAdmin("/repo/src/components/admin-tools/a.tsx")).toBe(false);
    expect(posix.inAdmin("/repo/src/app/(admin)-old/page.tsx")).toBe(false);
    expect(posix.inAdmin("/repo/apps/desktop/src/app/(admin)/page.tsx")).toBe(false);
  });

  it("pages: the web's src/ and the desktop's own src/, not the build's files or a folder that starts alike", () => {
    expect(posix.inSrc("/repo/src/lib/format.ts")).toBe(true);
    expect(posix.inSrc("/repo/src/app/(admin)/admin/page.tsx")).toBe(true);
    expect(posix.inSrc("/repo/apps/desktop/src/platform/start.ts")).toBe(true);
    expect(posix.inSrc("/repo/apps/desktop/build/chunks.ts")).toBe(false);
    expect(posix.inSrc("/repo/srcs/lib/format.ts")).toBe(false);
    expect(posix.inSrc("/repo/node_modules/react/index.js")).toBe(false);
  });

  it("lazy-vendor: an installed package, wherever its store lies", () => {
    expect(posix.inNodeModules("/home/dev/uniiverse/node_modules/.pnpm/react@19.3.1/node_modules/react/index.js")).toBe(true);
    expect(posix.inNodeModules("/repo/apps/desktop/node_modules/@electric-sql/pglite/dist/fs/opfs-ahp.js")).toBe(true);
    expect(posix.inNodeModules("/repo/src/node_modules-notes.ts")).toBe(false);
    expect(posix.inNodeModules("/repo/src/lib/format.ts")).toBe(false);
  });

  it("a virtual module is in no group's folder", () => {
    for (const id of ["\0vite/preload-helper.js", "virtual:rolldown/runtime.js", "__vite-browser-external"]) {
      expect([posix.inAdmin(id), posix.inSrc(id), posix.inNodeModules(id)], id).toEqual([false, false, false]);
    }
  });

  it("on POSIX, case counts", () => {
    expect(posix.inSrc("/Repo/SRC/lib/format.ts")).toBe(false);
    expect(posix.inNodeModules("/repo/Node_Modules/react/index.js")).toBe(false);
  });

  it("on Windows, an id with either separator and in any case lands in the same group", () => {
    expect(windows.inAdmin("C:\\Users\\dev\\uniiverse\\src\\app\\(admin)\\admin\\data\\page.tsx")).toBe(true);
    expect(windows.inAdmin("c:/users/DEV/uniiverse/SRC/components/Admin/erasure-records.tsx")).toBe(true);
    expect(windows.inAdmin("C:/Users/dev/uniiverse/src/app/(app)/team/page.tsx")).toBe(false);
    expect(windows.inSrc("C:\\Users\\dev\\uniiverse\\apps\\desktop\\src\\main.tsx")).toBe(true);
    expect(windows.inSrc("c:\\users\\dev\\uniiverse\\src\\lib\\format.ts")).toBe(true);
    expect(windows.inSrc("D:/Users/dev/uniiverse/src/lib/format.ts")).toBe(false);
    expect(windows.inNodeModules("C:\\Users\\dev\\uniiverse\\node_modules\\.pnpm\\react@19.3.1\\node_modules\\react\\index.js")).toBe(true);
    expect(windows.inNodeModules("C:/Users/dev/uniiverse/Node_Modules/react/index.js")).toBe(true);
  });
});

describe("the groups", () => {
  const groups = chunkGroups({ webSrc: "/repo/src", desktopSrc: "/repo/apps/desktop/src", windows: false });

  it("are app, admin, pages and lazy-vendor, highest priority first", () => {
    expect(groups.map((group) => group.name)).toEqual(["app", "admin", "pages", "lazy-vendor"]);
    const priorities = groups.map((group) => group.priority ?? 0);
    expect(priorities).toEqual([...priorities].sort((a, b) => b - a));
    expect(new Set(priorities).size).toBe(groups.length);
  });

  it("app takes every module the start loads, whatever its folder", () => {
    expect(groups[0]).toEqual({ name: "app", tags: ["$initial"], priority: 40 });
  });

  it("admin takes only its own modules, not what they import; the later groups split at about 1 MiB of source", () => {
    const [, admin, pages, vendor] = groups;
    expect(admin).toMatchObject({ includeDependenciesRecursively: false, maxSize: GROUP_MAX_SIZE });
    expect(pages?.includeDependenciesRecursively).toBeUndefined();
    expect(pages?.maxSize).toBe(GROUP_MAX_SIZE);
    expect(vendor?.maxSize).toBe(GROUP_MAX_SIZE);
    expect(GROUP_MAX_SIZE).toBe(1_048_576);
  });

  it("the page build keeps the source's execution order; the worker's writes one file", () => {
    expect(pageChunking({ webSrc: "/repo/src", desktopSrc: "/repo/apps/desktop/src" })).toMatchObject({ strictExecutionOrder: true, codeSplitting: { groups: expect.any(Array) } });
    expect(workerChunking()).toEqual({ codeSplitting: false });
  });
});

/** A small app laid out like the desktop: its own src/ beside the web's, and a package. */
const root = realDir(mkdtempSync(join(tmpdir(), "desktop-chunks-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const dist = join(root, "dist");
const webSrc = idPath(join(root, "web", "src"));
const desktopSrc = idPath(join(root, "desktop", "src"));
/** What each module's body logs when it runs, on a global of the fixture's own. */
const LOG = "__desktopChunksFixtureLog";

function write(file: string, text: string) {
  mkdirSync(join(root, file, ".."), { recursive: true });
  writeFileSync(join(root, file), text);
}

const ran = (name: string) => `(globalThis as unknown as Record<string, string[]>)["${LOG}"]!.push(${JSON.stringify(name)});\n`;
write("desktop/src/globals.ts", `(globalThis as unknown as Record<string, string[]>)["${LOG}"] = ["globals"];\n`);
write("desktop/src/shell.ts", `${ran("shell")}export const shell = "shell";\n`);
write(
  "desktop/src/main.ts",
  [
    'import "./globals";',
    'import { shell } from "./shell";',
    "(globalThis as Record<string, unknown>).__desktopChunksFixture = {",
    "  shell,",
    '  team: () => import("../../web/src/app/(app)/team/page"),',
    '  players: () => import("../../web/src/app/(app)/players/page"),',
    '  admin: () => import("../../web/src/app/(admin)/admin/page"),',
    '  lazyPackage: () => import("fixture-lazy"),',
    '  startWorker: () => new Worker(new URL("./db.worker.ts", import.meta.url), { type: "module" }),',
    "};",
    "",
  ].join("\n"),
);
write("web/src/components/card.ts", `${ran("card")}export const card = (name: string) => "card:" + name;\n`);
write("web/src/components/admin/panel.ts", `${ran("panel")}export const panel = "panel";\n`);
write("web/src/app/(app)/team/page.ts", `import { card } from "../../../components/card";\n${ran("team")}export const team = card("team");\n`);
write("web/src/app/(app)/players/page.ts", `${ran("players")}export const players = "players";\n`);
write("web/src/app/(admin)/admin/page.ts", `import { card } from "../../../components/card";\nimport { panel } from "../../../components/admin/panel";\n${ran("admin")}export const admin = card("admin") + panel;\n`);
write("node_modules/fixture-lazy/package.json", JSON.stringify({ name: "fixture-lazy", type: "module", main: "index.js" }));
write("node_modules/fixture-lazy/index.js", `globalThis["${LOG}"].push("fixture-lazy");\nexport const lazy = "fixture-lazy";\n`);
write("desktop/src/db.worker.ts", 'self.onmessage = async () => {\n  const { late } = await import("./worker-late");\n  postMessage(late);\n};\n');
write("desktop/src/worker-late.ts", 'export const late = "worker-late-module";\n');

/** Long enough for Vite to build the fixture on a busy machine. */
const BUILDS = 60_000;

describe("a build with the groups", () => {
  let chunks: Rolldown.OutputChunk[];
  /** The chunk that holds a module of the fixture, by its path from the root. */
  const holding = (file: string) => {
    const id = idPath(join(root, file));
    const found = chunks.filter((chunk) => chunk.moduleIds.some((moduleId) => idPath(moduleId).toLowerCase() === id.toLowerCase()));
    expect(found, file).toHaveLength(1);
    return found[0]!;
  };
  /** The fixture's modules a chunk holds, by their path from the root. */
  const fixtureModules = (chunk: Rolldown.OutputChunk) =>
    chunk.moduleIds
      .map((id) => idPath(id))
      .filter((id) => id.toLowerCase().startsWith(`${idPath(root).toLowerCase()}/`))
      .map((id) => id.slice(idPath(root).length + 1))
      .sort();

  beforeAll(async () => {
    const result = await build({
      root,
      configFile: false,
      logLevel: "silent",
      publicDir: false,
      worker: { format: "es", rolldownOptions: { output: workerChunking() } },
      build: {
        outDir: dist,
        emptyOutDir: true,
        minify: false,
        modulePreload: false,
        target: "es2022",
        rolldownOptions: { input: join(root, "desktop", "src", "main.ts"), output: pageChunking({ webSrc, desktopSrc }) },
      },
    });
    const outputs = Array.isArray(result) ? result : [result];
    chunks = outputs.flatMap((output) => ("output" in output ? output.output : [])).flatMap((file) => (file.type === "chunk" ? [file] : []));
  }, BUILDS);

  it("app holds the start's modules, and no page", () => {
    const app = holding("desktop/src/shell.ts");
    expect(fixtureModules(app)).toEqual(["desktop/src/globals.ts", "desktop/src/main.ts", "desktop/src/shell.ts"]);
  });

  it("admin holds Admin Mode's page and component alone: the card it shares with a member's page is not in it", () => {
    const admin = holding("web/src/app/(admin)/admin/page.ts");
    expect(admin.name).toBe("admin");
    expect(fixtureModules(admin)).toEqual(["web/src/app/(admin)/admin/page.ts", "web/src/components/admin/panel.ts"]);
  });

  it("pages holds the member's pages and what they share; a member's page needs no admin file", () => {
    const pages = holding("web/src/app/(app)/team/page.ts");
    expect(pages.name).toBe("pages");
    expect(fixtureModules(pages)).toEqual(["web/src/app/(app)/players/page.ts", "web/src/app/(app)/team/page.ts", "web/src/components/card.ts"]);
    const admin = holding("web/src/app/(admin)/admin/page.ts");
    expect([...pages.imports, ...pages.dynamicImports]).not.toContain(admin.fileName);
  });

  it("lazy-vendor holds the package loaded on demand", () => {
    const vendor = holding("node_modules/fixture-lazy/index.js");
    expect(vendor.name).toBe("lazy-vendor");
    expect(fixtureModules(vendor)).toEqual(["node_modules/fixture-lazy/index.js"]);
  });

  it("the worker is one file, its import on demand inside it", () => {
    const scripts = readdirSync(join(dist, "assets")).filter((file) => file.endsWith(".js"));
    const holdingLate = scripts.filter((file) => readFileSync(join(dist, "assets", file), "utf8").includes("worker-late-module"));
    expect(holdingLate).toHaveLength(1);
    expect(holdingLate[0]).toMatch(/^db\.worker-[\w-]+\.js$/);
    expect(chunks.some((chunk) => chunk.fileName.includes("worker-late"))).toBe(false);
  });

  it("runs each module's body when it is first imported, in the source's order, whichever file holds it", async () => {
    const entry = chunks.find((chunk) => chunk.isEntry)!;
    const log = () => [...((globalThis as unknown as Record<string, string[]>)[LOG] ?? [])];
    const app = () => (globalThis as unknown as { __desktopChunksFixture: Record<string, () => Promise<unknown>> }).__desktopChunksFixture;
    await import(/* @vite-ignore */ pathToFileURL(join(dist, entry.fileName)).href);
    // The globals first, then the shell: the start's own order.
    expect(log()).toEqual(["globals", "shell"]);
    // The team page's file also holds the players page: its body waits until it is imported.
    await app().team!();
    expect(log()).toEqual(["globals", "shell", "card", "team"]);
    await app().players!();
    expect(log()).toEqual(["globals", "shell", "card", "team", "players"]);
    // The card already ran, so Admin Mode's page runs only its own modules.
    await app().admin!();
    expect(log()).toEqual(["globals", "shell", "card", "team", "players", "panel", "admin"]);
    await app().lazyPackage!();
    expect(log()).toEqual(["globals", "shell", "card", "team", "players", "panel", "admin", "fixture-lazy"]);
  }, BUILDS);
});
