import { describe, expect, it } from "vitest";
import { CopyBusyError, CopyStorageError } from "./copy-files";
import { classify, failureOf, type CopyFailure } from "./copy-lifecycle";
import { CopyOpenError, CopyStuckError, WorkerLoadError } from "./db-messages";

/*
  The classifier (copy-lifecycle.ts): every row of the table, with its precedence, and the window's
  own errors as it reads them. openCopy, on real PGlite over real files, is
  tests/db/desktop-local-copy.test.ts's (part 2).
*/

const sealed = { creating: false, estimateLow: false };
const creating = { creating: true, estimateLow: false };
const f = (stage: CopyFailure["stage"], fields: Partial<CopyFailure> = {}): CopyFailure => ({ stage, message: "a failure", ...fields });

describe("classify, row by row", () => {
  it("1. unsupported: the features stage, a WebAssembly CompileError or LinkError", () => {
    expect(classify(f("features", { name: "NotSupportedError" }), sealed)).toBe("unsupported");
    expect(classify(f("open", { name: "CompileError" }), sealed)).toBe("unsupported");
    expect(classify(f("create", { name: "LinkError" }), creating)).toBe("unsupported");
  });

  it("2. busy: NoModificationAllowedError at any stage, from PGlite's own open or from the handle watch", () => {
    for (const stage of ["open", "create", "precheck", "migrate", "postcheck"] as const) expect(classify(f(stage, { name: "NoModificationAllowedError" }), sealed)).toBe("busy");
    expect(classify(f("create", { name: "NoModificationAllowedError" }), creating)).toBe("busy");
  });

  it("3. storage-full: 53100, QuotaExceededError, the hint, the messages, or a low estimate at open, create or migrate", () => {
    expect(classify(f("migrate", { code: "53100", name: "DatabaseError" }), sealed)).toBe("storage-full");
    expect(classify(f("postcheck", { name: "QuotaExceededError" }), sealed)).toBe("storage-full");
    expect(classify(f("migrate", { code: "XX000", name: "DatabaseError", hint: "Check free disk space.", message: 'could not extend file "base/5/16384": wrote only 4096 of 8192 bytes' }), sealed)).toBe("storage-full");
    expect(classify(f("migrate", { code: "58030", message: 'could not extend file "base/5/16384": File too large' }), sealed)).toBe("storage-full");
    expect(classify(f("create", { message: "No space left on device" }), creating)).toBe("storage-full");
    for (const stage of ["open", "create", "migrate"] as const) expect(classify(f(stage, { name: "TypeError" }), { creating: false, estimateLow: true })).toBe("storage-full");
    // The watchdog watches the opening: an opening that hangs on a nearly full disk is the disk's.
    expect(classify(f("watchdog"), { creating: false, estimateLow: true })).toBe("storage-full");
    // A low estimate alone says nothing of a postcheck: that is damage.
    expect(classify(f("postcheck", { code: "XX001" }), { creating: false, estimateLow: true })).toBe("damaged");
  });

  it("4. resources: 53200, 53000, a RangeError about memory", () => {
    expect(classify(f("migrate", { code: "53200" }), sealed)).toBe("resources");
    expect(classify(f("open", { code: "53000" }), sealed)).toBe("resources");
    expect(classify(f("open", { name: "RangeError", message: "WebAssembly.Memory(): could not allocate memory" }), sealed)).toBe("resources");
    expect(classify(f("open", { name: "RangeError", message: "Invalid array length" }), sealed)).toBe("unknown");
  });

  it("5. stuck: the watchdog, with room on the disk", () => {
    expect(classify(f("watchdog"), sealed)).toBe("stuck");
  });

  it("6. storage-unavailable: the private file system's refusals, a seal that cannot be read, class 58 while creating", () => {
    for (const name of ["NotReadableError", "SecurityError", "NotAllowedError", "UnknownError", "InvalidStateError", "AbortError"]) expect(classify(f("open", { name }), sealed)).toBe("storage-unavailable");
    expect(classify(f("seal", { name: "NotFoundError" }), sealed)).toBe("storage-unavailable");
    // A seal that cannot be written, whatever the error: before row 7's "anything else while creating".
    expect(classify(f("seal", { name: "TypeError" }), creating)).toBe("storage-unavailable");
    expect(classify(f("create", { code: "58P01", name: "DatabaseError" }), creating)).toBe("storage-unavailable");
  });

  it("7. app-broken: the control check, the worker's script, anything else while creating", () => {
    expect(classify(f("control", { code: "42601", name: "DatabaseError" }), sealed)).toBe("app-broken");
    expect(classify(f("load"), sealed)).toBe("app-broken");
    for (const failure of [f("create", { name: "TypeError" }), f("migrate", { code: "42P01" }), f("postcheck", { code: "XX001" }), f("precheck", { verdict: { kind: "damaged", reason: "no-ledger" } })]) expect(classify(failure, creating)).toBe("app-broken");
  });

  it("8. incompatible: the precheck's verdict", () => {
    expect(classify(f("precheck", { verdict: { kind: "incompatible", reason: "newer-version" } }), sealed)).toBe("incompatible");
    expect(classify(f("precheck", { verdict: { kind: "incompatible", reason: "changed-migration" } }), sealed)).toBe("incompatible");
  });

  it("9. damaged: the verdict, any postcheck failure, the open stage's signs, class XX or 58 in the precheck or the migrations", () => {
    expect(classify(f("precheck", { verdict: { kind: "damaged", reason: "no-ledger" } }), sealed)).toBe("damaged");
    expect(classify(f("postcheck", { verdict: { kind: "damaged", reason: "missing-table" } }), sealed)).toBe("damaged");
    for (const code of ["XX001", "XX002", "58P01", "58030"]) expect(classify(f("postcheck", { code }), sealed)).toBe("damaged");
    expect(classify(f("postcheck", { name: "TypeError", message: "Cannot read properties of undefined (reading 'sh')" }), sealed)).toBe("damaged");
    expect(classify(f("open", { name: "SyntaxError", message: "Unexpected token" }), sealed)).toBe("damaged");
    expect(classify(f("open", { name: "NotFoundError" }), sealed)).toBe("damaged");
    expect(classify(f("open", { name: "Error", message: "PGlite failed to initialize properly" }), sealed)).toBe("damaged");
    expect(classify(f("precheck", { code: "XX001", name: "DatabaseError" }), sealed)).toBe("damaged");
    expect(classify(f("migrate", { code: "XX002" }), sealed)).toBe("damaged");
    expect(classify(f("migrate", { code: "58P01" }), sealed)).toBe("damaged");
  });

  it("10. cannot-upgrade: anything else in the migrations of a sealed copy", () => {
    expect(classify(f("migrate", { code: "23502", tag: "e2e_not_null" }), sealed)).toBe("cannot-upgrade");
    expect(classify(f("migrate", { code: "42P01" }), sealed)).toBe("cannot-upgrade");
  });

  it("11. unknown: anything else", () => {
    expect(classify(f("open", { name: "TypeError" }), sealed)).toBe("unknown");
    expect(classify(f("precheck", { code: "42501" }), sealed)).toBe("unknown");
  });
});

describe("classify, the precedence the design names", () => {
  it("QuotaExceededError in the postcheck is storage-full, not damaged", () => {
    expect(classify(f("postcheck", { name: "QuotaExceededError" }), sealed)).toBe("storage-full");
  });

  it("XX000 with the hint during the migrations is storage-full, not damaged", () => {
    expect(classify(f("migrate", { code: "XX000", hint: "Check free disk space." }), sealed)).toBe("storage-full");
  });

  it("53200 during the migrations is resources, not cannot-upgrade", () => {
    expect(classify(f("migrate", { code: "53200" }), sealed)).toBe("resources");
  });

  it("NotFoundError at the open of a sealed copy is damaged; a seal that cannot be read is storage-unavailable", () => {
    expect(classify(f("open", { name: "NotFoundError" }), sealed)).toBe("damaged");
    expect(classify(f("seal", { name: "NotReadableError" }), sealed)).toBe("storage-unavailable");
  });

  it("busy comes before storage-full, and storage-full before everything after it", () => {
    expect(classify(f("postcheck", { name: "NoModificationAllowedError", hint: "Check free disk space." }), sealed)).toBe("busy");
    expect(classify(f("control", { code: "53100" }), sealed)).toBe("storage-full");
  });
});

describe("the window's errors, as classify reads them", () => {
  it("the worker's report, as it came", () => {
    const failure = { type: "uniiverse:db-failed", stage: "postcheck", name: "DatabaseError", code: "XX001", message: "invalid page in block 0" } as const;
    expect(failureOf(new CopyOpenError(failure), "open")).toEqual({ stage: "postcheck", name: "DatabaseError", code: "XX001", message: "invalid page in block 0" });
  });

  it("the worker's script, the watchdog, a held or refused file, and anything else at the window's step", () => {
    expect(failureOf(new WorkerLoadError("the worker failed to load"), "open")).toEqual({ stage: "load", message: "the worker failed to load" });
    expect(failureOf(new CopyStuckError("still opening after 60 s"), "open")).toEqual({ stage: "watchdog", message: "still opening after 60 s" });
    const held = new DOMException("held", "NoModificationAllowedError");
    expect(failureOf(new CopyBusyError("uniiverse-copy is held", { cause: held }), "delete")).toEqual({ stage: "delete", name: "NoModificationAllowedError", message: "uniiverse-copy is held" });
    const unreadable = new DOMException("unreadable", "NotReadableError");
    expect(failureOf(new CopyStorageError("the seal cannot be read", { cause: unreadable }), "seal")).toEqual({ stage: "seal", name: "NotReadableError", message: "the seal cannot be read" });
    expect(failureOf(new TypeError("Failed to fetch"), "create")).toEqual({ stage: "create", name: "TypeError", message: "Failed to fetch" });
    expect(failureOf("a string", "open")).toEqual({ stage: "open", message: "a string" });
  });
});
