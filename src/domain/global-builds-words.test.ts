import { describe, expect, it } from "vitest";
import {
  ALL_RANKS_LABEL,
  NOT_SPLIT_BY_RANK,
  NOT_SPLIT_TIP,
  NOT_SPLIT_WORDS,
  RANK_LABELS,
  RANK_OPTIONS,
  RIFT_SOURCE_TIP,
  SHOW_ALL_RANKS,
  rankChoiceLabel,
  rankTip,
  ARAM_ONLY,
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
  line ("Global sample · 163,630 games · all regions, all ranks · last 3 patches"), each ⓘ one idea in
  at most about 25 words (never more than 40, as tip-length.test.ts counts), plain statistics: no
  advice, no "best", a sample never called every game, and never a word that the builds come from
  the team's own games.
*/

/** Words as tip-length.test.ts counts them: whitespace-separated, each with a letter or a digit. */
const words = (t: string) => t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const REFUSED = /\b(timer|countdown|verified|tracked|tracking|best|should|recommend\w*|optimal|every game played|all games)\b/i;
/** The team builds' wording, retired on 30 Nov 2026: never in the global builds' words ("Master+" and "Ranked Solo/Duo" are the global sample's own since 1 Dec 2026: a rank group and Summoner's Rift's queue). */
const TEAM_SOURCE = /in the team's matches|team's (stored )?matches|Highest win rate/i;
const PARTS = Object.keys(PART_LABELS) as GlobalPartKey[];
const WINDOW = ["26.22", "26.21", "26.20"];
const sample = { categoryGames: 163_630, currentPatch: "26.22", patches: WINDOW, windowPatches: WINDOW, platforms: [...GLOBAL_PLATFORMS] };

describe("the global builds' words", () => {
  it("name the four categories, Summoner's Rift first, ARAM and ARAM: Mayhem as two modes", () => {
    // Riot's own name for the mode, as the registration and the compliance texts write it (changed 30 Nov 2026 from "ARAM Mayhem").
    // ARAM added 1 Dec 2026 (the owner's request: "Be sure to include ARAAM in the builds and runes not just mayhem"), beside ARAM: Mayhem.
    expect(Object.values(CATEGORY_LABELS)).toEqual(["Summoner's Rift", "Arena", "ARAM", "ARAM: Mayhem"]);
    expect(CATEGORY_LABELS.aram).not.toMatch(/Mayhem/);
    expect(categoryChoiceLabel("Thresh")).toBe("Thresh's builds: game mode");
    // ARAM's own line says which ARAM it counts, and that ARAM: Mayhem is not counted (private).
    expect(ARAM_ONLY).toBe("Howling Abyss ARAM only; ARAM: Mayhem is private and not counted.");
  });

  // Changed 1 Dec 2026 (the owner's request: every rank, the last 3 patches together): the line named one patch, the previous one said so, and "Diamond+".
  it("write the source line: a global sample, its games, all regions and ranks, the patches counted together", () => {
    expect(sourceWords(sample)).toBe("Global sample · 163,630 games · all regions, all ranks · last 3 patches");
    expect(sampleGamesWords({ categoryGames: 1 })).toBe("1 game");
    // The window's newest patches with games: "last 3 patches", or 2 (early in a season, or with the oldest not counted).
    expect(samplePatchWords({ patches: WINDOW.slice(0, 2), windowPatches: WINDOW, currentPatch: "26.22" })).toBe("last 2 patches");
    expect(samplePatchWords({ patches: ["27.2", "27.1"], windowPatches: ["27.2", "27.1"], currentPatch: "27.2" })).toBe("last 2 patches");
    // One patch, or patches that are not the newest: named, older first.
    expect(samplePatchWords({ patches: ["27.1"], windowPatches: ["27.1"], currentPatch: "27.1" })).toBe("patch 27.1");
    expect(samplePatchWords({ patches: ["26.21"], windowPatches: WINDOW, currentPatch: "26.22" })).toBe("patch 26.21");
    expect(samplePatchWords({ patches: ["26.22", "26.20"], windowPatches: WINDOW, currentPatch: "26.22" })).toBe("patches 26.20 and 26.22");
    expect(samplePatchWords({ patches: ["26.21", "26.20"], windowPatches: WINDOW, currentPatch: "26.22" })).toBe("patches 26.20 and 26.21");
    // No totals at all (the collection writes them with every window): the window, never one patch claimed.
    expect(samplePatchWords({ patches: [], windowPatches: WINDOW, currentPatch: "26.22" })).toBe("last 3 patches");
    expect(samplePatchWords({ patches: [], windowPatches: ["27.1"], currentPatch: "27.1" })).toBe("patch 27.1");
    expect(sourceWords({ ...sample, categoryGames: 1, patches: ["26.21"] })).toBe("Global sample · 1 game · all regions, all ranks · patch 26.21");
  });

  // Added 30 Nov 2026 (review ops-4, privacy-all-regions-claim): the line said "all regions" whatever the regions counted.
  it("say all regions only when every supported region has games counted in the window, and name the missing ones in the ⓘ", () => {
    expect(GLOBAL_PLATFORMS).toHaveLength(15);
    expect(whereWords(GLOBAL_PLATFORMS)).toBe("all regions, all ranks");
    expect(sourceTip(GLOBAL_PLATFORMS)).toBe(SOURCE_TIP);
    const without = (...gone: string[]) => GLOBAL_PLATFORMS.filter((p) => !gone.includes(p));
    expect(whereWords(without("vn2"))).toBe("14 of 15 regions, all ranks");
    expect(sourceWords({ ...sample, platforms: without("vn2", "oc1") })).toBe("Global sample · 163,630 games · 13 of 15 regions, all ranks · last 3 patches");
    expect(sourceTip(without("vn2", "oc1"))).toBe("Public matches from the ranked ladders of every tier, none yet from OCE, VN, weighted by ladder size. A sample, not every game; the team's own games play no part.");
    expect(sourceTip(without("vn2", "oc1", "tr1"))).toBe("Public matches from the ranked ladders of 12 of 15 regions, every tier, weighted by ladder size. A sample, not every game; the team's own games play no part.");
    expect(whereWords([])).toBe("0 of 15 regions, all ranks");
    for (const t of [sourceTip(without("vn2")), sourceTip(without("vn2", "oc1")), sourceTip([])]) expect(words(t), t).toBeLessThanOrEqual(30);
  });

  it("say what the sample is in the source's ⓘ: players of every rank on every region's ranked ladders, not every game, and the team's own games play no part", () => {
    expect(SOURCE_TIP).toMatch(/ranked ladders/);
    // Every rank (the owner's request of 1 Dec 2026; Diamond and above from 30 Nov), never "all players": unranked players are no frame of the sample.
    expect(SOURCE_TIP).toMatch(/ranked ladders of every region and tier/);
    expect(SOURCE_TIP).not.toMatch(/Diamond|all players|every player/);
    expect(SOURCE_TIP).toMatch(/weighted by ladder size/);
    expect(SOURCE_TIP).toMatch(/not every game/);
    expect(SOURCE_TIP).toMatch(/the team's own games play no part/);
  });

  it("give the champion's games in a role, weighted, and the role's share", () => {
    expect(roleGamesWords("SUPPORT", 1234.4)).toBe("1,234 games as Support");
    expect(roleGamesWords(null, 1)).toBe("1 game");
    // A match weighs more for each of its ranked players (changed 30 Nov 2026, review statistics-1: the weighting was said as ladder size alone; "players at Diamond and above" from 30 Nov to 1 Dec).
    expect(roleGamesTip("Thresh", 3700, 2851)).toBe("3,700 of Thresh's games were seen. Weighted by ladder size and each match's ranked players, they count as 2,851 games: every share and threshold uses that.");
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

  it("put each state with nothing to show in one line, over the window", () => {
    expect(noneWords("rift")).toBe("Summoner's Rift builds are not collected yet");
    expect(noneWords("arena")).toBe("Arena builds are not collected yet");
    expect(noneWords("aram")).toBe("ARAM builds are not collected yet");
    expect(noneTip("Nasus", WINDOW)).toBe("No games of Nasus have been counted in the global sample on patches 26.20 to 26.22.");
    expect(noneTip("Nasus", ["27.2", "27.1"])).toBe("No games of Nasus have been counted in the global sample on patches 27.1 and 27.2.");
    expect(noneTip("Nasus", ["27.1"])).toBe("No games of Nasus have been counted in the global sample on patch 27.1.");
    expect(fewWords(41.7, WINDOW)).toBe("Not enough games yet in the last 3 patches (42 of 100)");
    expect(fewWords(41.7, ["27.2", "27.1"])).toBe("Not enough games yet in the last 2 patches (42 of 100)");
    expect(fewWords(41.7, ["27.1"])).toBe("Not enough games yet on patch 27.1 (42 of 100)");
    expect(fewTip("Cassiopeia", 41.7, "MID", WINDOW)).toBe("Builds show from 100 weighted games in one role. Cassiopeia has 42 as Mid in the global sample over the last 3 patches.");
    // Arena and ARAM have no roles (changed 1 Dec 2026: their tip said "in one role").
    expect(fewTip("Garen", 12, null, ["27.1"])).toBe("Builds show from 100 weighted games. Garen has 12 in the global sample on patch 27.1.");
    expect(fewTip("Garen", 41.7, null, WINDOW)).toBe("Builds show from 100 weighted games. Garen has 42 in the global sample over the last 3 patches.");
    expect(MAYHEM_WORDS).toBe("ARAM: Mayhem builds aren't available, as Riot keeps these matches private.");
    expect(UNAVAILABLE_WORDS).toBe("Builds can't be loaded right now.");
    expect(ARENA_NO_WIN_RATES).toBe("No win rates: Riot does not allow them for Arena augments and items.");
  });

  // Added 1 Dec 2026 (the owner's request: "Ensure players can distinguish between rank-specific and global statistics, with appropriate sample sizes and clear indications when there is insufficient data").
  it("write Summoner's Rift's line with its queue and the rank group shown, and say what a rank group is", () => {
    expect(sourceWords({ ...sample, rank: null }, "rift")).toBe("Ranked Solo/Duo sample · 163,630 games · all regions · All ranks · last 3 patches");
    expect(sourceWords({ ...sample, categoryGames: 62_179, rank: "gold-platinum" }, "rift")).toBe("Ranked Solo/Duo sample · 62,179 games · all regions · Gold–Platinum · last 3 patches");
    expect(whereWords(GLOBAL_PLATFORMS, "rift")).toBe("all regions");
    expect(whereWords(GLOBAL_PLATFORMS.slice(2), "rift")).toBe("13 of 15 regions");
    expect(sourceTip(GLOBAL_PLATFORMS, "rift")).toBe(RIFT_SOURCE_TIP);
    expect(RIFT_SOURCE_TIP).toBe("Ranked Solo/Duo games of players on the ranked ladders of every region and tier, weighted by ladder size. A sample, not every game; the team's own games play no part.");
    // A rank group's ⓘ says whose games (fix round of 1 Dec 2026: it said "every region and tier" for a group too).
    expect(sourceTip(GLOBAL_PLATFORMS, "rift", "gold-platinum")).toBe("Ranked Solo/Duo games of Gold and Platinum players on every region's ladders, weighted by ladder size. A sample, not every game; the team's own games play no part.");
    expect(sourceTip(GLOBAL_PLATFORMS.filter((p) => p !== "oc1"), "rift", "master-plus")).toBe("Ranked Solo/Duo games of Master, Grandmaster and Challenger players on the ladders, none yet from OCE, weighted by ladder size. A sample, not every game; the team's own games play no part.");
    expect(sourceTip(GLOBAL_PLATFORMS.slice(3), "rift", "iron-silver")).toBe("Ranked Solo/Duo games of Iron, Bronze and Silver players on 12 of 15 regions' ladders, weighted by ladder size. A sample, not every game; the team's own games play no part.");
    expect(sourceTip(GLOBAL_PLATFORMS, "rift", null)).toBe(RIFT_SOURCE_TIP);
    for (const g of ["iron-silver", "gold-platinum", "emerald-diamond", "master-plus"] as const)
      for (const p of [GLOBAL_PLATFORMS, GLOBAL_PLATFORMS.slice(2), GLOBAL_PLATFORMS.slice(4)]) {
        const t = sourceTip(p, "rift", g);
        expect(t).not.toMatch(/every region and tier|every tier/);
        expect(words(t), t).toBeLessThanOrEqual(36);
      }
    expect(sourceTip(GLOBAL_PLATFORMS.filter((p) => p !== "oc1"), "rift")).toBe("Ranked Solo/Duo games from the ladders of every tier, none yet from OCE, weighted by ladder size. A sample, not every game; the team's own games play no part.");
    // The control: All ranks first, then the four groups, lowest first.
    expect(RANK_OPTIONS.map((o) => o.label)).toEqual([ALL_RANKS_LABEL, "Iron–Silver", "Gold–Platinum", "Emerald–Diamond", "Master+"]);
    expect(RANK_OPTIONS.map((o) => o.value)).toEqual(["all", "iron-silver", "gold-platinum", "emerald-diamond", "master-plus"]);
    expect(rankChoiceLabel("Thresh")).toBe("Thresh's builds: rank");
    expect(rankTip("gold-platinum")).toBe("Games of Gold and Platinum players in every region. A game counts toward the rank group of the player it was found through, so games near a group's edge are shared with the next.");
    expect(rankTip("master-plus")).toMatch(/^Games of Master, Grandmaster and Challenger players in every region\./);
    expect(rankTip(null)).toBe("Games of players of every rank in every region: the four rank groups added up.");
    // The champion's games in the group shown; the group's not-enough line with its way back.
    expect(roleGamesWords("SUPPORT", 1234.4, "gold-platinum")).toBe("1,234 Gold–Platinum games as Support");
    expect(roleGamesWords("SUPPORT", 1, "master-plus")).toBe("1 Master+ game as Support");
    expect(roleGamesWords("SUPPORT", 1234.4, null)).toBe("1,234 games as Support");
    expect(fewWords(41.7, WINDOW, "gold-platinum")).toBe("Not enough Gold–Platinum games yet in the last 3 patches (42 of 100)");
    expect(fewTip("Ahri", 41.7, "MID", WINDOW, "gold-platinum")).toBe("Builds show from 100 weighted games in one role. Ahri has 42 as Mid in Gold–Platinum games over the last 3 patches.");
    expect(SHOW_ALL_RANKS).toBe("Show all ranks");
    // ARAM and Arena: not split, and why.
    expect(NOT_SPLIT_BY_RANK).toBe("Not split by rank: their matchmaking does not follow ranked tiers.");
    // Compare: its first words, the rest behind an ⓘ.
    expect(`${NOT_SPLIT_WORDS}: ${NOT_SPLIT_TIP[0]!.toLowerCase()}${NOT_SPLIT_TIP.slice(1)}`).toBe(NOT_SPLIT_BY_RANK);
    // Summoner's Rift's games weigh by ladder size alone (Ranked Solo/Duo: every player is ranked); ARAM's and Arena's by their ranked players too.
    expect(roleGamesTip("Thresh", 3700, 2851, "rift")).toBe("3,700 of Thresh's games were seen. Weighted by ladder size, they count as 2,851 games: every share and threshold uses that.");
    expect(roleGamesTip("Jinx", 3700, 2851, "aram")).toMatch(/Weighted by ladder size and each match's ranked players/);
    for (const label of Object.values(RANK_LABELS)) expect(label).not.toMatch(/\s/);
    // The group tips are the longest ⓘ of the section (the owner's wording), within the hard limit.
    for (const g of ["iron-silver", "gold-platinum", "emerald-diamond", "master-plus"] as const) {
      expect(words(rankTip(g)), g).toBeLessThanOrEqual(36);
      expect(rankTip(g)).not.toMatch(REFUSED);
    }
  });

  it("keep every ⓘ short and factual, with no advice and no team-source wording", () => {
    const tips = [
      SOURCE_TIP,
      SMALL_SAMPLE_TIP,
      MOST_COMMON_TIP,
      CLOSE_TIP,
      roleGamesTip("Kog'Maw", 123_456, 98_765),
      winTip(0.514, 12_345, { low: 0.481, high: 0.553 }),
      noneTip("Nunu & Willump", WINDOW),
      fewTip("Nunu & Willump", 99.4, "JUNGLE", WINDOW),
      fewTip("Nunu & Willump", 99.4, "JUNGLE", ["27.1"]),
      sourceTip(GLOBAL_PLATFORMS.slice(2)),
      sourceTip(GLOBAL_PLATFORMS.slice(2), "rift"),
      RIFT_SOURCE_TIP,
      rankTip(null),
      roleGamesTip("Kog'Maw", 123_456, 98_765, "rift"),
      fewTip("Nunu & Willump", 99.4, "JUNGLE", WINDOW, "emerald-diamond"),
      ...PARTS.map((p) => optionTip(p, { share: 0.333, games: 12_345 }, 23_456)),
    ];
    for (const t of tips) {
      expect(words(t), t).toBeLessThanOrEqual(30);
      expect(t, t).not.toMatch(REFUSED);
    }
    for (const t of [ARAM_ONLY, MAYHEM_WORDS, NOT_SPLIT_BY_RANK]) expect(words(t), t).toBeLessThanOrEqual(30);
    const lines = [sourceWords(sample), noneWords("rift"), noneWords("aram"), fewWords(42, WINDOW), MAYHEM_WORDS, UNAVAILABLE_WORDS, ARENA_NO_WIN_RATES, ARAM_ONLY, ...Object.values(PART_LABELS), ...tips];
    for (const t of lines) expect(t, t).not.toMatch(TEAM_SOURCE);
  });

  it("label every part in sentence case", () => {
    for (const label of Object.values(PART_LABELS)) expect(label[0]).toBe(label[0]!.toUpperCase());
    expect(PART_LABELS.page).toBe("Runes");
    expect(PART_LABELS.build).toBe("Completed build");
  });
});
