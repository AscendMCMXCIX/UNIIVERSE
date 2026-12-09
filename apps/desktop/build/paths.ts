import { realpathSync } from "node:fs";
import path from "node:path";

/*
  File paths in the desktop build, compared the way the build writes module ids, on every host.

  Vite writes a module's id with forward slashes on Windows as well (its normalizePath), where
  node:path writes backslashes. Windows' file systems also ignore case, and Vite keeps the drive
  letter as it was given. So the build's steps never compare a path as node:path gives it. They compare
  pathKey(a) with pathKey(b), or use isInside. Otherwise, on Windows, a check that compares
  C:\repo\src with C:/repo/src fails falsely, or matches nothing and passes silently.

  Each function takes `windows`, which defaults to the host's. The tests pass it to exercise
  Windows-shaped paths on any host. The build's own checks fail loudly when a path matches nothing
  it should (platform-swap.ts, client-boundaries.ts, render-cache.ts, server-actions.ts). So a
  mismatch these rules miss stops the build rather than shipping the web's code in the desktop's place.
*/

/** Whether the build runs on Windows: paths there take either separator, and case does not matter. */
export const WINDOWS = process.platform === "win32";

/** A path written as a module id: forward slashes on Windows, then normalised (Vite's normalizePath). */
export function idPath(file: string, windows = WINDOWS): string {
  return path.posix.normalize(windows ? file.replaceAll("\\", "/") : file);
}

/** The key two paths are compared by: the same key, the same file. */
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

/**
 * A directory as the build's module ids name it. Links are resolved, as Vite resolves a module's
 * file (fs.realpathSync.native). A network path is left as given, because Vite maps one back to its
 * drive letter. A directory that cannot be resolved is left as given.
 */
export function realDir(dir: string): string {
  try {
    const real = realpathSync.native(dir);
    return real.startsWith("\\\\") ? dir : real;
  } catch {
    return dir;
  }
}
