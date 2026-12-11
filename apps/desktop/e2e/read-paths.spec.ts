import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { IMAGE_BASE } from "./helpers";

/*
  The copy never computes shared data (docs/2.0/SYNC.md §1), so no page writes to it. Once the copy
  is ready its session is read-only (src/platform/db-prepare.ts): a write that a read path attempts
  fails ("cannot execute INSERT in a read-only transaction") instead of changing the copy. Here every
  page of src/app is rendered from the copy, for a Standard Player and for the administrator, and
  none may attempt one. The list is read from src/app itself, so a new page is swept without a change
  here: [id] is a teammate's profile, and [token] an invitation that does not exist.

  A refusal is counted where it happens, on the client: every statement, in a transaction or not,
  goes through the client's execProtocolStream, which the sweep wraps. So a read path that swallows
  its own failure (as the multikill rates' load does) is still caught, whatever the database logs.

  Each page also has to render: a page that fails is listed in NOT_RENDERED, for the viewer it fails
  for, with its plan (docs/2.0/FEATURE_PARITY.md), so a failure that could hide a write is never
  passed over silently.

  And every image any page asks for goes to the image scheme (src/platform/image-src.ts, here its
  base outside the shell, which the sweep answers 404 as the shell answers what it cannot serve)
  or to the app's own origin: none goes to Data Dragon, CommunityDragon or any other host.
*/

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../src/app");

/** Who the sweep opens the client as (?as=, src/testing/start-inputs.ts). */
type Viewer = "member" | "local-owner";

/**
 * Pages the desktop does not render from the copy yet, for each viewer, and why. Admin → Data lists
 * the jobs, which run only on the server: the desktop's build leaves them out (src/platform/jobs.ts),
 * and listing them refuses with ServerOnlyError. So a Standard Player is turned away from it as from
 * every page of Admin Mode, and the administrator gets the jobs' refusal: Admin Mode's error page,
 * logged once as "[desktop] page error:" (reportCaught, src/router/boundaries.tsx), until the page
 * shows the server's snapshot of them in phase 10.
 */
const NOT_RENDERED: Record<Viewer, Record<string, string>> = {
  member: {},
  "local-owner": { "/admin/data": "a server snapshot in phase 10 (FEATURE_PARITY.md)" },
};

function pagePaths(dir = APP, parts: string[] = []): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (parts.length === 0 && entry.name === "api") continue;
      out.push(...pagePaths(path.join(dir, entry.name), [...parts, entry.name]));
    } else if (entry.name === "page.tsx") {
      out.push(`/${parts.filter((p) => !/^\(.+\)$/.test(p)).join("/")}`);
    }
  }
  return out.sort();
}

interface Visit {
  path: string;
  /** Where the page ended up, after any redirect. */
  landed: string;
  heading: string;
  readOnly: string[];
  failures: string[];
  /** The images the page asked for. */
  images: string[];
}

/** Opens the client as `as`, then visits every page through its router, as links would. */
async function sweep(page: Page, as: Viewer): Promise<Visit[]> {
  const readOnly: string[] = [];
  const failures: string[] = [];
  const images: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "image") images.push(request.url());
  });
  // The shell's scheme, answered as the shell answers an image it cannot serve: an empty 404, so
  // each image shows its stand-in and nothing leaves the test.
  await page.route(`${IMAGE_BASE}**`, (route) => route.fulfill({ status: 404, body: "" }));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    // Also the database worker's own report of the refusal, where it logs one.
    if (/read-only transaction/i.test(text)) readOnly.push(`logged: ${text.split("\n")[0]!}`);
    // An error boundary's report, or the client's own: a page that did not render.
    if (text.startsWith("[desktop]")) failures.push(text.split("\n")[0]!);
  });
  page.on("pageerror", (error) => failures.push(`uncaught: ${error.message.split("\n")[0]}`));

  await page.goto(`/team?as=${as}`);
  await expect(page.getByRole("heading", { level: 1, name: "Team Hub" })).toBeVisible({ timeout: 60_000 });
  // A teammate: anyone but the demo member's own profile, which sends its owner to My Profile.
  const teammate = await page.evaluate(async () => {
    const db = (window as unknown as { __desktopDb: { query(sql: string): Promise<{ rows: Array<{ id: string }> }> } }).__desktopDb;
    return (await db.query("select id from players where archived_at is null and display_name <> 'Demo ADC' order by display_name limit 1")).rows[0]?.id;
  });
  expect(teammate, "the demo copy has a teammate").toBeTruthy();
  // Every refusal, counted at the client (the comment above).
  await page.evaluate(() => {
    type Stream = (...args: unknown[]) => Promise<unknown>;
    const w = window as unknown as { __desktopDb: { execProtocolStream: Stream }; __sweepRefusals: string[] };
    const db = w.__desktopDb;
    const run = db.execProtocolStream.bind(db);
    w.__sweepRefusals = [];
    db.execProtocolStream = async (...args) => {
      try {
        return await run(...args);
      } catch (error) {
        const text = String(error instanceof Error ? error.message : error);
        if (/read-only transaction/i.test(text)) w.__sweepRefusals.push(text.split("\n")[0]!);
        throw error;
      }
    };
  });

  const visits: Visit[] = [];
  for (const pattern of pagePaths()) {
    const target = pattern.replace("[id]", teammate!).replace("[token]", "e2e-no-such-invitation");
    readOnly.length = 0;
    failures.length = 0;
    images.length = 0;
    const before = await page.evaluate(() => {
      const list = (window as unknown as { __desktopNavTimings: Array<{ generation: number }> }).__desktopNavTimings;
      return list.length ? list[list.length - 1]!.generation : -1;
    });
    await page.evaluate((to) => (window as unknown as { __desktopRouter: { push(p: string): void } }).__desktopRouter.push(to), target);
    // Settled: this navigation's page is on screen (the router's probe), or, where no probe mounts
    // (a layout that leaves its page out, a page that is not found), the address and the heading
    // have held for a second.
    await page.waitForFunction(
      (generation) => {
        const w = window as unknown as { __desktopNavTimings: Array<{ generation: number; shownAt?: number }>; __sweepKey?: string; __sweepSince?: number };
        const entry = w.__desktopNavTimings.find((e) => e.generation > generation);
        if (!entry) return false;
        if (entry.shownAt !== undefined) return true;
        const heading = [...document.querySelectorAll("h1")].map((h) => h.textContent).join("|");
        const key = `${location.pathname}#${heading}`;
        if (w.__sweepKey !== key) {
          w.__sweepKey = key;
          w.__sweepSince = performance.now();
          return false;
        }
        return heading !== "" && performance.now() - w.__sweepSince! > 1000;
      },
      before,
      { timeout: 30_000, polling: 100 },
    );
    // The parts that stream in after the page's first paint.
    await page.waitForTimeout(1000);
    readOnly.push(...(await page.evaluate(() => (window as unknown as { __sweepRefusals: string[] }).__sweepRefusals.splice(0))));
    const landed = await page.evaluate(() => location.pathname);
    const heading = await page.evaluate(() => [...document.querySelectorAll("h1")].map((h) => h.textContent?.trim()).join(" | "));
    visits.push({ path: pattern, landed: landed.replace(teammate!, "[id]"), heading, readOnly: [...readOnly], failures: [...failures], images: [...images] });
  }
  return visits;
}

function check(visits: Visit[], notRendered: readonly string[], origin: string): void {
  expect(visits.length).toBeGreaterThanOrEqual(50);
  expect(visits.filter((v) => v.readOnly.length > 0).map((v) => ({ path: v.path, refused: v.readOnly }))).toEqual([]);
  expect(visits.filter((v) => v.failures.length > 0).map((v) => v.path)).toEqual(notRendered);
  // Every other page shows its heading.
  expect(visits.filter((v) => !notRendered.includes(v.path) && v.heading === "").map((v) => v.path)).toEqual([]);
  // Every image goes to the image scheme or to the app's own origin.
  expect(visits.flatMap((v) => v.images.filter((url) => !url.startsWith(IMAGE_BASE) && new URL(url).origin !== origin).map((url) => `${v.path}: ${url}`))).toEqual([]);
  // Not vacuous: the pages asked the scheme for images (champion art, crests, item icons).
  expect(visits.flatMap((v) => v.images.filter((url) => url.startsWith(IMAGE_BASE))).length).toBeGreaterThan(0);
}

test("every page renders from the copy without writing to it, for a Standard Player", async ({ page, baseURL }) => {
  test.setTimeout(300_000);
  const visits = await sweep(page, "member");
  check(visits, Object.keys(NOT_RENDERED.member), new URL(baseURL!).origin);
  // Admin → Data turns a member away as Admin Mode's other pages do, and nothing fails: its layout
  // sends them to the mode switch (/api/mode), which has no desktop counterpart until phase 10, so
  // they land on the "does not exist" page (guards.spec.ts; docs/2.0/PLAN.md §8).
  const data = visits.find((v) => v.path === "/admin/data")!;
  expect(data).toMatchObject({ landed: visits.find((v) => v.path === "/admin")!.landed, failures: [] });
  expect(data.landed.startsWith("/admin")).toBe(false);
});

test("every page renders from the copy without writing to it, for the administrator", async ({ page, baseURL }) => {
  test.setTimeout(300_000);
  const visits = await sweep(page, "local-owner");
  check(visits, Object.keys(NOT_RENDERED["local-owner"]), new URL(baseURL!).origin);
  // What stops Admin → Data is the jobs' refusal (src/platform/jobs.ts), and nothing else: said once,
  // as Admin Mode's error page caught it (reportCaught).
  const failures = visits.find((v) => v.path === "/admin/data")?.failures ?? [];
  expect(failures).toHaveLength(1);
  expect(failures[0]).toMatch(/^\[desktop\] page error: /);
  expect(failures.filter((line) => !line.includes("Server only until phase 10: the jobs run only on the server"))).toEqual([]);
});
