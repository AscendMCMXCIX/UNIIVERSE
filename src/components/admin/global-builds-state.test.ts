import { describe, expect, it } from "vitest";
import { globalBuildsLines } from "./global-builds-state";

/* Admin's card for the global builds' collection: every reason it is off in words, the last ingest, the games per category and patch, and the storage against the cap; counts only. */

const totals = (patch: string, category: "rift" | "arena", n: number) => ({ patch, category, n, w: n * 3, platforms: ["euw1"], tiers: ["GOLD"], firstWindow: null, lastWindow: null });

describe("the global builds' card", () => {
  it("says every reason collection is off, and what is stored", () => {
    expect(globalBuildsLines({ collection: "off", off: ["not-registered"], rows: 0, bytes: 0, maxBytes: 60 * 1024 * 1024, samples: [], cursors: { platforms: 0, latest: null, lastIngestAt: null } })).toEqual([
      "Riot registration: the ladder pages are not registered yet, so nothing is collected or written",
      "Last ingest: none",
      "Games counted: none",
      "Stored: 0 rows (0.0 MB of 60.0 MB)",
    ]);
  });

  it("on, says the last ingest, the games per category and patch (newest first, public names) and the storage", () => {
    const lines = globalBuildsLines({
      collection: "on",
      off: [],
      rows: 2_811,
      bytes: 12.4 * 1024 * 1024,
      maxBytes: 60 * 1024 * 1024,
      samples: [totals("16.23", "arena", 1_204), totals("16.23", "rift", 18_311), totals("16.22", "rift", 51_002)],
      cursors: { platforms: 15, latest: "2026-12-02T14:43:00.000Z", lastIngestAt: "2026-12-02T16:20:00.000Z" },
    });
    expect(lines[0]).toMatch(/^Last ingest: .+, 15 platforms$/);
    expect(lines.slice(1)).toEqual(["Patch 26.23: Arena 1,204 games, Summoner's Rift 18,311 games", "Patch 26.22: Summoner's Rift 51,002 games", "Stored: 2,811 rows (12.4 MB of 60.0 MB)"]);
  });

  it("says when the storage is over its cap", () => {
    const lines = globalBuildsLines({ collection: "on", off: [], rows: 9, bytes: 61 * 1024 * 1024, maxBytes: 60 * 1024 * 1024, samples: [], cursors: { platforms: 1, latest: null, lastIngestAt: null } });
    expect(lines.at(-1)).toBe("Stored: 9 rows (61.0 MB of 60.0 MB): over the cap, nothing more is written");
  });
});
