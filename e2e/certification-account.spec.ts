import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type BrowserContext, type Locator, type Page } from "./test";
import { grantAdministrator, memberContext, openDanger, openPerson, turnUntilDrawn, view } from "./member-account";

/*
  The certification account's panel in Admin → People (ADR 0021's D2; src/components/admin/certification-account.tsx),
  on the website. The Owner creates it at the Add account sheet's foot, switches it on (the notes for certification,
  shown once, with "Copy the notes"), extends it, switches it off and deletes it, which leaves the shared server as it
  was. An administrator who is not the Owner sees its badge and state, and Delete alone. Off and On come from the server;
  "Ended" needs the database's clock past the window's end, which this server cannot be given: its words and its one
  switch are held by src/components/admin/certification-account.test.ts.

  The window's password is real for this run's in-memory server, and the repository and its CI artifacts are public, so
  it is never printed and never in a trace, a screenshot or a page snapshot. Traces, screenshots and videos are off. The
  notes are read in the page, and only booleans come back. The dialog that shows them is in a browser context of the
  test's own, closed in the test's own `finally`, so a failure's page snapshot (of the fixture's context) never holds it.
  At 1440 on the desktop project only.
*/

test.use({ trace: "off", screenshot: "off", video: "off" });

test.beforeEach(async ({ context, baseURL }, info) => {
  test.skip(info.project.name !== "desktop", "runs once, on the desktop project, at the sizes it sets");
  await view(context, baseURL!, "admin");
});

/** The word sessions with a number: Admin never shows how many sessions an account has (docs/PRIVACY.md). */
const SESSION_COUNT = /\d+\s+(sign-in\s+|desktop\s+)?sessions?/i;

async function axe(page: Page, label: string) {
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const blocking = result.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  expect(blocking.map((v) => `${v.id}: ${v.help} (${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")})`), label).toEqual([]);
}

/** Opens the Add account sheet (pressed until the page has hydrated). */
async function openSheet(page: Page) {
  await expect(async () => {
    await page.getByTestId("add-account-open").click();
    await expect(page.getByTestId("add-player-form")).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
}

/** The account's view, from its row in its own group (on a desktop window the list is paged: turned to the group). */
async function openCertification(page: Page): Promise<Locator> {
  await page.goto("/admin/people");
  const group = page.getByTestId("people-group-certification");
  await turnUntilDrawn(page, group);
  await expect(group).toContainText("Certification account");
  await expect(group.getByTestId("admin-certification-row")).toHaveCount(1);
  await expect(group.getByTestId("certification-badge")).toHaveText("Certification");
  return openPerson(page, "@certification", "admin-certification-row");
}

const SWITCHES = ["certification-switch-on", "certification-extend", "certification-switch-off"] as const;
async function switchesShown(person: Locator): Promise<string[]> {
  const shown: string[] = [];
  for (const id of SWITCHES) if ((await person.getByTestId(id).count()) > 0) shown.push(id);
  return shown;
}

/** Delete alone: no other control of an account's, and no session count. */
async function deleteOnly(person: Locator) {
  await openDanger(person);
  await expect(person.getByTestId("delete-account")).toBeVisible();
  await expect(person.getByRole("button", { name: /^(Deactivate|Reactivate)/ })).toHaveCount(0);
  for (const id of ["erase-person", "open-access", "sign-out-everywhere", "member-display-name", "member-username", "person-password", "person-picture", "withdraw-temporary-password"]) await expect(person.getByTestId(id), id).toHaveCount(0);
  await expect(person.getByRole("button", { name: /Reset password|temporary password/ })).toHaveCount(0);
  await expect(person.getByTestId("access-summary")).toContainText("View only");
  await expect(person).not.toContainText(SESSION_COUNT);
}

test("the Owner creates, switches on, extends, switches off and deletes the certification account; an administrator sees its badge and Delete only", async ({ browser, page: owner, baseURL }) => {
  test.setTimeout(300_000);
  await owner.setViewportSize({ width: 1440, height: 900 });
  let deputy: { context: BrowserContext; page: Page; username: string } | null = null;
  try {
    deputy = await memberContext(browser, owner, undefined, { base: "Deputy" });
    await owner.goto("/admin/people");
    await grantAdministrator(owner, deputy.username);
    await view(deputy.context, baseURL!, "admin");

    // None yet: Create is the Owner's alone, at the Add account sheet's foot.
    await deputy.page.goto("/admin/people");
    await openSheet(deputy.page);
    await expect(deputy.page.getByTestId("certification-create")).toHaveCount(0);
    await owner.goto("/admin/people");
    await expect(owner.getByTestId("people-group-certification")).toHaveCount(0);
    await openSheet(owner);
    const create = owner.getByTestId("certification-create");
    await expect(create).toContainText("It starts switched off.");
    await axe(owner, "the Add account sheet with Create");
    await create.getByTestId("certification-create-button").click();
    // Once it exists the page no longer passes Create.
    await expect(create).toHaveCount(0);

    // Off: its badge and state, Switch on, and Delete alone.
    let person = await openCertification(owner);
    await expect(owner.getByTestId("people-group-certification").getByTestId("certification-row-state")).toHaveText("Off");
    await expect(person.getByTestId("certification-state")).toHaveText("Off");
    expect(await switchesShown(person)).toEqual(["certification-switch-on"]);
    await deleteOnly(person);

    // On: switched on in a browser context of the test's own (see the header), the notes read in the page.
    const own = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    let shown: Record<string, boolean> = {};
    let gone: Record<string, boolean> = {};
    try {
      await view(own, baseURL!, "admin");
      await own.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseURL! });
      const page = await own.newPage();
      const switching = await openCertification(page);
      await switching.getByTestId("certification-switch-on").click();
      const notes = page.getByTestId("certification-notes");
      await expect(notes).toBeVisible();
      await expect(page.getByTestId("certification-paste")).toHaveText("Paste it into Partner Center's Notes for certification, and nowhere else. If this computer keeps a clipboard history, clear it after pasting.");
      await page.getByTestId("certification-copy").click();
      await expect(page.getByTestId("certification-copy")).toContainText("Notes copied");
      const read = await page.evaluate(async () => {
        const text = document.querySelector("[data-testid=certification-notes]")?.textContent ?? "";
        const password = /\nPassword: (\S+)$/.exec(text)?.[1] ?? "";
        const stored = [...Object.values(localStorage), ...Object.values(sessionStorage), location.href, document.cookie];
        return {
          password,
          checks: {
            "the date filled in": /^Notes written on \d{1,2} [A-Z][a-z]{2} \d{4}\. Changes in this release: <one line>\./.test(text),
            "the username filled in": /\nUsername: certification\n/.test(text),
            "the password filled in, four groups of five": /^[2-9A-HJ-NP-Z]{5}(-[2-9A-HJ-NP-Z]{5}){3}$/.test(password),
            "no place left but the Owner's line": !/<(date|username|password)>/.test(text),
            "the whole block copied": (await navigator.clipboard.readText()) === text,
            "not in the address, the browser's storage or a cookie": password.length > 0 && !stored.some((v) => v.includes(password)),
          },
        };
      });
      shown = read.checks;
      await page.getByTestId("certification-notes-done").click();
      await expect(notes).toHaveCount(0);
      gone = await page.evaluate((password) => ({ "gone from the page once closed": password.length > 0 && !document.documentElement.outerHTML.includes(password) }), read.password);
      await expect(switching.getByTestId("certification-state")).toHaveText(/^On until .+, 168 hours left$/);
    } finally {
      await own.close();
    }
    expect(shown).toEqual({ "the date filled in": true, "the username filled in": true, "the password filled in, four groups of five": true, "no place left but the Owner's line": true, "the whole block copied": true, "not in the address, the browser's storage or a cookie": true });
    expect(gone).toEqual({ "gone from the page once closed": true });

    // On, as the server draws it: until its end with the hours left; Extend and Switch off.
    person = await openCertification(owner);
    await expect(owner.getByTestId("people-group-certification").getByTestId("certification-row-state")).toHaveText(/^On until .+, 168 hours left$/);
    await expect(person.getByTestId("certification-state")).toHaveText(/^On until .+, 168 hours left$/);
    expect(await switchesShown(person)).toEqual(["certification-extend", "certification-switch-off"]);
    await expect(person).not.toContainText(SESSION_COUNT);
    await axe(owner, "the certification account's view, on");
    await person.getByTestId("certification-extend").click();
    await expect(person.getByTestId("certification-state")).toHaveText(/^On until .+, 336 hours left$/);

    // An administrator who is not the Owner: the badge and the state, no switch, and Delete alone.
    const theirs = await openCertification(deputy.page);
    await expect(deputy.page.getByTestId("people-group-certification").getByTestId("certification-row-state")).toHaveText(/^On until .+, 336 hours left$/);
    await expect(theirs.getByTestId("certification-state")).toHaveText(/^On until /);
    expect(await switchesShown(theirs)).toEqual([]);
    await expect(theirs.getByTestId("certification-owner-only")).toHaveText("Only the Owner switches it on and off.");
    await deleteOnly(theirs);

    // Switch off now, confirmed: Off again.
    await person.getByTestId("certification-switch-off").click();
    const off = owner.getByRole("dialog", { name: "Switch the certification account off now?" });
    await off.getByTestId("confirm-dialog-confirm").click();
    await expect(off).toBeHidden();
    await expect(person.getByTestId("certification-state")).toHaveText("Off");
    expect(await switchesShown(person)).toEqual(["certification-switch-on"]);

    // Deleted (the Owner may make it again): the shared server is left as it was.
    await openDanger(person);
    await person.getByTestId("delete-account").click();
    const remove = owner.getByRole("dialog", { name: "Delete certification?" });
    await expect(remove).toContainText("The Owner can create it again");
    await remove.getByTestId("confirm-dialog-confirm").click();
    await expect(person).toBeHidden();
    await owner.goto("/admin/people");
    await expect(owner.getByTestId("people-group-certification")).toHaveCount(0);
    await openSheet(owner);
    await expect(owner.getByTestId("certification-create")).toBeVisible();
  } finally {
    await deputy?.context.close();
  }
});
