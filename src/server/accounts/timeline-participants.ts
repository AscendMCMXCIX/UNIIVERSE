import type { MatchTimelineParticipant } from "@/server/db/schema";
import type { RiotMatchTimeline } from "@/server/riot/api/schemas";

/*
  What each player of a Riot match timeline did that UNIIVERSE reads (the account sync's stored
  timelines, server/accounts/match-timeline.ts, and Champion Intel's global builds' observations,
  server/global-builds/observe.ts, which never store them): purchases with undone ones removed,
  sales and items used up, skill level-ups, champion kills, and the moments levels were reached.
  Pure (type imports only), so it runs on GitHub's runner without the app's database modules.
*/

/**
 * Purchases (undone ones removed), skill level-ups and the champion kills each player took part in,
 * from a Riot timeline; and when each player reached each level, what they sold and what was used
 * up (`levels`, `sold`, `destroyed`, each only when there is something to keep).
 */
export function timelineParticipants(t: RiotMatchTimeline): MatchTimelineParticipant[] {
  const puuidOf = new Map<number, string>(t.info.participants.map((p) => [p.participantId, p.puuid]));
  // Older timelines leave info.participants empty: participant n is the n-th of metadata.participants.
  if (!puuidOf.size) t.metadata.participants.forEach((puuid, i) => puuidOf.set(i + 1, puuid));
  type Entry = Required<Pick<MatchTimelineParticipant, "puuid" | "purchases" | "skills" | "kills" | "deaths" | "assists" | "sold" | "destroyed">> & { levelUps: Array<[number, number]> };
  const by = new Map<number, Entry>();
  for (const [id, puuid] of puuidOf) by.set(id, { puuid, purchases: [], skills: [], kills: [], deaths: [], assists: [], sold: [], destroyed: [], levelUps: [] });
  const events = t.info.frames.flatMap((f) => f.events).sort((a, b) => a.timestamp - b.timestamp);
  for (const e of events) {
    if (e.type === "CHAMPION_KILL") {
      // An execution (by a tower, minions or a monster) has no killer: only the death counts.
      if (e.killerId) by.get(e.killerId)?.kills.push(e.timestamp);
      if (e.victimId) by.get(e.victimId)?.deaths.push(e.timestamp);
      for (const id of new Set(e.assistingParticipantIds ?? [])) by.get(id)?.assists.push(e.timestamp);
      continue;
    }
    const p = e.participantId !== undefined ? by.get(e.participantId) : undefined;
    if (!p) continue;
    if (e.type === "ITEM_PURCHASED" && e.itemId) p.purchases.push([e.timestamp, e.itemId]);
    else if (e.type === "ITEM_SOLD" && e.itemId) p.sold.push([e.timestamp, e.itemId]);
    else if (e.type === "ITEM_DESTROYED" && e.itemId) p.destroyed.push([e.timestamp, e.itemId]);
    else if (e.type === "ITEM_UNDO" && e.beforeId) {
      // An undone purchase: drop the latest purchase of that item, and what that purchase used up
      // (the components it consumed, recorded at the same moment), which the undo gives back.
      for (let i = p.purchases.length - 1; i >= 0; i--)
        if (p.purchases[i]![1] === e.beforeId) {
          const [at] = p.purchases.splice(i, 1)[0]!;
          p.destroyed = p.destroyed.filter(([ms]) => ms !== at);
          break;
        }
    } else if (e.type === "ITEM_UNDO" && e.afterId) {
      // An undone sale: the item comes back, so the latest sale of it is dropped.
      for (let i = p.sold.length - 1; i >= 0; i--)
        if (p.sold[i]![1] === e.afterId) {
          p.sold.splice(i, 1);
          break;
        }
    } else if (e.type === "SKILL_LEVEL_UP" && e.levelUpType !== "EVOLVE" && e.skillSlot && e.skillSlot >= 1 && e.skillSlot <= 4) p.skills.push(e.skillSlot);
    else if (e.type === "LEVEL_UP" && typeof e.level === "number") p.levelUps.push([e.timestamp, e.level]);
  }
  return [...by.values()].map(({ levelUps, sold, destroyed, ...p }) => ({ ...p, ...levelsOf(levelUps), ...(sold.length ? { sold } : {}), ...(destroyed.length ? { destroyed } : {}) }));
}

/**
 * Riot's LEVEL_UP events as kept: when each level was reached, starting from the first level they
 * name (`levelFrom`, given only when it is not 2). Nothing when they skip or repeat a level: the
 * level at every frame is kept as well (`lv`), and a wrong time is worse than none.
 */
function levelsOf(levelUps: ReadonlyArray<[number, number]>): Pick<MatchTimelineParticipant, "levels" | "levelFrom"> {
  if (!levelUps.length) return {};
  // Two levels gained at once share a moment: in level order.
  const ups = [...levelUps].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const from = ups[0]![1];
  if (!Number.isInteger(from) || from < 2 || ups.some(([, level], i) => level !== from + i)) return {};
  return { levels: ups.map(([ms]) => ms), ...(from !== 2 ? { levelFrom: from } : {}) };
}
