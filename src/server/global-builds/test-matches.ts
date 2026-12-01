import { matchSchema, matchTimelineSchema, type RiotMatch, type RiotMatchTimeline } from "@/server/riot/api/schemas";

/*
  TEST DATA ONLY (the global builds' unit tests: observe.test.ts, collector/run.test.ts). Matches and
  timelines in the shapes Riot's MATCH-V5 documents (MatchDto, ParticipantDto with Arena's
  playerAugment1..6, playerSubteamId, subteamPlacement and placement; TimelineDto with
  ITEM_PURCHASED, ITEM_SOLD, ITEM_UNDO and SKILL_LEVEL_UP events), each parsed with the app's own
  schemas so a shape the client would refuse cannot pass here. Every PUUID and match id is made up
  ("gb-…", "TEST_…"), and a Data Dragon item.json and championFull.json in miniature, with the
  fields the rules read, stand for the patch's static data.
*/

/** Skill slots: 1 Q, 2 W, 3 E, 4 R. Q max, then E, then W, the ultimate at 6, 11 and 16. */
export const SKILLS_QEW = [1, 2, 3, 1, 1, 4, 1, 3, 1, 3, 4, 3, 3, 2, 2, 4, 2, 2];
/** W max, then Q. */
export const SKILLS_WQE = [2, 1, 3, 2, 2, 4, 2, 1, 2, 1, 4, 1, 1, 3, 3, 4, 3, 3];

const shards = { offense: 5005, flex: 5008, defense: 5001 };
const page = (primary: number, perks: number[], secondary: number, sec: number[]) => ({
  statPerks: shards,
  styles: [
    { description: "primaryStyle", style: primary, selections: perks.map((perk) => ({ perk, var1: 0, var2: 0, var3: 0 })) },
    { description: "subStyle", style: secondary, selections: sec.map((perk) => ({ perk, var1: 0, var2: 0, var3: 0 })) },
  ],
});
/** Press the Attack page: Precision with Inspiration secondary. */
export const PTA_PAGE = page(8000, [8005, 9111, 9104, 8299], 8300, [8304, 8345]);
export const PTA_VALUE = "8000:8005,9111,9104,8299|8300:8304,8345#5005,5008,5001";
const AFTERSHOCK_PAGE = page(8400, [8439, 8463, 8473, 8242], 8300, [8304, 8347]);

export interface SeatScript {
  puuid: string;
  championId: number;
  teamPosition?: string;
  win: boolean;
  spells?: [number, number];
  perks?: unknown;
  items?: number[];
  augments?: number[];
  subteam?: number;
  placement?: number;
  /** [ms, item] purchases, in order. */
  purchases?: Array<[number, number]>;
  sold?: Array<[number, number]>;
  /** Undo the purchase of this item at this time (Riot's ITEM_UNDO: beforeId the item, afterId 0). */
  undo?: Array<[number, number]>;
  skills?: number[];
}

function participant(s: SeatScript, i: number, arena: boolean): Record<string, unknown> {
  const items = s.items ?? [];
  const aug = s.augments ?? [];
  return {
    puuid: s.puuid,
    participantId: i + 1,
    teamId: arena ? 0 : i < 5 ? 100 : 200,
    championId: s.championId,
    championName: `Champion${s.championId}`,
    teamPosition: s.teamPosition ?? "",
    individualPosition: arena ? "Invalid" : (s.teamPosition ?? "Invalid"),
    win: s.win,
    kills: 3,
    deaths: 2,
    assists: 5,
    totalMinionsKilled: arena ? 0 : 150,
    neutralMinionsKilled: 0,
    // Riot also sends the player's Riot ID: the observer never reads it.
    riotIdGameName: `Name${i}`,
    riotIdTagline: "TEST",
    summoner1Id: s.spells?.[0] ?? 4,
    summoner2Id: s.spells?.[1] ?? 14,
    ...Object.fromEntries(Array.from({ length: 7 }, (_, k) => [`item${k}`, items[k] ?? 0])),
    perks: s.perks ?? (arena ? { statPerks: { offense: 0, flex: 0, defense: 0 }, styles: [] } : AFTERSHOCK_PAGE),
    ...(arena ? Object.fromEntries(Array.from({ length: 6 }, (_, k) => [`playerAugment${k + 1}`, aug[k] ?? 0])) : {}),
    ...(arena ? { playerSubteamId: s.subteam ?? 1, subteamPlacement: s.placement ?? 8, placement: s.placement ?? 8 } : { playerSubteamId: 0, placement: 0 }),
  };
}

/** A match record as MATCH-V5 sends it. */
export function riotMatch(input: { matchId: string; queueId: number; mapId: number; gameMode: string; gameVersion?: string; gameDuration?: number; endOfGameResult?: string; seats: SeatScript[] }): RiotMatch {
  const arena = input.gameMode === "CHERRY";
  return matchSchema.parse({
    metadata: { dataVersion: "2", matchId: input.matchId, participants: input.seats.map((s) => s.puuid) },
    info: {
      gameCreation: Date.UTC(2026, 10, 29, 12),
      gameStartTimestamp: Date.UTC(2026, 10, 29, 12),
      gameDuration: input.gameDuration ?? 1_850,
      gameVersion: input.gameVersion ?? "16.23.729.4512",
      gameMode: input.gameMode,
      gameType: "MATCHED_GAME",
      mapId: input.mapId,
      queueId: input.queueId,
      platformId: "EUW1",
      endOfGameResult: input.endOfGameResult ?? "GameComplete",
      teams: arena ? [] : [{ teamId: 100, win: input.seats[0]?.win ?? true, bans: [] }, { teamId: 200, win: input.seats[5]?.win ?? false, bans: [] }],
      participants: input.seats.map((s, i) => participant(s, i, arena)),
    },
  });
}

/** The match's timeline as MATCH-V5 sends it: its events in minute frames. */
export function riotTimeline(matchId: string, seats: SeatScript[]): RiotMatchTimeline {
  const events: Array<Record<string, unknown>> = [];
  seats.forEach((s, i) => {
    const participantId = i + 1;
    for (const [timestamp, itemId] of s.purchases ?? []) events.push({ type: "ITEM_PURCHASED", timestamp, participantId, itemId });
    for (const [timestamp, itemId] of s.sold ?? []) events.push({ type: "ITEM_SOLD", timestamp, participantId, itemId });
    for (const [timestamp, beforeId] of s.undo ?? []) events.push({ type: "ITEM_UNDO", timestamp, participantId, beforeId, afterId: 0, goldGain: 300 });
    (s.skills ?? []).forEach((skillSlot, k) => events.push({ type: "SKILL_LEVEL_UP", timestamp: 60_000 * (k + 1) + participantId, participantId, skillSlot, levelUpType: "NORMAL" }));
  });
  events.sort((a, b) => (a.timestamp as number) - (b.timestamp as number));
  const frames = Array.from({ length: 40 }, (_, m) => ({ timestamp: m * 60_000, participantFrames: {}, events: events.filter((e) => (e.timestamp as number) >= m * 60_000 && (e.timestamp as number) < (m + 1) * 60_000) }));
  return matchTimelineSchema.parse({ metadata: { dataVersion: "2", matchId, participants: seats.map((s) => s.puuid) }, info: { frameInterval: 60_000, participants: seats.map((s, i) => ({ participantId: i + 1, puuid: s.puuid })), frames } });
}

const RIFT_POSITIONS = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"];

/** A full build of a bottom-lane marksman (Jinx, 222): Doran's Blade and a potion, Berserker's Greaves, then six completed items. */
export const MARKSMAN_PURCHASES: Array<[number, number]> = [
  [15_000, 1055],
  [15_500, 2003],
  [16_000, 3340],
  [400_000, 1001],
  [610_000, 1042],
  [612_000, 3006],
  [800_000, 1038],
  [905_000, 6672],
  [1_100_000, 3031],
  [1_400_000, 3036],
  [1_600_000, 3072],
  [1_800_000, 3094],
  [2_000_000, 3026],
];

/** A Ranked Solo/Duo game: ten seats, one of them with no teamPosition, every timeline read. */
export function riftGame(matchId = "TEST_1001", overrides: Partial<Parameters<typeof riotMatch>[0]> = {}): { match: RiotMatch; timeline: RiotMatchTimeline; seats: SeatScript[] } {
  const seats: SeatScript[] = Array.from({ length: 10 }, (_, i) => ({
    puuid: `gb-${matchId}-p${i}`,
    championId: [86, 64, 103, 222, 412, 122, 254, 69, 51, 89][i]!,
    teamPosition: RIFT_POSITIONS[i % 5],
    win: i < 5,
    spells: [4, i % 5 === 1 ? 11 : 14],
    perks: i === 3 ? PTA_PAGE : AFTERSHOCK_PAGE,
    purchases: i === 3 ? MARKSMAN_PURCHASES : [[15_000, 1055], [700_000, 6672], [1_300_000, 3031], [1_700_000, 3072]],
    skills: i % 2 ? SKILLS_WQE : SKILLS_QEW,
  }));
  // A seat Riot gave no position (an AFK's, say): not counted.
  seats[7] = { ...seats[7]!, teamPosition: "" };
  // A seat whose purchases hold an item the patch's data does not know: no item kinds, the rest kept.
  seats[8] = { ...seats[8]!, purchases: [[15_000, 1055], [700_000, 9999], [1_300_000, 3031]] };
  const match = riotMatch({ matchId, queueId: 420, mapId: 11, gameMode: "CLASSIC", seats, ...overrides });
  return { match, timeline: riotTimeline(matchId, seats), seats };
}

/** An ARAM build on the Howling Abyss (Jinx, 222): a B. F. Sword and a potion from the fountain, Berserker's Greaves, then five completed items (map 12's own). */
export const ARAM_PURCHASES: Array<[number, number]> = [
  [10_000, 1038],
  [10_500, 2003],
  [300_000, 1001],
  [320_000, 1042],
  [330_000, 3006],
  [600_000, 6672],
  [800_000, 3031],
  [1_000_000, 3036],
  [1_200_000, 3072],
  [1_400_000, 3094],
];

/** An ARAM game (queue 450, map 12, mode ARAM): ten seats with no position (Riot gives none on the Howling Abyss), Flash and Mark, every timeline read. */
export function aramGame(matchId = "TEST_3001", overrides: Partial<Parameters<typeof riotMatch>[0]> = {}): { match: RiotMatch; timeline: RiotMatchTimeline; seats: SeatScript[] } {
  const seats: SeatScript[] = Array.from({ length: 10 }, (_, i) => ({
    puuid: `gb-${matchId}-m${i}`,
    championId: [222, 64, 103, 86, 412, 122, 254, 69, 51, 89][i]!,
    win: i >= 5,
    spells: [32, 4],
    perks: i === 0 ? PTA_PAGE : AFTERSHOCK_PAGE,
    purchases: i === 0 ? ARAM_PURCHASES : [[10_000, 1038], [600_000, 6672], [900_000, 3031], [1_200_000, 3072]],
    skills: i % 2 ? SKILLS_WQE : SKILLS_QEW,
  }));
  // A seat that bought Doran's Blade (Summoner's Rift's, not map 12's): no item kinds, the rest kept.
  seats[9] = { ...seats[9]!, purchases: [[10_000, 1055], [600_000, 6672], [900_000, 3031], [1_200_000, 3072]] };
  const match = riotMatch({ matchId, queueId: 450, mapId: 12, gameMode: "ARAM", gameDuration: 1_150, seats, ...overrides });
  return { match, timeline: riotTimeline(matchId, seats), seats };
}

/** An Arena game (queue 1700): sixteen seats in eight duos, augments, the items each finished with, a timeline. */
export function arenaGame(matchId = "TEST_2001", overrides: Partial<Parameters<typeof riotMatch>[0]> = {}): { match: RiotMatch; timeline: RiotMatchTimeline; seats: SeatScript[] } {
  const seats: SeatScript[] = Array.from({ length: 16 }, (_, i) => {
    const subteam = Math.floor(i / 2) + 1;
    const placement = subteam;
    return {
      puuid: `gb-${matchId}-a${i}`,
      championId: [86, 222, 103, 412, 122, 254, 69, 51, 89, 64, 157, 236, 498, 497, 81, 432][i]!,
      win: placement <= 3,
      spells: [2202, 2201],
      augments: i === 0 ? [1205, 0, 1141, 1141, 0, 0] : [1002, 2087, 0, 0, 0, 0],
      items: i === 0 ? [223031, 226672, 228003, 223006, 220000, 0, 0] : [223094, 0, 0, 0, 0, 0, 0],
      subteam,
      placement,
      purchases: i === 0 ? [[20_000, 223006], [120_000, 223031], [300_000, 226672], [400_000, 220000], [500_000, 228003]] : [[20_000, 223094]],
      skills: SKILLS_QEW.slice(0, 16),
    };
  });
  const match = riotMatch({ matchId, queueId: 1700, mapId: 30, gameMode: "CHERRY", gameDuration: 1_200, seats, ...overrides });
  return { match, timeline: riotTimeline(matchId, seats), seats };
}

const item = (name: string, total: number, tags: string[], maps: number[], more: { from?: string[]; into?: string[]; depth?: number; purchasable?: boolean } = {}) => ({
  name,
  gold: { base: total, total, sell: Math.round(total * 0.7), purchasable: more.purchasable ?? true },
  tags,
  ...(more.from ? { from: more.from } : {}),
  ...(more.into ? { into: more.into } : {}),
  ...(more.depth ? { depth: more.depth } : {}),
  maps: Object.fromEntries([11, 12, 30].map((m) => [String(m), maps.includes(m)])),
});

/** Data Dragon's item.json in miniature (the fields the rules read): Summoner's Rift's items (most of them ARAM's too, map 12; Doran's Blade and the ward not) and Arena's copies. */
export const ITEM_JSON = {
  type: "item",
  version: "16.23.1",
  data: {
    "1001": item("Boots", 300, ["Boots"], [11, 12], { into: ["3006"] }),
    "1042": item("Dagger", 250, ["AttackSpeed"], [11, 12], { into: ["3006", "3094"] }),
    "1036": item("Long Sword", 350, ["Damage"], [11, 12], { into: ["1038", "3072"] }),
    "1038": item("B. F. Sword", 1300, ["Damage"], [11, 12], { into: ["3031", "3072"], depth: 2 }),
    "1055": item("Doran's Blade", 450, ["Damage", "Health", "LifeSteal", "Lane"], [11]),
    "2003": item("Health Potion", 50, ["Consumable", "Lane", "Jungle"], [11, 12]),
    "3340": item("Stealth Ward", 0, ["Trinket", "Vision"], [11]),
    "3006": item("Berserker's Greaves", 1100, ["AttackSpeed", "Boots"], [11, 12], { from: ["1001", "1042"], depth: 2 }),
    "6672": item("Kraken Slayer", 3100, ["Damage", "AttackSpeed", "OnHit"], [11, 12], { depth: 3 }),
    "3031": item("Infinity Edge", 3450, ["Damage", "CriticalStrike"], [11, 12], { from: ["1038"], depth: 3 }),
    "3036": item("Lord Dominik's Regards", 3000, ["Damage", "ArmorPenetration"], [11, 12], { depth: 3 }),
    "3072": item("Bloodthirster", 3400, ["Damage", "LifeSteal"], [11, 12], { from: ["1038", "1036"], depth: 3 }),
    "3094": item("Rapid Firecannon", 2650, ["AttackSpeed", "CriticalStrike"], [11, 12], { from: ["1042"], depth: 3 }),
    "3026": item("Guardian Angel", 3200, ["Damage", "Armor"], [11, 12], { depth: 3 }),
    "3430": item("Rite Of Ruin", 2500, ["CriticalStrike", "SpellDamage"], [30]),
    "223006": item("Berserker's Greaves", 500, ["AttackSpeed", "Boots"], [30]),
    "223031": item("Infinity Edge", 3450, ["Damage", "CriticalStrike"], [30]),
    "226672": item("Kraken Slayer", 3100, ["Damage", "AttackSpeed"], [30]),
    "223094": item("Rapid Firecannon", 2650, ["AttackSpeed"], [30]),
    "228003": item("Deathblade", 9000, ["Damage", "CriticalStrike"], [30], { purchasable: false }),
    "220000": item("Stat Bonus", 750, ["Health", "Consumable"], [30]),
    "222141": item("Cappa Juice", 500, ["Consumable"], [30]),
  },
};

const spells = (ranks: number[]) => ranks.map((maxrank, i) => ({ id: `S${i}`, name: `Spell ${i}`, maxrank }));
/** Data Dragon's championFull.json in miniature: each champion's key and its abilities' ranks. */
export const CHAMPION_FULL_JSON = {
  type: "champion",
  version: "16.23.1",
  data: Object.fromEntries(
    [86, 64, 103, 222, 412, 122, 254, 69, 51, 89, 157, 236, 498, 497, 81, 432].map((key) => [`C${key}`, { id: `C${key}`, key: String(key), name: `Champion ${key}`, spells: spells(key === 412 ? [5, 5, 5, 3] : [5, 5, 5, 3]) }]),
  ),
};
