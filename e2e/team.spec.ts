import { expect, test, type Locator } from "./test";
import { onRoster } from "./member-account";

/*
  Team Overview: the card shows the role the player holds in the lineup, with Main Role when that
  is their Primary Role and Off Role otherwise (never their preferred role), Support shows average vision where
  other roles show CS/min, and the Players directory previews the Primary Role only.
*/

test.beforeEach(async ({ context, baseURL }, info) => {
  test.skip(info.project.name !== "desktop", "runs once, on the desktop project");
  await context.addCookies([{ name: "uniiverse_view", value: "player", url: baseURL! }]);
});

test("Support shows average vision instead of CS/min; the other roles keep CS/min", async ({ page }) => {
  await page.goto("/team");
  const support = page.getByTestId("lineup-row-SUPPORT");
  await expect(support.getByTestId("assigned-role")).toHaveText(/Support/i);
  await expect(support.getByTestId("card-vision")).toBeVisible();
  await expect(support.getByTestId("card-cs")).toHaveCount(0);
  for (const role of ["TOP", "JUNGLE", "MID", "ADC"]) {
    await expect(page.getByTestId(`lineup-row-${role}`).getByTestId("card-cs")).toBeVisible();
    await expect(page.getByTestId(`lineup-row-${role}`).getByTestId("card-vision")).toHaveCount(0);
  }
  // Every assigned player carries exactly one badge: Main Role in their Primary Role, else Off Role
  // (other tests share the demo roster and may have changed someone's roles, so the expectation
  // comes from the card itself).
  for (const role of ["TOP", "JUNGLE", "MID", "ADC", "SUPPORT"]) {
    const card = page.getByTestId(`lineup-row-${role}`);
    if (!(await card.getAttribute("data-player-id"))) continue;
    const off = (await card.getAttribute("data-off-role")) === "true";
    await expect(card.getByTestId("off-role-badge")).toHaveCount(off ? 1 : 0);
    await expect(card.getByTestId("main-role-badge")).toHaveCount(off ? 0 : 1);
    await expect(card.getByTestId("card-fit").locator("[data-status]")).toHaveCount(1);
  }
});

test("a player put in a role that is not their Primary Role shows Off Role, not their preference", async ({ page }) => {
  await page.goto("/team");
  await page.getByTestId("edit-lineup").click();
  const labels: Record<string, string> = { TOP: "Top", JUNGLE: "Jungle", MID: "Mid", ADC: "Bottom", SUPPORT: "Support" };
  // Moving a player who already holds another place empties that place: note the whole lineup so
  // it can be put back exactly (later tests share this demo roster).
  const lineupBefore: Record<string, { id: string | null; name: string | null }> = {};
  for (const role of Object.keys(labels)) {
    const card = page.getByTestId(`lineup-row-${role}`);
    lineupBefore[role] = { id: await card.getAttribute("data-player-id"), name: await card.getAttribute("data-player-name") };
  }
  // A choice in a role's sheet changes nothing until it is saved.
  const choose = async (role: string, option: Locator) => {
    await option.click();
    await page.getByTestId(`lineup-sheet-${role}`).getByTestId("lineup-sheet-save").click();
    await expect(page.getByTestId(`lineup-sheet-${role}`)).toBeHidden();
  };
  const restoreLineup = async () => {
    for (const [role, label] of Object.entries(labels)) {
      const before = lineupBefore[role]!;
      const card = page.getByTestId(`lineup-row-${role}`);
      if (!before.id || (await card.getAttribute("data-player-id")) === before.id) continue;
      await page.getByRole("button", { name: new RegExp(`^(Change|Assign) ${label} player$`) }).click();
      await choose(role, page.getByTestId(`lineup-sheet-${role}`).locator(`[data-testid="lineup-option"][data-player-name="${before.name}"]`));
      await expect(card).toHaveAttribute("data-player-id", before.id);
    }
  };
  for (const [role, label] of Object.entries(labels)) {
    const card = page.getByTestId(`lineup-row-${role}`);
    const original = await card.getAttribute("data-player-id");
    const open = async () => {
      await page.getByRole("button", { name: `Change ${label} player` }).click();
      const sheet = page.getByTestId(`lineup-sheet-${role}`);
      await expect(sheet).toBeVisible();
      return sheet;
    };
    let sheet = await open();
    const candidate = sheet.getByTestId("lineup-option").filter({ hasText: /off role|out of role/ }).first();
    if ((await candidate.count()) === 0) {
      await page.keyboard.press("Escape");
      await expect(sheet).toBeHidden();
      continue;
    }
    await choose(role, candidate);
    await expect(card.getByTestId("off-role-badge")).toBeVisible();
    await expect(card.getByTestId("main-role-badge")).toHaveCount(0);
    await expect(card.getByTestId("assigned-role")).toHaveText(new RegExp(label, "i"));
    await expect(card.getByTestId("card-fit")).not.toContainText(/prefers|Primary Role/);
    // Put the original player back.
    sheet = await open();
    await choose(role, sheet.getByTestId("lineup-option").filter({ hasText: /primary role/ }).first());
    await expect(card).toHaveAttribute("data-player-id", original!);
    await expect(card.getByTestId("off-role-badge")).toHaveCount(0);
    await expect(card.getByTestId("main-role-badge")).toBeVisible();
    await restoreLineup();
    return;
  }
  test.skip(true, "the demo roster has nobody who lists a lineup role as an Off Role");
});

test("a role's sheet works from the keyboard: one tab stop, arrow keys move the choice, Cancel keeps the lineup", async ({ page }) => {
  await page.goto("/team");
  await page.getByTestId("edit-lineup").click();
  const card = page.getByTestId("lineup-row-TOP");
  const before = await card.getAttribute("data-player-id");
  await page.getByRole("button", { name: "Change Top player" }).click();
  const sheet = page.getByTestId("lineup-sheet-TOP");
  await expect(sheet).toBeVisible();
  // The group is one stop in the tab order: the current choice.
  expect(await sheet.getByRole("radio").evaluateAll((els) => els.filter((e) => (e as HTMLElement).tabIndex === 0).length)).toBe(1);
  const current = sheet.getByRole("radio", { checked: true });
  await expect(current).toHaveAttribute("tabindex", "0");
  const was = await current.getAttribute("data-player-name");
  await current.focus();
  await page.keyboard.press("ArrowDown");
  const next = sheet.getByRole("radio", { checked: true });
  await expect(next).toBeFocused();
  expect(await next.getAttribute("data-player-name")).not.toBe(was);
  await page.keyboard.press("ArrowUp");
  await expect(sheet.getByRole("radio", { checked: true })).toHaveAttribute("data-player-name", was!);
  // Nothing is saved until Save: Cancel leaves the lineup as it was.
  await page.keyboard.press("ArrowDown");
  await sheet.getByTestId("lineup-sheet-cancel").click();
  await expect(sheet).toBeHidden();
  await expect(card).toHaveAttribute("data-player-id", before!);
});

test("the Players directory previews only the Primary Role's champions", async ({ page }) => {
  await page.goto("/players");
  // On a desktop window the roster is paged (A to Z), and the accounts earlier specs made can put a player past the first page.
  const card = await onRoster(page, page.locator("main [data-testid='player-card-item'][data-player-name='Demo Top']"));
  // The row's pool is the Primary Role's (no role chosen in the filters), named after it.
  const pool = card.getByTestId("directory-pool");
  await expect(pool).toHaveAccessibleName("Top champions");
  const primaryCount = Number(await pool.getAttribute("data-pool-size"));
  expect(primaryCount).toBeGreaterThan(0);
  // As many whole portraits as the row holds, and the rest counted: together, the whole pool.
  const shown = await pool.locator("[data-testid=pool-portrait]:visible").evaluateAll((els) => els.map((e) => e.getAttribute("data-champion")));
  const counted = await pool.locator("[data-testid=directory-pool-more]:visible").allTextContents();
  expect(shown.length).toBeGreaterThan(0);
  expect(shown.length + Number(/\+(\d+)/.exec(counted[0] ?? "")?.[1] ?? 0)).toBe(primaryCount);
  // The full profile still has every role: the Primary Role's pool matches, Off Roles are there too,
  // and the row's portraits are the profile's first champions of that pool, in its order.
  await card.getByTestId("player-card").click();
  const items = page.getByTestId("primary-pool-list").getByTestId("pool-item");
  await expect(items).toHaveCount(primaryCount);
  expect(await items.evaluateAll((els, n) => els.slice(0, n).map((e) => e.getAttribute("data-champion")), shown.length)).toEqual(shown);
});

test("the player window never cuts a pool champion's name, whatever the row holds (a mastery note, no games), on phones too", async ({ page }) => {
  await page.goto("/team");
  await expect(page.getByTestId("lineup-overview")).toHaveAttribute("data-ready", "true");
  await page.getByTestId("lineup-row-TOP").getByTestId("open-player-detail").click();
  const panel = page.getByTestId("player-detail");
  await expect(panel).toBeVisible();
  const rows = panel.getByTestId("pool-champion");
  await expect(rows.first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const names = await rows.evaluateAll((els) =>
    els.map((el) => {
      const name = el.querySelector<HTMLElement>("[data-testid=pool-champion-name]")!;
      // The phone's figure block is not drawn from sm up (the figures take their columns): an undrawn note has no box to check.
      const stats = el.querySelector<HTMLElement>("[data-testid=pool-champion-stats]");
      const drawn = stats && stats.getClientRects().length > 0 ? stats.getBoundingClientRect() : null;
      const row = el.getBoundingClientRect();
      return { name: name.textContent, cut: name.scrollWidth > name.clientWidth + 1, note: stats?.textContent ?? "", inside: !drawn || (drawn.right <= row.right + 0.5 && drawn.left >= row.left - 0.5) };
    }),
  );
  // The demo Top pool holds champions with mastery and no games this season: the longest note a row can carry.
  expect(names.some((n) => /no games this season/.test(n.note)), "a row with the mastery note").toBe(true);
  expect(names.filter((n) => n.cut).map((n) => n.name), "every name whole").toEqual([]);
  expect(names.filter((n) => !n.inside).map((n) => n.name), "every note inside its row").toEqual([]);
});

test("a card with the standard look brightens its edge while pointed at", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "hover needs a pointer");
  await page.goto("/team");
  // Jungle: no browser test changes this card's look, so its border is the standard, subtle one.
  const card = page.getByTestId("lineup-row-JUNGLE");
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute("data-frame", "none");
  const before = await card.evaluate((el) => getComputedStyle(el).borderTopColor);
  await card.hover();
  await expect.poll(() => card.evaluate((el) => getComputedStyle(el).borderTopColor), { message: "the edge answers the pointer" }).not.toBe(before);
});
