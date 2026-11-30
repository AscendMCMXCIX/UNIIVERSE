import { expect, test, type Page } from "./test";
import { expectNoSeriousAxe } from "./axe";
import { FLOOR, expectEveryRecord, fits, flowUnchanged, measureWorkspace, openAt, region, resizeTo, settled, walkPages } from "./workspace";
import { readChampionLookup } from "../scripts/champion-lookup-facts.mjs";

/*
  CHAMPION INTEL in the one-screen workspace (docs/CHAMPION_INTEL.md, "One screen on a desktop";
  docs/RESPONSIVE.md, "One-screen desktop pages"): on a desktop window the board shows one section at
  a time under its champions' headers (Matchup with a lane, Abilities, Builds and runes), in the
  address so Back returns to the section before; an ability opens in one champion's pane or in
  Compare's band, never growing the page; the rows, the reviewed notes' points and the window of
  every champion are paged by height, every record on exactly one page. Outside the workspace the
  page is the flow it always was (e2e/champion-lookup.spec.ts and its siblings hold it). The page's
  fit at the owner's eight configurations and the floor is e2e/one-screen.spec.ts's.

  Desktop project only; counts and the demo's champions only, no person's data.
*/

test.beforeEach(({ browserName }, info) => {
  void browserName;
  test.skip(info.project.name !== "desktop", "the desktop's workspace");
});

const panel = (page: Page, n: 1 | 2 = 1) => page.locator(`[data-testid="lookup-panel"][data-panel="${n}"]`);
const row = (page: Page, slot: string, n: 1 | 2 = 1) => panel(page, n).locator(`[data-testid="lookup-ability"][data-slot="${slot}"]`);
const rowButton = (page: Page, slot: string, n: 1 | 2 = 1) => row(page, slot, n).getByTestId("lookup-ability-summary");
const ready = (page: Page) => expect(page.getByTestId("lookup-view")).toHaveAttribute("data-ready", "true");
const height = (page: Page) => page.evaluate(() => document.documentElement.scrollHeight);
const section = (page: Page, id: string) => page.locator(`[data-testid="lookup-section"][data-target="${id}"]`);

async function open(page: Page, path: string, size: [number, number] = [1440, 900]) {
  await openAt(page, path, size, "expanded");
  await ready(page);
  await settled(page);
}

test("the board's sections: one at a time, in the address, Back and Forward step through them, a reload keeps one", async ({ page }) => {
  await page.goto("/resources");
  await open(page, "/lookup?champion=Thresh");
  await expect(page.getByTestId("lookup-view")).toHaveAttribute("data-workspace", "");
  await expect(section(page, "abilities")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("lookup-sections").getByTestId("lookup-section")).toHaveText(["Abilities", "Builds and runes"]);
  await expect(panel(page).getByTestId("lookup-abilities")).toBeVisible();
  await expect(panel(page).getByTestId("lookup-builds")).toBeHidden();
  const before = await height(page);
  await section(page, "builds").click();
  await expect(page).toHaveURL(/\/lookup\?champion=Thresh&section=builds$/);
  await expect(section(page, "builds")).toHaveAttribute("aria-current", "page");
  await expect(panel(page).getByTestId("lookup-builds")).toBeVisible();
  await expect(panel(page).getByTestId("lookup-abilities")).toBeHidden();
  expect(await height(page), "a section switch never grows the page").toBe(before);
  // The builds work in their section as on the flow's board: the category chosen here, no request, the section kept.
  await panel(page).locator('[data-testid="lookup-build-category"] [data-value="arena"]').click();
  await expect(panel(page).getByTestId("lookup-builds-view")).toHaveAttribute("data-category", "arena");
  await expect(page).toHaveURL(/\/lookup\?champion=Thresh&build=arena&section=builds$/);
  await panel(page).locator('[data-testid="lookup-build-category"] [data-value="rift"]').click();
  await expect(page).toHaveURL(/\/lookup\?champion=Thresh&section=builds$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/lookup\?champion=Thresh$/);
  await expect(section(page, "abilities")).toHaveAttribute("aria-current", "page");
  await expect(panel(page).getByTestId("lookup-abilities")).toBeVisible();
  await page.goForward();
  await expect(section(page, "builds")).toHaveAttribute("aria-current", "page");
  await page.reload();
  await ready(page);
  await expect(section(page, "builds")).toHaveAttribute("aria-current", "page");
  await expect(panel(page).getByTestId("lookup-builds")).toBeVisible();
  // The section's link is a plain link: its own address opens the section.
  await expect(section(page, "abilities")).toHaveAttribute("href", "/lookup?champion=Thresh");
  await expect(section(page, "builds")).toHaveAttribute("href", "/lookup?champion=Thresh&section=builds");
  await expectNoSeriousAxe(page, "Champion Intel, the builds section");
});

test("Matchup: with a lane the band is the board's first section; a lane chosen shows it, none drops it", async ({ page }) => {
  await open(page, "/lookup?champion=Ahri&champion2=Zed&lane=MID");
  await expect(page.getByTestId("lookup-sections").getByTestId("lookup-section")).toHaveText(["Matchup", "Abilities", "Builds and runes"]);
  await expect(section(page, "matchup")).toHaveAttribute("aria-current", "page");
  // The band is inside the board, its section; the rows are hidden meanwhile.
  await expect(page.getByTestId("lookup-board").getByTestId("matchup-band")).toBeVisible();
  await expect(panel(page).getByTestId("lookup-abilities")).toBeHidden();
  await section(page, "abilities").click();
  await expect(page).toHaveURL(/lane=MID&section=abilities$/);
  await expect(page.getByTestId("matchup-band")).toBeHidden();
  await expect(panel(page).getByTestId("lookup-abilities")).toBeVisible();
  // No lane: the Matchup section goes, the section asked for stays the abilities (the first, so the address names none).
  await page.getByTestId("lookup-lane-ALL").click();
  await expect(page).not.toHaveURL(/lane=/);
  await expect(page).not.toHaveURL(/section=/);
  await expect(page.getByTestId("lookup-sections").getByTestId("lookup-section")).toHaveText(["Abilities", "Builds and runes"]);
  await expect(section(page, "abilities")).toHaveAttribute("aria-current", "page");
  // A lane chosen again: its Matchup is shown.
  await page.getByTestId("lookup-lane-TOP").click();
  await expect(page).toHaveURL(/lane=TOP$/);
  await expect(section(page, "matchup")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("lookup-board").getByTestId("matchup-band")).toBeVisible();
});

test("one champion's pane: a row shows its details beside the rows, the base stats back on close or Escape, the page never grows", async ({ page }) => {
  await open(page, "/lookup?champion=Ahri");
  const aside = panel(page).getByTestId("lookup-aside");
  const stats = aside.getByRole("region", { name: "Base stats" });
  await expect(stats).toBeVisible();
  const before = await height(page);
  await rowButton(page, "Q").click();
  await expect(rowButton(page, "Q")).toHaveAttribute("aria-expanded", "true");
  await expect(row(page, "Q")).toHaveAttribute("data-chosen", "true");
  const pane = aside.getByTestId("lookup-pane");
  await expect(pane).toHaveAttribute("data-slot", "Q");
  await expect(pane.getByTestId("lookup-pane-title")).toContainText("Orb of Deception");
  await expect(pane.getByTestId("lookup-description")).toContainText("Ahri sends out and pulls back her orb");
  await expect(pane.getByTestId("lookup-range-note")).toBeVisible();
  await expect(aside.getByTestId("lookup-stats")).toHaveCount(0);
  expect(await height(page), "the pane never grows the page").toBe(before);
  // The focus stays on the row; another row replaces the pane's ability, the same row again closes it.
  await expect(rowButton(page, "Q")).toBeFocused();
  await rowButton(page, "E").click();
  await expect(pane).toHaveAttribute("data-slot", "E");
  await expect(pane.getByTestId("lookup-description").locator('[data-mechanic="charm"]')).toHaveText("charms");
  await rowButton(page, "E").click();
  await expect(aside.getByTestId("lookup-pane")).toHaveCount(0);
  await expect(stats).toBeVisible();
  // Escape closes it, the focus back on its row; so does its ✕.
  await rowButton(page, "W").click();
  await page.keyboard.press("Escape");
  await expect(aside.getByTestId("lookup-pane")).toHaveCount(0);
  await expect(rowButton(page, "W")).toBeFocused();
  await rowButton(page, "R").press("Enter");
  await expect(pane).toHaveAttribute("data-slot", "R");
  await pane.getByTestId("lookup-pane-close").click();
  await expect(aside.getByTestId("lookup-pane")).toHaveCount(0);
  await expect(rowButton(page, "R")).toBeFocused();
  await rowButton(page, "Q").click();
  await expectNoSeriousAxe(page, "Champion Intel, the pane");
});

test("Compare's band: a slot for both champions in the rows' place, moving between slots and the base stats, back with the focus on the row", async ({ page }) => {
  await open(page, "/lookup?champion=Ahri&champion2=Jinx");
  const before = await height(page);
  await rowButton(page, "Q").click();
  const band = page.getByTestId("lookup-detail");
  await expect(band).toHaveAttribute("data-detail", "Q");
  await expect(band.locator('[data-panel-detail="1"]').getByTestId("lookup-description")).toContainText("Ahri sends out and pulls back her orb");
  await expect(band.locator('[data-panel-detail="2"]').getByTestId("lookup-description")).toContainText("Jinx modifies her basic attacks");
  // The row's figures go with it, each column at its own champion's.
  await expect(band.locator('[data-panel-detail="1"]').getByTestId("lookup-cost")).toHaveAttribute("data-values", "55,65,75,85,95");
  await expect(panel(page).getByTestId("lookup-abilities")).toBeHidden();
  await expect(page.locator('[data-testid="lookup-detail-choice"][data-value="Q"]')).toBeFocused();
  expect(await height(page), "the band never grows the page").toBe(before);
  // The slots and the base stats without going back; the two tables' rows level.
  await page.locator('[data-testid="lookup-detail-choice"][data-value="R"]').click();
  await expect(band).toHaveAttribute("data-detail", "R");
  await expect(band.locator('[data-panel-detail="2"]').getByTestId("lookup-ability-name")).toHaveText("Super Mega Death Rocket!");
  await page.locator('[data-testid="lookup-detail-choice"][data-value="stats"]').click();
  await expect(band).toHaveAttribute("data-detail", "stats");
  const tops = await page.evaluate(() => [1, 2].map((n) => [...document.querySelectorAll(`[data-panel-detail="${n}"] [data-testid="lookup-stat"]`)].map((r) => Math.round(r.getBoundingClientRect().top))));
  expect(tops[0]!.length).toBeGreaterThan(5);
  expect(tops[0]).toEqual(tops[1]);
  await expectNoSeriousAxe(page, "Champion Intel, Compare's band");
  // Back to the rows: the base stats' way at the section switch's end takes the focus (the band showed them last); it opens them again.
  await page.getByTestId("lookup-detail-back").click();
  await expect(band).toHaveCount(0);
  await expect(panel(page).getByTestId("lookup-abilities")).toBeVisible();
  await expect(page.getByTestId("lookup-stats-open")).toBeFocused();
  await page.getByTestId("lookup-stats-open").press("Enter");
  await expect(band).toHaveAttribute("data-detail", "stats");
  await page.keyboard.press("Escape");
  await expect(band).toHaveCount(0);
  await expect(page.getByTestId("lookup-stats-open")).toBeFocused();
  // Escape closes it too, the focus on the row it was opened from.
  await rowButton(page, "W", 2).click();
  await expect(band).toHaveAttribute("data-detail", "W");
  await page.keyboard.press("Escape");
  await expect(band).toHaveCount(0);
  await expect(rowButton(page, "W")).toBeFocused();
  expect(await height(page)).toBe(before);
});

test("the rows in pages where the five do not fit: every ability on one page, PageDown to the next, both columns on the same page", async ({ page }) => {
  await open(page, "/lookup?champion=Ahri&champion2=Jinx", FLOOR);
  const r = await region(page, "abilities");
  expect(r, "the abilities are paged at 1366 × 657 with the sidebar open").toBeTruthy();
  expect(r!.pages).toBeGreaterThan(1);
  await fits(page, "1366x657 expanded: Compare", { workspace: true });
  const read = async () => panel(page, 1).locator('[data-testid="lookup-ability"]:visible').evaluateAll((els) => els.map((e) => e.getAttribute("data-slot")!));
  const walk = await walkPages(page, "abilities", "lookup-abilities-next", read);
  expectEveryRecord(walk, 5, "1366x657: the abilities");
  // Both columns show the same page, level.
  expect(await panel(page, 2).locator('[data-testid="lookup-ability"]:visible').evaluateAll((els) => els.map((e) => e.getAttribute("data-slot")))).toEqual(walk.pages.at(-1));
  // PageUp from the last page's row goes to the page before, focusing its last row.
  const first = walk.pages.at(-1)![0]!;
  await rowButton(page, first).focus();
  await page.keyboard.press("PageUp");
  await expect.poll(async () => (await region(page, "abilities"))?.page).toBe(walk.pages.length - 1);
  await expect(rowButton(page, walk.pages.at(-2)!.at(-1)!)).toBeFocused();
  await page.keyboard.press("PageDown");
  await expect(rowButton(page, first)).toBeFocused();
  // A taller window holds the five on one page: the pager goes.
  await resizeTo(page, [1440, 900]);
  await expect(page.getByTestId("lookup-abilities-pager")).toHaveCount(0);
  expect(await panel(page, 1).locator('[data-testid="lookup-ability"]:visible').count()).toBe(5);
});

test("the reviewed notes in pages of what fits the band: every point once, the sources and the pager at the notes' foot", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "uniiverse-test-longest-notes", value: "1", url: baseURL! }]);
  await open(page, "/lookup?champion=Ahri&champion2=Zed&lane=MID", FLOOR);
  const notes = page.getByTestId("matchup-notes");
  await expect(notes.getByTestId("matchup-sources")).toBeVisible();
  await expect(notes.getByTestId("matchup-notes-more")).toHaveCount(0);
  const r = await region(page, "notes");
  expect(r!.total).toBeGreaterThan(r!.per);
  await fits(page, "1366x657 expanded: the longest notes", { workspace: true });
  // No point is clamped: each shows whole.
  expect(await notes.getByTestId("matchup-point").evaluateAll((els) => els.filter((e) => e.scrollHeight > e.clientHeight + 1 || getComputedStyle(e.parentElement!).webkitLineClamp !== "none").length)).toBe(0);
  const walk = await walkPages(page, "notes", "matchup-points-next", () => notes.getByTestId("matchup-point").evaluateAll((els) => els.map((e) => e.textContent!.slice(0, 48))));
  expectEveryRecord(walk, r!.total, "1366x657: the notes' points");
  await context.clearCookies({ name: "uniiverse-test-longest-notes" });
});

test("the window of every champion: pages of the rows that fit, every champion on one page, the arrows across pages, a search on its first page, nothing scrolling inside", async ({ page }) => {
  await open(page, "/lookup?champion=Ahri", [1366, 768]);
  const before = await height(page);
  await panel(page).getByTestId("lookup-change").click();
  const win = page.getByTestId("lookup-picker");
  // A workspace window at a game's width, as tall as its page of portraits (fit, don't fill: 30 Nov 2026).
  await expect(win).toHaveAttribute("data-size", "workspace");
  await expect(win).toHaveAttribute("data-width", "game");
  const grid = win.getByTestId("lookup-picker-grid");
  await expect(grid.locator("button[data-champion]").first()).toBeVisible();
  await settled(page);
  expect(await height(page)).toBe(before);
  await fits(page, "1366x768 expanded: the window of every champion", { workspace: true });
  // As tall as its page of portraits: nothing held over from its first paint (the skeleton stacked in a flex column was 1.8k px
  // tall, and the window, growing only while it is open, kept the screen's height over a shorter page: 30 Nov 2026).
  const held = await win.evaluate((d) => {
    const h = d.style.minHeight;
    d.style.minHeight = "";
    const natural = d.getBoundingClientRect().height;
    d.style.minHeight = h;
    return d.getBoundingClientRect().height - natural;
  });
  expect(held, "the window as tall as its page, nothing held over").toBeLessThanOrEqual(1);
  // The window's body never scrolls; the grid's card ends at least 12px above the window's foot at its tallest.
  expect(await win.evaluate((d) => [...d.querySelectorAll("*")].filter((e) => /(auto|scroll)/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1).length)).toBe(0);
  const m = await measureWorkspace(page, { cards: "[data-testid=lookup-picker-grid]" });
  for (const g of m.margins) if (g !== null) expect(g).toBeGreaterThanOrEqual(12);
  const r = (await region(page, "champions"))!;
  expect(r.pages).toBeGreaterThan(1);
  // Ahri, the champion shown, is on the page shown and marked.
  await expect(grid.locator('button[data-champion="Ahri"]')).toHaveAttribute("aria-pressed", "true");
  // Every champion once across the pages, each page full but the last.
  const walk = await walkPages(page, "champions", "lookup-picker-next", () => grid.locator("button[data-champion]").evaluateAll((els) => els.map((e) => e.getAttribute("data-champion")!)));
  expectEveryRecord(walk, r.total, "1366x768: the window's champions");
  // Back to the first page by Home, then the arrows cross a page.
  const firstPage = walk.pages[0]!;
  await grid.locator(`button[data-champion="${walk.pages.at(-1)![0]}"]`).focus();
  await page.keyboard.press("Home");
  await expect(grid.locator(`button[data-champion="${firstPage[0]}"]`)).toBeFocused();
  await expect.poll(async () => (await region(page, "champions"))?.page).toBe(1);
  await grid.locator(`button[data-champion="${firstPage.at(-1)}"]`).focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await region(page, "champions"))?.page).toBe(2);
  await expect(grid.locator(`button[data-champion="${walk.pages[1]![0]}"]`)).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await region(page, "champions"))?.page).toBe(1);
  await expect(grid.locator(`button[data-champion="${firstPage.at(-1)}"]`)).toBeFocused();
  // Up from the first row goes back to the search; a search shows its first page, Enter its first match.
  await grid.locator(`button[data-champion="${firstPage[0]}"]`).focus();
  await page.keyboard.press("ArrowUp");
  await expect(win.getByTestId("lookup-picker-search")).toBeFocused();
  await win.getByTestId("lookup-picker-search").fill("an");
  await expect.poll(async () => (await region(page, "champions"))?.page).toBe(1);
  await expectNoSeriousAxe(page, "Champion Intel, the window of every champion");
  await page.keyboard.press("Enter");
  await expect(win).toHaveCount(0);
});

test("the Production check's Compare read: builds hidden under Abilities are in the page but not judged level; in their section, both are", async ({ page }) => {
  // scripts/live-check.mjs waits for the streamed builds as attached (the 28 Nov 2026 review: waited for as shown, each wait ran
  // its 20s where Abilities hides them), and reads their level in the Builds and runes section, two 0 × 0 slots never read as level.
  await open(page, "/lookup?champion=Thresh&champion2=Leona");
  await expect(section(page, "abilities")).toHaveAttribute("aria-current", "page");
  for (const n of [1, 2] as const) {
    await expect(panel(page, n).getByTestId("lookup-builds-view")).toBeAttached();
    await expect(panel(page, n).getByTestId("lookup-builds-view")).toBeHidden();
  }
  expect((await page.evaluate(readChampionLookup)).buildsLevel).toBeNull();
  await section(page, "builds").click();
  await expect(panel(page, 2).getByTestId("lookup-builds")).toBeVisible();
  expect((await page.evaluate(readChampionLookup)).buildsLevel).toBe(true);
  // Abilities again, as the check does before Swap: the address without a section, the rows shown.
  await section(page, "abilities").click();
  await expect(row(page, "Q")).toBeVisible();
  expect(new URL(page.url()).searchParams.has("section")).toBe(false);
});

test("outside the workspace the page is the flow: no workspace, every part stacked, the rows fold open", async ({ page }) => {
  await flowUnchanged(page, "/lookup?champion=Thresh");
  await page.setViewportSize({ width: 1366, height: 640 });
  await page.goto("/lookup?champion=Thresh&section=builds");
  await ready(page);
  await expect(page.getByTestId("lookup-sections-bar")).toBeHidden();
  await expect(panel(page).getByTestId("lookup-abilities")).toBeVisible();
  await expect(panel(page).getByTestId("lookup-builds")).toBeVisible();
  await rowButton(page, "Q").click();
  await expect(row(page, "Q").getByTestId("lookup-ability-fold")).toHaveAttribute("open", "");
});
