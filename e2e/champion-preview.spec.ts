import { expect, test, type Locator, type Page, type Route } from "./test";
import { NARROW_MOUSE_WINDOWS, expectInReach } from "./reach";
import { rosterEntry } from "./member-account";

/*
  All Champions' preview on the demo roster (synthetic demo games with lane opponents and timeline
  frames, in-memory only), as the owner asked on 25 Nov 2026: one row per champion with the position
  icon of every position it was played in (most games first; each icon names its position, games,
  win rate and record, and opens the champion in it); the preview a pane BESIDE the list on a
  computer (the list narrowing to its champions, positions, games and win rates, nothing laid over
  it: until then a panel docked at the window's right edge covered the table), a sheet on a phone, an
  upright tablet and a short window. Its content: the champion (mastery marked as every position's),
  the positions it was played in (a choice switches every figure and the opponents, the address
  replaced), that position's games, win rate, W/L, KDA, CS/min, damage, vision and multikills, then
  ONE table of every lane opponent (no folds, no Best/Worst tabs) with a search and three orders, the
  small samples quiet and ranked last by win rate, and an opponent's games beside the table (or one
  step in place of it in a narrow preview), never an accordion. The address holds it: the first open
  pushes one entry, switching champion, position or opponent replaces it, so Back always closes;
  Close, Escape and the row again close it too. Old champion-window addresses land here.
*/

async function demoMember(page: Page, name = "Demo Top") {
  await page.goto("/players");
  // On a desktop window the roster is paged (A to Z), and the accounts earlier specs made can put a player past the first page.
  const href = await (await rosterEntry(page, name)).getAttribute("href");
  return new URL(href!, "http://x").pathname;
}

/** Opens a row's preview, clicking again until the page is interactive (a click before hydration does nothing). */
async function openRow(page: Page, row: Locator, by: Locator = row.getByTestId("open-champion")) {
  const content = page.getByTestId("champion-preview-content");
  const champion = await row.getAttribute("data-champion");
  await expect(async () => {
    const shown = (await content.count()) ? await content.getAttribute("data-champion") : null;
    if (shown !== champion) await by.click({ timeout: 2_000 });
    await expect(content).toHaveAttribute("data-champion", champion!, { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
}

/**
 * Where the open preview sits on a computer: a pane in the page (no window) beside the list's card,
 * within the screen's width, the row's name clear of it, nothing wider than the screen; and (the 25
 * Nov 2026 review) the page the one thing that scrolls: the pane no scroll box of its own, nothing in
 * main scrolling, the pane's header (the champion, ‹ › and Close) on screen.
 */
async function beside(page: Page, row: Locator) {
  return row.evaluate((li) => {
    const pane = document.querySelector<HTMLElement>("aside[data-preview-pane][data-testid=champion-preview]");
    if (!pane || !pane.getBoundingClientRect().width) return { found: false };
    const p = pane.getBoundingClientRect();
    const card = document.querySelector("[data-testid=all-champions-table]")!.getBoundingClientRect();
    const name = li.querySelector("[data-open-champion]")!.getBoundingClientRect();
    const head = pane.querySelector("[data-testid=champion-preview-header]")!.getBoundingClientRect();
    const scrolls = (el: Element) => {
      const st = getComputedStyle(el);
      return /(auto|scroll)/.test(st.overflowY + st.overflowX) && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1);
    };
    return {
      found: true,
      window: !!document.querySelector("dialog[open]"),
      within: p.left >= -0.5 && p.right <= innerWidth + 0.5 && p.top < innerHeight,
      besideList: card.right <= p.left + 0.5,
      nameClear: name.right <= p.left,
      sideways: document.documentElement.scrollWidth - innerWidth > 1,
      oneScroll: !/(auto|scroll)/.test(getComputedStyle(pane).overflowY) && ![...document.querySelectorAll("main *")].some(scrolls),
      headOnScreen: head.top >= -0.5 && head.bottom <= innerHeight + 0.5,
    };
  });
}
/**
 * Scrolls the page to its end once it has stopped growing, the list's last row whole on screen: a
 * scroll taken while the page still grew (its parts streaming in on a busy machine) stopped short of
 * the end, the last row's name then reached past the window's foot, and the click's own scroll into
 * view moved the list by the 3px the test then blamed on the pane.
 */
async function scrollToEnd(page: Page) {
  let last = -1;
  await expect
    .poll(
      async () => {
        const height = await page.evaluate(async () => {
          window.scrollTo(0, document.documentElement.scrollHeight);
          await new Promise((done) => setTimeout(done, 100));
          const root = document.documentElement;
          const name = [...document.querySelectorAll("[data-testid=top-champion] [data-open-champion]")].at(-1)?.getBoundingClientRect();
          return root.scrollHeight - innerHeight - scrollY <= 0.5 && !!name && name.bottom <= innerHeight ? root.scrollHeight : -1;
        });
        const settled = height > 0 && height === last;
        last = height;
        return settled;
      },
      { message: "the page scrolled to its end and no longer growing" },
    )
    .toBe(true);
}

const BESIDE = { found: true, window: false, within: true, besideList: true, nameClear: true, sideways: false, oneScroll: true, headOnScreen: true };
const pane = (page: Page) => page.locator("aside[data-preview-pane][data-testid=champion-preview]");
/**
 * All Champions' one-screen workspace (docs/RESPONSIVE.md, "All Champions' workspace": a desktop window
 * with a mouse from 1280px wide and 41 of its rem tall (656px), the desktop project's 1440 × 900 among them): its lists
 * in pages, an opponent's games in place of the grid. Read once the page knows (hydrated).
 */
const workspace = async (page: Page) => {
  await expect.poll(() => page.evaluate(() => document.readyState === "complete")).toBe(true);
  return page.evaluate(() => !!document.querySelector("[data-workspace]") && getComputedStyle(document.getElementById("content")!).display === "flex");
};
/** The one-screen promise in short (e2e/all-champions-workspace.spec.ts holds it in full): the page is the window, nothing in it scrolls. */
const oneScreen = (page: Page) =>
  page.evaluate(() => ({
    fits: document.documentElement.scrollHeight <= innerHeight,
    scrollers: [...document.querySelectorAll("#content *")].filter((el) => {
      const s = getComputedStyle(el);
      return (/(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 1) || (/(auto|scroll)/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 1);
    }).length,
  }));

const nameXs = (rows: Locator) => rows.evaluateAll((els) => els.map((e) => Math.round(e.querySelector("[data-open-champion]")!.getBoundingClientRect().x)));
const rowBoxes = (rows: Locator) => rows.evaluateAll((els) => els.map((e) => [Math.round(e.getBoundingClientRect().top + scrollY), Math.round(e.getBoundingClientRect().height)]));
/** A row's position icons as the screen draws them (controls with a mouse, marks on a touch screen), in order: their position and games. */
const icons = (row: Locator) => row.locator("[data-testid=champion-role]:visible, [data-testid=champion-role-mark]:visible").evaluateAll((els) => els.map((e) => ({ role: e.getAttribute("data-role")!, games: Number(e.getAttribute("data-games")) })));
const recordGames = async (page: Page) => Number(((await page.getByTestId("champion-preview-record-line").textContent()) ?? "").match(/^(\d+) games?/)?.[1] ?? NaN);

test("desktop: the preview opens in a pane beside the list; the list narrows but no row or name moves; click, ↑/↓, ‹ ›, Back, Escape and Close", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "the desktop's list with a mouse (the tablet's below)");
  const profile = await demoMember(page);
  await page.goto(`${profile}/champions`);
  const rows = page.getByTestId("top-champion");
  await expect(rows.nth(2)).toBeVisible();
  const boxes = await rowBoxes(rows);
  const xs = await nameXs(rows);
  const entries = await page.evaluate(() => history.length);
  // Actions answer light: every reply of the preview's server actions is small.
  const replies: number[] = [];
  page.on("response", async (r) => {
    if (r.request().method() === "POST" && r.request().headers()["next-action"]) replies.push((await r.body().catch(() => Buffer.alloc(0))).length);
  });
  await openRow(page, rows.nth(0));
  await expect(pane(page)).toBeVisible();
  await page.getByTestId("champion-preview-foot").waitFor();
  await expect.poll(() => beside(page, rows.nth(0))).toEqual(BESIDE);
  // Nothing in the list moves: every row's place and height, every champion's name, the page's scroll.
  expect(await rowBoxes(rows)).toEqual(boxes);
  expect(await nameXs(rows)).toEqual(xs);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await expect(rows.nth(0)).toHaveAttribute("data-selected", "true");
  // The list beside it shows the champions, their positions, games and win rates; the table's other columns are the preview's.
  await expect(page.getByTestId("all-champions-header").getByRole("button")).toHaveText([/^Champion/, /^Games/, /^Win rate/]);
  await expect(page.getByTestId("sort-kda")).toHaveCount(0);
  // Opened from the row: the champion's most played position, chosen in the preview, its games the icon's.
  const first = (await icons(rows.nth(0)))[0]!;
  await expect(page.getByTestId("champion-preview-content")).toHaveAttribute("data-role", first.role);
  await expect(page.getByTestId("champion-preview-roles").locator("[aria-checked=true]")).toHaveAttribute("data-role", first.role);
  expect(await recordGames(page)).toBe(first.games);
  // The figures: the position's record, then KDA, CS/min, damage and vision, and its kills on one line.
  await expect(page.getByTestId("champion-preview-stats").locator("dt")).toHaveText(["KDA", "CS/min", "Damage/min", "Vision"]);
  await expect(page.getByTestId("champion-preview-kills")).toHaveText(/^Kills [\d,*—]+ · Multikills (\d+ double · \d+ triple · \d+ quadra · \d+ penta\*?|not counted yet)/);
  expect((await page.getByTestId("champion-preview-kills").boundingBox())!.height, "one line").toBeLessThanOrEqual(24);
  // Mastery is the champion's, every position's.
  await expect(page.getByTestId("champion-preview-mastery")).toContainText(/Mastery [\d.]+K? all positions/);
  // The desktop's 1440 × 900 is All Champions' one-screen workspace (docs/RESPONSIVE.md): the opponents in two
  // columns of pages under one head each, what a lane opponent is in the ⓘ beside their heading.
  expect(await workspace(page)).toBe(true);
  await expect(page.getByTestId("champion-preview-opponent-head").first()).toBeVisible();
  for (const h of await page.getByTestId("champion-preview-opponent").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) expect(h, "a dense opponent row").toBeLessThanOrEqual(40);
  await expect(pane(page).getByRole("button", { name: "About lane opponents" })).toBeVisible();
  expect(await oneScreen(page)).toEqual({ fits: true, scrollers: 0 });
  // An opponent's games in place of the grid (no accordion, nothing under its row), its heading focused, the page's height the same.
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  const opponent = (await page.getByTestId("champion-preview-opponent").first().getAttribute("data-champion"))!;
  await page.getByTestId("champion-preview-opponent").first().getByRole("button").click();
  const detail = page.getByTestId("champion-preview-pairing");
  await expect(page.getByTestId("champion-preview-game").first()).toBeVisible();
  await expect(page.getByTestId("champion-preview-pairing-kda")).toContainText(/KDA \d+\.\d\d|Perfect KDA/);
  await expect(detail.locator("h4")).toBeFocused();
  await expect(page.getByTestId("champion-preview-opponent-list")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(height);
  expect(await oneScreen(page)).toEqual({ fits: true, scrollers: 0 });
  expect(await page.evaluate(() => history.length)).toBe(entries + 1);
  // "All opponents": the grid back, the focus on the opponent's cell.
  await detail.getByTestId("champion-preview-opponents-back").click();
  await expect(page.locator(`[data-opponent-row="${opponent}"]`)).toBeFocused();
  // Another row switches it; ↑/↓ move it; the address is replaced, never pushed.
  await rows.nth(1).getByTestId("open-champion").click();
  await expect(page.getByTestId("champion-preview-content")).toHaveAttribute("data-champion", (await rows.nth(1).getAttribute("data-champion"))!);
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("champion-preview-content")).toHaveAttribute("data-champion", (await rows.nth(2).getAttribute("data-champion"))!);
  await expect(rows.nth(2).getByTestId("open-champion")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByTestId("champion-preview-content")).toHaveAttribute("data-champion", (await rows.nth(1).getAttribute("data-champion"))!);
  expect(await page.evaluate(() => history.length)).toBe(entries + 1);
  expect(await rowBoxes(rows)).toEqual(boxes);
  expect(Math.max(...replies)).toBeLessThanOrEqual(5_000);
  // ‹ › in the pane's header step along the rows too.
  await pane(page).getByTestId("champion-preview-next").click();
  await expect(page.getByTestId("champion-preview-content")).toHaveAttribute("data-champion", (await rows.nth(2).getAttribute("data-champion"))!);
  await pane(page).getByTestId("champion-preview-prev").click();
  await expect(page.getByTestId("champion-preview-content")).toHaveAttribute("data-champion", (await rows.nth(1).getAttribute("data-champion"))!);
  // Keys inside the preview are its own: ↓ on its order leaves the champion as it is.
  const order = page.locator("[data-testid^=opponent-sort-]").first();
  await order.focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("champion-preview-content")).toHaveAttribute("data-champion", (await rows.nth(1).getAttribute("data-champion"))!);
  // A click elsewhere on the page leaves it open: it is part of the page now, not a layer over it.
  await page.getByTestId("all-champions-scope").click();
  await expect(pane(page)).toBeVisible();
  // The same at 1280, 1366, 1920 and 2560, the sidebar open and collapsed: beside the list, within the screen, nothing wider
  // than it, one screen; except at 1280 × 800 with the sidebar open, whose workspace is too narrow for the opponents' two
  // columns beside the list: the preview there is the workspace window over the list's pages (the pane's content, paged
  // inside it, nothing scrolling; e2e/all-champions-workspace.spec.ts holds it in full).
  for (const sidebar of ["expanded", "collapsed"]) {
    await page.context().addCookies([{ name: "uniiverse_sidebar", value: sidebar, url: page.url() }]);
    await page.reload();
    await expect(page.getByTestId("champion-preview-content")).toBeVisible();
    for (const { width, height } of [{ width: 1280, height: 800 }, { width: 1366, height: 768 }, { width: 1920, height: 1080 }, { width: 2560, height: 1440 }]) {
      await page.setViewportSize({ width, height });
      if (width === 1280 && sidebar === "expanded") {
        const win = page.locator("dialog[open][data-testid=champion-preview][data-size=workspace]");
        await expect(win, "1280px, the sidebar open: the workspace window").toBeVisible();
        await expect(page.getByTestId("all-champions-table")).toHaveAttribute("data-ws-region", "list");
        // Its heading is P1's (no title bar of its own), with the labelled Close; nothing in it scrolls.
        await expect(win.locator("[data-preview-pane] #champion-preview-title")).toBeVisible();
        await expect(win.getByRole("button", { name: "Close the champion" })).toBeVisible();
        await expect(win.getByTestId("modal-title")).toHaveCount(0);
        await expect
          .poll(() => win.evaluate((d) => [d, ...d.querySelectorAll("*")].filter((el) => /(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1).length), "1280px, the sidebar open: nothing scrolls inside the window")
          .toBe(0);
        await expect.poll(() => oneScreen(page)).toEqual({ fits: true, scrollers: 0 });
        continue;
      }
      await expect.poll(() => beside(page, rows.nth(1)), `${width}px, the sidebar ${sidebar}`).toEqual(BESIDE);
      await expect.poll(() => oneScreen(page), `${width}px, the sidebar ${sidebar}: one screen`).toEqual({ fits: true, scrollers: 0 });
    }
  }
  await page.context().clearCookies({ name: "uniiverse_sidebar" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${profile}/champions`);
  const closed = await page.evaluate(() => history.length);
  await openRow(page, rows.nth(1));
  // Back closes it after the switches, and the list is as it was.
  await rows.nth(2).getByTestId("open-champion").click();
  await expect(page.getByTestId("champion-preview-content")).toHaveAttribute("data-champion", (await rows.nth(2).getAttribute("data-champion"))!);
  await page.goBack();
  await expect(page.getByTestId("champion-preview")).toHaveCount(0);
  await expect(page).not.toHaveURL(/champion=/);
  expect(await rowBoxes(rows)).toEqual(boxes);
  expect(await nameXs(rows)).toEqual(xs);
  // Escape closes it too, and focus returns to its row; so does its Close, and the row pressed again.
  await openRow(page, rows.nth(0));
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("champion-preview")).toHaveCount(0);
  await expect(rows.nth(0).getByTestId("open-champion")).toBeFocused();
  await expect(page).not.toHaveURL(/champion=/);
  await openRow(page, rows.nth(0));
  const close = pane(page).getByTestId("champion-preview-close");
  await expect(close).toHaveText("Close");
  await close.click();
  await expect(page.getByTestId("champion-preview")).toHaveCount(0);
  await expect(rows.nth(0).getByTestId("open-champion")).toBeFocused();
  await openRow(page, rows.nth(0));
  await rows.nth(0).getByTestId("open-champion").click();
  await expect(page.getByTestId("champion-preview")).toHaveCount(0);
  await expect(page).not.toHaveURL(/champion=/);
  // Each open pushed one entry and each close went Back over it, so they never piled up: one entry past the list's.
  expect(await page.evaluate(() => history.length), "every close went Back: entries never pile up").toBe(closed + 1);
});

test("desktop: in a short scrolled window, opening, switching and closing never move the list", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "a mouse in a short window");
  await page.setViewportSize({ width: 1440, height: 600 });
  const profile = await demoMember(page, "Demo Mid");
  await page.goto(`${profile}/champions`);
  const rows = page.getByTestId("top-champion");
  await expect(rows.nth(5)).toBeVisible();
  // Under the workspace's height (docs/RESPONSIVE.md): the flow, the page the one thing that scrolls.
  expect(await workspace(page)).toBe(false);
  await scrollToEnd(page);
  const last = rows.nth((await rows.count()) - 1);
  const y0 = (await last.boundingBox())!.y;
  const scroll0 = await page.evaluate(() => scrollY);
  expect(scroll0, "the list is scrolled").toBeGreaterThan(0);
  await openRow(page, last);
  // Pinned under the section tabs, as tall as the window leaves: its bottom within the window.
  await expect.poll(() => beside(page, last)).toEqual(BESIDE);
  expect(Math.abs((await last.boundingBox())!.y - y0), "the pressed row where it was").toBeLessThanOrEqual(1);
  await page.keyboard.press("ArrowUp");
  await expect(page.getByTestId("champion-preview-content")).not.toHaveAttribute("data-champion", (await last.getAttribute("data-champion"))!);
  expect(Math.abs((await last.boundingBox())!.y - y0), "the list did not move on a switch").toBeLessThanOrEqual(1);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("champion-preview-content")).toHaveCount(0);
  expect(Math.abs((await last.boundingBox())!.y - y0), "nor on closing").toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => scrollY)).toBe(scroll0);
});

test("the list read on while the preview is open stays where the reader is when it closes: Close, Escape (desktop) and Back, never back to where it opened", async ({ page }, info) => {
  test.skip(info.project.name === "tablet", "a computer's pane and a phone's sheet");
  const phone = info.project.name === "phone";
  // A window the list scrolls in: a short one on a computer, the phone's own.
  if (!phone) await page.setViewportSize({ width: 1440, height: 600 });
  const profile = await demoMember(page, "Demo Mid");
  await page.goto(`${profile}/champions`);
  const rows = page.getByTestId("top-champion");
  await expect(rows.nth(5)).toBeVisible();
  expect(await workspace(page), "the flow").toBe(false);
  const scroll = () => page.evaluate(() => Math.round(scrollY));
  const entries = await page.evaluate(() => history.length);
  const closings = phone ? (["close", "back"] as const) : (["close", "escape", "back"] as const);
  for (const how of closings) {
    // Opened by a click on a row of the list's first screen (one history entry)…
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(scroll).toBe(0);
    await openRow(page, rows.nth(3));
    await expect(page.getByTestId("champion-preview-content")).toBeVisible();
    // …then the page read on down: on a computer the page's own wheel beside the pane; on a phone the
    // page behind the sheet moved (it takes no finger, but the page under a window can still move),
    // the row it was opened from still on screen (the focus going back to it then moves nothing), and
    // no further than the page reaches without the sheet (open, it makes the page a little longer).
    if (phone) await page.evaluate(() => window.scrollTo(0, 64));
    else {
      await page.mouse.move(300, 400);
      await page.mouse.wheel(0, 120);
    }
    await expect.poll(scroll, `${how}: the page read on`).toBeGreaterThan(40);
    const now = await scroll();
    const row = rows.nth(2);
    const y = Math.round((await row.boundingBox())!.y);
    if (how === "close") await page.getByTestId("champion-preview-close").first().click();
    else if (how === "escape") await page.keyboard.press("Escape");
    else await page.goBack();
    await expect(page.getByTestId("champion-preview-content")).toHaveCount(0);
    await expect(page).not.toHaveURL(/champion=/);
    // Where the reader is (history restored no scroll), the rows where they were, a moment later too.
    await page.waitForTimeout(300);
    expect(await scroll(), `${how}: the page where the reader left it`).toBe(now);
    expect(Math.abs(Math.round((await row.boundingBox())!.y) - y), `${how}: the rows where they were`).toBeLessThanOrEqual(1);
    // The list's entry has the browser's own scroll restoration again.
    expect(await page.evaluate(() => history.scrollRestoration), `${how}: the browser's restoration back`).toBe("auto");
  }
  // Each open pushed one entry and each close went Back over it: none piled up.
  expect(await page.evaluate(() => history.length), "every close went Back over its entry").toBe(entries + 1);
});

test("desktop: a pane taller than the window has no scroll of its own: the page scrolls it, its header stays on screen, its end comes into view, and opened from the list's end its top is under the tabs", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "the pane: a computer's window");
  // 526px tall since 1 Dec 2026: the opened opponent's detail lost its Champion Intel link (a line of about 48px), and at 540
  // the pane with Demo Mid's opponent's games came to 534px, no longer taller than the window this test needs. (At 520 and
  // less the pinned tab row's Filters runs past a 1366px page with the pane open: not this test's subject, tracked.)
  await page.setViewportSize({ width: 1366, height: 526 });
  const profile = await demoMember(page, "Demo Mid");
  await page.goto(`${profile}/champions`);
  const rows = page.getByTestId("top-champion");
  await expect(rows.nth(5)).toBeVisible();
  expect(await workspace(page), "the flow").toBe(false);
  // The list scrolled to its end, then its last row: the pane's top (the champion, ‹ › and Close) on screen.
  await scrollToEnd(page);
  expect(await page.evaluate(() => scrollY), "the list is scrolled").toBeGreaterThan(0);
  const last = rows.nth((await rows.count()) - 1);
  await openRow(page, last);
  await page.getByTestId("champion-preview-foot").waitFor();
  await expect.poll(() => beside(page, last)).toEqual(BESIDE);
  await expect(pane(page).getByTestId("champion-preview-close")).toBeInViewport();
  // An opponent's games beside its table make it taller than the window: still no scroll box, nothing in main scrolls.
  await pane(page).getByTestId("champion-preview-opponent").first().getByRole("button").click();
  await expect(pane(page).getByTestId("champion-preview-game").first()).toBeVisible();
  await expect.poll(async () => (await pane(page).boundingBox())!.height, "taller than the window").toBeGreaterThan(526);
  await expect.poll(() => beside(page, last)).toEqual(BESIDE);
  // The page's own wheel reads it to its end: its last line comes into view while its header stays pinned on screen.
  await page.mouse.move(1000, 300);
  const end = () => pane(page).evaluate((p) => p.getBoundingClientRect().bottom <= innerHeight + 0.5);
  for (let i = 0; i < 20 && !(await end()); i++) {
    await page.mouse.wheel(0, 150);
    await page.waitForTimeout(80);
  }
  expect(await end(), "the pane's end in view by the page's scroll").toBe(true);
  await expect(pane(page).getByTestId("champion-preview-foot")).toBeInViewport();
  await expect(pane(page).getByTestId("champion-preview-close")).toBeInViewport();
  expect((await beside(page, last)) as Record<string, unknown>).toMatchObject({ oneScroll: true, headOnScreen: true });
  // Back up to the page's top: the pane's top where it began, beside the list's.
  for (let i = 0; i < 30 && (await page.evaluate(() => scrollY)) > 0; i++) {
    await page.mouse.wheel(0, -200);
    await page.waitForTimeout(60);
  }
  await expect.poll(async () => Math.round((await pane(page).boundingBox())!.y) - Math.round((await page.getByTestId("all-champions-table").boundingBox())!.y)).toBe(0);
});

test("desktop: at 1280 (the sidebar folded) and 1366 (open), opening the pane moves no row of a champion of five positions, even sorted by a figure the narrowed list does not show", async ({ page, baseURL }, info) => {
  test.skip(info.project.name !== "desktop", "a mouse: 24px position buttons");
  // Demo Sub (Top): Sion in five positions, Malphite in three, Ornn in two, Mordekaiser in one, each "In pool".
  const profile = await demoMember(page, "Demo Sub (Top)");
  // Both are the one-screen workspace; at 1280 with the sidebar open the preview is the workspace window (the test above).
  for (const [size, sidebar] of [[{ width: 1280, height: 800 }, "collapsed"], [{ width: 1366, height: 768 }, "expanded"]] as const) {
    await page.context().addCookies([{ name: "uniiverse_sidebar", value: sidebar, url: baseURL! }]);
    await page.setViewportSize(size);
    await page.goto(`${profile}/champions`);
    const rows = page.getByTestId("top-champion");
    await expect(rows.nth(3)).toBeVisible();
    for (const sortBy of ["games", "kda"]) {
      if (sortBy === "kda") await page.getByTestId("sort-kda").click();
      const boxes = await rowBoxes(rows);
      const xs = await nameXs(rows);
      await openRow(page, rows.nth(0));
      await expect.poll(() => beside(page, rows.nth(0)), `${size.width}px, sorted by ${sortBy}`).toEqual(BESIDE);
      expect(await rowBoxes(rows), `${size.width}px, sorted by ${sortBy}: every row's place and height`).toEqual(boxes);
      expect(await oneScreen(page), `${size.width}px: one screen`).toEqual({ fits: true, scrollers: 0 });
      expect(await nameXs(rows)).toEqual(xs);
      if (sortBy === "kda") {
        // The order the narrowed list keeps is said once, in its heading; no row trades "In pool" for the figure.
        await expect(page.getByTestId("all-champions-sorted-by")).toHaveText(/^Sorted by KDA, descending$/);
        await expect(page.getByTestId("champion-sorted-figure")).toHaveCount(0);
      }
      await page.keyboard.press("Escape");
      await expect(pane(page)).toHaveCount(0);
      expect(await rowBoxes(rows)).toEqual(boxes);
    }
  }
  await page.context().clearCookies({ name: "uniiverse_sidebar" });
});

test("the opponents' search belongs to its position: words typed in one position never hide another position's opponents", async ({ page, baseURL }) => {
  // The demo's champions meet at most three lane opponents in a position that has another beside it,
  // under the four from which the search is offered: a test cookie offers it from two (server/demo/test-hooks.ts).
  await page.context().addCookies([{ name: "uniiverse-test-opponent-search-from", value: "2", url: baseURL! }]);
  const profile = await demoMember(page, "Demo Sub (Top)");
  await page.goto(`${profile}/champions`);
  const sion = page.locator("[data-testid=top-champion][data-champion=Sion]");
  await openRow(page, sion);
  const content = page.getByTestId("champion-preview-content");
  const opponents = content.getByTestId("champion-preview-opponent");
  const search = content.locator("input[data-testid=opponent-search]");
  const loaded = () => expect(content.getByTestId("champion-preview-foot").or(content.getByTestId("champion-preview-no-opponents"))).toBeVisible();
  await expect(content).toHaveAttribute("data-role", "TOP");
  await loaded();
  const top = await opponents.count();
  expect(top, "Top's table offers its search").toBeGreaterThanOrEqual(2);
  await search.fill("zz");
  await expect(content.getByTestId("champion-preview-no-match")).toBeVisible();
  // Jungle (two games) and Support (one: no search field to clear anything with): every opponent shown, no "no match".
  for (const role of ["JUNGLE", "SUPPORT"]) {
    await content.getByTestId("champion-preview-role").and(page.locator(`[data-role=${role}]`)).click();
    await expect(content).toHaveAttribute("data-role", role);
    await loaded();
    await expect(content.getByTestId("champion-preview-no-match")).toHaveCount(0);
    await expect(opponents.first()).toBeVisible();
    const games = await opponents.evaluateAll((els) => els.reduce((n, e) => n + Number((e as HTMLElement).dataset.games), 0));
    expect(games, `${role}: its opponents' games, none hidden`).toBeGreaterThan(0);
    if (await search.count()) await expect(search).toHaveValue("");
  }
  // Back in Top: its whole table, the search empty.
  await content.getByTestId("champion-preview-role").and(page.locator("[data-role=TOP]")).click();
  await expect(content).toHaveAttribute("data-role", "TOP");
  await expect(opponents).toHaveCount(top);
  await expect(search).toHaveValue("");
});

test("the opponents: one table of every lane opponent, a search, three orders with the small samples last by win rate, and an opponent's games without an accordion", async ({ page }, info) => {
  // The flow's table (a desktop window under the workspace's height: 1440 × 600; the workspace's pages are the test after this).
  if (info.project.name === "desktop") await page.setViewportSize({ width: 1440, height: 600 });
  const profile = await demoMember(page);
  await page.goto(`${profile}/champions`);
  const row = page.getByTestId("top-champion").first();
  await openRow(page, row);
  const content = page.getByTestId("champion-preview-content");
  await expect(content.getByTestId("champion-preview-figures")).toContainText(/\d+ games? · \d+W \d+L/);
  const opponents = content.getByTestId("champion-preview-opponent");
  await expect(opponents.first()).toBeVisible();
  // No folds and no "more" toggles: every opponent is a row of the one table.
  await expect(content.getByTestId("champion-preview-more")).toHaveCount(0);
  await expect(content.getByTestId("champion-preview-more-listed")).toHaveCount(0);
  const read = () => opponents.evaluateAll((els) => els.map((e) => ({ id: (e as HTMLElement).dataset.champion!, games: Number((e as HTMLElement).dataset.games), small: e.hasAttribute("data-small"), text: e.textContent ?? "", rate: Number((e.querySelector("[data-testid=opponent-win-rate]")?.textContent ?? "").match(/^(\d+)%/)?.[1] ?? NaN) })));
  const all = await read();
  // Each with its games and a win rate; under 3 games a small sample, said to screen readers.
  for (const o of all) {
    expect(o.text).toMatch(/\d+ games?/);
    expect(o.rate).not.toBeNaN();
    expect(o.small).toBe(o.games < 3);
    if (o.small) expect(o.text).toContain("(small sample)");
  }
  // Most games first by default.
  expect(all.map((o) => o.games)).toEqual([...all.map((o) => o.games)].sort((a, b) => b - a));
  // The orders are the app's segmented control: the chosen one semibold over the accent underline, no ring.
  const sorts = content.locator("[data-testid^=opponent-sort-]");
  await expect(sorts).toHaveText(["Most games", "Highest win rate", "Lowest win rate"]);
  expect(await sorts.evaluateAll((els) => els.map((e) => [e.getAttribute("aria-checked"), getComputedStyle(e).fontWeight, getComputedStyle(e).boxShadow]))).toEqual(await sorts.evaluateAll((els) => els.map((e) => (e.getAttribute("aria-checked") === "true" ? ["true", "600", "none"] : ["false", "500", "none"]))));
  // Highest and lowest win rate rank opponents with 3+ games, then the small samples after a divider.
  for (const [key, dir] of [["high", -1], ["low", 1]] as const) {
    await content.getByTestId(`opponent-sort-${key}`).click();
    const sorted = await read();
    expect(sorted.map((o) => o.id).sort()).toEqual(all.map((o) => o.id).sort());
    const ranked = sorted.filter((o) => !o.small);
    const small = sorted.filter((o) => o.small);
    expect(sorted.slice(0, ranked.length), `${key}: the ranked opponents first`).toEqual(ranked);
    for (const list of [ranked, small]) for (let i = 1; i < list.length; i++) expect(dir * (list[i]!.rate - list[i - 1]!.rate), `${key}: by win rate`).toBeGreaterThanOrEqual(0);
    await expect(content.getByTestId("champion-preview-small-divider")).toHaveCount(ranked.length && small.length ? 1 : 0);
  }
  await content.getByTestId("opponent-sort-games").click();
  // The search, where the table has four opponents or more: by name, "no match" said.
  const search = content.locator("input[data-testid=opponent-search]");
  if (all.length >= 4) {
    const name = ((await opponents.first().locator("button span.truncate").textContent()) ?? "").trim();
    await search.fill(name.slice(0, 3));
    await expect.poll(async () => (await read()).map((o) => o.id)).toContain(all[0]!.id);
    await search.fill("zzzz");
    await expect(opponents).toHaveCount(0);
    await expect(content.getByTestId("champion-preview-no-match")).toBeVisible();
    await search.fill("");
    await expect(opponents).toHaveCount(all.length);
  } else await expect(search).toHaveCount(0);
  // An opponent: its games, their KDA and the lane at 10:00, the address replaced.
  const firstId = all[0]!.id;
  const entries = await page.evaluate(() => history.length);
  await opponents.first().getByRole("button").click();
  await expect(page).toHaveURL(new RegExp(`vs=${firstId}`));
  expect(await page.evaluate(() => history.length)).toBe(entries);
  await expect(content.getByTestId("champion-preview-game").first()).toBeVisible();
  await expect(content.getByTestId("champion-preview-pairing-kda")).toBeVisible();
  // Changed on 1 Dec 2026 (the owner's request: Champion Intel is a quick lookup of abilities and builds and runes): the opened
  // opponent no longer links to Matchup Intel; its games stay. From 27 Nov 2026 it linked to Compare with the position as the lane.
  await expect(content.getByTestId("champion-preview-lookup")).toHaveCount(0);
  await expect(content.getByTestId("champion-preview-pairing").getByRole("link", { name: /Matchup Intel|Champion Intel/ })).toHaveCount(0);
  // Whatever the page is called (Champions since 1 Dec 2026), the opened opponent never leads to it.
  await expect(content.getByTestId("champion-preview-pairing").locator('a[href^="/lookup"]')).toHaveCount(0);
  if (info.project.name === "desktop") {
    // Beside the table: the table stays, and "Clear" (or the row again) puts the opponent back.
    await expect(content.getByTestId("champion-preview-opponent-table")).toBeVisible();
    await content.getByTestId("champion-preview-pairing-close").click();
    await expect(page).not.toHaveURL(/vs=/);
    await expect(content.getByTestId("champion-preview-pick-opponent")).toBeVisible();
  } else {
    // A narrow preview (the sheet): one step in place of the table, "All opponents" back to it, the focus on its row.
    await expect(content.getByTestId("champion-preview-opponent-table")).toBeHidden();
    await expect(content.getByTestId("champion-preview-opponents-back")).toBeFocused();
    await content.getByTestId("champion-preview-opponents-back").click();
    await expect(content.getByTestId("champion-preview-opponent-table")).toBeVisible();
    await expect(page).not.toHaveURL(/vs=/);
    await expect(opponents.first().getByRole("button")).toBeFocused();
  }
});

test("the workspace's opponents (1440 × 900, one a column): every opponent through the pages in each order, merged cells in two columns, the small samples' divider, an opponent's games in place and in pages", async ({ page, baseURL }, info) => {
  test.skip(info.project.name !== "desktop", "the one-screen workspace (a desktop window with a mouse)");
  // The demo's champions meet four opponents at most: a test cookie caps the measured pages at one opponent (and one game) a column (server/demo/test-hooks.ts).
  await page.context().addCookies([{ name: "uniiverse-test-opponents-per-column", value: "1", url: baseURL! }]);
  const profile = await demoMember(page);
  await page.goto(`${profile}/champions`);
  await openRow(page, page.getByTestId("top-champion").first());
  expect(await workspace(page)).toBe(true);
  const list = pane(page).getByTestId("champion-preview-opponent-list");
  await expect(list).toHaveAttribute("data-per", "2");
  const total = Number(await list.getAttribute("data-total"));
  expect(total).toBeGreaterThanOrEqual(3);
  // Two columns, read down the first then the second; each cell its games with the record merged ("3 · 2W 1L") and its win rate.
  const cells = pane(page).locator("[data-testid=champion-preview-opponent]:visible");
  const [a, b] = [(await cells.nth(0).boundingBox())!, (await cells.nth(1).boundingBox())!];
  expect(b.x, "the second cell in the second column").toBeGreaterThan(a.x + a.width - 1);
  await expect(cells.first().getByTestId("opponent-games")).toHaveText(/^\d+ games? · \d+W \d+L, \d+ wins? \d+ loss(es)?$/);
  for (const order of ["games", "high", "low"] as const) {
    await pane(page).getByTestId(`opponent-sort-${order}`).click();
    await expect(list).toHaveAttribute("data-page", "1");
    const seen: string[] = [];
    for (let n = 0; n < 20; n++) {
      const slots = await list.locator("> li:visible").evaluateAll((els) => els.map((e) => ((e as HTMLElement).dataset.testid === "champion-preview-small-divider" ? "—" : `${(e as HTMLElement).dataset.champion}:${(e as HTMLElement).dataset.small ?? ""}`)));
      expect(slots.at(-1), `${order}: the divider never a page's last slot`).not.toBe("—");
      // Most games has no divider; the win-rate orders start every page that begins in the small samples with it.
      if (order === "games") expect(slots, "Most games: no divider").not.toContain("—");
      else if (slots[0]?.endsWith(":true")) throw new Error(`${order}: a page that starts in the small samples starts with the divider`);
      seen.push(...slots.filter((x) => x !== "—").map((x) => x.split(":")[0]!));
      const next = pane(page).getByTestId("opponents-next");
      if (!(await next.count()) || (await next.isDisabled())) break;
      await next.click();
      await expect(list).toHaveAttribute("data-page", String(n + 2));
    }
    expect(new Set(seen).size, `${order}: every opponent once`).toBe(total);
    expect(seen).toHaveLength(total);
  }
  await pane(page).getByTestId("opponent-sort-games").click();
  // An opponent's games: in place of the grid, two a page here, every game through the pages.
  const first = pane(page).locator("[data-testid=champion-preview-opponent]:visible").first();
  const games = Number(await first.getAttribute("data-games"));
  await first.getByRole("button").click();
  const region = pane(page).getByTestId("champion-preview-games");
  await expect(region).toHaveAttribute("data-per", "2");
  let count = 0;
  for (let n = 0; n < 20; n++) {
    count += await region.locator("> li:visible").count();
    const next = pane(page).getByTestId("games-next");
    if (!(await next.count()) || (await next.isDisabled())) break;
    await next.click();
    await expect(region).toHaveAttribute("data-page", String(n + 2));
  }
  expect(count, "every game through the pages").toBe(games);
  expect(await oneScreen(page)).toEqual({ fits: true, scrollers: 0 });
});

test("the workspace on the default demo (three champions a page): ↓ at a page's last row turns it, PageDown and Home, and Escape goes back from an opponent's games to the grid, then closes", async ({ page, baseURL }, info) => {
  test.skip(info.project.name !== "desktop", "the one-screen workspace (a desktop window with a mouse)");
  await page.context().addCookies([
    { name: "uniiverse-test-champions-per-page", value: "3", url: baseURL! },
    { name: "uniiverse-test-opponents-per-column", value: "1", url: baseURL! },
  ]);
  const profile = await demoMember(page);
  await page.goto(`${profile}/champions`);
  const card = page.getByTestId("all-champions-table");
  await expect(card).toHaveAttribute("data-per", "3");
  const rows = card.locator("[data-testid=top-champion]");
  await expect(rows).toHaveCount(3);
  await openRow(page, rows.nth(2));
  await rows.nth(2).getByTestId("open-champion").focus();
  await page.keyboard.press("ArrowDown");
  await expect(card).toHaveAttribute("data-page", "2");
  await expect(rows.first().getByTestId("open-champion")).toBeFocused();
  await expect(page.getByTestId("champion-preview-content")).toHaveAttribute("data-champion", (await rows.first().getAttribute("data-champion"))!);
  await page.keyboard.press("Home");
  await expect(card).toHaveAttribute("data-page", "1");
  await page.keyboard.press("PageDown");
  await expect(card).toHaveAttribute("data-page", "2");
  // Escape, innermost first: an opponent's games back to the grid (the focus on its cell), then the pane closes.
  const cell = pane(page).locator("[data-testid=champion-preview-opponent]:visible").first();
  const id = (await cell.getAttribute("data-champion"))!;
  await cell.getByRole("button").click();
  await expect(pane(page).getByTestId("champion-preview-pairing")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(pane(page).locator(`[data-opponent-row="${id}"]`)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(pane(page)).toHaveCount(0);
  expect(await oneScreen(page)).toEqual({ fits: true, scrollers: 0 });
});

test("phones: an opponent chosen far down the table opens its step in view, and \"All opponents\" brings its row back into view", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the sheet's one step in place of the table");
  // A short phone window: the sheet's body scrolls to reach the table's last row.
  await page.setViewportSize({ width: 375, height: 560 });
  const profile = await demoMember(page);
  await page.goto(`${profile}/champions`);
  await openRow(page, page.getByTestId("top-champion").first());
  const sheet = page.locator("dialog[open][data-testid=champion-preview]");
  const rows = sheet.getByTestId("champion-preview-opponent");
  await expect(rows.first()).toBeVisible();
  // The demo's champion meets four opponents; a real one meets a dozen. Its rows drawn 150px tall make
  // the table as long as a dozen's, much longer than the opened step, as the 25 Nov 2026 review's case
  // (the sheet then held its scroll where the long table had been, and the row came back out of view).
  await page.addStyleTag({ content: "[data-testid=champion-preview-opponent] > button { min-height: 150px !important; }" });
  const last = rows.last().getByRole("button");
  await last.evaluate((e) => e.scrollIntoView({ block: "end" }));
  await expect(last).toBeInViewport({ ratio: 1 });
  await last.click();
  const back = sheet.getByTestId("champion-preview-opponents-back");
  await expect(back).toBeFocused();
  await expect(back, "the step's start in view").toBeInViewport({ ratio: 1 });
  await back.click();
  await expect(last).toBeFocused();
  await expect(last, "the row it left from in view again").toBeInViewport({ ratio: 1 });
});

test("a champion played in one position: the position named alone, its record said once (in the figures under it and in its accessible name), not repeated in the selector", async ({ page }) => {
  // Demo Sub (Top) plays Mordekaiser in one position (server/demo/seed.ts, DEMO_OTHER_POSITIONS); with two or more each keeps its record (the test below).
  const profile = await demoMember(page, "Demo Sub (Top)");
  await page.goto(`${profile}/champions`);
  const rows = page.getByTestId("top-champion");
  await expect(rows.first()).toBeVisible();
  let one: Locator | null = null;
  for (const r of await rows.all()) if ((await icons(r)).length === 1 && !Number((await r.getAttribute("data-no-role")) ?? 0)) one = r;
  expect(one, "a champion played in one position").not.toBeNull();
  await openRow(page, one!);
  const segment = page.getByTestId("champion-preview-role");
  await expect(segment).toHaveCount(1);
  const [games, wins] = [Number(await segment.getAttribute("data-games")), Number(await segment.getAttribute("data-wins"))];
  const rate = `${((wins / games) * 100).toFixed(0)}%`;
  // "Support 9 / 56% · 5W 4L" sat right above "56% / 9 games · 5W 4L" (the owner's review of 25 Nov 2026).
  await expect(segment.getByTestId("champion-preview-role-record")).toHaveCount(0);
  await expect(segment).toHaveText(/^(Top|Jungle|Mid|Bottom|Support)$/);
  const words = new RegExp(`^(Top|Jungle|Mid|Bottom|Support): ${games} games? · ${rate} win rate · ${wins}W ${games - wins}L$`);
  if (await workspace(page)) {
    // The one-screen workspace: nothing to choose, so the position is said in the identity bar, its record read out.
    await expect(segment).toBeHidden();
    const said = page.getByTestId("champion-preview-position");
    await expect(said).toBeVisible();
    await expect(said).toHaveAttribute("data-role", (await segment.getAttribute("data-role"))!);
    await expect(said).toHaveText(words);
  } else await expect(segment).toHaveAccessibleName(words);
  expect(await recordGames(page)).toBe(games);
  await expect(page.getByTestId("champion-preview-winrate")).toContainText(rate);
  // Still a 44px target on a touch screen, with one line: measured at rest (while a sheet opens, its scale reads 43.999px).
  if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) {
    await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running" && a.effect?.getComputedTiming().endTime !== Infinity).length)).toBe(0);
    expect((await segment.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
});

test("positions: a champion played in one, two, three and five positions shows each position's icon, most games first; each opens the preview in it, and the preview switches between them", async ({ page }, info) => {
  // Demo Sub (Top) plays Sion in all five positions (and one game with no recorded position), Malphite in three, Ornn in two and Mordekaiser in one (server/demo/seed.ts, DEMO_OTHER_POSITIONS).
  const profile = await demoMember(page, "Demo Sub (Top)");
  await page.goto(`${profile}/champions`);
  const rows = page.getByTestId("top-champion");
  await expect(rows.first()).toBeVisible();
  const counts: number[] = [];
  for (const r of await rows.all()) {
    const list = await icons(r);
    counts.push(list.length);
    expect(list.map((x) => x.games), "most games first").toEqual([...list.map((x) => x.games)].sort((a, b) => b - a));
    expect(new Set(list.map((x) => x.role)).size, "each position once").toBe(list.length);
    // The positions and the games without one add up to the row's games (the totals of every position).
    const noRole = Number((await r.getAttribute("data-no-role")) ?? 0);
    expect(list.reduce((s, x) => s + x.games, 0) + noRole).toBe(Number(await r.getAttribute("data-games")));
  }
  expect(counts.sort()).toEqual([1, 2, 3, 5]);
  const sion = rows.filter({ has: page.locator("[data-testid=champion-role-mark]:nth-child(5)") });
  await expect(sion).toHaveCount(1);
  const list = await icons(sion);
  const content = page.getByTestId("champion-preview-content");
  const mouse = info.project.name === "desktop";
  if (mouse) {
    // With a mouse each icon is a control: it names its position, games, win rate and record (its accessible name, and a tooltip), and opens the champion in that position.
    const second = sion.getByTestId("champion-role").nth(1);
    await expect(second).toHaveAccessibleName(new RegExp(`as (Top|Jungle|Mid|Bottom|Support): ${list[1]!.games} games? · \\d+% win rate · \\d+W \\d+L$`));
    await second.hover({ position: { x: 10, y: 10 } });
    await second.hover({ position: { x: 12, y: 12 } });
    await expect(page.getByTestId("champion-role-tip")).toHaveText(new RegExp(`^(Top|Jungle|Mid|Bottom|Support) · ${list[1]!.games} games? · \\d+% win rate · \\d+W \\d+L$`));
    await page.mouse.move(1, 1);
    await expect(page.getByTestId("champion-role-tip")).toHaveCount(0);
    await openRow(page, sion, second);
  } else {
    // On a touch screen the icons are 14px marks and the row stays one 44px target: a tap on a mark
    // opens the champion in that position (anywhere else on the row, its most played one, below);
    // the marks' text says each position's games, win rate and record, as the mouse's tooltips do.
    await expect(sion.locator("button[data-testid=champion-role]:visible")).toHaveCount(0);
    await expect(sion.locator("[data-role-marks] .sr-only")).toHaveText(/^Played as (Top|Jungle|Mid|Bottom|Support): \d+ games? · \d+% win rate · \d+W \d+L(; (Top|Jungle|Mid|Bottom|Support): \d+ games? · \d+% win rate · \d+W \d+L){4}$/);
    const mark = (await sion.getByTestId("champion-role-mark").nth(1).boundingBox())!;
    expect(mark.width, "a 14px mark").toBeLessThanOrEqual(14.5);
    await expect(async () => {
      if (!(await content.count())) await page.touchscreen.tap(mark.x + mark.width / 2, mark.y + mark.height / 2);
      await expect(content).toHaveAttribute("data-role", list[1]!.role, { timeout: 1_000 });
    }).toPass({ timeout: 15_000 });
  }
  await expect(content).toHaveAttribute("data-role", list[1]!.role);
  await expect(page).toHaveURL(new RegExp(`crole=${list[1]!.role}`));
  await expect(page.getByTestId("champion-preview-roles").locator("[aria-checked=true]")).toHaveAttribute("data-role", list[1]!.role);
  expect(await recordGames(page)).toBe(list[1]!.games);
  // Every position played, most games first, each with its games, win rate and record (on screen for
  // every pointer, and in its name); the game with none said, in the totals only.
  await expect(page.getByTestId("champion-preview-role")).toHaveCount(5);
  expect(await page.getByTestId("champion-preview-role").evaluateAll((els) => els.map((e) => e.getAttribute("data-role")))).toEqual(list.map((x) => x.role));
  for (const segment of await page.getByTestId("champion-preview-role").all()) {
    const [games, wins] = [Number(await segment.getAttribute("data-games")), Number(await segment.getAttribute("data-wins"))];
    const rate = `${((wins / games) * 100).toFixed(0)}%`;
    await expect(segment).toHaveAccessibleName(new RegExp(`^(Top|Jungle|Mid|Bottom|Support): ${games} games? · ${rate} win rate · ${wins}W ${games - wins}L$`));
    await expect(segment.getByTestId("champion-preview-role-record")).toHaveText(`${rate} · ${wins}W ${games - wins}L`);
    await expect(segment).toContainText(String(games));
  }
  if (await workspace(page)) {
    // The workspace: the totals after the positions, the game with none in a few words (the sentence in its title, and read out).
    await expect(page.getByTestId("champion-preview-no-role")).toHaveAttribute("title", "1 more game has no recorded position: it counts in Sion's totals only.");
    await expect(page.getByTestId("champion-preview-no-role")).toContainText(", 1 with no recorded position");
    await expect(page.getByTestId("champion-preview-total")).toContainText(`${await sion.getAttribute("data-games")} games in all`);
  } else {
    await expect(page.getByTestId("champion-preview-no-role")).toHaveText(/^1 more game has no recorded position: it counts in Sion's totals only\.$/);
    await expect(page.getByTestId("champion-preview-total")).toHaveText(`${await sion.getAttribute("data-games")} games in all`);
  }
  // Switching: every figure and the opponents follow at once; the address is replaced, never pushed.
  const entries = await page.evaluate(() => history.length);
  await page.getByTestId("champion-preview-opponent").first().waitFor();
  for (const target of [list[0]!, list[4]!]) {
    await page.getByTestId("champion-preview-role").and(page.locator(`[data-role=${target.role}]`)).click();
    await expect(content).toHaveAttribute("data-role", target.role);
    await expect(page).toHaveURL(new RegExp(`crole=${target.role}`));
    await expect.poll(() => recordGames(page)).toBe(target.games);
    await expect(page.getByTestId("champion-preview-coverage")).toContainText(/(Top|Jungle|Mid|Bottom|Support) games?/);
    // Its opponents: the games against them are this position's (no more than its games).
    await expect(page.getByTestId("champion-preview-foot").or(page.getByTestId("champion-preview-no-opponents"))).toBeVisible();
    const known = await page.getByTestId("champion-preview-opponent").evaluateAll((els) => els.reduce((s, e) => s + Number((e as HTMLElement).dataset.games), 0));
    expect(known).toBeLessThanOrEqual(target.games);
    expect(await page.evaluate(() => history.length)).toBe(entries);
  }
  // In the list, the open position's icon is the pressed one.
  if (mouse) await expect(sion.locator(`[data-testid=champion-role][data-role=${list[4]!.role}]`)).toHaveAttribute("aria-pressed", "true");
  // The champion's own button (its name; on a touch screen anywhere on the row but its marks) opens its most played position.
  if (mouse) await page.keyboard.press("Escape");
  else await page.goBack();
  await expect(content).toHaveCount(0);
  await openRow(page, sion);
  await expect(content).toHaveAttribute("data-role", list[0]!.role);
});

test("old addresses land on the preview: Matchups, a deep link with an opponent, the Overview's pools", async ({ page, context, baseURL }) => {
  const profile = await demoMember(page);
  await page.goto(`${profile}/matchups?mode=solo`);
  await expect(page).toHaveURL(/\/champions\?.*champion=/);
  await expect(page).toHaveURL(/mode=solo/);
  await expect(page.getByTestId("champion-preview-content")).toBeVisible();
  // A deep link with an opponent renders its games.
  const url = new URL(page.url());
  const champion = url.searchParams.get("champion")!;
  const vs = await page.getByTestId("champion-preview-opponent").first().getAttribute("data-champion");
  await page.goto(`${profile}/champions?champion=${champion}&tab=matchups&vs=${vs}`);
  await expect(page.getByTestId("champion-preview-pairing")).toBeVisible();
  // The Overview's old window key opens All Champions' preview.
  await page.goto(`${profile}?champ=${champion}&crole=TOP`);
  await expect(page).toHaveURL(new RegExp(`/champions\\?.*champion=${champion}`));
  await expect(page.getByTestId("champion-preview-content")).toHaveAttribute("data-champion", champion);
  // A position the champion was not played in opens its most played one.
  await page.goto(`${profile}/champions?champion=${champion}&crole=SUPPORT`);
  await expect(page.getByTestId("champion-preview-content")).toHaveAttribute("data-role", "TOP");
  // A pool card is a link to All Champions with that champion's preview open, in the pool's role.
  await context.addCookies([{ name: "uniiverse_view", value: "player", url: baseURL! }]);
  await page.goto(profile);
  const card = page.getByTestId("primary-pool").getByTestId("pool-item").first();
  const id = (await card.getAttribute("data-champion"))!;
  await expect(async () => {
    if (!/\/champions\?/.test(page.url())) await card.getByTestId("pool-inspect").click({ timeout: 2_000 });
    await expect(page).toHaveURL(new RegExp(`/champions\\?.*champion=${id}.*crole=TOP`), { timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
  await expect(page.getByTestId("champion-preview-content")).toHaveAttribute("data-champion", id);
});

test("phones: a sheet; ‹ › switch, Back closes it and the list keeps its place", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the sheet is for phones");
  const profile = await demoMember(page);
  await page.goto(`${profile}/champions`);
  const rows = page.getByTestId("top-champion");
  await expect(rows.nth(1)).toBeVisible();
  // 64px rows at most: the name over its positions, the win rate over the games.
  for (const h of await rows.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) expect(h).toBeLessThanOrEqual(64);
  // The position icons are marks on a touch screen (no target smaller than a finger): the row is the one target.
  await expect(page.getByTestId("champion-role-mark").first()).toBeVisible();
  await expect(page.locator("button[data-testid=champion-role]:visible")).toHaveCount(0);
  const y = await page.evaluate(() => scrollY);
  await openRow(page, rows.nth(0));
  // The sheet (a window), never the pane.
  const preview = page.locator("dialog[open][data-testid=champion-preview]");
  await expect(preview).toBeVisible();
  await expect(pane(page)).toHaveCount(0);
  await expect(preview.getByTestId("champion-preview-roles")).toBeInViewport();
  await preview.getByTestId("champion-preview-next").click();
  await expect(page.getByTestId("champion-preview-content")).toHaveAttribute("data-champion", (await rows.nth(1).getAttribute("data-champion"))!);
  await page.goBack();
  await expect(preview).toHaveCount(0);
  await expect(page).not.toHaveURL(/champion=/);
  expect(await page.evaluate(() => scrollY)).toBe(y);
  // Its Close, as prominent as the pane's (the owner's request: a prominent, easily accessible close action): the labelled
  // button, its word beside the ✕, a 44px target as tall as the ‹ › beside it, never a bare ✕ (the review of 25 Nov 2026).
  await openRow(page, rows.nth(0));
  const close = preview.getByTestId("champion-preview-close");
  await expect(close).toHaveText("Close");
  await expect(close).toHaveAccessibleName("Close");
  await expect.poll(() => preview.evaluate((d) => d.getAnimations({ subtree: true }).length)).toBe(0);
  const [closeBox, nextBox] = [(await close.boundingBox())!, (await preview.getByTestId("champion-preview-next").boundingBox())!];
  expect(closeBox.height, "a 44px target").toBeGreaterThanOrEqual(44);
  expect(Math.abs(closeBox.height - nextBox.height), "as tall as ‹ ›").toBeLessThanOrEqual(1);
  expect(closeBox.width, "wider than an icon: its word beside it").toBeGreaterThan(nextBox.width + 16);
  expect(await close.evaluate((b) => getComputedStyle(b).borderTopWidth), "outlined, as the pane's").not.toBe("0px");
  // The kills line wraps on a phone between items only: each count with its word whole ("0 penta", never "0" / "penta"), and
  // no line starts with "·" (each "·" ends the item before it).
  const items = await preview.getByTestId("champion-preview-kills").locator("[data-kills-item]").evaluateAll((els) => els.map((e) => ({ text: (e.textContent ?? "").replace(/\s+/g, " ").trim(), lines: new Set([...e.getClientRects()].map((r) => Math.round(r.top))).size })));
  expect(items.length, "the kills and each multikill").toBeGreaterThan(1);
  for (const item of items) {
    expect(item.lines, `"${item.text}" on one line`).toBe(1);
    expect(item.text, "no item starts with its separator").not.toMatch(/^·/);
  }
  expect(items.slice(0, -1).every((i) => i.text.endsWith("·")), "each item but the last ends with its \"·\"").toBe(true);
  // Close closes it too.
  await close.click();
  await expect(preview).toHaveCount(0);
});

test("phones: the sheet comes to rest (the toasts move into it) when its own slide ends, never at its backdrop's fade", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the sheet is for phones");
  // Every window's ::backdrop fades in (160ms) and that animationend is dispatched on the dialog itself; the sheet slides in for
  // 220ms. top-layer.ts moves the toasts into a window once it is at rest, so they never ride its transform while it moves.
  await page.addInitScript(() => {
    const w = window as unknown as { __motion: Array<{ name: string; pseudo: string; t: number }>; __toasterIn: number | null };
    w.__motion = [];
    w.__toasterIn = null;
    document.addEventListener(
      "animationend",
      (e) => {
        if (e.target instanceof HTMLDialogElement) w.__motion.push({ name: e.animationName, pseudo: e.pseudoElement, t: performance.now() });
      },
      true,
    );
    new MutationObserver(() => {
      if (w.__toasterIn === null && document.querySelector("dialog[open] [data-testid=toaster]")) w.__toasterIn = performance.now();
    }).observe(document, { childList: true, subtree: true });
  });
  const profile = await demoMember(page);
  await page.goto(`${profile}/champions`);
  const rows = page.getByTestId("top-champion");
  await expect(rows.first()).toBeVisible();
  await openRow(page, rows.first());
  await expect(page.locator("dialog[open][data-testid=champion-preview]")).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __toasterIn: number | null }).__toasterIn !== null), { message: "the toasts in the sheet" }).toBe(true);
  const r = await page.evaluate(() => {
    const w = window as unknown as { __motion: Array<{ name: string; pseudo: string; t: number }>; __toasterIn: number };
    return { motion: w.__motion, toasterIn: w.__toasterIn };
  });
  const backdrop = r.motion.find((m) => m.pseudo === "::backdrop");
  const own = r.motion.find((m) => m.name === "sheet-in" && !m.pseudo);
  expect(backdrop, "the backdrop's fade ends on the dialog (what made the sheet at rest early)").toBeDefined();
  expect(own, "the sheet's own slide").toBeDefined();
  expect(backdrop!.t, "the backdrop's fade ends first").toBeLessThan(own!.t);
  expect(r.toasterIn, "the toasts move in once the slide has ended, not at the backdrop's fade").toBeGreaterThanOrEqual(own!.t - 1);
});

test("phones at 320px and 200% text: the sheet's labelled Close, ‹ › and every line of the identity stay inside the sheet", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the sheet is for phones");
  await page.setViewportSize({ width: 320, height: 568 });
  const profile = await demoMember(page, "Demo ADC");
  await page.goto(`${profile}/champions`);
  await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
  const rows = page.getByTestId("top-champion");
  await expect(rows.first()).toBeVisible();
  await openRow(page, rows.first());
  const preview = page.locator("dialog[open][data-testid=champion-preview]");
  await expect(preview).toBeVisible();
  await expect.poll(() => preview.evaluate((d) => d.getAnimations({ subtree: true }).length)).toBe(0);
  // "Mastery 167K all positions" was one unbreakable piece, cut at the sheet's edge at this size.
  const out = await preview.evaluate((d) => {
    const right = d.getBoundingClientRect().right;
    return [...d.querySelectorAll("[data-testid=modal-controls] button, [data-testid=champion-preview-identity] *")]
      .filter((e) => e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().right > right + 0.5)
      .map((e) => e.getAttribute("data-testid") ?? e.textContent!.trim().slice(0, 30));
  });
  expect(out, "nothing past the sheet's right edge").toEqual([]);
  expect((await preview.getByTestId("champion-preview-close").boundingBox())!.height, "a 44px Close").toBeGreaterThanOrEqual(44);
  await expect(preview.getByTestId("champion-preview-mastery")).toHaveText(/^Mastery [\d.]+K? all positions$/);
});

test("tablets: upright, no room for both: the sheet, its targets 44px; held sideways, the pane beside the list", async ({ page }, info) => {
  test.skip(info.project.name !== "tablet", "a touch tablet (768 × 1024, then 1180 × 820)");
  const profile = await demoMember(page);
  await page.goto(`${profile}/champions`);
  const rows = page.getByTestId("top-champion");
  await expect(rows.nth(1)).toBeVisible();
  const y = await page.evaluate(() => scrollY);
  await openRow(page, rows.nth(0));
  const sheet = page.locator("dialog[open][data-testid=champion-preview]");
  await expect(sheet).toBeVisible();
  await page.getByTestId("champion-preview-foot").waitFor();
  // Measured at rest: while the sheet opens its 44px ✕ can measure 43.999px.
  await expect.poll(() => sheet.evaluate((d) => d.getAnimations({ subtree: true }).length)).toBe(0);
  // Its ✕, the positions, an opponent's row, an opened opponent's way back and its games: 44px targets on a touch screen.
  const close = (await sheet.getByTestId("champion-preview-close").boundingBox())!;
  expect(Math.min(close.width, close.height)).toBeGreaterThanOrEqual(44);
  for (const h of await page.getByTestId("champion-preview-role").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) expect(h).toBeGreaterThanOrEqual(44);
  expect((await page.getByTestId("champion-preview-opponent").first().getByRole("button").boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.getByTestId("champion-preview-opponent").first().getByRole("button").click();
  await expect(page.getByTestId("champion-preview-pairing")).toBeVisible();
  await expect(page.getByTestId("champion-preview-lookup")).toHaveCount(0);
  for (const id of ["champion-preview-opponents-back", "champion-preview-game"]) expect((await page.getByTestId(id).first().boundingBox())!.height, `${id}: a 44px target on touch`).toBeGreaterThanOrEqual(44);
  await page.goBack();
  await expect(page.getByTestId("champion-preview")).toHaveCount(0);
  await expect(page).not.toHaveURL(/champion=/);
  expect(await page.evaluate(() => scrollY)).toBe(y);
  // A larger tablet held sideways (1180 × 820, the sidebar beside the page): room for both, so the pane, its Close a 44px target.
  await page.setViewportSize({ width: 1180, height: 820 });
  await openRow(page, rows.nth(1));
  await expect.poll(() => beside(page, rows.nth(1))).toEqual(BESIDE);
  const paneClose = (await pane(page).getByTestId("champion-preview-close").boundingBox())!;
  expect(paneClose.height).toBeGreaterThanOrEqual(44);
  await pane(page).getByTestId("champion-preview-close").click();
  await expect(page.getByTestId("champion-preview")).toHaveCount(0);
  await expect(page).not.toHaveURL(/champion=/);
});

test("the sheet closes with the focus on the row of the champion it shows (‹ › twice, then Close or Back), the list where it was; a tablet turned sideways hands the focus to the same control in the pane", async ({ page }, info) => {
  test.skip(info.project.name === "desktop", "a phone's and a tablet's sheet (the workspace window's: all-champions-workspace.spec.ts)");
  // Until 28 Nov 2026 the sheet gave the focus to the row it was opened from, whichever champion ‹ › had stepped to; the pane
  // and the workspace window give it to the row of the champion shown.
  const profile = await demoMember(page);
  await page.goto(`${profile}/champions`);
  const rows = page.getByTestId("top-champion");
  await expect(rows.nth(3)).toBeVisible();
  const sheet = page.locator("dialog[open][data-testid=champion-preview]");
  for (const how of ["close", "back"] as const) {
    const y = await page.evaluate(() => scrollY);
    await openRow(page, rows.nth(0));
    await expect(sheet).toBeVisible();
    await expect(pane(page)).toHaveCount(0);
    for (const i of [1, 2]) {
      await sheet.getByTestId("champion-preview-next").click();
      await expect(page.getByTestId("champion-preview-content")).toHaveAttribute("data-champion", (await rows.nth(i).getAttribute("data-champion"))!);
    }
    if (how === "close") await sheet.getByTestId("champion-preview-close").click();
    else await page.goBack();
    await expect(sheet).toHaveCount(0);
    await expect(rows.nth(2).getByTestId("open-champion"), `${how}: the row of the champion shown`).toBeFocused();
    expect(await page.evaluate(() => scrollY), `${how}: the list where it was`).toBe(y);
  }
  if (info.project.name !== "tablet") return;
  // Turned sideways (1180 × 820: room for both): the pane takes the sheet's place, the focus on its › as it was on the sheet's.
  await openRow(page, rows.nth(0));
  await expect(sheet).toBeVisible();
  await sheet.getByTestId("champion-preview-next").focus();
  await page.setViewportSize({ width: 1180, height: 820 });
  await expect(pane(page)).toBeVisible();
  await expect(sheet).toHaveCount(0);
  await expect(pane(page).getByTestId("champion-preview-next"), "the same control in the pane").toBeFocused();
});

test("a game opened from the preview has a history entry of its own: Back closes the game and the preview stays, Back again closes the preview", async ({ page }) => {
  const profile = await demoMember(page);
  await page.goto(`${profile}/champions`);
  const row = page.getByTestId("top-champion").first();
  await openRow(page, row);
  const champion = (await row.getAttribute("data-champion"))!;
  const content = page.getByTestId("champion-preview-content");
  const win = page.locator("dialog[open][data-testid=match-detail]");
  const openAGame = async () => {
    const opponent = content.getByTestId("champion-preview-opponent").first();
    if (!(await content.getByTestId("champion-preview-game").count())) await opponent.getByRole("button").click();
    await content.getByTestId("champion-preview-game").first().click();
    await expect(win).toBeVisible();
    await expect(page).toHaveURL(/[?&]match=/);
  };
  await openAGame();
  // Back (the browser's, a phone's system Back): the game closes, the preview is still there, the same champion.
  await page.goBack();
  await expect(win).toHaveCount(0);
  await expect(page).not.toHaveURL(/[?&]match=/);
  await expect(page).toHaveURL(new RegExp(`champion=${champion}`));
  await expect(content).toBeVisible();
  await expect(content).toHaveAttribute("data-champion", champion);
  // ✕ closes the game alone too, and takes its entry away: the next Back closes the preview.
  await openAGame();
  await win.getByTestId("match-detail-close").click();
  await expect(win).toHaveCount(0);
  await expect(page).not.toHaveURL(/[?&]match=/);
  await expect(content).toBeVisible();
  await page.goBack();
  await expect(content).toHaveCount(0);
  await expect(page).not.toHaveURL(/champion=/);
});

test("a game opened from an opponent's games is Match History's game window: its place among that opponent's games, Previous and Next through them, the workspace's wide window on a desktop (the owner's report of 30 Nov 2026)", async ({ page }, info) => {
  // Until 30 Nov 2026 All Champions opened its games in the bare match window: no steps, and on a desktop not the
  // workspace's game window Match History, Team → Matches and Leaderboards open.
  const profile = await demoMember(page);
  await page.goto(`${profile}/champions`);
  const content = page.getByTestId("champion-preview-content");
  const win = page.locator("dialog[open][data-testid=match-detail]");
  // A champion with an opponent met at least twice, so there is a game to step to.
  await openRow(page, page.getByTestId("top-champion").first());
  await expect(content.getByTestId("champion-preview-opponent").first()).toBeVisible();
  let opponent: Locator | null = null;
  for (const o of await content.getByTestId("champion-preview-opponent").all()) {
    if (Number(await o.getAttribute("data-games")) >= 2) {
      opponent = o;
      break;
    }
  }
  expect(opponent, "the demo's first champion has an opponent met at least twice").not.toBeNull();
  const games = Number(await opponent!.getAttribute("data-games"));
  await opponent!.getByRole("button").click();
  await expect(content.getByTestId("champion-preview-pairing")).toBeVisible();
  await content.getByTestId("champion-preview-game").first().click();
  await expect(win).toBeVisible();
  if (info.project.name === "desktop") {
    await expect(win, "the workspace's game window").toHaveAttribute("data-size", "workspace");
    await expect(win, "at the match window's width").toHaveAttribute("data-width", "game");
  }
  await expect(win.getByTestId("match-detail-position")).toHaveText(`Game 1 of ${games}`);
  const first = new URL(page.url()).searchParams.get("match");
  const entries = await page.evaluate(() => history.length);
  await expect(win.getByTestId("match-detail-prev")).toBeDisabled();
  await win.getByTestId("match-detail-next").click();
  await expect(win.getByTestId("match-detail-position")).toHaveText(`Game 2 of ${games}`);
  await expect.poll(() => new URL(page.url()).searchParams.get("match"), "the next of that opponent's games").not.toBe(first);
  expect(await page.evaluate(() => history.length), "a step replaces the game, as in Match History").toBe(entries);
  await win.getByTestId("match-detail-prev").click();
  await expect(win.getByTestId("match-detail-position")).toHaveText(`Game 1 of ${games}`);
  expect(new URL(page.url()).searchParams.get("match")).toBe(first);
  // Back closes the game in one step, whatever was stepped through, and the preview stays.
  await page.goBack();
  await expect(win).toHaveCount(0);
  await expect(page).not.toHaveURL(/[?&]match=/);
  await expect(content).toBeVisible();
});

test("a link away from a game opened from the preview, then Back: each Back undoes one step (the game, the preview, the list), no entry twice", async ({ page }, info) => {
  // Release 11's leftover (A15a, the Release 19 reconciliation): a duplicate history entry after a link away and Back. Not reproduced
  // on Release 18's rebuilt preview; this holds it. The desktop's window has the player's link on screen.
  test.skip(info.project.name !== "desktop", "the game window's links on screen");
  const profile = await demoMember(page);
  await page.goto(`${profile}/champions`);
  const row = page.getByTestId("top-champion").first();
  await openRow(page, row);
  const content = page.getByTestId("champion-preview-content");
  if (!(await content.getByTestId("champion-preview-game").count())) await content.getByTestId("champion-preview-opponent").first().getByRole("button").click();
  await content.getByTestId("champion-preview-game").first().click();
  const win = page.locator("dialog[open][data-testid=match-detail]");
  await expect(win).toBeVisible();
  const entries = await page.evaluate(() => history.length);
  const game = page.url();
  await win.locator("a[href^='/players/']:visible").first().click();
  await expect(page).not.toHaveURL(/[?&]match=/);
  expect(await page.evaluate(() => history.length), "the link adds one entry").toBe(entries + 1);
  await page.goBack();
  await expect(win).toBeVisible();
  expect(page.url(), "Back: the game again").toBe(game);
  await page.goBack();
  await expect(win).toHaveCount(0);
  await expect(content).toBeVisible();
  await page.goBack();
  await expect(content).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`${profile}/champions$`));
  expect(await page.evaluate(() => history.length), "no entry added on the way back").toBe(entries + 1);
});

test("a window 640–767px wide with a mouse (the phone's frame): the preview opens as a window, its ✕ and ‹ › in reach", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "a mouse in a narrow window: the desktop project, resized");
  const profile = await demoMember(page);
  for (const size of NARROW_MOUSE_WINDOWS) {
    await page.setViewportSize(size);
    await page.goto(`${profile}/champions`);
    await openRow(page, page.getByTestId("top-champion").first());
    const preview = page.locator("dialog[open][data-testid=champion-preview]");
    await expect(preview, `${size.width}×${size.height}`).toBeVisible();
    await expect(pane(page)).toHaveCount(0);
    await expectInReach(page, [preview.getByTestId("champion-preview-close"), preview.getByTestId("champion-preview-next")]);
    await preview.getByTestId("champion-preview-close").click();
    await expect(preview).toHaveCount(0);
  }
});

test("from a scrolled list: a row below the first screen opens its preview, Escape (desktop) or Back (phone, tablet) closes it, and the row, the sort and the search are where they were", async ({ page }, info) => {
  // The demo's longest list is 8 champions; a short window makes it scroll. "Show all" appears from
  // 21 champions (FIRST in all-champions.tsx), which no demo profile has: the next test reaches it with a test cookie.
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: size.width, height: 480 });
  // The demo's Mid: the longest list (8 champions).
  const profile = await demoMember(page, "Demo Mid");
  await page.goto(`${profile}/champions`);
  await expect(page.getByTestId("top-champion").first()).toBeVisible();
  expect(await workspace(page), "the flow").toBe(false);
  const most = await page.getByTestId("top-champion").count();
  expect(most, "a list that can scroll").toBeGreaterThanOrEqual(6);
  const rows = page.getByTestId("top-champion");
  await expect(rows.nth(most - 1)).toBeAttached();
  // A sort other than the default (games): by win rate, by its column or the phone's select.
  const sortWin = page.getByTestId("sort-win");
  if (await sortWin.isVisible()) await sortWin.click();
  else await page.locator("select#all-champions-sort-by").selectOption("win");
  const order = () => rows.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.champion));
  await expect.poll(async () => (await order()).length).toBe(most);
  const sorted = await order();
  const close = async () => {
    // Escape once the preview is on screen (in a window 480px tall, the sheet: a key pressed before the window has opened reaches nothing).
    await expect(page.getByTestId("champion-preview-content")).toBeVisible();
    if (info.project.name === "desktop") await page.keyboard.press("Escape");
    else await page.goBack();
    await expect(page.getByTestId("champion-preview-content")).toHaveCount(0);
    await expect(page).not.toHaveURL(/champion=/);
  };
  // The last row, scrolled to from the top of the page: below the first screen until then.
  await page.evaluate(() => window.scrollTo(0, 0));
  const last = rows.nth(most - 1);
  expect((await last.boundingBox())!.y, "the row starts below the first screen").toBeGreaterThan(480);
  await last.scrollIntoViewIfNeeded();
  const at = async () => ({ y: Math.round((await last.boundingBox())!.y), scroll: await page.evaluate(() => Math.round(window.scrollY)) });
  const before = await at();
  expect(before.scroll, "the list is scrolled").toBeGreaterThan(0);
  await openRow(page, last);
  await close();
  // Back restores the scroll as the history entry settles: the row back where it was within 3px.
  await expect.poll(async () => Math.abs((await at()).y - before.y), { message: "the row where it was" }).toBeLessThanOrEqual(3);
  expect(await order(), "the sort kept").toEqual(sorted);
  // With a search: the same, and the search's words and its rows kept.
  const search = page.locator("input[data-testid=all-champions-search]");
  const word = sorted[sorted.length - 1]!.slice(0, 3);
  await search.fill(word);
  await expect.poll(async () => (await order()).length, "the search narrows the list").toBeLessThan(most);
  const found = await order();
  await openRow(page, rows.first());
  await close();
  await expect(search).toHaveValue(word);
  await expect.poll(order, { message: "the search's rows kept" }).toEqual(found);
});

test("after Show all: a row reached through it opens its preview, closes, and comes back to its place with the whole list still shown", async ({ page, baseURL }, info) => {
  // No demo profile plays the 21 champions "Show all" needs (FIRST in all-champions.tsx): the
  // in-memory demo's test cookie folds the list after 3 rows instead (server/demo/test-hooks.ts).
  await page.context().addCookies([{ name: "uniiverse-test-champions-first", value: "3", url: baseURL! }]);
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: size.width, height: 480 });
  const profile = await demoMember(page, "Demo Mid");
  await page.goto(`${profile}/champions`);
  const rows = page.getByTestId("top-champion");
  await expect(rows.first()).toBeVisible();
  expect(await workspace(page), "the flow").toBe(false);
  await expect(rows).toHaveCount(3);
  const more = page.getByTestId("all-champions-more");
  await expect(more).toHaveText(/Show all \d+ champions/);
  const total = Number((await more.textContent())!.match(/\d+/)![0]);
  expect(total, "more rows than the fold").toBeGreaterThan(3);
  await more.click();
  await expect(rows).toHaveCount(total);
  await expect(more).toHaveCount(0);
  const last = rows.nth(total - 1);
  await last.scrollIntoViewIfNeeded();
  const at = async () => ({ y: Math.round((await last.boundingBox())!.y), scroll: await page.evaluate(() => Math.round(window.scrollY)) });
  const before = await at();
  expect(before.scroll, "the list is scrolled").toBeGreaterThan(0);
  await openRow(page, last);
  // Escape once the preview is on screen (in a window 480px tall, the sheet: a key pressed before the window has opened reaches nothing).
  await expect(page.getByTestId("champion-preview-content")).toBeVisible();
  if (info.project.name === "desktop") await page.keyboard.press("Escape");
  else await page.goBack();
  await expect(page.getByTestId("champion-preview-content")).toHaveCount(0);
  await expect(page).not.toHaveURL(/champion=/);
  await expect(rows, "the whole list still shown").toHaveCount(total);
  await expect.poll(async () => Math.abs((await at()).y - before.y), { message: "the row where it was" }).toBeLessThanOrEqual(3);
});

/*
  A pick that looked stuck (the owner's report of 1 Dec 2026: "Sometimes when trying to change champions or opponents in All
  Champions it gets stuck with no indication that it's actually loading, feels like it's a performance issue"; preview-data.ts,
  champion-matchups.tsx; docs/MATCHUPS.md, "Data path"):
  - a pick made while the page refreshes (FreshnessWatcher on a changed version, the Refresh button) shows at once: until then
    the row and the pane waited for the whole profile render;
  - a slow answer says it is loading where the answer goes, the region aria-busy until it is in (in view in a phone's sheet);
  - an answer that never comes back, or fails, says so with Try again (Reload for a page from an earlier build), and Try again
    goes at once, past the request that hung (Server Actions run one at a time);
  - an answer in hand is drawn at once on a revisit, also after a refresh that changed nothing.
  Screenshots of the loading line: test-results/champion-preview-loading/.
*/
const LOADING_SHOTS = "test-results/champion-preview-loading";
const isAction = (route: Route) => route.request().method() === "POST" && !!route.request().headers()["next-action"];

/** The preview's Server Action requests (or those whose body `which` picks) held `ms` before they go on: a slow production answer. */
async function slowActions(page: Page, ms: number, which: (body: string) => boolean = () => true) {
  await page.route("**/*", async (route) => {
    if (!isAction(route) || !which(route.request().postData() ?? "")) return route.fallback();
    await new Promise((done) => setTimeout(done, ms));
    await route.fallback().catch(() => undefined);
  });
}

/**
 * The page's next refresh held `ms` on its way: /api/freshness answers a changed version once (FreshnessWatcher then calls
 * router.refresh(); a profile asks as it mounts), and the refresh's request for the page (a GET of its RSC payload, not a
 * prefetch) waits. `started` resolves once that request is on its way.
 */
async function heldRefresh(page: Page, path: string, ms: number) {
  let start!: () => void;
  const started = new Promise<void>((done) => (start = done));
  let changed = false;
  let held = false;
  let released = false;
  await page.route(
    (url) => url.pathname === "/api/freshness",
    (route) => {
      if (changed) return route.fallback();
      changed = true;
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ v: `changed-${Date.now()}`, pace: "idle" }) });
    },
  );
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      const req = route.request();
      if (held || req.method() !== "GET" || req.headers()["rsc"] !== "1" || req.headers()["next-router-prefetch"]) return route.fallback();
      held = true;
      start();
      await new Promise((done) => setTimeout(done, ms));
      released = true;
      await route.fallback().catch(() => undefined);
    },
  );
  return { started, released: () => released };
}

test("a pick made while the page refreshes shows at once: the row, the preview and its loading line within a second, a champion and then an opponent (the owner's report of 1 Dec 2026)", async ({ page }, info) => {
  test.skip(info.project.name === "tablet", "the pane (desktop) and the sheet (phone)");
  const profile = await demoMember(page);
  const path = `${profile}/champions`;
  const content = page.getByTestId("champion-preview-content");
  // The answers slow (a cold production answer: 1–3 s), so their loading line is there to see.
  await slowActions(page, 1_500);
  // A champion: the refresh the profile asks for as it mounts (a changed version) held 4 s on its way, the pick 300 ms in.
  const refresh = await heldRefresh(page, path, 4_000);
  await page.goto(path);
  const mounted = Date.now();
  const row = page.getByTestId("top-champion").nth(1);
  await refresh.started;
  await page.waitForTimeout(300);
  const id = (await row.getAttribute("data-champion"))!;
  await row.getByTestId("open-champion").click();
  // Until 1 Dec 2026 about 4.7 s: Next held the address with the refresh, and with it the row and the pane.
  await expect(row, "the row selected at once").toHaveAttribute("data-selected", "true", { timeout: 1_000 });
  await expect(content, "the preview shows the champion at once").toHaveAttribute("data-champion", id, { timeout: 1_000 });
  await expect(content.getByTestId("champion-preview-opponents").getByTestId("champion-preview-loading-line"), "and says it is loading").toBeVisible({ timeout: 1_000 });
  expect(refresh.released(), "all while the refresh is on its way").toBe(false);
  // Then the answer.
  await expect(content.getByTestId("champion-preview-opponents")).toHaveAttribute("data-state", "answered");
  await expect(page).toHaveURL(new RegExp(`champion=${id}`));

  // An opponent: another refresh held 4 s, asked for as the tab is focused again (five seconds after the last ask at least).
  const opponent = content.locator("[data-opponent-row]:visible").first();
  await expect(opponent).toBeVisible();
  const again = await heldRefresh(page, path, 4_000);
  const wait = mounted + 5_500 - Date.now();
  if (wait > 0) await page.waitForTimeout(wait);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await again.started;
  await page.waitForTimeout(300);
  const vs = (await opponent.getAttribute("data-opponent-row"))!;
  await opponent.click();
  const pairing = content.getByTestId("champion-preview-pairing");
  await expect(pairing, "the opponent's games open at once").toHaveAttribute("data-champion", vs, { timeout: 1_000 });
  await expect(pairing.getByTestId("champion-preview-loading-line"), "and say they are loading").toHaveText("Loading games…", { timeout: 1_000 });
  expect(again.released(), "all while the refresh is on its way").toBe(false);
  await expect(pairing.getByTestId("champion-preview-games")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`vs=${vs}`));
});

for (const motion of ["no-preference", "reduce"] as const) {
  test(`a slow answer says it is loading where the answer goes, aria-busy until it is in: the opponents, then an opponent's games, in view in a phone's sheet (motion: ${motion})`, async ({ page }, info) => {
    await page.emulateMedia({ reducedMotion: motion });
    const profile = await demoMember(page);
    await page.goto(`${profile}/champions`);
    const rows = page.getByTestId("top-champion");
    await expect(rows.nth(1)).toBeVisible();
    await page.waitForLoadState("networkidle");
    // A cold production answer takes 1–3 s.
    await slowActions(page, 1_500);
    const content = page.getByTestId("champion-preview-content");
    await openRow(page, rows.nth(0));
    const region = content.getByTestId("champion-preview-opponents");
    const line = region.getByTestId("champion-preview-loading-line");
    await expect(line).toHaveText("Loading…");
    await expect(region).toHaveAttribute("aria-busy", "true");
    await expect(region).toHaveAttribute("data-state", "loading");
    // The rows' placeholders are still there for the Production check (scripts/champion-preview-facts.mjs).
    await expect(region.getByTestId("champion-preview-loading")).toBeVisible();
    // In view where it opens: beside the list, or in the phone's sheet without scrolling it.
    await expect(line).toBeInViewport({ ratio: 1 });
    // The spinner turns, except under reduced motion, where the words say it.
    expect(await line.locator("svg").evaluate((svg) => getComputedStyle(svg).animationName)).toBe(motion === "reduce" ? "none" : "spin");
    if (motion === "no-preference") await page.screenshot({ path: `${LOADING_SHOTS}/${info.project.name}-${page.viewportSize()!.width}x${page.viewportSize()!.height}-opponents.png` });
    await expect(region).toHaveAttribute("data-state", "answered");
    await expect(region).not.toHaveAttribute("aria-busy", /.*/);
    await expect(line).toHaveCount(0);
    // An opponent's games: "Loading games…" on its KDA line.
    await content.locator("[data-opponent-row]:visible").first().click();
    const pairing = content.getByTestId("champion-preview-pairing");
    const games = pairing.getByTestId("champion-preview-loading-line");
    await expect(games).toHaveText("Loading games…");
    await expect(pairing).toHaveAttribute("aria-busy", "true");
    await expect(games).toBeInViewport({ ratio: 1 });
    if (motion === "no-preference") await page.screenshot({ path: `${LOADING_SHOTS}/${info.project.name}-${page.viewportSize()!.width}x${page.viewportSize()!.height}-games.png` });
    await expect(pairing.getByTestId("champion-preview-games")).toBeVisible();
    await expect(pairing).not.toHaveAttribute("aria-busy", /.*/);
    await expect(games).toHaveCount(0);
  });
}

test("desktop: an answer that never comes back fails after 15 s with Try again, which goes at once past the request that hung (Server Actions run one at a time)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "the same rule on every width");
  await page.clock.install();
  const profile = await demoMember(page);
  await page.goto(`${profile}/champions`);
  const rows = page.getByTestId("top-champion");
  await expect(rows.nth(1)).toBeVisible();
  await page.waitForLoadState("networkidle");
  let hung: Route | null = null;
  await page.route("**/*", (route) => {
    if (hung || !isAction(route)) return route.fallback();
    // Never answered.
    hung = route;
  });
  const content = page.getByTestId("champion-preview-content");
  // Opened from the keyboard: a mouse's press would ask ahead of the click, and the click's own history call would then take
  // the head of the queue from that request, so the request would not be holding the queue as a hung request does.
  await rows.nth(0).getByTestId("open-champion").focus();
  await page.keyboard.press("Enter");
  await expect(content).toHaveAttribute("data-champion", (await rows.nth(0).getAttribute("data-champion"))!);
  const region = content.getByTestId("champion-preview-opponents");
  await expect(region.getByTestId("champion-preview-loading-line")).toBeVisible();
  await expect.poll(() => hung !== null, { message: "the request on its way" }).toBe(true);
  await page.clock.fastForward(14_000);
  await expect(region).toHaveAttribute("data-state", "loading");
  await page.clock.fastForward(1_500);
  await expect(region).toHaveAttribute("data-state", "failed");
  await expect(region.getByTestId("champion-preview-load-failed")).toContainText("The games are taking too long to load.");
  await expect(region).not.toHaveAttribute("aria-busy", /.*/);
  await region.getByTestId("champion-preview-retry").click();
  // The focus on the region's heading (the button gone while it loads), and the answer while the first request still hangs:
  // without Try again's restore of the address, the new request would wait behind it for good.
  await expect(region.getByRole("heading", { name: "Lane opponents" })).toBeFocused();
  await expect(region).toHaveAttribute("data-state", "answered");
  await (hung as Route | null)?.abort().catch(() => undefined);
});

test("desktop: a failed answer (a 504) says so with Try again, for the opponents and for an opponent's games, and Try again loads it", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "the same rule on every width");
  const profile = await demoMember(page);
  await page.goto(`${profile}/champions`);
  const rows = page.getByTestId("top-champion");
  await expect(rows.nth(1)).toBeVisible();
  await page.waitForLoadState("networkidle");
  let refuse = 1;
  await page.route("**/*", (route) => {
    if (!refuse || !isAction(route)) return route.fallback();
    refuse--;
    return route.fulfill({ status: 504, contentType: "text/plain", body: "Gateway Timeout" });
  });
  const content = page.getByTestId("champion-preview-content");
  await openRow(page, rows.nth(0));
  const region = content.getByTestId("champion-preview-opponents");
  await expect(region).toHaveAttribute("data-state", "failed");
  await expect(region.getByTestId("champion-preview-load-failed")).toContainText("The games could not be loaded.");
  await expect(region.getByTestId("champion-preview-reload")).toHaveCount(0);
  await region.getByTestId("champion-preview-retry").click();
  await expect(region).toHaveAttribute("data-state", "answered");
  // An opponent's games, the same.
  refuse = 1;
  await content.locator("[data-opponent-row]:visible").first().click();
  const pairing = content.getByTestId("champion-preview-pairing");
  await expect(pairing.getByTestId("champion-preview-load-failed")).toContainText("The games could not be loaded.");
  await pairing.getByTestId("champion-preview-retry").click();
  await expect(pairing.getByRole("heading", { level: 4 })).toBeFocused();
  await expect(pairing.getByTestId("champion-preview-games")).toBeVisible();
  await expect(pairing.getByTestId("champion-preview-load-failed")).toHaveCount(0);
});

test("desktop: a page from an earlier build that could not reload itself says the app was updated, with Reload (not Try again), which reloads it", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "the same rule on every width");
  const profile = await demoMember(page);
  await page.goto(`${profile}/champions`);
  const rows = page.getByTestId("top-champion");
  await expect(rows.nth(1)).toBeVisible();
  await page.waitForLoadState("networkidle");
  // The page reloaded itself for a new version a moment ago (new-version.tsx): a second reload within the minute is refused.
  await page.evaluate(() => sessionStorage.setItem("uniiverse.new-version-reload", String(Date.now())));
  const unknown = (route: Route) => (isAction(route) ? route.fulfill({ status: 404, headers: { "x-nextjs-action-not-found": "1", "content-type": "text/plain" }, body: "Server action not found." }) : route.fallback());
  await page.route("**/*", unknown);
  const content = page.getByTestId("champion-preview-content");
  await openRow(page, rows.nth(0));
  const region = content.getByTestId("champion-preview-opponents");
  await expect(region).toHaveAttribute("data-state", "failed");
  await expect(region.getByTestId("champion-preview-load-failed")).toContainText("The app was updated while this page was open.");
  await expect(region.getByTestId("champion-preview-retry")).toHaveCount(0);
  await page.unroute("**/*", unknown);
  await page.evaluate(() => ((window as unknown as { drawnBefore?: boolean }).drawnBefore = true));
  const loaded = page.waitForEvent("load");
  await region.getByTestId("champion-preview-reload").click();
  await loaded;
  expect(await page.evaluate(() => (window as unknown as { drawnBefore?: boolean }).drawnBefore === true), "a new document").toBe(false);
  // The champion kept in the address, its answer in the reloaded page.
  await expect(page.getByTestId("champion-preview-opponents")).toHaveAttribute("data-state", "answered");
});

test("desktop: champions A, B, then A again, B's answer arriving last: the preview stays on A, its own opponents", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "the same rule on every width");
  const profile = await demoMember(page);
  await page.goto(`${profile}/champions`);
  const rows = page.getByTestId("top-champion");
  await expect(rows.nth(1)).toBeVisible();
  await page.waitForLoadState("networkidle");
  const [a, b] = [(await rows.nth(0).getAttribute("data-champion"))!, (await rows.nth(1).getAttribute("data-champion"))!];
  const content = page.getByTestId("champion-preview-content");
  const region = content.getByTestId("champion-preview-opponents");
  const opponents = () => region.locator("[data-testid=champion-preview-opponent]:visible").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.champion));
  await openRow(page, rows.nth(0));
  await expect(region).toHaveAttribute("data-state", "answered");
  const mine = await opponents();
  expect(mine.length).toBeGreaterThan(0);
  // B's answer held until A is drawn again.
  let release!: () => void;
  const held = new Promise<void>((done) => (release = done));
  await page.route("**/*", async (route) => {
    if (!isAction(route) || !(route.request().postData() ?? "").includes(`"champion":"${b}"`)) return route.fallback();
    await held;
    await route.fallback().catch(() => undefined);
  });
  await rows.nth(1).getByTestId("open-champion").click();
  await expect(content).toHaveAttribute("data-champion", b);
  await expect(region).toHaveAttribute("data-state", "loading");
  await rows.nth(0).getByTestId("open-champion").click();
  await expect(content).toHaveAttribute("data-champion", a);
  await expect(region).toHaveAttribute("data-state", "answered");
  const answered = page.waitForResponse((r) => r.request().method() === "POST" && (r.request().postData() ?? "").includes(`"champion":"${b}"`));
  release();
  await (await answered).finished();
  await page.waitForTimeout(300);
  await expect(content).toHaveAttribute("data-champion", a);
  await expect(page).toHaveURL(new RegExp(`champion=${a}`));
  await expect(region).toHaveAttribute("data-state", "answered");
  expect(await opponents(), "A's own opponents").toEqual(mine);
});

test("desktop: a champion opened again is drawn at once, never a frame of loading and no request, also after a refresh that changed none of the list's figures", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "the same rule on every width");
  const profile = await demoMember(page);
  const path = `${profile}/champions`;
  await page.goto(path);
  const mounted = Date.now();
  const rows = page.getByTestId("top-champion");
  await expect(rows.nth(1)).toBeVisible();
  await page.waitForLoadState("networkidle");
  const content = page.getByTestId("champion-preview-content");
  const region = content.getByTestId("champion-preview-opponents");
  for (const i of [0, 1]) {
    await openRow(page, rows.nth(i));
    await expect(region).toHaveAttribute("data-state", "answered");
  }
  let asked = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.headers()["next-action"]) asked++;
  });
  // Any frame with the loading line or the placeholders, from here on.
  await page.evaluate(() => {
    const w = window as unknown as { sawLoading: number };
    w.sawLoading = 0;
    const sel = "[data-testid=champion-preview-loading-line], [data-testid=champion-preview-loading]";
    new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) if (n instanceof Element && (n.matches(sel) || n.querySelector(sel))) w.sawLoading++;
    }).observe(document.body, { subtree: true, childList: true });
  });
  const sawLoading = () => page.evaluate(() => (window as unknown as { sawLoading: number }).sawLoading);
  await rows.nth(0).getByTestId("open-champion").click();
  await expect(content).toHaveAttribute("data-champion", (await rows.nth(0).getAttribute("data-champion"))!);
  await expect(region).toHaveAttribute("data-state", "answered");
  expect(await sawLoading(), "no frame of loading").toBe(0);
  expect(asked, "nothing asked again").toBe(0);
  // A refresh that changes none of the list's figures (FreshnessWatcher refreshes for any change in the player's data):
  // shown again after five seconds, the page asks for its version, which has "changed".
  const freshness = (url: URL) => url.pathname === "/api/freshness";
  await page.route(freshness, (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ v: `changed-${Date.now()}`, pace: "idle" }) }));
  const refreshed = page.waitForResponse((r) => new URL(r.url()).pathname === path && r.request().headers()["rsc"] === "1" && !r.request().headers()["next-router-prefetch"]);
  const wait = mounted + 5_500 - Date.now();
  if (wait > 0) await page.waitForTimeout(wait);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await (await refreshed).finished();
  await page.unroute(freshness);
  await page.waitForTimeout(300);
  await rows.nth(1).getByTestId("open-champion").click();
  await expect(content).toHaveAttribute("data-champion", (await rows.nth(1).getAttribute("data-champion"))!);
  await expect(region).toHaveAttribute("data-state", "answered");
  expect(await sawLoading(), "no frame of loading after the refresh").toBe(0);
  expect(asked, "nothing asked again after the refresh").toBe(0);
});
