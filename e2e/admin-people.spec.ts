import { expect, test, type Page } from "./test";
import { createMember, openDanger, openPerson } from "./member-account";

/*
  Users & Permissions after the overhaul's S9a: one quiet list (52px rows on desktop, 64px on
  phones) with no action buttons, starting high on the page, and the person view kept in the
  address: a deep link opens it, ‹ › step without adding history, Back closes it with the list's
  scroll kept, Escape closes it and focus returns to the row. No count of sign-in sessions shows
  anywhere in it (the privacy notice: nobody in the app sees sign-in sessions). Desktop and phone;
  the tablet sits between the two and is covered by phone-wraps and quality.
*/

test.beforeEach(async ({ context, baseURL }, info) => {
  test.skip(info.project.name === "tablet", "desktop and phone measure the two row heights");
  await context.addCookies([{ name: "uniiverse_view", value: "admin", url: baseURL! }]);
});

const ROWS = "[data-testid=admin-player-row],[data-testid=admin-user-row],[data-testid=admin-kept-row]";

/**
 * The plan's height target is for a list of 13 accounts (S9a). Other specs in the same run add
 * members to the demo (CI's shards share one server), so the page is measured as it would be with
 * 13 rows: each row past the 13th gives its own height back (the rows are one height, checked).
 */
const PLAN_ROWS = 13;

async function measure(page: Page) {
  return page.evaluate(([sel, planRows]) => {
    const rows = [...document.querySelectorAll(sel)].filter((e) => e.getBoundingClientRect().height > 0);
    const buttons = [...document.querySelectorAll("[data-testid=players-admin] button")].filter((b) => b.getBoundingClientRect().height > 0 && !b.closest("[data-testid=status-filters]") && b.getAttribute("role") !== "combobox");
    const extra = Math.max(0, rows.length - planRows) * rows[0]!.getBoundingClientRect().height;
    return {
      firstTop: rows[0]!.getBoundingClientRect().top + scrollY,
      heights: [...new Set(rows.map((r) => Math.round(r.getBoundingClientRect().height)))],
      destructive: buttons.filter((b) => /delete|erase|deactivate|remove|reset/i.test(b.textContent ?? "")).length,
      screens: (document.documentElement.scrollHeight - extra) / innerHeight,
    };
  }, [ROWS, PLAN_ROWS] as const);
}

test("the list starts high, its rows are one height, and it has no action buttons", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await page.goto("/admin/people");
  await expect(page.locator(ROWS).first()).toBeVisible();
  const m = await measure(page);
  expect(m.heights, "one row height").toEqual([phone ? 64 : 52]);
  expect(m.firstTop, "the first row's top").toBeLessThanOrEqual(phone ? 300 : 220);
  expect(m.destructive, "destructive buttons on the list").toBe(0);
  expect(m.screens, "screens of the page").toBeLessThanOrEqual(phone ? 2.0 : 1.3);

  // The design review (G4-1, G4-4): on a phone the header, which shows nothing there, leaves the
  // flow with its margin (the search row was 16px lower); the accountless group's fold is drawn as
  // its sibling groups' heading, unboxed, its title on their line.
  const look = await page.evaluate(() => {
    const header = document.querySelector("main header")!;
    const fold = document.querySelector("[data-testid=people-group-accountless]");
    const heading = document.querySelector("[data-testid=people-group-team] h3");
    const title = fold?.querySelector("summary > span > span");
    const textX = (e: Element) => e.getBoundingClientRect().x + parseFloat(getComputedStyle(e).paddingLeft);
    return {
      headerHeight: header.getBoundingClientRect().height,
      searchTop: document.querySelector("[data-testid=people-search]")!.getBoundingClientRect().top - header.parentElement!.getBoundingClientRect().top,
      fold: fold && heading && title ? { border: getComputedStyle(fold).borderTopWidth, dx: Math.abs(title.getBoundingClientRect().x - textX(heading)) } : null,
    };
  });
  if (phone) {
    expect(look.headerHeight, "the phone's header takes no room").toBeLessThanOrEqual(1);
    expect(look.searchTop, "the search row starts the page").toBeLessThanOrEqual(1);
  }
  if (look.fold) {
    expect(look.fold.border, "the accountless fold has no box").toBe("0px");
    expect(look.fold.dx, "its title on the groups' headings' line").toBeLessThanOrEqual(1);
  }
});

test("the person view: a deep link opens it, ‹ › replace, Back closes it, Escape returns focus", async ({ page }) => {
  await page.goto("/admin/people");
  const view = await openPerson(page, "Demo Halfway");
  await expect(page).toHaveURL(/[?&]person=/);
  const id = new URL(page.url()).searchParams.get("person")!;
  for (const section of ["person-account", "person-password", "person-access", "person-riot", "person-picture", "person-activity", "person-danger"]) await expect(view.getByTestId(section), section).toBeVisible();
  // The design review (G4-7, G4-18, G4-19): Save name is the field's height on its line; with no
  // Riot account the section says so once; the Status value stays on its label's line.
  const geo = await view.evaluate((v) => {
    const box = (e: Element | null | undefined) => e?.getBoundingClientRect() ?? null;
    const field = box(v.querySelector("[data-testid=member-display-name] input"));
    const save = box([...v.querySelectorAll("[data-testid=member-display-name] button")].find((b) => b.textContent?.trim() === "Save name"));
    const dt = [...v.querySelectorAll("dt")].find((d) => d.textContent?.trim() === "Status");
    return { field, save, dt: box(dt), dd: box(dt?.nextElementSibling), riot: v.querySelector("[data-testid=person-riot]")!.textContent ?? "" };
  });
  if (geo.field && geo.save) {
    expect(Math.abs(geo.save.height - geo.field.height), "Save name is the field's height").toBeLessThanOrEqual(1);
    expect(Math.abs(geo.save.top - geo.field.top), "and on its line").toBeLessThanOrEqual(1);
  }
  expect(geo.riot.match(/No Riot account/g)?.length, "no Riot account, said once").toBe(1);
  expect(geo.dt && geo.dd && Math.abs(geo.dd.top - geo.dt.top), "Status's value beside its label").toBeLessThanOrEqual(2);
  // The Danger zone stays closed until asked.
  expect(await view.getByTestId("person-danger").evaluate((d) => (d as HTMLDetailsElement).open)).toBe(false);
  // No count of sessions, anywhere in it.
  await expect(view).not.toContainText(/\d+\s+(sign-in\s+)?sessions?/i);
  // Escape closes it, the address loses it, and focus goes back to the row.
  await page.keyboard.press("Escape");
  await expect(view).toBeHidden();
  await expect(page).not.toHaveURL(/person=/);
  await expect(page.locator(`[data-person="${id}"]`)).toBeFocused();

  // The whole list: ‹ › go to another person in the same history entry; Back closes the window.
  await page.getByTestId("people-search").fill("");
  await page.locator(`[data-person="${id}"]`).click();
  await expect(view).toBeVisible();
  const length = await page.evaluate(() => history.length);
  await view.getByTestId("person-next").click();
  await expect.poll(() => new URL(page.url()).searchParams.get("person")).not.toBe(id);
  expect(await page.evaluate(() => history.length)).toBe(length);
  await page.goBack();
  await expect(view).toBeHidden();
  await expect(page).not.toHaveURL(/person=/);
  await expect(page).toHaveURL(/\/admin\/people/);

  // A deep link opens it at once.
  await page.goto(`/admin/people?person=${id}`);
  await expect(page.getByTestId("person-view")).toBeVisible();
  await expect(page.getByTestId("person-view")).toContainText("Demo Halfway");
});

test("saving access keeps the person view and its address, and it still closes", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "one pass: the router's refresh is the same at every width");
  await page.goto("/admin/people");
  const view = await openPerson(page, "Demo Halfway");
  const url = page.url();
  await view.getByTestId("open-access").click();
  await page.getByTestId("save-access").click();
  await expect(page.getByTestId("access-dialog")).toBeHidden();
  await expect(view).toBeVisible();
  await expect(page).toHaveURL(url);
  await view.getByTestId("person-view-close").click();
  await expect(view).toBeHidden();
  await expect(page).not.toHaveURL(/person=/);
});

test("a window opened inside the person view closes alone: a confirmation's Cancel and Escape, the temporary password after a reset, and the grant's Cancel", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "one pass: the windows close the same way at every width");
  // A member of this run's own (a reset would lock a demo account out for other specs).
  const { username } = await createMember(page, "Nested");
  await page.goto("/admin/people");
  const view = await openPerson(page, username);
  const url = page.url();
  const stays = async (what: string) => {
    await expect(view, what).toBeVisible();
    expect(page.url(), what).toBe(url);
  };

  // Sign out everywhere's confirmation, cancelled by its button and by Escape: nothing else closes.
  for (const how of ["Cancel", "Escape"] as const) {
    await view.getByTestId("sign-out-everywhere").click();
    const confirm = page.getByRole("dialog", { name: /out everywhere\?$/ });
    await expect(confirm).toBeVisible();
    if (how === "Cancel") await confirm.getByRole("button", { name: "Cancel" }).click();
    else await page.keyboard.press("Escape");
    await expect(confirm).toBeHidden();
    await stays(`after the confirmation's ${how}`);
  }

  // Reset password, confirmed: the one-time password is shown, and Done leaves the person view open.
  await view.getByTestId("person-password").getByRole("button", { name: "Reset password" }).click();
  await page.getByRole("dialog", { name: /password\?$/ }).getByTestId("confirm-dialog-confirm").click();
  const issued = page.getByRole("dialog", { name: "Temporary password" });
  await expect(issued.getByTestId("temporary-password-value")).not.toBeEmpty();
  await stays("with the temporary password shown");
  await issued.getByRole("button", { name: "Done" }).click();
  await expect(issued).toBeHidden();
  await stays("after Done");

  // Making them an administrator, cancelled at the second question: Manage access keeps its edits.
  await view.getByTestId("open-access").click();
  const access = page.getByTestId("access-dialog");
  await access.getByTestId("administrator-access").getByText("Administrator access").click();
  await page.getByTestId("save-access").click();
  // The second question is named by its own title, not by Manage access's under it (each Dialog has
  // its own title id: two windows with one id were both named after the first, R6 review NEW-1).
  const grant = page.getByRole("dialog", { name: /an administrator\?$/ });
  await expect(grant).toBeVisible();
  await expect(access.locator("xpath=ancestor::dialog[1]")).toHaveAccessibleName(/^Access for /);
  await grant.getByRole("button", { name: "Cancel" }).click();
  await expect(grant).toBeHidden();
  await expect(access).toBeVisible();
  await stays("after the grant's Cancel");
  await page.keyboard.press("Escape");
  await expect(access).toBeHidden();
  await stays("after Manage access closed");
  await view.getByTestId("person-view-close").click();
  await expect(view).toBeHidden();
  await expect(page).not.toHaveURL(/person=/);
});

test("deleted or erased from inside their view, the person's view closes by its address: the list shows what is left, and one Back leaves the page", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "one pass: the address and the list are the same at every width");
  test.setTimeout(240_000);
  // Accounts of this run's own. A window opened inside the view closes alone (BX1), so nothing closed
  // the view by its address once the person had gone: it vanished with them, the address still named
  // them, and Back only took that name out (R6 review NEW-2).
  const view = page.getByTestId("person-view");
  const closes = async (what: string) => {
    await expect(view, what).toBeHidden();
    await expect(page, what).not.toHaveURL(/[?&]person=/);
  };
  const leaves = async (what: string) => {
    await page.goBack();
    await expect(page, `${what}: one Back leaves Users & Permissions`).toHaveURL(/\/team$/);
  };
  const rows = (username: string) => page.locator(ROWS).filter({ hasText: username });
  for (const how of ["Delete, keep profile", "Delete with profile", "Erase personal data"] as const) {
    const { username } = await createMember(page, "Gone");
    // A page before the list, so one Back has somewhere to leave to.
    await page.goto("/team");
    await page.goto("/admin/people");
    await openPerson(page, username);
    await openDanger(view);
    if (how === "Erase personal data") {
      await view.getByTestId("erase-person").click();
      const dialog = page.getByRole("dialog", { name: `Erase ${username}'s personal data?` });
      await expect(dialog.getByTestId("erasure-preview")).toBeVisible();
      await dialog.getByTestId("erasure-confirm-input").fill(username);
      await dialog.getByTestId("erasure-understood").check();
      await dialog.getByTestId("erasure-confirm").click();
      // The reference stays on screen, from the list, once the view has gone.
      await expect(page.getByTestId("erasure-done")).toBeVisible();
      await closes(how);
      await page.getByTestId("erasure-done").getByRole("button", { name: "Done" }).click();
    } else {
      await view.getByTestId("delete-account").click();
      const dialog = page.getByRole("dialog", { name: `Delete ${username}?` });
      if (how === "Delete with profile") await dialog.getByTestId("delete-confirm-input").fill(username);
      await dialog.getByTestId(how === "Delete with profile" ? "delete-with-profile" : "delete-keep-profile").click();
      await closes(how);
    }
    if (how !== "Delete, keep profile") {
      await expect(rows(username), `${how}: the list without them`).toHaveCount(0);
      await leaves(how);
      continue;
    }
    // Their profile stays, archived, among the profiles without an account; deleted from its own view, that view closes the same way.
    const kept = page.getByTestId("people-group-accountless").getByTestId("admin-player-row").filter({ hasText: username });
    await expect(kept, "the archived profile, listed").toHaveCount(1);
    await expect(page.getByTestId("people-group-team").getByTestId("admin-player-row").filter({ hasText: username }), "the account's row gone").toHaveCount(0);
    await expect(async () => {
      await kept.click({ timeout: 2_000 });
      await expect(view).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    const name = (await view.locator("h2").first().innerText()).trim();
    await openDanger(view);
    await view.getByTestId("delete-profile").click();
    const dialog = page.getByRole("dialog", { name: `Delete ${name}?` });
    await dialog.getByTestId("delete-confirm-input").fill(name);
    await dialog.getByTestId("delete-profile-confirm").click();
    await closes("Delete profile");
    await expect(rows(username), "Delete profile: the list without it").toHaveCount(0);
    await leaves("Delete profile");
  }
});

test("phone at 200% text: the person view's ‹ › and close button stay on the screen and off the name, and the name field keeps its width", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "a phone at a large text size");
  await page.goto("/admin/people");
  await openPerson(page, "Demo Halfway");
  const id = new URL(page.url()).searchParams.get("person")!;
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    // Opened from its address, with the whole list behind it (so ‹ › are there), then the text doubled.
    await page.goto(`/admin/people?person=${id}`);
    const view = page.getByTestId("person-view");
    await expect(view.getByTestId("person-next")).toBeVisible();
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    const m = await view.evaluate((d) => {
      const box = (el: Element | null) => {
        const r = el!.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width };
      };
      const form = d.querySelector("[data-testid=member-display-name]")!;
      return { screen: innerWidth, title: box(d.querySelector("h2")), controls: ["person-prev", "person-next", "person-view-close"].map((testId) => ({ testId, ...box(d.querySelector(`[data-testid=${testId}]`)) })), field: box(form.querySelector("input")), form: box(form) };
    });
    const at = `${width}px at 200%`;
    expect(m.title.width, `${at}: the name's room`).toBeGreaterThanOrEqual(96);
    for (const c of m.controls) {
      expect(c.left, `${at}: ${c.testId} on the screen`).toBeGreaterThanOrEqual(0);
      expect(c.right, `${at}: ${c.testId} on the screen`).toBeLessThanOrEqual(m.screen);
      expect(c.left < m.title.right && c.right > m.title.left && c.top < m.title.bottom && c.bottom > m.title.top, `${at}: ${c.testId} off the name`).toBe(false);
    }
    expect(m.field.width, `${at}: the name field as wide as its form`).toBeGreaterThanOrEqual(m.form.width * 0.9);
  }
});

test("Back keeps the list's scroll where it was", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the phone's list is the one taller than its screen");
  await page.goto("/admin/people");
  const last = page.locator(ROWS).last();
  await last.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => scrollY);
  expect(before).toBeGreaterThan(0);
  await expect(async () => {
    await last.click({ timeout: 2_000 });
    await expect(page.getByTestId("person-view")).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await page.goBack();
  await expect(page.getByTestId("person-view")).toBeHidden();
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(before - 2);
});

test("Reactivate with a new temporary password: a deactivated member comes back with a one-time password, the plain Reactivate stays beside it, and the password can be withdrawn before it is used", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "one pass: the person view's actions are the same at every width");
  // A member of this run's own (deactivating a demo account would lock it out for other specs).
  const { username } = await createMember(page, "Reissue");
  await page.goto("/admin/people");
  const view = await openPerson(page, username);
  await view.getByTestId("person-danger").locator("summary").click();
  await view.getByTestId("person-danger").getByRole("button", { name: "Deactivate" }).click();
  const deactivate = page.getByRole("dialog", { name: new RegExp(`^Deactivate ${username}\\?$`) });
  // Deactivating deletes nothing on the server, but the desktop app's copy leaves their PCs (docs/2.0/PLAN.md, phase 8, K3).
  await expect(deactivate).toContainText("Nothing is deleted on the server; the desktop app removes its copy of their data from their PCs when it next connects.");
  await deactivate.getByTestId("confirm-dialog-confirm").click();
  const again = view.getByTestId("reactivate-new-password");
  await expect(again).toBeVisible();
  await expect(view.getByTestId("reactivate").first()).toBeVisible();
  await again.click();
  const confirm = page.getByRole("dialog", { name: new RegExp(`^Reactivate ${username} with a new temporary password\\?$`) });
  await expect(confirm).toContainText("Their old password never works again.");
  // A reactivation made for security does not stop that removal; the plain Reactivate would.
  await expect(confirm).toContainText("The desktop app still removes its copy of their data from every PC they used before.");
  await confirm.getByTestId("confirm-dialog-confirm").click();
  const issued = page.getByRole("dialog", { name: "Temporary password" });
  await expect(issued.getByTestId("temporary-password-value")).not.toBeEmpty();
  await issued.getByRole("button", { name: "Done" }).click();
  // Active again: Reactivate is gone and Deactivate is back.
  await expect(view.getByTestId("reactivate-new-password")).toHaveCount(0);
  await expect(view.getByTestId("person-danger").getByRole("button", { name: "Deactivate" })).toBeVisible();

  // Withdraw the temporary password before it is used (§6 row 7.3f): the dialog says what happens,
  // and the account is left with no password until a new one is issued.
  const password = view.getByTestId("person-password");
  await password.getByTestId("withdraw-temporary-password").click();
  const withdraw = page.getByRole("dialog", { name: new RegExp(`^Withdraw ${username}'s temporary password\\?$`) });
  await expect(withdraw).toContainText("stops working at once");
  await expect(withdraw).toContainText("cannot sign in until you issue a new temporary password");
  await withdraw.getByTestId("confirm-dialog-confirm").click();
  await expect(withdraw).toBeHidden();
  await expect(password).toContainText("No password yet");
  await expect(password.getByTestId("withdraw-temporary-password")).toHaveCount(0);
  await expect(password.getByRole("button", { name: "Create temporary password" })).toBeVisible();

  // Activity records it, the date and time in words, and "See all in Audit Logs" opens the log filtered to them; Back returns to their view.
  const activity = view.getByTestId("person-activity");
  await expect(activity.getByTestId("admin-activity-row").first()).toContainText(`withdrew the password of ${username}`);
  await expect(activity.getByTestId("audit-when").first()).toHaveText(/^\d{1,2} [A-Z][a-z]{2} \d{4}, \d{1,2}:\d{2} (am|pm) · /);
  const personUrl = page.url();
  await activity.getByTestId("person-activity-all").click();
  await expect(page).toHaveURL(/\/admin\/audit\?person=[0-9a-f-]{36}$/);
  await expect(page.getByTestId("admin-activity").getByTestId("admin-activity-row").first()).toContainText(`withdrew the password of ${username}`);
  await expect(page.getByTestId("admin-activity")).not.toContainText("Demo Halfway");
  await page.goBack();
  await expect(page).toHaveURL(personUrl);
  await expect(page.getByTestId("person-view")).toBeVisible();
  // Closed now, it goes Back to the list's own entry: one more Back leaves the page, never a second
  // copy of the list (the entry the person view pushed, restored by Back, is still the one it pushed).
  const at = () => page.evaluate(() => (window as unknown as { navigation: { currentEntry: { index: number } } }).navigation.currentEntry.index);
  const opened = await at();
  await page.getByTestId("person-view-close").click();
  await expect(page.getByTestId("person-view")).toBeHidden();
  await expect(page).not.toHaveURL(/person=/);
  expect(await at(), "closing went Back, not a replace").toBe(opened - 1);
  // No row opened the view restored by Back: the focus still goes back to the person's row.
  const key = new URL(personUrl).searchParams.get("person")!;
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-person") ?? document.activeElement?.tagName), "the focus on the person's row").toBe(key);
});
