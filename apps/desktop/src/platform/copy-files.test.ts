import { describe, expect, it } from "vitest";
import { COPY_NAME, copyOnDisk, SEAL_NAME } from "./copy-files";

/*
  The local copy's files (copy-files.ts), on stand-ins for the app's private file system: its names,
  and whether a copy is on disk.
*/

/** A stand-in OPFS root: each directory with its entries, and any name refused with the error given. */
function root(directories: Record<string, string[]>, refuse: Record<string, Error> = {}) {
  return {
    async getDirectoryHandle(name: string) {
      if (refuse[name]) throw refuse[name];
      const entries = directories[name];
      if (!entries) throw new DOMException(`A requested file or directory could not be found (${name})`, "NotFoundError");
      return {
        async *keys() {
          yield* entries;
        },
      };
    },
  };
}

describe("the copy's names", () => {
  it("a directory, uniiverse-copy, and its seal beside it", () => {
    expect(COPY_NAME).toBe("uniiverse-copy");
    expect(SEAL_NAME).toBe("uniiverse-copy.json");
  });
});

describe("whether a copy is on disk", () => {
  it("is when its directory holds something", async () => {
    expect(await copyOnDisk(root({ "uniiverse-copy": ["state.txt", "data"] }), "uniiverse-copy")).toBe(true);
  });

  it("is not when there is no such directory, or an empty one", async () => {
    expect(await copyOnDisk(root({ other: ["state.txt"] }), "uniiverse-copy")).toBe(false);
    expect(await copyOnDisk(root({ "uniiverse-copy": [] }), "uniiverse-copy")).toBe(false);
  });

  it("throws any other refusal rather than taking it for none", async () => {
    const mismatch = new DOMException("The path supplied exists, but was not an entry of requested type", "TypeMismatchError");
    const security = new DOMException("Storage access is denied", "SecurityError");
    await expect(copyOnDisk(root({}, { "uniiverse-copy": mismatch }), "uniiverse-copy")).rejects.toBe(mismatch);
    await expect(copyOnDisk(root({}, { "uniiverse-copy": security }), "uniiverse-copy")).rejects.toBe(security);
  });
});
