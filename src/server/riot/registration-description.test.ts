import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ARAM_GAME_MODE, ARAM_MAP_ID, ARAM_QUEUE, categoryOf, COLLECTED_CATEGORIES, FRAME_FLOOR, LADDER_STRATA, MASTER_PLUS_BOOST, OPTIONS_PER_PART, RANK_GROUP_TIERS, RANK_GROUPS, RIFT_QUEUES, WINDOW_PATCHES, WIN_RATE_GAMES } from "@/domain/global-builds";
import { LADDER_SHARE, LADDER_SHARE_OC1, REGION_SHARE } from "@/server/global-builds/collector/run";

/*
  The product's description in Riot's Developer Portal must describe every use: "Any new features
  or changes to a product must be audited through the product's page in the Developer Portal"
  (docs/RIOT_COMPLIANCE.md, items 4 and 9). The owner pastes the description from
  RIOT_COMPLIANCE.md. The registered one ("Description for the registration") still names Matchup
  Intel, retired on 23 Nov 2026; the proposed one (the owner's D1 of 26 Nov 2026, rewritten for the
  owner's requests of 30 Nov and 1 Dec 2026) names Champions (Champion Lookup until 24 Nov 2026, then
  Champion Intel until the owner's request of 1 Dec 2026: "Rename "Champion Intel" to "Champions"") in
  its place, with its ranges and its builds and runes from the global builds' collector (switched off
  until it is reviewed, docs/GLOBAL_BUILDS.md); the team's own build totals, the Master+ collection
  and Compare's early-lane band with its lane figures and the administrators' notes (removed from the
  app at the owner's request of 1 Dec 2026, docs/MATCHUP_INTEL.md) are not in it. The proposed text is
  the one of 1 Dec 2026 (the owner's request: "average out across the last 3 patches with all Riot
  players and ranks": players of every rank, the ladders of every tier from Iron IV to Challenger, the
  current and two previous patches counted together) with ARAM added the same day (the owner's
  request: "Be sure to include ARAAM in the builds and runes not just mayhem": games of the standard
  ARAM queue kept apart, with win rates), the page's new name, and the same day's request for
  statistics "as representative and accurate as reasonably possible across all regions and ranks"
  that tell rank-specific from global ones (Summoner's Rift's Ranked Solo/Duo games only, counted per
  rank group, Master and above drawn four times as often and weighted down), quoted word for word:
  docs/GLOBAL_BUILDS.md ("For the owner") repeats its builds sentences and docs/CHAMPION_INTEL.md ("For
  the owner") the whole Champions part, so the copies never drift apart and all keep saying what Riot
  needs to know.
*/

const ROOT = path.resolve(__dirname, "../../..");
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

/** The text of the first quoted line ("> …") after `marker`. */
function quoteAfter(doc: string, marker: string): string {
  const from = doc.indexOf(marker);
  if (from < 0) return "";
  const line = doc
    .slice(from)
    .split("\n")
    .find((l) => l.trimStart().startsWith("> "));
  return line ? line.trimStart().slice(2).trim() : "";
}

const registration = quoteAfter(read("docs/RIOT_COMPLIANCE.md"), "**Description for the registration**");
const proposed = quoteAfter(read("docs/RIOT_COMPLIANCE.md"), "**Proposed description for the registration**");
const championsDoc = quoteAfter(read("docs/CHAMPION_INTEL.md"), "## For the owner");
/** The proposed description's Champions part: from its name to the end of its own sentence about timers. */
const proposedChampions = /Champions \(the champion lookup\), for signed-in accounts[\s\S]*?no timers or tracking\./.exec(proposed)?.[0] ?? "";
/** Its global builds' sentences: from "It also shows the builds and runes" to the sentence about CommunityDragon. */
const globalBuilds = /It also shows the builds and runes[\s\S]*?Arena augment names come from CommunityDragon\./.exec(proposed)?.[0] ?? "";
const globalBuildsDoc = quoteAfter(read("docs/GLOBAL_BUILDS.md"), "## For the owner");
/** The registered description's Matchup Intel part: from its name to the end of its own sentence about timers. */
const matchupIntel = /Matchup Intel, [\s\S]*?no timers or tracking\./.exec(registration)?.[0] ?? "";

describe("the registration's description", () => {
  it("is in RIOT_COMPLIANCE.md, the registered one still naming Matchup Intel", () => {
    expect(registration).toMatch(/^Private team tool/);
    expect(matchupIntel).toMatch(/^Matchup Intel, for signed-in accounts/);
    expect(registration).toContain("No live-game or champion-select features, no client integration");
  });

  it("the proposed one names Champions in Matchup Intel's place, and the rest is the registered one's", () => {
    expect(proposed).toMatch(/^Private team tool/);
    expect(proposedChampions).toMatch(/^Champions \(the champion lookup\), /);
    // The page's name since 1 Dec 2026 (the owner's request: "Rename "Champion Intel" to "Champions"").
    expect(proposed).not.toContain("Champion Intel");
    expect(proposedChampions).toMatch(/The Champions page makes no Riot API request and has no timers or tracking\.$/);
    expect(proposed).not.toContain("Matchup Intel");
    expect(proposed).not.toContain("Champion Lookup");
    // The rest of the product's description is the registered one's.
    expect(proposed.replace(proposedChampions, "")).toBe(registration.replace(matchupIntel, ""));
  });

  it("GLOBAL_BUILDS.md repeats the collector's sentences word for word", () => {
    expect(globalBuilds).toMatch(/^It also shows the builds and runes/);
    expect(globalBuildsDoc).toBe(globalBuilds);
  });

  it("CHAMPION_INTEL.md repeats the Champions part word for word", () => {
    expect(championsDoc).toBe(proposedChampions);
  });

  it("says what Riot needs to know about Champions", () => {
    for (const words of ["static reference", "one or two champions chosen by hand", "base cooldowns per rank from Data Dragon", "description", "cost", "base statistics from Data Dragon", "with Riot's sentence for each", "ability haste", "no Riot API request", "no timers or tracking"]) {
      expect(proposedChampions, words).toContain(words);
    }
    // Its builds and runes (the owner's requests of 30 Nov and 1 Dec 2026; the text of 1 Dec): where
    // they come from, the endpoints, where the job runs, its share of the limits, what is kept and
    // shown; and nothing of the team's own build totals or the Master+ collection they replace.
    for (const words of [
      "anonymous sample of public matches",
      "once a day a scheduled job on GitHub Actions",
      // Every rank (changed 1 Dec 2026; from 30 Nov the high-elo frame, Diamond IV to Challenger), as the code has it: FRAME_FLOOR and LADDER_STRATA below.
      "the builds and runes players commonly choose on each champion",
      "players of every rank",
      "Ranked Solo/Duo ladders of every tier and division, from Iron IV to Challenger, on each server (LEAGUE-EXP-V4)",
      "the match ids of a few randomly chosen players on those pages for one day (MATCH-V5)",
      "some of those matches and timelines",
      "at most 60% of the key's rate limits",
      "on americas and europe, 50% on asia and 25% on sea",
      "at most half of each server's ladder limit (a quarter on oc1)",
      "members' own accounts are left out",
      // ARAM (1 Dec 2026): the standard queue (450), kept apart as the code keeps it (COLLECTED_CATEGORIES, categoryOf below).
      // Ranked Solo/Duo only on Summoner's Rift, per rank group (1 Dec 2026), as the code has it: RIFT_QUEUES, RANK_GROUPS and MASTER_PLUS_BOOST below.
      "Summoner's Rift games of the Ranked Solo/Duo queue, games of the standard ARAM queue and Arena games, each kept apart",
      "counts per patch, game mode, role, champion and, for Summoner's Rift, rank group (Iron–Silver, Gold–Platinum, Emerald–Diamond, Master and above, from the ladder tier of the player through whom the game was found)",
      "weighted by ladder size (players of Master and above are drawn four times as often and weighted down to match)",
      "for all ranks or one rank group",
      "No player identifier, name, Riot ID or match id is stored or sent to the app",
      "nothing is shown about any player",
      // The window of three patches (1 Dec 2026), as the code keeps and shows it: WINDOW_PATCHES below.
      "counts older than the two patches before the current one are deleted",
      "of the current and two previous patches counted together",
      "up to three per part, with pick rates and numbers of games",
      "labelled as a sample and not every game",
      "gives no advice",
      "win rates only on Summoner's Rift and ARAM, from 100 games",
      "none for Arena augments or items",
      "ARAM: Mayhem is not collected",
      "Arena augment names come from CommunityDragon",
    ]) {
      expect(globalBuilds, words).toContain(words);
    }
    for (const gone of [
      "the team's stored completed games, one queue",
      "not a global sample",
      "anonymous high-elo games",
      "Challenger, Grandmaster and Master",
      "only from 30 games",
      // The high-elo frame and one patch (30 Nov 2026), and Compare's early-lane band (removed at the owner's request of 1 Dec 2026).
      "players ranked Diamond and above",
      "from Diamond IV to Challenger",
      "in high-elo play",
      "counts older than the previous patch",
      "In Compare, for a lane chosen by hand",
      "early-lane",
      "reviewed notes",
      // Nor its lane figures or the administrators' notes (removed with the band, 1 Dec 2026).
      "totals of the lane at 10 minutes",
      "notes",
      "administrators",
      // Before ARAM (1 Dec 2026).
      "Quickplay and Clash) and Arena games",
      "win rates only on Summoner's Rift, from",
      // Before Summoner's Rift became Ranked Solo/Duo only (1 Dec 2026).
      "the standard queues (Ranked Solo/Duo, Ranked Flex, Draft, Blind, Quickplay and Clash)",
      "role and champion of the rune pages",
    ])
      expect(proposed, gone).not.toContain(gone);
  });

  // Added 30 Nov 2026: the figures the builds' sentences give are the code's.
  it("gives the collector's shares of the limits, the queues, the frame, the window and the page's thresholds as the code has them", () => {
    // The frame the text names, "from Iron IV to Challenger" (1 Dec 2026; Diamond IV to Challenger from 30 Nov): the code's floor and strata.
    expect(FRAME_FLOOR).toBe("IRON");
    expect(LADDER_STRATA).toHaveLength(31);
    expect([LADDER_STRATA[0], LADDER_STRATA.at(-1)]).toEqual([{ tier: "IRON", division: "IV" }, { tier: "CHALLENGER", division: "I" }]);
    expect(globalBuilds).toContain("from Iron IV to Challenger");
    // "the current and two previous patches": the window the page pools and the retention keeps.
    expect(WINDOW_PATCHES).toBe(3);
    expect(REGION_SHARE).toEqual({ americas: 0.6, europe: 0.6, asia: 0.5, sea: 0.25 });
    expect([LADDER_SHARE, LADDER_SHARE_OC1]).toEqual([0.5, 0.25]);
    // Ranked Solo/Duo 420 alone since 1 Dec 2026 (Draft 400, Blind 430, Ranked Flex 440, Quickplay 490 and Clash 700 until then).
    expect(RIFT_QUEUES).toEqual([420]);
    expect(categoryOf({ queueId: 440, mapId: 11, gameMode: "CLASSIC" })).toBeNull();
    // The four rank groups the text names, and Master and above drawn four times as often.
    expect(RANK_GROUPS.map((g) => RANK_GROUP_TIERS[g].join(","))).toEqual(["IRON,BRONZE,SILVER", "GOLD,PLATINUM", "EMERALD,DIAMOND", "MASTER,GRANDMASTER,CHALLENGER"]);
    expect(MASTER_PLUS_BOOST).toBe(4);
    expect(globalBuilds).toContain("drawn four times as often");
    expect([OPTIONS_PER_PART, WIN_RATE_GAMES]).toEqual([3, 100]);
    expect(globalBuilds).toContain("up to three per part");
    expect(globalBuilds).toContain("from 100 games");
    // "the standard ARAM queue", kept apart, and ARAM: Mayhem not collected: the code's categories.
    expect([ARAM_QUEUE, ARAM_MAP_ID, ARAM_GAME_MODE]).toEqual([450, 12, "ARAM"]);
    expect(COLLECTED_CATEGORIES).toEqual(["rift", "arena", "aram"]);
    expect(categoryOf({ queueId: 450, mapId: 12, gameMode: "ARAM" })).toBe("aram");
    expect(categoryOf({ queueId: 2400, mapId: 12, gameMode: "KIWI" })).toBe("mayhem");
    expect(globalBuilds).toContain("ARAM: Mayhem is not collected, as its matches are private.");
  });

  // Added 1 Dec 2026: the length the docs give for the proposed text, so the owner knows it before the paste.
  it("is as long as RIOT_COMPLIANCE.md says", () => {
    expect(proposed.length).toBe(3_202);
    expect(read("docs/RIOT_COMPLIANCE.md")).toContain("Length: 3,202 characters");
    // Without ARAM (RIOT_COMPLIANCE.md's edit "ARAM's builds not shipped"), the length that edit gives.
    const withoutAram = proposed.replace(", games of the standard ARAM queue and Arena games", " and Arena games").replace("win rates only on Summoner's Rift and ARAM,", "win rates only on Summoner's Rift,");
    expect(withoutAram.length).toBe(3_159);
    expect(read("docs/RIOT_COMPLIANCE.md")).toContain("`win rates only on Summoner's Rift,` (3,159 characters)");
  });
});
