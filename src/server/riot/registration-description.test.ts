import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { ARAM_GAME_MODE, ARAM_MAP_ID, ARAM_QUEUE, categoryOf, COLLECTED_CATEGORIES, FRAME_FLOOR, LADDER_STRATA, MASTER_PLUS_BOOST, OPTIONS_PER_PART, RANK_GROUP_TIERS, RANK_GROUPS, RIFT_QUEUES, WINDOW_PATCHES, WIN_RATE_GAMES } from "@/domain/global-builds";
import { COMPONENT_ORDER, COUNTERPART_SHARE, laneValue } from "@/domain/performance-score";
import { RESOURCE_ICON_ASSETS } from "@/domain/resource-entry";
import { LADDER_SHARE, LADDER_SHARE_OC1, PLAYERS_PER_DRAW, REGION_SHARE } from "@/server/global-builds/collector/run";
import { GLOBAL_BUILDS_REGISTERED } from "@/server/global-builds/switch";

/*
  The product's description in Riot's Developer Portal must describe every use: "Any new features
  or changes to a product must be audited through the product's page in the Developer Portal", and
  Riot's terms forbid hiding any ("You shall not hide, misrepresent or obscure any features";
  docs/RIOT_COMPLIANCE.md, items 4 and 9). The owner pastes the description from RIOT_COMPLIANCE.md.
  The registered one ("Description for the registration") still names Matchup Intel, retired on 23
  Nov 2026. The proposed one is the text of 11 Dec 2026: two paragraphs, pasted as one text with a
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
  it said too little (rank history, the public page's role icons, Riot API data and the game client),
  or since 11 Dec 2026 where Microsoft's certification testers are the one exception to "no Riot API
  data shared outside the team", and nothing else is added. The second paragraph is the desktop app
  UNIIVERSE 2.0 adds for the same members (its ADR 0007 and decision A6), as the owner's decisions of
  11 Dec 2026 settle it (its ADR 0021: D2 and D9): distributed through the Microsoft Store with a
  private audience; Microsoft's certification testers reviewing each release on a restricted demo
  account; no key and no Riot API calls in the app; an internet connection required, with a
  performance cache on each PC, no offline mode and the cache deleted at sign-out; and CommunityDragon's
  art neither fetched nor kept until Riot confirms the desktop may cache it. The desktop paragraph,
  and the website's outside its Champions part, are checked whole, sentence by sentence; the
  Champions part is held to its copy in CHAMPION_INTEL.md.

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

  The ticket the owner sends Riot after the paste (A6: one question, in its own ticket) asks about
  the desktop app, whether the Store's private audience fits the Personal key, whether Microsoft's
  testers may sign in with the restricted account, which would show them some Riot API data, or must
  see only made-up data (the two ADR 0021 adds), and CommunityDragon's art, and says what the desktop
  paragraph says. Like the members (A6), the testers go ahead unless Riot objects: the first submission
  waits for D8's "go", not for Riot's answer (ADR 0021). The builds collector's question is a ticket of
  its own, with one text (docs/OWNER_ACTIONS.md, item 13, step 3), and the collector stays off until
  Riot confirms in writing that a Personal key covers it (the owner's decision of 1 Dec 2026). The Store
  route holds only if the packaging check and Microsoft's first certification pass: RIOT_COMPLIANCE.md
  gives, under the text, the edits that keep the description current for a signed installer shared
  privately, which must apply to the text as it is, and what keeps the Store route's text true. Its
  shortening edits must apply in order, each once, give the lengths it states, and leave every
  disclosure of both paragraphs in.
*/

const ROOT = path.resolve(__dirname, "../../..");
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");
/** A hard-wrapped document's words, each run of white space one space. */
const flat = (text: string) => text.replace(/\s+/g, " ");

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

/** The first fenced `text` block after `marker`, without the indentation of the list item that holds it. */
function textBlockAfter(doc: string, marker: string): string {
  const from = doc.indexOf(marker);
  if (from < 0) return "";
  const block = /^( *)```text\n([\s\S]*?)\n\1```$/m.exec(doc.slice(from));
  if (!block) return "";
  const indent = block[1] ?? "";
  return (block[2] ?? "")
    .split("\n")
    .map((l) => (l.startsWith(indent) ? l.slice(indent.length) : l))
    .join("\n");
}

const compliance = read("docs/RIOT_COMPLIANCE.md");
const championIntel = read("docs/CHAMPION_INTEL.md");
const globalBuildsMd = read("docs/GLOBAL_BUILDS.md");
const ownerActions = read("docs/OWNER_ACTIONS.md");
const registration = quoteAfter(compliance, "**Description for the registration**");
const proposedParagraphs = quotedParagraphsAfter(compliance, "**Proposed description for the registration**");
/** The proposed description as the owner pastes it: the website's paragraph, a blank line, the desktop app's. */
const proposed = proposedParagraphs.join("\n\n");
const [website = "", desktop = ""] = proposedParagraphs;
const championsDoc = quoteAfter(championIntel, "## For the owner");
/** The proposed description's Champions part: from its name to the end of its own sentence about timers. */
const proposedChampions = /Champions \(the champion lookup\), for signed-in accounts[\s\S]*?no timers or tracking\./.exec(proposed)?.[0] ?? "";
/** Its global builds' sentences: from "It also shows the builds and runes" to the sentence about CommunityDragon. */
const globalBuilds = /It also shows the builds and runes[\s\S]*?Arena augment names come from CommunityDragon\./.exec(proposed)?.[0] ?? "";
const globalBuildsDoc = quoteAfter(globalBuildsMd, "## For the owner");
/** The registered description's Matchup Intel part: from its name to the end of its own sentence about timers. */
const matchupIntel = /Matchup Intel, [\s\S]*?no timers or tracking\./.exec(registration)?.[0] ?? "";
/** The ticket the owner sends Riot after the paste: the text block under "The question for Riot, with the next update". */
const ticket = textBlockAfter(compliance, "### The question for Riot, with the next update");
/** The owner's item 13 in OWNER_ACTIONS.md: the paste, then the collector's question. */
const ownerItem13 = /^13\. \*\*Riot Developer Portal[\s\S]*?(?=^14\. )/m.exec(ownerActions)?.[0] ?? "";
/** The collector's question, a ticket of its own: the text block of item 13's step 3. */
const buildsTicket = textBlockAfter(ownerItem13, "3. **Required (your decision of 1 Dec 2026):**");

/**
 * The Riot APIs the website's server calls, as RIOT_COMPLIANCE.md's "Endpoints used" line names
 * them (`src/server/riot/api/endpoints.test.ts` holds that line to the client's requests).
 */
const serverApis = [...new Set([...(compliance.split("\n").find((l) => l.startsWith("Endpoints used:")) ?? "").matchAll(/`([a-z-]+-v\d+)`/g)].flatMap((m) => (m[1] ? [m[1].toUpperCase()] : [])))].sort();
/** The APIs a description says the website's server calls. */
const apisNamedIn = (text: string) => [...(/All the website's Riot API calls are made by its server: ([^.]*)\./.exec(text)?.[1] ?? "").matchAll(/[A-Z][A-Z-]*-V\d+/g)].map((m) => m[0]).sort();

/**
 * The website paragraph's sentences of 10 Dec 2026 outside its Champions part, whole and in order:
 * they follow the registered text's sentence about ranks and come before its sentence about the
 * public page.
 */
const WEBSITE_SENTENCES = [
  // The post-game score, the team leaderboards, the lineup suggestions, the players met, possible groups and OP.GG links, all from stored data.
  "From stored data alone, members also see each game's ten players scored 0 to 10 and ranked (MVP and ACE), team leaderboards and lineup suggestions from members' own games and mastery, the players they met, possible groups of other players who often shared a team, and links to players' public OP.GG profiles.",
  // The APIs of "Endpoints used" (checked against it below).
  "All the website's Riot API calls are made by its server: ACCOUNT-V1, MATCH-V5, LEAGUE-V4, CHAMPION-MASTERY-V4 and LOL-STATUS-V4 (a key check).",
  // CommunityDragon: the rank crests and role icons browsers load, and the stat shards' names the server reads.
  "Game art comes from Data Dragon, except rank crests and role icons, which browsers load from CommunityDragon (raw.communitydragon.org, a community copy of the game client's art); once a patch, the server also reads the stat shards' names for rune pages from CommunityDragon.",
  // The copies of the two site icons (public/resource-icons; RESOURCE_ICON_ASSETS below).
  "The members' Resources page shows copies of the site icons of leagueoflegends.com and lolesports.com beside links to those sites.",
];

/** What members see from stored data and where the art comes from, as the website's paragraph says it (10 Dec 2026). */
const WEBSITE_USES = [
  // The score, leaderboards, suggestions, encounters, groups and links are worked out from stored data, with no Riot request (docs/PERFORMANCE_SCORE.md: "Nothing is fetched to score a game").
  "From stored data alone, members also see",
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

/** The desktop app's paragraph (UNIIVERSE 2.0), whole and in order, each sentence with where the plan says it. */
const DESKTOP_SENTENCES = [
  // A6, and the owner's D2 of 11 Dec 2026 (ADR 0021): the Microsoft Store with a private audience, only the members' Microsoft accounts the owner lists; no public listing, page or download.
  "Desktop app (being added): a Windows app for the same members, distributed through the Microsoft Store with a private audience (only the members' Microsoft accounts we list can see or install it), with no public listing, page or download.",
  // ADR 0021, D2: the certification account (for certification alone, no administrator rights, no player profile, a scope the server limits, switched off outside certification).
  "To review each release, Microsoft's certification testers sign in with a restricted demo account made for certification alone: no administrator rights, no player profile, a server-limited scope that leaves out members' and players' personal details they do not need, and switched off outside certification.",
  // ADR 0007, as ADR 0019 corrects it: the key is server-side only (production's Vercel environment, and a protected GitHub Actions environment only if the global builds are switched on); nothing in the desktop app holds or requests it.
  "Same product and key: the app holds no key and makes no Riot API calls.",
  // ADR 0007 (by sync, or read on demand) and ADR 0012: the action call runs the web's own server actions, linking an account among them.
  "Its Riot API data comes only from the UNIIVERSE server, by sync or when a page needs it; what the app asks the server to fetch from Riot (such as opening a game, a refresh or linking an account) goes through the website's own server actions, with their existing limits, so the server's Riot jobs, Riot endpoints and rate limits are unchanged.",
  // ADR 0021's connectivity requirement (the internet required; the local data a performance cache; "without unrestricted offline
  // access", so no offline mode, which stays true whatever grace ADR 0022 gives a dropped connection, and no offline queue; no grace
  // stated, as it is still being designed), ADR 0006 (deleted at sign-out) and ADR 0007 (erasure reaches devices at their next pull).
  "The app requires an internet connection: each PC keeps a performance cache of only what its member may see on the website, refreshed from the UNIIVERSE server, with no offline mode and no offline queue of changes; the cache is deleted at sign-out, and deletion requests reach it at its next sync.",
  // PLAN.md, phase 7's images: Data Dragon's images served from a native disk cache.
  "Data Dragon art is cached on each PC for display only.",
  // ADR 0021, D9: CommunityDragon's 15 files stay off (size cap zero) until Riot confirms the desktop may keep copies; the fallbacks (C) ship until then.
  "CommunityDragon's 15 rank crests and role icons are not fetched or kept until Riot confirms the desktop may cache them; until then built-in stand-ins show (tier-coloured dots, and our own role shapes drawn after Riot's position icons).",
  // PLAN.md: the shipped resource icons (public/resource-icons) go into the desktop build.
  "The two site icons ship with the app.",
  // A6 and ADR 0007: the website's rules, unchanged.
  "The website's rules apply unchanged: match data only after games end; no live-game or champion-select features, overlay, game-client access or automation; Riot's notice shown; no monetisation.",
];

/**
 * What the desktop paragraph discloses, as the shortest texts the shortening edits reach still say it
 * (RIOT_COMPLIANCE.md, "If the portal's field refuses the proposed text"): the edits shorten its words,
 * never drop a disclosure.
 */
const DESKTOP_DISCLOSURES = [
  "Desktop app (being added): a Windows app for the same members,",
  "on the Microsoft Store, private to the members' Microsoft accounts we list, with no public listing, page or download.",
  "Microsoft's certification testers review each release on a restricted certification-only account",
  "no admin rights, player profile or personal details they do not need; off outside certification",
  "Same product and key: the app holds no key and makes no Riot API calls.",
  "Its Riot API data comes only from the UNIIVERSE server; what it asks the server to fetch from Riot runs the website's own server actions, so the server's Riot jobs, Riot endpoints and rate limits are unchanged.",
  "The app needs the internet: each PC caches, for speed, only what its member may see, with no offline mode;",
  "the cache is deleted at sign-out, and deletion requests reach it at its next sync.",
  "Data Dragon art is cached for display only;",
  "CommunityDragon's 15 rank crests and role icons are not fetched or kept until Riot permits it, built-in stand-ins showing instead (tier-coloured dots, and our own role shapes drawn after Riot's position icons).",
  "The two site icons ship with the app.",
  "As on the website: post-game data only; no live-game or champion-select features, overlay, game-client access or automation; Riot's notice; no monetisation.",
  // The website's last sentence keeps the testers' exception.
  "no Riot API data shared outside the team except with Microsoft's testers (below).",
];

/**
 * What the website's paragraph discloses, as the same shortest texts still say it, a phrase or more from each of its sentences
 * (the builds block's own sentences aside, which the last resort cuts whole). Added 11 Dec 2026, when a shortening edit that
 * deleted "(a community copy of the game client's art)" was taken out: those words tell Riot that CommunityDragon's files are
 * copies of the game client's art, not data Riot publishes, which the desktop ticket's item 4 asks about (D9).
 */
const WEBSITE_DISCLOSURES = [
  "Private team tool for one amateur League of Legends team (about eleven accounts, sign-in required).",
  "mastery and ranks of the Riot accounts members link on purpose; stores their games, rank history and per-champion statistics.",
  "Shows members the current rank of the other players in those games,",
  "(at most 1,000 checks a day)",
  "From stored data alone, members also see",
  "scored 0 to 10 and ranked",
  "team leaderboards and lineup suggestions from members' own games and mastery",
  "possible groups of other players who often shared a team",
  "public OP.GG profiles",
  "which browsers load from CommunityDragon (a community copy of the game client's art)",
  "the server also reads the stat shards' names for rune pages from CommunityDragon",
  "copies of their site icons",
  "A public team page shows only what the team enters, with Data Dragon art and CommunityDragon role icons, and no Riot API data.",
  "for signed-in accounts, is a static reference, the same before or during a game, for one or two champions chosen by hand",
  "the mechanics Riot's descriptions name, with Riot's sentence for each.",
  "makes no Riot API request and has no timers or tracking.",
  "No live-game or champion-select features, no game-client integration, no Riot API data shared outside the team",
];

/** A count written as the documents write it: 5998 → "5,998". */
const grouped = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** The shortening edits, in order: each numbered line before the last resort, as find, replacement and the length it states. */
const shortening = compliance.slice(compliance.indexOf("**If the portal's field refuses the proposed text**"), compliance.indexOf("Not offered while the builds block is in"));
const shorteningSteps = shortening.split("\n").filter((l) => /^\d+\. /.test(l));
const shorteningEdits = shorteningSteps
  .filter((l) => !l.includes("Last resort"))
  .map((line) => {
    const words = line.replace(/^\d+\. (After edit \d+, |In the builds block, )?/, "");
    const [find = "", replacement = ""] = [...words.matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? "");
    return { line, find, replacement: /^[Dd]elete /.test(words) ? "" : replacement, stated: /: ([\d,]+)\.$/.exec(line)?.[1] ?? "" };
  });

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

  it("the proposed one names Champions in Matchup Intel's place, keeps or corrects every other sentence of the registered one, and adds only the sentences of 10 Dec 2026", () => {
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
      // The public page shows what the team enters; what never leaves the team is Riot API data, but for what Microsoft's
      // certification testers' restricted account shows them (11 Dec 2026, ADR 0021: D2). The client meant is the game's.
      ["no client integration, no data shared outside the team", "no game-client integration, no Riot API data shared outside the team except with Microsoft's certification testers (below)"],
    ];
    let kept = registration.replace(matchupIntel, "");
    for (const [was, now] of corrections) {
      expect(kept, was).toContain(was);
      kept = kept.replace(was, now);
    }
    const sentences = kept.split(/(?<=\.) +/);
    expect(sentences).toHaveLength(5);
    for (const sentence of sentences) expect(website, sentence).toContain(sentence);
    // Outside its Champions part the website's paragraph is exactly those sentences, with the sentences of
    // 10 Dec 2026 before the public page's, in order, and nothing else (the 1 Dec check's exact comparison).
    expect(kept.split(" A public team page")).toHaveLength(2);
    expect(website.replace(proposedChampions, "")).toBe(kept.replace(" A public team page", ` ${WEBSITE_SENTENCES.join(" ")} A public team page`));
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

  it("the desktop app's paragraph says what Riot needs to know, and nothing else", () => {
    // Whole and in order: no disclosure can drop out, and no sentence can slip in, without this list changing too.
    expect(desktop).toBe(DESKTOP_SENTENCES.join(" "));
  });

  it("the ticket for Riot asks four things, about the desktop app, the Store's private audience, Microsoft's testers and CommunityDragon's art, and tells Riot what the desktop paragraph says", () => {
    expect(ticket).toMatch(/^Subject: Personal product UNIIVERSE: a desktop app for the same private members, through the Microsoft Store, and CommunityDragon art\n\nHello,\n\n/);
    expect(ticket).toMatch(/\n\nThank you\.$/);
    // A6: one question, in its own ticket, on the desktop app and CommunityDragon's art (on both clients) with the image caches on
    // each PC; the owner's decisions of 11 Dec 2026 (ADR 0021: D2) add the Store's private audience and Microsoft's testers.
    expect(ticket.match(/^\d+\. /gm)).toEqual(["1. ", "2. ", "3. ", "4. "]);
    expect(ticket).toContain("We would like to check four things.");
    for (const words of [
      // Sent after the paste (RIOT_COMPLIANCE.md, Registering step 2), so it can say the description is updated.
      "We have updated its description in the Developer Portal to cover a Windows desktop app we are adding for the same members.",
      // A6 and ADR 0007: members get the app once the description is submitted, unless Riot says otherwise. Microsoft's testers
      // review each release before any member can install it, the first included, and the first submission waits for D8's "go",
      // not for Riot's answer (ADR 0021), so the ticket says the testers too may go ahead before Riot replies.
      "Unless you tell us otherwise, Microsoft's certification testers (item 3) may review the app, and members may start using it, before you reply.",
      // Item 1, as the desktop paragraph says it: ADR 0007 as ADR 0019 corrects it, and ADR 0012's action call.
      "1. The desktop app uses the same product and key. The app holds no key: it makes no Riot API calls and gets Riot API data only from our server.",
      "(such as opening a game, a refresh or linking an account) runs the website's own server actions, so the app changes none of our Riot jobs, the Riot endpoints we call or our rate limits.",
      // ADR 0021's connectivity (the internet required, a performance cache, no offline mode or offline queue), ADR 0006 and ADR 0007.
      "The app requires an internet connection: each PC keeps a performance cache of only what its member may see, refreshed from our server, with no offline mode and no offline queue of changes.",
      "The cache is deleted at sign-out, and deletion requests, Riot's included, reach it at its next sync.",
      "Data Dragon art is cached on each PC for display only.",
      "Does a client like this need anything beyond the updated description, such as an audit, a different key type, or anything else?",
      // Item 2 (ADR 0021: D2), against the Personal key's own words (RIOT_COMPLIANCE.md, item 1).
      "2. We plan to distribute the app through the Microsoft Store with a private audience: only the members' Microsoft accounts we list can see or install it, and there is no public listing, page or download.",
      `Does that fit our Personal key, which is for "a small private community"?`,
      // Item 3 (ADR 0021: D2): the certification account, as the decision describes it; its scope, decided and not yet built, as what
      // the server will do before the first submission (phases 8 and 9 design it), with its desktop copy holding only that scope.
      "3. To review each release, Microsoft's certification testers sign in with a restricted demo account made for certification alone.",
      "It has no administrator rights and no player profile, and it is switched off outside certification.",
      "Before we first submit the app to the Store, our server will limit what the account can see, leaving out members' and players' personal details the testers do not need, and the cache on the testers' PCs will hold only that.",
      // What the website's paragraph discloses ("except with Microsoft's certification testers"), said plainly, so Riot can answer.
      "Through this account, the testers would see some of the Riot API data our members see.",
      // The 10 Dec draft's alternative, an easy conditional yes for Riot; such an answer is new scope, which comes back to the owner (ADR 0021).
      "May Microsoft's testers sign in with this account to review each release, or should the account show only made-up data?",
      // Item 4 (A6 and D9: CommunityDragon's art on both clients, its copies on each PC only once Riot confirms), with the stand-ins, the shards' names and the site icons.
      "4. Our website shows rank crests and role icons that browsers load from CommunityDragon (raw.communitydragon.org)",
      "signed-out visitors see the role icons on our public team page",
      "The desktop app does not fetch or keep these 15 small files until you confirm that it may keep copies on each PC, for display only.",
      // The desktop paragraph's stand-ins (tier-coloured dots, and our own role shapes drawn after Riot's position icons).
      "Until then it shows stand-ins instead, as the website does when the files cannot be loaded: a dot in the tier's colour, and simple role shapes of our own, drawn after Riot's position icons.",
      "Is showing CommunityDragon's copies acceptable, on the website and cached on each PC, and are our role shapes acceptable as stand-ins?",
      "our server reads the rune stat shards' names from CommunityDragon once a patch",
      "shows copies of the site icons of leagueoflegends.com and lolesports.com beside links to those sites, which the desktop app would ship too",
    ])
      expect(ticket, words).toContain(words);
    // What the desktop paragraph and the ticket both say, they say in the same words.
    for (const words of [
      "only the members' Microsoft accounts we list can see or install it",
      "no public listing, page or download",
      "To review each release, Microsoft's certification testers sign in with a restricted demo account made for certification alone",
      "no administrator rights",
      "no player profile",
      "members' and players' personal details",
      "switched off outside certification",
      "holds no key",
      "makes no Riot API calls",
      "(such as opening a game, a refresh or linking an account)",
      "the website's own server actions",
      "The app requires an internet connection: each PC keeps a performance cache of only what its member may see",
      "no offline mode and no offline queue of changes",
      "cache is deleted at sign-out, and deletion requests",
      "reach it at its next sync",
      "Data Dragon art is cached on each PC for display only.",
      "drawn after Riot's position icons",
    ]) {
      expect(desktop, words).toContain(words);
      expect(ticket, words).toContain(words);
    }
    // The connection's grace is still being designed (ADR 0021): neither text gives it a length.
    for (const text of [desktop, ticket]) expect(text).not.toMatch(/\bgrace\b|\b(?:second|minute|hour|day|week)s?\b/i);
    // The owner's alternative, the first submission waiting for Riot's answer, is one sentence RIOT_COMPLIANCE.md names; it and the
    // lead-in's "may review the app ... before you reply" cannot both stand, so the ticket carries it only once the lead-in changes.
    expect(compliance).toContain("it tells Riot that Microsoft's certification testers may review the app, and members may start using it, before Riot replies, unless Riot says otherwise");
    expect(compliance).toContain("a session adds `We will not submit the app for certification until you answer.` at the end of item 3, and D2 and A6 record it, before the ticket is sent");
    expect(ticket).not.toContain("We will not submit the app for certification until you answer.");
    // The collector's question is a ticket of its own (OWNER_ACTIONS.md, item 13, step 3): nothing of it here. Nor the wording
    // of 10 Dec 2026, before the owner chose the route (D2) and kept CommunityDragon's files off the desktop (D9), nor item 3's
    // first wording of 11 Dec, which gave the account's scope, not yet built, as already in place.
    for (const gone of ["collector", "builds", "LEAGUE-EXP-V4", "Production key", "installed privately", "If we enable them", "For now it shows stand-ins", "our server limits its scope", "offline use"]) expect(ticket, gone).not.toContain(gone);
    // Every list that sends the owner to paste also sends this ticket: Registering step 2, the owner's item 13 (step 2) and STATUS.md.
    expect(flat(compliance)).toContain(`Then send the question below it ("The question for Riot, with the next update") at support-developer.riotgames.com.`);
    expect(ownerItem13).toContain(`send the desktop app's ticket as it is: [docs/RIOT_COMPLIANCE.md, "The question for Riot, with the next update"]`);
    expect(read("STATUS.md")).toContain(`Then send the desktop app's ticket (docs/RIOT_COMPLIANCE.md, "The question for Riot, with the next update") and, in a ticket of its own, the builds question`);
  });

  it("the collector's question is a ticket of its own, with one text, and switching the collector on waits for Riot's written confirmation", () => {
    expect(buildsTicket).toMatch(/^Subject: Personal product UNIIVERSE: an anonymous builds sample\n\nHello,\n\nUNIIVERSE is our registered Personal product: /);
    expect(buildsTicket).toMatch(/\n\nThank you\.$/);
    for (const words of [
      "We have built a collector for the builds and runes on our Champions page.",
      // The workflow's one daily schedule, and the app's own key as a secret of its Actions environment (switch.test.ts holds the environment).
      "Once a day, a scheduled job on GitHub Actions would use the same key as our website, kept as a secret of a protected GitHub Actions environment,",
      // Pending: not in "Endpoints used", and the client refuses it while GLOBAL_BUILDS_REGISTERED is false.
      "(LEAGUE-EXP-V4, which we do not use today)",
      // One player a drawn page (PLAYERS_PER_DRAW), as the description's builds sentences say.
      "the match ids of randomly chosen players on those pages for one day (MATCH-V5)",
      "leave out our members' accounts and their games, store no player identifier, name, Riot ID or match id and send none to our app",
      "It would also read Arena augment names from CommunityDragon once a patch.",
      "May a Personal product sample non-members' public matches for anonymous aggregates shown to a small private group like ours, or does this need a Production key?",
      "The collector is switched off, and it stays off until you answer and our other steps are done.",
    ])
      expect(buildsTicket, words).toContain(words);
    expect(globalBuilds).toContain("once a day a scheduled job on GitHub Actions");
    expect(read(".github/workflows/global-builds.yml").match(/cron: "\d+ \d+ \* \* \*"/g)).toHaveLength(1);
    expect(serverApis).not.toContain("LEAGUE-EXP-V4");
    expect(GLOBAL_BUILDS_REGISTERED).toBe(false);
    // One text: no other document carries it or the older wording, and the documents that send the owner to it name it.
    const count = (words: string) => [compliance, championIntel, globalBuildsMd, ownerActions].reduce((n, doc) => n + doc.split(words).length - 1, 0);
    expect(count("Personal product UNIIVERSE: an anonymous builds sample")).toBe(1);
    expect(count("Is this permitted under a Personal key")).toBe(0);
    expect(compliance).toContain("it goes in a ticket of its own, OWNER_ACTIONS.md, item 13, step 3");
    expect(flat(globalBuildsMd)).toContain("the question in docs/OWNER_ACTIONS.md, item 13, step 3");
    // The owner's decision of 1 Dec 2026 (OWNER_ACTIONS.md, items 13 and 14; STATUS.md), in every document that says what the switch-on waits for.
    expect(ownerItem13).toContain("Collection is not switched on without Riot's written confirmation that a Personal key covers it.");
    expect(ownerActions).toContain("14. **Switch on (last).** Only after items 10, 11 and 13 (with Riot's written confirmation):");
    expect(compliance).toContain("Riot's written confirmation that a Personal key may run it, which the owner's decision of 1 Dec 2026 requires");
    expect(compliance).toContain("the collector stays off until Riot confirms in writing that a Personal key covers it");
    expect(flat(globalBuildsMd)).toContain("the collector stays off until Riot confirms in writing that a Personal key covers it");
    expect(flat(globalBuildsMd)).toContain(`6. **Say "go"** (never before Riot's written confirmation, step 2,`);
    for (const optional of ["optionally Riot's confirmation", "Optionally (recommended) ask Riot", "should ask Riot"]) {
      expect(compliance, optional).not.toContain(optional);
      expect(flat(globalBuildsMd), optional).not.toContain(optional);
    }
  });

  it("the route's edits stand under the text, and give the signed installer's text from the text as it is", () => {
    const route = /\*\*If the desktop app's route changes\.\*\*[\s\S]*?(?=\n\n\*\*If the portal's field refuses the proposed text\*\*)/.exec(compliance)?.[0] ?? "";
    // UNIIVERSE 2.0's D2, decided on 11 Dec 2026 (ADR 0021): the Store's route holds only if the packaging check and Microsoft's first
    // certification pass; otherwise a signed installer shared privately, and the description is kept current with Riot.
    expect(route).toContain("It holds only if the free packaging check and Microsoft's first certification pass; if either fails, the route comes back to the owner.");
    expect(route).toContain("If it becomes a signed installer shared privately, the description is kept current with Riot: before any member gets an installer, paste the text with these three edits");
    const [, was = "", now = ""] = /^- replace `([^`]+)` with `([^`]+)`;$/m.exec(route) ?? [];
    const deletions = [...route.matchAll(/^- delete `([^`]+)` \(with its leading space\)/gm)].map((m) => m[1] ?? "");
    const stated = /: ([\d,]+) characters\.$/m.exec(route)?.[1] ?? "";
    const occurrences = (text: string, words: string) => (words ? text.split(words).length - 1 : 0);
    expect(deletions).toHaveLength(2);
    expect([was, ...deletions].map((words) => occurrences(proposed, words))).toEqual([1, 1, 1]);
    const installerText = deletions.reduce((text, words) => text.replace(words, ""), proposed.replace(was, now));
    expect(stated).toBe("5,568");
    expect(grouped(installerText.length)).toBe(stated);
    // Nothing of Microsoft is left, and the website's last sentence is the registered one's as corrected on 10 Dec 2026.
    expect(installerText).not.toContain("Microsoft");
    expect(installerText).toContain("Desktop app (being added): a Windows app for the same members, installed from a signed installer shared privately with members, with no public listing, page or download. Same product and key:");
    expect(installerText).toContain("no game-client integration, no Riot API data shared outside the team.\n\nDesktop app");
    // D2's condition of 10 Dec 2026 is gone with its decision; every step that sends the owner to paste, or to send the ticket,
    // names the route: Registering step 2, the ticket's lead-in and the owner's item 13. GLOBAL_BUILDS.md's step 2 sends them to the text.
    for (const doc of [compliance, ownerActions, globalBuildsMd]) expect(doc).not.toContain("Before the paste");
    expect(compliance).toContain("also describes the desktop app (since 11 Dec 2026 with its Microsoft Store route and Microsoft's certification testers)");
    expect(compliance).toContain("the owner's decisions of 11 Dec 2026, ADR 0021 there, add the Store's two questions");
    expect(ownerItem13).toContain("and what to paste instead if the desktop app's Microsoft Store route does not hold");
    expect(flat(globalBuildsMd)).toContain(`paste the proposed description (docs/RIOT_COMPLIANCE.md, "Proposed description for the registration"), which describes this collector`);
    // On the Store route the testers' exception and "no public listing" stay true only under conditions no decision had recorded
    // (the review of 11 Dec 2026), and "no offline mode" only under ADR 0022's design: the note under the route's edits names them,
    // and each phrase it quotes is the text's.
    const keeps = flat(/\*\*What keeps the desktop app's sentences true\*\*[\s\S]*?(?=\n\n\*\*If the portal's field refuses the proposed text\*\*)/.exec(compliance)?.[0] ?? "");
    for (const words of [
      "(a note for sessions; it is not pasted)",
      // D2: once a product is submitted with a public audience, it can never be made private.
      "the audience is set to Private before the very first submission",
      // Microsoft reviews the listing, and everyone in the private audience sees it.
      "the Store listing's screenshots and other assets show demo data only, with no real member's or player's name, Riot ID, rank or game",
      // D4: WebView2 sends its crash reports to Microsoft as Windows' consent allows, unless phase 8 keeps them on the PC.
      "WebView2's crash reports, which may hold page content, stay on each PC (phase 8 decides: D4 of the same plan)",
      // ADR 0021: a change certification asks for comes back to the owner.
      "the certification account keeps the scope described",
      // ADR 0022 (accepted 11 Dec 2026): member data hides 10 minutes after the copy's last update, and nothing is queued.
      "`no offline mode` stays true only while the connection design (ADR 0022 on the 2.0 branch, accepted 11 Dec 2026: the app hides member data 10 minutes after the server last brought its copy up to date, and queues no change) gives no way to use the app offline beyond that dropped connection's grace",
      "a session revises the description, and the ticket if it has not been sent, and the owner pastes the revision, before the build concerned reaches Microsoft or any member",
    ])
      expect(keeps, words).toContain(words);
    const quoted = [...keeps.matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? "");
    expect(quoted).toEqual(["except with Microsoft's certification testers (below)", "no public listing, page or download", "no offline mode"]);
    for (const words of quoted) expect(proposed, words).toContain(words);
  });

  it("keeps the shortening rules beside the text, under its heading, and the ticket after them", () => {
    const order = ["**Proposed description for the registration**", "**If the desktop app's route changes.**", "**If the portal's field refuses the proposed text**", "**If a part does not ship before the paste**", "### The question for Riot, with the next update", "### Checked without the portal"].map((marker) => compliance.indexOf(marker));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // No heading between the text and its rules: OWNER_ACTIONS.md's item 13 finds them in "the same section".
    expect(compliance.slice(order[0], order[4])).not.toMatch(/^#/m);
    expect(ownerItem13).toContain("the same section lists which clauses to drop first if the field refuses its length");
    // CHAMPION_INTEL.md sends the owner to those edits too, and to a session only past the last of them, as RIOT_COMPLIANCE.md does.
    expect(flat(championIntel)).toContain(`If the portal's field refuses the whole text's length, apply the edits RIOT_COMPLIANCE.md lists ("If the portal's field refuses the proposed text") in order until it fits`);
    expect(flat(championIntel)).not.toContain("refuses the whole text's length, tell the session the limit");
    expect(compliance).toContain("Below that every cut removes a disclosure: stop and tell a session the field's limit.");
  });

  it("RIOT_COMPLIANCE.md says the post-game score is made from the same kinds of within-game comparison as Match History's", () => {
    const paragraph = flat(/\*\*Match History 2\.0 \(29 October 2026\)\.\*\*[\s\S]*?(?=\n\n)/.exec(compliance)?.[0] ?? "");
    // Its clause of 29 Oct 2026 went stale with Release 16: the score is "a comparison within one game" (docs/PERFORMANCE_SCORE.md).
    expect(paragraph).not.toContain("never turned into a score");
    for (const words of [
      "the post-game score makes the same kinds of within-game comparison into a score",
      "their shares of the team and their gold and experience ahead of their lane opponent at 10:00 and 15:00 (the same lane opponent rule)",
      "in a game with a winner, names an MVP and an ACE",
      "The comparison with the member's own earlier games is never part of it.",
    ])
      expect(paragraph, words).toContain(words);
    // As the code has it: team shares and the lane among the components, 40% of each other component against the lane
    // opponent where known, and the lane as gold plus experience ahead at 10:00 and 15:00 (700 and 1,000 here), nothing later.
    expect(COMPONENT_ORDER).toEqual(expect.arrayContaining(["kp", "damage", "gold", "objectives", "lane"]));
    expect(COUNTERPART_SHARE).toBe(0.4);
    const frames = [0, 600_000, 900_000, 1_200_000];
    expect(laneValue(frames, { g: [0, 4000, 6500, 9000], x: [0, 4500, 7500, 10_000] }, { g: [0, 3500, 6000, 9000], x: [0, 4300, 7000, 10_000] }, Number.POSITIVE_INFINITY)).toBe(850);
    expect(flat(read("docs/PERFORMANCE_SCORE.md"))).toContain("Nothing outside the game is read: no history");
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
    expect(proposed.length).toBe(5_998);
    expect([website.length, desktop.length]).toEqual([4_217, 1_779]);
    expect(compliance).toContain("the text is 5,998 characters, the blank line between its paragraphs counted as two line feeds: 4,217 and 1,779 for the paragraphs");
    // Without ARAM (RIOT_COMPLIANCE.md's edit "ARAM's builds not shipped"), the length that edit gives.
    const withoutAram = proposed.replace(", games of the standard ARAM queue and Arena games", " and Arena games").replace("win rates only on Summoner's Rift and ARAM,", "win rates only on Summoner's Rift,");
    expect(withoutAram.length).toBe(5_955);
    expect(compliance).toContain("`win rates only on Summoner's Rift,` (5,955 characters)");
  });

  // Added 10 Dec 2026: the shortening's last resort cuts the builds' sentences, and the rest must still say everything else.
  it("cutting the builds' sentences leaves the rest intact", () => {
    const cut = proposed.replace(` ${globalBuilds}`, "");
    expect(cut.length).toBe(proposed.length - globalBuilds.length - 1);
    expect(cut.length).toBe(4_051);
    expect(compliance).toContain("`Arena augment names come from CommunityDragon.`: 4,051 characters");
    // Only the block goes: the Champions part closes as before, and the desktop app's paragraph is the same.
    expect(cut).toContain("with Riot's sentence for each. The Champions page makes no Riot API request and has no timers or tracking.");
    expect(cut.split("\n\n")).toEqual([website.replace(` ${globalBuilds}`, ""), desktop]);
    // Every Riot API the website's server calls is still named, and everything members see from stored data.
    expect(apisNamedIn(cut)).toEqual(serverApis);
    for (const words of WEBSITE_USES) expect(cut, words).toContain(words);
    // Nothing of the collector is left.
    for (const gone of ["LEAGUE-EXP-V4", "GitHub Actions", "builds and runes", "Arena augment"]) expect(cut, gone).not.toContain(gone);
  });
  // Added 11 Dec 2026: the shortening edits apply as written, give the lengths they state, and drop no disclosure of either paragraph.
  it("applies the shortening edits in order, each once, with the lengths RIOT_COMPLIANCE.md states, and keeps every disclosure", () => {
    expect(shorteningSteps.map((l) => Number(/^(\d+)\. /.exec(l)?.[1]))).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(shorteningEdits).toHaveLength(19);
    const occurrences = (text: string, words: string) => (words ? text.split(words).length - 1 : 0);
    let text = proposed;
    for (const { line, find, replacement, stated } of shorteningEdits) {
      expect(occurrences(text, find), line).toBe(1);
      text = text.replace(find, replacement);
      expect(grouped(text.length), line).toBe(stated);
    }
    // The shortest text with the builds block still says everything both paragraphs disclose, and names every Riot API the website's server calls.
    expect(text.length).toBe(5_020);
    expect(text.split("\n\n")).toHaveLength(2);
    for (const words of [...WEBSITE_DISCLOSURES, ...DESKTOP_DISCLOSURES]) expect(text, words).toContain(words);
    expect(apisNamedIn(text)).toEqual(serverApis);
    // The last resort: from the full text, the builds block's cut, then edits 1 to 17, the `It` edit and edit 18, each giving the length it lists.
    const last = shorteningSteps.at(-1) ?? "";
    expect(last).toMatch(/^20\. Last resort/);
    const [, from = "", to = "", cutLength = ""] = /delete from `([^`]+)` \(with its leading space\) to `([^`]+)`: ([\d,]+) characters/.exec(last) ?? [];
    const [, upTo = "", itFind = "", itReplacement = "", then = "", lengths = ""] = /edits 1 to (\d+), then replace `([^`]+)` with `([^`]+)` \([^)]*\), then edit (\d+): ([\d, ]+)\./.exec(last) ?? [];
    expect([occurrences(proposed, from), occurrences(proposed, to)]).toEqual([1, 1]);
    let cut = proposed.slice(0, proposed.indexOf(from)) + proposed.slice(proposed.indexOf(to) + to.length);
    expect(cut).toBe(proposed.replace(` ${globalBuilds}`, ""));
    expect(grouped(cut.length)).toBe(cutLength);
    const lastEdit = shorteningEdits[Number(then) - 1];
    const steps = [...shorteningEdits.slice(0, Number(upTo)), { line: "the It edit", find: itFind, replacement: itReplacement }, ...(lastEdit ? [lastEdit] : [])];
    expect(steps).toHaveLength(19);
    const reached: string[] = [];
    for (const { line, find, replacement } of steps) {
      expect(occurrences(cut, find), line).toBe(1);
      cut = cut.replace(find, replacement);
      reached.push(grouped(cut.length));
    }
    expect(reached).toEqual(lengths.split(", "));
    expect(cut.length).toBe(3_189);
    for (const words of [...WEBSITE_DISCLOSURES, ...DESKTOP_DISCLOSURES]) expect(cut, words).toContain(words);
    expect(apisNamedIn(cut)).toEqual(serverApis);
    // `It` follows the Champions part's mechanics sentence, so it means Champions.
    expect(cut).toContain("with Riot's sentence for each. It makes no Riot API request and has no timers or tracking.");
    // The document states the rule these checks hold, and the cut it never offers: what CommunityDragon is (D9's question).
    expect(compliance).toContain("Each shortens wording and drops no disclosure of either paragraph (the test checks both shortest texts for them).");
    expect(compliance).toContain("Not offered at any length: deleting ` (a community copy of the game client's art)`");
    expect(shorteningEdits.map(({ find, replacement }) => find.includes("a community copy of the game client's art") && !replacement.includes("a community copy of the game client's art"))).not.toContain(true);
  });
});
