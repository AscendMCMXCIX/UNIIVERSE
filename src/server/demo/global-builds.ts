import { inArray } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { champions } from "@/server/db/schema";
import { getCurrentPatch, listPatchesDesc } from "@/server/repositories/champions";
import { recentPatches } from "@/domain/patch";
import { ALL_RANKS, countObservations, GLOBAL_PLATFORMS, orderedValue, RANK_GROUP_TIERS, RANK_GROUPS, trimKinds, WINDOW_PATCHES, type CollectedCategory, type GlobalBuildName, type GlobalBuildRow, type GlobalBuildTotals, type GlobalObservation, type GlobalRole, type RankGroup, type StoredRankGroup } from "@/domain/global-builds";
import { putGlobalBuilds } from "@/server/global-builds/store";

/*
  The in-memory demo's global builds (test data only, never on a deployment: bootstrap seeds them
  only on the in-memory demo, at every start, with no cookie), made the way the collector makes them:
  synthetic seats with the kinds' own values and unequal sampling weights, counted by the contract's
  own countObservations and trimmed as stored, Summoner's Rift's per rank group (each seat in one
  group, drawn by its own generator, so All ranks, the groups added up, holds the seats it held
  before the groups) with each group's totals of its own tiers, as the collector's would be. So Champion Intel's builds and runes can be
  built and tested while the real collection is switched off (docs/GLOBAL_BUILDS.md). Ids are the e2e Data
  Dragon version's (16.22.1: the items, runes and spells the team builds' demo uses); the current
  patch is the server's (16.22 for the browser tests), and the window's two before it (16.21, 16.20)
  hold counts too, stored per patch as the collector's are, so the page pools three patches.

  - Thresh: Summoner's Rift support with plenty of games on all three patches (the default role) and
    a minor bot-lane role (shown, small sample). His rune page is clearly ahead; his boots are close
    (Ionian Boots and Plated Steelcaps within a few points: not clear).
  - Leona: Summoner's Rift support, one dominant build.
  - Ahri: Summoner's Rift mid on the previous patch only (none on the current): shown, the window's
    patches pooled.
  - Cassiopeia: Summoner's Rift mid with about 50 games over the window: not enough games yet.
  - Rank groups: most champions' Summoner's Rift seats are about a third Iron–Silver, more than a
    third Gold–Platinum, a fifth Emerald–Diamond and the rest Master and above; Thresh shows in
    Gold–Platinum as Support alone (his bot lane has too few games there); Ahri is mostly
    Emerald–Diamond and Master and above, so Gold–Platinum has about 45 effective games of hers: "Not
    enough Gold–Platinum games yet".
  - Garen: Summoner's Rift top, and Arena (augments with their names).
  - Jinx: Summoner's Rift bottom, and Arena.
  - Arena is counted on the current and previous patches only (its source line: the last 2 patches,
    12 of 15 regions); Summoner's Rift on all three (the last 3 patches, every region).
  - ARAM (added 1 Dec 2026, the owner's request): Jinx with plenty of games on all three patches
    (her ARAM rune page differs from her Rift one, so the two are seen apart) and Garen with a small
    sample, both with win rates; ARAM counted on all three patches in every region (71,650 games).
    Its seats come from a generator of their own, so Summoner's Rift's and Arena's counts are as
    they were before ARAM was added. Thresh has none ("not collected yet").
  - Every other champion (Nasus among them): nothing counted, "not collected yet".
  ARAM: Mayhem has nothing, as always.
*/

/** A small seeded generator, so the demo's counts are the same on every start. */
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

type Pick<V> = ReadonlyArray<readonly [value: V, share: number]>;

/** The completed items in purchase order, with the chance to have finished each of the 4th, 5th and 6th. */
interface DemoItems {
  builds: Pick<readonly number[]>;
  /** Sixth items (after the build's five). */
  sixth: Pick<number>;
  /** The win rate of a seat on this build (by its first three items). */
  winRates: Readonly<Record<string, number>>;
}

/** Seats on the current patch, the one before it and the one before that (the window's three). */
interface Seats {
  current: number;
  previous: number;
  older: number;
}

interface RiftCell {
  champion: string;
  role: GlobalRole;
  seats: Seats;
  /** Summoner's Rift: each rank group's share of the seats (RANK_SHARES where left out). */
  ranks?: Readonly<Record<RankGroup, number>>;
  page: Pick<string>;
  spells: Pick<string>;
  skills: Pick<string>;
  start: Pick<string>;
  boots: Pick<string>;
  items: DemoItems;
}

interface ArenaCell {
  champion: string;
  seats: Seats;
  /** Augment ids with their popularity: each seat takes four different ones. */
  augments: Pick<string>;
  /** Items with their popularity: each seat finishes three to five different ones. */
  items: Pick<string>;
  boots: Pick<string>;
  skills: Pick<string>;
}

const THRESH_ITEMS: DemoItems = {
  builds: [
    [[3190, 3107, 3109, 3222, 3050], 0.4],
    [[3190, 3109, 3107, 3050, 3222], 0.25],
    [[3050, 3190, 3109, 3107, 3075], 0.15],
    [[3109, 3190, 3050, 3222, 3107], 0.12],
    [[3190, 3222, 3107, 3109, 3075], 0.08],
  ],
  sixth: [
    [3075, 0.5],
    [3143, 0.3],
    [3065, 0.2],
  ],
  winRates: { "3190>3107>3109": 0.5, "3190>3109>3107": 0.53, "3050>3190>3109": 0.49, "3109>3190>3050": 0.51, "3190>3222>3107": 0.47 },
};

const RIFT: RiftCell[] = [
  {
    champion: "Thresh",
    role: "UTILITY",
    seats: { current: 1600, previous: 1200, older: 900 },
    page: [
      ["8400:8439,8463,8473,8242|8300:8304,8347#5007,5008,5001", 0.56],
      ["8400:8465,8463,8473,8242|8300:8304,8347#5007,5008,5001", 0.3],
      ["8300:8351,8304,8345,8347|8400:8473,8242#5007,5008,5001", 0.14],
    ],
    spells: [
      ["4,14", 0.7],
      ["3,4", 0.3],
    ],
    skills: [
      ["QEW|QWE", 0.62],
      ["QEW|QEW", 0.33],
      ["EQW|QEW", 0.05],
    ],
    start: [
      ["2003,2003,3865", 0.95],
      ["2003,3865", 0.05],
    ],
    // Close: within a few points, so neither is clearly ahead.
    boots: [
      ["3158", 0.48],
      ["3047", 0.46],
      ["3111", 0.06],
    ],
    items: THRESH_ITEMS,
  },
  {
    champion: "Thresh",
    role: "BOTTOM",
    // A small sample: its sixth item too few, its rarer cores under 100 games (no win rate).
    seats: { current: 100, previous: 60, older: 40 },
    page: [["8400:8439,8463,8473,8242|8300:8304,8347#5007,5008,5001", 1]],
    spells: [["4,14", 1]],
    skills: [["QEW|QWE", 1]],
    start: [["2003,2003,3865", 1]],
    boots: [["3047", 1]],
    items: THRESH_ITEMS,
  },
  {
    champion: "Leona",
    role: "UTILITY",
    seats: { current: 900, previous: 700, older: 500 },
    page: [
      ["8400:8439,8463,8473,8242|8300:8304,8347#5007,5008,5001", 0.85],
      ["8400:8439,8401,8444,8242|8300:8304,8347#5007,5008,5001", 0.15],
    ],
    spells: [
      ["4,14", 0.8],
      ["3,4", 0.2],
    ],
    skills: [["EQW|EQW", 1]],
    start: [["2003,2003,3865", 1]],
    boots: [
      ["3047", 0.75],
      ["3111", 0.25],
    ],
    items: {
      builds: [
        [[3190, 3109, 3050, 3075, 3143], 0.7],
        [[3190, 3050, 3109, 3143, 3075], 0.3],
      ],
      sixth: [[3065, 1]],
      winRates: { "3190>3109>3050": 0.51, "3190>3050>3109": 0.5 },
    },
  },
  {
    champion: "Ahri",
    role: "MIDDLE",
    // None on the current patch: shown from the previous one, pooled with the window.
    seats: { current: 0, previous: 600, older: 0 },
    // Mostly the top groups: Gold–Platinum about 45 effective games, not enough there.
    ranks: { "iron-silver": 0.15, "gold-platinum": 0.1, "emerald-diamond": 0.45, "master-plus": 0.3 },
    page: [
      ["8100:8112,8139,8140,8135|8200:8226,8210#5008,5008,5001", 0.7],
      ["8200:8229,8226,8210,8237|8100:8139,8135#5008,5008,5001", 0.3],
    ],
    spells: [
      ["4,14", 0.75],
      ["4,12", 0.25],
    ],
    skills: [["QWE|QEW", 1]],
    start: [["1056,2003,2003", 1]],
    boots: [["3020", 1]],
    items: {
      builds: [
        [[6655, 4645, 3089, 3157, 3135], 0.65],
        [[6655, 3089, 4645, 3135, 3157], 0.35],
      ],
      sixth: [[3102, 1]],
      winRates: { "6655>4645>3089": 0.52, "6655>3089>4645": 0.5 },
    },
  },
  {
    champion: "Cassiopeia",
    role: "MIDDLE",
    // About 50 effective games over the window: not enough games yet.
    seats: { current: 40, previous: 20, older: 10 },
    page: [["8000:8010,9111,9105,8299|8300:8304,8347#5008,5008,5001", 1]],
    spells: [["4,12", 1]],
    skills: [["EQW|QEW", 1]],
    start: [["1056,2003,2003", 1]],
    boots: [["none", 1]],
    items: { builds: [[[6653, 3116, 3089, 3157, 3135], 1]], sixth: [[3102, 1]], winRates: {} },
  },
  {
    champion: "Garen",
    role: "TOP",
    seats: { current: 800, previous: 650, older: 500 },
    page: [
      ["8000:8010,9111,9104,8299|8400:8444,8451#5005,5008,5001", 0.8],
      ["8000:8010,9111,9105,8299|8400:8444,8451#5005,5008,5001", 0.2],
    ],
    spells: [
      ["4,14", 0.55],
      ["4,12", 0.35],
      ["4,6", 0.1],
    ],
    skills: [["EQW|QEW", 1]],
    start: [["1054,2003", 1]],
    boots: [
      ["3047", 0.6],
      ["3111", 0.4],
    ],
    items: {
      builds: [
        [[6631, 3071, 3053, 3742, 3065], 0.5],
        [[3078, 3071, 3053, 3742, 3075], 0.3],
        [[6631, 3053, 3071, 3065, 3742], 0.2],
      ],
      sixth: [
        [3075, 0.6],
        [3143, 0.4],
      ],
      winRates: { "6631>3071>3053": 0.52, "3078>3071>3053": 0.5, "6631>3053>3071": 0.51 },
    },
  },
  {
    champion: "Jinx",
    role: "BOTTOM",
    seats: { current: 1100, previous: 900, older: 700 },
    page: [
      ["8000:8008,9111,9104,8014|8300:8304,8345#5005,5008,5001", 0.75],
      ["8000:8021,9111,9104,8014|8300:8304,8345#5005,5008,5001", 0.25],
    ],
    spells: [
      ["4,7", 0.85],
      ["4,21", 0.15],
    ],
    skills: [["QWE|QWE", 1]],
    start: [["1055,2003", 1]],
    boots: [["3006", 1]],
    items: {
      builds: [
        [[6672, 3031, 3094, 3036, 3072], 0.55],
        [[6672, 3031, 3046, 3036, 3072], 0.3],
        [[3031, 6672, 3094, 3072, 3036], 0.15],
      ],
      sixth: [
        [3026, 0.6],
        [3139, 0.4],
      ],
      winRates: { "6672>3031>3094": 0.51, "6672>3031>3046": 0.5, "3031>6672>3094": 0.49 },
    },
  },
];

/** ARAM (queue 450): Summoner's Rift's kinds with one role, "all"; its items the Howling Abyss's. */
const ARAM: RiftCell[] = [
  {
    champion: "Jinx",
    role: "all",
    seats: { current: 900, previous: 800, older: 700 },
    page: [
      ["8000:8021,9111,9104,8014|8300:8304,8345#5005,5008,5001", 0.6],
      ["8000:8008,9111,9104,8014|8300:8304,8345#5005,5008,5001", 0.4],
    ],
    spells: [
      ["4,32", 0.7],
      ["4,7", 0.2],
      ["4,6", 0.1],
    ],
    skills: [
      ["QWE|QWE", 0.8],
      ["QEW|QWE", 0.2],
    ],
    start: [
      ["1038,2003", 0.65],
      ["1037,1042,2003", 0.35],
    ],
    boots: [
      ["3006", 0.9],
      ["none", 0.1],
    ],
    items: {
      builds: [
        [[6672, 3031, 3094, 3036, 3072], 0.45],
        [[6672, 3094, 3031, 3036, 3072], 0.35],
        [[3031, 6672, 3094, 3072, 3036], 0.2],
      ],
      sixth: [
        [3026, 0.6],
        [3139, 0.4],
      ],
      winRates: { "6672>3031>3094": 0.53, "6672>3094>3031": 0.55, "3031>6672>3094": 0.5 },
    },
  },
  {
    champion: "Garen",
    role: "all",
    // A small sample (about 300 games once weighted), its leading choices still with win rates.
    seats: { current: 150, previous: 130, older: 120 },
    page: [
      ["8000:8010,9111,9104,8299|8400:8444,8451#5005,5008,5001", 0.7],
      ["8400:8437,8446,8429,8451|8000:9111,9104#5005,5008,5001", 0.3],
    ],
    spells: [
      ["4,32", 0.6],
      ["4,6", 0.4],
    ],
    skills: [["EQW|QEW", 1]],
    start: [
      ["1028,1036,2003", 0.7],
      ["1037,2003,2003", 0.3],
    ],
    boots: [
      ["3047", 0.55],
      ["3111", 0.45],
    ],
    items: {
      builds: [
        [[6631, 3071, 3053, 3742, 3065], 0.6],
        [[3078, 3071, 3053, 3065, 3742], 0.4],
      ],
      sixth: [[3075, 1]],
      winRates: { "6631>3071>3053": 0.54, "3078>3071>3053": 0.5 },
    },
  },
];

const ARENA: ArenaCell[] = [
  {
    champion: "Garen",
    // Arena: the current and previous patches only.
    seats: { current: 420, previous: 380, older: 0 },
    augments: [
      ["41", 0.2],
      ["18", 0.17],
      ["313", 0.15],
      ["20", 0.1],
      ["36", 0.08],
      ["28", 0.07],
      ["181", 0.06],
      ["112", 0.05],
      ["108", 0.04],
      ["136", 0.03],
      ["49", 0.03],
      ["32", 0.02],
    ],
    items: [
      ["6631", 0.25],
      ["3053", 0.22],
      ["3071", 0.2],
      ["3742", 0.15],
      ["3065", 0.1],
      ["3078", 0.08],
    ],
    boots: [
      ["3047", 0.55],
      ["3111", 0.35],
      ["none", 0.1],
    ],
    skills: [["EQW|QEW", 1]],
  },
  {
    champion: "Jinx",
    seats: { current: 520, previous: 450, older: 0 },
    augments: [
      ["87", 0.18],
      ["52", 0.17],
      ["6", 0.14],
      ["71", 0.12],
      ["29", 0.1],
      ["22", 0.08],
      ["58", 0.06],
      ["195", 0.05],
      ["2", 0.04],
      ["85", 0.03],
      ["180", 0.02],
      ["36", 0.01],
    ],
    items: [
      ["6672", 0.24],
      ["3031", 0.22],
      ["3094", 0.16],
      ["3036", 0.14],
      ["3072", 0.12],
      ["3153", 0.12],
    ],
    boots: [
      ["3006", 0.8],
      ["none", 0.2],
    ],
    skills: [["QWE|QWE", 1]],
  },
];

/** The Arena augments the demo names (CommunityDragon's names and rarities). */
const AUGMENT_NAMES: ReadonlyArray<readonly [number, string, GlobalBuildName["rarity"]]> = [
  [2, "Apex Inventor", "gold"],
  [6, "Blade Waltz", "prismatic"],
  [18, "Courage of the Colossus", "prismatic"],
  [20, "Dawnbringer's Resolve", "gold"],
  [22, "Deft", "silver"],
  [28, "Erosion", "silver"],
  [29, "Ethereal Weapon", "gold"],
  [32, "Executioner", "silver"],
  [36, "Firebrand", "gold"],
  [41, "Goliath", "prismatic"],
  [49, "Juice Box", "silver"],
  [52, "Lightning Strikes", "gold"],
  [58, "Mystic Punch", "prismatic"],
  [71, "Scopier Weapons", "gold"],
  [85, "Tormentor", "silver"],
  [87, "Typhoon", "silver"],
  [108, "Self Destruct", "silver"],
  [112, "Ultimate Unstoppable", "silver"],
  [136, "Slap Around", "silver"],
  [180, "Big Brain", "gold"],
  [181, "Heavy Hitter", "silver"],
  [195, "Giant Slayer", "prismatic"],
  [313, "Tank Engine", "gold"],
];

/** Most champions' Summoner's Rift seats by rank group. */
const RANK_SHARES: Readonly<Record<RankGroup, number>> = { "iron-silver": 0.34, "gold-platinum": 0.38, "emerald-diamond": 0.2, "master-plus": 0.08 };
/** Summoner's Rift's games by rank group (each patch's total split so, the last group taking what rounding leaves). */
const GAME_SHARES: Readonly<Record<RankGroup, number>> = { "iron-silver": 0.36, "gold-platinum": 0.38, "emerald-diamond": 0.2, "master-plus": 0.06 };

/** A game's weight: one over its chance of being drawn, from a few strata of different sizes (so the effective games are fewer than the seats). */
const WEIGHTS = [800, 1200, 2000, 3500];

function pick<V>(r: () => number, choices: Pick<V>): V {
  let u = r();
  for (const [value, share] of choices) if ((u -= share) < 0) return value;
  return choices[choices.length - 1]![0];
}

/** `count` different values, each drawn by its popularity among those left. */
function pickSome(r: () => number, choices: Pick<string>, count: number): string[] {
  const left = [...choices];
  const out: string[] = [];
  while (out.length < count && left.length) {
    const total = left.reduce((s, [, share]) => s + share, 0);
    let u = r() * total;
    const found = left.findIndex(([, share]) => (u -= share) < 0);
    const i = found === -1 ? left.length - 1 : found;
    out.push(left[i]![0]);
    left.splice(i, 1);
  }
  return out;
}

/** Seats of Summoner's Rift's kinds: the Rift in a role, each in a rank group drawn by `rg` (its own generator), or ARAM ("all", no group). */
function riftSeats(cell: RiftCell, key: number, count: number, r: () => number, category: "rift" | "aram" = "rift", rg?: () => number): GlobalObservation[] {
  const ranks = Object.entries(cell.ranks ?? RANK_SHARES) as Array<[RankGroup, number]>;
  return Array.from({ length: count }, () => {
    const group: StoredRankGroup = category === "rift" && rg ? pick(rg, ranks) : ALL_RANKS;
    const timeline = r() < 0.97;
    const build = pick(r, cell.items.builds);
    // Most seats finish four items, fewer five, fewer still six.
    const done = r() < 0.9 ? (r() < 0.75 ? (r() < 0.45 ? 6 : 5) : 4) : 3;
    const items = [...build.slice(0, Math.min(done, 5)), ...(done >= 6 ? [pick(r, cell.items.sixth)] : [])];
    const core = orderedValue(items.slice(0, 3));
    const values: GlobalObservation["values"] = { page: pick(r, cell.page), spells: pick(r, cell.spells) };
    if (timeline) {
      Object.assign(values, { skills: pick(r, cell.skills), start: pick(r, cell.start), boots: pick(r, cell.boots), core });
      if (items.length >= 5) values.build = orderedValue(items.slice(0, 5));
      if (items.length >= 4) values.item4 = String(items[3]);
      if (items.length >= 5) values.item5 = String(items[4]);
      if (items.length >= 6) values.item6 = String(items[5]);
    }
    return { category, champion: key, role: cell.role, group, win: r() < (cell.items.winRates[core] ?? 0.5), weight: WEIGHTS[Math.floor(r() * WEIGHTS.length)]!, timeline, values };
  });
}

function arenaSeats(cell: ArenaCell, key: number, count: number, r: () => number): GlobalObservation[] {
  return Array.from({ length: count }, () => ({
    category: "arena" as const,
    champion: key,
    role: "all" as const,
    group: ALL_RANKS,
    // Riot's win flag in Arena: placements 1 to 3. Counted, never shown.
    win: r() < 0.5,
    weight: WEIGHTS[Math.floor(r() * WEIGHTS.length)]!,
    timeline: r() < 0.97,
    values: { augment: pickSome(r, cell.augments, 4), aitem: pickSome(r, cell.items, 3 + Math.floor(r() * 3)), boots: pick(r, cell.boots), skills: pick(r, cell.skills) },
  }));
}

/** The demo's rows, totals and names on the window's patches (internal names, the current one first), for the champions whose keys are known. */
export function demoGlobalBuilds(window: { current: string; patches: readonly string[] }, keys: ReadonlyMap<string, number>): { rows: GlobalBuildRow[]; totals: GlobalBuildTotals[]; names: GlobalBuildName[] } {
  const r = rng(30_11_2026);
  // ARAM's seats from their own generator, so the Rift's and Arena's are the same as before ARAM was added; the rank groups from theirs.
  const ra = rng(1_12_2026);
  const rg = rng(2_12_2026);
  const patches = [...new Set([window.current, ...window.patches])].slice(0, 3);
  const which = (patch: string): keyof Seats => (patch === patches[0] ? "current" : patch === patches[1] ? "previous" : "older");
  const rows: GlobalBuildRow[] = [];
  for (const patch of patches) {
    const observations: GlobalObservation[] = [];
    for (const cell of RIFT) {
      const key = keys.get(cell.champion);
      if (key) observations.push(...riftSeats(cell, key, cell.seats[which(patch)], r, "rift", rg));
    }
    for (const cell of ARENA) {
      const key = keys.get(cell.champion);
      if (key) observations.push(...arenaSeats(cell, key, cell.seats[which(patch)], r));
    }
    for (const cell of ARAM) {
      const key = keys.get(cell.champion);
      if (key) observations.push(...riftSeats(cell, key, cell.seats[which(patch)], ra, "aram"));
    }
    rows.push(...countObservations(observations, patch).map((row) => ({ ...row, kinds: trimKinds(row.kinds) })));
  }
  const day = (d: number) => new Date(Date.UTC(2026, 10, d)).toISOString();
  const windows: Record<keyof Seats, [number, number]> = { current: [26, 29], previous: [12, 25], older: [1, 11] };
  const totals = (category: CollectedCategory, patch: string, n: number, platforms: readonly string[], group: StoredRankGroup = ALL_RANKS): GlobalBuildTotals => ({
    patch,
    category,
    group,
    n,
    w: n * 1_900,
    platforms: [...platforms],
    tiers: [...(group === ALL_RANKS ? RANK_GROUPS.flatMap((g) => RANK_GROUP_TIERS[g]) : RANK_GROUP_TIERS[group])],
    firstWindow: day(windows[which(patch)][0]),
    lastWindow: day(windows[which(patch)][1]),
  });
  // Summoner's Rift's games split by rank group, the last taking what rounding leaves (so the groups add up to the patch's games),
  // and its distinct games ("all", as the collector posts them: the demo's games are each one group's, so the same sum).
  const riftTotals = (patch: string, n: number): GlobalBuildTotals[] => {
    let left = n;
    return [
      ...RANK_GROUPS.map((g, i) => {
        const part = i === RANK_GROUPS.length - 1 ? left : Math.round(n * GAME_SHARES[g]);
        left -= part;
        return totals("rift", patch, part, GLOBAL_PLATFORMS, g);
      }),
      totals("rift", patch, n, GLOBAL_PLATFORMS, ALL_RANKS),
    ];
  };
  const someServers = GLOBAL_PLATFORMS.slice(0, 12);
  const riftGames: Record<keyof Seats, number> = { current: 41_250, previous: 63_480, older: 58_900 };
  const arenaGames: Record<keyof Seats, number> = { current: 6_120, previous: 9_870, older: 0 };
  const aramGames: Record<keyof Seats, number> = { current: 18_420, previous: 27_960, older: 25_270 };
  return {
    rows,
    totals: patches.flatMap((patch) => [...riftTotals(patch, riftGames[which(patch)]), ...(arenaGames[which(patch)] ? [totals("arena", patch, arenaGames[which(patch)], someServers)] : []), totals("aram", patch, aramGames[which(patch)], GLOBAL_PLATFORMS)]),
    names: patches.flatMap((patch) => AUGMENT_NAMES.map(([id, name, rarity]) => ({ patch, kind: "augment" as const, id, name, rarity }))),
  };
}

/** Seeds the demo's global builds on the window's patches (the current one and the two before it; a second start writes the same rows again). */
export async function seedDemoGlobalBuilds(db: Db): Promise<void> {
  const current = await getCurrentPatch(db);
  if (!current || current.isFixture) return;
  const ids = [...new Set([...RIFT, ...ARENA, ...ARAM].map((c) => c.champion))];
  const keys = new Map((await db.select({ id: champions.id, key: champions.key }).from(champions).where(inArray(champions.id, ids))).map((c) => [c.id, c.key]));
  await putGlobalBuilds(db, demoGlobalBuilds({ current: current.patch, patches: recentPatches(current.patch, await listPatchesDesc(db), WINDOW_PATCHES) }, keys));
}
