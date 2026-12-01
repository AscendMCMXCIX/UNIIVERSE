import { expect, test, type Locator, type Page } from "./test";
import { pick, valueOf } from "./select";
import { closeFilterSheet, openFilterBar } from "./filters";
import { memberContext, rosterEntry } from "./member-account";

/*
  Smoke tests for the responsive layout. Each project (phone 375, tablet 768, desktop 1440) runs
  every test; the app runs in local open mode with the demo roster, so there is no sign-in step.
*/

const ROUTES = ["/team", "/players", "/me", "/matches", "/settings", "/overview", "/overview/champions", "/overview/accounts", "/overview/matches"];

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, "page wider than the viewport").toBeLessThanOrEqual(1);
}

// The automatic local owner has no player profile, so it would open in Admin Mode; these tests
// cover the player screens, so they start in Player View (the admin-mode test switches itself).
test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([{ name: "uniiverse_view", value: "player", url: baseURL! }]);
});

function isPhone(page: Page): boolean {
  return (page.viewportSize()?.width ?? 1440) < 768;
}

/** A profile section's short name on a phone, where the four ride in the top bar (docs/MOBILE.md). */
const PHONE_SECTION: Record<string, string> = { "All Champions": "Champions", "Match History": "History", "Riot Accounts": "Accounts" };

/** Opens a profile section: the tab bar under the profile card; on phones, the sections in the top bar. */
async function openProfileSection(page: Page, label: string) {
  if (isPhone(page)) await page.getByTestId("profile-chrome-tabs").getByRole("link", { name: PHONE_SECTION[label] ?? label }).click();
  else await page.getByTestId("profile-tabs").getByRole("link", { name: label }).click();
}

/** A player in the Players directory: their row on a phone, their card from sm up; drawn (rosterEntry: the roster is paged on a desktop window). */
const playerLink = (page: Page, name: string) => rosterEntry(page, name);

test.describe("pages", () => {
  for (const route of ROUTES) {
    test(`${route} fits the viewport`, async ({ page }) => {
      await page.goto(route);
      await page.waitForLoadState("networkidle");
      await expectNoHorizontalOverflow(page);
      await expect(page.locator("main h1, main h2").first()).toBeVisible();
    });
  }
});

test("navigation is usable", async ({ page }) => {
  await page.goto("/team");
  if (isPhone(page)) {
    // Bottom tab bar on phones: the sidebar's four destinations, the current one lit, Team's sections
    // under the top bar (docs/MOBILE.md; e2e/mobile-nav.spec.ts checks the rest of the phone frame).
    const tabs = page.getByTestId("phone-tabbar").locator("a");
    await expect(tabs).toHaveText(["My Profile", "Team", "Champions", "Resources"]);
    await expect(page.getByTestId("phone-tabbar").getByTestId("tab-team")).toHaveAttribute("aria-current", "page");
    await page.getByTestId("team-chrome-tab-matches").click();
    await expect(page).toHaveURL(/\/matches$/);
    await expect(page.getByTestId("team-chrome-tab-matches")).toHaveAttribute("aria-current", "page");
    await page.getByTestId("phone-tabbar").getByTestId("tab-lookup").click();
    await expect(page).toHaveURL(/\/lookup$/);
    await expect(page.getByTestId("phone-tabbar").getByTestId("tab-lookup")).toHaveAttribute("aria-current", "page");
    // The account screen behind the avatar holds the rest; no menu drawer anywhere.
    await expect(page.getByTestId("menu-button")).toHaveCount(0);
    await page.getByTestId("account-sheet-button").click();
    const sheet = page.getByTestId("account-sheet");
    await expect(sheet).toBeVisible();
    await sheet.getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(sheet).toBeHidden();
  } else if ((page.viewportSize()?.width ?? 0) < 1024) {
    // A tablet: the destinations in the top bar, one tap each (no drawer), Team marked on its pages;
    // Team's sections are the pinned tabs in the page.
    const nav = page.getByRole("navigation", { name: "Primary" });
    await expect(nav).toHaveCount(1);
    await expect(nav.getByRole("link")).toHaveText(["My Profile", "Team", "Champions", "Resources"]);
    await expect(nav.getByRole("link", { name: "Team" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("menu-button")).toHaveCount(0);
    await nav.getByRole("link", { name: "Champions", exact: true }).click();
    await expect(page).toHaveURL(/\/lookup$/);
    await expect(nav.getByRole("link", { name: "Champions", exact: true })).toHaveAttribute("aria-current", "page");
    await nav.getByRole("link", { name: "Resources" }).click();
    await expect(page).toHaveURL(/\/resources$/);
    await expect(nav.getByRole("link", { name: "Resources" })).toHaveAttribute("aria-current", "page");
    await nav.getByRole("link", { name: "My Profile" }).click();
    await expect(page).toHaveURL(/\/overview$/);
    // The avatar menu holds the account's items: Settings among them.
    await page.getByTestId("mobile-topbar").getByTestId("account-menu-button").click();
    await page.getByTestId("account-menu").getByRole("menuitem", { name: "Settings" }).click();
    await expect(page).toHaveURL(/\/settings$/);
  } else {
    const aside = page.locator("aside");
    await expect(aside).toBeVisible();
    // Team: one entry (its sections are the tabs at the top of its pages); My Profile: one link
    // (its sections are the bar under the profile card); Champion Intel and Resources: entries of their
    // own below Team, one page each.
    const team = aside.getByTestId("nav-team");
    await expect(team).toHaveAttribute("href", "/team");
    await expect(team).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("team-tabs").getByRole("link")).toHaveText(["Overview", "Players", "Leaderboards", "Matches"]);
    await expect(aside.getByTestId("nav-lookup")).toHaveAttribute("href", "/lookup");
    await expect(aside.getByTestId("nav-resources")).toHaveAttribute("href", "/resources");
    await expect(aside.getByTestId("nav-clash")).toHaveCount(0);
    await expect(aside.getByRole("link", { name: "My Profile" })).toHaveAttribute("href", "/overview");
    await page.getByTestId("team-tab-matches").click();
    await expect(page).toHaveURL(/\/matches$/);
    await expect(team).toHaveAttribute("aria-current", "page");
    // The account menu on your avatar holds Settings and Sign out only.
    await aside.getByTestId("account-menu-button").click();
    const menu = page.getByTestId("account-menu");
    await expect(menu.getByRole("menuitem", { name: "My Profile" })).toHaveCount(0);
    await expect(menu.getByRole("menuitem", { name: "Riot Accounts" })).toHaveCount(0);
    await menu.getByRole("menuitem", { name: "Settings" }).click();
    await expect(page).toHaveURL(/\/settings$/);
    // The collapse control sits under the logo and is remembered across pages.
    await aside.getByTestId("sidebar-toggle").click();
    await expect(aside).toHaveAttribute("data-collapsed", "true");
    await page.goto("/players");
    await expect(page.locator("aside")).toHaveAttribute("data-collapsed", "true");
    // Collapsed, only the icon column is visible (and clickable): press the icon.
    await page.locator("aside").getByTestId("sidebar-toggle").click({ position: { x: 24, y: 16 } });
    await expect(page.locator("aside")).toHaveAttribute("data-collapsed", "false");
  }
});

test("touch targets and inputs are phone-sized", async ({ page }) => {
  test.skip(!isPhone(page), "phone only");
  await page.goto("/team");
  const button = page.getByTestId("edit-lineup");
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  await page.goto("/settings");
  const fontSize = await page.locator("#current").evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(fontSize, "16px inputs stop iOS zooming").toBeGreaterThanOrEqual(16);
});

/** Where Settings' Sign out ends, against the first screen: above the phone's tab bar where it shows, else the window's foot. */
async function signOutOnFirstScreen(page: Page) {
  const signOut = page.getByTestId("settings-sign-out").filter({ visible: true });
  await expect(signOut).toHaveCount(1);
  const bar = page.getByTestId("phone-tabbar");
  const firstScreen = (await bar.isVisible()) ? (await bar.boundingBox())!.y : page.viewportSize()!.height;
  const box = (await signOut.boundingBox())!;
  return { bottom: box.y + box.height, firstScreen };
}

/** The account card's controls in the order Tab reaches them, each with where it is drawn. */
async function cardTabOrder(page: Page) {
  const card = page.getByTestId("settings-account");
  // Start from the page's heading, just before the card, so Tab enters it at its first control.
  await page.locator("main h1").evaluate((h) => {
    h.setAttribute("tabindex", "-1");
    (h as HTMLElement).focus();
  });
  const order: { name: string; top: number; left: number }[] = [];
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press("Tab");
    const at = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      const inCard = !!el?.closest("[data-testid=settings-account]");
      const r = el?.getBoundingClientRect();
      return inCard && r ? { name: (el!.getAttribute("aria-label") ?? el!.textContent ?? "").trim(), top: r.top + scrollY, left: r.left } : null;
    });
    if (!at) {
      if (order.length) break;
      continue;
    }
    order.push(at);
  }
  await expect(card).toBeVisible();
  return order;
}

/** True when each control is drawn after the one before it: lower down, or on the same line further right. */
const readsInOrder = (order: { top: number; left: number }[]) => order.every((c, i) => i === 0 || c.top > order[i - 1]!.top + 2 || (Math.abs(c.top - order[i - 1]!.top) <= 2 && c.left > order[i - 1]!.left));

test("Settings: the account card leads, drawn in the order it is read, with Sign out on the first screen and each field's Save on its row", async ({ page }, info) => {
  // The flow this test holds: on the desktop project a window under 41rem tall, outside the one-screen workspace (a desktop
  // window of 41rem or more shows one section at a time: e2e/settings-workspace.spec.ts).
  if (info.project.name === "desktop") await page.setViewportSize({ width: 1440, height: 640 });
  await page.goto("/settings");
  const card = page.getByTestId("settings-account");
  await expect(card).toBeVisible();
  // Sign out is on the first screen.
  const first = await signOutOnFirstScreen(page);
  expect(first.bottom, "Sign out on the first screen").toBeLessThanOrEqual(first.firstScreen);
  // Who you are: the name, @username and a neutral role badge; the picture's control named in full.
  await expect(card.getByTestId("settings-name")).not.toBeEmpty();
  await expect(card.getByTestId("settings-username")).toHaveText(/^@\S/);
  await expect(card.getByTestId("settings-role")).toHaveText("Owner");
  expect(await card.getByTestId("settings-role").locator("span").first().getAttribute("class")).toContain("bg-surface-2");
  // "Add a picture" without one; with one (an earlier spec on this server may have saved it) "Change
  // picture" and "Remove picture".
  const picture = card.getByRole("button", { name: /^(Add a picture|Change picture)$/ });
  await expect(picture).toBeVisible();
  const hasPicture = (await card.getByRole("button", { name: "Change picture", exact: true }).count()) > 0;
  await expect(card.getByRole("button", { name: "Remove picture", exact: true })).toHaveCount(hasPicture ? 1 : 0);
  // Each field and its Save share one row: 44px on a phone and on a touch screen.
  for (const [form, label, save] of [
    ["display-name-form", "Display name", "Save display name"],
    ["username-form", "Username", "Save username"],
  ] as const) {
    const scope = page.getByTestId(form);
    const field = (await scope.getByLabel(label, { exact: true }).boundingBox())!;
    const button = (await scope.getByRole("button", { name: save }).boundingBox())!;
    expect(Math.abs(field.y - button.y), `${label}: the field and its Save on one row`).toBeLessThanOrEqual(1);
    if (info.project.name !== "desktop") {
      expect(field.height).toBe(44);
      expect(button.height).toBe(44);
    }
  }
  // The password form is always shown, stacked like the other sections.
  await expect(page.locator("#current")).toBeVisible();
  // The index: Leaderboards' SectionIndex, a link per section.
  const index = page.getByTestId("settings-index");
  // S8a's "On this device" is a section of its own (Release 7).
  await expect(index.getByRole("link")).toHaveText(["Name", "Password", "This device"]);
  await expect(index.getByRole("link", { name: "Password" })).toHaveAttribute("href", "#password");
  await expect(index.getByRole("link", { name: "This device" })).toHaveAttribute("href", "#device");
  await expect(index.getByTestId("settings-index-link")).toHaveCount(3);
  // Read in the order it is drawn: Tab moves down the card, and along each line.
  const order = await cardTabOrder(page);
  expect(order.length, "the card's controls").toBeGreaterThanOrEqual(5);
  expect(readsInOrder(order), JSON.stringify(order)).toBe(true);
  await page.evaluate(() => window.scrollTo(0, 0));
  const identity = (await card.getByTestId("account-card-identity").boundingBox())!;
  const avatar = (await card.getByTestId("account-card-identity").locator("xpath=preceding-sibling::*[1]").boundingBox())!;
  const links = index.getByRole("link");
  if (isPhone(page)) {
    // A phone: the card above the sections; who you are beside the picture, its quiet links right under it.
    expect((await card.boundingBox())!.y + (await card.boundingBox())!.height).toBeLessThanOrEqual((await page.locator("#name").boundingBox())!.y);
    expect(identity.x, "who you are beside the picture").toBeGreaterThanOrEqual(avatar.x + avatar.width);
    const quiet = card.getByTestId("settings-actions").filter({ visible: true });
    expect((await quiet.boundingBox())!.y).toBeLessThan((await picture.boundingBox())!.y);
    // The index as a row of words (chips until Release 17, whose brief §9 retired boxed choices): 44px on a touch screen, no
    // edge, no dots between them, and the section being read (the first, at the top) underlined on screen as a view's tab is.
    for (const link of await links.all()) {
      expect((await link.boundingBox())!.height, "an entry, 44px").toBe(44);
      expect(await link.evaluate((el) => getComputedStyle(el).borderTopWidth), "no edge round an entry").toBe("0px");
    }
    await expect(index.locator("span[aria-hidden]").filter({ visible: true }), "no dots between the entries").toHaveCount(0);
    await expect(links.first()).toHaveAttribute("aria-current", "location");
    const underline = (link: Locator) => link.evaluate((el) => getComputedStyle(el, "::after").opacity);
    expect(await underline(links.first()), "the section being read underlined").toBe("1");
    expect(await underline(links.last()), "the others not").toBe("0");
    // A link of the index jumps to its section through the router's history: under the top bar, and
    // Back from the next page comes back to it. Room under the last section, so the jump can land it
    // at the top.
    await page.addStyleTag({ content: "main { padding-bottom: 100vh !important; }" });
    await index.getByRole("link", { name: "Password" }).tap();
    await expect(page).toHaveURL(/\/settings#password$/);
    // Under the top bar as it is once the page and the bar are at rest. This project's phone is under
    // 700px tall, where the bar's first row slides away as the page goes down (docs/MOBILE.md, "The
    // frame slides away"; on Settings that row is the whole bar): the jump lands the section under
    // the bar as it will be, so a box read as the address changes is the bar it is leaving, and the
    // section sat 44px "above" that (a reading two moments apart, 250ms, the bar's slide being 200ms).
    const topBar = page.getByTestId("mobile-topbar");
    const underBar = () => page.evaluate(() => Math.round(document.getElementById("password")!.getBoundingClientRect().top - document.querySelector("[data-testid=mobile-topbar]")!.getBoundingClientRect().bottom));
    const atRest = async () => {
      const before = await underBar();
      await page.waitForTimeout(250);
      const moving = await topBar.evaluate((b) => b.getAnimations({ subtree: true }).length > 0);
      return !moving && before === (await underBar()) ? before : null;
    };
    await expect.poll(atRest).not.toBeNull();
    const landed = await underBar();
    expect(landed, "the section 6–10px under the top bar at rest").toBeGreaterThanOrEqual(6);
    expect(landed, "the section 6–10px under the top bar at rest").toBeLessThanOrEqual(10);
    await expect(page.locator("#password")).toBeFocused();
    await page.getByTestId("settings-privacy-link").click();
    await expect(page).toHaveURL(/\/privacy$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/settings#password$/);
    await expect(page.locator("main h1")).toHaveText("Settings");
  } else {
    // Wider: the card is a column of its own beside the sections, sticky under the bar; who you are
    // under the picture, the card's whole width; the index a list down the card (no chip borders).
    expect((await card.boundingBox())!.x + (await card.boundingBox())!.width).toBeLessThanOrEqual((await page.locator("#name").boundingBox())!.x);
    expect(await card.evaluate((el) => getComputedStyle(el).position)).toBe("sticky");
    expect(identity.y, "who you are under the picture").toBeGreaterThanOrEqual(avatar.y + avatar.height);
    expect(Math.abs(identity.x - avatar.x)).toBeLessThanOrEqual(1);
    expect(identity.width, "the card's whole width").toBeGreaterThan(avatar.width * 2);
    for (const link of await links.all()) expect(await link.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("0px");
    // Its actions are rows at its end, after the index.
    const rows = card.getByTestId("settings-actions").filter({ visible: true });
    expect((await rows.boundingBox())!.y).toBeGreaterThan((await index.boundingBox())!.y);
    // At the page's top the first section is the one marked (G3-5: Password, whose top was above the
    // window's upper third, was marked at 1440×900), underlined, with no filled box (below).
    await expect(links.first()).toHaveAttribute("aria-current", "location");
    await expect(links.nth(1)).not.toHaveAttribute("aria-current", "location");
    // A jump to a section marks it while it is at the window's top: Name, though Password's top is above the line there.
    await page.evaluate(() => window.scrollTo(0, 300));
    await links.first().click();
    await expect(links.first()).toHaveAttribute("aria-current", "location");
    if (info.project.name === "desktop") {
      // A tall window ends the page right under a section jumped to: it stays marked, not the last one (the end-of-page rule gives way).
      // Just under 80rem wide, outside the workspace (a desktop window from 80rem wide and 41rem tall shows one section at a time).
      const size = page.viewportSize()!;
      await page.setViewportSize({ width: 1270, height: 1200 });
      const password = index.locator("a[href='#password']");
      await password.click();
      await expect(password).toHaveAttribute("aria-current", "location");
      await page.setViewportSize(size);
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    // The list is text-led, as the phone's row is: the section being read underlined in the accent, no
    // filled entry (the brief's §9; a surface-3 box, the sidebar's look, until the Release 17 review).
    await expect(links.first()).toHaveAttribute("aria-current", "location");
    const look = (link: Locator) => link.evaluate((el) => ({ fill: getComputedStyle(el).backgroundColor, line: getComputedStyle(el, "::after").opacity }));
    await expect.poll(async () => (await look(links.first())).line, "the section being read underlined").toBe("1");
    for (const link of await links.all()) expect((await look(link)).fill, "no filled entry").toMatch(/^(transparent|rgba\(.*,\s*0\))$/);
    expect((await look(links.last())).line, "the others not underlined").toBe("0");
    // The words down the card at its column's start, each underline under its own words.
    const xs = await links.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)));
    expect(new Set(xs).size, "one column").toBe(1);
    // Current, New and Confirm password share one grid: Current ends where New does (G3-6: it overhung New by 35px).
    const [cur, next] = [(await page.locator("#current").boundingBox())!, (await page.locator("input[type=password]").nth(1).boundingBox())!];
    expect(Math.abs(cur.x + cur.width - (next.x + next.width)), "Current password ends with New").toBeLessThanOrEqual(1);
    if (info.project.name === "desktop") {
      // From xl the display name and the username stand side by side.
      expect(Math.abs((await page.getByTestId("username-form").boundingBox())!.y - (await page.getByTestId("display-name-form").boundingBox())!.y)).toBeLessThanOrEqual(1);
    }
  }
});

test("Settings in a window 480px tall or less (a phone held sideways) and on the smallest phone: Sign out on the first screen, the card read in order and not pinned", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the phone's sizes");
  for (const viewport of [
    { width: 734, height: 343 },
    { width: 863, height: 360 },
    { width: 320, height: 568 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto("/settings");
    const card = page.getByTestId("settings-account");
    await expect(card).toBeVisible();
    const where = `${viewport.width} × ${viewport.height}`;
    const first = await signOutOnFirstScreen(page);
    expect(first.bottom, `${where}: Sign out on the first screen`).toBeLessThanOrEqual(first.firstScreen);
    expect(await card.evaluate((el) => getComputedStyle(el).position), `${where}: not pinned`).not.toBe("sticky");
    await expect(page.locator("#current"), `${where}: the password form shown`).toBeVisible();
    for (const link of await page.getByTestId("settings-index").getByRole("link").all()) expect((await link.boundingBox())!.height, `${where}: the index as chips`).toBe(44);
    const order = await cardTabOrder(page);
    expect(readsInOrder(order), `${where}: ${JSON.stringify(order)}`).toBe(true);
  }
});

test("Settings for a member with Social links: the index marks the section being read as the page scrolls; on a 320px touch screen a tap just under a wrapped quiet link is still its own", async ({ browser, page: admin }, info) => {
  test.skip(info.project.name !== "desktop", "the card's index is a list from md; once is enough");
  // Under 41rem tall: the flow, whose index spies on the scroll (a desktop window of 41rem or more shows one section at a time).
  const { context, page } = await memberContext(browser, admin, { width: 1440, height: 640 }, { base: "Spy" });
  try {
    await page.goto("/settings");
    const index = page.getByTestId("settings-index");
    await expect(index.getByRole("link")).toHaveText(["Name", "Links", "Password", "This device"]);
    await expect(index.getByRole("link", { name: "Name" })).toHaveAttribute("aria-current", "location");
    // Links' top just past the upper third of the window, the page far from its end: Links is current.
    await page.evaluate(() => {
      const links = document.getElementById("links")!;
      window.scrollTo(0, links.getBoundingClientRect().top + scrollY - innerHeight / 3 + 20);
    });
    await expect(index.getByRole("link", { name: "Links" })).toHaveAttribute("aria-current", "location");
    expect(await page.evaluate(() => scrollY + innerHeight < document.documentElement.scrollHeight - 40)).toBe(true);
    await expect(index.getByRole("link", { name: "Name" })).not.toHaveAttribute("aria-current", "location");
    // At the page's end, the last section (S8a's This device).
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(index.getByRole("link", { name: "This device" })).toHaveAttribute("aria-current", "location");
    // On a 320px touch screen the quiet links wrap, Sign out under My Profile, the lines 12px apart:
    // Sign out's 44px touch area stops short of My Profile, so a tap on My Profile's lower edge, or
    // just under it, opens My Profile. (With the lines 4px apart, as before, Sign out's area lay over
    // My Profile's lower edge.)
    const phone = await browser.newContext({ storageState: await context.storageState(), viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });
    try {
      const small = await phone.newPage();
      await small.goto("/settings");
      const quiet = small.getByTestId("settings-actions").filter({ visible: true });
      const profile = (await quiet.getByRole("link", { name: "My Profile" }).boundingBox())!;
      const signOut = (await quiet.getByRole("button", { name: "Sign out" }).boundingBox())!;
      expect(signOut.y - (profile.y + profile.height), "Sign out wrapped under My Profile, 12px or more below it").toBeGreaterThanOrEqual(12);
      // Where both are drawn, one above the other.
      const x = Math.max(profile.x, signOut.x) + Math.min(profile.width, signOut.width) / 2;
      expect(x).toBeLessThan(Math.min(profile.x + profile.width, signOut.x + signOut.width));
      for (const below of [-1, 2]) {
        const hit = await small.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("a, button")?.textContent?.trim() ?? null, { x, y: profile.y + profile.height + below });
        expect(hit, `a tap ${below}px from My Profile's lower edge`).toBe("My Profile");
      }
    } finally {
      await phone.close();
    }
  } finally {
    await context.close();
  }
});

test("team cards: compact by default, the whole pool in a detail panel that never moves the lineup, equal heights, lineup editing behind one button", async ({ page }) => {
  await page.goto("/team");
  const cards = page.locator("[data-testid^=lineup-row-]");
  await expect(cards).toHaveCount(5);
  for (let i = 0; i < 5; i++) {
    const card = cards.nth(i);
    // Compact: a few champions as portraits and the pool size, never the full list on the card.
    await expect(card.getByTestId("pool-preview")).toBeVisible();
    await expect(card.getByTestId("pool-champion")).toHaveCount(0);
    // No scrolling area inside a card.
    expect(await card.evaluate((el) => [...el.querySelectorAll("*")].some((n) => n.scrollHeight > n.clientHeight + 1 && ["auto", "scroll"].includes(getComputedStyle(n).overflowY)))).toBe(false);
  }
  // The detail panel: the whole pool for the role, over the page; the lineup does not move.
  const mid = page.getByTestId("lineup-row-MID");
  const poolSize = Number(await mid.getAttribute("data-pool-size"));
  await mid.getByTestId("open-player-detail").scrollIntoViewIfNeeded();
  const before = await page.getByTestId("lineup-overview").boundingBox();
  await mid.getByTestId("open-player-detail").click();
  const panel = page.getByTestId("player-detail");
  await expect(panel).toBeVisible();
  // The whole pool: every row, or (the docked panel in the one-screen workspace, docs/RESPONSIVE.md, "The Peek") its pages, which hold it.
  const pages = panel.locator("[data-ws-region=peek-pool]");
  if (await pages.count()) await expect(pages).toHaveAttribute("data-total", String(poolSize));
  else await expect(panel.getByTestId("pool-champion")).toHaveCount(poolSize);
  await expect(panel.getByTestId("detail-profile-link")).toHaveAttribute("href", /\/players\//);
  // One line of ranked progress (demo snapshots), linking to the profile's full chart: "since <day>"
  // when the window's start falls between two demo readings several games apart.
  await expect(panel.getByTestId("detail-rank-change")).toContainText(/Ranked Solo\/Duo [+-]?\d+ ladder points (in 30 days|since \d{1,2} [A-Z][a-z]{2})/);
  await expect(panel.getByTestId("detail-rank-change")).toHaveAttribute("href", /#ranked-progress$/);
  expect(await page.getByTestId("lineup-overview").boundingBox()).toEqual(before);
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  if (!isPhone(page)) {
    const heights = await cards.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
    expect(new Set(heights).size).toBe(1);
    // Every card puts its figures and its champions at the same height.
    const offsets = await cards.evaluateAll((els) => els.map((e) => ["card-season", "pool-preview"].map((id) => Math.round(e.querySelector(`[data-testid=${id}]`)!.getBoundingClientRect().top - e.getBoundingClientRect().top)).join(",")));
    expect(new Set(offsets).size).toBe(1);
  }
  // Lineup controls appear only in edit mode, in a bar at the card's foot: nothing on the card
  // moves or is covered, and the card is as it was once editing ends.
  const top = page.getByTestId("lineup-row-TOP");
  const layout = () => top.evaluate((e) => ({ height: Math.round(e.getBoundingClientRect().height), pool: Math.round(e.querySelector("[data-testid=pool-preview]")!.getBoundingClientRect().top - e.getBoundingClientRect().top) }));
  const resting = await layout();
  await expect(page.locator("[aria-label$=' player'][aria-haspopup=menu]")).toHaveCount(0);
  await page.getByTestId("edit-lineup").click();
  await expect(page.getByRole("button", { name: "Change Top player" })).toBeVisible();
  expect((await layout()).pool).toBe(resting.pool);
  const [bar, pool, card] = await Promise.all([top.getByTestId("lineup-actions-TOP").boundingBox(), top.getByTestId("pool-preview").boundingBox(), top.boundingBox()]);
  expect(bar!.y).toBeGreaterThanOrEqual(pool!.y + pool!.height - 1);
  expect(bar!.y + bar!.height).toBeLessThanOrEqual(card!.y + card!.height + 1);
  await page.getByTestId("edit-lineup").click();
  await expect(page.getByRole("button", { name: "Change Top player" })).toHaveCount(0);
  expect((await layout()).height).toBe(resting.height);
});

test("players list and profile: browse, tabs, edit champions in place, season statistics", async ({ page }) => {
  await page.goto("/players");
  await expect(page.getByTestId("players-directory")).toBeVisible();
  await (await playerLink(page, "Demo Top")).click();
  await page.waitForURL(/\/players\/[0-9a-f-]+$/);
  await expectNoHorizontalOverflow(page);
  const base = new URL(page.url()).pathname;
  // Overview tab: season performance with its filters.
  await expect(page.getByTestId("season-summary")).toBeVisible();
  await expect(page.getByTestId("stat-kda")).toBeVisible();
  await expect.poll(() => valueOf(page.locator("#overview-mode"))).toBe("all");
  // The season choice appears only when there is more than one season to choose from.
  expect(await page.locator("#overview-season").count()).toBeLessThanOrEqual(1);
  await openFilterBar(page.getByTestId("overview-filters"));
  await pick(page.locator("#overview-mode"), "solo");
  await page.waitForURL(/mode=solo/);
  await expect.poll(() => valueOf(page.locator("#overview-mode"))).toBe("solo");
  await closeFilterSheet(page);
  // The pools are on Overview: one card per champion; the local owner may edit any profile.
  await expect(page.getByRole("heading", { name: /Roles & champion pools/ })).toBeVisible();
  await expect(page.getByTestId("pool-editor").getByTestId("primary-pool")).toBeVisible();
  // Edit, then Add champion opens a search box; a champion is one click away.
  await page.getByTestId("pools-edit").click();
  await page.getByTestId("primary-pool-toggle").click();
  await page.getByTestId("primary-pool-search").fill("a");
  await page.getByTestId("primary-pool-results").getByRole("option").first().click();
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "saved", { timeout: 15_000 });
  await expectNoHorizontalOverflow(page);
  // In the one-screen workspace (a desktop's) the editor is a window over the page: Done closes it.
  const editing = page.getByTestId("pools-edit-window");
  if (await editing.count()) {
    await editing.getByTestId("pools-edit").click();
    await expect(editing).toBeHidden();
  }
  // Match History tab: the stored games, filters and an honest empty state (the demo has none).
  await openProfileSection(page, "Match History");
  await page.waitForURL(new RegExp(`${base}/matches`));
  await expect(page.getByTestId("match-history")).toBeVisible();
  await expect(page.getByTestId("match-filters")).toBeVisible();
  const filters = page.getByTestId("match-filters");
  // The game mode chosen on Overview comes along to Match History.
  await expect.poll(() => valueOf(filters.getByLabel("Game mode"))).toBe("solo");
  // Role, champions and account sit behind Refine on wide screens and in the opened filter bar on
  // phones, as on the Overview; one linked account at most here, so no account choice.
  if (await openFilterBar(filters)) {
    await expect(filters.getByTestId("refine-filters")).toBeHidden();
  } else await filters.getByTestId("refine-filters").click();
  await expect(filters.getByTestId("refine-panel")).toBeVisible();
  await expect(filters.getByRole("radio", { name: "All roles" })).toHaveAttribute("aria-checked", "true");
  if (Number(await page.getByTestId("match-history").getAttribute("data-accounts-linked")) > 1) await expect(filters.getByLabel("Linked account")).toBeVisible();
  else await expect(filters.getByLabel("Linked account")).toHaveCount(0);
  if ((await page.getByTestId("match-row").count()) === 0) await expect(page.getByTestId("match-empty")).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await closeFilterSheet(page);
  // Riot Accounts tab.
  await openProfileSection(page, "Riot Accounts");
  await page.waitForURL(new RegExp(`${base}/accounts`));
  await expect(page.getByTestId("riot-accounts")).toBeVisible();
});

test("champion pools reorder by dragging and by keyboard, and the order is saved", async ({ page }) => {
  // The automatic local owner has no profile of its own; it may edit any player's.
  await page.goto("/players");
  await (await playerLink(page, "Demo Jungle")).click();
  await page.waitForURL(/\/players\/[0-9a-f-]+$/);
  const list = page.getByTestId("primary-pool-list");
  const items = list.getByTestId("pool-item");
  await expect(items.first()).toBeVisible();
  await page.getByTestId("pools-edit").click();
  // Make sure there are at least three champions to reorder.
  if ((await items.count()) < 3) {
    await page.getByTestId("primary-pool-toggle").click();
    while ((await items.count()) < 3) await page.getByTestId("primary-pool-results").getByRole("option").first().click();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "saved", { timeout: 15_000 });
  }
  const orderNow = () => items.evaluateAll((els) => els.map((e) => e.getAttribute("data-champion")!));
  // Cards slide into place after every reorder; measure positions only once they have settled.
  const settled = () => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
  // No arrow buttons: dragging is the way to reorder, the keyboard has its own.
  await expect(list.getByRole("button", { name: /Move .* (earlier|later)/ })).toHaveCount(0);
  const saved = async () => {
    await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "saved", { timeout: 15_000 });
  };

  // Keyboard: pick up the first, move it one place right, drop.
  const before = await orderNow();
  const grip = items.first().getByTestId("pool-grip");
  await grip.focus();
  await page.keyboard.press("Space");
  await expect(page.getByTestId("pool-announce")).toContainText("Picked up");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await expect(page.getByTestId("pool-announce")).toContainText("position 2");
  const afterKeys = [before[1], before[0], ...before.slice(2)];
  await expect.poll(orderNow).toEqual(afterKeys);
  await saved();
  // Escape cancels without saving anything.
  await items.first().getByTestId("pool-grip").focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Escape");
  await expect.poll(orderNow).toEqual(afterKeys);

  // Pointer: drag the first card onto the third slot. A mouse drags from anywhere on the card;
  // touch screens (the tablet project emulates one) drag from the grip, so the page still scrolls.
  if (!isPhone(page)) {
    // Bring the cards to mid-screen first: near the window's edge a drag scrolls the page (by design).
    await list.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await settled();
    const touch = (page.viewportSize()?.width ?? 1440) < 1024;
    const a = (await (touch ? items.nth(0).getByTestId("pool-grip") : items.nth(0)).boundingBox())!;
    const c = (await items.nth(2).boundingBox())!;
    // Grab the card by its portrait (buttons on a card, like the ⓘ, never start a drag).
    const gx = touch ? a.x + a.width / 2 : a.x + Math.min(48, a.width / 2);
    await page.mouse.move(gx, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(gx + 6, a.y + a.height / 2 + 2, { steps: 2 });
    await expect(page.getByTestId("pool-placeholder")).toBeVisible();
    await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2, { steps: 12 });
    await page.mouse.up();
    await expect(page.getByTestId("pool-placeholder")).toHaveCount(0);
    const afterDrag = [afterKeys[1], afterKeys[2], afterKeys[0], ...afterKeys.slice(3)];
    await expect.poll(orderNow).toEqual(afterDrag);
    await saved();
    await page.reload();
    await expect.poll(orderNow).toEqual(afterDrag);
  } else {
    await page.reload();
    await expect.poll(orderNow).toEqual(afterKeys);
  }
});

test("off roles are optional: added with their own button and removable", async ({ page }) => {
  test.skip(isPhone(page), "same editor on every width; runs on tablet and desktop");
  await page.goto("/players");
  // Tablet and desktop run at the same time against one demo database: each edits its own player.
  await (await rosterEntry(page, test.info().project.name === "tablet" ? "Demo ADC" : "Demo Mid")).click();
  await page.waitForURL(/\/players\/[0-9a-f-]+$/);
  const editor = page.getByTestId("pool-editor");
  // The address changes before the profile has drawn: wait for the editor, or the checks below read the old page.
  await expect(editor).toBeVisible();
  await page.getByTestId("pools-edit").click();
  // No "None" chip preselected: an explicit add button instead.
  await expect(editor.getByRole("radio", { name: "None" })).toHaveCount(0);
  if ((await page.getByTestId("secondary-pool").count()) > 0) {
    await page.getByTestId("secondary-pool").getByRole("button", { name: /Remove the .* role/ }).click();
    await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "saved", { timeout: 15_000 });
  }
  await expect(page.getByTestId("secondary-pool")).toHaveCount(0);
  await page.getByTestId("add-off-role").click();
  const picker = page.getByTestId("add-off-role-picker");
  await picker.getByRole("radio").and(page.locator(":not([disabled])")).first().click();
  await expect(page.getByTestId("secondary-pool")).toBeVisible();
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "saved", { timeout: 15_000 });
  await page.reload();
  // In the one-screen workspace (a desktop's) the off role is one of the pools' roles to choose (its pool shown when chosen),
  // drawn once the page is interactive; elsewhere its line under the primary pool.
  if (test.info().project.name === "desktop") await expect(page.getByTestId("pool-role")).toHaveCount(2);
  else await expect(page.getByTestId("secondary-pool")).toBeVisible();
  await page.getByTestId("pools-edit").click();
  await page.getByTestId("secondary-pool").getByRole("button", { name: /Remove the .* role/ }).click();
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "saved", { timeout: 15_000 });
  await expect(page.getByTestId("secondary-pool")).toHaveCount(0);
  await expect(page.getByTestId("add-off-role")).toBeVisible();
});

test("a profile's sections are tabs on every screen, like Team's, with the current one in view", async ({ page }) => {
  test.skip(isPhone(page), "phones show the sections in the top bar: e2e/mobile-nav.spec.ts");
  await page.goto("/players");
  // On a desktop window the roster is paged (A to Z), and the accounts earlier specs made can put a player past the first page.
  const href = (await (await rosterEntry(page, "Demo Top")).getAttribute("href"))!;
  // The last section first: on a phone the bar has scrolled it into view.
  await page.goto(`${href}/accounts`);
  const tabs = page.getByTestId("profile-tabs");
  await expect(tabs).toBeVisible();
  await expect(tabs).toHaveAttribute("aria-label", "Profile sections");
  const current = tabs.getByRole("link", { name: "Riot Accounts" });
  await expect(current).toHaveAttribute("aria-current", "page");
  await expect(current).toBeInViewport();
  // The same bar as Team's sections: the same tab height and the same mark under the current tab (its
  // room at the tab's foot, and the bar drawn there).
  const look = (l: ReturnType<typeof page.getByRole>) =>
    l.evaluate((el) => {
      const bar = getComputedStyle(el, "::after");
      return { h: Math.round(el.getBoundingClientRect().height), mark: [getComputedStyle(el).paddingBottom, bar.height, bar.bottom, bar.backgroundImage.includes("gradient")].join(" ") };
    });
  const profileTab = await look(current);
  await page.goto("/players");
  const teamTab = await look(page.getByTestId("team-tabs").getByRole("link", { name: "Players" }));
  expect(profileTab.mark).toBe(teamTab.mark);
  expect(Math.abs(profileTab.h - teamTab.h)).toBeLessThanOrEqual(4);
  // A tab opens its section, at its own address. The page streams in and hydrates after "load", and
  // a tap before then can be lost: tap until the page has moved.
  await page.goto(`${href}/accounts`);
  await expect(async () => {
    await tabs.getByRole("link", { name: "Overview" }).click();
    await expect(page).toHaveURL(new RegExp(`${href}$`), { timeout: 5_000 });
  }).toPass({ timeout: 20_000 });
  await expect(tabs.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
});
