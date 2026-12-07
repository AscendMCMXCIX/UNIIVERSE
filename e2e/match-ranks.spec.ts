import { expect, test, type Page, type Response } from "./test";
import { cardOf, closeGame, openGame, showGamePage, inTheFlow } from "./match-history";

/*
  Ranks in an opened game's scoreboard (server/players/participant-ranks.ts, domain/known-rank.ts), on the
  demo games with the browser tests' Riot stand-in (server/riot/browser-test.ts: most players
  ranked in Solo/Duo, some in Flex too or only, some unranked, one in ten failing). Every player
  gets one compact badge: a rank with its queue and when it was read against the game (a member's
  last one before it, a check within a day after it, or, marked with a clock, one read later or
  before), "Unranked" when Riot listed no entry, or "—" when nothing is known. The check asks Riot
  only for players whose rank is missing or stale, once. The row layout is the one the scoreboard
  already had, on phones too.
*/

test.beforeEach(async ({ page }) => {
  // Games opened under their cards: the flow (in the one-screen gate a desktop opens them in the game window).
  await inTheFlow(page);
});

test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([{ name: "uniiverse_view", value: "player", url: baseURL! }]);
});

/** The rank checks the page asked for (server action answers carrying a check), in order. */
function watchChecks(page: Page) {
  const checks: Array<{ asked: number; found: number; failed: number; skipped: number }> = [];
  const pending: Array<Promise<void>> = [];
  page.on("response", (r: Response) => {
    if (r.request().method() !== "POST" || !r.request().headers()["next-action"]) return;
    pending.push(
      r
        .text()
        .then((body) => {
          const m = /"check":\{"asked":(\d+),"found":(\d+),"failed":(\d+),"skipped":(\d+)/.exec(body);
          if (m) checks.push({ asked: Number(m[1]), found: Number(m[2]), failed: Number(m[3]), skipped: Number(m[4]) });
        })
        .catch(() => {}),
    );
  });
  return { checks, settled: () => Promise.all(pending) };
}

async function openHistory(page: Page, role: string) {
  await page.goto("/team");
  const id = (await page.getByTestId(`lineup-row-${role}`).getAttribute("data-player-id"))!;
  await page.goto(`/players/${id}/matches`);
  await page.waitForLoadState("networkidle");
}

/** Opens the game of the given card under it and waits for its rank check to answer. */
async function openMatch(page: Page, index: number) {
  const breakdown = await openGame(page.getByTestId("match-card").nth(index));
  const note = breakdown.getByTestId("ranks-note");
  // (On a phone the note is on the window's Scoreboard page: present whatever page is shown.)
  await expect(note).toBeAttached({ timeout: 15_000 });
  await expect(note).not.toHaveAttribute("data-state", "checking", { timeout: 15_000 });
  await showGamePage(breakdown, "board");
  return note;
}

/** Closes the open game (one at a time), found by its match id: once closed, it is no longer "expanded". */
async function closeMatch(page: Page) {
  const matchId = (await page.locator('[data-testid="match-row"][aria-expanded="true"]').getAttribute("data-match"))!;
  await closeGame(cardOf(page, matchId));
}

test("every player in the scoreboard has one rank badge: a dated current rank, Unranked or not available", async ({ page }) => {
  await openHistory(page, "TOP");
  const note = await openMatch(page, 1);
  const rows = page.locator('[data-testid="participant"]:not([data-removed])');
  const count = await rows.count();
  expect(count).toBe(10);
  const states: string[] = [];
  for (let i = 0; i < count; i++) {
    const badge = rows.nth(i).getByTestId("participant-rank");
    await expect(badge).toHaveCount(1);
    const state = (await badge.getAttribute("data-state"))!;
    states.push(state);
    // The rank's words (data-text: what the badge writes in full; 30–36rem shows the card's short form, "E2").
    const shown = (await badge.getByTestId("participant-rank-text").getAttribute("data-text"))!.trim();
    const title = (await badge.getAttribute("title"))!;
    const timing = await badge.getAttribute("data-timing");
    // A rank read away from the game (later, or before it) carries the clock, and only then.
    await expect(badge.getByTestId("rank-read-later")).toHaveCount(timing === "later" || timing === "earlier" ? 1 : 0);
    if (state === "ranked") {
      // The queue, the rank in full, and when it was read against this game.
      expect(title).toMatch(/^Ranked (Solo\/Duo|Flex): [A-Z][a-z]+( (I|II|III|IV))?(, \d+ LP)?, (the last rank recorded before this game|(checked|last seen) \d+ (min|h) after this game|(checked|last seen) \d{1,2} [A-Z][a-z]{2} \d{4}, (\d+ days? after|before) this game: their rank then, not at the time of this game)$/);
      expect(shown).toMatch(/^((Flex|Solo) )?(Iron|Bronze|Silver|Gold|Plat|Emerald|Diamond|Master|GM|Chall)( [1-4])?( · [A-Z][a-z]{2}( \d{4})?)?$/);
    } else if (state === "unranked") {
      expect(shown).toBe("Unranked");
      expect(title).toMatch(/^Unranked(: no Ranked Solo\/Duo or Flex entry when checked .+ this game(: their rank then, not at the time of this game)?| before this game: no Ranked Solo\/Duo or Flex entry recorded)$/);
    } else {
      expect(state).toBe("unknown");
      expect(shown).toBe("—");
      await expect(badge).toContainText("Rank not available");
    }
  }
  // The stand-in ranks most players; the account the history belongs to has its own synced rank.
  expect(states.filter((s) => s === "ranked").length).toBeGreaterThanOrEqual(5);
  await expect(page.locator('[data-testid="participant"][data-player] [data-testid="participant-rank"]')).toHaveAttribute("data-state", "ranked");
  // Under the scoreboard, "Ranks" and its (i), no sentence (the owner's brief of 24 Nov 2026, §5): the
  // rule in the (i)'s words, the clock on each badge read away from the game.
  await expect(note.getByTestId("ranks-note-lead")).toHaveCount(0);
  expect(await note.textContent()).not.toMatch(/Ranks around the time of this game|Ranks read later|Ranks were checked/);
  const info = note.getByTestId("ranks-info");
  await expect(info).toHaveAccessibleDescription(/^Rank recorded near match time; older readings may differ\. (Solo\/Duo unless marked Flex|Flex unless marked Solo\/Duo)\.$/);
  await expect(info).toHaveAccessibleName("About the ranks");
});

test("a rank from the match's other ranked queue is marked, and only then", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "the queue rules once; layout on every size below");
  await openHistory(page, "MID");
  let solo = false;
  let flex = false;
  for (let i = 0; i < 10 && !(solo && flex); i++) {
    await openMatch(page, i);
    // The game's queue, from its card (the card's button names it).
    const label = (await page.getByTestId("match-row").nth(i).getAttribute("aria-label"))!;
    const queue = label.includes("Ranked Flex") ? "Ranked Flex" : label.includes("Ranked Solo/Duo") ? "Ranked Solo/Duo" : "other";
    const own = queue === "Ranked Flex" ? "flex" : "solo";
    const mark = own === "flex" ? "Solo" : "Flex";
    const badges = page.locator('[data-testid="participant-rank"][data-state="ranked"]');
    for (let b = 0; b < (await badges.count()); b++) {
      const badge = badges.nth(b);
      const shown = (await badge.getByTestId("participant-rank-text").getAttribute("data-text"))!.trim();
      const inOwnQueue = (await badge.getAttribute("data-queue")) === own;
      expect(shown.startsWith(`${mark} `), `${queue}: "${shown}"`).toBe(!inOwnQueue);
      expect(shown.startsWith(`${own === "flex" ? "Flex" : "Solo"} `)).toBe(false);
    }
    if (queue === "Ranked Flex") flex = true;
    if (queue === "Ranked Solo/Duo") solo = true;
    await closeMatch(page);
  }
  expect(solo && flex, "a Solo/Duo and a Flex game among the first ten").toBe(true);
});

test("Riot is asked only for missing or stale ranks, once: a match opened again asks nothing", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "one server, so once is enough");
  const seen = watchChecks(page);
  await openHistory(page, "JUNGLE");
  await openMatch(page, 4);
  await seen.settled();
  // The first opening asks at most the players of this one match (members' synced ranks are current).
  for (const c of seen.checks) expect(c.asked + c.skipped).toBeLessThanOrEqual(10);
  const before = await page.$$eval('[data-testid="participant-rank"]', (els) => els.map((e) => `${e.getAttribute("data-state")}:${e.getAttribute("title")}`));
  await closeMatch(page);
  // A fresh list (another visit) and the same match: stored ranks shown, nothing asked of Riot.
  const first = seen.checks.length;
  await page.reload();
  await page.waitForLoadState("networkidle");
  await openMatch(page, 4);
  await seen.settled();
  for (const c of seen.checks.slice(first)) expect(c.asked).toBe(0);
  const after = await page.$$eval('[data-testid="participant-rank"]', (els) => els.map((e) => `${e.getAttribute("data-state")}:${e.getAttribute("title")}`));
  expect(after).toEqual(before);
});

test("the badges keep the scoreboard's rows: inside their column, nothing overlapping, no sideways scroll", async ({ page }) => {
  await openHistory(page, "SUPPORT");
  await openMatch(page, 0);
  await showGamePage(page.getByTestId("match-breakdown").first(), "board");
  const rows = page.locator('[data-testid="participant"]:not([data-removed])');
  for (let i = 0; i < (await rows.count()); i++) {
    const row = rows.nth(i);
    const badge = (await row.getByTestId("participant-rank").boundingBox())!;
    const box = (await row.boundingBox())!;
    const name = (await row.getByTestId("participant-name").boundingBox())!;
    // Inside its row and over none of the row's other parts (the name, the K/D/A, the build, CS and
    // damage, the score): below the name on a wider scoreboard; on a phone, since the one scrolling
    // view of 7 Dec 2026, after the name on its line (the name gives way, the rank stays whole).
    expect(badge.x).toBeGreaterThanOrEqual(box.x - 0.5);
    expect(badge.x + badge.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
    if ((page.viewportSize()?.width ?? 1440) >= 768) expect(badge.y).toBeGreaterThanOrEqual(name.y + name.height - 1);
    // (A table row under 30rem draws its build under the name, "participant-items-phone"; a phone's stacked row has none.)
    for (const id of ["participant-name", "participant-kda", "participant-items", "participant-items-phone", "participant-cs", "participant-score"]) {
      if (!(await row.getByTestId(id).count())) continue;
      const other = await row.getByTestId(id).boundingBox();
      if (!other) continue;
      const overlaps = badge.x < other.x + other.width - 0.5 && other.x < badge.x + badge.width - 0.5 && badge.y < other.y + other.height - 0.5 && other.y < badge.y + badge.height - 0.5;
      expect(overlaps, `row ${i}: the rank over ${id}`).toBe(false);
    }
    expect(badge.height).toBeLessThanOrEqual(17);
    // On a phone its words whole, never shortened to a letter or two (its own line there since Release
    // 16); a wider scoreboard keeps the one-line row, where a long rank may end in an ellipsis (its
    // title and the screen reader's words hold it whole).
    const words = row.getByTestId("participant-rank-text");
    if ((page.viewportSize()?.width ?? 1440) < 768 && (await words.count())) expect(await words.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), `row ${i}: the rank whole`).toBe(true);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});
