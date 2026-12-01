import { describe, expect, it } from "vitest";
import { championLookupVerdicts, hasted, rangeProblems, type AbilityRangeRead, type ChampionLookupRead, type ChampionWindowRead } from "../../../scripts/champion-lookup-facts.mjs";

/* The Production check's Champions facts (Champion Intel until 1 Dec 2026) (scripts/champion-lookup-facts.mjs), on states handed in. */

/** Ahri's rows as the reviewed table shows them at 16.23.1: Q and E Riot's numbers, W cast on herself, R none. */
const RANGES: AbilityRangeRead[] = [
  { slot: "P", status: "none", kind: null, values: [], ranks: Number.NaN, shown: [], text: "" },
  { slot: "Q", status: "shown", kind: "reach", values: [970, 970, 970, 970, 970], ranks: 5, shown: [970], text: "Range 970" },
  { slot: "W", status: "self", kind: null, values: [], ranks: Number.NaN, shown: [], text: "" },
  { slot: "E", status: "shown", kind: "reach", values: [975, 975, 975, 975, 975], ranks: 5, shown: [975], text: "Range 975" },
  { slot: "R", status: "none", kind: null, values: [], ranks: Number.NaN, shown: [], text: "" },
];
/** Jinx's: W a reach, R "Global". */
const JINX_RANGES: AbilityRangeRead[] = [
  { slot: "P", status: "none", kind: null, values: [], ranks: Number.NaN, shown: [], text: "" },
  { slot: "Q", status: "none", kind: null, values: [], ranks: Number.NaN, shown: [], text: "" },
  { slot: "W", status: "shown", kind: "reach", values: [1450, 1450, 1450, 1450, 1450], ranks: 5, shown: [1450], text: "Range 1,450" },
  { slot: "E", status: "none", kind: null, values: [], ranks: Number.NaN, shown: [], text: "" },
  { slot: "R", status: "shown", kind: "global", values: [], ranks: 3, shown: [], text: "Global" },
];
const AT: ChampionLookupRead = {
  size: "1440x900",
  innerHeight: 900,
  scrollHeight: 900,
  heading: "Champions",
  champion: "Ahri",
  name: "Ahri",
  source: "Riot Data Dragon 16.23.1 · patch 26.23",
  slots: "PQWER",
  complete: 5,
  haste: 0,
  qKind: "per-rank",
  qBase: [7, 7, 7, 7, 7],
  qHasted: [],
  qOpen: false,
  qDescription: 0,
  passiveKind: "passive-not-in-ddragon",
  passiveDash: "—",
  passive: "No cooldown in Riot's data—",
  passiveHasted: false,
  rule: "iCooldowns at a haste use Riot's rule: base × 100 / (100 + haste), only where Riot's data gives one. Ultimate haste isn't counted.",
  limit: "AbilitiesiMechanics are named from the words of Riot's descriptions. Riot's data has no damage values or scaling, and no cooldown for passives (—).",
  range: "550",
  mechanics: 7,
  slotKeys: "PQWER",
  namesCut: 0,
  lastBottom: 460,
  hasteBottom: 130,
  panels: 1,
  sideBySide: false,
  rowsLevel: false,
  scrollers: 0,
  timerWords: false,
  url: "/lookup?champion=Ahri",
  secondChampion: null,
  // Collection off (the default fixture): Summoner's Rift's line, the four categories offered.
  buildsStatus: "none",
  buildsCategory: "rift",
  buildsCategories: "rift,arena,aram,mayhem",
  buildsAddressBuild: false,
  buildsLine: "",
  buildsState: "Summoner's Rift builds are not collected yet",
  buildsTeamWords: false,
  buildsParts: [],
  buildsLevel: null,
  buildsIdentity: false,
  abilityRanges: RANGES,
  abilityRanges2: [],
};
const WIDE: ChampionLookupRead = { ...AT, size: "1920x1080", innerHeight: 1080, scrollHeight: 1080 };
const HASTED: ChampionLookupRead = { ...AT, haste: 20, qHasted: [5.83, 5.83, 5.83, 5.83, 5.83], qOpen: true, qDescription: 120, url: "/lookup?champion=Ahri&haste=20" };
const DUAL: ChampionLookupRead = { ...AT, panels: 2, sideBySide: true, rowsLevel: true, slotKeys: "PQWER", lastBottom: 690, url: "/lookup?champion=Ahri&haste=20&champion2=Jinx", secondChampion: "Jinx", buildsLevel: true, abilityRanges2: JINX_RANGES };
const SWAPPED: ChampionLookupRead = { ...DUAL, champion: "Jinx", secondChampion: "Ahri", url: "/lookup?champion=Jinx&champion2=Ahri&haste2=20" };
const REMOVED: ChampionLookupRead = { ...AT, haste: 20, url: "/lookup?champion=Ahri&haste=20" };
const ALL: ChampionWindowRead = { open: true, shown: 173, counted: 173, first: "Aatrox", found: "" };
const SEARCH: ChampionWindowRead = { open: true, shown: 1, counted: 173, first: "Ahri", found: "1 champion found" };
// Matchup Intel's old address since 1 Dec 2026: Compare with both champions and no lane (27 Nov to 1 Dec it carried the lane).
const LEGACY = { url: "/lookup?champion=Riven&champion2=Mordekaiser", champion: "Riven", secondChampion: "Mordekaiser", heading: "Champions" };
const run = (over: Partial<Parameters<typeof championLookupVerdicts>[0]> = {}) => championLookupVerdicts({ kind: "desktop", champion: "Ahri", at: AT, wide: WIDE, hastedRead: HASTED, all: ALL, search: SEARCH, dual: DUAL, swapped: SWAPPED, removed: REMOVED, legacy: LEGACY, healthPatch: "16.23", healthGlobalBuilds: "off", ...over });
const failed = (over: Partial<Parameters<typeof championLookupVerdicts>[0]> = {}) => run(over).filter((v) => v.status === "FAIL").map((v) => v.name);

describe("Champions' Production check facts", () => {
  it("pass the page as it should be, every fact", () => {
    const v = run();
    expect(v.filter((x) => x.status !== "PASS")).toEqual([]);
    expect(v.length).toBeGreaterThanOrEqual(22);
  });

  it("hold the haste to Riot's rule on an ordinary ability", () => {
    expect(hasted(7, 20)).toBe(5.83);
    expect(failed({ hastedRead: { ...HASTED, qHasted: [5.8, 5.8, 5.8, 5.8, 5.8] } })).toHaveLength(1);
    expect(failed({ hastedRead: { ...HASTED, url: "/lookup?champion=Ahri" } })).toHaveLength(1);
    // A passive that gets a hasted line, or shows a number instead of its dash, fails its own fact.
    const passiveFact = "desktop: the passive shows a quiet dash for the cooldown Riot's data does not give (said in words to a screen reader), and gets no haste";
    expect(failed({ hastedRead: { ...HASTED, passiveHasted: true } })).toEqual([passiveFact]);
    expect(failed({ at: { ...AT, passiveDash: "" } })).toEqual([passiveFact]);
    expect(failed({ at: { ...AT, passiveKind: "per-rank" } })).toEqual([passiveFact]);
  });

  it("fail a page whose essentials leave the screen or scroll inside, a short roster, a missed search, and an old link that lands elsewhere", () => {
    expect(failed({ at: { ...AT, lastBottom: 940 } })).toHaveLength(1);
    expect(failed({ at: { ...AT, scrollers: 1 } })).toHaveLength(1);
    expect(failed({ hastedRead: { ...HASTED, qOpen: false } })).toHaveLength(1);
    expect(failed({ wide: { ...WIDE, scrollHeight: 1200 } })).toHaveLength(1);
    expect(failed({ all: { ...ALL, shown: 20 } })).toHaveLength(1);
    // A desktop window's paged grid (28 Nov 2026): every champion in its region, a whole page drawn, pages holding them all.
    expect(failed({ all: { ...ALL, drawn: 33, paged: { per: 33, pages: 6, page: 1 } } })).toEqual([]);
    expect(failed({ all: { ...ALL, drawn: 20, paged: { per: 33, pages: 6, page: 1 } } })).toHaveLength(1);
    expect(failed({ all: { ...ALL, drawn: 33, paged: { per: 33, pages: 5, page: 1 } } })).toHaveLength(1);
    expect(failed({ search: { ...SEARCH, first: "Zed" } })).toHaveLength(1);
    expect(failed({ legacy: { ...LEGACY, url: "/lookup?champion=Riven", champion: "Riven", secondChampion: null } })).toHaveLength(1);
    expect(failed({ legacy: { ...LEGACY, url: "/lookup?champion=Mordekaiser", champion: "Mordekaiser", secondChampion: null } })).toHaveLength(1);
    // The lane is no longer carried: an address that still has it fails.
    expect(failed({ legacy: { ...LEGACY, url: "/lookup?champion=Riven&champion2=Mordekaiser&lane=TOP" } })).toHaveLength(1);
    // Read before React revealed the page (27 Nov 2026): both champions in the hidden block, no heading in main; the detail says so.
    expect(failed({ legacy: { ...LEGACY, heading: "" } })).toHaveLength(1);
    const unrevealed = run({ legacy: { ...LEGACY, heading: "" } }).find((v) => v.status === "FAIL");
    expect(unrevealed?.detail).toMatchObject({ second: "Mordekaiser", heading: "" });
    expect(failed({ at: { ...AT, timerWords: true } })).toHaveLength(1);
  });

  it("hold two champions side by side, both in the address, each one's rows on the screen and level with the other's; judge them only when read", () => {
    expect(failed({ dual: { ...DUAL, sideBySide: false } })).toHaveLength(1);
    expect(failed({ dual: { ...DUAL, lastBottom: 950 } })).toHaveLength(1);
    expect(failed({ dual: { ...DUAL, url: "/lookup?champion=Ahri" } })).toHaveLength(1);
    expect(failed({ dual: { ...DUAL, rowsLevel: false } })).toEqual(["desktop: Compare is one aligned board: each ability's row of the two champions level, the names whole, nothing scrolling inside"]);
    expect(failed({ dual: { ...DUAL, namesCut: 1 } })).toHaveLength(1);
    expect(run({ dual: undefined }).some((v) => v.name.includes("sits beside the first") || v.name.includes("aligned board"))).toBe(false);
  });

  it("hold Swap to exchanging the champions with their hastes, and the first column's ✕ to leaving the second alone; judge them only when read", () => {
    expect(failed({ swapped: { ...SWAPPED, url: "/lookup?champion=Jinx&champion2=Ahri" } })).toEqual(["desktop: Swap exchanges the two champions, each with its own haste, in the address"]);
    expect(failed({ swapped: { ...SWAPPED, champion: "Ahri", secondChampion: "Jinx" } })).toHaveLength(1);
    expect(failed({ removed: { ...REMOVED, panels: 2 } })).toEqual(["desktop: ✕ on the first column leaves the second champion alone, as the first, its haste with it"]);
    expect(failed({ removed: { ...REMOVED, url: "/lookup?champion=Ahri" } })).toHaveLength(1);
    expect(run({ swapped: undefined, removed: undefined }).some((v) => v.name.includes("Swap exchanges") || v.name.includes("✕ on the first column leaves"))).toBe(false);
  });

  it("name the step of Compare that did not finish, judge it on what the page showed, and never judge the steps after it", () => {
    const steps = "desktop: Compare, Swap and ✕ on the first column each finished (a step that did not is named; the steps after it are not judged)";
    const swapFact = "desktop: Swap exchanges the two champions, each with its own haste, in the address";
    const removeFact = "desktop: ✕ on the first column leaves the second champion alone, as the first, its haste with it";
    expect(run().find((v) => v.name === steps)?.status).toBe("PASS");
    // Compare never opened: the page is Ahri alone, at the very address ✕ would have left. Read as Compare's step (fails); Swap and ✕ not judged, never a PASS for a ✕ never pressed.
    const neverCompared = run({ dual: { ...REMOVED }, swapped: undefined, removed: undefined, stopped: "compare" });
    expect(neverCompared.find((v) => v.name === steps)).toMatchObject({ status: "FAIL", detail: { stopped: "compare" } });
    expect(neverCompared.some((v) => v.name === swapFact || v.name === removeFact)).toBe(false);
    expect(neverCompared.filter((v) => v.status === "FAIL").map((v) => v.name)).toContain("desktop: a second champion sits beside the first at 1440 × 900, both in the address, the five abilities of each on the screen");
    // Swap did not finish: Swap's own fact fails on the unswapped page; ✕ is not judged (no FAIL charged to it).
    const swapStuck = run({ swapped: { ...DUAL }, removed: undefined, stopped: "swap" });
    expect(swapStuck.filter((v) => v.status === "FAIL").map((v) => v.name).sort()).toEqual([steps, swapFact].sort());
    expect(swapStuck.some((v) => v.name === removeFact)).toBe(false);
    // ✕ did not finish: its own fact on the page as it was.
    expect(failed({ removed: { ...SWAPPED }, stopped: "remove" }).sort()).toEqual([steps, removeFact].sort());
  });

  it("hold the champion's name whole and the haste rule and Riot's limits in their ⓘ", () => {
    expect(failed({ at: { ...AT, namesCut: 1 } })).toEqual(["desktop: the champion's name is whole, on one line, at 1440 × 900 and 1920 × 1080"]);
    expect(failed({ wide: { ...WIDE, namesCut: 1 } })).toHaveLength(1);
    expect(failed({ at: { ...AT, limit: "Abilities" } })).toHaveLength(1);
    expect(failed({ at: { ...AT, rule: "" } })).toHaveLength(1);
    expect(failed({ at: { ...AT, slotKeys: "QWER" } })).toEqual(["desktop: each ability's slot key is a tile of its own, P to R"]);
  });

  it("hold the builds to every account's view and to /api/health's flag: off, the not-collected line; on, the builds or one line; four categories; no team words; never a player's identity", () => {
    const shown = "desktop: the builds and runes are shown to every signed-in account: the builds, or one line saying why there are none";
    const categories = "desktop: the builds offer Summoner's Rift, Arena, ARAM and ARAM: Mayhem, opening on Summoner's Rift with no build= in the address";
    const team = "desktop: no word of the team's games, of Master+ or of the team's queues in the builds";
    const off = "desktop: /api/health says the global builds' collection is off, and Ahri's builds say they are not collected yet, in one line";
    const line = "desktop: the builds' source line says a global sample, its games, all regions and ranks and the patches counted together (the last 3), its current patch the game's";
    const parts = "desktop: each part of the builds shows up to three choices as icons, or says why there are none";
    const one = "desktop: the builds' one line says why there are none: not collected yet, or not enough games yet with the count";
    const identity = "desktop: the builds name no player: no Riot ID or account id in them, one champion or two";
    const level = "desktop: Compare: each champion's builds on one row after R, level in both columns";
    for (const name of [shown, categories, team, off, identity, level]) expect(run().find((v) => v.name === name)?.status, name).toBe("PASS");
    // Off: the not-collected line, never builds.
    expect(failed({ at: { ...AT, buildsState: "Not enough games yet in the last 3 patches (42 of 100)", buildsStatus: "few" } })).toEqual([off]);
    expect(failed({ at: { ...AT, buildsStatus: "shown", buildsState: "", buildsLine: "Global sample · 163,630 games · all regions, all ranks · last 3 patches", buildsCurrentPatch: "26.23" } })).toEqual([off]);
    // The four categories (ARAM since 1 Dec 2026), Summoner's Rift first and chosen, no build= in the address.
    expect(failed({ at: { ...AT, buildsCategories: "rift,arena" } })).toEqual([categories]);
    expect(failed({ at: { ...AT, buildsCategories: "rift,arena,mayhem" } })).toEqual([categories]);
    expect(failed({ at: { ...AT, buildsCategory: "arena" } })).toEqual([categories]);
    expect(failed({ at: { ...AT, buildsAddressBuild: true } })).toEqual([categories]);
    // The team builds' words, in one champion's builds or in Compare's.
    expect(failed({ at: { ...AT, buildsTeamWords: true } })).toEqual([team]);
    expect(failed({ dual: { ...DUAL, buildsTeamWords: true } })).toEqual([team]);
    // No section, or one that could not be read.
    expect(failed({ at: { ...AT, buildsStatus: null } })).toEqual([shown]);
    expect(failed({ at: { ...AT, buildsStatus: "unavailable" } })).toContain(shown);
    // On: the builds with their source line and every part, or one line.
    const SHOWN = {
      ...AT,
      buildsStatus: "shown",
      buildsState: "",
      buildsLine: "Global sample · 163,630 games · all regions, all ranks · last 3 patches",
      buildsCurrentPatch: "26.23",
      buildsParts: ["page", "spells", "skills", "start", "boots", "core", "build", "item4", "item5", "item6"].map((part) => ({ part, status: "shown", options: 2, pictures: part === "skills" ? 0 : 3 })),
    };
    expect(failed({ healthGlobalBuilds: "on", at: SHOWN, dual: { ...DUAL, buildsStatus: SHOWN.buildsStatus, buildsState: SHOWN.buildsState, buildsLine: SHOWN.buildsLine, buildsParts: SHOWN.buildsParts } })).toEqual([]);
    for (const name of [line, parts]) expect(run({ healthGlobalBuilds: "on", at: SHOWN }).find((v) => v.name === name)?.status, name).toBe("PASS");
    // Fewer patches with games (early in a season, or one named) still say which; the window's current patch must be the game's.
    expect(failed({ healthGlobalBuilds: "on", at: { ...SHOWN, buildsLine: "Global sample · 104,730 games · all regions, all ranks · last 2 patches" } })).toEqual([]);
    expect(failed({ healthGlobalBuilds: "on", at: { ...SHOWN, buildsLine: "Global sample · 63,480 games · 12 of 15 regions, all ranks · patch 26.22" } })).toEqual([]);
    expect(failed({ healthGlobalBuilds: "on", at: { ...SHOWN, buildsCurrentPatch: "26.22" } })).toEqual([line]);
    // The high-elo frame's line (30 Nov to 1 Dec 2026) and the previous patch said so are no longer the page's.
    expect(failed({ healthGlobalBuilds: "on", at: { ...SHOWN, buildsLine: "Global sample · 63,480 games · all regions, Diamond+ · patch 26.22 · not enough games on 26.23 yet" } })).toEqual([line]);
    expect(failed({ healthGlobalBuilds: "on", at: { ...SHOWN, buildsLine: "Global sample · 63,480 games · all regions and ranks · patch 26.23" } })).toEqual([line]);
    expect(failed({ healthGlobalBuilds: "on", at: { ...SHOWN, buildsLine: "From 143 games in the team's matches · patch 26.23 · all ranks" } })).toEqual([line]);
    // A part with more than three choices, no icons, choices where it says none, or missing.
    expect(failed({ healthGlobalBuilds: "on", at: { ...SHOWN, buildsParts: SHOWN.buildsParts.map((r) => (r.part === "page" ? { ...r, options: 4 } : r)) } })).toEqual([parts]);
    expect(failed({ healthGlobalBuilds: "on", at: { ...SHOWN, buildsParts: SHOWN.buildsParts.map((r) => (r.part === "spells" ? { ...r, pictures: 0 } : r)) } })).toEqual([parts]);
    expect(failed({ healthGlobalBuilds: "on", at: { ...SHOWN, buildsParts: SHOWN.buildsParts.map((r) => (r.part === "core" ? { ...r, status: "few" } : r)) } })).toEqual([parts]);
    expect(failed({ healthGlobalBuilds: "on", at: { ...SHOWN, buildsParts: SHOWN.buildsParts.filter((r) => r.part !== "item6") } })).toEqual([parts]);
    // On, without builds for this champion yet: one line, with the count where there are a few.
    expect(failed({ healthGlobalBuilds: "on" })).toEqual([]);
    expect(run({ healthGlobalBuilds: "on" }).find((v) => v.name === one)?.status).toBe("PASS");
    expect(failed({ healthGlobalBuilds: "on", at: { ...AT, buildsStatus: "few", buildsState: "Not enough games yet in the last 3 patches (42 of 100)" } })).toEqual([]);
    expect(failed({ healthGlobalBuilds: "on", at: { ...AT, buildsStatus: "few", buildsState: "Not enough games yet on patch 27.1 (42 of 100)" } })).toEqual([]);
    expect(failed({ healthGlobalBuilds: "on", at: { ...AT, buildsStatus: "few", buildsState: "Not enough Ranked Solo/Duo games on patch 26.23 in the team's matches yet" } })).toEqual([one]);
    // A deployment from before the flag: a warning, nothing judged.
    expect(run({ healthGlobalBuilds: null }).find((v) => v.name.includes("does not say whether"))?.status).toBe("WARN");
    // Never a player's identity, in one champion's builds or in Compare's.
    expect(failed({ at: { ...AT, buildsIdentity: true } })).toEqual([identity]);
    expect(failed({ dual: { ...DUAL, buildsIdentity: true } })).toEqual([identity]);
    // Compare's two builds rows level, judged only with two.
    expect(failed({ dual: { ...DUAL, buildsLevel: false } })).toEqual([level]);
    expect(run({ dual: { ...DUAL, buildsLevel: null } }).some((v) => v.name === level)).toBe(false);
  });

  it("compare the patch with /api/health's, and accept the line that says the game is ahead", () => {
    // The abilities' patch against it (the builds' source line is judged against it only where builds show: above).
    expect(failed({ healthPatch: "16.24" })).toHaveLength(1);
    expect(failed({ healthPatch: "16.24", at: { ...AT, source: "Riot Data Dragon 16.23.1 · patch 26.23 · the game is on patch 26.24" } })).toEqual([]);
    expect(run({ healthPatch: undefined, healthGlobalBuilds: undefined }).some((v) => v.name.includes("/api/health"))).toBe(false);
  });

  it("hold the ranges to the reviewed rule: Riot's numbers as shown, never on the passive, never a placeholder, only \"Range\" or \"Global\"; in Compare each column's own", () => {
    const rule = "desktop: Ahri's ranges keep the reviewed rule: none on the passive, only Riot's numbers as \"Range 970\" (never a placeholder, one per rank where they differ) or \"Global\"";
    const fromTable = "desktop: Ahri's ranges come from the reviewed table: some shown, the rest hidden since a change or not shown";
    const compare = "desktop: Compare: each column's ranges keep the reviewed rule, its own champion's, with no word comparing them";
    for (const name of [rule, fromTable, compare]) expect(run().find((v) => v.name === name)?.status, name).toBe("PASS");
    const withRow = (slot: string, over: Partial<AbilityRangeRead>) => ({ at: { ...AT, abilityRanges: RANGES.map((r) => (r.slot === slot ? { ...r, ...over } : r)) } });
    // A range on the passive; a placeholder or the engine's number; the wrong count of ranks; numbers drawn that are not Riot's; other words.
    expect(failed(withRow("P", { status: "shown", kind: "reach", values: [600], ranks: 1, shown: [600], text: "Range 600" }))).toEqual([rule]);
    expect(failed(withRow("Q", { values: [25000, 25000, 25000, 25000, 25000], shown: [25000], text: "Range 25,000" }))).toEqual([rule]);
    expect(failed(withRow("Q", { values: [20, 20, 20, 20, 20], shown: [20], text: "Range 20" }))).toEqual([rule]);
    expect(failed(withRow("Q", { ranks: 3 }))).toEqual([rule]);
    expect(failed(withRow("Q", { shown: [1000], text: "Range 1,000" }))).toEqual([rule]);
    expect(failed(withRow("Q", { text: "Range about 970" }))).toEqual([rule]);
    expect(failed(withRow("Q", { text: "Longer range 970" }))).toEqual([rule]);
    expect(failed(withRow("R", { status: "shown", kind: "global", text: "Map-wide" }))).toEqual([rule]);
    // An item where the row says nothing is shown, or a row marked shown with no item.
    expect(failed(withRow("W", { kind: "reach", values: [700, 700, 700, 700, 700], ranks: 5, shown: [700], text: "Range 700" }))).toEqual([rule]);
    expect(failed(withRow("Q", { kind: null }))).toEqual([rule]);
    // Per rank where they differ, each "/" between values.
    expect(rangeProblems([{ slot: "R", status: "shown", kind: "reach", values: [1300, 1550, 1800], ranks: 3, shown: [1300, 1550, 1800], text: "Range 1,300 / 1,550 / 1,800" }]).wrong).toEqual([]);
    expect(rangeProblems([{ slot: "R", status: "shown", kind: "reach", values: [1800, 1550, 1300], ranks: 3, shown: [1800, 1550, 1300], text: "Range 1,800 / 1,550 / 1,300" }]).wrong).toHaveLength(1);
    // Compare: the second column under the same rule.
    expect(failed({ dual: { ...DUAL, abilityRanges2: JINX_RANGES.map((r) => (r.slot === "R" ? { ...r, text: "Global, longer" } : r)) } })).toEqual([compare]);
    expect(failed({ dual: { ...DUAL, abilityRanges2: [] } })).toEqual([compare]);
  });

  it("warn, not fail, where no range is shown: the stored abilities predate rules format 5, or Riot changed every reviewed one", () => {
    const none = RANGES.map((r) => ({ ...r, status: "none", kind: null, values: [], shown: [], text: "" }));
    const predates = run({ at: { ...AT, abilityRanges: none } });
    expect(predates.find((v) => v.name.includes("no range shown for Ahri"))?.status).toBe("WARN");
    expect(predates.filter((v) => v.status === "FAIL")).toEqual([]);
    const waiting = run({ at: { ...AT, abilityRanges: none.map((r) => (r.slot === "Q" || r.slot === "E" ? { ...r, status: "changed" } : r)) } });
    expect(waiting.find((v) => v.name.includes("wait for a review"))?.status).toBe("WARN");
    expect(waiting.filter((v) => v.status === "FAIL")).toEqual([]);
  });

  it("warn, not fail, where the abilities are not stored, the Q has no number on a later patch, or the stored record predates the facts", () => {
    expect(run({ at: { ...AT, range: "" } }).find((v) => v.name.includes("attack range"))?.status).toBe("WARN");
    expect(run({ at: { ...AT, mechanics: 0 } }).find((v) => v.name.includes("mechanics"))?.status).toBe("WARN");
    const missing = run({ at: { ...AT, slots: "", complete: 0 } });
    expect(missing.find((v) => v.name.includes("not on the page"))?.status).toBe("WARN");
    const special = run({ at: { ...AT, qKind: "charges-in-ddragon" } });
    expect(special.find((v) => v.name.includes("not judged"))?.status).toBe("WARN");
    expect(special.filter((v) => v.status === "FAIL")).toEqual([]);
  });
});
