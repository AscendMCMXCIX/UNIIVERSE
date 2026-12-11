# Performance and stability

How UNIIVERSE is measured, what the measurements showed, what was changed, and the targets the
pages are held to. (Measurements of the Draft Room and its recommendation engine were removed
with the Draft feature in October 2026. Meta & Trends was removed on 19 October 2026; the dated
measurements below still list its pages and jobs as they were measured.) Numbers below come from the `perf-probe` job (inside the production
function, against the production database) and from a local run of the same probe plus a
Playwright script against a PostgreSQL database seeded with 3,000 ranked games
(`scripts/perf-seed.ts`), which is the scale the all-region ingestion reaches within days.

## How to measure

- **Inside production**: Admin → Data & Riot → `perf-probe` (or the *Data jobs* workflow with job
  `perf-probe`). Read-only. It times the exact service calls behind every page:
  database ping, session lookup, champions, players, lineup, Data health, proficiency, Team
  Matches, player data report.
- **From outside**: the *HTTP probe* workflow times public paths (`/api/health`, `/login`,
  `/recover`) three times each from a GitHub runner (US East → Sydney, so about 0.3 s of the
  number is network).
- **Locally at scale**: `DATABASE_URL=… pnpm exec tsx scripts/perf-seed.ts 3000` then
  `pnpm exec tsx scripts/perf-probe-local.ts`.
- **Live logging**: every job run, slow step (> 1.5 s), slow action (> 0.8 s) and failure is one JSON line in the function logs (`event`, `ms`, `timings`),
  with secrets redacted. Settings → Diagnostics shows the build, the database round trip from
  the rendering instance, the last job runs with durations, backlog and recent errors.
- **In members' browsers (field data)**: Admin Mode → System Health → *Page speed in members'
  browsers*: each signed-in page load's LCP, INP and CLS (with FCP and TTFB in support) as the
  member's own browser measured it, counted by page group and device class over the last 28 days
  ([MONITORING.md](MONITORING.md)). Those are real loads on real devices and networks; every other
  figure on this page is a lab measurement on one emulated device or a server timing. The two are
  reported apart and never averaged together. The Production check's verification account is not
  counted since 7 Nov 2026, about 18:27 UTC (#256: its beacons are dropped;
  [LIVE_VALIDATION.md](LIVE_VALIDATION.md)). Its loads from that day's earlier signed-in runs stay
  in the 28-day figures until 4 Dec; `last7` is clean from 15 Nov.
- **Health**: `/api/health` answers in about 10 ms of server time with database round trip,
  auth mode, patch, data freshness and failing jobs; it never touches statistics or providers.

## What the measurements showed (before)

Production, 13 Oct 2026, commit decba40, region syd1, 330 effective ranked games:

| Step | ms |
| --- | --- |
| database round trip (`select 1`) | 3.8 |
| session lookup | 7 |
| user lookup | 8 |
| current patch | 7 |
| champions (173) | 21 |
| players, lineup | 15, 14 |
| **statistics provider, cold** | **395** |
| statistics provider, warm | 14 |
| **Data health (`getDataHealth`)** | **197** cold, 36 warm |
| trends report | 28 |
| `/api/health` TTFB from GitHub | 790 (first), 350 |
| `/login` TTFB from GitHub | 900 (first), 320 |

Locally with 3,000 games (128,110 matchup rows, 51,063 synergy rows): statistics provider cold
**1,086 ms**; every other step under 35 ms.

So the database is not slow (single-digit milliseconds per query from Sydney to Sydney). The
causes were architectural:

1. **The app layout ran Data health on every page**, which built the full statistics provider
   (all matchup and synergy rows), the 17-region coverage table (five aggregate queries) and an
   accounts aggregate. On a cold function that was 0.5–0.7 s before the page's own work, and it
   grows with the data (over a second at 3,000 games, several at all-region scale).
2. **Every cold start took the migration lock in a transaction** even with nothing to apply.
3. Champions, patch, branding, team and custom formats were re-read on every page although they
   change a few times a year.
4. Statistics tables were read without a sample floor: 87% of matchup rows (one game each)
   carried under 1% of the evidence and most of the bytes.
5. Scheduled jobs could overlap (two schedulers, or a manual run during a tick) and ingestion
   ran four parallel region workers against a five-connection pool with nothing left for pages.
6. No request/action timing, no error boundaries, no loading states: a slow or failed panel
   looked like a crash.

## What changed

- `src/server/ops/shell.ts`: the layout reads three tiny tables (patch, job status, period
  counts), cached 30 s per instance. Data health, coverage and the statistics description moved
  to Settings only, and the description is computed from the period tables, not champion rows.
- `src/server/stats/loader.ts`: the five statistics reads run in parallel, select only the
  needed columns and skip matchup/synergy rows below `MIN_PAIR_GAMES` (2). Cold load at 3,000
  games: 1,086 → 165 ms locally.
- `src/server/db/migrator.ts`: no lock and no transaction when the ledger already lists every
  migration (one `SELECT` per cold start).
- `src/server/observability/cache.ts`: a small per-instance TTL cache for champions, patch,
  branding, team, custom formats, pro patterns and shell facts, invalidated by the writers
  (static sync, branding save, team update, format save, aggregation). A load still running when
  its key is invalidated, or replaced by a newer load, answers its callers but is not kept.
- `getAuthState` is wrapped in React `cache()`, so the layout and the page share one session
  and user lookup per request.
- Jobs: `startJobRun` claims the job atomically; a second scheduler gets `skipped` instead of
  duplicate work, and a run that died frees the key after 15 minutes.
- Pagination: matches (60, *Show more*).
- Timeouts: Riot and Data Dragon 15 s per request; bounded retries and backoff.
- Error boundaries and loading states: a route-level error page inside the shell, component
  boundaries around Riot data, skeletons for pages.
- Indexes (migration 0004, evidence from the queries the pages run): `players(team_id,
  archived_at)`, `job_runs(started_at)`.
- `/api/health` rewritten to be cheap and diagnostic; Settings → Diagnostics added.

## Targets

| Interaction | Target | Notes |
| --- | --- | --- |
| Local UI interaction (select role, type to search) | immediate | client state only |
| Page TTFB, warm instance | < 300 ms server time | plus network |

## Numbers after

Local, same 3,000-game dataset, production build against PostgreSQL 16 on localhost, warm
process; medians of three runs. "Before" is the same script on commit
decba40.

| Measure | Before | After |
| --- | --- | --- |
| login round trip (submit → Team page) | 1,571 ms | 310 ms |
| Team page TTFB | 142 | 56 |
| Players page TTFB | 76 | 24 |
| Player profile TTFB | 147 | 50 |
| My profile (`/me`) TTFB | 55 | 36 |
| Matches TTFB | 87 | 73 |
| Trends TTFB | 81 | 49 |
| Settings TTFB | 99 | 51 |
| save player pools, click → Team page | 175 | 166 |
| statistics provider, cold build | 1,086 | 165 |
| champions list (cold / cached) | 10 | 5 / 0 |
| `/api/health` (cold / warm) | 43 | 30 / 5.5 |

Production figures are taken with `perf-probe` and the HTTP probe workflow after each deploy and
quoted in the deploy report; rerun `perf-probe` at any time for current numbers.

## Production finding: pipelined queries never answer through the pooler (2026-10-13)

The `perf-probe` job (Admin → Data & Riot, or the data-jobs workflow with `job=perf-probe`)
runs the service calls behind every page inside the deployment. On 13 October every step
answered in milliseconds except Data health, and inside it only `getGlobalCoverage`: six small
queries issued as one `Promise.all` burst. The probe grew step timeouts, a stop-at-first-hang
rule and a connection ladder, which produced this table on the Vercel (syd1) → Supabase
transaction-pooler path:

| Experiment | Result |
| --- | --- |
| shared pool (max 5): 2, 4, 5 parallel queries | 3 ms, 3 ms, 12 ms |
| shared pool (max 5): 6 parallel queries | no answer in 25 s |
| separate client, max 8, 6 parallel queries | 85 ms (the host opens six connections fine) |
| separate client, max 4, 6 parallel queries | 79 ms |
| separate client, max 1, 6 parallel queries | no answer in 10 s |
| separate client, max 1, 6 parallel queries, `max_pipeline: 0` | 85 ms |
| separate client, max 4, 6 parallel queries, `max_pipeline: 0` | 76 ms |

Cause: when every pooled connection is busy, postgres-js *pipelines* further queries onto busy
connections (it writes the next query before the previous one has answered). Through the
transaction pooler such a query never gets its answer, so any burst larger than the pool hung
the whole request. The same queries run one at a time, or on separate connections, take
milliseconds. `max_pipeline: 0` is not an option because postgres-js needs one pipeline slot to
mark a connection reserved for `BEGIN`.

Fix: `src/server/db/gate.ts` keeps the number of queries in flight at or below the pool size
(a transaction holds one slot for its duration), so postgres-js always finds a free connection
and never pipelines. Queued queries wait for the next free connection, which is what the pool
would do anyway. Guards kept: every probe step has a timeout and names a hung step; process
caches never let callers join an in-flight load for more than fifteen seconds; `getGlobalCoverage`
reads sequentially. Rule for new code: bursts are fine again, the gate orders them.

Confirmed on the deployment (build ede8fb4, 13:25 UTC): the whole probe answered in 923 ms with
nothing degraded; eight parallel queries through the five-connection pool took 3 ms (queued by
the gate instead of pipelined), Data health 32 ms, its coverage part 52 ms, statistics provider
cold 276 ms.

## Phase 3 (14 Oct 2026)

Local production build, in-memory demo database, Chromium, three loads each (server time to first
byte; HTML and JavaScript as transferred before compression):

| Page | TTFB ms | HTML KB | JS KB |
| --- | --- | --- | --- |
| /team | 112 / 55 / 54 | 100 | 524 |
| /players | 37 / 42 / 31 | 81 | 489 |
| /matches | 28 / 25 / 28 | 66 | 488 |
| /trends | 70 / 31 / 49 | 91 | 493 |
| /settings | 32 / 22 / 17 | 49 | 498 |

Changes that matter for speed: a custom logo is no longer inlined into every page as a data URL
(up to 150 KB per page before) but served once from `/api/branding/logo?v=…` with a year-long
immutable cache; branding and image metadata are cached per process for a minute; the champion grid filters locally with no requests;
autosave sends at most one request at a time and merges quick edits; the in-app backdrop uses
the still frame of an animated background, so nothing animates behind the work surfaces.

## Phase 4 (14 Oct 2026)

Same local setup (production build, in-memory demo database), server time to first byte after a
warm-up request; the first request after a server start takes 0.8–0.95 s on any page (module
loading and demo seeding), as before:

| Page | TTFB ms (warm) | HTML KB |
| --- | --- | --- |
| /team | 82 / 50 | 101 |
| /players | 37 / 37 | 78 |
| /matches | 32 / 21 | 65 |
| /trends | 49 / 46 | 136 |
| /settings | 17 / 19 | 49 |

Trends HTML grew (three more lists, each rendered with its first five rows); Team adds the
composition summary and suggestions without new queries when the lineup is complete (champion map
and proficiency are already cached per process). Work moved off the request path: a visit's
background refresh and a viewed player's account refresh run after the page is sent (Next.js
`after`), so neither adds to page time. Measured in production by the `perf-probe` job.


## Phase 8 (14 Oct 2026)

Measured locally (production build, Postgres on the same machine, so no network latency;
production numbers come from `perf-probe`), 1440×900, median of three:

| Page | Response start | DOM ready | Load |
|---|---|---|---|
| Team | 22 ms | 75 ms | 80 ms |
| My Profile → Overview | 12 ms | 54 ms | 58 ms |
| Champions & Roles | 15 ms | 61 ms | 62 ms |
| Solo Queue Blocks | 18 ms | 83 ms | 106 ms |
| Match History | 18 ms | 79 ms | 80 ms |

| Interaction | Time |
|---|---|
| Champion search: typing until the grid shows only matches | 47 ms |
| Adding a champion to a pool until "Saved" | 488 ms |
| Changing the Overview game mode until the page settles | 59 ms |
| Match History: next page / opening a game / pool filter | 108 ms / 113–229 ms / 72 ms |
| Starting a Solo Queue Block | 126 ms |
| Sidebar hover open/close cycle | layouts per cycle fell from about 28 to 4–5 (clip-path and transform instead of a width animation) |

Match History renders from stored data only: the list makes no Riot request; opening a game whose
record was never collected fetches it once. The summary line is computed from the same in-memory
game list as the page, so it adds no query.

## Detail windows (17 Oct 2026)

**How it was measured.** A production build on the in-memory demo roster (synthetic data), in
headless Chromium. Each window was opened five times from a fresh page and the median taken, from a
Chrome trace of every run:
- *First frame*: click to the first frame drawn with the window.
- *Largest gap*: the largest interval between frames actually drawn (`Display::DrawAndSwap`, not
  `requestAnimationFrame` callbacks) during the 300 ms of the opening motion. 16.7 ms means 60 FPS.
- *Draw*: the average cost of drawing one of those frames.
- *Content*: click to the window's content being on screen.

Two set-ups: desktop at 1440×900 with normal CPU, and phone at 390×844 with the CPU slowed 4×. This
Chromium composites in software (there is no GPU), so drawing costs are a worst case. They are
compared like for like, not as absolute figures for real devices.

**What the profile showed (before).**
- **Backdrop blur.** The 2 px `backdrop-filter` blur on the full-screen backdrop was redrawn on every
  frame of the motion. Frames cost 38–56 ms to draw on desktop, and 5–9 ms with the blur turned off
  in the same build. This was the largest cost.
- **`showModal()`.** It makes the page inert, so Chromium restyles every element of the page behind
  (about 940 on Match History). That costs 44–54 ms at 4× CPU and about 12 ms at 1×, inside the
  click. It comes with the native modal dialog (focus trap, inert page, top layer), which is kept for
  accessibility.
- **Re-rendering on open.** Opening a match re-rendered every card of the page; React's work in the
  click was about 80 ms at 4× CPU. Opening a champion re-sorted and re-rendered All Champions.
- **Content mid-motion.** The scoreboard arrived from the server during the motion and rendered and
  laid out in one block: a 90 ms task at 4× CPU, and on desktop extra drawing while the window was
  still scaling.
- **No reuse.** A match opened a second time was fetched again.
- **First opening of the Team player window.** About 75 ms of it was first-time compilation of its
  code; a second opening does not pay it.
- **Not causes.** The shadow, the scroll lock (3 ms) and the dimmed cards' filter on Team made no
  measurable difference.

**What changed.**
- The backdrop dims (a little darker, 70%) and no longer blurs. This covers every window and dialog.
- Content waits for the window to be in place. `AfterOpen` is used in the champion window;
  `onSettled` is used for the match window's header and scoreboard. Both wait about 120 ms (the
  ease-out motion is over 90% done by then), or no time under reduced motion, then render as a
  transition and fade in. Until then the window shows its shell and a light skeleton.
- Match History cards are memoised (opening one re-renders only the card it marks), and so is the
  All Champions list.
- Match History keeps the details it has loaded for the page it shows (`MatchDetailCache`, at most
  30). It lives in memory only, is replaced whenever the page's data is (a new page, a filter, a
  refresh after a bookmark), keeps only complete results, and the
  server still checks access on every load.
- A mouse press on a card starts loading the match before the click lands. Touch does not, because
  a finger going down is often the start of a scroll.

**Numbers** (median of five; before → after):

| Window | Desktop: largest gap | Desktop: draw | Phone 4×: first frame | Phone 4×: largest gap | Phone 4×: draw | Content (desktop / phone) |
|---|---|---|---|---|---|---|
| Match History: open a game | 77 → 35 ms | 41 → 16 ms | 138 → 99 ms | 33 → 27 ms | 14 → 5 ms | 112 → 197 / 228 → 308 ms |
| Match History: the same game again | 64 → 32 ms | 38 → 14 ms | 104 → 81 ms | 31 → 33 ms | 13 → 4 ms | 120 → 179 / 202 → 271 ms |
| Match History: the next game | 65 → 34 ms | 41 → 15 ms | 129 → 68 ms | 32 → 28 ms | 14 → 5 ms | 111 → 184 / 238 → 280 ms |
| Team: a player | 65 → 18 ms | 50 → 13 ms | 210 → 203 ms | 25 → 19 ms | 16 → 5 ms | unchanged (no loading) |
| Team Matches: a game | 65 → 36 ms | 45 → 17 ms | 123 → 124 ms | 32 → 27 ms | 15 → 5 ms | 108 → 181 / 359 → 442 ms |
| All Champions: a champion | 73 → 30 ms | 56 → 14 ms | 155 → 121 ms | 32 → 27 ms | 15 → 5 ms | 181 → 197 / 352 → 344 ms |
| Closing (Escape), largest gap | 54–66 → 24–31 ms | | | 27–47 → 32–51 ms | | |
| Match window: switching to Build | 54 → 17 ms | 49 → 3 ms | 31 → 33 ms | 16 → 22 ms | 13 → 1 ms | 53 → 52 / 62 → 61 ms |

**Reading the numbers.**
- *Smoothness.* The motion is far smoother on desktop, where the largest gap halved. Phone frames
  were already near 30 ms apart and cost a third as much to draw now.
- *Content later.* The content appears later (about 70–90 ms on desktop, 50–80 ms on the phone
  set-up) because it waits for the window to be in place. This is deliberate: rendering it
  mid-motion was the other source of dropped frames. Holding it until the motion ended completely
  (180 ms) cost a further 90 ms to save two slow frames on desktop. Showing it as soon as it arrived kept 7 slow
  frames on desktop instead of 4.
- *Not 60 FPS here.* With software compositing at 1440×900, drawing one frame of the motion still
  costs about 14 ms in this environment, so it does not hold a steady 60 FPS. On a GPU-composited
  device that drawing is not the limit, but it has not been measured here.
- *Team player window.* Its first frame on the slowed phone is still about 200 ms: the restyle for
  `showModal()`, its first-time code compilation, and the five cards' selection states.

## Phones (20 Oct 2026)

**How it was measured.** A production build on the in-memory demo roster, in headless Chromium
emulating a Pixel 7 (412×915, touch) with the CPU slowed 4× and a slow 4G network (150 ms round
trip, 1.6 Mbps down, 750 kbps up), close to Lighthouse's mobile set-up. Every load starts with an
empty cache (no service worker). Riot's image CDN is unreachable from the test machine, so champion
art failed at once: the figures cover the page, its scripts and styles, not the artwork, which on a
real phone arrives after them and is lazy where it is below the fold. Median of three loads
(five for the before/after table), with `scripts/phone-load.mjs` (usage at its top).

**Every page** (median of 3):

| Page | First paint | Largest paint | Blocking time | Longest task | Layout shift | Scripts (compressed) |
|---|---|---|---|---|---|---|
| Team | 1.03 s | 1.49 s | 219 ms | 247 ms | 0.002 | 302 KB |
| Players | 1.03 s | 1.43 s | 178 ms | 219 ms | 0.001 | 281 KB |
| Profile | 0.95 s | 1.44 s | 200 ms | 211 ms | 0.000 | 256 KB |
| Profile → All Champions | 1.03 s | 1.46 s | 260 ms | 244 ms | 0.001 | 256 KB |
| Profile → Match History | 0.96 s | 1.56 s | 246 ms | 248 ms | 0.001 | 256 KB |
| Leaderboards | 1.01 s | 1.47 s | 172 ms | 207 ms | 0.002 | 268 KB |
| Team Matches | 0.96 s | 1.49 s | 246 ms | 240 ms | 0.002 | 279 KB |
| Settings | 0.98 s | 1.36 s | 215 ms | 245 ms | 0.009 | 270 KB |
| Admin → People | 1.01 s | 1.44 s | 211 ms | 230 ms | 0.002 | 176 KB |
| Public team page (guest) | 1.12 s | 1.12 s | 201 ms | 251 ms | 0.005 | 202 KB |
| Sign-in (guest) | 1.02 s | 1.02 s | 203 ms | 253 ms | 0.000 | 144 KB |

**Reading it.** Every page paints within about a second and its largest element within 1.6 s,
with almost no layout shift. Blocking time sits around 170–260 ms (the "needs improvement" band
starts at 200 ms) and is set mostly by React and Next.js starting up: even the sign-in page, with
58 elements and 144 KB of scripts, has a 250 ms task. App code is a small share of it.

**What changed.** The Player Card Studio (its editor, champion grid and preview) was bundled into
every page with a Customise button, including the public team page, where nobody can customise.
`CustomiseCardButton` now lives in its own module and loads the Studio when it is wanted: the
button starts fetching it when pointed at, focused or pressed, and opening it is a transition, so
the page stays as it is (the button shows it is busy) until the Studio is ready. A failed load
closes it again with a notice.

| Page | Scripts before → after (compressed) | Blocking time before → after | Largest paint before → after |
|---|---|---|---|
| Team | 302 → 259 KB | 188 → 208 ms | 1.43 → 1.43 s |
| Players | 281 → 266 KB | 185 → 174 ms | 1.37 → 1.40 s |
| Public team page (guest) | 202 → 188 KB | 177 → 183 ms | 1.05 → 1.07 s |

**Reading it.** Each of those pages downloads 13–43 KB less script on a cold load, Team the most
(the Studio's champion grid and preview went with it). Paint and blocking times did not change
beyond run-to-run noise (about ±20 ms here): the scripts load in parallel and never held up the
first paint, and the blocking time is React and Next.js starting up. The gain is data on a phone
connection, and the public page no longer ships an editor nobody there can open.

**Animated branding on phones.** These loads used the demo roster, which has no branding images.
Production's logo is an animated GIF of about 7.4 MB (its still frame is about 225 KB), and every
page carries it in the top bar. Phones held either way used to get only the still frame, chosen
while browsers were sent the GIF itself. Since the web copies (`<kind>@web`, docs/HOSTING_USAGE.md),
browsers get the logo as an animated WebP at the size the app draws it, kept for a year: about
0.5 MB measured locally with the team's own 420×420, 144-frame GIF. So phones now get the
animation too, and only reduced motion gets the still frame (`STILL_MEDIA` in
`src/components/brand-image.tsx`). Checked in Chromium (`e2e/team-logo.spec.ts`): phone, phone
held sideways, tablet and desktop request the animation and draw it in a square at its own
proportions; with reduced motion each requests only the still frame. React adds no preload hint for
an image inside `<picture>`, so nothing fetches the animation early for reduced motion.

## Browser code (21 Oct 2026)

**How it was measured.** Production builds before and after, on the same machine. For each page:
the app's own client code it loads up front (the chunks its client-reference manifest lists),
compressed with gzip. React and Next.js themselves are the same on every page and not counted.

| Page | Before | After |
|---|---|---|
| Resources | 69.5 KB | 39.7 KB |
| Admin Mode → Resources | 70.1 KB | 40.3 KB |

**What changed.** Both pages carried zod, the validation library behind the server's checks
(about 30 KB compressed), because they took their sections, icons and address rules from
`src/domain/resources.ts`, which also validates the stored library and what an administrator types
in. Those parts now live in `src/domain/resource-entry.ts`, which has no validation library.
`resources.ts` re-exports them and keeps the validation on the server.

**Clash Scout kept zod, on purpose,** to check a draft kept in the browser synchronously, so a
failed download could never lose someone's work; the client-imports test named it as the one
allowed exception. Clash Scout has since been retired (23 Oct 2026), and no page imports zod at
once any more: the exception list is empty.

**Kept that way.** `src/app/client-imports.test.ts` (part of `pnpm verify`) follows every
`"use client"` module through its imports, re-exports and `import()` calls:
- Server-only code is never reachable from it, at once or later: Node's built-in modules, the
  database, image and session libraries, and modules in `src/server` other than server actions.
  The one server module pages share, the permission model (`src/server/auth/permissions.ts`, which
  has no imports), is listed with the reason.
- Large browser libraries (zod) load only through `import()`, except from the modules listed with
  their reason (none at present).

Run on the code before this change, it reported the three Resources components' imports.

**Lighthouse** (mobile, the two production builds of the demo on this machine, interleaved; median
of three runs each):

| Page | Score | Blocking time | Largest paint |
|---|---|---|---|
| Resources, simulated throttling | 93 → 94 | 0.08 → 0.08 s | 3.16 → 3.00 s |
| Resources, devtools throttling | 93 → 95 | 0.26 → 0.22 s | 1.99 → 2.02 s |

**Reading it.** The gain is a smaller download and a little less script to run at start-up, not
an earlier largest paint, which stays at about 2.0 s with devtools throttling. Simulated throttling
counts every script requested before the largest paint as holding it up, so its largest paint
follows the script size; devtools throttling measures what the page actually did. Differences of a
point or two are within run-to-run noise.

## Field data (21 Oct 2026)

**What is measured.** The figures above are lab figures: one emulated phone, one network, an empty
cache. Since 21 October the app also counts what members actually get. Each signed-in page load
reports its Largest Contentful Paint, Interaction to Next Paint and Cumulative Layout Shift (and
First Contentful Paint and Time to First Byte, which explain them) through Next.js's
`useReportWebVitals`, once, when the page is hidden. The browser reduces each value to a bucket
whose bounds include Google's good and poor thresholds, so the share of good, needs-work and poor
loads is exact, and the 75th percentile is stated as the bucket bound it stayed within ("≤ 2.5 s")
rather than as an estimate. Only the page group ("players") and the device class (by window width:
phone, tablet, desktop) go with it.

**What it costs.** The reporter loads after the page is interactive: +0.9 KB compressed on a page's
first load (the route's own scripts, compressed: Team 63.9 → 64.8 KB, Players 57.3 → 58.2 KB,
measured on the build; loading it with the page would have added 3.6 KB). A page view adds one small INSERT (a write, not database egress); System Health reads at
most a few hundred grouped rows when an administrator opens it. Counts are kept 35 days.

**Reading it.** A page load counts only for the page the app was opened on: moving between pages
inside the app is not a new load (INP keeps counting for that first page). Each browser sends the
measures it supports, so every figure shows how many loads stand behind it, and a small count is a
small sample. Field figures are never mixed with the lab tables above.

## Profile code, lineup swipe and self-updating pages (26 Oct 2026)

Measured on the demo build, main at cceeb23 and this change side by side on the same machine.

**Client JavaScript loaded up front** (gzip, every chunk a page's client-reference manifest lists, so
the same figure on every run). Each profile tab now loads only its own code
(`src/components/players/profile-*-tab.tsx`; before, the profile layout imported every tab's body):

| Page | Before | After |
|---|---|---|
| Overview (`/overview`, `/players/[id]`) | 129.2 KB | 120.6 KB |
| Champions & Roles | 129.2 KB | 113.7 KB |
| Match History | 129.2 KB | 96.1 KB |
| Riot Accounts | 129.2 KB | 73.3 KB |
| Matchups, Stats, Edit, Blocks history | 129.2 KB | 62.2 KB |
| Solo Queue Blocks | 146.8 KB | 83.1 KB |
| A Solo Queue Block | 137.8 KB | 71.8 KB |
| Team, Players, Matches, Leaderboards | 72.8, 64.8, 86, 55.7 KB | +0.4 to +1.1 KB (the page's update watcher) |

**Frames** (`frames.mjs`: Pixel 7 profile, CPU slowed 4×, median of 5 runs; a frame over 25 ms is a
visible hitch at 60 Hz):

| Interaction | Longest frame | Over 25 ms |
|---|---|---|
| Swiping the phone lineup | 33 → 17 ms | 5 → 0 |
| Turning a card | 83 → 67 ms | 2 → 1 |
| Changing profile tab | 100 → 100 ms | 6 → 6 |

The lineup kept the card in view in Team Overview's state, so every card change re-rendered all five
cards mid-swipe; it now lives in a small store that only the role bar follows (the position dots
since the carousel of 23 Nov 2026, `use-loop-track.ts`; the loop moves the cards round by their flex
order alone, so a swipe still draws none of them again). Changing tab measured
the same as before the split.

**Page loads** (Pixel 7, CPU 4×, 150 ms round trip at 1.6 Mbps, median of 3): within the noise of the
setup, which moved an unchanged page's Total Blocking Time from 245 to 384 ms between two runs. The
profile's Overview and Match History finished loading 155 and 257 ms sooner (2,625 → 2,470 and
2,533 → 2,276 ms); CLS stayed 0 everywhere. All JavaScript transferred in a profile page's first two
seconds, code fetched ahead for linked pages included, stayed between 260 and 275 KB (269 KB before):
the split changes what a page needs before it works, not the total a visit downloads.

**Self-updating pages** (`docs/ARCHITECTURE.md`, "Pages that update themselves"): a check is one
statement returning a short row (the bulky parts hashed in Postgres), a few hundred bytes from the
database, asked only while a page is on screen. It replaced timed re-renders of a whole profile every
30 seconds while an account was updating.

**Not improved: opening a window on a long page.** `showModal()` makes the rest of the page inert, and
Chromium recomputes the style of every element for that: 142 ms for an empty window on a 1,513-element
Match History page with the CPU slowed 4× (4 ms with `show()`, which would lose the native modal's
inertness and focus containment). `content-visibility` on the list barely helped (116 ms). The native
modal is kept for its accessibility; opening a match window on that page still shows one long frame
(367 ms on the phone profile at 4×, 200 ms on a 1440×900 desktop with the CPU slowed 2×; medians of 3).

## On production: Monday's probe of 7 Dec 2026

Monday's scheduled Production check (47879037071, started by GitHub at 17:27 UTC, production on c5f008c) ran the
`perf-probe` job: not degraded, 3.8 s. Cold and warm server times, against the probes of 30 Nov (46465802161) and 1 Dec
(46602869796 and 46654936693):

| Step | 7 Dec cold / warm | Before |
|---|---|---|
| `leaderboards.data` | 275.8 / 39.8 ms (797 KB cold) | the slowest part of Leaderboards' load |
| `leaderboards.records` | 68 / 62.9 ms | 62 / 43 ms and 70.4 ms (1 Dec) |
| `leaderboards.multikill-rates` (the stored row) | 11.7 / 0.3 ms, the row 11.6 h old | 14.1 ms, 0.2 h old (1 Dec) |
| `preview.champion` | 59.3 / 34.3 ms | 42 / 32 ms and 50.4 ms (1 Dec) |
| `preview.pairing` | 35.2 / 23.4 ms | 34 / 23 ms and 31.4 ms (1 Dec) |
| `profile.encounters` | 446.5 ms cold | 446 ms (30 Nov); 1,402 ms (1 Dec, contended) |
| `team.roster` | 656.1 / 208.5 ms | 550 / 148.4 ms (30 Nov) |

- **Leaderboards:** the slowest part is `leaderboards.data`, the members' games. `leaderboards.records` costs nearly the
  same cold and warm, so it is memory work. The stored rates' read is a primary-key read. The probe does not time the
  `integrity` job's daily refresh; the row's age shows it ran. No fix.
- **All Champions:** the answers' server work stays in tens of milliseconds (above, "All Champions' preview answers").
- **Team's field figures (`last7`, since 1 Dec):** TTFB p75 ≤ 1.8 s over 18 loads, 22% good (30 Nov: ≤ 1.8 s, 39%).
  Phones ≤ 1.8 s over 12 loads, none with a redirect, `SERVER` ≤ 100 ms. Desktops ≤ 3 s over 6 loads, 5 with a redirect
  (≤ 1.5 s), `SERVER` ≤ 1.5 s. Phones' LCP p75 ≤ 4 s, 27% good (30 Nov: ≤ 4 s, 36%). In a week of 9 production deploys,
  against 16, with no change to Team Overview's code: not passed (STATUS.md, Outstanding, record 3).

## The multikill score's champion rates, stored once a day (1 Dec 2026)

The owner's decision of 1 Dec 2026 (fair across champions and roles) brought the champion
adjustment back without the read that made Leaderboards slow (docs/TEAM_LEADERBOARDS.md, "The
multikill score", "Cost"):
- **The page:** one primary-key read of one `app_settings` row (`multikill-champion-rates`: anonymous
  counts per season, about 20 KB for a season of ~170 champions in five positions, estimated from
  the retired comparison's 27 KB answer of the same groups), started beside the page's other reads
  and kept 10 minutes in the instance's memory; scoring from it is memory work inside
  `leaderboards.records`. No statement over `match_multikills` (`tests/db/leaderboards-multikill-score.test.ts`
  still holds it), so the ~0.9 s cold read the comparison cost stays gone.
- **Once only, on a page:** when no rates are stored for the season shown (the first load after the
  deploy, a new season, after an erasure), that page works them out (the members' games as the
  boards read them, then one SUM and COUNT per position and champion over `match_multikills`, read
  in sequence as the retired statement was: 25–33 ms cold locally for 22,000 players, 650 ms cold on
  production's disk through the index before it was read in sequence) and stores them: a first load
  of up to about a second, once.
- **Once a day:** the `integrity` job (the scheduler tick's daily housekeeping, its 20 s budget)
  works the current season's rates out again after its erasure pass; its failure never fails the job.
- **The probe:** `leaderboards.multikill-rates` times the stored row's read, cold and warm (read only:
  with none stored it works them out without storing them), with counts only (pool games,
  champion-positions, K, age).
- **Leave-one-out (11 Dec 2026):** the same daily statement also sums each member's share of the
  pool (the pool's rows in their matches, for the champions they played), one `UNION ALL` branch over
  the pool read once (`MATERIALIZED`); the stored row grows from about 22 KB to about 45–50 KB on
  production (about 1,100 member rows at about 22 bytes; 6.0 KB on the demo, 1.3 KB of it the
  members'), still one primary-key read per instance every 10 minutes. The page rebuilds each
  member's rates from it in memory, once per stored season on an instance (about 18 ms for ten
  members on a synthetic table of production's size); no extra read on a page load. The
  `integrity` job's summary reports the members, their rows and the stored bytes (counts only).

## The multikill score without a comparison (1 Dec 2026)

The owner's request of 1 Dec 2026 replaced the multikill score's comparison with fixed role averages
(docs/TEAM_LEADERBOARDS.md, "The multikill score"), and with it the page's slowest read:
- **Gone from the page:** the statement over `match_multikills` (`multikill-baseline.ts`, its
  per-team cache of up to 30 minutes and its erasure invalidation). On production it took **967 ms
  cold on 27 Nov and 644.7 ms on 30 Nov 2026** (below), most of it the statement's first read of the
  table from disk; that is about 0.9 s off a cold Leaderboards load (members' and public page alike),
  and nothing replaces it: the board is worked out in memory from the members' own games, which the
  page loads anyway, and the shared counting reading (one aggregate over `account_matches`, cached 6
  hours, as before). `tests/db/leaderboards-multikill-score.test.ts` holds that the page runs no
  statement over `match_multikills`.
- **Gone from the perf probe:** `leaderboards.multikill-baseline`, `leaderboards.multikill-statement`
  and `leaderboards.multikill-statistics`; `leaderboards.records` stays ("… ranked on the multikill
  board …").
- **Kept:** `match_multikills` and its trigger (about 12 MB on production; a stored record's write
  pays for its rows as before), read by the `multikill-audit` job by hand (one SUM and COUNT per
  position over the season's comparison players, a few KB from the database) and, since the
  champion rates of the same day, once a day by the `integrity` job (above).

*History: the comparison as it was from 27 Nov to 1 Dec 2026.*

## The multikill comparison: the players' counters in their own table (27 Nov 2026)

Team Leaderboards' multikill score compares each member with the other players in the season's
stored games (docs/TEAM_LEADERBOARDS.md, "The multikill score"). The perf probe after Release 18
timed that comparison at **2,991 ms cold** on production (21,701 comparison games, 659 role and
champion groups; 1.5 ms from the in-memory cache), added in full to the page's first byte on a
cold instance.

- **Where the time went** (`EXPLAIN (ANALYZE, BUFFERS)` on 7,600 production-shaped synthetic
  records, 2,850 of them in the season, 22,246 comparison players): the statement opened every
  season record's players (`match_details.participants`, about 8 KB as text and 3 KB compressed,
  kept out of line in TOAST storage): about one random page read a record, **2,965 pages read on a
  cold cache**. Production's disk answers a random read in about 1 ms, which is the 3 s. A second,
  smaller cost: each participant's whole JSON object was carried into the sort, a 30 MB external
  merge sort on disk with the default 4 MB `work_mem`. Planning (1 ms), JIT (already off) and the
  counting-rule query (8–12 ms, warm in practice) were not the cause.
- **What changed** (migration `0070_match_multikills`, additive): `match_multikills`, one row per
  counted player of each stored record (match, place in the list, PUUID, Riot's position,
  champion, the game's queue and length, side, kills, the side's champion kills, the four counters
  and the largest multikill), about 200 bytes a row with its key. The database keeps it itself: a
  trigger (`AFTER INSERT OR UPDATE OF participants, teams, queue_id, game_duration`) rewrites a
  record's rows whenever the sync stores it, the figures backfill fills it in or an erasure redacts
  a player, and the foreign key's `ON DELETE CASCADE` removes them with the record. Every value is
  cast only when Postgres can read it as a small whole number, so a malformed counter leaves that
  player out and never fails a record's insert. The migration creates the trigger first and then
  copies the stored records once, in the same transaction, then `ANALYZE`.
- **The statement** (`src/server/leaderboards/multikill-baseline.ts`) now reads only that table,
  the season's match ids and the members' PUUIDs each passed as one text parameter split in SQL,
  so the planner sees the real number of games: a JSON array always reads as 100 to it, which at
  four times production's size turned the read into one index probe a game (1,496 random page
  reads against 3,525 sequential). The answer and its shape (about one row per position and
  champion, 27 KB in production) are unchanged; `tests/db/match-multikills.test.ts` keeps the
  26 Nov statement as the reference and requires strictly equal answers on a random history.

| Same data (7,600 records, 22,246 comparison games, 1,023 groups) | Before | After |
|---|---|---|
| Statement, warm (this release's code through drizzle, 7 runs, a shared machine) | 220–453 ms, median 327 | 17–51 ms, median 22 |
| Statement, cold (Postgres restarted, OS cache dropped; the design map's runs) | 396–520 ms, 2,965 pages read, 30 MB temporary sort | 25–33 ms, 872 pages read in sequence, no temporary file |
| The page's path cold (counting rule, statement, JSON, `buildMultikillBaseline`; the design map) | 622 ms | 95 ms |
| Pages the statement reads warm (`EXPLAIN`) | 17,695 from cache | 977 from cache, 0 read, 0 temporary |

Expected on production: about 0.1–0.25 s cold and 30–60 ms with the database warm, 1.5 ms from the
cache; the probe confirms it after the deploy (`leaderboards.multikill-baseline`, whose cold run now
also forgets the counting rule, as a fresh instance after a deploy does; and
`leaderboards.multikill-statement`, the statement under `EXPLAIN (ANALYZE, BUFFERS)`: pages from
cache, read, temporary, and the one table it reads, numbers and table names only). Its note keeps
the counts of 26 Nov ("21,7xx comparison games · 5 roles · ~659 role and champion groups ·
counting nested", plus the games stored since): production evidence that the answer is the same.

**On production** (Data jobs run 45983330118, 27 Nov 2026, on cd8fdea, minutes after the deploy):
- `leaderboards.multikill-baseline`: **967 ms cold** against 2,991 ms on 26 Nov, 1.7 ms warm (cached).
  The note matches 26 Nov's counts plus the games stored since: "21,799 comparison games · 5 roles ·
  660 role and champion groups · counting nested".
- `leaderboards.multikill-statement`: 40.4 ms in the database and 60.8 ms in all, every page (2,513)
  from the database's cache, nothing read from disk and nothing temporary, reading `match_multikills`
  only.
- **Still above the expected 0.1–0.25 s cold.** The cold step also re-reads the counting rule
  (`loadCountingReading`: one statement over `account_matches`' figures) and runs the comparison's
  statement before the explained run has warmed the table's pages. The probe does not time these
  apart, so where the other ~0.9 s goes is not measured yet. The probe of 30 Nov 2026 (scheduled) reads
  it again. If it stays above 0.5 s, time the counting reading and the first statement separately
  before changing anything. A visitor waits for it at most once per instance in 30 minutes.
- `db-usage`: `match_multikills` holds 59,980 rows in 12.1 MB (9.6 MB heap, 2.5 MB index), about
  200 bytes a counted player as estimated. The database is 177 MB of the 500 MB plan.
- The fairness check (`multikill-audit`) on the same run: 1.6 s in all (531 ms in the database), a
  317 KB answer.

**Read again (30 Nov 2026)**, Production check 46465802161's probe, by hand (GitHub had not started
Monday's scheduled run by 16:46 UTC), on 6a1e8b3, about three hours after its deploy; both caches
forgotten first, as always:
- `leaderboards.multikill-baseline`: **644.7 ms cold** (967 ms on 27 Nov), 1.2 ms warm; "21,898
  comparison games · 5 roles · 660 role and champion groups · counting nested".
- `leaderboards.multikill-statement`: 52.5 ms in the database and 77.4 ms in all, all 2,517 pages
  from the database's cache, nothing read from disk, nothing temporary, `match_multikills` only.
- **Still above 0.5 s,** so the probe now times the two parts apart (#362): `loadMultikillBaseline`
  takes an optional timing record, filled only when it computes, and the step's note ends "cold:
  counting rule X ms, statement Y ms". Monday 7 Dec's scheduled probe reads them, and nothing else
  changes before then. The explained run after the cold one takes about 50 ms in the database, so
  most of the ~0.6 s is the counting rule's statement over `account_matches` or the first run's cold
  pages: an inference the split will settle.

**The split, and the fix (30 Nov 2026).** Data jobs 46504668573 (20:18 UTC, on 10a6e66) read the cold
step as 693.3 ms: **the counting rule 37.5 ms, the statement 650.6 ms**, and the statement explained
straight after it 41.1 ms in the database with every page from the cache. So the time is the
statement's first read of `match_multikills` from disk, not the counting rule and not the plan's work.
The table's own counters (`db-usage`, the same run) say how it read: since 27 Nov, 1.29 million rows
fetched through its index and 3 sequential scans in all. On production's statistics the planner
probes the primary key once a game and fetches the ~1,200 heap pages one 8 KB read at a time, which a
cold disk serves slowly; a sequential scan reads the same pages ahead in large reads (the design
map's cold runs: 872 pages read in sequence in 25–33 ms, with Postgres restarted and the OS cache
dropped). The statement now runs in a transaction that turns index and bitmap scans off for itself
alone (`set_config(…, true)`, which is `SET LOCAL` and ends with the transaction, so the pooled
connection is left as it was); the answer is the same statement's, strictly equal to the 26 Nov
reference (`tests/db/match-multikills.test.ts`), and a test holds that five games of a large table,
where the planner's own choice is the index, are still read in sequence. The probe's
`leaderboards.multikill-statement` note now ends with the plan's scan ("Seq Scan on
match_multikills"), so the next probe shows the plan production runs and its cold time. Cost: none
(the same pages, read in larger reads; one more round trip for the setting, a few ms).
If the cold step still stays well above 0.5 s after this, the remaining lever is to take the
statement out of the visit altogether: a stored result (aggregates only, as now), refreshed in the
background when the team's history changes and deleted by an erasure. That needs a migration and a
privacy review, so it is not built unless the next probe shows it is needed.

- **Rejected:** an index on an expression of the players (Postgres recomputed it from the heap and
  TOAST: no faster); a generated column with a compact summary in `match_details` (rewrites the
  table under an exclusive lock and grows every other reader's heap); a longer or shared cache on
  its own (every recompute would still read every record from TOAST, and the first view after a
  miss, an erasure or a member change would still wait 3 s); pre-warming from the background tick
  (the tick runs in another instance, whose cache the page does not share).
- **Cache:** kept per instance, keyed by team, season and the stored history's fingerprint, now
  30 minutes at most (PRIVACY.md's promise for other instances' caches; it was 6 hours) and
  recomputed after 10 minutes when the history changed (it was 1 hour). Worst case, a page viewed
  continuously on one instance: 48 recomputes a day × two pages × 27 KB, about 2.6 MB of egress a
  day; realistically under 1 MB. Hosting: docs/HOSTING_USAGE.md, "27 Nov 2026".
- **The fairness check** (`multikill-audit`, by hand) reads the same table: one statement of about
  250 ms locally for the season (530 KB answer on the synthetic data, about 0.5 MB expected in
  production), never the records.

## All Champions' preview answers (1 Dec 2026)

The owner reported that changing champions or opponents in All Champions "sometimes … gets stuck with no indication that
it's actually loading". Measured (code audit and a held-refresh reproduction):

- **A pick made during a page refresh froze.** Each pick writes the address through the History API, which Next turns
  into a restore of its router; while a `router.refresh()` page request was in flight (FreshnessWatcher, the Refresh
  button), React held the restore with the refresh, so the old row and pane stayed until the whole profile render arrived
  (the address changed at +378 ms, the row drew at +5,130 ms with the refresh held 5 s). Fixed in the client:
  `usePreviewAddress` holds each pick's query in `React.useOptimistic` (src/components/players/preview-data.ts).
- **A cold answer takes 1–3 s on production**: the function's start, then 4–6 database round trips in a row; the queries
  themselves take tens of milliseconds. The wait showed only near-invisible bars. It now says "Loading…" where the answer
  goes (docs/MATCHUPS.md, "Data path").

**What an answer costs.** The `perf-probe` job's `preview.champion` and `preview.pairing` steps time the two actions'
service calls (`getChampionPreview`, `getPairingGames`) for the lineup's busiest champion in its player's lineup position,
every account and season, and its most played opponent: cold (the instance's stored rows and lanes forgotten first) and
warm. **An action takes about the step's time plus 3 round trips** (2 for the session, 1 for `mayOpenProfile`) **plus any
cold start** of the function. Notes are counts only. Egress: about 0.1–0.4 MB more per probe run, inside its ~6 MB.

**What changed to wait less:**
- `getPlayerMatchups` reads the player's accounts and the current season together: one round trip fewer per answer.
- The answers kept in the page survive a refresh that changes none of the list's counts (`listSignature`: the scope and
  each champion's games, wins, games with a full record and games per position); most refreshes change none, as
  FreshnessWatcher refreshes on any change to the player's data. A change it cannot see (a timeline arriving, which moves
  the gold at 10:00) waits for the next new game or a reload.
- An answer already in the page is drawn in the render that asks for it (no frame of loading on a revisit).
- An opponent's games are asked for on a mouse press, before the click, as a champion's row already did.
- A request not back in 15 s fails with Try again, which first unblocks Next's queue of Server Actions (they run one at a
  time, so a request that never came back held every later one).

**Not changed (tracked):** Server Actions stay one at a time (Next's `experimental.concurrentRouterQueue` would change
every action in the app; a route handler of its own would add an auth surface and run as a separate cold function); a
restore after a refresh sends a second full profile page request; the database pool's 20 s idle timeout adds a reconnect
after a pause.

## Stored game records: the champions' index (26 Nov 2026; no reader since 1 Dec 2026)

Made for Champion Intel's team build totals (retired 30 Nov 2026, replaced by the global builds:
docs/GLOBAL_BUILDS.md), which counted, per champion, the stored records it appears in; from 27 Nov to
1 Dec 2026 its user was Matchup Intel's lane figures in Compare (`src/server/matchup/lane-query.ts`,
removed with Matchup Intel on 1 Dec 2026: docs/MATCHUP_INTEL.md), which opened only the records
holding both champions of a pair. Since then nothing reads it. It is kept (dropping it needs a
migration, the owner's decision) and costs a little on every `match_details` write. Without an index that is the scan of every record the
players' index (below) was made to avoid: production unpacks each from TOAST storage (0.9–2.4 s for
comparable scans).

- **What changed** (migration `0069_match_details_champions`): a GIN index on the records'
  champions alone (`jsonb_path_query_array(participants, '$[*].championId')`), `fastupdate` off as
  for the players' index. The lane figures' statement finds the records with the same expression and
  the pair bound (`?& ARRAY[$1, $2]::text[]`), so only records with both champions are opened (the
  retired builds' statement bound one champion, `?| ARRAY[$1]::text[]`).
- **Size**: the champions repeat across records (about 170 distinct values against the players'
  thousands), so it is expected under the players' 8 MB; `db-usage` gives the figure once deployed.
- `tests/db/lane-matchups.test.ts` checked that the condition used the index (table scans off) and
  that `lane-query.ts` still wrote it, until both were removed on 1 Dec 2026
  (`tests/db/champion-builds.test.ts` did this for the retired builds' statement).

## Stored game records: the players' index (26 Oct 2026)

Production's query statistics (`db-usage`, 26 Oct) showed two statements unpacking every stored game
record (7,296 records, about 8 KB of players each, which Postgres keeps compressed in TOAST storage):
- the figures backfill's check for records that list nobody: 93 calls, 2,367 ms each on average, 220 s
  in all, and no row changed;
- possible groups (the earlier games of a match's players, 180 days back): 216 calls, about 900 ms
  each. `perf-probe` → `matches.possibleGroups` took 1,917 ms cold.

**What changed** (migration `0058_match_details_puuids`):
- A GIN index on the records' PUUIDs alone (`jsonb_path_query_array(participants, '$[*].puuid')`),
  with `fastupdate` off: records arrive a few an hour, so each goes straight into the index instead of
  a pending list that every search would scan.
- Possible groups and the newest Riot ID for an OP.GG link find the records through it (`playedIn`,
  `src/server/accounts/match-details.ts`), so only the searched players' games are opened.
- The figures backfill reads each record's stored size (`pg_column_size`) first: an empty list is a few
  bytes, so only those few records are unpacked to confirm.

**Measured locally** (PostgreSQL 16; 7,300 synthetic records with about 8 KB of players each, 7 linked
players, 365 games waiting for figures; the index built over the stored records, as the migration does;
median of 5 `EXPLAIN (ANALYZE, BUFFERS)`):

| Query | Before | After | Shared buffers |
|---|---|---|---|
| Possible groups (9 players, 180 days) | 54 ms | 0.2 ms | 1,043 → 33 |
| Newest Riot ID for OP.GG links (9 players, 30 days) | 14 ms | 0.2 ms | 1,087 → 34 |
| Backfill: mark the records that list nobody | 18 ms | 2.0 ms | 1,043 (same) |
| Backfill: pick the games to fetch | 4.5 ms | 3.2 ms | 1,997 (same) |

- The synthetic records compress to under 1 KB, so Postgres keeps them inline. Production's are read
  from TOAST storage, where unpacking each one costs more: the production figures above are the
  "before", and `db-usage` and `perf-probe` give the "after" once deployed.
- The index takes 6.4 MB here (4.3 MB when filled record by record).
- **Found on the way:** with GIN's default `fastupdate`, an index created before the records arrived
  kept them in its pending list, and Postgres preferred reading the whole table (possible groups only
  went from 66 to 34 ms, through the cheaper condition). With `fastupdate` off it used the index
  whether built over the records or filled one by one.
- `tests/db/possible-groups.test.ts` checks that the condition can use the index, so `playedIn` and the
  index's expression cannot drift apart unnoticed.

**In production** (Data jobs run 40305995576, minutes after the deploy of 0b3edff on 26 Oct):
- `perf-probe` → `matches.possibleGroups`: 184 ms cold and 33 ms warm, against 2,258 and 1,917 ms cold
  (158 and 161 ms warm) in the two runs before. Same answer: 18 earlier stored games searched.
- `db-usage`: the index takes 8.0 MB (`match_details` indexes 0.3 → 8.3 MB); the database grew from
  338 to 346 MB.
- `auth-audit` lists `0058_match_details_puuids` among the applied migrations.
- A second run after the next deploy (40311728193) agreed: 176 ms cold, 35 ms warm.
- **`profile.encounters` read slower: 828 and 736 ms cold** in the two runs after the deploy, against
  242 and 265 ms before. Encounters' own query did not change and does not use the index:
  - the probe times it right after possible groups;
  - possible groups used to unpack every stored record, which left the 1,150 records Encounters reads
    in Postgres's cache;
  - now it opens about 18, so Encounters reads its records itself.
  About 0.7–0.8 s is Encounters' own cold cost, which a visit already paid whenever nothing had read
  those records shortly before. Cutting it would need a stored summary of who met whom (a new table),
  not done here.
- The two statements' new mean times come from `db-usage` once enough calls have accumulated (its
  figures run from 13 Oct, so the old statements stay listed under their old text).

## Season figures: reading each game's patch once (2 Nov 2026)

**Found by** profiling `getTeamRoster` (Team Overview's cards) at production volume: production's
`perf-probe` on 2 Nov read `team.roster` at 535 ms cold and 256 ms warm. A local database scaled to the
same volume (3,878 stored games, 3,724 records; the demo seed copied 13 times with earlier dates)
reproduced it: 255–268 ms warm. In a CPU profile of 13 roster loads, `seasonOfPatch` and
`canonicalPatch` took about 920 of the 1,537 ms spent in `getPlayerOverview`:
`seasonChampionStats` filtered every game four times per champion (the selected mode, then Solo/Duo,
Flex and Normal), and each filter re-read each game's patch with two regular expressions. A season
holds a few patch names and thousands of games.

**What changed:**
- `seasonOfPatch` and `canonicalPatch` keep their answer per patch text (`remember` in
  `src/domain/patch.ts`, at most 1,024 entries, then the memo starts over, so arbitrary input cannot
  grow it).
- `seasonChampionStats` groups the season's games by champion in one pass, keeping their order, and
  filters each champion's own games. A unit test compares it with the four-scan version on 600
  generated games across seasons, modes and odd patch texts (`src/domain/season-stats.test.ts`).

**Measured locally** (the scaled database; `tsx` in one process; interleaved, the code switched back
and forth three times; median of the three):

| Measure | Before | After |
|---|---|---|
| First roster load in a fresh process (in-memory caches empty) | 388 ms | 229 ms |
| Roster, warm (mean of 20 loads) | 185 ms | 71 ms |
| One player's season overview, warm (mean of 20) | 28.3 ms | 10.3 ms |

`perf-probe-local` agreed (medians of 5): `team.roster` 316 → 231 ms cold, 212 → 86 ms warm;
`player.overview` 29 → 12 ms. Steps that do not read season figures stayed within the run-to-run
noise (±15–20%). The database work is unchanged, so production's cold figure keeps its reads; the
production effect is to be confirmed by `perf-probe` after a deploy.

## Field data: Team Overview is the slow first load (4 Nov 2026)

**Source.** The perf probe's new `fieldVitals` (#186), run by hand on production (Production check run 8, commit b04c167): the 28 days from 8 Oct, 125 page loads. A load counts for the page the app was opened on.

| Page group | Loads | LCP p75 | Good LCP | INP p75 | CLS p75 |
|---|---|---|---|---|---|
| Team | 81 | ≤ 5 s (poor) | 38% | ≤ 100 ms | ≤ 0.01 |
| Overview (a profile) | 22 | ≤ 2 s | 85% | ≤ 50 ms | ≤ 0.01 |
| Players | 8 | ≤ 2.5 s | 100% | ≤ 50 ms | ≤ 0.01 |
| Leaderboards | 5 | ≤ 2 s | 100% | ≤ 50 ms | ≤ 0.01 |
| Admin, Matches, Resources | 2–5 each | ≤ 1.5 s | 100% | ≤ 50 ms | ≤ 0.01 |

- **All pages:**
  - TTFB p75 ≤ 3 s (37% good);
  - FCP p75 ≤ 4 s (57% good);
  - INP and CLS are good everywhere.
- **The slow part is the first screen of the page the app opens on.** Team is that page two times in three. Interactions after it are fast.

**What it is not: the page's own server work.**
- **The probe on production:** Team's data (`team.roster`) takes 409 ms cold and 144 ms warm, 849 KB cold and 77 KB warm.
- **Locally, on a fresh demo server:** the page answers in 0.09–0.29 s; 27 KB gzipped.

**What it most likely is.**
1. **Server response on a cold function.** The site serves about 4–5 opened pages a day, so most visits start a new function instance. TTFB p75 is ≤ 3 s on every page. The app's own cold-start work was cut in October (one migration `SELECT`, cached layout reads; see "What changed" above), so what remains is the platform starting the function and the first database connection.
2. **The cards' artwork.** Each Team card draws a full Data Dragon splash (about 1215×717, around 200 KB) with `loading="lazy"`. In production the first card's art may be the largest element on a phone, and a lazy image starts loading only after layout.
   - It could not be measured here: the sandbox cannot reach Data Dragon, and the demo's first cards draw no art.
   - **In the lab** (synthetic art of the real size; slow 4G with 150 ms and 1.6 Mbps; 4× CPU on the phone), the largest element was the page's text:
     - **phone:** 1.17 s median of 5 loads (the subtitle);
     - **desktop:** 0.92 s (the heading).

**Next steps, in order.**
1. **Record the LCP element** with the field figures (the `web-vitals` attribution build gives a CSS selector, which holds no personal data). That tells (1) from (2).
2. **If it is the artwork:** load the first card's art eagerly, with `fetchpriority="high"`. Leave the others lazy, since on phones they start off screen.
3. **If it is server time:** Vercel's Fluid compute is meant to cut cold starts. The project is probably already on it (5 Nov): the handover lists it, and the Hobby plan deploys `maxDuration = 300` only with it (docs/DEPLOYMENT.md, "Function duration"). The owner can confirm it in Project → Settings → Functions.

A keep-warm ping is not proposed: a frequent GitHub Actions schedule would exceed the minutes budget, and Vercel's free cron runs once a day.

## Team Overview's first card (4 Nov 2026)

**The lab above missed the artwork.** `scripts/phone-load.mjs` aborts every Data Dragon request, so no lab run had drawn a card's art. Measured again with it, a phone's largest element on Team Overview is the first card's splash art, not text.

**How it was measured.** A production build of `main` (659cce0) with the in-memory demo. Chromium was pointed at a local HTTP/2 stand-in for Data Dragon (`--host-resolver-rules`), which served synthetic art with the entropy of a photo at Data Dragon's sizes:
- the splash (1215×717) at 207 KB;
- each new connection held for one handshake: 450 ms on the phone, 120 ms on the desktop.

The phone is `phone-load.mjs`'s: a Pixel 7, 4× CPU, 150 ms and 1.6 Mbps. The desktop is 1440×900 at 40 ms and 20 Mbps. The cache was empty, five loads each, medians. LCP's sub-parts are from the LCP entry and the image's resource timing.

| Load | LCP | Largest element | TTFB | Art request starts | Art load | Render delay |
|---|---|---|---|---|---|---|
| Phone, `/team`, before | 5.65 s | the first card's splash | 0.13 s | 0.97 s | 4.19 s | 0.03 s |
| Phone, `/` (the app's start, a redirect), before | 5.80 s | the same | 0.32 s | 1.15 s | 4.16 s | 0.02 s |
| Phone, `/team`, after | **3.04 s** | the same | 0.15 s | 0.20 s | 2.30 s | 0.05 s |
| Phone, `/`, after | **3.20 s** | the same | 0.28 s | 0.35 s | 2.32 s | 0.06 s |
| Desktop, `/team`, before → after | 0.38 → 0.36 s | the header's text | 0.13 → 0.10 s | 0.29 → 0.13 s | | |

**Why it was slow on a phone.**
1. The art was lazy, so its request waited for layout.
2. Chrome's lazy-loading margin also started the next two cards' splashes, which a phone shows only after a swipe. The three (621 KB) shared the connection, so the first finished with the others.

The server's part was small: TTFB 0.13 s here. The redirect from `/` added about 0.18 s, one round trip.

**What changed** (`card-art.tsx`, `team-roster.tsx`, `globals.css`, the member and public layouts):
- **The first lineup card's art loads at once,** eager with `fetchPriority="high"`. React also emits a preload hint for it.
  - Alone, this started the art at 0.20 s, but LCP only moved from 5.65 to 5.52 s, because the art still shared the connection.
- **On a phone, the other cards' art waits** while the lineup is a track (under `@xl` of the lineup container). It waits until the first card's art has loaded or failed, or until the member touches the track or moves to another card.
  - A lazy image that is not displayed is not fetched.
  - Wider screens show all five cards and never wait.
  - The stage floor's watermark under five cards across (the team's logo, `lineup-stage-floor`) is lazy (`loading="lazy"`) too: no preload names it, and where the floor is hidden (phones, tablets, narrower desktops: wherever the lineup is not five across) it is not fetched.
  - The later cards' members' pictures (`/api/avatars`) wait too (since November 2026): they are not displayed until then, each keeping its round place, so none is fetched while the first card's art is on its way. The first card's own picture and the viewer's in the top bar do not wait. `e2e/team-layout.spec.ts` checks it on a 375 × 667 phone with a member's picture on a later card.
  - Since the carousel (23 Nov 2026) the track loops: once the page is interactive, the last two cards stand before the first (their flex order), ready to swipe to. They are later cards like the rest, their art and pictures waiting the same way (the waiting follows each card's place in the lineup, `data-art-later`, not where it is drawn), and the first card is still the one drawn first, at once. The lineup pager's pictures waited too until it went with the carousel.
- **Member and public pages preconnect to Data Dragon.** The layouts render `<link rel="preconnect">`, which React puts in the shell's `<head>`, so it is in the first bytes and does not wait for the page's data: the connection can open while the server is still building the roster.
  - Until 30 Nov 2026 the layouts called react-dom's `preconnect()`. Without streaming Next sent that as a `Link` response header, but once the response streams (the layout waits on the database, as it does in production) the hint reached the page only inside its inline data, which the browser acts on after the app's code has loaded: a local build with the layout and roster held 60 and 150 ms had it in neither the headers nor the head.
  - `e2e/team-layout.spec.ts` reads the page the server sent and asserts the link before `</head>`.
  - This environment's Chromium opens no early connection for preconnect hints at all (a static page with the tag or the header showed none), so the gain was not measured here; the field's LCP per device class (`fieldVitals`) is the measure.
- **The proxy no longer runs for the start page or the public files** (30 Nov 2026). Its matcher skips `/` (the page decides on the server who is asking, and the proxy only let it through), the service worker, the offline page, the manifest, `riot.txt`, the favicon and the app icons, so each of those requests is answered without a function. Each skipped name is anchored and `/icons/` is skipped only for `.png` file names, so a traversal-shaped or encoded path still runs the proxy (`src/proxy.test.ts`).

`e2e/team-layout.spec.ts` checks the order on all three viewports.

**What it does not change.**
- The same art in the same quality, the same bytes and the same layout.
- The server's first byte. The field's TTFB p75 was ≤ 3 s on every page (see above). Team's came mostly from the start page's two functions (the next section).

**Reading the field result.** The probe's `fieldVitals` now also reports:
- each page's TTFB;
- each page's loads, LCP and TTFB per device class;
- the same figures for the last 7 days (`last7`).

So:
- **Before:** the first run after the deploy gives Team's split by device and how much of its LCP was TTFB, from loads that are all from before the change.
- **After:** a run at least 7 days after the deploy reads `last7` alone. Monday's scheduled probe does this with no manual run.
- **The target:** Team's LCP p75 ≤ 2.5 s on phones, as on every other page.
- **If it stays above that,** check TTFB first. The art then arrives about 2.3 s after the server answers on slow 4G, and TTFB adds to it.

**The field result (16 Nov 2026).** Monday's scheduled Production check (run 43880639902) ran the probe at 14:01 UTC on 3ce1389. Its `last7` covers the loads since 10 Nov: all after this change, and none of them the verification account's (#256 drops its beacons, and since #274 the check answers them in the browser; the window's 26 loads hold none on Players or Matches, which every signed-in check opens at three widths).
- **The window holds five production deploys,** each starting every function cold: #278 and #280 on 10 Nov, and #260, #271 and #275 on 16 Nov (live at about 06:16, 08:13 and 09:11 UTC). #275 changed Team Overview itself, so Team's loads after about 09:11 UTC on 16 Nov are of the new page, which the probe cannot tell apart. Monday 23 Nov's `last7` is the first wholly after it. The restore of Team Overview's approved design (requested on 17 Nov 2026) changes the page again once it is deployed: the first `last7` wholly of one design is then the first Monday at least seven days after that deploy.
- **Phones:** Team's LCP p75 ≤ 3.5 s, 25% good. Before this change it was ≤ 6 s with 10% good. Better, but above the 2.5 s target.
- **A small sample, counted apart from the loads:** the probe gives LCP's good share per device but not its count, and its 7 phone loads count TTFB, which web-vitals reports only once the page has loaded (a load left before then sends its LCP alone). The good shares (25% on phones, 100% on the tablet, 58% on desktops, 48% for Team) fit no split with 7 or fewer phone readings; the smallest that fits is 2 good of 8 on phones, 1 of 1 on the tablet and 7 of 12 on desktops.
- **TTFB on phones:** ≤ 1 s, and none reported a redirect (the next section). The rest is consistent with the lab, where the art arrived about 2.3 s after the server answered on slow 4G. The field cannot split LCP further.
- **Other devices:** desktops ≤ 3 s (58% good); the tablet ≤ 2 s, every reading good.

**The verdict (30 Nov 2026): not passed.** GitHub had not started Monday's scheduled Production check by 16:46 UTC, so the probe ran by hand (Production check 46465802161, on 6a1e8b3). Its `last7` covers Team's loads since 24 Nov, wholly after S3 (Release 6, 20 Nov) and none of them the verification account's.
- **Phones:** Team's LCP p75 ≤ 4 s, 36% good, against ≤ 2.5 s. 23 Nov's scheduled probe (45216093327, from 17 Nov): ≤ 3.5 s, 33% good; Release 9's (44812103121, from 14 Nov): ≤ 3.0 s, 33% good.
- **TTFB on phones:** ≤ 1.8 s over 11 loads, their `SERVER` ≤ 300 ms (the next section). Most of their LCP comes after the first byte, as the lab's art timing predicts (the first card's full-size art, #324), and most of the first byte comes before the server answers.
- **Not a week of one design:** 16 production deploys from 24 to 30 Nov, each starting every function cold, against 18 Team loads, and Team Overview changed four times (#343, #345, #356, #359).
- **Other devices:** desktops ≤ 3 s, 67% good; no tablet load in the window.

## The start page's two functions (4 Nov 2026)

**The field showed Team's first byte as the outlier.** Production check run 15's probe covered the 28 days to 4 Nov, all from before this change and #191:
- **Team:** TTFB p75 > 3 s on desktop (43 loads) and ≤ 3 s on phones (35 loads); 23% good.
- **The pages people open directly:** ≤ 0.6–1 s (Players, Leaderboards, Matches, Resources, Admin).
- **Team's own data:** 0.17 s warm and 0.52 s cold (`team.roster`, the same run).

So the delay came before the page's own work.

**Found in the build output.** Vercel's builder was run locally (`vercel build`, CLI 65.11.0, with the project's settings and a dummy `DATABASE_URL`). It groups pages into functions by their settings:
- `/`, the installed app's start page, was in the public pages' function, with `/login`, `/public` and `/invite`;
- `/team` and every other member page were in another function;
- the two groups differed only in `maxDuration`: 300 s in the member and admin layouts, for the background refresh a visit may start, and the default elsewhere.

Opening the app asks for `/`, which looks up the session and redirects to the member's start page. That started both functions one after the other, and on a site opened a few times a day both were often cold.

**Changed:** `maxDuration = 300` in the root layout.
- **Every page is now one function.** Checked with the same build: 6 functions instead of 7. The shared one traces 778 files, 7.2 MB, against Vercel's 250 MB limit.
- **The API routes keep their own functions.**
- **It is a limit, not a cost:** a page is billed for the time it runs.
- **Any page anyone opens now warms the app for everyone,** visitors included.

**Not measurable here:** Vercel's cold starts. Read the field result from the probe's `last7` a week after the deploy:
- **The target:** Team's TTFB p75 ≤ 1 s, like the pages people open directly.
- **If it stays above that,** what remains is the first function's own cold start. Fluid compute, which is meant to cut it, is probably already on (5 Nov): the handover lists it, and the Hobby plan deploys `maxDuration = 300` only with it. The owner can confirm it in Project → Settings → Functions before anything else is tried.

**What Team's TTFB includes (6 Nov 2026).** The field's TTFB comes from `useReportWebVitals`, that is the `web-vitals` library. It counts from the moment the browser starts the load, so it includes any redirect, the service worker's start, the connection and the request.
- **A load that opens the app at `/`** reports the start page's whole answer, its redirect and then `/team`'s first byte, all as Team's TTFB. The lab table above shows the same thing: `/` 0.28–0.32 s against `/team` 0.13–0.15 s. The pages people open directly carry no redirect.
- **The service worker is not the cost.** `public/sw.js` enables navigation preload, so the page's request starts while the worker starts.
- **Done on 6 Nov, before 16 Nov's reading** (the repository is public, so CI costs nothing and waiting was no longer cheaper): `REDIRECT` and `SERVER` below, so 16 Nov's `last7` carries them for loads since the deploy. The probe's `fieldVitals` pages now include `redirectedLoads`, `redirectP75` and `serverP75` beside `ttfbP75`, overall and per device. **Read them so:** `redirectedLoads / loads` is the share of Team's loads that came through `/`; a high `redirectP75` means the start page's own answer, a high `serverP75` means the function (a cold start shows here), and a TTFB well above both means the connection. Absence is not proof: a browser that does not report a redirect sends no `REDIRECT`. Behind the service worker these readings blur ("Phones are within 1 s", below): in Chromium a cold worker's start falls inside `REDIRECT` after a redirect, and before `requestStart` without one; WebKit reports no redirect that the worker handled.
- **The original plan,** if 16 Nov's figure were still above 1 s, was this same measurement, not a setting: report each load's redirect time (`redirectEnd − startTime` when `redirectCount > 0`) and its request time (`responseStart − requestStart`) as two more bucketed metrics. Both come from the page's own `PerformanceNavigationTiming` entry and carry nothing about the person. `web_vitals_daily.metric` is text, so this needs no migration, only `VITAL_METRICS`, the reporter, the probe's summary and the privacy notice's wording. Redirect time large means the start page; request time large means the function's cold start; neither means the connection.
- **Measured from here, for reference** (6 Nov, 03:12 UTC, from a US data centre through Vercel's `iad1` edge to the `syd1` function, so every function answer carries one trans-Pacific round trip): function pages answered in 0.37–0.50 s warm, the edge's redirect of a signed-out `/team` in 0.13–0.17 s, and one first `/` in 0.69 s, probably a cold start. Members load it from Australia, so these are not their figures.

**The field result (16 Nov 2026).** Monday's scheduled Production check (run 43880639902) ran the probe at 14:01 UTC on 3ce1389. Its `last7` covers Team's loads since 10 Nov: all after #197 and #226, and none of them the verification account's (the window and its five deploys: "Team Overview's first card", above). Each p75 is the upper bound of its bucket:

| Team, 10–16 Nov | Loads | TTFB p75 | Loads reporting a redirect | Redirect p75 | Request p75 (`SERVER`) |
|---|---|---|---|---|---|
| Phones | 7 | ≤ 1 s | 0 | – | ≤ 100 ms |
| Tablet | 1 | ≤ 1 s | 1 | ≤ 600 ms | ≤ 600 ms |
| Desktop | 13 | ≤ 3 s | 12 | ≤ 1 s | ≤ 1 s |
| All | 21 | ≤ 1.5 s, 29% good | 13 | ≤ 1 s | ≤ 800 ms |

The probe gives TTFB's good share for the page as a whole, not per device (LCP's it gives per device, without a count).
- **Before** (run 15, the 28 days to 4 Nov): > 3 s on desktop (43 loads) and ≤ 3 s on phones (35 loads), 23% good.
- **Above the target:** Team's TTFB p75 is ≤ 1.5 s, against ≤ 1 s.
- **Phones are within 1 s.** None reported a redirect (absence is not proof: a browser that reports none sends no `REDIRECT`), and their `SERVER` p75 is ≤ 100 ms. What the rest of the ≤ 1 s holds depends on the browser, which the probe does not record. The service worker answers a navigation from navigation preload (`public/sw.js`), and in a local run (16 Nov; Playwright's Chromium and WebKit, not an iPhone) the two engines timed it differently: Chromium's `SERVER` started at the worker's fetch event, so it left out the part of the server's answer that overlapped the worker's start; WebKit's covered the preload request's whole time, but a cold worker's start did not show in its TTFB, and a redirect the worker handled was reported as none. So the rest may be the connection, the worker's start, part of the server's answer or an unreported trip through `/`, and the probe cannot split it. After a redirect the worker is already running, so desktops' `SERVER` is nearer the whole answer.
- **Desktops are not** (≤ 3 s). 12 of their 13 loads reported a redirect, such as opening the app at `/`: the redirect took ≤ 1 s at p75 (past `REDIRECT`'s 600 ms "poor" line), and the page's own request ≤ 1 s, so both parts are slow. In the same probe `team.roster` took 0.15 s warm and 0.52 s cold. What remains is most likely a cold start, but that is an inference: a probe shows the time, not its cause.
- **Asked of the owner:** confirm in Vercel (Project → Settings → Functions) whether Fluid compute is on. It probably is already (above), so this is a check, not a lever to count on.
- **Small samples:** 21 loads in a week. Each Monday's probe reads `last7` again.

**The verdict (30 Nov 2026): not passed** (Production check 46465802161, by hand at 16:46 UTC, since GitHub had not started Monday's scheduled run; `last7`, Team's loads since 24 Nov):

| Team, 24–30 Nov | Loads | TTFB p75 | Loads reporting a redirect | Redirect p75 | Request p75 (`SERVER`) |
|---|---|---|---|---|---|
| Phones | 11 | ≤ 1.8 s | 2 | ≤ 1.5 s | ≤ 300 ms |
| Desktop | 7 | ≤ 3 s | 5 | ≤ 1 s | ≤ 1.5 s |
| All | 18 | ≤ 1.8 s, 39% good | 7 | ≤ 1.5 s | ≤ 1 s |

- **23 Nov's scheduled probe** (45216093327, from 17 Nov; not recorded until now): ≤ 1.5 s over 32 loads, 44% good; phones ≤ 1.5 s over 16 (3 with a redirect, `SERVER` ≤ 100 ms), desktops ≤ 1.5 s over 16 (8 with a redirect of ≤ 800 ms, `SERVER` ≤ 1.5 s).
- **Above the target** again: Team's TTFB p75 ≤ 1.8 s, against ≤ 1 s.
- **Phones:** their server answers within 300 ms at p75 and 2 of 11 reported a redirect, so most of their first byte comes before the request: the connection, the worker's start or an unreported trip through `/` ("Phones are within 1 s", above, says why the probe cannot split it).
- **Desktops:** the redirect (≤ 1 s) and the request (≤ 1.5 s) are both slow, most likely cold starts (an inference): the week held 16 production deploys, each starting every function cold, against 18 Team loads.
- **The page's own data is not the delay:** `team.roster` took 550 ms cold and 148.4 ms warm in the same probe (23 Nov: 675.4 and 146.8).
- **Next:** unchanged. Desktops wait for OD5 (STATUS.md, "Needs the owner" 26: Fluid compute and Vercel's Usage readings). Each Monday's probe reads `last7` again; a week with few deploys is the cleaner reading.

## Mobile redesign (4 Nov 2026)

The phone redesign (docs/MOBILE.md) measured against `main` at f4e5372, which already has the new
Leaderboards (#188) and Team Overview's first card (#191). Both are production builds on the
in-memory demo roster, on the same machine.

**App code each page loads up front** (gzip, every chunk the page's client-reference manifest lists;
React and Next.js are the same on every page and not counted):

| Page | Before | After |
|---|---|---|
| Profile Overview | 141.1 KB | 125.0 KB |
| All Champions | 132.8 KB | 117.7 KB |
| Match History | 117.1 KB | 121.0 KB |
| Team | 74.3 KB | 76.7 KB |
| Players | 65.8 KB | 69.1 KB |
| Leaderboards | 49.1 KB | 52.1 KB |
| Matches | 80.2 KB | 83.5 KB |
| Settings | 52.4 KB | 54.9 KB |

- **Found and fixed:** the match window took one formatter from `match-history-view.tsx`, so every
  page that can open the window (a champion's matchups on the Overview and All Champions) carried the
  whole Match History page. The formatters now live in `match-history/match-format.ts`: 15–16 KB less
  on those two pages.
- The phone frame (the account menu, the profile's sections in the top bar) adds 2.3–3.9 KB to
  every page. Team Matches loads the match window only when a phone opens a game (fetched ahead once a
  phone shows the list), so tablets and desktops do not download it.

**Found and fixed: a custom property on the root re-styled the whole page.**
- **What happened:** the top bar first kept its height in `--mobile-chrome` on `<html>`, for the
  page's `scroll-padding-top`. Setting it once the bar was measured re-styled every element of the
  page. On a profile that was 868 elements: a 39–66 ms style recalculation and one more long task on
  the phone below.
- **Registering it did not help.** Registered as not inherited (`@property`), browsers ignored the
  rule, because its initial value was in rem: an initial value must not depend on a font size. With a
  valid registration, Chrome still re-styled the whole page.
- **The fix:** the bar sets `scroll-padding-top` itself, which re-styles 4 elements (`useTopBarHeight`
  in `mobile-nav.tsx`). Style work after the first paint on a profile went from 59–67 ms back to
  main's 7 ms.

**Page loads** (`scripts/phone-load.mjs`: Pixel 7, CPU 4×, 150 ms round trip at 1.6 Mbps, empty
cache). The builds were measured in interleaved rounds: two rounds of 3 loads for every page, then
three more rounds of 5 loads for Team, the profile, Match History and Matches. A range is the rounds'
medians.

| Page | Largest paint | Blocking time | Scripts transferred |
|---|---|---|---|
| Team | 932–964 → 916–936 ms | 168–213 → 174–193 ms | 317 → 301 KB |
| Players | 932–952 → 860–880 ms | 192–228 → 193–226 ms | 308 → 293 KB |
| Profile | 928–968 → 952–984 ms | 162–192 → 176–202 ms | 281 → 265 KB |
| All Champions | 872–876 → 876–904 ms | 181–212 → 163–187 ms | 294 → 271 KB |
| Match History | 1,032–1,104 → 936–1,000 ms | 146–222 → 194–234 ms | 290 → 286 KB |
| Leaderboards | 848–860 → 856–860 ms | 161–171 → 156–172 ms | 291 → 276 KB |
| Matches | 928–988 → 904–940 ms | 143–197 → 192–248 ms | 300 → 288 KB |

- **Layout shift** stayed 0 everywhere.
- **Less script arrives in the first seconds on every page:** 4–23 KB less.
- **Largest paint** is 35–100 ms earlier on Players, Match History and Matches, and within 30 ms
  on the other pages.
- **Blocking time** moves 40–75 ms between rounds of the same build here. Within that, Team,
  Players, All Champions and Leaderboards are level. The profile reads about 10 ms higher on
  average, Match History about 25 ms and Matches about 50 ms. Three causes are known:
  - **Prefetching the tab bar's destinations.** Next.js prefetches the tab bar's destinations once
    the page has loaded, which is what makes those tabs open at once. With prefetches blocked, a
    profile does the same main-thread work on both builds (script 684 → 669 ms in traced loads).
  - **Matches fetches the match window's code.** On Matches, a phone fetches the match window's code
    once the page is idle (`requestIdleCallback`), so the first game opens at once. Before, the
    game opened under its card, with code already on the page.
  - **Fixed: a second render of the whole list.** Match History and Team Matches rendered their
    whole list a second time once a phone had hydrated, because `usePhone` was read during render.
    They now ask only while a game is open (`usePhone(enabled)`), which took about 20 ms off Match
    History's blocking time.

**Opening a game on a phone** (Pixel 7, CPU 4×, median of 5 taps on the second card of Match History):

| | Under its card (before) | Its own screen (after) |
|---|---|---|
| Tap to scoreboard on screen | 584 ms | 507 ms |
| Longest frame while opening | 100 ms | 133 ms |
| Long tasks while opening | 178 ms | 203 ms |

The scoreboard arrives at least as quickly as before. The window costs one longer frame: `showModal()`
makes the page behind inert, and the browser re-styles it (see "Not improved: opening a window on a
long page" above). The native modal is kept for focus containment and the inert page. Closing the
window with Back reads nothing again: the record, its possible groups and the encounter marks come
from the list's cache.
