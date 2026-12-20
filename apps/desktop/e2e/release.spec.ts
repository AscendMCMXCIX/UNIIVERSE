import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { connectSrcProblems, RELEASE_BUDGET, samePolicy, servedPolicy } from "../build/policy.mjs";
import { RESOURCE_ICON_ASSETS } from "../../../src/domain/resource-entry.ts";
import { DEFAULT_INSTALLATION_NAME } from "../build/installation-name.ts";
import { PROTECTION_ADVICE, PROTECTION_REASONS } from "../src/platform/device-advice.ts";
import { DRAG_OUT_PROBE, dragOutProblems } from "../scripts/native-check-modes.mjs";
import { CHANGED_LINES, sessionScreen } from "../src/platform/session-screens.ts";
import { endedStatus, IMAGE_BASE, liveStatus, SIGNED_OUT, STAND_IN_ACCOUNT, STAND_IN_SESSION, withSessionShell, type SessionShell } from "./helpers";

/*
  The release flavor (vite.config.ts): dist/, the folder the shell embeds, served by vite preview
  (playwright.config.ts, project "release"). Its start reads native's session status first
  (src/platform/start-inputs.ts, start.ts: 8s), so every test here runs it under a stand-in for the
  shell's session commands (e2e/helpers.ts, withSessionShell), with a synthetic status: signed out,
  or live for a synthetic account. The demo database, the address parameters (?as=, ?store=, ?riot=,
  ?migrations=) and the test hooks are the test flavor's alone (src/testing/start-inputs.ts), so here
  they change nothing.

  Signed out, nothing of the copy is opened or made: no worker, no entry in the origin-private file
  system; the pages that render signed out read through the refusing database, whose refusals name
  their table alone (refusing-db.ts). Live, on a drive the status confirms ("disk"), the encryption
  notice comes before the first copy (row 13), and a copy sealed for another account stops the start
  with nothing opened or deleted (row 9). The web's sign-in form signs in through the shell's sign_in
  (src/platform/sign-in.ts, 8t), which the stand-in answers: a wrong password shows the server's own
  text and changes nothing; a temporary password loads the start again, which opens the password
  step alone (row 11), with no copy.

  Every test here carries @release in its title: the release project runs the tests so tagged, in
  this spec and in any other (playwright.config.ts). This spec's checks hold only for the release
  flavor, so the test flavor's project leaves it out.

  vite preview serves dist/ with the policy the shell would serve it with (build/preview-policy.ts),
  so the page runs here under the shell's policy; the last check holds the policy to the release
  budget, to dist/ as it was built, and its connect-src to the IPC sources (build/policy.mjs).
*/

/** The folder the release project serves (playwright.config.ts), and the shell's configuration, whose app.security.csp is the committed policy. */
const desktop = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(desktop, "dist");
const TAURI_CONFIG = join(desktop, "src-tauri", "tauri.conf.json");

/** The test flavor's hooks, which the release build must not have. */
const HOOKS = ["__desktopDb", "__desktopRouter", "__desktopNavTimings", "__desktopBoot"];

/** The web folder's key for the encryption notice (src/platform/web-folder.ts, NOTICE_KEY). */
const NOTICE_KEY = "uniiverse:encryption-notice";
/** What the refusing database logs for each refused call (src/platform/refusing-db.ts, REFUSED_LINE). */
const REFUSED_LINE = "[desktop] signed out: a database call was refused";
/** A blank page of the app's origin, answered here with no policy, to read the private file system beside the app. */
const BLANK = "/e2e-blank";

/** Every request the page and its workers send, from before the first navigation, and every console error and info line. */
function watch(page: Page): { requests: URL[]; errors: string[]; info: string[] } {
  const seen = { requests: [] as URL[], errors: [] as string[], info: [] as string[] };
  page.on("request", (request) => seen.requests.push(new URL(request.url())));
  page.on("console", (message) => {
    if (message.type() === "error") seen.errors.push(message.text());
    if (message.type() === "info") seen.info.push(message.text());
  });
  return seen;
}

/** The hooks the window has: none, in the release build. */
const hooks = (page: Page) => page.evaluate((names) => names.filter((name) => name in window), HOOKS);

/** The names at the root of the origin-private file system, where the local copies live, read from a blank page of the origin. */
async function originPrivateRoot(page: Page): Promise<string[]> {
  const blank = await page.context().newPage();
  try {
    await blank.goto(BLANK);
    return await blank.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const names: string[] = [];
      for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(name);
      return names.sort();
    });
  } finally {
    await blank.close();
  }
}

/** The seal beside the local copy (src/platform/copy-files.ts), read from a blank page of the origin. */
async function seal(page: Page): Promise<Record<string, unknown>> {
  const blank = await page.context().newPage();
  try {
    await blank.goto(BLANK);
    return await blank.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      return JSON.parse(await (await (await root.getFileHandle("uniiverse-copy.json")).getFile()).text()) as Record<string, unknown>;
    });
  } finally {
    await blank.close();
  }
}

/** Replaces the seal beside the local copy with `value`, as another build would have written it, from a blank page of the origin. */
async function replaceSeal(page: Page, value: Record<string, unknown>): Promise<void> {
  const blank = await page.context().newPage();
  try {
    await blank.goto(BLANK);
    await blank.evaluate(async (text) => {
      const root = await navigator.storage.getDirectory();
      const writable = await (await root.getFileHandle("uniiverse-copy.json")).createWritable();
      await writable.write(text);
      await writable.close();
    }, JSON.stringify(value));
  } finally {
    await blank.close();
  }
}

/** Whether the app's window can reach the private file system: a Memory start takes it away (src/platform/opfs-guard.ts). */
const opfsReachable = (page: Page) =>
  page.evaluate(async () => {
    try {
      await navigator.storage.getDirectory();
      return true;
    } catch (error) {
      return (error as Error).name;
    }
  });

/** Whether the copy's worker was asked for: the start opened (or made) the copy. */
const workerAsked = (requests: URL[]) => requests.some((url) => /\/assets\/db\.worker-[\w-]+\.js$/.test(url.pathname));

/**
 * No demo image and no source map was asked for, and every request went to the app's own origin, or
 * to the image scheme, at its address outside the shell (an image the page shows: K9).
 */
function expectOwnRequestsOnly(requests: URL[], origin: string): void {
  expect(requests.filter((url) => url.pathname.endsWith("/demo-db.tar.gz")).map(String)).toEqual([]);
  expect(requests.filter((url) => url.pathname.endsWith(".map")).map(String)).toEqual([]);
  expect(requests.filter((url) => url.origin !== origin && !url.href.startsWith(IMAGE_BASE)).map(String)).toEqual([]);
  // Not vacuous: the page's scripts were seen.
  expect(requests.filter((url) => url.pathname.startsWith("/assets/") && url.pathname.endsWith(".js")).length).toBeGreaterThan(1);
}

test.beforeEach(async ({ context }) => {
  await context.route(`**${BLANK}`, (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>blank</title>" }));
});

const signIn = (page: Page) => expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible({ timeout: 60_000 });

for (const [address, next] of [
  ["/team", "%2Fteam"],
  ["/team?as=local-owner", "%2Fteam%3Fas%3Dlocal-owner"],
  ["/team?as=member&store=memory&riot=on", "%2Fteam%3Fas%3Dmember%26store%3Dmemory%26riot%3Don"],
] as const) {
  test(`${address}: nobody is signed in, whatever the address says, so the page asks for a sign-in, with nothing of the copy opened @release`, async ({ page, baseURL }) => {
    const shell = await withSessionShell(page, SIGNED_OUT);
    const seen = watch(page);
    await page.goto(address);
    await signIn(page);
    await expect(page).toHaveURL(new RegExp(`/login\\?next=${next}$`));
    await expect(page.getByTestId("login-form")).toBeVisible();
    await page.waitForLoadState("networkidle");

    expect(await hooks(page)).toEqual([]);
    // The status, once, with no check: nothing was sent to the server for it.
    expect(shell.calls).toEqual([{ command: "session_status", refresh: false }]);
    // No copy, no worker; a status that names no confirmed drive takes the private file system away (Memory).
    expect(workerAsked(seen.requests)).toBe(false);
    expect(await opfsReachable(page)).toBe("NotAllowedError");
    expect(await originPrivateRoot(page)).toEqual([]);
    expectOwnRequestsOnly(seen.requests, new URL(baseURL!).origin);
  });
}

test("signed out on a confirmed drive: the window keeps the private file system, and nothing is made in it @release", async ({ page }) => {
  await withSessionShell(page, { ...SIGNED_OUT, copy: "disk" });
  const seen = watch(page);
  await page.goto("/team");
  await signIn(page);
  await page.waitForLoadState("networkidle");
  expect(await opfsReachable(page)).toBe(true);
  expect(workerAsked(seen.requests)).toBe(false);
  expect(await originPrivateRoot(page)).toEqual([]);
});

test("a signed-out start at / goes to the sign-in, not to /public's alert (phase 7's tracked item, closed by 8s) @release", async ({ page }) => {
  await withSessionShell(page, SIGNED_OUT);
  const seen = watch(page);
  await page.goto("/");
  await signIn(page);
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(workerAsked(seen.requests)).toBe(false);
});

test("signed out, the sign-in's only database reads are the branding's, each refused, and the page shows the installation's name @release", async ({ page }) => {
  await withSessionShell(page, SIGNED_OUT);
  const seen = watch(page);
  await page.goto("/login");
  await signIn(page);
  await page.waitForLoadState("networkidle");
  const refused = seen.info.filter((line) => line.startsWith(REFUSED_LINE));
  expect(refused.length).toBeGreaterThan(0);
  // Each names its table, never the query: the brand's assets and its settings alone.
  expect(new Set(refused)).toEqual(new Set([`${REFUSED_LINE} (brand_assets)`, `${REFUSED_LINE} (app_settings)`]));
  await expect(page.getByText(DEFAULT_INSTALLATION_NAME, { exact: true }).first()).toBeVisible();
});

test("signed out, /privacy opens with the installation's name, as the gate allows it @release", async ({ page }) => {
  await withSessionShell(page, SIGNED_OUT);
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { level: 1, name: "Privacy" })).toBeVisible({ timeout: 60_000 });
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByText(`${DEFAULT_INSTALLATION_NAME} is a private app for one League of Legends team.`, { exact: false })).toBeVisible();
});

test("live on a confirmed drive: the encryption notice before the first copy, which Continue makes, sealed for the account; the next start shows no notice (row 13) @release", async ({ page }) => {
  const shell = await withSessionShell(page, liveStatus());
  const seen = watch(page);
  await page.goto("/privacy");
  const notice = page.getByTestId("start-session");
  await expect(notice).toHaveAttribute("data-kind", "encryptionNotice", { timeout: 60_000 });
  await expect(notice.getByRole("heading", { level: 1, name: "Your team's data on this PC" })).toBeVisible();
  // The check answered first; nothing of the copy before Continue.
  expect(shell.calls).toEqual([
    { command: "session_status", refresh: false },
    { command: "session_status", refresh: true },
  ]);
  expect(workerAsked(seen.requests)).toBe(false);
  expect(await originPrivateRoot(page)).toEqual([]);

  await notice.getByTestId("start-continue").click();
  await expect(page.getByRole("heading", { level: 1, name: "Privacy" })).toBeVisible({ timeout: 60_000 });
  expect(await originPrivateRoot(page)).toEqual(["uniiverse-copy", "uniiverse-copy.json"]);
  expect(await seal(page)).toMatchObject({ format: 1, createdBy: "empty", pgMajor: 19, account: STAND_IN_ACCOUNT });
  expect(await page.evaluate((key) => localStorage.getItem(key), NOTICE_KEY)).toBe("shown");

  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Privacy" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("start-session")).toHaveCount(0);
});

test("a copy sealed for another account stops the start: nothing opened, nothing deleted, the seal as it was (row 9) @release", async ({ page }) => {
  const shell = await withSessionShell(page, liveStatus());
  await page.addInitScript((key) => {
    try {
      localStorage.setItem(key, "shown");
    } catch {
      // about:blank has no storage.
    }
  }, NOTICE_KEY);
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { level: 1, name: "Privacy" })).toBeVisible({ timeout: 60_000 });
  const made = await seal(page);
  expect(made).toMatchObject({ account: STAND_IN_ACCOUNT });

  const other = "00000000-0000-4000-8000-0000000000b2";
  shell.status = liveStatus({ userId: other, snapshot: { ...STAND_IN_SESSION, userId: other } });
  shell.checked = undefined;
  const seen = watch(page);
  await page.reload();
  const stop = page.getByTestId("start-session");
  await expect(stop).toHaveAttribute("data-kind", "foreignCopy", { timeout: 60_000 });
  await expect(stop.getByTestId("start-signOut")).toBeVisible();
  expect(workerAsked(seen.requests)).toBe(false);
  expect(await originPrivateRoot(page)).toEqual(["uniiverse-copy", "uniiverse-copy.json"]);
  expect(await seal(page)).toEqual(made);
});

test("so does one this build cannot open, its seal naming another PostgreSQL major: nothing opened, nothing deleted, the seal as it was (row 9, RV-P-1) @release", async ({ page }) => {
  const shell = await withSessionShell(page, liveStatus());
  await page.addInitScript((key) => {
    try {
      localStorage.setItem(key, "shown");
    } catch {
      // about:blank has no storage.
    }
  }, NOTICE_KEY);
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { level: 1, name: "Privacy" })).toBeVisible({ timeout: 60_000 });
  const made = await seal(page);
  expect(made).toMatchObject({ account: STAND_IN_ACCOUNT, pgMajor: 19 });
  // A copy from before a PGlite major update: the seal names the major its files were made with.
  const older = { ...made, pgMajor: 18 };
  await replaceSeal(page, older);

  const other = "00000000-0000-4000-8000-0000000000b3";
  shell.status = liveStatus({ userId: other, snapshot: { ...STAND_IN_SESSION, userId: other } });
  shell.checked = undefined;
  const seen = watch(page);
  await page.reload();
  const stop = page.getByTestId("start-session");
  await expect(stop).toHaveAttribute("data-kind", "foreignCopy", { timeout: 60_000 });
  await expect(stop.getByTestId("start-signOut")).toBeVisible();
  expect(workerAsked(seen.requests)).toBe(false);
  expect(await originPrivateRoot(page)).toEqual(["uniiverse-copy", "uniiverse-copy.json"]);
  expect(await seal(page)).toEqual(older);
});

/** A sign-in attempt's id: a UUID the page makes for each submit (K11). */
const ATTEMPT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** The stand-in account's username, as STAND_IN_SESSION names it. */
const USERNAME = STAND_IN_SESSION.username;

/** Types the username and `password` into the web's sign-in form and submits it with its button. */
async function submitSignIn(page: Page, password: string): Promise<void> {
  await page.getByLabel("Username").fill(USERNAME);
  await page.getByLabel("Password").fill(password);
  await page.getByTestId("login-form").getByRole("button", { name: "Sign in" }).click();
}

/** What the page keeps where it can read it again: its storage, its cookies, its address and its document. */
const pageKeeps = (page: Page) =>
  page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage }, cookie: document.cookie, address: location.href, html: document.documentElement.outerHTML }));

/** The one sign_in the stand-in was asked: a new attempt id, the username typed, and a password of the length typed. */
function expectOneSignIn(shell: SessionShell, password: string): void {
  expect(shell.signIns).toEqual([{ attempt: expect.stringMatching(ATTEMPT_ID), username: USERNAME, passwordLength: password.length }]);
}

test("a wrong password typed into the sign-in form shows the server's own text: the page stays, signed out, with nothing stored and nothing of the copy opened (8t) @release", async ({ page }) => {
  const shell = await withSessionShell(page, SIGNED_OUT);
  const serverText = "Username or password not recognised. Forgot your password? Ask an admin to issue a temporary one.";
  shell.signIn = { reply: { status: 401, body: { ok: false, error: "credentials", message: serverText }, restarting: false } };
  const password = `wrong-${crypto.randomUUID()}`;
  const seen = watch(page);
  await page.goto("/login?next=%2Fteam");
  await signIn(page);
  await submitSignIn(page, password);
  await expect(page.getByTestId("login-error")).toHaveText(serverText);
  await expect(page).toHaveURL(/\/login\?next=%2Fteam$/);
  // The form as the web leaves it after a refusal: the username kept, the password to type again.
  await expect(page.getByLabel("Username")).toHaveValue(USERNAME);
  await expect(page.getByLabel("Password")).toHaveValue("");
  await expect(page.getByLabel("Password")).toBeFocused();

  expectOneSignIn(shell, password);
  // The status at the start, then the sign-in: no sign-out, no check, nothing else asked of the shell.
  expect(shell.calls).toEqual([{ command: "session_status", refresh: false }, { command: "sign_in" }]);
  expect(shell.status).toEqual(SIGNED_OUT);
  expect(await pageKeeps(page)).not.toContain(password);
  expect(workerAsked(seen.requests)).toBe(false);
  expect(await originPrivateRoot(page)).toEqual([]);
});

test("a temporary password typed into the sign-in form loads the start again, which opens the password step alone, with nothing of the copy (row 11, 8t) @release", async ({ page }) => {
  const shell = await withSessionShell(page, SIGNED_OUT);
  shell.signIn = { reply: { status: 200, body: { ok: true }, restarting: false }, signedIn: liveStatus({ snapshot: { ...STAND_IN_SESSION, mustChangePassword: true } }) };
  const password = `temporary-${crypto.randomUUID()}`;
  const seen = watch(page);
  // The page asked for, /team, is not the password step's: the start sends the member there instead.
  await page.goto("/login?next=%2Fteam");
  await signIn(page);
  await submitSignIn(page, password);
  await expect(page.getByRole("heading", { level: 1, name: "Choose your password" })).toBeVisible({ timeout: 60_000 });
  await expect(page).toHaveURL(/\/welcome$/);

  expectOneSignIn(shell, password);
  // A new document's start: its status, then the check, whose answer it decides from (row 11).
  expect(shell.calls).toEqual([
    { command: "session_status", refresh: false },
    { command: "sign_in" },
    { command: "session_status", refresh: false },
    { command: "session_status", refresh: true },
  ]);
  expect(await pageKeeps(page)).not.toContain(password);
  expect(workerAsked(seen.requests)).toBe(false);
  expect(await originPrivateRoot(page)).toEqual([]);
});

/*
  8v: the session while the app is open. The start watches the live session it mounted
  (src/platform/session-watch.ts): a check on focus, on visibility and every 60 s while the window
  is shown, and one when native reports a sign-out; anything but live for the account loads the
  sign-in, with the copy kept and not opened. The action call (src/platform/server-actions.ts) maps
  the certification account's refusal to its message, and after the session's own actions refreshes
  the session before it loads the redirect as a new document, whose start then decides again.
*/

/** The notice already shown on this PC, so that a live start opens the copy without it (row 13 is tested above). */
const noticeShown = (page: Page) =>
  page.addInitScript((key) => {
    try {
      localStorage.setItem(key, "shown");
    } catch {
      // about:blank has no storage.
    }
  }, NOTICE_KEY);

/** Every error the page throws and does not catch. */
function pageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

/** The action call's route, as the page asks it of server_request (K6). */
const ACTION_ROUTE = "/api/desktop/actions/run";

/** The password panel's three fields in Settings (src/components/settings/change-password-panel.tsx). */
const passwordFields = (page: Page) => ({ current: page.locator("#current"), next: page.locator("#change-password"), confirm: page.locator("#change-confirm") });

test("the certification account's save is refused with its message, and the page keeps what was typed (8v) @release", async ({ page }) => {
  const shell = await withSessionShell(page, liveStatus());
  // The server's refusal for the certification account (ADR 0021, D2; its server side is 8z): a 403, the session untouched.
  shell.server = () => ({ status: 403, body: { ok: false, error: "certification" }, ended: false });
  await noticeShown(page);
  const errors = pageErrors(page);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible({ timeout: 60_000 });
  // Synthetic, made for the run, and compared as booleans: no value is printed.
  const typed = { current: `current-${crypto.randomUUID()}`, next: `next-${crypto.randomUUID()}` };
  const fields = passwordFields(page);
  await fields.current.fill(typed.current);
  await fields.next.fill(typed.next);
  await fields.confirm.fill(typed.next);
  await page.getByRole("button", { name: "Change password" }).click();

  await expect(page.getByText("This account can only view. Nothing was changed.", { exact: true })).toBeVisible();
  const kept = [(await fields.current.inputValue()) === typed.current, (await fields.next.inputValue()) === typed.next, (await fields.confirm.inputValue()) === typed.next];
  expect(kept).toEqual([true, true, true]);
  // One call, refused; the page stays where it is, signed in, and nothing else is shown or thrown.
  expect(shell.requests).toEqual([{ method: "POST", path: ACTION_ROUTE, action: "changeOwnPasswordAction" }]);
  await expect(page).toHaveURL(/\/settings$/);
  expect(shell.calls.some((call) => call.command === "sign_out")).toBe(false);
  await expect(page.getByText("Something went wrong")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a session that ends while the app is open: the next check, on focus, loads the sign-in, and the copy is kept, not opened (8v) @release", async ({ page }) => {
  const shell = await withSessionShell(page, liveStatus());
  await noticeShown(page);
  const errors = pageErrors(page);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible({ timeout: 60_000 });
  const made = await seal(page);
  expect(made).toMatchObject({ account: STAND_IN_ACCOUNT });

  // The server ended the session (an expiry, a sign-out elsewhere): native keeps the record ended.
  shell.status = endedStatus();
  shell.checked = undefined;
  const asked = shell.calls.length;
  const seen = watch(page);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await signIn(page);
  await expect(page).toHaveURL(/\/login\?next=%2Fsettings$/);
  // The focus asked for a check (no refresh: the last was moments ago); the sign-in's start read the status again.
  expect(shell.calls.slice(asked, asked + 2)).toEqual([
    { command: "session_status", refresh: false },
    { command: "session_status", refresh: false },
  ]);
  expect(shell.calls.some((call) => call.command === "sign_out")).toBe(false);
  expect(workerAsked(seen.requests)).toBe(false);
  expect(await originPrivateRoot(page)).toEqual(["uniiverse-copy", "uniiverse-copy.json"]);
  expect(await seal(page)).toEqual(made);
  expect(errors).toEqual([]);
});

test("a 401 for the session the shell holds ends it: the page loads the sign-in, with the copy kept (8v) @release", async ({ page }) => {
  const shell = await withSessionShell(page, liveStatus());
  // The bearer refusal for the token the shell still holds: native ends the record and says so (ended: true, K3).
  shell.server = () => {
    shell.status = endedStatus();
    return { status: 401, body: { ok: false, error: "signed-out" }, ended: true };
  };
  await noticeShown(page);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible({ timeout: 60_000 });
  const made = await seal(page);
  const fields = passwordFields(page);
  const typed = `next-${crypto.randomUUID()}`;
  await fields.current.fill(`current-${crypto.randomUUID()}`);
  await fields.next.fill(typed);
  await fields.confirm.fill(typed);
  await page.getByRole("button", { name: "Change password" }).click();

  await signIn(page);
  await expect(page).toHaveURL(/\/login\?next=%2Fsettings$/);
  expect(shell.requests).toEqual([{ method: "POST", path: ACTION_ROUTE, action: "changeOwnPasswordAction" }]);
  expect(shell.calls.some((call) => call.command === "sign_out")).toBe(false);
  expect(await originPrivateRoot(page)).toEqual(["uniiverse-copy", "uniiverse-copy.json"]);
  expect(await seal(page)).toEqual(made);
});

test("a temporary password made permanent: the session is refreshed, then the start runs again and makes the copy, sealed for the account (8v) @release", async ({ page }) => {
  const shell = await withSessionShell(page, liveStatus({ snapshot: { ...STAND_IN_SESSION, mustChangePassword: true } }));
  // The server keeps this session and makes the password permanent: the session's next grant says so.
  shell.server = () => {
    shell.status = liveStatus();
    return { status: 200, body: { ok: true, redirect: { url: "/", type: "push" }, refresh: true, cursor: "906.0" }, ended: false };
  };
  await noticeShown(page);
  const errors = pageErrors(page);
  await page.goto("/welcome");
  await expect(page.getByRole("heading", { level: 1, name: "Choose your password" })).toBeVisible({ timeout: 60_000 });
  expect(await originPrivateRoot(page)).toEqual([]);
  const password = `permanent-${crypto.randomUUID()}`;
  const fields = page.locator('form[data-testid="set-password-form"] input[type="password"]');
  await expect(fields).toHaveCount(2);
  for (const field of await fields.all()) await field.fill(password);
  const asked = shell.calls.length;
  await page.getByRole("button", { name: "Save my password" }).click();

  // The app, in a new document whose start opened the copy: / sends the member home, which with the
  // copy still empty (phase 9 fills it) is their profile.
  await expect(page.getByTestId("account-current-name")).toHaveText(STAND_IN_SESSION.label, { timeout: 60_000 });
  await expect(page).toHaveURL(/\/overview$/);
  expect(shell.requests).toEqual([{ method: "POST", path: ACTION_ROUTE, action: "setPermanentPasswordAction" }]);
  // The action, the refresh, then the new document's start: its status and its check.
  expect(shell.calls.slice(asked, asked + 4)).toEqual([
    { command: "server_request" },
    { command: "session_status", refresh: true },
    { command: "session_status", refresh: false },
    { command: "session_status", refresh: true },
  ]);
  expect(await originPrivateRoot(page)).toEqual(["uniiverse-copy", "uniiverse-copy.json"]);
  expect(await seal(page)).toMatchObject({ account: STAND_IN_ACCOUNT });
  expect(await pageKeeps(page)).not.toContain(password);
  expect(errors).toEqual([]);
});

test("setup unfinished: the website's screen, with nothing of the copy; its Continue runs the start again, which opens the app once setup is done (row 12, 8v) @release", async ({ page }) => {
  const shell = await withSessionShell(page, liveStatus({ snapshot: { ...STAND_IN_SESSION, setupComplete: false, playerId: "00000000-0000-4000-8000-0000000000c1" } }));
  await noticeShown(page);
  const errors = pageErrors(page);
  const seen = watch(page);
  await page.goto("/team");
  const screen = page.getByTestId("start-session");
  await expect(screen).toHaveAttribute("data-kind", "setupOnWebsite", { timeout: 60_000 });
  await expect(screen.getByRole("heading", { level: 1, name: "Finish setting up on the website" })).toBeVisible();
  // Open the website, Continue and Sign out on this PC, in that order (Open the website is not pressed: it opens the real website).
  await expect(screen.getByRole("button")).toHaveText(["Open the website", "Continue", "Sign out on this PC"]);
  expect(workerAsked(seen.requests)).toBe(false);
  expect(await originPrivateRoot(page)).toEqual([]);

  // Setup finished on the website: the session's next grant says so.
  shell.status = liveStatus();
  shell.checked = undefined;
  const asked = shell.calls.length;
  await screen.getByTestId("start-continue").click();
  await expect(page.getByTestId("account-current-name")).toHaveText(STAND_IN_SESSION.label, { timeout: 60_000 });
  await expect(page).toHaveURL(/\/overview$/);
  expect(shell.calls.slice(asked, asked + 2)).toEqual([
    { command: "session_status", refresh: false },
    { command: "session_status", refresh: true },
  ]);
  expect(await originPrivateRoot(page)).toEqual(["uniiverse-copy", "uniiverse-copy.json"]);
  expect(await seal(page)).toMatchObject({ account: STAND_IN_ACCOUNT });
  expect(errors).toEqual([]);
});

/*
  8u: the sign-out on the page, and what the page says of the drive's protection. The web's sign-out
  forms post to /api/auth/logout; the app takes the submit first (src/platform/sign-out.ts) and signs
  out through native's sign_out, which restarts the app (K2): the stand-in restarts nothing, so the
  page stays on signingOut. In Memory the account menu's first line opens the panel (§5.2); a start
  that removed the copy opens it by itself for off and decrypting (§5.3); a change mid-session shows
  its line under the page header and in the menu (§5.4); in Disk, a residual place that names a drive
  has its line on the notice and in the menu (§5.5). Nothing can be dismissed, and nothing turns the
  protection off.

  Like every spec here, these run in Playwright's Chromium under vite preview, in the container and
  on the Desktop workflow's runners, never in WebView2: tested locally, and passed in Playwright's
  Chromium on both runners, which is not a Windows result (PLAN.md §1; RV-P-2). 8u's Windows results
  are N8's form half (the release shell's stub mode) and LM13 through the account menu (local mode
  B), both in Desktop run 50549440525; the protection line's texts get a WebView2 result only from
  LM25 and LM26 (local mode B), which read the account menu's line, its panel and the mid-session
  lines (RV-E-B1).
*/

/** A text of device-advice.ts as the page shows it: its marks drawn, so none in its text. */
const shown = (text: string) => text.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1");

/** The account menu, opened from its visible trigger. */
async function openAccountMenu(page: Page) {
  await page.getByTestId("account-menu-button").filter({ visible: true }).click();
  const menu = page.getByTestId("account-menu");
  await expect(menu).toBeVisible();
  return menu;
}

/** The settings page of a live start, its copy kept as the status says. */
async function settled(page: Page): Promise<void> {
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible({ timeout: 60_000 });
}

/** The protection's panel (protection-line.tsx), by its title. */
const protectionPanel = (page: Page) => page.getByRole("dialog", { name: PROTECTION_ADVICE.panel.title });

test("the account menu's Sign out signs out through native: signingOut at once, sign_out asked once with nothing sent to /api, and the page stays for native's restart (8u, K2) @release", async ({ page }) => {
  const shell = await withSessionShell(page, liveStatus());
  await noticeShown(page);
  const errors = pageErrors(page);
  await settled(page);
  // The document the sign-out starts in: a new one would not have this.
  await page.evaluate(() => void ((window as unknown as { __e2eSameDocument: boolean }).__e2eSameDocument = true));
  const seen = watch(page);
  const asked = shell.calls.length;
  await (await openAccountMenu(page)).getByTestId("sign-out").click();

  const screen = page.getByTestId("start-session");
  await expect(screen).toHaveAttribute("data-kind", "signingOut");
  await expect(screen.getByRole("button")).toHaveCount(0);
  expect(shell.calls.slice(asked)).toEqual([{ command: "sign_out" }]);
  // The form went nowhere: nothing sent to the app's /api, the same document at the same address.
  expect(seen.requests.filter((url) => url.pathname === "/api" || url.pathname.startsWith("/api/")).map(String)).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as { __e2eSameDocument?: boolean }).__e2eSameDocument === true)).toBe(true);
  await expect(page).toHaveURL(/\/settings$/);
  expect(errors).toEqual([]);
});

test("a sign_out that fails shows signOutUnfinished, whose button signs out again (8u, K2) @release", async ({ page }) => {
  const shell = await withSessionShell(page, liveStatus());
  shell.signOut = { error: { kind: "credentialStore", message: "the credential store refused" } };
  await noticeShown(page);
  const errors = pageErrors(page);
  await settled(page);
  await (await openAccountMenu(page)).getByTestId("sign-out").click();

  const screen = page.getByTestId("start-session");
  await expect(screen).toHaveAttribute("data-kind", "signOutUnfinished");
  await expect(screen.getByRole("heading", { level: 1, name: sessionScreen("signOutUnfinished").title })).toBeVisible();
  await expect(screen.getByRole("button")).toHaveText(["Sign out on this PC"]);
  shell.signOut = { restarting: true };
  await screen.getByTestId("start-signOut").click();
  await expect(screen).toHaveAttribute("data-kind", "signingOut");
  expect(shell.calls.filter((call) => call.command === "sign_out")).toHaveLength(2);
  await expect(page).toHaveURL(/\/settings$/);
  expect(errors).toEqual([]);
});

test("in Memory, the account menu's first line opens the panel, whose steps are those for the reason native reads as it opens; the panel only closes, and the line is there again (8u, §5.2) @release", async ({ page }) => {
  const shell = await withSessionShell(page, liveStatus({ copy: "memory", reason: "off", drive: "D" }));
  const errors = pageErrors(page);
  await settled(page);
  for (const reason of [...PROTECTION_REASONS, null]) {
    // What native reads now: the panel's own reading gives its text.
    shell.status = liveStatus({ copy: "memory", ...(reason ? { reason, drive: "D" } : {}) });
    const menu = await openAccountMenu(page);
    const line = menu.getByRole("menuitem").first();
    await expect(line).toHaveAttribute("data-testid", "protection-line");
    await expect(line).toHaveText(PROTECTION_ADVICE.line);
    const asked = shell.calls.length;
    await line.click();

    const dialog = protectionPanel(page);
    const panel = dialog.getByTestId("protection-panel");
    await expect(panel).toHaveAttribute("data-reason", reason ?? "confirmed");
    expect(shell.calls.slice(asked)).toContainEqual({ command: "session_status", refresh: false });
    await expect(panel.getByText(PROTECTION_ADVICE.panel.paragraph, { exact: true })).toBeVisible();
    await expect(panel).toHaveAttribute("data-removed", "false");
    await expect(panel.getByTestId("protection-removed")).toHaveCount(0);
    if (reason) {
      await expect(panel.getByRole("heading", { name: PROTECTION_ADVICE.panel.stepsHeading })).toBeVisible();
      await expect(panel.getByTestId("protection-steps")).toHaveText(shown(PROTECTION_ADVICE.panel.steps(reason, "D")));
      await expect(panel.getByTestId("protection-closing")).toHaveText(PROTECTION_ADVICE.panel.closing);
    } else {
      await expect(panel.getByTestId("protection-steps")).toHaveCount(0);
      await expect(panel.getByTestId("protection-closing")).toHaveText(PROTECTION_ADVICE.panel.confirmed);
    }
    // After the closing, the free-space wipe (RV-X-A2): once confirmed, on the drive the start named.
    await expect(panel.getByTestId("protection-after-use")).toHaveText(shown(PROTECTION_ADVICE.panel.afterUse(reason, "D")));
    // Nothing to dismiss and nothing to turn off: the dialog's one button closes it.
    await expect(dialog.getByRole("button")).toHaveCount(1);
    await dialog.getByTestId("dialog-close").click();
    await expect(dialog).toHaveCount(0);
  }
  expect(shell.calls.some((call) => call.command === "sign_out" || call.command === "server_request")).toBe(false);
  expect(errors).toEqual([]);
});

test("a Memory start that removed the copy: the panel says why, and opens by itself once in the process for off and decrypting alone (8u, §5.3) @release", async ({ page }) => {
  const shell = await withSessionShell(page, liveStatus({ copy: "memory" }));
  const errors = pageErrors(page);
  await settled(page);
  const dialog = protectionPanel(page);
  for (const reason of PROTECTION_REASONS) {
    shell.status = liveStatus({ copy: "memory", removed: true, reason, drive: "D" });
    // A new process: its session storage is new.
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible({ timeout: 60_000 });
    if (PROTECTION_ADVICE.removedOpensPanel(reason)) {
      await expect(dialog).toBeVisible();
    } else {
      // The menu opens: nothing opened before it.
      const menu = await openAccountMenu(page);
      await expect(dialog).toHaveCount(0);
      await menu.getByTestId("protection-line").click();
    }
    const panel = dialog.getByTestId("protection-panel");
    await expect(panel).toHaveAttribute("data-removed", "true");
    await expect(panel).toHaveAttribute("data-reason", reason);
    await expect(panel.getByTestId("protection-removed")).toHaveText(shown(PROTECTION_ADVICE.removed(reason, "D")));
    await expect(panel.getByTestId("protection-steps")).toHaveText(shown(PROTECTION_ADVICE.panel.steps(reason, "D")));
    // The free-space wipe once (RV-X-A2): in the removed text when it gives it, else after the closing.
    if (PROTECTION_ADVICE.removedWipes(reason)) await expect(panel.getByTestId("protection-after-use")).toHaveCount(0);
    else await expect(panel.getByTestId("protection-after-use")).toHaveText(shown(PROTECTION_ADVICE.panel.afterUse(reason, "D")));
    await dialog.getByTestId("dialog-close").click();
    await expect(dialog).toHaveCount(0);
    if (PROTECTION_ADVICE.removedOpensPanel(reason)) {
      // The next document of the same process (a reload, the sign-in's): not again.
      await page.reload();
      await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible({ timeout: 60_000 });
      await openAccountMenu(page);
      await expect(dialog).toHaveCount(0);
      await page.keyboard.press("Escape");
    }
  }
  expect(errors).toEqual([]);
});

test("a change mid-session: its line under the page header and in the account menu, for its reason, with nothing to dismiss (8u, §5.4) @release", async ({ page }) => {
  const shell = await withSessionShell(page, liveStatus());
  await noticeShown(page);
  const errors = pageErrors(page);
  await settled(page);
  const line = page.getByTestId("protection-changed");
  await expect(line).toHaveCount(0);
  for (const [reason, change] of [
    ["suspended", "suspended"],
    ["locked", "notConfirmed"],
  ] as const) {
    // A reading of the drive refused (native's `changed`); the page hears of it at its next check, on focus.
    shell.status = liveStatus({ changed: true, reason, drive: "C" });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(line).toHaveAttribute("data-change", change);
    await expect(line).toHaveText(CHANGED_LINES[change]);
    await expect(line.getByRole("button")).toHaveCount(0);
    const menu = await openAccountMenu(page);
    await expect(menu.getByTestId("protection-menu-changed")).toHaveText(CHANGED_LINES[change]);
    await expect(menu.getByTestId("protection-menu-changed")).toHaveAttribute("data-change", change);
    // Disk: no Memory line.
    await expect(menu.getByTestId("protection-line")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  }
  await expect(page).toHaveURL(/\/settings$/);
  expect(shell.calls.some((call) => call.command === "sign_out")).toBe(false);
  expect(errors).toEqual([]);
});

test("in Disk mode, no Memory line; a residual place that names a drive has its line on the notice and in the account menu, and none without one (8u, §5.5) @release", async ({ page }) => {
  const residual = [
    { kind: "pagingFile", drive: "D" },
    { kind: "hibernation", drive: null },
    { kind: "crashDump", drive: "E" },
  ];
  const shell = await withSessionShell(page, liveStatus({ residual }));
  const errors = pageErrors(page);
  await page.goto("/settings");
  const notice = page.getByTestId("start-session");
  await expect(notice).toHaveAttribute("data-kind", "encryptionNotice", { timeout: 60_000 });
  const lines = [PROTECTION_ADVICE.residual("pagingFile", "D"), PROTECTION_ADVICE.residual("crashDump", "E")];
  /** The residual lines' kinds, in order. */
  const kinds = (where: Locator) => where.getByTestId("protection-residual").evaluateAll((found) => found.map((line) => line.getAttribute("data-kind")));
  await expect(notice.getByTestId("protection-residual")).toHaveText(lines as string[]);
  expect(await kinds(notice)).toEqual(["pagingFile", "crashDump"]);
  await notice.getByTestId("start-continue").click();
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible({ timeout: 60_000 });
  let menu = await openAccountMenu(page);
  await expect(menu.getByTestId("protection-line")).toHaveCount(0);
  await expect(menu.getByTestId("protection-residual")).toHaveText(lines as string[]);
  expect(await kinds(menu)).toEqual(["pagingFile", "crashDump"]);
  await page.keyboard.press("Escape");

  // Nothing to say: nothing of the protection in the menu.
  shell.status = liveStatus();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible({ timeout: 60_000 });
  menu = await openAccountMenu(page);
  await expect(menu.locator('[data-testid^="protection-"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a start blocked by its protection: the stop screen's words, nothing to press, and nothing more asked of the shell (8u, §5.7) @release", async ({ page }) => {
  const shell = await withSessionShell(page, { ...SIGNED_OUT, state: "blocked", reason: "protection" });
  const seen = watch(page);
  await page.goto("/settings");
  const screen = page.getByTestId("start-session");
  await expect(screen).toHaveAttribute("data-kind", "protection", { timeout: 60_000 });
  await expect(screen.getByRole("heading", { level: 1, name: sessionScreen("protection").title })).toBeVisible();
  await expect(screen).toContainText(PROTECTION_ADVICE.stop);
  await expect(screen.getByRole("button")).toHaveCount(0);
  expect(shell.calls).toEqual([{ command: "session_status", refresh: false }]);
  expect(workerAsked(seen.requests)).toBe(false);
  expect(await originPrivateRoot(page)).toEqual([]);
});

/*
  RV-G2-C2: nothing of the page is dragged out of the window. The shell leaves drags to the web view
  (tauri.conf.json, dragDropEnabled: false), which hands a dragged image's bytes, or a link, to the
  window it is dropped on, a folder included, where the system writes it as a file. So the desktop's
  style sheet makes no image or link draggable (styles.css), and start.ts cancels every dragstart in
  the capture phase on the document, before the page's own handlers (drag-out.ts). Here in Chromium,
  under the shell's policy: the page's own images and links, the drags' probe the native check runs
  in each shell's web view (native-check-modes.mjs, CHECK.dragOut), and a drag with the mouse from
  one of the page's links. That a drop onto a folder makes no file is a look by hand on the runner.
*/
test("nothing is dragged out of the window: the page's images and links are not draggable, a dragstart is cancelled before the page's own handlers, and a drag with the mouse starts none (RV-G2-C2) @release", async ({ page }) => {
  await withSessionShell(page, liveStatus());
  await noticeShown(page);
  const errors = pageErrors(page);
  await settled(page);
  const own = await page.evaluate(() => [...document.querySelectorAll("img, a[href]")].map((element) => getComputedStyle(element).getPropertyValue("-webkit-user-drag").trim()));
  expect(own.length).toBeGreaterThan(0);
  expect(own.filter((value) => value !== "none")).toEqual([]);
  expect(dragOutProblems(await page.evaluate(`(async () => { ${DRAG_OUT_PROBE} })()`))).toEqual([]);

  // A drag with the mouse, from a link of the page's to its heading: what reached the window, last.
  await page.evaluate(() => {
    const seen: Array<{ trusted: boolean; prevented: boolean }> = [];
    (window as unknown as { __e2eDrags: typeof seen }).__e2eDrags = seen;
    window.addEventListener("dragstart", (event) => void seen.push({ trusted: event.isTrusted, prevented: event.defaultPrevented }));
  });
  // The middle of the first of the page's own links that is drawn where the mouse can press it.
  const from = await page.evaluate(() => {
    for (const link of document.querySelectorAll('a[href^="/"]')) {
      const box = link.getBoundingClientRect();
      const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
      const hit = box.width >= 16 && box.height >= 16 ? document.elementFromPoint(x, y) : null;
      if (hit !== null && link.contains(hit)) return { x, y };
    }
    return null;
  });
  expect(from).not.toBeNull();
  const to = (await page.getByRole("heading", { level: 1, name: "Settings" }).boundingBox())!;
  await page.mouse.move(from!.x, from!.y);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await page.mouse.up();
  const drags = await page.evaluate(() => (window as unknown as { __e2eDrags: Array<{ trusted: boolean; prevented: boolean }> }).__e2eDrags);
  expect(drags.filter((drag) => !drag.prevented)).toEqual([]);
  await expect(page).toHaveURL(/\/settings$/);
  expect(errors).toEqual([]);
});

test("the test migrations an address asks for change nothing: a migration that fails on any database is not run @release", async ({ page }) => {
  await withSessionShell(page, liveStatus());
  await page.addInitScript((key) => {
    try {
      localStorage.setItem(key, "shown");
    } catch {
      // about:blank has no storage.
    }
  }, NOTICE_KEY);
  await page.goto("/privacy?migrations=extra:e2e-broken");
  await expect(page.getByRole("heading", { level: 1, name: "Privacy" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("start-stop")).toHaveCount(0);
  const made = await seal(page);
  await page.goto("/privacy?migrations=extra:e2e-broken");
  await expect(page.getByRole("heading", { level: 1, name: "Privacy" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("start-stop")).toHaveCount(0);
  expect(await seal(page)).toEqual(made);
});

test("dist/ holds the sites' icons, served from the app's own origin, and the shell's policy lets the page draw each @release", async ({ page, baseURL }) => {
  await withSessionShell(page, SIGNED_OUT);
  const seen = watch(page);
  await page.goto("/team");
  await signIn(page);
  await page.waitForLoadState("networkidle");
  // The web's list of icons (build/resource-icons.ts emits each into dist/resource-icons/).
  const addresses = Object.values(RESOURCE_ICON_ASSETS);
  expect(addresses.length).toBeGreaterThan(0);
  const drawn = await page.evaluate(
    (list) =>
      Promise.all(
        list.map(
          (src) =>
            new Promise<{ src: string; drawn: boolean }>((done) => {
              const img = new Image();
              img.onload = () => done({ src, drawn: img.naturalWidth > 0 });
              img.onerror = () => done({ src, drawn: false });
              img.src = src;
            }),
        ),
      ),
    addresses,
  );
  expect(drawn).toEqual(addresses.map((src) => ({ src, drawn: true })));
  expectOwnRequestsOnly(seen.requests, new URL(baseURL!).origin);
});

/** A content security policy violation, as the page heard it. */
interface Violation {
  directive: string;
  blocked: string;
  source: string;
}

test("the page comes with the shell's policy for dist/, within the release budget, its connect-src the IPC sources: at most 24 script files load, and nothing breaks the policy @release", async ({ page }) => {
  // Before any of the page's own scripts run, so every violation is heard, the start's included.
  await page.addInitScript(() => {
    const heard: Violation[] = [];
    (window as unknown as { __policyViolations: Violation[] }).__policyViolations = heard;
    document.addEventListener("securitypolicyviolation", (event) => heard.push({ directive: event.effectiveDirective, blocked: event.blockedURI, source: event.sourceFile }), true);
  });
  const seen = watch(page);
  const policies: string[] = [];
  page.on("response", (response) => {
    if (response.request().isNavigationRequest() && response.request().frame() === page.mainFrame()) policies.push(response.headers()["content-security-policy"] ?? "(none)");
  });
  const violations = () => page.evaluate(() => (window as unknown as { __policyViolations: Violation[] }).__policyViolations);

  const shell = await withSessionShell(page, SIGNED_OUT);
  await page.goto("/team");
  await signIn(page);
  await page.waitForLoadState("networkidle");
  expect(await violations()).toEqual([]);
  // A second start, signed in on a confirmed drive, the notice already shown: a new document, which opens the copy in its worker.
  shell.status = liveStatus();
  await page.addInitScript((key) => {
    try {
      localStorage.setItem(key, "shown");
    } catch {
      // about:blank has no storage.
    }
  }, NOTICE_KEY);
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { level: 1, name: "Privacy" })).toBeVisible({ timeout: 60_000 });
  await page.waitForLoadState("networkidle");
  expect(await violations()).toEqual([]);

  // The policy the shell would serve with dist/ as it was built, from tauri.conf.json as it stands, on each document.
  const csp = (JSON.parse(readFileSync(TAURI_CONFIG, "utf8")) as { app: { security: { csp: unknown } } }).app.security.csp;
  const expected = servedPolicy(DIST, csp);
  expect(policies).toHaveLength(2);
  for (const policy of policies) {
    expect(samePolicy(policy, expected.header), policy).toBe(true);
    expect(Buffer.byteLength(policy, "utf8")).toBeLessThanOrEqual(RELEASE_BUDGET.policyBytes);
    // The IPC sources required, not only allowed (build/policy.mjs, CONNECT_SRC): a policy the
    // committed configuration gives without them would still equal the expected one.
    expect(connectSrcProblems(policy), policy).toEqual([]);
  }
  expect(expected.scripts).toBeLessThanOrEqual(RELEASE_BUDGET.scripts);

  // Every script file the page and its worker loaded, once each.
  const scripts = new Set(seen.requests.filter((url) => /\.m?js$/.test(url.pathname)).map((url) => url.pathname));
  expect(scripts.size).toBeLessThanOrEqual(RELEASE_BUDGET.scripts);
  expect(scripts.size).toBeGreaterThan(1);
  expect([...scripts].some((path) => /\/assets\/db\.worker-[\w-]+\.js$/.test(path))).toBe(true);
  expect(seen.errors.filter((text) => /content security policy/i.test(text))).toEqual([]);
});
