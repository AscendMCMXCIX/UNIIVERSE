# UNIIVERSE 2.0: plan and progress record

The owner's directive of 9 Dec 2026 asks for one authoritative development plan and progress record (§17). This is it. It holds:

- the phases, each with its exit criteria and status;
- a link to the owner's decisions and actions, which are in `DECISION_REGISTER.md` (§5);
- the release checklist;
- the risks, and the items found but not yet fixed;
- a dated log of what was done.

It links to everything else rather than repeating it:

| File | What it holds |
|---|---|
| `PRESERVATION.md` | The preservation and recovery record (phase zero) |
| `FEASIBILITY.md` | The four prototypes: what each measured and decided |
| `decisions/` | The decision records (ADRs) |
| `SYNC.md` | The design of the local copy and its sync |
| `FEATURE_PARITY.md` | Every page, route and write, with its desktop plan |
| `TESTING.md` | The test layers, the verification levels, the release test list |
| `PERFORMANCE.md` | Baselines, targets and how they are measured |

**Status (11 Dec 2026).** Phases 1 to 6 are done: the audit, the backup verification, the inventory, the architecture, the four prototypes and the shared application architecture (tested locally; its pull request runs the web's CI). Phase 7, the desktop application foundation, is done (milestone M1): built, recorded (ADR 0014–0018, and ADR 0023–0027 from its exit check and review), and merged into `uniiverse-2.0` by #398 on 11 Dec 2026, once its CI passed at `470f929`. Its exit check, at `eb0693c`, found one defect of the shell on Windows, `imageNavigation` (run 48780772937), and its M1 review confirmed 20 findings; the fix stage fixed the defect and settled the findings, tracking what it deferred (§8, §10). Its validation ran at `7bf171c`, the phase branch's head. Tested locally on Linux, every step passed (the website's browser specs did not run again, as the fix stage changed no page or component of the website, and its WebKit spec is left to the pull request's CI). On Windows (run 48864002641, by hand) every check passed, `cargo test` in full and `imageNavigation` among them, but the local copy's lifecycle spec's case 7, whose rebuild took 47.7 s against its 30 s bound, a cost of ADR 0024's control check on disk. The side fixes, merged after it, settle that bound: case 7 holds a replacement's start to 15 s and its time to a limit measured per platform, 30 s on Linux and 75 s on Windows (`1047795`, ADR 0024), and with them every case passed on the Windows runner (run 48846063970 at `145345f`, whose code is the phase branch's with the side fixes); the cost itself is phase 13's (§8). They also make the window state's read try a transient refusal again, shown on the runner against a real sharing violation (ADR 0016), and keep migrations' tags and statements out of test output (§10). Its ready pull request's CI passed: the web's full CI (run 48882168316) and both Desktop jobs, the GitHub-hosted Windows runner's included, where case 7's replacements took 37.5 s each (run 48882168283; `TESTING.md` §3). Nothing has run on real hardware. Since 10 Dec, the owner's open decisions are in `DECISION_REGISTER.md` (§5), each with when it is needed. Nothing of 2.0 has reached production.

## 1. Verification levels

The directive asks every claim to say how far it was verified (§18), and never to claim more. Here each level means:

| Level | Meaning here |
|---|---|
| **Implemented** | The code is on `uniiverse-2.0` and builds. Nothing more is claimed. |
| **Tested locally** | Its tests pass in a development container: Linux, with PGlite and PostgreSQL 16, Chromium through Playwright, and the native shell on WebKitGTK. |
| **Tested in CI** | The same tests pass in GitHub Actions on a pull request: the web's CI, and the desktop workflow once the owner approves it (D5). |
| **Tested in an isolated environment** | Run against a deployment that is not production, with its own database and synthetic data (D7). |
| **Tested on Windows** | Run on Windows with WebView2 and Credential Manager: a GitHub-hosted Windows runner, or a Windows virtual machine. |
| **Tested on real hardware** | Installed from the installer and used on a physical PC: the owner's or a friend's. |
| **Verified against production** | The production server's own endpoints, after a deployment the owner approved: the Production check, or a signed-in desktop. |
| **Awaiting owner acceptance** | Everything above passed; waiting for the owner's acceptance test (phase 19). |

## 2. The architecture in brief

**The shape.** The desktop client compiles the web app's own pages and logic (ADR 0003) and renders them in Tauri 2's window (ADR 0002). Pages read from a local PostgreSQL (PGlite) in a worker: on disk where the PC's encryption is confirmed, otherwise in memory for the session (ADR 0004; ADR 0021, D4). That copy is kept current by a sync the server scopes to each viewer (ADR 0005). Writes are the web's own server actions, run on the server. Sign-in gives the device a session whose token only the native side holds (ADR 0006). Riot's key and every Riot call stay on the server (ADR 0007). Updates are signed and verified (ADR 0008). No service or plan is added (ADR 0009), and the website stays first-class (ADR 0010).

**Where the code lives.** The repository is not reorganised into the directive's illustrative `apps/web` and `packages/*`. The web app stays at the root, where Vercel builds it, and its `src/` is the shared code that both clients compile (ADR 0001, ADR 0003).

| Path | What it is |
|---|---|
| `src/` | The web app and the shared product: pages, components, design tokens, server code |
| `src/sync/` | The sync's shared part, which the device is to run too (the desktop imports it in phase 9; `src/app/client-imports.test.ts` holds it to what the device can run): the catalogue, the protocol, applying, the audience rules and the client |
| `src/server/sync/` | The sync's server part: the scope, the change capture and the pull |
| `apps/desktop/` | The desktop client: a Vite build of `src/` with its platform seams (`src/platform/`), Next.js stand-ins (`src/shims/`) and renderer (`src/router/`); its tests (`e2e/`, `scripts/native-check.mjs`) |
| `apps/desktop/src-tauri/` | The native shell (Rust): commands, capability, credential store, server client, updater |
| `docs/2.0/` | The 2.0 documents, this plan first |

**What needs what** (directive §9):

| What the member does | What it needs |
|---|---|
| Open any page whose data is on the device: the roster, profiles, linked accounts, game summaries, ranks, pools, lineups, reference data | The local copy, once the UNIIVERSE server has answered at start and a pull has brought the copy up to date, and for at most 10 minutes after the last such pull (ADR 0022) |
| Open a game record or timeline already opened once | Kept on the device, under the same rule |
| Open a game record not yet kept; admin pages that show the server's own state | The UNIIVERSE server |
| Sign in; see other members' changes | The UNIIVERSE server |
| Change anything (lineup, roster, permissions, accounts, settings, uploads) | The UNIIVERSE server, at the time: a change that cannot reach it is refused, with the input kept; nothing is queued (ADR 0022) |
| New games, ranks and mastery | Riot's API, through the server's scheduled jobs and refreshes, never from the device |
| Champion and item images | Riot's Data Dragon; kept on the device once fetched (phase 7) |
| Updates | The Microsoft Store, for Store builds (D2, ADR 0021); the minimum version is the UNIIVERSE server's (AW3) |

The desktop requires an internet connection. Its local copy is there for speed: pages read it instead of the network. No member data shows before the server has answered at start and a pull has brought the copy up to date, nor more than 10 minutes after the last such pull. Within those 10 minutes a member can move between pages, and every write still goes to the server (ADR 0022).

**Portability** (directive §16). Windows is the only 2.0 target. What is specific to a platform is kept in two places:

- `apps/desktop/src-tauri`: the credential store (Credential Manager), the packaging (MSIX for the Store; NSIS for development builds) and WebView2;
- `apps/desktop/src/platform`: the database's storage, the origin-private file system.

Known limits:

- **Linux:** WebKitGTK has no origin-private file system (P4), so a Linux build would need another storage backend.
- **macOS:** not tested.
- **iOS and Android:** the website stays the browser and mobile solution, as the directive says.

## 3. Phases

The directive's twenty steps (§17), in order.

| # | Phase | Status | Evidence or blocker |
|---|---|---|---|
| 1 | Repository and infrastructure audit | **Done**, 9 Dec 2026 | `PRESERVATION.md` §1–4 |
| 2 | Backup and recovery verification | **Done** as far as this session's access allows | `PRESERVATION.md` §3 and §5. Owner action A2 comes before any production change |
| 3 | Existing feature and design inventory | **Done**, 9 Dec 2026 | `FEATURE_PARITY.md`; its findings are tracked in §8 and its questions are in §5 |
| 4 | Architecture evaluation | **Done**; three records wait for the owner | `decisions/` 0001–0011 |
| 5 | Technical feasibility prototypes | **Done** | `FEASIBILITY.md`, P1–P4 |
| 6 | Shared application architecture | **Done**, 9 Dec 2026: tested locally | Its exit, below; §10 |
| 7 | Desktop application foundation | **Done** (11 Dec 2026, milestone M1): merged into `uniiverse-2.0` by #398 once its CI passed at `470f929`. Its exit check (`eb0693c`) found one defect of the shell on Windows, `imageNavigation`, and its M1 review 20 findings; the fix stage settled them, and the side fixes settled case 7's bound on Windows (75 s, a tripwire; the 30 s target is phase 13's, §8) and added the window state's read retry. Exit criteria 1 to 3 are met in CI, the Windows job included (run 48882168283) | Tested locally; in CI, on Linux and on a Windows runner (below; `TESTING.md` §3) |
| 8 | Authentication and secure local storage | Planned | Its session lifetime is D1 |
| 9 | Synchronisation infrastructure | Planned | Its deployed cost measurement needs D7 |
| 10 | Existing feature integration | Planned | |
| 11 | UI and UX parity | Planned | |
| 12 | Connectivity and failure handling | Planned | ADR 0022 |
| 13 | Performance optimisation | Planned | Targets in `PERFORMANCE.md` |
| 14 | Security review | Planned | |
| 15 | Comprehensive automated testing | Planned | `TESTING.md` |
| 16 | Installation and update infrastructure | Planned | The Store route (D2, ADR 0021): the owner's registration |
| 17 | Independent quality review | Planned | |
| 18 | Private release candidate | Planned | D8, A2, A6, and the first Store certification |
| 19 | Owner acceptance testing | Planned | The owner |
| 20 | Final release preparation | Planned | The owner's approval |

Each phase ends at a recoverable checkpoint: committed, pushed, its tests passing, this table updated.

### How the remaining phases run (11 Dec 2026, ADR 0020)

The scope and the twenty phases stay as the directive sets them. Some phases now run together, so that no page, review or test run is done twice.

- **Milestones.** The full regression suite (the web's full CI, the desktop's suites on Linux, and the Windows job) and a comprehensive independent review run at four points:
  1. **M1, the foundation:** phase 7 merged.
  2. **M2, sign-in and sync end to end:** phases 8 and 9 merged.
  3. **M3, feature-complete:** phases 10–12 merged.
  4. **M4, before the candidate:** phases 13–17, below.

  Between milestones, each pull request runs its targeted tests and CI, and merges under D6.
- **Phases 10 and 11 run together, one batch of pages at a time.** Each batch gets, in one pass:
  - its desktop implementation;
  - its parity screenshots;
  - its accessibility check;
  - its desktop test.

  The desktop's shared parts come first: the sync status, the freshness and connection indicators, keyboard navigation and scaling.
- **Phase 13 runs inside phases 9–12:** each page is checked against `PERFORMANCE.md`'s budgets when it is built. What remains is one optimisation pass, plus the reference-machine measurements, which D7 moves to phase 18. The local runs include neither the network nor a cold start. The start, with the server's check and first pull, is measured with both at phase 18 (ADR 0022).
- **Phases 14, 15 and 17 make up M4.**
  - The security review keeps its whole scope: the threat model, the exposure audit, the dependency audits, the release-build scan, and several reviewers of authentication, the sync scope, the action call and the packaging.
  - The quality review of the whole 2.0 change against `main` runs with it.
  - Phase 15's matrix grows phase by phase, as each phase adds its `TESTING.md` categories; M4 runs all of it on the candidate's commit.
  - The high-risk phases (8, 9, 12 and 16) still get their own rigorous reviews when they are built.
- **Phase 16 can start beside phases 10–12:** D2 was answered on 11 Dec 2026 (the Store, ADR 0021). It builds the Store package and its submission, so no release workflow is needed.
- **Designs:** one design pass per phase, with an independent challenge. Judge panels only for high-risk designs, such as the sync (phase 9) and the local protection (phase 8).

### Phase 3: inventory (done)

- **`FEATURE_PARITY.md`**: every page, API route, layout and write, with its reads (tier), writes (read or write, and † for consequential writes), desktop plan and web tests. Retired features, and the design system's desktop adaptations.
- **The design documents**: `DESIGN_SYSTEM.md`, `STANDARDS.md`, `MOBILE.md`, `RESPONSIVE.md`, `UX_CONSISTENCY.md`, `globals.css` and the design tests. Their rules carry over unchanged because the desktop renders the same components, and they are checked on the desktop in phase 11.

**Exit:** both committed, with counts verified by commands; each gap named in the parity file has an owning phase.

**Met, 9 Dec 2026.** The counts were run again before the commit: 50 pages, 13 route handlers, 8 layouts, 18 loading, error and not-found files, 94 server actions in 16 modules, 12 of them called by no component, and 112 browser specs. The inventory found one design error, and ADR 0011 corrects it: a game kept on a device can change on the server (an erasure, a backfill), so the device's copy must be dropped when it does. The other findings are in §8, and its questions for the owner in §5.

### Phase 6: shared application architecture (done)

- **Shared session guards.** One implementation, used by the web, by the desktop's endpoints and by the desktop's local rendering:
  - the web: the cookie session, as today;
  - the desktop's requests to the server: the bearer session (phase 8 issues it);
  - the desktop's local pages: a snapshot of the member's identity and rights, sent by the server with each sync.

  The snapshot only decides what the device shows from what it already holds. Any write it allows still goes to the server, which decides again. The desktop's copy of the guards is gone: it swaps only `src/server/auth/session-state.ts`, the session's source, and a type check holds its exports to the web module's (done).

  The snapshot also carries what pages read from the server's environment and the device cannot know: whether Riot access is configured and whether the public Riot data switch is on. The device side is done: every page, loader and job but two (below) asks one rule, `riotKeyConfigured()` (`src/server/riot/configured.ts`, the Riot client's own reading of the key; a scan holds every other module to it), and the desktop swaps it and `publicRiotDataAllowed()` for the server's word (`apps/desktop/src/platform/server-facts.ts`). Until the server has said, both read as off, so the pages show the web's notice that Riot data is not available, with no Refresh or rank checks. The session (phase 8) and each sync (phase 9) carry them. Two server pages still read the key themselves, as the scan lists: Admin → System's Environment panel and Admin → Data's credential check (`src/server/riot/credential.ts`). The desktop is to show both as server snapshots (phase 10); until then they read the build's environment, which holds no key.
- **The shared sync module** (done). The catalogue, the protocol, applying, the audience rules and the client are in `src/sync/`; the server's part (the scope, the change capture and the pull) stays in `src/server/sync/`. `src/sync/` reaches no server-only code: `src/app/client-imports.test.ts` allows it, of the server's libraries, only the database library's entry points that the device runs too (drizzle-orm's core, its Postgres schema module and its PGlite driver, and PGlite). The desktop does not import it yet: it does so in phase 9, and until then that check is the evidence that it can. Every write to the copy asks to write (`copyWrite`, `SYNC.md` §7), and the sync's tests run on read-only copies, as on the device.
- **The action RPC and the read path** (ADR 0012) (done):
  - On the desktop, every server action becomes a call to `POST /api/desktop/actions/run`. The build replaces each `"use server"` module with stubs, so no action's code ships. The server runs the same action with the desktop's session; the action's own guard and input validation apply.
  - Covered: arguments and results, files (as the data URLs and text the web sends), redirects, cache revalidation, errors, and the sync cursor after a write.
  - The endpoint accepts the bearer session only, never a cookie, so it cannot be used across sites. Each action is marked a read or a write from the write inventory, with † for consequential writes (ADR 0022).
  - It runs only the actions the interface calls, named in an allowlist by their exported names, not every export: the 82 less the three that start a browser session, 79 (`FEATURE_PARITY.md`, "Writes"). A test fails when an export is in neither the allowlist nor the list of exports the desktop does not use.
  - Reads that the web makes through actions run through the same call. Server components that read on-demand data (Tier C) read the rows the device keeps (ADR 0011). The fetch that fills them, with the page's own permission check, is built with the cache in phase 9 (ADR 0012 replaces the read endpoint planned here).
  - Reviewed independently by three reviewers (security on each side, permissions and data integrity). Their findings are fixed, each with its regression test, or tracked in §8 (ADR 0012, "Review").
- **A platform flag** (`web` or `desktop`, `src/lib/platform.ts`), swapped by file, for the few differences (done): Install App hidden (its entries, and the early install-capture script), and the read paths below. External links need no flag: the shell's native handler opens them (phase 7).
- **No writes on read paths in the copy** (`SYNC.md` §1) (done). On the web, a first read creates a missing team or lineup, and the Leaderboards load summarises games and works out and stores the multikill champion rates. On the device none of them writes:
  - a missing team is an error until the first pull brings it ("The team has not been synced to this device yet.");
  - a missing lineup reads as the empty one the web would create, written nowhere;
  - games arrive as the server summarised them;
  - the champion rates are read as the server stored them, never worked out; without them the board holds each game to its role's rate and says so.

  The copy's session is read-only once migrated (`apps/desktop/src/platform/db-prepare.ts`, run where each session starts), so a write that a read path still attempts fails instead of changing the copy. A desktop sweep renders every page of `src/app` from the demo copy, for a member and for the administrator, with no write refused (`apps/desktop/e2e/read-paths.spec.ts`). Admin → Data is visited, but on the desktop it stops at the jobs' refusal until phase 10 (§8), so none of its read paths run there. The sweep finds the writes that the demo data sets off, and it found the champion rates, which the inventory had missed. The demo copy already holds a team and a lineup, so the two writes that run only when theirs is missing are held branch by branch by `tests/db/desktop-read-paths.test.ts`.
- **A typed native wrapper**, the only module that calls the shell's commands (`apps/desktop/src/platform/native.ts`) (done). The shell's errors reach it as a kind and a message, and it tells a request that was never sent apart from one that went unanswered.

**Exit:**

- the web's `pnpm verify` and the database tests pass on PGlite and PostgreSQL 16;
- the desktop's suite passes;
- the guard tests cover both session kinds;
- ADR 0012 is written and has one independent review: shared architecture, under `CLAUDE.md` §8.

**Met, 9 Dec 2026** (at `a1d56aa`; tested locally, as §1 defines it):

- `pnpm verify`: 245 files, 2,251 tests passed, 1 skipped.
- The database tests on PostgreSQL 16: 144 files, 1,060 tests, all passed. On PGlite: 1,035 passed and 25 skipped, which need PostgreSQL itself: a second session that holds locks or an open transaction, or the bytes its server sends (two files hold nothing else).
- The desktop's suite, run on a fresh checkout: the typecheck, 94 unit tests and 20 browser tests. The run found one defect, fixed: the demo image's script did not create its folder, which only an earlier run had made. The shell's 24 Rust tests, clippy and fmt passed at `19bc372`, and its code has not changed since. The native check passed 17 of 17 in the release shell under WebKitGTK.
- The guard tests run every guard for seven kinds of account, once with the token as the browser's cookie and once as the desktop's bearer token, and require the same answers (`tests/db/desktop-session.test.ts`).
- ADR 0012 is written. Three reviewers reviewed the action call independently, and each of the phase's other parts had an independent review of its own (§10).

Nothing of phase 6 has run on Windows.

### Phase 7: desktop application foundation

Its Windows evidence is from the Desktop workflow's Windows job (D5) on a GitHub-hosted windows-2025 runner with WebView2 158: in the ready pull request's CI, run 48882168283 at `470f929` (#398); and, by hand, runs 48730525376 at `eaa5809` and 48732944342 at `8f6d9c7`, the package checks' run 48732136431 at `9771cde`, and, with the package checks too, 48767667744 at `ab732f2` and phase 7's exit check, 48780772937 at `eb0693c`; in the fix stage, without the package checks, 48809570850 at `68d5a1d` and 48829656594 at `14ebb81`; and the fix stage's validation, with the package checks, 48864002641 at `7bf171c`. Nothing has run on real hardware. Browser specs that ran on the runner ran in Playwright's Chromium, not in WebView2.

- **Paths on every host** (done). The desktop build compares files by their real paths, so how its resolver spells a module's id (the separator, the case, a link, a mapped drive) does not decide whether a swap, a stub or a check applies (`apps/desktop/build/paths.ts`). How Rolldown's native resolver writes ids on Windows cannot be read from the installed packages, and has not been seen. Every swap is resolved at the start of each build and when the development server starts, and each step fails a build in which it matches nothing it should; a swap that may match nothing is listed as standing, with its reason. At the end of each build the module graph is read by real path: the build fails if a module the desktop replaces is in the page's modules with an importer other than its own replacement, or in the database worker's at all, if an unreplaced module of `src/server/actions` is in either, or if one file is in the graph under two ids. Tested locally, with Windows' rules and real builds of fixtures, and on Windows, where the unit tests and the desktop's builds ran (runs 48730525376 and 48732944342).
- **The release build** (done, ADR 0015). It holds no demo database, source maps, test hooks or address parameters, and starts on an empty copy with nobody signed in. The test flavor is the release build plus declared test inputs, which a parity check proves, and carries the hook-dependent checks in a test shell of its own (`app.uniiverse.desktop.test`). Scripts are grouped into at most 24 files, so the security policy header is 1,191 bytes, not about 17 KB. The release scan refuses what the release build must not hold; one version and one icon source. Tested on Windows: the scan inside `tauri build` with MSVC, parity, the release shell's native check (33 of 37 passed, 4 skipped) and the test shell's (24 of 24) (run 48732944342); in the exit check, with step 7s's checks, the test shell's 25 of 25, and the release shell's 44 of 49 with 4 skipped and `imageNavigation` failed (run 48780772937; Images, below); at the phase branch's head, `7bf171c`, the scan with parity and inside `tauri build`, the test shell's 25 of 25, and the release shell's 45 of 49 with 4 skipped by design (run 48864002641); an MSIX package of the release build installed and started with its identity, and a standard user's install with Defender on (runs 48732136431, 48780772937 and 48864002641). Not yet: the scan of the Windows executable (`--binary`), and `--strict`, from phase 14.
- **The local copy's lifecycle** (done, ADR 0017). One sealed copy whose schema is the web's own migrations, applied by the shared migrator in one transaction; a check as it opens and watches while it runs; a copy that cannot be used is replaced within limits, after a control check that makes a database on disk and opens it again (ADR 0024), and the member is told, with Repair. Nothing waits on the device, so nothing is lost that the server does not hold (ADR 0022). Tested locally, on PGlite and PostgreSQL 16 and in Chromium on both builds; on Windows, the unit tests and the lifecycle's specs in Playwright's Chromium (runs 48730525376 and 48780772937, before the control check on disk; with it, every case at `145345f`, case 7 within its two bounds, run 48846063970, and at `7bf171c`, before those bounds, every case but case 7, whose replacement took 47.7 s against its single 30 s bound, run 48864002641), and the release build making and opening its copy in WebView2, inside an MSIX package too (runs 48730525376, 48732944342, 48732136431, 48780772937 and 48864002641). Damage, a full disk and Repair have not been seen in WebView2, where the control check has not run either. On the Windows runner, with Defender's real-time protection off, a replacement takes about 45 s (§8, phase 13).
- **Window and shell** (done, ADR 0016).
  - The window is built hidden on the theme's background and shown by the first page load, with the native title bar and the product's name kept. Its first frame shows no member data; ADR 0022's outline of the page, and member data held back until the server has answered, come with phase 8.
  - Size and position remembered natively, with a minimum of 768×520 (Q5, `docs/RESPONSIVE.md`, "Desktop window"). One instance: a second launch brings the first forward.
  - The web view never leaves the app's origin: https links open in the system browser from a native handler, new windows are denied, and everything else is refused. Release builds have no developer tools.
  - Tested on Windows (runs 48730525376, 48732944342, 48780772937 and 48864002641; for each refused address the native check saw the page stay and nothing sent, and `cargo test` holds the refusal itself), except: the system browser's opening, skipped there because it would start the runner's own browser; the dark title bar, and the developer tools' absence, which rests on the build's tests; and what needs real hardware (several monitors, snapping, the foreground itself). In run 48780772937 a navigation to an image address the allowlist accepts also left the page where it was, but the shell's image handler fetched the address. The handler now refuses it (ADR 0023; tested locally, and on Windows in runs 48809570850 and 48864002641, where the page stayed and the server saw no request; Images, below).
- **The router's failure paths and in-app links** (done, ADR 0016). A module that fails to load shows its error page at the new address and is never kept; caught errors are logged once, by their boundary, and the router's signals not at all; links to the app's own pages that ask for a new window open in the window. Tested locally in Chromium, and in Playwright's Chromium on the runner (runs 48730525376, 48780772937 and 48864002641); not yet in a shell: the native check has no check of them (§8, phase 15).
- **Images** (done, ADR 0014). Images from Data Dragon and the server's image routes come through the shell's image scheme and its disk cache, and the page's policy names no remote image host. Members' pictures come through two bearer routes and are kept per session, and moved out at sign-out and at another sign-in, even when the store cannot write (ADR 0023). A folder Windows still holds open after the retries stays until the next sign-in or sign-out (§8, phase 8). CommunityDragon's rank emblems and role icons are built and switched off until Riot confirms (D9, decided for now by ADR 0021), so their fallbacks show; the website's resource icons are in the build. Members' pictures in memory where the PC's encryption is not confirmed come with phase 8 (ADR 0021, D4). Tested locally, the native check's nine image checks in the release shell on WebKitGTK included (step 7s, at `36d7eee` and again at `eb0693c`); on Windows, the shell's image tests and its navigation policy's tests of the scheme under `cargo test` with MSVC (runs 48730525376, 48732944342, 48780772937 and 48864002641), and the images spec in Playwright's Chromium (runs 48730525376, 48780772937 and 48864002641). In WebView2, in the exit check (run 48780772937), eight of the nine image checks passed: the scheme reached its handler, with the bearer, the session's folder, the disk, the refusals and sign-out. `imageNavigation` failed: a navigation to an image address the allowlist accepts left the page where it was, but the shell's image handler fetched the address, which for a member's picture would carry the session's bearer. The fix is ADR 0023's: the handler refuses every request that does not show it is an image load, before it reads the address. It is tested locally, and on Windows: at the phase branch's head, `7bf171c` (run 48864002641), all nine image checks passed in WebView2, `imageNavigation` with no request to the server, as in runs 48809570850 and 48829656594 on the check refs before it, and `cargo test` passed in full, `tests/images.rs`'s 34 tests and the held-file clean-up test among them (`TESTING.md` §4).
- **Build-time settings** (done, ADR 0018). The desktop build holds no server value: the server's origin is one build setting that the shell and the page build share, and what the server's environment decides (the time zone, `NEXT_PUBLIC_UNIIVERSE_TIME_ZONE`, and the default Riot platform) reaches the device as the server's word, which the session and each pull are to carry (phases 8 and 9); until then the web's defaults apply. Tested locally; on Windows, the shell's tests of its server origin (`cargo test`, runs 48730525376, 48732944342, 48780772937 and 48864002641), and the time zone and copied account details specs in Playwright's Chromium (runs 48730525376, 48780772937 and 48864002641).
- **The minimum desktop version** (done, ADR 0018). The server answers 426 `outdated` to a desktop older than its minimum, on every desktop endpoint but sign-in, sign-out and the update check, and fails open; the shell hands the answer on unchanged and keeps the session. Tested locally; on Windows, the shell's part (`cargo test`, runs 48730525376, 48732944342, 48780772937 and 48864002641), its User-Agent, which the gate reads, on every request of both shells (runs 48732944342, 48780772937 and 48864002641), and in WebView2 the 426 reaching the page in both shells with the session kept (`outdated`, runs 48780772937 and 48864002641). It reaches production only with D8, and each raise is the owner's (AW3, phase 16).
- **The desktop workflow** (done, D5): `.github/workflows/desktop.yml`, on ready pull requests that touch the desktop or shared code, and by hand. On Linux the desktop's tests and the shell's Rust checks; on a Windows runner the MSVC builds of both shells, `cargo test` with the real Credential Manager, the browser specs, and the native check in both modes through Microsoft's Edge driver; by hand only, the package checks (MSIX, a standard user) and the BitLocker probe (D4), and that probe alone on a Windows 11 Arm runner (approved 12 Dec 2026 as optional; Windows x64 stays the primary target). So far it has run only by hand.

**Exit:**

- the release build passes the desktop suite and the native check;
- local schema upgrades and recovery from a damaged copy are tested;
- with D5, the shell's tests and native check pass on Windows.

The first is read as ADR 0015 says, a deviation the owner accepts at the release candidate (AW1): the release build passes its own spec, the release scan and the native check (on Windows, in its WebDriver build), and the suite runs on the test flavor, which parity proves is the release build plus its test inputs. The exit check ran on 11 Dec 2026 at `eb0693c`, and the fix stage's validation at `7bf171c`, the phase branch's head; `TESTING.md` §3 gives each criterion's evidence. The first is met, tested locally on Linux at `7bf171c`, and not on Windows: there the release project's tests, the scan and the release shell's native check passed (run 48864002641; `imageNavigation`, which failed at `eb0693c` in run 48780772937, among them), but of the suite on the test flavor the lifecycle spec's case 7 failed its 30 s bound, a cost of the control check on disk. With the side fixes, which split that bound into a start within 15 s and a replacement within a limit per platform (`1047795`, ADR 0024), every case passed on the Windows runner at `145345f`, whose code is the phase branch's with the side fixes, and both native checks too (run 48846063970), so the first is met there; the cost is phase 13's (§8). The second is met, tested locally, and on the Windows runner in Playwright's Chromium (run 48846063970; at `7bf171c` but for case 7's time); no native shell has yet upgraded, replaced or repaired a copy (§8, phase 15). The third is met on Windows at `7bf171c`, by hand (run 48864002641): `cargo test` in full (259 tests) and clippy with MSVC, and both native checks (test 25 of 25; release 45 passed and 4 skipped by design, of 49). Before it, it was met by hand only on earlier trees than the one phase 7 merges: the local copy's lane at `eaa5809`, with the native check in one mode (run 48730525376); the test shell's lane at `8f6d9c7`, before the local copy's lane and step 7s joined it (run 48732944342); and the phase branch at `ab732f2`, both lanes joined, before step 7s's checks (run 48767667744); at `eb0693c` (run 48780772937) the release shell's check failed `imageNavigation`, a defect of the shell that ADR 0023 fixed. That CI passed at `470f929`, the merged head, on both jobs (#398: CI run 48882168316, and Desktop run 48882168283, every case, `cargo test` (264) and both native checks passing on the Windows runner), so all three criteria are met in CI, and phase 7 merged into `uniiverse-2.0` on 11 Dec 2026.

### Phase 8: authentication and secure local storage

- **Server.**
  - `POST /api/desktop/session` (sign-in) and `POST /api/desktop/session/end` (sign-out), with the web's own checks and throttle.
  - The bearer check in the shared guards.
  - An additive migration: a nullable column marking desktop sessions.
  - The lifetime the owner chooses (D1), and the signed-in devices list if the owner chooses option B.
- **Desktop.**
  - The sign-in screen: the web's own page, submitting through the native command.
  - The session snapshot.
  - Sign-out deletes the copy, and never waits on the network (ADR 0022).
  - A different member signing in on the device deletes the previous copy first.
  - After expiry the copy stays on disk, hidden, as a cache for the same member's next sign-in, for at most 30 days (ADR 0022).
  - The start shows member data only after the server's answer (ADR 0022):
    - the shell sends the session check as the app starts;
    - the window shows a frame with no member data, its outline chosen from a stored route pattern with no ids;
    - start rows 10–14 wait for the check's 200 and decide from the fresh answer;
    - without an answer, the start shows `connectionNeeded`, with no member data, automatic retries and **Sign out on this PC**;
    - from phase 9, the start also waits for an applied pull.
- **At rest** (ADR 0019, D4, with ADR 0021):
  - member data written to a PC's disk only where its encryption is confirmed, and kept in memory elsewhere, with the advice on turning device encryption on;
  - WebView2's general autofill off;
  - `players.notes` out of the copy;
  - sign-out as phase 8's design builds it: the session record taken natively and its token kept only until the server ends the session; the member's web folder deleted at the restart that follows; the private pictures emptied;
  - a server answer that tells a disabled or deleted account from an expired session, with the copy deleted on it;
  - a decision on WebView2's custom crash reporting;
  - a Windows test of what sign-out leaves.
- **Security review:** several reviewers (`CLAUDE.md` §8).

**Exit:**

- server tests on PostgreSQL 16: successful and refused sign-ins, the throttle, inactive accounts, temporary passwords, unfinished setup, bearer refusal (expired, revoked, deactivated, malformed), and revocation on a password change;
- the native check runs against the real endpoints on a local server;
- the start shows no member data before the session check's 200, and a start without the server shows `connectionNeeded` with no member text in the page (ADR 0022);
- the reviewers' findings are fixed, each with a regression test.

### Phase 9: synchronisation infrastructure

All of `SYNC.md` §14:

- the six undecided tables and the column review, the on-demand tables' included;
- the change capture on the on-demand tables and the cache's invalidation (ADR 0011), with the end-to-end erasure test;
- the migration with its grants block;
- the start, snapshot and pull endpoints, with the idle fast path, request limits and the database identity;
- version handling;
- log pruning;
- the shared module (phase 6).

The client side:

- the sync status model: last caught up, running, failed and retry, plus the connection state (the time of the last applied pull, the kind of the last failure and the time of the next attempt), with the age held by the shell for every window (ADR 0022);
- the start gate: the page mounted only after the session check's 200 and a pull applied up to the first pull's horizon, and the same gate when the lock lifts (ADR 0022);
- the adaptive cadence, never more than 8 minutes between pulls while a window is visible;
- retries with backoff;
- recovery after a long absence: a fresh snapshot when the copy is older than the change log.

**From D4** (ADR 0019):

- the copy compacted or rebuilt after a narrowing and after a pull that carries an erasure, with a test that the removed values are gone from its files;
- teammates' usernames out of members' copies;
- the change log's retention, set as a cache policy (ADR 0022);
- a copy hidden longer than 30 days, or longer than the retention if that is shorter, deleted at the next start, from a last-use time the app records.

**From ADR 0022:**

- the session check before the protocol checks, in the endpoints' order;
- the server's pace and every `wait` capped at 480 s for a visible window;
- on a PC whose encryption is not confirmed, the copy in memory, with a full sync for every loss of it, under a limit of its own, and a daily count of full syncs against the number of such PCs the egress allows;
- the share of pulls that land cold, measured at 180 s and at 480 s;
- the start, and the return after 10 minutes, measured warm and cold.

**Exit:**

- protocol, catalogue and endpoint tests pass on PostgreSQL 16;
- a desktop syncs end to end against a local server;
- each endpoint's CPU and egress are measured against ADR 0009: locally first, and deployed with D7;
- the start gate, the age reset only by applied pulls, and the lifting of the lock are tested with rights narrowed and a teammate erased while the copy was hidden or locked: no removed row ever shows (ADR 0022);
- several reviewers (permissions, data integrity) have read it.

### Phase 10: existing feature integration

Every row of `FEATURE_PARITY.md` gets its desktop implementation:

- writes through the action RPC, each marked a read or a write; a write that cannot reach the server is refused, with the input kept (ADR 0022);
- guards for consequential writes, in the shared actions for both clients: each lineup change carries the slot's expected player, and each write marked † gets a guard where it needs one, with a regression test (ADR 0022);
- on-demand reads, cached;
- desktop counterparts for the API routes (images, view mode, sign-out, freshness, brand upload);
- a server status snapshot for Admin System Health and Data & Integrations;
- no background jobs on the device: the server runs them.

**Exit:** no gap row remains, unless the owner accepts it; each row's desktop test passes.

### Phase 11: UI and UX parity

- **Visual parity.** Web and desktop screenshots of each page are compared at the same window size.
- **Desktop adaptations**, designed in the shared design system:
  - the sync status, and the freshness and connection indicators;
  - keyboard navigation;
  - scaling at 100, 125, 150 and 200%;
  - resizing against the one-screen pages;
  - the taskbar jump list: the installed web app's four shortcuts (My Profile, Team, Champions, Resources). It is a new native power, with its own permission, test and record (ADR 0019, Q3; `CLAUDE.md` §9).
- **Refinements** toward the directive's "premium" feel go into the shared system, which both clients get. They are reviewed with screenshots, and approved design decisions are kept (directive §13).
- **Accessibility:** axe on the desktop's pages.

**Exit:** the visual parity and accessibility suites pass, and the scaling checks pass on Windows.

### Phase 12: connectivity and failure handling

The desktop requires an internet connection; its copy serves speed (ADR 0022).

- **The connection rule.**
  - Member data shows only after the server's answer and an applied pull at start, and only while the last applied pull is less than 10 minutes old.
  - Within those 10 minutes a member can move between pages, under a banner that says since when the copy has not been brought up to date and when the next attempt runs.
  - At 10 minutes every window is locked: the page is hidden but kept, behind a lock screen with no member data, until a pull applies. Each page then renders again under its own access check.
  - The shell hides the web view on minimise, on a locked Windows session and on suspend, and checks the age before showing it again.
- **Messages that say only what the app knows:**
  - no connection, with a captive portal's hint, or a hint about the PC's date and time when a certificate is refused for its dates;
  - no answer in time;
  - an answer that is not the server's;
  - a server that answers while its pulls are refused;
  - a server being updated.

  The action call's own errors are never shown as a lost connection.
- **Writes.** A write that cannot reach the server is refused at once, with its input kept and a way to try again. Nothing is queued. The action call's call id, run at most once by the endpoint, makes trying again safe after an answer that never came (ADR 0012).
- **On-demand data** not on the device: without a connection, the page says it needs one.
- **Recovery:** after a long absence (a fresh snapshot), an interrupted sync, the app ended during a write, and a damaged copy.
- **Every failure mode the directive lists** (§14) has a test: a slow, missing or intermittent connection; Riot or database outages; an interrupted sync; an expired session; the app ended during a write; a failed update; a damaged copy.
- **On the Windows runner, by simulation:**
  - the shell's clocks injected, and `Set-Date`;
  - a synthetic suspend and resume;
  - a Windows Firewall rule for a lost connection;
  - a hosts entry and a local server with an untrusted certificate, for a captive portal;
  - a local server answering 503 or HTML, for an outage;
  - two windows;
  - a document reload;
  - a visible window without focus for 30 minutes.

  Real sleep and a real Wi-Fi drop are the owner's checks, at phases 18 and 19.

**Exit:** the connectivity and failure suite of `TESTING.md` passes, with its Windows cases run on the runner by simulation.

### Phase 13: performance optimisation

Meet the targets of `PERFORMANCE.md` on the Windows reference machine, with the levers P2 measured:

- fewer queries a page;
- caching across navigations, invalidated by sync;
- no query waterfalls.

**Exit:** the targets are met; otherwise each miss is measured, explained and accepted by the owner.

### Phase 14: security review

Runs as part of M4 (§3, "How the remaining phases run").

- **A threat model of the desktop:** the commands, the token, the copy, the updater, the sync scope, the action RPC, the security policy, navigation.
- **Several independent reviewers** of authentication, the sync scope, the RPC and the updater.
- **An exposure audit** of the public repository's history, its Actions logs and the built package (the release bundle and its MSIX), for secrets and personal data, reported as counts only. GitHub's secret scanning and push protection are already on (`SECURITY.md`).
- **Dependency audits:** `pnpm audit` and `cargo audit`.
- **A scan of the release build** for server variable names and values, source maps, the demo database and test hooks.

**Exit:** no critical or high finding open; the rest tracked here.

### Phase 15: comprehensive automated testing

Each phase adds its categories as it is built; M4 runs the whole matrix (§3).

`TESTING.md`'s matrix is complete:

- every category of the directive's §18 has its suite, at its required level;
- the desktop workflow, parity, visual, accessibility, performance, installer and update tests run in CI.

**Exit:** everything passes on the release candidate's commit.

### Phase 16: installation and update infrastructure

The route is the Microsoft Store with a private audience (D2, ADR 0021). If the packaging check or the first certification fails, the signed-installer route (code signing, the update key A5, hosting D3 and a release workflow) comes back to the owner.

- The MSIX package: its identity and publisher from the owner's registration, as build settings (Q4); and its submission, with the private audience and the certification account's notes for Microsoft's testers (ADR 0021).
- Icons, the Start menu, uninstalling, and keeping local data across upgrades (the fixed origin). What uninstalling leaves under MSIX is checked on Windows (D4, addition 7); an update never deletes the app's data.
- Versions, how a Store update reaches members, and the rollback procedure: a fixed, higher version through the Store, and the server's rollback (D8).
- The minimum desktop version (ADR 0018). `RELEASING.md` states the rule: the minimum is raised only after a release at or above it is published and offered through the Store, and each raise is a production deployment that needs the owner's approval (AW3); the first minimum is approved with D8.
- The Tauri updater stays in the code, switched off in Store builds, with a test that holds it off.
- New documents: `docs/2.0/INSTALL.md` (installing from the Store) and `docs/2.0/RELEASING.md` (submitting a release and rolling back).

**Exit:** installing, upgrading with data kept and uninstalling are tested on a Windows runner, with a package signed by a throwaway certificate trusted only there; on real hardware at phase 18, after D8 and the first certification (D7).

### Phase 17: independent quality review

Runs with phase 14 as M4 (§3).

Reviewers read the whole 2.0 change against `main`: correctness, security, parity, and whether the documents match the code.

**Exit:** no critical or high finding open.

### Phase 18: private release candidate

1. The owner's approvals: D8, after A2 and a fresh backup that passes; A6; the privacy notice's desktop paragraph (Q1a); and every deviation from an exit of phases 6–17 (release checklist item 1), among them D7's moved tests, which the owner accepted on 11 Dec 2026, and AW1. Release checklist item 8 is met by the local harness's figures and the controlled measuring run listed in D8's request (D7).
2. The server additions merge to `main` in batches under the deploy budget, with the Vercel install filter and ignore-script change (ADR 0001).
3. The Production check passes; `auth-audit` runs after the migration.
4. The Store package passes Microsoft's certification and is published to the private audience (D2).
5. The consolidated handover report (directive §21) is written.

**Exit:** the owner can install the release candidate.

### Phase 19: owner acceptance testing

The owner's checklist: install, sign in, lose and regain the connection, sleep and wake the PC, two devices in step, the website beside it, and an update from one candidate to the next. Defects are fixed in a new candidate.

**Exit:** the owner accepts.

### Phase 20: final release preparation

- `CLAUDE.md` updated for the final architecture.
- The documents match the implementation.
- The release notes, the release and rollback plan, and the desktop section of `docs/RIOT_COMPLIANCE.md`.

**Exit:** the owner approves the final release.

## 4. How the work proceeds

- **All 2.0 work is on `uniiverse-2.0`**, or short-lived topic branches off it (ADR 0001; `PRESERVATION.md` §6). `main` is merged into it when 1.0 moves; it is never rebased.
- **Commits.** A commit after each finished step, saying what is done and what is next. The branch is pushed at the end of each turn.
- **Testing before push.** Targeted tests locally, as `CLAUDE.md` §2 describes, plus the desktop's own:
  - `pnpm --dir apps/desktop test:e2e`;
  - `cargo test`, `clippy` and `fmt` in `apps/desktop/src-tauri`;
  - the native check.
- **Full CI on 2.0 work.** A ready pull request into `uniiverse-2.0` runs the web's full CI: its `pull_request` trigger has no branch filter. D6 was approved on 11 Dec 2026 (ADR 0020): topic branches go through such pull requests and merge into `uniiverse-2.0` once every required check has passed, their review is settled and they are up to date with it, since a push to that branch runs no CI. Never into `main`.
- **Reviews** follow ADR 0020: depth scaled to risk, with the highest standard for authentication, permissions, privacy, Riot compliance, synchronisation, data integrity, migrations, signing, update security and production infrastructure, and the full regression suite with a comprehensive review at each milestone (§3).
- **This plan is updated** with each phase: its status, the decisions, the found items and the log.

## 5. The owner's decisions and actions

Since 10 Dec 2026 they are in one list: [`DECISION_REGISTER.md`](DECISION_REGISTER.md). It holds D1–D9, A1–A7, Q1–Q5 and the questions that arose in phase 7, each with its recommendation, reasons, consequences, and whether it needs the owner. The decisions taken under the owner's delegation of 9 Dec 2026 are in [ADR 0019](decisions/0019-decisions-under-delegation.md), and the owner's own decisions of 11 Dec 2026 in [ADR 0021](decisions/0021-owner-decisions-11-december.md). The register replaces the tables that were here, and corrects some of their entries; git history keeps the old tables.

Phase 7's build follows two of them: CommunityDragon's art (D9) is built and switched off until Riot confirms, as the owner decided for now (ADR 0021), so its fallbacks ship; and the window's minimum size (Q5) is 768 × 520, which needs nothing from the owner.

Work continues on everything a decision does not block.

1.0's own owner checklist (`docs/OWNER_ACTIONS.md`) stays separate and unchanged.

## 6. Release checklist

**Before the private release candidate is given to anyone:**

1. Every exit criterion of phases 6–17 is met, or its deviation is accepted by the owner and recorded here.
2. `FEATURE_PARITY.md`: no gap row, and the parity tests pass.
3. The security review has no critical or high finding open.
4. `TESTING.md`: every category is at its required level, including the shell and the Store package "tested on Windows", and installing and updating from the Store "tested on real hardware".
5. The release build holds no server variable name or value (`RIOT_API_KEY` among them), no source maps, no demo database and no test hooks; its security policy is the committed one.
6. The Store package has passed certification, with its audience set to Private (D2); Riot's registration is updated (A6); and the privacy notice's desktop paragraph (Q1a) is approved by the owner and live on production.
7. The server additions are on production: A2; a fresh backup run that passes; D8; batches within the deploy budget; the Production check passing; `auth-audit` after the migration. For this candidate and every later one, production already holds every migration and sync catalogue change the build carries (`SYNC.md` §14).
8. The endpoints' measured Active CPU and egress are recorded against ADR 0009: the local harness's figures and the controlled measuring run on production (D7).
9. The handover report is written.

**Before the final release:** the owner's acceptance (phase 19), the documents matching the implementation, `CLAUDE.md` updated, and a rehearsed rollback: a fixed, higher version through the Store, and the server's rollback (D8).

## 7. Risks

| Risk | Mitigation |
|---|---|
| **Desktop pulls and cold starts exhaust Vercel's Active CPU** (it ran out on 8 Nov 2026) | Adaptive cadence and an idle fast path (`SYNC.md` §12); a small sync bundle; measured before release (D7) and in the owner's Usage readings after. Then a slower cadence; a paid plan only by the owner's choice (ADR 0009). For a visible window the pace stops at 8 minutes, because member data is hidden 10 minutes after the last applied pull. A slower pace saves CPU only while pulls stay warm (ADR 0022). |
| **First syncs and fresh snapshots exceed Supabase egress** (5 GB a month) | 2.5–4 MB per device; Tier C on demand and kept; images never from Supabase Storage; a hidden copy kept for its member's next sign-in, so a daily sign-in pulls only the changes (ADR 0022). A PC whose encryption is not confirmed syncs in full each time it loses its in-memory copy. Those syncs get a limit of their own and a daily count, and the owner is told when more such PCs run than the egress allows (ADR 0022, decision 6). |
| **The desktop stops when the server cannot be reached** (an outage, or a Vercel pause; ADR 0022) | As for the website: the Usage readings and the paid-plan threshold (ADR 0009). The lock screen says why. Nothing is lost, because nothing waits on the device. |
| **Retries during a database outage use Vercel's memory allowance** (each can wait 15 s at 2 GB; exceeding the allowance pauses the deployment) | After 10 minutes the desktop's attempts fall to one every 5 minutes: about 2.0 GB-hours in the first hour for 11 windows, then 1.1 an hour, against about 12 a day (`docs/HOSTING_USAGE.md`, 11 Dec 2026). The website's own polls have the same exposure. |
| **WebView2 behaves differently from the Chromium measured** (storage, speed) | Windows checks from phase 7 (D5), real hardware before the candidate. |
| **PGlite's maturity**, and its engine (PostgreSQL 19) differing from production's (16) | The database tests run on both engines; versions pinned; a damaged copy is rebuilt from a snapshot. |
| **The renderer falls behind Next.js** after an upgrade | The desktop suite runs on shared-code changes; a Next.js upgrade waits for it to pass. |
| **The Store's registration and certification take days** (an identity check; up to three business days per certification) | Registration asked for now; the first submission at phase 18, after D8; the owner accepted certification's lead time (ADR 0021); nothing unsigned goes to anyone's machine. |
| **Riot's audit takes time** or asks for changes | A6 started early. |
| **The Store route fails** (the packaging check, or certification asks for consent steps or for players' details to be left out) | Found early by the free packaging check; certification's answers come back to the owner; the signed-installer route stays documented (D2), and nothing is bought without approval. |
| **A replication bug puts data on a device that its member may not see** | The catalogue test, oracle comparisons, mutation checks, several reviewers; the server scopes every request (ADR 0005). |
| **The app slows as history accumulates** | Retention (current season by default), indexes, Tier C on demand; tests at several times production's volume (phase 13). |
| **Scope grows under "premium"** | Design changes go through the shared system with screenshots, and approved decisions are kept (ADR 0010). |

## 8. Found and tracked

Items found and not yet fixed, with the phase that owns each.

| Item | Phase |
|---|---|
| The server's word on Riot (whether it holds a key; the public Riot data switch) reaches the device only once the session and each sync carry it. Until then the desktop says that Riot data is not available and offers no Refresh or rank checks (`apps/desktop/src/platform/server-facts.ts`), while the link form stays, as on the web: its action runs on the server, which may link the account while the notice says it cannot | 8, 9 |
| Admin → Data on the desktop: a member is turned away as from Admin Mode's other pages, and the administrator gets Admin Mode's error page ("Server only until phase 10"), since the jobs it lists run only on the server (`apps/desktop/src/platform/jobs.ts`). It needs the server's snapshot of them | 10 |
| The one-screen layout needs a window of at least 1280×656 (a fine pointer, 80rem × 41rem). A maximised window on 1920×1080 at 150% is about 1280×649 (estimated, `docs/RESPONSIVE.md`, "Desktop window"), so it gets the flowing layouts; whether the threshold should admit it is a web change for the owner (Q5) | 11 |
| CommunityDragon's rank emblems and role icons are built in the shell and switched off (a size cap of 0) until Riot confirms that the desktop may keep copies (D9, ADR 0021); their fallbacks show. Turning them on needs the owner's word, its own security review, a check on Windows that the role icons show, and AW6's reach widened to those 15 files | When Riot answers (A6) |
| The time zone and the default Riot platform reach the desktop as the server's facts (ADR 0018), which the session and each pull are to carry; until then the desktop uses the web's defaults (Sydney, `oc1`) | 8, 9 |
| A session's folder of members' pictures that something holds open past the clean-up's three tries (50, 100 and 200 ms), such as an antivirus or the indexer on Windows, stays in `v1/private` until the next sign-in or sign-out. It is never served to another session. `trash` is emptied once, in the background, with no second try, and the next start's first-use scan empties what is left. The count of folders left reaches only a development build's note: the commands ignore it (ADR 0023, M1-NAT-1). Phase 8 decides how the shell tries again later (at the next start, or after a delay), and what the member or a log is told, counts only. The Windows held-file test (`cargo test`, cfg(windows)) passed on the Windows runner (run 48809570850, and at the phase branch's head, `7bf171c`, run 48864002641): a holder that lets go within the delays, and one reported while it holds | 8 |
| A rebuild's cost on Windows. The control check makes a database on disk at every rebuild, opens it again and removes it (ADR 0024, M1-LC-1): about 3,000 pool files made and removed on top of the copy's own. In Node and in Playwright's Chromium on Linux it adds about 4 s to a rebuild: the lifecycle spec's case 7, two rebuilds, took 30.3 s in all against 22.0 s before (33.4 s at `7bf171c`). On the Windows runner, in Playwright's Chromium on NTFS, the spec's cases that run it took 1.5 to 1.8 times as long as before (ADR 0024); case 7's first replacement took 47.7 s from the start to the notice, and 46.5 s on its retry (run 48864002641 at `7bf171c`; 47.1 s and 47.2 s at `14ebb81`, run 48829656594), past the single 30 s bound it then had, and its two replacements about 45 s each from the replacing stage to the notice under the two bounds that replaced it (run 48846063970 at `145345f`), on the test flavor. In the ready pull request's CI they took 37.5 s each, and the test flavor's boot record gives the parts: the control check 24.3 s and 23.5 s, the removal 1.3 s and 1.4 s, the new copy 11.9 s and 12.4 s; on Linux 6.7 s and 6.8 s, the control check 4.6 s and 4.8 s of them (run 48882168283 at `470f929`). Defender's real-time protection was off during those specs, as the runner image leaves it until A7 turns it on, so a rebuild under real-time protection is not measured and may well be slower. The Windows job took 64.9 and 67.6 of its 100 minutes without the package checks (runs 48846063970, and 48829656594 with one retry of case 7), and 69.5 with them (run 48864002641, case 7 retried); a pull request's run took 60.4 (run 48882168283). Case 6, on the release build, found the copy and its seal alone after the restart, so on Windows too the control check's directory went with the start that made it. Case 7 now allows a replacement 75 s on Windows, a tripwire about 1.6 times its slowest sample, and 30 s on Linux (`1047795`). **Target:** a replacement within 30 s on the reference machine (`PERFORMANCE.md` §4), or a measured miss the owner accepts (phase 13's exit). **Brought forward** if the Windows job passes 85 minutes, or a Windows run logs a replacement over 60 s. **Constraints:** the control's pool stays the copy's, since a smaller control pool would pass where the copy fails (M1-LC-1's defect); a smaller pool for both must hold every file the migrations make in their one transaction, with room for later ones (P2: a 1,000-handle pool failed at 1,271 files); keeping the control's database as the new copy fits the release flavor only (the test flavor's copy comes from its seed), and needs a tested way to move an OPFS directory in WebView2 (ADR 0024's Alternatives). **First step:** done on the runner: the test flavor's boot record gives the control check's, the removal's and the creation's times, and case 7 logs them (`f343c05`); the control check is about two-thirds of a replacement on both platforms (above). Next, the same on the reference machine, with real-time protection on | 13 |
| The account guard without the identity cookie (`src/components/account-guard.tsx`) | 8 |
| The desktop's session snapshot is set once, as the app starts (`apps/desktop/src/platform/start.ts`), from the flavor's start inputs: to nobody in the release build (`apps/desktop/src/platform/start-inputs.ts`), and in the test flavor from the local demo database, for the account `?as=` names or else the local owner (`apps/desktop/src/testing/start-inputs.ts`). Nothing refreshes or clears it. It must be the server's: sent at sign-in, refreshed with each sync, cleared at sign-out or when the server refuses the session. The copy cannot supply it: it omits custom capabilities, access groups, presets and `must_change_password` (`apps/desktop/src/platform/session-state.ts`) | 8, 9 |
| Every desktop endpoint on the shared bearer prelude (`runDesktopSessionCall`, `src/server/desktop/session-call.ts`), namely the action call and the two members' picture routes, accepts any session's token as a bearer until desktop sessions are marked (ADR 0006's column and token prefix): `tests/db/desktop-images.test.ts` opens both picture routes with tokens from `createSession`, which marks nothing. Phase 8's marking goes in the prelude, and its test sends a browser session's token to all three endpoints and expects 401 from each | 8 |
| `changeOwnPasswordAction` checks the current password with no attempt limit, on the web too; the action call is a second way to reach it (ADR 0012's review) | 8 |
| Tauri's transport can send a command twice (its custom protocol falls back to `postMessage`), and an action call would then run twice: a call id that the endpoint runs at most once (ADR 0012). Sign-in's half closes in phase 8; the action call's half is failure handling (ADR 0022) | 8, 12 |
| Inside `unstable_cache`, a desktop request's session would resolve where a web request's `cookies()` throws. No cached callback reads the session today; a guard should make that impossible (ADR 0012's review). Likewise React's `cache()` keys `getAuthState` by its database alone, so `runAsDesktopRequest` must never run inside a browser request's render or action, where it could return the cookie's cached session; its one caller today is the shared prelude (`runDesktopSessionCall`, `src/server/desktop/session-call.ts`), which only route handlers call: the action call's and the two members' picture routes' (phase 6's guard review; the picture routes since phase 7) | 8 |
| The sign-in form calls `loginAction`, which the desktop does not run (`NOT_ON_DESKTOP`): it must submit through the shell's `sign_in` | 8 |
| After a write, the desktop renders the page again from its copy before a pull has brought the write in; the sync client waits for the answer's cursor first | 9 |
| The action call's answers are not streamed, and Vercel caps an unstreamed answer at 4.5 MB; no action's answer size is measured | 9 |
| Kept on-demand data must be dropped when the server changes it (ADR 0011) | 9 |
| Storing what the server sent must clear the read path's in-memory caches (`cachedFor` in `src/server/observability/cache.ts`, and the modules registered with `registerLocalCache`): after each apply, after emptying the copy (a resync, `clearCopy`) and at sign-out. Otherwise a page shows rows older than its copy, and a team cached before the copy was emptied hides "not synced" (ADR 0013's review) | 9 |
| The lineup tables reach only members who may see the Team page (`src/sync/catalogue.ts`), but the web shows lineup roles on the Players directory, profile headers and Leaderboards to members who may see players or teammates' statistics. Their copy holds no lineup, so the device shows none there | 9 |
| Before its first pull the copy holds no team, and a member page fails with "The team has not been synced to this device yet." (`getOrCreateTeam`): the client must show the first sync's progress instead of pages until it is done | 9 |
| The sync's status must record when the copy last caught up (`SyncReport.complete`), saved with the sync state, so a restart does not show the copy as current (`SYNC.md` §11) | 9 |
| The desktop's sync store must take a lock per copy that holds across its windows (`SyncStateStore.exclusive`, with `navigator.locks`); the tests' store chains runs in one process (`SYNC.md` §7) | 9 |
| Version skew between installed desktops and the server, for the sync (`SYNC.md` §14): a desktop ahead of production's schema or catalogue can stop syncing (the rule that production goes first, and a schema-level check); a desktop that updates past a server migration keeps new columns empty and never reads a newly replicated table's earlier rows (resync or re-read after a local migration); when a table's key moves to other columns, deletes match nothing on older and updated desktops alike (a protocol change: older desktops turned away, every copy resynced), and the report counts them as deleted | 9, 16 |
| The server sends every live column its running catalogue does not omit, so after a rollback below a release that omits a new column, that column reaches devices: the server must send only the columns its build knows, and the client leave out its own catalogue's omitted columns (privacy; `SYNC.md` §14) | 9, 14 |
| Desktop use starts no server refresh, unlike a web visit (`runTickIfDue`); whether the desktop's endpoints should | 9 |
| The shell's refresh state reads `data_refresh_status`, which no device holds; it must come from the sync | 9 |
| `/public/leaderboards` follows the server's public Riot data switch, which reaches the device with the session and each sync; until then it is not found there | 9, 10 |
| Admin Previews use frames, which the desktop's policy refuses (`frame-src 'none'`); proposal: render them in place | 10 |
| The brand images' chunks go to `/api/branding/upload`, which the desktop cannot reach: they need a desktop endpoint (ADR 0012) | 10 |
| A component that does not catch a failed action leaves its message unshown (`src/components/matches/bookmark-button.tsx`), and on a desktop a write refused without a connection, and no-answer, are routine: a desktop-wide fallback for `DesktopActionError` (ADR 0012) | 10 |
| Installed desktops and the server update separately: a change to a catalogued action's name or shapes keeps the old one until the desktops in use have updated (ADR 0012). The server's minimum version is built (ADR 0018); still to come: the sync pausing for an outdated desktop (9), `RELEASING.md`'s rule for raising it (16), and the gate on production (18, D8) | 9, 16, 18 |
| `matchup_notes` and `player_tags` are read by nothing but listed as undecided in the catalogue | 9 |
| Narrowing the catalogue does not reach copies already made. A table taken out of the replicated list stays in the copy even after `clearCopy`; a column later omitted keeps its value until a resync; and the client never sends or checks the protocol number, so an older client keeps what a newer server stops sending, and one whose catalogue lists a table the server dropped never completes a sync. Proposal: a digest of the catalogue in start and pull, kept in the sync state, with a resync when it changes; a resync and sign-out that empty every table, or recreate the database; a test that narrows the catalogue between two syncs (phase 6's sync review). The digest is to be taken from the copy's own migrated columns, and a local migration's report (`applied`) names the replicated tables to resync before they show as current (ADR 0017) | 9 |
| Retention keys `rank_snapshots` on `captured_at`, so the reading in effect when the window starts, even an idle account's current one, is pruned and never sent, while the web's ladder change and LP figures read it (`src/server/accounts/rank-history.ts`, `match-lp.ts`). The protocol test's oracle repeats the same rule. Keep readings by when they are in effect, and write the oracle from the readers' rule (phase 6's sync review) | 9 |
| Retention: widening the window is not recorded (the sync state does not keep it), so rows pruned earlier are not read again. If the change capture becomes a migration, the copy gets its triggers too, and `pruneRetention`, which runs with the copy's triggers on, would fire them into the copy's own `sync_log` (phase 6's sync review) | 9 |
| A session the server refuses keeps its copy: the protocol has no answer that empties it. D4 decides that an expired session only hides the copy and a disabled or deleted account loses it at the next contact, for which phase 8 adds an answer (ADR 0019). `clearCopy` leaves the saved sync state, so sign-out must also save none (phase 6's sync review). With ADR 0022, every start asks the server and applies a pull before anything shows. | 8, 9 |
| The release build holds no demo database, source maps or test hooks, and every release build's scan refuses them (ADR 0015). The build that ships is still to pass the scan's `--strict` mode and its check of the Windows executable (`--binary`) | 14, 18 |
| The security policy header is 1,191 bytes, with the scripts grouped into 15 files (the budget: 2,048 bytes and 24 files; ADR 0015). What the grouping costs the first page's load in WebView2 is not measured | 13 |
| Server variable names left in the release build: 11 modules, each allowed by the release scan's DEFERRED list with the phase or owner's question that removes it (phase 8: 1; phase 10: 6; Q3: 4). The Riot client and the jobs are out of the build, and no key or other value is in it. `--strict`, which allows none, is required from phase 14's review; guidance text that must stay past it is the owner's (AW2) | 8, 10, 14 |
| The router's timing probe sits after the page, so it never mounts when a layout leaves its page out (My Profile without a player profile) or a page is not found: those navigations record no time on screen | 13 |
| The Store package: an MSIX package of the release build installs and starts with its identity, WebView2, its data folders and Credential Manager working, and a standard user installs, runs and removes it with Defender on (runs 48732136431 and 48780772937, by hand). Not yet: SmartScreen (the runner's package is unsigned and carries no Mark of the Web) and the Store's certification | 16, 18 |
| Six tables are undecided in the sync catalogue; the column review is open | 9 |
| The multikill champion rates are one `app_settings` row (`multikill-champion-rates`), and `app_settings` is undecided: until that row is replicated, the device's Leaderboards hold every game to its role's rate, and say so (ADR 0013's review) | 9 |
| Admin System Health and Data & Integrations read server internals | 10 |
| The API routes need desktop counterparts. Among them the mode switch (`/api/mode`): Admin Mode's layout sends a non-administrator there, and the desktop shows its "does not exist" page instead of Player Mode (`apps/desktop/e2e/guards.spec.ts`) | 10 |
| The audit for secrets and personal data: the repository's history, its Actions logs and the built package (the release bundle and its MSIX) | 14 |
| Two items of phase 7's second paths review (10 Dec 2026), tracked here since phase 7's exit review (M1-BLD-3). A `new URL()` that asks for `?inline` makes Vite inline that file as a data: URL whatever the inline limit, a swapped module's or a server action's source among them, and the build's swap and action steps do not see it (Vite reads the file outside the plugins' hooks): the release scan refuses such a data: URL in the release build (ADR 0026), but the test flavor is not scanned for it. And the end-of-build control reads each replacement as it is written, so a replacement written without its extension fails every build | 14 |
| Migration 0055's tag names an account, the owner's public handle, which the app's own pages also show, and the desktop's builds embed it: their migration rewrite leaves out the statements of 0009 and 0055, but keeps every tag (ADR 0026). The test flavor's copy comes from the web's demo image, whose ledger the web's migrator writes with the server's tags, and the copy's precheck holds every ledger to the build's tags, so a neutral tag would make the test flavor refuse its own copy (1 pending and 1 unknown). Renaming it takes the image's ledger, or the precheck, renaming it too. Until then a failure can still print it: a test that runs the web's list through the shared migrator (`start-address.test.ts`'s `beforeAll`, `migration-comments.test.ts`'s PGlite test) prints a failed migration's statement through the error's causes (Drizzle's "Failed query"), and on GitHub Actions its tag too, since Vitest's annotation adds the error's own properties (`StageError`'s `tag`; checked with Vitest 4.1.12 on a marked error); and Copy details shows a failed migration's tag under "Migration" | 14 |
| The action call's own line for an action that threw (`[desktop action] <name> failed`, `src/server/desktop/action-call.ts`) logs the action's error in full, as ADR 0012 says: a failed query inside an action logs the values it was given (drizzle's error carries its parameters), which can name a member or hold what the member wrote. Two more of its lines log the error in full (the fixes' review, M1-SRV-1-R1): a result the wire cannot carry (`returned what the wire cannot carry`), whose error names the result's keys, which could be ids, where ADR 0012 says that line logs the action's name with the digest; and a failure before the action, whose sources (the request's body, the module's import) carry no member data. Proposal: log all three as the prelude does, by the digest and `failureCode` alone. The prelude's lines log a failure by its code alone (ADR 0025) | 14 |
| Dependabot alert 14 (`minimatch`, development only) | 1.0 maintenance on `main`; merged into 2.0 |
| `tests/db/rank-audit-2027.test.ts` fails on PGlite now and then: under vitest's fake timers, PGlite's `now()` follows the faked clock. CI runs the database tests on PostgreSQL 16 only, where it passes | 1.0 maintenance on `main`; merged into 2.0 |
| 1.0 documents that disagree with the code: `docs/ARCHITECTURE.md` line 218 lists the installed app's shortcuts as Team Overview, My Profile, Matches and Leaderboards (the code: My Profile, Team, Champions, Resources); `STATUS.md` line 1216 says six Meta & Trends tables wait to be dropped (migration 0068 dropped them, as its line 328 says); the privacy notice's Resources sentence (Q1) | 1.0 maintenance on `main` |
| Linux development builds: no origin-private file system in WebKitGTK; the kernel keyring needs a login session | Not a target; recorded in `FEASIBILITY.md` |
| The start shows member data only after the server's answer and an applied pull (ADR 0022): the check sent at launch, the frame and its stored route pattern, and `connectionNeeded` with retries (8); the pull gate (9) | 8, 9 |
| The connection rule (ADR 0022): the age held by the shell and reset only by an applied pull (9); the banner, the lock in every window, hiding on minimise, session lock and suspend, and the runner's simulations (12) | 9, 12 |
| The catalogue's offline classes become read and write marks; `stores` stays, and `consequential` marks the writes that need a guard; `mayWrite`'s answer is unchanged for every action, held by a test (ADR 0022) | 10, or a small pull request before it |
| The lineup actions overwrite a slot whatever it holds now, except on the bench path (`src/server/repositories/team.ts`), on the website too: an expected-player guard, and a guard for each write marked † that needs one (ADR 0022) | 10 |
| The start's first pull and a return after 10 minutes are on members' paths: measured warm and cold locally, and with the network at phase 18 (ADR 0022) | 9, 18 |
| A PC whose encryption is not confirmed syncs in full each time it loses its copy: a limit of its own, a daily count, a prototype of PGlite in memory before its start target is set, and the owner told when more such PCs run than the egress allows (ADR 0022) | 9 |
| A hidden copy lasts at most 30 days, whatever retention the server sends (`HIDDEN_COPY_MAX_DAYS`, in the build; ADR 0022) | 8, 9 |
| A signed-out start of the release build goes from `/` to `/public`, which shows the router's alert ("Something went wrong while opening this page.") on the empty copy until a first sync; seen in WebView2 (runs 48730525376, 48732944342 and 48780772937) | 8 |
| On the Windows runner the window was shown 1.33–4.16 s into the process's life, in five runs (48693013089, 48730525376, 48732136431, 48732944342, 48780772937), against the 5 s fallback. ADR 0022's amendment keeps the show rule unless phase 8 measures it above 1 s median on Windows | 8 |
| Members' pictures are kept per session in phase 7. Phase 8 adds: the same member's folder kept across sign-ins, by the identity the sign-in answer carries; no member picture served once the session has expired; a document reload at sign-out and sign-in, whose check adds that no picture is drawn in the document the sign-out left (the reload happened) and that, with two members (A signs out, B signs in), B's documents never show A's picture; and a check that the session's folder in `v1/private` is a real folder, not a link (ADR 0014) | 8 |
| `server.rs` deletes the stored token on any 401, which can delete a newer token that a concurrent sign-in stored: it should delete it only while it is still the token that was sent | 8 |
| Whether production sets `NEXT_PUBLIC_UNIIVERSE_TIME_ZONE` or `RIOT_DEFAULT_PLATFORM` (the owner's information question): without an answer, phase 8's facts carry the server's own values. Production's image host is Data Dragon's default, read from its page policy on 11 Dec 2026 (the register's INFO and Q1b), so `DDRAGON_BASE_URL` names no other host there | 8 |
| Two desktop unit tests do slow work under vitest's 5 s default limit. `apps/desktop/scripts/build-shells.test.ts`'s "follows CARGO_TARGET_DIR, by cargo itself" runs cargo: 487 ms on the Windows runner in run 48924214429, 18.6 s in run 50452794601, where it alone failed the Windows job's unit test step (every other step passed). `apps/desktop/build/server-actions.test.ts`'s scan of the server actions (904 ms on the Windows runner in run 48924214429) passed 5 s once locally, on a busy machine. A limit of their own, as the tests that run PowerShell have, would settle both | 8, or a small pull request before it |
| The copy's opening check misses a truncated heap, and pages left stale by a power loss (PGlite runs with fsync off; ADR 0017's recorded limits). Phase 9 keeps the sync state inside the copy, so that it goes back with the data, and records per-table counts with each committed sync, compared at idle | 9, 13 |
| Closing the window runs no `beforeunload` guard, so unsaved card and profile edits may be lost silently (`src/components/players/customise-card.tsx`, `src/components/profile/use-profile-autosave.ts`; not verified) | 10 |
| The erasure records' export on the desktop: its notice shows before the file is saved, and a failed save still shows success. The Privacy page lists no erasure records there (they are not replicated), while Export downloads the server's. The export has run in Chromium (`files-and-clipboard.spec.ts`, E4a): tested locally, and on the Windows runner in Playwright's Chromium in run 48780772937 at `eb0693c` (run 48730525376, at `eaa5809`, came before E4a's test: its spec held only the copied account details), not from its page in WebView2; the page's download and the clipboard have passed in WebView2 (the native check's `download` and `clipboard`, run 48780772937) | 10 |
| The page error's message says the problem "has been logged", which on the desktop means only the window's console | 11 |
| Zoom keys (Ctrl with plus, minus or the mouse wheel) zoom the web view: whether the desktop keeps them | 11 |
| The focus indicator on primary buttons: once settled, a focused primary button's outline is 2px solid at offset 0 in the accent, the same colour as its fill, so focus shows as the button growing 2 px a side, with no separate ring. It is the website's style, unchanged in 2.0: `src/components/ui/button.tsx` and the base `:focus-visible` rule in `src/app/globals.css` are the same on `main`, `uniiverse-2.0` and the phase branch. Focus itself was right on the start screen's stops: "Try again" active with `:focus-visible` on all four stops probed, in 5 runs (phase 7's exit check at `eb0693c`, tested locally in Chromium, the stops drawn by a stand-in worker). Whether that is enough of an indicator is a design question for the owner, with this phase's accessibility checks | 11 |
| Reopening the app on the page the member last had open | 13 |
| The local copy: the opening check's cost at 300 MB, and whether to add the deep check (amcheck, 64–219 ms on the demo copy); a pool that grows while the disk is full can leave one query waiting; and PGlite stays pinned at 0.6.1, since the handle watch and the specs read its files, so an upgrade re-runs `copy-lifecycle.spec.ts` | 13 |
| Hardening not adopted in phase 7: a policy for the database worker itself (Tauri sets the policy on HTML only); and turning off WebView2's browser accelerator keys (F5 and Ctrl+R reload the app) and its default context menu, with a permission handler that denies everything, clipboard reading included, and decides automatic downloads explicitly | 14 |
| Every desktop spec is to assert that no `securitypolicyviolation` fires, now that the image scheme is in `img-src` | 15 |
| The router's failure paths and in-app links (ADR 0016) have run in Chromium only (locally and in Playwright's Chromium on the Windows runner, runs 48730525376 and 48780772937), not in a shell: the native check has no check of them | 15 |
| The local copy's damage, full-disk and Repair paths, an older copy's upgrade, and the control check on disk before a rebuild (ADR 0024) have run in Chromium only (on Linux and on the Windows runner), not in WebView2. Whether WebView2 refuses a real full disk's writes with `QuotaExceededError` is not seen: Chromium's `estimate()` does not show the DevTools quota override the specs use | 15 |
| The test harness's limits: on Windows the native check skips the system browser's three checks (watching for the browser's process could replace the stand-in); it cannot tell the first page load's show from another show before it; it ends process trees with `taskkill /T /F`; and `scripts/server-check.mjs` uses a fixed database name and runs on POSIX only | 15 |
| What uninstalling leaves (runs 48732136431 and 48780772937): removing the MSIX package leaves a session stored from inside it in Credential Manager; the NSIS installer's silent uninstall leaves the app's data folder (2,186 and 2,390 files), where the local copy and the image cache live | 16 |
| The icon's ICO has no 20, 30 and 40 px layers for 125–150% scaling; whether it needs them is seen on real hardware | 16 |
| A build without `UNIIVERSE_SERVER_ORIGIN` names the loopback server, `http://127.0.0.1:3000`: a distribution build must refuse it (the scan's `--binary` reports it) | 16 |
| `runnerImport`, which loads the web's build inputs into the desktop's Vite configuration, is experimental, and Vite 8.4 deprecates its loader; tsx's `tsImport` replaces it if an upgrade removes it | 16 |
| If the signed-installer route returns: the updater's requests carry its own User-Agent, not the shell's, and `app.restart()` after the updater could not be reached is untested on Windows | 16 |
| An update that makes every copy incompatible rebuilds each from a snapshot on the same day, against the egress budget (AW5) | 16 |
| The shell's requests follow Windows' proxy settings as well as the environment's: the updater turns on reqwest's `system-proxy` feature, which applies to every client in the build. Whether to keep it for the server's calls and the image scheme, and a check through a proxy that Windows' settings name: on the runner the shell's fetches took `HTTPS_PROXY` (run 48780772937), and whether WebView2 follows Windows' settings is not shown | 16 |
| The desktop's server additions of phase 7, the two members' picture routes and the minimum version's gate in `src/proxy.ts`, reach production only with D8 | 18 |
| `docs/RIOT_COMPLIANCE.md`'s desktop section is to describe the per-device image cache | 20 |
| The web's `checkResourceUrl` accepts `localhost.`, `printer.local.` and `intranet.`, which the shell refuses (ADR 0016) | 1.0 maintenance on `main` |
| A 36-character id that is not a UUID fails in the database (`22P02`). The website's members' picture routes, player-peek, champion-preview and match-history (pre-existing) answer it with Next's 500 and log the error in full, the id with it, as the picture routes log any failed query (drizzle's error carries its parameters): one canonical id check, and their failures logged by their code alone, as on the desktop. The desktop's picture routes answer it 503, logged as `22P02` without the id (ADR 0025) | 1.0 maintenance on `main`; the desktop's routes with it |

## 9. Documentation map

The documents the directive lists (§19), where each is or will be, and its state.

| Document | Where | State |
|---|---|---|
| Project overview | `docs/UNIIVERSE_PROJECT_OVERVIEW.md` | 1.0; a 2.0 section in phase 20 |
| Architecture | `docs/ARCHITECTURE.md`, `docs/2.0/decisions/` | Decisions written; a desktop chapter in phases 6 and 20 |
| Repository structure | This plan, §2; `CLAUDE.md` | Written |
| Development setup and build | `apps/desktop/README.md` | Written in phase 7; kept current |
| Environment variables | `.env.example`, `docs/DEPLOYMENT.md`; the desktop's build variables | 1.0; the desktop's one build setting in `apps/desktop/README.md` (phase 7); the server's facts in phase 8 |
| Database | `docs/DATABASE_PERMISSIONS.md`, `docs/UNIIVERSE_TECHNICAL_HANDOVER.md`; ADR 0004 | 1.0; the sync table in phase 9 |
| Synchronisation protocol | `SYNC.md` | The prototype; kept current as it is built |
| Authentication and security | ADR 0006, `SECURITY.md` | Proposed; phases 8 and 14 |
| Riot integration | `docs/RIOT_COMPLIANCE.md`, ADR 0007 | 1.0; a desktop section in phase 20 |
| Feature parity | `FEATURE_PARITY.md` | Written; kept current as rows are implemented |
| Design system | `docs/DESIGN_SYSTEM.md` | 1.0; desktop adaptations in phase 11 |
| Testing | `TESTING.md` | Written |
| Installing on Windows | `docs/2.0/INSTALL.md` | Phase 16 |
| Updates and releases | `docs/2.0/RELEASING.md` | Phase 16 |
| Backups and restoring | `docs/BACKUPS.md`, `PRESERVATION.md` | Verified |
| Incident recovery | `PRESERVATION.md` §5, `SECURITY.md`; the desktop's (revoking sessions, withdrawing an update) | Phases 16 and 18 |
| Infrastructure and costs | ADR 0009, `docs/HOSTING_USAGE.md` | Limits checked; measured costs in phases 9 and 18 |
| Known limitations, outstanding work | This plan, §7 and §8 | Kept current |
| Decision records | `decisions/` | 0001–0027 |

## 10. Progress log

| Date | Commit | What |
|---|---|---|
| 9 Dec 2026 | `c6a1ce9` | Phases 1 and 2: the preservation and recovery record. The baseline branch `baseline/uniiverse-1.0-production` at production's `1af553d`. Backups verified. |
| 9 Dec 2026 | `ca1c1b3` | P1: the web app's pages rendered in a desktop client from a local database. |
| 9 Dec 2026 | `f8e7775` | P2: the local database in a worker, on disk; the router fix with its regression test. |
| 9 Dec 2026 | `30cbbe0` | P3: the sync protocol prototype, tested against an oracle on PGlite and PostgreSQL 16. |
| 9 Dec 2026 | `fa594c8` | P4: the Tauri 2 shell; 20 `cargo test` tests; 17 native checks inside the real shell; an unsigned installer cross-built for Windows. |
| 9 Dec 2026 | `be98f2e` | Phase 4: decision records 0001–0010; this plan; `TESTING.md` and `PERFORMANCE.md`; the 2.0 section of `CLAUDE.md`. |
| 9 Dec 2026 | `4118bf5` | Phase 3: `FEATURE_PARITY.md`. ADR 0011: kept on-demand data follows the change log, correcting `SYNC.md` §10 and amending ADR 0005 and 0009. |
| 9 Dec 2026 | `e61d9d4` | Phase 6, shared session guards: one implementation for the cookie, the desktop's bearer token and the desktop's snapshot. The desktop swaps only the session's source; its copy of the guards is gone. Tested on PGlite, PostgreSQL 16 and in the desktop build. |
| 9 Dec 2026 | `1c736c0`–`0d3f678` | Phase 6, the action call (ADR 0012): the wire and the allowlist; the endpoint; the build's stubs, so no action code ships in the desktop; the client call and the typed native wrapper; the shell's errors by kind and its longer wait for actions. Tested on PGlite, PostgreSQL 16, in the desktop build with a stand-in shell, and in the shell's Rust tests. |
| 9 Dec 2026 | `f389d05`–`8a6659d` | Phase 6, the action call's independent review (three reviewers) and its fixes: the proxy lets the desktop's bearer calls through, never a cookie; failures carry refresh and the cursor; an unanswerable result, a failure before the action and too many arguments each have their own answer; no cookie is read or written in a desktop request; the reads that store Riot's answers get the cursor. The build reads the directive as Next does and keeps every action's source out of the bundle, its source maps and its workers; the device follows a redirect only within the app. Each fix has a regression test; a production build was checked under `next start`. The rest is tracked (§8). |
| 9 Dec 2026 | `3b580ed`–`6e51c0a` | Phase 6, the platform flag and the read paths: the installed app shows no Install App and installs no prompt capture; one rule says whether the server holds a Riot key, which the desktop takes from the server's word; no read path writes to the copy, whose session is read-only once migrated. A sweep of every page from the copy found one more write, the multikill champion rates, now read as stored. Tested on PGlite, PostgreSQL 16 and in the desktop build, each piece with a mutation check. |
| 9 Dec 2026 | `0ef5bc2` | Phase 6, the shared sync module: the catalogue, the protocol, applying, the audience rules and the client move to `src/sync/`, and a test holds that code to what the device can run (the desktop imports it in phase 9). Every write to the copy asks to write, and the sync's tests now run on read-only copies, as on the device. Tested on PGlite and PostgreSQL 16; each new check fails when the code it guards is broken (mutation checks). |
| 9 Dec 2026 | `19bc372` | Phase 6, the platform flag's independent review and its fixes (ADR 0013, which amends ADR 0003). A copy that cannot be prepared now stops the start with its reason instead of leaving the window empty: the one defect the review found, with a regression test that fails without the fix. The read-path sweep counts write refusals at the client; the Riot key scan reads the syntax tree and covers the public Riot data switch; a list holds every module that branches on the platform flag, with its reason. The rest is tracked (§8). |
| 9 Dec 2026 | `36b902b` | Phase 6, the session guards' independent review (three reviewers and a critic). It found no defect in the code, but tests that could not fail. A matrix now runs every guard for seven kinds of account, once with the token as the browser's cookie and once as the desktop's bearer token, and requires the same answers; overlapping requests are tested with gates, not a timer; the demo viewer check runs in the demo's configuration; a password change keeps the browser signed in and ends the account's other sessions. Mutants that drop capabilities, team membership, the profile or the setup on the bearer path now fail. Tested on PGlite and PostgreSQL 16. The rest is tracked (§8). |
| 9 Dec 2026 | `b3da04c`–`cb88533` | Phase 6, the shared sync module's independent review (three reviewers, each finding checked by two skeptics). It found no defect the change introduced. Its fixes: the device's import check allows only the database library's own entry points; a test holds a copy's start cursor below a transaction still open, which no test did; the negative pull waits for older transactions and has a positive control; a sync write refuses to run inside another transaction; the four desktop swaps that lacked one now have the type check against the web module; and the documents now say what is verified: the desktop does not import `src/sync/` yet, and the read-path sweep cannot load Admin → Data and finds only the writes the demo data sets off. Each check was shown to fail on its mutant. The pre-existing findings are tracked (§8). |
| 9 Dec 2026 | `a1d56aa`–`70d50da` | Phase 6's exit: the web's `pnpm verify`, the database tests on PGlite and PostgreSQL 16, the desktop's typecheck, unit and browser tests on a fresh checkout, and the native check in the release shell. The fresh checkout found that the desktop's demo image script did not create its folder; fixed. Phase 6 is done, tested locally. |
| 9 Dec 2026 | `43c47d0`, recorded in `58eacb4` | Phase 7, paths on every host: the desktop build compares paths as module ids, with forward slashes and, on Windows, without regard to case. Its platform swaps, client boundary and render cache move into tested modules of `apps/desktop/build/`. Every swap is resolved at the start of each build, and each step fails a build in which it matches nothing it should. That rule found a swap no bundled module imports, kept as standing with its reason. The server-action step's last two checks now prove they can see what they look for. The build's JavaScript is byte-identical to the one before. 42 new unit tests, with Windows-shaped paths and real builds of fixtures; each new check fails on its mutant (19 mutants). Tested locally; not run on Windows. |
| 9 Dec 2026 | `a20b40c` | Phase 7, paths on every host, a fix: the desktop's development server did not start. Its check of the swaps resolved each module without an importer, which the development server resolves from `index.html` without skipping the plugin that asks, so the plugin swapped the module it was checking. The check now resolves each module as an import of its replacement, whose imports are never swapped. Two new unit tests start a development server: it applies a swap, and it does not start when a swap's module does not resolve. Each fails on its mutant (21 mutants in all). The build's JavaScript is byte-identical; the desktop's browser tests pass (20), and its development server serves the app with the adapters in place. Tested locally; not run on Windows. |
| 9 Dec 2026 | `a51939c`–`c14f24e` | Phase 6, a completeness critic on the reviews of the session guards and the sync module. It found that the sync client could lose rows for good while it reported success, pre-existing since P3: a run that stopped after it narrowed the copy (the app closes), or a scope that changed while it read, left a saved scope that claimed rows the copy no longer held, and rows that never change have no log entry to bring them back. Fixed: the saved scope is narrowed before the copy is; a read counts only if every page was filtered by the scope it was read for (each page carries the scope's digest); one run at a time per copy; a run says whether it caught up, and a resync met on its last allowed pull still pulls; a table the client does not know is skipped. Each fix has a regression test that fails on the old client, and 12 mutants of the fix are caught. The version-skew review's other findings, pre-existing, are corrected where the code and the documents claimed too much, and tracked (§8). Tested locally (PGlite and PostgreSQL 16); not run on Windows. |
| 9 Dec 2026 | `6aac748` | Phase 7, paths on every host, the independent review (three reviewers, each finding checked by two or three skeptics, a critic and a gap search). It found nothing the change ships wrongly, and confirmed 7 findings: a minor one in the build, a minor one in the tests, and 5 in the wording. Its fixes: the build's steps compare files by their real paths, so the separator, the case, a link or a mapped drive in an id cannot make a swap, a stub or a check miss (a fragment, `#…`, after the path still could: see the next row). At the end of each build the module graph is read by real path. A module the desktop replaces fails the build in the page's modules when a module other than a replacement imports it, and in the database worker's, which no swap reaches, when it is there at all; an unreplaced module of `src/server/actions` fails it in either; so does one file under two ids, or a missing `src/server/actions`. The client boundary's and render cache's tests now fail a step that counts the wrong modules, and the comments say what is established: Rolldown's native resolver, not Vite's, writes the ids, and nothing has run on Windows. Two refuted findings were cheap to settle and are fixed too: a test fixture's temporary folder is taken by its real path, and the check for unreplaced action modules no longer needs a stub in the bundle to prove it can fire. 161 unit tests; each new check fails on its mutant (27 of 28; the survivor, S10, only changes how made-up ids are grouped). The build's output is byte-identical to the one before, source maps included, built from the same folder. Tested locally; not run on Windows. |
| 10 Dec 2026 | `0e27c4f`–`eed31f4` | Phase 7, paths on every host, a second independent review (of `a20b40c`..`6aac748`: one reviewer, each finding checked by two skeptics) and its one fix round. It confirmed 8 findings, 5 minor and 3 nits; none affects today's release build, which passes every new check with unchanged output. In the build: a module one swap replaces, imported by another swap's replacement, was neither swapped nor caught; a script beside a swapped module, with its name and another extension, was no longer swapped (both from `6aac748`); an id that ends in a fragment (`#…`) escaped the swaps and the checks; and an action's source could ship as text (`?raw`) or, like a swapped module's, as a file of the bundle (`new URL`) (both from before it). In the tests: seven of the reviewer's mutants and the author's S10 survived. The nits: rules stated more widely than the code applies them, the mutant count, repeated real-path lookups. Its fixes: only a module's own replacement may import it unswapped; a swap matches the resolved file without its extension; a fragment is dropped where the path resolves only without it, as Vite loads the file; a second id of an action (`?raw`) is not its stub and fails the build, as does a file of `src/server/actions` or of a swapped module in a bundle, and no script is inlined as a data URL unless its URL asks for that with `?inline`; new tests make each of those mutants fail; the phase 7 entry, the previous row and the comments state the rules as the code applies them, with the count corrected (27 of 28); the server-action step looks each file up once a build (6,603 real-path calls in a production build, from 10,448). Known, tracked: a `new URL` with `?inline` still inlines a script, which no check sees; the end-of-build control reads each replacement as written, so one written without its extension would fail every build. 193 desktop unit tests, 22 of which fail on the build's steps as they were before the round; 70 of 72 mutants fail (all 28 of the author's; the two survivors are equivalent or near-equivalent). `pnpm verify`, the desktop's typecheck and its 20 browser tests pass (the browser tests in a second run: in the first, under heavy load from other work, the local database's 3 timed out waiting for the first page, the copy taking 44–47 seconds to create from its image). The build's output is byte-identical to the one before, source maps included. Tested locally; not run on Windows. |
| 11 Dec 2026 | `484ac99`–`762dce1` | The decision register's final pass: the owner's list now opens with "Start now" for D2, A6, D7 and D8, D6 is approved and off it, and D4's option B awaits acknowledgement through Q1a, with its eight additions and their limits stated. |
| 11 Dec 2026 | ADR 0021 | The owner's decisions of 11 Dec 2026: the Microsoft Store, with a restricted certification account; D4's option B, with no member data on a disk whose protection is not confirmed; D7; D8's approach; AW6, with `CLAUDE.md` §9 amended; D9's stand-ins until Riot confirms; and the requirement that the desktop needs the internet, its local data serving speed, which ADR 0022 settles before any more sync work. Phase 16 now builds the Store package. |
| 11 Dec 2026 | `ff9e7bc` | The register's D2 and A6 follow the Riot registration text's review (F1–F7): A6 gives #389's final text, 5,998 characters, for the Microsoft Store's private audience, with Microsoft's certification testers on the restricted account, no offline mode or offline queue, and CommunityDragon's files kept back until Riot confirms (D9); the testers, like the members, go ahead before Riot replies unless Riot objects. D2: the Store listing's screenshots and other assets show demo data only. |
| 11 Dec 2026 | ADR 0022 | The desktop requires the internet; its local copy serves speed. Member data shows only after the server's answer and an applied pull at start, and is hidden 10 minutes after the last applied pull. Writes run on the server at the time, nothing is queued, and consequential writes get guards for both clients. Phase 12 becomes connectivity and failure handling. D1's offline reading and the outbox go, and a hidden copy lasts at most 30 days. §8's rows on class O actions queued as Q and on Data Dragon needing the network close. |
| 11 Dec 2026 | ADR 0014–0018 | Phase 7's records: ADRs 0014, 0015, 0017 and 0018 written, ADR 0016 finished with its Windows evidence, and the records they amend marked. This plan's phase 7, §5 and §8 now give each part's level: tested locally, and on a Windows runner by hand (runs 48730525376, 48732944342 and 48732136431), with nothing yet in CI or on real hardware. §8 closes six rows, narrows nine and adds 28. |
| 11 Dec 2026 | `1c71e3a`, `8c0356a`, `1e8428e` | Phase 7's lanes joined on the phase branch: the native check's additions (7s) with the five fixes of their review (R5A-1 to R5A-5), the records (7t), and `main` (#396, #397). `TESTING.md` follows the joined branch: the native check's 49 release and 25 test checks, the layer named for each refused image address (R5A-5), and the Windows job's 100 minutes. The records say "the page stayed and nothing was sent" for the refusals seen on Windows, where a hand-off is not observed; `DDRAGON_BASE_URL` is listed in `.env.example` and `DEPLOYMENT.md`. §8 updates four rows (the download and the clipboard, the Windows job's time, members' pictures, and the copy's paths in WebView2, which gain an older copy's upgrade) and adds one, the router's failure paths and in-app links in a shell (phase 15). |
| 11 Dec 2026 | `eb0693c` | Phase 7's exit check. Tested locally on Linux, every step that ran passed: `pnpm verify`, `tests/db`, the website's browser suite in targeted specs (`e2e/webkit.spec.ts` was not run, as Playwright's WebKit is not installed there, and is left to the pull request's CI), the production build's server check, the desktop's unit tests and specs, the shell's Rust checks, and the native check in both modes (release 46 passed and 3 skipped of 49; test 24 passed and 1 skipped of 25). On Windows, by hand (run 48780772937, with the package checks): the unit tests, the specs in Playwright's Chromium, `cargo test` and clippy with MSVC, the package checks and the test shell's native check (25 of 25) passed; the release shell's failed `imageNavigation` (44 passed, 4 skipped), a defect of the shell: in WebView2 a navigation to an allowlisted image address reaches the image handler, which fetches it. `TESTING.md` records each part's level, phase 7's exit criteria (1 and 3 not met on Windows, 2 met short of a native shell), the checks' results in WebView2 and the job's time; ADR 0014 what the run settled and what is still unverified; ADRs 0015 to 0018 and `FEATURE_PARITY.md` cite it. §8 adds the defect for phase 7, folds the download and clipboard row into phase 10's export row, and updates eight rows. Next: the fix, with a Rust test that fails first, a Windows run, then the ready pull request's CI. |
| 11 Dec 2026 | `021d098`, `13787c9`, ADR 0023, `6d402b8` | Phase 7's exit fixes, the native shell's group. M1-EXIT-1: the image handler refuses every request that does not show it is an image load, before it reads the address. So a navigation's request is not fetched; this is not yet verified in WebView2. Rust tests failed first and now pass. On WebKitGTK the handler's headers were recorded, and with the policy bypassed the server saw the navigation's request before the fix and none after. M1-NAT-1: sign-in and sign-out move the session folders out of `v1/private` even when the store cannot write. They try again with the write's delays, and report a folder that stays (§8, phase 8). M1-VER-2: the native check's picture scans name each file they could not read, and imageAvatar and imageSignOut take one verdict. imageAvatar claims only the files the scan could read. imageSignOut also scans after the app and its web view have exited, and that scan must read every file (`TESTING.md` §4). Its unit and source tests failed first. The check passed on Linux in both modes, and against two mutants only imageSignOut failed. Tested locally on Linux; on Windows, the Desktop run on the check ref `2.0/windows-check/m1-native` is to verify them. |
| 11 Dec 2026 | `5339aac`, `9a9ad93`, `0f1bac1`, `32af673`, ADR 0024 | Phase 7's exit fixes, the local copy's group. M1-LC-1: the control check makes its database on disk, in a directory of its own, through the copy's own path, opens it again and checks it, and the window removes the directory before and after it; a control check that fails stops the start for what it met, a full disk included, with the copy kept. So a build or a web view that cannot make or open a copy on disk no longer deletes a good one. The review's Node case and four more failed first and pass; a rebuild takes about 4 s more in Chromium on Linux and needs room for one more empty database (about 43 MB). M1-LC-2: Repairs count toward the daily limit, as designed; the limit's screen, the recovery log's comment and ADR 0017 (through ADR 0024) now say so, and the screen blames neither damage nor the disk. M1-LC-3: the Node harness's comments say that the app neither checkpoints nor shuts its database down at quit, and a Node case opens a copy left that way. M1-LC-4: §8's session row points to where the snapshot is set. Tested locally on Linux: the desktop's unit tests (879 passed, 32 skipped), `desktop-local-copy` (66) and `sync-protocol` (24), the lifecycle spec (24 passed, 2 skipped), the builds and scans, and `pnpm verify`. Not yet on Windows (§8). |
| 11 Dec 2026 | `49bb53d`, `bc62e6f`, `aeddbfc`, `1d0c44f`, ADR 0025 | Phase 7's exit fixes, the server group. M1-SRV-1: the desktop's bearer prelude answers a failure of the endpoint's work 503, as it answers the database's and the session's lookup's, and lets Next's own control flow through. Every failure is logged as one line with its digest and its code (a SQLSTATE such as `42P01`, or the error's kind), never its message, query, parameters or stack. So a database failing as a picture is read is no longer Next's 500, and no member's id reaches the log. The picture routes' tests make the driver fail for real, with a table or a column renamed; three failed first (the log named the member's account id, and the picture's read was Next's 500). A gap the fix opened is closed, with tests that failed first: an action that threw a value no text can be made of was answered 503, which tells the device that nothing ran (`bc62e6f`). M1-SRV-2: `MIN_DESKTOP_VERSION` is in `src/server/desktop/client-version.ts`; ADR 0025 corrects ADR 0018, and `FEATURE_PARITY.md` and `SYNC.md` point there. M1-SRV-3: §8's bearer rows name the shared prelude and its three callers, where phase 8's marking goes. §8 adds the action call's own failure line, which logs an action's error in full (phase 14), and rewrites the loose-id row. Tested locally on Linux: `desktop-images` (12), `desktop-actions` (20) and the prelude's unit tests (6) on PostgreSQL 16 and PGlite; the whole `tests/db` folder on PostgreSQL 16 (147 files, 1,162 tests); `pnpm verify` (2,341 passed, 1 skipped). Nothing of it is deployed (D8). |
| 11 Dec 2026 | `362820a`, `80191dd`, `d49858d`, ADR 0026 | Phase 7's exit fixes, the build group. M1-BLD-1: the release scan and the build report count a server variable name the same way, beside a `$` or after an escape too (`"Bearer $NAME"`, `/\bNAME\b/`, `/^NAME$/`, a kept `\0` or a template literal's own `\n` before it), so a file never holds a name its modules' counts miss, and an entry whose one occurrence takes such a form is not called stale. Eight tests failed first, among them the review's two fixtures, which the scan passed, and a real fixture build whose scan called two entries stale; on today's release build both rules count the same names in the same files. M1-BLD-2: the desktop's builds run a no-op in place of each statement of migrations 0009 and 0055, which pick the production deployment's own accounts by names written into the SQL, keeping each one's idx, tag, hash and number of statements, so every ledger still agrees (ADR 0026). 0055's tag, which names an account, stays: the test flavor's copy from the web's demo image is held to the build's tags (§8, phase 14, beside the audit, which now covers the built package). Three tests failed first; a new copy prepared with the shipped list has the web's ledger, schema and rows, and no test prints a statement or a tag. M1-BLD-3: the release scan refuses a data: URL in the page, a script or a style sheet that is not an image or a font, which closes the `?inline` route in the release build; four tests failed first, and a real Vite build shows the route (a `.ts` file as `video/mp2t`, a `.tsx` file as `application/octet-stream`). §8 tracks both items of the second paths review (phase 14). Tested locally on Linux: the build tests (20 files, 388), the desktop's unit tests (900 passed, 32 skipped), both builds, their scans and parity, the release and local database specs in Chromium (12), `tests/db`'s migrate, local copy, restore-owner and auth-phase1 files on PostgreSQL 16 (115), `pnpm verify` (254 files, 2,341 passed, 1 skipped) and the doc-reading tests (316; 96 passed, 3 skipped). Nothing of it runs on Windows yet. |
| 11 Dec 2026 | `bb5d02f`–`3de8b86` | Phase 7's exit fixes, the records group: the records claim only what ran, each with its run or commit. M1-VER-1: the erasure records' export (E4a) is cited on the Windows runner for run 48780772937 at `eb0693c` alone; run 48730525376's spec held only the copied account details. M1-VER-3: phase 7's third exit criterion is open. It was met by hand only on earlier trees (`eaa5809`, the native check in one mode; `8f6d9c7`, before the local copy's lane and step 7s; `ab732f2`, before step 7s), and stays open until the fix stage's Windows run passes. M1-VER-4 and M1-VER-5: `TESTING.md`'s status and this plan's status and phase row name each suite at `eb0693c`, with the website's browser suite in targeted specs and WebKit's spec left to the pull request's CI. M1-VER-6: ADR 0017's local copy tests (59 at `eb0693c`) and `PERFORMANCE.md`'s script files (16 and 1,240 bytes at `0362c25` on 10 Dec; 15 and 1,191 bytes in the later runs and at `eb0693c`) are dated. M1-VER-7: the native check's isolation as it is on each platform, with the addresses it names beyond `example.invalid`, in `TESTING.md` and the check's header. M1-VER-8: the skipped desktop unit tests, per file and platform. M1-GAP-1: the register's D2, D4, A7 and Q1a, and a dated note in ADR 0019, say the package checks ran and passed (runs 48732136431 and 48780772937) and what removal left. M1-EXIT-REC: the exit's own records read against its reports; §8 adds the focus indicator on primary buttons (phase 11, an owner design question). Documents only, apart from one comment in `native-check.mjs`. Tested locally on Linux: the table and link checks, the doc-reading tests (316; 96 passed, 3 skipped) and the desktop's unit tests (900 passed, 32 skipped). It changes no code that runs, so it needs no Windows run of its own. |
| 11 Dec 2026 | `aff236e` | Phase 7's exit fixes, the native shell's group, its second round: its Windows run (48809570850, by hand on the check ref `2.0/windows-check/m1-native` at `68d5a1d`, without the package checks) showed nothing wrong in the three fixes, so no code changed. M1-EXIT-1: `imageNavigation` passed in WebView2, with no request to the server and none to the network, where the exit check's run, on the same runner image and WebView2, saw one; the other image checks passed, so WebView2's image loads pass the rule. The headers WebView2 gives the handler are not recorded. M1-NAT-1: the Windows held-file test passed on its first run. M1-VER-2: the scans while the app ran named the 14 files WebView2 held open, and imageSignOut's last scan, once the app had exited, read all 2,284 files, none holding the picture. Both native checks passed (test 25 of 25; release 45 passed and 4 skipped of 49). The run failed only at `cargo test`, on the window state's race test, outside these fixes: cargo stopped before `tests/images.rs`, whose 34 tests passed on Windows at `14ebb81` (run 48829656594). ADR 0014, 0016 and 0023, phase 7's entries, §8 and `TESTING.md` record it at that level. Tested locally on Linux: the M1-NAT-1 Unix tests ran by mode alone with root's overriding capabilities dropped, as an ordinary account such as the Linux runner's sees a folder's mode; the table and link checks and the doc-reading tests. Next: the fix stage's Windows run at the phase branch's head. |
| 11 Dec 2026 | `021d098`–`7bf171c`, ADR 0027 | Phase 7's M1 comprehensive review and its fix round, with the milestone's full regression. **The review**, of the joined tree at `eb0693c`: five reviewers, one per dimension (the native shell, the local copy, the server, the build, the records), read the code, the records and git's history and ran nothing; a skeptic per dimension checked each finding against the same, with a count-only scan of a release build for one, and a completeness critic's finding had a skeptic of its own. All 20 findings were confirmed: 1 major, 8 minor and 11 nits as reported, and the skeptic took M1-LC-2 down to a nit (Repairs count by design: the wording was wrong, not the rule). The major, M1-VER-1: §8 cited the erasure records' export on the Windows runner for a run whose spec had no such test. With them, the exit run's major, M1-EXIT-1 (`imageNavigation` in WebView2, run 48780772937), and the exit's own records read against its reports (M1-EXIT-REC). **The fixes**, one round each, every code fix with tests that failed first (the rows above): M1-EXIT-1, the image handler answers image loads only (ADR 0023; `tests/images.rs`'s two navigation cases); M1-NAT-1, sign-in and sign-out move the session folders out even when the store cannot write (three Unix tests); M1-VER-2, the picture scans name what they could not read, and imageSignOut scans again once the app has exited (unit and source tests); M1-LC-1, the control check on disk (ADR 0024; the review's Node case and four more); M1-SRV-1, the prelude answers a failure 503 and logs its code alone (ADR 0025; three tests, and a gap of the fix's own closed in `bc62e6f`); M1-BLD-1, the scan counts a name beside a `$` or after an escape (eight tests); M1-BLD-2, no-ops for the statements of the two owner-only migrations (ADR 0026; three tests); M1-BLD-3, a data: URL that is not an image or a font is refused (four tests); the rest in words: the records, comments and the limit's screen (M1-LC-2 to -4, M1-SRV-2 and -3, M1-VER-1 and -3 to -8, M1-GAP-1, M1-EXIT-REC). None was left "not reproduced". **Deferred, each tracked in §8:** a session's folder held open past the clean-up's tries (phase 8); the action call's lines that log an error in full, now three (phase 14); migration 0055's tag in the test flavor's copy, and the second paths review's two items (phase 14); the website's routes' 500 with the id logged (1.0 maintenance); and, found by this validation, a rebuild's time with the control check on Windows, past the lifecycle spec's 30 s bound in case 7 (phase 7). **The review of the fixes**, at `7bf171c`: two reviewers, one for the high-risk fixes (M1-EXIT-1, M1-NAT-1, M1-VER-2, M1-LC-1, M1-SRV-1, M1-BLD-2) and one for the rest, which reverted or mutated each fix and saw its tests fail, tested locally on Linux; no skeptic and no further round. It closed every finding and raised six nits. Two are wording slips, fixed here: R-VER3-1 (`TESTING.md`'s list of the Windows runs it cites) and R-BLD3-1 (§9's range of records, now 0001–0027). Two are sentences of decision records, restated by ADR 0027: M1-EXIT-1-R1 (ADR 0023 said the handler answers a navigation 403 in WebView2, which no run shows) and M1-SRV-1-R2 (ADR 0025 said no value but a code or a kind can pass as one, where the shapes keep only other values out). M1-SRV-1-R1, two more lines of the action call that log an error in full, one of which can carry a result's keys where ADR 0012 says it logs the name and the digest, joins §8's phase 14 row. R-BLD1-1, listed here: the names test's case for a Unicode escape holds the character itself, not the six-character escape, so no test fails without that branch of the rule; the code is right, and the test's correction (on the check ref `2.0/windows-check/m1-side-fixes`, `26d1ae8`) is not on the phase branch. **Tested locally on Linux at `7bf171c`:** `pnpm verify` (254 files; 2,341 passed, 1 skipped); `tests/db` on PostgreSQL 16 (147 files, 1,162 tests; `desktop-local-copy` 66 of them); the desktop's typecheck, unit tests (60 files; 900 passed, 32 skipped) and specs (72 passed and 2 skipped by design, of 74, in 26.9 min, on both flavors after the scan and parity); `cargo test` (260), clippy for Linux and for `x86_64-pc-windows-gnu`, and `cargo fmt --check`; both shells, and the scan of the release binary; the native check (release 46 passed and 3 skipped of 49; test 24 passed and 1 skipped of 25); the production build's server check (16 of 16). The website's browser specs did not run again: no page or component changed. **On Windows**, by hand on the runner (run 48864002641 at `7bf171c`, with the package checks): the desktop's typecheck and unit tests (60 files; 923 passed, 9 skipped), clippy with MSVC, `cargo test` in full (259: lib 179, `config` 29, `images` 34, `server_client` 11, `updater_signature` 4, `windows_store` 2; the window state's race test and the held-file test among them), the release shell built with MSVC with the scan inside, the WebDriver builds, both native checks in WebView2 158 (test 25 of 25; release 45 passed and 4 skipped by design, of 49, the nine image checks among those passed, `imageNavigation` with no request to the server or the network), D2 (12 passed, D2.7 skipped by design) and A7 (12 of 12) passed. So M1-EXIT-1 holds on Windows at the phase branch's head, and §8's phase 7 row for it is closed. The browser specs in Playwright's Chromium passed but one, of 74 (71 passed and 2 skipped by design, in 45.1 min): the lifecycle spec's case 7 failed on both tries, its copy replaced but 47.7 s and 46.5 s after the start against its 30 s bound, so its second rebuild did not run. It is not flaky (47.1 s and 47.2 s at `14ebb81`, run 48829656594), and the copy was replaced as it should be: it is the control check on disk's cost on NTFS, measured with Defender's real-time protection off, as the runner image leaves it until A7 (§8, phase 7). The run's Linux job passed (unit tests 923 passed, 9 skipped; `cargo test` 260; specs 72 passed and 2 skipped). The Windows job took 69 min 29 s, the Linux job 32 min 9 s. Exit criterion 3 is met on Windows at `7bf171c`, by hand; criterion 1 is not, for case 7 (`TESTING.md` §3). Nothing of it is in CI: PR #387 is a draft. Next: case 7's bound on Windows, settled with one more Desktop run (a measured limit per platform, with R-BLD1-1's test, is on the check ref `2.0/windows-check/m1-side-fixes`, not yet on the phase branch); then PR #387 marked ready, its CI read, and its merge under D6 |
| 11 Dec 2026 | `14ebb81`, `2336d69`, `1047795`, `26d1ae8`, `40418bd`, `08db700`, `f343c05`, `e2b1608`, ADR 0024, ADR 0016 | Phase 7's side fixes, from the Windows runner, and their review. The window state's read tries a transient refusal again after 2, 5, 10 and 20 ms, 37 ms at most and only after an error, where the race test had found no save in 6,920 of 282,543 reads on Windows (run 48809570850): three tests failed first, and on the Windows runner a file held without sharing is found once it is let go (run 48865830629), where a build whose read tries once fails (run 48865931268, a mutant). The migration tests and the comment rewrite name a migration by its idx, never by its tag or a statement, since CI's logs are public (ADR 0026; 5 tests failed first). Case 7 holds a replacement to two bounds, found within 15 s of the start and done within 30 s on Linux and 75 s on Windows: M1-LC-1's control check on disk made its first replacement take 47 s on the runner, with Defender's real-time protection off (run 48829656594), past its single 30 s bound; a mutant of each bound fails it (ADR 0024; the cost is a phase 13 row in §8, and `PERFORMANCE.md` §4 has a 30 s target). The names test's escape case is the six-character escape (R-BLD1-1; a mutant without that branch fails it). Run 48846063970 at `145345f`, without the package checks: both jobs passed; on Windows the unit tests (927 passed, 9 skipped), `cargo test` (262), the specs in Playwright's Chromium (72 passed, 2 skipped by design) and both native checks (25 of 25; 45 passed and 4 skipped of 49). One independent review of these fixes found five minor points and a nit: test failures that could print the migration module (LBL-1) or a list with migrations 9's and 55's entries (LBL-2), the records' levels and the bound's basis (REC-1), the phase 13 row's target, trigger and constraints (REC-2), no real Windows refusal for the read retry (WS-1), and case 7's title and comment (C7-1). It found case 7 not weakened in what it names, and the retry and the escape test correct. Each is settled: LBL-1 and LBL-2 by checks that print idx, hash and counts, with tests that failed first on a marked list (`f4adc75`, `b8e8b9d`), and a sweep that compares the lifecycle spec's applied lists by fixture tag or number (`e2b1608`); REC-1 and REC-2 in ADR 0024, §8 and `PERFORMANCE.md` (`40418bd`); WS-1 by the held-file tests (`08db700`, ADR 0016); C7-1 by case 7's title and comments, and the rebuild's three times on the test flavor's boot record, which case 7 logs (`f343c05`, whose review found behaviour unchanged). Tested locally on Linux at `77c57f5`: the desktop typecheck, its unit tests (922 passed, 32 skipped) and `cargo fmt --check` |
| 11 Dec 2026 | `470f929`, merged as `9ab3281` (#398) | Phase 7 merged into `uniiverse-2.0` (milestone M1), under D6. Draft #387, which this session could not mark ready, was closed for #398, a ready pull request of the same branch. Its CI at `470f929` passed: the web's full CI (run 48882168316: the unit tests, `tests/db` on PostgreSQL 16, the browser suite in four shards and WebKit) and both Desktop jobs (run 48882168283). On the Windows runner, in 60 min 22 s without the package checks: the unit tests (945 passed, 9 skipped), clippy with MSVC, `cargo test` (264, the real Credential Manager among them), the specs in Playwright's Chromium (72 passed, 2 skipped by design, in 40.4 minutes) and both native checks in WebView2 (25 of 25; 45 passed and 4 skipped of 49). On Linux, in 24 min 13 s: the unit tests (945 passed, 9 skipped), `cargo fmt --check`, clippy, `cargo test` (263) and the specs (72 passed, 2 skipped). No test was retried or flaky in either job. Case 7's replacements took 37.5 s each on Windows, the control check 24.3 s and 23.5 s of them, the removal 1.3 s and 1.4 s, the new copy 11.9 s and 12.4 s, and 6.7 s and 6.8 s on Linux (§8, phase 13; ADR 0024). So phase 7's exit criteria are met in CI, and §8's two phase 7 rows close: the Desktop workflow has run in CI, and a pull request's Windows run took 60.4 of its 100 minutes |
| 12 and 19 Dec 2026 | `889cb35`, `66e41e9` | The optional Windows 11 Arm job (D5), which the owner approved on 12 Dec 2026: "Windows 11 ARM: Approved as an optional, manually triggered workflow using free GitHub runners. Windows x64 remains the primary target. ARM compatibility must not delay the initial release." `desktop.yml` gains the input `windows_11_arm` and the job `windows-11-arm`: D4's BitLocker probe alone, on GitHub's `windows-11-arm` runner, only when the workflow is started by hand with that input ticked, never on a pull request, with its own 30-minute limit; it builds nothing, no job needs it, and the other jobs are unchanged. `.github/actionlint.yaml` names the label, which the pinned actionlint 1.7.7 predates. On a client OS the probe installs nothing: where BitLocker is built in, it reads the test drive's states; where the edition has none, the report says so and no test drive is made; on Windows Server it does as before. Tests that failed first: three in `desktop-workflow.test.ts` (the inputs, the gates, the new job) and one in `package-check.test.ts` (the client OS). By hand on the check ref `2.0/windows-check/arm-probe`: run 48924214429 at `889cb35`, where the Arm and Linux jobs passed and the Windows job failed in the desktop unit tests on that new test alone, because Windows PowerShell 5.1's ConvertFrom-Json writes a JSON array as one object and the test's `@( ... )` read every case as one (`66e41e9` reads them as the other tests do: with pwsh's ConvertFrom-Json made not to enumerate, as 5.1's does not, the old loop fails with the same error and the new one passes); and run 50452794601 at `66e41e9`, whose Arm and Linux jobs passed, and whose Windows job passed every step but the desktop unit tests: there the client-OS test passed under Windows PowerShell 5.1, and one test this change does not touch, `build-shells.test.ts`'s cargo run, timed out (§8). Both probes found the same, on Windows 11 Enterprise 10.0.26200 (build 26200, ARM64; images win11-vs2026-arm64 20261207.238.1 and 20261213.244.1): BitLocker built in (manage-bde, its PowerShell module, fveapi and the WMI class), so nothing was installed; C: and D: read as off by every reader that got a state; on the 2 GB test drive, through 13 states, the administrator's readings of `System.Volume.BitLockerProtection` (IShellItem2 in its own process and in a new one, and Shell.Application) followed fveapi's state at every step, with no 1 beside a state not fully on; for the UAC-filtered administrator and the standard user the property was empty (VT_EMPTY, with 0x000401A0) and Shell.Application gave 0, manage-bde, WMI and the BitLocker module refused them, and fveapi read the state for both; the standard user's batch task never started (0x00041303). Everything it made was removed, in 301 s and 284 s of its 20 minutes; the job took 5 min 55 s and 5 min 37 s. Tested locally on Linux: actionlint 1.7.7 with the config and 1.7.12 without it, the desktop typecheck and unit tests (62 files; 947 passed, 9 skipped) and `pnpm verify` (254 files; 2,341 passed, 1 skipped). Windows x64 stays the primary target. |
