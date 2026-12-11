import { expect, test, type Page } from "./test";
import { openDataStatus } from "./data-status";
import { inTheFlow } from "./match-history";
import { rosterEntry } from "./member-account";
import { optionsOf, pick } from "./select";
import { AxeBuilder } from "@axe-core/playwright";

/*
  Kills and multikills (domain/multikills): the profile's Season performance adds up each game's
  own kills (Total kills) and Riot's multikill counts over the same games as its other figures, as
  five plain cards, and its status (the ⓘ beside Refresh) says how many of those games have them;
  All Champions has both per champion; Match History marks each game's largest multikill. Demo games are synthetic. Every game of Demo Top
  carries the counts; Demo Support's older games were "stored before the counts were kept", like
  most real accounts' until the figures backfill reaches them: some still to fetch, some no longer
  at Riot (server/demo/seed.ts).
*/

test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([{ name: "uniiverse_view", value: "player", url: baseURL! }]);
});

async function profileOf(page: Page, name: string): Promise<string> {
  await page.goto("/players");
  // On a desktop window the roster is paged (A to Z), and the accounts earlier specs made can put a player past the first page.
  return (await (await rosterEntry(page, name)).getAttribute("href"))!;
}

/**
 * A phone's Sort by (narrow rows, under 640px). A choice made before the page's code runs is lost
 * (React puts the control back as it hydrates), so it is made again until the first row shows the
 * figure it sorts by, under that figure's name.
 */
async function sortOnPhone(page: Page, key: string) {
  const select = page.locator("#all-champions-sort-by");
  const label = (await optionsOf(select)).find((o) => o.value === key)!.label;
  await expect(async () => {
    await pick(select, key);
    await expect(page.getByTestId("top-champion").first().getByTestId("champion-sorted-figure")).toContainText(label, { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
}

const seasonGames = async (page: Page) => Number((await page.getByTestId("season-record").textContent())!.replace(/,/g, "").trim());

const KINDS = [
  ["double", "Double kills"],
  ["triple", "Triple kills"],
  ["quadra", "Quadra kills"],
  ["penta", "Pentakills"],
] as const;

test("Overview: the multikill totals as figures of their own, from the same games as the others, with the champions in All Champions", async ({ page }) => {
  const href = await profileOf(page, "Demo Top");
  await page.goto(href);
  const strip = page.getByTestId("multikills");
  await expect(strip).toBeVisible();
  // Every game has its counts: complete, and the page's status (the ⓘ under the title, no banner)
  // says nothing about multikills.
  await expect(strip).toHaveAttribute("data-coverage", "complete");
  await expect(page.getByTestId("data-status")).toHaveCount(0);
  await expect(page.getByTestId("data-refresh")).toHaveCount(1);
  // Its breakdown (the ⓘ opens it) has no multikills part.
  const status = await openDataStatus(page);
  await expect(status.locator("[data-part]").first()).toBeVisible();
  await expect(status.locator("[data-part=multikills]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(status).toHaveCount(0);
  // The season card's multikills line: each kind with its total ("Double 33 · Triple 3 · Quadra 1 ·
  // Penta 0", PLAN S8a); screen readers hear the full names. Total kills is under the KDA.
  await expect(strip.getByTestId("stat-total-kills")).toHaveCount(0);
  await expect(page.getByTestId("stat-kda").getByTestId("stat-total-kills")).toHaveText(/^[\d,]+ kills?$/);
  const short = { double: "Double", triple: "Triple", quadra: "Quadra", penta: "Penta" } as const;
  for (const [key, label] of KINDS) await expect(strip.getByTestId(`multikill-${key}`)).toHaveText(new RegExp(`^${short[key]}${label}\\s*\\d+\\s*·?$`));
  // No heading of their own on screen (each count names itself); screen readers keep one.
  const heading = strip.getByRole("heading", { name: /^Multikills/ });
  await expect(heading).toHaveCount(1);
  expect((await heading.boundingBox())!.height).toBeLessThanOrEqual(1);
  // Inside the season's card, under its headline and supporting figures.
  expect(await strip.evaluate((el) => !!el.closest("[data-testid=season-figures]"))).toBe(true);
  // One group: every count (a zero too) in the same colour and weight, none highlighted for its
  // kind; in the colour and weight of the season's headline figures, smaller (they support them).
  const look = (testId: string) =>
    page.getByTestId(`${testId}-value`).evaluate((el) => {
      const s = getComputedStyle(el);
      return [s.color, s.fontSize, s.fontWeight];
    });
  const [season, kills] = [await look("stat-games"), await look("multikill-double")];
  expect([kills[0], kills[2]], "the season's colour and weight").toEqual([season[0], season[2]]);
  expect(parseFloat(kills[1]!), "smaller than the season's headline figures").toBeLessThan(parseFloat(season[1]!));
  for (const testId of KINDS.map(([key]) => `multikill-${key}`)) expect(await look(testId), `${testId}: its count`).toEqual(kills);
  // Doubles first; one line from a 375px phone's card (21rem) up (two on the narrowest phones,
  // wrapping between counts, never inside one), and the link to the champions at its end.
  const lineCounts = strip.getByTestId("multikill-tiles").locator("dl > div");
  await expect(lineCounts.first()).toHaveAttribute("data-testid", "multikill-double");
  const rem = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
  const room = (await page.getByTestId("season-figures").boundingBox())!.width / rem;
  const lines = () => lineCounts.evaluateAll((els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().top))).size);
  expect(await lines()).toBeLessThanOrEqual(room >= 21 ? 1 : 2);
  expect(await lineCounts.evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height > 30).length), "no count breaks inside").toBe(0);
  // A compact row: no per-champion or per-account lists of its own, and no filters of its own.
  await expect(strip.locator("details, ul, select, [role=radiogroup]")).toHaveCount(0);
  expect((await strip.boundingBox())!.height, "one line (two on the narrowest phones)").toBeLessThan(room >= 21 ? 44 : 64);
  // On the phones of 375 to 393px: one line, and at most three ⓘ on the first screen (UD.PO3: KDA and
  // Vision score explain themselves from their dotted-underlined labels, their tips unchanged).
  if (room < 34) {
    for (const [width, height] of [[375, 667], [393, 852]] as const) {
      await page.setViewportSize({ width, height });
      await expect.poll(lines, `${width}px: the multikills on one line`).toBe(1);
      const marks = await page.locator("main").evaluate((m) => [...m.querySelectorAll("button")].filter((b) => b.querySelector(":scope > span[aria-hidden]")?.textContent?.trim() === "i" && b.getBoundingClientRect().width > 0 && b.getBoundingClientRect().top < innerHeight).length);
      expect(marks, `${width}px: ⓘ on the first screen`).toBeLessThanOrEqual(3);
    }
    await expect(page.getByTestId("stat-kda").getByRole("button", { name: "KDA" })).toHaveAccessibleDescription("Kills plus assists for each death, across all these games.");
    await expect(page.getByTestId("stat-vision").getByRole("button", { name: "Vision score" })).toHaveAccessibleDescription(/^Riot's vision score per game/);
  }
  // The narrowest phone (320px): every label, figure and count whole, the season's other figures too.
  if (room < 34) {
    await page.setViewportSize({ width: 320, height: 568 });
    await expect.poll(lines).toBeLessThanOrEqual(2);
    const cut = await page.getByTestId("season-figures").evaluate((card) => [...card.querySelectorAll("div, span")].filter((d) => d.clientWidth > 1 && d.scrollWidth > d.clientWidth + 1 && getComputedStyle(d).overflow !== "visible").map((d) => d.textContent?.trim().slice(0, 24)));
    expect(cut, "320px: nothing in the season card cut short").toEqual([]);
    // Each figure's label stays in its own box, beside its ⓘ ("Damage/min" breaks after the "/";
    // it ran 17px under the ⓘ at 320). The check above leaves out boxes that let text overflow.
    const labels = () =>
      page.getByTestId("season-figures").evaluate((card) =>
        [...card.querySelectorAll<HTMLElement>("[data-testid^=stat-]:not([data-testid$=-value]) > div:first-child > span:first-child")].filter((s) => s.scrollWidth > s.clientWidth + 1).map((s) => s.textContent?.trim() ?? ""),
      );
    for (const width of [320, 360]) {
      await page.setViewportSize({ width, height: 568 });
      await expect.poll(labels, `${width}px: every figure's label inside its box`).toEqual([]);
    }
    expect(await page.getByTestId("stat-damage").locator(":scope > div:first-child > span:first-child").textContent(), "the break adds nothing to the label's text").toBe("Damage/min");
    await page.setViewportSize({ width: 375, height: 667 });
  }
  // The champions behind the totals are in All Champions, with the same filters, most multikills first.
  await page.goto(`${href}?mode=solo`);
  const solo = await seasonGames(page);
  await expect(page.getByTestId("multikills")).toHaveAttribute("data-coverage", "complete");
  expect(solo).toBeGreaterThan(0);
  // Clicked once the page has settled: as it hydrates, the filters swap the server's Game mode select for the app's own (e2e/select.ts,
  // `data-ready`), 2px wider, and at 1440 × 900 Season performance's scope line goes under its title, so the whole Overview moves
  // 14px down; a click aimed at the link a moment before landed beside it and the page stayed (as in Release 18).
  await expect(page.locator("#overview-mode")).toHaveAttribute("data-ready", "true");
  await page.getByTestId("multikills-by-champion").click();
  await expect(page).toHaveURL(/\/champions\?.*mode=solo.*sort=multikills/);
  const rows = page.getByTestId("top-champion");
  await expect(rows.first()).toBeVisible();
  const counts = await rows.evaluateAll((els) => els.map((e) => e.getAttribute("data-multikills")!).filter(Boolean).map((v) => v.split(",").map(Number)));
  // Rarest first: pentakills, then quadra, triple and double kills.
  const key = (m: number[]) => m[3]! * 1e9 + m[2]! * 1e6 + m[1]! * 1e3 + m[0]!;
  expect(counts.map(key)).toEqual([...counts.map(key)].sort((a, b) => b - a));
  // Together the champions are the Overview's totals: every game once.
  const total = counts.reduce((t, m) => t.map((v, i) => v + m[i]!), [0, 0, 0, 0]);
  // A filter changed keeps the sort the address held, with every other choice (it dropped ?sort= before Release 10).
  if (test.info().project.name === "desktop") {
    await pick(page.locator("#overview-mode"), "all");
    await expect(page).toHaveURL(/[?&]mode=all\b/);
    await expect(page).toHaveURL(/[?&]sort=multikills\b/);
  }
  await page.goto(`${href}?mode=solo`);
  for (const [i, [k]] of KINDS.entries()) await expect(page.getByTestId(`multikill-${k}-value`)).toHaveText(String(total[i]));
});

test("Total kills: each game's own kills over the same games as the other figures, per champion in All Champions, sortable", async ({ page }) => {
  const href = await profileOf(page, "Demo Top");
  await page.goto(`${href}?mode=solo`);
  const number = async (testId: string) => Number((await page.getByTestId(testId).innerText()).replace(/,/g, ""));
  const total = await number("stat-total-kills-value");
  expect(total).toBeGreaterThan(0);
  // The kills of every game, not the multikills added up: more than all the kills inside them. The cards show each multikill once,
  // at its largest (the demo's counters are nested, as Riot's appear to be: a pentakill is not also a double, a triple and a quadra here).
  const [double, triple, quadra, penta] = await Promise.all(KINDS.map(([k]) => number(`multikill-${k}-value`)));
  expect(total).toBeGreaterThan(2 * double! + 3 * triple! + 4 * quadra! + 5 * penta!);
  // Narrower filters, fewer kills; the role filter is one of them.
  await page.goto(`${href}?mode=solo&role=TOP`);
  expect(await number("stat-total-kills-value")).toBeLessThanOrEqual(total);

  // All Champions, same season and mode: each champion's kills, together the Overview's total (every game once).
  await page.goto(`${href}/champions?mode=solo`);
  const more = page.getByTestId("all-champions-more");
  if (await more.count()) await more.click();
  const rows = page.getByTestId("top-champion");
  await expect(rows.first()).toBeVisible();
  const kills = async () => rows.evaluateAll((els) => els.map((e) => e.getAttribute("data-kills")).filter((v): v is string => !!v).map(Number));
  expect((await kills()).reduce((a, b) => a + b, 0)).toBe(total);
  // Sorted by them: from the heading, or Sort by on phones.
  if (page.viewportSize()!.width < 768) await sortOnPhone(page, "kills");
  else await page.getByTestId("sort-kills").click();
  const sorted = await kills();
  expect(sorted).toEqual([...sorted].sort((a, b) => b - a));
  // The figure is in the row: its own column, or after the role on phones (the sorted figure).
  const first = rows.first();
  if (page.viewportSize()!.width < 640) await expect(first.getByTestId("champion-sorted-figure")).toContainText(`Kills ${sorted[0]!.toLocaleString("en")}`);
  else await expect(first.getByTestId("champion-kills").locator("[aria-hidden]")).toHaveText(sorted[0]!.toLocaleString("en"));
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
});

test("partial counts are said once, in the page's status (the ⓘ), and in each champion's row of All Champions; missing counts are never zeros", async ({ page }) => {
  const href = await profileOf(page, "Demo Support");
  await page.goto(href);
  const strip = page.getByTestId("multikills");
  await expect(strip).toHaveAttribute("data-coverage", "partial");
  // The cards carry no marks of their own, and no banner says it: the ⓘ under the title carries a
  // dot and the page's status, with both numbers (screen readers hear them with the cards too).
  await expect(strip).not.toContainText(/partial|from \d+ of/i);
  await expect(page.getByTestId("data-status")).toHaveCount(0);
  await expect(page.getByTestId("data-refresh")).toHaveAttribute("data-state", "partial");
  await expect(page.getByTestId("data-refresh-flag")).toBeVisible();
  const info = page.getByTestId("data-refresh-info");
  await expect(info).toHaveAccessibleName("Data status: Partial data");
  const games = await seasonGames(page);
  await expect(strip.getByRole("heading", { name: /^Multikills/ })).toHaveText(new RegExp(`^Multikills \\(counted in \\d+ of ${games} games\\)$`));
  // The ⓘ opens the breakdown (beside it, or a sheet on a phone), headed by the state.
  const bubble = await openDataStatus(page);
  await expect(bubble.getByRole("heading", { name: "Partial data" })).toBeVisible();
  const part = bubble.locator("[data-part=multikills]");
  const headline = (await part.getByTestId("data-refresh-part").textContent())!.trim();
  const [, counted, of] = /^Multikills counted in (\d+) of (\d+) games$/.exec(headline) ?? [];
  expect(Number(of)).toBe(games);
  expect(Number(counted)).toBeGreaterThan(0);
  expect(Number(counted)).toBeLessThan(games);
  // Why: still being fetched, and no longer at Riot.
  await expect(part).toContainText(/still being counted .* not complete yet/);
  await expect(part).toContainText(/\d+ games? (is|are) no longer available from Riot/);
  await page.keyboard.press("Escape");
  await expect(bubble).toHaveCount(0);
  // The totals still show, from the games that have them, and the section fits the screen.
  for (const [key] of KINDS) await expect(strip.getByTestId(`multikill-${key}`)).toBeVisible();
  const box = (await strip.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width + 0.5);
  expect(await strip.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  // The cards, Refresh and its ⓘ pass axe (WCAG 2.1 A/AA): contrast, names, list structure.
  const scan = await new AxeBuilder({ page }).include("[data-testid=multikills]").include("[data-testid=data-refresh]").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(scan.violations.filter((v) => v.impact === "critical" || v.impact === "serious").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);

  // All Champions: a champion whose games have no counts shows dashes, never zeros; partial ones are marked.
  await page.goto(`${href}/champions`);
  const rows = page.getByTestId("top-champion");
  await expect(rows.first()).toBeVisible();
  await expect(page.getByTestId("multikill-legend")).toBeVisible();
  const none = rows.and(page.locator("[data-multikill-coverage=none]")).first();
  const partial = rows.and(page.locator("[data-multikill-coverage=partial]")).first();
  await expect(none).toHaveAttribute("data-multikills", "");
  const phone = page.viewportSize()!.width < 640;
  if (phone) {
    // Narrow rows, sorted by multikills: the rarest kind after the role, a dash where nothing is counted yet.
    await sortOnPhone(page, "multikills");
    await expect(none.getByTestId("champion-sorted-figure")).toContainText("Multikills —");
    await expect(partial.getByTestId("champion-sorted-figure")).toContainText(/Multikills (\d+ (double|triple|quadra|penta)|none)\*/);
  } else {
    // Tablets and narrower desktops: one Multikills column, the rarest kind.
    await expect(none.getByTestId("champion-multikills")).toHaveText(/^—/);
    await expect(partial.getByTestId("champion-multikills")).toContainText("*");
    // Wide: the four kinds in their own columns, dashes where nothing is counted.
    await page.setViewportSize({ width: 1680, height: 1000 });
    for (const [key] of KINDS) {
      await expect(none.getByTestId(`champion-${key}`)).toHaveText(/^—/);
      await expect(partial.getByTestId(`champion-${key}`)).toContainText(/^\d+\*/);
    }
    await expect(none.getByTestId("champion-multikills")).toBeHidden();
  }
});

test("All Champions: multikills sort from their headings (or Sort by on phones) and follow the page's filters", async ({ page }) => {
  const href = await profileOf(page, "Demo Top");
  await page.goto(`${href}/champions`);
  const rows = page.getByTestId("top-champion");
  await expect(rows.first()).toBeVisible();
  const multikills = () => rows.evaluateAll((els) => els.map((e) => e.getAttribute("data-multikills") ?? "").map((v) => (v ? v.split(",").map(Number) : null)));
  const phone = page.viewportSize()!.width < 640;
  const sortBy = async (key: "double" | "penta" | "multikills") => {
    if (phone) await sortOnPhone(page, key);
    else await page.getByTestId(`sort-${key}`).click();
  };
  if (!phone) await page.setViewportSize({ width: 1680, height: 1000 });
  // Double kills, most first; then the other way round. Champions without counts always last.
  await sortBy("double");
  let m = await multikills();
  const doubles = m.filter((v): v is number[] => !!v).map((v) => v[0]!);
  expect(doubles).toEqual([...doubles].sort((a, b) => b - a));
  expect(m.slice(doubles.length).every((v) => v === null)).toBe(true);
  // Pentakills: the rarest kind first, so ties go to quadra, triple and double kills.
  await sortBy(phone ? "multikills" : "penta");
  m = await multikills();
  const key = (v: number[]) => v[3]! * 1e9 + v[2]! * 1e6 + v[1]! * 1e3 + v[0]!;
  const ranked = m.filter((v): v is number[] => !!v).map(key);
  expect(ranked).toEqual([...ranked].sort((a, b) => b - a));
  // A filter of the page (the role played) narrows each champion's multikills like every other figure.
  const allRows = await rows.count();
  await page.goto(`${href}/champions?role=TOP&sort=multikills`);
  await expect(rows.first()).toBeVisible();
  expect(await rows.count()).toBeLessThanOrEqual(allRows);
  for (const role of await rows.locator("[data-open-champion]").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""))) expect(role).toMatch(/, Top:/);
  // Never a sideways scroll.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
});

/** How many of the page's multikill marks are drawn in the accent colour (text or background). */
const accentMarks = (page: Page, testId: string) =>
  page.evaluate((id) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--color-accent)";
    document.body.append(probe);
    const accent = getComputedStyle(probe).color;
    probe.remove();
    const rgb = accent.replace(/^rgba?\(|\)$/g, "").split(",").slice(0, 3).map((n) => n.trim()).join(",");
    return [...document.querySelectorAll(`[data-testid=${id}]`)].filter((el) => {
      const s = getComputedStyle(el);
      return s.color === accent || s.backgroundColor.replace(/\s/g, "").includes(rgb.replace(/\s/g, ""));
    }).length;
  }, testId);

test("Match History marks a game's largest multikill, and nothing else", async ({ page }) => {
  const href = await profileOf(page, "Demo Top");
  await page.goto(`${href}/matches`);
  await expect(page.getByTestId("match-card").first()).toBeVisible();
  const marks = page.getByTestId("match-multikill");
  await expect(marks.first()).toBeVisible();
  for (const text of await marks.allTextContents()) expect(text.trim()).toMatch(/^(Double kill|Triple kill|Quadra kill|Pentakill)$/);
  // On the text hierarchy, never in the accent (the links' colour) beside the card's Victory, MVP and ACE (Release 19, V6).
  expect(await accentMarks(page, "match-multikill"), "no multikill drawn in the accent").toBe(0);
  // The card's button names it too, for screen readers.
  const marked = page.getByTestId("match-card").filter({ has: marks.first() }).first();
  await expect(marked.getByTestId("match-row")).toHaveAttribute("aria-label", /, (double kill|triple kill|quadra kill|pentakill)\. Show the match details\.$/);
});

test("Team Matches marks each member's largest multikill beside their K/D/A", async ({ page }) => {
  // The flow's first 20 games on a desktop (inTheFlow): the workspace's page size, written a moment after the page arrives,
  // would change the list between the two counts below.
  await inTheFlow(page);
  await page.goto("/matches");
  await expect(page.getByTestId("together-game").first()).toBeVisible();
  const marks = page.locator("[data-testid='together-multikill']:visible");
  await expect(marks.first()).toBeVisible();
  for (const text of await marks.allTextContents()) expect(text.trim()).toMatch(/^(Double kill|Triple kill|Quadra kill|Pentakill)$/);
  // Each one inside a member's cell, never on its own.
  expect(await page.getByTestId("together-member").locator("[data-testid='together-multikill']:visible").count()).toBe(await marks.count());
  expect(await accentMarks(page, "together-multikill"), "no multikill drawn in the accent").toBe(0);
});

test("a member's multikills read the same on the profile and on Team Leaderboards: each multikill once, at its largest", async ({ page }) => {
  // The board: the season's supported games, every role; the profile's Overview by default is the same season, every queue and role.
  await page.goto("/leaderboards");
  await expect(page.getByTestId("leaderboards")).toHaveAttribute("data-ready", "true");
  const row = page.locator("[data-testid=multikill-row][data-status=ranked]").first();
  const id = (await row.getAttribute("data-player-id"))!;
  const board = await row.evaluate((e) => ["data-double", "data-triple", "data-quadra", "data-penta"].map((k) => Number(e.getAttribute(k))));
  // Each kind counted once, no multipliers: the row's Total is the sum of its four kinds.
  expect(Number(await row.getAttribute("data-total")), "Total = Double + Triple + Quadra + Penta").toBe(board.reduce((a, b) => a + b, 0));
  expect(board.some((n) => n > 0), "a member with multikills to compare").toBe(true);
  await page.goto(`/players/${id}`);
  const strip = page.getByTestId("multikills");
  await expect(strip).toBeVisible();
  const profile = await Promise.all(KINDS.map(async ([k]) => Number((await page.getByTestId(`multikill-${k}-value`).innerText()).replace(/,/g, ""))));
  expect(profile, "the profile's double, triple, quadra and pentakills: the board's").toEqual(board);
});
