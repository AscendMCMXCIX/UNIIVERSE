import { expect, test, type Page } from "./test";

/*
  A PAGE LEFT OPEN ACROSS A DEPLOY (components/new-version.tsx; docs/ARCHITECTURE.md, "Pages open
  across a deploy"). The new build's server does not know the earlier build's Server Action ids: it
  answers 409 with x-nextjs-action-not-found, and Next throws UnrecognizedActionError without
  reloading. Here the browser plays that server: an action request gets exactly that answer, as
  two builds with different action keys gave it when the server was swapped under an open page.
  The page reloads itself once and works again; a second refusal within a minute leaves it as it is
  (no loop); typing still on the page goes through the browser's leave-page question first.
*/

/** Answers Server Action requests as a server of a later build does (Next's own response), the first `times` of them. */
async function actionsUnknown(page: Page, times = Infinity): Promise<{ refused: () => number }> {
  let refused = 0;
  await page.route("**/*", (route) => {
    const req = route.request();
    if (req.method() !== "POST" || !req.headers()["next-action"] || refused >= times) return route.fallback();
    refused++;
    return route.fulfill({ status: 409, headers: { "x-nextjs-action-not-found": "1", "content-type": "text/plain" }, body: "Server action not found." });
  });
  return { refused: () => refused };
}

/** Marks the document, so a reload (a new document) is told apart from a change made in place. */
const mark = (page: Page) => page.evaluate(() => ((window as unknown as { drawnBefore?: boolean }).drawnBefore = true));
const marked = (page: Page) => page.evaluate(() => (window as unknown as { drawnBefore?: boolean }).drawnBefore === true);

/** Match History of the demo lineup's mid laner, ready to open a game. */
async function openHistory(page: Page, baseURL: string) {
  await page.context().addCookies([{ name: "uniiverse_view", value: "player", url: baseURL }]);
  await page.goto("/team");
  const id = (await page.getByTestId("lineup-row-MID").getAttribute("data-player-id"))!;
  await page.goto(`/players/${id}/matches`);
  await expect(page.locator("[data-testid='match-history'][data-ready]")).toBeVisible();
  await page.waitForLoadState("networkidle");
}

/** Clicks the first game's card until its window (or its place under the card) opens. */
async function clickFirstGame(page: Page) {
  await page.getByTestId("match-card").first().click({ position: { x: 24, y: 16 } });
}

test("a game opened on a page from an earlier build reloads the page, and the game then loads", async ({ page, baseURL }, info) => {
  test.skip(info.project.name === "tablet", "the phone's whole-screen window and the desktop's game window; a tablet opens a game under its card (InlineMatch), which keeps its own message (tracked: docs/ARCHITECTURE.md, Pages open across a deploy)");
  await openHistory(page, baseURL!);
  await mark(page);
  const server = await actionsUnknown(page, 1);
  const loads: string[] = [];
  page.on("load", () => loads.push(page.url()));
  await clickFirstGame(page);
  // One refusal, then a new document: the game's address is kept, so the game opens again and loads.
  await expect.poll(() => loads.length, { message: "the page reloaded" }).toBe(1);
  expect(server.refused()).toBe(1);
  expect(await marked(page)).toBe(false);
  expect(new URL(page.url()).searchParams.get("match")).toBeTruthy();
  await expect(page.getByTestId("match-detail").getByTestId("match-breakdown")).toBeVisible();
  // Without this, the game window stayed a skeleton and the page threw UnrecognizedActionError (e2e/test.ts fails a test on it).
});

test.describe("refused reloads", () => {
  test.use({ pageErrors: "allow" });

  test("a second unknown action within a minute of that reload leaves the page as it is: no reload loop", async ({ page, baseURL }, info) => {
    test.skip(info.project.name !== "desktop", "the guard is the same on every width");
    await openHistory(page, baseURL!);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.name));
    const server = await actionsUnknown(page);
    const loads: string[] = [];
    page.on("load", () => loads.push(page.url()));
    await clickFirstGame(page);
    await expect.poll(() => loads.length).toBe(1);
    // The reloaded page opens the game from its address, and the server refuses again: refused, not reloaded.
    await expect.poll(() => server.refused()).toBeGreaterThanOrEqual(2);
    await mark(page);
    await page.waitForTimeout(3_000);
    expect(loads).toHaveLength(1);
    expect(await marked(page)).toBe(true);
    // Left uncaught (reported as before), and only that error.
    await expect.poll(() => errors).toContain("UnrecognizedActionError");
    expect(new Set(errors)).toEqual(new Set(["UnrecognizedActionError"]));
    expect(await page.evaluate(() => Number(sessionStorage.getItem("uniiverse.new-version-reload")) > 0)).toBe(true);
  });

  test("an action of an earlier build that reaches the page's error screen reloads once; refused, the screen says the app was updated and offers Reload page", async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "the error screen is the same on every width");
    // "Demo Newcomer" has no roles yet: choosing the first one is an action run in a transition, whose error reaches Player Mode's error screen.
    await page.goto("/players");
    await page.getByRole("link", { name: /Demo Newcomer/ }).first().click();
    const firstRole = page.getByTestId("first-role-MID");
    await expect(firstRole).toBeVisible();
    await page.waitForLoadState("networkidle");
    await mark(page);
    // Every action refused: the role is never saved, so the demo roster stays as the other specs expect it.
    const server = await actionsUnknown(page);
    const loads: string[] = [];
    page.on("load", () => loads.push(page.url()));
    await firstRole.click();
    await expect.poll(() => loads.length, { message: "the page reloaded" }).toBe(1);
    expect(await marked(page)).toBe(false);
    await expect(page.getByTestId("first-role-MID")).toBeVisible();
    await page.waitForLoadState("networkidle");
    await mark(page);
    // Again within the minute: the error screen stays, says why, and Try again (which cannot work) is Reload page.
    await page.getByTestId("first-role-MID").click();
    await expect(page.getByTestId("page-error")).toBeVisible();
    await expect(page.getByTestId("page-error-message")).toHaveText("The app was updated while this page was open. Reload the page to continue with the new version.");
    expect(loads).toHaveLength(1);
    expect(await marked(page)).toBe(true);
    await page.getByTestId("page-error").getByRole("button", { name: "Reload page" }).click();
    await expect.poll(() => loads.length).toBe(2);
    await expect(page.getByTestId("first-role-MID")).toBeVisible();
    expect(server.refused()).toBe(2);
  });
});

test("with something typed and not saved on the page, the browser asks before the page reloads: staying keeps it, leaving reloads", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "the browser's question is the same on every width");
  // Every add refused: nothing is saved.
  await actionsUnknown(page);
  /** Admin → Resources with a new resource typed into its editor, not saved yet. */
  const typeAResource = async () => {
    await page.goto("/admin/resources");
    await expect(page.getByTestId("resources-manager")).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(async () => {
      await page.getByTestId("resource-add").click();
      await expect(page.getByTestId("resource-form")).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 15_000 });
    const form = page.getByTestId("resource-form");
    await form.getByTestId("resource-title").pressSequentially("Typed before the deploy");
    await form.getByTestId("resource-url").pressSequentially("example.com");
    await mark(page);
    return form;
  };
  const asked: string[] = [];
  const loads: string[] = [];
  page.on("load", () => loads.push(page.url()));

  const form = await typeAResource();
  const loaded = loads.length;
  page.once("dialog", (d) => {
    asked.push(d.type());
    void d.dismiss();
  });
  await form.getByTestId("resource-save").click();
  await expect.poll(() => asked).toEqual(["beforeunload"]);
  // Stayed: the same page, and what was typed is still there to copy.
  await page.waitForTimeout(1_000);
  expect(loads).toHaveLength(loaded);
  expect(await marked(page)).toBe(true);
  await expect(form.getByTestId("resource-title")).toHaveValue("Typed before the deploy");

  // Leaving when asked reloads (the minute's guard cleared, as a later deploy would find it). Going
  // to the page again asks nothing: the question is only for the reload.
  await page.evaluate(() => sessionStorage.removeItem("uniiverse.new-version-reload"));
  const again = await typeAResource();
  const before = loads.length;
  page.once("dialog", (d) => {
    asked.push(d.type());
    void d.accept();
  });
  await again.getByTestId("resource-save").click();
  await expect.poll(() => loads.length).toBe(before + 1);
  expect(asked).toEqual(["beforeunload", "beforeunload"]);
  expect(await marked(page)).toBe(false);
});

test("the sign-in form posted from an earlier build reloads the page instead of leaving the app's error page", async ({ page, baseURL }, info) => {
  test.skip(info.project.name !== "desktop", "the same form on every width");
  // A visitor (locally a browser without a session is the automatic owner, sent past /login).
  await page.context().addCookies([{ name: "uniiverse_guest", value: "1", url: baseURL! }]);
  await page.goto("/login");
  const form = page.getByTestId("login-form");
  await expect(form).toBeVisible();
  await page.waitForLoadState("networkidle");
  await mark(page);
  const server = await actionsUnknown(page, 1);
  const loads: string[] = [];
  page.on("load", () => loads.push(page.url()));
  await form.getByLabel("Username").fill("nobody-here");
  await form.getByLabel("Password").fill("not-a-real-password");
  await form.getByRole("button", { name: "Sign in" }).click();
  // The form's error reaches Next's own error page (no error screen of the app's above it); the page reloads instead.
  await expect.poll(() => loads.length, { message: "the page reloaded" }).toBe(1);
  expect(server.refused()).toBe(1);
  expect(await marked(page)).toBe(false);
  await expect(page.getByTestId("login-form")).toBeVisible();
});
