import { messages } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { StageError } from "./db-check";
import { CopyOpenError, CopyStuckError, dbFailure, dbReady, dbStage, isDbFailure, isDbReady, isDbRuntime, isDbStage, reportOnce, WorkerLoadError, type DbRuntime } from "./db-messages";

/*
  What the database worker tells the window (db-messages.ts): every message with its guard, and a
  failure as the window hears it, read from the StageError the preparation throws (db-check.ts) and
  the database's own error under it.
*/

/** The database's own error, as PGlite throws it: a pg-protocol DatabaseError, whose own name is "error". */
function databaseError(message: string, fields: { code?: string; routine?: string; hint?: string } = {}) {
  return Object.assign(new messages.DatabaseError(message, 0, "error"), fields);
}

describe("the messages and their guards", () => {
  it("a stage, at each of its three values, and nothing else", () => {
    for (const stage of ["opening", "creating", "updating"] as const) expect(isDbStage(dbStage(stage))).toBe(true);
    expect(isDbStage({ type: "uniiverse:db-stage", stage: "migrating" })).toBe(false);
    expect(isDbStage({ type: "uniiverse:db-ready", stage: "opening" })).toBe(false);
    expect(isDbStage(null)).toBe(false);
  });

  it("ready, with its mode, the migrations applied and the check's time", () => {
    expect(dbReady("open", { applied: ["0076_x"], checkMs: 12.5 })).toEqual({ type: "uniiverse:db-ready", mode: "open", applied: ["0076_x"], checkMs: 12.5 });
    for (const mode of ["open", "create", "control"] as const) expect(isDbReady(dbReady(mode, { applied: [], checkMs: 1 }))).toBe(true);
    expect(isDbReady({ type: "uniiverse:db-ready", mode: "repair", applied: [], checkMs: 1 })).toBe(false);
    expect(isDbReady({ type: "uniiverse:db-ready", mode: "open", applied: [7], checkMs: 1 })).toBe(false);
    expect(isDbReady({ type: "uniiverse:db-ready", mode: "open", applied: [], checkMs: Number.NaN })).toBe(false);
    expect(isDbReady({ type: "uniiverse:db-ready", mode: "open", checkMs: 1 })).toBe(false);
  });

  it("failed, with a stage, optional strings and a verdict of a known kind and reason", () => {
    expect(isDbFailure({ type: "uniiverse:db-failed", stage: "open", message: "x" })).toBe(true);
    expect(isDbFailure({ type: "uniiverse:db-failed", stage: "postcheck", name: "DatabaseError", code: "XX001", routine: "r", hint: "h", tag: "t", verdict: { kind: "damaged", reason: "missing-table" }, message: "x" })).toBe(true);
    expect(isDbFailure({ type: "uniiverse:db-failed", message: "x" })).toBe(false);
    expect(isDbFailure({ type: "uniiverse:db-failed", stage: "rebuild", message: "x" })).toBe(false);
    expect(isDbFailure({ type: "uniiverse:db-failed", stage: "open" })).toBe(false);
    expect(isDbFailure({ type: "uniiverse:db-failed", stage: "open", code: 1, message: "x" })).toBe(false);
    expect(isDbFailure({ type: "uniiverse:db-failed", stage: "open", verdict: { kind: "broken", reason: "no-ledger" }, message: "x" })).toBe(false);
    expect(isDbFailure({ type: "uniiverse:db-failed", stage: "open", verdict: { kind: "damaged", reason: "gone" }, message: "x" })).toBe(false);
  });

  it("runtime, of the three kinds", () => {
    for (const kind of ["damaged", "disk-full", "crashed"] as const) expect(isDbRuntime({ type: "uniiverse:db-runtime", kind })).toBe(true);
    expect(isDbRuntime({ type: "uniiverse:db-runtime", kind: "damaged", code: "XX001", name: "DatabaseError" })).toBe(true);
    expect(isDbRuntime({ type: "uniiverse:db-runtime", kind: "slow" })).toBe(false);
    expect(isDbRuntime({ type: "uniiverse:db-runtime", kind: "damaged", code: 58 })).toBe(false);
  });
});

describe("a failure as the window hears it", () => {
  it("takes the stage and the verdict from the check's StageError", () => {
    const failure = dbFailure(new StageError("precheck", new Error("the local copy has lost its migration ledger"), { kind: "damaged", reason: "no-ledger" }), "open");
    expect(failure).toEqual({ type: "uniiverse:db-failed", stage: "precheck", name: "Error", verdict: { kind: "damaged", reason: "no-ledger" }, message: "the local copy has lost its migration ledger" });
    expect(isDbFailure(failure)).toBe(true);
  });

  it("takes the code, routine and hint from the database's error and the tag from the migrator, named DatabaseError, never 'error'", () => {
    const cause = databaseError('column "x" of relation "e2e_t" contains null values', { code: "23502", routine: "ATRewriteTable", hint: "a hint" });
    const wrapped = new Error("Failed query: ALTER TABLE e2e_t ALTER x SET NOT NULL", { cause });
    expect(cause.name).toBe("error");
    expect(dbFailure(new StageError("migrate", wrapped, undefined, "e2e_not_null"), "open")).toEqual({
      type: "uniiverse:db-failed",
      stage: "migrate",
      name: "DatabaseError",
      code: "23502",
      routine: "ATRewriteTable",
      hint: "a hint",
      tag: "e2e_not_null",
      message: 'column "x" of relation "e2e_t" contains null values',
    });
  });

  it("passes a DOMException's name through, with the stage the worker was in", () => {
    expect(dbFailure(new DOMException("Access Handles cannot be created if there is another open Access Handle", "NoModificationAllowedError"), "open")).toEqual({
      type: "uniiverse:db-failed",
      stage: "open",
      name: "NoModificationAllowedError",
      message: "Access Handles cannot be created if there is another open Access Handle",
    });
    expect(dbFailure(new SyntaxError("Unexpected token"), "open")).toMatchObject({ stage: "open", name: "SyntaxError" });
  });

  it("keeps the innermost cause's message, and the outermost StageError's stage", () => {
    const migrate = new StageError("migrate", new Error("Failed query: CREATE TYPE …", { cause: databaseError('type "player_group" already exists', { code: "42710" }) }), undefined, "0001_init");
    const failure = dbFailure(new StageError("control", migrate), "control");
    expect(failure).toMatchObject({ stage: "control", tag: "0001_init", code: "42710", message: 'type "player_group" already exists' });
  });

  it("reads anything thrown, even what is not an Error", () => {
    expect(dbFailure("the disk is full", "create")).toEqual({ type: "uniiverse:db-failed", stage: "create", message: "the disk is full" });
  });

  it("says Emscripten's file system error by its errno, never '[object Object]', alone or under a StageError", () => {
    // As PGlite's file system throws it (FS.ErrnoError, 0.6.1): not an Error, a name and an errno.
    class ErrnoError {
      name = "ErrnoError";
      constructor(readonly errno: number) {}
    }
    expect(dbFailure(new StageError("create", new ErrnoError(22)), "create")).toEqual({ type: "uniiverse:db-failed", stage: "create", name: "ErrnoError", message: "file system error 22" });
    expect(dbFailure(new ErrnoError(44), "open")).toEqual({ type: "uniiverse:db-failed", stage: "open", name: "ErrnoError", message: "file system error 44" });
    // An object of that name without an errno is read as before.
    expect(dbFailure({ name: "ErrnoError" }, "open")).toEqual({ type: "uniiverse:db-failed", stage: "open", name: "ErrnoError", message: "[object Object]" });
  });
});

describe("the window's errors for a start that failed", () => {
  it("carries the worker's failure whole, and says it in the start failure's words", () => {
    const failure = dbFailure(new StageError("postcheck", databaseError("invalid page in block 0 of relation base/5/16384", { code: "XX001" })), "open");
    const error = new CopyOpenError(failure);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("CopyOpenError");
    expect(error.failure).toBe(failure);
    expect(error.message).toBe("The local database could not be opened: invalid page in block 0 of relation base/5/16384");
  });

  it("names a worker that did not load and an opening the window stopped waiting for", () => {
    expect(new WorkerLoadError("the worker failed to load")).toMatchObject({ name: "WorkerLoadError", message: "the worker failed to load" });
    expect(new CopyStuckError("still opening after 60 s")).toMatchObject({ name: "CopyStuckError", message: "still opening after 60 s" });
  });
});

describe("runtime messages, once each", () => {
  it("says each kind once for the worker's life", () => {
    const posted: DbRuntime[] = [];
    const report = reportOnce((message) => posted.push(message));
    report({ type: "uniiverse:db-runtime", kind: "disk-full", code: "53100" });
    report({ type: "uniiverse:db-runtime", kind: "disk-full", name: "QuotaExceededError" });
    report({ type: "uniiverse:db-runtime", kind: "damaged", code: "XX001" });
    report({ type: "uniiverse:db-runtime", kind: "damaged", code: "58P01" });
    expect(posted).toEqual([
      { type: "uniiverse:db-runtime", kind: "disk-full", code: "53100" },
      { type: "uniiverse:db-runtime", kind: "damaged", code: "XX001" },
    ]);
  });
});
