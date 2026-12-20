import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { version } from "../../package.json";
import { CopyStop, type CopyMeta } from "./copy-lifecycle";
import type { CopyInputs } from "./copy-window";

/*
  The local copy in the window (copy-window.ts): openCopy's dependencies as a real start gives them,
  on stand-ins for the window (navigator.storage, Worker, localStorage, location) and for the
  worker's opening (local-db.ts, whose waiting is db-connect.test.ts's). The store is given, never
  decided here: the opener follows the store openCopy asks for. openCopy itself runs on real PGlite
  in tests/db/desktop-local-copy.test.ts, and in the app in e2e/copy-lifecycle.spec.ts.
*/

const opened = { client: { close: vi.fn(async () => {}) }, report: { type: "uniiverse:db-ready", mode: "open", applied: [], checkMs: 1 } };
vi.mock(import("./local-db"), async (importOriginal) => ({ ...(await importOriginal()), openLocalDatabase: vi.fn(async () => opened as never) }));

const { openLocalDatabase } = await import("./local-db");
const { copyText, readCopyFinding, reloadWindow, stopDetails, windowCopyDeps, windowLog } = await import("./copy-window");

const startWorker = () => ({}) as Worker;
const handlers = { onStage: vi.fn(), onRuntime: vi.fn(), account: "6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d" };
const items = new Map<string, string>();
const storage = { getDirectory: vi.fn(async () => ({ kind: "the root" })), estimate: vi.fn(async () => ({ quota: 100, usage: 10 })), persist: vi.fn(async () => true), persisted: vi.fn(async () => false) };
const reload = vi.fn();
const writeText = vi.fn(async () => {});

beforeEach(() => {
  vi.mocked(openLocalDatabase).mockClear();
  opened.client.close.mockClear();
  items.clear();
  reload.mockClear();
  vi.stubGlobal("navigator", { storage, userAgent: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36", clipboard: { writeText } });
  vi.stubGlobal("Worker", class {});
  vi.stubGlobal("localStorage", { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value) });
  vi.stubGlobal("location", { reload });
});
afterEach(() => vi.unstubAllGlobals());

const meta = (fields: Partial<CopyMeta>): CopyMeta => ({ mode: "open", store: "opfs", ...fields });

describe("openCopy's dependencies in the window", () => {
  it("carry the store the start chose, the release flag, the app's version, and the window's storage", async () => {
    const deps = windowCopyDeps({ release: true, startWorker }, "opfs", windowLog(), handlers);
    expect(deps.store).toBe("opfs");
    expect(deps.release).toBe(true);
    expect(deps.app).toBe(version);
    expect(deps.supported).toBe(true);
    expect(await deps.root()).toEqual({ kind: "the root" });
    expect(await deps.estimate()).toEqual({ quota: 100, usage: 10 });
    expect(deps.onStage).toBe(handlers.onStage);
    expect(deps.newCopyId()).toMatch(/^[0-9a-f-]{36}$/);
    expect("image" in deps || "migrations" in deps).toBe(false);
  });

  it("are unsupported without the private file system or module workers", () => {
    vi.stubGlobal("navigator", { storage: {} });
    expect(windowCopyDeps({ release: true, startWorker }, "opfs", windowLog(), handlers).supported).toBe(false);
    vi.stubGlobal("navigator", { storage });
    vi.stubGlobal("Worker", undefined);
    expect(windowCopyDeps({ release: true, startWorker }, "opfs", windowLog(), handlers).supported).toBe(false);
  });

  it("open the copy on disk in the flavor's worker: its directory, the image and migrations given, never the store; stages and runtime to the start", async () => {
    const seed = new Blob(["image"]);
    const deps = windowCopyDeps({ release: false, startWorker, image: async () => seed, migrations: { upto: 70 } }, "opfs", windowLog(), handlers);
    const onWorkerStage = vi.fn();
    expect(await deps.open(meta({ mode: "create", seed, migrations: { upto: 70 } }), onWorkerStage)).toBe(opened);
    expect(vi.mocked(openLocalDatabase).mock.calls).toEqual([[startWorker, { mode: "create", name: "uniiverse-copy", seed, migrations: { upto: 70 } }, { onStage: onWorkerStage, onRuntime: handlers.onRuntime }]]);
    expect(deps.migrations).toEqual({ upto: 70 });
    expect(await deps.image?.()).toBe(seed);
  });

  it("follow the store openCopy asks for, not the flavor's request: memory through the flavor's opener, the disk through the worker", async () => {
    const memory = { client: { close: async () => {} }, report: opened.report };
    const openMemory = vi.fn(async () => memory as never);
    const inputs: CopyInputs = { release: false, startWorker, store: "memory", openMemory };
    // The flavor asked for memory, and the start chose the disk: the worker opens it.
    const onDisk = windowCopyDeps(inputs, "opfs", windowLog(), handlers);
    await onDisk.open(meta({ mode: "open" }), () => {});
    expect(openMemory).not.toHaveBeenCalled();
    expect(vi.mocked(openLocalDatabase)).toHaveBeenCalledTimes(1);
    // The start chose memory: the flavor's opener, never the worker.
    vi.mocked(openLocalDatabase).mockClear();
    const inMemory = windowCopyDeps({ ...inputs, store: undefined }, "memory", windowLog(), handlers);
    const onWorkerStage = vi.fn();
    expect(await inMemory.open(meta({ mode: "create", store: "memory" }), onWorkerStage)).toBe(memory);
    expect(openMemory).toHaveBeenCalledWith({ mode: "create", store: "memory" }, onWorkerStage);
    expect(vi.mocked(openLocalDatabase)).not.toHaveBeenCalled();
  });

  it("make a copy in memory in the copy's worker, in its memory mode, where the flavor has no opener of its own: the release build (8s)", async () => {
    storage.getDirectory.mockClear();
    const deps = windowCopyDeps({ release: true, startWorker }, "memory", windowLog(), handlers);
    const onWorkerStage = vi.fn();
    expect(await deps.open(meta({ mode: "create", store: "memory" }), onWorkerStage)).toBe(opened);
    expect(vi.mocked(openLocalDatabase)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(openLocalDatabase).mock.calls[0]![0]).toBe(startWorker);
    expect(vi.mocked(openLocalDatabase).mock.calls[0]![1]).toEqual({ mode: "memory", name: "uniiverse-copy" });
    // The private file system is not asked for anything.
    expect(storage.getDirectory).not.toHaveBeenCalled();
  });

  it("carry the account the start opens the copy for", () => {
    expect(windowCopyDeps({ release: true, startWorker }, "opfs", windowLog(), handlers).account).toBe(handlers.account);
  });

  it("run the control check in the flavor's worker, in its own directory (never the copy's), with the same migrations, and close its database once ready", async () => {
    const deps = windowCopyDeps({ release: false, startWorker }, "opfs", windowLog(), handlers);
    await deps.control({ migrations: { extra: ["e2e-table"] } });
    expect(vi.mocked(openLocalDatabase).mock.calls).toEqual([[startWorker, { mode: "control", name: "uniiverse-copy-control", migrations: { extra: ["e2e-table"] } }]]);
    expect(opened.client.close).toHaveBeenCalledTimes(1);
  });

  it("ask persist() of the storage, and reject rather than throw where there is none", async () => {
    const deps = windowCopyDeps({ release: true, startWorker }, "opfs", windowLog(), handlers);
    expect(await deps.persist?.()).toBe(true);
    vi.stubGlobal("navigator", { storage: { getDirectory: storage.getDirectory } });
    const without = windowCopyDeps({ release: true, startWorker }, "opfs", windowLog(), handlers);
    const asked = without.persist?.();
    expect(asked).toBeInstanceOf(Promise);
    await expect(asked).rejects.toThrow();
  });

  it("keep the recovery log in localStorage, and a storage that refuses only loses its advice", () => {
    const log = windowLog();
    log.requestRepair("copy-1");
    expect(JSON.parse(items.get("uniiverse.copy.recovery") ?? "null")).toEqual({ rebuilds: [], repair: { copyId: "copy-1" } });
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new DOMException("refused", "SecurityError");
      },
      setItem: () => {
        throw new DOMException("refused", "SecurityError");
      },
    });
    expect(windowLog().read()).toEqual({ rebuilds: [] });
    expect(() => windowLog().recordRebuild()).not.toThrow();
  });
});

/** A root holding the copy's directory and the seal `text`, or nothing at all. */
const rootWith = (text: string | null) => ({
  getDirectoryHandle: async () => {
    if (text === null) throw new DOMException("none", "NotFoundError");
    return {};
  },
  getFileHandle: async () => {
    if (text === null) throw new DOMException("none", "NotFoundError");
    return { getFile: async () => ({ text: async () => text }) };
  },
  removeEntry: async () => {},
});

describe("what a Disk start finds of the copy (readCopyFinding, 8s)", () => {
  it("finds no copy where the web view has no private file system at all, so the copy's opening stops as unsupported, as before 8s (WebKitGTK)", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      vi.stubGlobal("navigator", { storage: {} });
      expect(await readCopyFinding(true)).toEqual({ state: "none" });
      vi.stubGlobal("navigator", {});
      expect(await readCopyFinding(false)).toEqual({ state: "none" });
      expect(error).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });

  it("reads the account a sealed copy holds, none where there is no copy, and a root that cannot be given as unreadable, naming only the error's kind", async () => {
    const seal = { format: 1, copyId: "copy-1", createdAt: "2026-12-19T00:00:00.000Z", createdBy: "empty", pgMajor: 19, app: version, account: handlers.account };
    vi.stubGlobal("navigator", { storage: { getDirectory: async () => rootWith(JSON.stringify(seal)) } });
    expect(await readCopyFinding(true)).toEqual({ state: "sealed", account: handlers.account });
    vi.stubGlobal("navigator", { storage: { getDirectory: async () => rootWith(null) } });
    expect(await readCopyFinding(true)).toEqual({ state: "none" });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      vi.stubGlobal("navigator", { storage: { getDirectory: async () => Promise.reject(new DOMException("a private path", "SecurityError")) } });
      expect(await readCopyFinding(true)).toEqual({ state: "unreadable" });
      expect(error.mock.calls).toEqual([["[desktop] the local copy's seal could not be read:", "SecurityError"]]);
    } finally {
      error.mockRestore();
    }
  });

  it("passes on the account a seal of this format names when this build cannot open its copy, so that row 9 stops another account's before the check; another format's seal names none (RV-P-1)", async () => {
    const seal = { format: 1, copyId: "copy-1", createdAt: "2026-12-19T00:00:00.000Z", createdBy: "empty", pgMajor: 19, app: version, account: "another-account" };
    const { account: _account, ...beforeAccounts } = seal;
    const finds = async (text: unknown, release: boolean) => {
      vi.stubGlobal("navigator", { storage: { getDirectory: async () => rootWith(JSON.stringify(text)) } });
      return readCopyFinding(release);
    };
    expect(await finds({ ...seal, pgMajor: 18 }, false)).toEqual({ state: "incompatible", account: "another-account" });
    expect(await finds({ ...beforeAccounts, pgMajor: 18 }, false)).toEqual({ state: "incompatible", account: null });
    expect(await finds({ ...seal, createdBy: "image" }, true)).toEqual({ state: "incompatible", account: "another-account" });
    expect(await finds({ ...seal, createdBy: "image", account: handlers.account }, true)).toEqual({ state: "incompatible", account: handlers.account });
    expect(await finds({ format: 2, copyId: "copy-2", account: "another-account" }, true)).toEqual({ state: "incompatible" });
  });
});

describe("the start screen's web actions", () => {
  it("Copy details: the allowlist, with what the window knows, and the copy's age from its seal", async () => {
    const log = windowLog();
    const stop = new CopyStop("app-broken", { stage: "migrate", name: "DatabaseError", code: "42P01", tag: "e2e-broken", message: 'relation "a private name" does not exist' }, "copy-1", "kept");
    const seal = { format: 1, copyId: "copy-1", createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000 - 1000).toISOString(), createdBy: "image" as const, pgMajor: 19, app: "2.0.0-test", account: null };
    const text = await stopDetails(stop, { log, found: { state: "sealed", seal } });
    expect(text.split("\n")).toEqual([
      "UNIIVERSE start details",
      `App version: ${version}`,
      "PGlite: 0.6.1",
      "PostgreSQL: 19",
      "Engine: Chrome 146",
      "Persistent storage: no",
      "Stopped as: app-broken",
      "Stage: migrate",
      "Error: DatabaseError",
      "SQLSTATE: 42P01",
      "Migration: e2e-broken",
      "Copy age (days): 3",
      "Rebuilds in 24 hours: 0",
    ]);
    expect(text).not.toContain("private");
    expect(text).not.toContain("copy-1");
  });

  it("copy through the clipboard, and reload the page for Try again, Repair and Restart now", async () => {
    await copyText("the details");
    expect(writeText).toHaveBeenCalledWith("the details");
    reloadWindow();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
