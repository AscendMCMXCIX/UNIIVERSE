import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Page } from "./test";
import { FLOOR, OWNER_CONFIGS, cfg, demoPlayerId, expectEveryRecord, fits, flowUnchanged, openAt, region, regions, resizeTo, settled, walkPages, withWideText, type Size } from "./workspace";
import { createMember } from "./member-account";
import { fitVerdicts, gameDrawn, readFit } from "../scripts/post-game-facts.mjs";

/*
  Lane D's one-screen pages, their own behaviour (docs/RESPONSIVE.md, "One-screen desktop pages": the profile Overview,
  Leaderboards, Team Overview, Players and the Peek). The platform spec (e2e/one-screen.spec.ts) holds their fit at the
  owner's eight configurations and the floor; this one holds what paging must keep: every record on exactly one page,
  the keys across pages, a filter or a search back to the first page, the Peek following its player to its page, the
  pool's editor in a window that leaves the page as it was, and a breakdown that opens whole at the floor. The suite's own
  server (the default demo); the desktop project only. Nothing here names a person: demo players by their demo names.
*/

const CAP_2 = { "uniiverse-test-rows-per-page": "2" };
/** The owner's eight configurations and the floor, the sidebar open and folded. */
const EIGHT_AND_FLOOR_CONFIGS = [...OWNER_CONFIGS, { size: FLOOR, side: "expanded" as const }, { size: FLOOR, side: "collapsed" as const }];

test.beforeEach(({ browserName }, info) => {
  void browserName;
  test.skip(info.project.name !== "desktop", "a desktop window's one-screen pages (desktop project only)");
});

/** The keys of the rows drawn in a region's list (data-row-key), in order. */
const keysIn = (page: Page, list: string) => page.locator(`${list} [data-ws-row]`).evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height > 0).map((e) => e.getAttribute("data-row-key") ?? ""));

test("profile Overview: the open pool's pages hold each champion once, the keys turn them, and another role starts at its first page", async ({ page }) => {
  const id = await demoPlayerId(page);
  await openAt(page, `/players/${id}`, [1440, 900], "expanded", { cookies: CAP_2 });
  const roles = page.getByTestId("pool-role");
  const primaryCount = Number((await roles.first().innerText()).match(/\d+/)?.[0]);
  const walk = await walkPages(page, "pool", "pool-next", () => keysIn(page, "[data-testid=primary-pool]"));
  expectEveryRecord(walk, primaryCount, "the primary pool");
  // Home goes to the first champion's page; PageDown from a row to the next page's first row, with the focus on it.
  await page.getByTestId("primary-pool").locator("[data-ws-row]").first().getByTestId("pool-inspect").focus();
  await page.keyboard.press("Home");
  await expect.poll(async () => (await region(page, "pool"))?.page).toBe(1);
  await page.keyboard.press("PageDown");
  await expect.poll(async () => (await region(page, "pool"))?.page).toBe(2);
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest("[data-ws-row]")?.getAttribute("aria-posinset"))).toBe("3");
  // Another role: its own pool from its first page, the page's height unchanged.
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await roles.nth(1).click();
  await expect(roles.nth(1)).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("secondary-pool")).toBeVisible();
  await settled(page);
  expect((await region(page, "pool"))?.page).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(height);
});

test("profile Overview: Edit opens the pools' editor in a window over the page; Done closes it and the focus is back on Edit", async ({ page }) => {
  const id = await demoPlayerId(page);
  await openAt(page, `/players/${id}`, [1366, 768], "expanded");
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  const edit = page.getByTestId("pools-edit");
  await edit.click();
  const win = page.getByTestId("pools-edit-window");
  await expect(win).toBeVisible();
  await expect(win.getByTestId("role-section").first()).toBeVisible();
  await expect(win.getByTestId("pool-remove").first()).toBeVisible();
  // The window's body fits at 1366 × 768: nothing in it scrolls, and the page behind is as it was.
  expect(await win.evaluate((d) => [...d.querySelectorAll<HTMLElement>("*")].filter((el) => /(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1).length)).toBe(0);
  // As tall as its content (fit, don't fill: 30 Nov 2026): no band of nothing between the last role and the footer.
  const band = await win.evaluate((d) => {
    const body = [...d.children].find((c) => [...c.children].some((x) => x.querySelector("[data-testid=role-section]")))!;
    const s = getComputedStyle(body);
    const last = Math.max(...[...body.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().height > 0).map((el) => el.getBoundingClientRect().bottom));
    return { gap: body.getBoundingClientRect().bottom - parseFloat(s.paddingBottom) - last, rem: parseFloat(getComputedStyle(document.documentElement).fontSize) };
  });
  expect(band.gap, "the pools editor ends under its content").toBeLessThanOrEqual(3 * band.rem);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(height);
  await win.getByTestId("pools-edit").click();
  await expect(win).toBeHidden();
  await expect(page.getByTestId("pools-edit")).toBeFocused();
});

test("Players: the roster's pages hold each player once; a search goes back to the first page; the Peek's next player turns the page", async ({ page }) => {
  await openAt(page, "/players", [1440, 900], "expanded", { cookies: CAP_2 });
  const total = (await region(page, "players"))!.total;
  const walk = await walkPages(page, "players", "players-next", () => keysIn(page, "[data-testid=players-directory]"));
  expectEveryRecord(walk, total, "the roster");
  // A search: the first page of what it finds.
  await page.getByTestId("players-search").fill("Demo");
  await expect.poll(async () => (await region(page, "players"))?.page).toBe(1);
  await page.getByTestId("players-search").fill("");
  // The Peek on the first page's last player; its › opens the next player, on the next page, which the roster turns to.
  await expect.poll(async () => (await region(page, "players"))?.page).toBe(1);
  const per = (await region(page, "players"))!.per;
  const peekable = page.locator("[data-testid=players-directory] [data-ws-row]").filter({ has: page.getByTestId("player-peek-open") });
  await peekable.last().getByTestId("player-peek-open").click();
  await expect(page.getByTestId("player-peek")).toBeVisible();
  await page.getByTestId("player-peek-next").click();
  await expect.poll(async () => (await region(page, "players"))?.page).toBe(2);
  const shown = await page.evaluate(() => new URL(location.href).searchParams.get("player"));
  expect(await keysIn(page, "[data-testid=players-directory]")).toContain(shown);
  expect(per).toBeGreaterThanOrEqual(2);
});

test("Players with more accounts than the demo's: the roster fits the eight and the floor in pages, every player on one page", async ({ page }) => {
  test.setTimeout(300_000);
  // A CI shard's server holds the accounts its earlier specs made (each a roster row: a line of the grid for every two
  // members), and the platform spec's Players row runs at the floor after them. Made here as other specs make them: the
  // demo's roster and 12 more (CI's run 46125624658 had made 4 before it; ci-fix measured with 12).
  const roster = async () => {
    await openAt(page, "/players", FLOOR, "expanded");
    return (await region(page, "players"))!.total;
  };
  const demo = await roster();
  for (let n = 0; n < 12 && (await roster()) < demo + 12; n++) await createMember(page, "Roster");
  await page.context().clearCookies();
  await withWideText(page);
  for (const side of ["expanded", "collapsed"] as const) {
    const configs = EIGHT_AND_FLOOR_CONFIGS.filter((c) => c.side === side);
    for (const [i, { size }] of configs.entries()) {
      if (i === 0) await openAt(page, "/players", size, side);
      else await resizeTo(page, size);
      const at = cfg(size, side);
      const r = (await region(page, "players"))!;
      expect(r.total, `${at}: the roster with the accounts made`).toBeGreaterThanOrEqual(demo + 12);
      await fits(page, `${at}: Players`, { workspace: true, pager: r.pages > 1 ? "players-pager" : undefined });
      // Every player once across the pages, each page fitting (the floor and the smallest of the eight only: the walk is slow).
      if (size[1] <= 768) {
        const walk = await walkPages(page, "players", "players-next", async () => {
          await fits(page, `${at}: Players, page ${(await region(page, "players"))!.page}`, { workspace: true });
          return keysIn(page, "[data-testid=players-directory]");
        });
        expectEveryRecord(walk, r.total, `${at}: the roster`);
        while ((await region(page, "players"))!.page > 1) await page.getByTestId("players-prev").click();
      }
    }
  }
});

test("Leaderboards: both rankings' pages hold each member once, with their real places, and a tie's bracket closes at a page's edge", async ({ page }) => {
  await openAt(page, "/leaderboards", [1440, 900], "expanded", { cookies: CAP_2 });
  for (const [name, list, next] of [
    ["form", "[data-testid=form-rows]", "form-next"],
    ["multikills", "[data-testid=multikill-rows]", "multikills-next"],
  ] as const) {
    const total = (await region(page, name))!.total;
    const walk = await walkPages(page, name, next, () => keysIn(page, list));
    expectEveryRecord(walk, total, name);
    // Back to the first page.
    await page.getByTestId(`${name}-pager`).getByRole("button", { name: /^1$|page 1/i }).first().click();
    await expect.poll(async () => (await region(page, name))?.page).toBe(1);
  }
  // Every page shows the rows' own places (a page's first row on page 2 is not "1"), and no bracket starts or ends outside its page.
  await page.getByTestId("form-next").click();
  await expect.poll(async () => (await region(page, "form"))?.page).toBe(2);
  const places = await page.locator("[data-testid=form-rows] [data-testid=form-place]").evaluateAll((els) => els.map((e) => e.textContent ?? ""));
  expect(places[0]).not.toBe("1");
  const loose = await page.locator("[data-testid=form-rows]").evaluate((ol) => {
    const rows = [...ol.children].filter((r) => r.getBoundingClientRect().height > 0);
    const drawn = (r: Element) => {
      const tie = r.querySelector<HTMLElement>("[data-tie]")?.dataset.tie;
      const bracket = r.querySelector("[data-tie] + span");
      return { tie, shown: !!bracket && bracket.getBoundingClientRect().height > 0 };
    };
    const first = rows[0] ? drawn(rows[0]) : null;
    const last = rows.at(-1) ? drawn(rows.at(-1)!) : null;
    // A run's end first on a page, or its start last on a page, draws no bracket.
    return [first?.tie === "end" && first.shown, last?.tie === "start" && last.shown].filter(Boolean).length;
  });
  expect(loose).toBe(0);
});

test("Leaderboards: with both rankings in pages, each pager is a navigation of its own name (axe: landmark-unique)", async ({ page }) => {
  // Batch 3's tracked item: both pagers were "Player pages" (usePagedRows' name from its words), so where both rankings paged
  // the page held two navigation landmarks of one name, which the local Production check's axe reported (landmark-unique).
  await openAt(page, "/leaderboards", [1440, 900], "expanded", { cookies: CAP_2 });
  for (const name of ["form", "multikills"]) await expect.poll(async () => (await region(page, name))?.pages ?? 0, `${name}: in pages`).toBeGreaterThan(1);
  await expect(page.getByTestId("form-pager")).toHaveAttribute("aria-label", "Recent form pages");
  await expect(page.getByTestId("multikills-pager")).toHaveAttribute("aria-label", "Multikill ranking pages");
  const names = await page.locator("main nav").evaluateAll((navs) => navs.filter((n) => n.getBoundingClientRect().height > 0).map((n) => n.getAttribute("aria-label") ?? ""));
  expect(new Set(names).size, `every navigation drawn has a name of its own: ${names.join(", ")}`).toBe(names.length);
  const scan = await new AxeBuilder({ page }).include("[data-testid=leaderboards]").withRules(["landmark-unique"]).analyze();
  expect(scan.violations.map((v) => v.id)).toEqual([]);
});

/** Recent form's and the multikills' pages as drawn: each ranking's rows a page and its pages. */
const rankings = async (page: Page) => Object.fromEntries((await regions(page)).filter((r) => r.region === "form" || r.region === "multikills").map((r) => [r.region, { per: r.per, pages: r.pages }]));

/**
 * Each paged ranking holds every row that fits (paged-ranking.tsx): the room left above the guard band under the achievements'
 * row, with the room free in its own board under its content (a board stretched to the taller one's height), is less than a row.
 */
async function rankingsFull(page: Page, at: string) {
  const rooms = await page.evaluate(() => {
    const limit = innerHeight - parseFloat(getComputedStyle(document.getElementById("content")!).paddingBottom) - parseFloat(getComputedStyle(document.documentElement).fontSize);
    const after = Math.max(...[...document.querySelectorAll("[data-ws-after]")].map((e) => e.getBoundingClientRect().bottom));
    return [...document.querySelectorAll<HTMLElement>("[data-ws-region=form], [data-ws-region=multikills]")]
      .filter((list) => Number(list.dataset.pages) > 1)
      .map((list) => {
        // The board's body: the list's parent, or the table's box's parent (the multikills' rows are a table's rowgroup).
        const body = list.parentElement!.dataset.tableBody !== undefined ? list.parentElement!.parentElement! : list.parentElement!;
        const foot = body.querySelector("[data-ws-foot]")!;
        const slack = foot.getBoundingClientRect().top - foot.previousElementSibling!.getBoundingClientRect().bottom;
        const row = Math.max(...[...list.querySelectorAll("[data-ws-row]")].map((r) => r.getBoundingClientRect().height));
        return { region: list.dataset.wsRegion!, room: limit - after + Math.max(0, slack), row };
      });
  });
  expect(rooms.length, `${at}: a ranking in pages`).toBeGreaterThan(0);
  for (const r of rooms) expect(r.room, `${at}: ${r.region}'s page holds every row that fits`).toBeLessThan(r.row);
}

test("Leaderboards: each ranking's footer counts once; a resize gives the pages a fresh load gives, and paging comes back after a window where every row fits", async ({ page }) => {
  // The 28 Nov 2026 review: the footer's height came off twice (a row lost at the floor), a resize kept the floor's pages in a
  // taller window, and once every row fitted (the footer gone) the rankings drew every row in any window until the next navigation.
  // A fresh load's pages at each size (both rankings marked: a load can settle before the page has measured them).
  const fresh = async (size: Size) => {
    await openAt(page, "/leaderboards", size, "expanded");
    await expect.poll(async () => Object.keys(await rankings(page)).sort(), { message: `${size.join("x")}: both rankings measured` }).toEqual(["form", "multikills"]);
    return rankings(page);
  };
  const wide = await fresh([1920, 1080]);
  const tall = await fresh([1366, 768]);
  const floor = await fresh(FLOOR);
  await fits(page, "1366x657, a fresh load: Leaderboards", { workspace: true, pager: "form-pager" });
  await rankingsFull(page, "1366x657, a fresh load");
  await resizeTo(page, [1366, 768]);
  expect(await rankings(page), "1366x657 → 1366x768: a fresh load's pages").toEqual(tall);
  await fits(page, "1366x657 → 1366x768: Leaderboards", { workspace: true });
  await resizeTo(page, FLOOR);
  expect(await rankings(page), "1366x768 → 1366x657: a fresh load's pages").toEqual(floor);
  await resizeTo(page, [1920, 1080]);
  for (const r of Object.values(await rankings(page))) expect(r.pages, "1920x1080: every row on one page").toBe(1);
  expect(await rankings(page), "1366x657 → 1920x1080: a fresh load's pages").toEqual(wide);
  await expect(page.locator("[data-testid=form-foot], [data-testid=multikills-foot]")).toHaveCount(0);
  await resizeTo(page, FLOOR);
  expect(await rankings(page), "1920x1080 → 1366x657: in pages again, a fresh load's").toEqual(floor);
  await fits(page, "1920x1080 → 1366x657: Leaderboards", { workspace: true, pager: "form-pager" });
  await rankingsFull(page, "1920x1080 → 1366x657");
  // With reduced motion the page is laid out at the old root size for a frame or more after a resize (globals.css' reduced-motion
  // rule makes every change a 0.01ms transition): the measure taken in between is measured again once the page settles, and the
  // rows are counted at their own height, never the spare room they share (1 Dec 2026: the multikills kept 6 where a fresh load
  // gave 5), so 1920 × 1080 → 1366 × 768 still gives a fresh load's pages.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await resizeTo(page, [1920, 1080]);
  await expect.poll(() => rankings(page), { message: "reduced motion, 1366x657 → 1920x1080: a fresh load's pages" }).toEqual(wide);
  await resizeTo(page, [1366, 768]);
  await expect.poll(() => rankings(page), { message: "reduced motion, 1920x1080 → 1366x768: a fresh load's pages" }).toEqual(tall);
});

/** The Peek's player (the address) and where the focus is: on a row of that player, in the list `list`. */
const focusIn = (page: Page, list: string) =>
  page.evaluate((sel) => {
    const at = document.activeElement;
    return { player: new URL(location.href).searchParams.get("player"), row: at?.closest("[data-peek-row]")?.getAttribute("data-peek-row") ?? null, inList: !!at && !!document.querySelector(sel)?.contains(at), body: at === document.body };
  }, list);

test("the Peek's ↓ across a page's edge: the list turns to the next player's page and the focus stays on their row in it (Players; Leaderboards has no Peek since 10 Dec 2026)", async ({ page }) => {
  // The 28 Nov 2026 review: Leaderboards' rankings did not follow the Peek's player (the focus went to another board's row of
  // theirs), and Players' roster turned its page after the focus was looked for (it fell to the page itself).
  for (const { path, list, opener, name } of [
    { path: "/players", list: "[data-testid=players-directory]", opener: "player-peek-open", name: "players" },
  ]) {
    await openAt(page, path, [1440, 900], "expanded", { cookies: CAP_2 });
    // Measured once hydrated (a slow hydration can come after openAt's settling reads, which agree on the server's page).
    await expect.poll(async () => (await region(page, name))?.pages ?? 0, `${path}: in pages`).toBeGreaterThan(1);
    // The first page's last row that opens the Peek; Enter opens it, the focus back on the row, then ↓.
    const rows = page.locator(`${list} [data-ws-row]`).filter({ has: page.getByTestId(opener) });
    const last = rows.nth((await rows.count()) - 1).getByTestId(opener);
    await last.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/[?&]player=/);
    await last.focus();
    await page.keyboard.press("ArrowDown");
    await expect.poll(async () => (await region(page, name))?.page, `${path}: the list turns to the next player's page`).toBe(2);
    await expect.poll(() => focusIn(page, list), `${path}: the focus on the next player's row, in the same list`).toMatchObject({ inList: true, body: false });
    const at = await focusIn(page, list);
    expect(at.row, `${path}: the row focused is the Peek's player's`).toBe(at.player);
    // Escape closes the Peek with the focus kept on that row.
    await page.keyboard.press("Escape");
    await expect(page).not.toHaveURL(/[?&]player=/);
    await expect.poll(() => focusIn(page, list)).toMatchObject({ row: at.player, inList: true });
  }
});

test("Leaderboards: a record's game opens in the game window in the workspace (no inner scroll, Close focused from the keys or a link, Escape and Back on the record), the docked record game in the flow, and no player Peek", async ({ page }) => {
  // Batch 3's tracked item: the record game's docked Peek kept a scrolling body in the workspace, where a window that presents
  // data fits with no inner scroll and a docked panel never scrolls inside (decision 5). It is Match History's game window there.
  const win = page.locator("dialog[open][data-testid=match-detail]");
  const kills = page.locator('[data-testid=season-record][data-record="kills"]');
  const pressKills = async () => {
    // In the flow the page scrolls: the record brought into view first (in the workspace it is in view already).
    await kills.scrollIntoViewIfNeeded();
    const value = (await kills.getByTestId("record-value").boundingBox())!;
    await page.mouse.click(value.x + value.width / 2, value.y + value.height / 2);
  };
  const matchNow = () => new URL(page.url()).searchParams.get("match");
  // The session history's place (the Navigation API): a page loaded again at the same address replaces its entry, keeping the
  // ones after it, so history.length does not count what opening adds.
  const entry = () => page.evaluate(() => (window as unknown as { navigation: { currentEntry: { index: number } } }).navigation.currentEntry.index);
  /** Where the focus is: on a record's own link (data-peek-row, its game's id), on the window's Close, or elsewhere. */
  const focus = () => page.evaluate(() => ({ row: document.activeElement?.closest("[data-peek-row]")?.getAttribute("data-peek-row") ?? null, close: document.activeElement?.getAttribute("data-testid") === "match-detail-close", body: document.activeElement === document.body }));
  for (const size of [[1366, 768], FLOOR, [1920, 1080]] as Size[]) {
    await openAt(page, "/leaderboards", size, "expanded");
    const games = new Set(await page.locator("[data-testid=record-open]").evaluateAll((els) => els.map((e) => e.getAttribute("data-peek-row") ?? "")));
    const before = await entry();
    await pressKills();
    await expect(page).toHaveURL(/\/leaderboards\?match=/);
    await expect(win.getByTestId("match-breakdown")).toBeVisible({ timeout: 15_000 });
    await expect(win).toHaveAttribute("data-size", "workspace");
    await expect(win).toHaveAttribute("data-width", "game");
    await expect(page.getByTestId("record-game-peek")).toHaveCount(0);
    // The record it set and the way to the holder's Match History, on the window's header line.
    await expect(win.getByTestId("record-game-title")).toHaveText(/\S/);
    await expect(win.getByTestId("record-game-history")).toHaveAttribute("href", /^\/players\/[^/]+\/matches\?match=/);
    expect(await entry(), `${size.join("x")}: opening adds one entry`).toBe(before + 1);
    // The window fits with nothing in it scrolling (the platform's rule, the game window's pages where the view does not fit).
    await fits(page, `${size.join("x")}: Leaderboards, a record's game in the game window`, { workspace: true });
    expect(await win.evaluate((d) => [...d.querySelectorAll<HTMLElement>("*")].filter((el) => /(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1).length), `${size.join("x")}: nothing in the window scrolls`).toBe(0);
    // Previous and Next only where another record's game is there to step to (the demo's records hold several games).
    expect(games.size, "the demo's records hold more than one game").toBeGreaterThan(1);
    await expect(win.getByTestId("match-detail-position")).toHaveText(new RegExp(`^Record game \\d+ of ${games.size}$`));
    const first = matchNow();
    const step = (await win.getByTestId("match-detail-next").isEnabled()) ? "match-detail-next" : "match-detail-prev";
    await win.getByTestId(step).click();
    await expect.poll(matchNow, `${size.join("x")}: a step shows another record's game`).not.toBe(first);
    expect(await entry(), "a step replaces the entry").toBe(before + 1);
    const seen = matchNow();
    // Escape closes it on the board, the focus on the record of the game last seen.
    await page.keyboard.press("Escape");
    await expect(win).toHaveCount(0);
    await expect(page).toHaveURL(/\/leaderboards$/);
    await expect.poll(focus, `${size.join("x")}: Escape: the focus on the record of the game last seen`).toMatchObject({ row: seen });
  }
  // Opened from the keyboard: Close has the focus; Back closes it, the focus back on the record.
  await openAt(page, "/leaderboards", [1440, 900], "expanded");
  const link = kills.locator("[data-row-link]");
  const id = await link.getAttribute("data-peek-row");
  await link.focus();
  await page.keyboard.press("Enter");
  await expect(win.getByTestId("match-breakdown")).toBeVisible({ timeout: 15_000 });
  await expect.poll(focus, "opened from the keys: Close focused").toMatchObject({ close: true });
  await page.goBack();
  await expect(win).toHaveCount(0);
  await expect(page).toHaveURL(/\/leaderboards$/);
  await expect.poll(focus, "Back: the focus on the record").toMatchObject({ row: id });
  // Opened by a link (a copied address, opened after another page: the entry before is not the board, so closing stays on the
  // page): Close has the focus; Escape closes it, the focus on the record.
  await page.goto("about:blank");
  await openAt(page, `/leaderboards?match=${id}`, [1440, 900], "expanded");
  await expect(win.getByTestId("match-breakdown")).toBeVisible({ timeout: 15_000 });
  await expect.poll(focus, "opened by a link: Close focused").toMatchObject({ close: true });
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
  await expect.poll(focus, "a link's window closed: the focus on the record").toMatchObject({ row: id });
  // Outside the workspace (a short desktop window) it is the docked Peek as before, its body scrolling, every part of the game
  // in reach. Leaderboards has no player Peek (10 Dec 2026).
  for (const size of [[1366, 640], [1200, 800]] as Size[]) {
    await openAt(page, "/leaderboards", size, "expanded");
    await pressKills();
    await expect(page).toHaveURL(/[?&]match=/);
    const peek = page.getByTestId("record-game-peek");
    await expect(peek.getByTestId("match-breakdown")).toBeVisible();
    await expect(win).toHaveCount(0);
    const body = peek.getByTestId("record-game-peek-body");
    await expect(body).not.toHaveAttribute("data-fitted");
    const reach = await body.evaluate(async (b) => {
      b.scrollTop = b.scrollHeight;
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      // The text drawn (read-out-only text, a 1px clipped box wherever it sits, aside).
      const texts = [...b.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().height > 1 && !e.closest(".sr-only") && [...e.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim()));
      return { overflow: getComputedStyle(b).overflowY, lowest: Math.max(...texts.map((e) => e.getBoundingClientRect().bottom)), bottom: b.getBoundingClientRect().bottom, window: innerHeight };
    });
    expect(reach.overflow, `${size.join("x")}: the flow's record game body scrolls`).toBe("auto");
    expect(reach.bottom, `${size.join("x")}: its body ends inside the window`).toBeLessThanOrEqual(reach.window + 0.5);
    expect(reach.lowest, `${size.join("x")}: its last line reached, inside the body`).toBeLessThanOrEqual(reach.bottom + 1);
  }
  // Leaderboards has no player Peek (10 Dec 2026): an old ?player= address opens nothing over the boards.
  await openAt(page, `/leaderboards?player=${await demoPlayerId(page)}`, [1366, 768], "expanded");
  await expect(page.getByTestId("leaderboards")).toHaveAttribute("data-ready", "true");
  await expect(page.getByTestId("player-peek-body")).toHaveCount(0);
});

test("the Production check reads a record's game once the game is drawn, not when the window's header is (5a9c7d8's check read an empty window)", async ({ page }) => {
  // The Production check on 5a9c7d8 (28 Nov 2026) failed "a record's game: the opened game is there to measure": it waited for
  // the header's Open in Match History, which draws before Match History's actions answer (a cold function on production's
  // first visit after a deploy), then read the window. Here the actions are held back so the window stays at that point.
  await openAt(page, "/leaderboards", [1440, 900], "expanded");
  const win = page.locator("dialog[open][data-testid=match-detail]");
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  let heldCalls = 0;
  await page.route("**/*", async (route) => {
    if (route.request().method() === "POST" && route.request().headers()["next-action"]) {
      heldCalls += 1;
      await held;
    }
    await route.fallback();
  });
  await page.locator('[data-testid=season-record][data-record="kills"]').locator("[data-row-link]").click();
  await expect(win.getByTestId("record-game-history")).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => heldCalls, "the game's details asked for and held").toBeGreaterThan(0);
  // What the old check read at this point: a window with its header and no game, so nothing to measure.
  expect(await page.evaluate(readFit), "the header without the game: readFit has nothing to measure").toEqual({ open: false });
  expect(await page.evaluate(gameDrawn), "the check's wait: not yet drawn").toBeNull();
  release();
  // The check's own wait (scripts/post-game-facts.mjs gameDrawn), then its own reading: the game drawn and fitting the window.
  const drawn = await (await page.waitForFunction(gameDrawn, null, { timeout: 15_000 })).jsonValue();
  expect(drawn, "the check's wait: the game drawn").toBe("game");
  await expect(win.getByTestId("match-breakdown")).not.toHaveAttribute("data-timeline", "loading", { timeout: 20_000 });
  const verdicts = fitVerdicts({ kind: "desktop: a record's game", at: await page.evaluate(readFit) });
  expect(verdicts.length, "the fit and the nothing-scrolls facts").toBe(2);
  expect(verdicts.filter((v) => v.status !== "PASS"), "the check's fit facts on the drawn game").toEqual([]);
});

/*
  The Multikills table on every desktop window (10 Dec 2026): at the eight configurations and the floor, the sidebar open and
  folded, the headings Double, Triple, Quadra, Penta and Total in full (never 2×) with the figure's, every drawn row its four
  kinds and Total as columns, each figure whole in its cell (no clipped number), each column clear of the next (no overlap), the
  kinds adding up to Total, the row and its name inside the board, and the page on one screen. A name may wrap, never past its row.
*/
test("Leaderboards' Multikills table on every desktop window: Double, Triple, Quadra, Penta and Total in full, every figure whole, the kinds adding up to Total", async ({ page }) => {
  test.setTimeout(240_000);
  for (const side of ["expanded", "collapsed"] as const) {
    let opened = false;
    for (const { size } of EIGHT_AND_FLOOR_CONFIGS.filter((c) => c.side === side)) {
      if (!opened) await openAt(page, "/leaderboards", size, side);
      else await resizeTo(page, size);
      opened = true;
      const at = cfg(size, side);
      await expect(page.getByTestId("multikill-heads"), `${at}: the headings drawn`).toBeVisible();
      const facts = await page.evaluate(() => {
        // The words drawn: each text node in a rendered element outside a visually hidden (1px, clipped) box, wherever the sr-only class is undone by a width.
        const shown = (el: Element) => {
          const clipped = (e: Element | null): boolean => { for (; e; e = e.parentElement) { const r = e.getBoundingClientRect(); if (r.width <= 1 && r.height <= 1 && getComputedStyle(e).overflow === "hidden") return true; } return false; };
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          let text = "";
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const p = n.parentElement!;
            if (clipped(p) || !p.checkVisibility()) continue;
            text += n.textContent;
          }
          return text.replace(/\s+/g, " ").trim();
        };
        const heads = [...document.querySelectorAll("[data-testid=multikill-head]")].filter((h) => h.getBoundingClientRect().width > 1).map(shown);
        const board = document.querySelector("[data-testid=records-multikills]")!.getBoundingClientRect();
        const rows = [...document.querySelectorAll<HTMLElement>("[data-testid=multikill-row]")].filter((r) => r.checkVisibility()).map((r) => {
          const box = r.getBoundingClientRect();
          const cells = [...r.querySelectorAll<HTMLElement>("[data-testid=multikill-kind], [data-testid=multikill-figure]")];
          const figure = (c: HTMLElement) => {
            // The words drawn: a figure's or a count's own text, a reason's short word (the read-out words sit in a 1px clipped box,
            // whose text still lays out at its full width: a range over it would measure it).
            const node = c.querySelector("[data-testid=multikill-kind-value], [data-testid=multikill-figure-value], [data-testid=multikill-figure-reason] > [aria-hidden]") ?? c;
            const range = document.createRange();
            range.selectNodeContents(node.querySelector(".sr-only") ? node.firstChild! : node);
            return range.getBoundingClientRect();
          };
          const kinds = [...r.querySelectorAll<HTMLElement>("[data-testid=multikill-kind]")];
          const value = (k: string) => Number(r.querySelector(`[data-testid=multikill-kind][data-kind=${k}] [data-testid=multikill-kind-value]`)?.textContent?.replace(/,/g, "") ?? -1);
          return {
            drawn: kinds.filter((k) => k.getBoundingClientRect().width > 0).length,
            sum: ["double", "triple", "quadra", "penta"].reduce((a, k) => a + value(k), 0),
            total: value("total"),
            clipped: cells.filter((c) => figure(c).width > c.getBoundingClientRect().width + 0.5).map((c) => c.dataset.testid + (c.dataset.kind ? `:${c.dataset.kind}` : "")),
            overlaps: cells.slice(1).filter((c, i) => c.getBoundingClientRect().left < cells[i]!.getBoundingClientRect().right - 0.5).length,
            inside: box.left >= board.left - 0.5 && box.right <= board.right + 0.5,
            name: (() => {
              const n = r.querySelector("[data-testid=card-name]")!.getBoundingClientRect();
              return n.right <= box.right + 0.5 && n.left >= box.left - 0.5;
            })(),
          };
        });
        return { heads, rows, over: document.documentElement.scrollHeight - document.documentElement.clientHeight };
      });
      expect(facts.heads, `${at}: the columns`).toEqual(["#", "Player", "Double", "Triple", "Quadra", "Penta", "Total", "Extra"]);
      expect(facts.rows.length, `${at}: rows drawn`).toBeGreaterThan(0);
      for (const [i, r] of facts.rows.entries()) {
        expect(r.drawn, `${at}: row ${i + 1} draws its four kinds and Total`).toBe(5);
        expect(r.sum, `${at}: row ${i + 1}: Double + Triple + Quadra + Penta = Total`).toBe(r.total);
        expect(r.clipped, `${at}: row ${i + 1}: every figure whole in its cell`).toEqual([]);
        expect(r.overlaps, `${at}: row ${i + 1}: no column over the next`).toBe(0);
        expect(r.inside && r.name, `${at}: row ${i + 1} and its name inside the board`).toBe(true);
      }
      expect(facts.over, `${at}: the page on one screen`).toBeLessThanOrEqual(0);
    }
  }
});

test("the Peek at the floor: its player's pool in pages that hold each champion once, nothing in the panel scrolling", async ({ page }) => {
  const id = await demoPlayerId(page);
  await openAt(page, `/players?player=${id}`, FLOOR, "expanded");
  const panel = page.getByTestId("player-peek");
  await expect(panel.getByTestId("pool-list")).toBeVisible();
  expect(await panel.evaluate((p) => [...p.querySelectorAll<HTMLElement>("*")].filter((el) => /(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1).length)).toBe(0);
  const count = Number((await panel.locator("#detail-pool").innerText()).match(/·\s*(\d+)/)?.[1]);
  const walk = await walkPages(page, "peek-pool", "peek-pool-next", () => panel.locator("[data-testid=pool-list] [data-ws-row]").evaluateAll((els) => els.map((e) => e.getAttribute("data-row-key") ?? "")));
  expectEveryRecord(walk, count, "the Peek's pool");
});

test("outside the workspace (a short window) these pages are the flow: no workspace, no footer", async ({ page }) => {
  const id = await demoPlayerId(page);
  for (const path of [`/players/${id}`, "/players", "/leaderboards"]) await flowUnchanged(page, path);
});
