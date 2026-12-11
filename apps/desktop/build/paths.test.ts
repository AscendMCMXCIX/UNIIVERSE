import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { absoluteId, idPath, isAbsoluteId, isInside, pathKey, realDir, realKey, realPath, sourceFile, type Realpaths } from "./paths.ts";

/*
  The path rules of the desktop build (build/paths.ts): paths as written, with Windows' rules (as
  the build compares them on Windows, whatever the host the tests run on) and with POSIX's; and real
  paths, on this host and through a stand-in for Windows' calls.
*/

describe("a path written with forward slashes", () => {
  it("takes them on Windows, where node:path writes backslashes", () => {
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
    expect(pathKey("/repo/a\\b", false)).toBe("/repo/a\\b");
    expect(pathKey("/repo/a\\b", false)).not.toBe(pathKey("/repo/a/b", false));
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

describe("a real path", () => {
  const root = realDir(mkdtempSync(join(tmpdir(), "uniiverse-paths-")));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "real", "desktop"), { recursive: true });
  writeFileSync(join(root, "real", "desktop", "a.ts"), "");
  symlinkSync(join(root, "real"), join(root, "link"), process.platform === "win32" ? "junction" : "dir");

  it("is one key for a file however it is reached, links resolved", () => {
    expect(realKey(join(root, "link", "desktop", "a.ts"))).toBe(realKey(join(root, "real", "desktop", "a.ts")));
    expect(realKey(join(root, "link", "desktop", "a.ts"))).toBe(pathKey(join(root, "real", "desktop", "a.ts")));
    expect(isInside(realKey(join(root, "link", "desktop", "a.ts")), realKey(join(root, "real")))).toBe(true);
  });

  it("is the path's own key where the path does not resolve: a module the build made up, or another host's path", () => {
    expect(realKey(join(root, "missing.ts"))).toBe(pathKey(join(root, "missing.ts")));
    expect(realKey("C:\\Repo\\src\\a.ts", true)).toBe("c:/repo/src/a.ts");
    expect(realKey("\0virtual:Labels", true)).toBe("\0virtual:labels");
    expect(realKey("\0virtual:a/./b")).toBe(pathKey("\0virtual:a/./b"));
  });

  it("is the file's key for a module id with a fragment (#…) after the file's path, which Vite drops to load the file", () => {
    const file = join(root, "real", "desktop", "a.ts");
    expect(realKey(`${file}#frag`)).toBe(realKey(file));
    expect(realKey(`${join(root, "link", "desktop", "a.ts")}#a#b`)).toBe(realKey(file));
    expect(realKey(`${join(root, "missing.ts")}#frag`)).toBe(pathKey(`${join(root, "missing.ts")}#frag`));
  });

  it("keeps a '#' that is part of a directory's or a file's name, where the path resolves as it is", () => {
    mkdirSync(join(root, "real", "C#work"), { recursive: true });
    writeFileSync(join(root, "real", "C#work", "b#c.ts"), "");
    // A file named as the path up to the first '#', which the path as it is must win over.
    writeFileSync(join(root, "real", "C"), "");
    const file = join(root, "real", "C#work", "b#c.ts");
    expect(realKey(file)).toBe(pathKey(file));
    expect(realKey(join(root, "link", "C#work", "b#c.ts"))).toBe(pathKey(file));
  });

  /** A stand-in for the two real path calls, answering from a table, or failing with the given error. */
  function calls(native: Record<string, string | Error>, js: Record<string, string | Error> = {}): Realpaths {
    const answer = (table: Record<string, string | Error>, file: string) => {
      const found = table[file] ?? new Error(`ENOENT: no such file or directory, realpath '${file}'`);
      if (found instanceof Error) throw found;
      return found;
    };
    return { native: (file) => answer(native, file), js: (file) => answer(js, file) };
  }
  const EISDIR = new Error("EISDIR: illegal operation on a directory, realpath 'R:\\repo'");

  it("is the system's answer, or node's own walk where the system refuses a directory (EISDIR)", () => {
    expect(realPath("C:\\link\\desktop", calls({ "C:\\link\\desktop": "C:\\real\\desktop" }))).toBe("C:\\real\\desktop");
    expect(realPath("R:\\repo", calls({ "R:\\repo": EISDIR }, { "R:\\repo": "R:\\real" }))).toBe("R:\\real");
    expect(realPath("R:\\repo", calls({ "R:\\repo": EISDIR }))).toBeNull();
    expect(realPath("C:\\missing", calls({}, { "C:\\missing": "C:\\walked" }))).toBeNull();
  });

  it("drops a module id's fragment only where the path resolves without it and not with it, on Windows too", () => {
    const resolved = calls({ "C:/repo/src/a.ts": "C:\\repo\\src\\a.ts", "C:/link/C#work/b.ts": "D:\\real\\C#work\\b.ts", "C:/link/C": "D:\\real\\C" });
    expect(realKey("C:/repo/src/a.ts#frag", true, resolved)).toBe("c:/repo/src/a.ts");
    expect(realKey("C:/link/C#work/b.ts", true, resolved)).toBe("d:/real/c#work/b.ts");
    expect(realKey("C:/repo/src/gone.ts#frag", true, resolved)).toBe("c:/repo/src/gone.ts#frag");
  });

  it("names a directory as Vite names its root: a network path by the drive letter it was reached through", () => {
    const mapped = calls({ "Z:\\repo\\desktop": "\\\\server\\share\\repo\\desktop" }, { "Z:\\repo\\desktop": "Z:\\repo\\desktop" });
    expect(realDir("Z:\\repo\\desktop", mapped)).toBe("Z:\\repo\\desktop");
    const linked = calls({ "Z:\\link\\desktop": "\\\\server\\share\\repo\\desktop" }, { "Z:\\link\\desktop": "Z:\\repo\\desktop" });
    expect(realDir("Z:\\link\\desktop", linked)).toBe("Z:\\repo\\desktop");
    expect(realDir("Z:\\repo\\desktop", calls({ "Z:\\repo\\desktop": "\\\\server\\share\\repo\\desktop" }))).toBe("Z:\\repo\\desktop");
    expect(realDir("C:\\link\\desktop", calls({ "C:\\link\\desktop": "C:\\real\\desktop" }))).toBe("C:\\real\\desktop");
  });

  it("leaves a directory as given when it cannot be resolved", () => {
    expect(realDir(join(root, "missing"))).toBe(join(root, "missing"));
    expect(realDir("C:\\missing", calls({}))).toBe("C:\\missing");
  });

  it("resolves a directory's links on this host", () => {
    expect(realDir(join(root, "link", "desktop"))).toBe(join(root, "real", "desktop"));
  });
});
