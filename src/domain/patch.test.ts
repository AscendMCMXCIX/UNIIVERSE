import { describe, expect, it } from "vitest";
import { comparePatches, patchDistance, patchFromVersion, patchSortKey, patchesAfter, recentPatches } from "./patch";

describe("patch helpers", () => {
  it("parses data dragon and game versions", () => {
    expect(patchFromVersion("15.19.1")).toBe("15.19");
    expect(patchFromVersion("15.19.712.6386")).toBe("15.19");
    expect(patchFromVersion("16.1.1")).toBe("16.1");
    expect(patchFromVersion("garbage")).toBeNull();
  });
  it("sorts numerically rather than lexically", () => {
    expect(patchSortKey("15.9")).toBeLessThan(patchSortKey("15.10"));
    expect(comparePatches("14.24", "15.1")).toBeLessThan(0);
  });
  it("measures distance using the list of known patches", () => {
    const known = ["15.20", "15.19", "15.18", "15.17"];
    expect(patchDistance("15.20", "15.18", known)).toBe(2);
    expect(patchDistance("15.20", "15.20", known)).toBe(0);
  });
  it("counts the patches after one, by the known list where it covers them, never fewer than the numbering shows", () => {
    expect(patchesAfter("16.22", "16.25")).toBe(3);
    expect(patchesAfter("16.22", "16.23")).toBe(1);
    // Not after it, or not a patch: none.
    expect(patchesAfter("16.22", "16.22")).toBe(0);
    expect(patchesAfter("16.23", "16.22")).toBe(0);
    expect(patchesAfter("16.22", "garbage")).toBe(0);
    // Year names count as their client version.
    expect(patchesAfter("26.22", "16.24")).toBe(2);
    // Across a season the list decides; without it, only what the numbers prove (17.1 and 17.2).
    expect(patchesAfter("16.22", "17.2", ["17.2", "17.1", "16.24", "16.23", "16.22", "16.21"])).toBe(4);
    expect(patchesAfter("16.22", "17.2")).toBe(2);
    expect(patchesAfter("16.24", "17.1")).toBe(1);
    // A list with gaps never counts fewer than the numbers, and patches outside the span never count.
    expect(patchesAfter("16.20", "16.25", ["16.25", "16.21"])).toBe(5);
    expect(patchesAfter("16.22", "16.23", ["16.30", "16.23", "16.22", "16.10"])).toBe(1);
  });

  // Added 1 Dec 2026 (Champion Intel's global builds count the last three patches together, the owner's request).
  it("lists the current patch and the ones before it, newest first, never across a season", () => {
    const known = ["16.24", "16.23", "16.22", "16.21", "16.20"];
    expect(recentPatches("16.23", known, 3)).toEqual(["16.23", "16.22", "16.21"]);
    expect(recentPatches("16.23", known, 1)).toEqual(["16.23"]);
    // The known list decides where it has a gap (a skipped number); without the list, the numbers do.
    expect(recentPatches("16.23", ["16.23", "16.20", "16.19"], 3)).toEqual(["16.23", "16.20", "16.19"]);
    expect(recentPatches("16.23", [], 3)).toEqual(["16.23", "16.22", "16.21"]);
    expect(recentPatches("16.23", ["16.23"], 3)).toEqual(["16.23", "16.22", "16.21"]);
    // A known patch of an earlier season (or the offline fixture's "0.0") never stops the numbers short.
    expect(recentPatches("16.23", ["16.23", "16.22", "0.0"], 3)).toEqual(["16.23", "16.22", "16.21"]);
    expect(recentPatches("16.21", ["16.21", "15.24"], 3)).toEqual(["16.21", "16.20", "16.19"]);
    // A season's first patch is alone, its second has one before it: the previous season never counts.
    expect(recentPatches("17.1", ["17.1", "16.24", "16.23"], 3)).toEqual(["17.1"]);
    expect(recentPatches("17.2", ["17.2", "17.1", "16.24"], 3)).toEqual(["17.2", "17.1"]);
    expect(recentPatches("17.2", [], 3)).toEqual(["17.2", "17.1"]);
    expect(recentPatches("17.3", ["17.3", "17.2", "17.1", "16.24"], 3)).toEqual(["17.3", "17.2", "17.1"]);
    // Across a two-digit boundary (review, 1 Dec 2026): 16.10, 16.9 and 16.8, with the list and without it.
    expect(recentPatches("16.10", ["16.10", "16.9", "16.8"], 3)).toEqual(["16.10", "16.9", "16.8"]);
    expect(recentPatches("16.10", [], 3)).toEqual(["16.10", "16.9", "16.8"]);
    expect(recentPatches("16.11", ["16.11", "16.10", "16.9", "16.8"], 3)).toEqual(["16.11", "16.10", "16.9"]);
    // Not a patch: only itself.
    expect(recentPatches("garbage", known, 3)).toEqual(["garbage"]);
  });
});
