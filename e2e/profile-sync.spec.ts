import { expect, test, type Browser, type Page } from "./test";
import { onRoster, rosterEntry } from "./member-account";

/*
  A player's card identity (artwork, accent) must look the same everywhere, for every viewer,
  without waiting. The case that used to fail: a teammate who had already opened a profile came
  back to it after the player changed their card, and the header still showed the old artwork
  (Next.js reuses a visited profile's layout; the header now follows each freshly served tab).
  Each viewer is its own browser context, as two people on two computers are.
*/

test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "runs once, on the desktop project"));

async function viewer(browser: Browser, baseURL: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addCookies([{ name: "uniiverse_view", value: "player", url: baseURL }]);
  return context.newPage();
}

const headerArt = (page: Page) => page.getByTestId("profile-header").getAttribute("data-art-champion");

/** Opens the Studio's Artwork section and its champion grid (Change, beside the chosen champion). */
async function openArtworkPicker(page: Page) {
  await page.getByTestId("studio-tab-artwork").click();
  await page.getByTestId("artwork-change-champion").click();
  await expect(page.getByRole("dialog").locator("button[data-champion]").first()).toBeVisible();
}

test("a changed card shows on Team, Players and the profile for someone who had the profile open before", async ({ browser, baseURL }) => {
  const watcher = await viewer(browser, baseURL!);
  const editor = await viewer(browser, baseURL!);

  // The watcher opens a teammate's profile (one with a champion pool), then goes back to the directory.
  await watcher.goto("/players");
  // On a desktop window the roster is paged (A to Z), and the accounts earlier specs made can put a player past the first page.
  const card = await rosterEntry(watcher, "Demo Mid");
  const href = (await card.getAttribute("href"))!;
  await card.click();
  await watcher.waitForURL((u) => u.pathname === href);
  await expect(watcher.getByTestId("profile-header")).toBeVisible();
  const before = await headerArt(watcher);
  await watcher.goto("/players");

  // Someone changes that player's card (another browser).
  await editor.goto(href);
  await editor.getByTestId("customise-card").click();
  const dialog = editor.getByRole("dialog");
  await openArtworkPicker(editor);
  const picked = await dialog.locator("button[data-champion]").evaluateAll((els, cur) => els.map((e) => e.getAttribute("data-champion")).find((id) => id && id !== cur)!, before);
  await dialog.locator(`button[data-champion='${picked}']`).first().click();
  await editor.getByTestId("save-card-style").click();
  await expect(dialog).toBeHidden();
  await expect(editor.getByTestId("profile-header")).toHaveAttribute("data-art-champion", picked);

  // The watcher sees it on the directory card and on the profile, without reloading.
  await (await onRoster(watcher, watcher.locator(`main a[href='${href}']`).filter({ visible: true }).first())).click();
  await watcher.waitForURL((u) => u.pathname === href);
  await expect(watcher.getByTestId("profile-header")).toHaveAttribute("data-art-champion", picked);

  // And on Team, when that player is in the lineup.
  await watcher.goto("/team");
  const teamCard = watcher.locator(`[data-player-id='${href.split("/").pop()}']`);
  if (await teamCard.count()) await expect(teamCard.locator("[data-art-layer]").first()).toHaveAttribute("data-art", new RegExp(`^${picked}:`));

  // A second change right away: the newest one wins everywhere.
  await editor.getByTestId("customise-card").click();
  await openArtworkPicker(editor);
  const again = await dialog.locator("button[data-champion]").evaluateAll((els, cur) => els.map((e) => e.getAttribute("data-champion")).find((id) => id && id !== cur)!, picked);
  await dialog.locator(`button[data-champion='${again}']`).first().click();
  await editor.getByTestId("save-card-style").click();
  await expect(editor.getByTestId("profile-header")).toHaveAttribute("data-art-champion", again);
  await watcher.goto("/players");
  await (await onRoster(watcher, watcher.locator(`main a[href='${href}']`).filter({ visible: true }).first())).click();
  await watcher.waitForURL((u) => u.pathname === href);
  await expect(watcher.getByTestId("profile-header")).toHaveAttribute("data-art-champion", again);

  // A change of colours reaches the frame's light too (the player's colours behind the banner),
  // for the watcher who had the profile open before: the frame follows the synced identity.
  await editor.getByTestId("customise-card").click();
  await editor.getByTestId("preset-crimson").click();
  await editor.getByTestId("save-card-style").click();
  await expect(dialog).toBeHidden();
  await watcher.goto("/players");
  await (await onRoster(watcher, watcher.locator(`main a[href='${href}']`).filter({ visible: true }).first())).click();
  await watcher.waitForURL((u) => u.pathname === href);
  // Crimson's primary (#f05a6e) inside the light's colour-mix, written as the browser writes a
  // computed colour-mix (a probe element gives the exact form, whatever the browser's syntax).
  const crimson = await watcher.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.color = "color-mix(in srgb, #f05a6e 16%, transparent)";
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  });
  await expect.poll(() => watcher.getByTestId("player-profile").evaluate((el) => getComputedStyle(el).backgroundImage), { message: "the frame's light carries the new colours" }).toContain(crimson);
  // Back to the standard colours for the tests that follow (the artwork stays, as before).
  await editor.getByTestId("customise-card").click();
  await editor.getByTestId("preset-uniiverse").click();
  await editor.getByTestId("save-card-style").click();
  await expect(dialog).toBeHidden();

  await watcher.context().close();
  await editor.context().close();
});
