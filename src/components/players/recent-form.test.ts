import { describe, expect, it } from "vitest";
import { recentForm, type FormGame } from "@/domain/recent-form";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RECENT_CHAMPIONS_TOP, RECENT_FORM_HELP, RecentFormStrip } from "./recent-form";

describe("Recent form's champions (the Overview's 2×2)", () => {
  // 20 recent games: Ahri 9 (5 won), Orianna 6, Azir 2, then one game each of Syndra, Galio and Jax.
  const plan = [...Array<string>(9).fill("Ahri"), ...Array<string>(6).fill("Orianna"), "Azir", "Azir", "Syndra", "Galio", "Jax"];
  const formOf = (champions: readonly string[]) => recentForm(champions.map((championId, i) => ({ matchId: `m${i}`, win: championId === "Ahri" ? i < 5 : i % 2 === 0, gameCreation: 1_000_000 - i, championId, kills: 5, deaths: 3, assists: 6, cs: 180, visionScore: 20, gameDuration: 1800 })));
  const form = formOf(plan);
  const render = (champions: boolean, f = form) => renderToStaticMarkup(createElement(RecentFormStrip, { form: f, championsById: {}, historyHref: "/h", champions }));
  const listed = (html: string) => [...html.matchAll(/data-champion="([^"]+)"/g)].map((m) => m[1]);

  it("lists only the three champions played most in the same games, most played first, each with its record (the owner's request of 30 Nov 2026), under a heading that says so", () => {
    const html = render(true);
    // The three most played, and no row at all for the rest: not drawn, so neither the fit nor a wider window can show them.
    expect(listed(html)).toEqual(["Ahri", "Orianna", "Azir"]);
    expect(RECENT_CHAMPIONS_TOP).toBe(3);
    expect(html).toContain('data-champion="Azir" data-ov-rank="3"');
    expect(html).not.toContain("data-ov-rank=\"4\"");
    expect(html).toContain("9 games · 5W 4L");
    expect(html).toContain("Most played in these games");
    expect(html).not.toContain("Champions in these games");
  });

  it("breaks a tie by the newest game, and lists fewer where the games hold fewer champions", () => {
    // Newest first: Ahri 3, then Orianna, Zed and Lux two games each. Third place is a tie between Zed and Lux: Zed's game is the newer, so Zed is listed and Lux is not.
    expect(listed(render(true, formOf(["Ahri", "Ahri", "Ahri", "Orianna", "Orianna", "Zed", "Lux", "Zed", "Lux"])))).toEqual(["Ahri", "Orianna", "Zed"]);
    // Two champions: two rows, and nothing said to be left out once the window holds them (board-at-short).
    const two = render(true, formOf(["Ahri", "Orianna", "Ahri", "Orianna", "Ahri", "Ahri"]));
    expect(listed(two)).toEqual(["Ahri", "Orianna"]);
    expect(two).toContain('<span class="board-at-mid:hidden">and 1 more</span>');
    expect(two).not.toContain("hidden board-at-mid:board-below-short:inline");
    expect(two).not.toContain("hidden board-at-short:inline");
  });

  it("shows one to three of the three in the server's drawing by the window's height (a row fewer than fits, Release 19), those left out as a count on the heading's line, every row there for the fitted list", () => {
    const html = render(true);
    // Until measured ("css"): one row under board-at-mid, two from it, all three from board-at-short; the fit adds rows at the list's end.
    expect(html).toContain('<span class="board-at-mid:hidden">and 2 more</span><span class="hidden board-at-mid:board-below-short:inline">and 1 more</span>');
    expect(html).not.toContain("hidden board-at-short:inline");
    expect(html).toMatch(/class="flex min-w-0 items-center gap-2.5 py-1" data-champion="Ahri"/);
    expect(html).toMatch(/class="flex min-w-0 items-center gap-2.5 py-1 group-data-\[fit=css\]\/fit:board-below-mid:hidden" data-champion="Orianna"/);
    expect(html).toMatch(/class="flex min-w-0 items-center gap-2.5 py-1 group-data-\[fit=css\]\/fit:board-below-short:hidden" data-champion="Azir"/);
    expect(html).toContain('data-fit="css"');
    // Only where the 2×2 applies (a 1440px window, a 68rem dashboard), by CSS: no other layout grows.
    expect(html).toMatch(/class="hidden min-\[90rem\]:@min-\[68rem\]\/ov:block" data-testid="recent-form-champions"/);
  });

  it("draws one champion fewer in each height where Ranked progress has an account select (its title can take two lines), never none", () => {
    const html = renderToStaticMarkup(createElement(RecentFormStrip, { form, championsById: {}, historyHref: "/h", champions: true, fewer: true }));
    expect(listed(html)).toEqual(["Ahri", "Orianna", "Azir"]);
    expect(html).toContain('<span class="board-at-mid:hidden">and 2 more</span><span class="hidden board-at-mid:board-below-short:inline">and 2 more</span><span class="hidden board-at-short:inline">and 1 more</span>');
    expect(html).toMatch(/class="flex min-w-0 items-center gap-2.5 py-1" data-champion="Ahri"/);
    expect(html).toMatch(/class="flex min-w-0 items-center gap-2.5 py-1 group-data-\[fit=css\]\/fit:board-below-short:hidden" data-champion="Orianna"/);
    expect(html).toMatch(/class="flex min-w-0 items-center gap-2.5 py-1 group-data-\[fit=css\]\/fit:hidden" data-champion="Azir"/);
  });

  it("is left out where the Overview has no Ranked progress beside Recent form", () => {
    expect(render(false)).not.toContain("recent-form-champions");
  });
});

/** n games, newest first: the newest `recentWins` of the first 20 won, every older game lost. */
function games(n: number, recentWins: number): FormGame[] {
  return Array.from({ length: n }, (_, i) => ({ matchId: `m${i}`, win: i < recentWins, gameCreation: 1_000_000 - i, championId: "Ahri", kills: 5, deaths: 3, assists: 6, cs: 180, visionScore: 20, gameDuration: 1800 }));
}

describe("Recent form's tip says what recentForm does", () => {
  // 25 Nov 2026 (the owner's readability request: one concept, plain words, no needless maths): the
  // thresholds left the tip; the rule below still pins them in the code.
  it("names the window and says, in plain words, when the arrows show", () => {
    expect(RECENT_FORM_HELP).toBe("The latest 20 games compared with every game in these filters. Arrows show only when there are enough older games and the difference is clear.");
  });

  it("calls no trend with fewer than 10 games before the latest 20, however large the gap", () => {
    expect(recentForm(games(29, 20)).trend).toBeNull();
    expect(recentForm(games(30, 20)).trend).toBe("up");
  });
});
