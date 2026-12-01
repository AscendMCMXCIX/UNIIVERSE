import { describe, expect, it } from "vitest";
import { nextRankedYear, RANKED_2027_FROM, RANKED_YEAR_START, RANKED_YEARS, rankedSeasonAt, rankedSeasonName, rankedSeasonOfPatch, rankedYearAt, rankedYearHealth, rankedYearLine, rankedYearOfPatch, seasonOfYearAt } from "./ranked-year";

describe("the 2026 ranked year", () => {
  it("starts on 8 January 2026", () => {
    expect(new Date(RANKED_YEAR_START).toISOString()).toBe("2026-01-08T00:00:00.000Z");
  });

  it("places a game in its season by patch, year-named patches included", () => {
    expect(rankedSeasonOfPatch("16.1")?.label).toBe("Season 1");
    expect(rankedSeasonOfPatch("16.8")?.label).toBe("Season 1");
    expect(rankedSeasonOfPatch("26.9")?.label).toBe("Season 2");
    expect(rankedSeasonOfPatch("16.14")?.label).toBe("Season 2");
    expect(rankedSeasonOfPatch("16.15")?.label).toBe("Season 3");
    expect(rankedSeasonOfPatch("26.21")?.label).toBe("Season 3");
    expect(rankedSeasonOfPatch("16.24")?.year).toBe(2026);
    expect(rankedSeasonOfPatch("15.24")).toBeNull();
    expect(rankedSeasonOfPatch(null)).toBeNull();
  });

  it("places a moment in its season by day", () => {
    expect(rankedSeasonAt(Date.UTC(2026, 0, 7, 23))).toBeNull();
    expect(rankedSeasonAt(Date.UTC(2026, 3, 28, 23))?.key).toBe("s1");
    expect(rankedSeasonAt(Date.UTC(2026, 3, 29, 1))?.key).toBe("s2");
    expect(rankedSeasonAt(Date.UTC(2026, 9, 16))?.key).toBe("s3");
  });
});

describe("the 2027 ranked year", () => {
  it("is known, game version 17, its first day an estimate until Riot publishes it", () => {
    const y2027 = RANKED_YEARS.find((y) => y.year === 2027)!;
    expect(y2027).toMatchObject({ major: 17, confirmed: false });
    expect(y2027.from).toBe(RANKED_2027_FROM);
    // Riot said "January" (16 Nov 2026): the estimate stays in January, after the 2026 year's last day.
    expect(new Date(RANKED_2027_FROM).getUTCFullYear()).toBe(2027);
    expect(new Date(RANKED_2027_FROM).getUTCMonth()).toBe(0);
    expect(nextRankedYear(RANKED_YEARS[0]!)).toBe(y2027);
    expect(nextRankedYear(y2027)).toBeNull();
  });

  it("places 17.x games, and Riot's public 27.x names, in 2027's Season 1", () => {
    expect(rankedSeasonOfPatch("17.1")).toMatchObject({ year: 2027, key: "s1", label: "Season 1" });
    expect(rankedSeasonOfPatch("27.1")).toMatchObject({ year: 2027, key: "s1" });
    expect(rankedSeasonOfPatch("17.12")?.year).toBe(2027);
    expect(rankedYearOfPatch("27.3")?.year).toBe(2027);
    expect(rankedYearOfPatch("16.24")?.year).toBe(2026);
    expect(rankedYearOfPatch("15.24")).toBeNull();
    expect(rankedYearOfPatch("18.1")).toBeNull();
    expect(rankedYearOfPatch("not a patch")).toBeNull();
  });

  it("by date: 2026's Season 3 to the estimate, then 2027's Season 1", () => {
    expect(rankedSeasonName(rankedSeasonAt(Date.UTC(2026, 11, 31, 23))!)).toBe("2026 Season 3");
    expect(rankedSeasonName(rankedSeasonAt(Date.UTC(2027, 0, 2))!)).toBe("2026 Season 3");
    expect(rankedSeasonName(rankedSeasonAt(Date.UTC(2027, 0, 9))!)).toBe("2027 Season 1");
    expect(rankedSeasonName(rankedSeasonAt(Date.UTC(2027, 2, 1))!)).toBe("2027 Season 1");
    expect(rankedYearAt(Date.UTC(2027, 0, 4))?.year).toBe(2026);
    expect(rankedYearAt(Date.UTC(2027, 2, 1))?.year).toBe(2027);
    expect(rankedYearAt(Date.UTC(2025, 11, 1))).toBeNull();
  });

  it("names a year's first season for a moment before its first day (a reset read a few days early)", () => {
    const y2027 = RANKED_YEARS.find((y) => y.year === 2027)!;
    expect(seasonOfYearAt(y2027, Date.UTC(2027, 0, 3)).label).toBe("Season 1");
    // The 2026 ladder read in January 2027 (an account not reset yet) is still in its Season 3.
    expect(seasonOfYearAt(RANKED_YEARS[0]!, Date.UTC(2027, 0, 20)).label).toBe("Season 3");
  });
});

/*
  The 2028 guard (30 Nov 2026): RANKED_YEARS ends with 2027, so a 2028 patch (18.1, Riot's 28.1) would
  place no game in a year or season, quietly. /api/health lists "ranked-year" as failing from the
  first patch of a game version with no entry, which fails the scheduled Data jobs run on that day
  and says what to add.
*/
describe("the ranked year of the current patch (/api/health)", () => {
  it("is ok for every patch of a known year, in either numbering", () => {
    expect(rankedYearHealth("16.23")).toEqual({ state: "ok", patch: "26.23", year: 2026, message: null });
    expect(rankedYearHealth("26.23")).toEqual({ state: "ok", patch: "26.23", year: 2026, message: null });
    expect(rankedYearHealth("17.1")).toEqual({ state: "ok", patch: "27.1", year: 2027, message: null });
    expect(rankedYearHealth("27.24")).toMatchObject({ state: "ok", year: 2027 });
  });

  it("is missing from the first patch of a game version after the last known year, and names the entry to add", () => {
    const last = RANKED_YEARS[RANKED_YEARS.length - 1]!;
    expect(last).toMatchObject({ year: 2027, major: 17 });
    for (const patch of ["18.1", "28.1", "18.3"]) {
      const h = rankedYearHealth(patch);
      expect(h.state, patch).toBe("missing");
      expect(h.year, patch).toBeNull();
      expect(h.message, patch).toContain("add 2028's entry (major 18) to RANKED_YEARS in src/domain/ranked-year.ts");
    }
    expect(rankedYearHealth("28.1").patch).toBe("28.1");
    expect(rankedYearHealth("18.1").message).toMatch(/^Patch 28\.1 \(game version 18\) has no ranked year/);
    expect(rankedYearHealth("29.1").message).toContain("add 2029's entry (major 19)");
  });

  it("never lists an earlier patch (an old offline fixture), an unreadable one, or none", () => {
    expect(rankedYearHealth("15.24")).toEqual({ state: "ok", patch: "25.24", year: null, message: null });
    expect(rankedYearHealth("14.1")).toMatchObject({ state: "ok", year: null });
    expect(rankedYearHealth("not a patch")).toEqual({ state: "ok", patch: null, year: null, message: null });
    expect(rankedYearHealth(null)).toEqual({ state: "ok", patch: null, year: null, message: null });
    expect(rankedYearHealth(undefined).state).toBe("ok");
  });
});

/* Admin → System Health's line (1 Dec 2026: OWNER_ACTIONS.md and STATUS.md promised a notice there, which only /api/health gave). */
describe("System Health's ranked-year line", () => {
  it("names the current patch's ranked year while it has one", () => {
    expect(rankedYearLine(rankedYearHealth("16.22"))).toEqual({ text: "Ranked year: 2026 (patch 26.22)", warn: false });
    expect(rankedYearLine(rankedYearHealth("17.1"))).toEqual({ text: "Ranked year: 2027 (patch 27.1)", warn: false });
  });

  it("warns, naming the entry to add, from the first patch of a year RANKED_YEARS does not know", () => {
    const line = rankedYearLine(rankedYearHealth("18.1"));
    expect(line.warn).toBe(true);
    expect(line.text).toBe("Ranked year missing. Patch 28.1 (game version 18) has no ranked year: add 2028's entry (major 18) to RANKED_YEARS in src/domain/ranked-year.ts (docs/RANKED_PROGRESS.md).");
  });

  it("says plainly when no patch is synced, or the patch is before the first year, without a warning", () => {
    expect(rankedYearLine(rankedYearHealth(null))).toEqual({ text: "Ranked year: not known until a patch is synced.", warn: false });
    expect(rankedYearLine(rankedYearHealth("15.24"))).toEqual({ text: "Ranked year: none for patch 25.24, which is before 2026.", warn: false });
  });
});
