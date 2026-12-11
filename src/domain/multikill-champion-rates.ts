import { RATE_ROLES, ROLE_RATE, roleOfPosition, type CountingRule, type GameRate, type RateKey } from "./multikill-score";
import type { GameRole } from "./season-stats";

/*
  The multikill score's averages by champion and role (the owner's decision of 1 Dec 2026: "ensure
  the ranking methodology remains fair across champions and roles, rather than simply rewarding total
  multikills"; docs/TEAM_LEADERBOARDS.md, "The multikill score"). Pure functions over the comparison
  pool's counts; nothing here reads anything.

    the pool        the other players in the members' stored games of the season, allies and
                    opponents, never a member and never a removed or erased player (the players'
                    counters, match_multikills): per champion and stored position, the games and the
                    multikills, each once at its largest under the board's counting rule;
    rate(c, r)      (M_cr + K × ROLE_RATE[r]) ÷ (G_cr + K), to three decimals: champion c's multikills
                    per game in position r over the pool, pulled towards its role's rate by K pool
                    games (CHAMPION_RATE_PULL), so a champion seen in a few pool games counts close to
                    its role, and one seen in hundreds close to its own;
    no position     a game with no position is held to its champion's rate over every position
                    (key ALL), pulled towards the role rates of the positions the pool plays it in
                    (each weighted by its games: a support champion towards Support's 0.145), or
                    towards every position's rate (ROLE_RATE.ALL) when the pool never saw it with
                    a position;
    no pool games   a champion-position the pool has not seen is held to its role's rate: exactly
                    ROLE_RATE, the score before champions were adjusted for.

  Stored once a day, never read from the players' counters on a page load (StoredChampionRates, in
  app_settings: server/leaderboards/multikill-rates-store.ts). What is stored holds anonymous counts
  per champion and position only: no player, match or account id.

  Worked example (CHAMPION_RATE_PULL 25): Katarina in Mid, 75 pool games with 66 multikills →
  (66 + 25 × 0.646) ÷ (75 + 25) = 82.15 ÷ 100 = 0.8215 → 0.822 a game; Lulu in Support, 5 games with
  none → (0 + 25 × 0.145) ÷ 30 = 0.121; Ahri in Top, no pool game → Top's 0.448.
*/

/**
 * K, in pool games: how strongly a champion's rate in a position is pulled towards its role's rate.
 * Chosen with the seeded simulation (scripts/research/multikill-sim, 1 Dec 2026; docs/TEAM_LEADERBOARDS.md
 * "Choosing K"): K 25 found the truly best member first and correlated with the truth as well as the
 * best K tried, against role only.
 */
export const CHAMPION_RATE_PULL = 25;
/**
 * The stored rates' shape; a stored row of another format (or another K) is computed again. Format 2
 * (11 Dec 2026) adds each member's own totals (`own`), so each member's baseline leaves their own
 * games out.
 */
export const CHAMPION_RATES_FORMAT = 2;

/** One stored rate: [role or ALL, champion id, pool games, pool multikills (each once at its largest), rate in thousandths]. */
export type StoredRateRow = [RateKey, string, number, number, number];

/**
 * One member's own share of the pool: [role (null: no position), champion id, pool games, pool
 * multikills under the stored rule], the pool's rows in the matches that member played, for the
 * champions that member played (every position of each), so their baseline can leave them out.
 */
export type OwnRateRow = [GameRole | null, string, number, number];

/**
 * A season's rates as stored (app_settings, key MULTIKILL_RATES_KEY in the store): anonymous counts
 * per champion and position only.
 */
export interface StoredChampionRates {
  format: typeof CHAMPION_RATES_FORMAT;
  season: number;
  /** K when they were worked out. */
  pull: number;
  /** The counting rule the multikills were counted under (the shared reading at the time). */
  rule: CountingRule;
  /** ISO time they were worked out. */
  computedAt: string;
  /** Worked out while the season was the current one: the daily refresh works them out again (once past, one last time). */
  current: boolean;
  /** Pool player-games read: every stored row's games over the positions (each player-game once). */
  poolGames: number;
  /** Every champion-position (and champion over every position, ALL) the pool has games for. */
  rows: StoredRateRow[];
  /**
   * Per member (internal player id), the pool's rows in the matches that member played
   * (OwnRateRow), read in the same computation as `rows`: each member's baseline is the pool less
   * these (leaveOneOutRates; the owner's rule of 10 Dec 2026, "Players must not be able to influence
   * their own comparison baseline"). Every member of the team at the time has an entry (none: [] );
   * a member with no entry (linked since) has no comparison until the next refresh. No PUUID or
   * match id.
   */
  own: Record<string, OwnRateRow[]>;
  /**
   * Per member with a game in the season (internal player id), their distinct season matches when
   * `own` was worked out (ownMatchCounts): the daily refresh works a past season out again when the
   * members' matches no longer agree (ownMatchesStale: a member linked, or an account added, since
   * it ended), so no member is left without a comparison for good. Counts only.
   */
  matches?: Record<string, number>;
}

/** One group of the pool, as the store's statement answers it: a stored position and champion, their games and multikills under each reading. */
export interface PoolTotals {
  /** Riot's position as stored ("MIDDLE", "UTILITY", the demo's "MID"); null or "" when none. */
  position: string | null;
  championId: string | null;
  games: number;
  /** Multikills, each once at its largest, read as nested counters (doubles − triples …). */
  nested: number;
  /** The same counters read as separate (each counter already one each). */
  separate: number;
}

const round = (x: number) => Math.round(x);

/** A champion's rate in a position, in thousandths: (multikills + K × the role's rate) ÷ (games + K). `target` stands in for the role's rate (a champion over every position). */
export function pulledRate(games: number, made: number, role: RateKey, pull = CHAMPION_RATE_PULL, targets: Readonly<Record<RateKey, number>> = ROLE_RATE, target?: number): number {
  return round((1000 * (made + pull * (target ?? targets[role]))) / (games + pull));
}

/** What a champion over every position is pulled towards: the role rates of the positions the pool plays it in, by their games; every position's rate without any. */
function allTarget(byRole: ReadonlyArray<{ role: RateKey; games: number }>, targets: Readonly<Record<RateKey, number>>): number {
  const known = byRole.filter((r) => r.role !== "ALL" && r.games > 0);
  const games = known.reduce((n, r) => n + r.games, 0);
  return games ? known.reduce((s, r) => s + r.games * targets[r.role], 0) / games : targets.ALL;
}

/**
 * The season's rates from the pool's groups, under the counting rule the board reads. A group with
 * no champion is left out (no rate could be its own); a group with no position counts only towards
 * its champion's rate over every position (ALL).
 */
export function buildChampionRates(totals: readonly PoolTotals[], options: { season: number; rule: CountingRule; now: Date; current: boolean; pull?: number; /** Each member's own pool rows (ownRowsOf), stored beside the rates. */ own?: Record<string, OwnRateRow[]>; /** Each member's distinct season matches (ownMatchCounts). */ matches?: Record<string, number> }): StoredChampionRates {
  const pull = options.pull ?? CHAMPION_RATE_PULL;
  const groups = new Map<string, { role: RateKey; championId: string; games: number; made: number }>();
  let poolGames = 0;
  const addTo = (role: RateKey, championId: string, games: number, made: number) => {
    const key = `${role}|${championId}`;
    const g = groups.get(key) ?? { role, championId, games: 0, made: 0 };
    g.games += games;
    g.made += made;
    groups.set(key, g);
  };
  for (const t of totals) {
    if (!t.championId || t.games <= 0) continue;
    const made = options.rule === "nested" ? t.nested : t.separate;
    poolGames += t.games;
    const role = roleOfPosition(t.position);
    if (role) addTo(role, t.championId, t.games, made);
    addTo("ALL", t.championId, t.games, made);
  }
  const order: RateKey[] = [...RATE_ROLES, "ALL"];
  const all = [...groups.values()];
  // Each champion's groups once (a champion over every position is pulled towards its positions' role rates).
  const byChampion = new Map<string, Array<{ role: RateKey; games: number }>>();
  for (const g of all) byChampion.set(g.championId, [...(byChampion.get(g.championId) ?? []), g]);
  const rows: StoredRateRow[] = all
    .sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role) || a.championId.localeCompare(b.championId))
    .map((g) => [g.role, g.championId, g.games, g.made, pulledRate(g.games, g.made, g.role, pull, ROLE_RATE, g.role === "ALL" ? allTarget(byChampion.get(g.championId) ?? [], ROLE_RATE) : undefined)]);
  return { format: CHAMPION_RATES_FORMAT, season: options.season, pull, rule: options.rule, computedAt: options.now.toISOString(), current: options.current, poolGames, rows, own: options.own ?? {}, ...(options.matches ? { matches: options.matches } : {}) };
}

/** Pool totals per position and champion (both rules) less other totals of the same positions and champions (a member's own matches): the leave-one-out pool. */
export function subtractTotals(full: readonly PoolTotals[], minus: readonly PoolTotals[]): PoolTotals[] {
  const k = (t: PoolTotals) => `${t.position ?? ""}|${t.championId ?? ""}`;
  const less = new Map<string, PoolTotals>();
  for (const t of minus) {
    const x = less.get(k(t)) ?? { position: t.position, championId: t.championId, games: 0, nested: 0, separate: 0 };
    x.games += t.games;
    x.nested += t.nested;
    x.separate += t.separate;
    less.set(k(t), x);
  }
  return full.flatMap((t) => {
    const m = less.get(k(t));
    const games = t.games - (m?.games ?? 0);
    return games > 0 ? [{ ...t, games, nested: t.nested - (m?.nested ?? 0), separate: t.separate - (m?.separate ?? 0) }] : [];
  });
}

/**
 * A member's own pool rows as stored (OwnRateRow): the statement's totals by stored position and
 * champion, by role (positions Riot names two ways merged), under the stored rule.
 */
export function ownRowsOf(totals: readonly PoolTotals[], rule: CountingRule): OwnRateRow[] {
  const m = new Map<string, OwnRateRow>();
  for (const t of totals) {
    if (!t.championId || t.games <= 0) continue;
    const role = roleOfPosition(t.position);
    const key = `${role ?? ""}|${t.championId}`;
    const row = m.get(key) ?? [role, t.championId, 0, 0];
    row[2] += t.games;
    row[3] += rule === "nested" ? t.nested : t.separate;
    m.set(key, row);
  }
  return [...m.values()].sort((a, b) => (a[0] ?? "").localeCompare(b[0] ?? "") || a[1].localeCompare(b[1]));
}

/** Stored rows back as the statement's totals, by role (no position: a champion's ALL games less its positions'), the multikills under the stored rule. */
export function poolTotalsOf(stored: Pick<StoredChampionRates, "rows">): PoolTotals[] {
  const out: PoolTotals[] = [];
  const positioned = new Map<string, { games: number; made: number }>();
  for (const [role, championId, games, made] of stored.rows) {
    if (role === "ALL") continue;
    out.push({ position: role, championId, games, nested: made, separate: made });
    const p = positioned.get(championId) ?? { games: 0, made: 0 };
    p.games += games;
    p.made += made;
    positioned.set(championId, p);
  }
  for (const [role, championId, games, made] of stored.rows) {
    if (role !== "ALL") continue;
    const p = positioned.get(championId) ?? { games: 0, made: 0 };
    if (games - p.games > 0) out.push({ position: null, championId, games: games - p.games, nested: made - p.made, separate: made - p.made });
  }
  return out;
}

const ownTotalsOf = (rows: readonly OwnRateRow[]): PoolTotals[] => rows.map(([role, championId, games, made]) => ({ position: role, championId, games, nested: made, separate: made }));

/**
 * One member's baseline rates: the stored pool less that member's own rows (`own`), rebuilt the
 * board's way (buildChampionRates), so nothing they played in moves what they are compared with. In
 * a match with two members it is left out for both. Null when the member has no own rows stored (a
 * member linked since the rates were worked out): no comparison then, never the shared rates.
 */
export function leaveOneOutRates(stored: StoredChampionRates, playerId: string): StoredChampionRates | null {
  const own = stored.own?.[playerId];
  if (!own) return null;
  const totals = own.length ? subtractTotals(poolTotalsOf(stored), ownTotalsOf(own)) : poolTotalsOf(stored);
  return buildChampionRates(totals, { season: stored.season, rule: stored.rule, now: new Date(stored.computedAt), current: stored.current, pull: stored.pull });
}

/** Each member's distinct matches among these games (one season's), for members with any: what `matches` stores. */
export function ownMatchCounts(games: ReadonlyArray<{ playerId: string; matchId: string }>, members: readonly string[]): Record<string, number> {
  const ids = new Set(members);
  const seen = new Map<string, Set<string>>();
  for (const g of games) {
    if (!ids.has(g.playerId)) continue;
    const s = seen.get(g.playerId) ?? new Set<string>();
    s.add(g.matchId);
    seen.set(g.playerId, s);
  }
  return Object.fromEntries([...seen].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([id, s]) => [id, s.size]));
}

/**
 * True when stored rates no longer leave out the members' matches as they now are (`counts`, from
 * ownMatchCounts on the season's games): a member with games has no own rows, or a member's matches
 * (or the members with any) changed since, e.g. one linked or an account added after the season was
 * last worked out. Rates stored without `matches` count as stale.
 */
export function ownMatchesStale(stored: StoredChampionRates, counts: Readonly<Record<string, number>>): boolean {
  const was = stored.matches;
  if (!was) return true;
  const ids = new Set([...Object.keys(was), ...Object.keys(counts)]);
  for (const id of ids) if ((was[id] ?? 0) !== (counts[id] ?? 0) || ((counts[id] ?? 0) > 0 && !stored.own?.[id])) return true;
  return false;
}

/** True when a stored season's rates can be used as they are: this format and K, and counted under the rule the board now reads. */
export function storedRatesUsable(stored: StoredChampionRates | null | undefined, season: number, rule: CountingRule): stored is StoredChampionRates {
  return !!stored && stored.format === CHAMPION_RATES_FORMAT && stored.season === season && stored.pull === CHAMPION_RATE_PULL && stored.rule === rule && Array.isArray(stored.rows) && !!stored.own && typeof stored.own === "object";
}

/** The rates the board scores with: each game's champion in its position, in thousandths, and what they rest on. */
export interface ChampionRateTable {
  season: number;
  pull: number;
  rule: CountingRule;
  computedAt: string;
  poolGames: number;
  /** Champion-positions with pool games (ALL rows not counted). */
  cells: number;
  /** A game's rate in thousandths: its champion in its position (every position for a game with none), its role's when the pool has none. */
  rate: GameRate;
  /** The pool behind a champion in a position (none: zero games). */
  poolOf(championId: string | null | undefined, role: GameRole | null): { games: number; made: number };
  /**
   * The table a member is compared with: the pool less their own matches (leaveOneOutRates), worked
   * out once per stored season on this instance; null when the member has no own rows stored.
   */
  forMember(playerId: string): ChampionRateTable | null;
}

/** Each stored season's members' tables, worked out once while the stored object lives (the store keeps it for 10 minutes). */
const memberTables = new WeakMap<StoredChampionRates, Map<string, ChampionRateTable | null>>();

/**
 * The table a stored season gives. `targets` are the role rates the champions are pulled towards and
 * fall back to (ROLE_RATE; the audit asks what the order would be with measured ones, so it works
 * each rate out again from the stored counts).
 */
export function championRateTable(stored: StoredChampionRates, targets?: Readonly<Record<RateKey, number>>): ChampionRateTable {
  const byKey = new Map<string, StoredRateRow>();
  for (const row of stored.rows) byKey.set(`${row[0]}|${row[1]}`, row);
  const fallback = targets ?? ROLE_RATE;
  const rolesOf = (championId: string) => stored.rows.filter((r) => r[1] === championId).map((r) => ({ role: r[0], games: r[2] }));
  const rate: GameRate = ({ role, championId }) => {
    const key: RateKey = role ?? "ALL";
    const row = championId ? byKey.get(`${key}|${championId}`) : undefined;
    if (!row) return Math.round(fallback[key] * 1000);
    return targets ? pulledRate(row[2], row[3], key, stored.pull, targets, key === "ALL" ? allTarget(rolesOf(row[1]), targets) : undefined) : row[4];
  };
  return {
    season: stored.season,
    pull: stored.pull,
    rule: stored.rule,
    computedAt: stored.computedAt,
    poolGames: stored.poolGames,
    cells: stored.rows.filter((r) => r[0] !== "ALL").length,
    rate,
    poolOf: (championId, role) => {
      const row = championId ? byKey.get(`${role ?? "ALL"}|${championId}`) : undefined;
      return row ? { games: row[2], made: row[3] } : { games: 0, made: 0 };
    },
    forMember: (playerId) => {
      // The board's own rates only (role rates as stored): a table with other targets is the audit's, never a member's.
      if (targets) return null;
      let tables = memberTables.get(stored);
      if (!tables) memberTables.set(stored, (tables = new Map()));
      if (!tables.has(playerId)) {
        const rates = leaveOneOutRates(stored, playerId);
        tables.set(playerId, rates ? championRateTable(rates) : null);
      }
      return tables.get(playerId)!;
    },
  };
}
