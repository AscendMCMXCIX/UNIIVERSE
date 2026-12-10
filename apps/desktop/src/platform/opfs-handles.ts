/*
  A page that reloads starts a new database worker while the old page's worker still holds its files'
  access handles: the browser lets go of them only as that worker ends. On Windows that was a few
  hundred milliseconds after the new worker had begun to open them (Desktop run 48445835574, headless
  Chromium on windows-2025): "NoModificationAllowedError: Access Handles cannot be created if there
  is another open Access Handle", for up to 306 of the database's files. PGlite's file system
  (OpfsAhpFS, 0.6) opens every file once as it starts and skips each one it cannot open, so the
  database then failed on the first file it had skipped ("Cannot read properties of undefined
  (reading 'sh')"), and a pool file it could not open left its start waiting for ever.

  In the database worker, a file whose access handle is still held elsewhere is asked for again until
  it is free, for a bounded time. Any other failure is PGlite's, as before; after the time limit the
  last refusal is too.
*/

type OpenHandle = (this: unknown, ...args: unknown[]) => Promise<unknown>;

/** Another access handle or writable stream holds the file (the File System spec's NoModificationAllowedError). */
export function isHeldElsewhere(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { name?: unknown }).name === "NoModificationAllowedError";
}

export interface RetryOptions {
  /** How long one file is asked for before its last refusal stands (ms). */
  timeoutMs?: number;
  /** The first wait between attempts (ms), doubled after each attempt up to maxIntervalMs. */
  intervalMs?: number;
  maxIntervalMs?: number;
}

/**
 * Wraps `createSyncAccessHandle` on `prototype` (FileSystemFileHandle.prototype in a dedicated worker) so that a
 * file still held elsewhere is asked for again until it is free. Returns false where there is no such
 * method (the window, or a web view without the origin-private file system).
 */
export function retryHeldAccessHandles(prototype: object | undefined, options: RetryOptions = {}): boolean {
  const { timeoutMs = 10_000, intervalMs = 20, maxIntervalMs = 200 } = options;
  const target = prototype as { createSyncAccessHandle?: OpenHandle } | undefined;
  const open = target?.createSyncAccessHandle;
  if (!target || typeof open !== "function") return false;
  target.createSyncAccessHandle = async function (this: unknown, ...args: unknown[]) {
    const end = Date.now() + timeoutMs;
    for (let wait = intervalMs; ; wait = Math.min(wait * 2, maxIntervalMs)) {
      try {
        return await open.apply(this, args);
      } catch (error) {
        if (!isHeldElsewhere(error) || Date.now() + wait > end) throw error;
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    }
  };
  return true;
}
