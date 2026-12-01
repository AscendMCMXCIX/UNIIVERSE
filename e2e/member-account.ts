import { expect, type Browser, type BrowserContext, type BrowserContextOptions, type Locator, type Page } from "@playwright/test";
import { pick } from "./select";

/*
  A real team member account for e2e checks that need a player profile (the in-memory demo's local
  owner has none): created by an administrator in Admin Mode → Users & Permissions, signed in on its own browser context, its
  first-time setup done (Mid, the first champion offered as its pool).
*/

export const view = (context: BrowserContext, baseURL: string, as: "admin" | "player") => context.addCookies([{ name: "uniiverse_view", value: as, url: baseURL }]);
export const unique = (base: string) => `${base}${Date.now().toString(36).slice(-5)}`;

/**
 * Creates a team member account in Users & Permissions (as the admin page); returns its username and temporary password.
 * `access: "personal"` makes a personal-use account instead: no team membership, so no roster, board or lineup grows with it.
 */
export async function createMember(admin: Page, base = "Viewer", access: "team" | "personal" = "team"): Promise<{ username: string; temporary: string }> {
  const username = unique(base);
  if (!admin.url().startsWith("http")) await admin.goto("/");
  await view(admin.context(), admin.url().split("/").slice(0, 3).join("/"), "admin");
  await admin.goto("/admin/people");
  // Add account is a header button that opens its sheet (pressed until the page has hydrated).
  await expect(async () => {
    await admin.getByTestId("add-account-open").click();
    await expect(admin.getByTestId("add-player-form")).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  const form = admin.getByTestId("add-player-form");
  const name = form.getByLabel("Username");
  const verify = form.getByRole("button", { name: "Verify" });
  const create = admin.getByTestId("create-account");
  // The form is drawn on the server: what is typed before the page has hydrated never reaches its
  // state (WebKit hydrates later than Chromium). Type until the form holds the Riot ID (Verify is
  // enabled), and the username again until Create is enabled.
  await expect(async () => {
    await name.fill(username);
    await form.getByLabel("Riot ID").fill(`${username}#OCE`);
    await expect(verify).toBeEnabled({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await verify.click();
  await expect(admin.getByTestId("riot-verified")).toBeVisible();
  await admin.getByTestId(`new-access-${access}`).check();
  await expect(async () => {
    if (await create.isDisabled()) await name.fill(username);
    await expect(create).toBeEnabled({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await create.click();
  await expect(admin.getByTestId("created-account")).toContainText(username);
  const temporary = (await admin.getByTestId("temporary-password-value").innerText()).trim();
  return { username, temporary };
}

/**
 * Sets an account's base access level (a built-in one, "Restricted Player", or one of the owner's)
 * in Users & Permissions → Accounts → Manage access, as the admin page. The account's next request
 * has it: a member signed in elsewhere needs no new sign-in.
 */
export async function setBaseAccess(admin: Page, username: string, level: string) {
  if (!admin.url().startsWith("http")) await admin.goto("/");
  await view(admin.context(), admin.url().split("/").slice(0, 3).join("/"), "admin");
  await admin.goto("/admin/people");
  const person = await openPerson(admin, username);
  await person.getByTestId("open-access").click();
  await pick(admin.getByTestId("access-dialog").getByTestId("base-access"), { label: level });
  await admin.getByTestId("save-access").click();
  await expect(person.getByTestId("access-summary")).toContainText(level);
}

/** A paged list's test ids (usePagedRows' `testId` and `region`): its pager's Previous and Next, its region, and its section (WorkspaceSection's). */
interface PagedListIds {
  prev: string;
  next: string;
  region: string;
  section: string;
}
/** Users & Permissions → Accounts. */
const ACCOUNTS: PagedListIds = { prev: "people-prev", next: "people-next", region: "list", section: "players-admin" };
/** The Players roster. */
const ROSTER: PagedListIds = { prev: "players-prev", next: "players-next", region: "players", section: "players-section" };

/**
 * A paged list (the page open) once it has measured its pages, where it is paged. The workspace's gate is the CSS's from the
 * first paint (the section a flex column), but the server's first paint, until the page has hydrated and the list has measured,
 * draws its rows in the flow's place, those past the first paint's tier hidden, with no pager (wsTierClass): a row read then is
 * neither drawn nor on a page yet, and nothing can be turned to it. Once the region carries its figures (data-pages), the
 * pages are the list's. Where it is not paged (phones, tablets, a short window) every row is drawn already: nothing to wait for.
 */
async function measured(page: Page, list: PagedListIds) {
  const section = page.getByTestId(list.section);
  await expect(section).toBeVisible();
  if ((await section.evaluate((s) => getComputedStyle(s).display)) === "flex") await expect(page.locator(`[data-ws-region=${list.region}]`)).toHaveAttribute("data-pages", /^\d+$/);
}

/** Presses a pager's button and waits for the list to show the page it turned to. */
async function turn(page: Page, button: Locator, list: PagedListIds) {
  const region = page.locator(`[data-ws-region=${list.region}]`);
  const at = await region.getAttribute("data-page");
  await button.click();
  await expect(region).not.toHaveAttribute("data-page", at ?? "");
}

/**
 * A paged list (a desktop window; Accounts' unless `list` names another), once it has measured its pages (measured): its Next
 * page until `row` is drawn or the last page is shown; nothing where it is not paged.
 */
export async function turnUntilDrawn(page: Page, row: Locator, list: PagedListIds = ACCOUNTS) {
  await measured(page, list);
  const next = page.getByTestId(list.next);
  for (let n = 0; n < 30; n++) {
    if (await row.isVisible()) return;
    if (!(await next.isVisible()) || (await next.isDisabled())) return;
    await turn(page, next, list);
  }
}

/**
 * The Players roster (the page open) with `row` drawn, a row or a player's link in it; returns `row`.
 * On a desktop window the roster is paged, A to Z (docs/RESPONSIVE.md, "Players"), and on CI's shared
 * server the accounts earlier specs made push a player, a demo player too, past the first page: once
 * the roster has measured its pages, its pages are turned from the first until `row` is drawn. Where
 * it is not paged (phones, tablets, a short window) every row is drawn already.
 */
export async function onRoster(page: Page, row: Locator): Promise<Locator> {
  await measured(page, ROSTER);
  const prev = page.getByTestId(ROSTER.prev);
  await expect(async () => {
    if (await row.isVisible()) return;
    for (let n = 0; n < 30 && (await prev.isVisible()) && (await prev.isEnabled()); n++) await turn(page, prev, ROSTER);
    await turnUntilDrawn(page, row, ROSTER);
    await expect(row).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  return row;
}

/** Every name on the Players roster (the page open), in its order: on a desktop window, every page of it from the first (onRoster). */
export async function rosterNames(page: Page): Promise<string[]> {
  const items = page.locator("main [data-testid=player-card-item]");
  await onRoster(page, items.first());
  const [prev, next] = [page.getByTestId(ROSTER.prev), page.getByTestId(ROSTER.next)];
  for (let n = 0; n < 30 && (await prev.isVisible()) && (await prev.isEnabled()); n++) await turn(page, prev, ROSTER);
  const names: string[] = [];
  for (let n = 0; n < 30; n++) {
    names.push(...(await items.evaluateAll((rows) => rows.filter((r) => r.getBoundingClientRect().height > 0).map((r) => (r as HTMLElement).dataset.playerName ?? ""))));
    if (!(await next.isVisible()) || (await next.isDisabled())) break;
    await turn(page, next, ROSTER);
  }
  return names;
}

/** A player's link on the Players roster (the page open; by their display name), drawn: onRoster. */
export const rosterEntry = (page: Page, name: string) => onRoster(page, page.locator(`main a[data-testid='player-card'][data-player-name="${name}"]`).first());

/**
 * Opens a person's view from Users & Permissions → Accounts (the page already open): finds them
 * and presses their row, until the window shows (the row works once the page has hydrated).
 * Returns the window.
 */
export async function openPerson(admin: Page, text: string, rowTestId = "admin-player-row") {
  // The search finds names and usernames: "@name" searches for the name, "(you)" searches for nothing.
  await admin.getByTestId("people-search").fill(text.startsWith("(") ? "" : text.replace(/^@/, ""));
  const row = admin.getByTestId(rowTestId).filter({ hasText: text }).first();
  // On a desktop window the list is paged (docs/RESPONSIVE.md, "One-screen desktop pages": Accounts): turn its pages until the row is drawn.
  await turnUntilDrawn(admin, row);
  const view = admin.getByTestId("person-view");
  await expect(async () => {
    await row.click({ timeout: 2_000 });
    await expect(view).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  return view;
}

/**
 * Entries in the audit log, all about one new account (the demo seeds none): a personal-use account made for it (one entry),
 * then signed out everywhere from its view `count - 1` times (one entry each; it is signed in nowhere, so nothing else changes).
 * Returns the account's username and id (Audit Logs' ?person=, read from its view's "See all in Audit Logs").
 */
export async function auditEntries(admin: Page, count: number, base = "Audited"): Promise<{ username: string; id: string }> {
  const { username } = await createMember(admin, base, "personal");
  await admin.goto("/admin/people");
  const view = await openPerson(admin, username);
  const all = view.getByTestId("person-activity-all");
  await expect(all).toBeVisible();
  const id = new URL((await all.getAttribute("href"))!, "http://x").searchParams.get("person")!;
  for (let n = 1; n < count; n++) {
    await view.getByTestId("sign-out-everywhere").click();
    const confirm = admin.getByRole("dialog", { name: `Sign ${username} out everywhere?` });
    await confirm.getByTestId("confirm-dialog-confirm").click();
    await expect(confirm).toBeHidden();
    await expect(view.getByTestId("sign-out-everywhere")).toBeEnabled();
  }
  return { username, id };
}

/** Signs in with the temporary password and chooses the permanent one; the setup form opens next. */
export async function choosePassword(page: Page, username: string, temporary: string, password = "Mine#2026-team") {
  await signIn(page, username, temporary);
  const pw = page.getByTestId("set-password-form");
  await expect(pw).toBeVisible();
  const save = pw.getByRole("button", { name: "Save my password" });
  // The form is drawn on the server: what is typed before the page has hydrated never reaches its
  // state, and Save stays disabled. Type again until the form has taken both fields.
  await expect(async () => {
    await pw.getByLabel("New password").fill(password);
    await pw.getByLabel("Confirm password").fill(password);
    await expect(save).toBeEnabled({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await save.click();
}

/** A team member account, signed in on its own browser context (first-time setup included, with `role` as their Primary Role, `display` as their display name where given, and `device` for a phone's touch screen). */
export async function memberContext(browser: Browser, admin: Page, viewport = { width: 1440, height: 900 }, { base = "Viewer", role = "Mid", display, device }: { base?: string; role?: "Top" | "Jungle" | "Mid" | "Bottom" | "Support"; display?: string; device?: Pick<BrowserContextOptions, "isMobile" | "hasTouch" | "deviceScaleFactor"> } = {}): Promise<{ context: BrowserContext; page: Page; username: string }> {
  const { username, temporary } = await createMember(admin, base);
  const context = await browser.newContext({ viewport, ...device });
  const page = await context.newPage();
  await choosePassword(page, username, temporary);
  const setup = page.getByTestId("setup-form");
  // A refused password (or a session lost on the way) says so instead of timing out.
  const refused = page.getByTestId("set-password-form").getByRole("alert");
  await expect(setup.or(refused)).toBeVisible();
  if (await refused.isVisible()) throw new Error(`Save my password was refused: ${await refused.innerText()}`);
  if (display) await setup.getByTestId("setup-display-name").fill(display);
  await setup.getByTestId("setup-continue").click();
  await setup.getByRole("radiogroup", { name: "Primary role" }).getByRole("button", { name: role }).click();
  await setup.getByTestId("primary-pool-toggle").click();
  await setup.getByTestId("primary-pool-results").getByRole("option").first().click();
  await page.keyboard.press("Escape");
  await setup.getByRole("button", { name: "Finish setup" }).click();
  // The optional Personalise step comes next; skip it.
  await page.getByTestId("personalise-done").click();
  await expect(page.locator("aside").getByTestId("account-current-name")).toHaveText(display ?? username);
  return { context, page, username };
}

/**
 * Signs in on /login. Locally a browser without a session is the automatic local owner, who is
 * sent past /login: the guest cookie makes it a visitor first (one account per browser).
 */
export async function signIn(page: Page, username: string, password: string) {
  if (!page.url().startsWith("http")) await page.goto("/public");
  await page.context().addCookies([{ name: "uniiverse_guest", value: "1", url: page.url().split("/").slice(0, 3).join("/") }]);
  await page.goto("/login");
  const form = page.getByTestId("login-form");
  await form.getByLabel("Username").fill(username);
  await form.getByLabel("Password").fill(password);
  await form.getByRole("button", { name: "Sign in" }).click();
}

/** Opens the person view's Danger zone (a closed Fold). */
export async function openDanger(view: Locator) {
  const zone = view.getByTestId("person-danger");
  if (!(await zone.evaluate((d) => (d as HTMLDetailsElement).open))) await zone.locator("summary").click();
}

/**
 * Grants administrator access in a person's view, as the Owner (Users & Permissions open): the
 * switch, Save access and the second confirmation the grant asks for.
 */
export async function grantAdministrator(owner: Page, username: string) {
  const person = await openPerson(owner, username);
  await person.getByTestId("open-access").click();
  const dialog = owner.getByTestId("access-dialog");
  await dialog.getByTestId("administrator-access").getByText("Administrator access").click();
  await owner.getByTestId("save-access").click();
  await owner.getByRole("button", { name: "Grant administrator access" }).click();
  await expect(person.getByTestId("person-account")).toContainText("Administrator");
  await person.getByTestId("person-view-close").click();
  await expect(person).toBeHidden();
}
