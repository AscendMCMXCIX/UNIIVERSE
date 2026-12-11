import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { serverOrigin } from "../build/server-origin.ts";
import { answer, shellState, withShell } from "./helpers";

/*
  What the desktop's pages hand to the device, in Chromium with the stand-in shell (helpers.ts)
  answering the server's actions: the text they copy, and the file they save (the erasure records,
  E4a). The native shell's own steps for both, the download landing in the download folder and the
  text reaching the system clipboard, are scripts/native-check.mjs's (N3 and N4), in WebKitGTK and
  in WebView2.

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

/**
 * The erasure records the stand-in server exports: two synthetic records, their references and
 * keyed codes made up (the file never names anyone: src/server/privacy/ledger.ts, ErasureExport).
 */
const ERASURES = {
  format: "uniiverse-erasures",
  version: 1,
  exportedAt: "2026-12-09T08:15:00.000Z",
  records: [
    { reference: "ER-SYN2AB", erasedAt: "2026-11-02T10:00:00.000Z", tokens: [`user:${"a1".repeat(32)}`, `puuid:${"b2".repeat(32)}`], keyCheck: "0123456789abcdef", releasedAt: null },
    { reference: "ER-SYN3CD", erasedAt: "2026-11-20T16:30:00.000Z", tokens: [`player:${"c3".repeat(32)}`], keyCheck: "fedcba9876543210", releasedAt: "2026-12-01T09:00:00.000Z" },
  ],
};

test("the erasure records an administrator exports save as erasure-records-<the export's date>.json, holding the server's answer, and the toast counts them (E4a)", async ({ page }) => {
  await withShell(page);
  // Personal data's records section (the desktop window shows one section at a time), as the local Owner.
  await page.goto("/admin/people/privacy?section=records&as=local-owner");
  const records = page.getByTestId("erasure-records");
  const exportButton = records.getByTestId("erasure-export");
  await expect(exportButton).toBeVisible({ timeout: 60_000 });
  await answer(page, "exportErasuresAction", { reply: { status: 200, body: { ok: true, result: { ok: true, data: ERASURES }, refresh: false } } });

  // The component's own sequence: a Blob, a detached <a download>, a.click().
  const [download] = await Promise.all([page.waitForEvent("download"), exportButton.click()]);
  expect(download.suggestedFilename()).toBe("erasure-records-2026-12-09.json");
  const saved: unknown = JSON.parse(await readFile(await download.path(), "utf8"));
  expect(saved).toEqual(ERASURES);
  await expect(page.getByTestId("toast").filter({ hasText: "exported" })).toContainText("2 record(s) exported.");

  // The export was the server's: one action call through the shell, with nothing to send.
  const { calls, rejections } = await shellState(page);
  const exports = calls.filter((c) => c.args.body?.action === "exportErasuresAction");
  expect(exports).toHaveLength(1);
  expect(exports[0]!.args.path).toBe("/api/desktop/actions/run");
  expect(exports[0]!.args.body?.args).toEqual([]);
  expect(rejections).toEqual([]);
});
