import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, parseAst, transformWithOxc, type Plugin } from "vite";
import { afterAll, describe, expect, it } from "vitest";
import { clientBoundaries } from "./client-boundaries.ts";
import { realDir } from "./paths.ts";

/*
  The client boundary (build/client-boundaries.ts): every export of a "use client" module inside
  the web's src/ or the shims is registered as a client component, here with Windows' rules (on this
  host, the desktop's real build holds the step), and a build that registers none fails.
*/

const MARKER = "C:/repo/apps/desktop/src/platform/client-marker.ts";
type Transformed = { code: string } | null;
type Hooks = {
  configResolved: (this: unknown, config: { command: string }) => void;
  buildStart: (this: unknown) => void;
  transform: (this: unknown, code: string, id: string) => Transformed;
  buildEnd: (this: unknown, error?: Error) => void;
};
const hooks = (plugin: Plugin) => plugin as unknown as Hooks;
const context = {
  parse: parseAst,
  error(message: string): never {
    throw new Error(message);
  },
};

/** The step on Windows: the roots as node:path writes them, the modules' ids as Vite does. */
const windowsStep = () => hooks(clientBoundaries({ roots: ["C:\\repo\\src", "C:\\repo\\apps\\desktop\\src\\shims"], marker: MARKER, windows: true }));

/** Runs the step's transform as the build does: once TypeScript is compiled away. */
async function registered(source: string, id: string, step = windowsStep()): Promise<string | null> {
  const js = (await transformWithOxc(source, id.split("?")[0]!)).code;
  return step.transform.call(context, js, id)?.code ?? null;
}

describe("the client boundary, on Windows", () => {
  it("registers every export of a \"use client\" module inside the roots, whichever way its id is written", async () => {
    const source = `"use client";\nexport function Card() { return null; }\nexport const Row = () => null;\nconst Cell = () => null;\nexport { Cell };\nexport default function Page() { return null; }\n`;
    for (const id of ["C:/repo/src/components/card.tsx", "c:\\repo\\src\\components\\card.tsx", "C:/repo/apps/desktop/src/shims/next-link.tsx?v=2"]) {
      const code = await registered(source, id);
      expect(code).toContain(`import { markClient as __markClient } from ${JSON.stringify(MARKER)};`);
      expect(code).toContain("__markClient(Card, Row, Cell, Page);");
    }
  });

  it("names a default export that is an expression, so it can be registered", async () => {
    const code = await registered(`"use client";\nexport default () => null;\n`, "C:/repo/src/components/anonymous.tsx");
    expect(code).toContain("const __clientDefault = ");
    expect(code).toContain("export default __clientDefault;");
    expect(code).toContain("__markClient(__clientDefault);");
  });

  it("leaves modules outside the roots, in node_modules, or without the directive", async () => {
    const client = `"use client";\nexport function Card() { return null; }\n`;
    expect(await registered(client, "C:/repo/apps/desktop/src/platform/root-layout.tsx")).toBeNull();
    expect(await registered(client, "C:/repo/src-old/components/card.tsx")).toBeNull();
    expect(await registered(client, "C:/repo/src/node_modules/pkg/index.js")).toBeNull();
    expect(await registered(`export function Card() { return null; }\n`, "C:/repo/src/components/card.tsx")).toBeNull();
    expect(await registered(`const a = 1;\n"use client";\nexport function Card() { return null; }\n`, "C:/repo/src/components/card.tsx")).toBeNull();
  });

  it("fails a build in which it registered no module, and only a build", async () => {
    const step = windowsStep();
    step.configResolved.call(context, { command: "build" });
    step.buildStart.call(context);
    await registered(`"use client";\nexport function Card() { return null; }\n`, "D:/elsewhere/src/components/card.tsx", step);
    expect(() => step.buildEnd.call(context)).toThrow(/no "use client" module inside .* was registered/);
    await registered(`export function Card() { return null; }\n`, "C:/repo/src/components/card.tsx", step);
    await registered(`"use client";\nconst Card = () => null;\n`, "C:/repo/src/components/private.tsx", step);
    expect(() => step.buildEnd.call(context)).toThrow(/no "use client" module inside .* was registered/);

    await registered(`"use client";\nexport function Card() { return null; }\n`, "C:/repo/src/components/card.tsx", step);
    expect(() => step.buildEnd.call(context)).not.toThrow();

    const serving = windowsStep();
    serving.configResolved.call(context, { command: "serve" });
    expect(() => serving.buildEnd.call(context)).not.toThrow();
  });

  it("counts afresh in each build", async () => {
    const step = windowsStep();
    step.configResolved.call(context, { command: "build" });
    await registered(`"use client";\nexport function Card() { return null; }\n`, "C:/repo/src/components/card.tsx", step);
    step.buildStart.call(context);
    expect(() => step.buildEnd.call(context)).toThrow(/was registered/);
  });
});

describe("the client boundary in a build", () => {
  // A module the build reaches through a link from outside the roots, and keeps as written.
  const root = realDir(mkdtempSync(join(tmpdir(), "uniiverse-client-boundaries-")));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "src", "components"), { recursive: true });
  writeFileSync(join(root, "src", "components", "card.ts"), `"use client";\nexport function Card() { return "a-client-card"; }\n`);
  writeFileSync(join(root, "marker.ts"), `export function markClient(...components: unknown[]) {\n  (globalThis as { marked?: unknown[] }).marked = components.concat("the-client-marker");\n}\n`);
  writeFileSync(join(root, "main.ts"), `import { Card } from "./linked-src/components/card";\nconsole.log(Card());\n`);
  symlinkSync(join(root, "src"), join(root, "linked-src"), process.platform === "win32" ? "junction" : "dir");

  it("registers a \"use client\" module inside the roots by its real path, however the build spells its id", async () => {
    const result = await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [clientBoundaries({ roots: [join(root, "src")], marker: join(root, "marker.ts") })],
      resolve: { preserveSymlinks: true },
      build: { write: false, minify: false, outDir: join(root, "dist"), rolldownOptions: { input: join(root, "main.ts") } },
    });
    const chunks = (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : [])).flatMap((o) => (o.type === "chunk" ? [o] : []));
    expect(chunks.flatMap((c) => Object.keys(c.modules)).some((m) => m.includes("linked-src"))).toBe(true);
    expect(chunks.map((c) => c.code).join("\n")).toContain("the-client-marker");
  });

  /** Builds an entry with the step over the given roots, and returns its code. */
  async function codeOf(roots: string[], entry: string) {
    const result = await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [clientBoundaries({ roots, marker: join(root, "marker.ts") })],
      build: { write: false, minify: false, outDir: join(root, "dist"), rolldownOptions: { input: join(root, entry) } },
    });
    return (Array.isArray(result) ? result : [result]).flatMap((r) => ("output" in r ? r.output : [])).flatMap((o) => (o.type === "chunk" ? [o.code] : [])).join("\n");
  }

  it("places a module inside a root given through a link, by the root's real path", async () => {
    writeFileSync(join(root, "main-real.ts"), `import { Card } from "./src/components/card";\nconsole.log(Card());\n`);
    expect(await codeOf([join(root, "linked-src")], "main-real.ts")).toContain("the-client-marker");
  });

  it("registers a module imported with a fragment (#…) after its file, the file Vite loads for it", async () => {
    writeFileSync(join(root, "main-fragment.ts"), `import { Card } from "./src/components/card.ts#frag";\nconsole.log(Card());\n`);
    expect(await codeOf([join(root, "src")], "main-fragment.ts")).toContain("the-client-marker");
  });
});
