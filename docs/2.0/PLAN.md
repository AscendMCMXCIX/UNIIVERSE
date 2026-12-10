# UNIIVERSE 2.0: plan and progress record

The owner's directive of 9 Dec 2026 asks for one authoritative development plan and progress record (§17). This is it. It holds:

- the phases, each with its exit criteria and status;
- the owner's decisions and actions;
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

**Status (9 Dec 2026).** Phases 1 to 6 are done: the audit, the backup verification, the inventory, the architecture, the four prototypes and the shared application architecture (tested locally; its pull request runs the web's CI). Phase 7, the desktop application foundation, is under way. Eight decisions, seven actions and four questions from the inventory are the owner's (§5). Each says which phase it blocks; the first needed is D5, for phase 7's checks on Windows. Nothing of 2.0 has reached production, and nothing has run on a Windows machine yet.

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

**The shape.** The desktop client compiles the web app's own pages and logic (ADR 0003) and renders them in Tauri 2's window (ADR 0002). Pages read from a local PostgreSQL (PGlite) in a worker, on disk (ADR 0004). That copy is kept current by a sync the server scopes to each viewer (ADR 0005). Writes are the web's own server actions, run on the server. Sign-in gives the device a session whose token only the native side holds (ADR 0006). Riot's key and every Riot call stay on the server (ADR 0007). Updates are signed and verified (ADR 0008). No service or plan is added (ADR 0009), and the website stays first-class (ADR 0010).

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
| Open any page whose data is on the device: the roster, profiles, linked accounts, game summaries, ranks, pools, lineups, reference data | Nothing: the local copy |
| Open a game record or timeline already opened once | Nothing: kept on the device |
| Open a game record not yet kept; admin pages that show the server's own state | The UNIIVERSE server |
| Sign in; see other members' changes | The UNIIVERSE server |
| Change anything (lineup, roster, permissions, accounts, settings, uploads) | The UNIIVERSE server. A short list of personal writes may queue offline (SYNC.md §9) |
| New games, ranks and mastery | Riot's API, through the server's scheduled jobs and refreshes, never from the device |
| Champion and item images | Riot's Data Dragon; kept on the device once fetched (phase 7) |
| Updates | The UNIIVERSE server and the release host (ADR 0008) |

**Portability** (directive §16). Windows is the only 2.0 target. What is specific to a platform is kept in two places:

- `apps/desktop/src-tauri`: the credential store (Credential Manager), the installer (NSIS) and WebView2;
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
| 7 | Desktop application foundation | **In progress**: paths on every host are done | Its Windows checks need D5 |
| 8 | Authentication and secure local storage | Planned | Its session lifetime is D1 |
| 9 | Synchronisation infrastructure | Planned | Its deployed cost measurement needs D7 |
| 10 | Existing feature integration | Planned | |
| 11 | UI and UX parity | Planned | |
| 12 | Offline functionality | Planned | |
| 13 | Performance optimisation | Planned | Targets in `PERFORMANCE.md` |
| 14 | Security review | Planned | |
| 15 | Comprehensive automated testing | Planned | `TESTING.md` |
| 16 | Installation and update infrastructure | Planned | D2, D3, A5 |
| 17 | Independent quality review | Planned | |
| 18 | Private release candidate | Planned | D8, A2, A6 |
| 19 | Owner acceptance testing | Planned | The owner |
| 20 | Final release preparation | Planned | The owner's approval |

Each phase ends at a recoverable checkpoint: committed, pushed, its tests passing, this table updated.

### Phase 3: inventory (done)

- **`FEATURE_PARITY.md`**: every page, API route, layout and write, with its reads (tier), writes (offline class), desktop plan and web tests. Retired features, and the design system's desktop adaptations.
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
  - The endpoint accepts the bearer session only, never a cookie, so it cannot be used across sites. Each action's offline class comes from the write inventory.
  - It runs only the actions the interface calls, named in an allowlist by their exported names, not every export: the 82 less the three that start a browser session, 79 (`FEATURE_PARITY.md`, "Writes"). A test fails when an export is in neither the allowlist nor the list of exports the desktop does not use.
  - Reads that the web makes through actions run through the same call. Server components that read on-demand data (Tier C) read the rows the device keeps (ADR 0011). The fetch that fills them, with the page's own permission check, is built with the cache in phase 9 (ADR 0012 replaces the read endpoint planned here).
  - Reviewed independently by three reviewers (security on each side, permissions and data integrity). Their findings are fixed, each with its regression test, or tracked in §8 (ADR 0012, "Review").
- **A platform flag** (`web` or `desktop`, `src/lib/platform.ts`), swapped by file, for the few differences (done): Install App hidden (its entries, and the early install-capture script), and the read paths below. External links need no flag: the shell's native handler opens them (phase 7).
- **No writes on read paths in the copy** (`SYNC.md` §1) (done). On the web, a first read creates a missing team or lineup, and the Leaderboards load summarises games and works out and stores the multikill champion rates. On the device none of them writes:
  - a missing team is an error until the first pull brings it ("The team has not been synced to this device yet.");
  - a missing lineup reads as the empty one the web would create, written nowhere;
  - games arrive as the server summarised them;
  - the champion rates are read as the server stored them, never worked out; without them the board holds each game to its role's rate and says so.

  The copy's session is read-only once migrated (`apps/desktop/src/platform/db-prepare.ts`, run where each session starts), so a write that a read path still attempts fails instead of changing the copy. A desktop sweep renders every page of `src/app` from the demo copy, for a member and for the administrator, with no write refused (`apps/desktop/e2e/read-paths.spec.ts`). Admin → Data is visited, but its module cannot load on the desktop (§8), so none of its read paths run there. The sweep finds the writes that the demo data sets off, and it found the champion rates, which the inventory had missed. The demo copy already holds a team and a lineup, so the two writes that run only when theirs is missing are held branch by branch by `tests/db/desktop-read-paths.test.ts`.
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

- **Paths on every host** (done). The desktop build compares files by their real paths, so how its resolver spells a module's id (the separator, the case, a link, a mapped drive) does not decide whether a swap, a stub or a check applies (`apps/desktop/build/paths.ts`). How Rolldown's native resolver writes ids on Windows cannot be read from the installed packages, and has not been seen. Every swap is resolved at the start of each build and when the development server starts, and each step fails a build in which it matches nothing it should; a swap that may match nothing is listed as standing, with its reason. At the end of each build the module graph is read by real path: the build fails if a module the desktop replaces is in the page's modules with an importer other than its own replacement, or in the database worker's at all, if an unreplaced module of `src/server/actions` is in either, or if one file is in the graph under two ids. Tested locally, with Windows' rules and real builds of fixtures; not run on Windows (D5's Windows job would run the unit tests and the build there).
- **The release build.**
  - Leaves out: the demo database, source maps and the test hooks (ADR 0003).
  - Fewer, larger script chunks, so the security policy header shrinks from about 17 KB.
  - Icons, and one place for the version.
- **The local database's lifecycle.**
  - Its schema comes from the web's own migrations, and an update applies the new ones.
  - An integrity check runs on opening.
  - A damaged copy is deleted and synced again, after its pending changes are kept: the outbox lives where a damaged copy cannot take it with it. Today a copy that cannot be opened or migrated stops the start with its reason (`apps/desktop/src/platform/db-connect.ts`, ADR 0013's review); recovery starts from that report.
- **Window and shell.**
  - Size and position remembered natively. A minimum size that suits the one-screen desktop pages (`docs/RESPONSIVE.md`).
  - One instance: a second launch brings the first to the front.
  - The web view never leaves the app's origin. Https links open in the system browser, from a native handler, and every other scheme is refused. New-window requests are handled the same way.
  - Release builds have no developer tools.
  - The window appears when the first page is ready, on the theme's background, with the native title bar kept (Windows' snap layouts, accessibility).
- **Images** (ADR 0014, written in this phase). The server's image routes (avatars, banners, branding) and Data Dragon are served from a native disk cache. It fetches only from those two sources, with the session attached only for the server's. CommunityDragon (rank emblems, role icons) is proposed as a third cached source, and the shipped resource icons (`public/resource-icons/`) go into the build.
- **Build-time settings the web reads from its environment**: the time zone (`NEXT_PUBLIC_UNIIVERSE_TIME_ZONE`) from the server's snapshot or the build, so a deployment in another zone shows the same times on both clients.
- **The desktop workflow** (D5): the desktop client's specs on Linux. On a Windows runner: the build with MSVC, `cargo test` (the Credential Manager test included), and the native check through Microsoft's Edge driver.

**Exit:**

- the release build passes the desktop suite and the native check;
- local schema upgrades and recovery from a damaged copy are tested;
- with D5, the shell's tests and native check pass on Windows.

### Phase 8: authentication and secure local storage

- **Server.**
  - `POST /api/desktop/session` (sign-in) and `POST /api/desktop/session/end` (sign-out), with the web's own checks and throttle.
  - The bearer check in the shared guards.
  - An additive migration: a nullable column marking desktop sessions.
  - The lifetime the owner chooses (D1), and the signed-in devices list if the owner chooses option B.
- **Desktop.**
  - The sign-in screen: the web's own page, submitting through the native command.
  - The session snapshot.
  - Sign-out deletes the copy, after offering any pending changes.
  - A different member signing in on the device deletes the previous copy first.
  - After expiry the copy stays on disk but is not shown.
- **At rest:** as the owner acknowledges or chooses (D4).
- **Security review:** several reviewers (`CLAUDE.md` §8).

**Exit:**

- server tests on PostgreSQL 16: successful and refused sign-ins, the throttle, inactive accounts, temporary passwords, unfinished setup, bearer refusal (expired, revoked, deactivated, malformed), and revocation on a password change;
- the native check runs against the real endpoints on a local server;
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

- the sync status model: last sync, running, pending changes, offline, failed, retry;
- the adaptive cadence;
- retries with backoff;
- recovery after a long absence.

**Exit:**

- protocol, catalogue and endpoint tests pass on PostgreSQL 16;
- a desktop syncs end to end against a local server;
- each endpoint's CPU and egress are measured against ADR 0009: locally first, and deployed with D7;
- several reviewers (permissions, data integrity) have read it.

### Phase 10: existing feature integration

Every row of `FEATURE_PARITY.md` gets its desktop implementation:

- writes through the action RPC, with their offline class;
- on-demand reads, cached;
- desktop counterparts for the API routes (images, view mode, sign-out, freshness, brand upload);
- a server status snapshot for Admin System Health and Data & Integrations;
- no background jobs on the device: the server runs them.

**Exit:** no gap row remains, unless the owner accepts it; each row's desktop test passes.

### Phase 11: UI and UX parity

- **Visual parity.** Web and desktop screenshots of each page are compared at the same window size.
- **Desktop adaptations**, designed in the shared design system:
  - the sync status, and the freshness and offline indicators;
  - keyboard navigation;
  - scaling at 100, 125, 150 and 200%;
  - resizing against the one-screen pages.
- **Refinements** toward the directive's "premium" feel go into the shared system, which both clients get. They are reviewed with screenshots, and approved design decisions are kept (directive §13).
- **Accessibility:** axe on the desktop's pages.

**Exit:** the visual parity and accessibility suites pass, and the scaling checks pass on Windows.

### Phase 12: offline functionality

- **Offline reading.** Pages read the copy offline and show how fresh it is (`SYNC.md` §11).
- **Offline writes.**
  - Consequential writes are refused, with the input kept.
  - The personal writes on the list queue in the outbox, and a conflict is shown instead of overwritten.
  - On-demand data not kept says so.
- **Recovery** on reconnection, and after a long absence (a fresh snapshot).
- **Every failure mode the directive lists** (§14) has a test: a slow, missing or intermittent connection; Riot or database outages; an interrupted sync; an expired session; the app ended during a write; a failed update; a damaged copy.

**Exit:** the offline and failure suite of `TESTING.md` passes.

### Phase 13: performance optimisation

Meet the targets of `PERFORMANCE.md` on the Windows reference machine, with the levers P2 measured:

- fewer queries a page;
- caching across navigations, invalidated by sync;
- no query waterfalls.

**Exit:** the targets are met; otherwise each miss is measured, explained and accepted by the owner.

### Phase 14: security review

- **A threat model of the desktop:** the commands, the token, the copy, the updater, the sync scope, the action RPC, the security policy, navigation.
- **Several independent reviewers** of authentication, the sync scope, the RPC and the updater.
- **An exposure audit** of the public repository's history and its Actions logs, for secrets and personal data, reported as counts only. GitHub's secret scanning and push protection are already on (`SECURITY.md`).
- **Dependency audits:** `pnpm audit` and `cargo audit`.
- **A scan of the release build** for server variable names and values, source maps, the demo database and test hooks.

**Exit:** no critical or high finding open; the rest tracked here.

### Phase 15: comprehensive automated testing

`TESTING.md`'s matrix is complete:

- every category of the directive's §18 has its suite, at its required level;
- the desktop workflow, parity, visual, accessibility, performance, installer and update tests run in CI.

**Exit:** everything passes on the release candidate's commit.

### Phase 16: installation and update infrastructure

- Code signing (D2), the update key (A5) and hosting (D3).
- The release workflow, which is the owner's approval as a new workflow.
- Icons, the Start menu, uninstalling, and keeping local data across upgrades (the fixed origin).
- Versions and channels, the update prompt, recovery from a failed update, and the rollback procedure.
- New documents: `docs/2.0/INSTALL.md` (installing on Windows) and `docs/2.0/RELEASING.md` (releasing and rolling back).

**Exit:** installing, upgrading with data kept, uninstalling, updating and a failed update are tested on a Windows runner and on real hardware.

### Phase 17: independent quality review

Reviewers read the whole 2.0 change against `main`: correctness, security, parity, and whether the documents match the code.

**Exit:** no critical or high finding open.

### Phase 18: private release candidate

1. The owner's approvals: D8, after A2 and a fresh backup that passes; A6.
2. The server additions merge to `main` in batches under the deploy budget, with the Vercel install filter and ignore-script change (ADR 0001).
3. The Production check passes; `auth-audit` runs after the migration.
4. The signed installer is published on the chosen channel.
5. The consolidated handover report (directive §21) is written.

**Exit:** the owner can install the release candidate.

### Phase 19: owner acceptance testing

The owner's checklist: install, sign in, use it offline, two devices in step, the website beside it, and an update from one candidate to the next. Defects are fixed in a new candidate.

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
- **Full CI on 2.0 work.** A ready pull request into `uniiverse-2.0` runs the web's full CI: its `pull_request` trigger has no branch filter. With D6, topic branches go through such pull requests and are merged into `uniiverse-2.0` once CI is green. Never into `main`.
- **Reviews** follow `CLAUDE.md` §8. One independent review of shared architecture. Several reviewers for authentication, permissions, sync scope and the updater.
- **This plan is updated** with each phase: its status, the decisions, the found items and the log.

## 5. The owner's decisions and actions

Each decision gives the options, the recommendation, the reasons and the consequences. The details are in the record named. Work continues on everything a decision does not block.

### Decisions

| # | Decision | Recommendation | Blocks |
|---|---|---|---|
| D1 | **The desktop session's lifetime** (ADR 0006). A: 24 hours, as the web. B: 7 days, absolute. C: 30 days. | **B**, with a "signed-in devices" list on both clients so a member can end any device's session. B brings back a form of "remember this device", which the web retired, so it needs explicit approval. Without an answer the app uses A. | Phase 8's setting (built with A meanwhile) |
| D2 | **Windows code signing** (ADR 0008): Azure Artifact Signing (about $9.99 a month; individuals in the USA and Canada only), an OV certificate (about $150–300 a year), SignPath (free, needs an open-source licence; SignPath is named as publisher), or the Microsoft Store. | **Artifact Signing** if you are an individual in the USA or Canada, or an organisation in the USA, Canada, the EU or the UK. **Otherwise an OV certificate** with cloud signing. Unsigned is not acceptable for anyone's machine. Nothing will be bought without your approval. | Distributing the release candidate (phases 16, 18) |
| D3 | **Where installers and updates are hosted** (ADR 0008). A: a private GitHub repository's releases, with short-lived download addresses from the server. B: Supabase Storage. C: the public repository's releases. D: by hand. | **A**, with D for the first candidate if A is not ready. A needs a private repository and a read-only token set as a server secret, both your steps. | Phase 16 |
| D4 | **The local copy at rest** (ADR 0004). Protected by the Windows account and device encryption, holding only what its member may see, or application-level encryption on top. | **The Windows account and device encryption** (BitLocker or Device Encryption where your machines have it). Application-level encryption means a different storage layer: weeks of work for little gain while the key stays in the same account. | Nothing now. Needed before the release candidate |
| D5 | **A desktop build-and-test workflow**: a new workflow, so your approval (`CLAUDE.md` §6; outline in `TESTING.md` §5). On ready pull requests that touch `apps/desktop/` or shared code, and by hand: a Linux job runs the desktop client's specs. A Windows job builds the shell with MSVC, runs `cargo test` (Credential Manager included) and runs the native check in WebView2. | **Approve.** Standard runners, Windows included, cost no Actions minutes on this public repository. Without it, nothing is "tested on Windows" until your PC is used. | "Tested on Windows" for phases 7 onwards |
| D6 | **A standing approval to merge 2.0 pull requests into `uniiverse-2.0`** once their full CI is green. Never into `main`. | **Approve.** `CLAUDE.md` §4 asks for your approval of each merge; this gives it for the 2.0 branch only. Without it, work is committed straight to `uniiverse-2.0`, and CI runs only when a pull request is opened for a batch. | The flow of 2.0 work through CI |
| D7 | **A deployment that is not production**, to measure the desktop endpoints' cold starts and test the server additions. (a) Vercel preview deployments of the 2.0 branch, with Preview-only variables pointing at a second, free Supabase project holding synthetic data, after A3. (b) A second Vercel project and database. (c) None: measure locally and accept the cold-start risk until production. | **(a).** No new paid service. A3 must come first, or a preview could reach production's database (`PRESERVATION.md` §6). Previews are started only by hand for these measurements. Their function use probably counts against the same Hobby allowances, so a measurement is a few dozen requests. | Phase 9's deployed measurement; "tested in an isolated environment" |
| D8 | **Deploying the server additions to production** (phase 18, asked then): the sync table and triggers, the sessions column, the `/api/desktop/` endpoints, the Vercel install filter and ignore-script change. | Asked at phase 18, after A2 and a fresh backup run that passes. | Phase 18 |

### Actions

| # | Action | When | Where |
|---|---|---|---|
| A1 | Protect the baseline with a tag and a ruleset (optional) | Any time | `PRESERVATION.md` §7, item 1 |
| A2 | Prove your copy of the backup passphrase | Before D8 | `docs/BACKUPS.md`, "Open and check a backup" |
| A3 | Production secrets for Production only | Before D7 (a); it also protects 1.0 today | `docs/OWNER_ACTIONS.md`, item 7 |
| A4 | Keep the environment variable values, `UNIIVERSE_AUTH_SECRET` above all, beside `BACKUP_PASSPHRASE` | Any time | Your password manager |
| A5 | Generate the update signing key pair, and keep the private key in two places | Phase 16 | `pnpm --dir apps/desktop exec tauri signer generate` (ADR 0008) |
| A6 | Update UNIIVERSE's product page in Riot's Developer Portal for the desktop client, and submit it for audit. Or first ask Riot whether a new client needs one | Before distribution; asking early avoids a wait | ADR 0007 |
| A7 | A Windows PC for acceptance: yours, and ideally one with Windows 10 | Phase 19 | ADR 0002 |

### Questions from the inventory

From `FEATURE_PARITY.md`, "Open questions for the owner". Each has a default, used until you answer.

| # | Question | Recommendation | Blocks |
|---|---|---|---|
| Q1 | **The privacy notice.** (a) A new paragraph for the desktop: a member's computer keeps a copy of what they may see; signing out deletes it; an erasure reaches every device. The notice's wording is yours (22 Oct 2026), so the paragraph is drafted for your approval. (b) Separately, a 1.0 error: the notice says Resources loads each site's icon from that site (`src/app/privacy/page.tsx`, line 268), but the icons ship with the app and nothing is loaded from the sites (`src/components/resources/resource-icon.tsx`). | **(a)** drafted in phase 18 and shown to you before the release candidate. **(b)** corrected now, on `main` through a pull request, with your approval of the sentence. Until then the notice overstates what is shared, which errs on the safe side. | (a) the release candidate; (b) nothing |
| Q2 | **A signed-out desktop.** Only the sign-in, or also the public team page? The public page would need a public read from the server, since a signed-out device holds no copy. | **The sign-in only.** The public page stays the web's; a signed-out desktop then needs no server read without a session. | Nothing: built as the sign-in only |
| Q3 | **The web-only entries.** Accept as web only: `/setup` and `/recover` (the first setup, and the owner's recovery with the setup key), Install App and the installed web app, field metrics, the old-address redirects, and the server endpoints `/api/global-builds`, `/api/health`, `/api/jobs/[job]` and `/api/vitals`. | **Accept.** Each is the server's or the browser's: the desktop is itself installed, measures its own speed in phase 13, and has no address bar. | Phase 10's "no gap row" |
| Q4 | **The desktop's name.** The window title, the installer and the Start menu entry are "UNIIVERSE", fixed at build, while the web's product name follows Branding. (a) Keep the fixed name. (b) Follow Branding where it can: the window title at run time, through a new named command (ADR 0002); the installer's name stays fixed. | **(a)**, for one name across the window, the installer and the Start menu, and no new native command. Branding still shows inside the app. | Nothing: built as (a) |

1.0's own owner checklist (`docs/OWNER_ACTIONS.md`) stays separate and unchanged.

## 6. Release checklist

**Before the private release candidate is given to anyone:**

1. Every exit criterion of phases 6–17 is met, or its deviation is accepted by the owner and recorded here.
2. `FEATURE_PARITY.md`: no gap row, and the parity tests pass.
3. The security review has no critical or high finding open.
4. `TESTING.md`: every category is at its required level, including the shell, installer and updater "tested on Windows", and installing and updating "tested on real hardware".
5. The release build holds no server variable name or value (`RIOT_API_KEY` among them), no source maps, no demo database and no test hooks; its security policy is the committed one.
6. Signing is in place (D2), the update key exists (A5), hosting is set up (D3), and Riot's registration is updated (A6).
7. The server additions are on production: A2; a fresh backup run that passes; D8; batches within the deploy budget; the Production check passing; `auth-audit` after the migration. For this candidate and every later one, production already holds every migration and sync catalogue change the build carries (`SYNC.md` §14).
8. The endpoints' measured Active CPU and egress are recorded against ADR 0009.
9. The handover report is written.

**Before the final release:** the owner's acceptance (phase 19), the documents matching the implementation, `CLAUDE.md` updated, and a rehearsed rollback: a fixed version published, and an earlier signed installer reinstalled.

## 7. Risks

| Risk | Mitigation |
|---|---|
| **Desktop pulls and cold starts exhaust Vercel's Active CPU** (it ran out on 8 Nov 2026) | Adaptive cadence and an idle fast path (`SYNC.md` §12); a small sync bundle; measured before release (D7) and in the owner's Usage readings after. Then a slower cadence; a paid plan only by the owner's choice (ADR 0009). |
| **First syncs and fresh snapshots exceed Supabase egress** (5 GB a month) | 2.5–4 MB per device; Tier C on demand and kept; images never from Supabase Storage. |
| **WebView2 behaves differently from the Chromium measured** (storage, speed) | Windows checks from phase 7 (D5), real hardware before the candidate. |
| **PGlite's maturity**, and its engine (PostgreSQL 19) differing from production's (16) | The database tests run on both engines; versions pinned; a damaged copy is rebuilt from a snapshot. |
| **The renderer falls behind Next.js** after an upgrade | The desktop suite runs on shared-code changes; a Next.js upgrade waits for it to pass. |
| **Code signing comes late** (identity validation takes days) | D2 asked now; the candidate waits; nothing unsigned goes to anyone's machine. |
| **Riot's audit takes time** or asks for changes | A6 started early. |
| **The update key is lost**, and installed apps can never update | Two copies, kept by the owner (ADR 0008). |
| **A replication bug puts data on a device that its member may not see** | The catalogue test, oracle comparisons, mutation checks, several reviewers; the server scopes every request (ADR 0005). |
| **The app slows as history accumulates** | Retention (current season by default), indexes, Tier C on demand; tests at several times production's volume (phase 13). |
| **Scope grows under "premium"** | Design changes go through the shared system with screenshots, and approved decisions are kept (ADR 0010). |

## 8. Found and tracked

Items found and not yet fixed, with the phase that owns each.

| Item | Phase |
|---|---|
| The server's word on Riot (whether it holds a key; the public Riot data switch) reaches the device only once the session and each sync carry it. Until then the desktop says that Riot data is not available and offers no Refresh or rank checks (`apps/desktop/src/platform/server-facts.ts`), while the link form stays, as on the web: its action runs on the server, which may link the account while the notice says it cannot | 8, 9 |
| External links: the prototype's router calls `window.open`, and the shell has no opener yet | 7 |
| A page whose module fails to load leaves the previous page on screen with an uncaught error, where its error page belongs. Admin → Data's fails for anyone on the desktop: it reads the server database's certificates as it loads (`src/server/db/tls-probe.ts`), before the page's own access check; nothing is shown (`apps/desktop/e2e/read-paths.spec.ts`) | 7, 10 |
| React reports the router's redirect and not-found signals as console errors (its default `onCaughtError`), which buries real errors in the console | 7 |
| The minimum window (1024×680) is narrower than the one-screen pages' least size (1280×656); 150% scaling may put even a maximised window below it (not measured) | 7, 11 |
| CommunityDragon's rank emblems and role icons are refused by the desktop's image policy: fallbacks show | 7 |
| The shipped resource icons (`public/resource-icons/`, 6 files) are not in the desktop build | 7 |
| The time zone variable (`NEXT_PUBLIC_UNIIVERSE_TIME_ZONE`) is not in the desktop build, so it always uses the default; whether production sets one is not verified | 7 |
| The window title from each page's metadata is not verified natively, and the capability grants no window permission | 7 |
| The erasure records' download and the clipboard in WebView2 are not verified | 7 |
| The account guard without the identity cookie (`src/components/account-guard.tsx`); whether sign-out clears the device's cookies and local storage | 8 |
| The desktop's session snapshot is set once, from the local demo database (`?as=` or the local owner, `apps/desktop/src/main.tsx`), and nothing refreshes or clears it. It must be the server's: sent at sign-in, refreshed with each sync, cleared at sign-out or when the server refuses the session. The copy cannot supply it: it omits custom capabilities, access groups, presets and `must_change_password` (`apps/desktop/src/platform/session-state.ts`) | 8, 9 |
| The action call accepts any session's token as a bearer until desktop sessions are marked (ADR 0006's column and token prefix) | 8 |
| `changeOwnPasswordAction` checks the current password with no attempt limit, on the web too; the action call is a second way to reach it (ADR 0012's review) | 8 |
| Tauri's transport can send a command twice (its custom protocol falls back to `postMessage`), and an action call would then run twice: a call id that the endpoint runs at most once (ADR 0012) | 8, 12 |
| Inside `unstable_cache`, a desktop request's session would resolve where a web request's `cookies()` throws. No cached callback reads the session today; a guard should make that impossible (ADR 0012's review). Likewise React's `cache()` keys `getAuthState` by its database alone, so `runAsDesktopRequest` must never run inside a browser request's render or action, where it could return the cookie's cached session; its one caller today is the endpoint's route handler (phase 6's guard review) | 8 |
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
| A component that does not catch a failed action leaves its message unshown (`src/components/matches/bookmark-button.tsx`), and on a desktop offline and no-answer are routine: a desktop-wide fallback for `DesktopActionError` (ADR 0012) | 10 |
| Two actions of class O, `setCardStyleAction` and `reorderAccountsAction`, can act on another member's profile; queued offline, they must queue as Q then (ADR 0012) | 12 |
| Installed desktops and the server update separately: a change to a catalogued action's name or shapes keeps the old one until the desktops in use have updated (ADR 0012), which needs the update check's minimum version | 7, 18 |
| `matchup_notes` and `player_tags` are read by nothing but listed as undecided in the catalogue | 9 |
| Narrowing the catalogue does not reach copies already made. A table taken out of the replicated list stays in the copy even after `clearCopy`; a column later omitted keeps its value until a resync; and the client never sends or checks the protocol number, so an older client keeps what a newer server stops sending, and one whose catalogue lists a table the server dropped never completes a sync. Proposal: a digest of the catalogue in start and pull, kept in the sync state, with a resync when it changes; a resync and sign-out that empty every table, or recreate the database; a test that narrows the catalogue between two syncs (phase 6's sync review) | 9 |
| Retention keys `rank_snapshots` on `captured_at`, so the reading in effect when the window starts, even an idle account's current one, is pruned and never sent, while the web's ladder change and LP figures read it (`src/server/accounts/rank-history.ts`, `match-lp.ts`). The protocol test's oracle repeats the same rule. Keep readings by when they are in effect, and write the oracle from the readers' rule (phase 6's sync review) | 9 |
| Retention: widening the window is not recorded (the sync state does not keep it), so rows pruned earlier are not read again. If the change capture becomes a migration, the copy gets its triggers too, and `pruneRetention`, which runs with the copy's triggers on, would fire them into the copy's own `sync_log` (phase 6's sync review) | 9 |
| A session the server refuses keeps its copy: the protocol has no answer that empties it. `clearCopy` leaves the saved sync state, so sign-out must also save none (phase 6's sync review) | 8, 9 |
| Vite warns, when it loads `apps/desktop/vite.config.ts`, that the config's imports carry no file extension (the web's modules and `build/`), and that the web's modules use ESM syntax in files Node would load as CommonJS (the repository's root has no `"type": "module"`). Vite names both as unsupported by `configLoader: 'native'`, which it plans as the default in a later major version (since P1) | 7 |
| Champion images need the network (Data Dragon) | 7 |
| The development build embeds the demo database (12.6 MB) and its source maps (311 at phase 6's exit; none holds an action's source, ADR 0012); the installer needs neither | 7, 18 |
| The test hooks (`__desktopDb`, `__desktopRouter`, `__desktopNavTimings`) are always present, and so are the prototype's address parameters: `?as=` (who is signed in), `?store=` and `?riot=on`, which sets the server's facts (ADR 0013's review) | 7 |
| The security policy header is about 17 KB (312 script hashes at phase 6's native check) | 7, 13 |
| The desktop build still carries the Riot client's code, and the name `RIOT_API_KEY` in five chunks. There are messages (the jobs', the Riot client's, Admin → System's status cards and Admin → Data's credential check), and three reads of the build's fixed environment, which holds no key. The Riot client's read means `riotClient()` returns null there. Admin → System's Environment panel and Admin → Data's credential check (`src/server/riot/credential.ts`) also read it; both become server snapshots in phase 10. No key is in the build. The release scan allows no server variable name (`TESTING.md` §6): the Riot client and the server's jobs are to be left out of the desktop build | 7, 14 |
| The router's timing probe sits after the page, so it never mounts when a layout leaves its page out (My Profile without a player profile) or a page is not found: those navigations record no time on screen | 13 |
| The shell, Credential Manager, installer, updater and SmartScreen are not yet verified on Windows | 7 (D5), 16 |
| Six tables are undecided in the sync catalogue; the column review is open | 9 |
| The multikill champion rates are one `app_settings` row (`multikill-champion-rates`), and `app_settings` is undecided: until that row is replicated, the device's Leaderboards hold every game to its role's rate, and say so (ADR 0013's review) | 9 |
| CI runs no desktop suite: the desktop's unit tests, browser specs and native check run only in sessions. In CI only `tests/db/desktop-read-paths.test.ts` guards shared code against writes on read paths, and only for the four known ones (ADR 0013's review) | 7 (D5) |
| Admin System Health and Data & Integrations read server internals | 10 |
| The API routes need desktop counterparts. Among them the mode switch (`/api/mode`): Admin Mode's layout sends a non-administrator there, and the desktop shows its "does not exist" page instead of Player Mode (`apps/desktop/e2e/guards.spec.ts`) | 10 |
| The repository history and Actions logs audit for secrets and personal data | 14 |
| Dependabot alert 14 (`minimatch`, development only) | 1.0 maintenance on `main`; merged into 2.0 |
| `tests/db/rank-audit-2027.test.ts` fails on PGlite now and then: under vitest's fake timers, PGlite's `now()` follows the faked clock. CI runs the database tests on PostgreSQL 16 only, where it passes | 1.0 maintenance on `main`; merged into 2.0 |
| 1.0 documents that disagree with the code: `docs/ARCHITECTURE.md` line 218 lists the installed app's shortcuts as Team Overview, My Profile, Matches and Leaderboards (the code: My Profile, Team, Champions, Resources); `STATUS.md` line 1216 says six Meta & Trends tables wait to be dropped (migration 0068 dropped them, as its line 328 says); the privacy notice's Resources sentence (Q1) | 1.0 maintenance on `main` |
| Linux development builds: no origin-private file system in WebKitGTK; the kernel keyring needs a login session | Not a target; recorded in `FEASIBILITY.md` |

## 9. Documentation map

The documents the directive lists (§19), where each is or will be, and its state.

| Document | Where | State |
|---|---|---|
| Project overview | `docs/UNIIVERSE_PROJECT_OVERVIEW.md` | 1.0; a 2.0 section in phase 20 |
| Architecture | `docs/ARCHITECTURE.md`, `docs/2.0/decisions/` | Decisions written; a desktop chapter in phases 6 and 20 |
| Repository structure | This plan, §2; `CLAUDE.md` | Written |
| Development setup and build | `apps/desktop/README.md` | Phase 7 |
| Environment variables | `.env.example`, `docs/DEPLOYMENT.md`; the desktop's build variables | 1.0; desktop in phases 7 and 8 |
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
| Decision records | `decisions/` | 0001–0013 |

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
