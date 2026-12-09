import { expect, test } from "@playwright/test";
import { routerPush, start } from "./helpers";

/*
  The desktop router's rendering model (src/router/app.tsx): the App Router's, over the web app's own
  pages. A different route mounts fresh; the same route with a new query string, or a refresh, renders
  again in place, keeping the page's and the layouts' client state, as on the web.
*/

test("navigating between routes renders each page", async ({ page }) => {
  await start(page, "/team", "Team Hub");
  await routerPush(page, "/players");
  await expect(page).toHaveURL(/\/players$/);
  await expect(page.getByRole("heading", { level: 1, name: "Players" })).toBeVisible();
  await routerPush(page, "/leaderboards");
  await expect(page.getByRole("heading", { level: 1, name: "Leaderboards" })).toBeVisible();
  // As on the web, every title ends with the app's name (the demo's is the neutral "Team Hub"); member
  // pages set no title of their own, so the name alone.
  await expect(page).toHaveTitle(/Team Hub$/);
});

test("the same route again, and a new query string, render in place and commit", async ({ page }) => {
  // Regression (9 Dec 2026): the tree was built inside useMemo, which React throws away with a render
  // that suspends before it commits; every retry started new server renders, so an update in place
  // never committed. And the page was keyed by the render, so it would have mounted fresh each time.
  await start(page, "/players", "Players");
  await page.evaluate(() => {
    (document.querySelector("main h1") as HTMLElement & { __marked?: boolean }).__marked = true;
  });
  const again = await routerPush(page, "/players");
  expect(again.path).toBe("/players");
  const query = await routerPush(page, "/players?sort=name");
  expect(query.path).toBe("/players?sort=name");
  await expect(page).toHaveURL(/\/players\?sort=name$/);
  // The same heading element: the page rendered again in place, it did not mount fresh.
  expect(await page.evaluate(() => (document.querySelector("main h1") as HTMLElement & { __marked?: boolean }).__marked === true)).toBe(true);
});

test("a refresh renders the layouts again in place", async ({ page }) => {
  await start(page, "/players", "Players");
  await page.evaluate(() => {
    (document.querySelector("nav") as HTMLElement & { __marked?: boolean }).__marked = true;
  });
  const refreshed = await routerPush(page, "/players", "refresh");
  expect(refreshed.path).toMatch(/^\/players(\?|$)/);
  expect(await page.evaluate(() => (document.querySelector("nav") as HTMLElement & { __marked?: boolean }).__marked === true)).toBe(true);
});

test("a different route mounts its page fresh", async ({ page }) => {
  await start(page, "/players", "Players");
  await page.evaluate(() => {
    (document.querySelector("main h1") as HTMLElement & { __marked?: boolean }).__marked = true;
  });
  await routerPush(page, "/matches");
  await expect(page.getByRole("heading", { level: 1, name: "Matches" })).toBeVisible();
  expect(await page.evaluate(() => (document.querySelector("main h1") as HTMLElement & { __marked?: boolean }).__marked === true)).toBe(false);
});

test("back and forward follow the history", async ({ page }) => {
  await start(page, "/team", "Team Hub");
  await routerPush(page, "/players");
  await expect(page.getByRole("heading", { level: 1, name: "Players" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Team Hub" })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole("heading", { level: 1, name: "Players" })).toBeVisible();
});
