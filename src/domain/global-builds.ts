import { publicPatchName } from "@/domain/patch";
import { RIOT_PLATFORMS } from "@/domain/riot-platforms";
import { RIOT_POSITION_TO_ROLE, ROLE_TO_RIOT_POSITION, type Role } from "@/domain/roles";
import { wilsonInterval } from "@/domain/statistics";
import type { BuildIcon, IconResolver, SkillKey } from "@/domain/build-icons";

/*
  CHAMPION INTEL's GLOBAL BUILDS (docs/GLOBAL_BUILDS.md, the design; the owner's requests of 30 Nov
  2026): what high-elo players play on a champion, from a weighted sample of public matches of the
  players at Diamond and above (FRAME_FLOOR) on the ranked ladders of every supported region, never
  the team's own games.
  This module is the contract between the collector, the storage, the ingestion route and the page:

  - the categories (Summoner's Rift, Arena, ARAM: Mayhem) and how a match is classified, by its own
    record (queueId, mapId, gameMode), never by the list it came from;
  - the roles, the kinds counted and a strict validator per kind: a stored value can only ever be a
    configuration of ids (never a player, a match id or a Riot ID), so the ingestion route refuses
    anything else;
  - the stored row (one per patch, category, champion and role, the kinds packed into it), the
    category's totals and the Arena augment names, and how observations are counted, merged and
    trimmed into rows;
  - the thresholds, and the views the page draws, built here from the stored rows (pure, so every
    rule is tested without a database: global-builds.test.ts).

  Rules (the design's "What the page shows", with this module's choices where it is silent, each
  recorded in docs/GLOBAL_BUILDS.md, "The contract"):
  - Weighted counts: each row keeps n (seats observed), w (Σ weight), w2 (Σ weight²) and ww (Σ weight
    of the seats that won). Shares and win rates are weighted; every threshold reads the effective
    number of games, (Σw)²/Σw², never more than n.
  - The patch, per champion and category: the current patch where one of its roles has SHOW_GAMES
    effective games on it, else the previous patch where one has them there (said: "previousPatch"),
    else "few" with the count, or "none" where nothing at all was counted. One patch per view, so
    every role, share and figure on the page is of the same patch.
  - Roles (Summoner's Rift): those with SHOW_GAMES effective games on the patch shown, the largest
    share first (ties: more effective games, then Riot's position order); the default is the first,
    the champion's most common role. A role's share is its weighted share of the champion's games in
    every role on that patch. Arena has one role, "all".
  - Each part shows up to OPTIONS_PER_PART observed configurations (each one stored value: the whole
    rune page, the three core items in order, never a combination of separately popular pieces),
    each with OPTION_MIN_GAMES games (as shown, and of its own effective games) and
    OPTION_MIN_SHARE of the part, most common first. A
    configuration's games are its share of the part's effective games, so they follow the shares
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
  - Win rates: Summoner's Rift only, for a configuration of WIN_RATE_GAMES games or more (shown, and
    of its own effective games), with its 95% Wilson range on its own effective games. Never in Arena (Riot's policy forbids win rates for augments and Arena
    items, so the category shows none at all). Popularity alone orders the configurations.
  - ARAM: Mayhem is never collected (Riot keeps its matches private): always "blocked".
  Factual statistics only: no advice and no verdict.
*/

/** The contract's revision: part of the page's cache key, so a change of rules reads the rows again (2, 30 Nov 2026: the cached read holds only the shown rows' kinds, chosen by these rules). */
export const GLOBAL_BUILDS_FORMAT = 2;

/* ---------------------------------------------------------------------------------------------
   Categories, and how a match is classified.
--------------------------------------------------------------------------------------------- */

export const GLOBAL_CATEGORIES = ["rift", "arena", "mayhem"] as const;
export type GlobalCategory = (typeof GLOBAL_CATEGORIES)[number];
/** The categories the collector counts: ARAM: Mayhem's matches are private (Riot answers 403). */
export const COLLECTED_CATEGORIES = ["rift", "arena"] as const;
export type CollectedCategory = (typeof COLLECTED_CATEGORIES)[number];
/** The page opens on Summoner's Rift (left out of the address). */
export const DEFAULT_GLOBAL_CATEGORY: GlobalCategory = "rift";

/** Summoner's Rift: map 11 in its CLASSIC mode, in these queues: Draft 400, Ranked Solo/Duo 420, Blind 430, Ranked Flex 440, Quickplay 490, Clash 700. Swiftplay (480, a faster economy), ARAM, URF, bots, customs and tutorials are out. */
export const RIFT_MAP_ID = 11;
export const RIFT_GAME_MODE = "CLASSIC";
export const RIFT_QUEUES = [400, 420, 430, 440, 490, 700] as const;
/** Arena: CHERRY on map 30, in any of its queues (1700, 1710, 1740, 1750 and later ones). */
export const ARENA_MAP_ID = 30;
export const ARENA_GAME_MODE = "CHERRY";
/** ARAM: Mayhem: queue 2400 (and its variants), gameMode KIWI. Classified so it is never counted as anything else. */
export const MAYHEM_QUEUE = 2400;
export const MAYHEM_GAME_MODE = "KIWI";

export function isGlobalCategory(value: unknown): value is GlobalCategory {
  return typeof value === "string" && (GLOBAL_CATEGORIES as readonly string[]).includes(value);
}

export function isCollectedCategory(value: unknown): value is CollectedCategory {
  return value === "rift" || value === "arena";
}

/** The address's `build` parameter: "arena" or "mayhem"; anything else (absent included) is Summoner's Rift. */
export function globalCategoryFromParam(value: string | null | undefined): GlobalCategory {
  return value === "arena" || value === "mayhem" ? value : DEFAULT_GLOBAL_CATEGORY;
}

/** A match's category from its own record, or null for a match no category counts. */
export function categoryOf(info: { queueId?: number | null; mapId?: number | null; gameMode?: string | null }): GlobalCategory | null {
  if (info.queueId === MAYHEM_QUEUE || info.gameMode === MAYHEM_GAME_MODE) return "mayhem";
  if (info.gameMode === ARENA_GAME_MODE && info.mapId === ARENA_MAP_ID) return "arena";
  if (info.mapId === RIFT_MAP_ID && info.gameMode === RIFT_GAME_MODE && (RIFT_QUEUES as readonly number[]).includes(info.queueId ?? -1)) return "rift";
  return null;
}

/* ---------------------------------------------------------------------------------------------
   Roles.
--------------------------------------------------------------------------------------------- */

/** Riot's `teamPosition` values: a Rift seat with none is not counted. */
export const RIFT_POSITIONS = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"] as const;
export type RiftPosition = (typeof RIFT_POSITIONS)[number];
/** The one role of a category without positions (Arena). */
export const ALL_ROLE = "all";
export type GlobalRole = RiftPosition | typeof ALL_ROLE;

export function isRiftPosition(value: unknown): value is RiftPosition {
  return typeof value === "string" && (RIFT_POSITIONS as readonly string[]).includes(value);
}

/** Whether `role` is one of `category`'s stored roles: a Rift position, or "all" for Arena. */
export function validRole(category: CollectedCategory, role: unknown): role is GlobalRole {
  return category === "rift" ? isRiftPosition(role) : role === ALL_ROLE;
}

/* ---------------------------------------------------------------------------------------------
   The kinds counted, and their values' formats.
--------------------------------------------------------------------------------------------- */

export const RIFT_KINDS = ["page", "spells", "skills", "start", "boots", "core", "build", "item4", "item5", "item6"] as const;
export const ARENA_KINDS = ["augment", "aitem", "boots", "skills"] as const;
export type RiftKind = (typeof RIFT_KINDS)[number];
export type ArenaKind = (typeof ARENA_KINDS)[number];
export type GlobalKind = RiftKind | ArenaKind;
export const GLOBAL_KINDS: readonly GlobalKind[] = [...new Set<GlobalKind>([...RIFT_KINDS, ...ARENA_KINDS])];
export const KINDS_OF: Readonly<Record<CollectedCategory, readonly GlobalKind[]>> = { rift: RIFT_KINDS, arena: ARENA_KINDS };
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

const ITEM = "[1-9]\\d{0,5}"; // Summoner's Rift's items have four digits, Arena's copies six.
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
 * One stored row (global_builds): a champion (Riot's numeric key) in one role of one category on one
 * patch (internal "16.23"). n, w, w2, ww: every seat of the champion in that role; tl: of them, the
 * seats whose timeline was read (a count); kinds: each kind's values, packed.
 */
export interface GlobalBuildRow extends WeightedCounts {
  patch: string;
  category: CollectedCategory;
  champion: number;
  role: GlobalRole;
  tl: number;
  kinds: GlobalKinds;
}

/** A category's sample on a patch (global_build_totals): the page's source line. Counts and servers only. */
export interface GlobalBuildTotals {
  patch: string;
  category: CollectedCategory;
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
export const GLOBAL_PLATFORMS: readonly string[] = RIOT_PLATFORMS.map((p) => p.id).filter((id) => id !== "ph2" && id !== "th2");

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
const ROW_FIELDS = new Set(["patch", "category", "champion", "role", "n", "w", "w2", "ww", "tl", "kinds"]);
const TOTALS_FIELDS = new Set(["patch", "category", "n", "w", "platforms", "tiers", "firstWindow", "lastWindow"]);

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

/** A category's totals' first problem (counts, servers and tiers only: the frame's tiers, FRAME_TIERS), or null. */
export function totalsProblem(t: unknown): string | null {
  if (!t || typeof t !== "object" || Array.isArray(t)) return "not totals";
  const r = t as Record<string, unknown>;
  if (Object.keys(r).some((k) => !TOTALS_FIELDS.has(k))) return "unknown field";
  if (typeof r.patch !== "string" || !PATCH_FORMAT.test(r.patch)) return "patch";
  if (!isCollectedCategory(r.category)) return "category";
  if (!finite(r.n) || !Number.isInteger(r.n) || r.n < 0 || !finite(r.w) || r.w < 0) return "counts";
  if (!Array.isArray(r.platforms) || r.platforms.some((p) => !GLOBAL_PLATFORMS.includes(p as string)) || new Set(r.platforms).size !== r.platforms.length) return "platforms";
  if (!Array.isArray(r.tiers) || r.tiers.some((x) => !isFrameTier(x)) || new Set(r.tiers).size !== r.tiers.length) return "tiers";
  for (const k of ["firstWindow", "lastWindow"]) if (r[k] !== null && (typeof r[k] !== "string" || Number.isNaN(Date.parse(r[k] as string)))) return k;
  return null;
}

/** One seat of a counted game, as the collector observes it: no identifier, only the configuration. */
export interface GlobalObservation {
  category: CollectedCategory;
  /** Riot's numeric champion key. */
  champion: number;
  role: GlobalRole;
  win: boolean;
  /** One over the game's probability of being drawn (domain/high-elo/sample observationWeight). */
  weight: number;
  /** Whether the seat's timeline was read. */
  timeline: boolean;
  /** Each kind the seat records: one value, or for MULTI_KINDS its values (each counted once). */
  values: Partial<Record<GlobalKind, string | readonly string[]>>;
}

const rowKey = (r: Pick<GlobalBuildRow, "patch" | "category" | "champion" | "role">) => `${r.patch}|${r.category}|${r.champion}|${r.role}`;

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
    if (!(o.weight > 0) || !Number.isFinite(o.weight) || !isCollectedCategory(o.category) || !validRole(o.category, o.role)) continue;
    if (!Number.isInteger(o.champion) || o.champion < 1) continue;
    const key = rowKey({ patch, category: o.category, champion: o.champion, role: o.role });
    let row = out.get(key);
    if (!row) out.set(key, (row = { patch, category: o.category, champion: o.champion, role: o.role, n: 0, w: 0, w2: 0, ww: 0, tl: 0, kinds: {} }));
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

/* ---------------------------------------------------------------------------------------------
   Thresholds (effective games).
--------------------------------------------------------------------------------------------- */

/** A champion-role is shown from this many effective games on the patch shown. */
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
/** A Summoner's Rift configuration's win rate is shown from this many effective games (never in Arena). */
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
  /** Its weighted win rate: Summoner's Rift only, from WIN_RATE_GAMES effective games; null otherwise (always in Arena). */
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

/** One role's builds on Summoner's Rift. */
export interface RiftRoleBuilds {
  role: Role;
  /** Effective games of the champion in this role on the patch shown. */
  games: number;
  /** Seats observed (n ≥ games). */
  observed: number;
  /** Under SMALL_SAMPLE_GAMES: the "small sample" mark. */
  small: boolean;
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

/** What the source line says: the category's sample on the patch shown. */
export interface GlobalSample {
  /** The patch shown, public name ("26.22"). */
  patch: string;
  /** The current patch, public name. */
  currentPatch: string;
  /** The patch shown is the previous one: the current has too few games yet. */
  previousPatch: boolean;
  /** Games observed in the category on the patch shown, every champion (the totals). */
  categoryGames: number;
  /** Platforms seen, in the supported list's order. */
  platforms: string[];
  /** Tiers seen, in the ladder's order (the frame's, Iron to Challenger). */
  tiers: string[];
}

export interface RiftShownView {
  status: "shown";
  category: "rift";
  sample: GlobalSample;
  /** The roles shown (SHOW_GAMES or more), the largest share first, each with its effective games and its share of the champion's games in every role. */
  roles: Array<{ role: Role; games: number; share: number }>;
  /** The champion's most common role on the patch shown. */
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

export type GlobalBuildsView =
  | RiftShownView
  | ArenaShownView
  /** Not enough games yet: `games`, the most effective games in one role (`role`; null in Arena) on `patch` (public name; the current one unless the previous has more). */
  | { status: "few"; category: CollectedCategory; games: number; role: Role | null; patch: string; currentPatch: string }
  /** Not collected yet: nothing counted for the champion in this category on the current or previous patch (collection off, or never seen). */
  | { status: "none"; category: CollectedCategory; currentPatch: string }
  /** ARAM: Mayhem: Riot keeps its matches private. */
  | { status: "blocked"; category: "mayhem" }
  /** The read failed. */
  | { status: "unavailable"; category: CollectedCategory };

/** One champion's global builds, every category. */
export interface GlobalBuildsViews {
  championName: string;
  /** Public name; null when the read failed before the patch was known. */
  currentPatch: string | null;
  views: { rift: GlobalBuildsView; arena: GlobalBuildsView; mayhem: GlobalBuildsView };
}

/** The patch window: the current patch and the one before it (internal names), as domain/patch previousPatch gives it. */
export interface GlobalPatchWindow {
  current: string;
  previous: string | null;
}

/** What the builder reads: one champion's stored rows (current and previous patch, every category), the totals, the augment names, and the icons. */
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
  return { championName, currentPatch, views: { rift: { status: "unavailable", category: "rift" }, arena: { status: "unavailable", category: "arena" }, mayhem: MAYHEM } };
}

/** A part of a row: the kind's values made options by the thresholds (the module's header). */
function partOf<V>(row: GlobalBuildRow, kind: GlobalKind, decode: (value: string) => V, winRates: boolean): GlobalPart<V> {
  const entries = row.kinds[kind] ?? [];
  const totalEntry = entries.find((e) => e[0] === KIND_TOTAL);
  const values = entries.filter((e) => e[0] !== KIND_TOTAL && validKindValue(kind, e[0]) && validCounts(countsOf(e))).sort(byWeight);
  const sum = values.reduce<WeightedCounts>((s, e) => ({ n: s.n + e[1], w: s.w + e[2], w2: s.w2 + e[3], ww: s.ww + e[4] }), { n: 0, w: 0, w2: 0, ww: 0 });
  const base = totalEntry && validCounts(countsOf(totalEntry)) ? countsOf(totalEntry) : MULTI_KINDS.includes(kind) ? row : sum;
  const total = effectiveGames(base);
  if (total < PART_MIN_GAMES) return { status: "few", total, options: [], clear: false };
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
  return { status: "shown", total, options, clear: clearlyAhead(countsOf(leader), rival ? countsOf(rival) : null) };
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

/**
 * The patch a category's view shows for a champion (the module's header): the current one where a
 * role has SHOW_GAMES effective games on it, else the previous one where a role has them there;
 * otherwise "few" (the most games in one role, on the patch with more) or "none" (nothing counted).
 */
function choosePatch(rows: ReadonlyArray<GlobalRowCounts>, window: GlobalPatchWindow): { patch: string; previous: boolean } | { few: { games: number; role: GlobalRole | null; patch: string } } | null {
  const best = (patch: string | null) => {
    let top: { games: number; role: GlobalRole | null } = { games: 0, role: null };
    if (patch === null) return top;
    for (const r of rows) {
      if (r.patch !== patch) continue;
      const games = effectiveGames(r);
      if (games > top.games) top = { games, role: r.role };
    }
    return top;
  };
  const current = best(window.current);
  if (current.games >= SHOW_GAMES) return { patch: window.current, previous: false };
  const previous = best(window.previous);
  if (window.previous && previous.games >= SHOW_GAMES) return { patch: window.previous, previous: true };
  if (!rows.some((r) => r.patch === window.current || r.patch === window.previous)) return null;
  return previous.games > current.games && window.previous ? { few: { ...previous, patch: window.previous } } : { few: { ...current, patch: window.current } };
}

function sampleOf(totals: readonly GlobalBuildTotals[], category: CollectedCategory, patch: string, window: GlobalPatchWindow): GlobalSample {
  const t = totals.find((x) => x.category === category && x.patch === patch);
  const platforms = new Set(t?.platforms ?? []);
  const tiers = new Set(t?.tiers ?? []);
  return {
    patch: publicPatchName(patch),
    currentPatch: publicPatchName(window.current),
    previousPatch: patch !== window.current,
    categoryGames: t?.n ?? 0,
    platforms: GLOBAL_PLATFORMS.filter((p) => platforms.has(p)),
    tiers: FRAME_TIERS.filter((x) => tiers.has(x)),
  };
}

const roleOf = (role: GlobalRole | null): Role | null => (role && isRiftPosition(role) ? RIOT_POSITION_TO_ROLE[role]! : null);

/** A stored row without its packed kinds: what the patch and the roles are chosen from. */
export type GlobalRowCounts = Omit<GlobalBuildRow, "kinds">;

/**
 * The rows whose packed kinds a champion's views read, from its rows' counts alone: on each
 * category's patch shown (choosePatch), Summoner's Rift's roles with SHOW_GAMES effective games and
 * Arena's one row; none for "few" or "none". The page reads the counts first and then only these
 * rows' kinds (server/global-builds/store.ts), so the patch it does not show costs nothing.
 */
export function shownRowKeys(rows: ReadonlyArray<GlobalRowCounts>, window: GlobalPatchWindow): Array<{ patch: string; category: CollectedCategory; role: GlobalRole }> {
  const out: Array<{ patch: string; category: CollectedCategory; role: GlobalRole }> = [];
  for (const category of COLLECTED_CATEGORIES) {
    const of = rows.filter((r) => r.category === category && validRole(category, r.role) && validCounts(r));
    const chosen = choosePatch(of, window);
    if (!chosen || "few" in chosen) continue;
    for (const r of of) if (r.patch === chosen.patch && (category === "arena" ? r.role === ALL_ROLE : effectiveGames(r) >= SHOW_GAMES)) out.push({ patch: r.patch, category, role: r.role });
  }
  return out;
}

/** One category's view of one champion from its stored rows (the module's header). */
export function globalBuildsView(input: GlobalBuildsInput, category: GlobalCategory): GlobalBuildsView {
  if (category === "mayhem") return MAYHEM;
  const currentPatch = publicPatchName(input.window.current);
  const rows = input.rows.filter((r) => r.category === category && validRole(category, r.role) && validCounts(r));
  const chosen = choosePatch(rows, input.window);
  if (chosen === null) return { status: "none", category, currentPatch };
  if ("few" in chosen) return { status: "few", category, games: chosen.few.games, role: roleOf(chosen.few.role), patch: publicPatchName(chosen.few.patch), currentPatch };
  const sample = sampleOf(input.totals, category, chosen.patch, input.window);
  const onPatch = rows.filter((r) => r.patch === chosen.patch);
  const names = new Map<number, GlobalBuildName>();
  // The patch shown's names first, then any other stored patch's (an augment kept across patches keeps its name).
  for (const n of [...input.names].sort((a, b) => (a.patch === chosen.patch ? 1 : 0) - (b.patch === chosen.patch ? 1 : 0))) if (n.kind === "augment") names.set(n.id, n);
  const d = decoders(input.icons, (id) => names.get(id) ?? null);
  if (category === "arena") {
    const row = onPatch.find((r) => r.role === ALL_ROLE)!;
    const games = effectiveGames(row);
    return {
      status: "shown",
      category,
      sample,
      games,
      observed: row.n,
      small: games < SMALL_SAMPLE_GAMES,
      augments: partOf(row, "augment", d.augment, false),
      aitems: partOf(row, "aitem", d.item, false),
      boots: partOf(row, "boots", d.boots, false),
      skills: partOf(row, "skills", d.skills, false),
    };
  }
  const everyRole = onPatch.reduce((s, r) => s + r.w, 0);
  const shown = onPatch
    .map((r) => ({ r, games: effectiveGames(r) }))
    .filter((x) => x.games >= SHOW_GAMES)
    .sort((a, b) => b.r.w - a.r.w || b.games - a.games || RIFT_POSITIONS.indexOf(a.r.role as RiftPosition) - RIFT_POSITIONS.indexOf(b.r.role as RiftPosition));
  const builds: Partial<Record<Role, RiftRoleBuilds>> = {};
  for (const { r, games } of shown) {
    const role = roleOf(r.role)!;
    builds[role] = {
      role,
      games,
      observed: r.n,
      small: games < SMALL_SAMPLE_GAMES,
      page: partOf(r, "page", d.page, true),
      spells: partOf(r, "spells", d.spells, true),
      skills: partOf(r, "skills", d.skills, true),
      start: partOf(r, "start", d.start, true),
      boots: partOf(r, "boots", d.boots, true),
      core: partOf(r, "core", d.ordered, true),
      build: partOf(r, "build", d.ordered, true),
      alternatives: { item4: partOf(r, "item4", d.item, true), item5: partOf(r, "item5", d.item, true), item6: partOf(r, "item6", d.item, true) },
    };
  }
  const roles = shown.map(({ r, games }) => ({ role: roleOf(r.role)!, games, share: everyRole > 0 ? r.w / everyRole : 0 }));
  return { status: "shown", category, sample, roles, defaultRole: roles[0]!.role, builds };
}

/** Every category's view of one champion. */
export function globalBuildsViews(input: GlobalBuildsInput): GlobalBuildsViews {
  return {
    championName: input.championName,
    currentPatch: publicPatchName(input.window.current),
    views: { rift: globalBuildsView(input, "rift"), arena: globalBuildsView(input, "arena"), mayhem: globalBuildsView(input, "mayhem") },
  };
}

/**
 * The role a Summoner's Rift view opens on: the one asked for (the address's `role`) when it is
 * shown; else Matchup Intel's lane (`lane`) when it is shown; else the champion's most common.
 */
export function shownGlobalRole(view: RiftShownView, asked: Role | null | undefined, lane: Role | null = null): Role {
  if (asked && view.builds[asked]) return asked;
  return lane && view.builds[lane] ? lane : view.defaultRole;
}

/** Riot's position for a page role (the stored rows' role), e.g. SUPPORT → UTILITY. */
export function riftPositionOf(role: Role): RiftPosition {
  return ROLE_TO_RIOT_POSITION[role] as RiftPosition;
}
