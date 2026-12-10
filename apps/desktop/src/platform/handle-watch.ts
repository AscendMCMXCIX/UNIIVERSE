/*
  The handle watch, in the database worker: every failure to open one of the copy's files
  (getFileHandle) or to take its access handle (createSyncAccessHandle), seen as it happens, by name.

  PGlite's file system (OpfsAhpFS, 0.6.1) opens and creates its pool files inside async promise
  executors, so a missing or held pool file, or a full disk while the pool grows, would be an
  unhandled rejection and a start that never ends; and a file of the database it cannot open is only
  logged, and its first read then throws a TypeError. With the watch:
    - while the database starts, the first failure fails the start at once, with its name, so the
      window tells a missing file (NotFoundError: damaged) from a held one (NoModificationAllowedError:
      busy) and from a full disk (QuotaExceededError: storage full), instead of a hang or a needless
      rebuild;
    - once armed (after ready), a failure is reported instead: disk-full for QuotaExceededError,
      crashed for anything else (db-messages.ts, uniiverse:db-runtime).
  Errors are always rethrown unchanged, and calls that succeed are untouched. It couples to the calls
  OpfsAhpFS makes, hence the exact PGlite version (package.json).

  The worker installs it over the access handle retry (opfs-handles.ts), so a file still held by the
  previous page's worker is asked for again, and only a final refusal reaches the watch.
*/
import type { DbRuntime } from "./db-messages";

/** The prototypes whose methods the watch wraps: in a worker, FileSystemDirectoryHandle's and FileSystemFileHandle's. */
export interface HandlePrototypes {
  /** Holds getFileHandle. */
  directory?: object;
  /** Holds createSyncAccessHandle. */
  file?: object;
}

export interface HandleWatch {
  /** Rejects with the first failure met before arm(); never resolves. */
  readonly failed: Promise<never>;
  /**
   * Ends the start's watch. It throws the first failure met before it, if there was one: the start
   * then fails, even when the preparation got past that file. From now on, a failure is reported
   * rather than failing the start.
   */
  arm(): void;
  /** Puts back the methods it wrapped. */
  uninstall(): void;
}

type Method = (this: unknown, ...args: unknown[]) => unknown;

const nameOf = (error: unknown): string | undefined => {
  const name = typeof error === "object" && error !== null ? (error as { name?: unknown }).name : undefined;
  return typeof name === "string" ? name : undefined;
};

/** The runtime message for a handle that failed once the app runs. */
export function handleRuntime(error: unknown): DbRuntime {
  const name = nameOf(error);
  return { type: "uniiverse:db-runtime", kind: name === "QuotaExceededError" ? "disk-full" : "crashed", ...(name ? { name } : {}) };
}

export function watchHandles(prototypes: HandlePrototypes, report: (message: DbRuntime) => void): HandleWatch {
  let armed = false;
  let first: { error: unknown } | null = null;
  let fail: (error: unknown) => void = () => {};
  const failed = new Promise<never>((_resolve, reject) => (fail = reject));
  // Whoever races it handles the rejection; a start that ends first never does.
  failed.catch(() => {});

  const seen = (error: unknown) => {
    if (armed) report(handleRuntime(error));
    else if (!first) {
      first = { error };
      fail(error);
    }
  };

  const restore: (() => void)[] = [];
  const wrap = (prototype: object | undefined, name: string) => {
    const holder = prototype as Record<string, unknown> | undefined;
    const original = holder?.[name];
    if (!holder || typeof original !== "function") return;
    holder[name] = async function (this: unknown, ...args: unknown[]) {
      try {
        return await (original as Method).apply(this, args);
      } catch (error) {
        seen(error);
        throw error;
      }
    };
    restore.push(() => (holder[name] = original));
  };
  wrap(prototypes.directory, "getFileHandle");
  wrap(prototypes.file, "createSyncAccessHandle");

  return {
    failed,
    arm: () => {
      if (first) throw first.error;
      armed = true;
    },
    uninstall: () => {
      for (const undo of restore.splice(0).reverse()) undo();
    },
  };
}
