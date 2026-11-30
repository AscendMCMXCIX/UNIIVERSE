import type { SkillKey } from "@/domain/build-icons";

/*
  The build-counting rules Champion Intel's global builds' collector reads (docs/GLOBAL_BUILDS.md,
  "What is counted"; server/global-builds/observe.ts): which purchases are a starting item, boots
  or a completed item, and the order a player maxed their skills in. Pure, tested on Data Dragon's
  own item.json (champion-builds.test.ts).

  Until 30 Nov 2026 this module also held the team builds (the builds counted in the team's own
  matches, one queue at a time, with a "Highest win rate" choice). The owner's request of that day
  replaced them with the global sample's popularity (src/domain/global-builds.ts), and everything
  that was the team's (its queues, thresholds, views and choices) was removed. Matchup Intel's
  queues are its own (src/domain/matchup/queues.ts).
*/

/** What is bought in the first minute, less what is sold in it, is the starting set. */
export const START_MS = 60_000;

/* ---------------------------------------------------------------------------------------------
   Items: which purchases are a starting item, boots, or a completed item.
--------------------------------------------------------------------------------------------- */

/** What the rules read of an item: Data Dragon's shop facts (RiotBuildData.itemInfo, current version). */
export interface BuildItemInfo {
  gold: { total: number; purchasable: boolean };
  tags: readonly string[];
  from: readonly string[];
  into: readonly string[];
  depth: number;
}

export interface ItemClasses {
  /** Completed items (the core and full build). */
  completed: string[];
  /** Boots of the second tier or later (the first one bought is the boots choice). */
  boots: string[];
  /** Every item the data knows: a game with a purchase outside it is left out of the item parts, never skipped over. */
  known: string[];
}

/**
 * Sorts Summoner's Rift's items for the item parts (ids as strings):
 * - boots: an item tagged Boots, or built from one (Gunmetal Greaves carries no Boots tag), of depth 2
 *   or more (Boots, depth 1, is a component);
 * - completed: purchasable, neither boots nor a consumable nor a trinket, worth 1,000 gold or more,
 *   and building into nothing a player can buy: an item that only turns into another (Manamune into
 *   Muramana, Archangel's Staff into Seraph's Embrace, Winter's Approach into Fimbulwinter, Whispering
 *   Circlet into Diadem of Songs) is completed when bought, and the copies Data Dragon lists for other
 *   modes (ids it does not hold as Summoner's Rift's) do not count as something to build into.
 */
export function itemClasses(items: Readonly<Record<string, BuildItemInfo>>): ItemClasses {
  const memo = new Map<string, boolean>();
  const bootsFamily = (id: string, seen: Set<string> = new Set()): boolean => {
    const known = memo.get(id);
    if (known !== undefined) return known;
    const info = items[id];
    if (!info || seen.has(id)) return false;
    seen.add(id);
    const yes = info.tags.includes("Boots") || info.from.some((f) => bootsFamily(f, seen));
    memo.set(id, yes);
    return yes;
  };
  const completed: string[] = [];
  const boots: string[] = [];
  const ids = Object.keys(items).sort((a, b) => Number(a) - Number(b));
  for (const id of ids) {
    const info = items[id]!;
    if (bootsFamily(id)) {
      if (info.depth >= 2) boots.push(id);
      continue;
    }
    if (!info.gold.purchasable || info.gold.total < 1000) continue;
    if (info.tags.includes("Consumable") || info.tags.includes("Trinket")) continue;
    if (info.into.some((t) => items[t]?.gold.purchasable === true)) continue;
    completed.push(id);
  }
  return { completed, boots, known: ids };
}

/**
 * The starting set: items bought before START_MS, less one of the same item for each sale before it
 * (undone purchases are already gone from a stored timeline), ascending, repeats kept.
 */
export function startingSet(purchases: ReadonlyArray<readonly [number, number]>, sold: ReadonlyArray<readonly [number, number]> = []): number[] {
  const left = new Map<number, number>();
  for (const [t, id] of purchases) if (t < START_MS) left.set(id, (left.get(id) ?? 0) + 1);
  for (const [t, id] of sold) if (t < START_MS && (left.get(id) ?? 0) > 0) left.set(id, left.get(id)! - 1);
  return [...left.entries()].flatMap(([id, n]) => Array.from({ length: n }, () => id)).sort((a, b) => a - b);
}

/* ---------------------------------------------------------------------------------------------
   Skills: the order the skills were maxed in.
--------------------------------------------------------------------------------------------- */

/** Each ability's ranks (Data Dragon's maxrank) by slot: 1 Q, 2 W, 3 E, 4 R. */
export type SkillRanks = Readonly<Record<1 | 2 | 3 | 4, number>>;
const SKILL_OF: Record<number, SkillKey> = { 1: "Q", 2: "W", 3: "E", 4: "R" };
/** Skill points read: one per level. */
export const SKILL_POINTS_READ = 18;

/** Whether R is levelled like the basic abilities (Udyr's four forms take six ranks each); an ultimate takes three or four. */
export const rIsBasic = (ranks: SkillRanks) => ranks[4] >= 5;

/**
 * The order a player maxed their skills in, from the slots levelled in order (1 Q … 4 R): the skills
 * that reached their last rank (each ability's own, never a fixed 5), in the order they did, then the
 * others by points; and the first three points. Null when no skill was maxed, or when two unmaxed
 * skills have as many points (their order is not known yet), or with fewer than three points. R joins
 * only for a champion whose R is levelled like the others (rIsBasic).
 */
export function skillMaxOrder(skills: readonly number[], ranks: SkillRanks): { order: SkillKey[]; first: SkillKey[] } | null {
  const taken = skills.filter((s) => Number.isInteger(s) && s >= 1 && s <= 4).slice(0, SKILL_POINTS_READ);
  if (taken.length < 3) return null;
  const slots = rIsBasic(ranks) ? [1, 2, 3, 4] : [1, 2, 3];
  const points = new Map<number, number>(slots.map((s) => [s, 0]));
  const maxedAt = new Map<number, number>();
  taken.forEach((s, i) => {
    if (!points.has(s)) return;
    const p = points.get(s)! + 1;
    points.set(s, p);
    if (p === ranks[s as 1 | 2 | 3 | 4] && !maxedAt.has(s)) maxedAt.set(s, i);
  });
  if (!maxedAt.size) return null;
  const rest = slots.filter((s) => !maxedAt.has(s));
  const restPoints = rest.map((s) => points.get(s)!);
  if (new Set(restPoints).size !== restPoints.length) return null;
  const order = [...[...maxedAt.entries()].sort((a, b) => a[1] - b[1]).map(([s]) => s), ...rest.sort((a, b) => points.get(b)! - points.get(a)!)];
  return { order: order.map((s) => SKILL_OF[s]!), first: taken.slice(0, 3).map((s) => SKILL_OF[s]!) };
}
