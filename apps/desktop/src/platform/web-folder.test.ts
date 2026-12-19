import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
  What the start keeps in the member's web folder (web-folder.ts; 8s, K7, ADR 0022 decision 1): the
  notice's marker and the route pattern in a Disk start; in Memory, nothing at all, and a pattern a
  Disk start left there earlier is removed, so the next start's frame shows the neutral outline.
*/

const storage = new Map<string, string>();
const calls: string[][] = [];
const localStorage = {
  getItem: (key: string) => (calls.push(["getItem", key]), storage.get(key) ?? null),
  setItem: (key: string, value: string) => void (calls.push(["setItem", key, value]), storage.set(key, value)),
  removeItem: (key: string) => void (calls.push(["removeItem", key]), storage.delete(key)),
};

/** A fresh module, as a fresh document has it: the store is "memory" until the start says otherwise. */
const fresh = async () => {
  vi.resetModules();
  return import("./web-folder");
};

beforeEach(() => {
  storage.clear();
  calls.length = 0;
  vi.stubGlobal("localStorage", localStorage);
});
afterEach(() => vi.unstubAllGlobals());

describe("the web folder (web-folder.ts)", () => {
  it("writes nothing before the start has read the status: the notice's marker and the pattern stay off the disk", async () => {
    const folder = await fresh();
    folder.markNoticeShown();
    folder.keepRoutePattern("/players/[id]");
    expect(calls.filter(([call]) => call !== "getItem")).toEqual([]);
    expect(folder.routePatternInMemory()).toBe("/players/[id]");
  });

  it("in a Disk start, keeps the notice's marker and the pattern in the folder's local storage", async () => {
    const folder = await fresh();
    folder.setFolderMode("disk");
    expect(folder.noticeShown()).toBe(false);
    folder.markNoticeShown();
    folder.keepRoutePattern("/players/[id]");
    expect(storage).toEqual(new Map([[folder.NOTICE_KEY, "shown"], [folder.PATTERN_KEY, "/players/[id]"]]));
    expect(folder.noticeShown()).toBe(true);
    expect(folder.routePatternInMemory()).toBeNull();
  });

  it("in Memory, writes nothing, and removes a pattern an earlier Disk start left, so the next frame is the neutral one", async () => {
    storage.set("uniiverse:route-pattern", "/team");
    storage.set("uniiverse:encryption-notice", "shown");
    const folder = await fresh();
    folder.setFolderMode("memory");
    folder.markNoticeShown();
    folder.keepRoutePattern("/players/[id]");
    expect(calls.filter(([call]) => call === "setItem")).toEqual([]);
    expect(storage.has(folder.PATTERN_KEY)).toBe(false);
    expect(folder.routePatternInMemory()).toBe("/players/[id]");
  });

  it("reads a refused storage as no marker, and a refused write loses the outline only", async () => {
    const folder = await fresh();
    folder.setFolderMode("disk");
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new DOMException("refused", "SecurityError");
      },
      setItem: () => {
        throw new DOMException("full", "QuotaExceededError");
      },
      removeItem: () => {
        throw new DOMException("refused", "SecurityError");
      },
    });
    expect(folder.noticeShown()).toBe(false);
    expect(() => folder.keepRoutePattern("/team")).not.toThrow();
    expect(() => folder.setFolderMode("memory")).not.toThrow();
  });
});
