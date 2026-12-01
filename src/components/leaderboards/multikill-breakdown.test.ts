import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { MultikillBreakdown } from "@/server/leaderboards/recent-view";
import { MultikillBreakdownBody, MultikillPeekBreakdown } from "./multikill-breakdown";

/*
  The Score breakdown's words as markup (1 Dec 2026, the owner's request: a score that makes sense at
  a glance; and the owner's decision that day: fair across champions and roles): four lines, each
  checkable with a calculator: the multikills made, the average for the same champions and roles
  with a line per position (the lines adding up to it), the score's arithmetic, and luck with the
  games left out and the counting rule. Where the champion rates could not be read, the role
  average's own lines ("280 Support games × 0.145 = 40.6"). The Peek shows the first three. Nothing
  of the retired score is said (points, typical results, a comparison's size).
*/

const breakdown = (o: Partial<MultikillBreakdown> = {}): MultikillBreakdown => ({
  made: { text: "49 multikills in 280 games", kinds: ["44 doubles", "4 triples", "1 quadra"] },
  average: { basis: "champion", lines: [{ role: "SUPPORT", games: "280 Support games", count: 280, rate: "0.151", average: "42.3" }], total: "42.3" },
  calculation: { made: "49", average: "42.3", cushion: "20", score: "111" },
  luck: "±11",
  coverage: null,
  ...o,
});
/** The same on role rates alone (the champion rates could not be read). */
const onRoles = (o: Partial<MultikillBreakdown> = {}) => breakdown({ average: { basis: "role", lines: [{ role: "SUPPORT", games: "280 Support games", count: 280, rate: "0.145", average: "40.6" }], total: "40.6" }, calculation: { made: "49", average: "40.6", cushion: "20", score: "114" }, ...o });
const RULE = "Each multikill counts once, at its largest: a pentakill is not also counted as a double, triple and quadra.";
/** The breakdown's visible words: tags gone, screen-reader words gone, entities decoded. */
const words = (html: string) =>
  html
    .replace(/<span class="sr-only">[^<]*<\/span>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .replace(/ ([:,.])/g, "$1")
    .trim();
const render = (o: Partial<MultikillBreakdown> = {}) => renderToStaticMarkup(createElement(MultikillBreakdownBody, { breakdown: breakdown(o), board: { ruleText: RULE } }));
const renderOnRoles = (o: Partial<MultikillBreakdown> = {}) => renderToStaticMarkup(createElement(MultikillBreakdownBody, { breakdown: onRoles(o), board: { ruleText: RULE } }));

describe("the Score breakdown", () => {
  it("is four lines: the multikills made, the average for the same champions and roles with a line per position, the score's arithmetic, and luck", () => {
    const html = render();
    expect(words(html)).toBe(`49 multikills in 280 games: 44 doubles · 4 triples · 1 quadra Average for the same champions and roles: 42.3 280 Support games on these champions: 42.3, 0.151 a game 100 × (49 + 20) ÷ (42.3 + 20) = 111 Luck: about ±11 at this many games ${RULE}`);
    expect([...new Set([...html.matchAll(/data-testid="(breakdown-[a-z-]+)"/g)].map((m) => m[1]))]).toEqual(["breakdown-made", "breakdown-kind", "breakdown-average", "breakdown-average-line", "breakdown-calculation", "breakdown-score", "breakdown-luck", "breakdown-rule"]);
  });

  it("works nothing out: the arithmetic is the breakdown's own figures, as data for the Production check too, each average line's games, rate and figure", () => {
    const html = render();
    expect(html).toContain('data-testid="breakdown-calculation" data-made="49" data-average="42.3" data-cushion="20" data-score="111"');
    expect(html).toContain('data-testid="breakdown-made" data-made="49"');
    expect(html).toContain('data-testid="breakdown-average" data-average="42.3" data-basis="champion"');
    expect(html).toContain('data-testid="breakdown-average-line" data-games="280" data-rate="0.151" data-average="42.3"');
    // Read out as a sentence.
    expect(html).toContain('<span class="sr-only">100 times 49 plus 20, divided by 42.3 plus 20, makes a score of 111</span>');
  });

  it("gives a flex player's average a line per position under its total, and a game with no position its own line, the lines adding up to it", () => {
    const text = words(
      render({
        average: {
          basis: "champion",
          lines: [
            { role: "MID", games: "60 Mid games", count: 60, rate: "0.701", average: "42.1" },
            { role: "TOP", games: "40 Top games", count: 40, rate: "0.430", average: "17.2" },
            { role: null, games: "5 games with no position", count: 5, rate: "0.574", average: "2.9" },
          ],
          total: "62.2",
        },
      }),
    );
    expect(text).toContain("Average for the same champions and roles: 62.2 60 Mid games on these champions: 42.1, 0.701 a game 40 Top games on these champions: 17.2, 0.430 a game 5 games with no position on these champions: 2.9, 0.574 a game");
  });

  it("on role rates alone (the champion rates could not be read), the role average's own lines: games × rate", () => {
    expect(words(renderOnRoles())).toBe(`49 multikills in 280 games: 44 doubles · 4 triples · 1 quadra Role average: 280 Support games × 0.145 = 40.6 100 × (49 + 20) ÷ (40.6 + 20) = 114 Luck: about ±11 at this many games ${RULE}`);
    expect(renderOnRoles()).toContain('data-testid="breakdown-average" data-average="40.6" data-basis="role"');
    const text = words(
      renderOnRoles({
        average: {
          basis: "role",
          lines: [
            { role: "MID", games: "60 Mid games", count: 60, rate: "0.646", average: "38.8" },
            { role: "TOP", games: "40 Top games", count: 40, rate: "0.448", average: "17.9" },
            { role: null, games: "5 games with no position", count: 5, rate: "0.574", average: "2.9" },
          ],
          total: "59.6",
        },
      }),
    );
    expect(text).toContain("Role average: 59.6 60 Mid games × 0.646 = 38.8 40 Top games × 0.448 = 17.9 5 games with no position × 0.574 = 2.9");
  });

  it("on a board of another season than the role averages' own, says whose games the rates were measured on, under the average (the Peek's short form too)", () => {
    const source = "Champion rates from our games this season (1,240 games), pulled towards the role averages of our Season 2026 games.";
    const champion = render({ average: { ...breakdown().average, source } });
    expect(champion).toContain(`<p class="mt-0.5 text-xs text-fg-muted" data-testid="breakdown-average-source">${source}</p>`);
    expect(words(champion)).toContain(`0.151 a game ${source} 100 ×`);
    const roles = renderOnRoles({ average: { ...onRoles().average, source: "Role averages from our Season 2026 games." } });
    expect(words(roles)).toContain("Role average: 280 Support games × 0.145 = 40.6 Role averages from our Season 2026 games. 100 ×");
    const peek = renderToStaticMarkup(createElement(MultikillPeekBreakdown, { breakdown: breakdown({ average: { ...breakdown().average, source } }), seasonLabel: "Season 2027" }));
    expect(peek).toContain('data-testid="breakdown-average-source"');
    // The board's own season's rates (Season 2026's board): no such line.
    expect(render()).not.toContain("breakdown-average-source");
    // Nothing of the retired score in it (the Production check's reader: points, typical results).
    expect(champion).not.toMatch(/typical|points/i);
  });

  it("names no kind it has none of; with no multikill at all, says so in the made line alone", () => {
    expect(words(render({ made: { text: "0 multikills in 22 games", kinds: [] } }))).toMatch(/^0 multikills in 22 games Average for the same champions and roles/);
  });

  it("says when some season games carry no counts, beside luck", () => {
    const html = render({ coverage: "4 of 50 season games have no multikill counts and are left out, never counted as zero." });
    expect(words(html)).toContain("Luck: about ±11 at this many games 4 of 50 season games have no multikill counts and are left out, never counted as zero.");
  });

  it("says nothing of the retired score: no points, typical results or comparison size", () => {
    expect(words(render())).not.toMatch(/points|typical|compared with|other players/i);
  });

  it("in the player Peek, shows the first three lines, the same words", () => {
    const html = renderToStaticMarkup(createElement(MultikillPeekBreakdown, { breakdown: breakdown(), seasonLabel: "Season 2026" }));
    expect(words(html)).toBe("Multikills · Season 2026 49 multikills in 280 games: 44 doubles · 4 triples · 1 quadra Average for the same champions and roles: 42.3 280 Support games on these champions: 42.3, 0.151 a game 100 × (49 + 20) ÷ (42.3 + 20) = 111");
    expect(html).not.toContain("breakdown-luck");
  });
});
