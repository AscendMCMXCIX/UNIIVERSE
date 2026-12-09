import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";

const nextCache = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock("next/cache", () => ({ revalidatePath: (...args: unknown[]) => void nextCache.calls.push(args) }));

import { revalidatePath } from "./revalidate";
import { desktopRequest, runAsDesktopRequest } from "./auth/desktop-request";

/*
  The actions revalidate through src/server/revalidate.ts, so a desktop request learns that the
  action changed what pages show and the desktop refreshes its page, as Next refreshes the web's
  (docs/2.0/decisions/0012-desktop-action-call.md).
*/

const SRC = path.resolve(__dirname, "..");

/** Modules allowed to import next/cache's revalidation directly, and why. */
const DIRECT: Record<string, string> = {
  "src/server/revalidate.ts": "the wrapper itself",
  "src/server/global-builds/load.ts": "revalidateTag for the global builds' ingestion route, which no action calls",
};

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return /\.tsx?$/.test(e.name) && !/\.(test|d)\.tsx?$/.test(e.name) ? [p] : [];
  });
}

describe("revalidation", () => {
  beforeEach(() => {
    nextCache.calls.length = 0;
  });

  it("notes, for a desktop request, that the action revalidated, and always revalidates the web's pages", async () => {
    await runAsDesktopRequest("s1.token", async () => {
      expect(desktopRequest()!.revalidated).toBeUndefined();
      revalidatePath("/team", "page");
      expect(desktopRequest()!.revalidated).toBe(true);
    });
    revalidatePath("/settings");
    expect(nextCache.calls).toEqual([["/team", "page"], ["/settings", undefined]]);
  });

  it("keeps each desktop request's note to itself", async () => {
    const seen: Array<boolean | undefined> = [];
    await Promise.all([
      runAsDesktopRequest("s1.a", async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        revalidatePath("/a");
        seen[0] = desktopRequest()!.revalidated;
      }),
      runAsDesktopRequest("s1.b", async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        seen[1] = desktopRequest()!.revalidated;
      }),
    ]);
    expect(seen).toEqual([true, undefined]);
  });

  it("is how every module revalidates, but the listed ones", () => {
    const direct: string[] = [];
    for (const file of sourceFiles(SRC)) {
      const sf = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
      for (const s of sf.statements) {
        if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier) || s.moduleSpecifier.text !== "next/cache") continue;
        const bindings = s.importClause?.namedBindings;
        const names = bindings && ts.isNamedImports(bindings) ? bindings.elements.map((e) => (e.propertyName ?? e.name).text) : ["*"];
        const relative = path.relative(path.resolve(SRC, ".."), file);
        if (names.some((n) => ["revalidatePath", "revalidateTag", "updateTag", "refresh", "*"].includes(n)) && !Object.hasOwn(DIRECT, relative)) direct.push(`${relative}: ${names.join(", ")}`);
      }
    }
    expect(direct, "import revalidatePath from @/server/revalidate").toEqual([]);
  });
});
