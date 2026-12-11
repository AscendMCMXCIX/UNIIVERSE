import { comparePatches, publicPatchName } from "@/domain/patch";
import { RIOT_PLATFORM_LIST } from "@/domain/riot-platforms";
import { RIOT_POSITION_TO_ROLE, ROLE_TO_RIOT_POSITION, type Role } from "@/domain/roles";
import { wilsonInterval } from "@/domain/statistics";
import type { BuildIcon, IconResolver, SkillKey } from "@/domain/build-icons";

/*
  CHAMPION INTEL's GLOBAL BUILDS (docs/GLOBAL_BUILDS.md, the design; the owner's requests of 30 Nov
  and 1 Dec 2026): what players of every rank play on a champion, from a weighted sample of public
  matches of the players on the ranked ladders of every supported region (Iron IV to Challenger:
  FRAME_FLOOR), counted together over the last three patches (WINDOW_PATCHES), never the team's own
  games.
  This module is the contract between the collector, the storage, the ingestion route and the page:

  - the categories (Summoner's Rift, Arena, ARAM, ARAM: Mayhem) and how a match is classified, by
    its own record (queueId, mapId, gameMode), never by the list it came from: each is counted apart,
    never mixed with another (ARAM, the owner's request of 1 Dec 2026: "Be sure to include ARAAM in
    the builds and runes not just mayhem"); Summoner's Rift is Ranked Solo/Duo only (RIFT_QUEUES);
  - Summoner's Rift's rank groups (RANK_GROUPS: Iron–Silver, Gold–Platinum, Emerald–Diamond, Master
    and above; the owner's request of 1 Dec 2026 to tell rank-specific from global statistics): rows
    and totals are stored per group, All ranks is their sum when the page reads, and each group's
    view has its own roles, shares and win rates from its own effective games; ARAM and Arena are not
    split (ALL_RANKS);
  - the roles, the kinds counted and a strict validator per kind: a stored value can only ever be a
    configuration of ids (never a player, a match id or a Riot ID), so the ingestion route refuses
    anything else;
  - the stored row (one per patch, category, champion and role, the kinds packed into it), the
    category's totals and the Arena augment names, and how observations are counted, merged and
    trimmed into rows, and how the window's rows are pooled (poolRows);
  - the thresholds, and the views the page draws, built here from the stored rows (pure, so every
    rule is tested without a database: global-builds.test.ts).

  Rules (the design's "What the page shows", with this module's choices where it is silent, each
  recorded in docs/GLOBAL_BUILDS.md, "The contract"):
  - Weighted counts: each row keeps n (seats observed), w (Σ weight), w2 (Σ weight²) and ww (Σ weight
    of the seats that won). Shares and win rates are weighted; every threshold reads the effective
    number of games, (Σw)²/Σw², never more than n.
  - The window, per champion and category: the current patch and the two before it (domain/patch
    recentPatches: never across a season, so it holds one patch on a season's first and two on its
    second), pooled (poolRows): each role's counts and each value's are summed over the window's
    patches, so every share and win rate is Σw over Σw and Σww over Σw of the three patches together,
    each patch weighing as much as the play its sample estimates (not a third each). "few" with the
    count where no role has SHOW_GAMES effective games in the window, "none" where nothing at all
    was counted in it. Storage stays per patch; only the page pools.
  - Roles (Summoner's Rift): those with SHOW_GAMES effective games in the window, the largest share
    first (ties: more effective games, then Riot's position order); the default is the first, the
    champion's most common role. A role's share is its weighted share of the champion's games in
    every role in the window. Arena and ARAM have one role, "all".
  - Each part shows up to OPTIONS_PER_PART observed configurations (each one stored value: the whole
    rune page, the three core items in order, never a combination of separately popular pieces),
    each with OPTION_MIN_GAMES games (as shown, and of its own effective games) and
    OPTION_MIN_SHARE of the part, most common first; a value with an item or rune the current
    patch's static data cannot name (removed since an older patch of the window) is not shown nor
    taken as the leader's rival, though its seats stay in the part's games (and one with at least
    the leader's seats keeps the leader from being called clear). A configuration's games are its share of the part's effective games, so they follow the shares
    and add up to at most the part's (each value's own effective games do neither: they measure
    its precision, and are kept as sampleGames for its win rate).
    A part needs PART_MIN_GAMES effective games that record it ("few" under it); "varied" when no
    configuration is common enough.
  - "clear": the first is clearly ahead of its strongest rival (the next most common value, shown
    or not). Two shares of the same games are not independent samples (one seat takes one value),
    so the test is the leader's share of the two values' games together, whose 95% Wilson interval
    must lie wholly above one half (clearlyAhead). It needs the games the design's research table
    names (60% against 30%: 35; 40% against 30%: 265), where Newcombe's interval for independent
    samples would need about half as many.
  - Win rates: Summoner's Rift and ARAM (a win or a loss, five against five), for a configuration
    of WIN_RATE_GAMES games or more (shown, and of its own effective games), with its 95% Wilson range
    on its own effective games. Never in Arena (Riot's policy forbids win rates for augments and
    Arena items, so the category shows none at all). Popularity alone orders the configurations.
  - ARAM (queue 450 on the Howling Abyss) counts Summoner's Rift's kinds with no role; ARAM: Mayhem
    (queue 2400) is never collected (Riot keeps its matches private): always "blocked", and never
    counted as ARAM.
  Factual statistics only: no advice and no verdict.
*/

/** The contract's revision: part of the page's cache key, so a change of rules reads the rows again (2, 30 Nov 2026: the cached read holds only the shown rows' kinds, chosen by these rules; 3, 1 Dec 2026: the read is the window's rows pooled; 4, the same day: ARAM's rows read and shown, which a read cached before left out; 5, the same day: Summoner's Rift is Ranked Solo/Duo only and read per rank group). */
export const GLOBAL_BUILDS_FORMAT = 5;
/** The window the page counts together: the current patch and the two before it (the owner's request of 1 Dec 2026), and what the retention keeps. */
export const WINDOW_PATCHES = 3;

/* ---------------------------------------------------------------------------------------------
   Categories, and how a match is classified.
--------------------------------------------------------------------------------------------- */

/** The categories, in the order the page offers them: ARAM beside ARAM: Mayhem, so the two read as two modes. */
export const GLOBAL_CATEGORIES = ["rift", "arena", "aram", "mayhem"] as const;
export type GlobalCategory = (typeof GLOBAL_CATEGORIES)[number];
/** The categories the collector counts (ARAM since 1 Dec 2026): ARAM: Mayhem's matches are private (Riot answers 403). */
export const COLLECTED_CATEGORIES = ["rift", "arena", "aram"] as const;
export type CollectedCategory = (typeof COLLECTED_CATEGORIES)[number];
/** The page opens on Summoner's Rift (left out of the address). */
export const DEFAULT_GLOBAL_CATEGORY: GlobalCategory = "rift";

/**
 * Summoner's Rift: map 11 in its CLASSIC mode, in Ranked Solo/Duo (queue 420) only, since 1 Dec 2026
 * (the owner's request for statistics "as representative and accurate as reasonably possible across
 * all regions and ranks"): there all ten players are on the ladders the sample is drawn from, so each
 * game weighs the same and the rank groups are exact (docs/GLOBAL_BUILDS.md, "The counting method").
 * Draft 400, Blind 430, Ranked Flex 440, Quickplay 490 and Clash 700 were counted until then; they
 * weigh each game by its ranked players and cannot be split by rank honestly. Swiftplay, URF, bots,
 * customs and tutorials stay out (ARAM is its own category).
 */
export const RIFT_MAP_ID = 11;
export const RIFT_GAME_MODE = "CLASSIC";
export const RANKED_SOLO_QUEUE = 420;
export const RIFT_QUEUES = [RANKED_SOLO_QUEUE] as const;
/** Arena: CHERRY on map 30, in any of its queues (1700, 1710, 1740, 1750 and later ones). */
export const ARENA_MAP_ID = 30;
export const ARENA_GAME_MODE = "CHERRY";
/** ARAM: the ordinary ARAM on the Howling Abyss, queue 450 on map 12 in its ARAM mode, and no other queue (ARAM Clash 720, the Butcher's Bridge's 100 and ARAM: Mayhem's 2400 are not it). */
export const ARAM_QUEUE = 450;
export const ARAM_MAP_ID = 12;
export const ARAM_GAME_MODE = "ARAM";
/** ARAM: Mayhem: queue 2400 (and its variants), gameMode KIWI, on the Howling Abyss too. Classified first, so it is never counted as anything else (ARAM among them). */
export const MAYHEM_QUEUE = 2400;
export const MAYHEM_GAME_MODE = "KIWI";

export function isGlobalCategory(value: unknown): value is GlobalCategory {
  return typeof value === "string" && (GLOBAL_CATEGORIES as readonly string[]).includes(value);
}

export function isCollectedCategory(value: unknown): value is CollectedCategory {
  return typeof value === "string" && (COLLECTED_CATEGORIES as readonly string[]).includes(value);
}

/** The address's `build` parameter: "arena", "aram" or "mayhem"; anything else (absent included) is Summoner's Rift. */
export function globalCategoryFromParam(value: string | null | undefined): GlobalCategory {
  return value === "arena" || value === "aram" || value === "mayhem" ? value : DEFAULT_GLOBAL_CATEGORY;
}

/** A match's category from its own record, or null for a match no category counts. ARAM: Mayhem first (its queue or its mode, whatever its map), so a Mayhem game is never ARAM; ARAM needs all three of its queue, map and mode. */
export function categoryOf(info: { queueId?: number | null; mapId?: number | null; gameMode?: string | null }): GlobalCategory | null {
  if (info.queueId === MAYHEM_QUEUE || info.gameMode === MAYHEM_GAME_MODE) return "mayhem";
  if (info.gameMode === ARENA_GAME_MODE && info.mapId === ARENA_MAP_ID) return "arena";
  if (info.queueId === ARAM_QUEUE && info.mapId === ARAM_MAP_ID && info.gameMode === ARAM_GAME_MODE) return "aram";
  if (info.mapId === RIFT_MAP_ID && info.gameMode === RIFT_GAME_MODE && (RIFT_QUEUES as readonly number[]).includes(info.queueId ?? -1)) return "rift";
  return null;
}

/* ---------------------------------------------------------------------------------------------
   Roles.
--------------------------------------------------------------------------------------------- */

/** Riot's `teamPosition` values: a Rift seat with none is not counted. */
export const RIFT_POSITIONS = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"] as const;
export type RiftPosition = (typeof RIFT_POSITIONS)[number];
/** The one role of a category without positions (Arena, ARAM). */
export const ALL_ROLE = "all";
export type GlobalRole = RiftPosition | typeof ALL_ROLE;

export function isRiftPosition(value: unknown): value is RiftPosition {
  return typeof value === "string" && (RIFT_POSITIONS as readonly string[]).includes(value);
}

/** Whether `role` is one of `category`'s stored roles: a Rift position, or "all" for Arena and ARAM. */
export function validRole(category: CollectedCategory, role: unknown): role is GlobalRole {
  return category === "rift" ? isRiftPosition(role) : role === ALL_ROLE;
}

/* ---------------------------------------------------------------------------------------------
   The kinds counted, and their values' formats.
--------------------------------------------------------------------------------------------- */

export const RIFT_KINDS = ["page", "spells", "skills", "start", "boots", "core", "build", "item4", "item5", "item6"] as const;
export const ARENA_KINDS = ["augment", "aitem", "boots", "skills"] as const;
/** ARAM counts Summoner's Rift's kinds (its items are the Howling Abyss's, map 12), in its own rows. */
export const ARAM_KINDS = RIFT_KINDS;
export type RiftKind = (typeof RIFT_KINDS)[number];
export type ArenaKind = (typeof ARENA_KINDS)[number];
export type GlobalKind = RiftKind | ArenaKind;
export const GLOBAL_KINDS: readonly GlobalKind[] = [...new Set<GlobalKind>([...RIFT_KINDS, ...ARENA_KINDS])];
export const KINDS_OF: Readonly<Record<CollectedCategory, readonly GlobalKind[]>> = { rift: RIFT_KINDS, arena: ARENA_KINDS, aram: ARAM_KINDS };
/** Kinds a seat holds several values of (each of its augments, each item it finished with), each counted once for the seat. */
export const MULTI_KINDS: readonly GlobalKind[] = ["augment", "aitem"];
/**
 * The entry holding a kind's own total: the seats that recorded the kind (each once), weighted like
 * every value. Kept by every trim, so a part's shares stay of all its seats when its rarer values
 * are dropped; a kind with no total entry falls back to its values' sum (or, for MULTI_KINDS, to the
 * row's seats).
 */
export const KIND_TOTAL = "";
/** Each kind keeps its values with the largest w, re-trimmed at every merge (the total entry besides). */
export const MAX_VALUES_PER_KIND = 40;
/**
 * …and at each merge also the window's own FRESH_VALUES_PER_KIND heaviest values (by the window's
 * weight), so a value that becomes common mid-patch (a hotfix, a build found late, one region's
 * choice) is stored from the window it is common in and counted from then on, instead of competing
 * with one window's weight against the 40th value's whole patch (mergeRows). A stored kind holds at
 * most STORED_VALUES_PER_KIND values.
 */
export const FRESH_VALUES_PER_KIND = 10;
export const STORED_VALUES_PER_KIND = MAX_VALUES_PER_KIND + FRESH_VALUES_PER_KIND;
/** No value is this long or longer (the longest, a rune page with shards, is 54 characters). */
export const MAX_VALUE_LENGTH = 60;

const ITEM = "[1-9]\\d{0,5}"; // Summoner's Rift's and ARAM's items have four digits, Arena's copies six.
const RUNE = "[1-9]\\d{3}"; // trees, runes and stat shards: four digits.
const SPELL = "[1-9]\\d{0,3}";
const AUGMENT = "[1-9]\\d{0,4}";
const PAGE = new RegExp(`^(${RUNE}):(${RUNE}),(${RUNE}),(${RUNE}),(${RUNE})\\|(${RUNE}):(${RUNE}),(${RUNE})#(${RUNE}),(${RUNE}),(${RUNE})$`);
const SPELLS = new RegExp(`^(${SPELL}),(${SPELL})$`);
const SKILLS = /^([QWER]{3,4})\|([QWER]{3})$/;
const START = new RegExp(`^${ITEM}(?:,${ITEM}){0,5}$`);
const ONE_ITEM = new RegExp(`^${ITEM}$`);
const ONE_AUGMENT = new RegExp(`^${AUGMENT}$`);
const ORDERED = (count: number) => new RegExp(`^${ITEM}(?:>${ITEM}){${count - 1}}$`);
const CORE = ORDERED(3);
const BUILD = ORDERED(5);

const distinct = (xs: readonly string[]) => new Set(xs).size === xs.length;

/**
 * Whether `value` is a configuration of `kind`, in its exact format (docs/GLOBAL_BUILDS.md, "What is
 * counted"); the kind's total entry (KIND_TOTAL) is not a value. Strict, so nothing but ids in their
 * places can be stored or accepted:
 * - page "P:a,b,c,d|S:e,f#x,y,z": primary tree and its four runes, secondary tree and its two, the
 *   three stat shards (two different trees);
 * - spells "4,14": two different spells, lower id first;
 * - skills "QWE|QEW": the max order (Q, W and E, or all four for a champion whose R levels like
 *   them), then the first three points;
 * - start "1055,2003": up to six items, ascending, repeats kept;
 * - boots an item id or "none"; core "a>b>c" and build "a>b>c>d>e": different items in purchase
 *   order; item4, item5, item6 and aitem an item id; augment an augment id.
 */
export function validKindValue(kind: GlobalKind, value: unknown): value is string {
  if (typeof value !== "string" || value === KIND_TOTAL || value.length >= MAX_VALUE_LENGTH) return false;
  switch (kind) {
    case "page": {
      const m = PAGE.exec(value);
      return !!m && m[1] !== m[6];
    }
    case "spells": {
      const m = SPELLS.exec(value);
      return !!m && Number(m[1]) < Number(m[2]);
    }
    case "skills": {
      const m = SKILLS.exec(value);
      if (!m) return false;
      const order = [...m[1]!];
      if (!distinct(order)) return false;
      return order.length === 4 || !order.includes("R");
    }
    case "start": {
      if (!START.test(value)) return false;
      const ids = value.split(",").map(Number);
      return ids.every((id, i) => i === 0 || ids[i - 1]! <= id);
    }
    case "boots":
      return value === "none" || ONE_ITEM.test(value);
    case "core":
      return CORE.test(value) && distinct(value.split(">"));
    case "build":
      return BUILD.test(value) && distinct(value.split(">"));
    case "item4":
    case "item5":
    case "item6":
    case "aitem":
      return ONE_ITEM.test(value);
    case "augment":
      return ONE_AUGMENT.test(value);
    default:
      return false;
  }
}

/** A rune page's value: the trees, their runes and the shards, in the stored order. */
export interface RunePageIds {
  primary: number;
  /** The primary tree's four runes, keystone first. */
  perks: readonly number[];
  secondary: number;
  secondaryPerks: readonly number[];
  /** Offense, flex, defense. */
  shards: readonly number[];
}

/** The `page` value of a rune page ("8400:8439,8463,8473,8242|8300:8304,8347#5007,5008,5001"). */
export function pageValue(p: RunePageIds): string {
  return `${p.primary}:${p.perks.join(",")}|${p.secondary}:${p.secondaryPerks.join(",")}#${p.shards.join(",")}`;
}

/** A valid `page` value's ids; null for anything else. */
export function parsePage(value: string): RunePageIds | null {
  if (!validKindValue("page", value)) return null;
  const m = PAGE.exec(value)!;
  const n = (i: number) => Number(m[i]);
  return { primary: n(1), perks: [n(2), n(3), n(4), n(5)], secondary: n(6), secondaryPerks: [n(7), n(8)], shards: [n(9), n(10), n(11)] };
}

/** The `spells` value of two summoner spells: lower id first. */
export function spellsValue(a: number, b: number): string {
  return `${Math.min(a, b)},${Math.max(a, b)}`;
}

/** The `skills` value: the max order, then the first three points ("QEW|QWE"). */
export function skillsValue(order: readonly SkillKey[], first: readonly SkillKey[]): string {
  return `${order.join("")}|${first.join("")}`;
}

/** The `start` value: the starting items ascending, repeats kept. */
export function startValue(ids: readonly number[]): string {
  return [...ids].sort((a, b) => a - b).join(",");
}

/** The `core` (three) or `build` (five) value: completed items in purchase order. */
export function orderedValue(ids: readonly number[]): string {
  return ids.join(">");
}

/* ---------------------------------------------------------------------------------------------
   What is stored: the rows, the totals and the names, and how observations become rows.
--------------------------------------------------------------------------------------------- */

/** One counted value of a kind: [value, n, w, w2, ww] (value KIND_TOTAL: the kind's own total). */
export type CountedValue = [value: string, n: number, w: number, w2: number, ww: number];
export type GlobalKinds = Partial<Record<GlobalKind, CountedValue[]>>;

/** Weighted counts: n seats observed, Σ weight, Σ weight², Σ weight of the seats that won. */
export interface WeightedCounts {
  n: number;
  w: number;
  w2: number;
  ww: number;
}

/**
 * One stored row (global_builds): a champion (Riot's numeric key) in one role of one category and
 * one rank group on one patch (internal "16.23"). n, w, w2, ww: every seat of the champion in that
 * role; tl: of them, the seats whose timeline was read (a count); kinds: each kind's values, packed.
 */
export interface GlobalBuildRow extends WeightedCounts {
  patch: string;
  category: CollectedCategory;
  champion: number;
  role: GlobalRole;
  /** A rank group on Summoner's Rift (the drawn player's), ALL_RANKS in ARAM and Arena. */
  group: StoredRankGroup;
  tl: number;
  kinds: GlobalKinds;
}

/** A category's sample on a patch (global_build_totals): the page's source line. Counts and servers only. */
export interface GlobalBuildTotals {
  patch: string;
  category: CollectedCategory;
  /** A rank group on Summoner's Rift, ALL_RANKS in ARAM and Arena. */
  group: StoredRankGroup;
  /** Games (matches) observed in the category on the patch, every champion. */
  n: number;
  /** Their Σ weight. */
  w: number;
  /** Platform routing values seen ("euw1"). */
  platforms: string[];
  /** Ladder tiers seen, the frame's only ("GOLD"). */
  tiers: string[];
  /** The first and last window counted (ISO). */
  firstWindow: string | null;
  lastWindow: string | null;
}

export const AUGMENT_RARITIES = ["silver", "gold", "prismatic"] as const;
export type AugmentRarity = (typeof AUGMENT_RARITIES)[number];

/** An Arena augment's name (global_build_names), from CommunityDragon's cherry-augments.json, read by the collector once per patch. */
export interface GlobalBuildName {
  patch: string;
  kind: "augment";
  id: number;
  name: string;
  rarity: AugmentRarity | null;
}

/** An augment's stored name: letters, digits, spaces and a little punctuation, up to 60 characters (what CommunityDragon's names use; never a "#", so never a Riot ID). */
export const AUGMENT_NAME = /^[\p{L}\p{N}][\p{L}\p{N} '’:!?,.&-]{0,59}$/u;

/** CommunityDragon's rarity ("kSilver", "kGold", "kPrismatic") as stored; null for any other. */
export function augmentRarity(raw: unknown): AugmentRarity | null {
  const r = typeof raw === "string" ? raw.replace(/^k/, "").toLowerCase() : "";
  return (AUGMENT_RARITIES as readonly string[]).includes(r) ? (r as AugmentRarity) : null;
}

/** The Ranked Solo/Duo ladder's tiers, Iron to Challenger, in order. */
export const LADDER_TIERS = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"] as const;
export type LadderTier = (typeof LADDER_TIERS)[number];
/**
 * The sampling frame's lowest tier: Iron, so the frame is every tier, Iron IV to Challenger (the
 * owner's request of 1 Dec 2026: "average out across the last 3 patches with all Riot players and
 * ranks"; from 30 Nov it was Diamond, the high-elo frame: docs/GLOBAL_BUILDS.md, "The frame").
 * Raising it again is this one constant, the words that name it (domain/global-builds-words, the
 * registration text and the docs) and their tests: every guard (the Riot client, the ingestion
 * route's schemas, the collector and its state) reads the frame from here.
 */
export const FRAME_FLOOR = "IRON" satisfies LadderTier;
/** The tiers of the frame: the floor and every tier above it, in the ladder's order. */
export const FRAME_TIERS = LADDER_TIERS.slice(LADDER_TIERS.indexOf(FRAME_FLOOR)) as readonly LadderTier[] as readonly [LadderTier, ...LadderTier[]];
/** Whether a tier is one of the frame's. */
export const isFrameTier = (tier: unknown): tier is LadderTier => (FRAME_TIERS as readonly unknown[]).includes(tier);
/** A tier's divisions; Master, Grandmaster and Challenger have one, I. */
export const LADDER_DIVISIONS = ["I", "II", "III", "IV"] as const;
export type LadderDivision = (typeof LADDER_DIVISIONS)[number];
export const APEX_TIERS: readonly LadderTier[] = ["MASTER", "GRANDMASTER", "CHALLENGER"];
/** Every stratum of a platform's frame: Iron IV … Diamond I (four divisions of each of seven tiers), then Master, Grandmaster and Challenger (31), each read through LEAGUE-EXP-V4 entries (the apex tiers with division I). */
export const LADDER_STRATA: ReadonlyArray<{ tier: LadderTier; division: LadderDivision }> = FRAME_TIERS.flatMap((tier) => (APEX_TIERS.includes(tier) ? [{ tier, division: "I" as const }] : (["IV", "III", "II", "I"] as const).map((division) => ({ tier, division }))));
/** Whether a stratum is one of the frame's (a frame tier with one of its own divisions). */
export const isFrameStratum = (s: { tier: unknown; division: unknown }): boolean => LADDER_STRATA.some((x) => x.tier === s.tier && x.division === s.division);
/** The live platforms sampled: every supported one but ph2 and th2, which Riot merged into sg2. */
export const GLOBAL_PLATFORMS: readonly string[] = RIOT_PLATFORM_LIST.map((p) => p.id).filter((id) => id !== "ph2" && id !== "th2");

/* ---------------------------------------------------------------------------------------------
   Rank groups (Summoner's Rift only; the owner's request of 1 Dec 2026: "Ensure players can
   distinguish between rank-specific and global statistics").
--------------------------------------------------------------------------------------------- */

/**
 * Summoner's Rift's rank groups, lowest first: a game counts toward the group of the drawn player it
 * was found through (their ladder tier, used in memory and kept only as this group). Two draws that
 * reach the same game each add their weight to their own group. "All ranks" is the groups added up,
 * when the page reads. ARAM and Arena are not split (their matchmaking does not follow ranked tiers):
 * their rows and totals have the group ALL_RANKS only.
 */
export const RANK_GROUPS = ["iron-silver", "gold-platinum", "emerald-diamond", "master-plus"] as const;
export type RankGroup = (typeof RANK_GROUPS)[number];
/** The stored group of ARAM's and Arena's rows and totals, and the page's "All ranks" (no rank chosen). */
export const ALL_RANKS = "all";
export type StoredRankGroup = RankGroup | typeof ALL_RANKS;
/** Each group's ladder tiers. */
export const RANK_GROUP_TIERS: Readonly<Record<RankGroup, readonly LadderTier[]>> = {
  "iron-silver": ["IRON", "BRONZE", "SILVER"],
  "gold-platinum": ["GOLD", "PLATINUM"],
  "emerald-diamond": ["EMERALD", "DIAMOND"],
  "master-plus": ["MASTER", "GRANDMASTER", "CHALLENGER"],
};

export function isRankGroup(value: unknown): value is RankGroup {
  return typeof value === "string" && (RANK_GROUPS as readonly string[]).includes(value);
}

/** The group of a ladder tier. */
export function rankGroupOf(tier: LadderTier): RankGroup {
  return RANK_GROUPS.find((g) => RANK_GROUP_TIERS[g].includes(tier))!;
}

/** Whether `group` is one of `category`'s stored groups: a rank group on Summoner's Rift, ALL_RANKS in ARAM and Arena. */
export function validGroup(category: CollectedCategory, group: unknown): group is StoredRankGroup {
  return category === "rift" ? isRankGroup(group) : group === ALL_RANKS;
}

/**
 * Whether `group` is one of `category`'s totals' groups: as validGroup, and on Summoner's Rift also
 * ALL_RANKS, the window's distinct games of every group (a game reached through players of two groups
 * is one game there, where each group's total counts it). Rows never take ALL_RANKS on Summoner's Rift.
 */
export function validTotalsGroup(category: CollectedCategory, group: unknown): group is StoredRankGroup {
  return validGroup(category, group) || (category === "rift" && group === ALL_RANKS);
}

/** The address's `rank` parameter: a rank group, or null for All ranks (absent, "all" or anything else). */
export function rankGroupFromParam(value: string | null | undefined): RankGroup | null {
  return isRankGroup(value) ? value : null;
}

/**
 * Players of Master and above are drawn this many times as often as their ladder share (four), so
 * the top group has games enough to show; each draw's weight divides by its true chance (stratumShares
 * into drawWeight's stratumShare), so the weights stay exact (sample.test.ts).
 */
export const MASTER_PLUS_BOOST = 4;

/** A stratum's draw boost: MASTER_PLUS_BOOST for Master, Grandmaster and Challenger, 1 below. */
export function stratumBoost(tier: LadderTier): number {
  return APEX_TIERS.includes(tier) ? MASTER_PLUS_BOOST : 1;
}

/** Each stratum's chance of being drawn: its players times its boost, over the platform's sum (0 for all with no players). */
export function stratumShares(strata: ReadonlyArray<{ tier: LadderTier; players: number }>): number[] {
  const scaled = strata.map((s) => Math.max(0, s.players) * stratumBoost(s.tier));
  const total = scaled.reduce((a, b) => a + b, 0);
  return scaled.map((x) => (total > 0 ? x / total : 0));
}

/** Internal patch names ("16.23"). */
export const PATCH_FORMAT = /^\d{1,2}\.\d{1,2}$/;

const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const TOLERANCE = 1e-9;

/** Whether four counts can be real: n seats (a whole number, 1 or more), positive weights whose sums agree with n (Σw² between (Σw)²/n and (Σw)²), and ww within w. */
export function validCounts(c: unknown): c is WeightedCounts {
  if (!c || typeof c !== "object") return false;
  const { n, w, w2, ww } = c as Record<string, unknown>;
  if (!finite(n) || !Number.isInteger(n) || n < 1 || n > 1e9) return false;
  if (!finite(w) || !finite(w2) || !finite(ww) || !(w > 0) || !(w2 > 0) || ww < 0) return false;
  if (ww > w * (1 + TOLERANCE)) return false;
  return w2 >= ((w * w) / n) * (1 - TOLERANCE) && w2 <= w * w * (1 + TOLERANCE);
}

const countsOf = (e: CountedValue): WeightedCounts => ({ n: e[1], w: e[2], w2: e[3], ww: e[4] });
/** A row's and the totals' only fields: anything else (an identifier among them) is refused. */
const ROW_FIELDS = new Set(["patch", "category", "champion", "role", "group", "n", "w", "w2", "ww", "tl", "kinds"]);
const TOTALS_FIELDS = new Set(["patch", "category", "group", "n", "w", "platforms", "tiers", "firstWindow", "lastWindow"]);

/**
 * The first problem with a row, in words that never repeat a value (so a refusal cannot echo
 * anything it was sent); null for a row that may be stored. A field the row does not have (a
 * player's or a match's identifier among them) is refused, not ignored. `maxValues`: each kind's most values
 * (STORED_VALUES_PER_KIND for a stored row; the ingestion route may allow an untrimmed delta more).
 */
export function rowProblem(row: unknown, maxValues = STORED_VALUES_PER_KIND): string | null {
  if (!row || typeof row !== "object" || Array.isArray(row)) return "not a row";
  const r = row as Record<string, unknown>;
  if (Object.keys(r).some((k) => !ROW_FIELDS.has(k))) return "unknown field";
  if (typeof r.patch !== "string" || !PATCH_FORMAT.test(r.patch)) return "patch";
  if (!isCollectedCategory(r.category)) return "category";
  if (!finite(r.champion) || !Number.isInteger(r.champion) || r.champion < 1 || r.champion > 99_999) return "champion";
  if (!validRole(r.category, r.role)) return "role";
  if (!validGroup(r.category, r.group)) return "group";
  if (!validCounts(r)) return "counts";
  const n = r.n as number;
  if (!finite(r.tl) || !Number.isInteger(r.tl) || r.tl < 0 || r.tl > n) return "timeline count";
  if (!r.kinds || typeof r.kinds !== "object" || Array.isArray(r.kinds)) return "kinds";
  const allowed = KINDS_OF[r.category];
  for (const [kind, entries] of Object.entries(r.kinds as Record<string, unknown>)) {
    if (!(allowed as readonly string[]).includes(kind)) return `kind ${(GLOBAL_KINDS as readonly string[]).includes(kind) ? kind : "unknown"}`;
    if (!Array.isArray(entries)) return `${kind}: not a list`;
    const values = entries.filter((e) => Array.isArray(e) && e[0] !== KIND_TOTAL);
    if (values.length > maxValues) return `${kind}: too many values`;
    if (entries.length - values.length > 1) return `${kind}: two totals`;
    const seen = new Set<string>();
    let sum = 0;
    let total: WeightedCounts | null = null;
    for (const e of entries as unknown[]) {
      if (!Array.isArray(e) || e.length !== 5) return `${kind}: not an entry`;
      const [value, ...counts] = e as [unknown, unknown, unknown, unknown, unknown];
      if (value !== KIND_TOTAL && !validKindValue(kind as GlobalKind, value)) return `${kind}: a value outside its format`;
      const c = { n: counts[0], w: counts[1], w2: counts[2], ww: counts[3] };
      if (!validCounts(c)) return `${kind}: counts`;
      if (c.n > n) return `${kind}: more seats than the row`;
      if (value === KIND_TOTAL) total = c;
      else {
        if (seen.has(value as string)) return `${kind}: a value twice`;
        seen.add(value as string);
        sum += c.n;
      }
    }
    if (total && !MULTI_KINDS.includes(kind as GlobalKind) && sum > total.n) return `${kind}: values above the total`;
  }
  return null;
}

/** A category's totals' first problem (counts, servers and tiers only: the frame's tiers, FRAME_TIERS, and a rank group's own tiers; Summoner's Rift's group a rank group or ALL_RANKS, its distinct games: validTotalsGroup), or null. */
export function totalsProblem(t: unknown): string | null {
  if (!t || typeof t !== "object" || Array.isArray(t)) return "not totals";
  const r = t as Record<string, unknown>;
  if (Object.keys(r).some((k) => !TOTALS_FIELDS.has(k))) return "unknown field";
  if (typeof r.patch !== "string" || !PATCH_FORMAT.test(r.patch)) return "patch";
  if (!isCollectedCategory(r.category)) return "category";
  if (!validTotalsGroup(r.category, r.group)) return "group";
  if (!finite(r.n) || !Number.isInteger(r.n) || r.n < 0 || !finite(r.w) || r.w < 0) return "counts";
  if (!Array.isArray(r.platforms) || r.platforms.some((p) => !GLOBAL_PLATFORMS.includes(p as string)) || new Set(r.platforms).size !== r.platforms.length) return "platforms";
  if (!Array.isArray(r.tiers) || r.tiers.some((x) => !isFrameTier(x)) || new Set(r.tiers).size !== r.tiers.length) return "tiers";
  if (isRankGroup(r.group) && r.tiers.some((x) => !RANK_GROUP_TIERS[r.group as RankGroup].includes(x as LadderTier))) return "tiers";
  for (const k of ["firstWindow", "lastWindow"]) if (r[k] !== null && (typeof r[k] !== "string" || Number.isNaN(Date.parse(r[k] as string)))) return k;
  return null;
}

/** One seat of a counted game, as the collector observes it: no identifier, only the configuration. */
export interface GlobalObservation {
  category: CollectedCategory;
  /** Riot's numeric champion key. */
  champion: number;
  role: GlobalRole;
  /** The rank group of the drawn player the game was found through (Summoner's Rift), ALL_RANKS in ARAM and Arena. */
  group: StoredRankGroup;
  win: boolean;
  /** One over the game's probability of being drawn (domain/high-elo/sample observationWeight). */
  weight: number;
  /** Whether the seat's timeline was read. */
  timeline: boolean;
  /** Each kind the seat records: one value, or for MULTI_KINDS its values (each counted once). */
  values: Partial<Record<GlobalKind, string | readonly string[]>>;
}

const rowKey = (r: Pick<GlobalBuildRow, "patch" | "category" | "champion" | "role" | "group">) => `${r.patch}|${r.category}|${r.champion}|${r.role}|${r.group}`;

function addTo(entries: CountedValue[], value: string, weight: number, won: boolean): void {
  let e = entries.find((x) => x[0] === value);
  if (!e) entries.push((e = [value, 0, 0, 0, 0]));
  e[1] += 1;
  e[2] += weight;
  e[3] += weight * weight;
  if (won) e[4] += weight;
}

/**
 * The rows a set of observations makes on `patch` (untrimmed, merged by key): every seat in its
 * row's counts (and in tl when its timeline was read), each kind's value, and each kind's total
 * entry. A seat with a weight that is not positive, a category, role or value outside the formats
 * is left out of what it would not fit (a bad value never stops the rest of the seat).
 */
export function countObservations(observations: readonly GlobalObservation[], patch: string): GlobalBuildRow[] {
  const out = new Map<string, GlobalBuildRow>();
  for (const o of observations) {
    if (!(o.weight > 0) || !Number.isFinite(o.weight) || !isCollectedCategory(o.category) || !validRole(o.category, o.role) || !validGroup(o.category, o.group)) continue;
    if (!Number.isInteger(o.champion) || o.champion < 1) continue;
    const key = rowKey({ patch, category: o.category, champion: o.champion, role: o.role, group: o.group });
    let row = out.get(key);
    if (!row) out.set(key, (row = { patch, category: o.category, champion: o.champion, role: o.role, group: o.group, n: 0, w: 0, w2: 0, ww: 0, tl: 0, kinds: {} }));
    row.n += 1;
    row.w += o.weight;
    row.w2 += o.weight * o.weight;
    if (o.win) row.ww += o.weight;
    if (o.timeline) row.tl += 1;
    for (const kind of KINDS_OF[o.category]) {
      const raw = o.values[kind];
      const values = (raw === undefined ? [] : typeof raw === "string" ? [raw] : [...new Set(raw)]).filter((v) => validKindValue(kind, v));
      if (!values.length) continue;
      const entries = (row.kinds[kind] ??= []);
      addTo(entries, KIND_TOTAL, o.weight, o.win);
      for (const v of MULTI_KINDS.includes(kind) ? values : values.slice(0, 1)) addTo(entries, v, o.weight, o.win);
    }
  }
  return [...out.values()];
}

const byWeight = (a: CountedValue, b: CountedValue) => b[2] - a[2] || b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

/** Each kind's total entry first, then its `max` values with the largest w (ties: more seats, then the value's order). */
export function trimKinds(kinds: GlobalKinds, max = MAX_VALUES_PER_KIND): GlobalKinds {
  const out: GlobalKinds = {};
  for (const kind of GLOBAL_KINDS) {
    const entries = kinds[kind];
    if (!entries?.length) continue;
    const total = entries.find((e) => e[0] === KIND_TOTAL);
    const values = entries.filter((e) => e[0] !== KIND_TOTAL).sort(byWeight).slice(0, max);
    out[kind] = [...(total ? [[...total] as CountedValue] : []), ...values.map((e) => [...e] as CountedValue)];
  }
  return out;
}

/**
 * A stored row `a` and a window's row `b` of the same key added (counts, tl and every kind's values),
 * each kind then trimmed to its total, its `max` heaviest values, and `b`'s own `fresh` heaviest
 * values (by b's weight: FRESH_VALUES_PER_KIND), ordered as trimKinds orders them. The ingestion
 * route does the same in SQL (server/global-builds/ingest.ts), so the two must stay in step
 * (tests/db/global-builds-ingest.test.ts compares them).
 */
export function mergeRows(a: GlobalBuildRow, b: GlobalBuildRow, max = MAX_VALUES_PER_KIND, fresh = FRESH_VALUES_PER_KIND): GlobalBuildRow {
  if (rowKey(a) !== rowKey(b)) throw new Error("mergeRows: different rows");
  const kinds: GlobalKinds = {};
  for (const kind of GLOBAL_KINDS) {
    const merged = new Map<string, CountedValue>();
    for (const e of [...(a.kinds[kind] ?? []), ...(b.kinds[kind] ?? [])]) {
      const was = merged.get(e[0]);
      merged.set(e[0], was ? [e[0], was[1] + e[1], was[2] + e[2], was[3] + e[3], was[4] + e[4]] : [...e]);
    }
    if (!merged.size) continue;
    const all = [...merged.values()];
    const total = all.find((e) => e[0] === KIND_TOTAL);
    const values = all.filter((e) => e[0] !== KIND_TOTAL).sort(byWeight);
    const keep = new Set(values.slice(0, max).map((e) => e[0]));
    for (const e of (b.kinds[kind] ?? []).filter((x) => x[0] !== KIND_TOTAL).sort(byWeight).slice(0, fresh)) keep.add(e[0]);
    kinds[kind] = [...(total ? [total] : []), ...values.filter((e) => keep.has(e[0]))];
  }
  return { ...a, n: a.n + b.n, w: a.w + b.w, w2: a.w2 + b.w2, ww: a.ww + b.ww, tl: a.tl + b.tl, kinds };
}

/**
 * The window's rows pooled (the module's header): rows of patches outside the window are left out,
 * the rest grouped by category, champion, role and rank group (so All ranks is the groups relabelled
 * ALL_RANKS first: poolAllRanks), their counts and tl added, and each kind's entries
 * added by value (its total entry included), then trimmed to its total and its `max` heaviest
 * values (STORED_VALUES_PER_KIND), ordered as trimKinds orders them. One row per key, its patch the
 * window's current one (so rows pooled already pass through as they are). A value one patch's row
 * kept and another's trimmed away is a little under its true count; the totals are exact. The page's
 * read does the same for the shown rows' kinds in SQL (server/global-builds/store.ts), so the two
 * must stay in step (tests/db/global-builds.test.ts compares them).
 */
export function poolRows(rows: readonly GlobalBuildRow[], window: GlobalPatchWindow, max = STORED_VALUES_PER_KIND): GlobalBuildRow[] {
  const patches = new Set([window.current, ...window.patches]);
  const out = new Map<string, { row: GlobalBuildRow; kinds: Map<GlobalKind, Map<string, CountedValue>> }>();
  for (const r of rows) {
    if (!patches.has(r.patch)) continue;
    const key = `${r.category}|${r.champion}|${r.role}|${r.group}`;
    let was = out.get(key);
    if (!was) out.set(key, (was = { row: { ...r, patch: window.current, n: 0, w: 0, w2: 0, ww: 0, tl: 0, kinds: {} }, kinds: new Map() }));
    const p = was.row;
    p.n += r.n;
    p.w += r.w;
    p.w2 += r.w2;
    p.ww += r.ww;
    p.tl += r.tl;
    for (const kind of GLOBAL_KINDS) {
      const entries = r.kinds[kind];
      if (!entries?.length) continue;
      let byValue = was.kinds.get(kind);
      if (!byValue) was.kinds.set(kind, (byValue = new Map()));
      for (const e of entries) {
        const v = byValue.get(e[0]);
        byValue.set(e[0], v ? [e[0], v[1] + e[1], v[2] + e[2], v[3] + e[3], v[4] + e[4]] : [...e]);
      }
    }
  }
  return [...out.values()].map(({ row, kinds }) => ({ ...row, kinds: trimKinds(Object.fromEntries([...kinds].map(([kind, byValue]) => [kind, [...byValue.values()]])) as GlobalKinds, max) }));
}

/* ---------------------------------------------------------------------------------------------
   Thresholds (effective games).
--------------------------------------------------------------------------------------------- */

/** A champion-role is shown from this many effective games in the window (its patches pooled). */
export const SHOW_GAMES = 100;
/** Under this many it carries the "small sample" mark. */
export const SMALL_SAMPLE_GAMES = 500;
/** A part needs this many effective games that record it (half a shown section); "few" under it. */
export const PART_MIN_GAMES = 50;
/** Each configuration shown has this many effective games… */
export const OPTION_MIN_GAMES = 10;
/** …and this share of the part. */
export const OPTION_MIN_SHARE = 0.05;
/** Up to this many configurations per part. */
export const OPTIONS_PER_PART = 3;
/** A Summoner's Rift or ARAM configuration's win rate is shown from this many effective games (never in Arena). */
export const WIN_RATE_GAMES = 100;

/** The effective number of games, (Σw)² / Σw², never more than the seats observed: what the weighted seats are worth. */
export function effectiveGames(c: Pick<WeightedCounts, "n" | "w" | "w2">): number {
  if (!(c.n > 0) || !(c.w > 0) || !(c.w2 > 0)) return 0;
  return Math.min(c.n, (c.w * c.w) / c.w2);
}

/**
 * Whether `leader` is clearly more common than `rival` (the next most common value; null: none): the
 * leader's weighted share of the two values' games together, on their effective number, has a 95%
 * Wilson interval wholly above one half (the module's header says why not Newcombe's).
 */
export function clearlyAhead(leader: WeightedCounts, rival: WeightedCounts | null): boolean {
  const both = { n: leader.n + (rival?.n ?? 0), w: leader.w + (rival?.w ?? 0), w2: leader.w2 + (rival?.w2 ?? 0) };
  const games = effectiveGames(both);
  if (!(games > 0)) return false;
  const interval = wilsonInterval((leader.w / both.w) * games, games);
  return !!interval && interval.low > 0.5;
}

/* ---------------------------------------------------------------------------------------------
   The views the page draws.
--------------------------------------------------------------------------------------------- */

/** One shown configuration of a part. */
export interface GlobalOption<V> {
  /** The stored value (a stable key for the page; ids only). */
  key: string;
  /** Decoded: icons with names. */
  value: V;
  /** Its games: its share of the part's effective games (what the page shows; additive across the part's choices). */
  games: number;
  /** Its own effective games, (Σw)²/Σw² of its seats: the win rate's gate and its range's sample size, never shown as a count. */
  sampleGames: number;
  /** Its weighted share of the part's seats. */
  share: number;
  /** Its weighted win rate: Summoner's Rift and ARAM, from WIN_RATE_GAMES effective games; null otherwise (always in Arena). */
  winRate: number | null;
  /** The win rate's 95% Wilson range, for its tip; null with no win rate. */
  winRange: { low: number; high: number } | null;
}

/**
 * One part: "shown" with 1 to OPTIONS_PER_PART configurations, most common first, and `clear` when
 * the first is clearly ahead of its rival; "few": fewer than PART_MIN_GAMES effective games record
 * it; "varied": no configuration is common enough. `total`: the effective games that record it.
 */
export interface GlobalPart<V> {
  status: "shown" | "few" | "varied";
  total: number;
  options: Array<GlobalOption<V>>;
  clear: boolean;
}

export interface RunePageValue {
  primaryTree: BuildIcon;
  keystone: BuildIcon;
  /** The primary tree's other three runes. */
  primary: BuildIcon[];
  secondaryTree: BuildIcon;
  secondary: BuildIcon[];
  /** Offense, flex, defense. */
  shards: BuildIcon[];
}
export interface SkillOrderValue {
  /** Maxed first to last ("Q", "E", "W"; four for a champion whose R levels like the others). */
  order: SkillKey[];
  /** The first three points. */
  first: SkillKey[];
}
export type StartValue = Array<{ icon: BuildIcon; count: number }>;
/** An Arena augment: its name (CommunityDragon's, stored per patch; "Augment 41" where none is stored) and rarity. No icon: the page makes no request to CommunityDragon. */
export interface AugmentValue {
  id: number;
  name: string;
  rarity: AugmentRarity | null;
}

/** The parts Summoner's Rift (each role's) and ARAM (no role) show: the same kinds, the same rules. */
export interface ItemBuildParts {
  page: GlobalPart<RunePageValue>;
  spells: GlobalPart<BuildIcon[]>;
  skills: GlobalPart<SkillOrderValue>;
  start: GlobalPart<StartValue>;
  /** "none": three items completed without boots. */
  boots: GlobalPart<BuildIcon | "none">;
  /** The first three completed items, in purchase order. */
  core: GlobalPart<BuildIcon[]>;
  /** The first five completed items, in purchase order (seats that completed five). */
  build: GlobalPart<BuildIcon[]>;
  /** The popular alternatives by item slot: the 4th, 5th and 6th completed item. */
  alternatives: { item4: GlobalPart<BuildIcon>; item5: GlobalPart<BuildIcon>; item6: GlobalPart<BuildIcon> };
}

/** One role's builds on Summoner's Rift. */
export interface RiftRoleBuilds extends ItemBuildParts {
  role: Role;
  /** Effective games of the champion in this role in the window. */
  games: number;
  /** Seats observed (n ≥ games). */
  observed: number;
  /** Under SMALL_SAMPLE_GAMES: the "small sample" mark. */
  small: boolean;
}

/** What the source line says: the category's sample over the window (on Summoner's Rift, of the rank group shown, or of every group added up). */
export interface GlobalSample {
  /** The rank group the sample is of; null for All ranks (and always in ARAM and Arena). */
  rank: RankGroup | null;
  /** The current patch, public name ("26.22"). */
  currentPatch: string;
  /** The window's patches with games counted in the category, public names, newest first ("26.22", "26.21", "26.20"). */
  patches: string[];
  /** Every patch of the window, public names, newest first (the current one first). */
  windowPatches: string[];
  /** Games observed in the category over the window, every champion (the totals added). */
  categoryGames: number;
  /** Platforms seen, in the supported list's order. */
  platforms: string[];
  /** Tiers seen, in the ladder's order (the frame's, Iron to Challenger). */
  tiers: string[];
}

export interface RiftShownView {
  status: "shown";
  category: "rift";
  /** The rank group shown (its own roles, shares and win rates, from its own effective games); null for All ranks. */
  rank: RankGroup | null;
  sample: GlobalSample;
  /** The roles shown (SHOW_GAMES or more in the window), the largest share first, each with its effective games and its share of the champion's games in every role. */
  roles: Array<{ role: Role; games: number; share: number }>;
  /** The champion's most common role in the window. */
  defaultRole: Role;
  builds: Partial<Record<Role, RiftRoleBuilds>>;
}

export interface ArenaShownView {
  status: "shown";
  category: "arena";
  sample: GlobalSample;
  games: number;
  observed: number;
  small: boolean;
  augments: GlobalPart<AugmentValue>;
  /** Completed items the seats finished with. */
  aitems: GlobalPart<BuildIcon>;
  boots: GlobalPart<BuildIcon | "none">;
  skills: GlobalPart<SkillOrderValue>;
}

/** ARAM (queue 450, the Howling Abyss): Summoner's Rift's parts with no role, win rates included (a win or a loss, five against five). */
export interface AramShownView extends ItemBuildParts {
  status: "shown";
  category: "aram";
  sample: GlobalSample;
  games: number;
  observed: number;
  small: boolean;
}

export type GlobalBuildsView =
  | RiftShownView
  | ArenaShownView
  | AramShownView
  /** Not enough games yet: `games`, the most effective games in one role (`role`; null in Arena and ARAM, and for a rank group with none) over the window (`patches`: its public names, newest first); `rank`, the Summoner's Rift rank group shown (null: All ranks). */
  | { status: "few"; category: CollectedCategory; games: number; role: Role | null; currentPatch: string; patches: string[]; rank: RankGroup | null }
  /** Not collected yet: nothing counted for the champion in this category on any patch of the window (`patches`; collection off, or never seen). */
  | { status: "none"; category: CollectedCategory; currentPatch: string; patches: string[] }
  /** ARAM: Mayhem: Riot keeps its matches private. */
  | { status: "blocked"; category: "mayhem" }
  /** The read failed. */
  | { status: "unavailable"; category: CollectedCategory };

/** One champion's global builds, every category (Summoner's Rift for All ranks), and Summoner's Rift's view of each rank group. */
export interface GlobalBuildsViews {
  championName: string;
  /** Public name; null when the read failed before the patch was known. */
  currentPatch: string | null;
  views: Record<GlobalCategory, GlobalBuildsView>;
  /** Summoner's Rift in each rank group ("shown", "few" or "unavailable"; views.rift is All ranks). */
  riftRanks: Record<RankGroup, GlobalBuildsView>;
}

/** The patch window (internal names): the current patch and the ones before it in the window, newest first, as domain/patch recentPatches gives them (patches[0] is the current one). */
export interface GlobalPatchWindow {
  current: string;
  patches: readonly string[];
}

/**
 * What the builder reads: one champion's stored rows on the window's patches (every category and
 * rank group; per patch, or pooled already), the totals, the augment names, and the icons. Summoner's
 * Rift's All ranks is its groups' rows added up, or, where the rows hold Summoner's Rift rows of the
 * group ALL_RANKS (the page's read pools them in the database: allRanksRows), those.
 */
export interface GlobalBuildsInput {
  championName: string;
  window: GlobalPatchWindow;
  rows: readonly GlobalBuildRow[];
  totals: readonly GlobalBuildTotals[];
  names: readonly GlobalBuildName[];
  icons: IconResolver;
}

const ids = (s: string, sep: string) => s.split(sep).map(Number);
const MAYHEM: GlobalBuildsView = { status: "blocked", category: "mayhem" };

/** The views when the read failed: unavailable, and ARAM: Mayhem's line, which needs no data. */
export function unavailableGlobalBuilds(championName: string, currentPatch: string | null = null): GlobalBuildsViews {
  const rift: GlobalBuildsView = { status: "unavailable", category: "rift" };
  return { championName, currentPatch, views: { rift, arena: { status: "unavailable", category: "arena" }, aram: { status: "unavailable", category: "aram" }, mayhem: MAYHEM }, riftRanks: Object.fromEntries(RANK_GROUPS.map((g) => [g, rift])) as Record<RankGroup, GlobalBuildsView> };
}

/**
 * Whether the current static data can name every item and rune of a value (the icons' `known`; true
 * where the resolver cannot tell): a value counted on an older patch of the window may hold an item
 * removed since, which the page could draw only as a stand-in. Summoner spells, skill orders,
 * augments and stat shards are not checked.
 */
function nameable(icons: IconResolver, kind: GlobalKind, value: string): boolean {
  const known = icons.known;
  if (!known) return true;
  const items = (list: readonly number[]) => list.every((id) => known("item", id));
  switch (kind) {
    case "page": {
      const p = parsePage(value);
      return !p || [p.primary, ...p.perks, p.secondary, ...p.secondaryPerks].every((id) => known("rune", id));
    }
    case "start":
      return items(ids(value, ","));
    case "boots":
      return value === "none" || items([Number(value)]);
    case "core":
    case "build":
      return items(ids(value, ">"));
    case "item4":
    case "item5":
    case "item6":
    case "aitem":
      return items([Number(value)]);
    default:
      return true;
  }
}

/** A part of a row: the kind's values made options by the thresholds (the module's header). */
function partOf<V>(row: GlobalBuildRow, kind: GlobalKind, decode: (value: string) => V, winRates: boolean, icons: IconResolver): GlobalPart<V> {
  const entries = row.kinds[kind] ?? [];
  const totalEntry = entries.find((e) => e[0] === KIND_TOTAL);
  const valid = entries.filter((e) => e[0] !== KIND_TOTAL && validKindValue(kind, e[0]) && validCounts(countsOf(e))).sort(byWeight);
  const sum = valid.reduce<WeightedCounts>((s, e) => ({ n: s.n + e[1], w: s.w + e[2], w2: s.w2 + e[3], ww: s.ww + e[4] }), { n: 0, w: 0, w2: 0, ww: 0 });
  const base = totalEntry && validCounts(countsOf(totalEntry)) ? countsOf(totalEntry) : MULTI_KINDS.includes(kind) ? row : sum;
  const total = effectiveGames(base);
  if (total < PART_MIN_GAMES) return { status: "few", total, options: [], clear: false };
  // The values the page can draw: one with a removed item or rune keeps its seats in the part's games (base), but is never shown nor the rival.
  const values = valid.filter((e) => nameable(icons, kind, e[0]));
  const shareOf = (e: CountedValue) => Math.min(e[2] / base.w, 1);
  // Its share of the part's games (multiplied first, so whole counts stay whole).
  const gamesOf = (e: CountedValue) => Math.min((e[2] * total) / base.w, total);
  // Shown with OPTION_MIN_GAMES both as shown and of its own seats (a few heavy seats are not a configuration's evidence).
  const shown = values.filter((e) => Math.min(gamesOf(e), effectiveGames(countsOf(e))) >= OPTION_MIN_GAMES && shareOf(e) >= OPTION_MIN_SHARE).slice(0, OPTIONS_PER_PART);
  if (!shown.length) return { status: "varied", total, options: [], clear: false };
  const options = shown.map((e): GlobalOption<V> => {
    const share = shareOf(e);
    const games = gamesOf(e);
    const sampleGames = effectiveGames(countsOf(e));
    const winRate = winRates && Math.min(games, sampleGames) >= WIN_RATE_GAMES ? Math.min(Math.max(e[4] / e[2], 0), 1) : null;
    return { key: e[0], value: decode(e[0]), games, sampleGames, share, winRate, winRange: winRate === null ? null : wilsonInterval(winRate * sampleGames, sampleGames) };
  });
  const leader = shown[0]!;
  const rival = values.find((e) => e !== leader) ?? null;
  // A hidden value (a removed item or rune) with at least the leader's seats: the leader is not the most common of the part's games, so never "clear".
  const outweighed = valid.some((e) => !values.includes(e) && e[2] >= leader[2]);
  return { status: "shown", total, options, clear: !outweighed && clearlyAhead(countsOf(leader), rival ? countsOf(rival) : null) };
}

function decoders(icons: IconResolver, augmentName: (id: number) => { name: string; rarity: AugmentRarity | null } | null) {
  const item = (v: string) => icons.item(Number(v));
  return {
    page: (v: string): RunePageValue => {
      const p = parsePage(v)!;
      return { primaryTree: icons.rune(p.primary), keystone: icons.rune(p.perks[0]!), primary: p.perks.slice(1).map((id) => icons.rune(id)), secondaryTree: icons.rune(p.secondary), secondary: p.secondaryPerks.map((id) => icons.rune(id)), shards: p.shards.map((id, row) => icons.shard(id, row)) };
    },
    spells: (v: string) => ids(v, ",").map((k) => icons.spell(k)),
    skills: (v: string): SkillOrderValue => {
      const [order, first] = v.split("|");
      return { order: [...order!] as SkillKey[], first: [...first!] as SkillKey[] };
    },
    start: (v: string): StartValue => {
      const counted = new Map<number, number>();
      for (const id of ids(v, ",")) counted.set(id, (counted.get(id) ?? 0) + 1);
      return [...counted.entries()].map(([id, count]) => ({ icon: icons.item(id), count }));
    },
    boots: (v: string): BuildIcon | "none" => (v === "none" ? "none" : item(v)),
    ordered: (v: string) => ids(v, ">").map((id) => icons.item(id)),
    item,
    augment: (v: string): AugmentValue => {
      const id = Number(v);
      const named = augmentName(id);
      return { id, name: named?.name ?? `Augment ${id}`, rarity: named?.rarity ?? null };
    },
  };
}

/** Public names of the window's patches, newest first. */
const windowNames = (window: GlobalPatchWindow) => [...new Set([window.current, ...window.patches])].map(publicPatchName);

/** The category's sample over the window: the totals of its patches added (on Summoner's Rift, the rank group's, or every group's for All ranks), the servers and tiers seen on any, and the patches with games counted (by the totals, which the ingestion writes with every window's rows; never by this champion's rows, which the read may give pooled under the current patch's name). */
function sampleOf(totals: readonly GlobalBuildTotals[], category: CollectedCategory, window: GlobalPatchWindow, rank: RankGroup | null): GlobalSample {
  const inWindow = [...new Set([window.current, ...window.patches])];
  const mine = totals.filter((x) => x.category === category && inWindow.includes(x.patch));
  // Summoner's Rift's All ranks: each patch's distinct games (its total of the group ALL_RANKS, where a game reached
  // through players of two groups is one game); a patch without one (counted before it was kept) adds its groups'.
  const exact = new Set(mine.filter((x) => category === "rift" && x.group === ALL_RANKS).map((x) => x.patch));
  const ofGroup = (t: GlobalBuildTotals) => (category !== "rift" ? t.group === ALL_RANKS : rank ? t.group === rank : exact.has(t.patch) ? t.group === ALL_RANKS : isRankGroup(t.group));
  const of = mine.filter(ofGroup);
  const platforms = new Set(of.flatMap((t) => t.platforms));
  const tiers = new Set(of.flatMap((t) => t.tiers));
  return {
    rank: category === "rift" ? rank : null,
    currentPatch: publicPatchName(window.current),
    patches: inWindow.filter((p) => of.some((t) => t.patch === p && t.n > 0)).map(publicPatchName),
    windowPatches: inWindow.map(publicPatchName),
    categoryGames: of.reduce((n, t) => n + t.n, 0),
    platforms: GLOBAL_PLATFORMS.filter((p) => platforms.has(p)),
    tiers: FRAME_TIERS.filter((x) => tiers.has(x)),
  };
}

const roleOf = (role: GlobalRole | null): Role | null => (role && isRiftPosition(role) ? RIOT_POSITION_TO_ROLE[role]! : null);

/** A stored row without its packed kinds: what the roles are chosen from. */
export type GlobalRowCounts = Omit<GlobalBuildRow, "kinds">;

/** Summoner's Rift's rank-group rows relabelled ALL_RANKS, so poolRows adds the groups up (All ranks); every other row left out. */
export function allRanksRows<R extends GlobalRowCounts>(rows: ReadonlyArray<R>): R[] {
  return rows.filter((r) => r.category === "rift" && isRankGroup(r.group)).map((r) => ({ ...r, group: ALL_RANKS }));
}

/**
 * A category's valid rows of the window, pooled (counts only where the rows carry no kinds): on
 * Summoner's Rift, the rank group's (`rank`), or for All ranks (null) its rows of the group
 * ALL_RANKS where the read pooled them already, else every group's added up; in ARAM and Arena,
 * their rows of ALL_RANKS.
 */
function pooledOf<R extends GlobalRowCounts>(rows: ReadonlyArray<R>, category: CollectedCategory, window: GlobalPatchWindow, rank: RankGroup | null = null): GlobalBuildRow[] {
  const of = rows.filter((r) => r.category === category && validRole(category, r.role) && validCounts(r)).map((r) => ({ kinds: {}, ...r }) as GlobalBuildRow);
  if (category !== "rift") return poolRows(of.filter((r) => r.group === ALL_RANKS), window);
  if (rank) return poolRows(of.filter((r) => r.group === rank), window);
  const pooledAlready = of.filter((r) => r.group === ALL_RANKS);
  return poolRows(pooledAlready.length ? pooledAlready : allRanksRows(of), window);
}

/** The rows a category shows (SHOW_GAMES effective games in the window; Arena's and ARAM's one row), or null; with the most games in one role for "few". */
function shownOf(pooled: readonly GlobalBuildRow[], category: CollectedCategory): { shown: GlobalBuildRow[]; top: { games: number; role: GlobalRole | null } } {
  let top: { games: number; role: GlobalRole | null } = { games: 0, role: null };
  for (const r of pooled) {
    const games = effectiveGames(r);
    if (games > top.games) top = { games, role: r.role };
  }
  const shown = pooled.filter((r) => (category === "rift" ? true : r.role === ALL_ROLE) && effectiveGames(r) >= SHOW_GAMES);
  return { shown, top };
}

/**
 * The rows whose packed kinds a champion's views read, from its rows' counts alone (per patch or
 * pooled): Summoner's Rift's roles with SHOW_GAMES effective games in the window, for All ranks
 * (group ALL_RANKS: every group's rows added) and in each rank group, and Arena's and ARAM's one row
 * with them; none for "few" or "none". The page reads the counts first, then only these keys'
 * kinds, pooled over the window in SQL (server/global-builds/store.ts), so a role it does not show
 * costs nothing.
 */
export function shownRowKeys(rows: ReadonlyArray<GlobalRowCounts>, window: GlobalPatchWindow): Array<{ category: CollectedCategory; role: GlobalRole; group: StoredRankGroup }> {
  return COLLECTED_CATEGORIES.flatMap((category) =>
    (category === "rift" ? [null, ...RANK_GROUPS] : [null]).flatMap((rank) => shownOf(pooledOf(rows, category, window, rank), category).shown.map((r) => ({ category, role: r.role, group: rank ?? ALL_RANKS }))),
  );
}

/**
 * One category's view of one champion from its stored rows (the module's header); on Summoner's Rift
 * for a rank group (`rank`: its own roles, shares and win rates, each from its own effective games;
 * a group with nothing counted is "few" with 0) or All ranks (null). ARAM and Arena ignore `rank`.
 */
export function globalBuildsView(input: GlobalBuildsInput, category: GlobalCategory, rank: RankGroup | null = null): GlobalBuildsView {
  if (category === "mayhem") return MAYHEM;
  const group = category === "rift" ? rank : null;
  const currentPatch = publicPatchName(input.window.current);
  const patches = windowNames(input.window);
  const pooled = pooledOf(input.rows, category, input.window, group);
  if (!pooled.length) return group ? { status: "few", category, games: 0, role: null, currentPatch, patches, rank: group } : { status: "none", category, currentPatch, patches };
  const { shown: rows, top } = shownOf(pooled, category);
  if (!rows.length) return { status: "few", category, games: top.games, role: roleOf(top.role), currentPatch, patches, rank: group };
  const inWindow = new Set([input.window.current, ...input.window.patches]);
  const sample = sampleOf(input.totals, category, input.window, group);
  // Each augment's name from the newest patch of the window that names it (an augment kept across patches keeps its latest name).
  const names = new Map<number, GlobalBuildName>();
  for (const n of input.names.filter((x) => x.kind === "augment" && inWindow.has(x.patch)).sort((a, b) => comparePatches(a.patch, b.patch))) names.set(n.id, n);
  const d = decoders(input.icons, (id) => names.get(id) ?? null);
  const icons = input.icons;
  // Summoner's Rift's and ARAM's parts of one row, win rates included.
  const itemParts = (r: GlobalBuildRow): ItemBuildParts => ({
    page: partOf(r, "page", d.page, true, icons),
    spells: partOf(r, "spells", d.spells, true, icons),
    skills: partOf(r, "skills", d.skills, true, icons),
    start: partOf(r, "start", d.start, true, icons),
    boots: partOf(r, "boots", d.boots, true, icons),
    core: partOf(r, "core", d.ordered, true, icons),
    build: partOf(r, "build", d.ordered, true, icons),
    alternatives: { item4: partOf(r, "item4", d.item, true, icons), item5: partOf(r, "item5", d.item, true, icons), item6: partOf(r, "item6", d.item, true, icons) },
  });
  if (category === "arena" || category === "aram") {
    const row = rows[0]!;
    const games = effectiveGames(row);
    const counts = { sample, games, observed: row.n, small: games < SMALL_SAMPLE_GAMES };
    if (category === "aram") return { status: "shown", category, ...counts, ...itemParts(row) };
    return {
      status: "shown",
      category,
      ...counts,
      augments: partOf(row, "augment", d.augment, false, icons),
      aitems: partOf(row, "aitem", d.item, false, icons),
      boots: partOf(row, "boots", d.boots, false, icons),
      skills: partOf(row, "skills", d.skills, false, icons),
    };
  }
  const everyRole = pooled.reduce((s, r) => s + r.w, 0);
  const shown = rows
    .map((r) => ({ r, games: effectiveGames(r) }))
    .sort((a, b) => b.r.w - a.r.w || b.games - a.games || RIFT_POSITIONS.indexOf(a.r.role as RiftPosition) - RIFT_POSITIONS.indexOf(b.r.role as RiftPosition));
  const builds: Partial<Record<Role, RiftRoleBuilds>> = {};
  for (const { r, games } of shown) {
    const role = roleOf(r.role)!;
    builds[role] = { role, games, observed: r.n, small: games < SMALL_SAMPLE_GAMES, ...itemParts(r) };
  }
  const roles = shown.map(({ r, games }) => ({ role: roleOf(r.role)!, games, share: everyRole > 0 ? r.w / everyRole : 0 }));
  return { status: "shown", category, rank: group, sample, roles, defaultRole: roles[0]!.role, builds };
}

/** Every category's view of one champion, and Summoner's Rift's in each rank group. */
export function globalBuildsViews(input: GlobalBuildsInput): GlobalBuildsViews {
  return {
    championName: input.championName,
    currentPatch: publicPatchName(input.window.current),
    views: { rift: globalBuildsView(input, "rift"), arena: globalBuildsView(input, "arena"), aram: globalBuildsView(input, "aram"), mayhem: globalBuildsView(input, "mayhem") },
    riftRanks: Object.fromEntries(RANK_GROUPS.map((g) => [g, globalBuildsView(input, "rift", g)])) as Record<RankGroup, GlobalBuildsView>,
  };
}

/**
 * The Summoner's Rift view a page shows for the rank asked for (the address's `rank`): the group's
 * view where one is asked for and All ranks is shown (a group never shows where All ranks has
 * nothing to show: its line would point back to a view without builds); All ranks otherwise.
 */
export function riftViewFor(views: GlobalBuildsViews, rank: RankGroup | null): GlobalBuildsView {
  const all = views.views.rift;
  return rank && all.status === "shown" ? views.riftRanks[rank] : all;
}

/**
 * The role a Summoner's Rift view opens on: the one asked for (the address's `role`) when it is
 * shown; else the champion's most common (Matchup Intel's lane came between until its removal on
 * 1 Dec 2026).
 */
export function shownGlobalRole(view: RiftShownView, asked: Role | null | undefined): Role {
  return asked && view.builds[asked] ? asked : view.defaultRole;
}

/** Riot's position for a page role (the stored rows' role), e.g. SUPPORT → UTILITY. */
export function riftPositionOf(role: Role): RiftPosition {
  return ROLE_TO_RIOT_POSITION[role] as RiftPosition;
}
