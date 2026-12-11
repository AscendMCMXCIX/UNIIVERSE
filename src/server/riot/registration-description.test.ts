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
  it said too little (rank history, the public page's role icons, Riot API data and the game client),
  and nothing else is added. The second paragraph is the desktop app UNIIVERSE 2.0 adds for the same
  members (its ADR 0007 and decision A6): it holds no key, makes no Riot API calls, is installed
  privately and deletes its copy at sign-out. The desktop paragraph, and the website's outside its
  Champions part, are checked whole, sentence by sentence; the Champions part is held to its copy in
  CHAMPION_INTEL.md.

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
  the desktop app and CommunityDragon's art, and says what the desktop paragraph says. The builds
  collector's question is a ticket of its own, with one text (docs/OWNER_ACTIONS.md, item 13, step
  3), and the collector stays off until Riot confirms in writing that a Personal key covers it (the
  owner's decision of 1 Dec 2026). UNIIVERSE 2.0's open decision D2 can change both texts (on its
  Microsoft Store route, Microsoft's certification testers see what a member sees): RIOT_COMPLIANCE.md
  says how, under the text, and its edits must apply to the text and the ticket as they are.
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
  // A6: a Windows app for the same members, installed privately, with no public download or listing.
  "Desktop app (being added): a Windows app for the same members, installed privately, with no public download or listing.",
  // ADR 0007, as ADR 0019 corrects it: the key is server-side only (production's Vercel environment, and a protected GitHub Actions environment only if the global builds are switched on); nothing in the desktop app holds or requests it.
  "Same product and key: the app holds no key and makes no Riot API calls.",
  // ADR 0007 (by sync, or read on demand) and ADR 0012: the action call runs the web's own server actions, linking an account among them.
  "Its Riot API data comes only from the UNIIVERSE server, by sync or when a page needs it; what the app asks the server to fetch from Riot (such as opening a game, a refresh or linking an account) goes through the website's own server actions, with their existing limits, so the server's Riot jobs, Riot endpoints and rate limits are unchanged.",
  // ADR 0006 (sign-out, another member, an expired session), D4's addition 4 (deleted at a later start) and ADR 0007 (erasure reaches devices).
  "Each PC keeps a copy of only what its member may see on the website, deleted at sign-out or when another member signs in (hidden if a session expires; deleted at a later start if left too long); removals and Riot deletion requests reach it at its next sync.",
  // A6: Data Dragon and CommunityDragon art cached on each PC (CommunityDragon's only under D9's A), and the fallbacks until then.
  "Data Dragon art, and CommunityDragon's rank crests and role icons if we enable them, are cached on each PC for display only; without them it shows built-in stand-ins (tier-coloured dots, and our own role shapes drawn after Riot's position icons).",
  // PLAN.md: the shipped resource icons (public/resource-icons) go into the desktop build.
  "The two site icons ship with the app.",
  // A6 and ADR 0007: the website's rules, unchanged.
  "The website's rules apply unchanged: match data only after games end; no live-game or champion-select features, overlay, game-client access or automation; Riot's notice shown; no monetisation.",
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

  it("the ticket for Riot asks two things, about the desktop app and CommunityDragon's art, and tells Riot what the desktop paragraph says", () => {
    expect(ticket).toMatch(/^Subject: Personal product UNIIVERSE: a desktop app for the same private members, and CommunityDragon art\n\nHello,\n\n/);
    expect(ticket).toMatch(/\n\nThank you\.$/);
    // A6: one question, in its own ticket, on the desktop app and CommunityDragon's art (on both clients) with the image caches on each PC.
    expect(ticket.match(/^\d+\. /gm)).toEqual(["1. ", "2. "]);
    expect(ticket).toContain("We would like to check two things.");
    for (const words of [
      // Sent after the paste (RIOT_COMPLIANCE.md, Registering step 2), so it can say the description is updated.
      "We have updated its description in the Developer Portal to cover a Windows desktop app we are adding for the same members.",
      // A6 and ADR 0007: members get the app once the description is submitted, unless Riot says otherwise.
      "Unless you tell us otherwise, members may start using the app before you reply.",
      // Item 1, as the desktop paragraph says it.
      "1. The desktop app is installed privately, with no public download or listing, and uses the same product and key.",
      "The app holds no key: it makes no Riot API calls and gets Riot API data only from our server.",
      "(such as opening a game, a refresh or linking an account) runs the website's own server actions, so the app changes none of our Riot jobs, the Riot endpoints we call or our rate limits.",
      "deleted at sign-out or when another member signs in; after an expired session it stays hidden until the next sign-in, or is deleted at a later start if left too long.",
      "Removals and Riot deletion requests reach it at its next sync.",
      "Data Dragon art is cached on each PC for display only.",
      // Item 2 (A6 and D9: CommunityDragon's art on both clients, and its copies on each PC), with the stand-ins, the shards' names and the site icons.
      "2. Our website shows rank crests and role icons that browsers load from CommunityDragon (raw.communitydragon.org)",
      "signed-out visitors see the role icons on our public team page",
      "If we enable them, the desktop app keeps copies of the same 15 small files on each PC, for display only.",
      // The desktop paragraph's stand-ins (tier-coloured dots, and our own role shapes drawn after Riot's position icons).
      "For now it shows stand-ins instead, as the website does when the files cannot be loaded: a dot in the tier's colour, and simple role shapes of our own, drawn after Riot's position icons.",
      "Is showing CommunityDragon's copies acceptable, on the website and cached on each PC, and are our role shapes acceptable as stand-ins?",
      "our server reads the rune stat shards' names from CommunityDragon once a patch",
      "shows copies of the site icons of leagueoflegends.com and lolesports.com beside links to those sites, which the desktop app would ship too",
    ])
      expect(ticket, words).toContain(words);
    // The collector's question is a ticket of its own (OWNER_ACTIONS.md, item 13, step 3): nothing of it here.
    for (const gone of ["collector", "builds", "LEAGUE-EXP-V4", "Production key"]) expect(ticket, gone).not.toContain(gone);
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

  it("D2's condition stands under the text, and its edits apply to the text and the ticket as they are", () => {
    const d2 = /\*\*Before the paste: D2\.\*\*[\s\S]*?(?=\n\n\*\*If the portal's field refuses the proposed text\*\*)/.exec(compliance)?.[0] ?? "";
    // UNIIVERSE 2.0's D2 (still open): on the Store route Microsoft's testers see what a member sees, which "no Riot API data shared outside the team" would not cover.
    expect(d2).toContain("Microsoft's certification testers sign in with a demo account that sees what a member sees (Store policy 10.3.1)");
    expect(d2).toContain("So the owner answers D2's questions before pasting:");
    const [, was = "", now = ""] = /replaces `([^`]+)` with `([^`]+)`/.exec(d2) ?? [];
    const [, sentence = "", after = ""] = /adds `([^`]+)` after `([^`]+)`/.exec(d2) ?? [];
    const [, item = ""] = /adds to the ticket, as its item 3, `([^`]+)`/.exec(d2) ?? [];
    const occurrences = (text: string, words: string) => (words ? text.split(words).length - 1 : 0);
    expect([occurrences(website, was), occurrences(desktop, after), occurrences(ticket, "two things"), occurrences(ticket, "\n\nThank you.")]).toEqual([1, 1, 1, 1]);
    const storeText = proposed.replace(was, now).replace(after, `${after} ${sentence}`);
    const storeTicket = ticket.replace("two things", "three things").replace("\n\nThank you.", `\n\n3. ${item}\n\nThank you.`);
    expect(storeText).toContain("no Riot API data shared outside the team except with Microsoft's certification testers (below).");
    expect(storeText).toContain("with no public download or listing. On the Microsoft Store route, Microsoft's certification testers sign in with a test account that sees what a member sees. Same product and key:");
    expect(storeTicket.match(/^\d+\. /gm)).toEqual(["1. ", "2. ", "3. "]);
    expect(storeTicket).toContain("3. We may distribute the app through the Microsoft Store to a private audience of our members.");
    // As they stand, the text and the ticket say nothing of the Store: that comes only with D2's yes.
    for (const text of [proposed, ticket]) expect(text).not.toContain("Microsoft");
    // Every step that sends the owner to paste, or to send the ticket, sends them to the condition first: Registering
    // step 2, the ticket's own lead-in, the owner's item 13 and GLOBAL_BUILDS.md's step 2.
    expect(compliance).toContain(`with the proposed description (Compliance review above; first "Before the paste: D2", under it)`);
    expect(compliance).toContain(`sent once the proposed description above is pasted (after "Before the paste: D2", above;`);
    expect(ownerItem13).toContain(`unless "Before the paste: D2", under it, changes it`);
    expect(flat(globalBuildsMd)).toContain(`paste the proposed description (docs/RIOT_COMPLIANCE.md, "Proposed description for the registration"; first "Before the paste: D2", under it)`);
  });

  it("keeps the shortening rules beside the text, under its heading, and the ticket after them", () => {
    const order = ["**Proposed description for the registration**", "**Before the paste: D2.**", "**If the portal's field refuses the proposed text**", "**If a part does not ship before the paste**", "### The question for Riot, with the next update", "### Checked without the portal"].map((marker) => compliance.indexOf(marker));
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
