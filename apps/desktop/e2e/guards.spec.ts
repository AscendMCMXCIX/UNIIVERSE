import { expect, test, type Page } from "@playwright/test";

/*
  The session guards are the web's own (src/server/auth/guards.ts and src/server/auth/page-access.ts);
  the desktop supplies only where the session comes from: its snapshot of the signed-in member
  (src/platform/session-state.ts). So the desktop's pages turn people away exactly as the web's do.
  The prototype sets the snapshot from the demo database (?as=<username>, or ?as=member for the
  web demo's member); the bearer session on the server is tested in tests/db/desktop-session.test.ts.
*/

async function open(page: Page, path: string, as: string, heading: string | RegExp): Promise<void> {
  await page.goto(`${path}?as=${as}`);
  await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible({ timeout: 60_000 });
}

test("an account still in its first sign-in is sent to the welcome steps, as on the web", async ({ page }) => {
  await open(page, "/team", "demo-newcomer", /Choose your password|Set up your player profile/);
  await expect(page).toHaveURL(/\/welcome(\?|$)/);
});

test("a Standard Player is refused Admin Mode", async ({ page }) => {
  // The web's layout sends them to Player Mode through the mode-switch route (/api/mode), which
  // has no desktop counterpart yet (docs/2.0/PLAN.md §8, phase 10): today the desktop lands on its
  // "does not exist" page. What matters here is that Admin Mode's page never renders for them.
  await page.goto("/admin?as=member");
  await expect(page.getByRole("heading", { level: 1, name: "This page does not exist" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toHaveCount(0);
});

test("an administrator opens Admin Mode", async ({ page }) => {
  await open(page, "/admin", "local-owner", "Dashboard");
});

test("with no one signed in, a member page asks for a sign-in", async ({ page }) => {
  await open(page, "/team", "nobody", "Sign in");
  await expect(page).toHaveURL(/\/login(\?|$)/);
});
