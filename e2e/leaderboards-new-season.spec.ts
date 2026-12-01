import { spawn, type ChildProcess } from "node:child_process";
import { holesInput, oneScreenInput, oneScreenVerdicts, readHoles, readOneScreen, FILL_SPARE_MAX } from "../scripts/one-screen-facts.mjs";
import { seasonLabel, seasonOfPatch } from "../src/domain/season";
import { E2E_DDRAGON_VERSION } from "./ddragon-version";
import { expect, test, type Page } from "./test";
import { FLOOR, OWNER_CONFIGS, cfg, fits, openAt, resizeTo, withWideText, type Side, type Size } from "./workspace";

/*
  Leaderboards in a new season's first days (1 Dec 2026; docs/RANKED_PROGRESS.md, "Season views"): when Riot's first patch of a
  year lands (17.1 in January 2027), every season view opens on a season with no game yet, the one before offered beside it. The
  default demo never shows that, so this file starts its own demo server with UNIIVERSE_DEMO_NEW_SEASON=1 (applyNewSeasonFixture,
  src/server/demo/seed.ts: once the demo is seeded, the next game version's first patch becomes the current one, every game staying
  on the old one; the in-memory demo only, refused on production), on the suite's port plus 23, and stops it at the end; the
  default demo is unchanged. The suite runs it with the rest (no workflow or job of its own); by hand, docs/RESPONSIVE.md,
  "Leaderboards".

  Held, as the Production check and the one-screen spec read the page (scripts/one-screen-facts.mjs, e2e/workspace.ts), with CI's
  wider text (e2e/wide-text.ts):
    - the empty season says which it is: the header's season (its choice, the season before offered beside it), the records'
      title ("No games in Season 2027 yet") and the multikills' line, each naming it; the multikills' ⓘ names whose games the role
      averages were measured on (our Season 2026 games: docs/TEAM_LEADERBOARDS.md, "At a new season");
    - one screen (fits(): no document scroll, no hole, nothing clipped or cut, the paged rankings' pages whole) at the owner's
      eight configurations and the floor (1366 × 657);
    - fit, don't fill: the Production check's facts all pass (no blank band in a board: each board with rows ends its last line
      within 24px of its end; the four boards within the window; no hole) at 1366 × 768, 1440 × 900, 1648 × 900, 1920 × 950 and
      1920 × 1080, the sidebar open and folded; the empty multikill board's line takes the board's room, its legend at the
      board's foot (no band under it). At the floor the rankings are in pages, whose footer the spare reading counts as room
      under the last row (the default demo reads the same there), so the floor is held by fits() alone.
  Found on 1 Dec 2026 before the fix: 56px under Recent form's last row at 1366 × 768 (its rows in pages beside records whose empty
  cells took three lines), a band under the empty multikill board's legend, and no season named by the empty records.
*/

const PORT = Number(process.env.E2E_PORT ?? 3199) + 23;
const BASE = `http://127.0.0.1:${PORT}`;
const PATH = "/leaderboards";
let server: ChildProcess | null = null;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browserName }, info) => {
  void browserName;
  if (info.project.name !== "desktop") return;
  info.setTimeout(180_000);
  // The suite's server's settings (playwright.config.ts), in a new season's first days.
  server = spawn("pnpm", ["start", "-p", String(PORT)], {
    env: { ...process.env, UNIIVERSE_DB_MODE: "memory", UNIIVERSE_SEED_DEMO: "true", UNIIVERSE_REQUIRE_AUTH: "false", UNIIVERSE_JOB_LOGS: "silent", NEXT_TELEMETRY_DISABLED: "1", DATABASE_URL: "", RIOT_API_KEY: "", UNIIVERSE_FAKE_RIOT_IDS: "1", DDRAGON_VERSION: E2E_DDRAGON_VERSION, UNIIVERSE_DEMO_NEW_SEASON: "1" },
    stdio: "ignore",
    detached: true,
  });
  const until = Date.now() + 150_000;
  for (;;) {
    try {
      const r = await fetch(`${BASE}${PATH}`);
      if (r.ok) break;
    } catch {
      // not answering yet
    }
    if (Date.now() > until) throw new Error(`the new-season demo server did not answer on ${PORT}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
});

test.afterAll(() => {
  if (server?.pid) {
    try {
      process.kill(-server.pid);
    } catch {
      server.kill();
    }
  }
  server = null;
});

test.beforeEach(({ browserName }, info) => {
  void browserName;
  test.skip(info.project.name !== "desktop", "the new-season demo server, and a desktop window's one screen (desktop project only)");
});

/** The season the server's current patch opens (the new one, with no game) and the one before it (the demo's games'). */
async function seasons(page: Page): Promise<{ season: number; current: string; before: string }> {
  const health = (await (await page.request.get(`${BASE}/api/health`)).json()) as { patch?: string | null };
  const season = seasonOfPatch(health.patch);
  expect(season, "the new-season demo's current patch has a season").not.toBeNull();
  return { season: season!, current: seasonLabel(season!), before: seasonLabel(season! - 1) };
}

/** The empty multikill board: its line's and its legend's places against the board's inner foot, in px. */
const emptyBoard = (page: Page) =>
  page.evaluate(() => {
    const board = document.querySelector<HTMLElement>("[data-testid=records-multikills]")!;
    const line = board.querySelector<HTMLElement>("[data-testid=multikills-empty]")!.getBoundingClientRect();
    const legend = board.querySelector<HTMLElement>("[data-testid=multikill-score-legend]")!.getBoundingClientRect();
    const s = getComputedStyle(board);
    const end = board.getBoundingClientRect().bottom - (parseFloat(s.borderBottomWidth) || 0) - (parseFloat(s.paddingBottom) || 0);
    return { underLegend: Math.round(end - legend.bottom), lineToLegend: Math.round(legend.top - line.bottom), line: Math.round(line.height) };
  });

test("an empty new season says which it is: the header's season with the one before beside it, the records' title and the multikills' line; the multikills' ⓘ names the role averages' season", async ({ page }) => {
  const { season, current, before } = await seasons(page);
  await openAt(page, PATH, [1440, 900], "expanded", { base: BASE });
  await expect(page.getByTestId("leaderboards")).toHaveAttribute("data-ready", "true");
  // The header: the season's choice (two seasons are offered), showing the new one, the one with games beside it.
  await expect(page.getByTestId("records-season-select")).toContainText(current);
  await page.getByTestId("records-season-select").click();
  await expect(page.getByTestId("records-season-select-list").getByRole("option", { name: before })).toBeVisible();
  await page.keyboard.press("Escape");
  // The records: their title names the empty season; each cell "No game yet" (the sentence read out), two lines as a held record's.
  await expect(page.getByTestId("records-scope")).toHaveText(`No games in ${current} yet`);
  await expect(page.getByTestId("record-none")).toHaveCount(7);
  for (const cell of await page.getByTestId("record-none").all()) await expect(cell).toHaveText(/No game yet/);
  // "No game yet" on one line, so each cell keeps the two lines of a held record's (the sentence took two lines of its own there).
  const lines = await page.getByTestId("record-none").evaluateAll((cells) => cells.map((c) => c.getBoundingClientRect().height / parseFloat(getComputedStyle(c).lineHeight)));
  expect(Math.max(...lines), "each empty record's words on one line").toBeLessThanOrEqual(1.1);
  // The multikills: nobody ranked yet, in the named season; the role averages carried over named as Season 2026's.
  await expect(page.getByTestId("multikills-empty")).toHaveText(`No active player has 20 games with multikill counts in ${current} yet.`);
  await expect(page.getByTestId("multikill-row")).toHaveCount(0);
  await expect(page.getByTestId("multikill-explain")).toHaveAccessibleDescription(/pulled towards the role's average in our Season 2026 games|other players in our Season 2026 games/);
  // The season before, chosen: its games are there, the records counted as ever.
  await page.goto(`${BASE}${PATH}?season=${season - 1}`);
  await expect(page.getByTestId("leaderboards")).toHaveAttribute("data-ready", "true");
  await expect(page.getByTestId("records-scope")).toHaveText(/^[\d,]+ games · ties: first to set it$/);
  await expect(page.getByTestId("multikill-row").first()).toBeVisible();
});

test("one screen at the owner's eight configurations and the floor, with CI's wider text", async ({ page }) => {
  test.setTimeout(150_000);
  await withWideText(page);
  for (const side of ["expanded", "collapsed"] as const) {
    const configs: Size[] = [...OWNER_CONFIGS.filter((c) => c.side === side).map((c) => c.size), FLOOR];
    for (const [i, size] of configs.entries()) {
      if (i === 0) {
        await page.context().clearCookies();
        await openAt(page, PATH, size, side, { base: BASE });
      } else await resizeTo(page, size);
      await fits(page, `${cfg(size, side)}: Leaderboards in a new season`, { workspace: true });
    }
  }
});

/** The Production check's reading and facts at this size (scripts/one-screen-facts.mjs), holes included. */
async function facts(page: Page, size: Size) {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const read = await page.evaluate(readOneScreen, oneScreenInput("leaderboards"));
  read.holes = await page.evaluate(readHoles, holesInput());
  return { read, verdicts: oneScreenVerdicts({ page: "leaderboards", size: `${size[0]} × ${size[1]}`, read }) };
}

test("fit, don't fill: the Production check's facts pass from 1366 × 768 to 1920 × 1080, the sidebar open and folded, and the empty multikill board's line takes its room, the legend at its foot", async ({ page }) => {
  test.setTimeout(150_000);
  await withWideText(page);
  const sizes: Size[] = [
    [1366, 768],
    [1440, 900],
    [1648, 900],
    [1920, 950],
    [1920, 1080],
  ];
  for (const side of ["expanded", "collapsed"] as Side[]) {
    for (const [i, size] of sizes.entries()) {
      if (i === 0) {
        await page.context().clearCookies();
        await openAt(page, PATH, size, side, { base: BASE });
      } else await resizeTo(page, size);
      const at = cfg(size, side);
      const { read, verdicts } = await facts(page, size);
      expect(verdicts.filter((v) => v.status !== "PASS"), `${at}: the Production check's one-screen facts`).toEqual([]);
      // Each board with rows ends its last line within FILL_SPARE_MAX of its end (Recent form, the records, the milestones); the
      // multikills have none, and say so.
      const boards = read.spare!.filter((b) => b.present && (b.rows ?? 0) > 0);
      expect(boards.map((b) => b.board), `${at}: the boards with rows`).toEqual(["form-board", "records-book", "records-milestones"]);
      for (const b of boards) expect(b.spare! <= FILL_SPARE_MAX || b.grown, `${at}: ${b.board} leaves ${b.spare}px under its last line`).toBe(true);
      // Recent form whole: seven rows, no pages (it was paged 4 of 7 at 1366 × 768 beside three-line empty record cells).
      await expect(page.getByTestId("form-row"), `${at}: Recent form's seven rows`).toHaveCount(7);
      await expect(page.getByTestId("form-pager"), `${at}: Recent form in one page`).toHaveCount(0);
      const mk = await emptyBoard(page);
      expect(mk.underLegend, `${at}: the empty multikill board's legend at its foot (no band under it)`).toBeLessThanOrEqual(1);
      expect(Math.abs(mk.lineToLegend), `${at}: the empty line reaches the legend (it takes the board's room)`).toBeLessThanOrEqual(1);
    }
  }
});
