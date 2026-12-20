import { describe, expect, it, vi } from "vitest";
import { CONTROL_NAME, COPY_NAME, COPY_PG_MAJOR, CopyBusyError, CopyStorageError, SEAL_NAME, type CopyRoot } from "./copy-files";
import { classify, CopyStop, failureOf, openCopy, type CopyDeps, type CopyFailure, type RebuildKind } from "./copy-lifecycle";
import { CopyOpenError, CopyStuckError, dbFailure, dbReady, WorkerLoadError } from "./db-messages";
import type { RecoveryLog } from "./recovery-log";

/*
  The classifier (copy-lifecycle.ts): every row of the table, with its precedence, and the window's
  own errors as it reads them; the store openCopy is given: a copy in memory touches nothing on
  disk and never asks persist(); and a rebuild's times (rebuildMs), on a stand-in root whose clock
  moves only as each step runs. openCopy on disk, on real PGlite over real files, is
  tests/db/desktop-local-copy.test.ts's (part 2).
*/

const sealed = { creating: false, estimateLow: false };
const creating = { creating: true, estimateLow: false };
const f = (stage: CopyFailure["stage"], fields: Partial<CopyFailure> = {}): CopyFailure => ({ stage, message: "a failure", ...fields });

/** The record's account: the one a start opens the copy for (CopyDeps.account). */
const ACCOUNT = "9c3e1f2a-4b5d-4e6f-8a7b-0c1d2e3f4a5b";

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

  it("3. storage-full: 53100, QuotaExceededError, the hint, the messages, or a low estimate at open, create, migrate or the control check", () => {
    expect(classify(f("migrate", { code: "53100", name: "DatabaseError" }), sealed)).toBe("storage-full");
    expect(classify(f("postcheck", { name: "QuotaExceededError" }), sealed)).toBe("storage-full");
    expect(classify(f("migrate", { code: "XX000", name: "DatabaseError", hint: "Check free disk space.", message: 'could not extend file "base/5/16384": wrote only 4096 of 8192 bytes' }), sealed)).toBe("storage-full");
    expect(classify(f("migrate", { code: "58030", message: 'could not extend file "base/5/16384": File too large' }), sealed)).toBe("storage-full");
    expect(classify(f("create", { message: "No space left on device" }), creating)).toBe("storage-full");
    for (const stage of ["open", "create", "migrate"] as const) expect(classify(f(stage, { name: "TypeError" }), { creating: false, estimateLow: true })).toBe("storage-full");
    // The control check makes a database on disk: on a nearly full disk, its failure is the disk's, not a broken build (M1-LC-1).
    expect(classify(f("control", { name: "Error", message: "PGlite failed to initialize properly" }), { creating: true, estimateLow: true })).toBe("storage-full");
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

describe("the store openCopy is given", () => {
  const client = { close: async () => {} };
  const report = dbReady("create", { applied: ["0076_x"], checkMs: 4 });
  /** Stand-ins that record every call, for a copy in memory: the disk, the log and persist() must not be asked. */
  function standIns(fields: Partial<CopyDeps<typeof client>> = {}) {
    const calls: string[] = [];
    const seen = (name: string) => () => void calls.push(name);
    const deps: CopyDeps<typeof client> = {
      store: "memory",
      supported: false,
      root: async () => {
        calls.push("root");
        throw new Error("the disk is not asked for a copy in memory");
      },
      open: async (meta, onStage) => {
        calls.push(`open ${meta.mode} ${meta.store}${meta.seed ? " with the image" : ""}${meta.migrations ? ` ${JSON.stringify(meta.migrations)}` : ""}`);
        onStage("creating");
        return { client, report };
      },
      control: async () => void calls.push("control"),
      log: { read: () => (calls.push("log read"), { rebuilds: [] }), recordRebuild: seen("recordRebuild"), markDamaged: seen("markDamaged"), requestRepair: seen("requestRepair"), clearRepair: seen("clearRepair"), keepMarksFor: seen("keepMarksFor") },
      now: () => 0,
      sleep: async () => {},
      estimate: async () => (calls.push("estimate"), {}),
      release: false,
      image: async () => (calls.push("image"), new Blob(["the image"])),
      newCopyId: () => "a-copy",
      app: "2.0.0-test",
      account: ACCOUNT,
      onStage: (stage) => void calls.push(`stage ${JSON.stringify(stage)}`),
      persist: async () => (calls.push("persist"), true),
      found: seen("found"),
      ...fields,
    };
    return { deps, calls };
  }

  it("in memory: made from the image in a test build, without the disk, the log, a seal or persist(), whatever the web view supports", async () => {
    const { deps, calls } = standIns();
    expect(await openCopy(deps)).toEqual({ store: "memory", client, report });
    expect(calls).toEqual(["image", "open create memory with the image", 'stage "creating"']);
  });

  it("in memory: empty in a release build, with the test migrations a test build asks for passed on", async () => {
    const release = standIns({ release: true });
    await openCopy(release.deps);
    expect(release.calls).toEqual(["open create memory", 'stage "creating"']);
    const withMigrations = standIns({ migrations: { upto: 70 } });
    await openCopy(withMigrations.deps);
    expect(withMigrations.calls).toContain('open create memory with the image {"upto":70}');
  });

  it("in memory: a failure stops the start as one while creating does, at once, with no copy to repair", async () => {
    const failing = (error: Error) => vi.fn(async () => Promise.reject(new CopyOpenError(dbFailure(error, "create"))));
    const broken = standIns({ open: failing(new Error("relation does not exist")) });
    const stop = await openCopy(broken.deps).catch((caught: unknown) => caught);
    expect(stop).toBeInstanceOf(CopyStop);
    // Nothing on disk was found, or touched: a copy in memory is made at every start (7O-UNCHANGED).
    expect(stop).toMatchObject({ reason: "app-broken", copyId: null, copy: "none", failure: { stage: "create", message: "relation does not exist" } });
    const memory = standIns({ open: failing(new RangeError("WebAssembly.Memory(): could not allocate memory")) });
    expect(await openCopy(memory.deps).catch((caught: unknown) => caught)).toMatchObject({ reason: "resources", copy: "none" });
    // Asked once each, and nothing else: no retry, no disk, no persist().
    expect([vi.mocked(broken.deps.open).mock.calls.length, vi.mocked(memory.deps.open).mock.calls.length]).toEqual([1, 1]);
    expect([...broken.calls, ...memory.calls]).toEqual(["image", "image"]);
  });

  it("on disk: a web view without the private file system stops as unsupported before the disk is asked", async () => {
    const { deps, calls } = standIns({ store: "opfs", supported: false });
    expect(await openCopy(deps).catch((caught: unknown) => caught)).toMatchObject({ reason: "unsupported", failure: null, copyId: null, copy: "none" });
    expect(calls).toEqual([]);
  });
});

describe("a rebuild's times (rebuildMs): the control check, the old copy's removal and the new copy's making", () => {
  const client = { close: async () => {} };
  const SEALED = { format: 1, copyId: "old-copy", createdAt: "2026-12-01T09:00:00.000Z", createdBy: "image", pgMajor: 19, app: "2.0.0-test", account: ACCOUNT } as const;
  const notFound = (name: string) => new DOMException(`${name} is not there`, "NotFoundError");
  type Disk = Map<string, string | null>;
  interface OnDisk {
    /** The root's entries: a null entry is a directory, a string a file's text. */
    entries?: Array<[string, string | null]>;
    /** How far each recorded call moves the clock (ms). */
    takes?: Record<string, number>;
    /** What the opening of the copy on disk throws, once it has said it is opening. */
    atOpen?: Error;
    /** Stand-ins to use instead, given the recorder and the disk; the copy stays on disk. */
    fields?: (stand: { step: (call: string) => void; disk: Disk }) => Partial<Omit<CopyDeps<typeof client>, "store">>;
  }

  /**
   * openCopy on disk, on stand-ins: the private file system's root in memory, the workers, the log
   * and persist(), on a clock that moves only as a step runs. Each call is recorded, then moves the
   * clock by what `takes` gives it, so the only times openCopy can report are the steps' own.
   */
  function onDisk({ entries = [], takes = {}, atOpen, fields }: OnDisk = {}) {
    const calls: string[] = [];
    const clock = { now: Date.parse("2026-12-11T10:00:00Z") };
    const step = (call: string) => {
      calls.push(call);
      clock.now += takes[call] ?? 0;
    };
    const disk: Disk = new Map(entries);
    const root: CopyRoot = {
      getDirectoryHandle: async (name) => {
        step(`getDirectoryHandle ${name}`);
        if (disk.get(name) !== null) throw notFound(name);
        return {};
      },
      getFileHandle: async (name, options) => {
        step(`getFileHandle ${name}${options?.create ? " create" : ""}`);
        if (typeof disk.get(name) !== "string" && !options?.create) throw notFound(name);
        let written = "";
        return {
          getFile: async () => ({ text: async () => disk.get(name) ?? "" }),
          createWritable: async () => ({ write: async (data: string) => void (written += data), close: async () => void disk.set(name, written), abort: async () => {} }),
        };
      },
      removeEntry: async (name) => {
        step(`removeEntry ${name}`);
        if (!disk.has(name)) throw notFound(name);
        disk.delete(name);
      },
    };
    const deps: CopyDeps<typeof client> & { store: "opfs" } = {
      store: "opfs",
      supported: true,
      root: async () => root,
      open: async (meta, onStage) => {
        step(`open ${meta.mode}`);
        onStage(meta.mode === "create" ? "creating" : "opening");
        if (meta.mode === "open" && atOpen) throw atOpen;
        if (meta.mode === "create") disk.set(COPY_NAME, null);
        return { client, report: dbReady(meta.mode, { applied: [], checkMs: 4 }) };
      },
      // The control check makes its database in a directory of its own, which the start removes after it.
      control: async () => {
        step("control");
        disk.set(CONTROL_NAME, null);
      },
      log: { read: () => ({ rebuilds: [] }), recordRebuild: () => step("recordRebuild"), markDamaged: () => step("markDamaged"), requestRepair: () => step("requestRepair"), clearRepair: () => step("clearRepair"), keepMarksFor: () => step("keepMarksFor") },
      now: () => clock.now,
      sleep: async () => {},
      estimate: async () => ({}),
      release: false,
      image: async () => (step("image"), new Blob(["the image"])),
      newCopyId: () => "new-copy",
      app: "2.0.0-test",
      account: ACCOUNT,
      onStage: (stage) => step(`stage ${JSON.stringify(stage)}`),
      persist: async () => (step("persist"), true),
      ...fields?.({ step, disk }),
    };
    return { deps, calls, disk };
  }

  const sealedCopy = (): Array<[string, string | null]> => [
    [COPY_NAME, null],
    [SEAL_NAME, JSON.stringify(SEALED)],
  ];

  it("a rebuild reports how long each of its three steps took, read from deps.now around each, its steps in the order they always ran", async () => {
    const { deps, calls } = onDisk({
      entries: sealedCopy(),
      // Before the rebuild, and not counted: the seal read and the opening. Then the control check
      // (its directory removed after it), the deletion, and the new copy (persist() asked last).
      takes: { [`getFileHandle ${SEAL_NAME}`]: 5, "open open": 600, control: 1000, [`removeEntry ${CONTROL_NAME}`]: 250, [`removeEntry ${COPY_NAME}`]: 300, "open create": 4000, persist: 20 },
      // The opening finds one of the copy's files gone (the handle watch's NotFoundError): damaged.
      atOpen: new CopyOpenError(dbFailure(notFound("a pool file"), "open")),
    });
    const opened = await openCopy(deps);
    expect(opened).toMatchObject({ store: "opfs", repaired: "damaged", seal: { copyId: "new-copy", createdBy: "image" } });
    expect(opened.rebuildMs).toEqual({ control: 1250, remove: 300, create: 4020 });
    // Told, checked, counted, deleted (the seal first), made, sealed: as before the times were read.
    expect(calls).toEqual([
      `getDirectoryHandle ${COPY_NAME}`,
      `getFileHandle ${SEAL_NAME}`,
      "open open",
      'stage "opening"',
      'stage {"replacing":"damaged"}',
      `getDirectoryHandle ${CONTROL_NAME}`,
      "control",
      `getDirectoryHandle ${CONTROL_NAME}`,
      `removeEntry ${CONTROL_NAME}`,
      `getDirectoryHandle ${CONTROL_NAME}`,
      "recordRebuild",
      `removeEntry ${SEAL_NAME}`,
      `removeEntry ${COPY_NAME}`,
      `getDirectoryHandle ${COPY_NAME}`,
      "image",
      "open create",
      'stage "creating"',
      `getFileHandle ${SEAL_NAME} create`,
      "keepMarksFor",
      "persist",
    ]);
  });

  it("an open with no rebuild reports none: a sealed copy opened, a first copy made, an unfinished one made again", async () => {
    const sealed = onDisk({ entries: sealedCopy(), takes: { "open open": 600 } });
    const opened = await openCopy(sealed.deps);
    expect(opened).toEqual({ client, report: dbReady("open", { applied: [], checkMs: 4 }), store: "opfs", seal: SEALED });
    const first = onDisk({ takes: { "open create": 4000 } });
    const made = await openCopy(first.deps);
    expect(made).toMatchObject({ store: "opfs", seal: { copyId: "new-copy" }, persisted: true });
    const unfinished = onDisk({ entries: [[COPY_NAME, null]], takes: { [`removeEntry ${COPY_NAME}`]: 300, "open create": 4000 } });
    const finished = await openCopy(unfinished.deps);
    expect(unfinished.calls).toContain(`removeEntry ${COPY_NAME}`);
    for (const copy of [opened, made, finished]) {
      expect(copy).not.toHaveProperty("rebuildMs");
      expect(copy).not.toHaveProperty("repaired");
    }
  });

  it("a rebuild that fails at the control check reports none and deletes nothing, as before: the copy kept, the rebuild not counted", async () => {
    const { deps, calls, disk } = onDisk({
      entries: sealedCopy(),
      takes: { control: 1000 },
      fields: ({ step, disk: onIt }) => ({
        // The copy marked damaged while the app ran: rebuilt without opening it.
        log: { read: () => ({ rebuilds: [], damaged: { copyId: SEALED.copyId } }), recordRebuild: () => step("recordRebuild"), markDamaged: () => {}, requestRepair: () => {}, clearRepair: () => {}, keepMarksFor: () => step("keepMarksFor") },
        control: async () => {
          step("control");
          onIt.set(CONTROL_NAME, null);
          throw new Error("a migration of this build failed");
        },
      }),
    });
    const stop = await openCopy(deps).catch((caught: unknown) => caught);
    expect(stop).toBeInstanceOf(CopyStop);
    expect(stop).toMatchObject({ reason: "app-broken", copyId: SEALED.copyId, copy: "kept", failure: { stage: "control", message: "a migration of this build failed" } });
    expect(stop).not.toHaveProperty("rebuildMs");
    // Only the control check's own directory was removed; the copy and its seal are as they were.
    expect(calls.filter((call) => call.startsWith("removeEntry"))).toEqual([`removeEntry ${CONTROL_NAME}`]);
    expect([...disk.keys()].sort()).toEqual([COPY_NAME, SEAL_NAME]);
    expect(disk.get(SEAL_NAME)).toBe(JSON.stringify(SEALED));
    expect(calls).not.toContain("recordRebuild");
    expect(calls).not.toContain("open create");
  });
  it("refuses a copy sealed for another account, or for none (a seal made before 8s), before anything else: nothing opened, repaired or deleted", async () => {
    const { account: _account, ...beforeAccounts } = SEALED;
    for (const seal of [{ ...SEALED, account: "another-account" }, beforeAccounts]) {
      // A Repair asked for, and damage marked, for that copy: neither runs for another account's copy.
      for (const log of [{ rebuilds: [] }, { rebuilds: [], repair: { copyId: SEALED.copyId } }, { rebuilds: [], damaged: { copyId: SEALED.copyId } }]) {
        const { deps, calls, disk } = onDisk({
          entries: [
            [COPY_NAME, null],
            [SEAL_NAME, JSON.stringify(seal)],
          ],
          fields: ({ step }) => ({ log: { read: () => log, recordRebuild: () => step("recordRebuild"), markDamaged: () => step("markDamaged"), requestRepair: () => step("requestRepair"), clearRepair: () => step("clearRepair"), keepMarksFor: () => step("keepMarksFor") } }),
        });
        const stop = await openCopy(deps).catch((caught: unknown) => caught);
        expect(stop, JSON.stringify([seal, log])).toBeInstanceOf(CopyStop);
        // No copy id: Repair is never offered for it.
        expect(stop).toMatchObject({ reason: "foreign", failure: null, copyId: null, copy: "kept" });
        expect(calls.filter((call) => !call.startsWith("getDirectoryHandle") && !call.startsWith("getFileHandle"))).toEqual([]);
        expect([...disk.keys()].sort()).toEqual([COPY_NAME, SEAL_NAME]);
        expect(disk.get(SEAL_NAME)).toBe(JSON.stringify(seal));
      }
    }
  });

  it("refuses such a copy also when this build cannot open it, another PostgreSQL major's or, in a release build, an image's: nothing opened, repaired or deleted (RV-P-1)", async () => {
    const { account: _account, ...beforeAccounts } = SEALED;
    const older = COPY_PG_MAJOR - 1;
    // SEALED was made from an image: a release build reads it as incompatible ("image"), a test build as sealed.
    const cases = [
      { seal: { ...SEALED, pgMajor: older, account: "another-account" }, release: false },
      { seal: { ...beforeAccounts, pgMajor: older }, release: false },
      { seal: { ...SEALED, account: "another-account" }, release: true },
      { seal: beforeAccounts, release: true },
    ];
    for (const { seal, release } of cases) {
      // A Repair asked for that copy, or damage marked on it: neither runs for another account's copy.
      for (const log of [{ rebuilds: [] }, { rebuilds: [], repair: { copyId: SEALED.copyId } }, { rebuilds: [], damaged: { copyId: SEALED.copyId } }]) {
        const { deps, calls, disk } = onDisk({
          entries: [
            [COPY_NAME, null],
            [SEAL_NAME, JSON.stringify(seal)],
          ],
          fields: ({ step }) => ({ release, log: { read: () => log, recordRebuild: () => step("recordRebuild"), markDamaged: () => step("markDamaged"), requestRepair: () => step("requestRepair"), clearRepair: () => step("clearRepair"), keepMarksFor: () => step("keepMarksFor") } }),
        });
        const stop = await openCopy(deps).catch((caught: unknown) => caught);
        const label = JSON.stringify([seal, release, log]);
        expect(stop, label).toBeInstanceOf(CopyStop);
        expect(stop, label).toMatchObject({ reason: "foreign", failure: null, copyId: null, copy: "kept" });
        // Only the two reads: no control check, no count, no removal, no worker, no stage.
        expect(calls.filter((call) => !call.startsWith("getDirectoryHandle") && !call.startsWith("getFileHandle")), label).toEqual([]);
        expect([...disk.keys()].sort(), label).toEqual([COPY_NAME, SEAL_NAME]);
        expect(disk.get(SEAL_NAME), label).toBe(JSON.stringify(seal));
      }
    }
  });

  it("still rebuilds the account's own copy that this build cannot open, and a Repair of it, sealing the new one for the account (RV-P-1)", async () => {
    const cases = [
      { seal: { ...SEALED, pgMajor: COPY_PG_MAJOR - 1 }, release: false },
      { seal: SEALED, release: true },
    ];
    const logs: Array<{ log: RecoveryLog; kind: RebuildKind }> = [
      { log: { rebuilds: [] }, kind: "incompatible" },
      { log: { rebuilds: [], repair: { copyId: SEALED.copyId } }, kind: "member" },
    ];
    for (const { seal, release } of cases) {
      for (const { log, kind } of logs) {
        const { deps, calls, disk } = onDisk({
          entries: [
            [COPY_NAME, null],
            [SEAL_NAME, JSON.stringify(seal)],
          ],
          fields: ({ step }) => ({ release, log: { read: () => log, recordRebuild: () => step("recordRebuild"), markDamaged: () => step("markDamaged"), requestRepair: () => step("requestRepair"), clearRepair: () => step("clearRepair"), keepMarksFor: () => step("keepMarksFor") } }),
        });
        const label = JSON.stringify([seal, release, log]);
        expect(await openCopy(deps), label).toMatchObject({ store: "opfs", repaired: kind, seal: { copyId: "new-copy", account: ACCOUNT } });
        expect(calls, label).toEqual(expect.arrayContaining(["control", "recordRebuild", `removeEntry ${SEAL_NAME}`, `removeEntry ${COPY_NAME}`, "open create"]));
        expect(JSON.parse(disk.get(SEAL_NAME)!), label).toMatchObject({ copyId: "new-copy", account: ACCOUNT });
      }
    }
  });

  it("seals a copy it makes with the account, and opens the account's own copy", async () => {
    const first = onDisk();
    const made = await openCopy(first.deps);
    expect(made.seal.account).toBe(ACCOUNT);
    expect(JSON.parse(first.disk.get(SEAL_NAME)!)).toMatchObject({ copyId: "new-copy", account: ACCOUNT });
    const own = onDisk({ entries: sealedCopy() });
    expect(await openCopy(own.deps)).toMatchObject({ store: "opfs", seal: SEALED });
    expect(own.calls).toContain("open open");
  });
});
