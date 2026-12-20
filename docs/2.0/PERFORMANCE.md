# UNIIVERSE 2.0: performance baselines and targets

The directive makes performance a foundational requirement (§14): baselines for the current website before development, desktop targets set from actual measurements, and a desktop that gives "a meaningful performance and usability improvement" (§20). This file holds the baselines, the targets and how each is measured. The website's own history of measurements and its targets stay in `docs/PERFORMANCE.md`.

**Status (20 Dec 2026).**

- **The website's baseline:** taken from production (verified against production) and measured in the lab (tested locally).
- **The desktop prototype's baseline:** measured in the lab (tested locally).
- **The desktop's grouped script files (phase 7, 10 Dec 2026):** measured in the lab against the build before them (tested locally, Linux Chromium; §3).
- **Phase 8's starts (19 and 20 Dec 2026):** measured on the Windows runner, in WebView2, against the local server (measured on Windows; §4 and §6, ADR 0032): the memory-only prototype (8ac) and ADR 0022's four measurements (8w). The frame and the Memory start meet their targets, the later start misses its target, and the memory after an hour is not settled. Every figure is labelled as §4's closing paragraph says: local, with no network and no cold start, and on synthetic data where its row says so.
- **Not yet measured:** navigation on Windows, a sync at production's data volume, and anything on the reference machine. The targets below are for the Windows reference machine, and are checked in phase 13.

## 1. How it is measured

**The lab.**

- **Machine:** this repository's development container: 4 vCPU Intel Xeon at 2.1 GHz, 16 GB, Linux.
- **Browser:** headless Chromium driven by Playwright, at a 1440 × 900 window, with a persistent profile on disk.
- **Data:** the web app's synthetic demo (9 players, 277 stored games), viewed as the demo member.
- **The script:** `apps/desktop/scripts/nav-measure.mjs`. Its header gives the commands for both clients.
  - **The website:** its production build (`pnpm start`) on the in-memory demo, with a warm server and no network: the website's best case.
  - **The desktop:** its production build served by `vite preview`, with the database in its worker on the origin-private file system.

**What the script times.**

| Measure | Definition |
|---|---|
| **Settled** | From the click on a page's own link to the last change to the page before 600 ms without any. Streamed sections and placed images are included. The main navigation figure. |
| **Ready** | From the click until the address is the new page's, no loading skeleton shows and the new page's heading is on screen. Not defined where both pages share their heading (a layout's). |
| **First visit, repeat visit** | The first round visits each page for the first time; two more rounds repeat them. |
| **Start** | From navigation to the first page ready. The desktop's first start creates the local database; a later start opens it. |

**A trap found while measuring.** Measure with a persistent browser profile, as WebView2 keeps the app's. In a throwaway (incognito) context, Chromium keeps the origin-private file system in memory. There, creating and opening the database took 13.7 s and 1.2 s, against 3.2 s and 0.6 s on disk (9 Dec 2026). The desktop's Playwright specs use throwaway contexts, so their start-up is slower than the product's; that affects how long the tests take, not what they check.

**Production (the website).**

- **Server work:** the `perf-probe` job times the service calls behind each page, inside the production function.
- **Field data:** each signed-in page load reports its LCP, INP and CLS from the member's own browser (`docs/PERFORMANCE.md`, "How to measure").

**Windows** (planned):

- the same script against the Tauri app, through `tauri-driver` and Microsoft's Edge driver, on a GitHub Windows runner (D5 in `PLAN.md`);
- then on the reference machine (phase 13).

**Reference machine:** to be agreed with the owner (A7): a mid-range Windows 11 PC of the kind the members use. The Windows runner's figures track regressions between builds; the reference machine's decide whether the targets are met.

## 2. The website today

### On production (verified against production)

From `docs/PERFORMANCE.md`, "On production: Monday's probe of 7 Dec 2026":

- **Server work, cold and warm** (`perf-probe`):
  - Team's data (`team.roster`): 656 and 209 ms;
  - Leaderboards' games (`leaderboards.data`): 276 and 40 ms;
  - Encounters (`profile.encounters`): 447 ms cold.
- **Members' first loads** (field data, the 7 days to 7 Dec 2026, small samples):
  - Team: TTFB p75 within 1.8 s, 22% good;
  - on desktops: TTFB p75 within 3 s;
  - phones: LCP p75 within 4 s.
- **The slow part is the first load on a cold function.** The site serves a few page opens a day, so most visits start a new function instance (`docs/PERFORMANCE.md`, 4 Nov 2026). Interactions after it are fast: INP p75 within 100 ms on every page.
- **Every page needs the network.** Nothing works offline.

### In the lab (tested locally, 9 Dec 2026)

Two runs of three rounds each:

| Measure | Website |
|---|---|
| First page after the server starts | 22.5 s (the in-memory demo is seeded on the first request: a lab artefact) |
| First page, server warm | 0.51 s |
| Full reload | 0.34–0.41 s |
| Navigation, first visits (settled) | median 0.37 s, p95 0.75 s, max 0.80 s (20 navigations) |
| Navigation, repeat visits (settled) | median 0.35 s, p95 0.38 s, max 0.39 s (40) |

**How to read this baseline.** In this lab the website's server reads the same embedded engine as the desktop (PGlite, in Node), with no network and no cold start. So it compares the rendering and the engine like for like, not production's PostgreSQL over the network. Production figures are the ones above.

## 3. The desktop prototype today (tested locally, 9 Dec 2026)

Same lab, same script, same two runs:

| Measure | Desktop prototype |
|---|---|
| First start: database created from the demo image | 5.3–5.8 s to the first page (the database itself 3.2–3.6 s) |
| Later start: database opened | 2.4–2.7 s to the first page |
| Navigation, first visits (settled) | median 0.43 s, p95 1.40 s, max 1.40 s (20) |
| Navigation, repeat visits (settled) | median 0.35 s, p95 0.62 s, max 0.74 s (40) |
| Same route, new query string (rendered in place) | about 0.18–0.20 s (P2) |
| Main-thread JS heap after navigating every page | 36 MB |

**Where a later start's 2.6 s goes:**

| Step | Time |
|---|---|
| The app's 112 script files loaded from `vite preview` over HTTP (in Tauri they come from the app's own protocol, to be measured on Windows) | about 1.1 s |
| The database opened in its worker, overlapping the scripts | about 0.6 s |
| The Team page's first render: its queries, then the components | about 1.4 s |

Since phase 7 grouped them, the release build writes far fewer script files: 16 at the grouping's commit on 10 Dec, and 15, with a policy of 1,191 bytes, at phase 7's exit check (`eb0693c`; below).

`FEASIBILITY.md`'s P2 table gave "about 0.85 s from launch to page ready". That was the moment the first render is prepared, not the page on screen, and the record now says so.

**Page by page** (settled, in ms; first visits are two values, repeat visits the median and the maximum of four):

| Page | Website first | Website repeat | Desktop first | Desktop repeat |
|---|---|---|---|---|
| Team (`/team`) | 372, 397 | 368 (378) | 713, 724 | 662 (742) |
| Players | 320, 650 | 352 (355) | 398, 436 | 342 (362) |
| Leaderboards | 394, 406 | 378 (392) | 750, 944 | 368 (563) |
| Matches | 735, 746 | 354 (358) | 459, 964 | 358 (375) |
| Champions (`/lookup`) | 328, 334 | 44 (49) | 72, 86 | 28 (33) |
| Resources | 328, 328 | 318 (323) | 329, 333 | 42 (57) |
| My Profile (`/overview`) | 371, 380 | 372 (386) | 419, 437 | 358 (375) |
| My Profile, Matches | 748, 799 | 362 (371) | 1,395, 1,399 | 574 (586) |
| My Profile, Champion Stats | 343, 350 | 342 (355) | 370, 372 | 340 (349) |
| My Profile, Riot Accounts | 344, 353 | 42 (343) | 325, 337 | 308 (309) |

**What it shows.**

- **The floor of about 0.3 s on both clients is the engine.** PGlite runs one query at a time, at about 10 ms a query through the worker. A page that issues 20–40 queries spends 0.3–0.6 s on them on either client. Team issues 43 on each navigation (P2's query log). Pages that issue none take 30–45 ms: Champions, and a repeat visit to Resources.
- **The prototype is not yet faster than the website in this lab,** where the website has no network and no cold start either. It differs where it matters most for members:
  - once started, it needs no network to open a page, so no cold function and no round trip per page. The start itself waits for the server's answer and one applied pull (ADR 0022).

  The directive asks for a meaningful improvement, so the targets below sit well under today's figures. The levers are known (§5).

### Grouped script files (phase 7, release build step 6; tested locally, 10 Dec 2026)

The release build wrote 299 script files, and the policy the shell serves with the page, which holds a hash of each, came to 16,522 bytes. Grouped (`apps/desktop/build/chunks.ts`), it wrote 16 at the grouping's commit, `0362c25`, on 10 Dec:

- the start loads three: a 46-byte entry, Rolldown's runtime and the start's own file, about 1 MB together;
- every member page loads the same nine page files on its first visit (1.9 MB), where before each loaded its own (33 KB for Sign in, 577 KB for Team); Admin Mode adds one file of its own;
- the worker is one file, where it was four.

The policy was then 1,240 bytes (16 files and 1 inline script), within the release budget of 24 files and 2,048 bytes. The style sheet, the fonts and the database's wasm and data files are the same bytes as before; only the style sheet's name changed. Screenshots of nine pages, before and after, differ only at the edges of champion images, and by no more than two runs of the same build differ from each other.

Same lab and script: the build before (4947cc3) against the grouped build, eight interleaved runs of each on the test flavor and four on the release flavor, both served by `vite preview` with the policy the shell would serve with each folder. Starts are the medians of the runs, with their range; navigation figures are over all their visits. The before column is the build this step started from, measured the same day; the figures above are 9 Dec's, of an earlier build.

| Measure | Before: 299 files | After: 16 files |
|---|---|---|
| First start: database created from the demo image | 5.0 s median (3.9–6.7 s) | 5.4 s median (4.0–6.4 s) |
| Later start: database opened | 1.89 s median (1.68–2.12 s) | 1.75 s median (1.59–2.28 s) |
| Navigation, first visits (settled) | median 0.40 s, p95 0.91 s, max 1.21 s (80) | median 0.37 s, p95 0.88 s, max 0.98 s (80) |
| Navigation, repeat visits (settled) | median 0.35 s, p95 0.42 s, max 0.74 s (160) | median 0.34 s, p95 0.40 s, max 0.51 s (160) |
| Release flavor: first start to the Sign in page (the empty copy created) | 7.3 s median (7.1–9.3 s) | 7.1 s median (6.6–8.6 s) |
| Release flavor: later starts to the Sign in page | 1.54 s median (1.46–2.13 s; 16 starts) | 1.30 s median (0.98–2.10 s; 16 starts) |
| Script files a release start loads | 123 | 13 |

**What it shows.** The fewer, larger files cost nothing the runs can measure, and gain a little where the app is used most. A later start is 0.13 s faster on the test flavor and 0.24 s faster on the release flavor (medians; each difference here is worked out before rounding). First visits are 0.03 s faster at the median and 0.24 s at the worst, as the first page brings every member page's code with it. Repeat visits do not change: their scripts were loaded already. The first start, which creates the database from the demo image, varies by about 2.5 s between runs, too much to resolve the 0.4 s between its medians; on the release flavor, which creates an empty copy, its median is 0.3 s lower, within a spread as wide.

`vite preview` works the policy out on each page load (about 30 ms here), where the shell has it from the build; both columns include that. Linux Chromium only: WebView2 loads each file through Tauri's own protocol, at a cost per file not measured yet, which the Windows runner measures (D5).

**Later counts** (the build's own report; the timings above were not measured again): the release build wrote 15 script files and 1 inline script, with a policy of 1,191 bytes, on the Windows runner in runs 48730525376 (`eaa5809`) and 48732944342 (`8f6d9c7`), and at phase 7's exit check, `eb0693c`, tested locally on Linux and on the Windows runner (run 48780772937).

## 4. Targets for the desktop

On the Windows reference machine, with one season of production-scale data, unless a line says otherwise. "Today" is the lab prototype above.

| Area | Measure | Target | Today |
|---|---|---|---|
| Start | Later start (relaunch) to the first page shown, the last page visited, with the server's check and an applied first pull (ADR 0022) | ≤ 1.5 s median, ≤ 2.5 s p95, cold functions counted in the p95 | **Missed** on the Windows runner: 5.29 s median, 5.90 s p95, with the server's check and no pull (the copy is empty until phase 9), in the release shell's WebDriver build (run 50560316934; local: no network, no cold start; ADR 0032). The check answered at 0.59 s; where the 4.7 s after it go is not yet known (`PLAN.md` §8). In the lab: 1.75 s median, 1.59–2.28 s, without the check or a pull (§3, grouped files) |
| | Frame: launch to the window showing the frame, with no member data (ADR 0022) | ≤ 1 s median | **Met** on the Windows runner under ADR 0016's rule: 0.53 s median, 0.57 s p95 for a Disk start, 0.58 s median for a Memory start (run 50560316934; local: no network, no cold start; ADR 0032); 0.48–0.98 s on WebKitGTK (ADR 0016) |
| | Start after a reboot (operating system's file cache cold), with the check and the first pull | ≤ 3 s | **Missed** on the Windows runner, with Windows' standby list purged in place of a reboot: 7.17 s median, 7.53 s p95, with the check and no pull; the frame at 2.25 s median (run 50560316934; local: no network, no cold start; ADR 0032). Not measured after a reboot |
| | First run: signed in, first sync, first page | ≤ 30 s on a 10 Mbit/s connection | not measured; the first sync is an estimate (`SYNC.md` §12) |
| | A damaged copy replaced: the control check, the removal and a new copy, from the start screen's replacing line to its notice (ADR 0024) | ≤ 30 s | 37.5 to 45.8 s on the Windows runner and about 7 s on its Linux runner, in Playwright's Chromium on the test flavor, which makes the new copy from its seed (runs 48846063970 and 48882168283), with Defender's real-time protection off on the runner; the control check is about two-thirds of it on both (run 48882168283: 24.3 of 37.5 s on Windows, 4.6 of 6.7 s on Linux); not measured on the release flavor, in WebView2 or on the reference machine |
| | Return to the window after more than 10 minutes hidden, to the page shown, one applied pull included, cold functions counted (ADR 0022) | ≤ 1 s median, ≤ 2 s p95 | not measured |
| | Start on a PC whose encryption is not confirmed (the copy in memory, ADR 0021): signed in, full sync, first page | ≤ 10 s median, ≤ 15 s p95 at 10 Mbit/s, kept after 8ac's prototype of PGlite in memory (run 50466646710; ADR 0032) | **Met** as a composite on the Windows runner: 4.49 s median, 4.67 s p95; 7.94 s median with the standby list purged. The start's own part (an empty copy, the gate, a fresh folder, the check) took 3.27 s, measured; the transfer of 8ac's 616,244 gzipped bytes at 10 Mbit/s is estimated at 0.49 s; the prototype's apply took 0.68 s and its first page 0.04 s (run 50560316934; local: synthetic data, no network, no cold start; ADR 0032). Phase 9 measures it whole, with its sync |
| | Time to interactive: the first click answered after the first page shows | ≤ 100 ms | not measured |
| Navigation | Member pages, settled | ≤ 250 ms median, ≤ 500 ms p95 | 0.34–0.37 s median, p95 up to 0.88 s (§3, grouped files) |
| | Same page, new filter (rendered in place) | ≤ 150 ms median | 0.18–0.20 s |
| | Any interaction (INP) | ≤ 100 ms p75 | not measured |
| Local queries | The worker's query time for one navigation, summed | ≤ 120 ms | Team 43 queries, 0.6 s |
| Resources | Whole app's memory (the shell and WebView2's processes) after an hour of use, with the copy on disk or in memory (ADR 0021) | ≤ 400 MB | **Not settled**, over the target as counted: in Memory mode, in 8ac's prototype page rather than the built mode, after an hour on the Windows runner, 238.4 MB of private working sets and 668.9 MB of committed private bytes over the app's 7 processes (run 50560316934; local: synthetic data, no network, no cold start; ADR 0032). The target does not name a Windows measure; until phase 13 names one, the larger counts (`PLAN.md` §8). With the copy on disk: not measured. In the lab: main-thread heap 18–36 MB |
| | CPU with a window visible and nothing happening | < 1% averaged over a minute | not measured |
| | CPU and network while minimised | no pulls, < 0.5% CPU | not measured |
| Size | Installer | ≤ 25 MB | 24.1 MiB, development build with the 12.6 MB demo image and about 7 MB of source maps |
| | Local database, one season | ≤ 300 MB | demo: 65.6 MB for 277 games (mostly PostgreSQL's own files) |
| Sync | First sync's transfer, production scale | ≤ 4 MB of database egress, about a fifth of that over HTTPS | estimated 2.5–4 MB |
| | Idle pull, server time warm | ≤ 50 ms; about 1.2 KB | about 2 ms of sync code, about 10 ms with the framework (local) |
| | A change on another device shown here, window visible | ≤ the cadence's interval plus 2 s | not measured |
| Server budget | Desktop endpoints' Active CPU, 10 devices, an ordinary day | ≤ 20% of the Hobby day (about 96 CPU-seconds) | estimated 10% (`SYNC.md` §12) |
| Scale | Navigation targets at 5 times production's stored games (about 25,000) and four linked accounts a player | the targets above hold | not measured |
| Concurrency | Navigation while a pull applies 1,000 rows | ≤ 750 ms p95; no main-thread task over 50 ms | not measured |

The local measurements (phase 8's isolated runs, phase 13) include neither the network nor a cold start, and say so. The start and return targets are judged with both at phase 18's measuring run on the owner's PC (D7). Until then, 1.0's field figures are the estimate: `/api/health` answered in 790 ms first and 350 ms warm (`docs/PERFORMANCE.md`; ADR 0022).

**The website keeps its own targets** (`docs/PERFORMANCE.md`, "Targets"; the page budgets in `e2e/page-budgets.json`). 2.0's shared changes must not make it slower: the web's CI holds the budgets.

## 5. Levers for phase 13

In the order the measurements suggest:

1. **Fewer queries per navigation.** Most member pages issue 13–43 queries. Freshness digests that pages query each time can come from the sync state, and per-page lookups can be batched.
2. **A cache across navigations,** invalidated when sync applies changes or the device writes, so a repeat visit needs no query at all. Sync knows exactly which tables changed.
3. **A frame at start,** shown while the database opens and the server answers: the outline of the page the start opens, with no member data. A snapshot of a rendered page holds member data, so it is never shown before the server's answer (ADR 0022), nor written to a disk whose encryption is not confirmed (ADR 0021). The frame does not shorten the time to the first page.
4. **Fewer, larger script chunks:** done in phase 7 (§3): 16 script files and a policy of 1,240 bytes on 10 Dec (`0362c25`), 15 and 1,191 bytes at phase 7's exit check (`eb0693c`). Still open: loading the page files ahead at idle, before the first navigation needs them.
5. **PGlite's settings** (shared buffers, the page cache) measured on Windows. 8ac's lever 1, PGlite's buffers and WAL made smaller, took about 80 MB off the whole app in Chromium, with the start no slower, and does not reach 400 MB alone (tested locally; `f8bcc22`).

## 6. Measurement log

| Date | What | Where | Result |
|---|---|---|---|
| 9 Dec 2026 | P2: database backends, starts, navigation, where time goes | Lab (`FEASIBILITY.md`, P2) | The access-handle pool chosen; navigation 0.34–0.81 s |
| 9 Dec 2026 | Both clients, like for like, two runs each (`nav-measure.mjs`) | Lab | §2 and §3 |
| 9 Dec 2026 | Throwaway and persistent browser profiles compared | Lab | Throwaway: 13.7 s to create, 1.2 s to open; persistent: 3.2 s and 0.6 s |
| 10 Dec 2026 | Grouped script files (release build step 6): the build before against the grouped build, eight interleaved runs of each on the test flavor (`nav-measure.mjs`) and four on the release flavor (five starts to Sign in each); screenshots of nine pages compared | Lab | §3, grouped script files: 16 script files where there were 299, a 1,240-byte policy; later start 1.89 to 1.75 s, release later starts 1.54 to 1.30 s, first visits 0.40 to 0.37 s (median) and 1.21 to 0.98 s (max), repeat visits unchanged; the first start within its spread; screenshots unchanged |
| 19 Dec 2026 | 8ac: the memory-only prototype on synthetic data at production's volume: seven starts from the empty-schema image, seven by initdb, then an hour of use with a pull every 3 minutes | Windows runner (run 50466646710, `486f1ae`) and the lab | From the data's arrival to the first page, 1.86 s median from the image and 3.23 s by initdb; the whole app's private working sets 620.6 MB after the load (400 MB missed) and 239.8 MB after the hour, trimmed by Windows; the Memory start's target kept (ADR 0032) |
| 20 Dec 2026 | 8w: ADR 0022's four measurements, in the release shell's WebDriver build against the local server, with Defender's real-time protection off: 30 counted launches and 6 purges of the standby list | Windows runner (run 50560316934, lane G's `87d11b1`) | §4: the frame met (0.53 s median); the later start missed (5.29 s median, 7.17 s after a purge); the Memory start met as a composite (4.49 s median); the memory after an hour not settled (238.4 MB of working sets, 668.9 MB committed); ADR 0032 |
| 7 Dec 2026 | The website on production (`perf-probe`, field data) | Production | §2 |
| Planned | The website against a local PostgreSQL 16 with the demo, for the server's engine | Lab | Phase 13 |
| Planned | The desktop's navigation and the remaining targets in Tauri on WebView2 | Windows runner (D5) | Phase 13; phase 8 measured the starts, the frame and the memory (above) |
| Planned | Every target in §4 | Reference machine | Phase 13 |
