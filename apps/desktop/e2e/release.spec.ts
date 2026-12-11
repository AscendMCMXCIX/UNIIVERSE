import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { connectSrcProblems, RELEASE_BUDGET, samePolicy, servedPolicy } from "../build/policy.mjs";
import { RESOURCE_ICON_ASSETS } from "../../../src/domain/resource-entry.ts";
import { IMAGE_BASE } from "./helpers";

/*
  The release flavor (vite.config.ts): dist/, the folder the shell embeds, served by vite preview
  (playwright.config.ts, project "release"). It starts on the local copy with nobody signed in
  (src/platform/start-inputs.ts), through the same start as the test flavor (src/platform/start.ts).
  The demo database, the address parameters (?as=, ?store=, ?riot=, ?migrations=) and the test
  hooks are the test flavor's alone (src/testing/start-inputs.ts), so here they change nothing.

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

/** What the empty copy says when a page needs the team (src/server/repositories/team.ts, TEAM_NOT_SYNCED). */
const TEAM_NOT_SYNCED = "The team has not been synced to this device yet.";

/** Every request the page and its workers send, from before the first navigation, and every console error. */
function watch(page: Page): { requests: URL[]; errors: string[] } {
  const seen = { requests: [] as URL[], errors: [] as string[] };
  page.on("request", (request) => seen.requests.push(new URL(request.url())));
  page.on("console", (message) => {
    if (message.type() === "error") seen.errors.push(message.text());
  });
  return seen;
}

/** The hooks the window has: none, in the release build. */
const hooks = (page: Page) => page.evaluate((names) => names.filter((name) => name in window), HOOKS);

/** The names at the root of the origin-private file system, where the local copies live. */
const originPrivateRoot = (page: Page) =>
  page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const names: string[] = [];
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(name);
    return names.sort();
  });

/** The seal beside the local copy (src/platform/copy-files.ts). */
const seal = (page: Page) =>
  page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    return JSON.parse(await (await (await root.getFileHandle("uniiverse-copy.json")).getFile()).text()) as Record<string, unknown>;
  });

/**
 * No demo image and no source map was asked for, and every request went to the app's own origin, or
 * to the image scheme, at its address outside the shell (an image the page shows: K9).
 */
function expectOwnRequestsOnly(requests: URL[], origin: string): void {
  expect(requests.filter((url) => url.pathname.endsWith("/demo-db.tar.gz")).map(String)).toEqual([]);
  expect(requests.filter((url) => url.pathname.endsWith(".map")).map(String)).toEqual([]);
  expect(requests.filter((url) => url.origin !== origin && !url.href.startsWith(IMAGE_BASE)).map(String)).toEqual([]);
  // Not vacuous: the page's scripts and the database worker's were seen.
  expect(requests.filter((url) => url.pathname.startsWith("/assets/") && url.pathname.endsWith(".js")).length).toBeGreaterThan(1);
  expect(requests.some((url) => /\/assets\/db\.worker-[\w-]+\.js$/.test(url.pathname))).toBe(true);
}

for (const address of ["/team", "/team?as=local-owner", "/team?as=member&store=memory&riot=on"]) {
  test(`${address}: nobody is signed in, whatever the address says, so the page asks for a sign-in @release`, async ({ page, baseURL }) => {
    const seen = watch(page);
    await page.goto(address);
    await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible({ timeout: 60_000 });
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByTestId("login-form")).toBeVisible();
    await page.waitForLoadState("networkidle");

    expect(await hooks(page)).toEqual([]);
    // The local copy, made empty, and its seal: never one of the prototype's demo copies.
    expect(await originPrivateRoot(page)).toEqual(["uniiverse-copy", "uniiverse-copy.json"]);
    expect(await seal(page)).toMatchObject({ format: 1, createdBy: "empty", pgMajor: 19 });
    expectOwnRequestsOnly(seen.requests, new URL(baseURL!).origin);
  });
}

test("the test migrations an address asks for change nothing: a migration that fails on any database is not run @release", async ({ page }) => {
  await page.goto("/team?migrations=extra:e2e-broken");
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("start-stop")).toHaveCount(0);
  const made = await seal(page);
  await page.goto("/team?migrations=extra:e2e-broken");
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("start-stop")).toHaveCount(0);
  expect(await seal(page)).toEqual(made);
});

test("a start at / goes to /public, which shows the router's alert on the empty copy until the first sync (tracked: phases 8 and 9) @release", async ({ page, baseURL }) => {
  const seen = watch(page);
  await page.goto("/");
  await expect(page.getByRole("alert")).toHaveText("Something went wrong while opening this page.", { timeout: 60_000 });
  await expect(page).toHaveURL(/\/public$/);
  await page.waitForLoadState("networkidle");
  // Because the copy holds no team yet: the first sync brings it (docs/2.0/SYNC.md §1).
  expect(seen.errors.some((text) => text.includes(TEAM_NOT_SYNCED))).toBe(true);

  expect(await hooks(page)).toEqual([]);
  expect(await originPrivateRoot(page)).toEqual(["uniiverse-copy", "uniiverse-copy.json"]);
  expectOwnRequestsOnly(seen.requests, new URL(baseURL!).origin);
});

test("dist/ holds the sites' icons, served from the app's own origin, and the shell's policy lets the page draw each @release", async ({ page, baseURL }) => {
  const seen = watch(page);
  await page.goto("/team");
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible({ timeout: 60_000 });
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

  await page.goto("/team");
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible({ timeout: 60_000 });
  await page.waitForLoadState("networkidle");
  expect(await violations()).toEqual([]);
  // A second start, at /: a new document, which goes to /public.
  await page.goto("/");
  await expect(page.getByRole("alert")).toHaveText("Something went wrong while opening this page.", { timeout: 60_000 });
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
