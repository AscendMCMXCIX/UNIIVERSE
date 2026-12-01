import { patchFromVersion } from "@/domain/patch";
import { completedInOrder } from "@/domain/champion-builds-observe";
import { skillMaxOrder, startingSet, type ItemClasses, type SkillRanks } from "@/domain/champion-builds";
import { ALL_RANKS, ALL_ROLE, categoryOf, isCollectedCategory, isRiftPosition, orderedValue, pageValue, skillsValue, spellsValue, startValue, type CollectedCategory, type GlobalKind, type GlobalObservation } from "@/domain/global-builds";
import { timelineParticipants } from "@/server/accounts/timeline-participants";
import type { RiotMatch, RiotMatchTimeline, RiotParticipant } from "@/server/riot/api/schemas";

/*
  What one fetched match says about each of its seats' builds, for Champion Intel's global builds
  (docs/GLOBAL_BUILDS.md, "What is counted"): every seat of a match a category counts, with the
  game's weight. Pure, and run on GitHub's runner by the collector: nothing returned names a player
  or the match, and the PUUIDs read here (to pair a seat with its timeline and to leave out the
  team's own accounts) stay in this function.

  - A game any of the team's own accounts played in counts nowhere: none of its seats, and not in
    the totals (the collector drops it before its timeline is read), so the team's own games play
    no part.

  - The category from the match's own record (domain/global-builds categoryOf): Summoner's Rift's
    queues on map 11, Arena on map 30, ARAM (queue 450) on map 12, each apart; ARAM: Mayhem and
    everything else count nowhere. A remake
    (under 5 minutes) or a game that did not end normally counts nowhere either (the builds' rule).
  - The patch is the game's version, major.minor ("16.23"); a version that does not read is skipped.
  - Summoner's Rift: the seat's role is Riot's teamPosition, and a seat with none is not counted (no
    individualPosition fallback: it is the champion's position Riot settled on). The whole rune page
    with its shards, the summoner spells, and from the timeline the skill order, the starting items,
    the first boots, the first three completed items in order, the first five (the build), and the
    4th, 5th and 6th completed items (domain/champion-builds-observe's rules: a seat whose purchases
    include an item the patch's data does not know gives no item kinds, never a wrong one). Boots
    (the first bought, or "none") only for a seat that completed three items, in every category,
    so a game that ended early counts neither boots nor their absence.
  - ARAM: one role, "all", and Summoner's Rift's kinds by the same rules (the rune page, the spells,
    and from the timeline the skill order, the starting items, the boots and the completed items in
    order), its items the Howling Abyss's (map 12). Riot's win flag is a win or a loss, five against
    five, as on the Rift.
  - Arena: one role, "all". Each augment chosen (playerAugment1..6, 0 an empty slot), each completed
    item the seat finished with (Arena's own items, map 30), and from the timeline the first boots
    and the skill order. Riot's win flag (placements 1 to 3) is counted like any category's and the
    page never shows it.
  - Items are classified from the match's own patch and map (`itemsFor`), never another patch's or
    map's.
*/

/** A game shorter than this is a remake and counts nowhere. */
export const REMAKE_S = 300;

/** What the observer needs besides the match: the item rules and ability ranks of the match's patch, and who to leave out. */
export interface ObserveContext {
  /** The item classes of the patch's data for the category's map (11, 12 or 30), or null when that patch's data is not known (no item kinds then). */
  itemsFor: (patch: string, category: CollectedCategory) => ItemClasses | null;
  /** A champion's ability ranks (Riot's numeric key) on the patch, or null (no skill order then). */
  ranksOf: (patch: string, champion: number) => SkillRanks | null;
  /** Whether a seat's player is one of the team's own (a game with one counts nowhere: the team's games play no part). In memory only. */
  excluded: (puuid: string) => boolean;
}

/** A counted match's category and patch, from its record alone; null for a match no category counts (decided before its timeline is fetched). */
export function countedMatch(match: RiotMatch): { category: CollectedCategory; patch: string } | null {
  const { info } = match;
  const category = categoryOf(info);
  if (!isCollectedCategory(category)) return null;
  if (!(info.gameDuration >= REMAKE_S)) return null;
  if (info.endOfGameResult && info.endOfGameResult !== "GameComplete") return null;
  const patch = patchFromVersion(info.gameVersion);
  return patch ? { category, patch } : null;
}

type Values = GlobalObservation["values"];

/** The rune page with its shards, in the stored format, or nothing (domain/global-builds pageValue). */
function runePage(p: RiotParticipant): string | undefined {
  const styles = p.perks?.styles ?? [];
  const primary = styles.find((s) => s.description === "primaryStyle") ?? styles[0];
  const secondary = styles.find((s) => s.description === "subStyle") ?? styles[1];
  const shards = p.perks?.statPerks;
  if (!primary || !secondary || !shards) return undefined;
  const perks = primary.selections.map((x) => x.perk);
  const secondaryPerks = secondary.selections.map((x) => x.perk);
  if (perks.length !== 4 || secondaryPerks.length !== 2) return undefined;
  return pageValue({ primary: primary.style, perks, secondary: secondary.style, secondaryPerks, shards: [shards.offense, shards.flex, shards.defense] });
}

function spells(p: RiotParticipant): string | undefined {
  const [a, b] = [p.summoner1Id, p.summoner2Id];
  return typeof a === "number" && typeof b === "number" && a > 0 && b > 0 && a !== b ? spellsValue(a, b) : undefined;
}

type Seat = ReturnType<typeof timelineParticipants>[number];

/** The timeline's kinds, every category's rules: skills, and with every purchase known, the completed items in order and, for a seat that completed three, its first boots or "none" (one count for both: a game that ended before three items records neither). */
function fromTimeline(tl: Seat, items: ItemClasses | null, ranks: SkillRanks | null): { skills?: string; boots?: string; done: number[] | null; start?: string } {
  const out: { skills?: string; boots?: string; done: number[] | null; start?: string } = { done: null };
  if (ranks) {
    const order = skillMaxOrder(tl.skills, ranks);
    if (order) out.skills = skillsValue(order.order, order.first);
  }
  if (!items) return out;
  const done = completedInOrder(tl.purchases, items, 6);
  if (!done) return out;
  out.done = done;
  const start = startingSet(tl.purchases, tl.sold ?? []);
  if (start.length) out.start = startValue(start);
  if (done.length >= 3) {
    const boots = new Set(items.boots);
    const first = tl.purchases.find(([, id]) => boots.has(String(id)));
    out.boots = first ? String(first[1]) : "none";
  }
  return out;
}

function riftValues(p: RiotParticipant, tl: Seat | null, items: ItemClasses | null, ranks: SkillRanks | null): Values {
  const values: Partial<Record<GlobalKind, string>> = {};
  const page = runePage(p);
  if (page) values.page = page;
  const s = spells(p);
  if (s) values.spells = s;
  if (!tl) return values;
  const t = fromTimeline(tl, items, ranks);
  if (t.skills) values.skills = t.skills;
  if (t.done) {
    if (t.start) values.start = t.start;
    if (t.boots) values.boots = t.boots;
    const done = t.done;
    if (done.length >= 3) values.core = orderedValue(done.slice(0, 3));
    if (done.length >= 5) values.build = orderedValue(done.slice(0, 5));
    if (done.length >= 4) values.item4 = String(done[3]);
    if (done.length >= 5) values.item5 = String(done[4]);
    if (done.length >= 6) values.item6 = String(done[5]);
  }
  return values;
}

function arenaValues(p: RiotParticipant, tl: Seat | null, items: ItemClasses | null, ranks: SkillRanks | null): Values {
  const values: Partial<Record<GlobalKind, string | string[]>> = {};
  const augments = [p.playerAugment1, p.playerAugment2, p.playerAugment3, p.playerAugment4, p.playerAugment5, p.playerAugment6].filter((a): a is number => typeof a === "number" && Number.isInteger(a) && a > 0);
  if (augments.length) values.augment = [...new Set(augments.map(String))];
  // The items the seat finished with, when the patch's Arena data knows every one of them (as the timeline's rule).
  const held = [p.item0, p.item1, p.item2, p.item3, p.item4, p.item5, p.item6].filter((i): i is number => typeof i === "number" && i > 0);
  if (items && held.length) {
    const known = new Set(items.known);
    const completed = new Set(items.completed);
    if (held.every((i) => known.has(String(i)))) {
      const finished = held.filter((i) => completed.has(String(i)));
      if (finished.length) values.aitem = [...new Set(finished.map(String))];
    }
  }
  if (!tl) return values;
  const t = fromTimeline(tl, items, ranks);
  if (t.skills) values.skills = t.skills;
  if (t.boots) values.boots = t.boots;
  return values;
}

/** Whether one of the team's own accounts played in the match (then it counts nowhere). */
export function playedByMember(match: RiotMatch, excluded: ObserveContext["excluded"]): boolean {
  return match.info.participants.some((p) => excluded(p.puuid));
}

/**
 * Every counted seat of one match, each with the game's `weight` (domain/high-elo/sample
 * drawWeight, the sum over the draws that reached it); null for a match no category counts, and
 * for a match one of the team's own accounts played in. A Summoner's Rift seat with no
 * teamPosition or a seat with no champion is left out. `timeline`: the match's timeline, or null
 * when it was not read (then no timeline kinds). Every seat's group is ALL_RANKS: the collector sets
 * a Summoner's Rift game's rank group per draw that reached it (collector/run.ts), since one game can
 * be reached through players of two groups.
 */
export function observeMatch(match: RiotMatch, timeline: RiotMatchTimeline | null, weight: number, ctx: ObserveContext): { category: CollectedCategory; patch: string; observations: GlobalObservation[] } | null {
  const counted = countedMatch(match);
  if (!counted || !(weight > 0) || !Number.isFinite(weight)) return null;
  if (playedByMember(match, ctx.excluded)) return null;
  const { category, patch } = counted;
  const seats = timeline ? new Map(timelineParticipants(timeline).map((t) => [t.puuid, t])) : new Map<string, Seat>();
  const items = ctx.itemsFor(patch, category);
  const observations: GlobalObservation[] = [];
  for (const p of match.info.participants) {
    if (!Number.isInteger(p.championId) || p.championId < 1) continue;
    const role = category === "rift" ? p.teamPosition : ALL_ROLE;
    if (category === "rift" && !isRiftPosition(role)) continue;
    const tl = seats.get(p.puuid) ?? null;
    const ranks = ctx.ranksOf(patch, p.championId);
    // Summoner's Rift and ARAM by the same rules (ARAM's items its own map's); Arena by its own.
    const values = category === "arena" ? arenaValues(p, tl, items, ranks) : riftValues(p, tl, items, ranks);
    observations.push({ category, champion: p.championId, role: role as GlobalObservation["role"], group: ALL_RANKS, win: p.win === true, weight, timeline: tl !== null, values });
  }
  return { category, patch, observations };
}
