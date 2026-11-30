import { describe, expect, it } from "vitest";
import { ladderGrid, ladderOf, MIN_DRAWN_SPAN, rankedYearCoverage, rankMovement, rankTimeline, timelineReadings } from "./rank-timeline";
import type { RankSnapshot } from "./rank-progress";

const D = (m: number, d: number, h = 12) => Date.UTC(2026, m - 1, d, h);
const snap = (at: number, tier: string | null, division: string | null, lp: number | null, wins: number | null, losses: number | null, confirmedAt?: number): RankSnapshot => ({ queue: "solo", tier, division, leaguePoints: lp, wins, losses, capturedAt: at, confirmedAt: confirmedAt ?? null });
const NOW = D(11, 4);

describe("rankTimeline", () => {
  const readings = [
    snap(D(10, 15), "GOLD", "II", 46, 100, 90, D(10, 15, 20)),
    snap(D(10, 16), "GOLD", "II", 70, 101, 90), // one game: a step
    snap(D(10, 18), "GOLD", "I", 12, 104, 91, D(10, 18, 18)), // four games: a gap, a promotion "between"
    snap(D(10, 20), "GOLD", "II", 75, 104, 92), // one game: an exact demotion
  ];

  it("spans only what was read: the first reading to now, never the months before it", () => {
    const t = rankTimeline(readings, NOW);
    expect(t.from).toBe(D(10, 15));
    expect(t.to).toBe(NOW);
    expect(t.trackingSince).toBe(D(10, 15));
    expect(t.readings).toHaveLength(4);
  });

  it("draws at least three days, so a new account's first reading is a line, the days before it unrecorded", () => {
    const t = rankTimeline([snap(NOW - 3_600_000, "GOLD", "II", 46, 100, 90)], NOW);
    expect(t.to - t.from).toBe(MIN_DRAWN_SPAN);
    expect(t.trackingSince).toBe(NOW - 3_600_000);
    expect(t.peak?.label).toBe("Gold II");
  });

  it("never starts before the ranked year, whatever the readings", () => {
    const t = rankTimeline([snap(Date.UTC(2025, 11, 20), "GOLD", "II", 46, 100, 90), snap(Date.UTC(2026, 0, 9), "SILVER", "I", 0, 1, 0)], Date.UTC(2026, 0, 10));
    expect(t.from).toBe(Date.UTC(2026, 0, 8));
    // The 2025 reading was last seen before the year opened: it is not part of it.
    expect(t.readings.map((r) => r.label)).toEqual(["Silver I"]);
  });

  it("has no line, peak or scale without a reading", () => {
    const t = rankTimeline([], NOW);
    expect([t.trackingSince, t.peak, t.latest, t.scoreRange]).toEqual([null, null, null, null]);
    expect(t.to).toBe(NOW);
  });

  it("joins readings only across at most one game, and leaves a gap where several were unseen", () => {
    const t = rankTimeline(readings, NOW);
    expect(t.links.map((l) => l.kind)).toEqual(["step", "gap", "step"]);
    expect(t.links[1]!.games).toBe(4);
  });

  it("marks promotions and demotions, exact only when a single game lies between", () => {
    const t = rankTimeline(readings, NOW);
    expect(t.markers.map((m) => [m.kind, m.to, m.exact])).toEqual([
      ["promotion", "Gold I", false],
      ["demotion", "Gold II", true],
    ]);
    expect(t.markers[0]!.since).toBe(D(10, 16));
  });

  it("dates the highest recorded rank by the first time it was read", () => {
    const t = rankTimeline([snap(D(10, 18), "GOLD", "II", 75, 10, 10), snap(D(10, 22), "GOLD", "II", 50, 10, 11), snap(D(10, 28), "GOLD", "II", 75, 11, 11)], NOW);
    expect(t.peak?.at).toBe(D(10, 18));
  });

  it("never pads the scale below Iron IV 0 LP", () => {
    const t = rankTimeline([snap(D(10, 18), "IRON", "IV", 5, 10, 10)], NOW);
    expect(t.scoreRange![0]).toBe(0);
    expect(ladderGrid(t.scoreRange!).map((g) => g.label)).not.toContain("Unranked");
  });

  it("names the highest recorded rank and pads the scale to whole divisions", () => {
    const t = rankTimeline(readings, NOW);
    expect(t.peak).toEqual({ at: D(10, 18), score: 3 * 400 + 3 * 100 + 12, label: "Gold I", lp: 12 });
    expect(t.scoreRange).toEqual([1400, 1600]);
  });

  it("breaks the line at a reset and at unranked readings", () => {
    const t = rankTimeline([snap(D(10, 15), "GOLD", "II", 46, 100, 90), snap(D(10, 16), null, null, null, null, null), snap(D(10, 20), "SILVER", "I", 10, 3, 2)], NOW);
    expect(t.links.map((l) => l.kind)).toEqual(["reset", "reset"]);
    expect(t.markers.map((m) => m.kind)).toEqual(["reset", "placed"]);
  });
});

describe("the ranked year's boundary (2026 to 2027)", () => {
  const Y = (y: number, m: number, d: number, h = 12) => Date.UTC(y, m - 1, d, h);
  const december = [snap(Y(2026, 12, 20), "GOLD", "II", 40, 150, 140), snap(Y(2027, 1, 2), "GOLD", "I", 10, 151, 140), snap(Y(2027, 1, 4), "GOLD", "I", 30, 152, 140)];
  const reset = [snap(Y(2027, 1, 8), "IRON", "IV", 0, 0, 0), snap(Y(2027, 1, 10), "IRON", "III", 20, 2, 0)];

  it("keeps an account on 2026 until its own reset reading, whatever the calendar says", () => {
    const now = Y(2027, 1, 5);
    const t = rankTimeline(december, now);
    expect(t.ladder).toMatchObject({ opened: "first" });
    expect(t.ladder.year.year).toBe(2026);
    expect(t.readings).toHaveLength(3);
    // The highest recorded is January's (pre-reset) reading, never below the current rank.
    expect(t.peak?.label).toBe("Gold I");
    expect(t.peak?.lp).toBe(30);
    expect(rankMovement(t, now)?.to.from).toBe(Y(2027, 1, 4));
    // Past the estimate too (Riot later than the estimate): still 2026 with no reset reading.
    expect(rankTimeline(december, Y(2027, 1, 20)).ladder.year.year).toBe(2026);
  });

  it("opens 2027 at the account's reset reading: only the new ladder's readings, its peak, a movement that never crosses the reset", () => {
    const now = Y(2027, 1, 12);
    const t = rankTimeline([...december, ...reset], now);
    expect(t.ladder.year.year).toBe(2027);
    expect(t.ladder.opened).toBe("reset");
    expect(t.ladder.from).toBe(Y(2027, 1, 8));
    expect(t.readings.map((r) => r.label)).toEqual(["Iron IV", "Iron III"]);
    expect(t.trackingSince).toBe(Y(2027, 1, 8));
    expect(t.peak?.label).toBe("Iron III");
    expect(t.from).toBeGreaterThanOrEqual(Y(2027, 1, 8));
    const m = rankMovement(t, now)!;
    expect(m.from.label).toBe("Iron IV");
    expect(m).toMatchObject({ kind: "divisions", amount: 1 });
    // The figure over the last days (anyYear) keeps every reading and still never crosses the reset.
    const any = rankTimeline([...december, ...reset], now, { anyYear: true });
    expect(any.readings).toHaveLength(5);
    expect(rankMovement(any, now)?.from.label).toBe("Iron IV");
  });

  it("opens 2027 at a visual reset to Iron IV that keeps Riot's count (2027's announced \"Ranked Rush\", 30 Nov 2026)", () => {
    // Gold II at 150-140 in December, then Iron IV with the same count on 7 January, then a win: the reset kept the count.
    const kept = [snap(Y(2026, 12, 20), "GOLD", "II", 40, 150, 140), snap(Y(2027, 1, 7, 2), "IRON", "IV", 0, 150, 140), snap(Y(2027, 1, 7, 4), "IRON", "III", 20, 151, 140)];
    const now = Y(2027, 1, 20);
    const t = rankTimeline(kept, now);
    expect(t.ladder.year.year).toBe(2027);
    expect(t.ladder.opened).toBe("reset");
    expect(t.ladder.from).toBe(Y(2027, 1, 7, 2));
    expect(t.readings.map((r) => r.label)).toEqual(["Iron IV", "Iron III"]);
    expect(t.peak?.label).toBe("Iron III");
    expect(rankMovement(t, now)).toMatchObject({ kind: "divisions", amount: 1 });
    // The figure over the last days never crosses it: no dozen divisions down from Gold II.
    const any = rankTimeline(kept, now, { anyYear: true });
    expect(rankMovement(any, now)?.from.label).toBe("Iron IV");
    expect(any.markers.map((m) => m.kind)).toEqual(["reset", "promotion"]);
    // Read later, after several wins (Iron II), it is the same reset.
    const later = [kept[0]!, snap(Y(2027, 1, 9), "IRON", "II", 60, 156, 141)];
    expect(rankTimeline(later, now).ladder).toMatchObject({ opened: "reset", from: Y(2027, 1, 9) });
  });

  it("takes no fall into Iron as a reset away from a year's first days, nor a fall of less than a tier", () => {
    // Mid-year, Bronze I to Iron IV between two readings (a long gap of losses): a demotion, the same year.
    const june = [snap(Y(2026, 6, 10), "BRONZE", "I", 10, 40, 40), snap(Y(2026, 6, 14), "IRON", "IV", 0, 40, 52)];
    const t = rankTimeline(june, Y(2026, 6, 20));
    expect(t.ladder.year.year).toBe(2026);
    expect(t.markers.map((m) => m.kind)).toEqual(["demotion"]);
    // In January, Iron I to Iron IV (three divisions) with the count kept: not a visual reset, still 2026.
    const iron = [snap(Y(2026, 12, 28), "IRON", "I", 20, 30, 30), snap(Y(2027, 1, 8), "IRON", "IV", 0, 30, 30)];
    expect(rankTimeline(iron, Y(2027, 1, 20)).ladder.year.year).toBe(2026);
  });

  it("takes a reset a few days before the estimate (Riot early, or another region's day) as the year's start", () => {
    const early = [...december.slice(0, 1), snap(Y(2027, 1, 3), null, null, null, null, null), snap(Y(2027, 1, 5), "IRON", "IV", 15, 1, 0)];
    const t = rankTimeline(early, Y(2027, 1, 6));
    expect(t.ladder.year.year).toBe(2027);
    expect(t.readings.map((r) => r.label)).toEqual(["Unranked", "Iron IV"]);
  });

  it("never ends the year at a reset months before its end (a synthetic one in mid-June)", () => {
    const june = [snap(Y(2026, 6, 10), "GOLD", "II", 40, 50, 50), snap(Y(2026, 6, 15), "SILVER", "I", 10, 3, 2), snap(Y(2026, 6, 20), "SILVER", "I", 40, 5, 2)];
    const t = rankTimeline(june, Y(2026, 7, 1));
    expect(t.ladder.year.year).toBe(2026);
    expect(t.readings).toHaveLength(3);
  });

  it("opens nothing at a missing entry that comes back with Riot's count unchanged", () => {
    const glitch = [snap(Y(2026, 12, 28), "GOLD", "II", 40, 150, 140), snap(Y(2026, 12, 28, 13), null, null, null, null, null), snap(Y(2026, 12, 28, 14), "GOLD", "II", 40, 150, 140)];
    const t = rankTimeline(glitch, Y(2026, 12, 29));
    expect(t.ladder.year.year).toBe(2026);
    expect(t.readings).toHaveLength(3);
  });

  it("starts an account first read after 2027's first day on 2027 (linked then), and an account with no reading by date", () => {
    const t = rankTimeline([snap(Y(2027, 2, 10), "SILVER", "II", 30, 12, 9)], Y(2027, 3, 1));
    expect(t.ladder).toMatchObject({ opened: "date" });
    expect(t.ladder.year.year).toBe(2027);
    expect(ladderOf([], [], Y(2027, 3, 1)).year.year).toBe(2027);
    expect(ladderOf([], [], Y(2026, 12, 31)).year.year).toBe(2026);
  });

  it("an account first read after the estimate but before a late reset moves to 2027's ladder at that reset", () => {
    const late = [snap(Y(2027, 1, 9), "GOLD", "II", 40, 150, 140), snap(Y(2027, 1, 14), "IRON", "IV", 0, 0, 0), snap(Y(2027, 1, 15), "IRON", "IV", 20, 1, 0)];
    const t = rankTimeline(late, Y(2027, 1, 16));
    expect(t.ladder).toMatchObject({ opened: "reset" });
    expect(t.readings.map((r) => r.lp)).toEqual([0, 20]);
    expect(t.peak?.label).toBe("Iron IV");
  });
});

describe("rankMovement", () => {
  // NOW is 4 Nov, so the window opens on 5 Oct.
  it("compares the reading in effect when the window began (confirmed inside it) with the latest", () => {
    const t = rankTimeline([snap(D(9, 1), "GOLD", "II", 0, 40, 40), snap(D(9, 20), "GOLD", "II", 10, 50, 50, D(10, 6)), snap(D(10, 10), "GOLD", "II", 40, 60, 55), snap(D(11, 1), "GOLD", "II", 64, 70, 58)], NOW);
    const m = rankMovement(t, NOW)!;
    expect([m.windowed, m.kind, m.amount, m.from.from]).toEqual([true, "lp", 54, D(9, 20)]);
  });

  it("takes a reading followed within one game as still in effect at the window's start", () => {
    const t = rankTimeline([snap(D(9, 20), "GOLD", "II", 10, 50, 50), snap(D(10, 10), "GOLD", "II", 30, 51, 50), snap(D(11, 1), "GOLD", "II", 64, 55, 52)], NOW);
    expect(rankMovement(t, NOW)).toMatchObject({ windowed: true, amount: 54 });
  });

  it("never credits the window with unseen games that straddle its start: it starts inside, and says so", () => {
    // 20 Sep last seen on 20 Sep, then fifteen games unseen to 10 Oct: the rank on 5 Oct is unknown.
    const t = rankTimeline([snap(D(9, 20), "GOLD", "II", 10, 50, 50), snap(D(10, 10), "GOLD", "II", 40, 60, 55), snap(D(11, 1), "GOLD", "II", 64, 70, 58)], NOW);
    const m = rankMovement(t, NOW)!;
    expect([m.windowed, m.amount, m.from.from]).toEqual([false, 24, D(10, 10)]);
  });

  it("starts at the first reading when recording began inside the window, and says so", () => {
    const t = rankTimeline([snap(D(10, 15), "GOLD", "II", 14, 100, 90), snap(D(11, 1), "PLATINUM", "IV", 2, 130, 105)], NOW);
    const m = rankMovement(t, NOW)!;
    expect([m.windowed, m.kind, m.amount]).toEqual([false, "divisions", 2]);
    expect(m.from.from).toBe(D(10, 15));
  });

  it("says no change when the rank read before the window still holds, confirmed inside it", () => {
    const t = rankTimeline([snap(D(9, 1), "GOLD", "I", 70, 40, 40), snap(D(10, 1), "GOLD", "II", 40, 50, 50, D(11, 3))], NOW);
    const m = rankMovement(t, NOW)!;
    expect([m.windowed, m.kind, m.amount]).toEqual([true, "lp", 0]);
    expect(m.from).toBe(m.to);
  });

  it("claims nothing when no reading was confirmed inside the window", () => {
    expect(rankMovement(rankTimeline([snap(D(9, 1), "GOLD", "II", 40, 50, 50, D(9, 2))], NOW), NOW)).toBeNull();
  });

  it("counts divisions lost as negative, with no LP figure across them", () => {
    const t = rankTimeline([snap(D(10, 15), "GOLD", "IV", 10, 100, 90), snap(D(11, 1), "SILVER", "I", 75, 100, 92)], NOW);
    expect(rankMovement(t, NOW)).toMatchObject({ kind: "divisions", amount: -1 });
  });

  it("gives LP on the apex ladder, and only names the ranks across the Master line", () => {
    const apex = rankTimeline([snap(D(10, 15), "MASTER", null, 40, 200, 150), snap(D(11, 1), "GRANDMASTER", null, 420, 240, 160)], NOW);
    expect(rankMovement(apex, NOW)).toMatchObject({ kind: "lp", amount: 380 });
    const across = rankTimeline([snap(D(10, 15), "DIAMOND", "I", 90, 200, 150), snap(D(11, 1), "MASTER", null, 12, 203, 150)], NOW);
    expect(rankMovement(across, NOW)).toMatchObject({ kind: "tiers", amount: 0 });
  });

  it("never reaches across a reset, and has nothing to say with one new reading or an unranked latest", () => {
    const reset = rankTimeline([snap(D(10, 15), "GOLD", "II", 46, 100, 90), snap(D(10, 20), "SILVER", "I", 10, 3, 2), snap(D(11, 1), "SILVER", "I", 40, 5, 2)], NOW);
    expect(rankMovement(reset, NOW)).toMatchObject({ kind: "lp", amount: 30 });
    expect(rankMovement(rankTimeline([snap(D(10, 15), "GOLD", "II", 46, 100, 90)], NOW), NOW)).toBeNull();
    expect(rankMovement(rankTimeline([snap(D(10, 15), "GOLD", "II", 46, 100, 90), snap(D(10, 20), null, null, null, null, null)], NOW), NOW)).toBeNull();
  });
});

describe("rankedYearCoverage", () => {
  const weeks = [
    { week: Date.UTC(2026, 0, 5), wins: 1, losses: 0 },
    { week: Date.UTC(2026, 3, 27), wins: 3, losses: 1 },
    { week: Date.UTC(2026, 9, 12), wins: 2, losses: 2 },
  ];
  const readings = [
    snap(D(10, 15), "GOLD", "II", 46, 100, 90, D(10, 15, 20)),
    snap(D(10, 16), "GOLD", "II", 70, 101, 90),
    snap(D(10, 18), "GOLD", "I", 12, 104, 91, D(10, 18, 18)),
    snap(D(10, 20), "GOLD", "II", 75, 104, 92),
  ];

  it("covers the ranked year to now, with Riot's three seasons, in the installation's calendar days", () => {
    const c = rankedYearCoverage(rankTimeline(readings, NOW), weeks, NOW);
    expect(c.from).toBe(Date.UTC(2026, 0, 8));
    expect(c.seasons.map((s) => s.label)).toEqual(["Season 1", "Season 2", "Season 3"]);
    expect(c.season?.label).toBe("Season 3");
    expect(c.trackedFrom).toBe(D(10, 15));
    // 8 Jan to 4 Nov in Sydney: 301 days.
    expect(c.yearDays).toBe(301);
    expect(c.games).toEqual({ wins: 6, losses: 3 });
  });

  it("counts only the days the rank is known: readings, and single games between them, not the unseen gap", () => {
    // Sydney days: 15–16 Oct (a reading, then one game to the next), the gap of several games to
    // 18 Oct unknown, then 18–20 Oct. 17 Oct is not known.
    const c = rankedYearCoverage(rankTimeline(readings, NOW), weeks, NOW);
    expect(c.knownDays).toBe(5);
  });

  it("counts the year's days to today and no further: never a day past now (the end is exclusive)", () => {
    const at = Date.UTC(2026, 11, 31, 23, 59);
    const end = rankedYearCoverage(rankTimeline(readings, at), weeks, at);
    expect(end.to).toBe(at);
    // 8 Jan to 31 Dec in Sydney (the installation's zone: 1 Jan there at 23:59 UTC on 31 Dec): 359 days.
    expect(end.yearDays).toBe(359);
  });

  it("covers 2027's ladder from the account's reset reading, with 2027's seasons", () => {
    const at = Date.UTC(2027, 0, 20);
    const t = rankTimeline([...readings, snap(Date.UTC(2027, 0, 8), "IRON", "IV", 0, 0, 0), snap(Date.UTC(2027, 0, 12), "IRON", "III", 10, 3, 1)], at);
    const c = rankedYearCoverage(t, [], at);
    expect(c.from).toBe(Date.UTC(2027, 0, 8));
    expect(c.seasons.map((s) => s.label)).toEqual(["Season 1"]);
    expect(c.season?.year).toBe(2027);
  });

  it("offers only the seasons begun, and no known days without a reading", () => {
    const c = rankedYearCoverage(rankTimeline([], Date.UTC(2026, 4, 1)), weeks, Date.UTC(2026, 4, 1));
    expect(c.seasons.map((s) => s.label)).toEqual(["Season 1", "Season 2"]);
    expect([c.trackedFrom, c.knownDays]).toEqual([null, 0]);
    expect(c.weeks).toHaveLength(2);
  });
});

describe("timelineReadings", () => {
  it("joins identical consecutive rows into one reading seen from the first to the last", () => {
    const r = timelineReadings([snap(D(10, 15), "GOLD", "II", 46, 100, 90), snap(D(10, 15, 13), "GOLD", "II", 46, 100, 90, D(10, 15, 19))]);
    expect(r).toHaveLength(1);
    expect([r[0]!.from, r[0]!.to]).toEqual([D(10, 15), D(10, 15, 19)]);
  });
});

describe("ladderGrid", () => {
  it("labels every division over a small range and only tiers over a large one", () => {
    expect(ladderGrid([1300, 1500]).map((g) => g.label)).toEqual(["Gold III", "Gold II", "Gold I"]);
    expect(ladderGrid([800, 2900]).map((g) => g.label)).toEqual(["Silver", "Gold", "Platinum", "Emerald", "Diamond", "Master"]);
  });

  it("names tiers alone sooner when asked, and shortens long names for a narrow chart", () => {
    expect(ladderGrid([1500, 2100], { maxDivisions: 4 }).map((g) => g.label)).toEqual(["Platinum", "Emerald"]);
    expect(ladderGrid([1800, 2000], { short: true }).map((g) => g.label)).toEqual(["P2", "P1", "E4"]);
    // One notation on a narrow chart: a tier's line by its first division's code, the apex "M"
    // (never a bare letter, nor short words beside codes).
    expect(ladderGrid([2000, 2900], { maxDivisions: 4, short: true }).map((g) => g.label)).toEqual(["E4", "D4", "M"]);
    expect(ladderGrid([1300, 1900], { maxDivisions: 4, short: true }).map((g) => g.label)).toEqual(["P4"]);
    expect(ladderGrid([2650, 2950], { short: true }).map((g) => g.label)).toEqual(["D1", "M"]);
    // Four divisions are not too many: each by its code, then the apex.
    expect(ladderGrid([2500, 2900], { maxDivisions: 4, short: true }).map((g) => g.label)).toEqual(["D3", "D2", "D1", "M"]);
  });

  it("puts each line where its label says, wide or narrow alike", () => {
    // The same scores either way; only the words change (the narrow chart's lines do not move).
    for (const range of [[2000, 2900], [1300, 1900], [2650, 2950], [800, 2900]] as Array<[number, number]>) {
      expect(ladderGrid(range, { maxDivisions: 4, short: true }).map((g) => g.score)).toEqual(ladderGrid(range, { maxDivisions: 4 }).map((g) => g.score));
    }
    // A tier's line sits on its first division: Emerald IV is 2000, Diamond IV 2400, Master 2800.
    expect(ladderGrid([2000, 2900], { maxDivisions: 4, short: true })).toEqual([
      { score: 2000, label: "E4" },
      { score: 2400, label: "D4" },
      { score: 2800, label: "M" },
    ]);
  });
});
