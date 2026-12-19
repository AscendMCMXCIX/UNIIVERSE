import { describe, expect, it } from "vitest";
import { hideOpfs, OPFS_HIDDEN } from "./opfs-guard";

/* The private file system taken away in Memory (opfs-guard.ts): every later call throws NotAllowedError. */

describe("the OPFS guard", () => {
  it("makes getDirectory throw NotAllowedError, for every caller, and cannot be put back", () => {
    let asked = 0;
    class StorageManager {
      getDirectory() {
        asked += 1;
        return Promise.resolve({});
      }
    }
    const storage = new StorageManager();
    const scope = { navigator: { storage } };
    hideOpfs(scope);
    for (let i = 0; i < 2; i++) {
      let thrown: unknown;
      try {
        void storage.getDirectory();
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(DOMException);
      expect(thrown).toMatchObject({ name: "NotAllowedError", message: OPFS_HIDDEN });
    }
    expect(asked).toBe(0);
    expect(() => Object.defineProperty(storage, "getDirectory", { value: () => Promise.resolve({}) })).toThrow(TypeError);
    expect(() => {
      (storage as { getDirectory: unknown }).getDirectory = () => Promise.resolve({});
    }).toThrow(TypeError);
  });

  it("leaves a scope without storage as it is", () => {
    expect(() => hideOpfs({})).not.toThrow();
    expect(() => hideOpfs({ navigator: {} })).not.toThrow();
  });
});
