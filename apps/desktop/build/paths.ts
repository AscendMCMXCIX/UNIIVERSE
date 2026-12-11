import { realpathSync } from "node:fs";
import path from "node:path";

/*
  File paths in the desktop build, compared the same way on every host.

  Vite 8 resolves a build's modules with Rolldown's resolver, which is native code (its
  builtin:vite-resolve), so the installed packages do not show how it writes a module's id on
  Windows: with which separator, the drive letter in which case, through a link or a mapped drive or
  not, with a short (8.3) name or a \\?\ prefix. It has not run on Windows either (docs/2.0/PLAN.md,
  D5). So the build's steps compare files by what they are, not by how an id spells them:

    - realKey(file) is the key of the file's real path, wherever the file exists: one file has one
      key through a link or not, and with a fragment (#…) after it or not, as Vite loads it. The
      build's steps drop a query (?…) themselves, then compare the files they swap, stub, register
      and look for by it.
    - pathKey(file) is the key of the path as written, for paths that need not exist: Windows'
      either separator and any case, POSIX's exact path. A path that does not resolve on this host (a
      virtual module, or another host's path in the tests) keeps it as its realKey.

  Each function takes `windows`, which defaults to the host's. The tests pass it to exercise
  Windows' rules on any host. The build's steps also fail the build when they match nothing they
  should, and at its end when a module the desktop replaces is in the main bundle with an importer
  other than its own replacement, or in a worker's at all, when an unreplaced module of
  src/server/actions is in either, and when either one's source is a file of a bundle
  (platform-swap.ts, server-actions.ts).
*/

/** Whether the build runs on Windows: paths there take either separator, and case does not matter. */
export const WINDOWS = process.platform === "win32";

/** A path with forward slashes on Windows (where node:path writes backslashes), then normalised. */
export function idPath(file: string, windows = WINDOWS): string {
  return path.posix.normalize(windows ? file.replaceAll("\\", "/") : file);
}

/** The key two paths are compared by as they are written: the same key, the same path. */
export function pathKey(file: string, windows = WINDOWS): string {
  const id = idPath(file, windows);
  const key = id.length > 1 && id.endsWith("/") ? id.slice(0, -1) : id;
  return windows ? key.toLowerCase() : key;
}

/** Whether a file lies inside a directory, at any depth, however either path is written. */
export function isInside(file: string, dir: string, windows = WINDOWS): boolean {
  const inside = pathKey(dir, windows);
  return pathKey(file, windows).startsWith(inside.endsWith("/") ? inside : `${inside}/`);
}

/** Whether a module-id-shaped path is absolute: /… on every host, C:/… on Windows. */
export function isAbsoluteId(id: string, windows = WINDOWS): boolean {
  return id.startsWith("/") || (windows && /^[A-Za-z]:\//.test(id));
}

/** A path as an absolute module id: a relative one is taken from the working directory. */
export function absoluteId(file: string, windows = WINDOWS): string {
  const id = idPath(file, windows);
  return isAbsoluteId(id, windows) ? id : idPath(path.resolve(file), windows);
}

/**
 * The file a source map's `sources` entry names, as a module id. The entry is relative to the
 * map's own file (fileName, inside outDir), unless it is absolute.
 */
export function sourceFile(source: string, fileName: string, outDir: string, windows = WINDOWS): string {
  const entry = idPath(source, windows);
  if (isAbsoluteId(entry, windows)) return entry;
  return path.posix.normalize(`${absoluteId(outDir, windows)}/${path.posix.dirname(idPath(fileName, windows))}/${entry}`);
}

/** The two ways node resolves a real path: the system's call, and node's own walk of the links. */
export interface Realpaths {
  native(file: string): string;
  js(file: string): string;
}

const HOST: Realpaths = { native: (file) => realpathSync.native(file), js: (file) => realpathSync(file) };

/**
 * A path with its links resolved, or null when it cannot be. The system's call resolves it; where
 * that call fails with EISDIR (some Windows file systems report it for any path, a file's too),
 * node's own walk does, as Vite does for its root.
 */
export function realPath(file: string, fs: Realpaths = HOST): string | null {
  try {
    return fs.native(file);
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes("EISDIR")) return null;
    try {
      return fs.js(file);
    } catch {
      return null;
    }
  }
}

/**
 * The key a file is compared by: its real path's pathKey where it resolves, else its own. A module
 * id can end in a fragment (#…), which Rolldown keeps in the id and Vite drops to load the file
 * (from the first '#'). So where the path does not resolve as it is, but does without that part,
 * the key is that file's. A '#' in a directory's or a file's name leaves a path that resolves.
 */
export function realKey(file: string, windows = WINDOWS, fs: Realpaths = HOST): string {
  const hash = file.indexOf("#");
  return pathKey(realPath(file, fs) ?? (hash > 0 ? realPath(file.slice(0, hash), fs) : null) ?? file, windows);
}

/**
 * A directory as Vite names its root: links resolved. A network path keeps the drive letter it was
 * reached through, links resolved by node's own walk, as Vite's own answer for its root does (the
 * system's call gives the share's \\server\ path). A directory that cannot be resolved is left as
 * given.
 */
export function realDir(dir: string, fs: Realpaths = HOST): string {
  const real = realPath(dir, fs);
  if (real === null) return dir;
  if (!real.startsWith("\\\\")) return real;
  try {
    return fs.js(dir);
  } catch {
    return dir;
  }
}
