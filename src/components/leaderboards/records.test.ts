import { describe, expect, it, vi } from "vitest";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cardLookFor } from "@/domain/card-style";
import type { BoardPlayer, MultikillRow, MultikillsView, RecordHolder, RecordsView, RecordView } from "@/server/leaderboards/recent-view";
import { RECORD_SHORT } from "@/server/leaderboards/recent-view";
import { Milestones, SeasonRecords } from "./records";
import { figureCell, Multikills } from "./multikills";

// The season's choice (a client component) asks for the router, which a markup test has none of.
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => {} }) }));

/*
  The season's records and achievements as markup (the Leaderboards page's boards beside and under
  Recent form), for the states the demo never shows (its viewer has no profile, every record has a
  holder, and nothing is public): the viewer's own best and a record they hold, a record nobody holds
  yet, a shared place, a split and an unknown role, the team-wide fallback, the public boards linking
  nowhere, empty multikills and milestones. The browser tests check the layout; this checks what each
  cell and row says and how.
*/

const NAMES: Record<string, string> = { ash: "Ash", bo: "Bo", cy: "Cy", dee: "Dee" };
const players = (profiles: boolean) => (id: string): BoardPlayer => ({ id, name: NAMES[id]!, profileHref: profiles ? `/players/${id}` : null, avatarUrl: null, look: cardLookFor({ id }) });
const champ = (id: string | null) => (id ? { id, name: id === "MissFortune" ? "Miss Fortune" : id, portraitUrl: "" } : null);

const holder = (o: Partial<RecordHolder> & Pick<RecordHolder, "playerId" | "value" | "unit">, profiles = true): RecordHolder => ({ championId: "Zed", role: "MID", kda: "18/2/7", when: "2 Sep 2026", href: profiles ? "/leaderboards?match=OC1_001" : null, game: profiles ? { matchId: "OC1_001", historyHref: `/players/${o.playerId}/matches?match=OC1_001` } : null, ...o });
const record = (o: Partial<RecordView> & Pick<RecordView, "id" | "label">): RecordView => ({ short: RECORD_SHORT[o.id], definition: "", qualifier: null, holder: null, yours: null, ...o });

/**
 * The Multikills board as the view sends it (every active member's figures; the page places them): Ash placed on every sort;
 * Cy ranked on games but thin on comparison (unplaced on Performance), with games that carry no counts; Bo (the viewer)
 * provisional (14 counted games); Dee with too few games.
 */
const mk = (o: Partial<MultikillRow> & Pick<MultikillRow, "playerId">): MultikillRow => ({
  games: 40,
  counted: 40,
  events: { double: 25, triple: 2, quadra: 0, penta: 1 },
  total: 28,
  rate: 70,
  performance: 12.4,
  comparison: "ok",
  status: "ranked",
  you: false,
  ...o,
});
const MULTIKILLS: MultikillsView = {
  rows: [
    mk({ playerId: "ash" }),
    mk({ playerId: "cy", games: 25, counted: 21, events: { double: 4, triple: 0, quadra: 0, penta: 0 }, total: 4, rate: 400 / 21, performance: -5.71, comparison: "thin" }),
    mk({ playerId: "bo", games: 14, counted: 14, events: { double: 1, triple: 0, quadra: 0, penta: 0 }, total: 1, rate: 100 / 14, performance: -14.29, status: "provisional", you: true }),
    mk({ playerId: "dee", games: 5, counted: 5, events: { double: 0, triple: 1, quadra: 0, penta: 0 }, total: 1, rate: 20, performance: 0, status: "not-enough" }),
  ],
  comparison: "champion",
  lines: {
    performance: "Extra multikills per 100 games vs. others on the same champion and role.",
    total: "Every multikill this season, each counted once at its largest.",
    rate: "Multikills per 100 games.",
  },
  rule: "nested",
  ruleShown: true,
  rankedFrom: 20,
  provisionalFrom: 10,
  comparisonPool: 25,
  comparisonShare: 0.8,
};

function view(profiles: boolean, o: Partial<RecordsView> = {}): RecordsView {
  const h = (x: Partial<RecordHolder> & Pick<RecordHolder, "playerId" | "value" | "unit">) => holder(x, profiles);
  return {
    season: 16,
    seasonLabel: "Season 2026",
    seasons: [{ value: 16, label: "Season 2026", href: "/leaderboards" }],
    games: 32,
    records: [
      // Bo (the viewer) has a best of their own.
      record({ id: "kills", label: "Most kills in a game", holder: h({ playerId: "ash", value: "18", unit: "kills" }), yours: h({ playerId: "bo", value: "4", unit: "kills", when: "6 Sep 2026" }) }),
      // Bo holds this one.
      record({ id: "assists", label: "Most assists in a game", holder: h({ playerId: "bo", value: "24", unit: "assists", championId: "Thresh", role: "SUPPORT", kda: "1/3/24" }) }),
      record({ id: "damage-per-minute", label: "Most damage per minute", definition: "Damage to champions, in a game of 15 minutes or more.", qualifier: "to champions · 15+ min games", holder: h({ playerId: "cy", value: "1,640", unit: "damage/min", championId: "MissFortune", role: "ADC", kda: "9/1/4" }) }),
      // Nobody holds it yet.
      record({ id: "cs-per-minute", label: "Most CS per minute", definition: "Lane minions and monsters, in a game of 15 minutes or more.", qualifier: "15+ min games" }),
      record({ id: "vision-per-minute", label: "Most vision per minute", definition: "Vision score, in a game of 15 minutes or more.", qualifier: "15+ min games", holder: h({ playerId: "bo", value: "3.20", unit: "vision/min" }) }),
      record({ id: "kda", label: "Best KDA in a game", definition: "(Kills + assists) ÷ deaths, in a game with 10 or more takedowns; no deaths counts as one.", qualifier: "10+ takedowns", holder: h({ playerId: "cy", value: "13.0", unit: "KDA" }) }),
      // A streak opens no single game.
      record({ id: "win-streak", label: "Longest win streak", definition: "In the order the games were played.", qualifier: "in game order", holder: { playerId: "ash", value: "5", unit: "wins in a row", championId: null, role: null, kda: null, when: "5 Sep 2026", href: null, game: null }, yours: { playerId: "bo", value: "2", unit: "wins in a row", championId: null, role: null, kda: null, when: "5 Sep 2026", href: null, game: null } }),
    ],
    multikills: MULTIKILLS,
    multikillNote: "Counted from 31 of 32 games this season; the rest are left out, never counted as zero.",
    multikillShort: "Counted in 31 of 32 games (the rest have no counts)",
    milestones: {
      items: [
        { playerId: "ash", kind: "mastery", championId: "Riven", short: "1.2M", unit: "mastery", value: "1.2M mastery points", milestone: "1M+", tier: 3 },
        { playerId: "bo", kind: "games", championId: "Thresh", short: "52", unit: "games", value: "52 games this season", milestone: "50+ games", tier: 2 },
        { playerId: "ash", kind: "games", championId: "Riven", short: "25", unit: "games", value: "25 games this season", milestone: "25+ games", tier: 1 },
      ],
      more: 4,
    },
    ...o,
  };
}
/** The three sections in the page's order: the season records, the multikills, the milestones. */
const render = (o: { profiles?: boolean; viewer?: string | null; records?: Partial<RecordsView> } = {}) => {
  const profiles = o.profiles ?? true;
  const records = view(profiles, o.records);
  const player = players(profiles);
  const viewer = o.viewer === undefined ? (profiles ? "bo" : null) : o.viewer;
  const all = Object.fromEntries(Object.keys(NAMES).map((id) => [id, player(id)]));
  return renderToStaticMarkup(createElement(Fragment, null, createElement(SeasonRecords, { records, player, champ, viewer }), createElement(Multikills, { records, players: all }), createElement(Milestones, { records, player, champ })));
};

/** Each season record's cell (its li, holding its row), by record. */
const rowsOf = (html: string) => Object.fromEntries([...html.matchAll(/<li class="[^"]*"><div class="[^"]*"><div [^>]*data-testid="season-record" data-record="([\w-]+)"[\s\S]*?<\/li>/g)].map((m) => [m[1]!, m[0]]));
/** The markup inside the first element with this test id (its nested elements of the same tag included). */
const innerOf = (html: string, testId: string): string | null => {
  const open = new RegExp(`<(\\w+)[^>]*data-testid="${testId}"[^>]*>`).exec(html);
  if (!open) return null;
  const tag = open[1]!;
  const re = new RegExp(`<${tag}[ >]|</${tag}>`, "g");
  re.lastIndex = open.index + open[0].length;
  for (let depth = 1, m = re.exec(html); m; m = re.exec(html)) {
    depth += m[0].startsWith("</") ? -1 : 1;
    if (depth === 0) return html.slice(open.index + open[0].length, m.index);
  }
  return null;
};
/** The visible text of an element with this test id: tags and screen-reader words removed. */
const shownOf = (html: string, testId: string) => {
  const inner = innerOf(html, testId);
  return inner === null ? null : decode(inner.replace(/<span class="sr-only">[^<]*<\/span>/g, "").replace(/<[^>]+>/g, ""));
};
const decode = (text: string) => text.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const count = (html: string, re: RegExp) => html.match(re)?.length ?? 0;

describe("the season records", () => {
  const html = render();
  const rows = rowsOf(html);

  it("are seven cells of one panel, in the model's order, under one title: a plain panel, Recent form leads the page", () => {
    expect(Object.keys(rows)).toEqual(["kills", "assists", "damage-per-minute", "cs-per-minute", "vision-per-minute", "kda", "win-streak"]);
    // Taller than its cells on purpose beside the multikills (data-ws-fill: equal-row, the boards of one grid row).
    expect(html).toMatch(/<div class="[^"]*panel-depth[^"]*" data-testid="records-book" data-ws-fill="equal-row">/);
    expect(html).not.toContain("surface-lead");
    // data-ws-after: the achievements' row under the rankings, which the one-screen workspace's paged rankings measure to (paged-ranking.tsx).
    expect(html).toContain('<section id="season-records" aria-labelledby="season-records-title" class="flex min-w-0 flex-col" data-testid="records" data-ws-after="">');
    expect(html).toContain('<h2 id="season-records-title"');
    // What it counts, under the title: its games and how ties go (the season is the page header's).
    expect(shownOf(html, "records-scope")).toBe("32 games · ties: first to set it");
    // No ⓘ (10 Dec 2026: no explanatory pop-outs on the page): each cell's qualifier says what it counts.
    expect(html).not.toContain("records-tip");
    expect(html).not.toContain("Records among players active");
    // The season's choice is the header's now.
    expect(html).not.toContain("records-season");
  });

  it("place their cells on a grid by the panel's width (two columns from a 34rem panel: the desktop board's, a tablet's), each cell measuring itself, the seventh across both columns", () => {
    const list = /<ul aria-label="Season records" class="([^"]*)" style="([^"]*)" data-testid="season-records">/.exec(html);
    expect(list).not.toBeNull();
    expect(decode(list![1]!)).toMatch(/^grid grid-cols-\[minmax\(0,1fr\)\] .*@min-\[34rem\]\/list:grid-cols-2/);
    // The shorter board of its grid row: its rows of cells share the spare room, up to 3.5rem a row (seven cells, four rows two to a row).
    expect(decode(list![1]!)).toContain("flex-auto min-h-min max-h-[calc(var(--fill-rows)*3.5rem)] @min-[34rem]/list:max-h-[calc(var(--fill-rows-wide)*3.5rem)]");
    expect(list![2]).toBe("--fill-rows:7;--fill-rows-wide:4");
    const cells = [...html.matchAll(/<li class="([^"]*)"><div class="([^"]*)"><div [^>]*data-testid="season-record"/g)];
    expect(cells).toHaveLength(7);
    for (const [, cellClass, colsClass] of cells) {
      const [cell, cols] = [decode(cellClass!), decode(colsClass!)];
      expect(cell).toContain("@container/list");
      // The streak, the seventh, is a cell like the others (Release 19: it went across both columns).
      expect(cell).not.toContain("col-span-2");
      // Each cell holds its own column template, so its row reads the cell's width; a two-line cell (36rem, or any cell on a
      // 59rem page: the record-two variant) has a 36px picture.
      expect(cols).toContain("[--dl-cols:3rem_minmax(5rem,1fr)_auto_1rem]");
      expect(cols).toContain("record-two:[--dl-cols:2.25rem_minmax(0,1fr)_auto_1rem]");
    }
  });

  it("say each record in a few words in a two-line cell (the full label stays its name), in full in a phone's three-line cell", () => {
    // In a two-line cell (record-two) the short label shows and the full one is read; elsewhere the full one shows.
    expect(rows["damage-per-minute"]).toContain('<span class="record-two:hidden">Most damage per minute</span><span class="hidden record-two:inline" aria-hidden="true">Damage/min</span><span class="sr-only hidden record-two:inline">Most damage per minute</span>');
    expect(RECORD_SHORT).toEqual({ kills: "Most kills", assists: "Most assists", "damage-per-minute": "Damage/min", "cs-per-minute": "CS/min", "vision-per-minute": "Vision/min", kda: "Best KDA", "win-streak": "Win streak" });
    // A qualifier is read out, not drawn, in a two-line cell under 24rem (the ⓘ says what they count).
    expect(rows["damage-per-minute"]).toMatch(/record-two:@max-\[24rem\]\/list:sr-only" data-testid="record-qualifier"/);
  });

  it("opens each record's game from the whole row, named by the record; the streak and an empty record open none", () => {
    for (const id of ["kills", "assists", "damage-per-minute", "vision-per-minute", "kda"]) {
      expect(count(rows[id]!, /data-row-link=""/g), id).toBe(1);
      expect(rows[id]).toMatch(/href="\/leaderboards\?match=OC1_001"/);
      // The chevron where a row opens its game.
      expect(rows[id]).toContain("lucide-chevron-right");
    }
    expect(rows.kills).toContain('<span class="sr-only">Most kills in a game: open the game</span>');
    // The link says the record, so its visible words are not read twice.
    expect(rows.kills).toMatch(/<span aria-hidden="true" class="[^"]*" data-testid="record-label"><span class="record-two:hidden">Most kills in a game<\/span>/);
    for (const id of ["cs-per-minute", "win-streak"]) {
      expect(rows[id], id).not.toContain("data-row-link");
      expect(rows[id], id).not.toContain("lucide-chevron-right");
      expect(rows[id], id).toMatch(/<span class="[^"]*" data-testid="record-label">/);
    }
  });

  it("shows each record's qualifier on its row, read after a comma, with no ⓘ of definitions", () => {
    // The "·" before it is drawn in the qualifier's own padding (cut off when the qualifier starts a line), hidden from screen readers.
    expect(shownOf(rows["damage-per-minute"]!, "record-qualifier")).toBe("·to champions · 15+ min games");
    expect(rows["damage-per-minute"]).toContain('<span aria-hidden="true" class="absolute left-1">·</span><span class="sr-only">, </span>to champions · 15+ min games');
    expect(shownOf(rows.kda!, "record-qualifier")).toBe("·10+ takedowns");
    expect(shownOf(rows["win-streak"]!, "record-qualifier")).toBe("·in game order");
    expect(rows.kills).not.toContain("record-qualifier");
    // No ⓘ of definitions (the tooltip inventory's L04): each row's qualifier says what it counts, and the scope line how ties go.
    expect(count(html, /data-testid="records-definitions"/g)).toBe(0);
    expect(Object.values(rows).join("")).not.toContain("Lane minions and monsters");
  });

  it("names the holder as their card does, then the champion, role, K/D/A and date, and the value with its unit", () => {
    expect(shownOf(rows["damage-per-minute"]!, "record-context")).toBe("Miss Fortune · Bottom · 9/1/4 · 2 Sep 2026");
    expect(rows["damage-per-minute"]).toMatch(/data-testid="record-holder"[\s\S]*?data-testid="card-name"[^>]*>Cy</);
    expect(shownOf(rows["damage-per-minute"]!, "record-value")).toBe("1,640");
    expect(shownOf(rows["damage-per-minute"]!, "record-unit")).toBe("damage/min");
    // The streak: its last win's date, no champion, its mark for a picture.
    expect(shownOf(rows["win-streak"]!, "record-context")).toBe("5 Sep 2026");
    expect(rows["win-streak"]).toContain("lucide-trending-up");
    // The champion's picture is decorative: the row names the champion in words.
    expect(rows["damage-per-minute"]).toMatch(/<span aria-hidden="true" class="[^"]*" data-testid="record-picture">/);
  });

  it("gives the viewer their own best, or says they hold the record", () => {
    expect(shownOf(rows.kills!, "record-yours")).toBe("Your best: 4 · 6 Sep 2026");
    expect(shownOf(rows.assists!, "record-yours")).toBe("You hold this record");
    expect(shownOf(rows["win-streak"]!, "record-yours")).toBe("Your best: 2 · 5 Sep 2026");
    // Nothing to compare with a record nobody holds.
    expect(rows["cs-per-minute"]).not.toContain("record-yours");
    // A viewer without a profile of their own (an administrator) has no best.
    expect(render({ viewer: null })).not.toContain("record-yours");
    // A viewer with no game that sets a record holds nothing there and has no best: nothing is said
    // (the record cards said "You hold this record"). Cy holds damage and KDA, and has no best elsewhere.
    const cy = rowsOf(render({ viewer: "cy", records: { records: view(true).records.map((r) => ({ ...r, yours: null })) } }));
    expect(shownOf(cy["damage-per-minute"]!, "record-yours")).toBe("You hold this record");
    expect(shownOf(cy.kda!, "record-yours")).toBe("You hold this record");
    for (const id of ["kills", "assists", "vision-per-minute", "win-streak"]) expect(cy[id], id).not.toContain("record-yours");
  });

  it("says when nobody holds a record yet, with no figure: the sentence, or in a two-line cell \"No game yet\" with the sentence read out", () => {
    const none = innerOf(rows["cs-per-minute"]!, "record-none")!;
    // A narrow cell (a phone, a tablet's) draws the sentence; the desktop's two-line cell "No game yet" on the holder's line, so it
    // keeps two lines as a held record's cell does (1 Dec 2026: the sentence took two lines there, and an empty season's records
    // pushed Recent form into pages at 1366 × 768), the sentence read out in its place.
    expect(none).toBe('<span class="record-two:hidden">No game sets this record yet this season.</span><span class="hidden record-two:inline" aria-hidden="true">No game yet</span><span class="sr-only hidden record-two:inline">No game sets this record yet this season.</span>');
    expect(rows["cs-per-minute"]).not.toContain("record-value");
  });

  it("with no game in the season (a new season's first days), says which season has none, under the title", () => {
    const empty = render({ records: { games: 0, seasonLabel: "Season 2027", records: view(true).records.map((r) => ({ ...r, holder: null, yours: null })) } });
    expect(shownOf(empty, "records-scope")).toBe("No games in Season 2027 yet");
    expect(count(empty, /data-testid="record-none"/g)).toBe(7);
  });
});

describe("multikills", () => {
  const html = render({ viewer: "bo" });
  /** A row's markup: from its own attributes to the next row's (or the end of the rows' group). */
  const rowHtml = (h: string, id: string) => {
    const at = h.indexOf(`data-testid="multikill-row" data-player-id="${id}"`);
    const next = h.indexOf('data-testid="multikill-row"', at + 10);
    return h.slice(at, next === -1 ? h.indexOf('data-testid="multikill-foot"', at) : next);
  };
  const order = (h: string) => [...h.matchAll(/data-testid="multikill-row" data-player-id="(\w+)"/g)].map((m) => m[1]);

  it("are a table of every active member: headings # · Player · Double · Triple · Quadra · Penta · Total · the figure, full words, never 2×", () => {
    const heads = innerOf(html, "multikill-heads")!;
    // The headings as drawn (screen-reader words and the phone's "Sort" word left out), the kinds' and Total's sort buttons in full words.
    const shown = [...heads.matchAll(/data-testid="multikill-head" data-col="(\w+)">([\s\S]*?)<\/span>(?=<span [^>]*(?:role="columnheader"|aria-hidden)|$)/g)].map((m) => decode(m[2]!.replace(/<span class="sr-only">[^<]*<\/span>/g, "").replace(/<span class="@min-\[27rem\]\/list:hidden">[^<]*<\/span>/g, "").replace(/<[^>]+>/g, "")));
    expect(shown).toEqual(["#", "Player", "Double", "Triple", "Quadra", "Penta", "Total", "Extra"]);
    expect(count(heads, /role="columnheader"/g)).toBe(8);
    expect(decode(html)).not.toMatch(/[2-5]×/);
    // A table: its rows a rowgroup of rows, every figure a cell.
    expect(html).toContain('<div role="table" aria-label="Multikills" class="contents" data-table-body="">');
    expect(html).toMatch(/<div role="rowgroup" data-testid="multikill-rows"/);
    expect(count(html, /data-testid="multikill-row"/g)).toBe(4);
  });

  it("rank on Performance by default: placed members first, then the unplaced, each saying why in a few words in the figure cell", () => {
    expect(html).toMatch(/data-testid="multikills" data-mode="performance" data-sort="performance" data-comparison="champion" data-counting-rule="nested"/);
    expect(order(html)).toEqual(["ash", "bo", "cy", "dee"]);
    const ash = rowHtml(html, "ash");
    expect(ash).toContain('data-place="1"');
    expect(shownOf(ash, "multikill-figure-value")).toBe("+12");
    expect(ash).toMatch(/text-gold[^"]*" data-testid="multikill-place" data-leader="true"/);
    // Bo: 14 of the 20 counted games a place needs; Cy: too little comparison data; Dee: 5 of the 20 (fewer than 10, said the same way).
    expect(shownOf(rowHtml(html, "bo"), "multikill-figure-reason")).toBe("14 of 20 games");
    expect(shownOf(rowHtml(html, "cy"), "multikill-figure-reason")).toBe("Too little data");
    expect(shownOf(rowHtml(html, "dee"), "multikill-figure-reason")).toBe("5 of 20 games");
    expect(rowHtml(html, "cy")).toContain("Not placed: not enough comparison data for these champions and roles");
    for (const id of ["bo", "cy", "dee"]) expect(rowHtml(html, id), id).not.toContain("data-place=");
    // The sorted column is marked: aria-sort on the figure's heading, no other.
    expect(innerOf(html, "multikill-heads")).toMatch(/role="columnheader" aria-sort="descending" [^>]*data-col="figure"/);
    expect(count(innerOf(html, "multikill-heads")!, /aria-sort="descending"/g)).toBe(1);
  });

  it("give each row its kinds and Total (each multikill once, Total their sum), the games under the name, and its figures as data", () => {
    const ash = rowHtml(html, "ash");
    expect(ash).toContain('data-double="25" data-triple="2" data-quadra="0" data-penta="1" data-total="28" data-games="40" data-counted="40" data-rate="70" data-performance="12" data-comparison="ok"');
    // The expected count and the compared games stay on the server: the board draws neither.
    expect(html).not.toContain("data-compared");
    expect([...ash.matchAll(/data-testid="multikill-kind" data-kind="(\w+)" data-count="(\d+)"/g)].map((m) => [m[1], m[2]])).toEqual([["double", "25"], ["triple", "2"], ["quadra", "0"], ["penta", "1"], ["total", "28"]]);
    // A phone's line in full words (the labels hidden on a table, whose headings name the columns).
    expect([...ash.matchAll(/data-testid="multikill-kind-label">([^<]*)</g)].map((m) => m[1]!.trim())).toEqual(["Double", "Triple", "Quadra", "Penta", "Total"]);
    expect(ash).toMatch(/class="[^"]*@min-\[27rem\]\/list:contents" data-testid="multikill-kinds"/);
    expect(shownOf(ash, "multikill-games")).toBe("40 games");
    // The games played (the owner's "games played underneath"), never "21 of 25": the foot says once how many games carry counts.
    expect(shownOf(rowHtml(html, "cy"), "multikill-games")).toBe("25 games");
    expect(rowHtml(html, "cy")).not.toContain("with multikill counts");
    expect(ash).toContain('<span class="sr-only"> pentakill</span>');
  });

  it("link each name to the profile, and nothing else: no row link, no Peek, no breakdown, no tip", () => {
    const ash = rowHtml(html, "ash");
    expect(ash).toMatch(/<a [^>]*data-testid="board-member-profile" href="\/players\/ash"/);
    expect(ash).not.toContain("data-row-link");
    const board = innerOf(html, "records-multikills")!;
    for (const gone of ["data-peek", "board-peek-open", "multikill-score-open", "multikill-breakdown", "multikill-explain", "multikill-role", "info-tip", "aria-haspopup"]) expect(board, gone).not.toContain(gone);
    // No tooltip explains anything: the only titles are the names (CardName's) and an unplaced row's "Not placed".
    expect(new Set([...board.matchAll(/title="([^"]*)"/g)].map((m) => m[1]))).toEqual(new Set(["Ash", "Bo", "Cy", "Dee", "Not placed"]));
    const bo = rowHtml(html, "bo");
    expect(bo).toContain('data-you="true"');
    // Your own row: the accent bar at its left edge (and its wash, on the row's own classes).
    expect(bo).toContain("left-0 w-0.5 bg-accent");
  });

  it("offer the three modes as one segmented control, Performance chosen, and say the mode's figure in one line under the title", () => {
    const modes = innerOf(html, "multikill-modes")!;
    expect([...modes.matchAll(/role="radio" aria-checked="(true|false)"[^>]*data-value="(\w+)"/g)].map((m) => [m[2], m[1]])).toEqual([["performance", "true"], ["total", "false"], ["rate", "false"]]);
    expect(html).toMatch(/<div role="radiogroup" aria-label="Rank the multikills by" class="ui-segmented/);
    expect(shownOf(html, "multikill-line")).toBe("Extra multikills per 100 games vs. others on the same champion and role.");
    // The kinds', Total's and the figure's headings are buttons (the sort).
    for (const k of ["double", "triple", "quadra", "penta", "total", "figure"]) expect(html, k).toContain(`data-testid="multikill-sort-${k}"`);
    // How many games the counts come from, at the foot.
    expect(shownOf(html, "multikill-foot")).toBe("Counted in 31 of 32 games (the rest have no counts)");
  });

  it("without comparison data, say so and place nobody on Performance (Total and Rate still rank)", () => {
    const none = render({ records: { multikills: { ...MULTIKILLS, comparison: "none", lines: { ...MULTIKILLS.lines, performance: "The comparison data couldn't be read just now, so nobody is placed on Performance." }, rows: MULTIKILLS.rows.map((r) => ({ ...r, expected: null, performance: null, compared: 0, comparison: "none" as const })) } } });
    expect(shownOf(none, "multikill-line")).toBe("The comparison data couldn't be read just now, so nobody is placed on Performance.");
    expect(none).not.toContain("data-place=");
    // Insufficient comparison data marked plainly in the cell itself, not a bare dash (review M2).
    expect(shownOf(rowHtml(none, "ash"), "multikill-figure-reason")).toBe("No data");
    expect(none).toContain("Not placed: the comparison data couldn&#x27;t be read just now");
  });

  it("show each mode's own figure in the last column: a reason only where that mode cannot place the row; Total's Extra column a figure or a plain dash, never a reason", () => {
    const [ash, cy, bo, dee] = ["ash", "cy", "bo", "dee"].map((id) => MULTIKILLS.rows.find((r) => r.playerId === id)!);
    // Performance: Ash placed (+12.4, shown whole: +12); Cy too little comparison data, Bo provisional, Dee too few games: each says why.
    expect(figureCell(ash!, "performance", 20, "champion")).toMatchObject({ figure: "performance", shown: "+12", words: null });
    expect(figureCell(cy!, "performance", 20, "champion").words?.short).toBe("Too little data");
    expect(figureCell(bo!, "performance", 20, "champion").words?.short).toBe("14 of 20 games");
    expect(figureCell(dee!, "performance", 20, "champion").words?.short).toBe("5 of 20 games");
    // Total: the rows Total places show the Extra figure where Performance has one, a plain dash otherwise; never a reason.
    expect(figureCell(ash!, "total", 20, "champion")).toMatchObject({ figure: "performance", shown: "+12", words: null });
    for (const r of [cy!, bo!, dee!]) expect(figureCell(r, "total", 20, "champion"), r.playerId).toMatchObject({ shown: null, words: { short: "—" } });
    expect(figureCell({ ...ash!, performance: null, comparison: "none" }, "total", 20, "none").words?.short).toBe("—");
    // Rate: Cy's rate stands (20 counted games, no comparison needed); Bo and Dee say why.
    expect(figureCell(cy!, "rate", 20, "champion")).toMatchObject({ figure: "rate", shown: "19", words: null });
    expect(figureCell(bo!, "rate", 20, "champion").words?.short).toBe("14 of 20 games");
    expect(figureCell(dee!, "rate", 20, "champion").words?.short).toBe("5 of 20 games");
    // A member with no comparison of their own (linked since the refresh) on a board that has one: "No data", never the shared baseline.
    const unlinked = { ...ash!, performance: null, comparison: "none" as const };
    expect(figureCell(unlinked, "performance", 20, "champion").words).toEqual({ short: "No data", spoken: "Not placed: no comparison data for this player yet" });
  });

  it("shows Performance and Rate as whole numbers: signed for Performance, 0 without a sign", () => {
    const ash = MULTIKILLS.rows.find((r) => r.playerId === "ash");
    const at = (performance: number, rate = 70) => figureCell({ ...ash!, performance, rate }, "performance", 20, "champion").shown;
    expect(at(13.6)).toBe("+14");
    expect(at(-2.6)).toBe("\u22123");
    expect(at(-0.4)).toBe("0");
    expect(at(0.4)).toBe("0");
    expect(figureCell({ ...ash!, rate: 85.1 }, "rate", 20, "champion").shown).toBe("85");
  });

  it("on the public board, name nobody's profile", () => {
    const pub = render({ profiles: false, viewer: null });
    expect(innerOf(pub, "records-multikills")).not.toContain("href=");
  });

  it("share the spare room of a shorter board over their rows", () => {
    expect(html).toMatch(/<section id="multikills"[^>]* style="--fill-rows:4" data-testid="multikills"/);
    const list = /<div role="rowgroup" data-testid="multikill-rows" class="([^"]*)"/.exec(html)!;
    expect(decode(list[1]!)).toContain("flex flex-auto flex-col min-h-min max-h-[calc(var(--fill-rows)*3.5rem)]");
    for (const m of html.matchAll(/<div role="row" class="([^"]*)" data-testid="multikill-row"/g)) expect(m[1]!.split(" ")).toContain("flex-auto");
  });

  it("say so when no active player has a game with counts", () => {
    const empty = render({ records: { multikills: { ...MULTIKILLS, rows: [] }, multikillNote: null, multikillShort: null } });
    expect(shownOf(empty, "multikills-empty")).toBe("No active player has a game with multikill counts in Season 2026 yet.");
    expect(empty).not.toContain("multikill-row");
    expect(empty).not.toContain("multikill-heads");
    expect(empty).not.toContain("multikill-modes");
  });
});

describe("milestones", () => {
  const html = render();

  it("are at most eight cells, the most meaningful first: the champion, the player, the figure and its step in its rarity; the rest counted", () => {
    const cells = [...html.matchAll(/<li class="[^"]*" data-testid="milestone" data-tier="(\d)" data-kind="(\w+)" data-player-id="(\w+)">/g)].map((m) => [m[1], m[2], m[3]]);
    expect(cells).toEqual([["3", "mastery", "ash"], ["2", "games", "bo"], ["1", "games", "ash"]]);
    const riven = /data-tier="3"[\s\S]*?<\/li>/.exec(html)![0];
    expect(shownOf(riven, "milestone-champion")).toBe("Riven · 1.2M mastery");
    expect(riven).toContain('<span class="sr-only">, 1.2M mastery points, 1M+ milestone</span>');
    // Rarities on the champion's portrait: violet and gold rings, never a state colour.
    expect(riven).toMatch(/ring-2 ring-gold\/80" data-testid="milestone-portrait"/);
    expect(/data-tier="2"[\s\S]*?<\/li>/.exec(html)![0]).toMatch(/ring-2 ring-violet\/70" data-testid="milestone-portrait"/);
    expect(/data-tier="1"[\s\S]*?<\/li>/.exec(html)![0]).toMatch(/ring-1 ring-border-strong" data-testid="milestone-portrait"/);
    // The player's name opens their profile; the cell itself is no link and opens no Peek (10 Dec 2026).
    expect(riven).toMatch(/<a [^>]*data-testid="board-member-profile" href="\/players\/ash"/);
    expect(riven).not.toContain("data-row-link");
    expect(riven).not.toContain("data-peek");
    // The rest counted at the title's end; no ⓘ.
    expect(shownOf(html, "milestones-more")).toBe("4 more on profiles");
    expect(html.indexOf('data-testid="milestones-more"')).toBeLessThan(html.indexOf('data-testid="milestones-list"'));
    expect(html).not.toContain("milestones-tip");
    // One presentation, no kinds' captions, no fold.
    expect(html).not.toContain("milestones-games");
    expect(html).not.toContain("milestones-mastery");
    expect(html).not.toContain("milestone-member");
  });

  it("say so when nobody active has reached one, with no count of more", () => {
    const empty = render({ records: { milestones: { items: [], more: 0 } } });
    expect(shownOf(empty, "milestones-empty")).toBe("No milestones among the active players yet.");
    expect(empty).not.toContain('data-testid="milestone"');
    expect(empty).not.toContain("milestones-more");
  });
});

describe("the sections", () => {
  it("are the page's sections, each under its h2, with no paragraph of explanation and no ⓘ", () => {
    const html = render();
    for (const [id, title] of [["season-records", "season-records-title"], ["multikills", "multikills-title"], ["milestones", "milestones-title"]]) {
      expect(html).toContain(`<section id="${id}" aria-labelledby="${title}"`);
      expect(html).toContain(`<h2 id="${title}"`);
    }
    expect(html).not.toContain("records-volume-note");
    expect(html).not.toContain("How members are doing lately is on Recent form");
    // The multikills' coverage stays in words at their foot (which games the counts come from).
    expect(shownOf(html, "multikill-foot")).toBe("Counted in 31 of 32 games (the rest have no counts)");
  });

  it("links nowhere on the public boards: no link, no profile or game address, the names read", () => {
    const html = render({ profiles: false });
    expect(html).not.toMatch(/<a (?![^>]*href="#)/);
    expect(html).not.toContain("/players/");
    expect(html).not.toContain("lucide-chevron-right");
    expect(html).not.toMatch(/class="[^"]*\bhover:bg-surface-2[^"]*" data-testid="(multikill-row|milestone)"/);
    // Every label and name is read where no link says it.
    expect(html).not.toMatch(/aria-hidden="true"[^>]*data-testid="record-label"/);
    expect(html).not.toContain('<span class="min-w-0 text-fg" aria-hidden="true">');
  });

  it("nests nothing a browser would rearrange: no block inside a paragraph, only li in a list, no link in a link", () => {
    const html = render();
    expect(html).not.toMatch(/<p[ >](?:(?!<\/p>)[\s\S])*<(div|ul|ol|p|h\d)[ >]/);
    expect(html).not.toMatch(/<a [^>]*>(?:(?!<\/a>)[\s\S])*<a /);
    for (const list of html.match(/<(ol|ul)[^>]*>(?:(?!<(?:ol|ul)[ >])[\s\S])*?<\/\1>/g) ?? []) expect(list.replace(/^<(ol|ul)[^>]*>|<\/(ol|ul)>$/g, "")).toMatch(/^(<li[\s\S]*?<\/li>)*$/);
  });
});
