import { describe, expect, it } from "vitest";
import { importMetaReads, pageReads, valueImports } from "./source-scan.ts";

/*
  The source checks fire on what they look for, and only on code: the tests that use them
  (src/platform/start-inputs.test.ts, build/config.test.ts) pass because the code is clean, not
  because the check cannot see.
*/

describe("valueImports", () => {
  it("lists what a module loads when it runs, and leaves out what is erased", () => {
    const text = `
      import a from "static-default";
      import { b } from "static-named";
      import * as c from "static-namespace";
      import "side-effect";
      import type { D } from "type-only";
      import type * as E from "type-namespace";
      import { type F } from "inline-type";
      export * from "re-export-all";
      export { g } from "re-export-named";
      export type { H } from "type-re-export";
      type I = typeof import("type-query");
      // import j from "in-a-comment";
      const k = "import l from 'in-a-string'";
      async function m(name: string) {
        await import("dynamic");
        await import(name);
      }
    `;
    expect(valueImports(text)).toEqual(["static-default", "static-named", "static-namespace", "side-effect", "inline-type", "re-export-all", "re-export-named", "dynamic", "(computed, line 17)"]);
  });
});

describe("pageReads", () => {
  it("finds the address, the history and the window's state, read in any way", () => {
    const text = [
      "const a = new URLSearchParams(window.location.search);",
      "const b = location.href;",
      "const c = globalThis.thing;",
      "const d = self.origin;",
      "history.back();",
      "localStorage.getItem('k');",
      "const e = document.URL + document.referrer + document.location;",
      "const f = { location };",
    ].join("\n");
    expect(pageReads(text)).toEqual([
      "URLSearchParams (line 1)",
      "window (line 1)",
      "location (line 2)",
      "globalThis (line 3)",
      "self (line 4)",
      "history (line 5)",
      "localStorage (line 6)",
      "document.URL (line 7)",
      "document.referrer (line 7)",
      "document.location (line 7)",
      "location (line 8)",
    ]);
  });

  it("finds the test hooks by name, as a property or in text", () => {
    const text = ["(x as { __desktopDb: unknown }).__desktopDb = 1;", 'const name = "__desktopBoot";', "const t = `__desktop${'Router'}`;"].join("\n");
    expect(pageReads(text)).toEqual(['__desktopDb (line 1)', "__desktopDb (line 1)", '"__desktop" in text (line 2)', '"__desktop" in text (line 3)']);
  });

  it("passes code that only names properties of its own, comments and the rest of document", () => {
    const text = [
      "// window.location, URLSearchParams and __desktopDb, in a comment",
      "/* history and self, in another */",
      "const prepared = { location: 1, window: 2 };",
      "const read = prepared.location + prepared.window;",
      "interface Shape { location: string; history(): void }",
      'document.getElementById("app");',
      "document.body.textContent = 'x';",
      "performance.now();",
    ].join("\n");
    expect(pageReads(text)).toEqual([]);
  });
});

describe("importMetaReads", () => {
  it("names each property of import.meta read, however it is read", () => {
    const text = [
      'const worker = new URL("./w.ts", import.meta.url);',
      'const pages = import.meta.glob("./p/*.ts");',
      "const mode = import.meta.env.MODE;",
      'const computed = import.meta["env"];',
      "const { env } = import.meta;",
      "// import.meta.env in a comment",
      'const text = "import.meta.env in a string";',
    ].join("\n");
    expect(importMetaReads(text)).toEqual(["url", "glob", "env", "[env]", "(whole)"]);
  });
});
