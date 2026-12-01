import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ModeElsewhere } from "./overview-filters";
import type { StatsFilter } from "@/domain/season-stats";

/*
  A new season's first days (1 Dec 2026, the 2027 ranked year): with 17.1 current and only 16.x games, the season lists
  (Match History, Encounters, All Champions) open on an empty Season 2027. Their empty message names the seasons with games,
  linked, for every game mode, as it did only for a narrowed mode; a season with games of other modes still says nothing.
*/

const filter = (mode: StatsFilter["mode"]): StatsFilter => ({ season: 17, mode, role: null, scope: "all", championId: null, accountId: null });
const html = (mode: StatsFilter["mode"], seasonEmpty?: boolean) => renderToStaticMarkup(createElement(ModeElsewhere, { basePath: "/players/p1/matches", filter: filter(mode), elsewhere: [{ season: 16, games: 412 }], seasonEmpty }));

describe("the seasons with games, under an empty list", () => {
  it("are named for every game mode when the chosen season holds no game at all", () => {
    const out = html("all", true);
    expect(out).toContain('data-testid="mode-elsewhere"');
    expect(out).toContain("Games stored in other seasons:");
    expect(out).toMatch(/<a [^>]*href="\/players\/p1\/matches\?[^"]*season=16[^"]*"[^>]*>Season 2026 \(412\)<\/a>/);
  });

  it("are not named for every game mode while the chosen season has games (the filters emptied the list)", () => {
    expect(html("all")).toBe("");
    expect(html("all", false)).toBe("");
  });

  it("are named for a narrowed mode, as before", () => {
    expect(html("solo")).toContain("stored in other seasons:");
  });
});
