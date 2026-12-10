/*
  The local copy on disk: one per device, in the app's private file system (OPFS), as the directory
  "uniiverse-copy", which PGlite's file system fills (its state file and data/).
*/

/** The copy's directory in the OPFS root. */
export const COPY_NAME = "uniiverse-copy";

/** The seal's file, beside the directory, never inside it. */
export const SEAL_NAME = "uniiverse-copy.json";

/** The seal's format. */
export const COPY_FORMAT = 1;

/**
 * The PostgreSQL major version of the copy's files: PGlite 0.6.1 is PostgreSQL 19
 * (server_version_num 190000), and no PGlite opens another major's directory ("PGlite failed to
 * initialize properly"). tests/db/desktop-local-copy.test.ts holds it equal to the running PGlite's.
 */
export const COPY_PG_MAJOR = 19;

/**
 * Whether the app's private file system holds a copy under this name: its directory, with something
 * in it. The start chooses to open or to create by it, until the copy's seal decides. An empty
 * directory, which a start that failed before writing anything leaves, is no copy. Only
 * NotFoundError means there is none: any other refusal (the storage cannot be read, a file of that
 * name) is thrown, never taken for "none".
 */
export async function copyOnDisk(root: { getDirectoryHandle(name: string): Promise<unknown> }, name: string): Promise<boolean> {
  let directory: unknown;
  try {
    directory = await root.getDirectoryHandle(name);
  } catch (error) {
    if ((error as { name?: unknown } | null)?.name === "NotFoundError") return false;
    throw error;
  }
  for await (const _ of (directory as { keys(): AsyncIterable<string> }).keys()) return true;
  return false;
}
