import { describe, expect, it } from "vitest";
import { cardLookFor } from "@/domain/card-style";
import type { LeaderboardGame, LeaderboardMastery } from "@/domain/leaderboards";
import { formatCompactCount, formatCount } from "@/lib/format";
import { readCountingRule, ROLE_RATE } from "@/domain/multikill-score";
import { rankMultikills } from "@/domain/multikill-performance";
import { buildChampionRates, championRateTable, type OwnRateRow } from "@/domain/multikill-champion-rates";
import { buildFormView, buildLeaderboardsView, buildRecordsView, leaderboardsHref, parseLeaderboardsQuery, RECORD_QUALIFIERS, RECORD_SHORT, type RecordsView } from "./recent-view";
import type { LeaderboardData } from "./service";

describe("the Leaderboards' addresses", () => {
  it("reads the records' season from the address, and nothing from a retired view", () => {
    expect(parseLeaderboardsQuery({})).toEqual({ season: null });
    expect(parseLeaderboardsQuery({ season: "15" })).toEqual({ season: "15" });
    expect(parseLeaderboardsQuery({ season: ["15", "16"] })).toEqual({ season: "15" });
    // Records & achievements' old address (?view=records) asks the server for nothing: one page either way.
    expect(parseLeaderboardsQuery({ view: "records", season: "15" })).toEqual({ season: "15" });
    expect(parseLeaderboardsQuery({ view: "anything" })).toEqual({ season: null });
  });

  it("writes the page's address, the season only when it is not the current one, and never a view", () => {
    expect(leaderboardsHref(null)).toBe("/leaderboards");
    expect(leaderboardsHref(15)).toBe("/leaderboards?season=15");
    expect(leaderboardsHref(15, { basePath: "/public/leaderboards" })).toBe("/public/leaderboards?season=15");
  });
});

/*
  Records & achievements as the page receives it, on a fixed team: three members whose Season 2026
  games (game version 16) set every record, with multikills, a champion on 25 games, mastery at each
  milestone, a game without Riot's multikill figures and one of the season before. Fixed instants,
  so the dates read the same in any year. Every member is active at NOW (a game within 30 days and
  an account read the day before).
*/
const T0 = Date.UTC(2026, 8, 1, 10);
const DAY = 86_400_000;
function fixture(): LeaderboardData {
  let seq = 0;
  const game = (playerId: string, day: number, o: Partial<LeaderboardGame> = {}): LeaderboardGame => {
    seq += 1;
    return { matchId: `OC1_${String(seq).padStart(3, "0")}`, playerId, championId: "Ahri", role: "MID", queueId: 420, patch: "16.18", win: true, gameCreation: T0 + day * DAY + seq * 60_000, durationS: 1800, kills: 4, deaths: 4, assists: 6, cs: 200, damage: 20_000, vision: 30, gold: 11_000, wardsPlaced: 10, teamKills: 20, teamDamage: 80_000, extra: { doubleKills: 1, tripleKills: 0, quadraKills: 0, pentaKills: 0 }, ...o };
  };
  const games: LeaderboardGame[] = [];
  // Ash: the kills record on Zed, a pentakill, Riven on 25 games, five wins in a row.
  games.push(game("ash", 1, { championId: "Zed", kills: 18, deaths: 2, assists: 7, extra: { doubleKills: 3, tripleKills: 1, quadraKills: 1, pentaKills: 1 } }));
  for (let i = 0; i < 25; i++) games.push(game("ash", 2 + i * 0.5, { championId: "Riven", role: "TOP", win: i % 5 !== 4 }));
  // Bo: assists and vision on Thresh, a 12-takedown game without a death, a quadra kill.
  games.push(game("bo", 3, { championId: "Thresh", role: "SUPPORT", kills: 1, deaths: 3, assists: 24, vision: 96, damage: 9_000, cs: 40 }));
  games.push(game("bo", 4, { championId: "Thresh", role: "SUPPORT", kills: 2, deaths: 0, assists: 10, vision: 70, extra: { doubleKills: 2, tripleKills: 2, quadraKills: 1, pentaKills: 0 } }));
  games.push(game("bo", 5, { championId: "Leona", role: "SUPPORT", win: false }));
  // Cy: damage, CS and KDA on Jinx in 25 minutes; a 14-minute stomp sets nothing per minute.
  games.push(game("cy", 6, { championId: "Jinx", role: "ADC", durationS: 1500, damage: 41_000, cs: 245, kills: 9, deaths: 1, assists: 4, extra: { doubleKills: 2, tripleKills: 3, quadraKills: 0, pentaKills: 0 } }));
  games.push(game("cy", 7, { championId: "Jinx", role: "ADC", durationS: 840, damage: 30_000, cs: 160 }));
  games.push(game("cy", 8, { championId: "Kai'Sa", role: "ADC", extra: null, win: false }));
  games.push(game("cy", -400, { patch: "15.20", kills: 30 }));
  const mastery: LeaderboardMastery[] = [
    { playerId: "ash", championId: "Riven", points: 1_204_500 },
    { playerId: "ash", championId: "Zed", points: 486_400 },
    { playerId: "ash", championId: "Yasuo", points: 333_000 },
    { playerId: "ash", championId: "Yone", points: 288_100 },
    { playerId: "ash", championId: "Akali", points: 150_000 },
    { playerId: "bo", championId: "Thresh", points: 512_000 },
    { playerId: "bo", championId: "Leona", points: 99_999 },
    { playerId: "cy", championId: "Jinx", points: 260_000 },
    { playerId: "cy", championId: "Jinx", points: 250_000 },
  ];
  const player = (id: string, name: string) => ({ id, name, avatarUrl: null, look: cardLookFor({ id }), art: null, rank: null, primaryRole: null, lastSyncedAt: T0 + 29 * DAY });
  return { players: [player("ash", "Ash"), player("bo", "Bo"), player("cy", "Cy")], games, mastery, lineupIds: ["ash", "bo", "cy"], currentSeason: 16, seasons: [16], lastUpdated: null, extraSince: null, rawGames: 0 };
}
const NOW = new Date(T0 + 30 * DAY);
const records = (viewer: string | null, profiles = true) => buildLeaderboardsView(fixture(), {}, viewer, { now: NOW, profiles, basePath: profiles ? "/leaderboards" : "/public/leaderboards" }).records;

/**
 * Records as main sent them before the qualifiers and the chips' short figures (b9528fbf), for Bo,
 * who holds two records and has a best on four others; the season's address is the page's own since
 * the records joined Recent form on one page (it was "/leaderboards?view=records").
 */
const BEFORE = {
  season: 16,
  seasonLabel: "Season 2026",
  seasons: [{"value": 16, "label": "Season 2026", "href": "/leaderboards"}],
  games: 32,
  records: [
    {"id": "kills", "label": "Most kills in a game", "definition": "", "holder": {"playerId": "ash", "value": "18", "unit": "kills", "championId": "Zed", "role": "MID", "kda": "18/2/7", "when": "2 Sep 2026", "href": "/leaderboards?match=OC1_001", "game": {"matchId": "OC1_001", "historyHref": "/players/ash/matches?match=OC1_001"}}, "yours": {"playerId": "bo", "value": "4", "unit": "kills", "championId": "Leona", "role": "SUPPORT", "kda": "4/4/6", "when": "6 Sep 2026", "href": "/leaderboards?match=OC1_029", "game": {"matchId": "OC1_029", "historyHref": "/players/bo/matches?match=OC1_029"}}},
    {"id": "assists", "label": "Most assists in a game", "definition": "", "holder": {"playerId": "bo", "value": "24", "unit": "assists", "championId": "Thresh", "role": "SUPPORT", "kda": "1/3/24", "when": "4 Sep 2026", "href": "/leaderboards?match=OC1_027", "game": {"matchId": "OC1_027", "historyHref": "/players/bo/matches?match=OC1_027"}}, "yours": null},
    {"id": "damage-per-minute", "label": "Most damage per minute", "definition": "Damage to champions, in a game of 15 minutes or more.", "holder": {"playerId": "cy", "value": "1,640", "unit": "damage/min", "championId": "Jinx", "role": "ADC", "kda": "9/1/4", "when": "7 Sep 2026", "href": "/leaderboards?match=OC1_030", "game": {"matchId": "OC1_030", "historyHref": "/players/cy/matches?match=OC1_030"}}, "yours": {"playerId": "bo", "value": "667", "unit": "damage/min", "championId": "Thresh", "role": "SUPPORT", "kda": "2/0/10", "when": "5 Sep 2026", "href": "/leaderboards?match=OC1_028", "game": {"matchId": "OC1_028", "historyHref": "/players/bo/matches?match=OC1_028"}}},
    {"id": "cs-per-minute", "label": "Most CS per minute", "definition": "Lane minions and monsters, in a game of 15 minutes or more.", "holder": {"playerId": "cy", "value": "9.8", "unit": "CS/min", "championId": "Jinx", "role": "ADC", "kda": "9/1/4", "when": "7 Sep 2026", "href": "/leaderboards?match=OC1_030", "game": {"matchId": "OC1_030", "historyHref": "/players/cy/matches?match=OC1_030"}}, "yours": {"playerId": "bo", "value": "6.7", "unit": "CS/min", "championId": "Thresh", "role": "SUPPORT", "kda": "2/0/10", "when": "5 Sep 2026", "href": "/leaderboards?match=OC1_028", "game": {"matchId": "OC1_028", "historyHref": "/players/bo/matches?match=OC1_028"}}},
    {"id": "vision-per-minute", "label": "Most vision per minute", "definition": "Vision score, in a game of 15 minutes or more.", "holder": {"playerId": "bo", "value": "3.20", "unit": "vision/min", "championId": "Thresh", "role": "SUPPORT", "kda": "1/3/24", "when": "4 Sep 2026", "href": "/leaderboards?match=OC1_027", "game": {"matchId": "OC1_027", "historyHref": "/players/bo/matches?match=OC1_027"}}, "yours": null},
    {"id": "kda", "label": "Best KDA in a game", "definition": "(Kills + assists) ÷ deaths, in a game with 10 or more takedowns; no deaths counts as one.", "holder": {"playerId": "cy", "value": "13.0", "unit": "KDA", "championId": "Jinx", "role": "ADC", "kda": "9/1/4", "when": "7 Sep 2026", "href": "/leaderboards?match=OC1_030", "game": {"matchId": "OC1_030", "historyHref": "/players/cy/matches?match=OC1_030"}}, "yours": {"playerId": "bo", "value": "12.0", "unit": "KDA", "championId": "Thresh", "role": "SUPPORT", "kda": "2/0/10", "when": "5 Sep 2026", "href": "/leaderboards?match=OC1_028", "game": {"matchId": "OC1_028", "historyHref": "/players/bo/matches?match=OC1_028"}}},
    {"id": "win-streak", "label": "Longest win streak", "definition": "In the order the games were played.", "holder": {"playerId": "ash", "value": "5", "unit": "wins in a row", "championId": null, "role": null, "kda": null, "when": "5 Sep 2026", "href": null, "game": null}, "yours": {"playerId": "bo", "value": "2", "unit": "wins in a row", "championId": null, "role": null, "kda": null, "when": "5 Sep 2026", "href": null, "game": null}},
  ],
  multikillNote: "Counted from 31 of 32 games this season; the rest are left out, never counted as zero.",
};
/**
 * The view without what later changes add: each record's qualifier and short label, the multikills' short note, the
 * multikill board, which the multikill score replaced (Release 15: its own tests below; it was a tally of triple, quadra and
 * pentakills, rarest first), and the milestones, one list since 25 Nov 2026 (their own test below).
 */
const withoutAdditions = ({ multikillShort: _m, multikills: _b, milestones: _ms, ...r }: RecordsView) => ({
  ...r,
  records: r.records.map(({ qualifier: _q, short: _s, ...rest }) => rest),
});

describe("one page from one load", () => {
  it("builds Recent form and the season's records together, each the same as built alone", () => {
    const data = fixture();
    const page = buildLeaderboardsView(data, {}, "bo", { now: NOW });
    expect(page.form).toEqual(buildFormView(data, "bo", { now: NOW }));
    expect(page.records).toEqual(buildRecordsView(data, {}, "bo", { now: NOW }));
    expect(page.playerCount).toBe(3);
    expect(page.memberCount).toBe(3);
    expect(page.viewer).toBe("bo");
    expect(Object.keys(page.players)).toEqual(["ash", "bo", "cy"]);
    // Only a full window is listed on Recent form: Ash's 26 recent games; Bo and Cy, with 3 each, are not (no "not enough" group).
    expect(page.form.rows.map((r) => [r.playerId, r.place, r.status])).toEqual([["ash", 1, "established"]]);
    expect(page.form.window).toEqual({ games: 20, days: 60 });
  });

  it("gives the season to the records alone: Recent form counts the last 60 days whatever season the address names", () => {
    const data = { ...fixture(), seasons: [16, 17], currentSeason: 17 };
    const current = buildLeaderboardsView(data, {}, null, { now: NOW });
    const earlier = buildLeaderboardsView(data, { season: "16" }, null, { now: NOW });
    expect(current.records.season).toBe(17);
    expect(earlier.records.season).toBe(16);
    expect(earlier.records.games).toBeGreaterThan(current.records.games);
    expect(earlier.form).toEqual(current.form);
    // The multikills and the games on one champion follow the season the records name (the new season has no games yet);
    // mastery is all-time, the same in either. The season's choice stands in the records' title row only, and changes all three.
    expect(current.records.multikills.rows).toEqual([]);
    expect(earlier.records.multikills.rows.length).toBeGreaterThan(0);
    expect(current.records.milestones.items.filter((m) => m.kind === "games")).toEqual([]);
    expect(earlier.records.milestones.items.filter((m) => m.kind === "games").map((m) => m.playerId)).toEqual(["ash"]);
    expect(earlier.records.milestones.items.filter((m) => m.kind === "mastery")).toEqual(current.records.milestones.items.filter((m) => m.kind === "mastery"));
    expect(current.records.milestones.items.length).toBeGreaterThan(0);
    // Each season's address names it, but for the current one.
    expect(current.records.seasons.map((x) => x.href)).toEqual(["/leaderboards?season=16", "/leaderboards"]);
  });
});

describe("Records & achievements' display fields", () => {
  it("leave every figure, holder, game, date, link and milestone exactly as before", () => {
    expect(withoutAdditions(records("bo"))).toEqual(BEFORE);
    // The same team for a viewer off the board: no best of their own, nothing else changes.
    const off = withoutAdditions(records(null));
    expect(off).toEqual({ ...BEFORE, records: BEFORE.records.map((r) => ({ ...r, yours: null })) });
    // The public boards: the same figures, opening no game.
    const open = withoutAdditions(records(null, false));
    expect(open).toEqual({ ...BEFORE, seasons: [{ ...BEFORE.seasons[0]!, href: "/public/leaderboards" }], records: BEFORE.records.map((r) => ({ ...r, yours: null, holder: r.holder ? { ...r.holder, href: null, game: null } : null })) });
  });

  it("give each record the qualifier its row shows, from the rules' own thresholds", () => {
    expect(records("bo").records.map((r) => [r.id, r.qualifier])).toEqual([
      ["kills", null],
      ["assists", null],
      ["damage-per-minute", "to champions · 15+ min games"],
      ["cs-per-minute", "15+ min games"],
      ["vision-per-minute", "15+ min games"],
      ["kda", "10+ takedowns"],
      ["win-streak", "in game order"],
    ]);
    expect(Object.keys(RECORD_QUALIFIERS)).toHaveLength(7);
  });

  it("give each record a short label for the desktop's two-line cells, its full label kept", () => {
    expect(records("bo").records.map((r) => [r.label, r.short])).toEqual([
      ["Most kills in a game", "Most kills"],
      ["Most assists in a game", "Most assists"],
      ["Most damage per minute", "Damage/min"],
      ["Most CS per minute", "CS/min"],
      ["Most vision per minute", "Vision/min"],
      ["Best KDA in a game", "Best KDA"],
      ["Longest win streak", "Win streak"],
    ]);
    expect(Object.keys(RECORD_SHORT)).toHaveLength(7);
  });

  it("list the milestones most meaningful first, each player's best before anyone's second, the figures through format.ts", () => {
    const { items, more } = records("bo").milestones;
    // 1M mastery (the highest step) first; then each other player's best (500K steps, the further past it first); then Ash's next
    // ones by step, this season's games before all-time mastery within a step, then how far past it.
    expect(items.map((m) => [m.playerId, m.kind, m.championId, m.short, m.unit, m.milestone, m.tier])).toEqual([
      ["ash", "mastery", "Riven", "1.2M", "mastery", "1M+", 3],
      ["bo", "mastery", "Thresh", "512K", "mastery", "500K+", 2],
      ["cy", "mastery", "Jinx", "510K", "mastery", "500K+", 2],
      ["ash", "games", "Riven", "25", "games", "25+ games", 1],
      ["ash", "mastery", "Zed", "486K", "mastery", "100K+", 1],
      ["ash", "mastery", "Yasuo", "333K", "mastery", "100K+", 1],
      ["ash", "mastery", "Yone", "288K", "mastery", "100K+", 1],
      ["ash", "mastery", "Akali", "150K", "mastery", "100K+", 1],
    ]);
    expect(more).toBe(0);
    expect(items[0]!.value).toBe("1.2M mastery points");
    expect(items[3]!.value).toBe("25 games this season");
    // The same functions the words come from.
    expect([formatCompactCount(486_400), formatCompactCount(1_204_500), formatCount(25)]).toEqual(["486K", "1.2M", "25"]);
  });
});

describe("the multikill board on the fixed team", () => {
  /*
    The board (10 Dec 2026): each multikill once at its largest, every member with a season game,
    sorted on the page. Ash's 26 games with counts: 25 Riven games on top, each a double, and the Zed
    game in mid whose nested counters {3, 1, 1, 1} hold two doubles and a pentakill → 28 multikills,
    107.7 per 100 games. Bo and Cy have three games each (Cy's third without Riot's counts).
  */
  const POOL = [
    { position: "TOP", championId: "Riven", games: 75, nested: 66, separate: 70 },
    { position: "UTILITY", championId: "Thresh", games: 40, nested: 4, separate: 4 },
    { position: null, championId: "Riven", games: 5, nested: 0, separate: 0 },
  ];
  // Every member's own rows, empty unless given: nobody's matches hold a pool row of their champions here.
  const ratesTable = (season = 16, rule: "nested" | "separate" = "nested", own: Record<string, OwnRateRow[]> = { ash: [], bo: [], cy: [] }) => championRateTable(buildChampionRates(POOL, { season, rule, now: NOW, current: true, own }));
  const board = (opts: Partial<Parameters<typeof buildLeaderboardsView>[3]> = {}, viewer: string | null = "bo", data = fixture()) =>
    buildLeaderboardsView(data, {}, viewer, { now: NOW, ...opts }).records.multikills;

  it("lists every member with a season game, each multikill once, with games, rate and the viewer's own row", () => {
    const m = board({ multikillRates: ratesTable() });
    expect(m.rows.map((r) => r.playerId)).toEqual(["ash", "bo", "cy"]);
    const ash = m.rows[0]!;
    expect([ash.games, ash.counted, ash.total, ash.status]).toEqual([26, 26, 28, "ranked"]);
    expect(ash.events).toEqual({ double: 27, triple: 0, quadra: 0, penta: 1 });
    expect(ash.rate).toBeCloseTo(107.69, 1);
    expect(m.rows.find((r) => r.playerId === "bo")!.you).toBe(true);
    expect(ash.you).toBe(false);
    // Nothing of the retired score reaches the page.
    expect(JSON.stringify(m)).not.toMatch(/"score"|breakdown|averageBasis|luck/);
  });

  it("with the season's champion rates, compares Ash on the same champions and roles (Riven on top in the pool covers 25 of 26 games)", () => {
    const m = board({ multikillRates: ratesTable() });
    expect(m.comparison).toBe("champion");
    const ash = m.rows[0]!;
    expect(ash.comparison).toBe("ok");
    expect(ash.performance).not.toBeNull();
    // The page sends what the board draws: no expected count, no compared games.
    expect(Object.keys(ash)).not.toContain("expected");
    expect(Object.keys(ash)).not.toContain("compared");
    expect(m.lines.performance).toBe("Extra multikills per 100 games vs. others on the same champion and role.");
    expect(m.lines.rate).toBe("Multikills per 100 games.");
    expect(m.lines.total).toBe("Every multikill this season, each counted once at its largest.");
    expect([m.comparisonPool, m.comparisonShare, m.rankedFrom, m.provisionalFrom]).toEqual([25, 0.8, 20, 10]);
  });

  it("compares each member with the pool less their own matches (leave-one-out): Ash's opponents on Riven leave his baseline", () => {
    // Ash's matches hold 40 of the pool's 75 Riven top games, with 20 multikills: his opponents and allies, not him.
    const own = { ash: [["TOP", "Riven", 40, 20]] as OwnRateRow[], bo: [], cy: [] };
    const shared = board({ multikillRates: ratesTable() }).rows[0]!;
    const loo = board({ multikillRates: ratesTable(16, "nested", own) }).rows[0]!;
    // Without his matches the pool made 46 in 35 Riven top games (pulled: (46 + 25 × 0.448) ÷ 60 = 0.953 a game), more than the
    // shared 66 in 75 (0.818): his Performance falls by the difference over his 25 Riven games.
    const perGame = (made: number, games: number) => Math.round((1000 * (made + 25 * ROLE_RATE.TOP)) / (games + 25)) / 1000;
    expect(loo.performance! - shared.performance!).toBeCloseTo((-100 * 25 * (perGame(46, 35) - perGame(66, 75))) / 26, 6);
    // The others' baselines are untouched by Ash's rows.
    expect(board({ multikillRates: ratesTable(16, "nested", own) }).rows[1]!.performance).toBe(board({ multikillRates: ratesTable() }).rows[1]!.performance);
  });

  it("gives a member with no own rows stored (linked since the refresh) no comparison, never the shared baseline", () => {
    const m = board({ multikillRates: ratesTable(16, "nested", { ash: [], bo: [] }) });
    expect(m.comparison).toBe("champion");
    const cy = m.rows.find((r) => r.playerId === "cy")!;
    expect([cy.comparison, cy.performance]).toEqual(["none", null]);
    expect(m.rows.find((r) => r.playerId === "ash")!.comparison).toBe("ok");
  });

  it("without champion rates, or with another season's, or counted under the other rule, has no comparison and says so", () => {
    for (const opts of [{}, { multikillRates: ratesTable(15) }, { multikillRates: ratesTable(16, "separate") }]) {
      const m = board(opts);
      expect(m.comparison).toBe("none");
      expect(m.rows.every((r) => r.performance === null && r.comparison === "none")).toBe(true);
      expect(m.lines.performance).toBe("The comparison data couldn't be read just now, so nobody is placed on Performance.");
      // The counts still stand.
      expect(m.rows[0]!.total).toBe(28);
    }
  });

  it("takes the counting rule every page shares when given, and uses a table counted under that rule", () => {
    const separate = readCountingRule({ withTriple: 400, outOfOrder: 250 });
    const m = board({ multikillCounting: separate, multikillRates: ratesTable(16, "separate") });
    expect([m.rule, m.ruleShown, m.comparison]).toEqual(["separate", true, "champion"]);
    expect(board({ multikillCounting: separate, multikillRates: ratesTable(16, "nested") }).comparison).toBe("none");
    const nested = board({ multikillCounting: readCountingRule({ withTriple: 900, outOfOrder: 0 }) });
    expect([nested.rule, nested.ruleShown]).toEqual(["nested", true]);
    // Fewer than 20 games with a triple: assumed nested, not shown as measured.
    expect([board().rule, board().ruleShown]).toEqual(["nested", false]);
  });
});

describe("who the boards show: active players only (a counted game and a successful data update within 30 days)", () => {
  const at = (days: number) => T0 + days * DAY;
  /** A team of three: Ash (26 games to day 14), Bo and Cy (3 each); each player's last successful read given. */
  const withSync = (sync: Record<string, number | null>, extra: LeaderboardGame[] = []): LeaderboardData => {
    const data = fixture();
    return { ...data, games: [...data.games, ...extra], players: data.players.map((p) => ({ ...p, lastSyncedAt: sync[p.id] === undefined ? at(29) : sync[p.id]! })) };
  };

  it("hides a player whose account has not been read successfully in 30 days, though they have games: on every board, the count too", () => {
    const page = buildLeaderboardsView(withSync({ ash: at(-1) }), {}, null, { now: NOW });
    expect(page.playerCount).toBe(2);
    expect(page.memberCount).toBe(3);
    expect(Object.keys(page.players)).toEqual(["bo", "cy"]);
    expect(page.form.rows).toEqual([]);
    expect(page.records.multikills.rows.map((r) => r.playerId)).toEqual(["bo", "cy"]);
    // Records and milestones among the active players: Ash's kills record (18) moves to the best active player's game.
    expect(page.records.records.every((r) => r.holder === null || r.holder.playerId !== "ash")).toBe(true);
    expect(page.records.records.find((r) => r.id === "kills")!.holder!.playerId).not.toBe("ash");
    expect(page.records.milestones.items.map((m) => m.playerId)).toEqual(["bo", "cy"]);
    // Nothing of Ash reaches the page.
    expect(JSON.stringify(page)).not.toContain('"ash"');
  });

  it("hides a player whose account was read but who has played no counted game in 30 days (a sync alone is not activity)", () => {
    // At day 45 Bo's last game (day 5), Cy's (day 8) and Ash's (day 14) are over 30 days old: read on day 44, nobody is active.
    const later = new Date(at(45));
    const page = buildLeaderboardsView(withSync({ ash: at(44), bo: at(44), cy: at(44) }), {}, null, { now: later });
    expect(page.playerCount).toBe(0);
    expect(page.players).toEqual({});
    // A remake or an unsupported queue does not count as a game.
    const remake = { ...fixture().games[0]!, matchId: "OC1_R", playerId: "bo", gameCreation: at(43), durationS: 200 };
    const aram = { ...fixture().games[0]!, matchId: "OC1_A", playerId: "bo", gameCreation: at(43), queueId: 450 };
    expect(buildLeaderboardsView(withSync({ ash: at(44), bo: at(44), cy: at(44) }, [remake, aram]), {}, null, { now: later }).playerCount).toBe(0);
  });

  it("shows a returning player again with their next game and its sync, ranked again among the others with no place skipped", () => {
    const later = new Date(at(45));
    const back = { ...fixture().games[0]!, matchId: "OC1_BACK", playerId: "bo", gameCreation: at(44), patch: "16.18" };
    // Before the game is synced, Bo is away like the others; with it, Bo is back.
    expect(buildLeaderboardsView(withSync({ ash: at(10), bo: at(44), cy: at(44) }), {}, null, { now: later }).playerCount).toBe(0);
    const page = buildLeaderboardsView(withSync({ ash: at(10), bo: at(44), cy: at(44) }, [back]), {}, null, { now: later });
    expect(Object.keys(page.players)).toEqual(["bo"]);
    expect(page.playerCount).toBe(1);
  });

  it("ranks again among the players shown: an inactive leader leaves no gap on Recent form or the multikills", () => {
    // Di, the best of all (20 wins of 20 and many multikills), is away: read 40 days ago. Ash is then first, place 1.
    const di = Array.from({ length: 30 }, (_, i): LeaderboardGame => ({ ...fixture().games[0]!, matchId: `OC1_D${i}`, playerId: "di", gameCreation: at(2 + i * 0.3), win: true, extra: { doubleKills: 4, tripleKills: 2, quadraKills: 1, pentaKills: 1 } }));
    const base = withSync({}, di);
    const data = { ...base, players: [...base.players, { ...base.players[0]!, id: "di", name: "Di", lastSyncedAt: at(-10) }] };
    const page = buildLeaderboardsView(data, {}, null, { now: NOW });
    expect(page.form.rows.map((r) => [r.playerId, r.place])).toEqual([["ash", 1]]);
    expect(page.records.multikills.rows.map((r) => r.playerId)).toEqual(["ash", "bo", "cy"]);
    // The same team with Di read yesterday: Di first on both, Ash second.
    const active = { ...data, players: data.players.map((p) => (p.id === "di" ? { ...p, lastSyncedAt: at(29) } : p)) };
    const all = buildLeaderboardsView(active, {}, null, { now: NOW });
    expect(all.form.rows.map((r) => [r.playerId, r.place])).toEqual([["di", 1], ["ash", 2]]);
    expect(all.records.multikills.rows.map((r) => r.playerId)).toEqual(["ash", "bo", "cy", "di"]);
    // The page ranks them: Di first on Total, Ash second.
    expect(rankMultikills(all.records.multikills.rows, "total", (id) => id).map((r) => r.playerId).slice(0, 2)).toEqual(["di", "ash"]);
    // A fixed baseline: who else is shown changes nothing of Ash's figures.
    expect(page.records.multikills.rows[0]).toEqual(all.records.multikills.rows[0]);
  });

  it("never sends a sync time, or anything of the rule's facts, to the page", () => {
    const page = buildLeaderboardsView(fixture(), {}, "bo", { now: NOW });
    expect(JSON.stringify(page)).not.toMatch(/lastSyncedAt|lastGameAt|syncCursor/);
  });
});
