import { describe, expect, it } from "vitest";
import { isHeldElsewhere, retryHeldAccessHandles } from "./opfs-handles";

/*
  The database worker's access handles after a reload (opfs-handles.ts), with a stand-in for
  FileSystemFileHandle: a file still held by the old page's worker is asked for again until it is
  free; any other refusal, and a file held past the time limit, fail as they did. The real case, a
  reload on Windows, is e2e/local-database.spec.ts in the Desktop workflow's Windows job.
*/

const held = () => new DOMException("Access Handles cannot be created if there is another open Access Handle", "NoModificationAllowedError");

/** A file handle whose first `refusals` requests are refused with `error`. */
function standInHandle(refusals: number, error: () => unknown = held) {
  let calls = 0;
  const handle = {
    name: "a-file",
    createSyncAccessHandle: async function (this: { name: string }) {
      calls += 1;
      if (calls <= refusals) throw error();
      return { file: this.name };
    },
  };
  return { handle, calls: () => calls };
}

describe("access handles still held by the previous worker", () => {
  it("asks again until the file is free, and returns its handle, called on the file", async () => {
    const { handle, calls } = standInHandle(3);
    expect(retryHeldAccessHandles(handle, { intervalMs: 1, maxIntervalMs: 2 })).toBe(true);
    await expect(handle.createSyncAccessHandle()).resolves.toEqual({ file: "a-file" });
    expect(calls()).toBe(4);
  });

  it("fails at once on any other refusal", async () => {
    const { handle, calls } = standInHandle(1, () => new DOMException("not found", "NotFoundError"));
    retryHeldAccessHandles(handle, { intervalMs: 1 });
    await expect(handle.createSyncAccessHandle()).rejects.toMatchObject({ name: "NotFoundError" });
    expect(calls()).toBe(1);
  });

  it("stops at the time limit with the last refusal", async () => {
    const { handle, calls } = standInHandle(Number.POSITIVE_INFINITY);
    retryHeldAccessHandles(handle, { timeoutMs: 40, intervalMs: 5, maxIntervalMs: 10 });
    await expect(handle.createSyncAccessHandle()).rejects.toMatchObject({ name: "NoModificationAllowedError" });
    expect(calls()).toBeGreaterThan(1);
  });

  it("leaves a target without access handles as it is", () => {
    expect(retryHeldAccessHandles(undefined)).toBe(false);
    expect(retryHeldAccessHandles({})).toBe(false);
  });

  it("knows the refusal by its name, whichever realm made it", () => {
    expect(isHeldElsewhere(held())).toBe(true);
    expect(isHeldElsewhere({ name: "NoModificationAllowedError" })).toBe(true);
    expect(isHeldElsewhere(new TypeError("Cannot read properties of undefined (reading 'sh')"))).toBe(false);
    expect(isHeldElsewhere(null)).toBe(false);
  });
});
