import { describe, expect, it } from "vitest";
import {
  ARENA_NO_WIN_RATES,
  CATEGORY_LABELS,
  CLOSE_TIP,
  MAYHEM_WORDS,
  MOST_COMMON_TIP,
  PART_LABELS,
  SMALL_SAMPLE_TIP,
  SOURCE_TIP,
  UNAVAILABLE_WORDS,
  categoryChoiceLabel,
  fewTip,
  fewWords,
  noneTip,
  noneWords,
  optionTip,
  partEmptyWords,
  roleGamesTip,
  roleGamesWords,
  ROLE_SHARE_SAID,
  sampleGamesWords,
  samplePatchWords,
  sourceTip,
  sourceWords,
  whereWords,
  winTip,
  winWords,
  type GlobalPartKey,
} from "./global-builds-words";
import { GLOBAL_PLATFORMS } from "./global-builds";

/*
  Champion Intel's global builds in words (docs/GLOBAL_BUILDS.md, "What the page shows"): the source
  line ("Global sample · 41,250 games · all regions, Diamond+ · patch 26.22", the previous patch said
  so), each ⓘ one idea in at most about 25 words (never more than 40, as tip-length.test.ts counts),
  plain statistics: no advice, no "best", a sample never called every game, and never a word that
  the builds come from the team's own games.
*/

/** Words as tip-length.test.ts counts them: whitespace-separated, each with a letter or a digit. */
const words = (t: string) => t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const REFUSED = /\b(timer|countdown|verified|tracked|tracking|best|should|recommend\w*|optimal|every game played|all games)\b/i;
/** The team builds' wording, retired on 30 Nov 2026: never in the global builds' words. */
const TEAM_SOURCE = /in the team's matches|team's (stored )?matches|Master\+|Ranked Solo\/Duo|Highest win rate/i;
const PARTS = Object.keys(PART_LABELS) as GlobalPartKey[];
const sample = { categoryGames: 41_250, patch: "26.22", currentPatch: "26.22", previousPatch: false, platforms: [...GLOBAL_PLATFORMS] };

describe("the global builds' words", () => {
  it("name the three categories, Summoner's Rift first", () => {
    // Riot's own name for the mode, as the registration and the compliance texts write it (changed 30 Nov 2026 from "ARAM Mayhem").
    expect(Object.values(CATEGORY_LABELS)).toEqual(["Summoner's Rift", "Arena", "ARAM: Mayhem"]);
    expect(categoryChoiceLabel("Thresh")).toBe("Thresh's builds: game mode");
  });

  it("write the source line: a global sample, its games, all regions at Diamond and above, the patch", () => {
    expect(sourceWords(sample)).toBe("Global sample · 41,250 games · all regions, Diamond+ · patch 26.22");
    expect(sampleGamesWords({ categoryGames: 1 })).toBe("1 game");
    // The previous patch is said so in the line.
    expect(samplePatchWords({ patch: "26.21", currentPatch: "26.22", previousPatch: true })).toBe("patch 26.21 · not enough games on 26.22 yet");
    expect(sourceWords({ ...sample, patch: "26.21", previousPatch: true })).toBe("Global sample · 41,250 games · all regions, Diamond+ · patch 26.21 · not enough games on 26.22 yet");
  });

  // Added 30 Nov 2026 (review ops-4, privacy-all-regions-claim): the line said "all regions" whatever the regions counted.
  it("say all regions only when every supported region has games counted on the patch shown, and name the missing ones in the ⓘ", () => {
    expect(GLOBAL_PLATFORMS).toHaveLength(15);
    expect(whereWords(GLOBAL_PLATFORMS)).toBe("all regions, Diamond+");
    expect(sourceTip(GLOBAL_PLATFORMS)).toBe(SOURCE_TIP);
    const without = (...gone: string[]) => GLOBAL_PLATFORMS.filter((p) => !gone.includes(p));
    expect(whereWords(without("vn2"))).toBe("14 of 15 regions, Diamond+");
    expect(sourceWords({ ...sample, platforms: without("vn2", "oc1") })).toBe("Global sample · 41,250 games · 13 of 15 regions, Diamond+ · patch 26.22");
    expect(sourceTip(without("vn2", "oc1"))).toBe("Public matches of players at Diamond and above, none yet from OCE, VN, weighted by ladder size. A sample, not every game; the team's own games play no part.");
    expect(sourceTip(without("vn2", "oc1", "tr1"))).toBe("Public matches of players at Diamond and above in 12 of 15 regions, weighted by ladder size. A sample, not every game; the team's own games play no part.");
    expect(whereWords([])).toBe("0 of 15 regions, Diamond+");
    for (const t of [sourceTip(without("vn2")), sourceTip(without("vn2", "oc1")), sourceTip([])]) expect(words(t), t).toBeLessThanOrEqual(30);
  });

  it("say what the sample is in the source's ⓘ: high-elo players' matches, not every game, and the team's own games play no part", () => {
    expect(SOURCE_TIP).toMatch(/ranked ladders/);
    // The high-elo frame (the owner's request of 30 Nov 2026): players at Diamond and above, never every tier.
    expect(SOURCE_TIP).toMatch(/players at Diamond and above/);
    expect(SOURCE_TIP).toMatch(/every region's/);
    expect(SOURCE_TIP).not.toMatch(/every region and tier|every tier|all ranks/);
    expect(SOURCE_TIP).toMatch(/weighted by ladder size/);
    expect(SOURCE_TIP).toMatch(/not every game/);
    expect(SOURCE_TIP).toMatch(/the team's own games play no part/);
  });

  it("give the champion's games in a role, weighted, and the role's share", () => {
    expect(roleGamesWords("SUPPORT", 1234.4)).toBe("1,234 games as Support");
    expect(roleGamesWords(null, 1)).toBe("1 game");
    // A match weighs more for each of its players in the frame (changed 30 Nov 2026, review statistics-1: the weighting was said as ladder size alone; the frame's players, Diamond and above, since the high-elo frame).
    expect(roleGamesTip("Thresh", 1600, 1234)).toBe("1,600 of Thresh's games were seen. Weighted by ladder size and each match's players at Diamond and above, they count as 1,234 games: every share and threshold uses that.");
    expect(`Support ${"82%"}${ROLE_SHARE_SAID}`).toBe("Support 82% of the champion's games");
  });

  it("give each choice its share and games, and a win rate with its likely range", () => {
    expect(optionTip("page", { share: 0.56, games: 812 }, 1450)).toBe("56% of 1,450 games with a rune page played this rune page and stat shards (812 games, weighted).");
    expect(winWords(0.514)).toBe("51% won");
    expect(winTip(0.514, 812, { low: 0.48, high: 0.55 })).toBe("Won 51% of 812 games, likely 48–55%. A record of these games, not a forecast.");
    expect(winTip(0.5, 120, null)).toBe("Won 50% of 120 games. A record of these games, not a forecast.");
  });

  it("say what a part with nothing to name lacks", () => {
    expect(partEmptyWords("few", 41.6)).toBe("Too few games yet (42 games)");
    expect(partEmptyWords("varied", 300)).toBe("No common choice in 300 games");
  });

  it("put each state with nothing to show in one line", () => {
    expect(noneWords("rift")).toBe("Summoner's Rift builds are not collected yet");
    expect(noneWords("arena")).toBe("Arena builds are not collected yet");
    expect(noneTip("Nasus", "26.22")).toBe("No games of Nasus have been counted in the global sample on patch 26.22 or the one before.");
    expect(fewWords(41.7, "26.22")).toBe("Not enough games yet on patch 26.22 (42 of 100)");
    expect(fewTip("Cassiopeia", 41.7, "MID")).toBe("Builds show from 100 weighted games in one role. Cassiopeia has 42 as Mid in the global sample so far.");
    expect(fewTip("Garen", 12, null)).toBe("Builds show from 100 weighted games in one role. Garen has 12 in the global sample so far.");
    expect(MAYHEM_WORDS).toBe("ARAM: Mayhem builds aren't available, as Riot keeps these matches private.");
    expect(UNAVAILABLE_WORDS).toBe("Builds can't be loaded right now.");
    expect(ARENA_NO_WIN_RATES).toBe("No win rates: Riot does not allow them for Arena augments and items.");
  });

  // Added 30 Nov 2026 (review privacy-few-previous-patch): the previous patch's count read as the current patch's, with "yet" and "so far".
  it("say when the count of too few games is the previous patch's, and that the current one has fewer", () => {
    expect(fewWords(41.7, "26.21", "26.22")).toBe("Not enough games on patch 26.22 yet (previous patch 26.21: 42 of 100)");
    expect(fewWords(41.7, "26.22", "26.22")).toBe("Not enough games yet on patch 26.22 (42 of 100)");
    expect(fewTip("Cassiopeia", 41.7, "MID", "26.21")).toBe("Builds show from 100 weighted games in one role. Cassiopeia has 42 as Mid in the global sample on the previous patch, 26.21.");
    expect(fewTip("Cassiopeia", 41.7, "MID", "26.21")).not.toMatch(/so far/);
  });

  it("keep every ⓘ short and factual, with no advice and no team-source wording", () => {
    const tips = [
      SOURCE_TIP,
      SMALL_SAMPLE_TIP,
      MOST_COMMON_TIP,
      CLOSE_TIP,
      roleGamesTip("Kog'Maw", 123_456, 98_765),
      winTip(0.514, 12_345, { low: 0.481, high: 0.553 }),
      noneTip("Nunu & Willump", "26.22"),
      fewTip("Nunu & Willump", 99.4, "JUNGLE"),
      fewTip("Nunu & Willump", 99.4, "JUNGLE", "26.21"),
      sourceTip(GLOBAL_PLATFORMS.slice(2)),
      ...PARTS.map((p) => optionTip(p, { share: 0.333, games: 12_345 }, 23_456)),
    ];
    for (const t of tips) {
      expect(words(t), t).toBeLessThanOrEqual(30);
      expect(t, t).not.toMatch(REFUSED);
    }
    const lines = [sourceWords(sample), noneWords("rift"), fewWords(42, "26.22"), MAYHEM_WORDS, UNAVAILABLE_WORDS, ARENA_NO_WIN_RATES, ...Object.values(PART_LABELS), ...tips];
    for (const t of lines) expect(t, t).not.toMatch(TEAM_SOURCE);
  });

  it("label every part in sentence case", () => {
    for (const label of Object.values(PART_LABELS)) expect(label[0]).toBe(label[0]!.toUpperCase());
    expect(PART_LABELS.page).toBe("Runes");
    expect(PART_LABELS.build).toBe("Completed build");
  });
});
