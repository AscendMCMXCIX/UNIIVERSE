import { expect, test, type Locator, type Page } from "./test";
import { widenText } from "./wide-text";
import { expectNoSeriousAxe } from "./axe";
import { optionsOf, pick, ready as selectReady, shownLabel } from "./select";

/*
  CHAMPION INTEL's builds and runes from the global sample (docs/CHAMPION_INTEL.md, "Builds and
  runes"; docs/GLOBAL_BUILDS.md, "What the page shows"), on the in-memory demo's seeded counts
  (server/demo/global-builds.ts; Data Dragon pinned at 16.22.1, so the current patch is 26.22 and the
  window 26.20 to 26.22, its three patches counted together): Thresh on Summoner's Rift in support
  (his most common role) and the bot lane (a small sample), his rune page clearly the most common
  and his boots close; Leona in support; Ahri on the previous patch only (shown, pooled); Cassiopeia
  with too few games; Garen and Jinx with Arena too (counted on two patches) and ARAM (counted on
  three, since 1 Dec 2026: Jinx's plenty, Garen's a small sample); every other champion (Nasus) not
  collected yet; ARAM: Mayhem never, and never ARAM's. The category (build=; an old link's lane=
  and queue= are ignored since 1 Dec 2026), the role (role=, the most common left out), the source line
  and its ⓘ, the parts with up to three choices and their figures (win rates on Summoner's Rift
  and ARAM), Compare's group switch and level rows (ARAM's too), Summoner's Rift's rank control (All
  ranks or one rank group, rank= in the address, since 1 Dec 2026: Thresh in Gold–Platinum shown as
  Support alone, Ahri's Gold–Platinum too few with its way back), phones and tablets with nothing
  wider than the screen, the desktop on one screen, and axe.
*/

/** The desktop project at the flow's board (outside the one-screen workspace's least height), as the page is outside the workspace. A test that sets its own size keeps it. */
const FLOW_DESKTOP = { width: 1440, height: 640 };

test.beforeEach(async ({ context, baseURL, page }, info) => {
  await context.addCookies([{ name: "uniiverse_view", value: "player", url: baseURL! }]);
  if (info.project.name === "desktop") await page.setViewportSize(FLOW_DESKTOP);
});

const builds = (page: Page, n: 1 | 2 = 1) => page.locator(`[data-testid="lookup-panel"][data-panel="${n}"] [data-testid="lookup-builds-view"]`);
const part = (page: Page, name: string, n: 1 | 2 = 1) => builds(page, n).locator(`[data-testid="lookup-build-part"][data-part="${name}"]`);
const category = (page: Page, value: string, n: 1 | 2 = 1) => builds(page, n).locator(`[data-testid="lookup-build-category"] [data-value="${value}"]`);
const ready = (page: Page) => expect(page.getByTestId("lookup-view")).toHaveAttribute("data-ready", "true");
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const scrollers = (page: Page) => page.evaluate(() => [...document.querySelectorAll("main *")].filter((e) => /(auto|scroll)/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1).length);
const RIFT = ["page", "spells", "skills", "start", "boots", "core", "build", "item4", "item5", "item6"];
/** Compare's three groups. */
const GROUPS = { runes: ["page", "spells", "skills"], early: ["start", "boots", "core"], build: ["build", "item4", "item5", "item6"] };
/** ARAM's line: the Howling Abyss's ARAM only, never ARAM: Mayhem (src/domain/global-builds-words.ts ARAM_ONLY). */
const ARAM_ONLY = "Howling Abyss ARAM only; ARAM: Mayhem is private and not counted.";
/** The team builds' words (retired 30 Nov 2026), anywhere in a section ("Ranked Solo/Duo" and "Master+" are the global sample's own since 1 Dec 2026: Summoner's Rift's queue and a rank group). */
const TEAM_WORDS = /in the team's matches|team's (?:stored )?(?:matches|games)|Ranked Flex|Highest win rate/i;
const rank = (page: Page, n: 1 | 2 = 1) => builds(page, n).getByTestId("lookup-build-rank-select");
/** Summoner's Rift's source line's ⓘ (src/domain/global-builds-words.ts RIFT_SOURCE_TIP). */
const RIFT_SOURCE_TIP = "Ranked Solo/Duo games of players on the ranked ladders of every region and tier, weighted by ladder size. A sample, not every game; the team's own games play no part.";
/** A layout measure keeps this much room, so text a little wider (CI's browser) never flips it. */
const MARGIN = 12;
const param = (page: Page, name: string) => new URL(page.url()).searchParams.get(name);
/** What an element shows in words: its ⓘ's words for a screen reader (each InfoTip keeps them in the page) and a bare ⓘ's mark left out. */
const seen = (l: Locator) =>
  l.evaluate((e) => {
    // The rank control reads as the option it shows (its list's other labels and a native select's options are not shown).
    const shown = [...e.querySelectorAll('[data-testid="lookup-build-rank-select"]')].map((r) => (r instanceof HTMLSelectElement ? (r.selectedOptions[0]?.textContent ?? "") : (r.querySelector("[data-select-label]")?.textContent ?? "")));
    const c = e.cloneNode(true) as HTMLElement;
    c.querySelectorAll('[data-testid="lookup-build-rank-select"]').forEach((r, i) => r.replaceWith(shown[i] ?? ""));
    c.querySelectorAll(".sr-only, button > span[aria-hidden]").forEach((x) => x.remove());
    return c.textContent?.replace(/\s+/g, " ").trim() ?? "";
  });

test("Summoner's Rift by default: the champion's most common role, the others offered with their shares, the source line and its ⓘ, every part with up to three choices", async ({ page }) => {
  await page.goto("/lookup?champion=Thresh");
  await ready(page);
  const view = builds(page);
  await expect(view).toHaveAttribute("data-status", "shown");
  await expect(view).toHaveAttribute("data-category", "rift");
  await expect(view.getByRole("heading", { name: "Builds and runes" })).toBeVisible();
  // The four categories (ARAM since 1 Dec 2026, beside ARAM: Mayhem), Summoner's Rift chosen; the address names none.
  const choice = view.getByTestId("lookup-build-category");
  await expect(choice).toHaveAccessibleName("Thresh's builds: game mode");
  await expect(choice.getByRole("radio")).toHaveText(["Summoner's Rift", "Arena", "ARAM", "ARAM: Mayhem"]);
  await expect(view.getByTestId("lookup-build-aram-only")).toHaveCount(0);
  await expect(category(page, "rift")).toHaveAttribute("aria-checked", "true");
  expect(param(page, "build")).toBeNull();
  // The most common role (support), the bot lane offered beside it with its share.
  await expect(view).toHaveAttribute("data-role", "SUPPORT");
  await expect(view).toHaveAttribute("data-default-role", "SUPPORT");
  const roles = view.getByTestId("lookup-build-role");
  await expect(roles).toHaveAccessibleName("Thresh's builds by role");
  await expect(roles.getByRole("radio")).toHaveText([/^Support\s*95%/, /^Bottom\s*5%/]);
  await expect(roles.getByRole("radio", { name: /^Support 95%/ })).toHaveAttribute("aria-checked", "true");
  // The source line: Ranked Solo/Duo's sample, its games over the window, all regions, the rank control (All ranks), the last 3 patches counted together (the owner's requests of 1 Dec 2026).
  const source = view.getByTestId("lookup-build-source");
  await expect(source).toHaveAttribute("data-line", "Ranked Solo/Duo sample · 163,630 games · all regions · All ranks · last 3 patches");
  expect(await seen(source)).toBe("Ranked Solo/Duo sample · 163,630 games · all regions · All ranks · last 3 patches");
  await expect(source).toHaveAttribute("data-current-patch", "26.22");
  await expect(source).toHaveAttribute("data-patches", "26.22 26.21 26.20");
  await expect(view.getByTestId("lookup-build-source-tip")).toHaveAccessibleDescription(RIFT_SOURCE_TIP);
  await expect(rank(page)).toHaveAccessibleName("Thresh's builds: rank");
  expect(await shownLabel(rank(page))).toBe("All ranks");
  expect(param(page, "rank")).toBeNull();
  expect(await seen(view.getByTestId("lookup-build-role-games"))).toBe("2,821 games as Support");
  await expect(view.getByTestId("lookup-build-role-games")).toHaveAttribute("data-small", "false");
  // Every part, in two groups side by side on the desktop.
  await expect(view.getByTestId("lookup-build-part")).toHaveCount(RIFT.length);
  expect(await view.getByTestId("lookup-build-part").evaluateAll((els) => els.map((e) => e.getAttribute("data-part")))).toEqual(RIFT);
  for (const name of RIFT) {
    const p = part(page, name);
    await expect(p, name).toHaveAttribute("data-status", "shown");
    const options = p.getByTestId("lookup-build-option");
    const n = await options.count();
    expect(n, name).toBeGreaterThanOrEqual(1);
    expect(n, name).toBeLessThanOrEqual(3);
    // Most common first; each from 10 games and 5%; the first marked as the lead.
    const shares = await options.evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-share"))));
    expect(shares, name).toEqual([...shares].sort((a, b) => b - a));
    expect(shares.every((s) => s >= 0.05), name).toBe(true);
    expect(shares.reduce((a, b) => a + b, 0), name).toBeLessThanOrEqual(1.0001);
    await expect(options.first(), name).toHaveAttribute("data-lead", "true");
  }
  // Runes: the whole page with its shards, three choices, clearly the most common, each with its win rate.
  const runes = part(page, "page");
  await expect(runes).toHaveAttribute("data-clear", "true");
  await expect(runes.getByTestId("lookup-build-clear")).toHaveText("Most common");
  await expect(runes.getByTestId("lookup-build-close")).toHaveCount(0);
  await expect(runes.getByTestId("lookup-build-option")).toHaveCount(3);
  await expect(runes.getByTestId("lookup-build-share")).toHaveText(["56%", "30%", "13%"]);
  await expect(runes.getByTestId("lookup-build-option").first().locator("[data-tree]")).toHaveCount(3);
  await expect(runes.getByTestId("lookup-build-option").first().locator('[data-tree="shards"] img, [data-tree="shards"] [role=img]')).toHaveCount(3);
  // Each shard by its name (CommunityDragon's, stored with the patch; the demo's copy: OD7, settled 1 Dec 2026), never its row's ("Offense shard").
  const shards = runes.getByTestId("lookup-build-option").first().locator('[data-tree="shards"]').getByRole("img");
  for (const [i, name] of ["Ability Haste", "Adaptive Force", "Health Scaling"].entries()) await expect(shards.nth(i)).toHaveAccessibleName(name);
  await expect(runes.getByTestId("lookup-build-win")).toHaveCount(3);
  // Boots: the top two are close, so none is called the most common.
  const boots = part(page, "boots");
  await expect(boots).toHaveAttribute("data-clear", "false");
  await expect(boots.getByTestId("lookup-build-close")).toHaveText("Close");
  await expect(boots.getByTestId("lookup-build-clear")).toHaveCount(0);
  await expect(boots.getByTestId("lookup-build-share")).toHaveText(["48%", "46%", "6%"]);
  // From 100 games a choice has its win rate (the third boots: 153 games over the three patches).
  await expect(boots.getByTestId("lookup-build-option").nth(2)).toHaveAttribute("data-win", /.+/);
  // The core items and the completed build in purchase order.
  await expect(part(page, "core").getByTestId("lookup-build-option").first().locator("img, [role=img]")).toHaveCount(3);
  await expect(part(page, "build").getByTestId("lookup-build-option").first().locator("img, [role=img]")).toHaveCount(5);
  // Nothing of the team's games, of Master+ or the team's queues, and no player's identity.
  expect(await view.textContent()).not.toMatch(TEAM_WORDS);
  // (A choice's data-key is its stored ids: a rune page writes its shards after a "#".)
  expect(await view.evaluate((v) => [v.textContent ?? "", ...[...v.querySelectorAll("*")].flatMap((e) => [...e.attributes].filter((a) => a.name !== "data-key").map((a) => a.value))].join(" "))).not.toMatch(/#[A-Za-z0-9]{2,5}\b|[A-Za-z0-9_-]{60,}/);
});

test("each ⓘ says one thing in plain words, every win rate with its likely range, by keyboard and by touch", async ({ page }, info) => {
  await page.goto("/lookup?champion=Thresh");
  await ready(page);
  const win = part(page, "page").getByTestId("lookup-build-win").first();
  await expect(win).toHaveText("50% won");
  await expect(win).toHaveAccessibleDescription(/^Won 50% of 1,583 games, likely \d{1,2}–\d{1,2}%\. A record of these games, not a forecast\.$/);
  // Every patch's seats pooled: 1,600 + 1,200 + 900.
  // Summoner's Rift is Ranked Solo/Duo alone (1 Dec 2026): every player in its games is ranked, so ladder size alone weighs them.
  await expect(builds(page).getByTestId("lookup-build-games")).toHaveAccessibleDescription(/^3,700 of Thresh's games were seen\. Weighted by ladder size, they count as 2,821 games/);
  await expect(part(page, "boots").getByTestId("lookup-build-close")).toHaveAccessibleDescription("The top choices are played about as often: the sample cannot tell which is more common.");
  // Each choice in words for a screen reader: its share of the part's games, and its games.
  await expect(part(page, "page").getByTestId("lookup-build-option").first()).toContainText(/56% of 2,821 games with a rune page played this rune page and stat shards \(1,583 games, weighted\)\./);
  if (info.project.name === "desktop") {
    await win.focus();
    await expect(page.getByTestId("lookup-build-win-bubble")).toBeVisible();
    await page.keyboard.press("Escape");
  } else {
    await win.tap();
    await expect(page.getByTestId("lookup-build-win-bubble")).toBeVisible();
  }
});

test("the role is chosen here, with no request: the bot lane's own builds (a small sample), kept in the address, the most common left out; a role with no builds opens the most common", async ({ page }) => {
  await page.goto("/lookup?champion=Thresh");
  await ready(page);
  let requests = 0;
  page.on("request", (r) => r.url().includes("/lookup") && r.resourceType() !== "image" && (requests += 1));
  const roles = builds(page).getByTestId("lookup-build-role");
  await roles.locator('[data-value="ADC"]').click();
  await expect(builds(page)).toHaveAttribute("data-role", "ADC");
  await expect(page).toHaveURL(/\/lookup\?champion=Thresh&role=ADC$/);
  await expect(builds(page).getByTestId("lookup-build-role-games")).toHaveAttribute("data-small", "true");
  expect(await seen(builds(page).getByTestId("lookup-build-role-games"))).toMatch(/^153 games as Bottom\s*small sample$/);
  await expect(builds(page).getByTestId("lookup-build-small")).toHaveAccessibleDescription(/^Fewer than 500 games once weighted/);
  // Its own parts: the sixth item too few (41 games), said in words.
  await expect(part(page, "item6")).toHaveAttribute("data-status", "few");
  await expect(part(page, "item6")).toContainText("Too few games yet (41 games)");
  // A choice under 100 games has no win rate (its most common core items: 69 games).
  await expect(part(page, "core").getByTestId("lookup-build-option").first()).not.toHaveAttribute("data-win", /.+/);
  await expect(part(page, "core").getByTestId("lookup-build-win")).toHaveCount(0);
  await roles.locator('[data-value="SUPPORT"]').click();
  await expect(builds(page)).toHaveAttribute("data-role", "SUPPORT");
  await expect(page).toHaveURL(/\/lookup\?champion=Thresh$/);
  expect(requests).toBe(0);
  // A shared link with a role the champion has no builds in: the most common.
  await page.goto("/lookup?champion=Thresh&role=MID");
  await ready(page);
  await expect(builds(page)).toHaveAttribute("data-role", "SUPPORT");
  await page.goto("/lookup?champion=Thresh&role=ADC");
  await ready(page);
  await expect(builds(page)).toHaveAttribute("data-role", "ADC");
});

test("the category is chosen here, with no request, in the address as build= (never queue=): Arena's shares and games with no win rate and the line that says why, ARAM: Mayhem's one line, a reload keeps it", async ({ page }) => {
  await page.goto("/lookup?champion=Garen");
  await ready(page);
  let requests = 0;
  page.on("request", (r) => r.url().includes("/lookup") && r.resourceType() !== "image" && (requests += 1));
  await category(page, "arena").click();
  const view = builds(page);
  await expect(view).toHaveAttribute("data-category", "arena");
  await expect(view).toHaveAttribute("data-status", "shown");
  await expect(page).toHaveURL(/\/lookup\?champion=Garen&build=arena$/);
  expect(param(page, "queue")).toBeNull();
  // The demo's Arena sample holds 12 of the 15 regions on two patches: the line says so, and its ⓘ (changed 30 Nov 2026, review ops-4: it said all regions).
  await expect(view.getByTestId("lookup-build-source")).toHaveAttribute("data-line", "Global sample · 15,990 games · 12 of 15 regions, all ranks · last 2 patches");
  expect(await seen(view.getByTestId("lookup-build-source"))).toBe("Global sample · 15,990 games · 12 of 15 regions, all ranks · last 2 patches");
  await expect(view.getByTestId("lookup-build-source")).toHaveAttribute("data-patches", "26.22 26.21");
  await expect(view.getByTestId("lookup-build-source-tip")).toHaveAccessibleDescription("Public matches from the ranked ladders of 12 of 15 regions, every tier, weighted by ladder size. A sample, not every game; the team's own games play no part.");
  expect(await seen(view.getByTestId("lookup-build-role-games"))).toBe("619 games");
  await expect(view.getByTestId("lookup-build-no-win")).toHaveText("No win rates: Riot does not allow them for Arena augments and items.");
  // Not split by rank, and why; no rank control (1 Dec 2026).
  await expect(view.getByTestId("lookup-build-not-split")).toHaveText("Not split by rank: their matchmaking does not follow ranked tiers.");
  await expect(view.getByTestId("lookup-build-rank")).toHaveCount(0);
  // No role in Arena, no win rate anywhere, no range.
  await expect(view.getByTestId("lookup-build-role")).toHaveCount(0);
  await expect(view.getByTestId("lookup-build-win")).toHaveCount(0);
  expect(await view.getByTestId("lookup-build-option").evaluateAll((els) => els.filter((e) => e.hasAttribute("data-win")).length)).toBe(0);
  expect(await view.getByTestId("lookup-build-part").evaluateAll((els) => els.map((e) => e.getAttribute("data-part")))).toEqual(["augments", "aitems", "boots", "skills"]);
  // Augments by name (and rarity), never an id; their top ones close.
  const augments = part(page, "augments");
  await expect(augments.getByTestId("lookup-build-choice")).toHaveText([/^Goliath\s*prismatic$/, /^Courage of the Colossus\s*prismatic$/, /^Tank Engine\s*gold$/]);
  await expect(augments.getByTestId("lookup-build-close")).toHaveText("Close");
  await expect(part(page, "boots").getByTestId("lookup-build-choice").nth(2)).toHaveText("No boots");
  // ARAM: Mayhem: one line, Riot keeps its matches private.
  await category(page, "mayhem").click();
  await expect(view).toHaveAttribute("data-status", "blocked");
  await expect(view.getByTestId("lookup-build-state")).toHaveText("ARAM: Mayhem builds aren't available, as Riot keeps these matches private.");
  await expect(page).toHaveURL(/\/lookup\?champion=Garen&build=mayhem$/);
  await expect(view.getByTestId("lookup-build-part")).toHaveCount(0);
  // Never ARAM's view, nor its line.
  await expect(view.getByTestId("lookup-build-aram-only")).toHaveCount(0);
  expect(requests).toBe(0);
  // A reload keeps the category; Summoner's Rift again leaves the address.
  await page.reload();
  await ready(page);
  await expect(builds(page)).toHaveAttribute("data-category", "mayhem");
  await category(page, "rift").click();
  await expect(page).toHaveURL(/\/lookup\?champion=Garen$/);
  await expect(builds(page)).toHaveAttribute("data-role", "TOP");
  // A champion with no Arena games counted: not collected yet, in one line; the old builds source in a link is ignored.
  await page.goto("/lookup?champion=Thresh&build=arena&source=master");
  await ready(page);
  await expect(builds(page)).toHaveAttribute("data-status", "none");
  expect(await seen(builds(page).getByTestId("lookup-build-state"))).toBe("Arena builds are not collected yet");
  await expect(page).toHaveURL(/\/lookup\?champion=Thresh&build=arena$/);
});

// Added 1 Dec 2026 (the owner's request: "Be sure to include ARAAM in the builds and runes not just mayhem").
test("ARAM is its own choice, with no request, in the address as build=aram: Summoner's Rift's parts with no role, win rates, its own sample and the line that it is not ARAM: Mayhem", async ({ page }) => {
  await page.goto("/lookup?champion=Garen");
  await ready(page);
  let requests = 0;
  page.on("request", (r) => r.url().includes("/lookup") && r.resourceType() !== "image" && (requests += 1));
  const view = builds(page);
  await category(page, "aram").click();
  await expect(view).toHaveAttribute("data-category", "aram");
  await expect(view).toHaveAttribute("data-status", "shown");
  await expect(page).toHaveURL(/\/lookup\?champion=Garen&build=aram$/);
  expect(param(page, "queue")).toBeNull();
  await expect(category(page, "aram")).toHaveAttribute("aria-checked", "true");
  await expect(category(page, "mayhem")).toHaveAttribute("aria-checked", "false");
  // ARAM's own sample: every region, the last 3 patches (71,650 games), never Summoner's Rift's (163,630) nor Arena's.
  const source = view.getByTestId("lookup-build-source");
  await expect(source).toHaveAttribute("data-line", "Global sample · 71,650 games · all regions, all ranks · last 3 patches");
  expect(await seen(source)).toBe("Global sample · 71,650 games · all regions, all ranks · last 3 patches");
  await expect(source).toHaveAttribute("data-patches", "26.22 26.21 26.20");
  // Garen's ARAM games: a small sample, no role.
  expect(await seen(view.getByTestId("lookup-build-role-games"))).toMatch(/^304 games\s*small sample$/);
  await expect(view.getByTestId("lookup-build-games")).toHaveAccessibleDescription(/^400 of Garen's games were seen\./);
  await expect(view.getByTestId("lookup-build-role")).toHaveCount(0);
  await expect(view.getByTestId("lookup-build-one-role")).toHaveCount(0);
  await expect(view).not.toHaveAttribute("data-role", /.+/);
  // The line that says which ARAM: the Howling Abyss's, ARAM: Mayhem not counted. No Arena line.
  await expect(view.getByTestId("lookup-build-aram-only")).toHaveText(ARAM_ONLY);
  await expect(view.getByTestId("lookup-build-no-win")).toHaveCount(0);
  // Not split by rank, and why; no rank control (1 Dec 2026).
  await expect(view.getByTestId("lookup-build-not-split")).toHaveText("Not split by rank: their matchmaking does not follow ranked tiers.");
  await expect(view.getByTestId("lookup-build-rank")).toHaveCount(0);
  // Summoner's Rift's parts, each with up to three choices, most common first.
  expect(await view.getByTestId("lookup-build-part").evaluateAll((els) => els.map((e) => e.getAttribute("data-part")))).toEqual(RIFT);
  for (const name of RIFT) {
    const options = part(page, name).getByTestId("lookup-build-option");
    const shares = await options.evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-share"))));
    expect(shares.length, name).toBeGreaterThanOrEqual(1);
    expect(shares.length, name).toBeLessThanOrEqual(3);
    expect(shares, name).toEqual([...shares].sort((a, b) => b - a));
  }
  // ARAM's rune page and spells (Flash and Mark), apart from his Summoner's Rift ones; a win rate from 100 games with its range, none under.
  const runes = part(page, "page");
  await expect(runes.getByTestId("lookup-build-share")).toHaveText(["75%", "25%"]);
  await expect(runes.getByTestId("lookup-build-win")).toHaveCount(1);
  await expect(runes.getByTestId("lookup-build-win")).toHaveText("58% won");
  await expect(runes.getByTestId("lookup-build-win")).toHaveAccessibleDescription(/^Won 58% of 226 games, likely \d{1,2}–\d{1,2}%\. A record of these games, not a forecast\.$/);
  await expect(runes.getByTestId("lookup-build-option").nth(1)).not.toHaveAttribute("data-win", /.+/);
  await expect(part(page, "spells").getByTestId("lookup-build-option").first()).toHaveAttribute("data-key", "4,32");
  await expect(part(page, "item6")).toHaveAttribute("data-status", "shown");
  expect(await view.textContent()).not.toMatch(TEAM_WORDS);
  expect(requests).toBe(0);
  // ARAM: Mayhem is the other choice: its one line, never ARAM's builds.
  await category(page, "mayhem").click();
  await expect(view).toHaveAttribute("data-status", "blocked");
  await expect(view.getByTestId("lookup-build-state")).toHaveText("ARAM: Mayhem builds aren't available, as Riot keeps these matches private.");
  await expect(view.getByTestId("lookup-build-part")).toHaveCount(0);
  // A reload keeps ARAM.
  await category(page, "aram").click();
  await page.reload();
  await ready(page);
  await expect(builds(page)).toHaveAttribute("data-category", "aram");
  await expect(builds(page)).toHaveAttribute("data-status", "shown");
  // A champion with no ARAM games counted: not collected yet, in one line.
  await page.goto("/lookup?champion=Thresh&build=aram");
  await ready(page);
  await expect(builds(page)).toHaveAttribute("data-status", "none");
  expect(await seen(builds(page).getByTestId("lookup-build-state"))).toBe("ARAM builds are not collected yet");
  await expect(builds(page).getByTestId("lookup-build-state-tip")).toHaveAccessibleDescription("No games of Thresh have been counted in the global sample on patches 26.20 to 26.22.");
});

// Added 1 Dec 2026 (the owner's request: "Ensure players can distinguish between rank-specific and global statistics, with appropriate sample sizes and clear indications when there is insufficient data").
test("Summoner's Rift's rank control: one rank group's own roles, games and sample, with no request, in the address as rank=; a group with too few games says so with a way back to All ranks", async ({ page }) => {
  await page.goto("/lookup?champion=Thresh");
  await ready(page);
  let requests = 0;
  page.on("request", (r) => r.url().includes("/lookup") && r.resourceType() !== "image" && (requests += 1));
  const view = builds(page);
  expect(await optionsOf(rank(page))).toEqual([
    { value: "all", label: "All ranks" },
    { value: "iron-silver", label: "Iron–Silver" },
    { value: "gold-platinum", label: "Gold–Platinum" },
    { value: "emerald-diamond", label: "Emerald–Diamond" },
    { value: "master-plus", label: "Master+" },
  ]);
  await expect(view.getByTestId("lookup-build-rank-tip")).toHaveAccessibleDescription("Games of players of every rank in every region: the four rank groups added up.");
  const allGames = Number(await view.getByTestId("lookup-build-role-games").getAttribute("data-games"));
  await pick(rank(page), "gold-platinum");
  await expect(view).toHaveAttribute("data-rank", "gold-platinum");
  await expect(page).toHaveURL(/\/lookup\?champion=Thresh&rank=gold-platinum$/);
  // The group's own sample (its games over the window), named in the line; its tip says whose games and how a game is placed.
  const source = view.getByTestId("lookup-build-source");
  await expect(source).toHaveAttribute("data-rank", "gold-platinum");
  await expect(source).toHaveAttribute("data-line", "Ranked Solo/Duo sample · 62,179 games · all regions · Gold–Platinum · last 3 patches");
  expect(await seen(source)).toBe("Ranked Solo/Duo sample · 62,179 games · all regions · Gold–Platinum · last 3 patches");
  await expect(view.getByTestId("lookup-build-rank-tip")).toHaveAccessibleDescription("Games of Gold and Platinum players in every region. A game counts toward the rank group of the player it was found through, so games near a group's edge are shared with the next.");
  // The source's ⓘ says whose games too.
  await expect(view.getByTestId("lookup-build-source-tip")).toHaveAccessibleDescription("Ranked Solo/Duo games of Gold and Platinum players on every region's ladders, weighted by ladder size. A sample, not every game; the team's own games play no part.");
  // Its own roles (the bot lane has too few games in the group: Support named alone, its share of every role's games in the group) and games, fewer than All ranks'.
  await expect(view.getByTestId("lookup-build-role")).toHaveCount(0);
  await expect(view.getByTestId("lookup-build-one-role")).toHaveText(/^Support\s*9\d%/);
  const games = Number(await view.getByTestId("lookup-build-role-games").getAttribute("data-games"));
  expect(games).toBeLessThan(allGames);
  expect(await seen(view.getByTestId("lookup-build-role-games"))).toMatch(/^[\d,]+ Gold–Platinum games as Support$/);
  for (const name of RIFT) await expect(part(page, name), name).toHaveAttribute("data-status", /shown|few|varied/);
  await expect(part(page, "page")).toHaveAttribute("data-status", "shown");
  expect(await view.textContent()).not.toMatch(TEAM_WORDS);
  expect(requests).toBe(0);
  // A reload keeps the group; ARAM and Arena have no control, and keep the group for Summoner's Rift.
  await page.reload();
  await ready(page);
  await expect(builds(page)).toHaveAttribute("data-rank", "gold-platinum");
  expect(await shownLabel(rank(page))).toBe("Gold–Platinum");
  await category(page, "arena").click();
  await expect(builds(page).getByTestId("lookup-build-rank")).toHaveCount(0);
  await category(page, "rift").click();
  await expect(builds(page)).toHaveAttribute("data-rank", "gold-platinum");
  // Ahri: mostly Emerald and above, so too few Gold–Platinum games: said with the count, and a way back to All ranks.
  await page.goto("/lookup?champion=Ahri&rank=gold-platinum");
  await ready(page);
  await expect(builds(page)).toHaveAttribute("data-status", "few");
  await expect(builds(page)).toHaveAttribute("data-rank", "gold-platinum");
  const state = builds(page).getByTestId("lookup-build-state");
  expect(await seen(state)).toMatch(/^Not enough Gold–Platinum games yet in the last 3 patches \((\d+) of 100\) · Show all ranks$/);
  await expect(builds(page).getByTestId("lookup-build-state-tip")).toHaveAccessibleDescription(/^Builds show from 100 weighted games in one role\. Ahri has \d+ as Mid in Gold–Platinum games over the last 3 patches\.$/);
  await builds(page).getByTestId("lookup-build-all-ranks").click();
  await expect(builds(page)).toHaveAttribute("data-status", "shown");
  await expect(builds(page)).toHaveAttribute("data-rank", "all");
  await expect(page).toHaveURL(/\/lookup\?champion=Ahri$/);
  // A rank group in the address where All ranks has nothing to show: All ranks' line (not collected yet), never a group's.
  await page.goto("/lookup?champion=Nasus&rank=master-plus");
  await ready(page);
  await expect(builds(page)).toHaveAttribute("data-status", "none");
  await expect(builds(page).getByTestId("lookup-build-all-ranks")).toHaveCount(0);
  // An unknown rank in the address reads as All ranks.
  await page.goto("/lookup?champion=Thresh&rank=diamond");
  await ready(page);
  await expect(builds(page)).toHaveAttribute("data-rank", "all");
});

test("Compare follows the page's rank group: both columns read it, kept by Swap and ✕", async ({ page }, info) => {
  if (info.project.name === "phone") await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/lookup?champion=Thresh&champion2=Ahri");
  await ready(page);
  // Chosen in Thresh's column; Ahri's (too few Gold–Platinum games) says so, with no control of its own then.
  await pick(rank(page, 1), "gold-platinum");
  for (const n of [1, 2] as const) await expect(builds(page, n)).toHaveAttribute("data-rank", "gold-platinum");
  await expect(builds(page, 1)).toHaveAttribute("data-status", "shown");
  await expect(builds(page, 2)).toHaveAttribute("data-status", "few");
  await expect(page).toHaveURL(/champion=Thresh&champion2=Ahri&rank=gold-platinum$/);
  await page.getByTestId("lookup-swap").click();
  await expect(page).toHaveURL(/champion=Ahri&champion2=Thresh&rank=gold-platinum$/);
  await page.locator('[data-testid="lookup-panel"][data-panel="1"] [data-testid="lookup-remove"]').click();
  await expect(page).toHaveURL(/\/lookup\?champion=Thresh&rank=gold-platinum$/);
  await expect(builds(page)).toHaveAttribute("data-rank", "gold-platinum");
  expect(await overflow(page)).toBeLessThanOrEqual(1);
});

test("Compare in ARAM: both columns' ARAM builds, the group switch shows the same parts in both, level part by part", async ({ page }, info) => {
  if (info.project.name === "phone") await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/lookup?champion=Jinx&champion2=Garen&build=aram");
  await ready(page);
  for (const n of [1, 2] as const) {
    await expect(builds(page, n)).toHaveAttribute("data-category", "aram");
    await expect(builds(page, n)).toHaveAttribute("data-status", "shown");
    await expect(builds(page, n).getByTestId("lookup-build-aram-only")).toHaveText(ARAM_ONLY);
    // Not split by rank: in Compare its first words, the rest behind an ⓘ (1 Dec 2026).
    await expect(builds(page, n).getByTestId("lookup-build-not-split-tip")).toHaveAccessibleDescription("Their matchmaking does not follow ranked tiers.");
    await expect(builds(page, n).getByTestId("lookup-build-rank")).toHaveCount(0);
  }
  // Jinx's ARAM rune page leads with Fleet Footwork (8021); her Summoner's Rift one with Press the Attack (8008): two samples, never mixed.
  await expect(part(page, "page", 1).getByTestId("lookup-build-option").first()).toHaveAttribute("data-key", /^8000:8021,/);
  expect(await seen(builds(page, 1).getByTestId("lookup-build-role-games"))).toBe("1,839 games");
  const tops = () =>
    page.evaluate(() =>
      [1, 2].map((n) => {
        const view = document.querySelector(`[data-testid="lookup-panel"][data-panel="${n}"] [data-testid="lookup-builds-view"]`)!;
        const top = (el: Element | null) => (el ? Math.round(el.getBoundingClientRect().top) : null);
        return { parts: Object.fromEntries([...view.querySelectorAll('[data-testid="lookup-build-part"]')].map((r) => [r.getAttribute("data-part"), top(r)])), source: top(view.querySelector('[data-testid="lookup-build-source"]')) };
      }),
    );
  for (const [group, parts] of Object.entries(GROUPS)) {
    if (group !== "runes") await builds(page, 1).locator(`[data-testid="lookup-build-group-choice"] [data-value="${group}"]`).click();
    for (const n of [1, 2] as const) {
      await expect(builds(page, n)).toHaveAttribute("data-group", group);
      expect(await builds(page, n).getByTestId("lookup-build-part").evaluateAll((els) => els.map((e) => e.getAttribute("data-part")))).toEqual(parts);
    }
    const [one, two] = await tops();
    for (const p of parts) expect(Math.abs(one!.parts[p]! - two!.parts[p]!), `${group}: ${p} level in both columns`).toBeLessThanOrEqual(1);
    expect(Math.abs(one!.source! - two!.source!), "the source lines level").toBeLessThanOrEqual(1);
  }
  // Summoner's Rift again: both columns, Jinx's own role.
  await category(page, "rift", 2).click();
  await expect(builds(page, 1)).toHaveAttribute("data-role", "ADC");
  await expect(page).toHaveURL(/champion=Jinx&champion2=Garen$/);
  expect(await overflow(page)).toBeLessThanOrEqual(1);
});

// Changed 1 Dec 2026 (the last 3 patches counted together): Ahri was shown on the previous patch, said so in the line in the warning colour.
test("the window pooled: a champion with no games on the current patch shown from the patches before it; not enough games with the count; not collected yet; each one compact line", async ({ page }, info) => {
  await page.goto("/lookup?champion=Ahri");
  await ready(page);
  const source = builds(page).getByTestId("lookup-build-source");
  await expect(builds(page)).toHaveAttribute("data-status", "shown");
  await expect(source).toHaveAttribute("data-line", "Ranked Solo/Duo sample · 163,630 games · all regions · All ranks · last 3 patches");
  await expect(builds(page).getByTestId("lookup-build-patch")).not.toHaveClass(/text-warn/);
  await expect(builds(page)).toHaveAttribute("data-role", "MID");
  await expect(builds(page).getByTestId("lookup-build-one-role")).toHaveText(/^Mid\s*100%/);
  // Her 600 games are all of the previous patch: counted with the window's others.
  expect(await seen(builds(page).getByTestId("lookup-build-role-games"))).toMatch(/^458 games as Mid\s*small sample$/);
  await expect(builds(page).getByTestId("lookup-build-games")).toHaveAccessibleDescription(/^600 of Ahri's games were seen\./);
  await page.goto("/lookup?champion=Cassiopeia");
  await ready(page);
  await expect(builds(page)).toHaveAttribute("data-status", "few");
  expect(await seen(builds(page).getByTestId("lookup-build-state"))).toBe("Not enough games yet in the last 3 patches (53 of 100)");
  await expect(builds(page).getByTestId("lookup-build-state-tip")).toHaveAccessibleDescription("Builds show from 100 weighted games in one role. Cassiopeia has 53 as Mid in the global sample over the last 3 patches.");
  await expect(builds(page).getByTestId("lookup-build-part")).toHaveCount(0);
  await page.goto("/lookup?champion=Nasus");
  await ready(page);
  await expect(builds(page)).toHaveAttribute("data-status", "none");
  expect(await seen(builds(page).getByTestId("lookup-build-state"))).toBe("Summoner's Rift builds are not collected yet");
  await expect(builds(page).getByTestId("lookup-build-state-tip")).toHaveAccessibleDescription("No games of Nasus have been counted in the global sample on patches 26.20 to 26.22.");
  // Compact: the heading and one line, nothing stretched. On a 375px phone the four modes (ARAM since 1 Dec 2026) take two
  // rows of 44px targets (the shared segmented group wraps, never scrolls): the section is that row taller, no more.
  const box = (await builds(page).boundingBox())!;
  const choiceRows = await builds(page).getByTestId("lookup-build-category").evaluate((e) => new Set([...e.querySelectorAll("[role=radio]")].map((b) => Math.round(b.getBoundingClientRect().top))).size);
  expect(choiceRows).toBeLessThanOrEqual(info.project.name === "phone" ? 2 : 1);
  expect(box.height).toBeLessThanOrEqual(120 + (choiceRows - 1) * 44);
  await expect(builds(page).getByTestId("lookup-build-category").getByRole("radio")).toHaveCount(4);
});

test("Compare: both columns share the category, each its own role; the group switch shows the same parts in both, level part by part; Swap and ✕ keep the category", async ({ page }, info) => {
  // Side by side from a 390px phone (the phone project's 375px stacks the two columns).
  if (info.project.name === "phone") await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/lookup?champion=Thresh&champion2=Leona");
  await ready(page);
  for (const n of [1, 2] as const) await expect(builds(page, n)).toHaveAttribute("data-status", "shown");
  const slots = page.getByTestId("lookup-builds");
  await expect(slots).toHaveCount(2);
  const tops = () =>
    page.evaluate(() =>
      [1, 2].map((n) => {
        const view = document.querySelector(`[data-testid="lookup-panel"][data-panel="${n}"] [data-testid="lookup-builds-view"]`)!;
        const top = (el: Element | null) => (el ? Math.round(el.getBoundingClientRect().top) : null);
        return {
          parts: Object.fromEntries([...view.querySelectorAll('[data-testid="lookup-build-part"]')].map((r) => [r.getAttribute("data-part"), top(r)])),
          source: top(view.querySelector('[data-testid="lookup-build-source"]')),
        };
      }),
    );
  // The runes first; then each group chosen in either column: the same parts in both, each level with the other's, whatever each heading holds (Thresh two roles, Leona one).
  for (const [group, parts] of Object.entries(GROUPS)) {
    if (group !== "runes") await builds(page, group === "early" ? 2 : 1).locator(`[data-testid="lookup-build-group-choice"] [data-value="${group}"]`).click();
    for (const n of [1, 2] as const) {
      await expect(builds(page, n)).toHaveAttribute("data-group", group);
      expect(await builds(page, n).getByTestId("lookup-build-part").evaluateAll((els) => els.map((e) => e.getAttribute("data-part")))).toEqual(parts);
    }
    const [one, two] = await tops();
    for (const p of parts) expect(Math.abs(one!.parts[p]! - two!.parts[p]!), `${group}: ${p} level in both columns`).toBeLessThanOrEqual(1);
    expect(Math.abs(one!.source! - two!.source!), "the source lines level").toBeLessThanOrEqual(1);
  }
  // At every width of a desktop's flow, whichever column's games line wraps: the source lines level. Where one column's
  // line wrapped ("1,224 games as Support") and the other's did not ("687 …"), the shorter row, stretched to the row's
  // height, centred its source line 10px lower: CI's text at 1440 (run 46415372397), and here at 1456.
  if (info.project.name === "desktop") {
    for (let width = 1280; width <= 1680; width += 8) {
      await page.setViewportSize({ width, height: FLOW_DESKTOP.height });
      const [a, b] = await tops();
      expect(Math.abs(a!.source! - b!.source!), `the source lines level at ${width}px`).toBeLessThanOrEqual(1);
    }
    await page.setViewportSize(FLOW_DESKTOP);
  }
  await expect(builds(page, 1).getByTestId("lookup-build-group-choice").getByRole("radio")).toHaveText(["Runes", "Early items", "Full build"]);
  await expect(builds(page, 1).getByTestId("lookup-build-group-choice")).toHaveAccessibleName("Thresh's builds: parts shown");
  // Each column its own role: the bot lane for Thresh, Leona stays in support.
  await builds(page, 1).getByTestId("lookup-build-role").locator('[data-value="ADC"]').click();
  await expect(builds(page, 1)).toHaveAttribute("data-role", "ADC");
  await expect(builds(page, 2)).toHaveAttribute("data-role", "SUPPORT");
  await expect(page).toHaveURL(/champion=Thresh&role=ADC&champion2=Leona$/);
  // The category is the page's: chosen in either column, both read it.
  await category(page, "arena", 2).click();
  for (const n of [1, 2] as const) await expect(builds(page, n)).toHaveAttribute("data-category", "arena");
  await expect(page).toHaveURL(/champion=Thresh&role=ADC&champion2=Leona&build=arena$/);
  for (const n of [1, 2] as const) await expect(builds(page, n)).toHaveAttribute("data-status", "none");
  // Swap keeps the category and each champion's role; ✕ keeps the category.
  await page.getByTestId("lookup-swap").click();
  await expect(page).toHaveURL(/champion=Leona&champion2=Thresh&role2=ADC&build=arena$/);
  await expect(page.locator('[data-testid="lookup-panel"][data-panel="1"]')).toHaveAttribute("data-champion", "Leona");
  await page.locator('[data-testid="lookup-panel"][data-panel="2"] [data-testid="lookup-remove"]').click();
  await expect(page).toHaveURL(/\/lookup\?champion=Leona&build=arena$/);
  expect(await overflow(page)).toBeLessThanOrEqual(1);
});

// Changed on 1 Dec 2026 (the owner's request: Champion Intel is a quick lookup of abilities and builds and runes): Matchup
// Intel's lane no longer picks the builds' role. From 27 Nov 2026 an old link's lane=BOTTOM opened both columns on ADC.
test("an old link's lane= and queue= no longer move the builds: each column opens on the role it opens on without them, and the address drops both", async ({ page }) => {
  await page.goto("/lookup?champion=Thresh&champion2=Jinx");
  await ready(page);
  const plain = [await builds(page, 1).getAttribute("data-role"), await builds(page, 2).getAttribute("data-role")];
  expect(plain[0], "Thresh's builds open on a role").toBeTruthy();
  await page.goto("/lookup?champion=Thresh&champion2=Jinx&lane=BOTTOM&queue=flex");
  await ready(page);
  await expect(page).toHaveURL(/\/lookup\?champion=Thresh&champion2=Jinx$/);
  await expect(builds(page, 1)).toHaveAttribute("data-role", plain[0]!);
  await expect(builds(page, 2)).toHaveAttribute("data-role", plain[1]!);
  await expect(builds(page, 1)).toHaveAttribute("data-category", "rift");
  await expect(page.getByTestId("matchup-band")).toHaveCount(0);
  await category(page, "arena").click();
  await expect(page).toHaveURL(/\/lookup\?champion=Thresh&champion2=Jinx&build=arena$/);
});

test("phones and tablets, at 100% and 200% text: nothing wider than the screen, nothing scrolls inside, the category and role choices 44px targets", async ({ page }, info) => {
  test.skip(info.project.name === "desktop", "phones and tablets");
  test.setTimeout(240_000);
  const sizes = info.project.name === "phone" ? ([[320, 568], [390, 844]] as const) : ([[768, 1024], [820, 1180]] as const);
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    for (const root of [100, 200]) {
      for (const path of ["/lookup?champion=Thresh", "/lookup?champion=Thresh&rank=gold-platinum", "/lookup?champion=Ahri&rank=gold-platinum", "/lookup?champion=Garen&build=arena", "/lookup?champion=Jinx&champion2=Garen&build=aram", "/lookup?champion=Thresh&champion2=Leona", "/lookup?champion=Nasus&build=mayhem"]) {
        await page.goto(path);
        await ready(page);
        await page.addStyleTag({ content: `html { font-size: ${root}% !important; }` });
        await page.evaluate(() => document.fonts.ready);
        const where = `${path} at ${width}px, ${root}%`;
        await expect.poll(() => overflow(page), { message: where }).toBeLessThanOrEqual(0);
        const wide = await page.getByTestId("lookup-builds-view").evaluateAll((els) => els.map((e) => e.scrollWidth - e.clientWidth));
        expect(wide.every((w) => w <= 1), where).toBe(true);
        // Nothing in a builds section reaches past its column.
        const past = await page.getByTestId("lookup-builds-view").evaluateAll((els) => els.flatMap((s) => { const box = s.getBoundingClientRect(); return [...s.querySelectorAll("button, p, li")].filter((e) => e.getBoundingClientRect().right > box.right + 1).map((e) => e.textContent?.slice(0, 30)); }));
        expect(past, where).toEqual([]);
        expect(await scrollers(page), where).toBe(0);
      }
    }
  }
  await page.goto("/lookup?champion=Thresh");
  await ready(page);
  for (const radio of await builds(page).locator('[data-testid="lookup-build-category"] [role=radio], [data-testid="lookup-build-role"] [role=radio]').all()) expect((await radio.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // The rank control too (1 Dec 2026).
  await selectReady(rank(page));
  expect((await rank(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test("the desktop: one champion's builds and Compare's fit one screen with room to spare, the sidebar open and folded, and with CI's wider text", async ({ page, context, baseURL }, info) => {
  test.skip(info.project.name !== "desktop", "the desktop");
  test.setTimeout(330_000);
  for (const pass of ["open", "folded", "wide-open"] as const) {
    if (pass === "wide-open") await widenText(page);
    await context.clearCookies({ name: "uniiverse_sidebar" });
    if (pass === "folded") await context.addCookies([{ name: "uniiverse_sidebar", value: "collapsed", url: baseURL! }]);
    const sizes = pass === "wide-open" ? ([[1366, 768]] as const) : ([[1366, 768], [1440, 900], [1920, 1080], [2560, 1440]] as const);
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      for (const path of ["/lookup?champion=Thresh&section=builds", "/lookup?champion=Thresh&rank=gold-platinum&section=builds", "/lookup?champion=Thresh&role=ADC&section=builds", "/lookup?champion=Garen&build=arena&section=builds", "/lookup?champion=Jinx&build=aram&section=builds", "/lookup?champion=Thresh&champion2=Leona&section=builds", "/lookup?champion=Jinx&champion2=Garen&build=aram&section=builds"]) {
        await page.goto(path);
        await expect(builds(page)).toHaveAttribute("data-status", "shown");
        await expect(builds(page)).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        const bottom = await page.getByTestId("lookup-board").evaluate((e) => e.getBoundingClientRect().bottom);
        expect(height - bottom, `${path} at ${width} × ${height}, ${pass}: room under the board`).toBeGreaterThanOrEqual(MARGIN);
        expect(await scrollers(page)).toBe(0);
        expect(await overflow(page)).toBeLessThanOrEqual(0);
      }
    }
  }
});

test("axe: the builds single and compared, Arena, ARAM, ARAM: Mayhem, too few games, not collected yet, a rank group", async ({ page }) => {
  await page.goto("/lookup?champion=Thresh&champion2=Leona");
  await ready(page);
  await expectNoSeriousAxe(page, "builds compared", ["[data-testid=lookup-builds]"]);
  await page.goto("/lookup?champion=Thresh&role=ADC");
  await ready(page);
  await expectNoSeriousAxe(page, "builds, the bot lane", ["[data-testid=lookup-builds]"]);
  await page.goto("/lookup?champion=Garen&champion2=Jinx&build=arena");
  await ready(page);
  await expectNoSeriousAxe(page, "builds compared, Arena", ["[data-testid=lookup-builds]"]);
  await page.goto("/lookup?champion=Jinx&champion2=Garen&build=aram");
  await ready(page);
  await expectNoSeriousAxe(page, "builds compared, ARAM", ["[data-testid=lookup-builds]"]);
  for (const [path, label] of [["/lookup?champion=Thresh&build=mayhem", "ARAM: Mayhem"], ["/lookup?champion=Cassiopeia", "too few games"], ["/lookup?champion=Nasus", "not collected yet"], ["/lookup?champion=Thresh&rank=gold-platinum", "a rank group"], ["/lookup?champion=Ahri&rank=gold-platinum", "a rank group with too few games"]]) {
    await page.goto(path!);
    await ready(page);
    await expectNoSeriousAxe(page, `builds, ${label}`, ["[data-testid=lookup-builds]"]);
  }
});
