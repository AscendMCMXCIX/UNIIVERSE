import { formatCount, percent, percentRange } from "@/lib/format";
import { ROLE_LABELS, type Role } from "@/domain/roles";
import { getRiotPlatform } from "@/domain/riot-platforms";
import { GLOBAL_PLATFORMS, RANK_GROUPS, SHOW_GAMES, SMALL_SAMPLE_GAMES, type CollectedCategory, type GlobalCategory, type GlobalSample, type RankGroup } from "@/domain/global-builds";

/*
  Champion Intel's builds and runes in words (docs/CHAMPION_INTEL.md, "Builds and runes";
  docs/GLOBAL_BUILDS.md, "What the page shows"): the category choice, the source line and its ⓘ, the
  role choice, each part's label, the states' one-line words, and every ⓘ, each one plain idea of at
  most about 25 words (global-builds-words.test.ts counts them as tip-length.test.ts does). Factual:
  what the sample holds and how often a choice was played and won, never advice, a verdict or "best";
  a sample is never called every game, and the team's own games play no part.
*/

export const BUILDS_TITLE = "Builds and runes";

/** The four categories, as the choice names them (Summoner's Rift first: the page's default; ARAM, the Howling Abyss's queue 450, beside ARAM: Mayhem and never it). */
export const CATEGORY_LABELS: Record<GlobalCategory, string> = { rift: "Summoner's Rift", arena: "Arena", aram: "ARAM", mayhem: "ARAM: Mayhem" };

/** Compare shows Summoner's Rift's parts a group at a time in both columns (so the board fits a desktop window); one champion shows them all. */
export const RIFT_GROUPS = ["runes", "early", "build"] as const;
export type RiftGroup = (typeof RIFT_GROUPS)[number];
export const GROUP_LABELS: Record<RiftGroup, string> = { runes: "Runes", early: "Early items", build: "Full build" };

/** The group choice's accessible name (Compare). */
export function groupChoiceLabel(championName: string): string {
  return `${championName}'s builds: parts shown`;
}

/** The category choice's accessible name. */
export function categoryChoiceLabel(championName: string): string {
  return `${championName}'s builds: game mode`;
}

/** Summoner's Rift's rank groups as the rank control names them, and All ranks (the default: the groups added up). */
export const ALL_RANKS_LABEL = "All ranks";
export const RANK_LABELS: Record<RankGroup, string> = { "iron-silver": "Iron–Silver", "gold-platinum": "Gold–Platinum", "emerald-diamond": "Emerald–Diamond", "master-plus": "Master+" };
/** The rank control's options, All ranks first. */
export const RANK_OPTIONS: ReadonlyArray<{ value: RankGroup | "all"; label: string }> = [{ value: "all", label: ALL_RANKS_LABEL }, ...RANK_GROUPS.map((g) => ({ value: g, label: RANK_LABELS[g] }))];

/** The rank control's accessible name. */
export function rankChoiceLabel(championName: string): string {
  return `${championName}'s builds: rank`;
}

/** Each group's tiers in words. */
const RANK_TIER_WORDS: Record<RankGroup, string> = { "iron-silver": "Iron, Bronze and Silver", "gold-platinum": "Gold and Platinum", "emerald-diamond": "Emerald and Diamond", "master-plus": "Master, Grandmaster and Challenger" };

/** The rank control's ⓘ: who the group's games are of, and that a game counts toward the group of the player it was found through (All ranks: the groups added up). */
export function rankTip(rank: RankGroup | null): string {
  if (!rank) return "Games of players of every rank in every region: the four rank groups added up.";
  return `Games of ${RANK_TIER_WORDS[rank]} players in every region. A game counts toward the rank group of the player it was found through, so games near a group's edge are shared with the next.`;
}

/** Arena and ARAM: why they have no rank control (in Compare, where two columns share a desktop window, its first words with the rest behind an ⓘ). */
export const NOT_SPLIT_WORDS = "Not split by rank";
export const NOT_SPLIT_TIP = "Their matchmaking does not follow ranked tiers.";
export const NOT_SPLIT_BY_RANK = `${NOT_SPLIT_WORDS}: their matchmaking does not follow ranked tiers.`;
/** The link from a rank group with too few games back to All ranks. */
export const SHOW_ALL_RANKS = "Show all ranks";

/** The role choice's accessible name. */
export function roleSwitchLabel(championName: string): string {
  return `${championName}'s builds by role`;
}

const games = (n: number) => `${formatCount(n)} game${Math.round(n) === 1 ? "" : "s"}`;
const pct = (x: number) => percent(x, 0);

/* ---------------------------------------------------------------------------------------------
   The source line.
--------------------------------------------------------------------------------------------- */

/** The source line's first words, behind its ⓘ (Arena and ARAM). */
export const SOURCE_WORDS = "Global sample";
/** Summoner's Rift's: Ranked Solo/Duo alone (the owner's request of 1 Dec 2026, docs/GLOBAL_BUILDS.md, "The counting method"). */
export const RIFT_SOURCE_WORDS = "Ranked Solo/Duo sample";
/** The source line's first words for a category. */
export function sourceLead(category: CollectedCategory): string {
  return category === "rift" ? RIFT_SOURCE_WORDS : SOURCE_WORDS;
}
/** What the sample is: players of every rank on every region's ranked ladders (the frame, FRAME_FLOOR: Iron), never every game, never the team's (with every supported region counted in the window). */
export const SOURCE_TIP = "Public matches of players on the ranked ladders of every region and tier, weighted by ladder size. A sample, not every game; the team's own games play no part.";
/** Summoner's Rift's: its Ranked Solo/Duo games only. */
export const RIFT_SOURCE_TIP = "Ranked Solo/Duo games of players on the ranked ladders of every region and tier, weighted by ladder size. A sample, not every game; the team's own games play no part.";
/** The frame's tiers in the source line: every one (FRAME_FLOOR: Iron). */
const FRAME_WORDS = "all ranks";
/** Where the sample's games come from, with every supported region counted in the window. */
export const WHERE_WORDS = `all regions, ${FRAME_WORDS}`;

const countedOf = (platforms: readonly string[]) => GLOBAL_PLATFORMS.filter((p) => platforms.includes(p));

/**
 * Where the sample's games come from: "all regions, all ranks" only when every supported region has
 * games counted in the window, else "13 of 15 regions, all ranks"; on Summoner's Rift the regions
 * alone ("all regions"), its rank control following them.
 */
export function whereWords(platforms: readonly string[], category: CollectedCategory = "arena"): string {
  const counted = countedOf(platforms).length;
  const regions = counted === GLOBAL_PLATFORMS.length ? "all regions" : `${formatCount(counted)} of ${formatCount(GLOBAL_PLATFORMS.length)} regions`;
  return category === "rift" ? regions : `${regions}, ${FRAME_WORDS}`;
}

/**
 * The source's ⓘ: SOURCE_TIP (Summoner's Rift: RIFT_SOURCE_TIP) with every region counted; else the
 * regions not counted yet (up to two named, more as a count). For a Summoner's Rift rank group, whose
 * players: "Ranked Solo/Duo games of Gold and Platinum players on every region's ladders, …".
 */
export function sourceTip(platforms: readonly string[], category: CollectedCategory = "arena", rank: RankGroup | null = null): string {
  const missing = GLOBAL_PLATFORMS.filter((p) => !platforms.includes(p));
  if (category === "rift" && rank) {
    const where = !missing.length ? "on every region's ladders" : missing.length <= 2 ? `on the ladders, none yet from ${missing.map((p) => getRiotPlatform(p)?.label ?? p.toUpperCase()).join(", ")}` : `on ${formatCount(countedOf(platforms).length)} of ${formatCount(GLOBAL_PLATFORMS.length)} regions' ladders`;
    return `Ranked Solo/Duo games of ${RANK_TIER_WORDS[rank]} players ${where}, weighted by ladder size. A sample, not every game; the team's own games play no part.`;
  }
  if (!missing.length) return category === "rift" ? RIFT_SOURCE_TIP : SOURCE_TIP;
  const where = missing.length <= 2 ? `of every tier, none yet from ${missing.map((p) => getRiotPlatform(p)?.label ?? p.toUpperCase()).join(", ")}` : `of ${formatCount(countedOf(platforms).length)} of ${formatCount(GLOBAL_PLATFORMS.length)} regions, every tier`;
  return `${category === "rift" ? "Ranked Solo/Duo games from the ladders" : "Public matches from the ranked ladders"} ${where}, weighted by ladder size. A sample, not every game; the team's own games play no part.`;
}

/** "163,630 games": the category's games observed over the window, every champion. */
export function sampleGamesWords(s: Pick<GlobalSample, "categoryGames">): string {
  return games(s.categoryGames);
}

/** The window in words: "the last 3 patches" (or 2, early in a season), or "patch 27.1" when the window is one patch. */
export function windowWords(windowPatches: readonly string[]): string {
  return windowPatches.length > 1 ? `the last ${formatCount(windowPatches.length)} patches` : `patch ${windowPatches[0] ?? ""}`;
}

/**
 * The patches the sample's games are of: "last 3 patches" (or "last 2 patches") when they are the
 * window's newest ones, "patch 26.22" for one, otherwise both named, older first ("patches 26.20 and
 * 26.22": a patch between them, or the current one, has none counted).
 */
export function samplePatchWords(s: Pick<GlobalSample, "patches" | "windowPatches" | "currentPatch">): string {
  const k = s.patches.length;
  // No totals counted (never with the collection's own writes): the window itself, never a claim about one patch.
  if (k === 0) return s.windowPatches.length > 1 ? `last ${formatCount(s.windowPatches.length)} patches` : `patch ${s.windowPatches[0] ?? s.currentPatch}`;
  if (k === 1) return `patch ${s.patches[0]}`;
  if (s.patches.every((p, i) => s.windowPatches[i] === p)) return `last ${formatCount(k)} patches`;
  const older = [...s.patches].reverse();
  return `patches ${older.slice(0, -1).join(", ")} and ${older[older.length - 1]}`;
}

/**
 * The whole source line ("Global sample · 71,650 games · all regions, all ranks · last 3 patches"
 * in ARAM and Arena; "13 of 15 regions, all ranks" while some region has none counted). Summoner's
 * Rift's names its queue and the rank group shown, where the page draws its rank control: "Ranked
 * Solo/Duo sample · 163,630 games · all regions · All ranks · last 3 patches".
 */
export function sourceWords(s: Pick<GlobalSample, "categoryGames" | "patches" | "windowPatches" | "currentPatch" | "platforms"> & { rank?: RankGroup | null }, category: CollectedCategory = "arena"): string {
  const rank = category === "rift" ? ` · ${s.rank ? RANK_LABELS[s.rank] : ALL_RANKS_LABEL}` : "";
  return `${sourceLead(category)} · ${sampleGamesWords(s)} · ${whereWords(s.platforms, category)}${rank} · ${samplePatchWords(s)}`;
}

/** The "small sample" mark beside a champion's games. */
export const SMALL_SAMPLE_WORDS = "small sample";
export const SMALL_SAMPLE_TIP = `Fewer than ${formatCount(SMALL_SAMPLE_GAMES)} games once weighted: shares can still move a fair way as more games are counted.`;

/** Games of a rank group ("1,234 Gold–Platinum games"), or of All ranks ("1,234 games"). */
const rankGames = (n: number, rank: RankGroup | null | undefined) => (rank ? `${formatCount(n)} ${RANK_LABELS[rank]} game${Math.round(n) === 1 ? "" : "s"}` : games(n));

/** "1,234 games as Support", "1,234 Gold–Platinum games as Support": the champion's own games in the role shown (effective, once weighted), in the rank group shown. */
export function roleGamesWords(role: Role | null, n: number, rank: RankGroup | null = null): string {
  return role ? `${rankGames(n, rank)} as ${ROLE_LABELS[role]}` : rankGames(n, rank);
}

/**
 * The champion's games, weighted: how many were seen, and what they are worth as a sample. In ARAM
 * and Arena a match weighs more for each of its ranked players (docs/GLOBAL_BUILDS.md, "The counting
 * method"); on Summoner's Rift (Ranked Solo/Duo, where every player is ranked) by ladder size alone.
 */
export function roleGamesTip(name: string, observed: number, effective: number, category: CollectedCategory = "arena"): string {
  const by = category === "rift" ? "ladder size" : "ladder size and each match's ranked players";
  return `${formatCount(observed)} of ${name}'s games were seen. Weighted by ${by}, they count as ${games(effective)}: every share and threshold uses that.`;
}

/** A role's share of the champion's games ("82%"), and the words a screen reader hears after it ("Support 82% of the champion's games"). */
export function roleShareWords(share: number): string {
  return pct(share);
}
export const ROLE_SHARE_SAID = " of the champion's games";

/** Arena: why no win rate shows (Riot's policy). */
export const ARENA_NO_WIN_RATES = "No win rates: Riot does not allow them for Arena augments and items.";
/** ARAM: which ARAM it counts, so it never reads as ARAM: Mayhem (which is not collected). */
export const ARAM_ONLY = "Howling Abyss ARAM only; ARAM: Mayhem is private and not counted.";

/* ---------------------------------------------------------------------------------------------
   The parts.
--------------------------------------------------------------------------------------------- */

export type RiftPartKey = "page" | "spells" | "skills" | "start" | "boots" | "core" | "build" | "item4" | "item5" | "item6";
/** The row that holds the 4th, 5th and 6th items side by side. */
export const LATER_ITEMS = "Later items";
export type ArenaPartKey = "augments" | "aitems" | "boots" | "skills";
export type GlobalPartKey = RiftPartKey | ArenaPartKey;

/** Each part's row label. */
export const PART_LABELS: Record<GlobalPartKey, string> = {
  page: "Runes",
  spells: "Summoner spells",
  skills: "Skill order",
  start: "Starting items",
  boots: "Boots",
  core: "Core items",
  build: "Completed build",
  item4: "4th item",
  item5: "5th item",
  item6: "6th item",
  augments: "Augments",
  aitems: "Items",
};

/** What one game of each part is ("with this rune page"): what was counted together, so a figure never claims more than it counts. */
const PART_NOUN: Record<GlobalPartKey, { choice: string; recorded: string }> = {
  page: { choice: "this rune page and stat shards", recorded: "with a rune page" },
  spells: { choice: "these summoner spells", recorded: "with summoner spells" },
  skills: { choice: "this skill order", recorded: "with a skill order" },
  start: { choice: "these starting items", recorded: "with starting items" },
  boots: { choice: "this choice of boots", recorded: "with three items completed" },
  core: { choice: "these three items in this order", recorded: "with three items completed" },
  build: { choice: "these five items in this order", recorded: "with five items completed" },
  item4: { choice: "this item fourth", recorded: "with a fourth item" },
  item5: { choice: "this item fifth", recorded: "with a fifth item" },
  item6: { choice: "this item sixth", recorded: "with a sixth item" },
  augments: { choice: "this augment", recorded: "with augments" },
  aitems: { choice: "this item", recorded: "with items" },
};

/** The mark of a part whose first choice is clearly ahead of the next. */
export const MOST_COMMON = "Most common";
export const MOST_COMMON_TIP = "Played clearly more often than the next choice, not just by chance in the sample.";
/** The mark of a part whose top choices are too close to name one. */
export const CLOSE_WORDS = "Close";
export const CLOSE_TIP = "The top choices are played about as often: the sample cannot tell which is more common.";

/** One choice's figures: "56%" and "1,234 games". */
export function shareWords(share: number): string {
  return pct(share);
}
export function optionGamesWords(n: number): string {
  return games(n);
}

/** A later item's figures in its slot: its share, its games, and (where the view gives one) its win rate behind the share's ⓘ. */
export function slotWinTip(winRate: number, n: number, range: { low: number; high: number } | null): string {
  return winTip(winRate, n, range);
}

/** One choice in words, for its ⓘ and a screen reader: how many of the part's games played it. */
export function optionTip(part: GlobalPartKey, o: { share: number; games: number }, total: number): string {
  const noun = PART_NOUN[part];
  return `${pct(o.share)} of ${games(total)} ${noun.recorded} played ${noun.choice} (${games(o.games)}, weighted).`;
}

/** A win rate as the row shows it ("51% won"). */
export function winWords(winRate: number): string {
  return `${pct(winRate)} won`;
}

/** A win rate's ⓘ: its likely range. */
export function winTip(winRate: number, n: number, range: { low: number; high: number } | null): string {
  const likely = range ? `, likely ${percentRange(range.low, range.high)}` : "";
  return `Won ${pct(winRate)} of ${games(n)}${likely}. A record of these games, not a forecast.`;
}

/** Arena boots part's choice where seats finished without boots, and the Rift's and ARAM's where three items were completed without them. */
export const NO_BOOTS = "No boots";

/** A part with nothing to name: too few games record it, or no choice is common enough. */
export function partEmptyWords(status: "few" | "varied", total: number): string {
  return status === "few" ? `Too few games yet (${games(total)})` : `No common choice in ${games(total)}`;
}

/** For a screen reader, before a skill order's first points. */
export const FIRST_POINTS_WORDS = "first";
/** For a screen reader, before a rune page's icons. */
export const RUNE_PAGE_WORDS = "Rune page and stat shards:";
/** For a screen reader, before ordered items. */
export const IN_ORDER_WORDS = "In purchase order:";

/* ---------------------------------------------------------------------------------------------
   The states with nothing to show: one compact line each.
--------------------------------------------------------------------------------------------- */

/** Not collected yet: nothing counted for the champion in this category on any patch of the window. */
export function noneWords(category: CollectedCategory): string {
  return `${CATEGORY_LABELS[category]} builds are not collected yet`;
}
/** The window's patches named ("patches 26.20 to 26.22", "patches 27.1 and 27.2", "patch 27.1"), from its public names newest first. */
function patchSpan(windowPatches: readonly string[]): string {
  const older = [...windowPatches].reverse();
  if (older.length <= 1) return `patch ${older[0] ?? ""}`;
  return older.length === 2 ? `patches ${older[0]} and ${older[1]}` : `patches ${older[0]} to ${older[older.length - 1]}`;
}
export function noneTip(championName: string, windowPatches: readonly string[]): string {
  return `No games of ${championName} have been counted in the global sample on ${patchSpan(windowPatches)}.`;
}

/** Not enough games yet, with the count, over the window ("in the last 3 patches"; "on patch 27.1" when the window is one patch), of a rank group ("Not enough Gold–Platinum games yet …") or of all. */
export function fewWords(games: number, windowPatches: readonly string[], rank: RankGroup | null = null): string {
  const where = windowPatches.length > 1 ? `in ${windowWords(windowPatches)}` : `on ${windowWords(windowPatches)}`;
  return `Not enough ${rank ? `${RANK_LABELS[rank]} ` : ""}games yet ${where} (${formatCount(games)} of ${formatCount(SHOW_GAMES)})`;
}
/** Why a category shows no builds yet: from SHOW_GAMES weighted games in one role (Summoner's Rift), or in the mode (Arena and ARAM, which have no roles: `role` null); in a rank group, its games. */
export function fewTip(championName: string, games: number, role: Role | null, windowPatches: readonly string[], rank: RankGroup | null = null): string {
  const where = role ? ` as ${ROLE_LABELS[role]}` : "";
  const over = windowPatches.length > 1 ? `over ${windowWords(windowPatches)}` : `on ${windowWords(windowPatches)}`;
  const of = rank ? `in ${RANK_LABELS[rank]} games` : "in the global sample";
  return `Builds show from ${formatCount(SHOW_GAMES)} weighted games${role || rank ? " in one role" : ""}. ${championName} has ${formatCount(games)}${where} ${of} ${over}.`;
}

/** ARAM: Mayhem (Riot's name for the mode, queue 2400): Riot keeps its matches private, so it is never collected, and never counted as ARAM. */
export const MAYHEM_WORDS = "ARAM: Mayhem builds aren't available, as Riot keeps these matches private.";

/** The read failed. */
export const UNAVAILABLE_WORDS = "Builds can't be loaded right now.";
