# UNIIVERSE 2.0: feasibility prototypes

The 2.0 directive asks for the desktop architecture to be proven before the project commits to it. This file records each prototype: what it set out to show, what was measured, where and how, and what it decided. The plan (`docs/2.0/PLAN.md`) links here; the decisions themselves are in `docs/2.0/decisions/`.

**Where these were measured.** Unless a section says otherwise: a Linux cloud container (4 vCPU Intel Xeon at 2.1 GHz, 16 GB), headless Chrome for Testing 158 driven by Playwright, the desktop client's production build served by `vite preview` on the same machine, and the web app's synthetic demo database (no real member data). This is not Windows, not WebView2 and not the owner's hardware: the figures compare designs with each other and set a baseline. Windows figures come from the Windows builds (`docs/2.0/TESTING.md`).

## P1: the web app's pages in a desktop client, from a local database

**Question.** Can the desktop client render the web app's own pages and logic, unchanged, against an embedded database, without loading the production website in a WebView (which the directive rules out) and without a second copy of the product to keep in step?

**Built.** `apps/desktop`: a Vite application that compiles the web app's own `src/` with five platform seams swapped by file (database connection, bootstrap, session, background jobs; `vite.config.ts`, `SWAPS`), small stand-ins for the Next.js runtime modules (`src/shims/`), and an in-app renderer for the server components (`src/router/`). The renderer reads the same `"use client"` boundary that Next.js draws, so client components stay client components and server components run in the app against the local database.

**Result (commit `ca1c1b3`).** With no change to the web app's `src/`:

- Team, Players, Leaderboards, Matches, My Profile (all four tabs), Champions, Resources, Settings, Privacy, the public team page, and the admin Dashboard, Audit, Branding, People, Access, Privacy, Previews, Resources and Settings pages render from local PGlite.
- Redirects and not-found behave as on the web. For example, `/login` sends a signed-in owner on to `/admin`, a member's own `/players/<id>` goes to `/overview`, and the public leaderboards are not found unless their switch is on.
- `pnpm verify` gave the same result as before the change: 239 files, 2,220 tests passed, 1 skipped.

**Gaps found, each owned by a later phase:**

- Admin System Health and Data & Integrations read server internals (certificates, the server's own status): on the desktop they need a status snapshot from the server.
- API routes need a handler in the native shell: images, view mode, sign-out, freshness and brand upload.
- In the prototype, server actions run against the local database. In the product they become calls to the server, which stays the authority.
- Data Dragon images come over the network; the desktop keeps them once fetched, for speed (phase 7; ADR 0022).
- The web app's Install App entries are not for the desktop.
- The session guards are copied into `src/platform/session.ts` for now, and get a shared module in the foundation phase.

**Decision.** The renderer approach is feasible: one product codebase, compiled twice. See ADR 0003.

## P2: a persistent local database in a worker

**Question.** Can the embedded database live in a worker, persist across restarts, start quickly, and keep the interface responsive while pages read from it?

**Built.**

- `src/platform/db.worker.ts`: PGlite in a dedicated worker, with its data directory in the origin-private file system.
- `src/platform/local-db.ts`: opening and deleting the database from the main thread.
- The client creates the database from an image on its first start and opens it on later starts.
- Two storage backends were compared:
  - **access-handle pool** (`OpfsAhpFS`): the database's files are reached through synchronous access handles;
  - **mirror** (`Memfs2OpfsFS`): the whole database is copied into memory and mirrored back to disk.
- Tests: `apps/desktop/e2e/local-database.spec.ts` and `apps/desktop/e2e/router.spec.ts`. They run against the production build with `pnpm --dir apps/desktop test:e2e`.

**Measured** (demo database: 13 MB gzipped image, 65.6 MB and 1,271 files once unpacked):

| | Access-handle pool | Mirror |
|---|---|---|
| First start: database created from the image | 2.6–3.2 s (whole start to first page about 5 s) | 2.6 s |
| Later start: database opened | 0.52–0.58 s | 1.7–2.1 s |
| Later start: launch to the first render prepared (database open, the page's data read) | about 0.85 s | 2.0–2.4 s |
| Later start: launch to the page on screen (measured again on 9 Dec 2026: `PERFORMANCE.md` §3) | 2.4–2.7 s | not measured |
| Navigation (router commit, first visit to a route) | 0.37–0.81 s | 0.36–0.71 s |
| Navigation (repeat visit) | 0.34–0.45 s | 0.34–0.47 s |
| Same route, new query string (rendered in place) | about 0.18–0.20 s | not measured |
| Main-thread JS heap | 18–26 MB | 26 MB |

The pool's first default size (1,000 handles) was smaller than the database's 1,271 files ("No more file handles available in the pool"). It is now sized at 3,000, keeping 600 spare.

**Where a navigation's time goes** (CPU profile and query log of `/overview/champions`):

- **Module loading: about 0.1 s.** Loading the route's modules takes about 100 ms on a first visit and none on a repeat.
- **Queries: about 0.4 s.** The page issues 26 queries. Run one at a time, they take 0.27 s together; issued concurrently through the worker, they take about 0.42 s from first to last, because PGlite runs one query at a time.
- **Layout and paint: about 0.24 s** on a first visit, mostly style and layout measurement in the web app's own posture code.
- **The main thread is idle about 45% of a navigation**: the interface stays responsive while the worker reads.

**Bug found and fixed (regression test included).** An update in place never committed: the same route pushed again, a new query string, or `router.refresh()`.

- **Cause.** The router built its element tree inside `useMemo`. React discards the hook state of a render that suspends before it commits, so each retry built new elements. Those started new server renders, which suspended in turn.
- **Fix.** The tree is now built once per navigation, keyed by the navigation's state object.
- **Keys.** Pages and layouts now have stable keys, so an update in place keeps their client state, as `router.refresh()` and search-parameter changes do on the web.
- **Test.** `e2e/router.spec.ts`, "the same route again, and a new query string, render in place and commit", fails without the fix and passes with it.

**Decisions.**

- The **access-handle pool** is the default backend. Startups are 3–4 times faster, it holds less in memory, and navigation is the same; the mirror copies the whole database into memory on every start.
- PGlite's durability serves the copy alone, which holds nothing the server lacks and is rebuilt if damaged (phase 7). No change waits on the device (ADR 0022).
- **Navigation targets** for the optimisation phase (`docs/2.0/PERFORMANCE.md`): on the reference Windows machine, under 250 ms (median) and under 500 ms (95th percentile) for member pages. The levers measured here:
  - fewer queries per page (the per-page freshness digests can come from the sync state instead);
  - caching across navigations, invalidated when sync applies changes;
  - no query waterfalls in the desktop's own code.

## P3: keeping the local copy current

**Question.** Can each device's local database be kept current from the central database cheaply enough for the free plans, without ever holding what its viewer may not see, and without losing changes, whatever order transactions commit in?

**Built** (in the web app's `src/server/sync/`, not wired: no migration, no endpoint, so production is unchanged; its shared part moved to `src/sync/` in phase 6). The design is in `docs/2.0/SYNC.md`:

- **A server-side change log.** `sync_log` holds keys, not rows, and is filled by statement-level triggers. A client's cursor is (transaction id, entry id), and a pull stops at the oldest transaction still running.
- **A catalogue that classifies every table.** It says what is replicated, to whom, and which columns are left out, sent only with statistics, or sent whole only to their own member.
- **A scope computed from the session** on every request, with the web's own permission functions.
- **Server reads** (snapshot pages and pulls), **a client applier** and **a client sync loop.**
- **Tests:** `tests/db/sync-protocol.test.ts` and `tests/db/sync-catalogue.test.ts`.
- **A measurement script:** `scripts/sync-measure.ts`.

**Result.**

- **The tests pass.** At P3 (`30cbbe0`): 21 passed and 1 skipped on PGlite; 22 passed on PostgreSQL 16, production's engine, including the open-transaction check. Phase 6 has added tests since (`TESTING.md`).
- **Every comparison is against an oracle.** The tests compare each desktop copy, row for row and value for value, with an oracle written from the web's rules. They do so after a first sync for four kinds of viewer, after changes, after rights and team membership change, after an account moves, after a unique key moves, within a retention window, after the log is pruned, and after a restore.
- **Breaking each safeguard fails the suite.** That was checked for the transaction horizon, the rank's redaction, the private links' filter and the client's scope enforcement.

**Found and fixed while building it:**

- **Private social links.** `players.social_links` stores links a member keeps private, and the web filters them on the server. A plain copy of the row would have put them on teammates' devices. The catalogue now sends that column whole only to its own member (`ownerOnly`).
- **Unique keys.** The catalogue test found two unique keys the first catalogue had not declared (`champions.key`, `rank_snapshots`) and a forced-password-change flag that was being sent. All three are fixed.

**Measured** (local PostgreSQL 16, demo roster; details in `docs/2.0/SYNC.md`, "Costs"):

- **A first sync** is 195 KB (34 KB gzipped) and about 45 ms of server CPU.
- **An idle pull** is 1.2 KB and about 2 ms of CPU; a pull after one account refresh is 5.3 KB and about 9 ms.
- **The triggers** add about 1 ms to a bulk write and log nothing for an update that changes nothing.
- **At production's 4,951 stored games**, a member's first sync is estimated at 2.5–4 MB of database egress, once per device.

**Decisions.**

- **Hybrid replication.** The roster, accounts, game summaries and reference data are copied. Match records, timelines and the other large tables are read through the server on demand and cached (ADR 0005).
- **The server decides the scope on every request.** Rows, columns and parts of values the web filters are filtered before they leave the server.
- **The pull cadence is set by the Vercel CPU budget, not by payload size.** Pulls are adaptive: on focus, after the device's own writes, quickly while a sync the member started is running, backing off otherwise, and never while the window is minimised or hidden. An idle fast path answers with the cursor alone. A device polling every 30 seconds around the clock would use most of the Hobby plan's CPU across ten devices.
- **Before the sync ships:**
  - the per-column classification of every replicated table;
  - the six undecided tables;
  - the migration with its grants block;
  - the endpoints;
  - the endpoint's cold-start cost, measured on a non-production deployment;
  - one independent security review.

  The full list is in `docs/2.0/SYNC.md` §14.

## P4: the native shell

**Question.** Can Tauri 2 host the desktop client on Windows with a narrow native side? The web view should reach only the app's own commands, the session's credential should stay in the operating system's store and never reach the web view, and updates should be signed and verified, with no secret of the server's in what is shipped.

**Built** (`apps/desktop/src-tauri`, Tauri 2.13):

- **A window around the P1/P2 client**: the web app's own pages on a local database. No production page is loaded.
- **Six commands, each granted by name** in `capabilities/main.json`: `session_status`, `sign_in`, `sign_out`, `server_request`, `update_check` and `update_install`. The app manifest in `build.rs` makes Tauri generate one permission per command (committed in `permissions/autogenerated/`, so a new command shows in review). No core permission is granted (window, web view, path, event, app), and no plugin is present but the updater.
- **The session token stays on the native side.** It lives in Windows Credential Manager, with Local persistence: kept across restarts, on that computer only, never roaming with a profile. Only the Rust side reads it, and it goes out only as a bearer header:
  - to the server address fixed when the app is built (`UNIIVERSE_SERVER_ORIGIN`): https, or http on the loopback address for development;
  - to `/api/desktop/` paths only, with GET or POST.

  Redirects are not followed, and answers are limited to 16 MB. A 401 forgets the token. Sign-out tells the server, then forgets the token whether or not the server answered.
- **Content security policy.** The web view reaches only its own origin and the commands. Scripts are the app's own only, plus `'wasm-unsafe-eval'` so the database's WebAssembly can compile; that allows no `eval` and no inline script. There are no frames or objects. Images may also come from Riot's Data Dragon.
- **The origin is fixed for good** (`useHttpsScheme`, so `https://tauri.localhost` on Windows). WebView2 keeps the local database under the origin, so changing it later would lose every device's copy.
- **Updates.** Tauri's updater checks each installer against the public key built into the app before running it. The updater is registered only when the build's configuration also requires signatures to name their version (`requireSignedVersion`) and turns on none of the plugin's `dangerous…` transport options. Without that flag, a tampered update answer could pair a new version number with an older signed release. A development build has no key, and so no updater. The production signing key is the owner's to generate (ADR 0008).
- **Installer.** NSIS, per user (no administrator rights). The WebView2 runtime is downloaded only on a machine that lacks it.

**Tested:**

- **`cargo test`**, 20 tests (with `clippy -D warnings` and `fmt`):
  - the server client against a local mock server and a mock credential store;
  - update signatures (a genuine one, a tampered file, the wrong key, a rewritten version);
  - the update configuration rules;
  - the configuration itself: one capability, no remote URLs, the https scheme, every granted command registered, and no updater section without signed versions.

  `tests/windows_store.rs` checks the real Credential Manager. It compiles only for Windows and runs only on a Windows machine.
- **`apps/desktop/scripts/native-check.mjs`**: 17 checks from inside the real shell, through WebDriver (`tauri-driver`). The script answers as the build's server with a synthetic sign-in service: a made-up user and token, no real data. It checks:
  - the page's origin and its security policy;
  - that requests to the server or another host, `eval`, injected inline scripts, handlers, remote scripts and frames are all refused;
  - that a granted command answers and ten commands the capability does not grant are refused (window, web view, path, app, event, updater, file system, shell, HTTP, an unknown name);
  - that refused server calls send nothing, sign-in keeps the token native, calls carry the bearer header, redirects are not followed, a 401 forgets the session, and sign-out tells the server;
  - that the member's Team Hub renders, with the app's navigation.

**Where each part was verified:**

| What | Level |
|---|---|
| The shell, its command permissions, the security policy, the token's path | **Run**: Linux, WebKitGTK 2.52 under Xvfb, all 17 checks pass (9 Dec 2026). |
| The server client, token store logic, update signatures, configuration rules | **Unit and integration tests** on Linux. |
| The Windows code paths (Credential Manager store, window subsystem) and the NSIS installer | **Built**, cross-compiled with MinGW-w64 (9 Dec 2026): an unsigned per-user installer of 24.1 MiB around a 29.7 MB program, with the WebView2 loader beside it; the Windows test binaries compile, the Credential Manager test included. **Not run**: there is no Windows machine here. |
| The app on WebView2 (its disk store under `https://tauri.localhost`), Credential Manager, installing, upgrading and uninstalling, the updater end to end, SmartScreen on an unsigned installer | **Not yet verified.** This needs a Windows machine: a GitHub Actions Windows runner (a new workflow, so the owner's approval) or the owner's PC. |

**Found:**

- **WebKitGTK has no origin-private file system**, although the app's page is a secure context there. So the Linux build cannot keep its database on disk, and the native check runs the app on its in-memory store on Linux. Windows (WebView2, Chromium) has it, as P2 measured in Chromium. Linux is not a 2.0 target.
- **The Linux kernel keyring, used by the Linux development builds,** needs the session keyring that a desktop login provides. Without one, each thread's first use fails; the native check therefore runs inside `keyctl session`. That keyring is also lost on restart. If Linux ever became a target, its store would be the Secret Service. Windows Credential Manager has neither issue.
- **Tauri adds a hash of each of the app's 303 script files to `script-src`.** That allows only those files, so it is harmless, but the policy header is about 17 KB. Fewer, larger chunks in the desktop build would shrink it.
- **The development build embeds the demo database image (12.6 MB) and 303 source maps (about 7 MB).** A release build leaves both out.
- **Toolchain.** A MinGW build links the WebView2 loader as a DLL beside the program, where the MSVC build links it in. Cross-building with MSVC on Linux (`cargo-xwin`) would download Microsoft's C runtime and SDK under Microsoft's licence terms, which is the owner's to accept. Release builds are MSVC, on Windows.
- **For later phases:** the sidebar's "Install App" entry (the web's install-as-app prompt) does not belong in the desktop app. Champion images come from Data Dragon over the network, so the desktop caches them for speed (phase 7).

**Decisions.**

- **Tauri 2 is the shell** (ADR 0002), with this native surface: the six commands, the token on the native side only, the server address fixed at build time, the origin fixed, and the updater only with the owner's key and signed versions required.
- **Desktop end-to-end tests run through `tauri-driver`**, starting from `native-check.mjs`. On Windows it drives WebView2 through Microsoft's Edge driver.
- **Release builds** are made with MSVC on Windows. Code signing is the owner's decision; the options are in ADR 0008.
