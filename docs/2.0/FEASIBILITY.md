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
- Data Dragon images need an offline cache.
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
| Later start: launch to page ready | about 0.85 s (wall clock about 2.3 s, including the browser's own start) | 2.0–2.4 s |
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
- PGlite keeps its **default durability** (no relaxed durability): the outbox of pending changes must survive a crash.
- **Navigation targets** for the optimisation phase (`docs/2.0/PERFORMANCE.md`): on the reference Windows machine, under 250 ms (median) and under 500 ms (95th percentile) for member pages. The levers measured here:
  - fewer queries per page (the per-page freshness digests can come from the sync state instead);
  - caching across navigations, invalidated when sync applies changes;
  - no query waterfalls in the desktop's own code.

## P3: keeping the local copy current

**Question.** Can each device's local database be kept current from the central database cheaply enough for the free plans, without ever holding what its viewer may not see, and without losing changes, whatever order transactions commit in?

**Built** (in the web app's `src/server/sync/`, not wired: no migration, no endpoint, so production is unchanged). The design is in `docs/2.0/SYNC.md`:

- **A server-side change log.** `sync_log` holds keys, not rows, and is filled by statement-level triggers. A client's cursor is (transaction id, entry id), and a pull stops at the oldest transaction still running.
- **A catalogue that classifies every table.** It says what is replicated, to whom, and which columns are left out, sent only with statistics, or sent whole only to their own member.
- **A scope computed from the session** on every request, with the web's own permission functions.
- **Server reads** (snapshot pages and pulls), **a client applier** and **a client sync loop.**
- **Tests:** `tests/db/sync-protocol.test.ts` and `tests/db/sync-catalogue.test.ts`.
- **A measurement script:** `scripts/sync-measure.ts`.

**Result.**

- **The tests pass.** On 9 Dec 2026: 21 passed and 1 skipped on PGlite; 22 passed on PostgreSQL 16, production's engine, including the open-transaction check.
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
