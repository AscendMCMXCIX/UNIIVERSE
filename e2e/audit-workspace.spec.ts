import { expect, test, type Page } from "./test";
import { auditEntries } from "./member-account";
import { FLOOR, cfg, fits, openAt, region, resizeTo, settled, walkBack, withWideText, type Size } from "./workspace";

/*
  Admin Mode → System → Audit Logs on a desktop window (docs/RESPONSIVE.md, "One-screen desktop pages",
  Audit Logs): the filters, then one card holding the entries that fit the window, the range and the
  pager at its foot. The entries load by keyset, 50 at a time: while older ones remain the range says
  so and Next stays enabled on the last page, where it loads the next 50 and shows the page holding the
  first of them, every entry on exactly one page. The platform spec holds the page's fit at the eight
  configurations and the floor (e2e/one-screen.spec.ts); outside the gate the page is the flow, every
  entry loaded and Load older under them (below, and admin.spec.ts on every project).

  The demo seeds no entries: each test makes its own, about one account made for it, and reads the log
  filtered to that account (?person=), so what other specs record never moves its pages. The batch of
  50 is lowered by the demo's test hook (server/demo/test-hooks.ts, uniiverse-test-audit-batch: 3), the
  rows a page by the workspace lists' (uniiverse-test-rows-per-page: 2), so seven entries hold three
  batches and four pages. Nothing here names a person.
*/

test.beforeEach(({ browserName }, info) => {
  void browserName;
  test.skip(info.project.name !== "desktop", "the desktop workspace and a short desktop window (the flow on phones and tablets: admin.spec.ts, erasure.spec.ts, admin-people.spec.ts)");
});

const SMALL = { "uniiverse-test-audit-batch": "3", "uniiverse-test-rows-per-page": "2" };
const DESKTOP: Size = [1440, 900];
const AUDIT = { workspace: true, pager: "audit-pager", cards: "[data-testid=admin-activity]", rows: "[data-testid=admin-activity-row]" };

/** The entries the card draws (their ids, data-row-key), in order. */
const drawn = (page: Page) => page.locator("[data-testid=audit-list] [data-ws-row]").evaluateAll((rows) => rows.filter((r) => r.getBoundingClientRect().height > 0).map((r) => (r as HTMLElement).dataset.rowKey!));

/** The card settled: no older entries on their way (the list busy), and its figures still. */
async function still(page: Page) {
  await expect(page.getByTestId("audit-list")).not.toHaveAttribute("aria-busy", "true");
  await settled(page);
}

test("every entry on exactly one page: Next goes on past each batch loaded, and Previous comes back through the same pages", async ({ page }) => {
  test.setTimeout(120_000);
  const { id } = await auditEntries(page, 7);
  await withWideText(page);
  await openAt(page, `/admin/audit?person=${id}`, DESKTOP, "expanded", { admin: true, cookies: SMALL });
  const at = cfg(DESKTOP, "expanded");
  await still(page);
  // The first batch: three of the seven, two a page, and the range says older ones remain.
  expect((await region(page, "audit"))!.total, `${at}: the first batch`).toBe(3);
  await expect(page.getByTestId("audit-pager-range")).toContainText("more older");
  await fits(page, `${at}: Audit Logs, the first batch`, AUDIT);

  // Walked by Next to its end: each press turns to the next page, or, on the last page loaded, loads the next batch and shows the
  // page holding its first entry (the same page where it had room: its rows still first, the new ones after them).
  const steps: Array<{ page: number; total: number; keys: string[] }> = [];
  for (let n = 0; n < 20; n++) {
    await still(page);
    const r = (await region(page, "audit"))!;
    steps.push({ page: r.page, total: r.total, keys: await drawn(page) });
    const next = page.getByTestId("audit-next");
    if (await next.isDisabled()) break;
    await next.click();
    await expect.poll(async () => {
      const now = (await region(page, "audit"))!;
      return now.page > r.page || now.total > r.total;
    }, `${at}: Next on page ${r.page} of ${r.pages} (${r.total} loaded) turned or loaded`).toBe(true);
  }
  const seen = [...new Set(steps.flatMap((s) => s.keys))];
  expect(seen, `${at}: every entry about the account`).toHaveLength(7);
  expect(seen.map(Number), `${at}: newest first, each once`).toEqual(seen.map(Number).sort((a, b) => b - a));
  expect([...new Set(steps.map((s) => s.total))], `${at}: three batches loaded (3, then 6, then 7)`).toEqual([3, 6, 7]);
  // Two a page: page 2 holds the first batch's third entry, so Next there loads the second batch onto it; page 3 is whole, so
  // Next there loads the third batch onto page 4.
  expect(steps.map((s) => [s.page, s.keys.length]), `${at}: the walk's pages and their rows`).toEqual([[1, 2], [2, 1], [2, 2], [3, 2], [4, 1]]);
  for (const [i, s] of steps.entries()) {
    const from = seen.indexOf(s.keys[0]!);
    expect(s.keys, `${at}: step ${i + 1} (page ${s.page}) draws a run of the log`).toEqual(seen.slice(from, from + s.keys.length));
    if (i === 0) continue;
    const prev = steps[i - 1]!;
    if (s.page === prev.page + 1) expect(from, `${at}: page ${s.page} follows on from page ${prev.page}, nothing skipped`).toBe(seen.indexOf(prev.keys.at(-1)!) + 1);
    else {
      expect(s.page, `${at}: step ${i + 1} kept its page only for a batch loaded`).toBe(prev.page);
      expect(s.total, `${at}: step ${i + 1} loaded the next batch`).toBeGreaterThan(prev.total);
      expect(s.keys.slice(0, prev.keys.length), `${at}: page ${s.page} keeps the rows it showed first`).toEqual(prev.keys);
      expect(s.keys.length, `${at}: page ${s.page} took the first of the batch`).toBeGreaterThan(prev.keys.length);
    }
  }
  // The end: everything loaded, the range a plain one, Next disabled, and the last page still fits.
  await expect(page.getByTestId("audit-pager-range")).not.toContainText("more older");
  await expect(page.getByTestId("audit-next")).toBeDisabled();
  await fits(page, `${at}: Audit Logs, the last page`, AUDIT);

  // Back by Previous to the first page: the pages the log is cut into now, each once, every entry once.
  const back = await walkBack(page, "audit", "audit-prev", () => drawn(page));
  const cut = back.meta[0]!.starts!;
  for (const m of back.meta) expect(m.starts, `${at}: the pages hold still as Previous walks them`).toEqual(cut);
  expect(back.pages.length, `${at}: Previous walks every page`).toBe(cut.length);
  expect([...back.pages].reverse().flat(), `${at}: every entry once, in order`).toEqual(seen);

  // A shorter window cuts the pages again, and the page still fits.
  await resizeTo(page, FLOOR);
  await fits(page, `${cfg(FLOOR, "expanded")}: Audit Logs, every batch loaded`, AUDIT);
});

test("a short desktop window keeps the flow: every entry loaded, one under the other, Load older under them", async ({ page }) => {
  const { id } = await auditEntries(page, 4, "Flowed");
  // 640px tall: under the workspace's 41rem, so the page is the flow, as on phones and tablets.
  await openAt(page, `/admin/audit?person=${id}`, [1440, 640], "expanded", { admin: true, cookies: SMALL });
  const rows = page.getByTestId("admin-activity").getByTestId("admin-activity-row");
  await expect(rows).toHaveCount(3);
  await expect(page.getByTestId("audit-pager")).toBeHidden();
  await expect(page.locator("[data-ws-region]")).toHaveCount(0);
  await page.getByTestId("audit-load-older").click();
  await expect(rows).toHaveCount(4);
  await expect(page.getByTestId("audit-load-older")).toHaveCount(0);
});

test("Next's last batch landing on the page shown: Next turns off and the focus goes to that page's button, not to the page", async ({ page }) => {
  // The review of 30 Nov 2026: with `more` a press can leave the page unchanged, and the Pager moved the focus only on a change of page.
  const { id } = await auditEntries(page, 5, "Focused");
  await openAt(page, `/admin/audit?person=${id}`, DESKTOP, "expanded", { admin: true, cookies: { "uniiverse-test-audit-batch": "4", "uniiverse-test-rows-per-page": "3" } });
  await still(page);
  // Four of the five loaded, three a page: page 2 holds the fourth and has room for the fifth.
  const first = (await region(page, "audit"))!;
  expect([first.total, first.pages], "the first batch: four entries on two pages").toEqual([4, 2]);
  const next = page.getByTestId("audit-next");
  await next.focus();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await region(page, "audit"))!.page, "Enter on Next turned to page 2").toBe(2);
  await still(page);
  // Older entries remain: Next stays enabled, and the focus with it.
  await expect(next).toBeEnabled();
  await expect(next).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await region(page, "audit"))!.total, "the last entry loaded").toBe(5);
  await still(page);
  expect((await region(page, "audit"))!.page, "it landed on the page shown").toBe(2);
  await expect(page.getByTestId("audit-pager-range")).not.toContainText("more older");
  await expect(next).toBeDisabled();
  await expect(page.getByTestId("audit-pager").locator("[aria-current=page]"), "the focus on the current page's button").toBeFocused();
});

test("a page turned to while Next's batch loads stays shown when the batch lands, and the range says it is loading meanwhile", async ({ page }) => {
  // The review of 30 Nov 2026: the batch's page was shown even after the reader turned back while it loaded.
  const { id } = await auditEntries(page, 7, "Turned");
  await openAt(page, `/admin/audit?person=${id}`, DESKTOP, "expanded", { admin: true, cookies: SMALL });
  await still(page);
  await page.getByTestId("audit-next").click();
  await expect.poll(async () => (await region(page, "audit"))!.page).toBe(2);
  await still(page);
  // Next on the last page loaded asks the server for the next batch (a server action: a POST to the page): held until Previous has turned back.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/admin/audit**", async (route) => {
    if (route.request().method() === "POST" && route.request().headers()["next-action"]) await held;
    await route.continue();
  });
  await page.getByTestId("audit-next").click();
  await expect(page.getByTestId("audit-pager-range"), "the range says the batch is loading").toContainText("loading older");
  await page.getByTestId("audit-prev").click();
  await expect.poll(async () => (await region(page, "audit"))!.page, "Previous turned back during the load").toBe(1);
  release();
  await expect.poll(async () => (await region(page, "audit"))!.total, "the batch landed").toBe(6);
  await still(page);
  expect((await region(page, "audit"))!.page, "the page turned to stands").toBe(1);
  await expect(page.getByTestId("audit-pager-range")).toContainText("more older");
  await page.unroute("**/admin/audit**");
});
