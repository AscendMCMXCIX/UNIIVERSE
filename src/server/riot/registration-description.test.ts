import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { ARAM_GAME_MODE, ARAM_MAP_ID, ARAM_QUEUE, categoryOf, COLLECTED_CATEGORIES, FRAME_FLOOR, LADDER_STRATA, MASTER_PLUS_BOOST, OPTIONS_PER_PART, RANK_GROUP_TIERS, RANK_GROUPS, RIFT_QUEUES, WINDOW_PATCHES, WIN_RATE_GAMES } from "@/domain/global-builds";
import { RESOURCE_ICON_ASSETS } from "@/domain/resource-entry";
import { LADDER_SHARE, LADDER_SHARE_OC1, PLAYERS_PER_DRAW, REGION_SHARE } from "@/server/global-builds/collector/run";

/*
  The product's description in Riot's Developer Portal must describe every use: "Any new features
  or changes to a product must be audited through the product's page in the Developer Portal", and
  Riot's terms forbid hiding any ("You shall not hide, misrepresent or obscure any features";
  docs/RIOT_COMPLIANCE.md, items 4 and 9). The owner pastes the description from RIOT_COMPLIANCE.md.
  The registered one ("Description for the registration") still names Matchup Intel, retired on 23
  Nov 2026. The proposed one is the text of 10 Dec 2026: two paragraphs, pasted as one text with a
  blank line between them.

  The first is the website. It names Champions (Champion Lookup until 24 Nov 2026, then Champion
  Intel until the owner's request of 1 Dec 2026: "Rename "Champion Intel" to "Champions"") in Matchup
  Intel's place, the same before or during a game, with its ranges where an automated review is
  current and its builds and runes from the global builds' collector. It also names what neither
  earlier text did: the post-game score (Release 16, 23 Nov 2026, docs/PERFORMANCE_SCORE.md), the
  team leaderboards and the lineup suggestions; the players met, possible groups and OP.GG links;
  CommunityDragon's rank crests, role icons (the public page's too) and stat shards' names; the site
  icons of Riot's two sites on the members' Resources page; and the five Riot APIs the website's
  server calls. Every other sentence of the registered text is kept word for word, or corrected where
  it said too little (rank history, the public page's role icons, Riot API data and the game client).
  The second paragraph is the desktop app UNIIVERSE 2.0 adds for the same members (its ADR 0007 and
  decision A6): it holds no key, makes no Riot API calls, is installed privately and deletes its copy
  at sign-out.

  Its builds sentences are the text of 1 Dec 2026 (the owner's request: "average out across the last
  3 patches with all Riot players and ranks": players of every rank, the ladders of every tier from
  Iron IV to Challenger, the current and two previous patches counted together) with ARAM added the
  same day (the owner's request: "Be sure to include ARAAM in the builds and runes not just mayhem":
  games of the standard ARAM queue kept apart, with win rates), and the same day's request for
  statistics "as representative and accurate as reasonably possible across all regions and ranks"
  that tell rank-specific from global ones (Summoner's Rift's Ranked Solo/Duo games only, counted per
  rank group, Master and above drawn four times as often and weighted down), without "a few" before
  "randomly chosen players" since 10 Dec 2026 (a run draws one player a page as many times as its time
  allows: PLAYERS_PER_DRAW below). They stay while the collector is switched off, because pasting
  them comes before its switch-on (docs/GLOBAL_BUILDS.md, "For the owner", step 2), and cutting them,
  the last resort if the portal's field refuses the length, must leave every other sentence intact.
  The team's own build totals, the Master+ collection and Compare's early-lane band with its lane
  figures and the administrators' notes (removed from the app at the owner's request of 1 Dec 2026,
  docs/MATCHUP_INTEL.md) are not in it. docs/GLOBAL_BUILDS.md ("For the owner") repeats its builds
  sentences and docs/CHAMPION_INTEL.md ("For the owner") the whole Champions part, word for word, so
  the copies never drift apart and all keep saying what Riot needs to know.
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

/** The paragraphs of the first quoted block after `marker`: each "> …" line, a ">" line between them. */
function quotedParagraphsAfter(doc: string, marker: string): string[] {
  const from = doc.indexOf(marker);
  if (from < 0) return [];
  const lines = doc.slice(from).split("\n").map((l) => l.trimStart());
  const start = lines.findIndex((l) => l.startsWith("> "));
  if (start < 0) return [];
  const end = lines.findIndex((l, i) => i > start && !l.startsWith(">"));
  return lines
    .slice(start, end < 0 ? lines.length : end)
    .filter((l) => l.startsWith("> "))
    .map((l) => l.slice(2).trim());
}

const compliance = read("docs/RIOT_COMPLIANCE.md");
const registration = quoteAfter(compliance, "**Description for the registration**");
const proposedParagraphs = quotedParagraphsAfter(compliance, "**Proposed description for the registration**");
/** The proposed description as the owner pastes it: the website's paragraph, a blank line, the desktop app's. */
const proposed = proposedParagraphs.join("\n\n");
const [website = "", desktop = ""] = proposedParagraphs;
const championsDoc = quoteAfter(read("docs/CHAMPION_INTEL.md"), "## For the owner");
/** The proposed description's Champions part: from its name to the end of its own sentence about timers. */
const proposedChampions = /Champions \(the champion lookup\), for signed-in accounts[\s\S]*?no timers or tracking\./.exec(proposed)?.[0] ?? "";
/** Its global builds' sentences: from "It also shows the builds and runes" to the sentence about CommunityDragon. */
const globalBuilds = /It also shows the builds and runes[\s\S]*?Arena augment names come from CommunityDragon\./.exec(proposed)?.[0] ?? "";
const globalBuildsDoc = quoteAfter(read("docs/GLOBAL_BUILDS.md"), "## For the owner");
/** The registered description's Matchup Intel part: from its name to the end of its own sentence about timers. */
const matchupIntel = /Matchup Intel, [\s\S]*?no timers or tracking\./.exec(registration)?.[0] ?? "";

/**
 * The Riot APIs the website's server calls, as RIOT_COMPLIANCE.md's "Endpoints used" line names
 * them (`src/server/riot/api/endpoints.test.ts` holds that line to the client's requests).
 */
const serverApis = [...new Set([...(compliance.split("\n").find((l) => l.startsWith("Endpoints used:")) ?? "").matchAll(/`([a-z-]+-v\d+)`/g)].flatMap((m) => (m[1] ? [m[1].toUpperCase()] : [])))].sort();
/** The APIs a description says the website's server calls. */
const apisNamedIn = (text: string) => [...(/All the website's Riot API calls are made by its server: ([^.]*)\./.exec(text)?.[1] ?? "").matchAll(/[A-Z][A-Z-]*-V\d+/g)].map((m) => m[0]).sort();

/** What members see from stored data and where the art comes from, as the website's paragraph says it (10 Dec 2026). */
const WEBSITE_USES = [
  // The post-game score (Release 16, 23 Nov 2026; docs/PERFORMANCE_SCORE.md): every player of a stored game, other players included.
  "each game's ten players scored 0 to 10 and ranked (MVP and ACE)",
  // The team leaderboards (docs/TEAM_LEADERBOARDS.md) and the lineup suggestions (src/domain/team-advice.ts).
  "team leaderboards and lineup suggestions from members' own games and mastery",
  // Encounters, possible groups and OP.GG links (RIOT_COMPLIANCE.md's sections on each).
  "the players they met, possible groups of other players who often shared a team, and links to players' public OP.GG profiles",
  // CommunityDragon: the rank crests and role icons browsers load, the public page's role icons, and the stat shards' names.
  "except rank crests and role icons, which browsers load from CommunityDragon (raw.communitydragon.org, a community copy of the game client's art)",
  "once a patch, the server also reads the stat shards' names for rune pages from CommunityDragon",
  "with Data Dragon art and CommunityDragon role icons, and no Riot API data",
  // The site icons of Riot's two sites, copies shipped with the app (public/resource-icons).
  "The members' Resources page shows copies of the site icons of leagueoflegends.com and lolesports.com beside links to those sites.",
];

describe("the registration's description", () => {
  it("is in RIOT_COMPLIANCE.md, the registered one still naming Matchup Intel", () => {
    expect(registration).toMatch(/^Private team tool/);
    expect(matchupIntel).toMatch(/^Matchup Intel, for signed-in accounts/);
    expect(registration).toContain("No live-game or champion-select features, no client integration");
  });

  it("the proposed one has two paragraphs: the website's, then the desktop app's", () => {
    expect(proposedParagraphs).toHaveLength(2);
    expect(website).toMatch(/^Private team tool for one amateur League of Legends team/);
    expect(desktop).toMatch(/^Desktop app \(being added\): a Windows app for the same members/);
  });

  it("the proposed one names Champions in Matchup Intel's place, and keeps or corrects every other sentence of the registered one", () => {
    expect(proposedChampions).toMatch(/^Champions \(the champion lookup\), /);
    // The page's name since 1 Dec 2026 (the owner's request: "Rename "Champion Intel" to "Champions"").
    expect(proposed).not.toContain("Champion Intel");
    expect(proposedChampions).toMatch(/The Champions page makes no Riot API request and has no timers or tracking\.$/);
    expect(proposed).not.toContain("Matchup Intel");
    expect(proposed).not.toContain("Champion Lookup");
    // The registered text's other sentences, each in the website's paragraph word for word once these
    // corrections of 10 Dec 2026 are made, and only these.
    const corrections: Array<[string, string]> = [
      // The members' rank history, which their own syncs store (docs/RANKED_PROGRESS.md).
      ["stores their games and per-champion statistics", "stores their games, rank history and per-champion statistics"],
      // The public page's role icons come from CommunityDragon.
      ["with Data Dragon art, and no Riot API data", "with Data Dragon art and CommunityDragon role icons, and no Riot API data"],
      // The public page shows what the team enters; what never leaves the team is Riot API data. The client meant is the game's.
      ["no client integration, no data shared outside the team", "no game-client integration, no Riot API data shared outside the team"],
    ];
    let kept = registration.replace(matchupIntel, "");
    for (const [was, now] of corrections) {
      expect(kept, was).toContain(was);
      kept = kept.replace(was, now);
    }
    const sentences = kept.split(/(?<=\.) +/);
    expect(sentences).toHaveLength(5);
    for (const sentence of sentences) expect(website, sentence).toContain(sentence);
  });

  it("names the post-game score, the team leaderboards and the lineup suggestions, and CommunityDragon for the crests, role icons and shard names", () => {
    for (const words of WEBSITE_USES) expect(website, words).toContain(words);
    // The two site icons are the copies the app ships, as the Resources page shows them.
    for (const site of ["leagueoflegends.com", "lolesports.com"]) {
      expect(RESOURCE_ICON_ASSETS[site], site).toBe(`/resource-icons/${site}.png`);
      expect(existsSync(path.join(ROOT, "public/resource-icons", `${site}.png`)), site).toBe(true);
    }
  });

  it("names every Riot API the website's server calls, and the collector's ladder API only in the builds' sentences", () => {
    // The five the text names. When the enabling pull request moves LEAGUE-EXP-V4 into "Endpoints used" (GLOBAL_BUILDS.md,
    // "For the owner", step 6), that API is the collector's, named in the builds' sentences, not the website server's.
    expect(serverApis).toEqual(["ACCOUNT-V1", "CHAMPION-MASTERY-V4", "LEAGUE-V4", "LOL-STATUS-V4", "MATCH-V5"]);
    expect(apisNamedIn(website)).toEqual(serverApis);
    expect(proposed.replace(globalBuilds, "")).not.toContain("LEAGUE-EXP-V4");
  });

  it("the desktop app's paragraph says what Riot needs to know", () => {
    for (const words of [
      "a Windows app for the same members, installed privately, with no public download or listing",
      "Same product and key: the app holds no key and makes no Riot API calls",
      "Its Riot API data comes only from the UNIIVERSE server",
      "goes through the website's own server actions, with their existing limits, so the server's Riot jobs, Riot endpoints and rate limits are unchanged",
      "Each PC keeps a copy of only what its member may see on the website, deleted at sign-out or when another member signs in",
      "removals and Riot deletion requests reach it at its next sync",
      "are cached on each PC for display only",
      "The website's rules apply unchanged: match data only after games end; no live-game or champion-select features, overlay, game-client access or automation; Riot's notice shown; no monetisation.",
    ]) {
      expect(desktop, words).toContain(words);
    }
  });

  it("GLOBAL_BUILDS.md repeats the collector's sentences word for word", () => {
    expect(globalBuilds).toMatch(/^It also shows the builds and runes/);
    expect(globalBuildsDoc).toBe(globalBuilds);
  });

  it("CHAMPION_INTEL.md repeats the Champions part word for word", () => {
    expect(championsDoc).toBe(proposedChampions);
  });

  it("says what Riot needs to know about Champions", () => {
    for (const words of ["static reference", "the same before or during a game", "one or two champions chosen by hand", "base cooldowns per rank from Data Dragon", "description", "cost", "each ability's range where an automated review of Data Dragon's value is current for the patch", "base statistics from Data Dragon", "with Riot's sentence for each", "ability haste", "no Riot API request", "no timers or tracking"]) {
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
      // One player a drawn page, as many draws as the run's time allows (10 Dec 2026: not "a few"): PLAYERS_PER_DRAW below.
      "the match ids of randomly chosen players on those pages for one day (MATCH-V5)",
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
      // "A few" players (until 10 Dec 2026): a run draws as many as its time allows.
      "a few randomly chosen players",
      // The ranges' wording of 1 Dec 2026, which did not say who reviewed them.
      "where Data Dragon's value has been reviewed for the patch",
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
    // "randomly chosen players on those pages" (10 Dec 2026, no longer "a few"): one player of each drawn page, and a run draws until its time is spent.
    expect(PLAYERS_PER_DRAW).toBe(1);
    expect(globalBuilds).toContain("the match ids of randomly chosen players on those pages");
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
    expect(proposed.length).toBe(5_435);
    expect([website.length, desktop.length]).toEqual([4_163, 1_270]);
    expect(compliance).toContain("the text is 5,435 characters, the blank line between its paragraphs counted as two line feeds: 4,163 and 1,270 for the paragraphs");
    // Without ARAM (RIOT_COMPLIANCE.md's edit "ARAM's builds not shipped"), the length that edit gives.
    const withoutAram = proposed.replace(", games of the standard ARAM queue and Arena games", " and Arena games").replace("win rates only on Summoner's Rift and ARAM,", "win rates only on Summoner's Rift,");
    expect(withoutAram.length).toBe(5_392);
    expect(compliance).toContain("`win rates only on Summoner's Rift,` (5,392 characters)");
  });

  // Added 10 Dec 2026: the shortening's last resort cuts the builds' sentences, and the rest must still say everything else.
  it("cutting the builds' sentences leaves the rest intact", () => {
    const cut = proposed.replace(` ${globalBuilds}`, "");
    expect(cut.length).toBe(proposed.length - globalBuilds.length - 1);
    expect(cut.length).toBe(3_488);
    expect(compliance).toContain("`Arena augment names come from CommunityDragon.`: 3,488 characters");
    // Only the block goes: the Champions part closes as before, and the desktop app's paragraph is the same.
    expect(cut).toContain("with Riot's sentence for each. The Champions page makes no Riot API request and has no timers or tracking.");
    expect(cut.split("\n\n")).toEqual([website.replace(` ${globalBuilds}`, ""), desktop]);
    // Every Riot API the website's server calls is still named, and everything members see from stored data.
    expect(apisNamedIn(cut)).toEqual(serverApis);
    for (const words of WEBSITE_USES) expect(cut, words).toContain(words);
    // Nothing of the collector is left.
    for (const gone of ["LEAGUE-EXP-V4", "GitHub Actions", "builds and runes", "Arena augment"]) expect(cut, gone).not.toContain(gone);
  });
});
