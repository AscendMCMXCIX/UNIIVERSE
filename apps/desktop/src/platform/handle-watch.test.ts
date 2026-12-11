import { describe, expect, it } from "vitest";
import type { DbRuntime } from "./db-messages";
import { watchHandles } from "./handle-watch";

/*
  The handle watch (handle-watch.ts), on stand-ins for FileSystemDirectoryHandle.prototype,
  FileSystemFileHandle.prototype and FileSystemSyncAccessHandle.prototype: while the copy starts, the
  first refused file ends the start with its name, and a write refused for want of space is kept for
  the start's failure; once armed, a refused file is reported as a full disk or a crash, and a refused
  write as a full disk; and every call is passed through untouched, its error rethrown as it was. The
  real file system's cases are the browser specs'.
*/

const refusal = (name: string) => new DOMException(`refused (${name})`, name);

/** Prototypes whose methods refuse the files named in `refuse`, and otherwise answer with what they were asked. */
function standIns(refuse: Record<string, Error> = {}) {
  const directory = {
    async getFileHandle(this: { dir: string }, name: string, options?: { create?: boolean }) {
      if (refuse[name]) throw refuse[name];
      return { dir: this.dir, name, create: options?.create ?? false };
    },
  };
  const file = {
    async createSyncAccessHandle(this: { name: string }) {
      if (refuse[this.name]) throw refuse[this.name];
      return { handleFor: this.name };
    },
  };
  return { directory, file, originals: { getFileHandle: directory.getFileHandle, createSyncAccessHandle: file.createSyncAccessHandle } };
}

/** A stand-in for FileSystemSyncAccessHandle.prototype: write and truncate, synchronous, refusing the files named in `refuse`. */
function accessStandIn(refuse: Record<string, Error> = {}) {
  const access = {
    write(this: { name: string }, buffer: Uint8Array, _options?: { at?: number }): number {
      if (refuse[this.name]) throw refuse[this.name];
      return buffer.length;
    },
    truncate(this: { name: string }, _size: number): void {
      if (refuse[this.name]) throw refuse[this.name];
    },
  };
  return { access, originals: { write: access.write, truncate: access.truncate } };
}

const settled = async (promise: Promise<unknown>) => {
  let state = "pending";
  promise.then(
    () => (state = "resolved"),
    () => (state = "rejected"),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  return state;
};

describe("the handle watch", () => {
  it("fails the start with the first refused file, and rethrows each error unchanged", async () => {
    const missing = refusal("NotFoundError");
    const held = refusal("NoModificationAllowedError");
    const prototypes = standIns({ "state.txt": missing, "0000-pool": held });
    const reported: DbRuntime[] = [];
    const watch = watchHandles(prototypes, (message) => reported.push(message));

    await expect(prototypes.directory.getFileHandle.call({ dir: "copy" }, "state.txt")).rejects.toBe(missing);
    await expect(watch.failed).rejects.toBe(missing);
    // A later refusal changes nothing: the start has already failed with the first.
    await expect(prototypes.file.createSyncAccessHandle.call({ name: "0000-pool" })).rejects.toBe(held);
    await expect(watch.failed).rejects.toBe(missing);
    expect(reported).toEqual([]);
  });

  it("ending the start throws the first failure met before it, even one nobody awaited", async () => {
    const missing = refusal("NotFoundError");
    const prototypes = standIns({ "0001-pool": missing });
    const reported: DbRuntime[] = [];
    const watch = watchHandles(prototypes, (message) => reported.push(message));
    await expect(prototypes.directory.getFileHandle.call({ dir: "copy" }, "0001-pool", { create: true })).rejects.toBe(missing);
    expect(() => watch.arm()).toThrow(missing);
    expect(reported).toEqual([]);
  });

  it("passes calls that succeed through untouched: the same this, arguments and answer", async () => {
    const prototypes = standIns();
    const watch = watchHandles(prototypes, () => {});
    await expect(prototypes.directory.getFileHandle.call({ dir: "copy" }, "a-file", { create: true })).resolves.toEqual({ dir: "copy", name: "a-file", create: true });
    await expect(prototypes.file.createSyncAccessHandle.call({ name: "a-file" })).resolves.toEqual({ handleFor: "a-file" });
    expect(await settled(watch.failed)).toBe("pending");
  });

  it("once armed, reports a full disk for QuotaExceededError and a crash for anything else, rethrowing each", async () => {
    const quota = refusal("QuotaExceededError");
    const unreadable = refusal("NotReadableError");
    const prototypes = standIns({ grow: quota, read: unreadable });
    const reported: DbRuntime[] = [];
    const watch = watchHandles(prototypes, (message) => reported.push(message));
    watch.arm();
    await expect(prototypes.directory.getFileHandle.call({ dir: "copy" }, "grow", { create: true })).rejects.toBe(quota);
    await expect(prototypes.file.createSyncAccessHandle.call({ name: "read" })).rejects.toBe(unreadable);
    expect(reported).toEqual([
      { type: "uniiverse:db-runtime", kind: "disk-full", name: "QuotaExceededError" },
      { type: "uniiverse:db-runtime", kind: "crashed", name: "NotReadableError" },
    ]);
    expect(await settled(watch.failed)).toBe("pending");
  });

  it("keeps the first write refused for want of space for the start's failure, failing nothing by itself; other refused writes are not watched", async () => {
    const quota = refusal("QuotaExceededError");
    const later = refusal("QuotaExceededError");
    const closed = refusal("InvalidStateError");
    const { access } = accessStandIn({ "0001-pool": quota, "0002-pool": later, "0003-pool": closed });
    const reported: DbRuntime[] = [];
    const watch = watchHandles({ ...standIns(), access }, (message) => reported.push(message));
    expect(watch.refusedWrite()).toBeUndefined();

    expect(() => access.write.call({ name: "0003-pool" }, new Uint8Array(8))).toThrow(closed);
    expect(watch.refusedWrite()).toBeUndefined();
    expect(() => access.write.call({ name: "0001-pool" }, new Uint8Array(8), { at: 0 })).toThrow(quota);
    expect(() => access.truncate.call({ name: "0002-pool" }, 8192)).toThrow(later);
    expect(watch.refusedWrite()).toBe(quota);
    // The start goes on: PostgreSQL may do without the write.
    expect(await settled(watch.failed)).toBe("pending");
    expect(() => watch.arm()).not.toThrow();
    expect(reported).toEqual([]);
  });

  it("once armed, reports a write or a truncate refused for want of space as a full disk, rethrowing it; a write that succeeds is untouched", () => {
    const quota = refusal("QuotaExceededError");
    const { access } = accessStandIn({ full: quota });
    const reported: DbRuntime[] = [];
    const watch = watchHandles({ access }, (message) => reported.push(message));
    watch.arm();
    expect(access.write.call({ name: "a-file" }, new Uint8Array(8), { at: 16 })).toBe(8);
    expect(() => access.write.call({ name: "full" }, new Uint8Array(8))).toThrow(quota);
    expect(() => access.truncate.call({ name: "full" }, 8192)).toThrow(quota);
    expect(reported).toEqual([
      { type: "uniiverse:db-runtime", kind: "disk-full", name: "QuotaExceededError" },
      { type: "uniiverse:db-runtime", kind: "disk-full", name: "QuotaExceededError" },
    ]);
    expect(watch.refusedWrite()).toBeUndefined();
  });

  it("puts the original methods back when uninstalled, and leaves a prototype without them as it is", () => {
    const prototypes = standIns();
    const watch = watchHandles(prototypes, () => {});
    expect(prototypes.directory.getFileHandle).not.toBe(prototypes.originals.getFileHandle);
    expect(prototypes.file.createSyncAccessHandle).not.toBe(prototypes.originals.createSyncAccessHandle);
    watch.uninstall();
    expect(prototypes.directory.getFileHandle).toBe(prototypes.originals.getFileHandle);
    expect(prototypes.file.createSyncAccessHandle).toBe(prototypes.originals.createSyncAccessHandle);

    const { access, originals } = accessStandIn();
    const writes = watchHandles({ access }, () => {});
    expect(access.write).not.toBe(originals.write);
    expect(access.truncate).not.toBe(originals.truncate);
    writes.uninstall();
    expect(access.write).toBe(originals.write);
    expect(access.truncate).toBe(originals.truncate);

    const bare = {};
    watchHandles({ directory: bare, file: undefined }, () => {}).uninstall();
    expect(bare).toEqual({});
  });
});
