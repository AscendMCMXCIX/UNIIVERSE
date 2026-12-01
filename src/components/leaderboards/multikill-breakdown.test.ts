import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { MultikillBreakdown } from "@/server/leaderboards/recent-view";
import { MultikillBreakdownBody, MultikillPeekBreakdown } from "./multikill-breakdown";

/*
  The Score breakdown's words as markup (1 Dec 2026, the owner's request: a score that makes sense at
  a glance): four lines, each checkable with a calculator: the multikills made, the role average with
  a line per position, the score's arithmetic, and luck with the games left out and the counting
  rule. The Peek shows the first three. Nothing of the retired score is said (points, typical results,
  champions and roles, a comparison's size).
*/

const breakdown = (o: Partial<MultikillBreakdown> = {}): MultikillBreakdown => ({
  made: { text: "49 multikills in 280 games", kinds: ["44 doubles", "4 triples", "1 quadra"] },
  average: { lines: [{ role: "SUPPORT", games: "280 Support games", rate: "0.145", average: "40.6" }], total: "40.6" },
  calculation: { made: "49", average: "40.6", cushion: "20", score: "114" },
  luck: "±11",
  coverage: null,
  ...o,
});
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

describe("the Score breakdown", () => {
  it("is four lines: the multikills made, the role average, the score's arithmetic, and luck", () => {
    const html = render();
    expect(words(html)).toBe(`49 multikills in 280 games: 44 doubles · 4 triples · 1 quadra Role average: 280 Support games × 0.145 = 40.6 100 × (49 + 20) ÷ (40.6 + 20) = 114 Luck: about ±11 at this many games ${RULE}`);
    expect([...new Set([...html.matchAll(/data-testid="(breakdown-[a-z-]+)"/g)].map((m) => m[1]))]).toEqual(["breakdown-made", "breakdown-kind", "breakdown-average", "breakdown-average-line", "breakdown-calculation", "breakdown-score", "breakdown-luck", "breakdown-rule"]);
  });

  it("works nothing out: the arithmetic is the breakdown's own figures, as data for the Production check too", () => {
    const html = render();
    expect(html).toContain('data-testid="breakdown-calculation" data-made="49" data-average="40.6" data-cushion="20" data-score="114"');
    expect(html).toContain('data-testid="breakdown-made" data-made="49"');
    expect(html).toContain('data-testid="breakdown-average" data-average="40.6"');
    // Read out as a sentence.
    expect(html).toContain('<span class="sr-only">100 times 49 plus 20, divided by 40.6 plus 20, makes a score of 114</span>');
  });

  it("gives a flex player's role average a line per position under its total, and a game with no position its own line", () => {
    const text = words(
      render({
        average: {
          lines: [
            { role: "MID", games: "60 Mid games", rate: "0.646", average: "38.8" },
            { role: "TOP", games: "40 Top games", rate: "0.448", average: "17.9" },
            { role: null, games: "5 games with no position", rate: "0.574", average: "2.9" },
          ],
          total: "59.6",
        },
      }),
    );
    expect(text).toContain("Role average: 59.6 60 Mid games × 0.646 = 38.8 40 Top games × 0.448 = 17.9 5 games with no position × 0.574 = 2.9");
  });

  it("names no kind it has none of; with no multikill at all, says so in the made line alone", () => {
    expect(words(render({ made: { text: "0 multikills in 22 games", kinds: [] } }))).toMatch(/^0 multikills in 22 games Role average/);
  });

  it("says when some season games carry no counts, beside luck", () => {
    const html = render({ coverage: "4 of 50 season games have no multikill counts and are left out, never counted as zero." });
    expect(words(html)).toContain("Luck: about ±11 at this many games 4 of 50 season games have no multikill counts and are left out, never counted as zero.");
  });

  it("says nothing of the retired score: no points, typical results, champions and roles or comparison size", () => {
    expect(words(render())).not.toMatch(/points|typical|champion|compared with|other players/i);
  });

  it("in the player Peek, shows the first three lines, the same words", () => {
    const html = renderToStaticMarkup(createElement(MultikillPeekBreakdown, { breakdown: breakdown(), seasonLabel: "Season 2026" }));
    expect(words(html)).toBe("Multikills · Season 2026 49 multikills in 280 games: 44 doubles · 4 triples · 1 quadra Role average: 280 Support games × 0.145 = 40.6 100 × (49 + 20) ÷ (40.6 + 20) = 114");
    expect(html).not.toContain("breakdown-luck");
  });
});
