import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, type Plugin } from "vite";
import { afterAll, describe, expect, it } from "vitest";
import { realDir } from "./paths.ts";
import { renderCache } from "./render-cache.ts";

/*
  The render cache (build/render-cache.ts): the web's cache() calls are pointed at the desktop's
  per-render cache, here with Windows' rules (on this host, the desktop's real build holds the step),
  and a build that points none fails.
*/

const TARGET = "C:/repo/apps/desktop/src/platform/render-cache.ts";
type Hooks = {
  configResolved: (this: unknown, config: { command: string }) => void;
  buildStart: (this: unknown) => void;
  transform: (this: unknown, code: string, id: string) => { code: string } | null;
  buildEnd: (this: unknown, error?: Error) => void;
};
const hooks = (plugin: Plugin) => plugin as unknown as Hooks;
const context = {
  error(message: string): never {
    throw new Error(message);
  },
};
const windowsStep = () => hooks(renderCache({ root: "C:\\repo\\src", target: TARGET, windows: true }));
const USES_CACHE = `import { cache } from "react";\nexport const getUser = cache(async () => null);\n`;

describe("the render cache, on Windows", () => {
  it("points a module of the web's src/ at the desktop's cache, whichever way its id is written", () => {
    for (const id of ["C:/repo/src/server/auth/session.ts", "c:\\repo\\src\\server\\auth\\session.ts", "C:/repo/src/app/page.tsx?v=1"]) {
      const code = windowsStep().transform.call(context, USES_CACHE, id)?.code;
      expect(code).toContain(`import { cache } from ${JSON.stringify(TARGET)};`);
      expect(code).not.toContain(`from "react"`);
    }
  });

  it("leaves modules outside src/, other files, and modules that do not import cache", () => {
    const step = windowsStep();
    expect(step.transform.call(context, USES_CACHE, "C:/repo/apps/desktop/src/platform/session-state.ts")).toBeNull();
    expect(step.transform.call(context, USES_CACHE, "C:/repo/src-old/server/auth/session.ts")).toBeNull();
    expect(step.transform.call(context, USES_CACHE, "C:/repo/src/app/globals.css")).toBeNull();
    expect(step.transform.call(context, `import { useState } from "react";\n`, "C:/repo/src/components/card.tsx")).toBeNull();
  });

  it("fails a build in which it pointed no module, and only a build", () => {
    const step = windowsStep();
    step.configResolved.call(context, { command: "build" });
    step.buildStart.call(context);
    step.transform.call(context, USES_CACHE, "D:/elsewhere/src/server/auth/session.ts");
    expect(() => step.buildEnd.call(context)).toThrow(/no module inside .* imports cache from react/);
    step.transform.call(context, `import { useState } from "react";\nexport const x = 1;\n`, "C:/repo/src/components/card.tsx");
    step.transform.call(context, `import { cache, Suspense } from "react";\nexport const getUser = cache(async () => null);\n`, "C:/repo/src/server/auth/session.ts");
    expect(() => step.buildEnd.call(context)).toThrow(/no module inside .* imports cache from react/);

    step.transform.call(context, USES_CACHE, "C:/repo/src/server/auth/session.ts");
    expect(() => step.buildEnd.call(context)).not.toThrow();

    const serving = windowsStep();
    serving.configResolved.call(context, { command: "serve" });
    expect(() => serving.buildEnd.call(context)).not.toThrow();
  });
});

describe("the render cache in a build", () => {
  // A module the build reaches through a link from outside the root, and keeps as written.
  const root = realDir(mkdtempSync(join(tmpdir(), "uniiverse-render-cache-")));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "src", "server"), { recursive: true });
  writeFileSync(join(root, "src", "server", "user.ts"), `import { cache } from "react";\nexport const getUser = cache(async () => "a-user");\n`);
  writeFileSync(join(root, "render-cache.ts"), `export function cache<T>(fn: T): T {\n  console.log("the-render-cache");\n  return fn;\n}\n`);
  writeFileSync(join(root, "main.ts"), `import { getUser } from "./linked-src/server/user";\nvoid getUser();\n`);
  symlinkSync(join(root, "src"), join(root, "linked-src"), process.platform === "win32" ? "junction" : "dir");

  it("points a module inside the root by its real path, however the build spells its id", async () => {
    const result = await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [renderCache({ root: join(root, "src"), target: join(root, "render-cache.ts") })],
      resolve: { preserveSymlinks: true },
      build: { write: false, minify: false, outDir: join(root, "dist"), rolldownOptions: { input: join(root, "main.ts") } },
    });
    const chunks = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : [])).flatMap((o) => (o.type === "chunk" ? [o] : []));
    expect(chunks.flatMap((c) => Object.keys(c.modules)).some((m) => m.includes("linked-src"))).toBe(true);
    expect(chunks.map((c) => c.code).join("\n")).toContain("the-render-cache");
  });

  /** Builds an entry with the step over the given root, and returns its code. */
  async function codeOf(stepRoot: string, entry: string) {
    const result = await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [renderCache({ root: stepRoot, target: join(root, "render-cache.ts") })],
      build: { write: false, minify: false, outDir: join(root, "dist"), rolldownOptions: { input: join(root, entry) } },
    });
    return (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : [])).flatMap((o) => (o.type === "chunk" ? [o.code] : [])).join("\n");
  }

  it("places a module inside a root given through a link, by the root's real path", async () => {
    writeFileSync(join(root, "main-real.ts"), `import { getUser } from "./src/server/user";\nvoid getUser();\n`);
    expect(await codeOf(join(root, "linked-src"), "main-real.ts")).toContain("the-render-cache");
  });

  it("points a module imported with a fragment (#…) after its file, the file Vite loads for it", async () => {
    writeFileSync(join(root, "main-fragment.ts"), `import { getUser } from "./src/server/user.ts#frag";\nvoid getUser();\n`);
    expect(await codeOf(join(root, "src"), "main-fragment.ts")).toContain("the-render-cache");
  });
});
