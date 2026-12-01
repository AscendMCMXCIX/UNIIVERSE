import { randomUUID } from "node:crypto";
import { ALL_RANKS, GLOBAL_PLATFORMS, isFrameStratum, LADDER_STRATA, RANKED_SOLO_QUEUE, countObservations, rankGroupOf, stratumShares, trimKinds, type CollectedCategory, type GlobalBuildRow, type GlobalObservation, type LadderDivision, type LadderTier, type StoredRankGroup } from "@/domain/global-builds";
import { drawWeight, GLOBAL_WINDOW_FIRST_MS, hash32, sampleBySeed, windowFor } from "@/domain/high-elo/sample";
import { comparePatches } from "@/domain/patch";
import { regionFor, RIOT_REGIONS, type RiotRegion } from "@/domain/riot-platforms";
import { RiotApiError, RiotDeadlineError, RiotNotRegisteredError, type MatchListType } from "@/server/riot/api/client";
import type { RiotMatch, RiotMatchTimeline } from "@/server/riot/api/schemas";
import { excludedBy, riotKeyToken } from "../exclude";
import type { CollectorState } from "../ingest";
import { MAX_BODY_BYTES, MAX_DELTA_VALUES } from "../ingest-schema";
import { countedMatch, observeMatch, playedByMember } from "../observe";
import type { StaticReader } from "../static";
import { collectorGate, GLOBAL_BUILDS_REGISTERED, type GlobalBuildsOff } from "../switch";
import { AppError } from "./app";

/*
  THE GLOBAL BUILDS' COLLECTOR (docs/GLOBAL_BUILDS.md, "How games are chosen", "The data path"), run
  once a day on GitHub's runner by .github/workflows/global-builds.yml (scripts/global-builds/run.ts):

  1. The three switches first (switch.ts collectorGate: the code switch, the GLOBAL_BUILDS_COLLECTION
     variable, RIOT_API_KEY, with APP_URL and CRON_SECRET): any off and it prints one line of
     reasons and exits 0, with no Riot client made and nothing asked of the app.
  2. The app's state (GET /api/global-builds): the current patch, each platform's cursor, the
     current patch's ladder sizes, whether Arena's names are stored, the storage used against the
     cap, the team's accounts as digests and the app's Riot key as a digest. Nothing is read from
     Riot when the state cannot be read, when the tables are at their cap, or when the runner's key
     is not the app's (members' PUUIDs, encrypted per Riot application, could not be matched).
  3. Once a patch, each platform's ladder sizes stratum by stratum of the frame (every tier, Iron IV
     to Challenger: LADDER_STRATA's 31, the last page found by doubling, then halving), posted to
     the app once all 31 are read; a stored stratum outside the frame (Master II) is never used.
     On every later run of the patch, each stored stratum's last page and the page after it are read
     again (about 62 requests a platform, within the ladders' share), and only the strata whose
     page count changed (a new season's ladders grow for days) are measured again and posted.
     Arena's augment names, once a patch.
  4. Per regional host a worker with its share of the key's limits and the run's time limit. Each of
     the host's platforms with a window to read ([cursor, an hour ago), a day at most; the first a
     whole day) gets the host's time in proportion to its players. A draw picks a stratum by its
     players times its boost (Master and above four times: stratumShares), a page of it uniformly and
     a player of that page (the team's own left out), reads their Ranked Solo/Duo match list (queue
     420) and their normal one in the window, fetches two of each list's games, and observes every seat
     of each game a category counts (observe.ts: Summoner's Rift from Ranked Solo/Duo only, Arena and
     ARAM from the normal list, each apart), with its timeline; a normal list's Summoner's Rift game
     counts nowhere and its timeline is not read, and neither is a game one of the team's own accounts
     played in. Each draw adds one over its true chance of reaching the game through its drawn player,
     over the window's draws (drawWeight); on Summoner's Rift, to the rank group of its drawn player
     (rankGroupOf), so a game reached through players of two groups counts in each, each at its own
     draws' weights; in ARAM and Arena a game reached twice adds both weights to one observation. A
     Ranked Solo/Duo game's ten players are all in the frame, so each such game weighs alike; ARAM's
     and Arena's games weigh by their ranked players (docs/GLOBAL_BUILDS.md, "The counting method").
  5. One POST per platform window: its counts (rows merged by key, untrimmed up to the route's
     bound) and its cursor's compare-and-set, so a window is counted exactly once; a window with no
     completed draw is left for the next run.
  Logs are counts, servers and outcomes only (the repository's Actions logs are public): never a
  PUUID, a Riot ID, a match id, a champion's name or a Riot error's own message (its route names the
  match). A 401 or 403 from a ladder or a match list stops every host; a 4xx ladder skips its
  platform for the run. With the collection on, a run that could not do its work fails
  (collectorFailure: main exits 1 with one ::error:: line, so GitHub's failed-run email reaches the
  owner): the state unreadable, the cap reached, another key, a refused key, a window the app
  refused, or windows sent and none counted. A platform with nothing drawn, or a window another run
  counted first ("taken"), is not a failure.
*/

/** The share of each regional host's limits the collector may fill (the members' match traffic is on sea). */
export const REGION_SHARE: Record<RiotRegion, number> = { americas: 0.6, europe: 0.6, asia: 0.5, sea: 0.25 };
/** The share of each platform host's limits for the ladder pages: half, a quarter on oc1 (the members' rank and league traffic). */
export const LADDER_SHARE = 0.5;
export const LADDER_SHARE_OC1 = 0.25;
/** The run's time limit (the workflow's job allows 120 minutes). */
export const RUN_MINUTES = 100;
/** Players drawn from a ladder page, and games fetched from each of a player's lists. */
export const PLAYERS_PER_DRAW = 1;
export const GAMES_PER_LIST = 2;
/**
 * The match lists read for each player: ranked, of Ranked Solo/Duo alone (queue 420: Summoner's
 * Rift's games), and normal with no queue (Arena, ARAM and the rest; each match then classified by its
 * own record, so a normal Summoner's Rift game is fetched and counts nowhere).
 */
export const MATCH_LISTS: ReadonlyArray<{ type: MatchListType; queue: number | null }> = [
  { type: "ranked", queue: RANKED_SOLO_QUEUE },
  { type: "normal", queue: null },
];
const IDS_PER_LIST = 100;
/** Time kept at the end of each platform's share, and of the run, for its POST. */
const POST_MARGIN_MS = 2 * 60_000;
/** Draws in a row that fail (Riot answering errors for a platform) before its window ends early. */
const MAX_FAILED_DRAWS = 5;

/** What the collector asks Riot (the RiotApiClient's methods, through riot.ts's shares). */
export interface CollectorRiot {
  ladderEntries(platform: string, tier: LadderTier, division: LadderDivision, page: number): Promise<Array<{ puuid: string }>>;
  matchIds(platform: string, puuid: string, options: { startTime: number; endTime: number; type: MatchListType; queue: number | null; count: number }): Promise<string[]>;
  match(platform: string, matchId: string): Promise<RiotMatch>;
  timeline(platform: string, matchId: string): Promise<RiotMatchTimeline>;
  /** Requests sent per host (counts only, for the summary). */
  requestsByHost(): Record<string, number>;
}

/** What the collector asks the app (app.ts): its state, and one write. */
export interface CollectorApp {
  state(): Promise<CollectorState>;
  post(body: unknown): Promise<{ status: number; outcome: string | null }>;
}

export interface CollectorDeps {
  env: NodeJS.ProcessEnv;
  /** The code switch (GLOBAL_BUILDS_REGISTERED; the tests' own). */
  registered?: boolean;
  /** Made only once every switch is on. */
  riot: (deadline: number) => CollectorRiot;
  app: (env: NodeJS.ProcessEnv) => CollectorApp;
  statics: () => StaticReader;
  log: (line: string) => void;
  now?: () => number;
  seed?: string;
  /** The run's time limit in ms (RUN_MINUTES). */
  runMs?: number;
}

export interface CollectorSummary {
  collection: "on" | "off";
  off?: GlobalBuildsOff[];
  patch?: string | null;
  population?: { platforms: number; strata: number; checked?: number };
  names?: number;
  windows: Array<{ platform: string; outcome: string; draws: number; games: number; rift: number; arena: number; aram: number }>;
  skipped: { platforms: number };
  keyRefused: boolean;
  requests?: Record<string, number>;
  minutes?: number;
  /** Why the run stopped before reading Riot, in words with no identifier (collectorFailure reports it). */
  failure?: string;
}

/** Window outcomes that mean the app did not take a window the run sent (the route's words, or `answer <status>`). */
const REFUSED_OUTCOMES = new Set(["refused", "storage cap", "off"]);
const refusedOutcome = (outcome: string) => REFUSED_OUTCOMES.has(outcome) || /^answer (0|[45]\d\d)$/.test(outcome);

/**
 * Why a run with the collection on did not do its work, in words with no identifier, or null: main
 * exits 1 with it (the module's header). Off (a switch) is never a failure.
 */
export function collectorFailure(summary: CollectorSummary): string | null {
  if (summary.collection !== "on") return null;
  if (summary.failure) return summary.failure;
  if (summary.keyRefused) return "Riot refused the key; nothing more was read";
  const refused = summary.windows.filter((w) => refusedOutcome(w.outcome));
  if (refused.length) return `the app took ${summary.windows.length - refused.length} of ${summary.windows.length} windows sent (${[...new Set(refused.map((w) => w.outcome))].join(", ")})`;
  const sent = summary.windows.filter((w) => w.outcome !== "nothing drawn" && w.outcome !== "stopped");
  if (sent.length && !sent.some((w) => w.outcome === "counted" || w.outcome === "already counted" || w.outcome === "taken")) return `none of the ${sent.length} windows sent was counted`;
  return null;
}

/** A Riot refusal of the key itself (from a ladder or a match list): every host stops. */
const refusal = (err: unknown) => err instanceof RiotApiError && !(err instanceof RiotNotRegisteredError) && (err.status === 401 || err.status === 403);
const outOfTime = (err: unknown) => err instanceof RiotDeadlineError || err instanceof OutOfTime;
class OutOfTime extends Error {}
class KeyRefused extends Error {}
/** A Riot error in words for the public log: its status only (its message names the route, a match's id among them). */
const riotWords = (err: unknown) => (err instanceof RiotApiError ? `Riot ${err.status || "unreachable"}` : "an error");

/** A fetched game a category counts: its category, patch and observations at weight 1 (no identifier). */
interface Game {
  category: CollectedCategory;
  patch: string;
  observations: GlobalObservation[];
}

/**
 * A game reached in a window, in one rank group: its observations at weight 1, the sum of the
 * weights of the draws that reached it in that group, and the tiers they came from. A Summoner's
 * Rift game reached through players of two groups is two of these, one a group; ARAM's and Arena's
 * group is ALL_RANKS.
 */
export interface Reached {
  category: CollectedCategory;
  patch: string;
  group: StoredRankGroup;
  observations: GlobalObservation[];
  base: number;
  tiers: Set<LadderTier>;
  /** The game's place among the window's games (a counter, never an identifier): one game's groups share it, so Summoner's Rift's total of the group ALL_RANKS counts the game once. */
  game?: number;
}

/**
 * The weighted rows of a window's reached games (each observation at its game's weight over the
 * draws, in its group), merged by key and trimmed to the route's bound per kind; the totals per
 * patch, category and group, and Summoner's Rift's of the group ALL_RANKS besides: its distinct
 * games (a game reached through players of two groups once, where each group's total counts it),
 * their weights of every group, and every group's tiers.
 */
export function windowRows(reached: Iterable<Reached>, draws: number, maxValues = MAX_DELTA_VALUES): { rows: GlobalBuildRow[]; totals: Array<{ patch: string; category: CollectedCategory; group: StoredRankGroup; n: number; w: number; tiers: LadderTier[] }> } {
  const byPatch = new Map<string, GlobalObservation[]>();
  const totals = new Map<string, { patch: string; category: CollectedCategory; group: StoredRankGroup; n: number; w: number; tiers: Set<LadderTier> }>();
  const distinct = new Map<string, Set<unknown>>();
  for (const g of reached) {
    const weight = g.base / draws;
    if (!(weight > 0) || !Number.isFinite(weight)) continue;
    const list = byPatch.get(g.patch) ?? [];
    for (const o of g.observations) list.push({ ...o, group: g.group, weight });
    byPatch.set(g.patch, list);
    const key = `${g.patch}|${g.category}|${g.group}`;
    const t = totals.get(key) ?? { patch: g.patch, category: g.category, group: g.group, n: 0, w: 0, tiers: new Set<LadderTier>() };
    t.n += 1;
    t.w += weight;
    for (const tier of g.tiers) t.tiers.add(tier);
    totals.set(key, t);
    if (g.category === "rift" && g.group !== ALL_RANKS) {
      const allKey = `${g.patch}|rift|${ALL_RANKS}`;
      const a = totals.get(allKey) ?? { patch: g.patch, category: "rift" as const, group: ALL_RANKS, n: 0, w: 0, tiers: new Set<LadderTier>() };
      const seen = distinct.get(allKey) ?? new Set<unknown>();
      const id = g.game ?? g;
      if (!seen.has(id)) {
        seen.add(id);
        a.n += 1;
      }
      distinct.set(allKey, seen);
      a.w += weight;
      for (const tier of g.tiers) a.tiers.add(tier);
      totals.set(allKey, a);
    }
  }
  const rows = [...byPatch.entries()].flatMap(([patch, obs]) => countObservations(obs, patch)).map((r) => ({ ...r, kinds: trimKinds(r.kinds, maxValues) }));
  return { rows, totals: [...totals.values()].map((t) => ({ ...t, tiers: [...t.tiers] })) };
}

/** A window's request, its kinds trimmed further while it is over the route's size limit (rare values only: every kind's total keeps its seats). */
export function windowRequest(base: { platform: string; cursor: string | null; start: string; end: string }, reached: Reached[], draws: number): string {
  for (const max of [MAX_DELTA_VALUES, 100, 60, 40]) {
    const { rows, totals } = windowRows(reached, draws, max);
    const text = JSON.stringify({ kind: "window", ...base, rows, totals });
    if (Buffer.byteLength(text, "utf8") <= MAX_BODY_BYTES) return text;
  }
  // Still over: the window's games are kept in its totals, and its rows are the heaviest that fit.
  const { rows, totals } = windowRows(reached, draws, 40);
  const kept: GlobalBuildRow[] = [];
  let size = 200;
  for (const r of [...rows].sort((a, b) => b.w - a.w)) {
    const s = JSON.stringify(r).length + 1;
    if (size + s > MAX_BODY_BYTES - 10_000) break;
    kept.push(r);
    size += s;
  }
  return JSON.stringify({ kind: "window", ...base, rows: kept, totals });
}

/** The run (the module's header). Gives the summary; throws only for an unexpected error. */
export async function runCollector(deps: CollectorDeps): Promise<CollectorSummary> {
  const now = deps.now ?? (() => Date.now());
  const gate = collectorGate(deps.env, deps.registered ?? GLOBAL_BUILDS_REGISTERED);
  if (!gate.on) {
    deps.log(`global-builds: off (${gate.off.join(", ")}); no Riot request made, nothing sent`);
    return { collection: "off", off: gate.off, windows: [], skipped: { platforms: 0 }, keyRefused: false };
  }
  const started = now();
  const deadline = started + (deps.runMs ?? RUN_MINUTES * 60_000);
  const seed = deps.seed ?? randomUUID();
  const app = deps.app(deps.env);
  const summary: CollectorSummary = { collection: "on", windows: [], skipped: { platforms: 0 }, keyRefused: false };

  let state: CollectorState;
  try {
    state = await app.state();
  } catch (err) {
    const why = err instanceof AppError ? `answer ${err.status}` : ((err as Error)?.name ?? "error");
    deps.log(`global-builds: the app's state could not be read (${why}); nothing collected`);
    return { ...summary, patch: null, failure: `the app's state could not be read (${why})` };
  }
  summary.patch = state.currentPatch;
  if (!state.collection.open || !state.currentPatch) {
    deps.log(`global-builds: the app takes no writes (${state.collection.open ? "no current patch" : state.collection.off.join(", ")}); no Riot request made`);
    return summary;
  }
  if (state.storage.bytes >= state.storage.maxBytes) {
    deps.log(`global-builds: the app's tables are at their storage cap (${Math.round(state.storage.bytes / 1_048_576)} of ${Math.round(state.storage.maxBytes / 1_048_576)} MB); no Riot request made`);
    return { ...summary, failure: "the app's tables are at their storage cap" };
  }
  if (!state.keyToken || state.keyToken !== riotKeyToken(deps.env.CRON_SECRET!, deps.env.RIOT_API_KEY)) {
    deps.log("global-builds: the runner's Riot key is not the app's: members could not be left out; no Riot request made, nothing collected");
    return { ...summary, failure: "the runner's Riot key is not the app's (set the RIOT_API_KEY secret to Vercel's key)" };
  }
  const current = state.currentPatch;
  // The oldest patch the app keeps (its window's last); from an app on an older commit, the previous patch.
  const oldest = state.oldestPatch ?? state.previousPatch ?? current;
  const kept = (patch: string) => comparePatches(patch, oldest) >= 0;
  const excluded = excludedBy(deps.env.CRON_SECRET!, state.exclude);
  const riot = deps.riot(deadline);
  const statics = deps.statics();
  let stop = false;

  // Arena's augment names, once a patch.
  if (state.names === 0) {
    const names = await statics.augments();
    if (names.length) {
      const res = await app.post({ kind: "names", patch: current, names }).catch(() => ({ status: 0, outcome: null }));
      summary.names = res.status === 200 ? names.length : 0;
      deps.log(`global-builds: ${names.length} Arena augment names for patch ${current}: ${res.outcome ?? `answer ${res.status}`}`);
    }
  }

  // Each platform's ladder sizes on the current patch: stored, or measured now (all platforms at once: each has its own host).
  // Only the frame's strata (LADDER_STRATA, Iron IV to Challenger, 31): a stored stratum outside it (Master II, or any
  // tier a later floor leaves out) is never drawn, and the platform counts as measured only once it holds every one of
  // the frame's. measure() already looks up stored sizes by LADDER_STRATA alone, so the isFrameStratum filter below is
  // defence in depth: a stratum outside the frame never enters storedPop even if measure() or the draw ever came to read
  // storedPop another way.
  type Stratum = { tier: LadderTier; division: LadderDivision; players: number; pages: number };
  const storedPop = new Map<string, Stratum[]>();
  for (const p of state.population) {
    if (!isFrameStratum(p)) continue;
    const list = storedPop.get(p.platform) ?? [];
    list.push({ tier: p.tier as LadderTier, division: p.division as LadderDivision, players: p.players, pages: p.pages });
    storedPop.set(p.platform, list);
  }
  let measuredPlatforms = 0;
  let measuredStrata = 0;
  let checkedPlatforms = 0;
  const skippedPlatforms = new Set<string>();
  const measure = async (platform: string): Promise<Stratum[] | null> => {
    const have = storedPop.get(platform) ?? [];
    // The frame's strata in order, each as stored or undefined. Complete: each stratum's stored last page and the
    // page after it are read again (ladderRecheck), and only a stratum whose page count changed is measured again
    // (a new season's ladders grow for days after the reset); the stored sizes stand where the check cannot finish.
    const stored = LADDER_STRATA.map(({ tier, division }) => have.find((h) => h.tier === tier && h.division === division));
    const complete = stored.every((s) => s !== undefined);
    const out: Stratum[] = [];
    let fresh = 0;
    try {
      for (const [i, { tier, division }] of LADDER_STRATA.entries()) {
        if (stop) return complete ? (stored as Stratum[]) : null;
        const was = stored[i];
        const size = !was ? await ladderSize(riot, platform, tier, division) : complete ? await ladderRecheck(riot, platform, tier, division, was) : null;
        if (size) fresh += 1;
        out.push(size ? { tier, division, ...size } : was!);
      }
    } catch (err) {
      if (refusal(err)) {
        stop = true;
        summary.keyRefused = true;
        return null;
      }
      if (outOfTime(err)) return complete ? (stored as Stratum[]) : null;
      if (err instanceof RiotNotRegisteredError) throw err;
      if (complete && err instanceof RiotApiError) {
        deps.log(`global-builds: ${platform}: ladder check ${riotWords(err)}; the stored sizes kept this run`);
        return stored as Stratum[];
      }
      if (err instanceof RiotApiError && err.status >= 400 && err.status < 500) {
        skippedPlatforms.add(platform);
        deps.log(`global-builds: ${platform}: ladder answered ${riotWords(err)}; platform skipped this run`);
        return null;
      }
      if (err instanceof RiotApiError) {
        deps.log(`global-builds: ${platform}: ladder ${riotWords(err)}; platform skipped this run`);
        skippedPlatforms.add(platform);
        return null;
      }
      throw err;
    }
    if (complete) {
      checkedPlatforms += 1;
      if (!fresh) return out;
    }
    const res = await app.post({ kind: "population", patch: current, strata: out.map((s) => ({ platform, ...s })) }).catch(() => ({ status: 0, outcome: null }));
    measuredPlatforms += 1;
    measuredStrata += fresh;
    deps.log(`global-builds: ${platform}: ladder sizes on patch ${current} ${complete ? `checked, ${fresh} strata measured again` : "measured"} (${out.reduce((s, x) => s + x.players, 0)} players in ${out.filter((s) => s.players > 0).length} strata): ${res.outcome ?? `answer ${res.status}`}`);
    return out;
  };
  const population = new Map(GLOBAL_PLATFORMS.map((p) => [p, measure(p)] as const));

  // One worker per regional host.
  const worker = async (region: RiotRegion) => {
    const platforms = GLOBAL_PLATFORMS.filter((p) => regionFor(p) === region);
    const windows = platforms.map((p) => ({ platform: p, window: windowFor(state.cursors[p] ? Date.parse(state.cursors[p]!) : null, started, GLOBAL_WINDOW_FIRST_MS) })).filter((w) => w.window);
    if (!windows.length) return;
    // The host's time, shared by its platforms in proportion to their players (an unmeasured one as an average one).
    const pops = await Promise.all(windows.map(async (w) => ({ ...w, strata: await population.get(w.platform)! })));
    const ready = pops.filter((w) => w.strata && w.strata.some((s) => s.players > 0));
    const players = (w: (typeof ready)[number]) => w.strata!.reduce((s, x) => s + x.players, 0);
    let remaining = ready.reduce((s, w) => s + players(w), 0);
    for (const w of ready.sort((a, b) => players(b) - players(a))) {
      if (stop) return;
      // This platform's share of the time left, by its players among the platforms still to read.
      const left = deadline - POST_MARGIN_MS - now();
      if (left <= 0) return;
      const until = now() + left * (players(w) / remaining);
      remaining -= players(w);
      summary.windows.push(await sampleWindow(w.platform, w.window!, w.strata!, until));
    }
  };

  const sampleWindow = async (platform: string, window: { start: number; end: number; coverage: number }, strata: Stratum[], until: number) => {
    // Each stratum's chance of being drawn: its players times its boost (Master and above four times), passed into the weights.
    const shares = stratumShares(strata);
    // Each game fetched (null: counted nowhere), and the weights of the draws that reached it, by rank group.
    const fetched = new Map<string, Game | null>();
    const weights = new Map<string, Map<StoredRankGroup, { base: number; tiers: Set<LadderTier> }>>();
    let draws = 0;
    let failedInARow = 0;
    for (let d = 0; !stop && now() < until && failedInARow < MAX_FAILED_DRAWS; d += 1) {
      // A stratum by its share, a page of it uniformly, a player of that page.
      const u = hash32(`${seed}|${platform}|${d}|stratum`) / 2 ** 32;
      let acc = u;
      const at = shares.findIndex((x) => (acc -= x) < 0);
      const index = at === -1 ? strata.length - 1 : at;
      const stratum = strata[index]!;
      if (!(stratum.pages > 0)) continue;
      const page = 1 + Math.floor((hash32(`${seed}|${platform}|${d}|page`) / 2 ** 32) * stratum.pages);
      const staged: Array<{ id: string; base: number; game: Game | null }> = [];
      try {
        const entries = (await riot.ladderEntries(platform, stratum.tier, stratum.division, page)).filter((e) => !excluded(e.puuid));
        const drawn = sampleBySeed(entries, PLAYERS_PER_DRAW, `${seed}|${platform}|${d}|players`, (e) => e.puuid);
        for (const player of drawn) {
          for (const list of MATCH_LISTS) {
            if (now() >= until) throw new OutOfTime();
            const ids = await riot.matchIds(platform, player.puuid, { startTime: Math.floor(window.start / 1000), endTime: Math.floor(window.end / 1000), type: list.type, queue: list.queue, count: IDS_PER_LIST });
            const chosen = sampleBySeed(ids, GAMES_PER_LIST, `${seed}|${platform}|${d}|${list.type}`, (id) => id);
            // One over this draw's true chance of reaching each chosen game (the window's draws divide it later).
            const base = drawWeight({ stratumShare: shares[index]!, pages: stratum.pages, pagePlayers: entries.length, sampled: drawn.length, draws: 1, found: ids.length, fetched: chosen.length, coverage: window.coverage });
            for (const id of chosen) {
              // A game already fetched (by an earlier draw, or this one) is not fetched again.
              const known = fetched.has(id) ? fetched.get(id)! : staged.find((s) => s.id === id)?.game;
              staged.push({ id, base, game: known !== undefined ? known : await fetchGame(platform, id) });
            }
          }
        }
      } catch (err) {
        if (refusal(err)) {
          stop = true;
          summary.keyRefused = true;
          throw new KeyRefused();
        }
        if (outOfTime(err)) break;
        if (err instanceof RiotApiError && !(err instanceof RiotNotRegisteredError)) {
          // A ladder page or a list that failed for this draw only: the draw is dropped (not counted), the window goes on.
          failedInARow += 1;
          continue;
        }
        throw err;
      }
      // The draw is complete: its games join the window, its weight in its drawn player's rank group (Summoner's Rift's).
      failedInARow = 0;
      draws += 1;
      for (const s of staged) {
        if (!fetched.has(s.id)) fetched.set(s.id, s.game);
        if (!s.game) continue;
        const group: StoredRankGroup = s.game.category === "rift" ? rankGroupOf(stratum.tier) : ALL_RANKS;
        const byGroup = weights.get(s.id) ?? new Map<StoredRankGroup, { base: number; tiers: Set<LadderTier> }>();
        const w = byGroup.get(group) ?? { base: 0, tiers: new Set<LadderTier>() };
        w.base += s.base;
        w.tiers.add(stratum.tier);
        byGroup.set(group, w);
        weights.set(s.id, byGroup);
      }
    }
    const games = [...fetched.values()].filter((g): g is Game => g !== null);
    const reached: Reached[] = [...weights.entries()].flatMap(([id, byGroup], game) => {
      const fetchedGame = fetched.get(id)!;
      return [...byGroup.entries()].map(([group, w]) => ({ ...fetchedGame, group, base: w.base, tiers: w.tiers, game }));
    });
    const report = { platform, outcome: "nothing drawn", draws, games: games.length, rift: games.filter((g) => g.category === "rift").length, arena: games.filter((g) => g.category === "arena").length, aram: games.filter((g) => g.category === "aram").length };
    if (!draws || stop) {
      if (stop) report.outcome = "stopped";
      deps.log(`global-builds: ${platform}: ${draws} draws, ${games.length} games; not sent (${report.outcome})`);
      return report;
    }
    const body = windowRequest({ platform, cursor: state.cursors[platform] ?? null, start: new Date(window.start).toISOString(), end: new Date(window.end).toISOString() }, reached, draws);
    const res = await app.post(body).catch(() => ({ status: 0, outcome: null }));
    report.outcome = res.outcome ?? `answer ${res.status}`;
    deps.log(`global-builds: ${platform}: ${Math.round((window.end - window.start) / 3_600_000)} h window, ${draws} draws, ${games.length} games (Summoner's Rift ${report.rift}, Arena ${report.arena}, ARAM ${report.aram}): ${report.outcome}`);
    return report;
  };

  /** A game's observations at weight 1, or null for one no category counts (a normal Summoner's Rift game among them) or Riot would not give (a private match answers 403). */
  const fetchGame = async (platform: string, id: string): Promise<Game | null> => {
    let match: RiotMatch;
    try {
      match = await riot.match(platform, id);
    } catch (err) {
      if (outOfTime(err) || (err instanceof RiotApiError && err.status === 401)) throw err;
      if (err instanceof RiotApiError) return null;
      throw err;
    }
    const counted = countedMatch(match);
    // A game no category counts (a normal list's Summoner's Rift game: Ranked Solo/Duo only), or one of the team's
    // own accounts played in, counts nowhere: dropped before its timeline is asked for.
    if (!counted || !kept(counted.patch) || playedByMember(match, excluded)) return null;
    const timeline = await riot.timeline(platform, id).catch((err: unknown) => {
      if (outOfTime(err) || (err instanceof RiotApiError && err.status === 401)) throw err;
      if (err instanceof RiotApiError) return null;
      throw err;
    });
    const data = await statics.patch(counted.patch);
    const seen = observeMatch(match, timeline, 1, {
      itemsFor: (patch, category) => (patch === counted.patch ? (data.items?.[category] ?? null) : null),
      ranksOf: (patch, champion) => (patch === counted.patch ? (data.ranks?.get(champion) ?? null) : null),
      excluded,
    });
    return seen ? { category: seen.category, patch: seen.patch, observations: seen.observations } : null;
  };

  // Every worker and every measurement settles before the summary; an unexpected error stops every
  // host at its next step (nothing more is sent) and is thrown after.
  const halt = (err: unknown) => {
    stop = true;
    throw err;
  };
  const settled = await Promise.allSettled([...RIOT_REGIONS.map((r) => worker(r).catch(halt)), ...[...population.values()].map((p) => p.catch(halt))]);
  const unexpected = settled.find((r): r is PromiseRejectedResult => r.status === "rejected" && !(r.reason instanceof KeyRefused));
  if (unexpected) throw unexpected.reason;
  summary.population = { platforms: measuredPlatforms, strata: measuredStrata, checked: checkedPlatforms };
  summary.skipped = { platforms: skippedPlatforms.size };
  summary.requests = riot.requestsByHost();
  summary.minutes = Math.round((now() - started) / 60_000);
  if (summary.keyRefused) deps.log("::warning::global-builds: Riot refused the key (401 or 403 on a ladder or a match list); every host stopped, the windows not sent are read again next run");
  const counted = summary.windows.filter((w) => w.outcome === "counted");
  deps.log(
    `global-builds: done in ${summary.minutes} min; patch ${current}; ${counted.length} of ${summary.windows.length} windows counted, ${counted.reduce((s, w) => s + w.games, 0)} games (Summoner's Rift ${counted.reduce((s, w) => s + w.rift, 0)}, Arena ${counted.reduce((s, w) => s + w.arena, 0)}, ARAM ${counted.reduce((s, w) => s + w.aram, 0)}); ladder sizes measured on ${measuredPlatforms} platforms; ${skippedPlatforms.size} platforms skipped; requests ${Object.entries(summary.requests)
      .map(([h, n]) => `${h} ${n}`)
      .join(", ")}`,
  );
  return summary;
}

/**
 * A stored stratum checked again (each run after its patch's first): its stored last page and the
 * page after it read (one page for a stratum stored empty), and its size measured again (ladderSize)
 * only when its page count changed: the last page empty, or the next one not. A one-page stratum
 * takes the players read on its page. A change within the last page of a longer stratum (under one
 * page of its players) is left as measured. Null: unchanged.
 */
export async function ladderRecheck(riot: Pick<CollectorRiot, "ladderEntries">, platform: string, tier: LadderTier, division: LadderDivision, was: { players: number; pages: number }): Promise<{ players: number; pages: number } | null> {
  const size = async (page: number) => (await riot.ladderEntries(platform, tier, division, page)).length;
  if (!(was.pages > 0)) return (await size(1)) > 0 ? ladderSize(riot, platform, tier, division) : null;
  const last = await size(was.pages);
  const next = last > 0 ? await size(was.pages + 1) : 0;
  if (last > 0 && next === 0) return was.pages === 1 && last !== was.players ? { players: last, pages: 1 } : null;
  return ladderSize(riot, platform, tier, division);
}

/** A stratum's ladder size: its last non-empty page found by doubling, then halving, and the players on it (every page before it is full). */
export async function ladderSize(riot: Pick<CollectorRiot, "ladderEntries">, platform: string, tier: LadderTier, division: LadderDivision): Promise<{ players: number; pages: number }> {
  const size = async (page: number) => (await riot.ladderEntries(platform, tier, division, page)).length;
  const first = await size(1);
  if (first === 0) return { players: 0, pages: 0 };
  let lo = 1;
  let loSize = first;
  let hi = 2;
  let hiSize = await size(hi);
  while (hiSize > 0) {
    lo = hi;
    loSize = hiSize;
    hi *= 2;
    if (hi > 100_000) throw new RiotApiError("A ladder longer than any", 0, false);
    hiSize = await size(hi);
  }
  // lo has players, hi has none.
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    const s = await size(mid);
    if (s > 0) {
      lo = mid;
      loSize = s;
    } else hi = mid;
  }
  return { players: (lo - 1) * first + loSize, pages: lo };
}
