import { expect, test } from "@playwright/test";
import { serverOrigin } from "../build/server-origin.ts";
import { answer, shellState, withShell } from "./helpers";

/*
  What the desktop's pages hand to the device, in Chromium with the stand-in shell (helpers.ts)
  answering the server's actions: so far, the text they copy. The file they save (the erasure
  records) is not checked here yet, and the native shell's own download and clipboard steps are
  still to be added to scripts/native-check.mjs (docs/2.0/PLAN.md tracks both as not verified in
  WebView2).

  The account details an administrator copies for a member (src/components/admin/account-actions.tsx,
  TemporaryPasswordBox) name the website to sign in at. On the web that is the page's own origin; the
  app's own origin (tauri://localhost, https://tauri.localhost on Windows, the preview server's here)
  is one nobody can open, so the desktop names the website the app talks to, the origin its build was
  made for (src/platform/website-address.ts; build/server-origin.ts).
*/

/** A temporary password the stand-in server issues: synthetic, never a real one. */
const TEMPORARY = "Synthetic-Temp-4821";

test("the account details an administrator copies name the website the app talks to, never the app's own origin", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseURL });
  await withShell(page);
  await page.goto("/admin/people?as=local-owner");
  await expect(page.getByRole("heading", { level: 1, name: "Users & Permissions" })).toBeVisible({ timeout: 60_000 });
  const website = serverOrigin();
  const own = new URL(page.url()).origin;
  // The check means something only while the two differ: the build's default and the preview server's port do.
  expect(website).not.toBe(own);

  // The person view reads their activity from the server as it opens: none here.
  await answer(page, "personActivityAction", { reply: { status: 200, body: { ok: true, result: { ok: true, data: { entries: [] } }, refresh: false } } });

  // The demo's newcomer has a temporary password waiting: Reset password asks first.
  await page.getByTestId("people-search").fill("demo-newcomer");
  const row = page.getByTestId("admin-player-row").filter({ hasText: "demo-newcomer" }).first();
  const view = page.getByTestId("person-view");
  await expect(async () => {
    await row.click({ timeout: 2_000 });
    await expect(view).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await answer(page, "resetPasswordAction", { reply: { status: 200, body: { ok: true, result: { ok: true, data: { temporaryPassword: TEMPORARY, expiresAt: "2026-12-12T09:00:00.000Z" } }, refresh: true, cursor: "907.0" } } });
  await view.getByTestId("person-password").getByRole("button", { name: "Reset password" }).click();
  await page.getByRole("dialog", { name: /password\?$/ }).getByTestId("confirm-dialog-confirm").click();
  const issued = page.getByRole("dialog", { name: "Temporary password" });
  await expect(issued.getByTestId("temporary-password-value")).toHaveText(TEMPORARY);

  await issued.getByTestId("copy-details").click();
  await expect(issued.getByTestId("copy-details")).toContainText("Copied");
  // The app writes its lines with "\n". Chromium on Windows writes text to the system clipboard with
  // Windows' line ends and reads it back as stored, so the lines come back with "\r\n" there
  // (Desktop run 48700089912), and as written elsewhere. Either way each line is checked whole below.
  const lines = (await page.evaluate(() => navigator.clipboard.readText())).split(/\r?\n/);
  expect(lines).toHaveLength(3);
  // "<product>: <the website>", the product's name first.
  expect(lines[0]!.endsWith(`: ${website}`), lines[0]).toBe(true);
  expect(lines[0]!.slice(0, -`: ${website}`.length).trim(), lines[0]).not.toBe("");
  expect(lines[0], "the app's own origin").not.toContain(own);
  expect(lines.slice(1)).toEqual(["Username: demo-newcomer", `Temporary password: ${TEMPORARY}`]);

  // The reset was the server's: one action call through the shell, for the account opened.
  const { calls, rejections } = await shellState(page);
  const resets = calls.filter((c) => c.args.body?.action === "resetPasswordAction");
  expect(resets).toHaveLength(1);
  expect(resets[0]!.args.path).toBe("/api/desktop/actions/run");
  expect(resets[0]!.args.body?.args).toEqual([expect.any(String)]);
  expect(rejections).toEqual([]);
});
