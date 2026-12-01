import { describe, expect, it } from "vitest";
import {
  ALL_RANKS,
  ALL_ROLE,
  allRanksRows,
  isRankGroup,
  MASTER_PLUS_BOOST,
  RANK_GROUP_TIERS,
  RANK_GROUPS,
  rankGroupFromParam,
  rankGroupOf,
  riftViewFor,
  stratumShares,
  validGroup,
  ARAM_KINDS,
  ARENA_KINDS,
  augmentRarity,
  categoryOf,
  clearlyAhead,
  COLLECTED_CATEGORIES,
  countObservations,
  effectiveGames,
  FRAME_FLOOR,
  FRAME_TIERS,
  GLOBAL_PLATFORMS,
  isCollectedCategory,
  isFrameStratum,
  isFrameTier,
  LADDER_STRATA,
  globalBuildsView,
  globalBuildsViews,
  globalCategoryFromParam,
  KIND_TOTAL,
  KINDS_OF,
  FRESH_VALUES_PER_KIND,
  MAX_VALUES_PER_KIND,
  mergeRows,
  orderedValue,
  poolRows,
  shownRowKeys,
  pageValue,
  parsePage,
  PART_MIN_GAMES,
  RIFT_KINDS,
  RIFT_QUEUES,
  riftPositionOf,
  rowProblem,
  SHOW_GAMES,
  shownGlobalRole,
  skillsValue,
  SMALL_SAMPLE_GAMES,
  spellsValue,
  startValue,
  STORED_VALUES_PER_KIND,
  totalsProblem,
  trimKinds,
  unavailableGlobalBuilds,
  validCounts,
  validKindValue,
  validRole,
  WIN_RATE_GAMES,
  type CountedValue,
  type GlobalBuildRow,
  type GlobalBuildsInput,
  type GlobalBuildTotals,
  type GlobalKind,
  type GlobalObservation,
  type AramShownView,
  type RiftShownView,
  type StoredRankGroup,
} from "./global-builds";
import type { IconResolver } from "./build-icons";

/*
  The global builds' contract (docs/GLOBAL_BUILDS.md): the classification, the kinds' strict
  formats, the stored rows' counting, merging and trimming, the thresholds and the views.
*/

const icons: IconResolver = {
  item: (id) => ({ url: `item/${id}`, name: `Item ${id}` }),
  rune: (id) => ({ url: `rune/${id}`, name: `Rune ${id}` }),
  spell: (k) => ({ url: `spell/${k}`, name: `Spell ${k}` }),
  shard: (id, row) => ({ url: `shard/${id}`, name: `Shard ${row}` }),
};

const PAGE_A = "8400:8439,8463,8473,8242|8300:8304,8347#5007,5008,5001";
const PAGE_B = "8400:8465,8463,8473,8242|8300:8304,8347#5007,5008,5001";
const WINDOW = { current: "16.22", patches: ["16.22", "16.21", "16.20"] };
const NAMES = ["26.22", "26.21", "26.20"];

/** `count` unweighted seats of one Rift role, each with `values` and a win every `winEvery` seats. */
/** `count` seats of one role (Summoner's Rift's in Gold–Platinum unless `group` says otherwise; Arena's and ARAM's in ALL_RANKS). */
function seats(count: number, values: GlobalObservation["values"], options: { role?: GlobalObservation["role"]; category?: GlobalObservation["category"]; group?: StoredRankGroup; champion?: number; weight?: (i: number) => number; win?: (i: number) => boolean; timeline?: boolean } = {}): GlobalObservation[] {
  return Array.from({ length: count }, (_, i) => ({
    category: options.category ?? "rift",
    champion: options.champion ?? 412,
    role: options.role ?? "UTILITY",
    group: options.group ?? ((options.category ?? "rift") === "rift" ? "gold-platinum" : ALL_RANKS),
    win: options.win ? options.win(i) : i % 2 === 0,
    weight: options.weight ? options.weight(i) : 1,
    timeline: options.timeline ?? true,
    values,
  }));
}

const rowsOf = (patch: string, ...groups: GlobalObservation[][]) => countObservations(groups.flat(), patch);
const input = (rows: GlobalBuildRow[], over: Partial<GlobalBuildsInput> = {}): GlobalBuildsInput => ({ championName: "Thresh", window: WINDOW, rows, totals: [], names: [], icons, ...over });
const rift = (rows: GlobalBuildRow[], over: Partial<GlobalBuildsInput> = {}) => globalBuildsView(input(rows, over), "rift");
const shownRift = (rows: GlobalBuildRow[], over: Partial<GlobalBuildsInput> = {}): RiftShownView => {
  const v = rift(rows, over);
  if (v.status !== "shown" || v.category !== "rift") throw new Error(`not shown: ${v.status}`);
  return v;
};

describe("classifying a match by its own record", () => {
  // Changed 1 Dec 2026 (the owner's request for representative statistics by rank, docs/GLOBAL_BUILDS.md, "The counting method"): Draft, Blind, Ranked Flex, Quickplay and Clash were counted too.
  it("counts Summoner's Rift's Ranked Solo/Duo (queue 420) on map 11 in CLASSIC, and nothing else there", () => {
    for (const queueId of RIFT_QUEUES) expect(categoryOf({ queueId, mapId: 11, gameMode: "CLASSIC" })).toBe("rift");
    expect(RIFT_QUEUES).toEqual([420]);
    // Draft, Blind, Ranked Flex, Quickplay and Clash weigh a game by its ranked players and cannot be split by rank: counted nowhere.
    for (const queueId of [400, 430, 440, 490, 700]) expect(categoryOf({ queueId, mapId: 11, gameMode: "CLASSIC" }), String(queueId)).toBeNull();
    expect(categoryOf({ queueId: 480, mapId: 11, gameMode: "CLASSIC" })).toBeNull(); // Swiftplay: a faster economy
    // ARAM is its own category, never Summoner's Rift's.
    expect(categoryOf({ queueId: 450, mapId: 12, gameMode: "ARAM" })).toBe("aram");
    expect(categoryOf({ queueId: 450, mapId: 11, gameMode: "CLASSIC" })).toBeNull();
    expect(categoryOf({ queueId: 420, mapId: 12, gameMode: "CLASSIC" })).toBeNull();
    expect(categoryOf({ queueId: 420, mapId: 11, gameMode: "URF" })).toBeNull();
    expect(categoryOf({ queueId: 0, mapId: 11, gameMode: "CLASSIC" })).toBeNull(); // custom
    expect(categoryOf({ queueId: 890, mapId: 11, gameMode: "CLASSIC" })).toBeNull(); // bots
    expect(categoryOf({})).toBeNull();
  });

  it("counts Arena by its mode and map, whatever its queue", () => {
    for (const queueId of [1700, 1710, 1740, 1750, 1799]) expect(categoryOf({ queueId, mapId: 30, gameMode: "CHERRY" })).toBe("arena");
    expect(categoryOf({ queueId: 1700, mapId: 11, gameMode: "CHERRY" })).toBeNull();
    expect(categoryOf({ queueId: 1700, mapId: 30, gameMode: "CLASSIC" })).toBeNull();
  });

  // Added 1 Dec 2026 (the owner's request: "Be sure to include ARAAM in the builds and runes not just mayhem").
  it("counts ARAM by its queue 450 on the Howling Abyss in its ARAM mode, apart from every other category, never ARAM: Mayhem", () => {
    expect(categoryOf({ queueId: 450, mapId: 12, gameMode: "ARAM" })).toBe("aram");
    // Each of the three must hold: another queue (ARAM Clash 720, the Butcher's Bridge's 100, ARURF 900), map or mode is not ARAM.
    for (const queueId of [720, 100, 900, 0, 451]) expect(categoryOf({ queueId, mapId: 12, gameMode: "ARAM" }), String(queueId)).toBeNull();
    expect(categoryOf({ queueId: 450, mapId: 14, gameMode: "ARAM" })).toBeNull();
    expect(categoryOf({ queueId: 450, mapId: 12, gameMode: "URF" })).toBeNull();
    expect(categoryOf({ queueId: 450, mapId: 12 })).toBeNull();
    // ARAM: Mayhem is on the Howling Abyss too: by its queue or its mode it is Mayhem, never ARAM (never mixed).
    expect(categoryOf({ queueId: 450, mapId: 12, gameMode: "KIWI" })).toBe("mayhem");
    expect(categoryOf({ queueId: 2400, mapId: 12, gameMode: "ARAM" })).toBe("mayhem");
    expect(isCollectedCategory("aram")).toBe(true);
    expect(isCollectedCategory("mayhem")).toBe(false);
    expect(COLLECTED_CATEGORIES).toEqual(["rift", "arena", "aram"]);
    // ARAM counts Summoner's Rift's kinds in rows of its own, with one role.
    expect(KINDS_OF.aram).toEqual(ARAM_KINDS);
    expect(ARAM_KINDS).toEqual(RIFT_KINDS);
    expect(validRole("aram", ALL_ROLE)).toBe(true);
    expect(validRole("aram", "MIDDLE")).toBe(false);
  });

  it("classifies ARAM: Mayhem by its queue or its mode, and never collects it", () => {
    expect(categoryOf({ queueId: 2400, mapId: 12, gameMode: "KIWI" })).toBe("mayhem");
    expect(categoryOf({ queueId: 2401, mapId: 12, gameMode: "KIWI" })).toBe("mayhem");
    expect(categoryOf({ queueId: 2400, mapId: 11, gameMode: "CLASSIC" })).toBe("mayhem");
    expect(COLLECTED_CATEGORIES).not.toContain("mayhem");
  });

  it("reads the address's category, Summoner's Rift by default", () => {
    expect(globalCategoryFromParam(null)).toBe("rift");
    expect(globalCategoryFromParam("arena")).toBe("arena");
    expect(globalCategoryFromParam("mayhem")).toBe("mayhem");
    expect(globalCategoryFromParam("aram")).toBe("aram");
    expect(globalCategoryFromParam("ARENA")).toBe("rift");
    expect(globalCategoryFromParam("solo")).toBe("rift");
  });

  it("has a Rift position for each role and one role for Arena", () => {
    for (const p of ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"]) expect(validRole("rift", p)).toBe(true);
    expect(validRole("rift", "all")).toBe(false);
    expect(validRole("rift", "SUPPORT")).toBe(false);
    expect(validRole("rift", "")).toBe(false);
    expect(validRole("arena", ALL_ROLE)).toBe(true);
    expect(validRole("arena", "UTILITY")).toBe(false);
    expect(riftPositionOf("SUPPORT")).toBe("UTILITY");
    expect(riftPositionOf("ADC")).toBe("BOTTOM");
    expect(riftPositionOf("MID")).toBe("MIDDLE");
  });

  // Changed 1 Dec 2026 (the owner's request: "average out across the last 3 patches with all Riot players and ranks"): from 30 Nov the frame was Diamond IV to Challenger (7 strata).
  it("samples the fifteen live platforms at every rank: Iron IV to Challenger, 31 strata, the apex tiers with division I", () => {
    expect(GLOBAL_PLATFORMS).toHaveLength(15);
    expect(GLOBAL_PLATFORMS).not.toContain("ph2");
    expect(GLOBAL_PLATFORMS).not.toContain("th2");
    expect(FRAME_FLOOR).toBe("IRON");
    expect(FRAME_TIERS).toEqual(["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"]);
    expect(LADDER_STRATA).toHaveLength(31);
    expect(LADDER_STRATA.map((x) => `${x.tier} ${x.division}`).slice(0, 5)).toEqual(["IRON IV", "IRON III", "IRON II", "IRON I", "BRONZE IV"]);
    expect(LADDER_STRATA.map((x) => `${x.tier} ${x.division}`).slice(-7)).toEqual(["DIAMOND IV", "DIAMOND III", "DIAMOND II", "DIAMOND I", "MASTER I", "GRANDMASTER I", "CHALLENGER I"]);
    for (const tier of ["IRON", "GOLD", "EMERALD", "CHALLENGER"]) expect(isFrameTier(tier), tier).toBe(true);
    for (const tier of ["WOOD", "gold", "diamond", "", null]) expect(isFrameTier(tier), String(tier)).toBe(false);
    expect(isFrameStratum({ tier: "IRON", division: "IV" })).toBe(true);
    expect(isFrameStratum({ tier: "GOLD", division: "I" })).toBe(true);
    expect(isFrameStratum({ tier: "MASTER", division: "II" })).toBe(false);
    expect(isFrameStratum({ tier: "GOLD", division: "V" })).toBe(false);
  });
});

describe("the kinds' strict formats", () => {
  const valid: Record<GlobalKind, string[]> = {
    page: [PAGE_A, "8100:8112,8139,8138,8135|8200:8226,8210#5008,5008,5001"],
    spells: ["4,14", "3,4", "11,2202"],
    skills: ["QEW|QWE", "EQW|EQW", "QWER|QQW"],
    start: ["1055,2003", "2003,2003,3865", "1056", "1054,2003,2003,2003,2003,2003"],
    boots: ["3047", "none", "223158"],
    core: ["3078>3053>3071", "443054>3053>3071"],
    build: ["3078>3053>3071>3065>3075"],
    item4: ["3065"],
    item5: ["3075"],
    item6: ["447121"],
    augment: ["41", "1205", "99999"],
    aitem: ["3078", "443054"],
  };
  const invalid: Record<GlobalKind, string[]> = {
    page: ["8400:8439,8463,8473,8242|8300:8304,8347", "8400:8439,8463,8473,8242|8400:8304,8347#5007,5008,5001", "8400:8439,8463,8473|8300:8304,8347#5007,5008,5001", "08400:8439,8463,8473,8242|8300:8304,8347#5007,5008,5001"],
    spells: ["14,4", "4,4", "4", "4,14,3", "0,4"],
    skills: ["QQW|QWE", "QWR|QWE", "QW|QWE", "QWE|QW", "qwe|qwe", "QWE"],
    start: ["2003,1055", "1055,,2003", "1055,2003,2003,2003,2003,2003,2003", "0"],
    boots: ["None", "boots", "1234567"],
    core: ["3078>3078>3071", "3078>3053", "3078,3053,3071", "3078>3053>3071>3065"],
    build: ["3078>3053>3071>3065", "3078>3053>3071>3065>3078"],
    item4: ["none", "1234567", "-1"],
    item5: [""],
    item6: ["3065,3075"],
    augment: ["123456", "a1"],
    aitem: ["none"],
  };

  it("accepts each kind's configurations", () => {
    for (const [kind, values] of Object.entries(valid)) for (const v of values) expect(validKindValue(kind as GlobalKind, v), `${kind} ${v}`).toBe(true);
  });

  it("refuses anything outside them", () => {
    for (const [kind, values] of Object.entries(invalid)) for (const v of values) expect(validKindValue(kind as GlobalKind, v), `${kind} ${v}`).toBe(false);
  });

  it("refuses every form an identifier could take, in every kind, and the total entry as a value", () => {
    const identifiers = [
      "x".repeat(78), // a PUUID's length
      "AbCdEf0123456789-_AbCdEf0123456789-_AbCdEf0123456789-_AbCdEf0123456789-_ABCDEF",
      "OC1_123456789",
      "EUW1_7012345678",
      "7012345678",
      "Player#OCE",
      "Player Name",
      KIND_TOTAL,
      "1".repeat(60),
    ];
    for (const kind of [...RIFT_KINDS, ...ARENA_KINDS]) for (const v of identifiers) expect(validKindValue(kind, v), `${kind} ${v}`).toBe(false);
    expect(validKindValue("page", 8400 as unknown as string)).toBe(false);
  });

  it("writes each value in its stored format", () => {
    expect(pageValue({ primary: 8400, perks: [8439, 8463, 8473, 8242], secondary: 8300, secondaryPerks: [8304, 8347], shards: [5007, 5008, 5001] })).toBe(PAGE_A);
    expect(parsePage(PAGE_A)).toEqual({ primary: 8400, perks: [8439, 8463, 8473, 8242], secondary: 8300, secondaryPerks: [8304, 8347], shards: [5007, 5008, 5001] });
    expect(parsePage("8400:8439")).toBeNull();
    expect(spellsValue(14, 4)).toBe("4,14");
    expect(skillsValue(["Q", "E", "W"], ["Q", "W", "E"])).toBe("QEW|QWE");
    expect(startValue([3865, 2003, 2003])).toBe("2003,2003,3865");
    expect(orderedValue([3078, 3053, 3071])).toBe("3078>3053>3071");
    for (const [kind, v] of [["spells", spellsValue(14, 4)], ["start", startValue([3865, 2003, 2003])], ["core", orderedValue([3078, 3053, 3071])]] as const) expect(validKindValue(kind, v)).toBe(true);
  });

  it("names augment rarities as stored", () => {
    expect(augmentRarity("kSilver")).toBe("silver");
    expect(augmentRarity("kGold")).toBe("gold");
    expect(augmentRarity("kPrismatic")).toBe("prismatic");
    expect(augmentRarity("kBronze")).toBeNull();
    expect(augmentRarity(3)).toBeNull();
  });
});

describe("the stored rows", () => {
  it("counts seats with their weights, the timeline count and each kind's total", () => {
    const [row, ...rest] = rowsOf("16.22", [
      { category: "rift", champion: 412, role: "UTILITY", group: "gold-platinum", win: true, weight: 2, timeline: true, values: { page: PAGE_A, spells: "4,14", core: "3190>3107>3109" } },
      { category: "rift", champion: 412, role: "UTILITY", group: "gold-platinum", win: false, weight: 3, timeline: false, values: { page: PAGE_A, spells: "4,14" } },
      { category: "rift", champion: 412, role: "UTILITY", group: "gold-platinum", win: true, weight: 1, timeline: true, values: { page: PAGE_B, spells: "4,14", core: "3190>3107>3109" } },
    ]);
    expect(rest).toEqual([]);
    expect(row).toMatchObject({ patch: "16.22", category: "rift", champion: 412, role: "UTILITY", n: 3, w: 6, w2: 14, ww: 3, tl: 2 });
    expect(row!.kinds.page).toEqual([
      [KIND_TOTAL, 3, 6, 14, 3],
      [PAGE_A, 2, 5, 13, 2],
      [PAGE_B, 1, 1, 1, 1],
    ]);
    expect(row!.kinds.core).toEqual([
      [KIND_TOTAL, 2, 3, 5, 3],
      ["3190>3107>3109", 2, 3, 5, 3],
    ]);
    expect(rowProblem(row)).toBeNull();
  });

  it("counts each of a seat's augments and finished items once, and the seat once in their totals", () => {
    const [row] = rowsOf("16.22", [
      { category: "arena", champion: 86, role: "all", group: ALL_RANKS, win: true, weight: 1, timeline: true, values: { augment: ["41", "18", "41"], aitem: ["3078", "3053"] } },
      { category: "arena", champion: 86, role: "all", group: ALL_RANKS, win: false, weight: 1, timeline: true, values: { augment: ["41"], aitem: [] } },
    ]);
    expect(row!.kinds.augment).toEqual([
      [KIND_TOTAL, 2, 2, 2, 1],
      ["41", 2, 2, 2, 1],
      ["18", 1, 1, 1, 1],
    ]);
    expect(row!.kinds.aitem?.[0]).toEqual([KIND_TOTAL, 1, 1, 1, 1]);
    expect(rowProblem(row)).toBeNull();
  });

  it("leaves out a value outside its format, a kind the category does not count, and a seat it cannot place", () => {
    const rows = rowsOf(
      "16.22",
      [
        { category: "rift", champion: 412, role: "UTILITY", group: "gold-platinum", win: true, weight: 1, timeline: true, values: { page: "OC1_123456789", spells: "4,14", augment: "41" } },
        { category: "rift", champion: 412, role: "all", group: "gold-platinum", win: true, weight: 1, timeline: true, values: { spells: "4,14" } },
        { category: "arena", champion: 412, role: "UTILITY", group: ALL_RANKS, win: true, weight: 1, timeline: true, values: {} },
        { category: "mayhem" as never, champion: 412, role: "all", group: ALL_RANKS, win: true, weight: 1, timeline: true, values: {} },
        { category: "rift", champion: 412, role: "UTILITY", group: "gold-platinum", win: true, weight: 0, timeline: true, values: { spells: "4,14" } },
        { category: "rift", champion: 412, role: "UTILITY", group: "gold-platinum", win: true, weight: Number.NaN, timeline: true, values: { spells: "4,14" } },
        { category: "rift", champion: 0, role: "UTILITY", group: "gold-platinum", win: true, weight: 1, timeline: true, values: { spells: "4,14" } },
      ],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ n: 1, kinds: { spells: [[KIND_TOTAL, 1, 1, 1, 1], ["4,14", 1, 1, 1, 1]] } });
    expect(rows[0]!.kinds.page).toBeUndefined();
    expect(rows[0]!.kinds.augment).toBeUndefined();
  });

  it("merges two rows of a key and keeps each kind's total and its 40 heaviest values", () => {
    const many = (offset: number) => Array.from({ length: 30 }, (_, i) => ["item4", `${3000 + offset + i}`, i + 1] as const);
    const a: GlobalBuildRow = { patch: "16.22", category: "rift", champion: 412, role: "UTILITY", group: "gold-platinum", n: 500, w: 500, w2: 500, ww: 250, tl: 400, kinds: { item4: [[KIND_TOTAL, 465, 465, 465, 200], ...many(0).map(([, v, n]) => [v, n, n, n, 0] as CountedValue)] } };
    const b: GlobalBuildRow = { ...a, ww: 100, tl: 200, kinds: { item4: [[KIND_TOTAL, 465, 465, 465, 100], ...many(20).map(([, v, n]) => [v, n, n, n, 0] as CountedValue)] } };
    const m = mergeRows(a, b);
    expect(m).toMatchObject({ n: 1000, w: 1000, w2: 1000, ww: 350, tl: 600 });
    const entries = m.kinds.item4!;
    expect(entries[0]).toEqual([KIND_TOTAL, 930, 930, 930, 300]);
    expect(entries).toHaveLength(MAX_VALUES_PER_KIND + 1);
    // 3020..3029 are in both: their counts add (i + 1 from a, i - 19 from b).
    expect(entries.find((e) => e[0] === "3025")).toEqual(["3025", 26 + 6, 32, 32, 0]);
    // The lightest are trimmed; the order is by weight.
    const ws = entries.slice(1).map((e) => e[2]);
    expect([...ws].sort((x, y) => y - x)).toEqual(ws);
    expect(entries.some((e) => e[0] === "3000")).toBe(false);
    expect(rowProblem(m)).toBeNull();
    expect(() => mergeRows(a, { ...b, role: "TOP" })).toThrow();
  });

  // Added 30 Nov 2026 (review integrity-trim-lockout): a value that became common after the first windows could never enter the 40 kept values, as each window it competed with one window's weight against the 40th value's whole patch.
  it("keeps a value that becomes common mid-patch: each window's own heaviest values stay, and count from then on", () => {
    let seed = 20261130;
    const random = () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    // item4 over 70 items, long-tailed (Zipf): the first a fifth of the seats, the 40th about one in two hundred.
    const zipf = Array.from({ length: 70 }, (_, i) => 1 / (i + 1));
    const sum = zipf.reduce((a, b) => a + b, 0);
    const pick = () => {
      let u = random() * sum;
      return `${3100 + zipf.findIndex((z) => (u -= z) < 0)}`;
    };
    const NEW = "3300";
    const windowOf = (shifted: boolean) =>
      countObservations(
        Array.from({ length: 50 }, (): GlobalObservation => ({ category: "rift", champion: 222, role: "BOTTOM", group: "gold-platinum", win: random() < 0.5, weight: 1, timeline: true, values: { item4: shifted && random() < 0.15 ? NEW : pick() } })),
        "16.23",
      )[0]!;
    let stored: GlobalBuildRow | null = null;
    let seen = 0;
    for (let i = 0; i < 240; i += 1) {
      const delta = windowOf(i >= 120);
      seen += delta.kinds.item4!.find((e) => e[0] === NEW)?.[1] ?? 0;
      stored = stored ? mergeRows(stored, delta) : { ...delta, kinds: trimKinds(delta.kinds) };
      expect(rowProblem(stored)).toBeNull();
    }
    const entries = stored!.kinds.item4!;
    // The new item was observed on about 7.5% of the patch's seats, more than the third most common old item: it is stored, every seat of it counted.
    expect(seen / stored!.n).toBeGreaterThan(0.07);
    expect(entries.find((e) => e[0] === NEW)?.[1]).toBe(seen);
    expect(entries.slice(1, 4).map((e) => e[0])).toContain(NEW);
    // The bound: the 40 heaviest, and each window's own heaviest besides.
    expect(entries.length).toBeLessThanOrEqual(1 + MAX_VALUES_PER_KIND + FRESH_VALUES_PER_KIND);
  });

  it("trims without losing the total, and keeps ties in the value's order", () => {
    const kinds = trimKinds({ spells: [["4,14", 2, 2, 2, 1], ["3,4", 2, 2, 2, 1], [KIND_TOTAL, 9, 9, 9, 4], ["4,12", 5, 5, 5, 2]] }, 2);
    expect(kinds.spells).toEqual([
      [KIND_TOTAL, 9, 9, 9, 4],
      ["4,12", 5, 5, 5, 2],
      ["3,4", 2, 2, 2, 1],
    ]);
  });

  it("refuses rows that could not be counted, naming the field and never a value", () => {
    const [good] = rowsOf("16.22", seats(3, { page: PAGE_A, spells: "4,14" }));
    expect(rowProblem(good)).toBeNull();
    const bad: Array<[unknown, string | null]> = [
      [{ ...good, patch: "26.22.1" }, "patch"],
      [{ ...good, category: "mayhem" }, "category"],
      [{ ...good, champion: 0 }, "champion"],
      [{ ...good, champion: "Thresh" }, "champion"],
      [{ ...good, role: "SUPPORT" }, "role"],
      [{ ...good, role: "all" }, "role"],
      // Summoner's Rift's rows are a rank group's (1 Dec 2026); "all" is ARAM's and Arena's.
      [{ ...good, group: "all" }, "group"],
      [{ ...good, group: "diamond" }, "group"],
      [{ ...good, group: undefined }, "group"],
      [{ ...good, n: 0 }, "counts"],
      [{ ...good, ww: 99 }, "counts"],
      [{ ...good, w2: 0.5 }, "counts"],
      [{ ...good, tl: 4 }, "timeline count"],
      [{ ...good, puuid: "x" }, "unknown field"],
      [{ ...good, matchId: "OC1_123456789" }, "unknown field"],
      [[], "not a row"],
      [{ ...good, kinds: { augment: [["41", 1, 1, 1, 1]] } }, "kind augment"],
      [{ ...good, kinds: { matchId: [] } }, "kind unknown"],
      [{ ...good, kinds: { spells: [["OC1_123456789", 1, 1, 1, 1]] } }, "spells: a value outside its format"],
      [{ ...good, kinds: { spells: [["4,14", 1, 1, 1, 1], ["4,14", 1, 1, 1, 1]] } }, "spells: a value twice"],
      [{ ...good, kinds: { spells: [["", 1, 1, 1, 1], ["", 1, 1, 1, 1]] } }, "spells: two totals"],
      [{ ...good, kinds: { spells: [["", 1, 1, 1, 1], ["4,14", 2, 2, 2, 1]] } }, "spells: values above the total"],
      [{ ...good, kinds: { spells: [["4,14", 9, 9, 9, 1]] } }, "spells: more seats than the row"],
      [{ ...good, kinds: { spells: [["4,14", 1, 1]] } }, "spells: not an entry"],
      // A stored kind holds its 40 heaviest values and a window's 10 freshest (changed 30 Nov 2026 from 40).
      [{ ...good, kinds: { spells: Array.from({ length: STORED_VALUES_PER_KIND + 1 }, (_, i) => [`4,${100 + i}`, 1, 1, 1, 0]) } }, "spells: too many values"],
      [null, "not a row"],
    ];
    for (const [row, problem] of bad) {
      const said = rowProblem(row);
      if (problem === null) expect(said).toBeNull();
      else expect(said, JSON.stringify(row)?.slice(0, 80)).toBe(problem);
      expect(said ?? "").not.toMatch(/OC1|Thresh|4,14/);
    }
    // An untrimmed delta may carry more values where the route allows it.
    expect(rowProblem({ ...good, n: 50, w: 50, w2: 50, ww: 0, tl: 50, kinds: { spells: Array.from({ length: 41 }, (_, i) => [`4,${100 + i}`, 1, 1, 1, 0]) } }, 200)).toBeNull();
  });

  it("holds weighted counts to what a sample can give", () => {
    expect(validCounts({ n: 3, w: 6, w2: 14, ww: 3 })).toBe(true);
    expect(validCounts({ n: 3, w: 6, w2: 11.9, ww: 3 })).toBe(false); // Σw² below (Σw)²/n
    expect(validCounts({ n: 3, w: 6, w2: 36.1, ww: 3 })).toBe(false); // Σw² above (Σw)²
    expect(validCounts({ n: 1.5, w: 1, w2: 1, ww: 0 })).toBe(false);
    expect(validCounts({ n: 1, w: Infinity, w2: 1, ww: 0 })).toBe(false);
    expect(validCounts({ n: 1, w: 1, w2: 1, ww: -1 })).toBe(false);
  });

  it("refuses totals with anything but counts, servers and tiers", () => {
    const t: GlobalBuildTotals = { patch: "16.22", category: "rift", group: "emerald-diamond", n: 10, w: 20, platforms: ["euw1", "kr"], tiers: ["EMERALD", "DIAMOND"], firstWindow: "2026-11-20T00:00:00.000Z", lastWindow: null };
    expect(totalsProblem(t)).toBeNull();
    expect(totalsProblem({ ...t, platforms: ["euw1", "ph2"] })).toBe("platforms");
    expect(totalsProblem({ ...t, platforms: ["euw1", "euw1"] })).toBe("platforms");
    expect(totalsProblem({ ...t, tiers: ["DIAMOND IV"] })).toBe("tiers");
    expect(totalsProblem({ ...t, tiers: ["DIAMOND", "DIAMOND"] })).toBe("tiers");
    // A rank group's totals hold its own tiers only (1 Dec 2026); ARAM's and Arena's ("all") any of the frame's.
    expect(totalsProblem({ ...t, tiers: ["DIAMOND", "GOLD"] })).toBe("tiers");
    expect(totalsProblem({ ...t, category: "aram", group: ALL_RANKS, tiers: ["IRON", "EMERALD", "CHALLENGER"] })).toBeNull();
    // Summoner's Rift's totals of "all" (its distinct games, fix round of 1 Dec 2026) take any of the frame's tiers; ARAM's and Arena's never a rank group.
    expect(totalsProblem({ ...t, group: ALL_RANKS, tiers: ["GOLD", "MASTER"] })).toBeNull();
    expect(totalsProblem({ ...t, category: "arena" })).toBe("group");
    expect(totalsProblem({ ...t, category: "aram", group: "master-plus" })).toBe("group");
    expect(totalsProblem({ ...t, group: "diamond" })).toBe("group");
    expect(totalsProblem({ ...t, tiers: ["WOOD"] })).toBe("tiers");
    expect(totalsProblem({ ...t, category: "mayhem" })).toBe("category");
    expect(totalsProblem({ ...t, firstWindow: "yesterday" })).toBe("firstWindow");
    expect(totalsProblem({ ...t, n: -1 })).toBe("counts");
    expect(totalsProblem({ ...t, players: ["x"] })).toBe("unknown field");
  });
});

describe("effective games and a clear leader", () => {
  it("is the seats observed when every seat weighs the same, less when the weights differ, never more", () => {
    expect(effectiveGames({ n: 120, w: 120, w2: 120 })).toBe(120);
    expect(effectiveGames({ n: 120, w: 240, w2: 480 })).toBe(120);
    expect(effectiveGames({ n: 3, w: 6, w2: 14 })).toBeCloseTo(36 / 14, 10);
    expect(effectiveGames({ n: 2, w: 2, w2: 1 })).toBe(2);
    expect(effectiveGames({ n: 0, w: 0, w2: 0 })).toBe(0);
  });

  it("needs the games the design's research names before it calls a share clearly ahead", () => {
    const u = (n: number) => ({ n, w: n, w2: n, ww: 0 });
    const needed = (p1: number, p2: number) => {
      let n = 1;
      while (n < 10_000 && !clearlyAhead(u(Math.round(p1 * n)), u(Math.round(p2 * n)))) n += 1;
      return n;
    };
    // The research's table (docs/GLOBAL_BUILDS.md): 35, 73, 188, 265, 476, 534 and 995 games; within rounding.
    const table: Array<[number, number, number]> = [
      [0.6, 0.3, 35],
      [0.5, 0.3, 73],
      [0.3, 0.2, 188],
      [0.4, 0.3, 265],
      [0.12, 0.08, 476],
      [0.2, 0.15, 534],
      [0.35, 0.3, 995],
    ];
    for (const [p1, p2, games] of table) expect(Math.abs(needed(p1, p2) - games) / games, `${p1} vs ${p2}`).toBeLessThan(0.1);
  });

  it("is never clear between equal shares, nor for a rival with more, and reads weighted games", () => {
    expect(clearlyAhead({ n: 5000, w: 5000, w2: 5000, ww: 0 }, { n: 5000, w: 5000, w2: 5000, ww: 0 })).toBe(false);
    expect(clearlyAhead({ n: 100, w: 100, w2: 100, ww: 0 }, { n: 200, w: 200, w2: 200, ww: 0 })).toBe(false);
    expect(clearlyAhead({ n: 60, w: 60, w2: 60, ww: 0 }, { n: 30, w: 30, w2: 30, ww: 0 })).toBe(true);
    // The same shares from unequal weights are worth fewer games: not clear any more.
    expect(clearlyAhead({ n: 60, w: 60, w2: 600, ww: 0 }, { n: 30, w: 30, w2: 300, ww: 0 })).toBe(false);
    expect(clearlyAhead({ n: 20, w: 20, w2: 20, ww: 0 }, null)).toBe(true);
    expect(clearlyAhead({ n: 2, w: 2, w2: 2, ww: 0 }, null)).toBe(false);
  });
});

// Changed 1 Dec 2026 (the owner's request: "average out across the last 3 patches"): a view showed one patch, the current one or the previous one said so.
describe("the window a view pools", () => {
  const thresh = (n: number, over: Parameters<typeof seats>[2] = {}) => seats(n, { page: PAGE_A, spells: "4,14" }, over);

  it("counts the window's three patches together, each role's games added, a patch outside the window left out", () => {
    const v = shownRift([...rowsOf("16.22", thresh(60)), ...rowsOf("16.21", thresh(30)), ...rowsOf("16.20", thresh(20)), ...rowsOf("16.19", thresh(900))]);
    expect(v.builds.SUPPORT).toMatchObject({ games: 110, observed: 110 });
    expect(v.builds.SUPPORT!.spells.options[0]).toMatchObject({ key: "4,14", share: 1, games: 110 });
    expect(v.builds.SUPPORT!.page.total).toBe(110);
  });

  it("shows a champion from 100 games over the window, none of them on the current patch included", () => {
    const totals: GlobalBuildTotals[] = [{ patch: "16.21", category: "rift", group: "gold-platinum", n: 900, w: 9e5, platforms: ["kr"], tiers: ["GOLD"], firstWindow: null, lastWindow: null }];
    const v = shownRift(rowsOf("16.21", thresh(SHOW_GAMES)), { totals });
    expect(v.builds.SUPPORT!.games).toBe(SHOW_GAMES);
    expect(v.sample).toMatchObject({ currentPatch: "26.22", patches: ["26.21"], windowPatches: NAMES });
  });

  it("is 'few' with the most games in one role over the window, and 'none' where nothing was counted in it", () => {
    expect(rift([...rowsOf("16.22", thresh(40)), ...rowsOf("16.21", thresh(30)), ...rowsOf("16.20", thresh(20, { role: "BOTTOM" }))])).toEqual({ status: "few", category: "rift", games: 70, role: "SUPPORT", currentPatch: "26.22", patches: NAMES, rank: null });
    // Effective games, not seats: 150 seats of very unequal weights are worth fewer than 100.
    const few = rift(rowsOf("16.22", seats(150, { spells: "4,14" }, { weight: (i) => (i < 10 ? 50 : 1) })));
    expect(few.status).toBe("few");
    expect(few.status === "few" && few.games).toBeLessThan(SHOW_GAMES);
    expect(rift([])).toEqual({ status: "none", category: "rift", currentPatch: "26.22", patches: NAMES });
    expect(rift(rowsOf("16.19", thresh(900)))).toEqual({ status: "none", category: "rift", currentPatch: "26.22", patches: NAMES });
    // A season's first patch is a window of one.
    expect(rift(rowsOf("16.24", thresh(900)), { window: { current: "17.1", patches: ["17.1"] } })).toEqual({ status: "none", category: "rift", currentPatch: "27.1", patches: ["27.1"] });
  });

  it("pools a win rate as the seats' weights that won over all their weights: each patch weighs as much as its games do, not a third", () => {
    const v = shownRift([...rowsOf("16.22", thresh(100, { win: (i) => i < 60 })), ...rowsOf("16.21", thresh(100, { weight: () => 3, win: (i) => i < 40 })), ...rowsOf("16.20", thresh(100, { weight: () => 2, win: (i) => i < 50 }))]);
    // (60 × 1 + 40 × 3 + 50 × 2) / (100 + 300 + 200), not the three patches' 60%, 40% and 50% averaged.
    expect(v.builds.SUPPORT!.spells.options[0]!.winRate).toBeCloseTo(280 / 600, 10);
    expect(v.builds.SUPPORT!.observed).toBe(300);
    expect(v.builds.SUPPORT!.games).toBeCloseTo((600 * 600) / (100 + 900 + 400), 10);
  });

  it("says the category's sample over the window: the games added, the servers and tiers seen on any, the patches with games", () => {
    const totals: GlobalBuildTotals[] = [
      { patch: "16.22", category: "rift", group: "gold-platinum", n: 41_234, w: 9e6, platforms: ["kr", "euw1"], tiers: ["MASTER", "DIAMOND"], firstWindow: null, lastWindow: null },
      { patch: "16.21", category: "rift", group: "gold-platinum", n: 63_480, w: 9e6, platforms: ["oc1", "unknown", "kr"], tiers: ["CHALLENGER", "GOLD", "WOOD"], firstWindow: null, lastWindow: null },
      { patch: "16.20", category: "rift", group: "gold-platinum", n: 0, w: 0, platforms: [], tiers: [], firstWindow: null, lastWindow: null },
      { patch: "16.19", category: "rift", group: "gold-platinum", n: 999, w: 1, platforms: ["br1"], tiers: ["IRON"], firstWindow: null, lastWindow: null },
      { patch: "16.22", category: "arena", group: ALL_RANKS, n: 7, w: 1, platforms: ["na1"], tiers: [], firstWindow: null, lastWindow: null },
    ];
    const v = shownRift(rowsOf("16.22", thresh(200)), { totals });
    expect(v.sample).toEqual({ rank: null, currentPatch: "26.22", patches: ["26.22", "26.21"], windowPatches: NAMES, categoryGames: 41_234 + 63_480, platforms: ["oc1", "euw1", "kr"], tiers: ["GOLD", "DIAMOND", "MASTER", "CHALLENGER"] });
    // The patches are the totals' (written with every window's rows), never the champion's rows': pooled rows carry the current patch's name.
    expect(shownRift([...rowsOf("16.22", thresh(200)), ...rowsOf("16.20", thresh(5))]).sample).toMatchObject({ categoryGames: 0, patches: [] });
    const pooled = poolRows(rowsOf("16.20", thresh(200)), WINDOW);
    expect(pooled[0]!.patch).toBe("16.22");
    expect(shownRift(pooled, { totals: totals.slice(1, 3) }).sample.patches).toEqual(["26.21"]);
  });

  it("pools rows (poolRows): each value's counts added across patches, each kind trimmed to its total and 50 heaviest, the totals exact; pooled rows pass through", () => {
    const patchRows = (patch: string, from: number) => {
      const [row] = rowsOf(patch, seats(40, { item4: "3075" }), ...Array.from({ length: 30 }, (_, i) => seats(2, { item4: String(from + i) })));
      return { ...row!, kinds: trimKinds(row!.kinds) };
    };
    const rows = [patchRows("16.22", 3100), patchRows("16.21", 3120), patchRows("16.20", 3140), patchRows("16.19", 3200)];
    const [pooled, ...more] = poolRows(rows, WINDOW);
    expect(more).toEqual([]);
    expect(pooled).toMatchObject({ patch: "16.22", category: "rift", champion: 412, role: "UTILITY", n: 300, w: 300, w2: 300, tl: 300 });
    const item4 = pooled!.kinds.item4!;
    expect(item4).toHaveLength(STORED_VALUES_PER_KIND + 1);
    expect(item4[0]).toEqual(["", 300, 300, 300, 150]);
    // 3075 in all three patches, added; 3120 to 3129 and 3140 to 3149 in two (16.22's 3100–3129, 16.21's 3120–3149, 16.20's 3140–3169), the others in one.
    expect(item4[1]).toEqual(["3075", 120, 120, 120, 60]);
    expect(item4.slice(2, 22).map((e) => e[0])).toEqual([...Array.from({ length: 10 }, (_, i) => String(3120 + i)), ...Array.from({ length: 10 }, (_, i) => String(3140 + i))]);
    expect(item4.slice(2, 22).every((e) => e[1] === 4)).toBe(true);
    expect(item4.some((e) => e[0] === "3200")).toBe(false);
    expect(poolRows([pooled!], WINDOW)).toEqual([pooled]);
    expect(poolRows(rows, { current: "16.23", patches: ["16.23"] })).toEqual([]);
  });

  it("leaves out a value whose item or rune the current data cannot name, its seats kept in the part's games", () => {
    const rows = rowsOf("16.22", seats(400, { core: "3190>3107>3109", page: PAGE_B }), seats(300, { core: "3190>3050>3107", page: PAGE_A }), seats(300, { core: "3050>3190>3107", page: PAGE_A }));
    const removed = { ...icons, known: (kind: "item" | "rune", id: number) => !(kind === "item" && id === 3109) && !(kind === "rune" && id === 8465) };
    const b = shownRift(rows, { icons: removed }).builds.SUPPORT!;
    expect(b.core.total).toBe(1000);
    expect(b.core.options.map((o) => [o.key, o.share])).toEqual([
      ["3050>3190>3107", 0.3],
      ["3190>3050>3107", 0.3],
    ]);
    // The rival is the next value shown, not the one left out: 300 against 300 is not clear.
    expect(b.core.clear).toBe(false);
    expect(b.page.options.map((o) => o.key)).toEqual([PAGE_A]);
    expect(b.page.options[0]!.share).toBe(0.6);
    // Every id named: shown as counted.
    expect(shownRift(rows).builds.SUPPORT!.core.options.map((o) => o.key)).toEqual(["3190>3107>3109", "3050>3190>3107", "3190>3050>3107"]);
  });

  // Added 1 Dec 2026 (review): the rival was taken from the nameable values only, so a leader a hidden value outnumbered could still be "Most common".
  it("never calls the leader clear when a value left out has at least its seats; a lighter one left out does not stop it", () => {
    const removed = { ...icons, known: (kind: "item" | "rune", id: number) => !(kind === "item" && id === 3109) };
    // Left out: 450 seats with an item removed since; shown: 400 against 150, clearly ahead of the next shown value.
    const outnumbered = rowsOf("16.22", seats(450, { core: "3190>3107>3109" }), seats(400, { core: "3050>3190>3107" }), seats(150, { core: "3190>3050>3107" }));
    const b = shownRift(outnumbered, { icons: removed }).builds.SUPPORT!;
    expect(b.core.options.map((o) => [o.key, o.share])).toEqual([
      ["3050>3190>3107", 0.4],
      ["3190>3050>3107", 0.15],
    ]);
    expect(clearlyAhead({ n: 400, w: 400, w2: 400, ww: 0 }, { n: 150, w: 150, w2: 150, ww: 0 })).toBe(true);
    expect(b.core.clear).toBe(false);
    // As many seats as the leader: not clear either.
    const tied = rowsOf("16.22", seats(400, { core: "3190>3107>3109" }), seats(400, { core: "3050>3190>3107" }), seats(150, { core: "3190>3050>3107" }));
    expect(shownRift(tied, { icons: removed }).builds.SUPPORT!.core.clear).toBe(false);
    // Fewer seats than the leader: the leader is clear against the next shown value, as before.
    const lighter = rowsOf("16.22", seats(100, { core: "3190>3107>3109" }), seats(600, { core: "3050>3190>3107" }), seats(300, { core: "3190>3050>3107" }));
    expect(shownRift(lighter, { icons: removed }).builds.SUPPORT!.core.clear).toBe(true);
  });

  it("chooses the rows whose kinds the page reads from the counts alone, pooled: the roles with 100 games and Arena's row", () => {
    const counts = [...rowsOf("16.22", thresh(60), thresh(150, { role: "BOTTOM" })), ...rowsOf("16.21", thresh(60), thresh(30, { role: "TOP" })), ...rowsOf("16.20", seats(120, { augment: ["41"] }, { category: "arena", role: "all" }))].map(({ kinds: _k, ...r }) => r);
    // Summoner's Rift's for All ranks (its groups added up) and for each group with the games; the seats here are all Gold–Platinum's.
    expect(shownRowKeys(counts, WINDOW)).toEqual([
      { category: "rift", role: "UTILITY", group: ALL_RANKS },
      { category: "rift", role: "BOTTOM", group: ALL_RANKS },
      { category: "rift", role: "UTILITY", group: "gold-platinum" },
      { category: "rift", role: "BOTTOM", group: "gold-platinum" },
      { category: "arena", role: "all", group: ALL_RANKS },
    ]);
    expect(shownRowKeys(counts, { current: "16.22", patches: ["16.22"] })).toEqual([
      { category: "rift", role: "BOTTOM", group: ALL_RANKS },
      { category: "rift", role: "BOTTOM", group: "gold-platinum" },
    ]);
    // ARAM's one row, with its 100 games over the window.
    const aram = rowsOf("16.21", seats(130, { spells: "4,32" }, { category: "aram", role: "all" })).map(({ kinds: _k, ...r }) => r);
    expect(shownRowKeys([...counts, ...aram], WINDOW)).toContainEqual({ category: "aram", role: "all", group: ALL_RANKS });
  });
});

describe("Summoner's Rift's roles", () => {
  it("shows the roles with 100 games, most first, each with its share of every role's games, the most common the default", () => {
    const rows = rowsOf("16.22", seats(700, { spells: "4,14" }), seats(150, { spells: "4,7" }, { role: "BOTTOM" }), seats(50, { spells: "4,12" }, { role: "TOP" }), seats(100, { spells: "4,14" }, { role: "MIDDLE" }));
    const v = shownRift(rows);
    expect(v.roles.map((r) => r.role)).toEqual(["SUPPORT", "ADC", "MID"]);
    expect(v.roles.map((r) => r.games)).toEqual([700, 150, 100]);
    expect(v.roles.map((r) => r.share)).toEqual([0.7, 0.15, 0.1]);
    expect(v.defaultRole).toBe("SUPPORT");
    expect(Object.keys(v.builds).sort()).toEqual(["ADC", "MID", "SUPPORT"]);
    expect(v.builds.TOP).toBeUndefined();
    expect(shownGlobalRole(v, "ADC")).toBe("ADC");
    expect(shownGlobalRole(v, "TOP")).toBe("SUPPORT");
    expect(shownGlobalRole(v, null)).toBe("SUPPORT");
    expect(shownGlobalRole(v, "MID")).toBe("MID");
  });

  // Changed 30 Nov 2026 (review statistics-2): the roles were ordered by effective games (a measure of precision), so a 33% role opened before a 67% one.
  it("weighs the shares: a role of fewer heavier seats can be the most common, and then it comes first and is the default", () => {
    const rows = rowsOf("16.22", seats(300, { spells: "4,14" }, { weight: () => 1 }), seats(200, { spells: "4,7" }, { role: "BOTTOM", weight: () => 3 }));
    const v = shownRift(rows);
    expect(v.roles.map((r) => r.role)).toEqual(["ADC", "SUPPORT"]); // shares 600 against 300 of 900, though 200 against 300 games
    expect(v.roles[0]!.share).toBeCloseTo(600 / 900, 10);
    expect(v.defaultRole).toBe("ADC");
  });

  it("opens on the role with the largest share, not the most effective games", () => {
    const row = (role: GlobalBuildRow["role"], n: number, w: number, effective: number): GlobalBuildRow => ({ patch: "16.22", category: "rift", champion: 103, role, group: "gold-platinum", n, w, w2: (w * w) / effective, ww: w / 2, tl: n, kinds: {} });
    const v = shownRift([row("MIDDLE", 400, 6_000, 150), row("TOP", 250, 4_000, 200)]);
    expect(v.defaultRole).toBe("MID");
    expect(v.roles.map((r) => [r.role, Math.round(r.games), r.share])).toEqual([
      ["MID", 150, 0.6],
      ["TOP", 200, 0.4],
    ]);
    // Equal shares: more games first, then the positions' order.
    const tie = shownRift([row("TOP", 300, 3_000, 120), row("MIDDLE", 300, 3_000, 180), row("JUNGLE", 300, 3_000, 180)]);
    expect(tie.roles.map((r) => r.role)).toEqual(["JUNGLE", "MID", "TOP"]);
  });

  it("marks a role under 500 games as a small sample", () => {
    expect(shownRift(rowsOf("16.22", seats(SMALL_SAMPLE_GAMES - 1, { spells: "4,14" }))).builds.SUPPORT!.small).toBe(true);
    expect(shownRift(rowsOf("16.22", seats(SMALL_SAMPLE_GAMES, { spells: "4,14" }))).builds.SUPPORT!.small).toBe(false);
  });
});

describe("a part's configurations", () => {
  it("shows up to three observed configurations of 10 games and 5%, most common first, with their shares", () => {
    const groups = [
      seats(400, { core: "3190>3107>3109" }),
      seats(300, { core: "3190>3109>3107" }), // the same items in another order: its own configuration
      seats(150, { core: "3190>3050>3109" }),
      seats(100, { core: "3050>3190>3109" }),
      seats(40, { core: "3222>3190>3109" }), // 4%: under 5%
      seats(10, { core: "3107>3109>3190" }),
    ];
    const b = shownRift(rowsOf("16.22", ...groups)).builds.SUPPORT!;
    expect(b.core.status).toBe("shown");
    expect(b.core.total).toBe(1000);
    expect(b.core.options.map((o) => o.key)).toEqual(["3190>3107>3109", "3190>3109>3107", "3190>3050>3109"]);
    expect(b.core.options.map((o) => o.share)).toEqual([0.4, 0.3, 0.15]);
    expect(b.core.options[0]!.value.map((i) => i.name)).toEqual(["Item 3190", "Item 3107", "Item 3109"]);
    expect(b.core.options[1]!.value.map((i) => i.name)).toEqual(["Item 3190", "Item 3109", "Item 3107"]);
    // 400 against 300 of 1,000: the leader's share of the two is 57%, clear on 700 games.
    expect(b.core.clear).toBe(true);
  });

  it("calls the top ones close when the first is not clearly ahead of the next", () => {
    const b = shownRift(rowsOf("16.22", seats(110, { spells: "4,14" }), seats(100, { spells: "4,12" }))).builds.SUPPORT!;
    expect(b.spells.options.map((o) => o.key)).toEqual(["4,14", "4,12"]);
    expect(b.spells.clear).toBe(false);
  });

  it("compares the first with the next most common value even when that one is not shown", () => {
    // The rival has 9 seats of a heavy weight: fewer than 10 effective games, so it is not shown, but
    // it holds nearly as much of the part as the leader; the 40 others hold under 5% each.
    const others = Array.from({ length: 40 }, (_, i) => seats(30, { boots: String(3100 + i) }));
    const rows = rowsOf("16.22", seats(300, { boots: "3047" }), seats(9, { boots: "3158" }, { weight: () => 30 }), ...others);
    const b = shownRift(rows).builds.SUPPORT!;
    expect(b.boots.options.map((o) => o.key)).toEqual(["3047"]);
    expect(b.boots.clear).toBe(false);
    // Without that rival, the next is one of the 30-seat values: the leader is clearly ahead of it.
    expect(shownRift(rowsOf("16.22", seats(300, { boots: "3047" }), ...others)).builds.SUPPORT!.boots).toMatchObject({ clear: true, options: [{ key: "3047" }] });
  });

  it("is 'few' under 50 effective games that record it, and 'varied' when none is common enough", () => {
    const rows = rowsOf("16.22", seats(200, { spells: "4,14" }), seats(PART_MIN_GAMES - 1, { build: "3190>3107>3109>3222>3050" }));
    const b = shownRift(rows).builds.SUPPORT!;
    expect(b.build).toEqual({ status: "few", total: PART_MIN_GAMES - 1, options: [], clear: false });
    expect(b.page).toEqual({ status: "few", total: 0, options: [], clear: false });
    const varied = rowsOf("16.22", ...Array.from({ length: 25 }, (_, i) => seats(8, { item4: String(3000 + i) })));
    expect(shownRift(varied).builds.SUPPORT!.alternatives.item4).toEqual({ status: "varied", total: 200, options: [], clear: false });
  });

  it("reads a part's share of all its seats, its rarer values trimmed away included", () => {
    const tail = Array.from({ length: 60 }, (_, i) => seats(5, { item5: String(3100 + i) }));
    const [row] = rowsOf("16.22", seats(200, { item5: "3075" }), ...tail);
    const trimmed = { ...row!, kinds: trimKinds(row!.kinds) };
    expect(trimmed.kinds.item5).toHaveLength(MAX_VALUES_PER_KIND + 1);
    const part = shownRift([trimmed]).builds.SUPPORT!.alternatives.item5;
    expect(part.total).toBe(500);
    expect(part.options[0]).toMatchObject({ key: "3075", share: 0.4 });
  });

  // Added 30 Nov 2026 (review statistics-3): each choice showed its own effective games beside a share of the part's, so a rarer choice could show more games, and the choices more than the part.
  it("gives each choice its share of the part's games: the games follow the shares and add up to at most the part's", () => {
    const rows = rowsOf("16.22", seats(120, { boots: "3047" }), seats(80, { boots: "3006" }, { weight: () => 8 }));
    const boots = shownRift(rows).builds.SUPPORT!.boots;
    expect(boots.total).toBeCloseTo((760 * 760) / (120 + 80 * 64), 10);
    const [first, second] = boots.options;
    expect([first!.key, second!.key]).toEqual(["3006", "3047"]);
    expect(first!.share).toBeCloseTo(640 / 760, 10);
    expect(first!.games).toBeCloseTo(first!.share * boots.total, 10);
    expect(second!.games).toBeCloseTo(second!.share * boots.total, 10);
    expect(first!.games).toBeGreaterThan(second!.games);
    expect(first!.games + second!.games).toBeLessThanOrEqual(boots.total + 1e-9);
    // Each choice's own effective games stay for its win rate's precision.
    expect([first!.sampleGames, second!.sampleGames]).toEqual([80, 120]);
  });

  it("shows a Summoner's Rift win rate from 100 effective games only, with its likely range", () => {
    const rows = rowsOf("16.22", seats(WIN_RATE_GAMES, { spells: "4,14" }, { win: (i) => i < 60 }), seats(WIN_RATE_GAMES - 1, { spells: "4,12" }));
    const [first, second] = shownRift(rows).builds.SUPPORT!.spells.options;
    expect(first!.winRate).toBeCloseTo(0.6, 10);
    expect(first!.winRange!.low).toBeLessThan(0.6);
    expect(first!.winRange!.high).toBeGreaterThan(0.6);
    expect(second).toMatchObject({ winRate: null, winRange: null });
  });

  it("weighs a win rate by the seats' weights", () => {
    const rows = rowsOf("16.22", seats(200, { spells: "4,14" }, { weight: (i) => (i < 100 ? 3 : 1), win: (i) => i < 100 }));
    expect(shownRift(rows).builds.SUPPORT!.spells.options[0]!.winRate).toBeCloseTo(0.75, 10);
  });

  it("decodes every Rift part to icons with names", () => {
    const rows = rowsOf("16.22", seats(200, { page: PAGE_A, spells: "4,14", skills: "QEW|QWE", start: "2003,2003,3865", boots: "none", core: "3190>3107>3109", build: "3190>3107>3109>3222>3050", item4: "3222", item5: "3050", item6: "3075" }));
    const b = shownRift(rows).builds.SUPPORT!;
    expect(b.page.options[0]!.value).toEqual({
      primaryTree: icons.rune(8400),
      keystone: icons.rune(8439),
      primary: [icons.rune(8463), icons.rune(8473), icons.rune(8242)],
      secondaryTree: icons.rune(8300),
      secondary: [icons.rune(8304), icons.rune(8347)],
      shards: [icons.shard(5007, 0), icons.shard(5008, 1), icons.shard(5001, 2)],
    });
    expect(b.spells.options[0]!.value).toEqual([icons.spell(4), icons.spell(14)]);
    expect(b.skills.options[0]!.value).toEqual({ order: ["Q", "E", "W"], first: ["Q", "W", "E"] });
    expect(b.start.options[0]!.value).toEqual([{ icon: icons.item(2003), count: 2 }, { icon: icons.item(3865), count: 1 }]);
    expect(b.boots.options[0]!.value).toBe("none");
    expect(b.build.options[0]!.value.map((i) => i.name)).toEqual(["Item 3190", "Item 3107", "Item 3109", "Item 3222", "Item 3050"]);
    expect(b.alternatives.item6.options[0]!.value).toEqual(icons.item(3075));
    for (const part of [b.page, b.spells, b.skills, b.start, b.boots, b.core, b.build, b.alternatives.item4]) expect(part.options[0]!.share).toBe(1);
  });
});

describe("Arena", () => {
  const arena = (rows: GlobalBuildRow[], over: Partial<GlobalBuildsInput> = {}) => globalBuildsView(input(rows, { championName: "Garen", ...over }), "arena");
  const games = (n: number) => seats(n, { augment: ["41", "18", "313"], aitem: ["3078", "3053"], boots: "3047", skills: "QEW|QWE" }, { category: "arena", role: "all", champion: 86, win: () => true });

  it("shows augments with their names and rarities, items, boots and the skill order, by popularity only: no win rate at all", () => {
    const rows = rowsOf("16.22", games(300), seats(100, { augment: ["36"], aitem: ["3065"], boots: "none", skills: "EQW|EQW" }, { category: "arena", role: "all", champion: 86 }));
    // Each augment named by the newest patch of the window that names it; a name of a patch outside the window is not read.
    const v = arena(rows, { names: [{ patch: "16.22", kind: "augment", id: 41, name: "Goliath", rarity: "prismatic" }, { patch: "16.21", kind: "augment", id: 18, name: "Courage of the Colossus", rarity: "prismatic" }, { patch: "16.20", kind: "augment", id: 41, name: "Old name", rarity: null }, { patch: "16.19", kind: "augment", id: 313, name: "Outside", rarity: "gold" }] });
    if (v.status !== "shown" || v.category !== "arena") throw new Error(v.status);
    expect(v).toMatchObject({ games: 400, observed: 400, small: true });
    expect(v.augments.options.map((o) => o.value)).toEqual([
      { id: 18, name: "Courage of the Colossus", rarity: "prismatic" },
      { id: 313, name: "Augment 313", rarity: null },
      { id: 41, name: "Goliath", rarity: "prismatic" },
    ]);
    // Each augment's share is of the seats (every seat took several).
    expect(v.augments.options.map((o) => o.share)).toEqual([0.75, 0.75, 0.75]);
    expect(v.aitems.options.map((o) => o.key)).toEqual(["3053", "3078", "3065"]);
    expect(v.boots.options.map((o) => o.key)).toEqual(["3047", "none"]);
    expect(v.skills.options.map((o) => o.key)).toEqual(["QEW|QWE", "EQW|EQW"]);
    for (const part of [v.augments, v.aitems, v.boots, v.skills]) for (const o of part.options) expect(o).toMatchObject({ winRate: null, winRange: null });
  });

  it("pools its window on its own, apart from Summoner's Rift's, with its own states", () => {
    const rows = [...rowsOf("16.22", seats(500, { spells: "4,14" }, { champion: 86, role: "TOP" })), ...rowsOf("16.21", games(80)), ...rowsOf("16.20", games(70))];
    const t = (patch: string, category: "rift" | "arena"): GlobalBuildTotals => ({ patch, category, group: category === "rift" ? "gold-platinum" : ALL_RANKS, n: 10, w: 10, platforms: [], tiers: [], firstWindow: null, lastWindow: null });
    const views = globalBuildsViews(input(rows, { championName: "Garen", totals: [t("16.22", "rift"), t("16.21", "arena"), t("16.20", "arena")] }));
    expect(views.views.rift).toMatchObject({ status: "shown", sample: { patches: ["26.22"] } });
    expect(views.views.arena).toMatchObject({ status: "shown", games: 150, sample: { patches: ["26.21", "26.20"], windowPatches: NAMES } });
    expect(views.views.mayhem).toEqual({ status: "blocked", category: "mayhem" });
    expect(arena(rowsOf("16.22", games(20)))).toEqual({ status: "few", category: "arena", games: 20, role: null, currentPatch: "26.22", patches: NAMES, rank: null });
    expect(arena([])).toEqual({ status: "none", category: "arena", currentPatch: "26.22", patches: NAMES });
  });
});

// Added 1 Dec 2026 (the owner's request: "Be sure to include ARAAM in the builds and runes not just mayhem").
describe("ARAM", () => {
  const aram = (rows: GlobalBuildRow[], over: Partial<GlobalBuildsInput> = {}) => globalBuildsView(input(rows, { championName: "Jinx", ...over }), "aram");
  const shownAram = (rows: GlobalBuildRow[], over: Partial<GlobalBuildsInput> = {}): AramShownView => {
    const v = aram(rows, over);
    if (v.status !== "shown" || v.category !== "aram") throw new Error(`not shown: ${v.status}`);
    return v;
  };
  const VALUES = { page: PAGE_A, spells: "4,32", skills: "QWE|QWE", start: "1055,2003,2003", boots: "3006", core: "6672>3031>3094", build: "6672>3031>3094>3036>3072", item4: "3036", item5: "3072", item6: "3026" };
  const games = (n: number, values: GlobalObservation["values"] = VALUES, win = (i: number) => i % 5 < 3) => seats(n, values, { category: "aram", role: "all", champion: 222, win });

  it("shows Summoner's Rift's parts with no role, from 100 games over the window, win rates from 100 games with their likely ranges", () => {
    const rows = [...rowsOf("16.22", games(150)), ...rowsOf("16.21", games(90, { ...VALUES, page: PAGE_B, spells: "4,7" }))];
    const v = shownAram(rows);
    expect(v).toMatchObject({ status: "shown", category: "aram", games: 240, observed: 240, small: true });
    expect("roles" in v).toBe(false);
    expect(v.page.options.map((o) => o.key)).toEqual([PAGE_A, PAGE_B]);
    expect(v.spells.options.map((o) => o.key)).toEqual(["4,32", "4,7"]);
    expect(v.core.options[0]!.value.map((i) => i.name)).toEqual(["Item 6672", "Item 3031", "Item 3094"]);
    expect(v.build.options[0]!.key).toBe("6672>3031>3094>3036>3072");
    expect(v.alternatives.item6.options[0]!.key).toBe("3026");
    // Win rates as on Summoner's Rift: from 100 games, with the range; under it none.
    expect(v.page.options[0]).toMatchObject({ games: 150, winRate: 0.6 });
    expect(v.page.options[0]!.winRange!.low).toBeLessThan(0.6);
    expect(v.page.options[1]).toMatchObject({ games: 90, winRate: null, winRange: null });
  });

  it("is counted apart: a champion's ARAM rows never join its Summoner's Rift or Arena views, nor theirs ARAM's", () => {
    const rift = rowsOf("16.22", seats(400, { spells: "4,14" }, { champion: 222, role: "BOTTOM" }));
    const arena = rowsOf("16.22", seats(300, { augment: ["41"] }, { category: "arena", role: "all", champion: 222 }));
    const views = globalBuildsViews(input([...rift, ...arena], { championName: "Jinx" }));
    expect(views.views.aram).toEqual({ status: "none", category: "aram", currentPatch: "26.22", patches: NAMES });
    const withAram = globalBuildsViews(input([...rift, ...arena, ...rowsOf("16.22", games(120))], { championName: "Jinx" }));
    expect(withAram.views.aram).toMatchObject({ status: "shown", games: 120 });
    // Summoner's Rift and Arena read as they did without ARAM's rows.
    expect(withAram.views.rift).toEqual(views.views.rift);
    expect(withAram.views.arena).toEqual(views.views.arena);
    expect(views.views.mayhem).toEqual({ status: "blocked", category: "mayhem" });
    // A row stored with a Rift position under ARAM is not ARAM's (one role, "all").
    expect(rowProblem({ ...rowsOf("16.22", games(10))[0]!, role: "BOTTOM" })).toBe("role");
  });

  it("is 'few' with its games over the window and 'none' where nothing was counted, with no role", () => {
    expect(aram(rowsOf("16.21", games(30)))).toEqual({ status: "few", category: "aram", games: 30, role: null, currentPatch: "26.22", patches: NAMES, rank: null });
    expect(aram([])).toEqual({ status: "none", category: "aram", currentPatch: "26.22", patches: NAMES });
  });

  it("says its own sample: ARAM's totals only", () => {
    const t = (patch: string, category: "rift" | "arena" | "aram", n: number): GlobalBuildTotals => ({ patch, category, group: category === "rift" ? "gold-platinum" : ALL_RANKS, n, w: n, platforms: ["euw1"], tiers: ["GOLD"], firstWindow: null, lastWindow: null });
    const v = shownAram(rowsOf("16.22", games(150)), { totals: [t("16.22", "rift", 5000), t("16.22", "arena", 900), t("16.22", "aram", 1200), t("16.21", "aram", 800)] });
    expect(v.sample).toMatchObject({ categoryGames: 2000, patches: ["26.22", "26.21"], platforms: ["euw1"], tiers: ["GOLD"] });
  });
});

// Added 1 Dec 2026 (the owner's request: "Ensure players can distinguish between rank-specific and global statistics, with appropriate sample sizes and clear indications when there is insufficient data").
describe("Summoner's Rift's rank groups", () => {
  const thresh = (n: number, group: StoredRankGroup, over: Parameters<typeof seats>[2] = {}) => seats(n, { page: PAGE_A, spells: "4,14" }, { group, ...over });

  it("name four groups of the ladder's tiers, each tier in one, and read the address's rank", () => {
    expect(RANK_GROUPS).toEqual(["iron-silver", "gold-platinum", "emerald-diamond", "master-plus"]);
    expect(RANK_GROUPS.flatMap((g) => RANK_GROUP_TIERS[g])).toEqual(FRAME_TIERS);
    expect(FRAME_TIERS.map(rankGroupOf)).toEqual(["iron-silver", "iron-silver", "iron-silver", "gold-platinum", "gold-platinum", "emerald-diamond", "emerald-diamond", "master-plus", "master-plus", "master-plus"]);
    expect(validGroup("rift", "gold-platinum")).toBe(true);
    expect(validGroup("rift", ALL_RANKS)).toBe(false);
    expect(validGroup("aram", ALL_RANKS)).toBe(true);
    expect(validGroup("arena", "master-plus")).toBe(false);
    expect(isRankGroup("diamond")).toBe(false);
    expect(rankGroupFromParam("gold-platinum")).toBe("gold-platinum");
    for (const v of [null, undefined, "", "all", "GOLD-PLATINUM", "gold"]) expect(rankGroupFromParam(v), String(v)).toBeNull();
  });

  it("draws Master and above four times as often as their ladder share, every other stratum in proportion to its players", () => {
    expect(MASTER_PLUS_BOOST).toBe(4);
    const shares = stratumShares([
      { tier: "GOLD", players: 6_000 },
      { tier: "DIAMOND", players: 3_000 },
      { tier: "MASTER", players: 500 },
      { tier: "CHALLENGER", players: 250 },
    ]);
    // 6,000 + 3,000 + 4 × 750 = 12,000.
    expect(shares).toEqual([0.5, 0.25, 2_000 / 12_000, 1_000 / 12_000]);
    expect(stratumShares([{ tier: "IRON", players: 0 }])).toEqual([0]);
  });

  it("stores a game reached through players of two groups in each group's row, and the groups add up to All ranks", () => {
    const rows = rowsOf("16.22", thresh(300, "gold-platinum"), thresh(200, "emerald-diamond", { weight: () => 2 }), thresh(50, "master-plus"));
    expect(rows.map((r) => [r.group, r.n])).toEqual([
      ["gold-platinum", 300],
      ["emerald-diamond", 200],
      ["master-plus", 50],
    ]);
    for (const r of rows) expect(rowProblem(r)).toBeNull();
    const all = shownRift(rows);
    expect(all.rank).toBeNull();
    expect(all.builds.SUPPORT).toMatchObject({ observed: 550 });
    // All ranks is the groups added: Σw 300 + 400 + 50, Σw² 300 + 800 + 50.
    expect(all.builds.SUPPORT!.games).toBeCloseTo((750 * 750) / 1150, 10);
    // The same from rows the page's read pooled already (allRanksRows): the views agree.
    const pooledAll = poolRows(allRanksRows(rows), WINDOW);
    expect(pooledAll).toHaveLength(1);
    expect(pooledAll[0]!.group).toBe(ALL_RANKS);
    expect(shownRift([...rows, ...pooledAll]).builds.SUPPORT).toEqual(all.builds.SUPPORT);
  });

  it("works out a group's roles, shares and win rates within the group, each from its own effective games", () => {
    const rows = rowsOf(
      "16.22",
      thresh(400, "gold-platinum", { win: (i) => i < 200 }),
      thresh(150, "gold-platinum", { role: "BOTTOM" }),
      thresh(300, "master-plus", { role: "BOTTOM", win: (i) => i < 210 }),
      thresh(50, "master-plus"),
    );
    const views = globalBuildsViews(input(rows));
    const gold = views.riftRanks["gold-platinum"];
    const master = views.riftRanks["master-plus"];
    if (gold.status !== "shown" || gold.category !== "rift" || master.status !== "shown" || master.category !== "rift") throw new Error("not shown");
    expect(gold.rank).toBe("gold-platinum");
    expect(gold.roles.map((r) => [r.role, r.games, r.share])).toEqual([
      ["SUPPORT", 400, 400 / 550],
      ["ADC", 150, 150 / 550],
    ]);
    expect(gold.builds.SUPPORT!.spells.options[0]!.winRate).toBeCloseTo(0.5, 10);
    // Master and above: the bot lane alone (its support has 50 games), its own win rate.
    expect(master.roles.map((r) => r.role)).toEqual(["ADC"]);
    expect(master.defaultRole).toBe("ADC");
    expect(master.builds.ADC!.spells.options[0]!.winRate).toBeCloseTo(0.7, 10);
    expect(master.builds.ADC!.small).toBe(true);
    // All ranks: every group's seats, its own shares.
    const all = views.views.rift;
    if (all.status !== "shown" || all.category !== "rift") throw new Error("not shown");
    expect(all.roles.map((r) => [r.role, r.games])).toEqual([
      ["ADC", 450],
      ["SUPPORT", 450],
    ]);
  });

  it("says a group with too few games is 'few' with its games (0 where it has none), and the other categories ignore the rank", () => {
    const rows = rowsOf("16.22", thresh(600, "gold-platinum"), thresh(42, "emerald-diamond"));
    const views = globalBuildsViews(input(rows));
    expect(views.riftRanks["emerald-diamond"]).toEqual({ status: "few", category: "rift", games: 42, role: "SUPPORT", currentPatch: "26.22", patches: NAMES, rank: "emerald-diamond" });
    expect(views.riftRanks["iron-silver"]).toEqual({ status: "few", category: "rift", games: 0, role: null, currentPatch: "26.22", patches: NAMES, rank: "iron-silver" });
    // The page's view for a rank: the group's where All ranks is shown; All ranks otherwise.
    expect(riftViewFor(views, "emerald-diamond")).toBe(views.riftRanks["emerald-diamond"]);
    expect(riftViewFor(views, null)).toBe(views.views.rift);
    const none = globalBuildsViews(input([]));
    expect(riftViewFor(none, "gold-platinum")).toBe(none.views.rift);
    // ARAM and Arena have no groups: a rank asked for changes nothing.
    const aram = rowsOf("16.22", seats(150, { spells: "4,32" }, { category: "aram", role: "all" }));
    expect(globalBuildsView(input(aram), "aram", "master-plus")).toEqual(globalBuildsView(input(aram), "aram"));
  });

  it("says each group's sample from its own totals, and All ranks' from every group's added", () => {
    const t = (group: StoredRankGroup, n: number, tiers: string[], category: "rift" | "aram" = "rift"): GlobalBuildTotals => ({ patch: "16.22", category, group, n, w: n, platforms: ["euw1"], tiers, firstWindow: null, lastWindow: null });
    const totals = [t("iron-silver", 300, ["SILVER"]), t("gold-platinum", 500, ["GOLD", "PLATINUM"]), t("master-plus", 40, ["CHALLENGER"]), t(ALL_RANKS, 900, ["GOLD"], "aram")];
    const rows = rowsOf("16.22", thresh(600, "gold-platinum"));
    const views = globalBuildsViews(input(rows, { totals }));
    expect(views.views.rift).toMatchObject({ sample: { rank: null, categoryGames: 840, tiers: ["SILVER", "GOLD", "PLATINUM", "CHALLENGER"] } });
    expect(views.riftRanks["gold-platinum"]).toMatchObject({ sample: { rank: "gold-platinum", categoryGames: 500, tiers: ["GOLD", "PLATINUM"] } });
    // With the patch's distinct games kept (group "all", fix round of 1 Dec 2026), All ranks reads them: a game reached through two groups counts once there; each group keeps its own.
    const exact = globalBuildsViews(input(rows, { totals: [...totals, t(ALL_RANKS, 820, ["SILVER", "GOLD", "PLATINUM", "CHALLENGER"])] }));
    expect(exact.views.rift).toMatchObject({ sample: { rank: null, categoryGames: 820 } });
    expect(exact.riftRanks["gold-platinum"]).toMatchObject({ sample: { categoryGames: 500 } });
    // A patch without it (counted before it was kept) adds its groups'.
    const mixed = globalBuildsViews(input(rows, { totals: [...totals, t(ALL_RANKS, 820, ["GOLD"]), { ...t("gold-platinum", 70, ["GOLD"]), patch: "16.21" }] }));
    expect(mixed.views.rift).toMatchObject({ sample: { categoryGames: 890, patches: ["26.22", "26.21"] } });
  });
});

describe("ARAM: Mayhem and failures", () => {
  it("is always blocked: Riot keeps its matches private", () => {
    const rows = rowsOf("16.22", seats(900, { spells: "4,14" }));
    expect(globalBuildsView(input(rows), "mayhem")).toEqual({ status: "blocked", category: "mayhem" });
    expect(globalBuildsView(input([{ ...rows[0]!, category: "mayhem" as never }]), "rift")).toEqual({ status: "none", category: "rift", currentPatch: "26.22", patches: NAMES });
  });

  it("says unavailable when the read failed, Mayhem's line apart", () => {
    const rift = { status: "unavailable", category: "rift" };
    expect(unavailableGlobalBuilds("Thresh")).toEqual({ championName: "Thresh", currentPatch: null, views: { rift, arena: { status: "unavailable", category: "arena" }, aram: { status: "unavailable", category: "aram" }, mayhem: { status: "blocked", category: "mayhem" } }, riftRanks: { "iron-silver": rift, "gold-platinum": rift, "emerald-diamond": rift, "master-plus": rift } });
  });

  it("names every category's kinds", () => {
    expect(KINDS_OF.rift).toEqual(["page", "spells", "skills", "start", "boots", "core", "build", "item4", "item5", "item6"]);
    expect(KINDS_OF.arena).toEqual(["augment", "aitem", "boots", "skills"]);
    expect(KINDS_OF.aram).toEqual(KINDS_OF.rift);
  });
});
