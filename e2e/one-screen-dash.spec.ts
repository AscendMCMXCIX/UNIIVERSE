import { expect, test, type Page } from "./test";
import { FLOOR, OWNER_CONFIGS, cfg, demoPlayerId, expectEveryRecord, fits, flowUnchanged, openAt, region, resizeTo, settled, walkPages, withWideText } from "./workspace";
import { createMember } from "./member-account";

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

test("Leaderboards at the floor: a multikill score's breakdown opens whole, its body not scrolling", async ({ page }) => {
  await openAt(page, "/leaderboards", FLOOR, "expanded");
  await page.getByTestId("multikill-score-open").first().click();
  await expect(page.getByTestId("multikill-breakdown")).toBeVisible();
  const scroll = await page.getByTestId("multikill-breakdown").evaluate((p) => [...p.querySelectorAll<HTMLElement>("*")].filter((el) => /(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1).map((el) => el.scrollHeight - el.clientHeight));
  expect(scroll).toEqual([]);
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
