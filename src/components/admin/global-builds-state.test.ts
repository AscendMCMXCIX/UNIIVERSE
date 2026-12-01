import { describe, expect, it } from "vitest";
import { globalBuildsLines } from "./global-builds-state";
import type { StoredRankGroup } from "@/domain/global-builds";

/* Admin's card for the global builds' collection: every reason it is off in words, the last ingest, the games per category and patch, and the storage against the cap; counts only. */

const totals = (patch: string, category: "rift" | "arena" | "aram", n: number, group: StoredRankGroup = category === "rift" ? "gold-platinum" : "all") => ({ patch, category, group, n, w: n * 3, platforms: ["euw1"], tiers: category === "rift" && group !== "gold-platinum" ? [] : ["GOLD"], firstWindow: null, lastWindow: null });

describe("the global builds' card", () => {
  it("says every reason collection is off, and what is stored", () => {
    expect(globalBuildsLines({ collection: "off", off: ["not-registered"], rows: 0, bytes: 0, maxBytes: 60 * 1024 * 1024, diskBytes: 40_960, samples: [], cursors: { platforms: 0, latest: null, lastIngestAt: null } })).toEqual([
      "Riot registration: the ladder pages are not registered yet, so nothing is collected or written",
      "Last ingest: none",
      "Games counted: none",
      "Stored: 0 rows (0.0 MB of 60.0 MB, 0.0 MB on disk)",
    ]);
  });

  it("on, says the last ingest, the games per category and patch (newest first, public names) and the storage", () => {
    const lines = globalBuildsLines(
      {
        collection: "on",
        off: [],
        rows: 2_811,
        bytes: 12.4 * 1024 * 1024,
        maxBytes: 60 * 1024 * 1024,
        diskBytes: 19.2 * 1024 * 1024,
        // Summoner's Rift's rank groups (1 Dec 2026) added up per patch.
        samples: [totals("16.23", "aram", 4_310), totals("16.23", "arena", 1_204), totals("16.23", "rift", 18_000), totals("16.23", "rift", 311, "master-plus"), totals("16.22", "rift", 51_002)],
        cursors: { platforms: 15, latest: "2026-12-02T14:43:00.000Z", lastIngestAt: "2026-12-02T16:20:00.000Z" },
      },
      Date.parse("2026-12-03T09:00:00.000Z"),
    );
    expect(lines[0]).toMatch(/^Last ingest: .+, 15 platforms$/);
    // ARAM (1 Dec 2026) named as the page names it, never "ARAM: Mayhem".
    expect(lines.slice(1)).toEqual(["Patch 26.23: ARAM 4,310 games, Arena 1,204 games, Summoner's Rift 18,311 games", "Patch 26.22: Summoner's Rift 51,002 games", "Stored: 2,811 rows (12.4 MB of 60.0 MB, 19.2 MB on disk)"]);
    // With Summoner's Rift's distinct games kept ("all", fix round of 1 Dec 2026), those, never the groups' sum (a game reached through two groups is in each).
    const exact = globalBuildsLines({ collection: "on", off: [], rows: 1, bytes: 1, maxBytes: 60 * 1024 * 1024, diskBytes: 1, samples: [totals("16.23", "rift", 18_000), totals("16.23", "rift", 311, "master-plus"), totals("16.23", "rift", 18_290, "all")], cursors: { platforms: 15, latest: null, lastIngestAt: "2026-12-02T16:20:00.000Z" } }, Date.parse("2026-12-03T09:00:00.000Z"));
    expect(exact[1]).toBe("Patch 26.23: Summoner's Rift 18,290 games");
  });

  // Added 30 Nov 2026 (review ops-2): with the collection on, a run that failed or never ran left the card saying On with an old ingest.
  it("marks the last ingest stale when the collection is on and nothing was counted for 36 hours", () => {
    const base = { collection: "on" as const, off: [], rows: 9, bytes: 1, maxBytes: 60 * 1024 * 1024, diskBytes: 1, samples: [] };
    const at = (lastIngestAt: string | null, now: string) => globalBuildsLines({ ...base, cursors: { platforms: 15, latest: null, lastIngestAt } }, Date.parse(now))[0];
    expect(at("2026-12-02T16:20:00.000Z", "2026-12-04T04:19:00.000Z")).toMatch(/^Last ingest: .+, 15 platforms$/);
    expect(at("2026-12-02T16:20:00.000Z", "2026-12-04T04:21:00.000Z")).toMatch(/^Last ingest: .+, 15 platforms \(stale: no window counted for 36 hours; see the Global builds workflow's runs\)$/);
    expect(at(null, "2026-12-04T04:21:00.000Z")).toBe("Last ingest: none (stale: no window counted for 36 hours; see the Global builds workflow's runs)");
    // Off, an old ingest is only old.
    expect(globalBuildsLines({ ...base, collection: "off", off: ["not-registered"], cursors: { platforms: 15, latest: null, lastIngestAt: "2026-01-01T00:00:00.000Z" } }, Date.parse("2026-12-04T00:00:00.000Z"))[1]).toMatch(/^Last ingest: .+, 15 platforms$/);
  });

  it("says when the storage is over its cap", () => {
    const lines = globalBuildsLines({ collection: "on", off: [], rows: 9, bytes: 61 * 1024 * 1024, maxBytes: 60 * 1024 * 1024, diskBytes: 70 * 1024 * 1024, samples: [], cursors: { platforms: 1, latest: null, lastIngestAt: null } });
    expect(lines.at(-1)).toBe("Stored: 9 rows (61.0 MB of 60.0 MB, 70.0 MB on disk): over the cap, nothing more is written until the retention deletes a patch");
  });
});
