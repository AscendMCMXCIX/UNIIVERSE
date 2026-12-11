import { expect, test, type Page, type Request, type Route } from "@playwright/test";
import { RESOURCE_ICON_ASSETS } from "../../../src/domain/resource-entry.ts";
import { IMAGE_BASE, start } from "./helpers";

/*
  The desktop's images (the images decision record, ADR 0014): the web's own components build the
  web's addresses, and the desktop's image seam (src/platform/image-src.ts) sends the images of other
  hosts and of the server's image routes to the shell's image scheme, which answers from its disk
  cache (src-tauri/src/images; its own tests are tests/images.rs and the native check).

  Here vite preview stands in for the shell. The page has no convertFileSrc, so its base is
  https://imagecache.localhost/ (src/platform/native.ts), which the page's policy names (K9), and
  page.route answers it as the shell would: an image (a 1×1 PNG, made here), or an empty refusal
  (404) where the shell refuses: CommunityDragon's files until the owner decides D9.

  The sites' icons on the Resources page are the app's own files, which the build emits
  (build/resource-icons.ts) and no seam changes: they load from the app's own origin.
*/

/** A 1×1 PNG, so the specs commit no image file. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
/** The Data Dragon version the demo database was made at (e2e/ddragon-version.ts at the repository root). */
const DDRAGON_VERSION = "16.22.1";

interface Shell {
  /** Every image request the page sent, as addresses. */
  images: string[];
  /** The scheme's requests, by path after the base. */
  served: string[];
}

/**
 * Answers the image base as the shell would: Data Dragon's art and the server's pictures with an
 * image, CommunityDragon's files refused (D9). `refuse` lists further paths to refuse.
 */
async function shell(page: Page, refuse: (path: string) => boolean = () => false): Promise<Shell> {
  const seen: Shell = { images: [], served: [] };
  page.on("request", (request: Request) => {
    if (request.resourceType() === "image") seen.images.push(request.url());
  });
  await page.route(`${IMAGE_BASE}**`, async (route: Route) => {
    const path = route.request().url().slice(IMAGE_BASE.length);
    seen.served.push(path);
    if (path.startsWith("cdragon/") || refuse(path)) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
  });
  return seen;
}

/** Images on the page that the browser could not draw: a broken-image glyph. */
const broken = (page: Page) => page.evaluate(() => [...document.images].filter((img) => img.complete && img.naturalWidth === 0 && img.getAttribute("src")).map((img) => img.getAttribute("src")));

/** No image left the app but for the scheme: none to Data Dragon or CommunityDragon, none anywhere else. */
function expectOnlyTheScheme(seen: Shell, origin: string): void {
  expect(seen.images.filter((url) => !url.startsWith(IMAGE_BASE) && new URL(url).origin !== origin)).toEqual([]);
  expect(seen.images.filter((url) => /ddragon\.leagueoflegends\.com|raw\.communitydragon\.org/.test(new URL(url).host))).toEqual([]);
}

/** Gives the demo's members with a profile a picture (version 1), which the server serves at /api/avatars/<user>?v=1. */
async function giveMembersPictures(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const db = (window as unknown as { __desktopDb: { exec(sql: string): Promise<unknown>; query(sql: string): Promise<{ rows: Array<{ id: string }> }> } }).__desktopDb;
    await db.exec("begin read write; update users set avatar_version = 1 where player_id is not null; commit;");
    return (await db.query("select id from users where player_id is not null order by id")).rows.map((row) => row.id);
  });
}

test("a page's champion art comes from the shell's scheme, at the pinned version, and nothing goes to Data Dragon", async ({ page, baseURL }) => {
  const seen = await shell(page);
  await start(page, "/team", "Team Hub");
  const portraits = page.locator(`img[src^="${IMAGE_BASE}ddragon/cdn/${DDRAGON_VERSION}/img/champion/"]`);
  await expect(portraits.first()).toBeVisible();
  await expect.poll(() => portraits.first().evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  // The card art too: Data Dragon's unversioned splash and loading-screen art.
  await expect.poll(() => seen.served.filter((path) => /^ddragon\/cdn\/img\/champion\/(splash|loading|tiles)\/\w+_\d+\.jpg$/.test(path)).length).toBeGreaterThan(0);
  await page.waitForLoadState("networkidle");
  expectOnlyTheScheme(seen, new URL(baseURL!).origin);
  expect(await broken(page)).toEqual([]);
  // No early connection to an image host: the desktop has none (src/lib/image-src.ts, IMAGE_PRECONNECT).
  expect(await page.locator('link[rel="preconnect"]').count()).toBe(0);
});

test("a member's picture is asked of the server's route through the scheme, and one that is refused shows the initial", async ({ page, baseURL }) => {
  let refusing = false;
  const seen = await shell(page, (path) => refusing && path.startsWith("server/api/avatars/"));
  await start(page, "/players", "Players");
  const users = await giveMembersPictures(page);
  expect(users.length).toBeGreaterThan(0);
  await page.evaluate(() => (window as unknown as { __desktopRouter: { refresh(): void } }).__desktopRouter.refresh());
  const pictures = page.locator(`img[src^="${IMAGE_BASE}server/api/avatars/"]`);
  await expect(pictures.first()).toBeVisible();
  await expect.poll(() => pictures.first().evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  const asked = seen.served.filter((path) => path.startsWith("server/api/avatars/"));
  for (const path of asked) expect(users.map((user) => `server/api/avatars/${user}?v=1`)).toContain(path);
  expectOnlyTheScheme(seen, new URL(baseURL!).origin);

  // Refused (as the shell answers a picture it may not fetch): the initial on its disc, never a broken image.
  refusing = true;
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Players" })).toBeVisible({ timeout: 60_000 });
  await page.evaluate(() => (window as unknown as { __desktopRouter: { refresh(): void } }).__desktopRouter.refresh());
  await expect.poll(() => seen.served.filter((path) => path.startsWith("server/api/avatars/")).length).toBeGreaterThan(asked.length);
  await expect(pictures).toHaveCount(0);
  await page.waitForLoadState("networkidle");
  expect(await broken(page)).toEqual([]);
});

test("a rank's crest is asked of the scheme's CommunityDragon path, and refused until D9 it shows the tier's dot", async ({ page, baseURL }) => {
  const seen = await shell(page);
  await start(page, "/players", "Players");
  const crests = page.locator('[data-testid="rank-emblem"]:not([data-tier="UNRANKED"])');
  await expect(crests.first()).toBeVisible();
  // Each ranked crest was asked for, and answered 404: the dot in the tier's colour took its place.
  await expect.poll(() => seen.served.filter((path) => /^cdragon\/latest\/plugins\/rcp-fe-lol-static-assets\/global\/default\/images\/ranked-mini-crests\/[a-z]+\.svg$/.test(path)).length).toBeGreaterThan(0);
  await expect(page.locator('img[data-testid="rank-emblem"]')).toHaveCount(0);
  const dots = await crests.evaluateAll((spans) => spans.map((span) => ({ tag: span.tagName, background: (span as HTMLElement).style.background })));
  expect(dots.length).toBeGreaterThan(0);
  for (const dot of dots) expect(dot).toMatchObject({ tag: "SPAN", background: expect.stringMatching(/^rgb/) });
  // The role icons' CommunityDragon files are refused too, and the built-in shapes stay.
  await expect.poll(() => seen.served.filter((path) => path.startsWith("cdragon/latest/plugins/rcp-fe-lol-clash/")).length).toBeGreaterThan(0);
  await expect(page.locator("svg[data-role-icon]").first()).toBeVisible();
  expect(await page.locator("span[data-role-icon]").count()).toBe(0);
  await page.waitForLoadState("networkidle");
  expectOnlyTheScheme(seen, new URL(baseURL!).origin);
  expect(await broken(page)).toEqual([]);
});

test("in the shell, the base is the one its internals give the scheme, asked for once", async ({ page }) => {
  const outside: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "image" && request.url().startsWith(IMAGE_BASE)) outside.push(request.url());
  });
  // The shell's internals as WebKitGTK's shell has them: the scheme at imagecache://localhost/,
  // which this browser cannot load, so each image falls back to its stand-in. Every address an
  // image element is given is recorded as it is set.
  await page.addInitScript(() => {
    const w = window as unknown as { __imageBaseCalls: unknown[][]; __imageSources: string[]; __TAURI_INTERNALS__: unknown };
    w.__imageBaseCalls = [];
    w.__imageSources = [];
    w.__TAURI_INTERNALS__ = {
      invoke: async (command: string) => {
        throw `Command ${command} not allowed by ACL`;
      },
      convertFileSrc: (path: string, protocol: string) => {
        w.__imageBaseCalls.push([path, protocol]);
        return `${protocol}://localhost/${encodeURIComponent(path)}`;
      },
    };
    const note = (node: Node) => {
      if (node instanceof HTMLImageElement && node.getAttribute("src")) w.__imageSources.push(node.getAttribute("src")!);
      if (node instanceof Element) for (const img of node.querySelectorAll("img[src]")) w.__imageSources.push(img.getAttribute("src")!);
    };
    new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "attributes") note(record.target);
        for (const node of record.addedNodes) note(node);
      }
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["src"] });
  });
  await start(page, "/team", "Team Hub");
  await page.waitForLoadState("networkidle");
  const sources = await page.evaluate(() => (window as unknown as { __imageSources: string[] }).__imageSources);
  expect(sources.filter((src) => src.startsWith(`imagecache://localhost/ddragon/cdn/${DDRAGON_VERSION}/img/champion/`)).length).toBeGreaterThan(0);
  // No image was given an address on another host, or on the outside base.
  expect(sources.filter((src) => /^(https?:)?\/\//.test(src))).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as { __imageBaseCalls: unknown[][] }).__imageBaseCalls)).toEqual([["", "imagecache"]]);
  expect(outside).toEqual([]);
  // Each image that could not load gave way to its stand-in: no broken image.
  expect(await broken(page)).toEqual([]);
});

test("the Resources page draws the sites' icons from the app's own files, which the build emits", async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const answered: Array<{ url: string; status: number }> = [];
  page.on("response", (response) => {
    if (new URL(response.url()).pathname.startsWith("/resource-icons/")) answered.push({ url: response.url(), status: response.status() });
  });
  await start(page, "/resources", "Resources");
  const icons = page.getByTestId("resource-icon-asset");
  await expect(icons.first()).toBeVisible();
  await expect.poll(() => icons.first().evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  // Each at its address in the web's list, as the web gives it: never the image scheme.
  const sources = await icons.evaluateAll((imgs) => imgs.map((img) => img.getAttribute("src")));
  expect(sources.length).toBeGreaterThan(0);
  for (const src of sources) expect(Object.values(RESOURCE_ICON_ASSETS)).toContain(src);
  await page.waitForLoadState("networkidle");
  expect(answered.length).toBeGreaterThan(0);
  expect(answered.filter((icon) => !icon.url.startsWith(`${origin}/resource-icons/`) || icon.status !== 200)).toEqual([]);
  expect(await broken(page)).toEqual([]);
});
