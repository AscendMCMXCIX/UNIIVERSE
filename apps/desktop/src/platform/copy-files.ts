/*
  The local copy on disk: one per device, in the app's private file system (OPFS), as two entries of
  its root, and only these two:
    - the directory "uniiverse-copy", which PGlite's file system fills (its state file and data/);
    - the seal "uniiverse-copy.json", beside it, never inside it: written last, once the worker has
      made the copy and checked it (copy-lifecycle.ts), and deleted first. A directory without a
      valid seal is a copy that was never finished, or one whose deletion was interrupted.
  A rebuild's control check makes its database in a third entry, "uniiverse-copy-control", which is
  never the copy: made from nothing and removed in the same start (copy-lifecycle.ts), it holds a
  database at the build's schema and nothing else.
  The root is given as a small interface (CopyRoot), so the tests run on stand-ins.
*/

/** The copy's directory in the OPFS root. */
export const COPY_NAME = "uniiverse-copy";

/** The seal's file, beside the directory, never inside it. */
export const SEAL_NAME = "uniiverse-copy.json";

/** The control check's directory in the OPFS root: never the copy, never sealed, removed by the start that made it (removeControl). */
export const CONTROL_NAME = "uniiverse-copy-control";

/** The seal's format. */
export const COPY_FORMAT = 1;

/**
 * The PostgreSQL major version of the copy's files: PGlite 0.6.1 is PostgreSQL 19
 * (server_version_num 190000), and no PGlite opens another major's directory ("PGlite failed to
 * initialize properly"). tests/db/desktop-local-copy.test.ts holds it equal to the running PGlite's.
 */
export const COPY_PG_MAJOR = 19;

/** The seal: what the window knows of the copy, written once the copy is ready and checked. */
export interface Seal {
  /** COPY_FORMAT: the seal's own format. */
  format: number;
  /** This copy, and no other: the recovery log's marks name it. */
  copyId: string;
  /** When it was made (ISO time). */
  createdAt: string;
  /** From an image (test builds: the demo database) or empty, at the build's schema (release builds). */
  createdBy: "image" | "empty";
  /** COPY_PG_MAJOR when it was made. */
  pgMajor: number;
  /** The version of the app that made it. */
  app: string;
  /**
   * The account the copy holds data for (8s; PLAN-phase8 K1, kept as defence in depth inside a web
   * folder): openCopy refuses a copy sealed for another account, or for none, and never deletes it.
   * Null for none: a seal made before 8s names none, and reads as sealed for none, never as unsealed.
   */
  account: string | null;
}

/** The seal's file, as the root gives it: read whole, or replaced through a writable. */
export interface SealFileHandle {
  getFile(): Promise<{ text(): Promise<string> }>;
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void>; abort(reason?: unknown): Promise<void> }>;
}

/** What the copy's code asks of the OPFS root (a FileSystemDirectoryHandle has all of it). */
export interface CopyRoot {
  getDirectoryHandle(name: string): Promise<unknown>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<SealFileHandle>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
}

/** Another worker or window still holds the copy's files (NoModificationAllowedError, after the retries). */
export class CopyBusyError extends Error {
  override readonly name = "CopyBusyError";
}

/** The private file system refused (anything but NotFoundError and a held file): the copy's state cannot be known. */
export class CopyStorageError extends Error {
  override readonly name = "CopyStorageError";
}

const nameOf = (error: unknown): string | undefined => {
  const name = typeof error === "object" && error !== null ? (error as { name?: unknown }).name : undefined;
  return typeof name === "string" ? name : undefined;
};
const isNotFound = (error: unknown) => nameOf(error) === "NotFoundError";

/** Where the copy stands, from its two entries (currentCopy). */
export type CopyState =
  | { state: "none" }
  | { state: "incomplete" }
  /** Another format's seal, of which only the copy's id is read: its account is not known. */
  | { state: "incompatible"; reason: "format"; copyId?: string }
  /**
   * A seal of this format whose copy this build cannot open: another PostgreSQL major, or in a
   * release build an image's. It keeps the account the seal names (null for none), so that a start
   * refuses another account's copy, or none's, as it refuses a sealed one, and never rebuilds it
   * (RV-P-1; PLAN-phase8 K1).
   */
  | { state: "incompatible"; reason: "major" | "image"; copyId: string; account: string | null }
  | { state: "sealed"; seal: Seal };

/** The seal's text, read: null when it is not JSON of a seal's shape (the copy is then incomplete). */
/**
 * The seal's text, read: a seal of this format, with the account it names (null for none, also when
 * the field is missing or not a usable id); another format's, of which only the copy's id is read;
 * or null for one that does not parse.
 */
export function parseSeal(text: string): Seal | { format: unknown; copyId?: string } | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const seal = value as Record<string, unknown>;
  const copyId = typeof seal.copyId === "string" && seal.copyId !== "" ? seal.copyId : undefined;
  // Another format is another shape: what it holds is not read, beyond its copy's id.
  if (typeof seal.format === "number" && seal.format !== COPY_FORMAT) return { format: seal.format, ...(copyId ? { copyId } : {}) };
  const { format, createdAt, createdBy, pgMajor, app } = seal;
  if (format !== COPY_FORMAT || copyId === undefined || typeof createdAt !== "string" || (createdBy !== "image" && createdBy !== "empty") || typeof pgMajor !== "number" || typeof app !== "string") return null;
  const account = typeof seal.account === "string" && seal.account !== "" ? seal.account : null;
  return { format, copyId, createdAt, createdBy, pgMajor, app, account } satisfies Seal;
}

const isSeal = (value: ReturnType<typeof parseSeal>): value is Seal => value !== null && value.format === COPY_FORMAT;

/** The seal's text; null when there is none. Any refusal but NotFoundError is a CopyStorageError. */
async function readSealText(root: CopyRoot): Promise<string | null> {
  try {
    const file = await root.getFileHandle(SEAL_NAME);
    return await (await file.getFile()).text();
  } catch (error) {
    if (isNotFound(error)) return null;
    throw new CopyStorageError(`the local copy's seal cannot be read (${nameOf(error) ?? "error"})`, { cause: error });
  }
}

/**
 * Where the copy stands, before any worker starts:
 *   - none: no directory. A seal left without its directory is removed first, so it can never make a
 *     new, unfinished directory look sealed;
 *   - incomplete: a directory with no seal, or with a seal that is not JSON of a seal's shape;
 *   - incompatible: a seal of another format, or of another PostgreSQL major (no PGlite opens
 *     another major's files); in a release build also a seal made from an image, which only a test
 *     build sharing the web view's profile can have written. A seal of this format keeps its
 *     account here too;
 *   - sealed, with its seal.
 * NotFoundError means an entry is not there. Any other refusal, of the directory or of the seal, is a
 * CopyStorageError (storage-unavailable), never "incomplete": a seal held by a scanner must not get a
 * good copy deleted.
 */
export async function currentCopy(root: CopyRoot, { release }: { release: boolean }): Promise<CopyState> {
  let directory = true;
  try {
    await root.getDirectoryHandle(COPY_NAME);
  } catch (error) {
    if (!isNotFound(error)) throw new CopyStorageError(`the local copy's directory cannot be read (${nameOf(error) ?? "error"})`, { cause: error });
    directory = false;
  }
  const text = await readSealText(root);
  if (!directory) {
    if (text !== null) {
      try {
        await root.removeEntry(SEAL_NAME);
      } catch (error) {
        if (!isNotFound(error)) throw new CopyStorageError(`the local copy's stray seal cannot be removed (${nameOf(error) ?? "error"})`, { cause: error });
      }
    }
    return { state: "none" };
  }
  const seal = text === null ? null : parseSeal(text);
  if (seal === null) return { state: "incomplete" };
  if (!isSeal(seal)) return { state: "incompatible", reason: "format", ...(seal.copyId ? { copyId: seal.copyId } : {}) };
  if (seal.pgMajor !== COPY_PG_MAJOR) return { state: "incompatible", reason: "major", copyId: seal.copyId, account: seal.account };
  if (release && seal.createdBy === "image") return { state: "incompatible", reason: "image", copyId: seal.copyId, account: seal.account };
  return { state: "sealed", seal };
}

/**
 * Writes the seal, the last step of making a copy (copy-lifecycle.ts, once the worker reports the
 * copy ready and checked): through a writable, closed, which replaces the file whole on close
 * (Chromium writes a swap file); a failed write is aborted, and the earlier content stays. Its errors
 * are thrown as they are, for the caller to classify.
 */
export async function writeSeal(root: CopyRoot, seal: Seal): Promise<void> {
  const file = await root.getFileHandle(SEAL_NAME, { create: true });
  const writable = await file.createWritable();
  try {
    await writable.write(JSON.stringify(seal));
    await writable.close();
  } catch (error) {
    await writable.abort().catch(() => {});
    throw error;
  }
}

/**
 * The waits before each new attempt at something another worker or window still holds (ms): removing
 * one of the copy's entries here, and opening the copy with a fresh worker (copy-lifecycle.ts).
 */
export const BUSY_RETRY_DELAYS_MS: readonly number[] = [500, 1000, 1500];

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function removeOne(root: CopyRoot, name: string, options: { recursive?: boolean }, sleep: (ms: number) => Promise<void>): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await root.removeEntry(name, options);
      return;
    } catch (error) {
      if (isNotFound(error)) return;
      if (nameOf(error) !== "NoModificationAllowedError") throw new CopyStorageError(`${name} cannot be removed (${nameOf(error) ?? "error"})`, { cause: error });
      const delay = BUSY_RETRY_DELAYS_MS[attempt];
      if (delay === undefined) throw new CopyBusyError(`${name} is held by another worker or window`, { cause: error });
      await sleep(delay);
    }
  }
}

/**
 * Deletes the local copy: its seal, then its directory with everything in it. The contract the
 * rebuild relies on, and phase 8's sign-out and change of member:
 *   - it removes exactly two entries of the root, SEAL_NAME and COPY_NAME, and nothing else: other
 *     files and directories of the root, IndexedDB and localStorage (the recovery log) are left as
 *     they are. The copy holds only what the server has (no change waits on the device: ADR 0022),
 *     so what it removes is rebuilt from the server;
 *   - the seal goes first. Interrupted at any point (the app closed, a crash, a held file), what
 *     remains is either the whole sealed copy, untouched, or a directory without a seal, which the
 *     next start reads as incomplete and removes before making a new copy. A deletion cut short
 *     inside the directory reads the same way;
 *   - an entry already gone counts as removed, so deleting a deleted copy succeeds;
 *   - an entry still held (NoModificationAllowedError: a worker or window that still has the copy
 *     open) is asked for again after 500, 1000 and 1500 ms (BUSY_RETRY_DELAYS_MS), then
 *     CopyBusyError: held at the seal, the copy is untouched; held in the directory, the seal is
 *     already gone. Stop the copy's worker first: the window stops it on every failure
 *     (db-connect.ts);
 *   - any other refusal is a CopyStorageError;
 *   - it returns only once the directory is confirmed gone (NotFoundError); a directory still there
 *     is a CopyStorageError.
 */
export async function deleteCopy(root: CopyRoot, { sleep = wait }: { sleep?: (ms: number) => Promise<void> } = {}): Promise<void> {
  await removeOne(root, SEAL_NAME, {}, sleep);
  await removeOne(root, COPY_NAME, { recursive: true }, sleep);
  await confirmGone(root, COPY_NAME, "the local copy's directory");
}

/** Returns once the directory is confirmed gone (NotFoundError); one still there, or that cannot be read, is a CopyStorageError. */
async function confirmGone(root: CopyRoot, name: string, what: string): Promise<void> {
  try {
    await root.getDirectoryHandle(name);
  } catch (error) {
    if (isNotFound(error)) return;
    throw new CopyStorageError(`${what} cannot be read after its deletion (${nameOf(error) ?? "error"})`, { cause: error });
  }
  throw new CopyStorageError(`${what} is still there after its deletion`);
}

/**
 * Removes the control check's directory (CONTROL_NAME), when there is one, with everything in it: the
 * root is asked for it first, and only a directory that is there is removed. As deleteCopy, an entry
 * still held is asked for again after 500, 1000 and 1500 ms, then CopyBusyError; any other refusal, or
 * a directory still there after its removal, is a CopyStorageError. It touches no other entry.
 */
export async function removeControl(root: CopyRoot, { sleep = wait }: { sleep?: (ms: number) => Promise<void> } = {}): Promise<void> {
  try {
    await root.getDirectoryHandle(CONTROL_NAME);
  } catch (error) {
    if (isNotFound(error)) return;
    throw new CopyStorageError(`the control check's directory cannot be read (${nameOf(error) ?? "error"})`, { cause: error });
  }
  await removeOne(root, CONTROL_NAME, { recursive: true }, sleep);
  await confirmGone(root, CONTROL_NAME, "the control check's directory");
}

