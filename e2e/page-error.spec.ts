import { expect, test, type Page } from "./test";

/*
  THE ERROR SCREEN'S TRY AGAIN (components/ui/page-error.tsx, a route group's error.tsx). A page
  whose server render failed shows the error screen; Try again is Next's retry, which asks the
  server for the page again and then clears the screen, so a failure that has passed (a database or
  network hiccup) recovers in place, without reloading the document. Next's reset, which Try again
  called before, only cleared the screen and drew the same failed answer again: the screen stayed,
  and nothing was asked of the server, until the member reloaded.

  Here the browser plays a server whose render of the page fails once. The page's first answer is
  the server's own with one row changed: the row holding the page's output becomes the error row
  React sends in its place when the page's Server Component throws (`<row>:E{"digest":…}`). A page
  made to throw on Next 16.4.6 answered exactly that, with HTTP 200, so Next shows the error screen
  in place rather than loading the address as a new document. Later answers pass through.
*/

/** Marks the document, so a reload (a new document) is told apart from a change made in place. */
const mark = (page: Page) => page.evaluate(() => ((window as unknown as { drawnBefore?: boolean }).drawnBefore = true));
const marked = (page: Page) => page.evaluate(() => (window as unknown as { drawnBefore?: boolean }).drawnBefore === true);

/**
 * The page's answer as the server gives it when the page's Server Component throws, or null when
 * the answer is not laid out as expected. The page segment's first lazy row is the page's own output
 * (Next 16.4: `{"s":"__PAGE__","d":{"r":["$","$3","c",{"children":["$L9",…`); that row becomes an error row.
 */
function asIfThePageThrew(body: string): string | null {
  const id = /"s":"__PAGE__[^"]*","d":\{"r":\["\$","\$\w+","c",\{"children":\["\$L(\w+)"/.exec(body)?.[1];
  const row = id ? new RegExp(`^${id}:.*$`, "m") : null;
  return row?.test(body) ? body.replace(row, `${id}:E{"digest":"e2e-render-failed"}`) : null;
}

/** Fails the server render of the page at `path` once (its first answer), then lets the server answer. */
async function failsOnce(page: Page, path: string): Promise<{ failed: () => number; answers: () => number }> {
  let failed = 0;
  let answers = 0;
  await page.route(
    (url) => url.pathname === path && url.searchParams.has("_rsc"),
    async (route) => {
      const headers = route.request().headers();
      // A prefetch (a link in view) is left alone: only the page's own render fails.
      if (headers["rsc"] !== "1" || headers["next-router-prefetch"]) return route.fallback();
      answers++;
      if (failed > 0) return route.fallback();
      const response = await route.fetch();
      const body = asIfThePageThrew(await response.text());
      // Laid out otherwise (a later Next): the server's answer as it is, and the test stops at the error screen.
      if (body === null) return route.fulfill({ response });
      failed++;
      // The body is sent decoded, so without the encoding and length of the compressed original.
      const kept = Object.entries(response.headers()).filter(([name]) => !["content-encoding", "content-length", "transfer-encoding"].includes(name));
      return route.fulfill({ status: response.status(), headers: Object.fromEntries(kept), body });
    },
  );
  return { failed: () => failed, answers: () => answers };
}

test("Try again on a page whose server render failed draws the page again from a new answer of the server, without a reload", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "the error screen and its Try again are the same on every width");
  await page.goto("/team");
  await page.waitForLoadState("networkidle");
  await mark(page);
  const server = await failsOnce(page, "/resources");
  const loads: string[] = [];
  page.on("load", () => loads.push(page.url()));

  await page.getByTestId("nav-resources").click();
  const screen = page.getByTestId("page-error");
  await expect(screen).toBeVisible();
  expect(server.failed(), "the page's first answer was a failed render").toBe(1);
  await expect(page).toHaveURL(/\/resources$/);
  await expect(screen.getByRole("heading", { name: "This page hit a problem" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Resources" })).toHaveCount(0);

  await screen.getByRole("button", { name: "Try again" }).click();
  // The page, from a second answer of the server, in the same document. With Next's reset the
  // screen stayed, and the server was not asked again.
  await expect(page.getByRole("heading", { level: 1, name: "Resources" })).toBeVisible();
  await expect(screen).toHaveCount(0);
  expect(server.answers()).toBeGreaterThanOrEqual(2);
  expect(server.failed()).toBe(1);
  expect(loads).toEqual([]);
  expect(await marked(page)).toBe(true);
});
