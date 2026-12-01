import { describe, expect, it, vi } from "vitest";
import { GLOBAL_PLATFORMS, LADDER_STRATA, type LadderDivision, type LadderTier } from "@/domain/global-builds";
import { RiotApiError, RiotDeadlineError } from "@/server/riot/api/client";
import type { RiotMatch, RiotMatchTimeline } from "@/server/riot/api/schemas";
import { excludeToken, riotKeyToken } from "../exclude";
import type { CollectorState } from "../ingest";
import { ingestSchema } from "../ingest-schema";
import { itemClassesByMap, skillRanksFrom, type StaticReader } from "../static";
import { CHAMPION_FULL_JSON, ITEM_JSON, MARKSMAN_PURCHASES, riotMatch, riotTimeline, SKILLS_QEW, type SeatScript } from "../test-matches";
import { AppError, appBase, appClient } from "./app";
import { main } from "./main";
import { ladderRecheck, ladderSize, MATCH_LISTS, runCollector, windowRows, type CollectorApp, type CollectorDeps, type CollectorRiot } from "./run";

/*
  The global builds' collector's run loop (docs/GLOBAL_BUILDS.md, "How games are chosen"), with a
  fake Riot (ladders, match lists, Riot-shaped matches and timelines) and a fake app (its state, and
  every request checked against the route's own strict schemas): off, nothing is made or asked; on,
  one window per platform with its weighted counts, the ladder sizes measured once a patch, the
  augment names once a patch, the team's own accounts never drawn or counted; a refused key stops
  every host; a platform whose ladder answers 4xx is skipped; time running out keeps only complete
  draws; and neither a request nor a log line carries a PUUID, a Riot ID or a match id.
*/

const SECRET = "collector-test-secret";
const ENV = { GLOBAL_BUILDS_COLLECTION: "on", RIOT_API_KEY: "RGAPI-00000000-0000-0000-0000-000000000000", APP_URL: "https://uniiverse.example", CRON_SECRET: SECRET } as unknown as NodeJS.ProcessEnv;
const START = Date.UTC(2026, 11, 2, 3, 17);
const MEMBER = "gb-member-0001";
const PAGE_SIZE = 200;

/** Every stratum of a platform's frame (every tier, Iron IV to Challenger: 31) with `players` in those named ("GOLD II", "MASTER I") and none elsewhere, as stored. */
function strata(platform: string, players: Partial<Record<string, number>>) {
  return LADDER_STRATA.map(({ tier, division }) => {
    const n = players[`${tier} ${division}`] ?? 0;
    return { platform, tier, division, players: n, pages: Math.ceil(n / PAGE_SIZE), readAt: new Date(START - 86_400_000).toISOString() };
  });
}

interface World {
  clock: { t: number };
  ladders: Map<string, number>;
  calls: string[];
  posts: unknown[];
  logs: string[];
  /** platform → error for its ladder pages. */
  ladderError?: Map<string, RiotApiError>;
  /** Throw this after this many requests (of those `only` counts, every one without it). */
  failAfter?: { n: number; error: unknown; only?: (what: string) => boolean };
  /** The matches' game version (the test matches' default: 16.23). */
  version?: string;
  /** Every player's match lists hold the same games (so draws of players in different rank groups reach the same game). */
  shared?: boolean;
  /** The normal list holds a Draft game (queue 400) on Summoner's Rift too. */
  draft?: boolean;
}

function world(over: Partial<World> = {}): World {
  const ladders = new Map<string, number>([
    ["euw1 DIAMOND II", 450],
    ["euw1 MASTER I", 120],
    ["kr DIAMOND II", 300],
    ["na1 GOLD I", 90],
    ["oc1 SILVER IV", 40],
  ]);
  return { clock: { t: START }, ladders, calls: [], posts: [], logs: [], ...over };
}

/** A player's games: three Ranked Solo/Duo games, and an Arena game and an ARAM game in the normal list (with `draft`, a Draft game besides); the member plays as Rakan (497) in the first ranked game of each Diamond II player, with Smolder (901) in that game only. */
function gamesOf(puuid: string, type: string, w?: World): string[] {
  const tag = w?.shared ? "shared" : puuid.replace(/[^a-z0-9]/gi, "").slice(-12);
  return type === "ranked" ? [1, 2, 3].map((i) => `TEST_R${tag}${i}`) : [`TEST_A${tag}`, `TEST_M${tag}`, ...(w?.draft ? [`TEST_D${tag}`] : [])];
}
function owner(id: string): string {
  return id;
}
function buildMatch(id: string, gameVersion?: string): { match: RiotMatch; timeline: RiotMatchTimeline } {
  const kind = id[5];
  if (kind === "M") {
    const seats: SeatScript[] = [{ puuid: `gb-${id}-0`, championId: 86, win: true }];
    return { match: riotMatch({ matchId: id, queueId: 450, mapId: 12, gameMode: "ARAM", gameVersion, seats }), timeline: riotTimeline(id, seats) };
  }
  if (kind === "A") {
    const seats: SeatScript[] = Array.from({ length: 16 }, (_, i) => ({ puuid: `gb-${id}-${i}`, championId: [86, 222, 103, 412, 122, 254, 69, 51, 89, 64, 157, 236, 498, 432, 81, 875][i]!, win: i < 6, augments: [1205, 2087], items: [223031], subteam: Math.floor(i / 2) + 1, placement: Math.floor(i / 2) + 1, purchases: [[20_000, 223006], [100_000, 223031]], skills: SKILLS_QEW.slice(0, 16) }));
    return { match: riotMatch({ matchId: id, queueId: 1700, mapId: 30, gameMode: "CHERRY", gameDuration: 1_200, gameVersion, seats }), timeline: riotTimeline(id, seats) };
  }
  const positions = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"];
  if (kind === "D") {
    // A normal list's Draft game on Summoner's Rift: Ranked Solo/Duo alone counts there since 1 Dec 2026.
    const seats: SeatScript[] = Array.from({ length: 10 }, (_, i) => ({ puuid: `gb-${id}-${i}`, championId: 39, teamPosition: positions[i % 5], win: i < 5, skills: SKILLS_QEW }));
    return { match: riotMatch({ matchId: id, queueId: 400, mapId: 11, gameMode: "CLASSIC", gameVersion, seats }), timeline: riotTimeline(id, seats) };
  }
  const member = id.includes("DIAMONDII") && !id.includes("DIAMONDIII") && id.endsWith("1");
  const seats: SeatScript[] = Array.from({ length: 10 }, (_, i) => ({
    puuid: i === 9 ? (member ? MEMBER : `gb-${id}-${i}`) : `gb-${id}-${i}`,
    championId: i === 9 ? (member ? 497 : 223) : [member ? 901 : 86, 64, 103, 222, 412, 122, 254, 69, 51][i]!,
    teamPosition: positions[i % 5],
    win: i < 5,
    purchases: i === 3 ? MARKSMAN_PURCHASES : [[15_000, 1055], [700_000, 6672], [1_300_000, 3031], [1_700_000, 3072]],
    skills: SKILLS_QEW,
  }));
  return { match: riotMatch({ matchId: id, queueId: 420, mapId: 11, gameMode: "CLASSIC", gameVersion, seats }), timeline: riotTimeline(id, seats) };
}

function fakeRiot(w: World): CollectorRiot {
  const byHost: Record<string, number> = {};
  let counted = 0;
  const take = (host: string, what: string) => {
    w.calls.push(what);
    byHost[host] = (byHost[host] ?? 0) + 1;
    w.clock.t += 300;
    if (w.failAfter && (!w.failAfter.only || w.failAfter.only(what))) counted += 1;
    if (w.failAfter && counted > w.failAfter.n) throw w.failAfter.error;
  };
  return {
    async ladderEntries(platform: string, tier: LadderTier, division: LadderDivision, page: number) {
      take(platform, `ladder ${platform} ${tier} ${division} ${page}`);
      const err = w.ladderError?.get(platform);
      if (err) throw err;
      const n = w.ladders.get(`${platform} ${tier} ${division}`) ?? 0;
      const from = (page - 1) * PAGE_SIZE;
      const players = Array.from({ length: Math.max(0, Math.min(PAGE_SIZE, n - from)) }, (_, i) => ({ puuid: `gb-${platform}-${tier}-${division}-${from + i}` }));
      // The member is on euw1's Diamond II ladder, first page (where it has players).
      if (platform === "euw1" && tier === "DIAMOND" && division === "II" && page === 1 && players.length) players[0] = { puuid: MEMBER };
      return players;
    },
    async matchIds(platform, puuid, o) {
      take(platform === "kr" ? "asia" : platform === "na1" ? "americas" : platform === "oc1" ? "sea" : "europe", `ids ${o.type}`);
      if (puuid === MEMBER) throw new Error("the member was drawn");
      expect(o.endTime - o.startTime).toBeLessThanOrEqual(24 * 3600);
      // The ranked list of Ranked Solo/Duo alone (queue 420), the normal list with no queue (1 Dec 2026).
      expect(o.queue).toBe(o.type === "ranked" ? 420 : null);
      return gamesOf(owner(puuid), o.type, w);
    },
    async match(_platform, id) {
      take("region", "match");
      return buildMatch(id, w.version).match;
    },
    async timeline(_platform, id) {
      take("region", buildMatch(id, w.version).match.info.participants.some((p) => p.puuid === MEMBER) ? "timeline of a member's game" : "timeline");
      return buildMatch(id, w.version).timeline;
    },
    requestsByHost: () => ({ ...byHost }),
  };
}

function state(over: Partial<CollectorState> = {}): CollectorState {
  return {
    ok: true,
    collection: { open: true, off: [] },
    currentPatch: "16.23",
    previousPatch: "16.22",
    cursors: {},
    population: [...strata("euw1", { "DIAMOND II": 450, "MASTER I": 120 }), ...strata("kr", { "DIAMOND II": 300 }), ...strata("na1", { "GOLD I": 90 }), ...strata("oc1", { "SILVER IV": 40 }), ...GLOBAL_PLATFORMS.filter((p) => !["euw1", "kr", "na1", "oc1"].includes(p)).flatMap((p) => strata(p, {}))],
    names: 0,
    storage: { bytes: 1_000, maxBytes: 60 * 1024 * 1024, diskBytes: 8_192 },
    exclude: [excludeToken(SECRET, MEMBER)],
    keyToken: riotKeyToken(SECRET, ENV.RIOT_API_KEY),
    ...over,
  };
}

function fakeApp(w: World, s: CollectorState): CollectorApp {
  return {
    state: async () => s,
    post: async (body: unknown) => {
      const json = typeof body === "string" ? JSON.parse(body) : body;
      // Every request the collector sends passes the route's own strict schemas.
      const parsed = ingestSchema.safeParse(json);
      if (!parsed.success) throw new Error(`a request the route would refuse: ${parsed.error.issues[0]?.path.join(".")} ${parsed.error.issues[0]?.message}`);
      w.posts.push(json);
      return { status: 200, outcome: "counted" };
    },
  };
}

const items = itemClassesByMap(ITEM_JSON);
const ranks = skillRanksFrom(CHAMPION_FULL_JSON);
const statics = (): StaticReader => ({ patch: async (p: string) => (p === "16.23" ? { items, ranks } : { items: null, ranks: null }), augments: async () => [{ id: 1205, name: "ADAPt", rarity: "silver" }] });

function deps(w: World, over: Partial<CollectorDeps> = {}, s: CollectorState = state()): CollectorDeps {
  return { env: ENV, registered: true, riot: () => fakeRiot(w), app: () => fakeApp(w, s), statics, log: (l) => w.logs.push(l), now: () => w.clock.t, seed: "test-seed", runMs: 10 * 60_000, ...over };
}

const windows = (w: World) => w.posts.filter((p) => (p as { kind: string }).kind === "window") as Array<{ platform: string; cursor: string | null; start: string; end: string; rows: Array<{ champion: number; category: string; n: number; w: number; kinds: Record<string, unknown[]> }>; totals: Array<{ category: string; n: number; w: number; tiers: string[] }> }>;
const noIdentifiers = (w: World) => {
  const text = JSON.stringify([w.posts, w.logs]);
  expect(text).not.toMatch(/gb-|TEST_|Name\d|#TEST|RGAPI|collector-test-secret/);
};

describe("the collector, switched off", () => {
  it("prints one line of reasons and makes no client, asks the app nothing", async () => {
    const w = world();
    const riot = vi.fn();
    const app = vi.fn();
    const s = await runCollector({ ...deps(w), registered: false, riot, app });
    expect(s).toMatchObject({ collection: "off", off: ["not-registered"] });
    expect(riot).not.toHaveBeenCalled();
    expect(app).not.toHaveBeenCalled();
    expect(w.logs).toEqual(["global-builds: off (not-registered); no Riot request made, nothing sent"]);
    // In this build the code switch is off, whatever the environment says.
    expect((await runCollector({ ...deps(w), registered: undefined, riot, app })).off).toEqual(["not-registered"]);
    expect((await runCollector({ ...deps(w), env: { ...ENV, RIOT_API_KEY: "" }, riot, app })).off).toEqual(["no-key"]);
    expect((await runCollector({ ...deps(w), env: { ...ENV, GLOBAL_BUILDS_COLLECTION: "true" }, riot, app })).off).toEqual(["switch-off"]);
    expect(riot).not.toHaveBeenCalled();
    expect(w.calls).toEqual([]);
  });

  it("exits 0 from main with every switch off (the dry run)", async () => {
    const lines: string[] = [];
    expect(await main({} as NodeJS.ProcessEnv, (l) => lines.push(l))).toBe(0);
    expect(lines).toEqual(["global-builds: off (not-registered, switch-off, no-key, no-app-url, no-cron-secret); no Riot request made, nothing sent"]);
  });
});

describe("the collector, switched on (the test's switch)", () => {
  it("sends one window per platform with players, from a day ending an hour ago, with weighted counts the route accepts", async () => {
    const w = world();
    const summary = await runCollector(deps(w));
    const sent = windows(w);
    expect(sent.map((x) => x.platform).sort()).toEqual(["euw1", "kr", "na1", "oc1"]);
    for (const x of sent) {
      expect(x.cursor).toBeNull();
      expect(Date.parse(x.end)).toBe(START - 3_600_000);
      expect(Date.parse(x.start)).toBe(START - 25 * 3_600_000);
      expect(x.rows.length).toBeGreaterThan(0);
      expect(x.rows.every((r) => r.w > 0 && r.n >= 1)).toBe(true);
    }
    const euw = sent.find((x) => x.platform === "euw1")!;
    // Changed 1 Dec 2026 (the owner's request: ARAM in the builds): the normal list's ARAM games, fetched as before, are counted now in their own rows and totals, beside Summoner's Rift's and Arena's.
    // And the same day (rank groups): Summoner's Rift's totals per rank group of the drawn players (euw1's Diamond II and Master), ARAM's and Arena's "all".
    expect(euw.totals.map((t) => `${t.category} ${(t as { group?: string }).group}`).sort()).toEqual(["aram all", "arena all", "rift all", "rift emerald-diamond", "rift master-plus"]);
    expect(euw.totals.find((t) => (t as { group?: string }).group === "master-plus")!.tiers).toEqual(["MASTER"]);
    expect(new Set(euw.rows.map((r) => r.category))).toEqual(new Set(["rift", "arena", "aram"]));
    expect(euw.rows.filter((r) => r.category === "aram").every((r) => (r as { role?: string }).role === "all")).toBe(true);
    expect(summary.windows.every((x) => x.outcome === "counted" && x.draws > 0 && x.aram > 0 && x.aram <= x.games)).toBe(true);
    expect(w.logs.some((l) => /^global-builds: euw1: 24 h window, \d+ draws, \d+ games \(Summoner's Rift \d+, Arena \d+, ARAM [1-9]\d*\): counted$/.test(l))).toBe(true);
    expect(summary).toMatchObject({ collection: "on", patch: "16.23", keyRefused: false, skipped: { platforms: 0 } });
    // Arena's names once a patch, before the windows.
    expect(w.posts[0]).toEqual({ kind: "names", patch: "16.23", names: [{ id: 1205, name: "ADAPt", rarity: "silver" }] });
    noIdentifiers(w);
  });

  // Changed 30 Nov 2026 (review security-2): a game a member played in is left out whole (its other seats were counted), so "the team's own games play no part" is true.
  it("never draws or counts the team's own accounts, nor any game they played in", async () => {
    const w = world();
    await runCollector(deps(w));
    // The fake Riot throws if the member's list is asked for: the run went on, so it never was; no seat of theirs (Rakan) is counted, nor any other seat of their games (Smolder plays only there).
    const rows = windows(w).flatMap((x) => x.rows);
    expect(rows.some((r) => r.champion === 497 || r.champion === 901)).toBe(false);
    // Their games were reached (fetched) and dropped before their timelines were asked for; other games' seats are counted.
    expect(w.calls.filter((c) => c === "match").length).toBeGreaterThan(w.calls.filter((c) => c === "timeline").length);
    expect(w.calls).not.toContain("timeline of a member's game");
    expect(rows.some((r) => r.category === "rift" && r.champion === 86)).toBe(true);
  });

  it("weighs each game by its draw: a game reached by two draws is one observation with both weights", async () => {
    const w = world({ ladders: new Map([["oc1 DIAMOND IV", 1]]) });
    const s = state({ population: GLOBAL_PLATFORMS.flatMap((p) => strata(p, p === "oc1" ? { "DIAMOND IV": 1 } : {})) });
    await runCollector(deps(w, {}, s));
    const [x] = windows(w);
    // One player, three ranked games of which two are fetched each draw: at most three distinct games' seats.
    const top = x!.rows.filter((r) => r.category === "rift" && r.champion === 86);
    expect(top).toHaveLength(1);
    expect(top[0]!.n).toBeLessThanOrEqual(3);
    // Each game's weight is the ladder's one player times found over fetched (3/2), over the window's draws, summed over the draws that reached it: Σw over the three games is 3, the list's games.
    const rift = x!.totals.find((t) => t.category === "rift")!;
    expect(rift.w).toBeCloseTo(3, 6);
    const arena = x!.totals.find((t) => t.category === "arena")!;
    // The normal list holds an Arena and an ARAM game, both fetched: each game's weight is 1, each in its own category's totals.
    expect(arena).toMatchObject({ n: 1 });
    expect(arena.w).toBeCloseTo(1, 6);
    const aram = x!.totals.find((t) => t.category === "aram")!;
    expect(aram).toMatchObject({ n: 1 });
    expect(aram.w).toBeCloseTo(1, 6);
    expect(x!.rows.filter((r) => r.category === "aram")).toEqual([expect.objectContaining({ champion: 86, n: 1 })]);
  });

  // Changed 1 Dec 2026 (every rank): from 30 Nov the frame was Diamond IV to Challenger (7 strata).
  it("measures a platform's ladder sizes once a patch, by doubling then halving, and posts them: the frame's 31 strata, Iron IV to Challenger", async () => {
    const w = world();
    const s = state({ population: state().population.filter((p) => p.platform !== "euw1") });
    await runCollector(deps(w, {}, s));
    const pop = w.posts.find((p) => (p as { kind: string }).kind === "population") as { patch: string; strata: Array<{ platform: string; tier: string; division: string; players: number; pages: number }> };
    expect(pop.patch).toBe("16.23");
    expect(pop.strata).toHaveLength(31);
    expect(pop.strata.map((x) => `${x.tier} ${x.division}`)).toEqual(LADDER_STRATA.map((x) => `${x.tier} ${x.division}`));
    expect(pop.strata.slice(0, 2).map((x) => `${x.tier} ${x.division}`)).toEqual(["IRON IV", "IRON III"]);
    expect(pop.strata.find((x) => x.tier === "DIAMOND" && x.division === "II")).toEqual({ platform: "euw1", tier: "DIAMOND", division: "II", players: 450, pages: 3 });
    expect(pop.strata.find((x) => x.tier === "MASTER" && x.division === "I")).toMatchObject({ players: 120, pages: 1 });
    expect(pop.strata.filter((x) => x.players === 0)).toHaveLength(29);
    // Every stratum of euw1's ladder was asked for, the lowest included.
    const asked = new Set(w.calls.filter((c) => c.startsWith("ladder euw1 ")).map((c) => c.split(" ").slice(2, 4).join(" ")));
    expect(LADDER_STRATA.every((x) => asked.has(`${x.tier} ${x.division}`))).toBe(true);
    // The measured platform is sampled too.
    expect(windows(w).map((x) => x.platform)).toContain("euw1");
  });

  // Changed 1 Dec 2026 (every rank): from 30 Nov this held a stored stratum below the floor (Diamond) out of the draws.
  it("never draws a stored stratum that is not one of the ladder's (Master II), and measures a platform whose frame is not complete as stored", async () => {
    const w = world({ ladders: new Map([["euw1 GOLD II", 4_000], ["euw1 SILVER I", 4_000], ["euw1 DIAMOND II", 450], ["kr GOLD II", 4_000], ["kr DIAMOND II", 300]]) });
    const masterII = (platform: string) => ({ ...strata(platform, {})[0]!, tier: "MASTER", division: "II", players: 50_000, pages: 250 });
    const s = state({
      population: [
        // euw1: the whole frame stored, and a Master II row with more players than the rest together.
        ...strata("euw1", { "GOLD II": 4_000, "SILVER I": 4_000, "DIAMOND II": 450 }),
        masterII("euw1"),
        // kr: Diamond and above missing (24 of the 31 stored, and Master II besides): measured, its missing strata only.
        ...strata("kr", { "GOLD II": 4_000 }).filter((x) => !["DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"].includes(x.tier)),
        masterII("kr"),
        ...GLOBAL_PLATFORMS.filter((p) => !["euw1", "kr"].includes(p)).flatMap((p) => strata(p, {})),
      ],
    });
    await runCollector(deps(w, {}, s));
    const ladderCalls = w.calls.filter((c) => c.startsWith("ladder "));
    const pops = w.posts.filter((p) => (p as { kind: string }).kind === "population") as Array<{ strata: Array<{ platform: string; tier: string; division: string; players: number }> }>;
    expect(ladderCalls.length).toBeGreaterThan(0);
    expect(ladderCalls.filter((c) => / MASTER II /.test(c))).toEqual([]);
    // euw1's frame was complete as stored: checked (each stratum's stored last page and the one after it; page 1 of an empty one), not measured again. kr's 7 missing strata were measured, and its 31 posted.
    expect(ladderCalls.filter((c) => c.startsWith("ladder euw1 GOLD II ")).slice(0, 2)).toEqual(["ladder euw1 GOLD II 20", "ladder euw1 GOLD II 21"]);
    expect(pops.length).toBe(1);
    expect(ladderCalls.filter((c) => c.startsWith("ladder euw1 IRON IV "))).toEqual(["ladder euw1 IRON IV 1"]);
    expect(pops.flatMap((p) => p.strata.map((x) => x.platform))).not.toContain("euw1");
    expect(pops.flatMap((p) => p.strata.filter((x) => x.platform === "kr").map((x) => `${x.tier} ${x.division}`))).toEqual(LADDER_STRATA.map((x) => `${x.tier} ${x.division}`));
    const high = LADDER_STRATA.filter((x) => ["DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"].includes(x.tier));
    expect(high.every((x) => ladderCalls.includes(`ladder kr ${x.tier} ${x.division} 1`))).toBe(true);
    expect(ladderCalls.some((c) => c.startsWith("ladder kr IRON ") || c.startsWith("ladder kr BRONZE "))).toBe(false);
    // Both platforms were sampled, from their lower tiers too, and every window's totals name only ladder tiers.
    const sent = windows(w);
    expect(sent.map((x) => x.platform).sort()).toEqual(["euw1", "kr"]);
    const tiers = sent.flatMap((x) => x.totals.flatMap((t) => t.tiers));
    expect(tiers).toEqual(expect.arrayContaining(["GOLD", "SILVER"]));
    expect(tiers.every((t) => LADDER_STRATA.some((x) => x.tier === t))).toBe(true);
  });

  // Added 1 Dec 2026 (the window of three patches): the app keeps the current patch and the two before it.
  it("counts a game of the oldest patch the app keeps (oldestPatch: two before the current one), and from an app on an older commit only from the previous patch", async () => {
    const rowsOf = (w: World) => windows(w).flatMap((x) => x.rows as unknown as Array<{ patch: string }>);
    const w = world({ version: "16.21.712.6386" });
    await runCollector(deps(w, {}, state({ oldestPatch: "16.21" })));
    expect(rowsOf(w).length).toBeGreaterThan(0);
    expect(new Set(rowsOf(w).map((r) => r.patch))).toEqual(new Set(["16.21"]));
    // An app that sends no oldestPatch (on an older commit): the previous patch is the oldest, so a game of 16.21 counts nowhere.
    const old = world({ version: "16.21.712.6386" });
    await runCollector(deps(old, {}, state()));
    expect(windows(old).length).toBeGreaterThan(0);
    expect(rowsOf(old)).toEqual([]);
    // And a game older than the oldest kept counts nowhere either.
    const older = world({ version: "16.20.712.6386" });
    await runCollector(deps(older, {}, state({ oldestPatch: "16.21" })));
    expect(rowsOf(older)).toEqual([]);
  });

  // Added 1 Dec 2026 (Summoner's Rift is Ranked Solo/Duo only): the ranked list is asked for queue 420; a normal list's Summoner's Rift game counts nowhere, its timeline never read.
  it("asks for the Ranked Solo/Duo list and the normal one, and counts no normal Summoner's Rift game", async () => {
    expect(MATCH_LISTS).toEqual([
      { type: "ranked", queue: 420 },
      { type: "normal", queue: null },
    ]);
    const w = world({ draft: true, ladders: new Map([["oc1 GOLD IV", 1]]) });
    const s = state({ population: GLOBAL_PLATFORMS.flatMap((p) => strata(p, p === "oc1" ? { "GOLD IV": 1 } : {})), names: 3 });
    await runCollector(deps(w, {}, s));
    const x = windows(w).find((y) => y.platform === "oc1");
    // The Draft game's champion (39) appears nowhere; its match was fetched when chosen, its timeline never.
    expect(x!.rows.some((r) => r.champion === 39)).toBe(false);
    expect(x!.rows.filter((r) => r.category === "rift").every((r) => (r as { group?: string }).group === "gold-platinum")).toBe(true);
    expect(w.calls.filter((c) => c === "match").length).toBeGreaterThan(w.calls.filter((c) => c === "timeline").length);
  });

  // Added 1 Dec 2026 (rank groups, Master and above drawn four times as often).
  it("adds each draw's weight to its drawn player's rank group: a game reached through two groups counts in each", async () => {
    const w = world({ shared: true, ladders: new Map([["oc1 GOLD IV", 1], ["oc1 MASTER I", 1]]) });
    const s = state({ population: GLOBAL_PLATFORMS.flatMap((p) => strata(p, p === "oc1" ? { "GOLD IV": 1, "MASTER I": 1 } : {})), names: 3 });
    const summary = await runCollector(deps(w, {}, s));
    const x = windows(w).find((y) => y.platform === "oc1");
    const riftAll = x!.totals.filter((t) => t.category === "rift") as unknown as Array<{ group: string; n: number; w: number; tiers: string[] }>;
    // Summoner's Rift's distinct games (fix round of 1 Dec 2026): the three shared games once, whichever groups reached them.
    const all = riftAll.find((t) => t.group === "all")!;
    expect(all.n).toBe(summary.windows.find((y) => y.platform === "oc1")!.rift);
    expect(all.n).toBeLessThan(riftAll.filter((t) => t.group !== "all").reduce((n, t) => n + t.n, 0));
    expect(all.w).toBeCloseTo(riftAll.filter((t) => t.group !== "all").reduce((w, t) => w + t.w, 0), 9);
    const rift = riftAll.filter((t) => t.group !== "all");
    expect(rift.map((t) => [t.group, t.tiers])).toEqual([
      ["gold-platinum", ["GOLD"]],
      ["master-plus", ["MASTER"]],
    ].sort((a, b) => rift.findIndex((t) => t.group === a[0]) - rift.findIndex((t) => t.group === b[0])));
    // The same three games in both groups' totals (one game reached through both counts in each); each group's weights estimate its own players' three games.
    const games = summary.windows.find((y) => y.platform === "oc1")!.rift;
    expect(rift.every((t) => t.n <= games)).toBe(true);
    // ARAM and Arena have no groups: one total each, "all".
    expect(x!.totals.filter((t) => t.category !== "rift").map((t) => (t as { group?: string }).group)).toEqual(["all", "all"]);
    // Master and above drawn about four times as often as Gold (shares 1:4 for one player each).
    const pages = w.calls.filter((c) => /^ladder oc1 (GOLD IV|MASTER I) 1$/.test(c));
    const master = pages.filter((c) => c.includes("MASTER")).length;
    expect(master / pages.length).toBeGreaterThan(0.6);
  });

  // Added 1 Dec 2026: a new season's ladders grow for days after the reset, and the sizes were measured once a patch.
  it("checks each stored stratum every run and measures again only those whose page count changed", async () => {
    const w = world({ ladders: new Map([["euw1 GOLD II", 4_600], ["euw1 SILVER I", 4_000], ["euw1 MASTER I", 150]]) });
    const s = state({ population: [...strata("euw1", { "GOLD II": 4_000, "SILVER I": 4_000, "MASTER I": 120 }), ...GLOBAL_PLATFORMS.filter((p) => p !== "euw1").flatMap((p) => strata(p, {}))], names: 3 });
    const summary = await runCollector(deps(w, {}, s));
    const pop = w.posts.find((p) => (p as { kind: string }).kind === "population") as { strata: Array<{ tier: string; division: string; players: number; pages: number }> };
    // Gold II grew by three pages: measured again; Master I (one page) took its page's players; Silver I unchanged.
    expect(pop.strata).toHaveLength(31);
    expect(pop.strata.find((x) => x.tier === "GOLD" && x.division === "II")).toMatchObject({ players: 4_600, pages: 23 });
    expect(pop.strata.find((x) => x.tier === "MASTER")).toMatchObject({ players: 150, pages: 1 });
    expect(pop.strata.find((x) => x.tier === "SILVER" && x.division === "I")).toMatchObject({ players: 4_000, pages: 20 });
    expect(w.calls.filter((c) => c.startsWith("ladder euw1 SILVER I ")).slice(0, 2)).toEqual(["ladder euw1 SILVER I 20", "ladder euw1 SILVER I 21"]);
    expect(summary.population).toMatchObject({ platforms: 1, strata: 2 });
    expect(w.logs.some((l) => /^global-builds: euw1: ladder sizes on patch 16\.23 checked, 2 strata measured again \(\d+ players in 3 strata\): counted$/.test(l))).toBe(true);
    // The other platforms, unchanged, post nothing.
    expect(w.posts.filter((p) => (p as { kind: string }).kind === "population")).toHaveLength(1);
  });

  it("checks a stored stratum in two requests (one for an empty one), measuring only on a change", async () => {
    const ladder = (n: number) => {
      const asked: number[] = [];
      return { asked, riot: { ladderEntries: async (_p: string, _t: LadderTier, _d: LadderDivision, page: number) => (asked.push(page), Array.from({ length: Math.max(0, Math.min(PAGE_SIZE, n - (page - 1) * PAGE_SIZE)) }, () => ({ puuid: "x" }))) } };
    };
    const same = ladder(4_000);
    expect(await ladderRecheck(same.riot, "euw1", "GOLD", "II", { players: 4_000, pages: 20 })).toBeNull();
    expect(same.asked).toEqual([20, 21]);
    // Within the last page of a longer stratum: left as measured.
    const within = ladder(3_950);
    expect(await ladderRecheck(within.riot, "euw1", "GOLD", "II", { players: 4_000, pages: 20 })).toBeNull();
    // Shrunk by a page, grown by a page, an empty one filled: measured again.
    expect(await ladderRecheck(ladder(3_700).riot, "euw1", "GOLD", "II", { players: 4_000, pages: 20 })).toEqual({ players: 3_700, pages: 19 });
    expect(await ladderRecheck(ladder(4_100).riot, "euw1", "GOLD", "II", { players: 4_000, pages: 20 })).toEqual({ players: 4_100, pages: 21 });
    const empty = ladder(0);
    expect(await ladderRecheck(empty.riot, "oc1", "CHALLENGER", "I", { players: 0, pages: 0 })).toBeNull();
    expect(empty.asked).toEqual([1]);
    expect(await ladderRecheck(ladder(30).riot, "oc1", "CHALLENGER", "I", { players: 0, pages: 0 })).toEqual({ players: 30, pages: 1 });
    // One page: its players read.
    expect(await ladderRecheck(ladder(130).riot, "oc1", "MASTER", "I", { players: 120, pages: 1 })).toEqual({ players: 130, pages: 1 });
  });

  it("finds a ladder's size in a few requests whatever its length", async () => {
    for (const n of [0, 1, 199, 200, 201, 4_000, 123_457]) {
      let requests = 0;
      const riot = { ladderEntries: async (_p: string, _t: LadderTier, _d: LadderDivision, page: number) => (requests++, Array.from({ length: Math.max(0, Math.min(PAGE_SIZE, n - (page - 1) * PAGE_SIZE)) }, () => ({ puuid: "x" }))) };
      expect(await ladderSize(riot, "euw1", "DIAMOND", "II")).toEqual({ players: n, pages: Math.ceil(n / PAGE_SIZE) });
      expect(requests).toBeLessThanOrEqual(2 * Math.ceil(Math.log2(Math.max(2, n / PAGE_SIZE))) + 3);
    }
  });

  it("reads each platform's window from its cursor", async () => {
    const w = world();
    const cursor = new Date(START - 10 * 3_600_000).toISOString();
    await runCollector(deps(w, {}, state({ cursors: { euw1: cursor } })));
    const euw = windows(w).find((x) => x.platform === "euw1")!;
    expect(euw).toMatchObject({ cursor, start: cursor, end: new Date(START - 3_600_000).toISOString() });
    // A cursor an hour ago or later: nothing to read.
    const w2 = world();
    await runCollector(deps(w2, {}, state({ cursors: { euw1: new Date(START - 1_800_000).toISOString() } })));
    expect(windows(w2).map((x) => x.platform)).not.toContain("euw1");
  });

  it("stops every host on a refused key, sending no window, and says so", async () => {
    const w = world({ ladderError: new Map([["euw1", new RiotApiError("Riot API 403 on /lol/league-exp/v4/entries/RANKED_SOLO_5x5/DIAMOND/II", 403, false)]]) });
    const summary = await runCollector(deps(w));
    expect(summary.keyRefused).toBe(true);
    expect(windows(w).filter((x) => x.platform === "euw1")).toEqual([]);
    expect(w.logs.some((l) => l.startsWith("::warning::global-builds: Riot refused the key"))).toBe(true);
    expect(w.logs.join("\n")).not.toContain("/lol/");
    // main fails the run (GitHub emails the owner), in words with no identifier. Changed 30 Nov 2026 (review ops-2): it exited 0.
    const w2 = world({ ladderError: new Map([["kr", new RiotApiError("x", 401, false)]]) });
    expect(await main(ENV, (l) => w2.logs.push(l), { ...deps(w2) })).toBe(1);
    expect(w2.logs.at(-1)).toBe("::error::global-builds: Riot refused the key; nothing more was read");
  });

  it("skips a platform whose ladder answers 4xx, and goes on with the others", async () => {
    const w = world({ ladderError: new Map([["kr", new RiotApiError("Riot API 404 on /lol/league-exp/v4/entries", 404, false)]]) });
    const s = state({ population: state().population.filter((p) => p.platform !== "kr") });
    const summary = await runCollector(deps(w, {}, s));
    expect(summary.skipped.platforms).toBe(1);
    expect(windows(w).map((x) => x.platform).sort()).toEqual(["euw1", "na1", "oc1"]);
    expect(w.logs.some((l) => l === "global-builds: kr: ladder answered Riot 404; platform skipped this run")).toBe(true);
  });

  it("keeps only complete draws when time runs out mid-draw", async () => {
    // Counting euw1's own requests only (the other platforms, with no players, are only checked): its ladder check is 32 (31 strata, Diamond II's last page and the next).
    const w = world({ ladders: new Map([["euw1 DIAMOND II", 450]]), failAfter: { n: 32 + 12, error: new RiotDeadlineError("europe", "waiting for Riot's rate limits"), only: (what) => !what.startsWith("ladder ") || what.startsWith("ladder euw1 ") } });
    const s = state({ population: GLOBAL_PLATFORMS.flatMap((p) => strata(p, p === "euw1" ? { "DIAMOND II": 450 } : {})), names: 3 });
    const summary = await runCollector(deps(w, {}, s));
    const report = summary.windows.find((x) => x.platform === "euw1")!;
    // The first draw is 11 requests (a ladder page, two lists, two Summoner's Rift games, an Arena game and an ARAM game, each with its timeline); the second dies on the 13th: one complete draw.
    expect(report.draws).toBe(1);
    expect(windows(w)).toHaveLength(1);
  });

  it("says so and reads nothing when the app takes no writes or cannot be read", async () => {
    const w = world();
    expect(await runCollector(deps(w, {}, state({ collection: { open: false, off: ["not-registered"] } })))).toMatchObject({ collection: "on", windows: [] });
    expect(w.calls).toEqual([]);
    const w2 = world();
    const failing: CollectorApp = { state: async () => Promise.reject(new TypeError("fetch failed for https://uniiverse.example")), post: async () => ({ status: 0, outcome: null }) };
    expect(await runCollector(deps(w2, { app: () => failing }))).toMatchObject({ windows: [] });
    expect(w2.logs).toEqual(["global-builds: the app's state could not be read (TypeError); nothing collected"]);
  });

  // Added 30 Nov 2026 (review ops-2, security-1): a run that cannot reach the app, or whose windows the app refuses, failed silently with exit 0.
  it("fails the run, with the app's answer and no identifier, when the state cannot be read", async () => {
    for (const status of [401, 403, 0]) {
      const w = world();
      const denied: CollectorApp = { state: async () => Promise.reject(new AppError(status)), post: async () => ({ status: 0, outcome: null }) };
      expect(await main(ENV, (l) => w.logs.push(l), deps(w, { app: () => denied }))).toBe(1);
      expect(w.logs).toEqual([`global-builds: the app's state could not be read (answer ${status}); nothing collected`, `::error::global-builds: the app's state could not be read (answer ${status})`]);
      expect(w.calls).toEqual([]);
    }
  });

  it("fails the run when the app refuses the windows sent, and passes when it counts them or another run did", async () => {
    for (const [answer, code] of [[{ status: 400, outcome: "refused" }, 1], [{ status: 507, outcome: "storage cap" }, 1], [{ status: 0, outcome: null }, 1], [{ status: 404, outcome: null }, 1], [{ status: 200, outcome: "counted" }, 0], [{ status: 200, outcome: "already counted" }, 0], [{ status: 409, outcome: "taken" }, 0]] as const) {
      const w = world();
      const app: CollectorApp = { state: async () => state({ names: 3 }), post: async () => answer };
      const lines: string[] = [];
      expect(await main(ENV, (l) => lines.push(l), deps(w, { app: () => app, log: (l) => lines.push(l) })), JSON.stringify(answer)).toBe(code);
      if (code === 1) expect(lines.at(-1)).toMatch(/^::error::global-builds: the app took 0 of 4 windows sent \((refused|storage cap|answer 0|answer 404)\)$/);
      else expect(lines.some((l) => l.startsWith("::error::"))).toBe(false);
    }
  });

  // Added 30 Nov 2026 (review integrity-cap-latch): a run at the cap spent its 100 minutes for nothing.
  it("reads nothing from Riot when the app's tables are at their storage cap, and fails the run", async () => {
    const w = world();
    const full = state({ storage: { bytes: 60 * 1024 * 1024, maxBytes: 60 * 1024 * 1024, diskBytes: 70 * 1024 * 1024 } });
    expect(await main(ENV, (l) => w.logs.push(l), deps(w, {}, full))).toBe(1);
    expect(w.calls).toEqual([]);
    expect(w.posts).toEqual([]);
    expect(w.logs).toEqual(["global-builds: the app's tables are at their storage cap (60 of 60 MB); no Riot request made", "::error::global-builds: the app's tables are at their storage cap"]);
  });

  // Added 30 Nov 2026 (review security-3): with another Riot application's key no member's PUUID would match, and members would be drawn and counted.
  it("reads nothing from Riot when the runner's key is not the app's, and fails the run", async () => {
    for (const keyToken of [riotKeyToken(SECRET, "RGAPI-11111111-1111-1111-1111-111111111111"), null]) {
      const w = world();
      const riot = vi.fn(() => fakeRiot(w));
      expect(await main(ENV, (l) => w.logs.push(l), deps(w, { riot }, state({ keyToken })))).toBe(1);
      expect(riot).not.toHaveBeenCalled();
      expect(w.calls).toEqual([]);
      expect(w.posts).toEqual([]);
      expect(w.logs).toEqual(["global-builds: the runner's Riot key is not the app's: members could not be left out; no Riot request made, nothing collected", "::error::global-builds: the runner's Riot key is not the app's (set the RIOT_API_KEY secret to Vercel's key)"]);
      noIdentifiers(w);
    }
    // The same key, quoted or with spaces as a secret may hold it, is the same key.
    const w = world();
    expect(await main({ ...ENV, RIOT_API_KEY: ` "${ENV.RIOT_API_KEY}" ` } as NodeJS.ProcessEnv, (l) => w.logs.push(l), deps(w, { env: { ...ENV, RIOT_API_KEY: ` "${ENV.RIOT_API_KEY}" ` } as NodeJS.ProcessEnv }))).toBe(0);
    expect(windows(w).length).toBe(4);
  });

  it("exits 1 from main on an unexpected error, naming no identifier", async () => {
    const w = world({ failAfter: { n: 3, error: new Error(`boom for gb-euw1-DIAMOND-II-0000000000000000000000000000000000000000000 in EUW1_7234567890`) } });
    const lines: string[] = [];
    expect(await main(ENV, (l) => lines.push(l), deps(w))).toBe(1);
    expect(lines.at(-1)).toMatch(/^::error::global-builds: failed unexpectedly: Error: boom for/);
    expect(lines.join("\n")).not.toMatch(/0000000000|EUW1_7234567890/);
  });
});

describe("a window's rows", () => {
  it("trim each kind to the bound given, keeping its total", () => {
    const observations = Array.from({ length: 300 }, (_, i) => ({ category: "rift" as const, champion: 222, role: "BOTTOM" as const, group: "all" as const, win: i % 2 === 0, weight: 1, timeline: true, values: { start: String(1000 + i) } }));
    const { rows, totals } = windowRows([{ category: "rift", patch: "16.23", group: "emerald-diamond", observations, base: 4, tiers: new Set<LadderTier>(["DIAMOND"]) }], 2, 50);
    expect(rows[0]!.kinds.start).toHaveLength(51);
    expect(rows[0]!.kinds.start![0]).toEqual(["", 300, 600, 1200, 300]);
    expect(rows[0]!.group).toBe("emerald-diamond");
    expect(totals).toEqual([
      { patch: "16.23", category: "rift", group: "emerald-diamond", n: 1, w: 2, tiers: ["DIAMOND"] },
      { patch: "16.23", category: "rift", group: "all", n: 1, w: 2, tiers: ["DIAMOND"] },
    ]);
  });

  // Added 1 Dec 2026 (rank groups): a game reached through players of two groups counts in each, each at its own draws' weight.
  it("put a game reached through two rank groups in each group's rows and totals", () => {
    const observations = [{ category: "rift" as const, champion: 222, role: "BOTTOM" as const, group: "all" as const, win: true, weight: 1, timeline: true, values: {} }];
    const game = { category: "rift" as const, patch: "16.23", observations };
    const other = { ...game, observations: [...observations], group: "gold-platinum" as const, base: 2, tiers: new Set<LadderTier>(["PLATINUM"]), game: 1 };
    const { rows, totals } = windowRows([{ ...game, group: "gold-platinum", base: 6, tiers: new Set<LadderTier>(["GOLD"]), game: 0 }, { ...game, group: "master-plus", base: 2, tiers: new Set<LadderTier>(["MASTER"]), game: 0 }, other], 2);
    expect(rows.map((r) => [r.group, r.n, r.w])).toEqual([
      ["gold-platinum", 2, 4],
      ["master-plus", 1, 1],
    ]);
    // Each group counts the game; Summoner's Rift's "all" counts it once (two distinct games), with every group's weights and tiers (fix round of 1 Dec 2026).
    expect(totals.map((t) => [t.group, t.n, t.w, [...t.tiers].sort()])).toEqual([
      ["gold-platinum", 2, 4, ["GOLD", "PLATINUM"]],
      ["all", 2, 5, ["GOLD", "MASTER", "PLATINUM"]],
      ["master-plus", 1, 1, ["MASTER"]],
    ]);
  });
});

describe("the collector's calls to the app", () => {
  it("sends the secret over HTTPS only, and only to the app's own route", async () => {
    expect(appBase("https://uniiverse.example/")).toBe("https://uniiverse.example");
    expect(appBase("http://uniiverse.example")).toBeNull();
    expect(appBase("http://localhost:3000")).toBe("http://localhost:3000");
    expect(appBase("javascript:alert(1)")).toBeNull();
    expect(appBase(undefined)).toBeNull();
    const seen: Array<{ url: string; auth: string | null }> = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      seen.push({ url, auth: new Headers(init?.headers).get("authorization") });
      return new Response(JSON.stringify({ ok: false, outcome: "taken" }), { status: 409 });
    });
    const app = appClient(ENV, { fetchImpl: fetchImpl as unknown as typeof fetch, retryMs: 0 });
    expect(await app.post({ kind: "names" })).toEqual({ status: 409, outcome: "taken" });
    expect(seen).toEqual([{ url: "https://uniiverse.example/api/global-builds", auth: `Bearer ${SECRET}` }]);
  });

  it("tries a write once more after a 5xx, and checks the state before using it", async () => {
    let n = 0;
    const fetchImpl = vi.fn(async () => (++n === 1 ? new Response("{}", { status: 502 }) : new Response(JSON.stringify({ ok: true, outcome: "already counted" }), { status: 200 })));
    expect(await appClient(ENV, { fetchImpl: fetchImpl as unknown as typeof fetch, retryMs: 0 }).post({})).toEqual({ status: 200, outcome: "already counted" });
    const bad = vi.fn(async () => new Response(JSON.stringify({ ...state(), exclude: ["not-a-digest"] }), { status: 200 }));
    await expect(appClient(ENV, { fetchImpl: bad as unknown as typeof fetch }).state()).rejects.toThrow("the app answered 200");
    const good = vi.fn(async () => new Response(JSON.stringify(state()), { status: 200 }));
    expect((await appClient(ENV, { fetchImpl: good as unknown as typeof fetch }).state()).currentPatch).toBe("16.23");
    // The oldest patch kept (1 Dec 2026), and an app that sends none (an older commit), both accepted; a bad one refused.
    const withOldest = vi.fn(async () => new Response(JSON.stringify(state({ oldestPatch: "16.21" })), { status: 200 }));
    expect((await appClient(ENV, { fetchImpl: withOldest as unknown as typeof fetch }).state()).oldestPatch).toBe("16.21");
    const badOldest = vi.fn(async () => new Response(JSON.stringify(state({ oldestPatch: "sixteen" })), { status: 200 }));
    await expect(appClient(ENV, { fetchImpl: badOldest as unknown as typeof fetch }).state()).rejects.toThrow("the app answered 200");
  });
});
