import { describe, expect, it } from "vitest";
import {
  ARAM_ONLY_LINE,
  BUILD_RULES,
  CATEGORY_NAMES,
  POPULAR_CHAMPIONS,
  SOURCE_LINE,
  TEAM_WORDS,
  buildsPath,
  buildsPlan,
  buildsVerdicts,
  lineProblems,
  partProblems,
  sectionProblems,
  type BuildsColumnRead,
  type BuildsOptionRead,
  type BuildsPartRead,
  type BuildsRead,
} from "../../../scripts/builds-facts.mjs";
import { OPTIONS_PER_PART, OPTION_MIN_GAMES, OPTION_MIN_SHARE, PART_MIN_GAMES, SHOW_GAMES, SMALL_SAMPLE_GAMES, WIN_RATE_GAMES } from "@/domain/global-builds";
import { GLOBAL_PLATFORMS } from "@/domain/global-builds";
import { ARAM_ONLY, ARENA_NO_WIN_RATES, CATEGORY_LABELS, MAYHEM_WORDS, RIFT_SOURCE_TIP, SOURCE_TIP, fewWords, noneWords, sourceTip, sourceWords } from "@/domain/global-builds-words";

/*
  The Production check's builds facts (scripts/builds-facts.mjs; docs/LIVE_VALIDATION.md, "What it
  checks"): the rules and words are the page's (held equal here), and each fact passes on a page
  that keeps them and fails, naming what, on one that does not: builds shown while the collection
  is off, a source line that is not the global sample's, a default role that is not the most
  common, more than three choices, shares that do not add up, a win rate under 100 games or in
  Arena, "Most common" where it is not clear, a team word, a category not offered, an ARAM view
  with a role, without win rates or without the line that it is not ARAM: Mayhem.
*/

const option = (over: Partial<BuildsOptionRead> = {}): BuildsOptionRead => ({ share: 0.56, games: 812, win: 0.514, shown: "56%", winText: "51% won", winTip: "Won 51% of 812 games, likely 48–55%. A record of these games, not a forecast.", pictures: 3, words: "", ...over });
const RIFT = ["page", "spells", "skills", "start", "boots", "core", "build", "item4", "item5", "item6"];
const SLOTS = ["item4", "item5", "item6"];
const part = (name: string, over: Partial<BuildsPartRead> = {}): BuildsPartRead => ({
  part: name,
  status: "shown",
  clear: true,
  total: 1450,
  mostCommon: true,
  close: false,
  top: 500 + RIFT.indexOf(name) * 40,
  // The later items' slots: the win rate behind the share's ⓘ (its text the share's).
  options: [option({ pictures: name === "skills" ? 0 : 3, ...(SLOTS.includes(name) ? { winText: "56%" } : {}) }), option({ share: 0.3, shown: "30%", games: 435, win: 0.5, winText: SLOTS.includes(name) ? "30%" : "50% won", pictures: name === "skills" ? 0 : 3 })],
  ...over,
});
const CATEGORIES = (on: string) => (["rift", "arena", "aram", "mayhem"] as const).map((value) => ({ value, name: CATEGORY_NAMES[value], on: value === on }));
const column = (n: number, over: Partial<BuildsColumnRead> = {}): BuildsColumnRead => ({
  n,
  status: "shown",
  category: "rift",
  group: null,
  categories: CATEGORIES("rift"),
  role: "SUPPORT",
  defaultRole: "SUPPORT",
  roles: [
    { role: "SUPPORT", games: 1450, share: 0.82 },
    { role: "ADC", games: 160, share: 0.09 },
  ],
  line: "Ranked Solo/Duo sample · 163,630 games · all regions · All ranks · last 3 patches",
  currentPatch: "26.23",
  sourceTip: RIFT_SOURCE_TIP,
  sampleGames: 41_250,
  roleGames: 1450,
  small: false,
  stateLine: "",
  state: null,
  noWin: "",
  wins: 20,
  top: 480,
  parts: RIFT.map((p) => part(p)),
  teamWords: false,
  identity: false,
  scrollers: 0,
  ...over,
});
const read = (columns: BuildsColumnRead[], over: Partial<BuildsRead> = {}): BuildsRead => ({ url: "/lookup?champion=Ezreal", buildInAddress: null, queueInAddress: null, roleInAddress: null, loads: 1, mark: false, columns, ...over });
const none = (n: number, category: "rift" | "arena" | "aram" = "rift"): BuildsColumnRead => column(n, { status: "none", category, categories: CATEGORIES(category), stateLine: `${CATEGORY_LABELS[category]} builds are not collected yet`, state: "none", parts: [], roles: [], role: null, defaultRole: null, line: "", roleGames: null, small: null, wins: 0 });
const mayhem = (n: number): BuildsColumnRead => column(n, { status: "blocked", category: "mayhem", categories: CATEGORIES("mayhem"), stateLine: MAYHEM_WORDS, state: "blocked", parts: [], roles: [], role: null, defaultRole: null, line: "", wins: 0 });
const arenaShown = (n: number): BuildsColumnRead =>
  column(n, {
    category: "arena",
    categories: CATEGORIES("arena"),
    role: null,
    defaultRole: null,
    roles: [],
    noWin: ARENA_NO_WIN_RATES,
    wins: 0,
    parts: ["augments", "aitems", "boots", "skills"].map((p) =>
      part(p, { options: [option({ win: null, winText: "", winTip: "", words: p === "augments" ? "Goliath prismatic" : "", pictures: p === "augments" || p === "skills" ? 0 : 1 }), option({ share: 0.17, shown: "17%", games: 70, win: null, winText: "", winTip: "", words: p === "augments" ? "Courage of the Colossus prismatic" : "", pictures: p === "augments" || p === "skills" ? 0 : 1 })] }),
    ),
  });

/** ARAM shown (1 Dec 2026): Summoner's Rift's parts with no role, win rates, and the line that it is the Howling Abyss's ARAM. */
const aramShown = (n: number): BuildsColumnRead => column(n, { category: "aram", categories: CATEGORIES("aram"), role: null, defaultRole: null, roles: [], aramOnly: ARAM_ONLY_LINE, line: "Global sample · 71,650 games · all regions, all ranks · last 3 patches" });

const ON = { kind: "desktop", collection: "on" as const, healthPatch: "16.23", at: read([column(1), column(2)]), arena: read([arenaShown(1), arenaShown(2)], { buildInAddress: "arena", mark: true }), aram: read([aramShown(1), aramShown(2)], { buildInAddress: "aram", mark: true }), mayhem: read([mayhem(1), mayhem(2)], { buildInAddress: "mayhem", mark: true }), back: read([column(1), column(2)], { mark: true }) };
const OFF = { kind: "desktop", collection: "off" as const, healthPatch: "16.23", at: read([none(1)]), arena: read([none(1, "arena")], { buildInAddress: "arena", mark: true }), aram: read([none(1, "aram")], { buildInAddress: "aram", mark: true }), mayhem: read([mayhem(1)], { buildInAddress: "mayhem", mark: true }), back: read([none(1)], { mark: true }) };
const failed = (input: Parameters<typeof buildsVerdicts>[0]) =>
  buildsVerdicts(input)
    .filter((v) => v.status === "FAIL")
    .map((v) => v.name.replace(/^desktop: builds: /, ""));

describe("the Production check's builds facts", () => {
  it("hold the page's rules and words", () => {
    expect(BUILD_RULES).toEqual({ show: SHOW_GAMES, small: SMALL_SAMPLE_GAMES, part: PART_MIN_GAMES, optionGames: OPTION_MIN_GAMES, optionShare: OPTION_MIN_SHARE, options: OPTIONS_PER_PART, winGames: WIN_RATE_GAMES });
    expect(CATEGORY_NAMES).toEqual(CATEGORY_LABELS);
    expect(ARAM_ONLY_LINE).toBe(ARAM_ONLY);
    const all = [...GLOBAL_PLATFORMS];
    const W = ["26.23", "26.22", "26.21"];
    const sample = { categoryGames: 163_630, currentPatch: "26.23", patches: W, windowPatches: W, platforms: all };
    expect(SOURCE_LINE.test(sourceWords(sample))).toBe(true);
    expect(SOURCE_LINE.test(sourceWords({ ...sample, patches: W.slice(0, 2) }))).toBe(true);
    expect(SOURCE_LINE.test(sourceWords({ ...sample, categoryGames: 1, patches: ["26.22"] }))).toBe(true);
    expect(SOURCE_LINE.test(sourceWords({ ...sample, patches: ["26.23", "26.21"] }))).toBe(true);
    expect(SOURCE_LINE.test(sourceWords({ ...sample, currentPatch: "27.1", patches: ["27.1"], windowPatches: ["27.1"] }))).toBe(true);
    // Added 30 Nov 2026 (review ops-4): with a region not counted the line says how many are, and its ⓘ still says what the sample is.
    expect(SOURCE_LINE.test(sourceWords({ ...sample, platforms: all.slice(2) }))).toBe(true);
    expect(SOURCE_LINE.test("Global sample · 41,250 games · all regions · last 3 patches")).toBe(false);
    // Changed 1 Dec 2026 (every rank, the last 3 patches): the high-elo frame's words and one patch, the previous one said so, are no longer the page's.
    expect(SOURCE_LINE.test("Global sample · 41,250 games · all regions, Diamond+ · patch 26.23")).toBe(false);
    expect(SOURCE_LINE.test("Global sample · 41,250 games · all regions, all ranks · patch 26.22 · not enough games on 26.23 yet")).toBe(false);
    expect(SOURCE_LINE.test("Global sample · 41,250 games · all regions, all ranks · last 4 patches")).toBe(false);
    expect(sectionProblems(column(1, { line: sourceWords({ ...sample, platforms: all.slice(1) }), sourceTip: sourceTip(all.slice(1)) }), "26.23")).toEqual([]);
    expect(sectionProblems(column(1, { line: sourceWords({ ...sample, platforms: all.slice(3) }), sourceTip: sourceTip(all.slice(3)) }), "26.23")).toEqual([]);
    expect(lineProblems(none(1))).toEqual([]);
    expect(lineProblems(column(1, { status: "few", stateLine: fewWords(42, W), parts: [] }))).toEqual([]);
    expect(lineProblems(column(1, { status: "few", stateLine: fewWords(42, ["27.1"]), parts: [] }))).toEqual([]);
    expect(lineProblems(column(1, { status: "few", stateLine: "Not enough games on patch 26.23 yet (previous patch 26.22: 42 of 100)", parts: [] }))).not.toEqual([]);
    expect(lineProblems(mayhem(1))).toEqual([]);
    expect(noneWords("arena")).toBe("Arena builds are not collected yet");
    expect(lineProblems(none(1, "aram"))).toEqual([]);
    // The source's ⓘ says "the team's own games play no part": that is not a team word.
    expect(TEAM_WORDS.test(SOURCE_TIP)).toBe(false);
    for (const old of ["From 143 games in the team's matches · patch 26.23 · all ranks", "Ranked Flex", "Highest win rate"]) expect(TEAM_WORDS.test(old), old).toBe(true);
    // Summoner's Rift's queue and the rank groups are the global sample's own words since 1 Dec 2026.
    expect(TEAM_WORDS.test(RIFT_SOURCE_TIP)).toBe(false);
    expect(TEAM_WORDS.test("1,234 Master+ games as Support")).toBe(false);
    // Summoner's Rift's line names its queue and the rank group shown; a group's few line its name and the way back.
    expect(SOURCE_LINE.test(sourceWords({ ...sample, rank: null }, "rift"))).toBe(true);
    expect(SOURCE_LINE.test(sourceWords({ ...sample, rank: "master-plus", platforms: all.slice(2) }, "rift"))).toBe(true);
    expect(SOURCE_LINE.test("Ranked Solo/Duo sample · 41,250 games · all regions, all ranks · last 3 patches")).toBe(false);
    expect(sectionProblems(column(1, { line: sourceWords({ ...sample, platforms: all.slice(3) }, "rift"), sourceTip: sourceTip(all.slice(3), "rift") }), "26.23")).toEqual([]);
    expect(lineProblems(column(1, { status: "few", stateLine: `${fewWords(42, W, "gold-platinum")} · Show all ranks`, parts: [] }))).toEqual([]);
  });

  it("open popular champions only, two at a time, at most two page loads; locally the demo's", () => {
    expect(buildsPlan("off", false)).toEqual([[POPULAR_CHAMPIONS[0]]]);
    expect(buildsPlan("on", false)).toEqual([POPULAR_CHAMPIONS.slice(0, 2), POPULAR_CHAMPIONS.slice(2, 4)]);
    expect(buildsPlan("demo", true)).toEqual([["Thresh", "Jinx"]]);
    expect(buildsPath(["Ezreal", "Kaisa"])).toBe("/lookup?champion=Ezreal&champion2=Kaisa");
    expect(buildsPath(["Ezreal"], "arena")).toBe("/lookup?champion=Ezreal&build=arena");
  });

  it("pass a page that keeps every rule, collection on or off", () => {
    expect(failed(ON)).toEqual([]);
    expect(failed(OFF)).toEqual([]);
    expect(buildsVerdicts(ON).filter((v) => v.status !== "PASS")).toEqual([]);
    expect(buildsVerdicts(OFF).filter((v) => v.status !== "PASS")).toEqual([]);
  });

  it("off: never builds, and every opened champion's line says so", () => {
    const name = "/api/health says the global builds' collection is off, and every champion opened says its Summoner's Rift builds are not collected yet, in one line";
    expect(failed({ ...OFF, at: read([column(1)]) })).toContain(name);
    expect(failed({ ...OFF, at: read([column(1, { status: "few", stateLine: fewWords(42, ["26.23", "26.22", "26.21"]), parts: [] })]) })).toEqual([name]);
    expect(failed({ ...OFF, arena: read([arenaShown(1)], { buildInAddress: "arena", mark: true }) })).toEqual(["Arena chosen in the page (no page load, build=arena in the address): not collected yet, in one line"]);
    expect(failed({ ...OFF, aram: read([aramShown(1)], { buildInAddress: "aram", mark: true }) })).toEqual(["ARAM chosen in the page (no page load, build=aram in the address): not collected yet, in one line"]);
    expect(failed({ ...OFF, aram: undefined })).toEqual(["ARAM chosen in the page (the category choice could not be used)"]);
  });

  // Changed 1 Dec 2026 (ARAM beside ARAM: Mayhem): three categories were offered.
  it("four categories offered, Summoner's Rift first and chosen, no build= in the address; ARAM: Mayhem's line", () => {
    const offered = "the four categories are offered (Summoner's Rift, Arena, ARAM, ARAM: Mayhem), the page opening on Summoner's Rift with no build= in the address";
    // The page before ARAM (three categories) fails.
    expect(failed({ ...OFF, at: read([{ ...none(1), categories: CATEGORIES("rift").filter((c) => c.value !== "aram") }]) })).toEqual([offered]);
    expect(failed({ ...OFF, at: read([{ ...none(1), categories: CATEGORIES("rift").slice(0, 2) }]) })).toEqual([offered]);
    expect(failed({ ...OFF, at: read([none(1)], { buildInAddress: "rift" }) })).toEqual([offered]);
    expect(failed({ ...OFF, mayhem: read([{ ...mayhem(1), stateLine: "Not collected yet" }], { buildInAddress: "mayhem" }) })).toEqual(["ARAM: Mayhem chosen in the page: one line, Riot keeps its matches private"]);
    expect(failed({ ...OFF, mayhem: undefined })).toEqual(["ARAM: Mayhem chosen in the page (the category choice could not be used)"]);
  });

  it("no team word and no identity anywhere, in any read", () => {
    expect(failed({ ...ON, arena: read([{ ...arenaShown(1), teamWords: true }, arenaShown(2)], { buildInAddress: "arena", mark: true }) })).toEqual(["no word of the team's games, of Master+ or of the team's queues in the builds"]);
    expect(failed({ ...OFF, at: read([{ ...none(1), identity: true }]) })).toEqual(["no Riot ID or account id in the builds"]);
  });

  it("on: the source line is the global sample's over the last 3 patches, its current patch /api/health's", () => {
    const source = "a popular champion's Summoner's Rift builds: the source line (a global sample, its games, all regions and ranks, the last 3 patches counted together, the current one /api/health's) and its ⓘ (the ranked ladders of every tier, not every game, the team's own games no part)";
    expect(failed({ ...ON, at: read([column(1, { line: "Global sample · 104,730 games · all regions, all ranks · last 2 patches" })]) })).toEqual([]);
    expect(failed({ ...ON, at: read([column(1, { line: "Global sample · 63,480 games · all regions, all ranks · patch 26.22" })]) })).toEqual([]);
    // The window's current patch is not the game's.
    expect(failed({ ...ON, at: read([column(1, { currentPatch: "26.22" })]) })).toEqual([source]);
    // The high-elo frame's words (30 Nov to 1 Dec 2026), and one patch with the previous one said so, are not the sample's.
    expect(failed({ ...ON, at: read([column(1, { line: "Global sample · 41,250 games · all regions, Diamond+ · patch 26.23" })]) })).toEqual([source]);
    expect(failed({ ...ON, at: read([column(1, { sourceTip: "Public matches of players at Diamond and above on every region's ranked ladders, weighted by ladder size. A sample, not every game; the team's own games play no part." })]) })).toEqual([source]);
    expect(failed({ ...ON, at: read([column(1, { line: "From 143 games in the team's matches · patch 26.23 · all ranks" })]) })).toEqual([source]);
    expect(failed({ ...ON, at: read([column(1, { sourceTip: "Public matches." })]) })).toEqual([source]);
  });

  it("on: the default role is the most common, each role from 100 games with a share, the shares no more than 100%", () => {
    const roles = "they open on the champion's most common role (the largest share), the address naming no role; each role offered has 100 games or more, its share of the champion's games, the largest first, the shares adding up to no more than 100%";
    expect(failed({ ...ON, at: read([column(1, { defaultRole: "ADC" })]) })).toEqual([roles]);
    expect(failed({ ...ON, at: read([column(1, { role: "ADC" })]) })).toEqual([roles]);
    expect(failed({ ...ON, at: read([column(1, { roles: [{ role: "SUPPORT", games: 1450, share: 0.82 }, { role: "ADC", games: 90, share: 0.09 }] })]) })).toEqual([roles]);
    // Changed 30 Nov 2026 (review statistics-2): the roles go by share, not effective games: more games behind a smaller share is in order, a larger share second is not.
    expect(failed({ ...ON, at: read([column(1, { roles: [{ role: "SUPPORT", games: 1450, share: 0.82 }, { role: "ADC", games: 1600, share: 0.09 }] })]) })).toEqual([]);
    expect(failed({ ...ON, at: read([column(1, { roles: [{ role: "SUPPORT", games: 1450, share: 0.3 }, { role: "ADC", games: 160, share: 0.5 }] })]) })).toEqual([roles]);
    expect(failed({ ...ON, at: read([column(1, { roles: [{ role: "SUPPORT", games: 1450, share: 0.82 }, { role: "ADC", games: 160, share: 0.3 }] })]) })).toEqual([roles]);
    expect(failed({ ...ON, at: read([column(1)], { roleInAddress: "SUPPORT" }) })).toEqual([roles]);
  });

  it("on: each part's shape: up to three choices, each from 10 games and 5%, most common first, shares adding up, win rates from 100 games with their range, marks as the page says", () => {
    const shape = "every part of the Summoner's Rift builds: up to three choices, each from 10 games and 5% of its part, the most common first, shares adding up, a win rate only from 100 games (as shown and of its own) with its likely range, \"Most common\" only where it is clear";
    const withPart = (p: BuildsPartRead) => ({ ...ON, at: read([column(1, { parts: RIFT.map((x) => (x === p.part ? p : part(x))) })]) });
    expect(failed(withPart(part("core", { options: [option(), option({ share: 0.2, shown: "20%" }), option({ share: 0.1, shown: "10%" }), option({ share: 0.06, shown: "6%" })] })))).toEqual([shape]);
    expect(failed(withPart(part("core", { options: [option({ share: 0.3, shown: "30%" }), option({ share: 0.56, shown: "56%" })] })))).toEqual([shape]);
    expect(failed(withPart(part("core", { options: [option(), option({ share: 0.6, shown: "60%" })] })))).toEqual([shape]);
    expect(failed(withPart(part("core", { options: [option(), option({ share: 0.04, shown: "4%", games: 40, win: null, winText: "", winTip: "" })] })))).toEqual([shape]);
    expect(failed(withPart(part("core", { options: [option({ games: 80 })] })))).toEqual([shape]);
    // Added 30 Nov 2026 (review statistics-3): a win rate needs 100 of the choice's own games too; under them, none is right.
    expect(failed(withPart(part("core", { options: [option({ sampleGames: 80 })] })))).toEqual([shape]);
    expect(failed(withPart(part("core", { options: [option({ sampleGames: 80, win: null, winText: "", winTip: "" })] })))).toEqual([]);
    expect(failed(withPart(part("core", { options: [option({ winTip: "Won 51% of 812 games." })] })))).toEqual([shape]);
    expect(failed(withPart(part("item5", { options: [option({ winText: "56%", winTip: "Won 51% of 812 games." })] })))).toEqual([shape]);
    expect(failed(withPart(part("core", { options: [option({ win: null, winText: "", winTip: "" })] })))).toEqual([shape]);
    expect(failed(withPart(part("spells", { options: [option({ pictures: 0 })] })))).toEqual([shape]);
    expect(failed(withPart(part("core", { clear: false })))).toEqual([shape]);
    expect(failed(withPart(part("core", { clear: false, mostCommon: false, close: true })))).toEqual([]);
    expect(failed(withPart(part("core", { clear: false, mostCommon: false, close: false })))).toEqual([shape]);
    // A part with too few games, or no common choice: no choices, its total on the right side of 50.
    expect(failed(withPart(part("item6", { status: "few", total: 42, options: [], clear: null, mostCommon: false })))).toEqual([]);
    expect(failed(withPart(part("item6", { status: "few", total: 60, options: [], clear: null, mostCommon: false })))).toEqual([shape]);
    expect(failed(withPart(part("item6", { status: "varied", total: 300, options: [], clear: null, mostCommon: false })))).toEqual([]);
    expect(failed({ ...ON, at: read([column(1, { parts: RIFT.filter((p) => p !== "item6").map((p) => part(p)) })]) })).toEqual([shape]);
    // The later items' slots show the win rate behind the share (its text the share's).
    expect(partProblems(part("item4", { options: [option({ winText: "56%" }), option({ share: 0.3, shown: "30%", games: 435, win: 0.5, winText: "30%" })] }), true)).toEqual([]);
    expect(partProblems(part("item4", { options: [option({ winText: "51% won" })] }), true)).toEqual(["item4: win rate and its range"]);
    // "No boots" is words, not an icon; the skill order is keys.
    expect(partProblems(part("boots", { options: [option({ pictures: 0, words: "No boots" })] }), true)).toEqual([]);
    expect(partProblems(part("skills", { options: [option({ pictures: 0 })] }), true)).toEqual([]);
  });

  it("on: Arena chosen in the page shows no win rate at all and the line that says why", () => {
    const arena = "Arena chosen in the page (no page load, build=arena in the address, no queue): shares and games only, no win rate at all and the line that says why, or its one line";
    expect(failed({ ...ON, arena: read([{ ...arenaShown(1), wins: 1 }, arenaShown(2)], { buildInAddress: "arena", mark: true }) })).toEqual([arena]);
    expect(failed({ ...ON, arena: read([{ ...arenaShown(1), noWin: "" }, arenaShown(2)], { buildInAddress: "arena", mark: true }) })).toEqual([arena]);
    const winning = arenaShown(1);
    winning.parts[0] = { ...winning.parts[0]!, options: [option({ words: "Goliath prismatic", pictures: 0 })] };
    expect(sectionProblems(winning, "26.23")).toContain("augments: a win rate in Arena");
    expect(failed({ ...ON, arena: read([arenaShown(1), arenaShown(2)], { buildInAddress: "arena", mark: false }) })).toEqual([arena]);
    expect(failed({ ...ON, arena: read([arenaShown(1), arenaShown(2)], { buildInAddress: "arena", mark: true, queueInAddress: "flex" }) })).toEqual([arena]);
    // Arena with no builds for this champion: its one line.
    expect(failed({ ...ON, arena: read([none(1, "arena"), none(2, "arena")], { buildInAddress: "arena", mark: true }) })).toEqual([]);
  });

  // Added 1 Dec 2026 (the owner's request: ARAM in the builds and runes, not just Mayhem).
  it("on: ARAM chosen in the page shows Summoner's Rift's parts with no role, win rates as on the Rift, and the line that it is not ARAM: Mayhem", () => {
    const aram = "ARAM chosen in the page (no page load, build=aram in the address, no queue): Summoner's Rift's parts with no role, win rates as on the Rift, the line that it is the Howling Abyss's ARAM and not ARAM: Mayhem, or its one line";
    expect(sectionProblems(aramShown(1), "26.23")).toEqual([]);
    expect(failed({ ...ON, aram: read([{ ...aramShown(1), aramOnly: "" }, aramShown(2)], { buildInAddress: "aram", mark: true }) })).toEqual([aram]);
    expect(failed({ ...ON, aram: read([{ ...aramShown(1), roles: [{ role: "ADC", games: 400, share: 1 }], role: "ADC" }, aramShown(2)], { buildInAddress: "aram", mark: true }) })).toEqual([aram]);
    expect(failed({ ...ON, aram: read([{ ...aramShown(1), noWin: ARENA_NO_WIN_RATES }, aramShown(2)], { buildInAddress: "aram", mark: true }) })).toEqual([aram]);
    // A win rate from 100 games is ARAM's as the Rift's: none there fails.
    const noWin = aramShown(1);
    noWin.parts[0] = part("page", { options: [option({ win: null, winText: "", winTip: "" })] });
    expect(sectionProblems(noWin, "26.23")).toContain("page: no win rate from 100 games");
    expect(failed({ ...ON, aram: read([aramShown(1), aramShown(2)], { buildInAddress: "aram", mark: false }) })).toEqual([aram]);
    expect(failed({ ...ON, aram: read([aramShown(1), aramShown(2)], { buildInAddress: "mayhem", mark: true }) })).toEqual([aram]);
    // ARAM's line is ARAM's only: on Summoner's Rift's view it is wrong.
    expect(sectionProblems(column(1, { aramOnly: ARAM_ONLY_LINE }), "26.23")).toContain("aram line");
    // ARAM with no builds for this champion: its one line.
    expect(failed({ ...ON, aram: read([none(1, "aram"), none(2, "aram")], { buildInAddress: "aram", mark: true }) })).toEqual([]);
    expect(buildsPath(["Jinx"], "aram")).toBe("/lookup?champion=Jinx&build=aram");
  });

  it("on: Compare's rows level; a popular champion without builds yet is a warning with its line, never a failure", () => {
    const level = "Compare: each part's row level across the two champions' builds, group by group, every part in one of them, nothing scrolling inside";
    expect(failed({ ...ON, at: read([column(1), column(2, { parts: RIFT.map((p, i) => part(p, { top: 500 + i * 40 + (p === "core" ? 6 : 0) })) })]) })).toEqual([level]);
    const empty = { ...ON, at: read([none(1), column(2, { status: "few", stateLine: fewWords(42, ["26.23", "26.22", "26.21"]), parts: [], roles: [] })]), arena: read([none(1, "arena"), none(2, "arena")], { buildInAddress: "arena", mark: true }) };
    expect(failed(empty)).toEqual([]);
    expect(buildsVerdicts(empty).some((v) => v.status === "WARN" && /none of the popular champions/.test(v.name))).toBe(true);
    expect(failed({ ...empty, at: read([{ ...none(1), stateLine: "Not enough Ranked Flex games" }]) })).toEqual(["each champion without builds says so in one line (not collected yet, or not enough games yet with the count)"]);
  });

  it("Compare's groups: each group read in the page completes the parts, each level in both columns; a group never read leaves parts missing", () => {
    const GROUP_PARTS: Record<string, string[]> = { runes: ["page", "spells", "skills"], early: ["start", "boots", "core"], build: ["build", "item4", "item5", "item6"] };
    const inGroup = (g: string, over: Partial<BuildsColumnRead> = {}) => (n: number) => column(n, { group: g, parts: GROUP_PARTS[g]!.map((p, i) => part(p, { top: 500 + i * 40 })), ...over });
    const reads = (g: string, a: (n: number) => BuildsColumnRead = inGroup(g)) => read([a(1), a(2)], { mark: true });
    const grouped = { ...ON, at: reads("runes"), groups: [reads("early"), reads("build")] };
    expect(failed(grouped)).toEqual([]);
    const shape = "every part of the Summoner's Rift builds: up to three choices, each from 10 games and 5% of its part, the most common first, shares adding up, a win rate only from 100 games (as shown and of its own) with its likely range, \"Most common\" only where it is clear";
    const level = "Compare: each part's row level across the two champions' builds, group by group, every part in one of them, nothing scrolling inside";
    expect(failed({ ...grouped, groups: [reads("early")] })).toEqual([shape, level]);
    const uneven = (n: number) => column(n, { group: "build", parts: GROUP_PARTS.build!.map((p, i) => part(p, { top: 500 + i * 40 + (n === 2 && p === "item5" ? 9 : 0) })) });
    expect(failed({ ...grouped, groups: [reads("early"), reads("build", uneven)] })).toEqual([level]);
  });

  it("a deployment from before the flag: a warning, nothing judged; a page with no section fails", () => {
    expect(buildsVerdicts({ ...ON, collection: null }).map((v) => v.status)).toEqual(["WARN"]);
    expect(failed({ ...ON, at: read([]) })).toEqual(["the builds section is on the page"]);
  });
});
