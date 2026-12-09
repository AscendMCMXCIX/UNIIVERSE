import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { absoluteId, idPath, isAbsoluteId, isInside, pathKey, realDir, sourceFile } from "./paths";

/*
  The path rules of the desktop build (build/paths.ts). Each case runs with Windows' rules (as the
  build compares paths on Windows, whatever the host the tests run on) and with POSIX's.
*/

describe("a path written as a module id", () => {
  it("takes forward slashes on Windows, as Vite writes ids there", () => {
    expect(idPath("C:\\repo\\src\\server\\db\\client.ts", true)).toBe("C:/repo/src/server/db/client.ts");
    expect(idPath("C:/repo\\src/./server/../lib\\platform", true)).toBe("C:/repo/src/lib/platform");
  });

  it("is only normalised on POSIX, where a backslash is part of a name", () => {
    expect(idPath("/repo/src/./server/../lib/platform", false)).toBe("/repo/src/lib/platform");
    expect(idPath("/repo/a\\b", false)).toBe("/repo/a\\b");
  });
});

describe("the key paths are compared by", () => {
  it("is the same for one file however Windows writes it: either separator, any case, a trailing slash", () => {
    const keys = ["C:\\Repo\\Src\\server", "c:/repo/src/server/", "C:/REPO/src\\server"].map((p) => pathKey(p, true));
    expect(new Set(keys).size).toBe(1);
  });

  it("keeps case and backslashes on POSIX, where they tell files apart", () => {
    expect(pathKey("/repo/Src", false)).not.toBe(pathKey("/repo/src", false));
    expect(pathKey("/repo/src/", false)).toBe("/repo/src");
    expect(pathKey("/", false)).toBe("/");
  });
});

describe("a file inside a directory", () => {
  it("is found at any depth, however either path is written on Windows", () => {
    expect(isInside("C:/repo/src/server/actions/lineup.ts", "C:\\repo\\src\\server\\actions", true)).toBe(true);
    expect(isInside("c:\\Repo\\src\\server\\actions\\deep\\x.ts", "C:/repo/src/server/actions/", true)).toBe(true);
  });

  it("is not a sibling that only starts with the directory's name", () => {
    expect(isInside("C:/repo/src/server/actions-old/x.ts", "C:\\repo\\src\\server\\actions", true)).toBe(false);
    expect(isInside("/repo/srcx/a.ts", "/repo/src", false)).toBe(false);
    expect(isInside("/repo/src", "/repo/src", false)).toBe(false);
  });

  it("follows POSIX's case on POSIX", () => {
    expect(isInside("/repo/src/a.ts", "/repo/src/", false)).toBe(true);
    expect(isInside("/repo/SRC/a.ts", "/repo/src", false)).toBe(false);
  });
});

describe("an absolute module id", () => {
  it("starts with a drive or a slash on Windows, and a slash on POSIX", () => {
    expect(isAbsoluteId("C:/repo", true)).toBe(true);
    expect(isAbsoluteId("/repo", true)).toBe(true);
    expect(isAbsoluteId("C:/repo", false)).toBe(false);
    expect(isAbsoluteId("../repo", true)).toBe(false);
  });

  it("is taken from the working directory for a relative path", () => {
    expect(absoluteId("dist", false)).toBe(resolve("dist"));
    expect(absoluteId("C:\\repo\\dist", true)).toBe("C:/repo/dist");
  });
});

describe("the file a source map names", () => {
  it("is its entry taken from the map's own directory in the output, on Windows with either separator", () => {
    expect(sourceFile("../../../../src/server/actions/lineup.ts", "assets/index.js", "C:\\repo\\apps\\desktop\\dist", true)).toBe("C:/repo/src/server/actions/lineup.ts");
    expect(sourceFile("..\\..\\..\\..\\src\\server\\actions\\lineup.ts", "assets\\index.js.map", "C:/repo/apps/desktop/dist", true)).toBe("C:/repo/src/server/actions/lineup.ts");
  });

  it("is the entry itself when the entry is absolute", () => {
    expect(sourceFile("C:\\repo\\src\\a.ts", "assets/index.js", "C:/repo/apps/desktop/dist", true)).toBe("C:/repo/src/a.ts");
    expect(sourceFile("/repo/src/a.ts", "assets/index.js", "/repo/apps/desktop/dist", false)).toBe("/repo/src/a.ts");
  });

  it("is taken the same way on POSIX", () => {
    expect(sourceFile("../../../../src/app/page.tsx", "assets/index.js", "/repo/apps/desktop/dist", false)).toBe("/repo/src/app/page.tsx");
  });
});

describe("a directory as module ids name it", () => {
  const root = mkdtempSync(join(tmpdir(), "uniiverse-paths-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("has its links resolved, as Vite resolves a module's file", () => {
    mkdirSync(join(root, "real", "desktop"), { recursive: true });
    symlinkSync(join(root, "real"), join(root, "link"), process.platform === "win32" ? "junction" : "dir");
    expect(realDir(join(root, "link", "desktop"))).toBe(realDir(join(root, "real", "desktop")));
    expect(realDir(join(root, "link", "desktop")).endsWith(join("real", "desktop"))).toBe(true);
  });

  it("is left as given when it cannot be resolved", () => {
    expect(realDir(join(root, "missing"))).toBe(join(root, "missing"));
  });
});
