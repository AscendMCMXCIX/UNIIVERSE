import { describe, expect, it } from "vitest";
import { cardLookFor } from "@/domain/card-style";
import type { LeaderboardGame, LeaderboardMastery } from "@/domain/leaderboards";
import { formatCompactCount, formatCount } from "@/lib/format";
import { readCountingRule, scoreMember, type ScoreGame } from "@/domain/multikill-score";
import { buildChampionRates, championRateTable } from "@/domain/multikill-champion-rates";
import { averageLines, buildFormView, buildLeaderboardsView, buildRecordsView, leaderboardsHref, parseLeaderboardsQuery, RECORD_QUALIFIERS, RECORD_SHORT, type RecordsView } from "./recent-view";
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
    The score (1 Dec 2026): each multikill once at its largest, against the average for the roles
    played. Ash's 26 games with counts: 25 Riven games on top, each a double, and the Zed game in mid
    whose nested counters {3, 1, 1, 1} hold two doubles and a pentakill → 28 multikills; role average
    25 × 0.448 + 1 × 0.646 = 11.846 → 11.8 → 100 × (28 + 20) ÷ (11.8 + 20) = 151, luck ±11. Bo and Cy,
    with 3 games each, have no place: they are not listed. Fewer than 20 games with a triple: the
    counting rule is assumed nested, and said so.
  */
  it("lists Ash alone (26 games: 28 multikills against 11.8 → 151), each multikill once; Bo and Cy, under 20 games with counts, not at all", () => {
    const m = records("bo").multikills;
    expect(m.rows.map((r) => [r.playerId, r.status, r.place, r.score, r.gamesText, r.gamesSpoken, r.madeText, r.average])).toEqual([["ash", "ranked", 1, "151", "26", "26 games with multikill counts", "28", "11.8"]]);
    const ash = m.rows[0]!;
    // Shown: each multikill once (the pentakill is not also a double, a triple and a quadra); Riot's counters kept for the record.
    expect(ash.counts).toEqual({ double: 27, triple: 0, quadra: 0, penta: 1 });
    expect(ash.riot).toEqual({ double: 28, triple: 1, quadra: 1, penta: 1 });
    expect(ash.made).toBe(28);
    expect(ash.averageParts).toBe("TOP:25×0.448,MID:1×0.646");
    expect(ash.words).toEqual(["26 games", "28 multikills", "role avg 11.8", "1 penta"]);
    expect(ash.you).toBe(false);
    // The role icon: most played over the score's games.
    expect(ash.role).toEqual({
      kind: "role",
      roles: ["TOP"],
      label: "Most played: Top, 96% of 26 games",
      rows: [
        { role: "TOP", label: "Top", share: "96%", games: "25 games", text: "Top — 96% (25 games)" },
        { role: "MID", label: "Mid", share: "4%", games: "1 game", text: "Mid — 4% (1 game)" },
      ],
    });
  });

  it("without the champion rates, gives the Score breakdown its four lines on the role averages: the made, the role average per position, the arithmetic that gives the score, luck", () => {
    const b = records("bo").multikills.rows[0]!.breakdown;
    expect(b.made).toEqual({ text: "28 multikills in 26 games", kinds: ["27 doubles", "1 penta"] });
    expect(b.average).toEqual({
      basis: "role",
      lines: [
        { role: "TOP", games: "25 Top games", count: 25, rate: "0.448", average: "11.2" },
        { role: "MID", games: "1 Mid game", count: 1, rate: "0.646", average: "0.6" },
      ],
      total: "11.8",
    });
    expect(b.calculation).toEqual({ made: "28", average: "11.8", cushion: "20", score: "151" });
    // The third line, worked out from its own terms as shown, gives the score shown.
    const { made, average, cushion, score } = b.calculation;
    expect(Math.round((100 * (Number(made) + Number(cushion))) / (Number(average) + Number(cushion)))).toBe(Number(score));
    expect(b.luck).toBe("±11");
    expect(b.coverage).toBeNull();
  });

  it("without the champion rates, says so in plain words: ranked against the role averages, the formula and the role averages with their source, how to read it, and how Riot's counters are read", () => {
    const m = records(null).multikills;
    expect(m.averageBasis).toBe("role");
    expect(m.basis).toBe("Ranked against the role averages: the champion averages couldn't be read just now.");
    expect(m.explain).toEqual([
      "Score = 100 × (multikills + 20) ÷ (average + 20), so 100 means as many multikills as an average player on the same roles over as many games, and the +20 on both sides keeps a short lucky run from topping the board.",
      "Each multikill counts once, at its largest. Average per game: Top 0.448, Jungle 0.673, Mid 0.646, Bottom 0.960, Support 0.145 (other players in our games, 21,799 games in all, 27 Nov 2026). The champion averages couldn't be read just now, so champions aren't adjusted for this time; queues aren't either.",
    ]);
    expect(m.averageTip).toBe("The average for the roles played, over as many games (the champion averages couldn't be read just now)");
    expect(m.rows[0]!.words).toEqual(["26 games", "28 multikills", "role avg 11.8", "1 penta"]);
    expect(m.rows[0]!.averageParts).toBe("TOP:25×0.448,MID:1×0.646");
    expect(m.legend).toEqual(["100 = role average", "Scores within about 10 can swap on luck"]);
    expect(m.cushion).toBe(20);
    expect(m.rule).toBe("nested");
    expect(m.ruleShown).toBe(false);
    expect(m.ruleText).toBe("Each multikill counts once, at its largest. Riot's counters are read as nested, the reading that can never count one twice.");
    expect(m.rankedFrom).toBe(20);
    // Never a raw percentage improvement; nothing of the retired score.
    expect(JSON.stringify(m)).not.toMatch(/% more|30%|typical|points|champions and roles/);
  });

  /*
    With the season's champion rates (1 Dec 2026, the owner's decision: fair across champions and
    roles): the pool has 75 Riven games on top with 66 multikills, so Riven on top is (66 + 25 × 0.448)
    ÷ (75 + 25) = 0.772 a game; the pool has no Zed in mid, so that game keeps Mid's 0.646. Ash's
    average: 25 × 0.772 + 0.646 = 19.946 → 19.9 → 100 × 48 ÷ 39.9 = 120.3 → 120, luck ±11.
  */
  const ratesTable = (season = 16, rule: "nested" | "separate" = "nested") =>
    championRateTable(
      buildChampionRates(
        [
          { position: "TOP", championId: "Riven", games: 75, nested: 66, separate: 70 },
          { position: "UTILITY", championId: "Thresh", games: 40, nested: 4, separate: 4 },
          { position: null, championId: "Riven", games: 5, nested: 0, separate: 0 },
        ],
        { season, rule, now: NOW, current: true },
      ),
    );
  const championRecords = (viewer: string | null = null) => buildLeaderboardsView(fixture(), {}, viewer, { now: NOW, multikillRates: ratesTable() }).records.multikills;

  it("with the champion rates, holds each game to its champion in its role: Riven on top 0.772 a game, Zed in mid (not in the pool) Mid's 0.646 → 19.9 → 120", () => {
    const m = championRecords();
    expect(m.averageBasis).toBe("champion");
    const ash = m.rows[0]!;
    expect([ash.madeText, ash.average, ash.score]).toEqual(["28", "19.9", "120"]);
    expect(ash.averageParts).toBe("TOP:25:19300,MID:1:646");
    expect(ash.words).toEqual(["26 games", "28 multikills", "avg 19.9", "1 penta"]);
    expect(ash.averageSpoken).toBe("for the same champions and roles");
    const b = ash.breakdown;
    expect(b.average).toEqual({
      basis: "champion",
      lines: [
        { role: "TOP", games: "25 Top games", count: 25, rate: "0.772", average: "19.3" },
        { role: "MID", games: "1 Mid game", count: 1, rate: "0.646", average: "0.6" },
      ],
      total: "19.9",
    });
    expect(b.calculation).toEqual({ made: "28", average: "19.9", cushion: "20", score: "120" });
    expect(Math.round((100 * (28 + 20)) / (19.9 + 20))).toBe(120);
    expect(b.luck).toBe("±11");
  });

  it("with the champion rates, says the average is for the same champions and roles, how it is made (the pool, the pull of K games), and that queues are not adjusted for", () => {
    const m = championRecords();
    expect(m.basis).toBe("Ranked against the average for the same champions and roles.");
    expect(m.averageTip).toBe("The average for the same champions and roles, over as many games");
    expect(m.explain).toEqual([
      "Score = 100 × (multikills + 20) ÷ (average + 20), so 100 means as many multikills as an average player on the same champions and roles over as many games, and the +20 on both sides keeps a short lucky run from topping the board.",
      "Each multikill counts once, at its largest. Each game's average is its champion's multikills per game in that role among the other players in our games this season (120 games), pulled towards the role's average (Top 0.448, Jungle 0.673, Mid 0.646, Bottom 0.960, Support 0.145) by 25 games, so a champion seen in few games counts close to its role. Champions and roles are adjusted for; queues aren't.",
    ]);
    expect(m.legend).toEqual(["100 = the average", "Scores within about 10 can swap on luck"]);
    // Nothing of any other player but the pool's size reaches the page: no champion's own pool figures.
    expect(JSON.stringify(m)).not.toMatch(/Thresh|"66"|75 games/);
  });

  it("uses champion rates only for their own season: another season's table leaves the role averages, said so", () => {
    const m = buildLeaderboardsView(fixture(), {}, null, { now: NOW, multikillRates: ratesTable(15) }).records.multikills;
    expect(m.averageBasis).toBe("role");
    expect(m.rows[0]!.score).toBe("151");
  });

  /*
    A new season (docs/TEAM_LEADERBOARDS.md, "At a new season"): the same games on game version 17 (Season 2027), the role
    averages still the ones measured on season 16's games (ROLE_RATE_SOURCE). Each says whose games they were measured on, in the
    ⓘ and in the breakdown; a Season 2026 board says nothing more than before (the tests above).
  */
  const season2027 = (): LeaderboardData => {
    const data = fixture();
    return { ...data, games: data.games.map((g) => (g.patch === "16.18" ? { ...g, patch: "17.2" } : g)), currentSeason: 17, seasons: [16, 17] };
  };

  it("in another season than the role averages' own, names their season: the ⓘ and each breakdown say they were measured on our Season 2026 games", () => {
    // On the role averages alone (no champion rates): the ⓘ's source and a line under the average.
    const role = buildLeaderboardsView(season2027(), {}, null, { now: NOW }).records;
    expect(role.season).toBe(17);
    expect(role.multikills.averageBasis).toBe("role");
    expect(role.multikills.explain[1]).toBe(
      "Each multikill counts once, at its largest. Average per game: Top 0.448, Jungle 0.673, Mid 0.646, Bottom 0.960, Support 0.145 (other players in our Season 2026 games, 21,799 games in all, 27 Nov 2026). The champion averages couldn't be read just now, so champions aren't adjusted for this time; queues aren't either.",
    );
    const ash = role.multikills.rows[0]!;
    expect(ash.score).toBe("151");
    expect(ash.breakdown.average.source).toBe("Role averages from our Season 2026 games.");
    // With the season's own champion rates: their pool is this season's, the role averages they are pulled towards Season 2026's.
    const champion = buildLeaderboardsView(season2027(), {}, null, { now: NOW, multikillRates: ratesTable(17) }).records.multikills;
    expect(champion.averageBasis).toBe("champion");
    expect(champion.explain[1]).toBe(
      "Each multikill counts once, at its largest. Each game's average is its champion's multikills per game in that role among the other players in our games this season (120 games), pulled towards the role's average in our Season 2026 games (Top 0.448, Jungle 0.673, Mid 0.646, Bottom 0.960, Support 0.145) by 25 games, so a champion seen in few games counts close to its role. Champions and roles are adjusted for; queues aren't.",
    );
    expect(champion.rows[0]!.score).toBe("120");
    expect(champion.rows[0]!.breakdown.average.source).toBe("Champion rates from our games this season (120 games), pulled towards the role averages of our Season 2026 games.");
    // Season 2026's stored champion rates are not 2027's: the board holds each game to the role averages, and names their season.
    const stale = buildLeaderboardsView(season2027(), {}, null, { now: NOW, multikillRates: ratesTable(16) }).records.multikills;
    expect(stale.averageBasis).toBe("role");
    expect(stale.explain[1]).toMatch(/other players in our Season 2026 games/);
    expect(stale.rows[0]!.breakdown.average.source).toBe("Role averages from our Season 2026 games.");
    // A Season 2026 board: no line of the kind, its words as before.
    expect(records(null).multikills.rows[0]!.breakdown.average.source).toBeUndefined();
    expect(championRecords().rows[0]!.breakdown.average.source).toBeUndefined();
    expect(championRecords().explain[1]).not.toMatch(/Season 2026/);
  });

  it("in a new season's first days its champion rates' pool is empty until its games arrive: every game is then held to its role's average exactly, the same score as the role averages give", () => {
    // What the first page load of Season 2027 stores before any 2027 game (multikill-rates-store.ts, loadMultikillRates), kept until
    // the next daily refresh works the season out again: the season's pool, empty.
    const empty = championRateTable(buildChampionRates([], { season: 17, rule: "nested", now: NOW, current: true }));
    expect(empty.poolGames).toBe(0);
    const m = buildLeaderboardsView(season2027(), {}, null, { now: NOW, multikillRates: empty }).records.multikills;
    expect(m.averageBasis).toBe("champion");
    const ash = m.rows[0]!;
    // (0 + 25 × 0.448) ÷ (0 + 25) = 0.448: Top's own rate, and Mid's 0.646, so 11.8 → 151 as on the role averages alone.
    expect([ash.average, ash.score]).toEqual(["11.8", "151"]);
    expect(ash.averageParts).toBe("TOP:25:11200,MID:1:646");
    expect(ash.breakdown.average.lines.map((l) => l.rate)).toEqual(["0.448", "0.646"]);
    expect(m.explain[1]).toMatch(/among the other players in our games this season \(0 games\), pulled towards the role's average in our Season 2026 games/);
    expect(ash.breakdown.average.source).toBe("Champion rates from our games this season (0 games), pulled towards the role averages of our Season 2026 games.");
  });

  it("uses champion rates only when counted under the board's own rule: a table counted under the other leaves the role averages, said so", () => {
    // The board reads Riot's counters as nested (the fixture's games, or the shared reading); a table whose pool was
    // counted as separate would hold the members' multikills to multikills counted another way.
    expect(championRecords().rule).toBe("nested");
    const m = buildLeaderboardsView(fixture(), {}, null, { now: NOW, multikillRates: ratesTable(16, "separate") }).records.multikills;
    expect(m.averageBasis).toBe("role");
    expect(m.rows[0]!.score).toBe("151");
    expect(m.rows[0]!.breakdown.average.basis).toBe("role");
    expect(m.explain[1]).toMatch(/couldn't be read just now/);
    // The shared reading decides as well: told the counters are separate, the separate table is the board's own.
    const separate = readCountingRule({ withTriple: 900, outOfOrder: 900 });
    expect(separate.rule).toBe("separate");
    expect(buildLeaderboardsView(fixture(), {}, null, { now: NOW, multikillCounting: separate, multikillRates: ratesTable(16, "separate") }).records.multikills.averageBasis).toBe("champion");
    expect(buildLeaderboardsView(fixture(), {}, null, { now: NOW, multikillCounting: separate, multikillRates: ratesTable(16, "nested") }).records.multikills.averageBasis).toBe("role");
  });

  it("takes the counting rule every page shares when given: shown by the stored games, and read the same way", () => {
    const multikillCounting = readCountingRule({ withTriple: 900, outOfOrder: 0 });
    const m = buildLeaderboardsView(fixture(), {}, null, { now: NOW, multikillCounting }).records.multikills;
    expect(m.ruleShown).toBe(true);
    expect(m.ruleText).toBe("Each multikill counts once, at its largest: a pentakill is not also counted as a double, triple and quadra.");
    expect(m.rows[0]!.score).toBe("151");
    // Separate counters: the Zed game's {3, 1, 1, 1} is then three doubles, a triple, a quadra and a penta.
    const separate = buildLeaderboardsView(fixture(), {}, null, { now: NOW, multikillCounting: readCountingRule({ withTriple: 400, outOfOrder: 250 }) }).records.multikills;
    expect(separate.rows[0]!.made).toBe(31);
    expect(separate.ruleText).toBe("Each multikill counts once, at its largest, as Riot's own counters already count them.");
  });
});

describe("the role average's lines as the breakdown writes them", () => {
  const roles = (games: ScoreGame[]) => {
    const s = scoreMember("x", games, "nested");
    return { roles: s.roles, average: s.average };
  };
  const on = (n: number, role: ScoreGame["role"]): ScoreGame[] => Array.from({ length: n }, () => ({ role, counts: { double: 0, triple: 0, quadra: 0, penta: 0 } }));

  it("take one decimal where the lines add up to the total shown: 60 Mid and 40 Top games, 38.8 + 17.9 = 56.7", () => {
    const { roles: r, average } = roles([...on(60, "MID"), ...on(40, "TOP")]);
    expect(averageLines(r, average)).toEqual([
      { role: "MID", games: "60 Mid games", count: 60, rate: "0.646", average: "38.8" },
      { role: "TOP", games: "40 Top games", count: 40, rate: "0.448", average: "17.9" },
    ]);
  });

  it("take two decimals where one would not add up: 25 Mid and 5 Jungle games are 16.15 + 3.365 = 19.515 → 19.5, written 16.15 + 3.37 (16.2 + 3.4 would make 19.6)", () => {
    const { roles: r, average } = roles([...on(25, "MID"), ...on(5, "JUNGLE")]);
    expect(average).toBe(19.5);
    const lines = averageLines(r, average);
    expect(lines.map((l) => l.average)).toEqual(["16.15", "3.37"]);
    expect(Math.round(lines.reduce((s, l) => s + Number(l.average), 0) * 10) / 10).toBe(19.5);
  });

  it("name a game with no position, held to every position's rate", () => {
    const { roles: r, average } = roles([...on(30, "SUPPORT"), ...on(1, null)]);
    expect(averageLines(r, average)).toEqual([
      { role: "SUPPORT", games: "30 Support games", count: 30, rate: "0.145", average: "4.35" },
      { role: null, games: "1 game with no position", count: 1, rate: "0.574", average: "0.57" },
    ]);
    // 4.35 + 0.574 = 4.924 → 4.9 (one decimal each, 4.4 + 0.6, would make 5.0).
    expect(average).toBe(4.9);
  });

  it("always add up to the total shown, for many members (random games on every role)", () => {
    let seed = 11;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const kinds: ScoreGame["role"][] = ["TOP", "JUNGLE", "MID", "ADC", "SUPPORT", null];
    for (let i = 0; i < 2000; i++) {
      const games = kinds.flatMap((role) => on(rand() < 0.5 ? 0 : Math.floor(rand() * 120), role));
      if (!games.length) continue;
      const { roles: r, average } = roles(games);
      const lines = averageLines(r, average);
      // Added up as written (in thousandths, so no float rounding) and rounded half up to one decimal, as a reader would.
      const thousandths = lines.reduce((s, l) => s + Math.round(Number(l.average.replace(/,/g, "")) * 1000), 0);
      expect(Math.round(thousandths / 100)).toBe(Math.round(average * 10));
    }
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
    expect(page.records.multikills.rows).toEqual([]);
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
    expect(page.records.multikills.rows.map((r) => [r.playerId, r.place])).toEqual([["ash", 1]]);
    // The same team with Di read yesterday: Di first on both, Ash second.
    const active = { ...data, players: data.players.map((p) => (p.id === "di" ? { ...p, lastSyncedAt: at(29) } : p)) };
    const all = buildLeaderboardsView(active, {}, null, { now: NOW });
    expect(all.form.rows.map((r) => [r.playerId, r.place])).toEqual([["di", 1], ["ash", 2]]);
    expect(all.records.multikills.rows.map((r) => r.playerId)).toEqual(["di", "ash"]);
    // Fixed role averages: who else is shown changes nothing of Ash's score.
    expect(page.records.multikills.rows[0]!.breakdown.calculation).toEqual(all.records.multikills.rows[1]!.breakdown.calculation);
  });

  it("never sends a sync time, or anything of the rule's facts, to the page", () => {
    const page = buildLeaderboardsView(fixture(), {}, "bo", { now: NOW });
    expect(JSON.stringify(page)).not.toMatch(/lastSyncedAt|lastGameAt|syncCursor/);
  });
});
