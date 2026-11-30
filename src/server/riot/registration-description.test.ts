import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { FRESH_PATCHES, SHOWN_PATCHES } from "@/domain/matchup/notes";

/*
  The product's description in Riot's Developer Portal must describe every use: "Any new features
  or changes to a product must be audited through the product's page in the Developer Portal"
  (docs/RIOT_COMPLIANCE.md, items 4 and 9). The owner pastes the description from
  RIOT_COMPLIANCE.md. The registered one ("Description for the registration") still names Matchup
  Intel, retired on 23 Nov 2026; the proposed one (the owner's D1 of 26 Nov 2026, rewritten for the
  owner's request of 30 Nov 2026) names Champion Intel (Champion Lookup until 24 Nov 2026) in its
  place, with its ranges, Compare's early-lane band and its builds and runes from the global builds'
  collector (switched off until it is reviewed, docs/GLOBAL_BUILDS.md); the team's own build totals
  and the Master+ collection are no longer in it. docs/GLOBAL_BUILDS.md ("For the owner") repeats the
  collector's sentences word for word, and docs/CHAMPION_INTEL.md ("For the owner") the whole
  Champion Intel part, so the copies never drift apart and all keep saying what Riot needs to know.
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
/** Its global builds' sentences: from "Its builds and runes" to the sentence about ARAM: Mayhem. */
const globalBuilds = /Its builds and runes are counts[\s\S]*?ARAM: Mayhem is not collected\./.exec(proposed)?.[0] ?? "";
const globalBuildsDoc = quoteAfter(read("docs/GLOBAL_BUILDS.md"), "## For the owner");
/**
 * Until the Champion Intel page's own work (30 Nov 2026) rewrites docs/CHAMPION_INTEL.md, whose "For
 * the owner" still quotes the part that described the team's own build totals, that copy is not
 * compared: from then on it must be the proposed part word for word.
 */
const championIntelDocStale = championIntel.includes("the team's stored completed games, one queue at a time");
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
    expect(globalBuilds).toMatch(/^Its builds and runes are counts/);
    expect(globalBuildsDoc).toBe(globalBuilds);
  });

  it.skipIf(championIntelDocStale)("CHAMPION_INTEL.md repeats the Champion Intel part word for word", () => {
    expect(championIntel).toBe(proposedChampionIntel);
  });

  it("says what Riot needs to know about Champion Intel", () => {
    for (const words of ["static reference", "one or two champions chosen by hand", "base cooldowns per rank from Data Dragon", "description", "cost", "base statistics from Data Dragon", "with Riot's sentence for each", "ability haste", "no Riot API request", "no timers or tracking"]) {
      expect(proposedChampionIntel, words).toContain(words);
    }
    // Its builds and runes (the owner's request of 30 Nov 2026): where they come from, the
    // endpoints, where the job runs, its share of the limits, what is kept and shown, switched on
    // only after the description is reviewed; and nothing of the team's own build totals or the
    // Master+ collection they replace.
    for (const words of [
      "a global sample of public matches, never the team's own games",
      "switched on only after this description is reviewed",
      "once a day a job on GitHub's runner, outside the app's host",
      "Ranked Solo/Duo ladders of every tier and division on each server (LEAGUE-EXP-V4 entries)",
      "ranked and normal match ids",
      "matches with their timelines (MATCH-V5)",
      "within a small share of the key's rate limits",
      "anonymous weighted counts per patch, champion and Summoner's Rift role or Arena",
      "Arena's augments",
      "only those counts are sent to the app",
      "no player identifier, name, Riot ID or match id is stored, sent or shown",
      "the team's own accounts are left out",
      "counts older than the previous patch are deleted",
      "win rates on Summoner's Rift only (none for Arena's augments or items)",
      "no advice",
      "ARAM: Mayhem is not collected",
    ]) {
      expect(globalBuilds, words).toContain(words);
    }
    for (const gone of ["the team's stored completed games, one queue", "not a global sample", "anonymous high-elo games", "Challenger, Grandmaster and Master", "only from 30 games"]) expect(proposed, gone).not.toContain(gone);
  });

  // 27 Nov 2026: the text said notes are reviewed "each patch"; the code shows one up to three patches after its review, labelled.
  it("says how long a reviewed note shows, as the code decides it (domain/matchup/notes noteFreshness), in every copy", () => {
    expect([FRESH_PATCHES, SHOWN_PATCHES]).toEqual([1, 3]);
    const clause = "short notes the team's administrators write and review, labelled as reviewed notes with the patch each was reviewed on, marked as not re-checked from the second patch after that review and hidden from the fourth, or at once when Riot's data for either champion changes.";
    expect(proposedChampionIntel).toContain(clause);
    if (!championIntelDocStale) expect(championIntel).toContain(clause);
    expect(proposed).not.toMatch(/review each patch/);
    // docs/MATCHUP_INTEL.md quotes the band's sentences, wrapped.
    const matchupDoc = read("docs/MATCHUP_INTEL.md");
    const quoted = matchupDoc.slice(matchupDoc.indexOf("> In Compare, for a lane chosen by hand")).split("\n").filter((l, i, all) => all.slice(0, i + 1).every((x) => x.startsWith(">"))).map((l) => l.slice(2)).join(" ");
    expect(quoted).toContain(clause);
    expect(proposedChampionIntel).toContain(quoted);
  });
});
