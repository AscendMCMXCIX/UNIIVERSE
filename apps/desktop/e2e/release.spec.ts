import { expect, test, type Page } from "@playwright/test";

/*
  The release flavor (vite.config.ts): dist/, the folder the shell embeds, served by vite preview
  (playwright.config.ts, project "release"). It starts on the local copy with nobody signed in
  (src/platform/start-inputs.ts), through the same start as the test flavor (src/platform/start.ts).
  The demo database, the address parameters (?as=, ?store=, ?riot=) and the test hooks are the test
  flavor's alone (src/testing/start-inputs.ts), so here they change nothing.

  Every test here carries @release in its title: the release project runs the tests so tagged, in
  this spec and in any other (playwright.config.ts). This spec's checks hold only for the release
  flavor, so the test flavor's project leaves it out.
*/

/** The test flavor's hooks, which the release build must not have. */
const HOOKS = ["__desktopDb", "__desktopRouter", "__desktopNavTimings", "__desktopBoot"];

/** What the empty copy says when a page needs the team (src/server/repositories/team.ts, TEAM_NOT_SYNCED). */
const TEAM_NOT_SYNCED = "The team has not been synced to this device yet.";

/** Every request the page and its workers send, from before the first navigation, and every console error. */
function watch(page: Page): { requests: URL[]; errors: string[] } {
  const seen = { requests: [] as URL[], errors: [] as string[] };
  page.on("request", (request) => seen.requests.push(new URL(request.url())));
  page.on("console", (message) => {
    if (message.type() === "error") seen.errors.push(message.text());
  });
  return seen;
}

/** The hooks the window has: none, in the release build. */
const hooks = (page: Page) => page.evaluate((names) => names.filter((name) => name in window), HOOKS);

/** The names at the root of the origin-private file system, where the local copies live. */
const originPrivateRoot = (page: Page) =>
  page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const names: string[] = [];
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(name);
    return names.sort();
  });

/** No demo image and no source map was asked for, and every request went to the app's own origin. */
function expectOwnRequestsOnly(requests: URL[], origin: string): void {
  expect(requests.filter((url) => url.pathname.endsWith("/demo-db.tar.gz")).map(String)).toEqual([]);
  expect(requests.filter((url) => url.pathname.endsWith(".map")).map(String)).toEqual([]);
  expect(requests.filter((url) => url.origin !== origin).map(String)).toEqual([]);
  // Not vacuous: the page's scripts and the database worker's were seen.
  expect(requests.filter((url) => url.pathname.startsWith("/assets/") && url.pathname.endsWith(".js")).length).toBeGreaterThan(1);
  expect(requests.some((url) => /\/assets\/db\.worker-[\w-]+\.js$/.test(url.pathname))).toBe(true);
}

for (const address of ["/team", "/team?as=local-owner", "/team?as=member&store=memory&riot=on"]) {
  test(`${address}: nobody is signed in, whatever the address says, so the page asks for a sign-in @release`, async ({ page, baseURL }) => {
    const seen = watch(page);
    await page.goto(address);
    await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible({ timeout: 60_000 });
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByTestId("login-form")).toBeVisible();
    await page.waitForLoadState("networkidle");

    expect(await hooks(page)).toEqual([]);
    // The local copy, made empty: never one of the prototype's demo copies.
    expect(await originPrivateRoot(page)).toEqual(["uniiverse-copy"]);
    expectOwnRequestsOnly(seen.requests, new URL(baseURL!).origin);
  });
}

test("a start at / goes to /public, which shows the router's alert on the empty copy until the first sync (tracked: phases 8 and 9) @release", async ({ page, baseURL }) => {
  const seen = watch(page);
  await page.goto("/");
  await expect(page.getByRole("alert")).toHaveText("Something went wrong while opening this page.", { timeout: 60_000 });
  await expect(page).toHaveURL(/\/public$/);
  await page.waitForLoadState("networkidle");
  // Because the copy holds no team yet: the first sync brings it (docs/2.0/SYNC.md §1).
  expect(seen.errors.some((text) => text.includes(TEAM_NOT_SYNCED))).toBe(true);

  expect(await hooks(page)).toEqual([]);
  expect(await originPrivateRoot(page)).toEqual(["uniiverse-copy"]);
  expectOwnRequestsOnly(seen.requests, new URL(baseURL!).origin);
});
