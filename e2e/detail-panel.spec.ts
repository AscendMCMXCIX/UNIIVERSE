import { expect, test, type Page } from "./test";
import { createMember, rosterEntry } from "./member-account";
import { cardOf, closeGame, expandedOf, openGame, opensFullScreen, inTheFlow, opensInWindow } from "./match-history";
import { NARROW_MOUSE_WINDOWS, expectInReach } from "./reach";

/*
  Match History's games open under their card (one at a time, the page free to scroll); a link to
  a game that is not on the page shown opens the shared centred detail window (DetailModal),
  centred over the dimmed page on desktop (the whole screen on phones), which closes with Escape.
  Team's player window works the same way. A real game's breakdown links the player's history on
  OP.GG; Match History's own header does not (the filters end it). Demo games are synthetic demo
  data.
*/

/** Centred on wider screens (once the opening motion has settled); the whole screen on phones. */
async function expectCentred(page: Page, testId: string) {
  const vp = page.viewportSize()!;
  await expect
    .poll(async () => {
      const b = (await page.getByTestId(testId).boundingBox())!;
      if (vp.width < 640) return b.width >= vp.width - 1 && b.height >= vp.height - 1;
      return Math.abs(b.x + b.width / 2 - vp.width / 2) < 2 && Math.abs(b.y + b.height / 2 - vp.height / 2) < 2;
    })
    .toBe(true);
}

/** A Peek: docked at the right edge, the page beside it (from 640px), or the phone's whole-screen window. */
async function expectPeek(page: Page, testId: string) {
  const vp = page.viewportSize()!;
  if (vp.width < 640) return expectCentred(page, testId);
  await expect
    .poll(async () => {
      const b = (await page.getByTestId(testId).boundingBox())!;
      return Math.abs(b.x + b.width - vp.width) < 1 && b.width >= 26 * 16 - 1 && b.width < vp.width && b.y + b.height >= vp.height - 1;
    })
    .toBe(true);
}

test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([{ name: "uniiverse_view", value: "player", url: baseURL! }]);
});

test("a game opens under its card and closes from it, one at a time; a link to a game not on the page opens the shared window", async ({ page }) => {
  test.skip(opensFullScreen(page), "phones open every game as a whole screen: e2e/mobile-nav.spec.ts");
  // Under its card: the flow (a desktop window in the one-screen gate opens every game in the game window: e2e/matches-workspace.spec.ts).
  await inTheFlow(page);
  await page.goto("/team");
  const id = (await page.getByTestId("lineup-row-TOP").getAttribute("data-player-id"))!;
  await page.goto(`/players/${id}/matches`);
  // A click anywhere on the card (but a player link) opens the game under it; its button keeps the focus.
  const card = page.getByTestId("match-card").first();
  const row = card.getByTestId("match-row");
  await expect(row).toBeVisible();
  await expect(card.getByTestId("match-teams")).toBeAttached();
  const breakdown = await openGame(card);
  await expect(breakdown).toHaveAttribute("data-variant", "inline");
  await expect(row).toBeFocused();
  await expect(row).toHaveAttribute("aria-controls", (await expandedOf(card).getAttribute("id"))!);
  await expect(breakdown.locator("[role=tab]")).toHaveCount(0);
  // No window, and the page still scrolls.
  await expect(page.getByTestId("match-detail")).toHaveCount(0);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).not.toBe("hidden");
  // The address names the open game (a new entry, so Back closes it: one history rule).
  await expect(page).toHaveURL(/match=/);
  const matchId = (await row.getAttribute("data-match"))!;
  // One at a time: opening the next game takes this one's place; closing it clears the address.
  const next = page.getByTestId("match-card").nth(1);
  await openGame(next);
  await expect(expandedOf(card)).toHaveCount(0);
  await closeGame(next);
  await expect(page).not.toHaveURL(/match=/);
  // A link to a game on the page opens it under its card.
  await page.goto(`/players/${id}/matches?match=${matchId}`);
  await expect(expandedOf(cardOf(page, matchId)).getByTestId("match-breakdown")).toBeVisible();
  await expect(page.getByTestId("match-detail")).toHaveCount(0);
  // A link to a game on another page opens the shared window, centred (the whole screen on phones).
  await page.goto(`/players/${id}/matches`);
  await expect(page.getByTestId("match-history")).toHaveAttribute("data-ready", "true");
  await page.getByTestId("match-next").click();
  await expect(page).toHaveURL(/page=2/);
  const elsewhere = (await page.getByTestId("match-row").first().getAttribute("data-match"))!;
  await page.goto(`/players/${id}/matches?match=${elsewhere}`);
  const panel = page.getByTestId("match-detail");
  await expect(panel).toBeVisible();
  await expect(panel).toHaveAttribute("data-size", "wide");
  await expectCentred(page, "match-detail");
  await expect(page.getByTestId("match-result")).toHaveText(/Victory|Defeat/);
  await expect(panel.getByTestId("post-game-figures")).toBeVisible();
  await expect(panel.getByTestId("match-breakdown")).toHaveAttribute("data-variant", "window");
  // Demo games have no real Riot server, so no OP.GG history link is made for them (domain/opgg).
  await expect(panel.getByTestId("match-opgg-history")).toHaveCount(0);
  // Over a dimmed, not blurred, page that does not scroll behind it.
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).toBe("hidden");
  expect(await page.evaluate(() => getComputedStyle(document.querySelector("dialog[open]")!, "::backdrop").backdropFilter)).toBe("none");
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(page).not.toHaveURL(/match=/);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).not.toBe("hidden");
});

test("Match History's header ends with its filters: no OP.GG button under them, no space left for one", async ({ page }) => {
  await page.goto("/team");
  const id = (await page.getByTestId("lineup-row-TOP").getAttribute("data-player-id"))!;
  await page.goto(`/players/${id}/matches`);
  const history = page.getByTestId("match-history");
  await expect(history).toHaveAttribute("data-ready", "true");
  const [header, games] = [history.locator(":scope > div").nth(0), history.locator(":scope > div").nth(1)];
  const summary = history.getByTestId("history-summary");
  await expect(header.locator("#match-history")).toBeVisible();
  await expect(header.getByTestId("match-filters")).toBeVisible();
  await expect(games.getByTestId("match-card").first()).toBeVisible();
  await expect(page.getByText("View Match History on OP.GG")).toHaveCount(0);
  await expect(header.locator("a[href*='op.gg']")).toHaveCount(0);
  // The line about the newest games starts one section gap (0.75rem) under the header, and the games one gap under it.
  const [h, s, g, rem] = [(await header.boundingBox())!, (await summary.boundingBox())!, (await games.boundingBox())!, await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))];
  expect(Math.abs(s.y - (h.y + h.height) - 0.75 * rem)).toBeLessThanOrEqual(1);
  expect(Math.abs(g.y - (s.y + s.height) - 0.75 * rem)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
});

test("a real game's breakdown still links the player's history on OP.GG", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "the breakdown and its link are the same at every size");
  // A new member: the browser tests' stand-in for Riot gives them three games on Refresh (server/riot/browser-test.ts).
  const { username } = await createMember(page, "Opgg");
  await page.context().addCookies([{ name: "uniiverse_view", value: "player", url: new URL(page.url()).origin }]);
  await page.goto("/players", { waitUntil: "networkidle" });
  // On a desktop window the roster is paged, and the accounts earlier specs made put this one past the first page.
  const href = (await (await rosterEntry(page, username)).getAttribute("href"))!;
  await page.goto(`${href}/matches`, { waitUntil: "networkidle" });
  await expect(page.getByTestId("match-history")).toHaveAttribute("data-ready", "true");
  await page.getByTestId("data-refresh-button").click();
  await expect(page.getByTestId("toast")).toContainText("3 new games", { timeout: 30_000 });
  await expect(page.getByTestId("match-card")).toHaveCount(3);
  await expect(page.getByText("View Match History on OP.GG")).toHaveCount(0);
  const link = (await openGame(page.getByTestId("match-card").first())).getByTestId("match-opgg-history");
  await expect(link).toHaveText(/^View Match History on OP\.GG/);
  await expect(link).toHaveAttribute("href", new RegExp(`^https://op\\.gg/lol/summoners/oce/${username}-OCE$`, "i"));
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", /noopener/);
});

test("Team: the chosen card lifts and the others step back; pools are viewed here and edited on the profile", async ({ page }) => {
  await page.goto("/team");
  await expect(page.getByTestId("team-name")).toBeVisible();
  const mid = page.getByTestId("lineup-row-MID");
  const id = (await mid.getAttribute("data-player-id"))!;
  const open = mid.getByTestId("open-player-detail");
  await open.click();
  const panel = page.getByTestId("player-detail");
  await expect(panel).toBeVisible();
  await expectPeek(page, "player-detail");
  await expect(mid).toHaveAttribute("data-selected", "true");
  await expect(page.locator("[data-testid^=lineup-row-][data-selected]")).toHaveCount(1);
  // The pool is listed, never edited here: the owner gets a link to the profile instead.
  await expect(panel.getByTestId("pool-list")).toBeVisible();
  await expect(page.getByTestId("edit-roster-champions")).toHaveCount(0);
  await expect(panel.getByTestId("edit-pool-on-profile")).toHaveAttribute("href", `/players/${id}#champion-pools`);
  // Next player: the selection follows the panel.
  await panel.getByTestId("detail-next").click();
  await expect(mid).not.toHaveAttribute("data-selected", "true");
  await expect(page.locator("[data-testid^=lineup-row-][data-selected]")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-testid^=lineup-row-][data-selected]")).toHaveCount(0);
});

test("Team's player Peek: one history entry however many players are seen, Back closes it, ↑/↓ switch, and the page never moves", async ({ page }, info) => {
  await page.goto("/team");
  await expect(page.getByTestId("lineup-overview")).toHaveAttribute("data-ready", "true");
  const panel = page.getByTestId("player-detail");
  const before = await page.evaluate(() => ({ entries: history.length, y: scrollY }));
  const top = page.getByTestId("lineup-row-TOP");
  await top.getByTestId("open-player-detail").click();
  await expect(panel).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`player=${await top.getAttribute("data-player-id")}`));
  if (info.project.name === "phone") {
    // Android's Back (the system key, in the installed app): closes the window and changes nothing else.
    await page.goBack();
    await expect(panel).toBeHidden();
    await expect(page).not.toHaveURL(/player=/);
    return;
  }
  // The list stays live: three switches (↓, ↓, ‹ then ›) replace the entry the open pushed.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await panel.getByTestId("detail-prev").click();
  await panel.getByTestId("detail-next").click();
  const third = page.getByTestId("lineup-row-MID");
  await expect(third).toHaveAttribute("data-selected", "true");
  await expect(page).toHaveURL(new RegExp(`player=${await third.getAttribute("data-player-id")}`));
  const open = await page.evaluate(() => ({ entries: history.length, y: scrollY }));
  expect(open).toEqual({ entries: before.entries + 1, y: before.y });
  // No scrolling inside at 1440 × 900: the panel holds the whole player.
  if (info.project.name === "desktop") expect(await panel.getByTestId("player-detail-body").evaluate((b) => b.scrollHeight - b.clientHeight)).toBeLessThanOrEqual(1);
  await page.goBack();
  await expect(panel).toBeHidden();
  await expect(page).not.toHaveURL(/player=/);
  expect(await page.evaluate(() => scrollY)).toBe(before.y);
  // A link to the player opens the page with the Peek open.
  await page.goto(`/team?player=${await third.getAttribute("data-player-id")}`);
  await expect(panel).toBeVisible();
});

test("a window 640–767px wide with a mouse (the phone's frame): Team's player opens as a window, its ✕ and ‹ › in reach", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "a mouse in a narrow window: the desktop project, resized");
  for (const size of NARROW_MOUSE_WINDOWS) {
    await page.setViewportSize(size);
    await page.goto("/team");
    await expect(page.getByTestId("lineup-overview")).toHaveAttribute("data-ready", "true");
    const win = page.locator("dialog[open][data-testid=player-detail]");
    const open = page.locator("[data-testid=open-player-detail]:visible").first();
    await expect(async () => {
      if (!(await win.count())) await open.click({ timeout: 2_000 });
      await expect(win).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 15_000 });
    // A window above the phone's bars, never the docked panel under them.
    await expect(page.locator("aside[data-peek-panel]")).toHaveCount(0);
    await expectInReach(page, [win.getByTestId("player-detail-close"), win.getByTestId("detail-next")]);
    await win.getByTestId("player-detail-close").click();
    await expect(win).toHaveCount(0);
    await expect(page).not.toHaveURL(/player=/);
  }
});

test("the Team player panel returns focus to its card when closed", async ({ page }) => {
  await page.goto("/team");
  const open = page.getByTestId("lineup-row-MID").getByTestId("open-player-detail");
  await open.click();
  await expect(page.getByTestId("player-detail")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("player-detail")).toBeHidden();
  await expect(open).toBeFocused();
});

test("a game opened again shows what this page already loaded", async ({ page }) => {
  await page.goto("/team");
  const id = (await page.getByTestId("lineup-row-TOP").getAttribute("data-player-id"))!;
  await page.goto(`/players/${id}/matches`);
  // Every server action the page calls, in order: the game's record is the first one it asks for.
  const actions: string[] = [];
  page.on("request", (r) => {
    const action = r.headers()["next-action"];
    if (r.method() === "POST" && action) actions.push(action);
  });
  const card = page.getByTestId("match-card").first();
  const breakdown = await openGame(card);
  // Everything it asks for has answered (the record, the possible groups, any rank check).
  await expect(breakdown.getByTestId("possible-groups-note")).not.toHaveAttribute("data-state", "loading", { timeout: 15_000 });
  await expect(breakdown.getByTestId("ranks-note")).not.toHaveAttribute("data-state", "checking", { timeout: 15_000 });
  // The record first, then the timeline and the possible groups (each kept by the page).
  const [record, timeline, groups] = actions;
  expect(record).toBeTruthy();
  const before = actions.length;
  await closeGame(card);
  const again = await openGame(card);
  await expect(again.getByTestId("possible-groups-note")).not.toHaveAttribute("data-state", "loading");
  // The record and the possible groups come from what the page kept. (A rank check that came back
  // incomplete, skipped or failed, is asked again by design: match-detail-cache.tsx.)
  expect(actions.slice(before).filter((a) => a === record || a === timeline || a === groups)).toEqual([]);
  // Under its card the card keeps the focus; a phone's whole-screen game and the workspace's game window give it back on closing.
  if (await opensInWindow(page)) await closeGame(card);
  await expect(card.getByTestId("match-row")).toBeFocused();
});

test("with reduced motion a window opens and closes without motion and its content is there at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/team");
  const id = (await page.getByTestId("lineup-row-TOP").getAttribute("data-player-id"))!;
  await page.goto(`/players/${id}/champions`);
  const open = page.getByTestId("open-champion").first();
  await expect(async () => {
    if (!(await page.getByTestId("champion-preview-content").count())) await open.click({ timeout: 2_000 });
    await expect(page.getByTestId("champion-preview-figures")).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  // All Champions' preview: a sheet on phones and upright tablets, a pane beside the list on computers (its content's cross-fade an animation).
  const moving = await page.evaluate(() => [document.querySelector("dialog[open]"), document.querySelector("aside[data-preview-pane]"), document.querySelector("aside[data-preview-pane] .motion-safe\\:swap-in")].filter(Boolean).flatMap((el) => [getComputedStyle(el!).animationDuration, getComputedStyle(el!).transitionDuration.split(",")[0]!]));
  for (const d of moving) expect(parseFloat(d)).toBeLessThan(0.01);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("champion-preview-content")).toHaveCount(0);
  await expect(open).toBeFocused();
});

/*
  The one history rule after a link away (R11e, ui/address-item.ts): a window opened from a page,
  left by a link, then Back, closes by going Back, so one more Back leaves the page; on Release 10
  closing replaced the address and left a copy of the page behind it. Team's player Peek and a
  record's game over Leaderboards (the game window at the desktop's 1440 × 900, the one-screen
  workspace; Admin's person view: admin-people.spec.ts).
*/
test("after a link away and Back, closing Team's player or a record's game goes Back: one more Back leaves the page", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "the history rule is the same in every posture; the Navigation API is read here");
  const index = () => page.evaluate(() => (window as unknown as { navigation: { currentEntry: { index: number } } }).navigation.currentEntry.index);
  for (const c of [
    { path: "/team", open: page.getByTestId("lineup-row-TOP").getByTestId("open-player-detail"), close: page.getByTestId("player-detail").getByTestId("player-detail-close"), param: /player=/ },
    { path: "/leaderboards", open: page.getByTestId("record-open").first(), close: page.locator("dialog[open][data-testid=match-detail]").getByTestId("match-detail-close"), param: /match=/ },
  ]) {
    await page.goto("/resources");
    await page.goto(c.path);
    await expect(async () => {
      await c.open.click({ timeout: 2_000 });
      await expect(page).toHaveURL(c.param, { timeout: 1_000 });
    }).toPass({ timeout: 15_000 });
    await page.goto("/lookup");
    await page.goBack();
    await expect(page).toHaveURL(c.param);
    const opened = await index();
    await expect(c.close).toBeVisible();
    await c.close.click();
    await expect(page).not.toHaveURL(c.param);
    expect(await index(), `${c.path}: closing went Back, not a replace`).toBe(opened - 1);
    await page.goBack();
    await expect(page, `${c.path}: one Back leaves the page`).toHaveURL(/\/resources$/);
  }
});
