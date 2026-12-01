import { describe, expect, it } from "vitest";
import { differenceInterval, wilsonInterval } from "./statistics";

/*
  The intervals Champion Intel's global builds (a win rate's likely range, "Most common" only when
  clear) and Matchup Intel's lane figures read (until their removal on 1 Dec 2026): Wilson's score
  interval and Newcombe's interval of a difference of two rates, held to their published values.
*/

describe("the Wilson bound and the difference interval", () => {
  it("gives the published values and a sample's width", () => {
    const low = (w: number, n: number) => Math.round(wilsonInterval(w, n)!.low * 1000) / 1000;
    expect(low(14, 20)).toBe(0.481);
    expect(low(33, 60)).toBe(0.425);
    expect(low(9, 10)).toBe(0.596);
    expect(low(55, 100)).toBe(0.452);
    expect(wilsonInterval(0, 0)).toBeNull();
    const all = wilsonInterval(10, 10)!;
    expect(all.high).toBeCloseTo(1, 12);
    expect(all.low).toBeGreaterThan(0.6);
    expect(wilsonInterval(0, 10)!.low).toBe(0);
    // How wide a win rate is at 50%: 30 games is still about ±17 points.
    const at = (n: number) => wilsonInterval(n / 2, n)!;
    expect(Math.round(at(30).low * 100)).toBe(33);
    expect(Math.round(at(30).high * 100)).toBe(67);
  });

  it("gives Newcombe's (1998) published intervals of a difference of two rates (method 10)", () => {
    const r = (a: [number, number], b: [number, number]) => {
      const d = differenceInterval({ wins: a[0], games: a[1] }, { wins: b[0], games: b[1] })!;
      return [Math.round(d.low * 10_000) / 10_000, Math.round(d.high * 10_000) / 10_000];
    };
    expect(r([56, 70], [48, 80])).toEqual([0.0524, 0.3339]);
    expect(r([9, 10], [3, 10])).toEqual([0.1705, 0.809]);
    expect(r([6, 7], [2, 7])).toEqual([0.0582, 0.8062]);
    expect(r([5, 56], [0, 29])).toEqual([-0.0381, 0.1926]);
    expect(differenceInterval({ wins: 0, games: 0 }, { wins: 3, games: 10 })).toBeNull();
    // A 99% interval (z 2.5758) is wider than the 95% one.
    const wide = differenceInterval({ wins: 56, games: 70 }, { wins: 48, games: 80 }, 2.5758293035489004)!;
    expect(wide.low).toBeLessThan(0.0524);
  });
});
