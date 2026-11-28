import { describe, expect, it } from "vitest";
import { startsSizes } from "@/components/ui/row-budget";
import { championStarts, portraitColumns } from "./champion-picker";

/*
  The window of every champion in the one-screen workspace (champion-picker.tsx; docs/CHAMPION_INTEL.md,
  "One screen on a desktop"): its rows of portraits are cut once by their own heights (usePagedRows'
  cumulative mode), and its region counts champions, so the rows' starts become the champions' (every
  row but the last holds a whole row of columns). Before the integration of 28 Nov 2026 a page was
  `perPage × columns` champions from `offset × columns`: with pages of uneven rows (a name on two
  lines) that drew the next page's first row again.
*/

describe("championStarts", () => {
  it("turns the rows' starts into the champions' (every row but the last whole)", () => {
    expect(championStarts([0], 8)).toEqual([0]);
    expect(championStarts([0, 4, 7], 8)).toEqual([0, 32, 56]);
  });

  it("gives every champion one page, and uneven pages their own sizes", () => {
    // 173 champions in rows of 8 (22 rows, the last of 5), pages of 4, 3 and the rest of the rows.
    const rows = [0, 4, 7, 11, 15, 19];
    const starts = championStarts(rows, 8);
    const sizes = startsSizes(starts, 173);
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(173);
    expect(sizes).toEqual([32, 24, 32, 32, 32, 21]);
  });
});

describe("portraitColumns", () => {
  it("counts the 6rem columns 0.25rem apart a width draws, one at least", () => {
    expect(portraitColumns(0, 16)).toBe(1);
    expect(portraitColumns(100 * 16, 16)).toBe(16);
    expect(portraitColumns(6 * 16, 16)).toBe(1);
    expect(portraitColumns(12.25 * 16, 16)).toBe(2);
  });
});
