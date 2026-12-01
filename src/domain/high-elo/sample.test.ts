import { describe, expect, it } from "vitest";
import { MASTER_PLUS_BOOST, stratumShares } from "@/domain/global-builds";
import { drawWeight, GLOBAL_WINDOW_FIRST_MS, hash32, inclusionProbability, observationWeight, pickWeighted, sampleBySeed, windowFor, WINDOW_FIRST_MS, WINDOW_LAG_MS, WINDOW_MAX_MS } from "./sample";

/** A small seeded generator (mulberry32), so the simulations are the same on every run. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("inclusionProbability", () => {
  it("is 1 − C(N−m, k) / C(N, k)", () => {
    expect(inclusionProbability(10, 1, 1)).toBeCloseTo(0.1, 12);
    expect(inclusionProbability(10, 2, 1)).toBeCloseTo(0.2, 12);
    // 1 − C(8,2)/C(10,2) = 1 − 28/45
    expect(inclusionProbability(10, 2, 2)).toBeCloseTo(1 - 28 / 45, 12);
    expect(inclusionProbability(5, 1, 5)).toBe(1);
    expect(inclusionProbability(5, 4, 2)).toBe(1);
  });

  it("is 0 when nothing could be found", () => {
    expect(inclusionProbability(0, 1, 1)).toBe(0);
    expect(inclusionProbability(10, 0, 3)).toBe(0);
    expect(inclusionProbability(10, 2, 0)).toBe(0);
  });

  it("matches a simulation of drawing players without replacement", () => {
    const random = rng(7);
    const N = 50;
    const m = 3;
    const k = 6;
    let hits = 0;
    const runs = 40_000;
    for (let r = 0; r < runs; r += 1) {
      // Fisher–Yates: the first k of a uniform shuffle are a uniform draw without replacement.
      const players = Array.from({ length: N }, (_, i) => i);
      for (let i = N - 1; i > 0; i -= 1) {
        const j = Math.floor(random() * (i + 1));
        [players[i], players[j]] = [players[j]!, players[i]!];
      }
      if (players.slice(0, k).some((p) => p < m)) hits += 1;
    }
    expect(hits / runs).toBeCloseTo(inclusionProbability(N, m, k), 2);
  });
});

describe("observationWeight", () => {
  it("divides by being found, being fetched and the window's coverage", () => {
    const base = { population: 100, inGame: 1, sampled: 10, found: 8, fetched: 8, coverage: 1 };
    expect(observationWeight(base)).toBeCloseTo(10, 9);
    expect(observationWeight({ ...base, fetched: 4 })).toBeCloseTo(20, 9);
    expect(observationWeight({ ...base, coverage: 0.5 })).toBeCloseTo(20, 9);
    expect(observationWeight({ ...base, inGame: 0 })).toBe(0);
    expect(observationWeight({ ...base, found: 0 })).toBe(0);
  });
});

describe("windowFor", () => {
  const now = Date.UTC(2026, 10, 23, 12);
  const end = now - WINDOW_LAG_MS;

  it("reads from the cursor to an hour ago, covering all of it", () => {
    expect(windowFor(end - 2 * 3_600_000, now)).toEqual({ start: end - 2 * 3_600_000, end, coverage: 1 });
  });

  it("starts a server's first window three hours before its end", () => {
    expect(windowFor(null, now)).toEqual({ start: end - WINDOW_FIRST_MS, end, coverage: 1 });
  });

  it("reads at most a day, and says what share of a longer gap it covers", () => {
    const w = windowFor(end - 4 * WINDOW_MAX_MS, now)!;
    expect(w.end - w.start).toBe(WINDOW_MAX_MS);
    expect(w.coverage).toBeCloseTo(0.25, 12);
  });

  it("has nothing to read when the cursor is at or after an hour ago", () => {
    expect(windowFor(end, now)).toBeNull();
    expect(windowFor(end + 1, now)).toBeNull();
  });
});

describe("sampleBySeed and pickWeighted", () => {
  it("draws k distinct items, the same for the same seed and different for another", () => {
    const items = Array.from({ length: 200 }, (_, i) => `p${i}`);
    const a = sampleBySeed(items, 6, "slice-1", (x) => x);
    expect(new Set(a).size).toBe(6);
    expect(sampleBySeed(items, 6, "slice-1", (x) => x)).toEqual(a);
    expect(sampleBySeed(items, 6, "slice-2", (x) => x)).not.toEqual(a);
    expect(sampleBySeed(items, 500, "s", (x) => x)).toHaveLength(200);
    expect(sampleBySeed(items, 0, "s", (x) => x)).toEqual([]);
  });

  it("gives every item about the same chance (a uniform sample)", () => {
    const items = Array.from({ length: 20 }, (_, i) => `p${i}`);
    const seen = new Map<string, number>();
    for (let s = 0; s < 4_000; s += 1) for (const x of sampleBySeed(items, 2, `seed-${s}`, (v) => v)) seen.set(x, (seen.get(x) ?? 0) + 1);
    for (const x of items) expect((seen.get(x) ?? 0) / 4_000).toBeCloseTo(0.1, 1);
  });

  it("picks in proportion to weight, a server never read counting as an average one", () => {
    const items = [
      { item: "big", weight: 300 },
      { item: "small", weight: 100 },
      { item: "unknown", weight: null },
    ];
    // The unknown one counts as 200 of a total 600.
    expect(pickWeighted(items, 0)).toBe("big");
    expect(pickWeighted(items, 0.49)).toBe("big");
    expect(pickWeighted(items, 0.51)).toBe("small");
    expect(pickWeighted(items, 0.7)).toBe("unknown");
    expect(pickWeighted(items, 0.999)).toBe("unknown");
    expect(pickWeighted([], 0.5)).toBeNull();
  });

  it("hashes uniformly into 32 bits", () => {
    const buckets = new Array(16).fill(0);
    for (let i = 0; i < 16_000; i += 1) buckets[hash32(`x${i}`) % 16] += 1;
    for (const b of buckets) expect(b / 1_000).toBeCloseTo(1, 0);
  });
});

/**
 * The design's claim, simulated: two regions of very different sizes, where a champion is picked in
 * 30% of the big region's Master+ games and 10% of the small one's, sampled the same way in each.
 * The unweighted share of the games observed leans to the region sampled more per player; the
 * weighted share (one over each game's probability of being observed) recovers the population's
 * share, (0.3 × 2000 + 0.1 × 200) / 2200 ≈ 28.2%.
 */
describe("the weights remove regional bias", () => {
  it("recovers the population's share where the unweighted share does not", () => {
    const random = rng(42);
    const regions = [
      { players: 2_000, pick: 0.3 },
      { players: 200, pick: 0.1 },
    ];
    const truth = (2_000 * 0.3 + 200 * 0.1) / 2_200;
    let w = 0;
    let wPick = 0;
    let n = 0;
    let nPick = 0;
    for (let slice = 0; slice < 6_000; slice += 1) {
      const region = regions[slice % 2]!;
      const k = 6;
      // Each sampled player plays one game in the window, alone among Master+ players in it (m = 1).
      for (let s = 0; s < k; s += 1) {
        const picked = random() < region.pick;
        const weight = observationWeight({ population: region.players, inGame: 1, sampled: k, found: k, fetched: k, coverage: 1 });
        w += weight;
        n += 1;
        if (picked) {
          wPick += weight;
          nPick += 1;
        }
      }
    }
    expect(nPick / n).toBeCloseTo(0.2, 1);
    expect(Math.abs(wPick / w - truth)).toBeLessThan(0.01);
  });
});

/*
  The global builds' stratified draws (docs/GLOBAL_BUILDS.md, "How games are chosen"): strata
  (platform, tier, division) of different sizes, pages of different sizes (the last one short),
  players who play different numbers of games with different picks by stratum. Each draw picks a
  stratum by its players, a page uniformly and players from it; the fetched games' weights
  (drawWeight) make the weighted share the population's, games and players alike, where the raw
  share leans to the small strata and short pages.
*/
describe("the global builds' stratified draws", () => {
  it("weigh one over the draw's chance: stratum, page, players on it, games fetched of found, coverage, over the draws", () => {
    // A stratum of a tenth of the platform, 4 pages, 2 of the 200 players on the page, 1 of 4 games fetched, the whole window, 10 draws.
    const p = 0.1 * (1 / 4) * (2 / 200) * (1 / 4) * 1 * 10;
    expect(drawWeight({ stratumShare: 0.1, pages: 4, pagePlayers: 200, sampled: 2, draws: 10, found: 4, fetched: 1, coverage: 1 })).toBeCloseTo(1 / p, 6);
    // Half the gap covered: twice the weight.
    expect(drawWeight({ stratumShare: 0.1, pages: 4, pagePlayers: 200, sampled: 2, draws: 10, found: 4, fetched: 1, coverage: 0.5 })).toBeCloseTo(2 / p, 6);
    // Nothing could be reached: no weight, never infinite.
    for (const bad of [{ pages: 0 }, { draws: 0 }, { found: 0 }, { fetched: 0 }, { stratumShare: 0 }, { pagePlayers: 0 }, { coverage: 0 }])
      expect(drawWeight({ stratumShare: 0.1, pages: 4, pagePlayers: 200, sampled: 2, draws: 10, found: 4, fetched: 1, coverage: 1, ...bad })).toBe(0);
  });

  it("recover the population's share of games where the raw share does not", () => {
    const random = rng(7);
    // Two strata of one platform: one whose players play a lot, one whose players play little, with a short last page.
    const PAGE = 200;
    const strata = [
      { players: 2_000, pick: 0.5, games: 8 },
      { players: 2_050, pick: 0.1, games: 1 },
    ];
    const total = strata.reduce((s, x) => s + x.players, 0);
    // The truth: every player's games, the pick's share of them.
    const truth = strata.reduce((s, x) => s + x.players * x.games * x.pick, 0) / strata.reduce((s, x) => s + x.players * x.games, 0);
    const DRAWS = 20_000;
    let w = 0;
    let wPick = 0;
    let n = 0;
    let nPick = 0;
    for (let d = 0; d < DRAWS; d += 1) {
      // A stratum by its players, then a page uniformly, then one player of that page.
      const u = random() * total;
      const s = u < strata[0]!.players ? strata[0]! : strata[1]!;
      const pages = Math.ceil(s.players / PAGE);
      const page = 1 + Math.floor(random() * pages);
      const onPage = page < pages ? PAGE : s.players - (pages - 1) * PAGE;
      // Two games of the player's found ones fetched (or all, when fewer).
      const fetched = Math.min(2, s.games);
      const weight = drawWeight({ stratumShare: s.players / total, pages, pagePlayers: onPage, sampled: 1, draws: DRAWS, found: s.games, fetched, coverage: 1 });
      for (let g = 0; g < fetched; g += 1) {
        const picked = random() < s.pick;
        w += weight;
        n += 1;
        if (picked) {
          wPick += weight;
          nPick += 1;
        }
      }
    }
    // The weights estimate the window's every game: about the strata's players times their games.
    expect(w / (2_000 * 8 + 2_050 * 1)).toBeGreaterThan(0.95);
    expect(w / (2_000 * 8 + 2_050 * 1)).toBeLessThan(1.05);
    // The raw share leans to the stratum whose players play less (only two of a player's games are fetched) and to the short last page's players.
    expect(Math.abs(nPick / n - truth)).toBeGreaterThan(0.02);
    expect(Math.abs(wPick / w - truth)).toBeLessThan(0.01);
  });

  // Added 30 Nov 2026 (review statistics-1): the collector counts every seat of a reached game, and a game can be reached through each of its ladder players, so its expected weight is m, its number of ladder players, not 1. This holds the estimand the code has (games weighted by their ranked players) until the owner chooses another (docs/GLOBAL_BUILDS.md, "Weights").
  it("weigh a game by its players on the ladder when every seat is counted: each draw is one over its own player's chance, and m players can reach it", () => {
    const random = rng(11);
    const PLAYERS = 2_000;
    const PAGE = 200;
    // 1,000 Ranked Solo/Duo games with ten ladder players each (8 of their 10 seats play A), and 1,000 normal games with two ladder players each (4 of 10 play A).
    const games = [
      ...Array.from({ length: 1_000 }, (_, g) => ({ ladder: Array.from({ length: 10 }, (_, k) => (g * 10 + k) % PLAYERS), a: 8 })),
      ...Array.from({ length: 1_000 }, (_, g) => ({ ladder: Array.from({ length: 2 }, (_, k) => (g * 2 + k) % PLAYERS), a: 4 })),
    ];
    const listOf = Array.from({ length: PLAYERS }, () => [] as number[]);
    games.forEach((game, i) => game.ladder.forEach((p) => listOf[p]!.push(i)));
    const DRAWS = 40_000;
    const reached = new Map<number, number>();
    for (let d = 0; d < DRAWS; d += 1) {
      const pages = PLAYERS / PAGE;
      const page = 1 + Math.floor(random() * pages);
      const player = (page - 1) * PAGE + Math.floor(random() * PAGE);
      const list = listOf[player]!;
      const chosen = sampleBySeed(list, 2, `m|${d}`, String);
      const base = drawWeight({ stratumShare: 1, pages, pagePlayers: PAGE, sampled: 1, draws: 1, found: list.length, fetched: chosen.length, coverage: 1 });
      for (const g of chosen) reached.set(g, (reached.get(g) ?? 0) + base);
    }
    let w = 0;
    let wA = 0;
    let adjusted = 0;
    let adjustedA = 0;
    for (const [g, base] of reached) {
      const weight = base / DRAWS;
      w += weight * 10;
      wA += weight * games[g]!.a;
      // The multiplicity-adjusted estimator (each game's weight over its ladder players) for comparison.
      adjusted += (weight / games[g]!.ladder.length) * 10;
      adjustedA += (weight / games[g]!.ladder.length) * games[g]!.a;
    }
    const ladderSeats = games.reduce((s, g) => s + g.ladder.length, 0);
    // The weights sum to the games' ladder players (12,000), not the games (2,000): ten seats each.
    expect(w / 10 / ladderSeats).toBeGreaterThan(0.97);
    expect(w / 10 / ladderSeats).toBeLessThan(1.03);
    // So A's share is the share weighted by ladder players (88/120 ≈ 73%), not every seat's (60%).
    const truth = games.reduce((s, g) => s + g.a, 0) / (games.length * 10);
    const byLadderPlayers = games.reduce((s, g) => s + g.ladder.length * g.a, 0) / (ladderSeats * 10);
    expect(truth).toBeCloseTo(0.6, 10);
    expect(byLadderPlayers).toBeCloseTo(88 / 120, 10);
    expect(Math.abs(wA / w - byLadderPlayers)).toBeLessThan(0.01);
    expect(wA / w - truth).toBeGreaterThan(0.1);
    // Dividing each game's weight by its ladder players would give every game once (the owner's choice: docs/GLOBAL_BUILDS.md).
    expect(Math.abs(adjusted / 10 / games.length - 1)).toBeLessThan(0.03);
    expect(Math.abs(adjustedA / adjusted - truth)).toBeLessThan(0.01);
  });

  // Added 1 Dec 2026 (rank groups): Master and above are drawn four times as often as their ladder share, so the top group has games enough; the weights take the true draw chance (stratumShares), so they stay unbiased.
  it("stay unbiased when Master and above are drawn four times as often: the weights take each stratum's true chance", () => {
    const random = rng(1201);
    const PAGE = 200;
    const strata = [
      { tier: "GOLD" as const, players: 4_000, pick: 0.3, games: 4 },
      { tier: "DIAMOND" as const, players: 1_000, pick: 0.5, games: 2 },
      { tier: "MASTER" as const, players: 100, pick: 0.9, games: 6 },
    ];
    const shares = stratumShares(strata);
    const plain = strata.map((x) => x.players / 5_100);
    // Master's chance of a draw: 4 × 100 over 4,000 + 1,000 + 400.
    expect(MASTER_PLUS_BOOST).toBe(4);
    expect(shares[2]).toBeCloseTo(400 / 5_400, 12);
    const truthGames = strata.reduce((s, x) => s + x.players * x.games, 0);
    const truth = strata.reduce((s, x) => s + x.players * x.games * x.pick, 0) / truthGames;
    const DRAWS = 40_000;
    const sums = { w: 0, wPick: 0, master: 0, masterDraws: 0, wrong: 0, wrongPick: 0 };
    for (let d = 0; d < DRAWS; d += 1) {
      let u = random();
      const i = Math.max(0, shares.findIndex((x) => (u -= x) < 0));
      const s = strata[i]!;
      const pages = Math.ceil(s.players / PAGE);
      const page = 1 + Math.floor(random() * pages);
      const onPage = page < pages ? PAGE : s.players - (pages - 1) * PAGE;
      const fetched = Math.min(2, s.games);
      const weight = drawWeight({ stratumShare: shares[i]!, pages, pagePlayers: onPage, sampled: 1, draws: DRAWS, found: s.games, fetched, coverage: 1 });
      // The share without the boost, as if the draws were not boosted: what the weights must not take.
      const wrong = drawWeight({ stratumShare: plain[i]!, pages, pagePlayers: onPage, sampled: 1, draws: DRAWS, found: s.games, fetched, coverage: 1 });
      if (s.tier === "MASTER") sums.masterDraws += 1;
      for (let g = 0; g < fetched; g += 1) {
        const picked = random() < s.pick;
        sums.w += weight;
        sums.wrong += wrong;
        if (picked) {
          sums.wPick += weight;
          sums.wrongPick += wrong;
        }
        if (s.tier === "MASTER") sums.master += weight;
      }
    }
    // Master's players are drawn about four times their ladder share (100 of 5,100).
    expect(sums.masterDraws / DRAWS / (100 / 5_100)).toBeGreaterThan(3.5);
    expect(sums.masterDraws / DRAWS / (100 / 5_100)).toBeLessThan(4.3);
    // The weights still estimate every game, and the top group's own (100 players × 6 games), and the pick's share.
    expect(Math.abs(sums.w / truthGames - 1)).toBeLessThan(0.03);
    expect(Math.abs(sums.master / 600 - 1)).toBeLessThan(0.05);
    expect(Math.abs(sums.wPick / sums.w - truth)).toBeLessThan(0.01);
    // With the unboosted share in the weights, Master's games would count about four times over.
    expect(Math.abs(sums.wrongPick / sums.wrong - truth)).toBeGreaterThan(0.015);
  });

  it("start a platform's first window a whole day before its end, 25 hours ago", () => {
    const now = Date.UTC(2026, 11, 1, 12);
    expect(windowFor(null, now, GLOBAL_WINDOW_FIRST_MS)).toEqual({ start: now - 25 * 3_600_000, end: now - 3_600_000, coverage: 1 });
    // The Master+ design's three hours stay the default.
    expect(windowFor(null, now)?.start).toBe(now - WINDOW_LAG_MS - WINDOW_FIRST_MS);
  });
});
