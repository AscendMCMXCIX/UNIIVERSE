import { describe, expect, it } from "vitest";
import { countObservations, rowProblem, type CollectedCategory, type GlobalObservation } from "@/domain/global-builds";
import { countedMatch, observeMatch, type ObserveContext } from "./observe";
import { augmentNames, ddragonVersionFor, itemClassesByMap, skillRanksFrom, staticReader } from "./static";
import { aramGame, arenaGame, CHAMPION_FULL_JSON, ITEM_JSON, PTA_VALUE, riftGame, riotMatch, riotTimeline, type SeatScript } from "./test-matches";

/*
  The global builds' observations (docs/GLOBAL_BUILDS.md, "What is counted"), from Riot-shaped
  matches and timelines (test-matches.ts): every seat of a counted game with the game's weight; the
  category from the match's own record; Summoner's Rift's role from teamPosition (a seat with none
  is not counted); each kind in its stored format, items classified on the match's own patch and
  map; Arena's augments, finished items, boots and skill order; ARAM's seats (queue 450, map 12) in
  one role by Summoner's Rift's rules with map 12's items, apart from every other category; the
  team's own seats left out; and nothing that names a player or the match in what comes out.
*/

const items = itemClassesByMap(ITEM_JSON);
const ranks = skillRanksFrom(CHAMPION_FULL_JSON);
const ctx = (over: Partial<ObserveContext> = {}): ObserveContext => ({
  itemsFor: (patch: string, category: CollectedCategory) => (patch === "16.23" ? items[category] : null),
  ranksOf: (patch: string, champion: number) => (patch === "16.23" ? (ranks.get(champion) ?? null) : null),
  excluded: () => false,
  ...over,
});
const seatOf = (o: GlobalObservation[], champion: number) => o.find((x) => x.champion === champion);

describe("the static data the collector reads", () => {
  it("classifies each map's items from the patch's item.json", () => {
    // Summoner's Rift: the builds' own rule (components, boots of the first tier, consumables and trinkets are not completed items).
    expect(items.rift.completed).toEqual(["3026", "3031", "3036", "3072", "3094", "6672"]);
    expect(items.rift.boots).toEqual(["3006"]);
    expect(items.rift.known).toContain("1001");
    expect(items.rift.known).not.toContain("223031");
    // Arena: its own copies and four-digit items, the prismatic items it cannot buy among the completed, its boots with no depth.
    expect(items.arena.completed).toEqual(["3430", "223031", "223094", "226672", "228003"]);
    expect(items.arena.boots).toEqual(["223006"]);
    expect(items.arena.known).not.toContain("3031");
    // ARAM: the builds' own rule over map 12's items (Doran's Blade and the ward are the Rift's only).
    expect(items.aram.completed).toEqual(["3026", "3031", "3036", "3072", "3094", "6672"]);
    expect(items.aram.boots).toEqual(["3006"]);
    expect(items.aram.known).toContain("1038");
    expect(items.aram.known).not.toContain("1055");
    expect(items.aram.known).not.toContain("3340");
    expect(items.aram.known).not.toContain("223031");
  });

  it("reads each champion's ability ranks by Riot's key, and a patch's Data Dragon version", () => {
    expect(ranks.get(222)).toEqual({ 1: 5, 2: 5, 3: 5, 4: 3 });
    expect(skillRanksFrom({ data: { X: { key: "7", spells: [{ maxrank: 5 }, { maxrank: 5 }, { maxrank: 5 }] } } }).size).toBe(0);
    expect(ddragonVersionFor("16.23", ["16.24.1", "16.23.1", "16.22.1"])).toBe("16.23.1");
    expect(ddragonVersionFor("16.25", ["16.24.1"])).toBeNull();
    expect(ddragonVersionFor("lolpatch_16.23", ["16.23.1"])).toBeNull();
  });

  // Added 30 Nov 2026 (review ops-3): one failed request for versions.json, item.json or championFull.json was kept for the whole run, so a day's games lost their item kinds and skill orders.
  it("reads a file again after a failure (at most once a minute), and keeps what it read", async () => {
    const clock = { t: 1_000_000 };
    const asked: string[] = [];
    let failVersions = 1;
    let failItems = 1;
    const fetchImpl = (async (url: string) => {
      const file = url.split("/").pop()!;
      asked.push(file);
      if (file === "versions.json" && failVersions-- > 0) throw new TypeError("fetch failed");
      if (file === "item.json" && failItems-- > 0) return new Response("{}", { status: 503 });
      const body = file === "versions.json" ? ["16.23.1"] : file === "item.json" ? ITEM_JSON : CHAMPION_FULL_JSON;
      return new Response(JSON.stringify(body), { status: 200 });
    }) as unknown as typeof fetch;
    const reader = staticReader({ fetchImpl, now: () => clock.t });
    expect(await reader.patch("16.23")).toEqual({ items: null, ranks: null });
    // Within the minute, nothing is asked again.
    clock.t += 30_000;
    expect(await reader.patch("16.23")).toEqual({ items: null, ranks: null });
    expect(asked).toEqual(["versions.json"]);
    // After it, the versions are read again; the item file fails once in turn, the abilities' file is kept.
    clock.t += 31_000;
    const partly = await reader.patch("16.23");
    expect(partly.items).toBeNull();
    expect(partly.ranks!.get(222)).toEqual({ 1: 5, 2: 5, 3: 5, 4: 3 });
    clock.t += 61_000;
    const whole = await reader.patch("16.23");
    expect(whole.items!.rift.boots).toEqual(["3006"]);
    expect(whole.ranks!.get(222)).toEqual({ 1: 5, 2: 5, 3: 5, 4: 3 });
    // Once read whole, a patch is never asked for again in the run.
    const before = asked.length;
    clock.t += 10 * 60_000;
    await reader.patch("16.23");
    expect(asked.length).toBe(before);
    expect(asked.filter((f) => f === "versions.json")).toHaveLength(2);
  });

  it("keeps CommunityDragon's augments as ids, plain names and rarities, and nothing that is not one", () => {
    expect(
      augmentNames([
        { id: 1205, nameTRA: "ADAPt", rarity: "kSilver", augmentSmallIconPath: "/x.png" },
        { id: 2087, nameTRA: "Archmage", rarity: "kPrismatic" },
        { id: 1141, nameTRA: "All For You!", rarity: "kEventChoice" },
        { id: 3, nameTRA: "Someone#EUW", rarity: "kGold" },
        { id: 4, nameTRA: "x".repeat(61), rarity: "kGold" },
        { id: "5", nameTRA: "Five", rarity: "kGold" },
        { id: 0, nameTRA: "Zero", rarity: "kGold" },
        { id: 6, nameTRA: "", rarity: "kGold" },
      ]),
    ).toEqual([
      { id: 1141, name: "All For You!", rarity: null },
      { id: 1205, name: "ADAPt", rarity: "silver" },
      { id: 2087, name: "Archmage", rarity: "prismatic" },
    ]);
    expect(augmentNames({ not: "a list" })).toEqual([]);
  });
});

describe("a match's category, by its own record", () => {
  const seats: SeatScript[] = [{ puuid: "gb-x", championId: 86, teamPosition: "TOP", win: true }];
  const of = (queueId: number, mapId: number, gameMode: string, more: { gameDuration?: number; endOfGameResult?: string; gameVersion?: string } = {}) => countedMatch(riotMatch({ matchId: "TEST_C", queueId, mapId, gameMode, seats, ...more }));

  // Changed 1 Dec 2026: Summoner's Rift is Ranked Solo/Duo (420) only; Draft, Blind, Ranked Flex, Quickplay and Clash were counted until then.
  it("counts Summoner's Rift's Ranked Solo/Duo, Arena's every queue and ARAM's queue 450, on the game's patch", () => {
    expect(of(420, 11, "CLASSIC")).toEqual({ category: "rift", patch: "16.23" });
    for (const q of [400, 430, 440, 490, 700]) expect(of(q, 11, "CLASSIC"), String(q)).toBeNull();
    for (const q of [1700, 1710, 1750, 1790]) expect(of(q, 30, "CHERRY")).toEqual({ category: "arena", patch: "16.23" });
    // Added 1 Dec 2026 (the owner's request: ARAM in the builds and runes, not just Mayhem).
    expect(of(450, 12, "ARAM")).toEqual({ category: "aram", patch: "16.23" });
    expect(of(450, 12, "ARAM", { gameDuration: 240 })).toBeNull();
  });

  it("counts nothing else: Swiftplay, ARAM: Mayhem (on the Howling Abyss too), ARAM Clash, URF, a remake, a game that did not end, an unreadable version", () => {
    expect(of(480, 11, "CLASSIC")).toBeNull();
    expect(of(720, 12, "ARAM")).toBeNull();
    expect(of(2400, 12, "KIWI")).toBeNull();
    expect(of(2400, 12, "ARAM")).toBeNull();
    expect(of(450, 12, "KIWI")).toBeNull();
    expect(of(1900, 11, "URF")).toBeNull();
    expect(of(420, 11, "CLASSIC", { gameDuration: 240 })).toBeNull();
    expect(of(420, 11, "CLASSIC", { endOfGameResult: "Abort_Unexpected" })).toBeNull();
    expect(of(420, 11, "CLASSIC", { gameVersion: "lol" })).toBeNull();
  });
});

describe("a Summoner's Rift game's seats", () => {
  const { match, timeline } = riftGame();
  const seen = observeMatch(match, timeline, 2.5, ctx())!;

  it("counts every seat with a teamPosition, each with the game's weight, win and timeline", () => {
    expect(seen.category).toBe("rift");
    expect(seen.patch).toBe("16.23");
    expect(seen.observations).toHaveLength(9);
    expect(seen.observations.map((o) => o.role)).toEqual(["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY", "TOP", "JUNGLE", "BOTTOM", "UTILITY"]);
    expect(seen.observations.every((o) => o.weight === 2.5 && o.timeline && o.category === "rift")).toBe(true);
    expect(seen.observations.filter((o) => o.win)).toHaveLength(5);
  });

  it("reads a full build in every kind's stored format", () => {
    expect(seatOf(seen.observations, 222)!.values).toEqual({
      page: PTA_VALUE,
      spells: "4,14",
      skills: "WQE|WQE",
      // The trinket bought at the start is a starting item too (the builds' startingSet).
      start: "1055,2003,3340",
      boots: "3006",
      core: "6672>3031>3036",
      build: "6672>3031>3036>3072>3094",
      item4: "3072",
      item5: "3094",
      item6: "3026",
    });
  });

  it("gives boots 'none' after three completed items without, and no build before five", () => {
    expect(seatOf(seen.observations, 86)!.values).toMatchObject({ boots: "none", core: "6672>3031>3072", skills: "QEW|QWE", start: "1055" });
    expect(seatOf(seen.observations, 86)!.values.build).toBeUndefined();
    expect(seatOf(seen.observations, 86)!.values.item4).toBeUndefined();
  });

  // Added 30 Nov 2026 (review statistics-4): boots were recorded for any seat that bought them, "none" only after three items, so games that ended early counted boots and not their absence.
  it("records boots only for a seat that completed three items, so boots and no boots share one count", () => {
    const seats: SeatScript[] = [
      { puuid: "gb-s1", championId: 222, teamPosition: "BOTTOM", win: true, purchases: [[15_000, 1055], [300_000, 3006], [700_000, 6672]], skills: [1, 2, 3] },
      { puuid: "gb-s2", championId: 86, teamPosition: "TOP", win: false, purchases: [[15_000, 1055], [700_000, 6672]], skills: [1, 2, 3] },
    ];
    const m = riotMatch({ matchId: "TEST_S", queueId: 420, mapId: 11, gameMode: "CLASSIC", gameDuration: 900, seats });
    const v = observeMatch(m, riotTimeline("TEST_S", seats), 1, ctx())!;
    expect(seatOf(v.observations, 222)!.values.boots).toBeUndefined();
    expect(seatOf(v.observations, 86)!.values.boots).toBeUndefined();
    expect(seatOf(v.observations, 222)!.values.start).toBe("1055");
    // From three completed items: the first boots, or none.
    expect(seatOf(seen.observations, 222)!.values.boots).toBe("3006");
    expect(seatOf(seen.observations, 86)!.values.boots).toBe("none");
  });

  it("gives no item kinds for a seat whose purchases hold an item the patch does not know, and keeps its other kinds", () => {
    const v = seatOf(seen.observations, 51)!.values;
    expect(v.core).toBeUndefined();
    expect(v.start).toBeUndefined();
    expect(v.boots).toBeUndefined();
    expect(v.spells).toBe("4,14");
    expect(v.skills).toBe("QEW|QWE");
  });

  it("classifies on the match's own patch: another patch's data is never used", () => {
    const other = riftGame("TEST_1002", { gameVersion: "16.22.711.1" });
    const seenOther = observeMatch(other.match, other.timeline, 1, ctx())!;
    expect(seenOther.patch).toBe("16.22");
    const v = seatOf(seenOther.observations, 222)!.values;
    expect(v.page).toBe(PTA_VALUE);
    expect(v.core).toBeUndefined();
    expect(v.skills).toBeUndefined();
  });

  it("without a timeline, keeps the record's kinds only", () => {
    const v = observeMatch(match, null, 1, ctx())!;
    expect(v.observations.every((o) => !o.timeline)).toBe(true);
    expect(seatOf(v.observations, 222)!.values).toEqual({ page: PTA_VALUE, spells: "4,14" });
  });

  // Changed 30 Nov 2026 (review security-2): the whole game is left out, not only the member's seat.
  it("leaves out every game the team's own accounts played in, and counts nothing with no weight", () => {
    const mine = `gb-TEST_1001-p3`;
    expect(observeMatch(match, timeline, 1, ctx({ excluded: (p) => p === mine }))).toBeNull();
    expect(observeMatch(match, null, 1, ctx({ excluded: (p) => p === mine }))).toBeNull();
    expect(observeMatch(match, timeline, 1, ctx({ excluded: (p) => p === "gb-someone-else" }))!.observations).toHaveLength(9);
    expect(observeMatch(match, timeline, 0, ctx())).toBeNull();
    expect(observeMatch(match, timeline, Number.POSITIVE_INFINITY, ctx())).toBeNull();
  });

  it("an undone purchase is not a purchase", () => {
    const seats: SeatScript[] = [{ puuid: "gb-u", championId: 222, teamPosition: "BOTTOM", win: true, purchases: [[15_000, 1055], [600_000, 3031], [605_000, 6672], [900_000, 3072], [1_200_000, 3036]], undo: [[601_000, 3031]], skills: [1, 2, 3] }];
    const m = riotMatch({ matchId: "TEST_U", queueId: 420, mapId: 11, gameMode: "CLASSIC", seats });
    const v = observeMatch(m, riotTimeline("TEST_U", seats), 1, ctx())!;
    expect(v.observations[0]!.values.core).toBe("6672>3072>3036");
  });

  it("makes rows the store accepts once the collector gives the game its rank group, with nothing that names a player or the match", () => {
    // Every seat comes as ALL_RANKS: the collector sets a Summoner's Rift game's group per draw (one game can be reached through two groups), and a Rift row of "all" is never made.
    expect(seen.observations.every((o) => o.group === "all")).toBe(true);
    expect(countObservations(seen.observations, seen.patch)).toEqual([]);
    const rows = countObservations(seen.observations.map((o) => ({ ...o, group: "emerald-diamond" as const })), seen.patch);
    expect(rows).toHaveLength(seen.observations.length);
    expect(rows.every((r) => rowProblem(r) === null && r.group === "emerald-diamond")).toBe(true);
    const text = JSON.stringify([seen, rows]);
    expect(text).not.toMatch(/gb-|TEST_|Name\d|"puuid"/);
  });
});

// Added 1 Dec 2026 (the owner's request: "Be sure to include ARAAM in the builds and runes not just mayhem").
describe("an ARAM game's seats", () => {
  const { match, timeline } = aramGame();
  const seen = observeMatch(match, timeline, 1.5, ctx())!;

  it("counts all ten seats in one role, with no position needed, each with the game's weight and win", () => {
    expect(seen).toMatchObject({ category: "aram", patch: "16.23" });
    expect(seen.observations).toHaveLength(10);
    expect(seen.observations.every((o) => o.category === "aram" && o.role === "all" && o.weight === 1.5 && o.timeline)).toBe(true);
    expect(seen.observations.filter((o) => o.win)).toHaveLength(5);
  });

  it("reads Summoner's Rift's kinds in their stored formats, items classified on map 12", () => {
    expect(seatOf(seen.observations, 222)!.values).toEqual({
      page: PTA_VALUE,
      spells: "4,32",
      skills: "QEW|QWE",
      start: "1038,2003",
      boots: "3006",
      core: "6672>3031>3036",
      build: "6672>3031>3036>3072>3094",
      item4: "3072",
      item5: "3094",
    });
    expect(seatOf(seen.observations, 64)!.values).toMatchObject({ boots: "none", core: "6672>3031>3072", start: "1038" });
    // Doran's Blade is not map 12's: that seat gives no item kinds, and keeps the rest.
    const doran = seatOf(seen.observations, 89)!.values;
    expect(doran.core).toBeUndefined();
    expect(doran.start).toBeUndefined();
    expect(doran).toMatchObject({ spells: "4,32", skills: "WQE|WQE" });
  });

  it("never reads Summoner's Rift's or Arena's item classes for an ARAM game, nor ARAM's for theirs", () => {
    const asked: string[] = [];
    const spy = ctx({ itemsFor: (patch, category) => (asked.push(category), patch === "16.23" ? items[category] : null) });
    observeMatch(match, timeline, 1, spy);
    observeMatch(riftGame().match, riftGame().timeline, 1, spy);
    observeMatch(arenaGame().match, arenaGame().timeline, 1, spy);
    expect(asked).toEqual(["aram", "rift", "arena"]);
  });

  it("makes rows the store accepts, apart from Summoner's Rift's, with nothing that names a player or the match", () => {
    const rift = observeMatch(riftGame().match, riftGame().timeline, 1, ctx())!;
    const rows = countObservations([...seen.observations, ...rift.observations.map((o) => ({ ...o, group: "gold-platinum" as const }))], "16.23");
    expect(rows.every((r) => rowProblem(r) === null)).toBe(true);
    expect(rows.filter((r) => r.category === "aram").map((r) => r.role)).toEqual(Array(10).fill("all"));
    // Jinx: one ARAM row and one Summoner's Rift row, each with its own seat.
    expect(rows.filter((r) => r.champion === 222).map((r) => `${r.category} ${r.role} ${r.n}`).sort()).toEqual(["aram all 1", "rift BOTTOM 1"]);
    expect(JSON.stringify([seen, rows])).not.toMatch(/gb-|TEST_|Name\d|"puuid"/);
  });
});

describe("an Arena game's seats", () => {
  const { match, timeline } = arenaGame();
  const seen = observeMatch(match, timeline, 4, ctx())!;

  it("counts all sixteen seats in one role, with Riot's win flag (placements 1 to 3)", () => {
    expect(seen.category).toBe("arena");
    expect(seen.observations).toHaveLength(16);
    expect(seen.observations.every((o) => o.role === "all" && o.weight === 4)).toBe(true);
    expect(seen.observations.filter((o) => o.win)).toHaveLength(6);
  });

  it("reads each augment once (empty slots left out), the completed items finished with, the first boots and the skill order", () => {
    expect(seatOf(seen.observations, 86)!.values).toEqual({ augment: ["1205", "1141"], aitem: ["223031", "226672", "228003"], boots: "223006", skills: "QEW|QWE" });
    // No Summoner's Rift kind in Arena: no rune page (Arena has none), no spells, no start or core.
    for (const o of seen.observations) for (const k of ["page", "spells", "start", "core", "build", "item4"]) expect(o.values).not.toHaveProperty(k);
  });

  it("gives no finished items when one the seat held is not in the patch's Arena data", () => {
    const g = arenaGame("TEST_2002");
    const m = { ...g.match, info: { ...g.match.info, participants: g.match.info.participants.map((p, i) => (i === 0 ? { ...p, item5: 3031 } : p)) } };
    expect(seatOf(observeMatch(m, g.timeline, 1, ctx())!.observations, 86)!.values.aitem).toBeUndefined();
  });

  it("makes rows the store accepts: augments and finished items each counted once per seat, under the seats' total", () => {
    const rows = countObservations(seen.observations, seen.patch);
    expect(rows.every((r) => rowProblem(r) === null)).toBe(true);
    const garen = rows.find((r) => r.champion === 86)!;
    expect(garen.kinds.augment!.map((e) => e[0])).toEqual(["", "1205", "1141"]);
    expect(garen.kinds.augment![0]![1]).toBe(1);
    expect(JSON.stringify(rows)).not.toMatch(/gb-|TEST_/);
  });
});
