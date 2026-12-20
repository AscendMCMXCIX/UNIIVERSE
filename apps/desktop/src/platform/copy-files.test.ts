import { describe, expect, it } from "vitest";
import { CONTROL_NAME, COPY_FORMAT, COPY_NAME, COPY_PG_MAJOR, CopyBusyError, CopyStorageError, currentCopy, deleteCopy, parseSeal, removeControl, SEAL_NAME, writeSeal, type CopyRoot, type Seal } from "./copy-files";

/*
  The local copy's files (copy-files.ts), on an in-memory stand-in for the app's private file system:
  its names, the seal's read rules, the seal's writing, deleteCopy's contract (what it removes, in
  which order, what it leaves, and how it fails), and the removal of the control check's directory.
*/

const domError = (name: string, message = `refused (${name})`) => new DOMException(message, name);

type Entry = { kind: "file"; content: string } | { kind: "dir"; entries: string[] };

/** An in-memory OPFS root: each entry a file or a directory, every call recorded, and any call refused as `refuse` says. */
class MemoryRoot implements CopyRoot {
  readonly calls: string[] = [];
  /** Refusals by call ("removeEntry uniiverse-copy"): each returns the error to throw, or null to let the call through. */
  readonly refuse = new Map<string, () => Error | null>();
  /** Makes removeEntry of these names resolve without removing anything. */
  readonly stubborn = new Set<string>();

  constructor(readonly entries: Map<string, Entry> = new Map()) {}

  private refused(call: string) {
    this.calls.push(call);
    const error = this.refuse.get(call)?.();
    if (error) throw error;
  }

  async getDirectoryHandle(name: string) {
    this.refused(`getDirectoryHandle ${name}`);
    const entry = this.entries.get(name);
    if (!entry) throw domError("NotFoundError");
    if (entry.kind !== "dir") throw domError("TypeMismatchError");
    return {
      async *keys() {
        yield* entry.entries;
      },
    };
  }

  async getFileHandle(name: string, options?: { create?: boolean }) {
    this.refused(`getFileHandle ${name}${options?.create ? " create" : ""}`);
    let entry = this.entries.get(name);
    if (!entry && options?.create) this.entries.set(name, (entry = { kind: "file", content: "" }));
    if (!entry) throw domError("NotFoundError");
    if (entry.kind !== "file") throw domError("TypeMismatchError");
    const file = entry;
    return {
      getFile: async () => {
        this.refused(`getFile ${name}`);
        return { text: async () => file.content };
      },
      createWritable: async () => {
        this.refused(`createWritable ${name}`);
        let written = "";
        return {
          write: async (data: string) => {
            this.refused(`write ${name}`);
            written += data;
          },
          // As Chromium: the file is replaced whole when the writable closes, never before.
          close: async () => {
            this.refused(`close ${name}`);
            file.content = written;
          },
          abort: async () => {
            this.calls.push(`abort ${name}`);
          },
        };
      },
    };
  }

  async removeEntry(name: string, options?: { recursive?: boolean }) {
    this.refused(`removeEntry ${name}${options?.recursive ? " recursive" : ""}`);
    const entry = this.entries.get(name);
    if (!entry) throw domError("NotFoundError");
    if (entry.kind === "dir" && entry.entries.length && !options?.recursive) throw domError("InvalidModificationError");
    if (!this.stubborn.has(name)) this.entries.delete(name);
  }
}

const SEAL: Seal = { format: 1, copyId: "0b6f3c1e-9a52-4d8e-b0a4-3f1c2d5e6a70", createdAt: "2026-12-10T09:00:00.000Z", createdBy: "empty", pgMajor: 19, app: "2.0.0-alpha.0", account: "5d0c7a4e-8b1f-4c2a-9e3d-6f7a8b9c0d1e" };

/** A root holding the copy's directory, its seal (as text, or none), and two entries of other code's. */
function rootWith({ seal = JSON.stringify(SEAL), directory = true }: { seal?: string | null; directory?: boolean } = {}) {
  const entries = new Map<string, Entry>([
    ["notes.txt", { kind: "file", content: "another module's file" }],
    ["other-dir", { kind: "dir", entries: ["a"] }],
  ]);
  if (directory) entries.set(COPY_NAME, { kind: "dir", entries: ["state.txt", "data"] });
  if (seal !== null) entries.set(SEAL_NAME, { kind: "file", content: seal });
  return new MemoryRoot(entries);
}

describe("the copy's names", () => {
  it("a directory, uniiverse-copy, and its seal beside it", () => {
    expect(COPY_NAME).toBe("uniiverse-copy");
    expect(SEAL_NAME).toBe("uniiverse-copy.json");
  });
});

describe("the seal's account (8s)", () => {
  it("names the account the copy holds data for, read back as it was written", async () => {
    const root = rootWith({ seal: null });
    await writeSeal(root, SEAL);
    expect(await currentCopy(root, { release: true })).toEqual({ state: "sealed", seal: SEAL });
    expect(parseSeal(JSON.stringify(SEAL))).toEqual(SEAL);
  });

  it("reads a seal that names none, a seal made before 8s included, as sealed for none: never as unsealed or incomplete", async () => {
    const { account: _account, ...before } = SEAL;
    for (const seal of [before, { ...SEAL, account: null }, { ...SEAL, account: "" }, { ...SEAL, account: 7 }, { ...SEAL, account: { id: "x" } }]) {
      expect(parseSeal(JSON.stringify(seal)), JSON.stringify(seal)).toEqual({ ...SEAL, account: null });
      expect(await currentCopy(rootWith({ seal: JSON.stringify(seal) }), { release: true })).toEqual({ state: "sealed", seal: { ...SEAL, account: null } });
    }
  });

  it("reads nothing of another format's seal but its copy's id, its account included", () => {
    expect(parseSeal(JSON.stringify({ format: 2, copyId: "c-2", account: SEAL.account }))).toEqual({ format: 2, copyId: "c-2" });
    expect(parseSeal("not json")).toBeNull();
  });

  it("keeps the account a seal of this format names when this build cannot open its copy (another major; an image's, in a release build), null for none; another format's names none (RV-P-1)", async () => {
    const { account: _account, ...before } = SEAL;
    for (const [seal, account] of [
      [SEAL, SEAL.account],
      [before, null],
    ] as const) {
      expect(await currentCopy(rootWith({ seal: JSON.stringify({ ...seal, pgMajor: COPY_PG_MAJOR - 1 }) }), { release: true })).toEqual({ state: "incompatible", reason: "major", copyId: SEAL.copyId, account });
      expect(await currentCopy(rootWith({ seal: JSON.stringify({ ...seal, createdBy: "image" }) }), { release: true })).toEqual({ state: "incompatible", reason: "image", copyId: SEAL.copyId, account });
    }
    expect(await currentCopy(rootWith({ seal: JSON.stringify({ format: COPY_FORMAT + 1, copyId: "c-2", account: SEAL.account }) }), { release: true })).toEqual({ state: "incompatible", reason: "format", copyId: "c-2" });
  });
});

describe("the seal's read rules", () => {
  it("sealed: the directory and a seal of this format, this major and, in a test build, any origin", async () => {
    expect(await currentCopy(rootWith(), { release: true })).toEqual({ state: "sealed", seal: SEAL });
    const image = JSON.stringify({ ...SEAL, createdBy: "image" });
    expect(await currentCopy(rootWith({ seal: image }), { release: false })).toEqual({ state: "sealed", seal: { ...SEAL, createdBy: "image" } });
  });

  it("none: no directory, and a seal left without one is removed first", async () => {
    expect(await currentCopy(rootWith({ directory: false, seal: null }), { release: true })).toEqual({ state: "none" });
    const stray = rootWith({ directory: false });
    expect(await currentCopy(stray, { release: true })).toEqual({ state: "none" });
    expect(stray.entries.has(SEAL_NAME)).toBe(false);
    expect([...stray.entries.keys()].sort()).toEqual(["notes.txt", "other-dir"]);
  });

  it("incomplete: the directory with no seal, or a seal that is not a seal", async () => {
    for (const seal of [null, "", "{", "[]", "null", '"sealed"', JSON.stringify({ ...SEAL, copyId: "" }), JSON.stringify({ ...SEAL, createdBy: "restored" }), JSON.stringify({ ...SEAL, pgMajor: "19" }), JSON.stringify({ format: 1 })]) {
      expect(await currentCopy(rootWith({ seal }), { release: true }), String(seal)).toEqual({ state: "incomplete" });
    }
  });

  it("incompatible: another format (whatever else it holds), another major, or an image in a release build", async () => {
    expect(await currentCopy(rootWith({ seal: JSON.stringify({ format: 2, copyId: "c-2", layout: "next" }) }), { release: true })).toEqual({ state: "incompatible", reason: "format", copyId: "c-2" });
    expect(await currentCopy(rootWith({ seal: JSON.stringify({ format: 0 }) }), { release: true })).toEqual({ state: "incompatible", reason: "format" });
    expect(await currentCopy(rootWith({ seal: JSON.stringify({ ...SEAL, pgMajor: 18 }) }), { release: true })).toEqual({ state: "incompatible", reason: "major", copyId: SEAL.copyId, account: SEAL.account });
    expect(await currentCopy(rootWith({ seal: JSON.stringify({ ...SEAL, createdBy: "image" }) }), { release: true })).toEqual({ state: "incompatible", reason: "image", copyId: SEAL.copyId, account: SEAL.account });
  });

  it("any refusal but NotFoundError, of the directory or the seal, is a CopyStorageError, never incomplete", async () => {
    for (const call of [`getDirectoryHandle ${COPY_NAME}`, `getFileHandle ${SEAL_NAME}`, `getFile ${SEAL_NAME}`]) {
      for (const name of ["NotReadableError", "SecurityError", "NoModificationAllowedError"]) {
        const root = rootWith();
        const refusal = domError(name);
        root.refuse.set(call, () => refusal);
        const error = await currentCopy(root, { release: true }).then(
          () => null,
          (caught: unknown) => caught,
        );
        expect(error, `${call}: ${name}`).toBeInstanceOf(CopyStorageError);
        expect((error as Error).cause).toBe(refusal);
      }
    }
    const held = rootWith({ directory: false });
    held.refuse.set(`removeEntry ${SEAL_NAME}`, () => domError("NoModificationAllowedError"));
    await expect(currentCopy(held, { release: true })).rejects.toBeInstanceOf(CopyStorageError);
  });
});

describe("writing the seal", () => {
  it("only through a writable, closed: the file holds the seal once it closes", async () => {
    const root = rootWith({ seal: null });
    await writeSeal(root, SEAL);
    expect(root.calls).toEqual([`getFileHandle ${SEAL_NAME} create`, `createWritable ${SEAL_NAME}`, `write ${SEAL_NAME}`, `close ${SEAL_NAME}`]);
    expect(await currentCopy(root, { release: true })).toEqual({ state: "sealed", seal: SEAL });
  });

  it("a failed write is aborted and thrown as it was, and the file keeps what it held", async () => {
    const before = JSON.stringify({ ...SEAL, copyId: "the-earlier-copy" });
    const root = rootWith({ seal: before });
    const quota = domError("QuotaExceededError");
    root.refuse.set(`close ${SEAL_NAME}`, () => quota);
    await expect(writeSeal(root, SEAL)).rejects.toBe(quota);
    expect(root.calls.at(-1)).toBe(`abort ${SEAL_NAME}`);
    expect(root.entries.get(SEAL_NAME)).toEqual({ kind: "file", content: before });
  });
});

describe("deleting the copy", () => {
  const sleeps = () => {
    const waited: number[] = [];
    return { waited, sleep: async (ms: number) => void waited.push(ms) };
  };

  it("removes the seal, then the directory with everything in it, then checks the directory is gone; nothing else", async () => {
    const root = rootWith();
    await deleteCopy(root, sleeps());
    expect(root.calls).toEqual([`removeEntry ${SEAL_NAME}`, `removeEntry ${COPY_NAME} recursive`, `getDirectoryHandle ${COPY_NAME}`]);
    expect([...root.entries.keys()].sort()).toEqual(["notes.txt", "other-dir"]);
    expect(root.entries.get("notes.txt")).toEqual({ kind: "file", content: "another module's file" });
  });

  it("counts an entry already gone as removed: a copy without its seal, and a deleted copy, delete", async () => {
    const unsealed = rootWith({ seal: null });
    await deleteCopy(unsealed, sleeps());
    expect(unsealed.entries.has(COPY_NAME)).toBe(false);
    await deleteCopy(unsealed, sleeps());
    expect([...unsealed.entries.keys()].sort()).toEqual(["notes.txt", "other-dir"]);
  });

  it("asks again for a held directory after 500, 1000 and 1500 ms", async () => {
    const root = rootWith();
    let refusals = 3;
    root.refuse.set(`removeEntry ${COPY_NAME} recursive`, () => (refusals-- > 0 ? domError("NoModificationAllowedError") : null));
    const { waited, sleep } = sleeps();
    await deleteCopy(root, { sleep });
    expect(waited).toEqual([500, 1000, 1500]);
    expect(root.entries.has(COPY_NAME)).toBe(false);
  });

  it("then throws CopyBusyError, the seal already gone, so the next start finds the copy incomplete", async () => {
    const root = rootWith();
    const held = domError("NoModificationAllowedError");
    root.refuse.set(`removeEntry ${COPY_NAME} recursive`, () => held);
    const { waited, sleep } = sleeps();
    const error = await deleteCopy(root, { sleep }).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(CopyBusyError);
    expect((error as Error).cause).toBe(held);
    expect(waited).toEqual([500, 1000, 1500]);
    expect(root.entries.has(SEAL_NAME)).toBe(false);
    expect(root.entries.has(COPY_NAME)).toBe(true);
    root.refuse.clear();
    expect(await currentCopy(root, { release: true })).toEqual({ state: "incomplete" });
  });

  it("cut short inside the directory, leaves a directory without a seal, which the next start finds unfinished and deleting again finishes", async () => {
    const root = rootWith();
    const unreadable = domError("NotReadableError");
    // As a deletion that removed part of the directory, then met a file it could not remove.
    root.refuse.set(`removeEntry ${COPY_NAME} recursive`, () => {
      const directory = root.entries.get(COPY_NAME);
      if (directory?.kind === "dir") directory.entries = directory.entries.slice(1);
      return unreadable;
    });
    const error = await deleteCopy(root, sleeps()).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(CopyStorageError);
    expect(root.entries.has(SEAL_NAME)).toBe(false);
    expect(root.entries.get(COPY_NAME)).toEqual({ kind: "dir", entries: ["data"] });
    root.refuse.clear();
    expect(await currentCopy(root, { release: true })).toEqual({ state: "incomplete" });
    await deleteCopy(root, sleeps());
    expect([...root.entries.keys()].sort()).toEqual(["notes.txt", "other-dir"]);
  });

  it("leaves the directory alone while its seal is held", async () => {
    const root = rootWith();
    root.refuse.set(`removeEntry ${SEAL_NAME}`, () => domError("NoModificationAllowedError"));
    await expect(deleteCopy(root, sleeps())).rejects.toBeInstanceOf(CopyBusyError);
    expect(root.entries.has(COPY_NAME)).toBe(true);
    expect(root.calls.filter((call) => call.split(" ")[1] === COPY_NAME)).toEqual([]);
    expect(root.calls.filter((call) => call.split(" ")[1] === SEAL_NAME)).toHaveLength(4);
  });

  it("turns any other refusal into a CopyStorageError, with the refusal as its cause", async () => {
    for (const call of [`removeEntry ${SEAL_NAME}`, `removeEntry ${COPY_NAME} recursive`, `getDirectoryHandle ${COPY_NAME}`]) {
      const root = rootWith();
      const refusal = domError("NotReadableError");
      root.refuse.set(call, () => refusal);
      const error = await deleteCopy(root, sleeps()).then(
        () => null,
        (caught: unknown) => caught,
      );
      expect(error, call).toBeInstanceOf(CopyStorageError);
      expect((error as Error).cause).toBe(refusal);
    }
  });

  it("does not return while the directory is still there", async () => {
    const root = rootWith();
    root.stubborn.add(COPY_NAME);
    await expect(deleteCopy(root, sleeps())).rejects.toThrow(new CopyStorageError("the local copy's directory is still there after its deletion"));
  });
});

describe("removing the control check's directory", () => {
  const sleeps = () => {
    const waited: number[] = [];
    return { waited, sleep: async (ms: number) => void waited.push(ms) };
  };
  /** A root with the copy, its seal and other code's entries, and a control check's directory left beside them. */
  const withControl = () => {
    const root = rootWith();
    root.entries.set(CONTROL_NAME, { kind: "dir", entries: ["state.txt", "data"] });
    return root;
  };

  it("is a directory of its own beside the copy, never the copy's", () => {
    expect(CONTROL_NAME).toBe("uniiverse-copy-control");
    expect(CONTROL_NAME).not.toBe(COPY_NAME);
  });

  it("removes it with everything in it, then checks it is gone; the copy, its seal and other entries stay", async () => {
    const root = withControl();
    await removeControl(root, sleeps());
    expect(root.calls).toEqual([`getDirectoryHandle ${CONTROL_NAME}`, `removeEntry ${CONTROL_NAME} recursive`, `getDirectoryHandle ${CONTROL_NAME}`]);
    expect([...root.entries.keys()].sort()).toEqual([COPY_NAME, SEAL_NAME, "notes.txt", "other-dir"].sort());
    expect(root.entries.get(SEAL_NAME)).toEqual({ kind: "file", content: JSON.stringify(SEAL) });
  });

  it("asks for it, and removes nothing, where there is none", async () => {
    const root = rootWith();
    await removeControl(root, sleeps());
    expect(root.calls).toEqual([`getDirectoryHandle ${CONTROL_NAME}`]);
  });

  it("asks again for a held directory after 500, 1000 and 1500 ms, then throws CopyBusyError", async () => {
    const root = withControl();
    const held = domError("NoModificationAllowedError");
    root.refuse.set(`removeEntry ${CONTROL_NAME} recursive`, () => held);
    const { waited, sleep } = sleeps();
    const error = await removeControl(root, { sleep }).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(CopyBusyError);
    expect((error as Error).cause).toBe(held);
    expect(waited).toEqual([500, 1000, 1500]);
    expect(root.entries.has(CONTROL_NAME)).toBe(true);
    expect(root.calls.filter((call) => call.split(" ")[1] !== CONTROL_NAME)).toEqual([]);
  });

  it("turns any other refusal into a CopyStorageError, and does not return while the directory is still there", async () => {
    for (const call of [`getDirectoryHandle ${CONTROL_NAME}`, `removeEntry ${CONTROL_NAME} recursive`]) {
      const root = withControl();
      const refusal = domError("NotReadableError");
      root.refuse.set(call, () => refusal);
      const error = await removeControl(root, sleeps()).then(
        () => null,
        (caught: unknown) => caught,
      );
      expect(error, call).toBeInstanceOf(CopyStorageError);
      expect((error as Error).cause).toBe(refusal);
    }
    const stubborn = withControl();
    stubborn.stubborn.add(CONTROL_NAME);
    await expect(removeControl(stubborn, sleeps())).rejects.toThrow(new CopyStorageError("the control check's directory is still there after its deletion"));
  });
});
