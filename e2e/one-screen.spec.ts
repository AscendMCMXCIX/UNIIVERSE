import { expect, test, type Page } from "./test";
import { auditEntries } from "./member-account";
import { FLOOR, OWNER_CONFIGS, cfg, demoPlayerId, fits, measureWorkspace, openAt, resizeTo, withWideText, type FitsOptions, type Side, type Size } from "./workspace";

/*
  The platform's one-screen promise (the owner's requirement of 27 and 28 Nov 2026; docs/RESPONSIVE.md,
  "One-screen desktop pages"): on a desktop window every page a member or an admin works in fits the
  window. No document scroll, nothing in #content scrolling on its own, nothing a reader needs clipped
  or drawn off the screen, no text under the 12px floor, every paged region's pages whole (fits() in
  e2e/workspace.ts), at the owner's eight configurations (1366 × 768, 1440 × 900, 1648 × 900 and
  1920 × 1080, the sidebar open and folded) and at the gate's floor (1366 × 657) where the page fits
  there, all with CI's wider text (e2e/wide-text.ts: a page that passes here passes there).

  A table of pages and their states (ROWS): each row is a page, the state it is in (`then`, applied
  once it is open: a row opened, a filter), and where it fits today (`at`). It began on 28 Nov 2026
  with the pages that already fit, as a regression net; each lane that brings a page to one screen
  adds its rows or widens a row's `at`, and its page-specific tests (paging exposes every record,
  Back, the keys, the focus) go in the page's own spec. The suite's own server (the default demo);
  the desktop project only. A page is opened once per sidebar state (the sidebar's state is its
  cookie: a change needs a load) and resized in place across the sizes, as a reader's window is.
*/

type Config = { size: Size; side: Side };

/** The owner's eight configurations. */
const EIGHT: readonly Config[] = OWNER_CONFIGS;
/** The eight and the floor, the sidebar open and folded. */
const EIGHT_AND_FLOOR: readonly Config[] = [...OWNER_CONFIGS, { size: FLOOR, side: "expanded" }, { size: FLOOR, side: "collapsed" }];
/** The configurations at these sizes only (a page that does not fit the others yet). No row needs it since lane D (batch 3); kept for the next page that does. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const at = (sizes: Size[]): Config[] => EIGHT_AND_FLOOR.filter((c) => sizes.some(([w, h]) => c.size[0] === w && c.size[1] === h));

interface OneScreenRow extends FitsOptions {
  /** The page and its state in messages: "Team Overview", "Champion Intel, one champion". */
  name: string;
  /** Its address; {player} is a demo profile's id (Demo Top's, from Players). */
  path: string;
  /** Admin Mode's view (the uniiverse_view cookie). */
  admin?: boolean;
  /** Other cookies (the demo's viewer: uniiverse_demo_viewer=member; a test hook). */
  cookies?: Record<string, string>;
  /** Where the page fits today: EIGHT, EIGHT_AND_FLOOR, or the configurations it fits measured (at()). */
  at: readonly Config[];
  /** The state, applied once the page is open (at each sidebar state's first size): it must not grow the page. */
  then?: (page: Page) => Promise<void>;
  /** What the page needs made first, before it is opened (Audit Logs' entries, which the demo does not seed). */
  before?: (page: Page) => Promise<void>;
}

/*
  Measured on 28 Nov 2026 (the default demo, CI's wider text), the pages that already fit:
  - at the eight and the floor: Champion Intel (empty, and with a champion), My Profile without a
    profile of one's own, a profile's Accounts, All Champions' list, Admin's Data and Audit (its log
    empty: below);
  - at the eight, not the floor: Team Overview (33px over with the sidebar open, 6 folded),
    Leaderboards (87px), Admin's Accounts (36px) and Access levels (10px with the sidebar open), both
    brought to the floor by lane A2 the same day (Accounts paged, the hub's eyebrow in the short form);
    and Players (below);
  - a profile's Overview fits from 1440 × 900 only (376–390px over at 1366 × 768, 487–501 at the floor).

  The suite's server is shared: on CI, the specs before this one in its shard have made accounts (4 in
  shard 4 of run 46125624658, where Players was 20px over at the floor), and how many depends on where
  the shard starts. Measured the same day with 12 accounts made first: every row below fits as it is,
  but two pages grew with them (each is noted at its row): Players, a row of its two columns for
  every two members, and Audit Logs, an entry an account made (50 at a time, with Load older); both
  are paged to the window since (Players by lane D, Audit Logs on 30 Nov 2026).

  Lane D (batch 3, the same day) brought Team Overview, Players, Leaderboards and the profile Overview
  to one screen at the eight and the floor, Players' roster paged to the room, with the shared Peek
  fitted to its panel (docs/RESPONSIVE.md, "One-screen desktop pages", the pages' notes).
*/
/** Lane D's pages (28 Nov 2026): the Peek's rows measure with the defaults (its pool's card, as tall as its page since 30 Nov 2026, paged to its panel's frame, [data-ws-frame]); a test cap that pages a list; a press as a state. */
const PEEK_ROWS = {};
const CAP_2 = { "uniiverse-test-rows-per-page": "2" };
const click = (testId: string, nth = 0) => async (page: Page) => {
  await page.getByTestId(testId).nth(nth).click();
};
/** Audit Logs' card and its rows (in the workspace the card carries the flow's admin-activity). */
const AUDIT = { cards: "[data-testid=admin-activity]", rows: "[data-testid=admin-activity-row]" };
/** Entries in the audit log, which the demo does not seed: eight about one account made for them, once a worker (member-account.ts, auditEntries). */
let audited = false;
async function seedAudit(page: Page) {
  if (audited) return;
  await auditEntries(page, 8);
  audited = true;
}

const ROWS: OneScreenRow[] = [
  { name: "Team Overview", path: "/team", at: EIGHT_AND_FLOOR },
  { name: "Team Overview, a player's details (the Peek)", path: "/team?player={player}", at: EIGHT_AND_FLOOR, ...PEEK_ROWS },
  // The roster grows with the team (a line of its grid for every two or three members): paged to the room by lane D (batch 3), it
  // fits the floor whatever the specs before it made (measured with 12 accounts made first).
  { name: "Players", path: "/players", at: EIGHT_AND_FLOOR, workspace: true, pager: "players-pager" },
  { name: "Players, paged (two lines a page)", path: "/players", cookies: CAP_2, at: EIGHT_AND_FLOOR, workspace: true, pager: "players-pager" },
  { name: "Players, a player's Peek", path: "/players?player={player}", at: EIGHT_AND_FLOOR, workspace: true, ...PEEK_ROWS },
  { name: "Leaderboards", path: "/leaderboards", at: EIGHT_AND_FLOOR, workspace: true },
  { name: "Leaderboards, paged (two rows a page)", path: "/leaderboards", cookies: CAP_2, at: EIGHT_AND_FLOOR, workspace: true, pager: "form-pager" },
  { name: "Leaderboards, a player's Peek", path: "/leaderboards?player={player}", at: EIGHT_AND_FLOOR, workspace: true, ...PEEK_ROWS },
  { name: "Leaderboards, a player's Peek on the season and pool", path: "/leaderboards?player={player}", at: EIGHT_AND_FLOOR, workspace: true, then: click("peek-lead-player"), ...PEEK_ROWS },
  // A record's game in Match History's game window (28 Nov 2026: in the workspace no longer a docked Peek, whose body scrolled).
  { name: "Leaderboards, a record's game in the game window", path: "/leaderboards", at: EIGHT_AND_FLOOR, workspace: true, then: openRecordGame },
  { name: "Champion Intel, empty", path: "/lookup", at: EIGHT_AND_FLOOR },
  { name: "Champion Intel, one champion", path: "/lookup?champion=Ahri", at: EIGHT_AND_FLOOR, workspace: true },
  // Champion Intel's workspace (lane E, 28 Nov 2026; docs/CHAMPION_INTEL.md, "One screen on a desktop"): its sections, the pane and
  // Compare's band with the longest description in the game (Aurelion Sol's R), the rows paged (Teemo and Jayce at 40 haste, the
  // longest rows), the builds side by side, Matchup with the longest notes a note may hold, and the window of every champion.
  { name: "Champion Intel, the pane with the longest description", path: "/lookup?champion=AurelionSol&haste=20", at: EIGHT_AND_FLOOR, workspace: true, then: (page) => page.locator('[data-panel="1"] [data-testid="lookup-ability"][data-slot="R"] [data-pane-row]').click() },
  // The builds from the global sample (docs/GLOBAL_BUILDS.md): Summoner's Rift's two groups side by side, the bot lane's, and Arena's.
  { name: "Champion Intel, builds and runes", path: "/lookup?champion=Thresh&section=builds", at: EIGHT_AND_FLOOR, workspace: true },
  { name: "Champion Intel, builds and runes in another role", path: "/lookup?champion=Thresh&role=ADC&section=builds", at: EIGHT_AND_FLOOR, workspace: true },
  { name: "Champion Intel, builds and runes in Arena", path: "/lookup?champion=Garen&build=arena&section=builds", at: EIGHT_AND_FLOOR, workspace: true },
  // ARAM (1 Dec 2026): Summoner's Rift's parts with no role choice and the line that it is not ARAM: Mayhem.
  { name: "Champion Intel, builds and runes in ARAM", path: "/lookup?champion=Jinx&build=aram&section=builds", at: EIGHT_AND_FLOOR, workspace: true },
  { name: "Champion Intel, Compare's longest rows", path: "/lookup?champion=Teemo&champion2=Jayce&haste=40&haste2=40", at: EIGHT_AND_FLOOR, workspace: true },
  {
    name: "Champion Intel, Compare's band with the longest description",
    path: "/lookup?champion=AurelionSol&champion2=Briar",
    at: EIGHT_AND_FLOOR,
    workspace: true,
    then: async (page) => {
      await page.locator('[data-panel="1"] [data-testid="lookup-ability"][data-slot="P"] [data-pane-row]').click();
      await page.locator('[data-testid="lookup-detail-choice"][data-value="R"]').click();
    },
  },
  { name: "Champion Intel, Compare's base stats", path: "/lookup?champion=Ahri&champion2=Garen", at: EIGHT_AND_FLOOR, workspace: true, then: (page) => page.getByTestId("lookup-stats-open").click() },
  // Compare's builds: one group of Summoner's Rift's parts at a time in both columns (Runes, Early items, Full build), and Arena.
  { name: "Champion Intel, Compare's builds and runes", path: "/lookup?champion=Thresh&champion2=Leona&section=builds", at: EIGHT_AND_FLOOR, workspace: true },
  { name: "Champion Intel, Compare's builds, the early items", path: "/lookup?champion=Thresh&champion2=Leona&section=builds", at: EIGHT_AND_FLOOR, workspace: true, then: (page) => page.locator('[data-panel="1"] [data-testid="lookup-build-group-choice"] [data-value="early"]').click() },
  { name: "Champion Intel, Compare's builds, the full build", path: "/lookup?champion=Thresh&champion2=Leona&section=builds", at: EIGHT_AND_FLOOR, workspace: true, then: (page) => page.locator('[data-panel="1"] [data-testid="lookup-build-group-choice"] [data-value="build"]').click() },
  { name: "Champion Intel, Compare's builds in Arena", path: "/lookup?champion=Garen&champion2=Jinx&build=arena&section=builds", at: EIGHT_AND_FLOOR, workspace: true },
  { name: "Champion Intel, Compare's builds in ARAM", path: "/lookup?champion=Jinx&champion2=Garen&build=aram&section=builds", at: EIGHT_AND_FLOOR, workspace: true },
  { name: "Champion Intel, Matchup with the longest notes", path: "/lookup?champion=Ahri&champion2=Zed&lane=MID", cookies: { "uniiverse-test-longest-notes": "1" }, at: EIGHT_AND_FLOOR, workspace: true },
  {
    name: "Champion Intel, the window of every champion",
    path: "/lookup?champion=Ahri",
    at: EIGHT_AND_FLOOR,
    workspace: true,
    then: async (page) => {
      await page.locator('[data-panel="1"] [data-testid="lookup-change"]').click();
      await expect(page.locator('[data-testid="lookup-picker-grid"] button[data-champion]').first()).toBeVisible();
    },
  },
  { name: "Profile Overview", path: "/players/{player}", at: EIGHT_AND_FLOOR, workspace: true, pager: "pool-pager" },
  { name: "Profile Overview, an off role's pool", path: "/players/{player}", at: EIGHT_AND_FLOOR, workspace: true, then: click("pool-role", 1) },
  { name: "Profile Overview, the pool paged (two rows a page)", path: "/players/{player}", cookies: CAP_2, at: EIGHT_AND_FLOOR, workspace: true, pager: "pool-pager" },
  // The editor's window fits the eight; at the floor its body may scroll (a form window, docs/RESPONSIVE.md, "Profile Overview").
  { name: "Profile Overview, editing the pools (the window)", path: "/players/{player}", at: EIGHT, workspace: true, then: click("pools-edit") },
  { name: "My Profile, a member's own", path: "/overview", cookies: { uniiverse_demo_viewer: "member" }, at: EIGHT_AND_FLOOR, workspace: true },
  { name: "My Profile, no profile of one's own", path: "/overview", at: EIGHT_AND_FLOOR },
  { name: "Profile Accounts", path: "/players/{player}/accounts", at: EIGHT_AND_FLOOR },
  { name: "All Champions, the list", path: "/players/{player}/champions", at: EIGHT_AND_FLOOR, workspace: true, pager: "all-champions-pager", cards: "[data-testid=all-champions-table]", rows: "[data-testid=top-champion]", truncates: "[data-testid=top-champion] .truncate" },
  // Accounts paged to the room under its search row, Access levels fitting by its own layout (lane A2, 28 Nov 2026: the floor too).
  { name: "Admin Accounts", path: "/admin/people", admin: true, at: EIGHT_AND_FLOOR, workspace: true, pager: "people-pager" },
  { name: "Admin Access levels", path: "/admin/people/access", admin: true, at: EIGHT_AND_FLOOR, workspace: true },
  // Personal data, a sectioned workspace (lane A2): each section, and its two folds open.
  { name: "Admin Personal data, Privacy requests", path: "/admin/people/privacy", admin: true, at: EIGHT_AND_FLOOR, workspace: true },
  {
    name: "Admin Personal data, the procedure open",
    path: "/admin/people/privacy",
    admin: true,
    at: EIGHT_AND_FLOOR,
    workspace: true,
    then: async (page) => {
      await page.getByTestId("privacy-procedure").locator("summary").click();
      await expect(page.getByTestId("privacy-procedure")).toHaveAttribute("open", "");
    },
  },
  { name: "Admin Personal data, Erase a former member", path: "/admin/people/privacy?section=erase", admin: true, at: EIGHT_AND_FLOOR, workspace: true },
  {
    name: "Admin Personal data, Erasure records with the backups' fold open",
    path: "/admin/people/privacy?section=records",
    admin: true,
    at: EIGHT_AND_FLOOR,
    workspace: true,
    then: async (page) => {
      await page.getByTestId("privacy-backups").locator("summary").click();
      await expect(page.getByTestId("privacy-backups")).toHaveAttribute("open", "");
    },
  },
  // System Health, a sectioned workspace (lane A2): each section, and page speed's details in their window.
  ...["statuses", "speed", "build", "diagnostics", "environment", "compliance"].map((id) => ({ name: `Admin System Health, ${id}`, path: `/admin/system${id === "statuses" ? "" : `?section=${id}`}`, admin: true, at: EIGHT_AND_FLOOR, workspace: true })),
  {
    name: "Admin System Health, page speed's details open",
    path: "/admin/system?section=speed",
    admin: true,
    at: EIGHT_AND_FLOOR,
    workspace: true,
    then: async (page) => {
      await page.getByTestId("field-performance-window-open").click();
      await expect(page.getByTestId("field-performance-window-window")).toBeVisible();
    },
  },
  {
    name: "Admin System Health, the recent job runs open",
    path: "/admin/system?section=diagnostics",
    admin: true,
    at: EIGHT_AND_FLOOR,
    workspace: true,
    then: async (page) => {
      await page.getByTestId("diagnostics-runs-open").click();
      await expect(page.getByTestId("diagnostics-runs-window")).toBeVisible();
    },
  },
  // Settings, a sectioned workspace (lane A2, 28 Nov 2026): each section, Admin Mode's copy, and a draft with its error line.
  { name: "Settings, Name", path: "/settings", at: EIGHT_AND_FLOOR, workspace: true },
  { name: "Settings, Password", path: "/settings?section=password", at: EIGHT_AND_FLOOR, workspace: true },
  { name: "Settings, This device", path: "/settings?section=device", at: EIGHT_AND_FLOOR, workspace: true },
  {
    name: "Settings, a draft and an error line",
    path: "/settings",
    at: EIGHT_AND_FLOOR,
    workspace: true,
    then: async (page) => {
      await page.locator("#display-name").fill("A display name being typed");
      await page.locator("#username").fill("a");
      await expect(page.locator("#username-help")).toHaveClass(/text-bad/);
    },
  },
  { name: "Admin Settings, Name", path: "/admin/settings", admin: true, at: EIGHT_AND_FLOOR, workspace: true },
  { name: "Admin Settings, Password", path: "/admin/settings?section=password", admin: true, at: EIGHT_AND_FLOOR, workspace: true },
  { name: "Admin Data & Integrations", path: "/admin/data", admin: true, at: EIGHT_AND_FLOOR },
  // Audit Logs (30 Nov 2026): the filters, then the entries that fit the window in one card, the pager at its foot, Next going on past
  // the 50 loaded (docs/RESPONSIVE.md, "One-screen desktop pages", Audit Logs; until then a list of 50 with Load older, 117px over at
  // 1366 × 768 with 12 entries). The demo seeds no entries: its rows with entries make eight first (seedAudit), on top of whatever the
  // specs before them recorded; the empty state is filtered to a day with nothing recorded. The walk past a batch: e2e/audit-workspace.spec.ts.
  { name: "Admin Audit Logs, entries", path: "/admin/audit", admin: true, at: EIGHT_AND_FLOOR, workspace: true, before: seedAudit, ...AUDIT },
  { name: "Admin Audit Logs, paged (two entries a page)", path: "/admin/audit", admin: true, cookies: CAP_2, at: EIGHT_AND_FLOOR, workspace: true, pager: "audit-pager", before: seedAudit, ...AUDIT },
  { name: "Admin Audit Logs, nothing recorded", path: "/admin/audit?from=2000-01-01&to=2000-01-01", admin: true, at: EIGHT_AND_FLOOR, workspace: true },
  // Lane B (28 Nov 2026): Platform Settings' pages.
  { name: "Admin Previews, a phone", path: "/admin/previews", admin: true, at: EIGHT_AND_FLOOR, workspace: true, cards: "[data-testid=preview-studio]" },
  { name: "Admin Previews, a desktop", path: "/admin/previews", admin: true, at: EIGHT_AND_FLOOR, workspace: true, cards: "[data-testid=preview-studio]", then: (page) => page.getByTestId("preview-device-desktop").click() },
  { name: "Admin Previews, a tablet held sideways, the setup", path: "/admin/previews", admin: true, at: EIGHT_AND_FLOOR, workspace: true, cards: "[data-testid=preview-studio]", then: async (page) => { await page.getByTestId("preview-device-tablet").click(); await page.getByTestId("preview-rotate").click(); await page.getByTestId("preview-screen-setup").click(); } },
  { name: "Admin Resources, All", path: "/admin/resources", admin: true, at: EIGHT_AND_FLOOR, workspace: true, pager: "resources-pager", cards: "[data-testid=resources-card]", rows: "[data-testid=managed-resource]" },
  { name: "Admin Resources, one section", path: "/admin/resources?section=league", admin: true, at: EIGHT_AND_FLOOR, workspace: true, pager: "resources-pager", cards: "[data-testid=resources-card]", rows: "[data-testid=managed-resource]" },
  { name: "Admin Resources, the editor open", path: "/admin/resources", admin: true, at: EIGHT_AND_FLOOR, workspace: true, pager: "resources-pager", cards: "[data-testid=resources-card]", rows: "[data-testid=managed-resource]", then: (page) => page.getByTestId("resource-add").click() },
  { name: "Admin Matchup notes, Not written yet", path: "/admin/matchup-notes", admin: true, at: EIGHT_AND_FLOOR, workspace: true, pager: "matchup-notes-pager", cards: "[data-testid=matchup-notes-card]", rows: "[data-testid=matchup-queue-row]" },
  { name: "Admin Matchup notes, All notes", path: "/admin/matchup-notes?view=all", admin: true, at: EIGHT_AND_FLOOR, workspace: true, pager: "matchup-notes-pager", cards: "[data-testid=matchup-notes-card]", rows: "[data-testid=matchup-note-row]" },
  { name: "Admin Matchup notes, the editor open", path: "/admin/matchup-notes", admin: true, at: EIGHT_AND_FLOOR, workspace: true, cards: "[data-testid=matchup-notes-card]", rows: "[data-testid=matchup-queue-row]", then: (page) => page.getByTestId("matchup-notes-new").click() },
  { name: "Admin Matchup notes, a re-review open", path: "/admin/matchup-notes?view=all", admin: true, at: EIGHT_AND_FLOOR, workspace: true, cards: "[data-testid=matchup-notes-card]", rows: "[data-testid=matchup-note-row]", then: (page) => page.getByTestId("matchup-note-review").first().click() },
  { name: "Admin Branding, Name", path: "/admin/branding", admin: true, at: EIGHT_AND_FLOOR, workspace: true },
  { name: "Admin Branding, Images", path: "/admin/branding?section=images", admin: true, at: EIGHT_AND_FLOOR, workspace: true },
  { name: "Admin Branding, Background", path: "/admin/branding?section=background", admin: true, at: EIGHT_AND_FLOOR, workspace: true },
  { name: "Admin Branding, Colours", path: "/admin/branding?section=colours", admin: true, at: EIGHT_AND_FLOOR, workspace: true },
  { name: "Admin Branding, Colours unreadable (two checks failing)", path: "/admin/branding?section=colours", admin: true, at: EIGHT_AND_FLOOR, workspace: true, then: async (page) => { await page.getByRole("textbox", { name: "Background hex" }).fill("#ffffff"); await page.getByRole("textbox", { name: "Surface hex" }).fill("#ffffff"); } },
  { name: "Admin Branding, Public page", path: "/admin/branding?section=public", admin: true, at: EIGHT_AND_FLOOR, workspace: true },
  // Lane C (28 Nov 2026): Match History, Encounters and Team Matches, each a paged list in the workspace, every game in
  // the game window (docs/RESPONSIVE.md, "One-screen desktop pages", the pages). Their own spec: e2e/matches-workspace.spec.ts.
  { name: "Match History, the games", path: "/players/{player}/matches", at: EIGHT_AND_FLOOR, workspace: true, pager: "match-pages", cards: "[data-testid=match-list]", rows: "[data-testid=match-item]" },
  { name: "Match History, a game open in the game window", path: "/players/{player}/matches", at: EIGHT_AND_FLOOR, workspace: true, then: openFirstGame, cards: "[data-testid=match-list]", rows: "[data-testid=match-item]" },
  { name: "Match History, grouped by session", path: "/players/{player}/matches?group=sessions", at: EIGHT_AND_FLOOR, workspace: true, pager: "match-pages", cards: "[data-testid=match-list]", rows: "[data-testid=match-item]" },
  { name: "Match History, one player's games (Encounters → a player)", path: "/players/{player}/matches?view=encounters", at: EIGHT_AND_FLOOR, workspace: true, then: openFirstEncounter, cards: "[data-testid=match-list]", rows: "[data-testid=match-item]" },
  { name: "Match History, Encounters", path: "/players/{player}/matches?view=encounters", at: EIGHT_AND_FLOOR, workspace: true, pager: "encounter-pager" },
  { name: "My Profile, Match History", path: "/overview/matches", cookies: { uniiverse_demo_viewer: "member" }, at: EIGHT_AND_FLOOR, workspace: true, cards: "[data-testid=match-list]", rows: "[data-testid=match-item]" },
  { name: "Team Matches", path: "/matches", at: EIGHT_AND_FLOOR, workspace: true, cards: "[data-testid=together-region]", rows: "[data-testid=together-list] > li" },
  { name: "Team Matches, a game open in the game window", path: "/matches", at: EIGHT_AND_FLOOR, workspace: true, then: openFirstTogether, cards: "[data-testid=together-region]", rows: "[data-testid=together-list] > li" },
];

/** Opens the first game of Match History's page in the game window, its view drawn (whole, or in its pages where it does not fit). */
async function openFirstGame(page: Page) {
  await page.getByTestId("match-card").first().click({ position: { x: 24, y: 16 } });
  await expect(page.locator("dialog[open][data-size=workspace] [data-testid=match-breakdown]")).toBeVisible({ timeout: 15_000 });
}

/** Opens the Most kills record's game (Leaderboards) in the game window, its view drawn. */
async function openRecordGame(page: Page) {
  const value = (await page.locator('[data-testid=season-record][data-record="kills"]').getByTestId("record-value").boundingBox())!;
  await page.mouse.click(value.x + value.width / 2, value.y + value.height / 2);
  await expect(page.locator("dialog[open][data-size=workspace] [data-testid=match-breakdown]")).toBeVisible({ timeout: 15_000 });
}

/** Opens the first game of Team Matches' page in the game window. */
async function openFirstTogether(page: Page) {
  await page.getByTestId("together-card").first().click({ position: { x: 24, y: 12 } });
  await expect(page.locator("dialog[open][data-size=workspace] [data-testid=match-breakdown]")).toBeVisible({ timeout: 15_000 });
}

/** From Encounters, the first player met: their games in Match History's list (?met=). */
async function openFirstEncounter(page: Page) {
  await page.getByTestId("open-encounter").first().click();
  await expect(page.getByTestId("match-history")).toHaveAttribute("data-ready", "true");
  await expect(page.getByTestId("match-item").first()).toBeVisible();
}

test.beforeEach(({ browserName }, info) => {
  void browserName;
  test.skip(info.project.name !== "desktop", "a desktop window's one-screen pages (desktop project only)");
});

for (const row of ROWS) {
  test(`${row.name} fits one screen: ${row.at.length} configurations`, async ({ page }) => {
    test.setTimeout(120_000);
    await withWideText(page);
    if (row.before) await row.before(page);
    const path = row.path.includes("{player}") ? row.path.replace("{player}", await demoPlayerId(page)) : row.path;
    for (const side of ["expanded", "collapsed"] as const) {
      const configs = row.at.filter((c) => c.side === side);
      for (const [i, { size }] of configs.entries()) {
        if (i === 0) {
          await page.context().clearCookies();
          await openAt(page, path, size, side, { admin: row.admin, cookies: row.cookies });
          if (row.then) {
            const before = (await measureWorkspace(page)).height;
            await row.then(page);
            await resizeTo(page, size);
            expect((await measureWorkspace(page)).height, `${cfg(size, side)}: ${row.name}: the state does not grow the page`).toBe(before);
          }
        } else await resizeTo(page, size);
        await fits(page, `${cfg(size, side)}: ${row.name}`, row);
      }
    }
  });
}
