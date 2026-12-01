import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ARAM_GAME_MODE, ARAM_MAP_ID, ARAM_QUEUE, categoryOf, COLLECTED_CATEGORIES, FRAME_FLOOR, LADDER_STRATA, OPTIONS_PER_PART, RIFT_QUEUES, WINDOW_PATCHES, WIN_RATE_GAMES } from "@/domain/global-builds";
import { LADDER_SHARE, LADDER_SHARE_OC1, REGION_SHARE } from "@/server/global-builds/collector/run";
import { FRESH_PATCHES, SHOWN_PATCHES } from "@/domain/matchup/notes";

/*
  The product's description in Riot's Developer Portal must describe every use: "Any new features
  or changes to a product must be audited through the product's page in the Developer Portal"
  (docs/RIOT_COMPLIANCE.md, items 4 and 9). The owner pastes the description from
  RIOT_COMPLIANCE.md. The registered one ("Description for the registration") still names Matchup
  Intel, retired on 23 Nov 2026; the proposed one (the owner's D1 of 26 Nov 2026, rewritten for the
  owner's requests of 30 Nov and 1 Dec 2026) names Champion Intel (Champion Lookup until 24 Nov 2026)
  in its place, with its ranges and its builds and runes from the global builds' collector (switched
  off until it is reviewed, docs/GLOBAL_BUILDS.md); the team's own build totals, the Master+
  collection and Compare's early-lane band (which the owner does not want, 1 Dec 2026) are no longer
  in it. The proposed text is the one of 1 Dec 2026 (the owner's request: "average out across the
  last 3 patches with all Riot players and ranks": players of every rank, the ladders of every tier
  from Iron IV to Challenger, the current and two previous patches counted together) with ARAM added
  the same day (the owner's request: "Be sure to include ARAAM in the builds and runes not just
  mayhem": games of the standard ARAM queue kept apart, with win rates), quoted word for word: docs/GLOBAL_BUILDS.md ("For the owner") repeats its builds sentences and docs/CHAMPION_INTEL.md
  ("For the owner") the whole Champion Intel part, so the copies never drift apart and all keep saying
  what Riot needs to know.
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
const championIntel = quoteAfter(read("docs/CHAMPION_INTEL.md"), "## For the owner");
/** The proposed description's Champion Intel part: from its name to the end of its own sentence about timers. */
const proposedChampionIntel = /Champion Intel, for signed-in accounts[\s\S]*?no timers or tracking\./.exec(proposed)?.[0] ?? "";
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

  it("the proposed one names Champion Intel in Matchup Intel's place, and the rest is the registered one's", () => {
    expect(proposed).toMatch(/^Private team tool/);
    expect(proposedChampionIntel).toMatch(/^Champion Intel, /);
    expect(proposed).not.toContain("Matchup Intel");
    expect(proposed).not.toContain("Champion Lookup");
    // The rest of the product's description is the registered one's.
    expect(proposed.replace(proposedChampionIntel, "")).toBe(registration.replace(matchupIntel, ""));
  });

  it("GLOBAL_BUILDS.md repeats the collector's sentences word for word", () => {
    expect(globalBuilds).toMatch(/^It also shows the builds and runes/);
    expect(globalBuildsDoc).toBe(globalBuilds);
  });

  it("CHAMPION_INTEL.md repeats the Champion Intel part word for word", () => {
    expect(championIntel).toBe(proposedChampionIntel);
  });

  it("says what Riot needs to know about Champion Intel", () => {
    for (const words of ["static reference", "one or two champions chosen by hand", "base cooldowns per rank from Data Dragon", "description", "cost", "base statistics from Data Dragon", "with Riot's sentence for each", "ability haste", "no Riot API request", "no timers or tracking"]) {
      expect(proposedChampionIntel, words).toContain(words);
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
      "Summoner's Rift games of the standard queues (Ranked Solo/Duo, Ranked Flex, Draft, Blind, Quickplay and Clash), games of the standard ARAM queue and Arena games, each kept apart",
      "weighted by ladder size",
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
      // Before ARAM (1 Dec 2026).
      "Quickplay and Clash) and Arena games",
      "win rates only on Summoner's Rift, from",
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
    // Draft 400, Ranked Solo/Duo 420, Blind 430, Ranked Flex 440, Quickplay 490, Clash 700.
    expect(RIFT_QUEUES).toEqual([400, 420, 430, 440, 490, 700]);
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
    expect(proposed.length).toBe(2_963);
    expect(read("docs/RIOT_COMPLIANCE.md")).toContain("Length: 2,963 characters");
  });

  /*
    Added 1 Dec 2026 (review): the proposed text leaves Compare's early-lane band out, but the band is
    still live until its removal merges. If the owner pastes while it is shown, the conditional edit puts
    its sentences back. They must be the band's sentences of 30 Nov 2026 as docs/MATCHUP_INTEL.md quotes
    them, say how long a reviewed note shows as the code decides it (domain/matchup/notes
    noteFreshness), and give the length the edit states.
  */
  it("keeps the band's sentences for the paste while the band is shown, the same in every copy", () => {
    const compliance = read("docs/RIOT_COMPLIANCE.md");
    const entry = compliance.split("\n").find((l) => l.startsWith("- Compare's early-lane band still shown")) ?? "";
    const sentences = /`(In Compare, for a lane chosen by hand[^`]*)`/.exec(entry)?.[1] ?? "";
    expect(sentences).toMatch(/pick suggestion or advice\.$/);
    expect(entry).toContain("insert, after `Arena augment names come from CommunityDragon.`, a space");
    // How long a reviewed note shows, as the code decides it.
    expect([FRESH_PATCHES, SHOWN_PATCHES]).toEqual([1, 3]);
    expect(sentences).toContain(
      "short notes the team's administrators write and review, labelled as reviewed notes with the patch each was reviewed on, marked as not re-checked from the second patch after that review and hidden from the fourth, or at once when Riot's data for either champion changes.",
    );
    // docs/MATCHUP_INTEL.md quotes the same sentences, wrapped.
    const matchupDoc = read("docs/MATCHUP_INTEL.md");
    const quoted = matchupDoc
      .slice(matchupDoc.indexOf("> In Compare, for a lane chosen by hand"))
      .split("\n")
      .filter((l, i, all) => all.slice(0, i + 1).every((x) => x.startsWith(">")))
      .map((l) => l.slice(2))
      .join(" ");
    expect(quoted).toBe(sentences);
    // The edit applies where it says, and the lengths it gives are right (with and without ARAM).
    const anchor = "Arena augment names come from CommunityDragon.";
    expect(proposed.split(anchor)).toHaveLength(2);
    const withBand = proposed.replace(anchor, `${anchor} ${sentences}`);
    expect(withBand.length - proposed.length).toBe(741);
    expect(entry).toContain("That adds 741 characters (3,704 in all; 3,661 without ARAM)");
    expect(withBand.length).toBe(3_704);
    // The Champion Intel part still ends with its own sentence about timers, so CHAMPION_INTEL.md's copy takes the same edit.
    expect(/Champion Intel, for signed-in accounts[\s\S]*?no timers or tracking\./.exec(withBand)?.[0]).toContain(sentences);
  });
});
