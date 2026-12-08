import { expect, test, type Locator, type Page } from "./test";
import { widenText } from "./wide-text";
import { closeGame, opensFullScreen, openGame, openMatchWindow, pastGameHeader, showGamePage, inTheFlow } from "./match-history";
import { NARROW_MOUSE_WINDOWS, expectInReach } from "./reach";
import { AxeBuilder } from "@axe-core/playwright";

/*
  A game's post-game view under its Match History card (demo data, in memory; on phones the window):
  one integrated view (the owner's brief of 24 Nov 2026): the player inspected (name, score with its
  place, the loadout, six figures, the other figures in three groups, Build Path | Skill Order |
  Runes over one fixed area, the lane) and both teams as one scoreboard with every player's score;
  nothing in it scrolls, and on a desktop the card and its game fit the window at 100% text. A
  phone's window shows one of three pages at a time (Player, Build, Scoreboard), each within its
  screen. The match timeline is asked for once as the game opens: the lane's 10:00 and 15:00, the
  build path, the skill order and the scores read it, for every player. Several demo games have no
  stored timeline (and the demo has no Riot key to fetch it). Removed and asserted gone: the notes
  (23 Nov 2026), the comparison select and table, the written "why", the team averages and the ten
  score tiles, the build path's legend and sideways row, the skill grid's sentence, and the grey
  notes under the scoreboard (24 Nov 2026).
*/

test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([{ name: "uniiverse_view", value: "player", url: baseURL! }]);
});

async function openHistory(page: Page, role = "MID") {
  await page.goto("/team");
  const id = (await page.getByTestId(`lineup-row-${role}`).getAttribute("data-player-id"))!;
  await page.goto(`/players/${id}/matches`);
  await expect(page.locator("[data-testid='match-history'][data-ready]")).toBeVisible();
}

/** The open game once the timeline, the possible groups and the rank check have answered: the view a reader looks at. */
async function settled(breakdown: Locator) {
  await expect(breakdown).not.toHaveAttribute("data-timeline", "loading", { timeout: 15_000 });
  await expect(breakdown.getByTestId("possible-groups-note")).not.toHaveAttribute("data-state", "loading", { timeout: 15_000 });
  await expect(breakdown.getByTestId("ranks-note")).not.toHaveAttribute("data-state", "checking", { timeout: 15_000 });
  await expect(breakdown.locator("[data-testid=participant-rank][data-state=checking]")).toHaveCount(0, { timeout: 15_000 });
}

/** Nothing on the page is wider than the screen. */
async function fitsWidth(page: Page, label: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${label}: no sideways scrolling`).toBeLessThanOrEqual(1);
}

/**
 * What scrolls or is cut inside the open game (the owner's brief, §2): any element that is a scroll
 * container with more than it shows (overflow auto or scroll, and its content past its box), and any
 * element cut off sideways by an ancestor that clips (text ending in its own ellipsis aside).
 */
async function insideFaults(breakdown: Locator): Promise<string[]> {
  return breakdown.evaluate((bd) => {
    const out: string[] = [];
    const name = (el: Element) => `${el.tagName.toLowerCase()}[${el.getAttribute("data-testid") ?? ""}]`;
    for (const el of [bd, ...bd.querySelectorAll("*")]) {
      const cs = getComputedStyle(el);
      if ((/(auto|scroll)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1) || (/(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1)) out.push(`${name(el)} scrolls`);
      const b = el.getBoundingClientRect();
      if (!b.width || el.closest(".sr-only") || el.closest("[hidden]")) continue;
      let p = el.parentElement;
      while (p && p !== bd.parentElement && !/(hidden|clip|auto|scroll)/.test(getComputedStyle(p).overflowX)) p = p.parentElement;
      if (p && p !== bd.parentElement && !p.classList.contains("truncate") && !p.closest(".truncate") && b.right > p.getBoundingClientRect().right + 1) out.push(`${name(el)} cut off`);
    }
    return [...new Set(out)];
  });
}

/** The open card and its game against the window: its height from the card's top to the game's end, and the room under what is pinned above the page. */
const openedFit = (page: Page) =>
  page.locator("li[data-expanded], dialog[open][data-testid=match-detail][data-size=workspace]").first().evaluate((open) => {
    // In the one-screen workspace (a desktop window in the gate) the game opens in the game window: the window's top to the
    // view's end, against the window at its tallest (the screen less 1rem above and below: it is as tall as its content since
    // 30 Nov 2026, so its own foot would always fit) less its room's bottom padding (docs/RESPONSIVE.md, "One-screen desktop pages").
    if (open.tagName === "DIALOG") {
      const box = open.getBoundingClientRect();
      const view = open.querySelector("[data-testid=match-breakdown]")!;
      const room = view.parentElement!.parentElement!;
      const most = innerHeight - 2 * parseFloat(getComputedStyle(document.documentElement).fontSize);
      return { height: Math.round(view.getBoundingClientRect().bottom - box.top), room: Math.floor(Math.min(innerHeight - box.top, most) - (parseFloat(getComputedStyle(room).paddingBottom) || 0)) };
    }
    const top = open.querySelector("[data-testid=match-card]")!.getBoundingClientRect().top;
    const height = Math.round(open.querySelector("[data-testid=match-expanded]")!.getBoundingClientRect().bottom - top);
    const pinned = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    return { height, room: Math.floor(innerHeight - pinned) };
  });

/** The removed parts, by their test ids, and their words. */
const REMOVED_PARTS = "[data-testid^=post-game-note], [data-testid^=notes-], [data-testid^=fold-], [data-testid=post-game-folds], [data-testid=gold-chart], [data-testid=performance-compare], [data-testid=performance-compare-table], [data-testid=performance-why], [data-testid=performance-trend], [data-testid=performance-teams], [data-testid=performance-strip], [data-testid=performance-tile], [data-testid=build-legend], [data-testid=build-row], [data-testid=score-chart-legend], [data-testid=inspected-jump], [data-testid=more-fold], [data-testid=performance-fold], [data-testid=performance], [data-testid=performance-chart-area], [data-testid=performance-chart-info], [data-testid=performance-timeline-missing], [data-testid=score-chart], [data-testid=score-chart-table]";
const REMOVED_WORDS = ["Went well", "Went wrong", "Focus next", "Gold over the game", "Build and skill order", "No comparison", "Compare with", "Stood out", "Held back", "Ranks around the time of this game", "not enough recorded history", "no other players to assess", "inferred from", "skill points in this game", "Maxed ", "Score through the game", "About the score through the game"];

test("while the timeline loads, the view passes axe, and it says when the timeline has answered", async ({ page }) => {
  await openHistory(page, "TOP");
  // The game's own requests in order: the record, then the timeline (which the lane reads).
  const actions: string[] = [];
  page.on("request", (r) => {
    const id = r.headers()["next-action"];
    if (r.method() === "POST" && id) actions.push(id);
  });
  const first = page.getByTestId("match-card").nth(0);
  const opened = await openGame(first);
  await expect(opened).not.toHaveAttribute("data-timeline", "loading", { timeout: 15_000 });
  const timelineAction = actions[1];
  expect(timelineAction).toBeTruthy();
  await closeGame(first);
  // The next game's timeline held back, so the view stays waiting for it while axe reads it.
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/*", async (route) => {
    if (route.request().method() === "POST" && route.request().headers()["next-action"] === timelineAction) await held;
    await route.fallback();
  });
  const breakdown = await openGame(page.getByTestId("match-card").nth(1));
  await expect(breakdown).toHaveAttribute("data-timeline", "loading");
  const scan = await new AxeBuilder({ page }).include("[data-testid=match-breakdown]").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(scan.violations.filter((v) => v.impact === "critical" || v.impact === "serious").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
  // Every scoreboard row keeps its height as the scores replace their stand-ins (a phone's window: on its Scoreboard page).
  const boardPage = breakdown.getByTestId("post-game-page-board");
  if (await boardPage.isVisible()) await boardPage.click();
  const rowHeights = () => breakdown.locator("[data-testid=participant]").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height * 2) / 2));
  const waiting = await rowHeights();
  expect(waiting).toHaveLength(10);
  expect(waiting.every((h) => h > 0), "the rows are shown").toBe(true);
  await expect(breakdown.locator("[data-testid=participant-score][data-state=loading]")).toHaveCount(10);
  release();
  await expect(breakdown).not.toHaveAttribute("data-timeline", "loading", { timeout: 15_000 });
  await expect(breakdown.locator("[data-testid=participant-score][data-score]")).toHaveCount(10);
  expect(await rowHeights(), "each row as tall scored as while it waited").toEqual(waiting);
});

test("one view: the loadout names itself, each figure once, the other figures in three groups, the lane and the scoreboard; no notes, narrative, comparison or folds", async ({ page }) => {
  await openHistory(page, "TOP");
  const breakdown = await openGame(page.getByTestId("match-card").nth(1));
  await settled(breakdown);
  await expect(breakdown.locator("[role=tab]")).toHaveCount(0);
  // No folds (a possible group's evidence aside, which opens under its line).
  await expect(breakdown.locator("details:not([data-testid=possible-group])")).toHaveCount(0);
  // The inventory: six slots and the trinket; an icon names itself on focus (and on a tap), inside the screen.
  await expect(breakdown.getByTestId("post-game-items").locator(":scope > *")).toHaveCount(7);
  const icon = breakdown.getByTestId("post-game-items").getByTestId("loadout-icon").first();
  await icon.focus();
  const name = breakdown.getByTestId("loadout-name").first();
  await expect(name).toHaveText((await icon.getAttribute("aria-label"))!);
  const box = (await name.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  // Each of the player's figures once in the whole view: CS/min, KDA and damage share.
  const text = await breakdown.innerText();
  const tiles = breakdown.getByTestId("post-game-figures");
  const cspm = (await tiles.getByTestId("figure-cs").innerText()).match(/(\d+\.\d) \/ min/)![1]!;
  const kda = (await tiles.getByTestId("figure-kda").innerText()).match(/(\d+\.\d\d) KDA/)?.[1];
  const share = (await tiles.getByTestId("figure-damage").innerText()).match(/(\d+%) of team/)![1]!;
  const count = (needle: string) => text.split(needle).length - 1;
  expect(count(`${cspm} / min`), "CS per minute once").toBe(1);
  if (kda) expect(count(`${kda} KDA`), "KDA once").toBe(1);
  expect(count(`${share} of team`), "damage share once").toBe(1);
  expect(await breakdown.getByTestId("participant-kda").filter({ hasText: /KDA|%/ }).count(), "scoreboard rows carry no ratio or share").toBe(0);
  expect(await tiles.locator(".truncate").evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 0.5).map((e) => e.textContent)), "the figures' captions whole").toEqual([]);
  // The other figures (§7): three groups of aligned rows, every row there, a figure, "0" or "—", never a sentence.
  const more = breakdown.getByTestId("post-game-more");
  await expect(more.locator("section")).toHaveCount(3);
  await expect(more.locator("dl > div")).toHaveCount(8);
  for (const v of await more.locator("dd").allInnerTexts()) expect(v).toMatch(/^(—|[\d,.]+k?( s)?)$/);
  // The removed parts (23 and 24 Nov 2026), by their test ids and their words.
  await expect(breakdown.locator(REMOVED_PARTS)).toHaveCount(0);
  for (const word of REMOVED_WORDS) expect(text, `no "${word}"`).not.toContain(word);
  // The lane names the opponent or says it is not clear; both teams in the scoreboard.
  await showGamePage(breakdown, "build");
  await expect(breakdown.getByTestId("post-game-lane")).toBeVisible();
  await expect(breakdown.getByTestId("participant")).toHaveCount(10);
  // The game's patch by its public, year-based name, as everywhere else ("Patch 26.20", never the client's "16.20").
  const when = breakdown.getByTestId("match-breakdown-when");
  await showGamePage(breakdown, "board");
  if (await when.isVisible()) {
    await expect(when).toContainText(/Patch \d+\.\d+/);
    await expect(when).not.toContainText(/Patch 1\d\./);
  } else await expect(page.getByTestId("match-detail")).not.toContainText(/Patch 1\d\./);
  await fitsWidth(page, "post-game view");
  expect(await insideFaults(breakdown)).toEqual([]);
});

test("the other figures are ordered by role: a support's utility first, a jungler's objectives, a laner's combat", async ({ page }) => {
  for (const [role, first] of [["SUPPORT", "utility"], ["JUNGLE", "objectives"], ["TOP", "combat"]] as const) {
    await openHistory(page, role);
    const card = page.getByTestId("match-card").nth(0);
    const breakdown = await openGame(card);
    await expect(breakdown.getByTestId("post-game-more")).toHaveAttribute("data-order", new RegExp(`^${first} `));
    await closeGame(card);
  }
});

test("the footer's Previous, Next and Close exist only where the game is taller than the screen, and then show only once the card's have gone up", async ({ page }) => {
  test.skip(opensFullScreen(page), "phones open the game as a window, with one bar of steps");
  // Under its card: the flow (a desktop window in the one-screen gate opens its games in the game window).
  await inTheFlow(page);
  await openHistory(page, "TOP");
  await openGame(page.getByTestId("match-card").nth(1));
  const header = page.locator("li[data-expanded] [data-game-step][data-where=header]");
  const footer = page.locator("li[data-expanded] [data-testid=match-footer]");
  await expect(header).toBeInViewport();
  const fit = await openedFit(page);
  if (fit.height <= fit.room) {
    // A game that fits the screen spends no line on a footer: its card's steps are in view with all of it.
    await expect(footer).not.toHaveAttribute("data-needed", "true");
    await expect(footer.getByTestId("match-close")).toBeHidden();
  }
  // A window too short for the game: the footer is there, and shows its steps once the card's have gone up.
  // (Not under 481px: a window that short opens its games as the match window, posture.ts.)
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 560 });
  await expect(footer).toHaveAttribute("data-needed", "true");
  await page.locator("li[data-expanded] [data-testid=match-card]").evaluate((c) => c.scrollIntoView({ block: "center" }));
  await page.evaluate(() => window.scrollBy({ top: -2000, behavior: "instant" }));
  await page.locator("li[data-expanded] [data-testid=match-card]").scrollIntoViewIfNeeded();
  await expect(header).toBeInViewport();
  await expect(footer).toHaveAttribute("data-hidden", "true");
  await expect(footer.getByTestId("match-close")).toBeHidden();
  await pastGameHeader(page);
  await expect(footer).not.toHaveAttribute("data-hidden", "true");
  await expect(footer.getByTestId("match-close")).toBeVisible();
  await expect(footer.getByTestId("game-next")).toBeVisible();
});

test("phones: the game's window shows Player, Build and Scoreboard one at a time, each page within the screen at 100% text (375 × 667, 390 × 844 with its insets, 430 × 932)", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the phone's game window");
  test.setTimeout(240_000);
  const cdp = await page.context().newCDPSession(page);
  for (const size of [{ width: 375, height: 667 }, { width: 390, height: 844, insets: true }, { width: 430, height: 932 }]) {
    await page.setViewportSize({ width: size.width, height: size.height });
    // The status bar and the home indicator of an iPhone 12 in Safari's installed app (CSS px).
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: size.insets ? { top: 47, topMax: 47, bottom: 34, bottomMax: 34, left: 0, leftMax: 0, right: 0, rightMax: 0 } : { top: 0, topMax: 0, bottom: 0, bottomMax: 0, left: 0, leftMax: 0, right: 0, rightMax: 0 } });
    await openHistory(page, "MID");
    for (let i = 0; i < 3; i++) {
      const card = page.getByTestId("match-card").nth(i);
      const breakdown = await openGame(card);
      await settled(breakdown);
      const label = `${size.width}×${size.height} game ${i + 1}`;
      // (The three newest games, one with the demo's possible duo, at 375 × 667; the newest elsewhere.)
      if (i > 0 && size.width !== 375) {
        await closeGame(card);
        continue;
      }
      // The pages, the shared segmented control; the player's page first.
      await expect(breakdown.getByTestId("post-game-pages").getByRole("radio")).toHaveText(["Player", "Build", "Scoreboard"]);
      await expect(breakdown).toHaveAttribute("data-page", "player");
      if (size.insets) expect((await page.getByTestId("match-detail-header").boundingBox())!.y + (await page.getByTestId("match-detail-header").boundingBox())!.height, `${label}: the header with the inset`).toBeLessThanOrEqual(112);
      for (const p of ["player", "build", "board"] as const) {
        await showGamePage(breakdown, p);
        // Every panel of the build page too (each in the same area). A game without a timeline has
        // only Runes to show: Build Path and Skill Order are disabled there (the review of Release 17, finding 3).
        for (const panel of p === "build" ? ["build", "skills", "runes"] : [null]) {
          if (panel && !(await breakdown.getByTestId(`panel-${panel}`).isEnabled())) continue;
          if (panel) await breakdown.getByTestId(`panel-${panel}`).click();
          const f = await page.getByTestId("match-detail-body").evaluate((b) => ({ scroll: b.scrollHeight - b.clientHeight }));
          expect(f.scroll, `${label}, ${p}${panel ? ` (${panel})` : ""}: the window's body needs no scroll`).toBeLessThanOrEqual(1);
        }
        expect(await insideFaults(breakdown), `${label}, ${p}`).toEqual([]);
      }
      // A tap on a row inspects that player and shows their page.
      await showGamePage(breakdown, "board");
      const slot = (await breakdown.locator('[data-testid=participant-select]:not([aria-current="true"])').nth(3).getAttribute("data-slot"))!;
      const row = breakdown.locator(`[data-testid=participant-select][data-slot="${slot}"]`);
      const b = (await row.boundingBox())!;
      await page.touchscreen.tap(b.x + b.width - 50, b.y + b.height / 2);
      await expect(breakdown).toHaveAttribute("data-selected", slot);
      await expect(breakdown).toHaveAttribute("data-page", "player");
      await expect(breakdown.getByTestId("inspect-back")).toBeVisible();
      await closeGame(card);
    }
  }
});

/*
  The phone window's proportions (docs/DESIGN_SYSTEM.md, "The post-game view", the phone's tiers): the room the window gives
  its pages picks a tier (PostGame's data-pg-room: xs, the baseline, under 32rem; sm, md and lg from 32, 37 and 43rem), the
  view's width on a phone a band (375px phones; 390–414; 428–440), and the pages open up with them. Tablets, desktops, the
  workspace's game window and the view under a card never have tiers. The safe areas are an installed iPhone's (CSS px).
*/
type PhoneScreen = { width: number; height: number; top?: number; bottom?: number };
async function phoneScreen(page: Page, s: PhoneScreen) {
  await page.setViewportSize({ width: s.width, height: s.height });
  const cdp = await page.context().newCDPSession(page);
  const top = s.top ?? 0;
  const bottom = s.bottom ?? 0;
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top, topMax: top, bottom, bottomMax: bottom, left: 0, leftMax: 0, right: 0, rightMax: 0 } });
  return cdp;
}
const screenName = (s: PhoneScreen) => `${s.width}×${s.height}${s.top || s.bottom ? ` with insets ${s.top ?? 0}/${s.bottom ?? 0}` : ""}`;

test("phones: the game window's pages take a tier from the room the window gives them: xs at 320 × 568 and at 200% text, sm at 375 × 667, md at 390 × 844 and 393 × 852 installed, lg at 430 × 932", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the phone's game window");
  test.setTimeout(240_000);
  const cases: Array<PhoneScreen & { room: string; text?: number }> = [
    { width: 320, height: 568, room: "xs" },
    { width: 375, height: 667, room: "sm" },
    { width: 390, height: 844, top: 47, bottom: 34, room: "md" },
    { width: 393, height: 852, top: 59, bottom: 34, room: "md" },
    { width: 430, height: 932, room: "lg" },
    { width: 375, height: 667, room: "xs", text: 32 },
  ];
  for (const c of cases) {
    const cdp = await phoneScreen(page, c);
    if (c.text) await cdp.send("Page.setFontSizes", { fontSizes: { standard: c.text, fixed: 26 } });
    await openHistory(page, "MID");
    const card = page.getByTestId("match-card").first();
    const breakdown = await openGame(card);
    await settled(breakdown);
    await expect(breakdown, `${screenName(c)}${c.text ? " at 200% text" : ""}`).toHaveAttribute("data-pg-room", c.room);
    await closeGame(card);
  }
});

test("tablets and desktops: the game's view has no phone tiers, under its card, in the match window or in the workspace's game window", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "the phone's tiers: the test above");
  await openHistory(page, "MID");
  // A tablet opens the game under its card; the desktop project's 1440 × 900 in the workspace's game window.
  const card = page.getByTestId("match-card").first();
  const breakdown = await openGame(card);
  await settled(breakdown);
  await expect(breakdown).toHaveAttribute("data-variant", /.+/);
  expect(await breakdown.getAttribute("data-pg-room")).toBeNull();
  await closeGame(card);
  // The match window (a link to a game not on the page), on a desktop just under the workspace's gate.
  await inTheFlow(page);
  const win = await openMatchWindow(page);
  const inWindow = win.getByTestId("match-breakdown");
  await expect(inWindow).toBeVisible({ timeout: 15_000 });
  await settled(inWindow);
  expect(await inWindow.getAttribute("data-pg-room")).toBeNull();
});

test("phones: a game opened by its link (not in the list) has no Previous and Next, and the window's body keeps the home indicator's inset at its foot", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the phone's game window");
  // The tight body's foot (12px under the view) goes with the compact footer only; with no footer the body's own foot is
  // the larger of 16px and the inset (the shared-modal review of 8 Dec 2026: it was 12px, under the indicator). Its top is
  // 12px either way: the least that keeps the page tabs 12px from the close button's corner (e2e/modal-close-area.spec.ts).
  await phoneScreen(page, { width: 393, height: 852, top: 59, bottom: 34 });
  const win = await openMatchWindow(page);
  await expect(win.getByTestId("match-breakdown")).toBeVisible({ timeout: 15_000 });
  await expect(win.getByTestId("match-detail-nav")).toHaveCount(0);
  const padding = await page.getByTestId("match-detail-body").evaluate((b) => ({ top: parseFloat(getComputedStyle(b).paddingTop), bottom: parseFloat(getComputedStyle(b).paddingBottom) }));
  expect(padding.bottom, "the body's foot: the 34px inset").toBeGreaterThanOrEqual(34);
  expect(padding.top, "the body's top stays tight: 12px, not the window's usual 16px").toBe(12);
});

test("phones: the Player page grows with the phone: 18px figures at 375 and 20px from 390, the items 26 and 28px, the score column as tall as the 64px portrait; a 320px phone keeps the baseline", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the phone's game window");
  test.setTimeout(180_000);
  const cases: Array<PhoneScreen & { figure: number; item: number; level: boolean }> = [
    { width: 375, height: 667, figure: 18, item: 26, level: true },
    { width: 390, height: 844, top: 47, bottom: 34, figure: 20, item: 28, level: true },
    { width: 320, height: 568, figure: 16, item: 26, level: false },
  ];
  for (const c of cases) {
    await phoneScreen(page, c);
    await openHistory(page, "MID");
    const card = page.getByTestId("match-card").first();
    const breakdown = await openGame(card);
    await settled(breakdown);
    await expect(breakdown).toHaveAttribute("data-pg-room", c.width === 320 ? "xs" : /^(sm|md|lg)$/);
    const m = await breakdown.evaluate((bd) => {
      const value = bd.querySelector("[data-testid=figure-kda] > div:nth-child(2)")!;
      const item = bd.querySelector<HTMLElement>("[data-testid=post-game-items] [style]")!;
      const score = bd.querySelector("[data-testid=loadout-name]")!.parentElement!;
      const portrait = bd.querySelector("[data-testid=post-game-loadout] > span:first-child > :first-child")!;
      return { figure: parseFloat(getComputedStyle(value).fontSize), item: Math.round(item.getBoundingClientRect().width), score: Math.round(score.getBoundingClientRect().height), portrait: Math.round(portrait.getBoundingClientRect().height) };
    });
    const label = screenName(c);
    expect(m.figure, `${label}: a figure's value`).toBe(c.figure);
    expect(m.item, `${label}: an item of the loadout`).toBe(c.item);
    if (c.level) {
      expect(m.portrait, `${label}: the portrait`).toBe(64);
      expect(m.score, `${label}: the score column level with the portrait`).toBe(m.portrait);
    }
    await closeGame(card);
  }
});

test("phones: the Build page grows with the phone: the first sub-tab's words on the content's edge, the build's items 26 and 28px, the skill grid's cells 24px, the runes on a 30px pitch, the lane's rows open; at 320 a long rune name wraps whole", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the phone's game window");
  test.setTimeout(180_000);
  for (const c of [{ width: 375, height: 667, item: 26 }, { width: 390, height: 844, top: 47, bottom: 34, item: 28 }] as Array<PhoneScreen & { item: number }>) {
    await phoneScreen(page, c);
    await openHistory(page, "MID");
    const { card, breakdown } = await openGameWithTimeline(page, true);
    await settled(breakdown);
    const label = screenName(c);
    await showGamePage(breakdown, "build");
    await breakdown.getByTestId("panel-build").click();
    const edge = await breakdown.evaluate((bd) => {
      const tab = bd.querySelector<HTMLElement>("[data-testid=panel-build]")!;
      const words = tab.getBoundingClientRect().left + parseFloat(getComputedStyle(tab).paddingLeft);
      return { words, lane: bd.querySelector("[data-testid=post-game-lane]")!.getBoundingClientRect().left, laneHeight: bd.querySelector("[data-testid=post-game-lane]")!.getBoundingClientRect().height };
    });
    expect(Math.abs(edge.words - edge.lane), `${label}: Build Path's words start on the content's edge`).toBeLessThanOrEqual(1);
    expect(edge.laneHeight, `${label}: the lane's rows open up`).toBeGreaterThanOrEqual(140);
    const items = await breakdown.getByTestId("build-item").evaluateAll((els) => els.filter((e) => e.getClientRects().length).map((e) => Math.round(e.querySelector<HTMLElement>("[style]")!.getBoundingClientRect().width)));
    expect(items.length, `${label}: the build path shows items`).toBeGreaterThan(0);
    expect(Math.max(...items), `${label}: a build item`).toBe(c.item);
    if (c.width === 390) {
      await breakdown.getByTestId("panel-skills").click();
      const cells = await breakdown.locator("[data-testid=skill-grid] td").evaluateAll((els) => [...new Set(els.filter((e) => e.getClientRects().length).map((e) => Math.round(e.getBoundingClientRect().height)))]);
      expect(cells, `${label}: the skill grid's cells`).toEqual([24]);
      await breakdown.getByTestId("panel-runes").click();
      const pitch = await breakdown.getByTestId("rune-page").evaluate((rp) => {
        const tops = (sel: string) => [...rp.querySelectorAll(sel)].map((e) => Math.round(e.getBoundingClientRect().top));
        const primary = tops(":scope > section:first-child li");
        const secondary = [...tops(":scope > section:last-child li"), ...tops("[data-testid=rune-shards]")];
        return { primary: primary.slice(1).map((t, i) => t - primary[i]!), across: secondary.map((t, i) => t - primary[i]!) };
      });
      expect(new Set(pitch.primary), `${label}: the primary runes' pitch`).toEqual(new Set([30]));
      expect(new Set(pitch.across), `${label}: the secondary runes and the shards on the primary's lines`).toEqual(new Set([0]));
    }
    await closeGame(card);
  }
  // At 320 (the panel 17.9rem wide) a long rune name wraps whole, never cut by an ellipsis (the spec's rune-name fix): the
  // demo's names fit, so the two longest Riot ships are written into the page's first runes.
  await phoneScreen(page, { width: 320, height: 568 });
  await openHistory(page, "MID");
  const card = page.getByTestId("match-card").first();
  const breakdown = await openGame(card);
  await settled(breakdown);
  await showGamePage(breakdown, "build");
  await breakdown.getByTestId("panel-runes").click();
  await expect(breakdown.getByTestId("rune-page")).toBeVisible();
  const cut = await breakdown.getByTestId("rune-page").evaluate((rp) => {
    const names = [...rp.querySelectorAll<HTMLElement>("li > span:last-child")];
    names[0]!.textContent = "Grasp of the Undying";
    names.at(-1)!.textContent = "Minion Dematerializer";
    return names.filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.textContent);
  });
  expect(cut, "320px: no rune name cut short").toEqual([]);
  await closeGame(card);
});

test("phones: the window's chrome is tight round the pages: a footer of 60px or less with 44px steps, the home indicator's inset under them, the chevrons on the content's edge, the meta line whole", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the phone's game window");
  test.setTimeout(180_000);
  for (const c of [{ width: 375, height: 667 }, { width: 390, height: 844, top: 47, bottom: 34 }, { width: 320, height: 568 }] as PhoneScreen[]) {
    await phoneScreen(page, c);
    await openHistory(page, "MID");
    const card = page.getByTestId("match-card").first();
    const breakdown = await openGame(card);
    await settled(breakdown);
    const label = screenName(c);
    const win = page.getByTestId("match-detail");
    const m = await win.evaluate((w) => {
      const nav = w.querySelector("[data-testid=match-detail-nav]")!;
      const footer = nav.parentElement!.parentElement!;
      const box = (id: string) => w.querySelector(`[data-testid=${id}]`)!.getBoundingClientRect();
      const meta = w.querySelector("[data-testid=match-detail-meta]")!;
      const parts = [...meta.querySelectorAll("span")];
      return {
        footer: footer.getBoundingClientRect().height,
        footerBottom: parseFloat(getComputedStyle(footer).paddingBottom),
        prev: box("match-detail-prev").height,
        next: box("match-detail-next").height,
        chevron: w.querySelector("[data-testid=match-detail-prev] svg")!.getBoundingClientRect().left,
        content: box("match-breakdown").left,
        meta: meta.textContent ?? "",
        parts: parts.map((p) => p.textContent ?? ""),
        split: parts.filter((p) => p.getClientRects().length > 1).map((p) => p.textContent),
      };
    });
    expect(m.prev, `${label}: Previous`).toBeGreaterThanOrEqual(44);
    expect(m.next, `${label}: Next`).toBeGreaterThanOrEqual(44);
    if (c.bottom) expect(m.footerBottom, `${label}: the footer clears the home indicator`).toBe(c.bottom);
    else expect(m.footer, `${label}: the footer`).toBeLessThanOrEqual(60);
    expect(Math.abs(m.chevron - m.content), `${label}: Previous's chevron on the content's edge`).toBeLessThanOrEqual(1);
    // The same words as before (the queue, the date and the patch, " · " between them), each part kept whole on its line.
    expect(m.meta, `${label}: the meta line`).toBe(m.parts.join(" · "));
    expect(m.parts.length, `${label}: the meta line's parts`).toBeGreaterThanOrEqual(2);
    expect(m.split, `${label}: no meta part split across lines`).toEqual([]);
    await closeGame(card);
  }
});

test("a game without a timeline says so once, in the build path's place, and its lane shows the end alone (no columns of dashes at 10:00 and 15:00)", async ({ page }) => {
  await openHistory(page, "TOP");
  for (let i = 0; i < 8; i++) {
    const card = page.getByTestId("match-card").nth(i);
    const breakdown = await openGame(card);
    await expect(breakdown).not.toHaveAttribute("data-timeline", "loading", { timeout: 15_000 });
    const lane = breakdown.getByTestId("post-game-lane");
    if ((await breakdown.getAttribute("data-timeline")) !== "ok" && (await lane.getAttribute("data-state")) === "clear") {
      await showGamePage(breakdown, "build");
      await expect(breakdown.getByTestId("panel-timeline-missing")).toHaveText("Timeline not available for this game");
      await expect(lane.getByText(/timeline/i)).toHaveCount(0);
      // No 10:00 and 15:00 columns of dashes (the review of Release 13, finding 10): the end alone, from the record.
      await expect(lane.locator("thead th")).toHaveCount(2);
      await expect(lane.locator("thead th").last()).toHaveText("End");
      await expect(lane).not.toContainText("10:00");
      const cells = await lane.locator("tbody tr").evaluateAll((rows) => rows.map((r) => [...r.querySelectorAll("td")].map((td) => td.textContent?.trim())));
      for (const row of cells) {
        expect(row).toHaveLength(1);
        expect(row[0]).toMatch(/^([+−±][\d,]+|—)$/);
      }
      return;
    }
    await closeGame(card);
  }
  throw new Error("no demo game without a timeline (and with a clear lane) among the newest eight");
});

test("a game with a timeline reads its lane at 10:00 and 15:00, says nothing missing, and asks for the timeline once", async ({ page }) => {
  const posts: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.headers()["next-action"]) posts.push(r.headers()["next-action"]!);
  });
  await openHistory(page, "MID");
  for (let i = 0; i < 6; i++) {
    const card = page.getByTestId("match-card").nth(i);
    const before = posts.length;
    const breakdown = await openGame(card);
    await expect(breakdown).not.toHaveAttribute("data-timeline", "loading", { timeout: 15_000 });
    const lane = breakdown.getByTestId("post-game-lane");
    if ((await breakdown.getAttribute("data-timeline")) === "ok" && (await lane.getAttribute("data-state")) === "clear") {
      await expect(breakdown.getByTestId("panel-timeline-missing")).toHaveCount(0);
      const ten = await lane.locator("tbody tr").evaluateAll((rows) => rows.map((r) => r.querySelectorAll("td")[0]?.textContent?.trim()));
      expect(ten.some((c) => c !== "—"), "a figure at 10:00").toBe(true);
      // The game's requests settle (its record, the timeline, the groups and the rank check): the timeline once.
      await page.waitForTimeout(500);
      const mine = posts.slice(before);
      expect(new Set(mine).size, "no request asked twice").toBe(mine.length);
      await fitsWidth(page, "the lane");
      return;
    }
    await closeGame(card);
  }
  throw new Error("no demo game with a timeline and a clear lane among the newest six");
});

test("Previous and Next keep the open game's header in place; Escape closes and Back closes after three Nexts", async ({ page }) => {
  test.skip(opensFullScreen(page), "phones open the window (mobile-nav covers it)");
  // Under its card: the flow (in the one-screen gate the game window steps and closes: e2e/matches-workspace.spec.ts).
  await inTheFlow(page);
  await openHistory(page, "TOP");
  const cards = page.getByTestId("match-card");
  await settled(await openGame(cards.nth(1)));
  const header = () => page.locator("li[data-expanded] [data-testid=match-card]");
  // Opening moves the page once the game has grown open, just enough to show all of it (the review of
  // Release 17, finding 2): the header's place is read once that move has ended.
  await expect.poll(async () => { const a = await page.evaluate(() => scrollY); await page.waitForTimeout(400); return (await page.evaluate(() => scrollY)) - a; }, { timeout: 10_000 }).toBe(0);
  const y0 = (await header().boundingBox())!.y;
  const length = await page.evaluate(() => history.length);
  for (let i = 0; i < 3; i++) {
    const before = new URL(page.url()).searchParams.get("match");
    await page.getByTestId("game-header-next").click();
    await expect.poll(() => new URL(page.url()).searchParams.get("match")).not.toBe(before);
    await expect(page.locator("li[data-expanded] [data-testid=match-breakdown]")).toBeVisible({ timeout: 15_000 });
    expect(Math.abs((await header().boundingBox())!.y - y0), "the header keeps its place").toBeLessThanOrEqual(2);
    // The focus stays on Next, in the game now open.
    await expect(page.locator("li[data-expanded] [data-testid=game-header-next]")).toBeFocused();
  }
  // Switching replaced the one entry the opening added.
  expect(await page.evaluate(() => history.length)).toBe(length);
  // Scrolled to the open game's end, its pinned strip leaves with it, never lying over the next card (G2-3).
  const region = page.locator("li[data-expanded] [data-testid=match-expanded]");
  await page.waitForTimeout(400);
  await page.evaluate((y) => window.scrollTo(0, y), await region.evaluate((e) => e.getBoundingClientRect().bottom + window.scrollY - 60));
  await expect(page.locator("li[data-expanded] [data-testid=match-unfold-header]")).toHaveAttribute("data-stuck", "true");
  const [strip, end] = await Promise.all([page.locator("li[data-expanded] [data-testid=match-unfold-header]").boundingBox(), region.boundingBox()]);
  expect(strip!.y + strip!.height, "the strip ends with its game").toBeLessThanOrEqual(end!.y + end!.height + 1);
  const last = new URL(page.url()).searchParams.get("match")!;
  await page.goBack();
  await expect(page.locator("li[data-expanded]")).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get("match")).toBeNull();
  await expect(page.locator(`[data-testid=match-row][data-match="${last}"]`)).toBeFocused();
  // Escape, with the focus in the open game, closes it and returns the focus to its card.
  await openGame(cards.nth(2));
  await page.locator("li[data-expanded] [data-testid=game-header-next]").focus();
  await page.keyboard.press("Escape");
  await expect(page.locator("li[data-expanded]")).toHaveCount(0);
  await expect(cards.nth(2).getByTestId("match-row")).toBeFocused();
});

test("a window 640–767px wide with a mouse (the phone's frame): a game opens as the window, its Close and Next in reach, nothing under the bars", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "a mouse in a narrow window: the desktop project, resized");
  for (const size of NARROW_MOUSE_WINDOWS) {
    await page.setViewportSize(size);
    await openHistory(page, "TOP");
    await openGame(page.getByTestId("match-card").nth(1));
    const win = page.locator("dialog[open][data-testid=match-detail]");
    await expect(win, `${size.width}×${size.height}`).toBeVisible();
    // Not under its card, where the pinned header and footer sat under the top bar and the tab bar.
    await expect(page.locator("li[data-expanded]")).toHaveCount(0);
    await expectInReach(page, [win.getByTestId("match-detail-close"), win.getByTestId("match-detail-next")]);
    await win.getByTestId("match-detail-close").click();
    await expect(win).toHaveCount(0);
  }
});

/** The first of the newest games whose stored timeline answered `ok` (want true) or not (false), opened. */
async function openGameWithTimeline(page: Page, want: boolean, tries = 8) {
  for (let i = 0; i < tries; i++) {
    const card = page.getByTestId("match-card").nth(i);
    const breakdown = await openGame(card);
    await expect(breakdown).not.toHaveAttribute("data-timeline", "loading", { timeout: 15_000 });
    if (((await breakdown.getAttribute("data-timeline")) === "ok") === want) return { card, breakdown };
    await closeGame(card);
  }
  throw new Error(`no demo game ${want ? "with" : "without"} a timeline among the newest ${tries}`);
}

test("every player has a performance score 0–10 beside their row with one place badge, one MVP (gold, the winning team) and one ACE (violet, the losing team); the player inspected shows theirs with its place and its (i); the score through the game is gone", async ({ page }) => {
  await openHistory(page, "MID");
  const { breakdown } = await openGameWithTimeline(page, true);
  const scores = breakdown.locator("[data-testid=participant-score][data-score]");
  await expect(scores).toHaveCount(10);
  for (const s of await scores.evaluateAll((els) => els.map((e) => e.getAttribute("data-score")))) {
    expect(s).toMatch(/^\d+(\.\d)?$/);
    expect(Number(s)).toBeGreaterThanOrEqual(0);
    expect(Number(s)).toBeLessThanOrEqual(10);
  }
  await expect(breakdown.getByTestId("participant-mvp")).toHaveCount(1);
  await expect(breakdown.getByTestId("participant-ace")).toHaveCount(1);
  // MVP on the side that won, ACE on the side that lost (the team's band says which, in words).
  const sideOf = (id: string) => breakdown.getByTestId(id).locator("xpath=ancestor::section[starts-with(@data-testid,'team-')]").getAttribute("aria-label");
  expect(await sideOf("participant-mvp")).toMatch(/victory$/);
  expect(await sideOf("participant-ace")).toMatch(/defeat$/);
  // Each rank once, 1st to 10th.
  const ranks = await scores.evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-rank"))).sort((a, b) => a - b));
  expect(ranks).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  // The inspected player's score beside their name: the same figure and place as their row.
  const mine = breakdown.getByTestId("inspected-score");
  await expect(mine.getByTestId("performance-value")).toHaveText(/^\d+\.\d$/);
  await expect(mine.getByTestId("performance-rank")).toHaveText(/^\d+(st|nd|rd|th) of 10$/);
  const own = await breakdown.getAttribute("data-selected");
  const row = breakdown.locator(`[data-testid=participant][data-slot="${own}"] [data-testid=participant-score]`);
  expect(Number(await mine.getByTestId("performance-value").innerText())).toBe(Number(await row.getAttribute("data-score")));
  const n = Number(await row.getAttribute("data-rank"));
  const ordinal = `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;
  await expect(mine.getByTestId("performance-rank")).toHaveText(`${ordinal} of 10`);
  // Its place badge, the shared one: MVP or ACE in place of the ordinal, the ordinal otherwise.
  const badge = mine.getByTestId("performance-mark");
  const word = (await row.getAttribute("data-mvp")) ? "MVP" : (await row.getAttribute("data-ace")) ? "ACE" : ordinal;
  await expect(badge.locator("[aria-hidden]")).toHaveText(word);
  // One (i) on the score, saying how it is worked out and that it is UNIIVERSE's own score, not another site's.
  const info = mine.getByTestId("performance-info");
  await expect(info).toHaveAccessibleName("About the performance score");
  // Two short sentences on that one concept (what MVP and ACE mean is the badge's own words).
  await expect(info).toHaveAccessibleDescription(/^UNIIVERSE's own score, not OP\.GG's: [^.]+\. 5 is average\.$/);
  // Every row's badge: one look per kind (the fixed gold and violet tokens; other places the secondary text), the same size on every row.
  const looks = await breakdown.locator("[data-testid=participant-score] [data-placement]").evaluateAll((els) => {
    const probe = (token: string) => {
      const el = document.createElement("span");
      el.style.color = `var(${token})`;
      document.body.append(el);
      const c = getComputedStyle(el).color;
      el.remove();
      return c;
    };
    const [gold, violet, muted] = [probe("--color-gold"), probe("--color-violet"), probe("--color-fg-muted")];
    return els.map((e) => ({ kind: e.getAttribute("data-placement"), colour: getComputedStyle(e).color === gold ? "gold" : getComputedStyle(e).color === violet ? "violet" : getComputedStyle(e).color === muted ? "muted" : getComputedStyle(e).color, h: Math.round(e.getBoundingClientRect().height), text: e.textContent }));
  });
  expect(looks).toHaveLength(10);
  for (const l of looks) expect(l.colour, `${l.kind}: ${l.text}`).toBe(l.kind === "mvp" ? "gold" : l.kind === "ace" ? "violet" : "muted");
  expect(new Set(looks.map((l) => l.h)).size, "one height for every badge").toBe(1);
  expect(looks.filter((l) => l.kind === "mvp").map((l) => l.text)).toEqual(["MVP"]);
  expect(looks.filter((l) => l.kind === "ace").map((l) => l.text)).toEqual(["ACE"]);
  // The score through the game is gone: no chart, no heading, no (i).
  await expect(breakdown.locator("[data-testid=performance], [data-testid=score-chart], [data-testid=performance-chart-info]")).toHaveCount(0);
  expect(await breakdown.innerText()).not.toMatch(/score through the game/i);
  // Never the other site's name for its score.
  expect(await breakdown.innerText()).not.toMatch(/OP Score/i);
});

test("Build Path, Skill Order and Runes: one segmented control over one fixed area; the build path wraps in game order with every purchase reachable, nothing scrolling; a game without a timeline says so plainly", async ({ page }) => {
  await openHistory(page, "MID");
  const { card, breakdown } = await openGameWithTimeline(page, true);
  await showGamePage(breakdown, "build");
  const panels = breakdown.getByTestId("participant-panels");
  await expect(panels.getByTestId("panel-tabs").getByRole("radio")).toHaveText(["Build Path", "Skill Order", "Runes"]);
  await expect(panels.getByTestId("panel-build")).toHaveAttribute("aria-checked", "true");
  // The build path: shop visits in game order, each with its time, the first at the start of the game, wrapping onto rows.
  const visits = panels.getByTestId("build-visit");
  expect(await visits.count()).toBeGreaterThan(2);
  const times = await visits.evaluateAll((els) => els.map((e) => e.textContent!.match(/(\d+):(\d\d)$/)!).map((m) => Number(m[1]) * 60 + Number(m[2])));
  expect(times).toEqual([...times].sort((a, b) => a - b));
  expect(times[0]).toBeLessThan(60);
  // Every purchase in the page, each item once; no legend under it, one (i) at most.
  const path = panels.getByTestId("build-path");
  expect(await panels.getByTestId("build-item").count()).toBe(Number(await path.getAttribute("data-path")));
  await expect(panels.getByTestId("build-legend")).toHaveCount(0);
  await expect(panels.getByTestId("build-info")).toHaveCount(1);
  expect(await insideFaults(breakdown)).toEqual([]);
  // The three share one area: switching moves nothing under it and keeps the panels' height.
  const under = breakdown.getByTestId("post-game-lane");
  const at = async () => ({ panels: Math.round((await panels.boundingBox())!.height), under: Math.round((await under.boundingBox())!.y) });
  const first = await at();
  // The skill order: Q, W, E and R by level, one point a level, and nothing written under the grid.
  await panels.getByTestId("panel-skills").click();
  const grid = panels.getByTestId("skill-grid");
  await expect(grid).toBeVisible();
  const levels = Number(await grid.getAttribute("data-levels"));
  expect(levels).toBeGreaterThanOrEqual(6);
  expect(levels).toBeLessThanOrEqual(18);
  await expect(grid.locator("p")).toHaveCount(0);
  expect(await at(), "the skill order in the same area").toEqual(first);
  // The rune page: both paths and the shards.
  await panels.getByTestId("panel-runes").click();
  await expect(panels.getByTestId("rune-page").locator("section")).toHaveCount(2);
  await expect(panels.getByTestId("rune-shards")).toBeVisible();
  // Each shard by its name (CommunityDragon's, stored with the patch; the demo's copy: OD7, settled 1 Dec 2026), never its row's: every demo role takes Adaptive Force in the flex row.
  const shards = panels.getByTestId("rune-shards").getByRole("img");
  await expect(shards).toHaveCount(3);
  await expect(shards.nth(1)).toHaveAccessibleName("Adaptive Force");
  for (const name of await shards.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? e.getAttribute("alt") ?? ""))) expect(name).toMatch(/^(Adaptive Force|Attack Speed|Ability Haste|Move Speed|Health Scaling|Health|Tenacity and Slow Resist)$/);
  expect(await at(), "the runes in the same area").toEqual(first);
  // The choice stays while another player is inspected.
  await showGamePage(breakdown, "board");
  await breakdown.getByTestId("participant-select").nth(6).click();
  await showGamePage(breakdown, "build");
  await expect(panels.getByTestId("panel-runes")).toHaveAttribute("aria-checked", "true");
  await panels.getByTestId("panel-build").click();
  // The area is sized per game (the review of Release 17, finding 3): as tall as the taller of the
  // skill grid and the rune page, both laid out in it, never a constant that leaves a band. In the
  // view's two columns (a desktop) it also takes the height the scoreboard and the lane leave beside
  // it (the room the score through the game left, 25 Nov 2026), so nothing stands under it there:
  // the build column ends with the view, level with the lane.
  const area = await panels.getByTestId("panel-body").evaluate((b) => {
    const bd = b.closest("[data-testid=match-breakdown]")!;
    const box = (sel: string) => bd.querySelector(sel)!.getBoundingClientRect();
    const side = box("[data-testid=post-game-side]");
    const lane = box("[data-testid=post-game-lane]");
    const notes = box("[data-testid=scoreboard-notes]");
    return { body: b.getBoundingClientRect().height, bottom: b.getBoundingClientRect().bottom, views: [...b.querySelectorAll(":scope > [data-view=runes], :scope > [data-view=skills]")].map((v) => v.getBoundingClientRect().height), columns: lane.left >= side.right, sideBottom: side.bottom, laneTop: lane.top, laneBottom: lane.bottom, boardBottom: box("[data-testid=post-game-scoreboard]").bottom, notes: { left: notes.left, top: notes.top, bottom: notes.bottom }, laneRight: lane.right };
  });
  expect(area.views).toHaveLength(2);
  expect(area.body - Math.max(...area.views), "the area at least as tall as the skill grid or the rune page").toBeGreaterThanOrEqual(-1);
  if (area.columns) {
    expect(Math.abs(area.bottom - area.sideBottom), "the area to the build column's end").toBeLessThanOrEqual(1);
    expect(area.sideBottom, "the build column ends with the view, no higher than the lane and the notes").toBeGreaterThanOrEqual(Math.max(area.laneBottom, area.boardBottom, area.notes.bottom) - 1);
    // The lane under the scoreboard, its notes beside the lane (not over it, which made the column taller than the chart had left it).
    expect(area.laneTop, "the lane under the scoreboard").toBeGreaterThanOrEqual(area.boardBottom);
    expect(area.notes.left, "the notes beside the lane").toBeGreaterThanOrEqual(area.laneRight);
    expect(Math.abs(area.notes.top - area.laneTop), "the notes level with the lane").toBeLessThanOrEqual(1);
  } else expect(Math.abs(area.body - Math.max(...area.views)), "the area as tall as the skill grid or the rune page").toBeLessThanOrEqual(1);
  // A path too long for its area is split into pages of whole rows: every purchase is still in the
  // page, each page shown whole. Here the area is made short and narrow, as a long game's twenty
  // visits fill it: the two views that set its height are taken out and it is given 6rem (the area
  // is no longer a fixed min-height of its own since it is sized per game, so the min-height alone
  // no longer shortens it).
  await panels.locator("[data-testid=panel-body] > [data-view=runes], [data-testid=panel-body] > [data-view=skills]").evaluateAll((els) => els.forEach((el) => ((el as HTMLElement).style.display = "none")));
  await panels.getByTestId("panel-body").evaluate((el) => Object.assign((el as HTMLElement).style, { minHeight: "6rem", height: "6rem", flex: "none" }));
  await panels.evaluate((el) => ((el as HTMLElement).style.width = "9rem"));
  const box = panels.getByTestId("build-path-box");
  await expect.poll(async () => Number(await box.getAttribute("data-pages"))).toBeGreaterThan(1);
  const pages = Number(await box.getAttribute("data-pages"));
  const total = Number(await path.getAttribute("data-path"));
  expect(await panels.getByTestId("build-item").count()).toBe(total);
  let seen = 0;
  for (let p = 0; p < pages; p++) {
    await panels.getByTestId("build-page").nth(p).click();
    await expect(box).toHaveAttribute("data-page", String(p));
    seen += await panels.locator("[data-testid=build-visit]:not([hidden]) [data-testid=build-item]").count();
    expect(await insideFaults(breakdown), `page ${p + 1}`).toEqual([]);
    // Each page within the area it was given.
    expect(await panels.getByTestId("panel-body").evaluate((b) => b.scrollHeight <= b.getBoundingClientRect().height + 1 && b.getBoundingClientRect().height <= parseFloat(getComputedStyle(b).minHeight) + 1), `page ${p + 1} within its area`).toBe(true);
  }
  expect(seen, "every purchase on one of the pages").toBe(total);
  await panels.evaluate((el) => (el as HTMLElement).style.removeProperty("width"));
  await panels.getByTestId("panel-body").evaluate((el) => ["min-height", "height", "flex"].forEach((k) => (el as HTMLElement).style.removeProperty(k)));
  await panels.locator("[data-testid=panel-body] > [data-view]").evaluateAll((els) => els.forEach((el) => (el as HTMLElement).style.removeProperty("display")));
  await closeGame(card);
  // A game without a timeline opens on Runes: Build Path and Skill Order are disabled, with one quiet
  // phrase saying why beside the control, and no empty band (the area is the rune page's height).
  const none = await openGameWithTimeline(page, false);
  await showGamePage(none.breakdown, "build");
  const p2 = none.breakdown.getByTestId("participant-panels");
  await expect(p2.getByTestId("panel-timeline-missing")).toHaveText("Timeline not available for this game");
  await expect(p2.getByTestId("build-visit")).toHaveCount(0);
  await expect(p2).toHaveAttribute("data-panel", "runes");
  await expect(p2.getByTestId("panel-runes")).toHaveAttribute("aria-checked", "true");
  for (const k of ["build", "skills"]) {
    await expect(p2.getByTestId(`panel-${k}`)).toBeDisabled();
    await expect(p2.getByTestId(`panel-${k}`)).toHaveAccessibleDescription("Timeline not available for this game");
  }
  await expect(p2.getByTestId("rune-page")).toBeVisible();
  // No band under the rune page: the area is its height, or in the view's two columns it ends with the build column (nothing under it).
  const runesArea = await p2.getByTestId("panel-body").evaluate((b) => {
    const bd = b.closest("[data-testid=match-breakdown]")!;
    const side = bd.querySelector("[data-testid=post-game-side]")!.getBoundingClientRect();
    const columns = bd.querySelector("[data-testid=post-game-lane]")!.getBoundingClientRect().left >= side.right;
    return { band: b.getBoundingClientRect().height - b.querySelector("[data-testid=rune-page]")!.getBoundingClientRect().height, columns, toEnd: side.bottom - b.getBoundingClientRect().bottom };
  });
  if (runesArea.columns) expect(runesArea.toEnd, "nothing under the area in the build column").toBeLessThanOrEqual(1);
  else expect(runesArea.band, "no band under the rune page").toBeLessThanOrEqual(1);
  // Its final scores still stand, from the record (and no chart says the timeline is missing: it is gone).
  await expect(none.breakdown.getByTestId("performance-timeline-missing")).toHaveCount(0);
  await expect(none.breakdown.locator("[data-testid=participant-score][data-score]")).toHaveCount(10);
});

test("the longest demo build path is whole: every purchase in the page and shown, nothing scrolling", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "the path's pages at every width: the Build Path test above");
  test.setTimeout(150_000);
  let best = { role: "", index: -1, path: 0 };
  for (const role of ["TOP", "JUNGLE", "MID", "ADC", "SUPPORT"]) {
    await openHistory(page, role);
    const cards = page.getByTestId("match-card");
    for (let i = 0; i < Math.min(await cards.count(), 6); i++) {
      const breakdown = await openGame(cards.nth(i));
      await expect(breakdown).not.toHaveAttribute("data-timeline", "loading", { timeout: 15_000 });
      const path = breakdown.getByTestId("build-path");
      const n = (await path.count()) ? Number(await path.getAttribute("data-path")) : 0;
      if (n > best.path) best = { role, index: i, path: n };
      await closeGame(cards.nth(i));
    }
  }
  expect(best.path).toBeGreaterThan(10);
  await openHistory(page, best.role);
  const breakdown = await openGame(page.getByTestId("match-card").nth(best.index));
  await settled(breakdown);
  await showGamePage(breakdown, "build");
  const panels = breakdown.getByTestId("participant-panels");
  expect(await panels.getByTestId("build-item").count()).toBe(best.path);
  const pages = Number(await panels.getByTestId("build-path-box").getAttribute("data-pages"));
  let seen = 0;
  for (let p = 0; p < pages; p++) {
    if (pages > 1) await panels.getByTestId("build-page").nth(p).click();
    seen += await panels.locator("[data-testid=build-visit]:not([hidden]) [data-testid=build-item]").count();
    expect(await insideFaults(breakdown)).toEqual([]);
  }
  expect(seen).toBe(best.path);
});

test("a press on any scoreboard row inspects that player at once, with nothing fetched and nothing above the rows moving; arrows and Enter do the same; Back to returns", async ({ page }) => {
  test.skip(opensFullScreen(page), "a phone's rows show the player's page (the phone test above)");
  await openHistory(page, "MID");
  const { breakdown } = await openGameWithTimeline(page, true);
  await settled(breakdown);
  // Every server call from here: the actions an open game makes (POSTs), and the page drawn again on the server (an RSC
  // request to its own path that is not a prefetch: the workspace's page-size write). Counted, never named.
  const posts: string[] = [];
  const path = new URL(page.url()).pathname;
  page.on("request", (r) => {
    const h = r.headers();
    if (r.method() === "POST" && h["next-action"]) posts.push("action");
    else if (h["rsc"] && !h["next-router-prefetch"] && new URL(r.url()).pathname === path) posts.push("render");
  });
  // In the workspace, a first visit's page size is written once the reader is idle (ui/reader-idle.ts), maybe with the game
  // open: once it has landed (the list's region carries the server's page size), nothing more is written while the game is open,
  // and the open game asks for nothing again (pageSizeWrite, keepsLoadedDetails), so a repeat would still be counted below.
  const games = page.locator("[data-ws-region=games]");
  if (await games.count()) await expect(games).toHaveAttribute("data-per", /^\d+$/, { timeout: 15_000 });
  await page.waitForTimeout(800);
  posts.length = 0;
  const rows = breakdown.getByTestId("participant-select");
  await expect(rows).toHaveCount(10);
  const own = Number(await breakdown.getAttribute("data-selected"));
  await expect(breakdown.locator(`[data-testid=participant-select][data-slot="${own}"]`)).toHaveAttribute("aria-current", "true");
  const name = breakdown.getByTestId("inspected-name");
  const first = await name.innerText();
  const address = page.url();
  /** Where the rows, the panels and the lane are, and the view's height. */
  const layout = () =>
    breakdown.evaluate((bd) => {
      const y = (el: Element | null) => (el ? Math.round(el.getBoundingClientRect().top * 2) / 2 : null);
      return {
        rows: [...bd.querySelectorAll("[data-testid=participant]")].map(y),
        panels: y(bd.querySelector("[data-testid=participant-panels]")),
        body: y(bd.querySelector("[data-testid=panel-body]")),
        lane: y(bd.querySelector("[data-testid=post-game-lane]")),
        height: Math.round(bd.getBoundingClientRect().height),
      };
    });
  const before = await layout();
  // An enemy's row: everything follows it.
  const slot = (await breakdown.locator('[data-testid=participant-select]:not([aria-current="true"])').nth(5).getAttribute("data-slot"))!;
  const target = breakdown.locator(`[data-testid=participant-select][data-slot="${slot}"]`);
  const rowName = (await breakdown.locator(`[data-testid=participant][data-slot="${slot}"] [data-testid=participant-name]`).innerText()).trim();
  await target.click();
  await expect(breakdown).toHaveAttribute("data-selected", slot);
  await expect(target).toHaveAttribute("aria-current", "true");
  await expect(breakdown.locator('[data-testid=participant-select][aria-current="true"]')).toHaveCount(1);
  await expect(name).toHaveText(rowName);
  await expect(breakdown.locator(`[data-testid=participant][data-slot="${slot}"]`)).toHaveAttribute("data-selected", "true");
  await expect(breakdown.getByTestId("inspect-back")).toBeVisible();
  await expect(breakdown.getByTestId("post-game-yours")).not.toHaveAttribute("data-own", "true");
  // Nothing fetched; the rows, the panels' area and the view's height where they were (±1px).
  expect(posts, "no request on switching").toEqual([]);
  const after = await layout();
  for (const [k, v] of Object.entries(before)) {
    const w = after[k as keyof typeof after];
    if (Array.isArray(v)) (v as Array<number | null>).forEach((y, i) => expect(Math.abs((w as Array<number | null>)[i]! - y!), `${k} ${i}`).toBeLessThanOrEqual(1));
    else expect(Math.abs((w as number) - (v as number)), k).toBeLessThanOrEqual(1);
  }
  // Not in the address: Back would still close the game.
  expect(page.url()).toBe(address);
  // The keyboard: Down to the next row, Enter inspects it.
  await target.focus();
  await page.keyboard.press("ArrowDown");
  const focused = await page.evaluate(() => document.activeElement?.getAttribute("data-slot"));
  expect(focused).toBeTruthy();
  expect(focused).not.toBe(slot);
  await page.keyboard.press("Enter");
  await expect(breakdown).toHaveAttribute("data-selected", focused!);
  // Back to the profile's player.
  await breakdown.getByTestId("inspect-back").click();
  await expect(breakdown).toHaveAttribute("data-selected", String(own));
  await expect(name).toHaveText(first);
  expect(posts, "no request on switching back").toEqual([]);
  await fitsWidth(page, "an inspected player");
});

test("the names in the open game are the ones its card shows: a team member's profile name, else the Riot name", async ({ page }) => {
  test.skip(opensFullScreen(page), "a phone's card leaves both teams to the game's screen");
  await openHistory(page, "MID");
  const card = page.getByTestId("match-card").nth(0);
  // The card's names, before it folds into the open game's header.
  // The name's own line (its screen-reader words, the champion and the rank, follow it).
  const shown = (await card.getByTestId("team-slot-name").allInnerTexts()).map((t) => t.split("\n")[0]!.trim()).filter(Boolean).sort();
  const breakdown = await openGame(card);
  const rows = (await breakdown.locator("[data-testid=participant]:not([data-removed]) [data-testid=participant-name]").allInnerTexts()).map((t) => t.trim()).sort();
  expect(rows).toEqual(shown);
});

test("long names (a Riot name at its 16 characters with a long tag's worth of width, a long profile name) keep every row on its height, nothing cut off but by its own ellipsis", async ({ page }) => {
  await openHistory(page, "MID");
  const breakdown = await openGame(page.getByTestId("match-card").nth(1));
  await settled(breakdown);
  await showGamePage(breakdown, "board");
  const rows = breakdown.locator("[data-testid=participant]");
  const before = await rows.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
  // The longest names a scoreboard can hold, written into the page (demo names are short).
  await breakdown.evaluate((bd) => {
    for (const a of bd.querySelectorAll("[data-testid=participant-name] [data-testid=player-link], [data-testid=participant-name] > span:not(.sr-only)")) a.textContent = "Wwwwwwwwwwwwwwww Mmmmmmmmmmmmmmmmmmmm";
    const name = bd.querySelector("[data-testid=inspected-name]");
    if (name) name.textContent = "Wwwwwwwwwwwwwwww Mmmmmmmmmmmmmmmmmmmm";
  });
  expect(await rows.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)))).toEqual(before);
  expect(await insideFaults(breakdown)).toEqual([]);
  await fitsWidth(page, "long names");
});

test("a 320px phone at 200% text: the open game's pages, its three panels and the scoreboard never scroll sideways or cut anything off, and every rank stays whole", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "a phone's large text (CDP's font sizes)");
  await page.setViewportSize({ width: 320, height: 568 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
  await openHistory(page, "MID");
  const { breakdown } = await openGameWithTimeline(page, true);
  const faults = async () => {
    const out = await insideFaults(breakdown);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (wide > 1) out.push(`page ${wide}px wider`);
    const ranks = await breakdown.locator("[data-testid=participant-rank-text]").evaluateAll((els) => els.filter((e) => e.getClientRects().length && e.scrollWidth > e.clientWidth + 1).length);
    if (ranks) out.push(`${ranks} ranks shortened`);
    return out;
  };
  expect(await faults(), "the player").toEqual([]);
  await showGamePage(breakdown, "build");
  for (const k of ["build", "skills", "runes"]) {
    await breakdown.getByTestId(`panel-${k}`).click();
    expect(await faults(), k).toEqual([]);
  }
  await showGamePage(breakdown, "board");
  expect(await faults(), "the scoreboard").toEqual([]);
  // Another player inspected (their page shown).
  await breakdown.getByTestId("participant-select").nth(6).click();
  expect(await faults(), "another player inspected").toEqual([]);
});

test("the keyboard: Build Path | Skill Order | Runes is one tab stop, arrows move within; Escape from it closes the game", async ({ page }) => {
  test.skip(opensFullScreen(page), "the game under its card (a phone's window closes on its own Escape)");
  await openHistory(page, "MID");
  const { card, breakdown } = await openGameWithTimeline(page, true);
  const radios = breakdown.getByTestId("panel-tabs").getByRole("radio");
  expect(await radios.evaluateAll((els) => els.filter((e) => (e as HTMLElement).tabIndex === 0).length)).toBe(1);
  await breakdown.getByTestId("panel-build").focus();
  await page.keyboard.press("ArrowRight");
  await expect(breakdown.getByTestId("panel-skills")).toHaveAttribute("aria-checked", "true");
  await expect(breakdown.getByTestId("panel-skills")).toBeFocused();
  // Escape closes the game (the closed list keeps no Escape for itself).
  await page.keyboard.press("Escape");
  await expect(page.locator("li[data-expanded]")).toHaveCount(0);
  await expect(card.getByTestId("match-row")).toBeFocused();
});

// The review of Release 17, finding 2: with animations on, a game opened from a card in the upper part
// of the screen was measured while it was still growing open, so its end stayed 155–237px below the
// fold. Most specs here run with reduced motion; this one runs with motion on.
test("desktop with motion on: a game opened from a card in the upper half of the screen ends within the window, under the pinned bars", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "the desktop's one-screen post-game view");
  test.setTimeout(180_000);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  // Desktop windows of the flow (just under the one-screen gate's 80rem: in the gate a game opens in the game window, which
  // never moves the page: e2e/matches-workspace.spec.ts), from a laptop's height to a monitor's (a taller window's ten cards
  // leave the page too little scroll to place a card at half its height).
  for (const size of [{ width: 1279, height: 720 }, { width: 1279, height: 900 }, { width: 1279, height: 1080 }]) {
    await page.setViewportSize(size);
    await openHistory(page, "MID");
    // A card whose top can sit at about half the screen's height (the upper 55% is left where it is
    // as it opens; a short list on a tall screen cannot scroll its first cards that far down): at 53%,
    // so that even at 2560 × 1440 the game runs past the window's foot (it is shorter since
    // 26 Nov 2026, the lane and the scoreboard's notes side by side under the scoreboard).
    let card = page.getByTestId("match-card").first();
    let before = 0;
    for (let i = 1; i < 8; i++) {
      card = page.getByTestId("match-card").nth(i);
      before = await card.evaluate((c) => {
        window.scrollBy({ top: c.getBoundingClientRect().top - innerHeight * 0.53, behavior: "instant" });
        return c.getBoundingClientRect().top;
      });
      if (before > size.height * 0.5 && before < size.height * 0.55) break;
    }
    expect(before, `${size.width}: the card in the upper part of the screen`).toBeLessThan(size.height * 0.55);
    expect(before).toBeGreaterThan(size.height * 0.45);
    const breakdown = await openGame(card);
    await settled(breakdown);
    const label = `${size.width}×${size.height}`;
    // The game is taller than what was left under the card: the page has to move for it to end within the window.
    expect(before + (await openedFit(page)).height, `${label}: the game ran past the window as it opened`).toBeGreaterThan(size.height);
    await expect
      .poll(
        () =>
          page.locator("li[data-expanded]").evaluate((li) => {
            const top = li.querySelector("[data-testid=match-card]")!.getBoundingClientRect().top;
            const end = li.querySelector("[data-testid=match-expanded]")!.getBoundingClientRect().bottom;
            const pinned = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
            return end <= innerHeight + 1 && top >= pinned - 1;
          }),
        { message: `${label}: the card under the pinned bars and the game's end within the window`, timeout: 5_000 },
      )
      .toBe(true);
    await closeGame(card);
  }
});

// The review of Release 17, finding 1: on a phone at 200% text the window's body scrolled sideways on
// the Player page (580px of content in 388), labels and figures ended in an ellipsis, the title lost
// the champion's name and the footer took 225px with Previous and Next stacked. Large text may
// reflow and scroll vertically (the brief, §2); it must never scroll sideways or cut a label short.
test("a phone at 200% text (390 × 844, 375 × 667): the game window never scrolls sideways, keeps the champion in its title, cuts no label or figure short, and keeps Previous, Next and the position on one compact row", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "a phone's large text (CDP's font sizes)");
  test.setTimeout(150_000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
  for (const size of [{ width: 390, height: 844 }, { width: 375, height: 667 }]) {
    await page.setViewportSize(size);
    await openHistory(page, "MID");
    const { breakdown } = await openGameWithTimeline(page, true);
    const win = page.getByTestId("match-detail");
    const label = `${size.width}×${size.height}`;
    const faults = () =>
      win.evaluate((w) => {
        const out: string[] = [];
        const body = w.querySelector<HTMLElement>("[data-testid=match-detail-body]")!;
        if (body.scrollWidth > body.clientWidth + 1) out.push(`body ${body.scrollWidth}px wide in ${body.clientWidth}`);
        for (const el of w.querySelectorAll<HTMLElement>("[data-testid=match-breakdown] *, [data-testid=match-detail-header] *")) {
          if (!el.getClientRects().length || getComputedStyle(el).visibility === "hidden" || el.closest("[data-testid=participant-name]")) continue;
          if (getComputedStyle(el).textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1) out.push(`"${el.textContent?.trim()}" shortened`);
        }
        const title = w.querySelector<HTMLElement>("#match-detail-title")!;
        const champion = w.querySelector<HTMLElement>("[data-testid=match-detail-champion]")!;
        if (champion.getBoundingClientRect().width < 20 || champion.getBoundingClientRect().right > title.getBoundingClientRect().right + 1) out.push("the champion cut from the title");
        return out;
      });
    for (const p of ["player", "build", "board"] as const) {
      await showGamePage(breakdown, p);
      expect(await faults(), `${label}, ${p}`).toEqual([]);
    }
    await showGamePage(breakdown, "build");
    for (const k of ["skills", "runes", "build"]) {
      await breakdown.getByTestId(`panel-${k}`).click();
      expect(await faults(), `${label}, ${k}`).toEqual([]);
    }
    // The footer: one row of 44px buttons and the position between them.
    const nav = await win.getByTestId("match-detail-nav").evaluate((n) => {
      const mid = (id: string) => {
        const b = n.querySelector(`[data-testid=${id}]`)!.getBoundingClientRect();
        return b.top + b.height / 2;
      };
      return { height: n.getBoundingClientRect().height, prev: mid("match-detail-prev"), at: mid("match-detail-position"), next: mid("match-detail-next") };
    });
    expect(nav.height, `${label}: the footer's row`).toBeLessThanOrEqual(64);
    expect(Math.abs(nav.prev - nav.next), `${label}: Previous and Next side by side`).toBeLessThanOrEqual(1);
    expect(Math.abs(nav.prev - nav.at), `${label}: the position between them`).toBeLessThanOrEqual(1);
    await expect(win.getByTestId("match-detail-next")).toHaveAccessibleName("Next game");
    await win.getByTestId("match-detail-close").click();
    await expect(win).toHaveCount(0);
  }
});

// The owner's brief of 24 Nov 2026, §2: on a desktop the opened game (its card with Previous, Next
// and Close, and the breakdown) fits the window at 100% text, with nothing inside it scrolling, at
// every common desktop size, the sidebar open or collapsed. Every role's first games, read once the
// timeline, the groups and the ranks have settled (with reduced motion every style change still runs
// for 0.01ms, globals.css). The Production check holds 1440 × 900 and 1280 × 720 on real games.
/** The least room the opened game keeps under it at the desktop sizes (Release 19; CI's text runs wider: e2e/wide-text.ts). */
const OPENED_SPARE = 12;

for (const sidebar of ["expanded", "collapsed"] as const) {
  test(`desktop, the sidebar ${sidebar}: every opened game and its card fit the window with nothing inside scrolling, at 1280 × 720, 1366 × 768, 1440 × 900 and 1920 × 1080`, async ({ page, baseURL }, info) => {
    test.skip(info.project.name !== "desktop", "the desktop's one-screen post-game view");
    test.setTimeout(420_000);
    await page.context().addCookies([{ name: "uniiverse_sidebar", value: sidebar, url: baseURL! }]);
    await page.emulateMedia({ reducedMotion: "reduce" });
    let grouped = 0;
    for (const size of [{ width: 1280, height: 720 }, { width: 1366, height: 768 }, { width: 1440, height: 900 }, { width: 1920, height: 1080 }]) {
      await page.setViewportSize(size);
      // Every role at the smallest size; one role each at the others.
      for (const role of size.width === 1280 ? ["TOP", "JUNGLE", "MID", "ADC", "SUPPORT"] : [["MID", "SUPPORT", "TOP"][size.width % 3]!]) {
        await openHistory(page, role);
        const cards = page.getByTestId("match-card");
        for (let i = 0; i < Math.min(await cards.count(), size.width === 1280 ? 6 : 3); i++) {
          const card = cards.nth(i);
          const breakdown = await openGame(card);
          await settled(breakdown);
          grouped += (await breakdown.getByTestId("possible-group").count()) > 0 ? 1 : 0;
          const label = `${size.width}×${size.height}, ${role} game ${i + 1}`;
          // With 12px to spare (Release 19: no layout held to a measure without a margin; it had 34px or more at 1280 × 720).
          await expect.poll(async () => { const f = await openedFit(page); return f.height - f.room; }, { message: `${label}: the card and its game within the room under the pinned bars, 12px to spare`, timeout: 5_000 }).toBeLessThanOrEqual(-OPENED_SPARE);
          expect(await insideFaults(breakdown), label).toEqual([]);
          await closeGame(card);
        }
      }
    }
    // The demo's recurring pair is in some of these games: a possible group's line is covered.
    expect(grouped).toBeGreaterThan(0);
    // Once more with CI's wider text (e2e/wide-text.ts), at the smallest size, each role's first game.
    if (sidebar === "expanded") {
      await widenText(page);
      await page.setViewportSize({ width: 1280, height: 720 });
      for (const role of ["TOP", "JUNGLE", "MID", "ADC", "SUPPORT"]) {
        await openHistory(page, role);
        const card = page.getByTestId("match-card").first();
        const breakdown = await openGame(card);
        await settled(breakdown);
        await expect.poll(async () => { const f = await openedFit(page); return f.height - f.room; }, { message: `1280×720, ${role}, wider text: 12px to spare`, timeout: 5_000 }).toBeLessThanOrEqual(-OPENED_SPARE);
        expect(await insideFaults(breakdown), `${role}, wider text`).toEqual([]);
        await closeGame(card);
      }
    }
  });
}
