import { expect, test } from "@playwright/test";
import { start } from "./helpers";

/*
  Where the two clients differ (src/lib/platform.ts, swapped for src/platform/platform.ts), and what
  the device takes from the server instead of its own environment (src/platform/server-facts.ts):
    - the installed app offers no Install App entry, and installs no install-prompt capture;
    - whether the server holds a Riot key is the server's word, which the prototype stands in for
      with ?riot=on; until the server has said, the pages say that Riot data is not available
      (ADR 0007: the device never holds the key).
*/

const NOT_AVAILABLE = "Riot data is not available on the server yet";

test("the installed app offers no Install App entry, and captures no install prompt", async ({ page }) => {
  await start(page, "/team", "Team Hub");
  // The navigation the entry would sit in is there.
  await expect(page.getByRole("link", { name: "Team", exact: true }).first()).toBeVisible();
  await expect(page.getByTestId("install-app")).toHaveCount(0);
  const early = await page.evaluate(() => [...document.head.querySelectorAll("script:not([src])")].map((s) => s.textContent ?? "").join("\n"));
  // The web's other early scripts are kept; its install capture is not.
  expect(early).toContain("__earlyTaps");
  expect(early).toContain("__failedImages");
  expect(early).toContain("__lastInput");
  expect(early).not.toContain("beforeinstallprompt");
  expect(await page.evaluate(() => "__installPrompt" in window)).toBe(false);
});

test("until the server says it holds a Riot key, the accounts tab says that Riot data is not available", async ({ page }) => {
  await start(page, "/overview/accounts", /Demo ADC/);
  await expect(page.getByRole("button", { name: /Add Riot account|Link account/ }).first()).toBeVisible();
  await expect(page.getByText(NOT_AVAILABLE)).toBeVisible();
});

test("once the server says it holds a Riot key, the accounts tab no longer says so", async ({ page }) => {
  await start(page, "/overview/accounts?riot=on", /Demo ADC/);
  await expect(page.getByRole("button", { name: /Add Riot account|Link account/ }).first()).toBeVisible();
  await expect(page.getByText(NOT_AVAILABLE)).toHaveCount(0);
});
