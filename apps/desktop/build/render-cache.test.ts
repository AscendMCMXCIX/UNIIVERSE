import type { Plugin } from "vite";
import { describe, expect, it } from "vitest";
import { renderCache } from "./render-cache";

/*
  The render cache (build/render-cache.ts): the web's cache() calls are pointed at the desktop's
  per-render cache, on Windows as on POSIX, and a build that points none fails.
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

    step.transform.call(context, USES_CACHE, "C:/repo/src/server/auth/session.ts");
    expect(() => step.buildEnd.call(context)).not.toThrow();

    const serving = windowsStep();
    serving.configResolved.call(context, { command: "serve" });
    expect(() => serving.buildEnd.call(context)).not.toThrow();
  });
});
