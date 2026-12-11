# UNIIVERSE 2.0: testing

How UNIIVERSE 2.0 is tested:

- the layers;
- how each kind of test the directive names (§18) is covered, now and by which phase;
- how far each part has been verified;
- the Windows plan;
- the tests a release candidate must pass.

The website's own testing rules stay in `CLAUDE.md` §2 and `docs/CI_USAGE.md`. The verification levels are defined in `PLAN.md` §1.

**Status (9 Dec 2026).** The website's suites, the sync prototype's tests, the desktop client's browser tests, the shell's Rust tests and the native check all pass in a Linux development container. Nothing of 2.0 has run in CI or on Windows yet, and the parity, visual, connectivity, installer and update suites are still to be built (§2).

## 1. The layers

| Layer | What it holds | Runs on | Command |
|---|---|---|---|
| Website unit tests | 245 files, 2,252 tests (one skipped), with the design-token, format, action-guard, page-guard and client-import checks (`CLAUDE.md` §7; the last also holds the sync's shared code, `src/sync/`, to what the device can run); the scan that holds every module to one rule for the Riot key and one for the public Riot data switch (`src/server/riot/configured.test.ts`); and the list of modules that branch on the platform flag (`src/lib/platform.test.ts`, ADR 0013) | Linux; CI | `pnpm verify` |
| Website database tests | `tests/db`: queries, migrations, server logic | PGlite, and PostgreSQL 16 with `TEST_DATABASE_URL`; CI | `CLAUDE.md` §2 |
| Website browser suite | `e2e/`: phone, tablet and desktop in Chromium, and WebKit; axe; one-screen pages; page budgets | Linux; CI in four shards plus WebKit | `CLAUDE.md` §2 |
| Sync protocol and catalogue | `tests/db/sync-protocol.test.ts`, `tests/db/sync-catalogue.test.ts`: every copy compared with an oracle written from the web's rules (`SYNC.md` §13), each copy read-only as on the device, so the sync's own writes must ask to write; a sync that stops part-way, a scope that changes while a copy reads, and two syncs at once on one copy still leave the copy whole | PGlite and PostgreSQL 16 | `pnpm vitest run tests/db/sync-protocol.test.ts tests/db/sync-catalogue.test.ts` |
| Read paths in the copy | `tests/db/desktop-read-paths.test.ts`: with the platform flag at `desktop`, the team, the lineup, game summaries and the multikill champion rates are never written, where the web writes them | PGlite and PostgreSQL 16 | `pnpm vitest run tests/db/desktop-read-paths.test.ts` |
| Action call | `tests/db/desktop-actions.test.ts`: the endpoint running real actions, its refusals and its answers; `tests/db/desktop-action-client.test.ts`: the desktop's client call and native wrapper into the real endpoint, through a stand-in shell (ADR 0012) | PGlite and PostgreSQL 16 | `pnpm vitest run tests/db/desktop-actions.test.ts tests/db/desktop-action-client.test.ts` |
| Production-build check | `apps/desktop/scripts/server-check.mjs`: the desktop's action call against `next start` on a production build of the web app, with accounts required: the proxy's gate, a write's cursor and refresh, a read without one, no cookie either way, a revoked session (ADR 0012) | Linux, PostgreSQL 16 | `pnpm build`, then `node --no-warnings apps/desktop/scripts/server-check.mjs` |
| Desktop platform modules | `apps/desktop`'s unit tests, 161: the build's server-action step (against every module of the web app, and real Vite builds of a fixture: no action code in the bundle, its source maps or its workers, nor a module of `src/server/actions` folded into the bundle, and a build whose `src/server/actions` is missing fails); the build's path rules (paths as written, with Windows' rules and POSIX's, and real paths, with a stand-in for Windows' calls); the platform swaps, with Windows' rules and in real Vite builds (an unmatched or missing swap fails the build; an import spelled through a link is swapped; a build in which a swapped module ships, one file is under two ids, or a worker reaches a swapped module fails) and a development server (which applies the swaps, and does not start when a swap's module does not resolve); the client boundary and the render cache, with Windows' rules and in a real build through a link; the native wrapper, the client call, the platform flag, the server's facts, and waiting for the local database (its failure reported, never an endless wait) | Node | `pnpm --dir apps/desktop test:unit` |
| Desktop client | `apps/desktop/e2e`, 20: the renderer (navigation, refresh in place, history, redirects); the local database (created, opened, persisted, read-only to everything but an explicit write, and a copy that cannot be migrated stops the start with its reason); every page of `src/app` but Admin → Data rendered from the demo copy for a member and for the administrator with no write refused, refusals counted at the client (`read-paths.spec.ts`; Admin → Data's module cannot load on the desktop; the team and lineup writes, which run only when their row is missing, are held by `tests/db/desktop-read-paths.test.ts`); the platform flag and the server's facts; and the web's components calling actions through a stand-in shell | The desktop's production build in Chromium | `pnpm --dir apps/desktop test:e2e` |
| Native shell | `apps/desktop/src-tauri`: 24 `cargo test` tests. The server client against a mock server and a mock credential store, its errors by kind and its timeouts; update signatures; update configuration rules; the committed configuration | Linux; the Windows-only Credential Manager test on Windows | `cargo test`, `cargo clippy --all-targets -- -D warnings`, `cargo fmt --check` in `apps/desktop/src-tauri` |
| Native check | `apps/desktop/scripts/native-check.mjs`: 17 checks from inside the real shell, through WebDriver (§4) | Linux with WebKitGTK; Windows with WebView2 once D5 is approved | §4 |
| Performance | `apps/desktop/scripts/nav-measure.mjs`: navigation and starts on both clients (`PERFORMANCE.md` §1) | Chromium; the Tauri app on Windows later | its header |

## 2. The directive's categories

What covers each category now, what is planned and by which phase, and the level each must reach before the release candidate.

| Category | Now | Planned | Required before the candidate |
|---|---|---|---|
| Unit | The website's 2,252; the shell's unit tests; the desktop's build steps (action stubs, path rules, swaps, client boundary, render cache), native wrapper, client call and server facts | The desktop's other platform modules (phase 7) | In CI |
| Integration | The shell's server client against a mock server; the sync transport through JSON; the desktop's client call into the real action endpoint | The desktop against a local server with the sign-in and sync endpoints (phases 8, 9) | In CI |
| Database | `tests/db` on both engines | The sync table, triggers and endpoints (phase 9) | In CI |
| Migration | Each database test migrates a fresh database from the first migration; `docs/UNIIVERSE_TECHNICAL_HANDOVER.md` §A3 | 2.0's additive migrations at production-like volume (synthetic data); the desktop's local schema upgrades (phases 7, 9) | In CI; in an isolated environment |
| Authentication | The website's own sign-in tests; the native check's sign-in against a mock | The sign-in endpoint, bearer sessions, expiry, revocation, throttling (phase 8) | In CI; in an isolated environment |
| Permission | The action and page guard tests, for the cookie and the bearer session: every guard gives the bearer token's session the answer it gives the same token as a cookie, for seven kinds of account (`tests/db/desktop-session.test.ts`); the sync scope against the oracle for four kinds of viewer; the action call: bearer only, the catalogue alone, each action's own guard, no browser session started | Desktop sessions told apart from web sessions (phase 8); each page's refusals on the desktop (phase 10) | In CI |
| Security | The native check (security policy, refused commands, the token's path); the configuration tests; GitHub's secret scanning | Threat-model tests, the release build scan (§6), dependency audits (phase 14) | In CI; on Windows |
| Synchronisation | The protocol and catalogue tests (24 on PostgreSQL 16; 22 and 2 skipped on PGlite), with mutation checks | Endpoint tests; a desktop syncing end to end; two devices in step (phase 9) | In CI; in an isolated environment |
| Conflict resolution | None yet | No write is queued or replayed (ADR 0022). Each consequential write's guard refuses a change made on a page that is behind, with the lineup's message, on both clients (phase 10). A write refused without a connection keeps its input (phase 12) | In CI |
| Connectivity | None yet | No member data before the server's answer and an applied pull at start. Within the 10 minutes: the banner, and moving between pages. At 10 minutes every window is locked, and shown again only after an applied pull, re-rendered under its access check. Nothing resets the age but an applied pull: not a refresh, an action call, a 409 or a 429. The action call's JSON 500s are never shown as a lost connection. Rights narrowed, an admin demoted and a teammate erased while the copy was hidden or locked never show. Writes are refused without a connection, with their input kept. On the runner, by simulation: clocks, a suspend, a firewall rule, a captive portal, an outage, two windows, a reload, and a visible window without focus for 30 minutes (phase 12) | In CI; on the Windows runner; real sleep and Wi-Fi by the owner (§7) |
| Recovery | Sync: a pruned log, a cursor from another database, a restore | A damaged copy, an interrupted sync, the app ended during a write, a failed update (phases 7, 12, 16) | In CI; on Windows |
| End-to-end | The website's browser suite; the desktop client's specs; the native check | Signed in, synced, pages read, a write made and pulled back, on Windows (phase 15) | On Windows |
| Feature parity | None yet (P1 rendered the pages) | For each row of `FEATURE_PARITY.md`, the same page shows the same data on both clients for the same viewer (phases 10, 15) | In CI |
| Visual regression | The website's own layout specs (one-screen, design parity) | Desktop and website screenshots compared page by page (phase 11) | In CI |
| Accessibility | axe in the website's browser suite and in the Production check | axe and keyboard checks on the desktop's pages (phase 11) | In CI; on Windows |
| Performance | The website's page budgets and `perf-probe`; the lab script | Budgets checked in CI; the targets on the reference machine (phase 13) | On Windows; on real hardware |
| Windows installation | None: no package has run | The MSIX package, signed with a throwaway certificate trusted only on the runner: install, upgrade and uninstall, as administrator and as a new standard user with Defender on (the free checks of D2 and A7); then the Store build on real hardware at phase 18 | On Windows; on real hardware |
| Application update | Signature tests of the Tauri updater: genuine, tampered, wrong key, rewritten version; the configuration rules | Store builds update through the Store (D2, ADR 0021): a test that Store builds hold the updater off; an upgraded package keeps its data on the runner; a Store update on real hardware (phases 18 and 19) | On Windows; on real hardware |
| Website regression | The website's full CI on every ready pull request; the Production check after each deployment | Unchanged. It runs on every 2.0 pull request (D6), and the Production check runs after the server additions deploy (D8) | In CI; verified against production |

## 3. How far each part is verified (9 Dec 2026)

| Part | Level reached |
|---|---|
| The website's suites on `uniiverse-2.0` | Tested locally: `pnpm verify` and the sync tests. Not yet in CI on this branch. |
| The desktop client (renderer, local database) | Tested locally, in Chromium. |
| The action call (ADR 0012) | Tested locally: on PGlite and PostgreSQL 16, in the desktop build in Chromium with a stand-in shell, and in the shell's Rust tests. Not yet run in the shell on Windows, nor against a deployed server. |
| The sync protocol | Tested locally, on PGlite and PostgreSQL 16. |
| The native shell | Tested locally on Linux (WebKitGTK): 24 Rust tests, 17 native checks. Built for Windows, not run. |
| The installer | Built by a MinGW cross-build, unsigned. Not run. |
| Anything on Windows | Not tested. |
| Production | Nothing of 2.0 is deployed. |

## 4. The native check

**What it checks.** The script starts the built shell through `tauri-driver` and answers as the build's server, with a synthetic sign-in service (a made-up user and token). Its 17 checks cover:

- the page's origin and its security policy;
- requests to the server or another host refused; `eval` and `new Function` refused; injected inline scripts, handlers, remote scripts and frames refused;
- a granted command answering, and ten others refused: window, web view, path, app, event, updater, file system, shell, HTTP, an unknown name;
- refused server calls sending nothing: signed out, another method, a path outside `/api/desktop/`, another host, `..`;
- a wrong sign-in storing nothing;
- the token kept out of every answer and of the web view's storage;
- the bearer header on GET and POST;
- redirects not followed;
- a 401 forgetting the session;
- sign-out telling the server;
- the app starting on its disk store (where the platform has one);
- the member's Team Hub rendering, with the app's navigation.

**On Linux** (development):

```bash
pnpm --dir apps/desktop exec tauri build --no-bundle
```

```bash
cd apps/desktop && xvfb-run -a dbus-run-session -- keyctl session - node scripts/native-check.mjs
```

`tauri-driver` comes from `cargo install tauri-driver --locked`, and WebKitWebDriver from the `webkit2gtk-driver` package. The `keyctl session` gives the kernel keyring the session a desktop login would (`FEASIBILITY.md`, P4). WebKitGTK has no origin-private file system, so on Linux the app runs on its in-memory store.

**On Windows** (with D5): the same script, with Microsoft's Edge driver matching the installed WebView2. There is no `keyctl`, and the real Credential Manager is used.

## 5. The Windows workflow (D5, approved 9 Dec 2026)

`.github/workflows/desktop.yml`, approved by the owner on 9 Dec 2026 (D5). Outline:

- **Triggers:** pull requests that are not drafts and change a file the jobs read (the workflow's `paths`, which `apps/desktop/scripts/desktop-workflow.test.ts` keeps complete), and by hand. Never on a schedule.
- **Linux job:** the desktop client's typecheck, unit tests, build and Playwright specs.
- **Windows job** (`windows-2025`):
  - the desktop's unit tests, so the build's path rules and its real builds of fixtures run on Windows' own paths;
  - the shell built with MSVC, which runs the desktop build with its end-of-build checks;
  - `cargo test`, the Credential Manager test included, and `clippy`;
  - the native check through `tauri-driver` and the Edge driver;
  - started by hand with `package_checks` set to true, never on pull requests: the MSIX package, signed with a throwaway certificate trusted only on the runner, installed, started and removed, as administrator and as a new standard user with Defender on, and the per-user installer for that standard user (D2 and A7, ADR 0021);
  - started by hand with `bitlocker_probe` set to true: D4's BitLocker probe (`apps/desktop/scripts/bitlocker-probe.ps1`), which takes a test drive through BitLocker's states and reads each as the administrator, the administrator's unelevated process and a new standard user. It never fails the job.
- **Safeguards,** as the existing workflows have them: read-only permissions, no secrets, cancel-in-progress, timeouts, and `actionlint` before pushing.
- **No installer is uploaded as an artifact:** on a public repository anyone could download it.
- **Cost:** none in Actions minutes, since standard runners are free on a public repository. Measured on 10–11 Dec 2026: 15–36 minutes of wall-clock time per run as the jobs grew, the package checks and the probe included, 51 minutes once, for an early run of the package checks, and 61 minutes on Windows for the local copy's lane (run 48730525376), 28 of them its lifecycle spec, before that spec was made cheaper. The Windows job's limit is 100 minutes; the workflow's comment has the arithmetic.

## 6. The release candidate's test list

Before the candidate is given to anyone (with `PLAN.md` §6):

1. **Every suite of §1 passes in CI** on the candidate's commit, and on Windows for the shell and the native check.
2. **The categories of §2** are at their required levels.
3. **The release build is scanned**, with counts and file names only in the output:
   - the frontend build Tauri embeds (`apps/desktop/dist`; the binary holds it compressed, so it is scanned before embedding) and the binary itself;
   - no server variable name or value: `RIOT_API_KEY`, `DATABASE_URL`, `UNIIVERSE_AUTH_SECRET`, `BACKUP_PASSPHRASE` and every other name in `.env.example`;
   - no private key block;
   - no `.map` file, no demo database image, no test hook (`__desktopDb`, `__desktopRouter`, `__desktopNavTimings`).
4. **The security policy and the capability** are the committed ones, and the generated permission files are unchanged.
5. **The Store package passed certification**, and the package installed for the acceptance list is Store-signed (`Get-AppxPackage` reports `SignatureKind` Store) at the submitted version.
6. **Install, upgrade with data kept, and uninstall** on a clean Windows runner (the throwaway-signed package) and on real hardware (the Store build).
7. **The owner's acceptance list** (below) is ready for phase 19.

## 7. The owner's acceptance list (draft for phase 19)

1. Install from the Store, signed in to Windows with a Microsoft account on the private audience: no administrator rights, no security prompt, and UNIIVERSE in the Start menu.
2. Sign in; the first sync finishes; the pages show your team's data.
3. Close and reopen: the window shows at once, with no team data until the server has answered, then the last page, within the start target.
4. Lose the connection while the app is open (turn Wi-Fi off):
   - a banner says since when the copy has not been brought up to date, and you can still move between pages;
   - a lineup change is refused, with its input kept;
   - 10 minutes after the copy was last brought up to date, the page is hidden, and the screen shows no team data, only how to reconnect;
   - turn Wi-Fi back on: the page returns without signing in again, and the lineup change can be made.

   Then put the PC to sleep for more than 10 minutes and wake it: the window shows no team data until the server has answered. Then close the app and start it without a connection: no team data shows, only how to reconnect.
5. Change something on the website: it appears on the desktop, and the reverse.
6. Compare the website and the desktop page by page.
7. Sign out: the device's copy is gone. Sign in as another member on the same PC: only their data shows.
8. Update from one candidate to the next through the Store: your data is kept.
9. Uninstall, then install again.

## 8. Test data and isolation

- **Synthetic data only:** the web's demo roster, and the native check's made-up user and token. No 2.0 test connects to the production database (`PRESERVATION.md` §6).
- **Output:** jobs print counts and anonymous labels, never a username, Riot ID or other personal data. The repository and its Actions logs are public.
- **The isolated environment** (D7) has its own database, with synthetic data only.
