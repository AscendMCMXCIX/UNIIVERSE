import type { ItemClasses } from "@/domain/champion-builds";

/*
  The completed items of one player's game in purchase order, from their timeline entry: the rule
  Champion Intel's global builds' observation reads (server/global-builds/observe.ts) for the core
  items, the completed build and the 4th, 5th and 6th items (docs/GLOBAL_BUILDS.md, "What is
  counted"). Until 30 Nov 2026 this module also held the team builds' whole observation, which the
  database statement of the team's counts mirrored; both were retired with the team builds.
*/

/** What the rule reads of a player's timeline entry: their purchases, [time in ms, item id]. */
export interface ObservedTimeline {
  purchases: ReadonlyArray<readonly [number, number]>;
}

/** Whether every purchase is an item the static data knows (none: not known). */
function allKnown(purchases: ObservedTimeline["purchases"], items: ItemClasses): boolean {
  if (!purchases.length) return false;
  const known = new Set(items.known);
  return purchases.every(([, id]) => known.has(String(id)));
}

/**
 * The first `max` completed items in purchase order (the first purchase of each; five by default,
 * six for the global builds' sixth item), when every purchase is an item the data knows; null
 * otherwise.
 */
export function completedInOrder(purchases: ObservedTimeline["purchases"], items: ItemClasses, max = 5): number[] | null {
  if (!allKnown(purchases, items)) return null;
  const completed = new Set(items.completed);
  const seen: number[] = [];
  for (const [, id] of purchases) if (completed.has(String(id)) && !seen.includes(id)) seen.push(id);
  return seen.slice(0, max);
}
