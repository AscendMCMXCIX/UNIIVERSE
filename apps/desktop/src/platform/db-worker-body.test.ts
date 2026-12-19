import { messages } from "@electric-sql/pglite";
import { describe, expect, it, vi } from "vitest";
import { EMBEDDED_MIGRATIONS } from "@/server/db/migrations.generated";
import { expectSameList, expectTheList } from "../../build/migration-checks.ts";
import { TEST_FIXTURES, testMigrationList } from "../testing/test-migrations";
import { StageError } from "./db-check";
import type { DbRuntime } from "./db-messages";
import { startDatabase, startDbWorker, type DbWorkerDeps, type LocalDbMeta } from "./db-worker-body";

/*
  The database worker's body (db-worker-body.ts) with stand-ins for PGlite, the file system's
  prototypes and the preparation: what it posts and in what order, the start ended at once by a file
  that cannot be opened (and not by one the previous worker still holds), the migration list each
  entry uses, and the control check. The worker in a browser is e2e/local-database.spec.ts's.
*/

type Prepare = DbWorkerDeps["prepare"];

const held = () => new DOMException("Access Handles cannot be created if there is another open Access Handle", "NoModificationAllowedError");

/** Stand-ins for FileSystemDirectoryHandle.prototype, FileSystemFileHandle.prototype and FileSystemSyncAccessHandle.prototype, refusing what `refuse` says. */
function prototypes(refuse: { file?: () => Error | null; handle?: () => Error | null; write?: () => Error | null } = {}) {
  return {
    access: {
      write(buffer: Uint8Array): number {
        const error = refuse.write?.();
        if (error) throw error;
        return buffer.length;
      },
    },
    directory: {
      async getFileHandle(name: string) {
        const error = refuse.file?.();
        if (error) throw error;
        return { name };
      },
    },
    file: {
      async createSyncAccessHandle() {
        const error = refuse.handle?.();
        if (error) throw error;
        return {};
      },
    },
  };
}

/** A database as the body uses it: its start, the runtime watch's arming, and its closing (the control check's). */
function standInDb(waitReady: Promise<void> = Promise.resolve()) {
  const reports: Array<(message: DbRuntime) => void> = [];
  const db = { waitReady, armRuntimeWatch: vi.fn((report: (message: DbRuntime) => void) => void reports.push(report)), close: vi.fn(async () => {}) };
  return { db, reports };
}

function setUp(overrides: Partial<DbWorkerDeps> = {}) {
  const posted: Array<Record<string, unknown>> = [];
  const prepare = vi.fn<Prepare>(async () => ({ applied: [], checkMs: 1.5 }));
  const deps: DbWorkerDeps = {
    post: (message) => void posted.push(message as Record<string, unknown>),
    prototypes: prototypes(),
    copy: () => standInDb().db as never,
    memory: () => standInDb().db as never,
    hideDisk: () => {},
    prepare,
    ...overrides,
  };
  return { deps, posted, prepare: (overrides.prepare as typeof prepare | undefined) ?? prepare };
}

const OPEN: LocalDbMeta = { mode: "open", name: "uniiverse-copy" };
const CREATE: LocalDbMeta = { mode: "create", name: "uniiverse-copy" };
const CONTROL: LocalDbMeta = { mode: "control", name: "uniiverse-copy-control" };
const MEMORY: LocalDbMeta = { mode: "memory", name: "uniiverse-copy" };

const stage = (value: string) => ({ type: "uniiverse:db-stage", stage: value });

describe("the database worker's start", () => {
  it("posts its stage at once, as the start begins", async () => {
    for (const [meta, value] of [
      [OPEN, "opening"],
      [CREATE, "creating"],
    ] as const) {
      const { deps, posted } = setUp();
      const started = startDatabase(meta, deps);
      expect(posted).toEqual([stage(value)]);
      await started;
    }
  });

  it("opens a sealed copy: prepared as sealed with this build's migrations, ready posted, then both watches armed", async () => {
    const order: string[] = [];
    const { db } = standInDb();
    db.armRuntimeWatch.mockImplementation(() => void order.push("runtime watch armed"));
    const { deps, posted, prepare } = setUp({ copy: () => db as never });
    deps.post = (message) => {
      posted.push(message as Record<string, unknown>);
      order.push((message as { type: string }).type);
    };
    prepare.mockImplementation(async (_client, options) => {
      options?.onStage?.("updating");
      return { applied: ["0076_retire_match_prep"], checkMs: 9.5 };
    });
    await expect(startDatabase(OPEN, deps)).resolves.toBe(db);
    // Read from the call, so that a failure prints neither list (build/migration-checks.ts).
    expect(prepare).toHaveBeenCalledTimes(1);
    const [client, options] = prepare.mock.calls[0]!;
    expect(client).toBe(db);
    expect(options?.sealed).toBe(true);
    expectTheList(options?.migrations, EMBEDDED_MIGRATIONS, "the list the copy is prepared with");
    expect(posted).toEqual([stage("opening"), stage("updating"), { type: "uniiverse:db-ready", mode: "open", applied: ["0076_retire_match_prep"], checkMs: 9.5 }]);
    expect(order).toEqual(["uniiverse:db-stage", "uniiverse:db-stage", "uniiverse:db-ready", "runtime watch armed"]);
  });

  it("creates a copy unsealed", async () => {
    const { deps, prepare, posted } = setUp();
    await startDatabase(CREATE, deps);
    expect(prepare).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ sealed: false }));
    expect(posted.at(-1)).toMatchObject({ type: "uniiverse:db-ready", mode: "create" });
  });

  it("ends the start at once when a file cannot be opened, with its name, rather than waiting for ever", async () => {
    const missing = new DOMException("A requested file or directory could not be found", "NotFoundError");
    const files = prototypes({ file: () => missing });
    const copy = () => {
      // As PGlite's file system opens a pool file: in a promise of its own that nothing awaits, its
      // start then waiting for ever.
      files.directory.getFileHandle("0000-pool").catch(() => {});
      return standInDb(new Promise<void>(() => {})).db as never;
    };
    const { deps, posted } = setUp({ prototypes: files, copy });
    await expect(startDatabase(OPEN, deps)).rejects.toMatchObject({ stage: "open" });
    expect(posted).toEqual([stage("opening"), { type: "uniiverse:db-failed", stage: "open", name: "NotFoundError", message: "A requested file or directory could not be found" }]);
  });

  it("ends the start for a file refused while it ran, even one the preparation got past", async () => {
    const quota = new DOMException("The quota has been exceeded", "QuotaExceededError");
    const files = prototypes({ file: () => quota });
    const { deps, posted, prepare } = setUp({ prototypes: files });
    prepare.mockImplementation(async () => {
      // As PGlite's file system grows its pool while the migrations run, in a promise nothing awaits.
      await files.directory.getFileHandle("0100-pool").catch(() => {});
      return { applied: [], checkMs: 1 };
    });
    await expect(startDatabase(CREATE, deps)).rejects.toMatchObject({ stage: "create" });
    expect(posted).toEqual([stage("creating"), { type: "uniiverse:db-failed", stage: "create", name: "QuotaExceededError", message: "The quota has been exceeded" }]);
  });

  it("asks again for a file the previous worker still holds, under the watch, and the start goes on", async () => {
    let refusals = 2;
    const files = prototypes({ handle: () => (refusals-- > 0 ? held() : null) });
    const copy = () => standInDb(files.file.createSyncAccessHandle().then(() => undefined)).db as never;
    const { deps, posted } = setUp({ prototypes: files, copy });
    let init: ((options: { meta: LocalDbMeta }) => Promise<unknown>) | undefined;
    startDbWorker(deps, async (options) => void (init = options.init as typeof init));
    await expect(init?.({ meta: OPEN })).resolves.toBeDefined();
    expect(refusals).toBe(-1);
    expect(posted.map((message) => message.type)).toEqual(["uniiverse:db-stage", "uniiverse:db-ready"]);
  });

  it("a start that fails after the disk refused a write fails for the full disk, at the stage it ended in, whatever PGlite made of it", async () => {
    const quota = new DOMException("The quota has been exceeded", "QuotaExceededError");
    // PGlite's file system turns the refusal into an Emscripten error that names nothing (FS.ErrnoError).
    const errno = { name: "ErrnoError", errno: 22 };
    const writeRefused = (files: ReturnType<typeof prototypes>) => {
      try {
        files.access.write(new Uint8Array(8192));
      } catch {
        throw errno;
      }
    };
    const atStart = prototypes({ write: () => quota });
    const failing = () => {
      // As PostgreSQL meets the refused write while it starts, and PGlite then gives up.
      const waitReady = Promise.resolve().then(() => {
        try {
          writeRefused(atStart);
        } catch {
          throw new Error("PGlite failed to initialize properly");
        }
      });
      return standInDb(waitReady).db as never;
    };
    const opening = setUp({ prototypes: atStart, copy: failing });
    await expect(startDatabase(OPEN, opening.deps)).rejects.toMatchObject({ stage: "open" });
    expect(opening.posted).toEqual([stage("opening"), { type: "uniiverse:db-failed", stage: "open", name: "QuotaExceededError", message: "The quota has been exceeded" }]);

    // While the image loads into a new copy: the Emscripten error itself.
    const loading = prototypes({ write: () => quota });
    const creating = setUp({ prototypes: loading, copy: () => standInDb(Promise.resolve().then(() => writeRefused(loading))).db as never });
    await expect(startDatabase(CREATE, creating.deps)).rejects.toMatchObject({ stage: "create" });
    expect(creating.posted.at(-1)).toEqual({ type: "uniiverse:db-failed", stage: "create", name: "QuotaExceededError", message: "The quota has been exceeded" });

    // In a migration: its stage kept.
    const migrating = prototypes({ write: () => quota });
    const upgrade = setUp({ prototypes: migrating });
    upgrade.prepare.mockImplementation(async () => {
      try {
        writeRefused(migrating);
      } catch (error) {
        throw new StageError("migrate", error, undefined, "e2e_table");
      }
      return { applied: [], checkMs: 1 };
    });
    await expect(startDatabase(OPEN, upgrade.deps)).rejects.toMatchObject({ stage: "migrate" });
    expect(upgrade.posted.at(-1)).toEqual({ type: "uniiverse:db-failed", stage: "migrate", name: "QuotaExceededError", message: "The quota has been exceeded" });
  });

  it("a write refused while the start goes on changes nothing: the copy opens", async () => {
    const quota = new DOMException("The quota has been exceeded", "QuotaExceededError");
    const files = prototypes({ write: () => quota });
    const { deps, posted, prepare } = setUp({ prototypes: files });
    prepare.mockImplementation(async () => {
      // As PostgreSQL does without a file it could not write (its relation cache's, say).
      expect(() => files.access.write(new Uint8Array(8))).toThrow(quota);
      return { applied: [], checkMs: 1 };
    });
    await expect(startDatabase(OPEN, deps)).resolves.toBeDefined();
    expect(posted.map((message) => message.type)).toEqual(["uniiverse:db-stage", "uniiverse:db-ready"]);
  });

  it("reports the database's failure to start as the open stage's", async () => {
    const { deps, posted } = setUp({ copy: () => standInDb(Promise.reject(new Error("PGlite failed to initialize properly"))).db as never });
    await expect(startDatabase(OPEN, deps)).rejects.toThrow("PGlite failed to initialize properly");
    expect(posted.at(-1)).toEqual({ type: "uniiverse:db-failed", stage: "open", name: "Error", message: "PGlite failed to initialize properly" });
  });

  it("keeps a check's stage and verdict", async () => {
    const { deps, posted, prepare } = setUp();
    prepare.mockRejectedValue(new StageError("precheck", new Error("the local copy has lost its migration ledger"), { kind: "damaged", reason: "no-ledger" }));
    await expect(startDatabase(OPEN, deps)).rejects.toBeInstanceOf(StageError);
    expect(posted.at(-1)).toMatchObject({ type: "uniiverse:db-failed", stage: "precheck", verdict: { kind: "damaged", reason: "no-ledger" } });
  });

  it("refuses a web view without synchronous access handles before PGlite starts", async () => {
    const copy = vi.fn(() => standInDb().db as never);
    const { deps, posted } = setUp({ prototypes: { directory: {}, file: {} }, copy });
    await expect(startDatabase(CREATE, deps)).rejects.toMatchObject({ stage: "features" });
    expect(copy).not.toHaveBeenCalled();
    expect(posted.at(-1)).toMatchObject({ type: "uniiverse:db-failed", stage: "features", name: "NotSupportedError" });
  });

  it("once ready, reports a refused file and the database's errors through one reporter, each kind once", async () => {
    const quota = new DOMException("The quota has been exceeded", "QuotaExceededError");
    let refuse = false;
    const files = prototypes({ file: () => (refuse ? quota : null) });
    const { db, reports } = standInDb();
    const { deps, posted } = setUp({ prototypes: files, copy: () => db as never });
    await startDatabase(OPEN, deps);
    refuse = true;
    await expect(files.directory.getFileHandle("0001-pool")).rejects.toBe(quota);
    await expect(files.directory.getFileHandle("0002-pool")).rejects.toBe(quota);
    reports[0]?.({ type: "uniiverse:db-runtime", kind: "disk-full", code: "53100", name: "DatabaseError" });
    reports[0]?.({ type: "uniiverse:db-runtime", kind: "damaged", code: "XX001", name: "DatabaseError" });
    expect(posted.slice(2)).toEqual([
      { type: "uniiverse:db-runtime", kind: "disk-full", name: "QuotaExceededError" },
      { type: "uniiverse:db-runtime", kind: "damaged", code: "XX001", name: "DatabaseError" },
    ]);
  });
});

describe("a database in memory (8s; encryption-gate.md §3.5)", () => {
  it("takes the private file system away first, then starts PGlite in memory, never the copy's factory, prepared unsealed, ready as memory", async () => {
    const order: string[] = [];
    const { db } = standInDb();
    const { deps, posted, prepare } = setUp({
      hideDisk: () => void order.push("hideDisk"),
      memory: (meta) => (order.push(`memory ${meta.seed ? "from the image" : "empty"}`), db as never),
      copy: () => {
        throw new Error("the copy's factory is not asked for a database in memory");
      },
    });
    // No access handles at all: memory needs none.
    deps.prototypes = { access: {}, directory: {}, file: {} } as never;
    prepare.mockImplementation(async (_client, options) => {
      order.push(`prepare sealed=${String(options?.sealed)}`);
      return { applied: ["0076_retire_match_prep"], checkMs: 2.5 };
    });
    await expect(startDatabase(MEMORY, deps)).resolves.toBe(db);
    expect(order).toEqual(["hideDisk", "memory empty", "prepare sealed=false"]);
    expect(prepare.mock.calls[0]![1]).toMatchObject({ sealed: false, migrations: EMBEDDED_MIGRATIONS });
    expect(posted).toEqual([stage("creating"), { type: "uniiverse:db-ready", mode: "memory", applied: ["0076_retire_match_prep"], checkMs: 2.5 }]);
    // Nothing to watch: no file is held, and no disk fills.
    expect(db.armRuntimeWatch).not.toHaveBeenCalled();
  });

  it("starts from the empty-schema image when the window sends one", async () => {
    const seen: Array<Blob | undefined> = [];
    const { deps } = setUp({ memory: (meta) => (seen.push(meta.seed), standInDb().db as never) });
    const image = new Blob(["an empty schema"]);
    await startDatabase({ ...MEMORY, seed: image }, deps);
    expect(seen).toEqual([image]);
  });

  it("fails as a new copy does: PGlite's start at create, reported and thrown", async () => {
    const { deps, posted } = setUp({ memory: () => standInDb(Promise.reject(new Error("PGlite failed to initialize properly"))).db as never });
    await expect(startDatabase(MEMORY, deps)).rejects.toBeInstanceOf(StageError);
    expect(posted.at(-1)).toMatchObject({ type: "uniiverse:db-failed", stage: "create", message: "PGlite failed to initialize properly" });
  });
});

describe("the migrations each entry applies", () => {
  it("the release entry applies this build's, whatever the meta asks", async () => {
    const { deps, prepare } = setUp();
    await startDatabase({ ...CREATE, migrations: { upto: 3, extra: ["e2e-table"] } }, deps);
    expectTheList(prepare.mock.calls[0]?.[1]?.migrations, EMBEDDED_MIGRATIONS, "the release entry's list");
  });

  it("the test entry applies the list the request makes, to the copy and to the control check alike", async () => {
    const want = [...EMBEDDED_MIGRATIONS.slice(0, 3), TEST_FIXTURES["e2e-table"]!];
    for (const meta of [CREATE, CONTROL]) {
      const { deps, prepare } = setUp({ migrations: testMigrationList });
      await startDatabase({ ...meta, migrations: { upto: 3, extra: ["e2e-table"] } }, deps);
      expectSameList(prepare.mock.calls[0]?.[1]?.migrations, want, `the test entry's list, for ${meta.mode}`);
    }
  });
});

describe("the control check", () => {
  it("makes its database on disk, in the directory it is given, through the copy's own factory: made, closed, opened again and checked as a sealed copy, then ready posted (M1-LC-1)", async () => {
    const order: string[] = [];
    const made = standInDb().db;
    const opened = standInDb().db;
    made.close.mockImplementation(async () => void order.push("made closed"));
    const databases = [made, opened];
    const copy = vi.fn((meta: LocalDbMeta) => {
      order.push(`${meta.mode} ${meta.name}`);
      return databases.shift() as never;
    });
    const { deps, posted, prepare } = setUp({ copy });
    prepare.mockImplementation(async (client, options) => {
      order.push(`${(client as unknown) === made ? "made" : "opened"} prepared, sealed: ${String(options?.sealed)}`);
      return { applied: [], checkMs: 1.5 };
    });
    await expect(startDatabase(CONTROL, deps)).resolves.toBe(opened);
    // Never the copy's directory, and never from an image: the window names the control check's own.
    expect(copy.mock.calls.map(([meta]) => meta)).toEqual([
      { mode: "create", name: "uniiverse-copy-control" },
      { mode: "open", name: "uniiverse-copy-control" },
    ]);
    expect(order).toEqual(["create uniiverse-copy-control", "made prepared, sealed: false", "made closed", "open uniiverse-copy-control", "opened prepared, sealed: true"]);
    expect(opened.close).not.toHaveBeenCalled();
    expect(opened.armRuntimeWatch).not.toHaveBeenCalled();
    expect(posted).toEqual([stage("creating"), { type: "uniiverse:db-ready", mode: "control", applied: [], checkMs: 1.5 }]);
  });

  it("reports PGlite's failure to start on disk as the control check's, whether making its database or opening it again (M1-LC-1)", async () => {
    const failedStart = () => new Error("PGlite failed to initialize properly");
    const making = setUp({
      copy: () => {
        throw failedStart();
      },
    });
    await expect(startDatabase(CONTROL, making.deps)).rejects.toThrow("PGlite failed to initialize properly");
    expect(making.posted).toEqual([stage("creating"), { type: "uniiverse:db-failed", stage: "control", name: "Error", message: "PGlite failed to initialize properly" }]);

    // Made, then refused as it is opened again.
    let starts = 0;
    const reopening = setUp({ copy: () => (starts++ === 0 ? standInDb() : standInDb(Promise.reject(failedStart()))).db as never });
    await expect(startDatabase(CONTROL, reopening.deps)).rejects.toThrow("PGlite failed to initialize properly");
    expect(reopening.posted.at(-1)).toEqual({ type: "uniiverse:db-failed", stage: "control", name: "Error", message: "PGlite failed to initialize properly" });
    expect(reopening.prepare).toHaveBeenCalledTimes(1);
  });

  it("runs under the handle watch, as the copy's start does: a file that cannot be opened ends it at once, and a refused write is a full disk (M1-LC-1)", async () => {
    const missing = new DOMException("A requested file or directory could not be found", "NotFoundError");
    const unreadable = prototypes({ file: () => missing });
    const waiting = setUp({
      prototypes: unreadable,
      copy: () => {
        unreadable.directory.getFileHandle("0000-pool").catch(() => {});
        return standInDb(new Promise<void>(() => {})).db as never;
      },
    });
    await expect(startDatabase(CONTROL, waiting.deps)).rejects.toBeInstanceOf(StageError);
    expect(waiting.posted.at(-1)).toEqual({ type: "uniiverse:db-failed", stage: "control", name: "NotFoundError", message: "A requested file or directory could not be found" });

    const quota = new DOMException("The quota has been exceeded", "QuotaExceededError");
    const full = prototypes({ write: () => quota });
    const refused = setUp({ prototypes: full });
    refused.prepare.mockImplementation(async () => {
      try {
        full.access.write(new Uint8Array(8192));
      } catch (error) {
        throw new StageError("migrate", error, undefined, "0001_example");
      }
      return { applied: [], checkMs: 1 };
    });
    await expect(startDatabase(CONTROL, refused.deps)).rejects.toBeInstanceOf(StageError);
    expect(refused.posted.at(-1)).toEqual({ type: "uniiverse:db-failed", stage: "control", name: "QuotaExceededError", message: "The quota has been exceeded" });
  });

  it("refuses a web view without synchronous access handles before PGlite starts, as the control check's failure", async () => {
    const copy = vi.fn(() => standInDb().db as never);
    const { deps, posted } = setUp({ prototypes: { directory: {}, file: {} }, copy });
    await expect(startDatabase(CONTROL, deps)).rejects.toBeInstanceOf(StageError);
    expect(copy).not.toHaveBeenCalled();
    expect(posted.at(-1)).toMatchObject({ type: "uniiverse:db-failed", stage: "control", name: "NotSupportedError" });
  });

  it("reports any failure as the control check's, with the migration that failed", async () => {
    const { deps, posted, prepare } = setUp();
    const cause = Object.assign(new messages.DatabaseError("syntax error at or near \"x\"", 0, "error"), { code: "42601" });
    prepare.mockRejectedValue(new StageError("migrate", new Error("Failed query: x", { cause }), undefined, "0042_example"));
    await expect(startDatabase(CONTROL, deps)).rejects.toBeInstanceOf(StageError);
    expect(posted.at(-1)).toEqual({ type: "uniiverse:db-failed", stage: "control", name: "DatabaseError", code: "42601", tag: "0042_example", message: 'syntax error at or near "x"' });
  });
});
