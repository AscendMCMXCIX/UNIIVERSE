import type { GameRole } from "./season-stats";
import { RATE_ROLES, ROLE_RATE, roleOfPosition, type CountingRule, type RateKey } from "./multikill-score";
import { memberMultikills, rankMultikills, type Baseline, type PerformanceGame } from "./multikill-performance";
export { subtractTotals } from "./multikill-champion-rates";
import { spearman } from "./multikill-rates";

/*
  The multikill Performance method's audit (the owner's request of 10 Dec 2026: "verify the method
  against production season data before finalising it … do not assume the existing comparison
  averages are accurate"; Data jobs `multikill-method`, by hand). Pure computations over anonymous
  counts the server reads (server/leaderboards/multikill-method-audit):

    pool cells      the comparison pool (the other players in the members' season games, never a
                    member) grouped by stored position, champion and half (a stable hash of the
                    match), with games, multikills (each once at its largest under the board's
                    rule), the sum of their squares and the sum of y·ln y (Poisson deviance);
    held out        champion-position rates fitted on one half with K in AUDIT_PULLS, in the same
                    shrinkage form as pulledRate ((M + K × role rate) ÷ (G + K), the role rate
                    measured on the fitting half), predicting the other half, both ways: the mean
                    Poisson deviance per game and observed ÷ expected, and for K 25 by role,
                    predicted-rate quintile (champion bias) and cell size;
    factor groups   the same pool by queue, game-length band and half with the predictions summed
                    (expected): whether a per-queue and/or per-length factor (measured on the
                    fitting half as O ÷ E) lowers the held-out deviance;
    members         figures, standard errors, the comparison with factors and leave-one-out, bias
                    correlations and split-half reliability, under labels only.

  Nothing here holds a name, player id, PUUID, match id or champion id in what it returns for the
  summary: champions appear only inside aggregate buckets.
*/

/** The pulls (K, in pool games) the held-out check fits. */
export const AUDIT_PULLS = [0, 10, 25, 50, 100] as const;
/** The board's pull, for which the held-out check breaks the accuracy down. */
export const AUDIT_PULL = 25;
/** Pool-game thresholds for a champion in a position (coverage and cell sizes). */
export const POOL_THRESHOLDS = [10, 25, 50, 100] as const;
/** A predicted rate is floored here before its logarithm (a K 0 fit can predict zero). */
export const RATE_FLOOR = 0.001;
/** Game-length bands, in minutes. */
export const DURATION_BANDS = ["<20", "20-25", "25-30", "30-35", ">=35"] as const;
/** Fitting-cell size bands, in pool games. */
export const CELL_BANDS = ["<10", "10-24", "25-49", "50-99", ">=100"] as const;
/** Members need this many counted games for the reliability and bias correlations. */
export const RELIABILITY_MIN_GAMES = 20;

/** A game's length band (DURATION_BANDS' index); null without a length. The statement uses the same bounds. */
export const durationBand = (seconds: number | null | undefined): number | null =>
  seconds === null || seconds === undefined ? null : seconds < 1200 ? 0 : seconds < 1500 ? 1 : seconds < 1800 ? 2 : seconds < 2100 ? 3 : 4;
/** A fitting cell's size band (CELL_BANDS' index). */
export const cellBand = (games: number): number => (games < 10 ? 0 : games < 25 ? 1 : games < 50 ? 2 : games < 100 ? 3 : 4);

/** A stable half (0 or 1) of a match id (FNV-1a): the members' split-half reliability. */
export function stableHalf(key: string): 0 | 1 {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return ((h >>> 0) & 1) as 0 | 1;
}

/** One group of the pool as the statement answers it, under the board's counting rule. */
export interface PoolCell {
  position: string | null;
  championId: string | null;
  half: 0 | 1;
  games: number;
  /** Multikills, each once at its largest. */
  made: number;
  /** Sum over games of (a game's multikills)². */
  squares: number;
  /** Sum over games of y·ln y (0 for y = 0). */
  ylny: number;
}

/** Code-unit order with null first: the same in every run and on every machine (no locale). */
const byKey = (a: string | number | null, b: string | number | null): number => (a === b ? 0 : a === null ? -1 : b === null ? 1 : a < b ? -1 : 1);
/**
 * The statement's cells in one fixed order (position, champion, half). The database gives its
 * groups in any order (the Database tests at defdaf7 saw the pool's roles come back in another),
 * and every sum, record and tie built from them follows the order they come in.
 */
export const sortedCells = (cells: readonly PoolCell[]): PoolCell[] => [...cells].sort((a, b) => byKey(a.position, b.position) || byKey(a.championId, b.championId) || a.half - b.half);

/** Rates fitted on a set of cells: each champion in each role (ALL: every position), pulled towards the measured role rate. */
export interface FittedRates {
  rate(role: GameRole | null, championId: string | null | undefined): number;
  games(role: GameRole | null, championId: string | null | undefined): number;
  /** The pool's variance of a game's multikills for this champion in this role (the role's when the cell has under two games). */
  variance(role: GameRole | null, championId: string | null | undefined): number;
  roleRate: Record<RateKey, number>;
}

interface Sums {
  games: number;
  made: number;
  squares: number;
}
const add = (m: Map<string, Sums>, key: string, c: Sums) => {
  const s = m.get(key) ?? { games: 0, made: 0, squares: 0 };
  s.games += c.games;
  s.made += c.made;
  s.squares += c.squares;
  m.set(key, s);
};
const varianceOf = (s: Sums | undefined) => (s && s.games >= 2 ? Math.max(0, s.squares / s.games - (s.made / s.games) ** 2) : null);

/**
 * Champion-position rates from these cells (one half, or all of them), in pulledRate's form: a
 * champion in a role (M + K × role rate) ÷ (G + K), the role rate measured on the same cells; a game
 * with no position held to the champion over every position, pulled towards the role rates of the
 * positions it was played in by their games (as the board's allTarget); a champion-position with no
 * games held to the role rate. K 0 is the raw rate.
 */
export function fitRates(cells: readonly PoolCell[], pull: number, half?: 0 | 1): FittedRates {
  const byCell = new Map<string, Sums>();
  const byRole = new Map<string, Sums>();
  for (const c of cells) {
    if (!c.championId || c.games <= 0 || (half !== undefined && c.half !== half)) continue;
    const role = roleOfPosition(c.position);
    if (role) {
      add(byCell, `${role}|${c.championId}`, c);
      add(byRole, role, c);
    }
    add(byCell, `ALL|${c.championId}`, c);
    add(byRole, "ALL", c);
  }
  const all = byRole.get("ALL");
  const overall = all && all.games ? all.made / all.games : ROLE_RATE.ALL;
  const roleRate = Object.fromEntries([...RATE_ROLES, "ALL" as const].map((r) => {
    const s = byRole.get(r);
    return [r, s && s.games ? s.made / s.games : r === "ALL" ? overall : ROLE_RATE[r]];
  })) as Record<RateKey, number>;
  const allTarget = (championId: string) => {
    let games = 0;
    let sum = 0;
    for (const r of RATE_ROLES) {
      const g = byCell.get(`${r}|${championId}`)?.games ?? 0;
      games += g;
      sum += g * roleRate[r];
    }
    return games ? sum / games : roleRate.ALL;
  };
  const key = (role: GameRole | null, championId: string | null | undefined) => (championId ? `${role ?? "ALL"}|${championId}` : null);
  return {
    roleRate,
    rate(role, championId) {
      const target = role ? roleRate[role] : championId ? allTarget(championId) : roleRate.ALL;
      const k = key(role, championId);
      const s = k ? byCell.get(k) : undefined;
      if (!s || s.games === 0) return target;
      return pull === 0 ? s.made / s.games : (s.made + pull * target) / (s.games + pull);
    },
    games(role, championId) {
      const k = key(role, championId);
      return (k && byCell.get(k)?.games) || 0;
    },
    variance(role, championId) {
      const k = key(role, championId);
      return varianceOf(k ? byCell.get(k) : undefined) ?? varianceOf(byRole.get(role ?? "ALL")) ?? 0;
    },
  };
}

/** One game's Poisson deviance summed over a group sharing one prediction: 2 × (Σ y ln y − O ln μ − O + G μ). */
export const deviance = (games: number, made: number, ylny: number, mu: number) => {
  const m = Math.max(mu, RATE_FLOOR);
  return 2 * (ylny - made * Math.log(m) - made + games * m);
};

/** Observed ÷ expected, with the games behind it. */
export interface Ratio {
  games: number;
  observed: number;
  expected: number;
  /** null without an expected multikill. */
  ratio: number | null;
}
const ratio = (games: number, observed: number, expected: number): Ratio => ({ games, observed, expected, ratio: expected > 0 ? observed / expected : null });

/** The pool's cells merged by what predicts them: role (or none) and champion, per half. */
interface HeldGroup {
  role: GameRole | null;
  championId: string;
  half: 0 | 1;
  games: number;
  made: number;
  ylny: number;
}
function heldGroups(cells: readonly PoolCell[]): HeldGroup[] {
  const m = new Map<string, HeldGroup>();
  for (const c of cells) {
    if (!c.championId || c.games <= 0) continue;
    const role = roleOfPosition(c.position);
    const k = `${role ?? ""}|${c.championId}|${c.half}`;
    const g = m.get(k) ?? { role, championId: c.championId, half: c.half, games: 0, made: 0, ylny: 0 };
    g.games += c.games;
    g.made += c.made;
    g.ylny += c.ylny;
    m.set(k, g);
  }
  return [...m.values()].sort((a, b) => a.half - b.half || (a.role ?? "").localeCompare(b.role ?? "") || a.championId.localeCompare(b.championId));
}

export interface HeldOutAccuracy {
  /** Pool games predicted (each half by the other). */
  games: number;
  perPull: Array<{ pull: number; deviancePerGame: number; observed: number; expected: number; ratio: number | null }>;
  /** K 25 broken down. */
  byRole: Record<string, Ratio>;
  byQuintile: Array<Ratio & { meanPredicted: number }>;
  byCellBand: Record<string, Ratio>;
  /** The K 25 held-out deviance summed (the factor models' base). */
  baseDeviance: number;
}

/** The baseline's accuracy out of sample: fitted on one half (by match), predicting the other, both ways. */
export function heldOutAccuracy(cells: readonly PoolCell[]): HeldOutAccuracy {
  const groups = heldGroups(cells);
  const games = groups.reduce((n, g) => n + g.games, 0);
  const perPull: HeldOutAccuracy["perPull"] = [];
  let baseDeviance = 0;
  const byRole: Record<string, Ratio> = {};
  const byCellBand: Record<string, Ratio> = {};
  let byQuintile: HeldOutAccuracy["byQuintile"] = [];
  for (const pull of AUDIT_PULLS) {
    const fits = [fitRates(cells, pull, 0), fitRates(cells, pull, 1)] as const;
    let dev = 0;
    let observed = 0;
    let expected = 0;
    const predicted = groups.map((g) => {
      const fit = fits[1 - g.half]!;
      const mu = fit.rate(g.role, g.championId);
      dev += deviance(g.games, g.made, g.ylny, mu);
      observed += g.made;
      expected += g.games * mu;
      return { g, mu, fitGames: fit.games(g.role, g.championId) };
    });
    perPull.push({ pull, deviancePerGame: games ? dev / games : 0, observed, expected, ratio: expected > 0 ? observed / expected : null });
    if (pull !== AUDIT_PULL) continue;
    baseDeviance = dev;
    const bump = (rec: Record<string, Ratio>, k: string, g: HeldGroup, mu: number) => {
      const r = rec[k] ?? ratio(0, 0, 0);
      rec[k] = ratio(r.games + g.games, r.observed + g.made, r.expected + g.games * mu);
    };
    for (const { g, mu, fitGames } of predicted) {
      bump(byRole, g.role ?? "none", g, mu);
      bump(byCellBand, CELL_BANDS[cellBand(fitGames)]!, g, mu);
    }
    // Quintiles of games by their predicted rate (each group in the fifth its middle game falls in).
    const sorted = [...predicted].sort((a, b) => a.mu - b.mu);
    const q = Array.from({ length: 5 }, () => ({ games: 0, observed: 0, expected: 0 }));
    let before = 0;
    for (const p of sorted) {
      const i = games ? Math.min(4, Math.floor((5 * (before + p.g.games / 2)) / games)) : 0;
      before += p.g.games;
      q[i]!.games += p.g.games;
      q[i]!.observed += p.g.made;
      q[i]!.expected += p.g.games * p.mu;
    }
    byQuintile = q.map((x) => ({ ...ratio(x.games, x.observed, x.expected), meanPredicted: x.games ? x.expected / x.games : 0 }));
  }
  return { games, perPull, byRole, byQuintile, byCellBand, baseDeviance };
}

/** The K 25 predictions for each of the statement's cells: on its own half (in), from the other half (out), and from the whole pool (full). */
export interface CellPrediction {
  position: string | null;
  championId: string;
  half: 0 | 1;
  muIn: number;
  muOut: number;
  muFull: number;
}
export function cellPredictions(cells: readonly PoolCell[]): CellPrediction[] {
  const fits = [fitRates(cells, AUDIT_PULL, 0), fitRates(cells, AUDIT_PULL, 1)] as const;
  const full = fitRates(cells, AUDIT_PULL);
  const seen = new Set<string>();
  const out: CellPrediction[] = [];
  for (const c of cells) {
    if (!c.championId) continue;
    const position = c.position || null;
    const k = `${position ?? ""}|${c.championId}|${c.half}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const role = roleOfPosition(position);
    out.push({ position, championId: c.championId, half: c.half, muIn: fits[c.half]!.rate(role, c.championId), muOut: fits[1 - c.half]!.rate(role, c.championId), muFull: full.rate(role, c.championId) });
  }
  return out;
}

/** One group of the second statement: the pool by queue, length band and half, with the K 25 predictions summed. */
export interface FactorGroup {
  queueId: number | null;
  band: number | null;
  half: 0 | 1;
  games: number;
  made: number;
  /** Σ of each game's prediction fitted on its own half. */
  expectedIn: number;
  /** … from the other half (held out). */
  expectedOut: number;
  /** … from the whole pool. */
  expectedFull: number;
}

/** The statement's factor groups in one fixed order (queue, length band, half), for the same reason as sortedCells. */
export const sortedFactorGroups = (groups: readonly FactorGroup[]): FactorGroup[] => [...groups].sort((a, b) => byKey(a.queueId, b.queueId) || byKey(a.band, b.band) || a.half - b.half);

export interface FactorCheck {
  /** Held-out O ÷ E at K 25 by queue and by length band. */
  byQueue: Record<string, Ratio>;
  byBand: Record<string, Ratio>;
  /** The held-out deviance per game: the baseline, × a queue factor, × a length factor, × both. */
  deviancePerGame: { base: number; queue: number; band: number; both: number };
  /** How much lower each is than the base, per game and as a share of it. */
  gain: { queue: number; band: number; both: number; queueShare: number; bandShare: number; bothShare: number };
  /** The factors over the whole pool (O ÷ E with whole-pool rates): what the members' recomputation multiplies by. */
  queueFactors: Record<string, number>;
  bandFactors: Record<string, number>;
}

const qKey = (q: number | null) => (q === null ? "none" : String(q));
const bKey = (b: number | null) => (b === null ? "none" : (DURATION_BANDS[b] ?? "none"));

/**
 * Whether multiplying the baseline by a per-queue and/or per-length factor (each O ÷ E measured on the
 * fitting half, against that half's own rates) lowers the held-out deviance. With μ' = μ·f the change
 * over a group sharing f is 2 × (−O ln f + E (f − 1)), E the held-out expectation, so the groups by
 * queue, band and half are enough.
 */
export function factorCheck(groups: readonly FactorGroup[], base: { deviance: number; games: number }): FactorCheck {
  const factorsOn = (half: 0 | 1, keyOf: (g: FactorGroup) => string) => {
    const s = new Map<string, { o: number; e: number }>();
    for (const g of groups) {
      if (g.half !== half) continue;
      const x = s.get(keyOf(g)) ?? { o: 0, e: 0 };
      x.o += g.made;
      x.e += g.expectedIn;
      s.set(keyOf(g), x);
    }
    return (k: string) => {
      const x = s.get(k);
      return x && x.e > 0 && x.o > 0 ? x.o / x.e : 1;
    };
  };
  const byQ = (g: FactorGroup) => qKey(g.queueId);
  const byB = (g: FactorGroup) => bKey(g.band);
  const fq = [factorsOn(0, byQ), factorsOn(1, byQ)] as const;
  const fb = [factorsOn(0, byB), factorsOn(1, byB)] as const;
  let dq = 0;
  let db = 0;
  let dboth = 0;
  for (const g of groups) {
    const fit = (1 - g.half) as 0 | 1;
    const change = (f: number) => 2 * (-g.made * Math.log(f) + g.expectedOut * (f - 1));
    const q = fq[fit](byQ(g));
    const b = fb[fit](byB(g));
    dq += change(q);
    db += change(b);
    dboth += change(q * b);
  }
  const per = (d: number) => (base.games ? d / base.games : 0);
  const baseP = per(base.deviance);
  const out = { base: baseP, queue: per(base.deviance + dq), band: per(base.deviance + db), both: per(base.deviance + dboth) };
  const share = (x: number) => (baseP > 0 ? (baseP - x) / baseP : 0);
  const tally = (keyOf: (g: FactorGroup) => string, pick: (g: FactorGroup) => number) => {
    const m: Record<string, { games: number; o: number; e: number }> = {};
    for (const g of groups) {
      const x = (m[keyOf(g)] ??= { games: 0, o: 0, e: 0 });
      x.games += g.games;
      x.o += g.made;
      x.e += pick(g);
    }
    return m;
  };
  // Queues by number, lengths shortest first, "none" last.
  const rank = (k: string) => (k === "none" ? Infinity : DURATION_BANDS.includes(k as never) ? DURATION_BANDS.indexOf(k as never) : Number(k));
  const ordered = <T,>(rec: Record<string, T>) => Object.entries(rec).sort((a, b) => rank(a[0]) - rank(b[0]));
  const ratios = (keyOf: (g: FactorGroup) => string) => Object.fromEntries(ordered(tally(keyOf, (g) => g.expectedOut)).map(([k, x]) => [k, ratio(x.games, x.o, x.e)]));
  const factors = (keyOf: (g: FactorGroup) => string) => Object.fromEntries(ordered(tally(keyOf, (g) => g.expectedFull)).map(([k, x]) => [k, x.e > 0 && x.o > 0 ? x.o / x.e : 1]));
  return {
    byQueue: ratios(byQ),
    byBand: ratios(byB),
    deviancePerGame: out,
    gain: { queue: baseP - out.queue, band: baseP - out.band, both: baseP - out.both, queueShare: share(out.queue), bandShare: share(out.band), bothShare: share(out.both) },
    queueFactors: factors(byQ),
    bandFactors: factors(byB),
  };
}

/** The factor-group key of a member's game (queue, length band), as factorCheck's factors are keyed. */
export const queueFactorKey = qKey;
export const bandFactorKey = (seconds: number | null | undefined) => bKey(durationBand(seconds));

export interface PoolSize {
  games: number;
  /** Rows with no champion (left out of every rate). */
  noChampion: number;
  byRole: Record<string, number>;
  /** Champion-position cells (a role and a champion with pool games). */
  cells: number;
  cellsAtLeast: Record<string, number>;
  /** Share of positioned pool games in a cell of 25 games or more. */
  shareInCells25: number | null;
}

/** The pool's size from the statement's cells (both halves). */
export function poolSize(cells: readonly PoolCell[]): PoolSize {
  let games = 0;
  let noChampion = 0;
  const byRole: Record<string, number> = {};
  const cellGames = new Map<string, number>();
  for (const c of cells) {
    games += c.games;
    if (!c.championId) {
      noChampion += c.games;
      continue;
    }
    const role = roleOfPosition(c.position);
    byRole[role ?? "none"] = (byRole[role ?? "none"] ?? 0) + c.games;
    if (role) cellGames.set(`${role}|${c.championId}`, (cellGames.get(`${role}|${c.championId}`) ?? 0) + c.games);
  }
  const sizes = [...cellGames.values()];
  const positioned = sizes.reduce((n, g) => n + g, 0);
  // The board's order of the roles, then none: never the order the rows came in.
  const roleRank = (k: string) => (RATE_ROLES.includes(k as GameRole) ? RATE_ROLES.indexOf(k as GameRole) : RATE_ROLES.length);
  return {
    games,
    noChampion,
    byRole: Object.fromEntries(Object.entries(byRole).sort(([a], [b]) => roleRank(a) - roleRank(b) || byKey(a, b))),
    cells: sizes.length,
    cellsAtLeast: Object.fromEntries(POOL_THRESHOLDS.map((t) => [String(t), sizes.filter((g) => g >= t).length])),
    shareInCells25: positioned ? sizes.filter((g) => g >= 25).reduce((n, g) => n + g, 0) / positioned : null,
  };
}

/** Pearson's correlation; null under three values or with no spread. */
export function pearson(a: readonly number[], b: readonly number[]): number | null {
  if (a.length !== b.length || a.length < 3) return null;
  const n = a.length;
  const ma = a.reduce((s, x) => s + x, 0) / n;
  const mb = b.reduce((s, x) => s + x, 0) / n;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < n; i++) {
    sab += (a[i]! - ma) * (b[i]! - mb);
    saa += (a[i]! - ma) ** 2;
    sbb += (b[i]! - mb) ** 2;
  }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null;
}

/** The reliability of the whole from the correlation of two halves (Spearman-Brown). */
export const spearmanBrown = (r: number | null) => (r === null || r <= -1 ? null : (2 * r) / (1 + r));

/** Spearman's ρ with the number of pairs it rests on. */
export function rankCorrelation(pairs: ReadonlyArray<readonly [number | null, number | null]>): { rho: number | null; n: number } {
  const ok = pairs.filter((p): p is readonly [number, number] => p[0] !== null && p[1] !== null && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  const rho = spearman(ok.map((p) => p[0]), ok.map((p) => p[1]));
  return { rho: rho === null ? null : round(rho, 3), n: ok.length };
}

/** Rounded to `digits` decimals; null stays null (and a non-finite number becomes null). */
export const round = (x: number | null | undefined, digits = 3): number | null => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 10 ** digits) / 10 ** digits);

/** A ratio rounded for printing. */
export const shownRatio = (r: Ratio) => ({ games: r.games, oe: round(r.ratio, 3) });

/** "P1", "P2" …: the members' labels in Performance order. */
export const memberLabel = (i: number) => `P${i + 1}`;

/** How many of the adjacent placed members' gaps are smaller than their combined standard error (√(se₁² + se₂²)). */
export function gapsWithinError(placed: ReadonlyArray<{ performance: number; se: number }>): { pairs: number; withinError: number } {
  let within = 0;
  for (let i = 0; i + 1 < placed.length; i++) {
    const a = placed[i]!;
    const b = placed[i + 1]!;
    if (Math.abs(a.performance - b.performance) < Math.sqrt(a.se ** 2 + b.se ** 2)) within += 1;
  }
  return { pairs: Math.max(0, placed.length - 1), withinError: within };
}

/** How many members sit at a different place in two orders of the same members (both lists of the same ids). */
export function placesChanged(a: readonly string[], b: readonly string[]): number {
  const at = new Map(b.map((id, i) => [id, i]));
  return a.filter((id, i) => at.get(id) !== i).length;
}

/** One of the board's members as the audit reads them (internal: the id and match ids never reach the summary). */
export interface MethodAuditMember {
  id: string;
  games: Array<PerformanceGame & { matchId: string; queueId: number | null; durationS: number | null }>;
  /** The retired 100-based score as the board shows it (shownScore), null without counted games. */
  oldScore: number | null;
  /** Placed under the retired score (20 counted games or more). */
  oldRanked: boolean;
  /** The board's own baseline for this member: the stored rates less the member's stored own rows (ChampionRateTable.forMember); null when none. */
  baseline: Baseline | null;
  /** The same leave-one-out rebuilt here from the pool as read now, without any match this member played; null when it could not be read. */
  leaveOneOut: Baseline | null;
}

export interface MethodAuditInput {
  season: number;
  counting: string;
  rule: CountingRule;
  members: readonly MethodAuditMember[];
  /** Internal, for the board's tie-breaks only. */
  nameOf: (id: string) => string;
  /** The shared baseline (the stored champion rates with nobody's own matches left out), null when none could be read: reported beside the board's figure (sharedBaseline). */
  board: Baseline | null;
  /** The shared method on the pool as read now (the statement's cells): how far the stored rates are from it. */
  fresh: Baseline | null;
  /** A game's pool variance (its champion in its position; the role's when thin). */
  variance: (g: { role: GameRole | null; championId?: string | null }) => number;
  cells: readonly PoolCell[];
  factorGroups: readonly FactorGroup[];
  availability: MethodAvailability;
  cost: Record<string, number>;
}

/** A. What the board reads and what is missing or doubled (counts only). */
export interface MethodAvailability {
  /** The board's members' season games, one per match per player. */
  seasonGames: number;
  /** Every member's (the pool's matches). */
  allMembersSeasonGames: number;
  withCounters: number;
  withoutCounters: number;
  noPosition: number;
  matchesWithTwoOrMoreMembers: number;
  /** A (player, match) the board reads twice (should be 0). */
  duplicatePlayerMatchOnBoard: number;
  /** Member account rows for the season's matches, and the distinct (player, match) pairs among them. */
  rawAccountRows: number;
  playerMatchPairs: number;
  /** The rows two linked accounts of one member hold for the same match (counted once). */
  linkedAccountDuplicates: number;
  /** Pool rows with no PUUID (an unknown player: counted in the pool). */
  emptyPuuidRows: number;
  poolRowsWithoutMemberRow: number;
  poolRowsWhereRecordHasNoMember: number;
  matchesWithoutCounters: number;
}

const perf = (games: MethodAuditMember["games"], rule: CountingRule, baseline: Baseline | null) => memberMultikills("x", games, rule, baseline).performance;

/** A baseline multiplied per game by a factor (queue or length band). */
const scaled = (b: Baseline, factor: (g: MethodAuditMember["games"][number]) => number): Baseline => ({
  perGame: (g) => b.perGame(g) * factor(g as MethodAuditMember["games"][number]),
  poolGames: (g) => b.poolGames(g),
});

/** The members' ids in Performance order (the board's: rankMultikills, each against their own baseline), which the labels P1… follow. Internal only. */
export function performanceOrder(members: readonly MethodAuditMember[], rule: CountingRule, nameOf: (id: string) => string): string[] {
  return rankMultikills(members.map((m) => memberMultikills(m.id, m.games, rule, m.baseline)), "performance", nameOf).map((p) => p.playerId);
}

/** Everything the job prints: counts, rates and labels (P1… in Performance order); no name, id, PUUID, match id or champion. */
export function methodAuditSummary(input: MethodAuditInput) {
  const { rule, board } = input;
  // The board's figures: each member against the stored rates less their own matches (leave-one-out).
  const rows = input.members.map((m) => ({ m, fig: memberMultikills(m.id, m.games, rule, m.baseline) }));
  const ranked = rankMultikills(rows.map((r) => r.fig), "performance", input.nameOf);
  const byId = new Map(rows.map((r) => [r.m.id, r]));
  const ordered = ranked.map((p, i) => ({ ...byId.get(p.playerId)!, placed: p, label: memberLabel(i) }));

  // C. Coverage: the share of counted games whose champion in its position has this many pool games.
  const counted = (m: MethodAuditMember) => m.games.filter((g) => g.counts);
  const coverageOf = (games: ReadonlyArray<{ g: MethodAuditMember["games"][number]; b: Baseline | null }>) =>
    Object.fromEntries(POOL_THRESHOLDS.map((t) => [String(t), games.length && games.every((x) => x.b) ? round(games.filter((x) => x.b!.poolGames(x.g) >= t).length / games.length, 3) : null]));
  const withBaseline = (m: MethodAuditMember) => counted(m).map((g) => ({ g, b: m.baseline }));
  const allCounted = input.members.flatMap(withBaseline);

  const cells = sortedCells(input.cells);
  const pool = poolSize(cells);
  const held = heldOutAccuracy(cells);
  const factors = factorCheck(sortedFactorGroups(input.factorGroups), { deviance: held.baseDeviance, games: held.games });
  const qf = (g: { queueId: number | null }) => factors.queueFactors[queueFactorKey(g.queueId)] ?? 1;
  const bf = (g: { durationS: number | null }) => factors.bandFactors[bandFactorKey(g.durationS)] ?? 1;

  // E. Member figures under labels.
  const members = ordered.map(({ m, fig, placed, label }) => {
    const games = counted(m);
    const varSum = games.reduce((s, g) => s + input.variance(g), 0);
    const se = fig.counted ? (100 * Math.sqrt(varSum)) / fig.counted : null;
    const sePoisson = fig.counted && fig.expected !== null ? (100 * Math.sqrt(fig.expected)) / fig.counted : null;
    const fresh = input.fresh ? perf(m.games, rule, input.fresh) : null;
    const loo = m.leaveOneOut ? perf(m.games, rule, m.leaveOneOut) : null;
    const shared = board ? perf(m.games, rule, board) : null;
    return {
      label,
      place: placed.place,
      unplaced: placed.unplaced,
      counted: fig.counted,
      total: fig.total,
      rate: round(fig.rate, 1),
      expected: round(fig.expected, 2),
      performance: round(fig.performance, 2),
      se: round(se, 2),
      sePoisson: round(sePoisson, 2),
      comparedShare: fig.counted ? round(fig.compared / fig.counted, 3) : null,
      status: fig.status,
      comparison: fig.comparison,
      withQueueFactors: m.baseline ? round(perf(m.games, rule, scaled(m.baseline, qf)), 2) : null,
      withLengthFactors: m.baseline ? round(perf(m.games, rule, scaled(m.baseline, bf)), 2) : null,
      // The shared baseline (nobody's matches left out), stored and as read now: what leave-one-out changed.
      sharedBaseline: round(shared, 2),
      fresh: round(fresh, 2),
      // Leave-one-out rebuilt here from the pool as read now; the delta from the board's figure (0 while nothing changed since the refresh).
      leaveOneOut: round(loo, 2),
      leaveOneOutDelta: loo !== null && fig.performance !== null ? round(loo - fig.performance, 2) : null,
      _: { fig, se, m },
    };
  });

  // F. Bias across members with enough counted games.
  const enough = members.filter((x) => x.counted >= RELIABILITY_MIN_GAMES && x._.fig.performance !== null);
  const share = (x: (typeof members)[number], role: GameRole) => {
    const games = counted(x._.m);
    return games.length ? games.filter((g) => g.role === role).length / games.length : null;
  };
  const pairs = (f: (x: (typeof members)[number]) => number | null) => enough.map((x) => [x._.fig.performance, f(x)] as const);
  const oldRanked = members.filter((x) => x._.m.oldRanked && x._.m.oldScore !== null && x._.fig.performance !== null);
  const oldOrder = [...oldRanked].sort((a, b) => b._.m.oldScore! - a._.m.oldScore! || b.counted - a.counted).map((x) => x.label);
  const newOrder = [...oldRanked].sort((a, b) => b._.fig.performance! - a._.fig.performance! || b.counted - a.counted).map((x) => x.label);

  // G. Small samples: each member's games split by a stable hash of the match.
  const halves = enough.map((x) => {
    const [a, b] = ([0, 1] as const).map((h) => perf(x._.m.games.filter((g) => stableHalf(g.matchId) === h), rule, x._.m.baseline));
    return [a ?? null, b ?? null] as const;
  });
  const okHalves = halves.filter((h): h is readonly [number, number] => h[0] !== null && h[1] !== null);
  const halfPearson = pearson(okHalves.map((h) => h[0]), okHalves.map((h) => h[1]));
  const placed = members.filter((x) => x.place !== null && x._.fig.performance !== null && x._.se !== null).map((x) => ({ performance: x._.fig.performance!, se: x._.se! }));
  const loos = members.map((x) => x.leaveOneOutDelta).filter((d): d is number => d !== null);
  const storedVsFresh = members.flatMap((x) => (x.fresh !== null && x.sharedBaseline !== null ? [Math.abs(x.fresh - x.sharedBaseline)] : []));
  const sharedShifts = members.flatMap((x) => (x.sharedBaseline !== null && x.performance !== null ? [Math.abs(x.performance - x.sharedBaseline)] : []));

  const ratios = (rec: Record<string, Ratio>) => Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, shownRatio(v)]));
  return {
    season: input.season,
    counting: input.counting,
    members: input.members.length,
    availability: input.availability,
    pool: { ...pool, shareInCells25: round(pool.shareInCells25, 3), byQueue: Object.fromEntries(Object.entries(factors.byQueue).map(([k, v]) => [k, v.games])) },
    coverage: {
      overall: { counted: allCounted.length, ...coverageOf(allCounted) },
      members: members.map((x) => ({ label: x.label, counted: x.counted, ...coverageOf(withBaseline(x._.m)) })),
    },
    accuracy: {
      games: held.games,
      split: "pool halves by a hash of the match; each half predicted by rates fitted on the other",
      perPull: held.perPull.map((p) => ({ pull: p.pull, deviancePerGame: round(p.deviancePerGame, 4), oe: round(p.ratio, 3) })),
      atPull: AUDIT_PULL,
      byRole: ratios(held.byRole),
      byQueue: ratios(factors.byQueue),
      byLength: ratios(factors.byBand),
      byPredictedQuintile: held.byQuintile.map((q) => ({ ...shownRatio(q), meanPredicted: round(q.meanPredicted, 3) })),
      byCellSize: ratios(held.byCellBand),
      factors: {
        deviancePerGame: { base: round(factors.deviancePerGame.base, 4), queue: round(factors.deviancePerGame.queue, 4), length: round(factors.deviancePerGame.band, 4), both: round(factors.deviancePerGame.both, 4) },
        lowerBy: { queue: round(factors.gain.queueShare, 4), length: round(factors.gain.bandShare, 4), both: round(factors.gain.bothShare, 4) },
        queue: Object.fromEntries(Object.entries(factors.queueFactors).map(([k, v]) => [k, round(v, 3)])),
        length: Object.fromEntries(Object.entries(factors.bandFactors).map(([k, v]) => [k, round(v, 3)])),
      },
    },
    figures: members.map(({ _, ...x }) => x),
    leaveOneOut: {
      members: loos.length,
      // The board's figure (stored leave-one-out) against leave-one-out rebuilt now: 0 while nothing changed since the refresh.
      maxAbsDelta: loos.length ? round(Math.max(...loos.map(Math.abs)), 2) : null,
      // How far leave-one-out moved each member from the shared baseline.
      sharedShiftMaxAbs: sharedShifts.length ? round(Math.max(...sharedShifts), 2) : null,
      storedVsFreshMaxAbs: storedVsFresh.length ? round(Math.max(...storedVsFresh), 2) : null,
    },
    bias: {
      minGames: RELIABILITY_MIN_GAMES,
      performanceVsGames: rankCorrelation(pairs((x) => x.counted)),
      performanceVsExpectedPerGame: rankCorrelation(pairs((x) => (x._.fig.expected !== null && x.counted ? x._.fig.expected / x.counted : null))),
      performanceVsSupportShare: rankCorrelation(pairs((x) => share(x, "SUPPORT"))),
      performanceVsBottomShare: rankCorrelation(pairs((x) => share(x, "ADC"))),
      rateVsPerformance: rankCorrelation(pairs((x) => x._.fig.rate)),
      totalVsPerformance: rankCorrelation(pairs((x) => x._.fig.total)),
      oldScoreVsPerformance: rankCorrelation(oldRanked.map((x) => [x._.m.oldScore, x._.fig.performance] as const)),
      placesChangedFromOldScore: { members: oldOrder.length, changed: placesChanged(oldOrder, newOrder) },
    },
    reliability: {
      members: okHalves.length,
      spearman: rankCorrelation(okHalves).rho,
      pearson: round(halfPearson, 3),
      spearmanBrown: round(spearmanBrown(halfPearson), 3),
      adjacentGaps: gapsWithinError(placed),
    },
    cost: input.cost,
  };
}
export type MethodAuditSummary = ReturnType<typeof methodAuditSummary>;
