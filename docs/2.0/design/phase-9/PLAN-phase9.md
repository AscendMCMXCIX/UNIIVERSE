# Phase 9 implementation plan (UNIIVERSE 2.0): synchronisation

**Basis.**
- The three final area designs in `/home/user/p9-designs`, each read in full as revised after step 4a (the certification attack, 11 Dec 2026):
  - `server.md` (1,704 lines): the contract, change capture, identity, scope on every request, the routes, versions, the action call's read positions, maintenance, counts and allowances, measurement, and the certification account's server part (§11);
  - `client.md` (1,174 lines): the sync state and fingerprints in the copy, the write paths and their guard, transport and status, the shell's age, the start gate, cadence, writes and caches, memory-only PCs and the certification client (§11);
  - `catalogue-privacy.md` (1,180 lines): what reaches each device, the rule model, retention, copies already made, the multikill notice, and the certification map (§3.14).

  Where they conflict, each claim was checked against the code (read with `git show f1c91e2:<path>` in `/home/user/uniiverse-p7`, cited file:line) or against a vendor source (cited, with the date read). §1 settles each conflict.
- The brief, `/home/user/p9-designs/BRIEF-rerun.txt`: premises 1–13 bind this plan. ADR 0022 (the desktop requires the internet; accepted 11 Dec 2026), with ADR 0011, 0017, 0020 and 0021, the register's D5, D7, D8, AW3 and AW5, `CLAUDE.md` §8–9 and `docs/2.0/PLAN.md`, read at the docs branch `m1/records` (1584c7c) in `/home/user/p7-m1-docs`.
- Phase 9's text is `PLAN.md:253–294` at 1584c7c; its exit items are :288–294. PLAN §1 is :25–38; the milestones are :114–120; the §8 rows are :496–582. Rows are cited at 1584c7c. Phase 8's 8x edits PLAN.md first, so 9ad re-reads every row at its own base.
- Phase 8's plan, `/home/user/p8-designs/PLAN-phase8.md` (1,791 lines), read in full. Its sub-steps are the interfaces phase 9 builds on, cited by id and line (§2). Its form and its rules (§0) are this plan's model.
- Heads read on 11 Dec 2026: the phase 7 branch `2.0/phase-7-desktop-foundation` at f1c91e2, the base of the client design and of every design's certification section; the docs branch `m1/records` at 1584c7c. The catalogue's other sections read foundation 74a4a02, local-copy 8695755 and windows-ci 8acfd90; its `desktop.yml` lines are windows-ci's (fact 7). Every sub-step re-reads the lines it edits, at its own base, before changing them.
- This plan was written read-only. Nothing was built, run or committed. Every level below is a target, not a result, and every cost figure is a design estimate until 9r or 9ac measures it.
- This revision applies the 13 settlements of the plan's independent check (11 Dec 2026). The text before them is `/home/user/p9-designs/PLAN-phase9.before-settle.md`.
- A fix round then settled four problems that a check of this revision found: the build SY14's clock offset lives in (9ab, SY14), the hidden copy's case in WebView2 (SY14), the secret's rotation note in every text that describes the secret (9p, 9ad), and P12's scan of the new page modules (9s). The text before that round is `/home/user/p9-designs/PLAN-phase9.before-fix.md`.
- The main session then settled that check's two nits: K9's order on `sync-erasure.test.ts` now matches the critical path (9o and 9k in either order, 9v's case after 9o's), and §0's per-commit rule and §8's step 5 lint 9ab's feature-gated code.

**Facts corrected while checking.** Each changes a design, phase 8's plan or PLAN.md.
1. **The Windows job's limit is 100 minutes, not 75.** `desktop.yml:223–229` at f1c91e2 sets `timeout-minutes: 100`, from measured step times: about 64 minutes for a pull request's run, 44 of them the browser specs. `desktop-workflow.test.ts:265` holds it. The limit has been 100 since f2414bf (phase 7). `PLAN.md:555` and phase 8's "75" (`PLAN-phase8.md:353`, :592 in 8b, :1601) predate the change; phase 8's lanes are told so before M8 (§2). Phase 9's every-run step, and a dispatched run with phase 8's steps, are budgeted against 100 (K7).
2. **Three 1.0 suites also start with `sync-`.** `tests/db/sync-deadlines.test.ts`, `sync-leases.test.ts` and `sync-overlap.test.ts` test 1.0's Riot account sync. At f1c91e2 the only replication suites are `sync-catalogue.test.ts` and `sync-protocol.test.ts`. The catalogue's Windows step (`vitest run tests/db/sync- src/sync/`) would run all five. Its path filter entry `tests/db/sync-*.test.ts` would start both Desktop jobs on changes that only the website reads, against `desktop-workflow.test.ts:162–173`. K7 names the suites instead.
3. **A dispatched run is not "Tested in CI".** PLAN §1 means "on a pull request" (:33). The catalogue's step 1 ("Tested in CI, through the desktop workflow, started by hand") is corrected: a dispatched run gives "Tested on Windows" for what ran there, and "Tested in CI" waits for the ready pull request (§0).
4. **The website shows the jobs' warnings only to `manage-data`.**
   - `ShellStatus.warnings` is "shown in Admin Mode (Data & Integrations, System Health), never in the global header" (`src/components/app-shell.tsx:30`).
   - Only `/admin/data` (`page.tsx:96–103`) and `/admin/system` (`page.tsx:105–109`) render them. Both pages call `requirePageAccess("manage-data")` (data :32, system :57).

   This settles the question that server.md 11.12 leaves open (K11).
5. **The postcheck can only throw.**
   - `postcheck` (`apps/desktop/src/platform/db-check.ts:155–165`) looks for missing tables and reads first pages.
   - Every failure is a `StageError`, so it takes phase 7's damaged path, counted against `MAX_AUTO_REBUILDS_24H = 2` (`copy-lifecycle.ts:203`).

   So counts compared there (catalogue §3.8) cannot refill one table (K4).
6. **The multikill rates module** is `src/domain/multikill-champion-rates.ts`; `src/server/repositories/multikill-champion-rates.ts` does not exist at f1c91e2. Step 4a's comment corrections apply to:
   - `src/domain/multikill-champion-rates.ts:26–28, :60–61`;
   - `src/server/leaderboards/multikill-rates-row.ts:23`;
   - `src/server/leaderboards/multikill-rates-store.ts:17–20`.
7. **`desktop.yml`'s lines.** At f1c91e2 the triggers are `:80–118`: `pull_request` at :81, its `paths` at :91–105 and `workflow_dispatch` at :109. The catalogue's :50, :57 and :70 are windows-ci 8acfd90's.
8. **The empty-schema image is phase 8's.** f1c91e2 has no image builder: nothing matches in `apps/desktop/src`, `scripts` or `build`. 8s and 8ac add it (`PLAN-phase8.md:1097`, :1300). So server.md's "built with the flag as well" (:407, :1259) changes phase 8's image script, in 9j.
9. **PostgreSQL 17 on the runner.** server.md and client.md name 17.12 for the runner's PostgreSQL. Phase 8's 8b starts the image's `postgresql-x64-17` service (`PLAN-phase8.md:585`), so its minor version is the image's. The step prints the version it ran, and every result names it.

---

## 0. Rules for every sub-step

**Branches and lanes**
- The phase branch is `2.0/phase-9-sync`, in `/home/user/uniiverse-p9`. It is created off `uniiverse-2.0` once phase 7's pull request has merged (M1), so the lanes that need nothing of phase 8 can start (§2).
- Each lane is a branch `2.0/phase-9-<lane>` in its own worktree `/home/user/uniiverse-p9<letter>` (§2).
- **M8** is phase 8's merge into `uniiverse-2.0`.
  - At M8, `uniiverse-2.0` is merged into the phase branch with a merge commit.
  - Every lane then merges the phase branch forward before its next step.
  - §2 lists the conflicts expected there; each is small.
- Before a step that depends on another lane, merge the phase branch into the lane. Never rebase, amend or force-push.
- After its review, a lane is merged into the phase branch locally, with a merge commit.
- There is one phase 9 pull request, from the phase branch into `uniiverse-2.0`.
  - It stays a draft until M8 and wave 1 are merged, then it is marked ready.
  - From then on, push the phase branch once per wave: each push costs a CI run of about 30 minutes plus the Desktop jobs.
  - If `uniiverse-2.0` moves again, merge it into the phase branch.
- **Merging (D6, ADR 0020).** The pull request merges only once:
  - every required check on its latest commit has passed: CI and its gate, and Desktop on Linux and Windows;
  - its high-tier review is settled;
  - it is up to date with `uniiverse-2.0`.

  It merges with the merge method and the expected head SHA, after phase 8, and never into `main`.

**Commits**
- At least one commit per sub-step. The message says what is done and what is next. "Done" names the tests run and their counts, the level reached, and the id and result of the lane's last Windows run.
- A Windows run's result goes into the lane's next commit, because the run happens after the push.
- Each lane lists its PLAN §8 row changes in its last commit message.
- The hot documents are edited once, in 9ad: PLAN.md, SYNC.md, TESTING.md, FEATURE_PARITY.md, PERFORMANCE.md, `docs/HOSTING_USAGE.md`, `docs/BACKUPS.md`, the register, the decisions README and `apps/desktop/README.md`.
- A document that a test holds to the code changes in the code's own commit:
  - `docs/DATABASE_PERMISSIONS.md` and `CHURN` change with the migration (CLAUDE.md §2, the migrations row; `backup-script.test.ts`; the permissions document's test);
  - `desktop-workflow.test.ts` changes with `desktop.yml`.

**Every commit runs** (in the Linux development container):
- `pnpm verify`;
- the desktop typecheck and `test:unit`;
- the specs it touches;
- if `src/server`, `src/sync`, `drizzle` or `tests/db` changed: the `tests/db` files for what changed, on PostgreSQL 16 at `TEST_DATABASE_URL` (a loopback server, one database per lane) and on PGlite. The whole folder runs when the migration or shared server code changed (CLAUDE.md §2);
- if `src-tauri` changed: `cargo test`, `cargo clippy --all-targets -- -D warnings` (on the host and with `--target x86_64-pc-windows-gnu`), the same two clippy runs with 9ab's cargo feature once 9ab has added it (`--features <it>`), and `cargo fmt --check`. The workflow's clippy steps stay featureless (K7 limits workflow edits to 9a and 9ac), and the WebDriver builds compile the feature's code without linting it, so these local runs are what lints it;
- if the bundle changed: `pnpm --dir apps/desktop build`, which runs the release scan;
- if `.github/workflows` changed: `actionlint` and `desktop-workflow.test.ts`.

Before M8, phase 9's lanes run only their own suites, so that the container's CPU stays with phase 8's waves. Whole-folder `tests/db` runs wait for M8.

**Windows runs (D5)**
- **How to start a run.**
  1. Push the lane's commit to `2.0/windows-check/p9-<lane>`. Pushes there are fast-forward only. If a fast-forward is impossible, use a new name; never force.
  2. Start the workflow by hand on that ref: `gh workflow run desktop.yml --ref 2.0/windows-check/p9-<lane>`, or the API's dispatch (`POST …/actions/workflows/desktop.yml/dispatches` with the ref; `desktop.yml:26–30`).

  A push alone starts nothing (`desktop.yml:31`).
- One ref per lane keeps the per-ref concurrency group (`desktop.yml:120–122`) from cancelling another lane's run.
- **When to run.** Each sub-step marked "Windows" gets one dispatched run after its commit.
  - A failure is fixed by a new commit and one new run.
  - Manual runs are not looped (CLAUDE.md §5). A re-run is allowed only for a failure clearly unrelated to the code, and at most once (CLAUDE.md §6).
- **Dispatch-only steps** count only from a dispatched run on the commit concerned. They are phase 9's "Sync tests on PostgreSQL 17", and phase 8's server check and local modes A and B, which carry 9ac's rows. If the dispatched run is split (K7), a row group counts only from the run whose input selects it.
- **Windows first** (the owner's request): 9a's step and its baseline run first in wave 0, before any lane relies on a PGlite result from Windows, and 9ab's clock tests are dispatched in wave 0.

**Verification levels** (PLAN §1, :25–38)
- **Tested locally:** the Linux development container (PGlite and PostgreSQL 16, Chromium, WebKitGTK).
- **Tested in CI:** the ready pull request's runs: the web's CI, with `postgres:16`, and the Desktop workflow's jobs. A dispatched run is not CI (fact 3).
- **Tested in an isolated environment:** D7's local production-build harness: `next start` on its own PostgreSQL 16 database with synthetic data at ×1 and ×5, through phase 8's `local-server.mjs` (register D7 :292–306).
- **Tested on Windows:** a named test that passed in the Windows job of a Desktop run (K8). The claim names where the test ran:
  - Node: the db suites on PGlite, or on the runner's PostgreSQL 17 (fact 9);
  - Playwright's Chromium;
  - WebView2 in the shell, through the native check.

  Only the native check's rows claim WebView2. PostgreSQL 16 claims come from CI and the container.
- **Implemented:** `cfg(windows)` Rust that only clippy's windows-gnu check has compiled.
- Phase 9 reaches neither "Tested on real hardware" (phase 18, A7) nor "Verified against production" (D8, phase 18).

**Hard rules**
- **No production database.** No 2.0 code, test or harness connects to it.
  - The harness refuses any database host but loopback or the CI service (8b).
  - No production URL or secret appears in any file, variable or workflow.
- **One migration, additive.** 0078 is phase 9's only database change:
  - four new tables;
  - statement-level capture triggers on existing tables, generated from the catalogue;
  - the log's epoch row.

  It is numbered after phase 8's 0077, and drops, renames and rewrites nothing. It reaches production only under D8, at phase 18: after a fresh backup run that passes, with none running at the merge, and with the owner's "go".
- **The desktop is never an authority.** The server computes every scope, every redaction it sends and every permission, on every request. The client's rules can only remove more (`redactRow` on both sides).
- **Local retention never deletes server data.** W5 and W6 are local, and copies never capture (K5).
- **No personal data in output** (the repository is public):
  - outputs print counts and booleans only;
  - accounts are synthetic, with passwords random per run and never printed;
  - markers are random per run;
  - no username, Riot ID, PUUID, email or token is ever printed.
- **No paid services.** Standard GitHub-hosted runners only.
- **No new workflow, job, trigger, schedule or matrix** (CLAUDE.md §6).
  - Phase 9 adds steps to the existing Windows job only (9a).
  - The existing pull request trigger's path list gains only the files its own test requires (K7).
  - A dispatched run that does not fit the job's limit is split across dispatch inputs of the existing workflow, which choose the rows that run, never across a new workflow, job or schedule: those need the owner's approval (CLAUDE.md:66).
  - A step's or the job's limit changes only in 9a, or in 9ac for the SY rows' steps, within GitHub's per-job maximum, with `desktop-workflow.test.ts` in the same commit (K7).
- **Local figures are labelled "local: synthetic data, no network, no cold start".** Three things are measured with the network and cold starts only in D8's measuring run, at phase 18 (D7; ADR 0022 decision 1):
  - the start, with the server's check and the first pull;
  - the share of pulls that land cold, at 180 s and at 480 s;
  - the day model.
- **Nothing claims a level it has not reached.**
  - A sub-step's level is a target until its runs pass.
  - A figure is an estimate until 9r or 9ac measures it.

**Shared resources in the development container**
- One native check at a time (driver port 4444), and one local-mode run at a time (port 3000). Phase 9 shares both with phase 8's lanes while both phases run.
- Each phase 9 lane sets its own `DESKTOP_E2E_PORT`, from 3291 to 3296. Phase 8's lanes use 3281–3286.
- `tests/db` uses one database per lane (`uniiverse_p9<letter>`). `local-server.mjs` creates and drops its own.
- 9r's measured runs pin the server to one CPU and run alone: no other build, test or measurement runs in the container meanwhile.

**Reviews and fixes**
- Phase 9 is high risk throughout under ADR 0020: synchronisation, privacy, permissions, data integrity and a migration. §4 lists the reviews.
- Every finding is first reproduced by a failing test (or a failing Windows check), then fixed. The test stays as its regression test.
- One fix round per finding. A later review reads only the diff since the last.

---

## 1. Conflicts between the three designs (K-items)

**K1. One writer for the contract, `src/sync/protocol.ts`.**
- **The conflict.** Server S1, catalogue step 3 and client C0 each edit protocol.ts. At f1c91e2 it is 82 lines: `SYNC_PROTOCOL = 1` at :11, the version 1 cursor codec at :19–26, `ScopeView` at :36. Phase 8 also adds two constants there: `CHANGE_LOG_RETENTION_DAYS = 30` (8g, `PLAN-phase8.md:772`) and `HIDDEN_COPY_MAX_DAYS = 30` (8q, :1038; server.md §7.1 item 5).
- **Settled.** 9h (server lane) writes the whole contract, in wave 0:
  - the request and answer types, with `asOf?: number` on `StartAnswer` and `PullAnswer`, for certification only (server.md 11.12);
  - the version 2 cursor `"<xid>.<id>.<e8>.<u8>"`, with `encodeCursor`, `parseCursor` and `compareCursor`. Client C0's parse and compare live here, once;
  - `SUPPORTED_PROTOCOLS` and `PROTOCOL_KEYS`;
  - `ScopeView` version 2, exactly as catalogue §3.2 defines it;
  - the table snapshot request of K2;
  - `MAX_VISIBLE_WAIT_MS = 480_000`.

  The two constants are phase 8's. At M8 the merge keeps phase 8's lines (`PLAN-phase8.md:826`: whichever phase merges second merges the other forward), and 9h's tests import them.
- **Why.**
  - Three lanes writing one small file would conflict at every merge.
  - The cursor's parse and compare must be one function on both sides: the server's floor check and the client's reach to a write's cursor (client.md 3.13) use it.

**K2. The table snapshot request.**
- **The conflict.** Catalogue §3.11 (the refill) sends `{tables, fresh: true}`. server.md §3.1 defines `{cursor, table, after, owners, full | refill}`.
- **Settled.** server.md §3.1's shape; client.md 7.3 asks for the same.
  - The catalogue's refill (§3.8, steps 3–4) fetches each table with `refill: true`, resuming by `after`.
  - Growth reads send `owners`.
  - The catalogue's text is corrected in 9ad.
- **Why.**
  - Only the server's shape resumes a page sequence (`after`) and reads a grown owner set (`owners`).
  - In both designs a table snapshot never moves the pull cursor (catalogue §3.12, the endpoint lane).

**K3. `SyncStateV2`.**
- **The conflict.**
  - Catalogue §3.8 has `cursor` as "xid8 as text", `caughtUpAt: string | null` and a separate `dbIdentity`.
  - client.md 3.2 adds `client: ClientState`.
  - Step 4a adds `asOf`.
- **Settled.** The state keeps the catalogue's members: `protocol`, `schemaLevel`, `serverOrigin`, `scope`, `keyId`, `heldFrom`, `tables`, `refillPending` and `counts`. Then:
  - `cursor` is K1's version 2 string;
  - `caughtUpAt` is `number | null`, in milliseconds (phase 8's K5, `PLAN-phase8.md:283`);
  - there is no `dbIdentity`: the cursor's `e8` and `u8` carry the database's identity, and a mismatch is `resync: "foreign"` (server.md §3.3);
  - `client: ClientState` (client.md 3.2) and `asOf: number | null` (certification only) are added.

  It lives in `src/sync/state.ts` (client lane, 9s), stored in the copy's `desktop.sync_state`.
- **Why.**
  - One identity, carried where the server checks it.
  - One unit of time across the session, the facts and the sync.

**K4. Where counts and fingerprints are compared.**
- **The conflict.**
  - Catalogue §3.8 compares counts "in phase 7's postcheck after opening", and accepts that "an older file with equal counts is not detected".
  - client.md 3.2 and 3.4 compare in the runner. They add per-table fingerprints in `desktop.table_fp`, copied into the state's row in the same commit, and `verifyCopy` at each opening on disk.
- **Settled.** The runner compares, as client.md 3.4 designs.
  - The postcheck gains only `checkSyncState`: a missing or unreadable state table is damage.
  - The catalogue's "Limit" note is replaced by the fingerprints, which detect an older file with equal counts.
- **Why.**
  - The postcheck can only throw into the rebuild path (fact 5). A count or fingerprint mismatch needs one table's refill (catalogue §3.8, "Refill").
  - PGlite runs with fsync off (`-F`; client.md §2 cites `dist/chunk-GE4YWJAD.js`). Pages left stale by a power cut are the case `PLAN.md:561` names.

**K5. `pruneRetention`, and triggers in the copy.**
- **The conflict.**
  - server.md §3.15 keeps a desktop unit test, "pruneRetention adds no sync_log row".
  - Catalogue §3.7 and client C0 remove `pruneRetention` (`src/sync/apply.ts:219–235`), whose deletes run "with the copy's own rules on" (:216).
- **Settled.** `pruneRetention` goes (9s). Retention is the enforce that ends each write path (catalogue §3.7). The test becomes two:
  - "a prepared copy has no `sync_capture_%` trigger" (9j, from the copy flag at `db-prepare.ts:64`);
  - "a write path's retention deletes add no `sync_log` row" (9s, in `sync-client-apply`).
- **Why.** Together they close both causes of `PLAN.md:531`, and the test then guards code that exists.

**K6. The compaction statement.**
- **The conflict.**
  - Catalogue §3.12 gives one unbatched `row_number()` delete over the whole log.
  - server.md §3.12 gives `compactLog(db, {batch: 20000})`: `DISTINCT ON (tbl, k, owner)`, marker rows (`~%`) left out, and a comparison by `(xid, id)`.
- **Settled.** server.md's statement (9k), tested by the catalogue's property test (§4, P15).
- **Why.**
  - Both keep the newest entry per (tbl, k, owner) below the horizon.
  - Only the server's statement is bounded per statement, within the maintenance's 5 s budget (server.md §3.12).
  - Only the server's statement never touches the epoch row.

**K7. The db suites on the Windows runner.**
- **The conflict.**
  - Catalogue step 1 adds an every-run step, "Sync tests on PGlite", running `vitest run tests/db/sync- src/sync/`. It widens the path filter with `tests/db/sync-*.test.ts` and `tests/db/helpers.ts`.
  - server.md §6 and client.md §6 add dispatch-only steps, on PostgreSQL 17 and on PGlite.
  - Catalogue §9 rejects PostgreSQL 17 as an exit check.
- **Settled (9a).**
  - **One every-run step, "Sync tests on PGlite".** It runs the named list `SYNC_SUITES` (the replication suites and `src/sync/`) through a small script that spawns vitest without a shell, with `TEST_DATABASE_URL` unset.
  - **One dispatch-only step, "Sync tests on PostgreSQL 17".** It runs after phase 8's PostgreSQL start (8b), on its own database, and prints the server's version (fact 9).
  - **The path filter and the workflow test.**
    - The filter gains exactly the files the steps read outside `apps/desktop` and `src/`: the suites by name; `tests/db/helpers.ts`; `tests/db/desktop-copy-harness.ts`, which `sync-protocol.test.ts:7` imports; and the root `vitest.config.mts`, which the step's vitest reads (its `tsconfigPaths` and its include list).
    - `INPUTS` holds only files that exist, because its case requires each to exist (`desktop-workflow.test.ts:169`): `tests/db/helpers.ts`, the harness, today's two suites (`sync-catalogue.test.ts`, `sync-protocol.test.ts`) and `vitest.config.mts`.
    - A separate case holds that the filter matches every `SYNC_SUITES` name, whether or not its file exists yet.
    - A sub-step that adds a suite later adds it to `INPUTS` in the same commit only if K9 lets it edit the test. K9 lets none of them, so 9ae's exit check (§8, step 9) requires every listed suite to be present.
    - The three 1.0 suites of fact 2 join `NOT_INPUTS`.
    - A new test case holds that every `tests/db/sync-*.test.ts` is either in `SYNC_SUITES` or listed as 1.0's, with its reason.
  - **The time budget: two runs, both against the job's 100 minutes (fact 1).**
    - **A pull request's run:** about 64 minutes at f1c91e2 (`desktop.yml:223–228`), plus the PGlite step. If it would pass 85 minutes, the PGlite step becomes dispatch-only, and its test changes in the same commit (9a).
    - **A dispatched run:** the pull request's run, plus phase 8's dispatch-only steps (an estimated 25–40 minutes, not measured, and estimated against a 19-minute run: `PLAN-phase8.md:353`), plus the PostgreSQL 17 step and 9ac's rows. It may pass 100 minutes before phase 9 adds anything.
    - **When they are measured.** 9a records both on its first run, the dispatched one with phase 8's estimate in place of its steps until M8. Both are measured again at M8, with phase 8's steps in place, and again after each wave that adds specs or suites: one dispatched run on the phase head, and, from wave 1, the ready pull request's run. Each figure goes into the wave's merge commit and the pull request's ledger.
    - **If the dispatched run does not fit,** it is split across dispatch inputs of the existing Desktop workflow. A boolean input, off unless ticked like `package_checks` and `bitlocker_probe` (`desktop.yml:109–118`; `DISPATCH_INPUTS`, `desktop-workflow.test.ts:117`), chooses which rows run, so each group runs in a dispatched run of its own. Never a new workflow, job or schedule: those need the owner's approval (CLAUDE.md:66).
    - **A limit** of a step or of the job may be raised within GitHub's per-job maximum, only in the sub-step named for it: 9a, or 9ac for the SY rows' steps. `desktop-workflow.test.ts` changes in the same commit.
    - This rule replaces the designs' "no input is added" (server.md:1209, client.md:924).
- **Why.**
  - The filter must hold every file the jobs read and none that only the website reads (`desktop-workflow.test.ts:162–173`). `NOT_INPUTS` (:137) already holds `tests/db/desktop-read-paths.test.ts`, so a `tests/db/**` filter fails that test.
  - The triggers stay `pull_request` and `workflow_dispatch` (:140–160): no new trigger.
  - PostgreSQL 16 claims come from CI and the container, and PostgreSQL 17 results say "PostgreSQL 17".

**K8. What "Tested on Windows" means.**
- **The conflict.**
  - The catalogue counts WebView2 only ("Tested on Windows only when the native check runs the sweep in WebView2", §6 step 9).
  - server.md and phase 8 count a named test that passed in the Windows job, Chromium specs aside.
- **Settled.** PLAN §1's text, "Run on Windows with WebView2 and Credential Manager" (:35), read the way phase 7's record applies it:
  - the Windows job's unit tests and builds count as Windows evidence for what they exercise (:195, :197);
  - browser specs there ran in Playwright's Chromium, not in WebView2 (:193).

  So every claim names its engine (§0):
  - a db suite on the runner is "Tested on Windows (Node, PGlite)";
  - a page is "Tested on Windows (WebView2)" only from the native check.
- **Why.** It keeps the record's own usage, and no claim says WebView2 where WebView2 did not run.

**K9. Who edits which file.**
- **The conflict.** The designs overlap on:
  - `src/sync/apply.ts`, `client.ts` and `state.ts` (catalogue step 5, client C0);
  - `src/server/sync/pull.ts` (catalogue step 4, server S5);
  - `src/server/sync/scope.ts` (catalogue step 3, server S4, phase 8's 8z);
  - `apps/desktop/src/platform/db-prepare.ts` (server S2, client C1);
  - `desktop.yml` (catalogue step 1, server §6, client C10);
  - the shell's `PAGE_REQUESTS` (server S5), beside client C2's `server.rs`.
- **Settled.** Each file has one owning lane (§2's lanes):
  - **The catalogue lane (K)** owns the rules, as libraries:
    - `src/sync/catalogue.ts`, `audience.ts`, `rules.ts`, `redact.ts`, `digest.ts` and `retention.ts`;
    - `src/server/sync/schema-columns.ts` and `stand-in.ts`;
    - the audience sets in `scope.ts`.
  - **The server lane (S)** owns the contract and the read path:
    - `src/sync/protocol.ts` (9h);
    - `pull.ts`, which becomes `src/server/sync/read.ts`, `sync-call.ts` and `bucket.ts` (9m), calling K's libraries;
    - `readScopeInputs`, the pure `computeScope` and its memo, around K's sets and below 8z's null return (9l);
    - `certification.ts` (9q).
  - **The log lane (L)** owns the change log and what runs beside it: `capture.ts` (9i), the schema and 0078 (9j), `maintenance.ts` with the erasure's and the reconcile's changes (9k), the action call's changes (9o), `counts.ts` and `limits.ts` (9p), the end-to-end erasure test (9af), and `scripts/sync-measure.ts` (9r).
  - **The client lane (C)** owns `apply.ts`, `client.ts` and `state.ts`, which apply K's rules and K3's state, and the runner's modules (9s, 9t, 9v, 9w and 9x).
  - **The copy lane (D)** owns `sync-copy.ts`, `db-prepare.ts`, `db-check.ts` and `copy-lifecycle.ts` (9y, 9z), and the start's files: `sync-gate.ts`, `start.ts` and `start-screen-model.ts` (9u).
  - **The shell lane (N)** alone edits `src-tauri`, the three sync entries of `PAGE_REQUESTS` included (9aa). It also owns `native.ts`, `sync-transport.ts`, `sync-status.ts` and `connection.ts`, and, for the clock offset (9ab), the WebDriver build's configuration (`apps/desktop/scripts/webdriver-build.mjs` and its test) and the harness's page clock (`apps/desktop/scripts/native-check-clock.mjs`, new).
  - **`desktop.yml` and its test** are edited by 9a, and by 9ac only to raise the SY rows' step limits or to split the dispatched run (K7). Later rows go into existing steps: 9ac uses phase 8's local-mode steps. A sub-step that adds a suite does not edit the test, so it adds no `INPUTS` entry (K7).

  Where a sub-step must edit a file another lane owns, the plan fixes the order. The later sub-step merges the phase branch forward before it edits the file:
  - `catalogue.ts`: 9b, then 9j's four `NOT_REPLICATED` entries, then 9f;
  - `db-prepare.ts`: 9j's copy flag, which must land with the migration, then 9y's `prepareSyncSchema` and `checkSyncState`;
  - `sync-call.ts`: 9m, then 9n, then 9p's allowance check and counts, then 9q's certification branch;
  - `action-call.ts`: 9m's import of `cursorAfterWrites` from `read.ts`, then 9o;
  - `tests/db/sync-erasure.test.ts`: first L's two sub-steps, 9o's read position and 9k's server cases with the reconcile's, in either order (once 9m merges, L does 9o first, so that 9v is not held: the critical path); then 9v's interleaving with its mutation, after 9o's; then 9af's end-to-end set;
  - `apply.ts`: 9s, then 9x's certification mode;
  - `sync-status.ts`: 9aa, then 9x's `asOf`.
- **Why.**
  - One writer per file at a time, in a known order.
  - The libraries are tested on their own and called from both sides, never copied.

**K10. Migration 0078.**
- **The conflict.**
  - server.md §3.2 creates three tables: `sync_log`, `sync_counts` and `desktop_sync_usage`. §11.3 adds a fourth, `certification_frozen`.
  - `desktop_sync_usage` references `sessions`, and `certification_frozen` references 0077's `certification_windows` (`PLAN-phase8.md:649`).
- **Settled.** One migration, 0078, written in 9j after M8. It holds:
  - all four tables;
  - the generated capture block;
  - Row Level Security and the grants block for each table.

  Its number, its drizzle snapshot (which chains from 0077's) and its hash are final only after M8. Before M8, no lane generates a migration: on `uniiverse-2.0`, a generate would take 0077's number.
- **Why.**
  - Drizzle's journal and snapshots chain by number.
  - 0077's own hash is final only once phase 8 merges.
  - One migration means one lock window, not two (server.md §3.2: `lock_timeout` 2 s, `statement_timeout` 5 s).

**K11. The jobs' warnings in the member path's `shell`.**
- **The conflict.** server.md 3.7 sends `shell.warnings` to every member. They hold job names and stored error text (`src/server/ops/shell.ts:34–42`). 11.12 asks whether that is right.
- **Settled, by parity with the website.**
  - `shell.warnings` is `[]` unless the session may open `manage-data`'s pages.
  - For the certification account it is always `[]`, with `staticUpdatedAt` null (server.md 11.8).
- **Why.** The website renders the warnings only on `/admin/data` and `/admin/system`, both behind `manage-data` (fact 4). Sending more would show members what the website does not. This follows the website, so it is not the owner's.

**K12. The label for local figures.**
- **The conflict.** server.md §3.14 and client.md §5 label them "local: no network, no cold start".
- **Settled.** "local: synthetic data, no network, no cold start", on every local figure: in code output, documents and records.
  - A "cold" local figure is the first request after a server restart, so it covers module load only.
  - Launch to first page with the network and a cold start is measured in D8's run at phase 18.

**K13. The day model.**
- **The conflict.**
  - server.md §5.3 models about 880 pulls a team-day: 8–12 CPU-s warm.
  - client.md §5 models about 1,000 pulls on a typical day, 2,600 on a heavy one and 3,500 on an extreme one: 52 CPU-s at 15 ms, over B7's 48.
- **Settled.** The client's pull counts, priced at the server's per-request costs as 9r measures them.
  - B7 and B8 are judged on the typical and the heavy day.
  - The extreme day is reported beside them, with its levers in server.md §5.3's order:
    1. the routes' cold start;
    2. one route for the three kinds;
    3. the pace, only where pulls stay warm.
  - The cold sensitivity stays premise 9's: +26, +53 or +132 CPU-s at 5, 10 or 25% of about 1,060 pulls.
- **Why.**
  - The client counts returns, reaches and busy pulls, which the server's 880 leaves out.
  - The server knows what a pull costs.
  - Both stay estimates until 9r (local) and D8's run (production).

**K14. The log's size.**
- **The conflict.**
  - server.md §5.3: about 1.7 MB a day raw, and 10–12 MB compacted at 30 days (B11: 15 MB).
  - Catalogue §5: 8,064 confirmation entries a day, about 2.3 MB raw, and 68 MB at 30 days uncompacted.
- **Settled.** 9r's replayed day measures both the raw growth and the compacted size, and B11 judges the compacted size. The catalogue's one-hour confirmation bucket stays the second egress lever at ×5 (server.md §5.3).

**K15. The pace in the catalogue's costs.**
- **The conflict.** Catalogue §5 prices pulls at SYNC.md §12's 60 s pace. Premise 5 makes it 180 s while a window is visible, with every wait capped at 480 s.
- **Settled.** 9ad re-bases the catalogue's figures in SYNC.md §12. No code reads them.

**K16. Where the disk refusal lives.**
- **The conflict.**
  - Encryption-gate §2.5 (phase 8's protection record) places the refusal of unmarked answers "in the copy worker".
  - client.md 3.3 places it in `copyWrite`, the copy's single write entry, backed by a permit at BEGIN, a confirm at COMMIT and a latch.
- **Settled.** In `copyWrite`, through the guard it is given: 9s's entry point calls 9y's `DiskGuard`, and W1–W4 refuse an answer without the mark. The sync record amends the protection record (§5).
- **Why.**
  - The worker sees only SQL.
  - Only `copyWrite` knows which answer's rows a transaction writes (W1–W4), so only it can refuse an answer that lacks the shell's `disk` mark.

**K17. Physical remnants after a narrowing or an erasure.**
- **The conflict.**
  - client.md 3.17 (1) lets the Windows scan decide between two options:
    - `VACUUM FULL` in W5, without `CHECKPOINT`;
    - "recording the risk under D4's protection at rest".
  - `PLAN.md:275` requires "the copy compacted or rebuilt after a narrowing and after a pull that carries an erasure, with a test that the removed values are gone from its files".
- **Settled.** 9ac's remnant scan decides between two remedies:
  - `VACUUM FULL` in W5;
  - a rebuild: W6, then a full sync into fresh files. PGlite 0.6.1's OPFS pool truncates an unlinked file to 0 (client.md 3.17).

  Recording the risk is not an option inside phase 9. If neither remedy clears the values, that is a deviation from `PLAN.md:275`, and it goes to the owner (release checklist item 1).
- **Why.**
  - The exit text decides, not the design.
  - A rebuild costs one full sync (2.5–4 MB) per affected copy, and narrowings and erasures are rare.

---

## 2. Order of work

### What phase 9 needs from phase 7 (merged at M1)

Phase 7's pull request merges at M1 (D6). Phase 9 uses its parts as built, read at f1c91e2:

| Phase 7 part | Where | What phase 9 does with it |
|---|---|---|
| The copy's files, worker and lifecycle (7n, 7o) | `copy-files.ts`, `db-worker-body.ts`, `copy-lifecycle.ts` (`MAX_AUTO_REBUILDS_24H = 2` at :203) | 9y adds the `downloading` and `catchingUp` stages and `OpenedCopy.origin`; W1–W6 run through the worker's write lock |
| The opening (7m) | `db-prepare.ts:50–79`: `runMigrations` :64, the postcheck :70, read-only :74 | 9j sets the copy flag before :64; 9y adds `prepareSyncSchema` and `checkSyncState` |
| The postcheck | `db-check.ts:100–165`: `CATALOGUED` :110, `postcheck` :155–165 | 9y adds the reason `sync-state`. The `desktop` schema stays outside `CATALOGUED`'s `public` check (catalogue §7) |
| The router (7i) | `apps/desktop/src/router/` | Used as built: 9u mounts nothing before the gate |
| The action call (6b) | `server-actions.ts:172–175, :201–211`; `src/server/desktop/action-call.ts:205–207` (`cursorAfterWrites`) | 9o adds `readAt`, version 2 write cursors, the tick and the guard; 9v reaches a write's cursor before the page renders again, and has `server-actions.ts` call `noteServerAnswered()` on any answer from the server, its JSON 500s included (client.md 3.7) |
| The relay | `native.ts:140–143` (`ServerReply`), :178–188 (`serverRequest`); `src-tauri/src/server.rs` | 9aa adds `stamp` and the certificate-date detail |
| The swaps | `apps/desktop/vite.config.ts` (`SWAPS`, `build/platform-swap.ts`) | 9v swaps the freshness watcher (`src/components/ui/freshness-watcher.tsx`) |
| The test shell and the WebDriver builds (7j; D5) | `scripts/build-shells.mjs --webdriver` builds both shells with `webdriver-build.mjs`'s configuration merged in (`build-shells.mjs:22–24`, :86). That configuration opens WebView2's DevTools port for msedgedriver and sets only `app.windows` (`webdriver-build.mjs:45–53`), and its builds never ship (register D5). The release shell's WebDriver build is the one phase 8's local-mode steps drive: `native-check.mjs`'s default `--build release` (:4), signed in through the form (LM3, `PLAN-phase8.md:1333`), in the disk pass mounted at the release identifier's folder (:618). The test shell's start makes its copy from the demo image, takes its session from `?as=` and has no server (`src/testing/start-inputs.ts:6–10`, :87–103); its `.test` folder lies outside the disk pass, where the gate chooses Memory (`PLAN-phase8.md:465`) | 9ab puts the clock offset's cargo feature, and the capability for its command, into the WebDriver configuration, and the harness moves the page's clock from outside through that build's DevTools port. The offset is not in the test flavor. 9ac's rows, SY14 included, run in the release shell's WebDriver build |
| The Windows job (D5) | `desktop.yml:218–240`, 100 minutes (fact 1); the dispatch inputs `package_checks` and `bitlocker_probe` (:109–118) | 9a adds two steps, and records the pull request's and the dispatched run's budgets (K7) |
| The replication prototype (6d) | `src/sync/{catalogue,audience,columns,protocol,apply,client}.ts`; `src/server/sync/{pull,scope,capture}.ts` | Rewritten by K, S, L and C (K9) |

### What phase 9 needs from phase 8 (M8)

Each row is a sub-step of `PLAN-phase8.md`, at the line where it starts. Phase 9 designs against them and does not redesign them. The changes column lists what phase 9 needs changed (server.md §7.1, client.md 7.2, client.md 3.7, server.md 11.12, catalogue §7, fact 8), numbered once, X1–X13. Phase 9 makes each change itself, after M8, unless phase 8 has already made it; each change is a named commit in the sub-step listed below the table, reviewed with that sub-step, and each sub-step cites its ids.

| Phase 8 (line) | What phase 9 uses | Change phase 9 needs | Needed by |
|---|---|---|---|
| 8d (:641) | 0077: `sessions`' new columns, `users.certification`, `certification_windows` | None. 0078 chains from it (K10) | 9j |
| 8e (:676) | `runDesktopSessionCall` with `accountEnded`, the browser 403, 503, `logDesktopStop`, `answer()` and `readBody()` in `session-call.ts`; `desktop-routes.test.ts` and its allowlist | **X4:** the 401 body stays free of copy instructions (server.md §7.1, change 4) | 9m |
| 8g (:767) | The session snapshot builder; `facts.changeLogRetentionDays` and `CHANGE_LOG_RETENTION_DAYS` (K4, :265); times in milliseconds (K5, :283) | **X1:** export the builder, and give `tests/db` a bearer-session fixture (server.md §7.1, change 1). **X2:** `Session` exposes what `computeScope` reads: effective permissions with preset-derived capabilities, `playerId`, `isAdmin`, `certification` and the open window's id (change 2) | 9l, 9m, 9s |
| 8h (:802) | The revocation suite, "sign out everywhere" included | None | 9m's tests |
| 8i (:815) | D4 #3: `players.notes` leaves the copy; `writeRows` drops it | **X7:** its test asserts through the catalogue's rule API, so it passes under both `omit` and `never` (catalogue §7) | 9b |
| 8k (:895), K6 (:291) | The commands; `PAGE_REQUESTS`, an exact allowlist with copy-only kinds; `serverRequest`'s signed-out rule; the page's refresh, `sessionStatus({refresh: true})` (K6, :294), which 8s's start, 8v's session-watch and `SESSION_ACTIONS` (:1200) call | **X13:** phase 8's refresh calls `noteServerAnswered()` on any answer from the server; only that note turns a network failure into `notApplied` (client.md 3.7). It is made where the page receives the refresh's answer, in `native.ts`, so every caller has it. 9aa also adds the three sync entries | 9aa |
| 8l (:936) | The timeouts, unchanged | None | 9aa |
| K1 (:124; `decideStart` :139), 8o (:989), 8s (:1076) | The start: rows 10–14 behind the check, the early check, Memory mode (the worker's `"memory"` mode, `copy` from the status), the empty-schema image (:1097) | **X10:** start.ts adopts the newer of the check's snapshot and the gate pull's, by `serverTime`; the check's answer exposes its `serverTime`; start.ts stays the only writer (client.md 7.2, change 3). **X6:** the image is built with the copy flag (fact 8) | 9u, 9j |
| 8q (:1036) | `HIDDEN_COPY_MAX_DAYS = 30` in `src/sync/protocol.ts` | None (K1) | 9h, 9t |
| 8t (:1143) | `loadDocument` (desktop-session.md:661) | None | 9w |
| 8u (:1164) | The protection lines | **X12:** the start screen's line for `protectionChanged` after a reload in a changed Disk process (client.md 7.2, change 5) | 9u |
| 8v (:1194) | Session-watch: 60 s checks while visible | None | 9w |
| 8z (:829) | The certification session; `syncScope` null for it; the prelude option `{certification: "allow"}`; the action call's 403 for this account | **X3:** the prelude option applies to the three sync routes (server.md §7.1, change 3). **X5:** the switch-on action calls `freezeCertificationData` after `openCertificationWindow` commits (server.md 11.12's sixth change to §7.1) | 9m, 9q |
| 8ab (:1255) | The `disk` mark; the kinds `protectionChanged` and `protectionUnread`; `session_status`'s `copy`, `reason` and `changed` | **X8:** the write permit: `session_status({write: true})` makes sure of a full confirming reading no older than 45 s, renewing it for up to 5 s, and answers `write: {ok, ageMs}`; a plain `session_status()` takes no reading (client.md 7.2, change 1). **X9:** room in `ServerReply` for `stamp` beside `disk` (change 2) | 9y, 9aa |
| 8ac (:1298) | The memory-only start's target: ≤ 10 s median and ≤ 15 s p95 at 10 Mbit/s, with the check and the full sync | None | 9z, 9r |
| 8b (:572), 8c (:602), 8w (:1314) | `local-server.mjs`; `createSyntheticMember` with the `administrator` and `certification` kinds; the PostgreSQL 17 step; local modes A and B; the disk pass; their `desktop.yml` steps | None numbered. Their steps meet 9a's in `desktop.yml` at M8 (below). If the SY rows do not fit the local-mode steps' limits, 9ac raises them, or splits the dispatched run by an input (K7) | 9a, 9r, 9ac |
| The session generation (8j, 8k, 8p) | Sign-in, sign-out and `end_account` | **X11:** each calls `connection.reset()` (client.md 7.2, change 4) | 9ab |

**Where each change is made:**
- X1 and X2 in 9l;
- X3 and X4 in 9m;
- X5 in 9q;
- X6 in 9j;
- X7 in 9f's first commit, in wave 1: 8i's test reaches the phase branch only at M8, and it asserts through 9b's rule API;
- X8 in 9y;
- X9 and X13 in 9aa;
- X10 and X12 in 9u;
- X11 in 9ab's wiring.

Confirmed, not changed: "with each sync, from phase 9 … reloads the document once" (desktop-session.md:853–861) is implemented by 9w's canonical comparison.

### Which lanes start before M8, and on what base

The phase branch is created at M1 from `uniiverse-2.0`, which then holds phase 7 but not phase 8. Before M8, the lanes write new modules only, plus these small, known conflicts with phase 8, resolved at M8's merge:
- `protocol.ts` (9h) against 8g's and 8q's constants;
- `catalogue.ts` (9b) against 8d's two `NOT_REPLICATED` entries and `users.certification`'s omission (`PLAN-phase8.md:656`), and against 8i's `notes` change;
- `apply.ts` (9s) against 8i's `notes` change;
- `scope.ts` (9c) against 8z's null return;
- `desktop.yml` and `desktop-workflow.test.ts` (9a) against phase 8's steps and their cases: 8b's PostgreSQL start, build and server check (`PLAN-phase8.md:584–593`), 8c's local modes A and B (:627), 8l's every-run proxy step (:944) and 8w's step limits (:1317).
  - **The order:** phase 8's steps first, then 9a's, with the PostgreSQL 17 step after 8b's PostgreSQL start.
  - **One limit case:** the test keeps a single case for the job's limit.
  - **The limit is 100 minutes** since f2414bf (phase 7, fact 1). Phase 8's "75-minute" text (`PLAN-phase8.md:353`, :592, :1601) is out of date, as is its "the dispatch to no inputs" (:349; f1c91e2 has two). Phase 8's lanes are told so before M8, so that 8b's case does not pin 75.

No lane generates a migration before M8 (K10).

Wave 0 runs before M8: 9a's PGlite step, 9b–9e, 9h, 9i, 9s, and 9ab's core.

**If M8 is late.** Once phase 8's wave 3 has merged into its phase branch, the L, S and D lanes may start 9j, 9l, 9m and 9y on lane branches that merge `2.0/phase-8-desktop-sessions`. Those branches merge into phase 9's branch only after M8. 0078 is generated again if 0077 changed in between.

### Lanes

| Lane | Worktree | Branch | Sub-steps | Starts | Waits for |
|---|---|---|---|---|---|
| Catalogue and privacy (K) | `/home/user/uniiverse-p9k` | `2.0/phase-9-catalogue` | 9a–9g | M1 | 9a's PostgreSQL 17 step and 9f: M8. 9g: 9m and 9t |
| Server (S) | `/home/user/uniiverse-p9s` | `2.0/phase-9-server` | 9h, 9l, 9m, 9n, 9q | 9h at M1 | 9l: M8. 9m: 9j, 9l. 9q: 9m, 9f |
| Log (L) | `/home/user/uniiverse-p9l` | `2.0/phase-9-log` | 9i, 9j, 9k, 9o, 9p, 9af, 9r | 9i at M1 | 9j: M8. 9k and 9o: 9m. 9p's wiring: 9n. 9af: 9m and 9v. 9r's measured runs: 9q |
| Client (C) | `/home/user/uniiverse-p9c` | `2.0/phase-9-client` | 9s, 9t, 9v, 9w, 9x | 9s after 9h | 9t: 9aa, 9ab; its runner tests 9m. 9v: 9o. 9w: 9u. 9x: 9q |
| Copy and start (D) | `/home/user/uniiverse-p9d` | `2.0/phase-9-copy` | 9y, 9z, 9u | M8 | 9y: 8ab, 8s, 9s. 9u: 9t |
| Shell (N) | `/home/user/uniiverse-p9n` | `2.0/phase-9-shell` | 9aa, 9ab | 9ab's core at M1 | 9aa: 8k, 8ab. 9ab's wiring: M8 |
| Phase branch | `/home/user/uniiverse-p9` | `2.0/phase-9-sync` | 9ac, 9ad, 9ae | Wave 5 | Waves 1–4 |

**Dependencies between sub-steps:**
- **K:** 9a, then 9b → 9c → 9d; 9e beside them; 9f after 9b and M8; 9g after 9m and 9t.
- **S:** 9h → (M8) 9l → 9m (with 9j) → 9n → 9q (with 9f).
- **L:** 9i → (M8) 9j → 9k, which merges after 9m because its identity and horizon tests read through 9m's routes and read path; 9o after 9m; 9p's module after 9k, its wiring after 9n; 9af after 9m and 9v; 9r's method early, its measured runs after 9q.
- **C:** 9s (with 9h and 9b) → 9t (with 9aa, 9ab; runner tests after 9m) → 9v (with 9o) → 9w (with 9u) → 9x (with 9q).
- **D:** 9y (with 8ab, 8s, 9s) → 9z; 9u after 9t.
- **N:** 9ab's core → (M8) 9aa → 9ab's wiring.
- **Phase branch:** 9ac needs every lane; then the panels and fix rounds; 9ad; 9ae.

### Merge waves

0. **Wave 0, between M1 and M8, on lane branches:** 9a's PGlite step and its baseline run (Windows first), 9b, 9c, 9d, 9e, 9h, 9i, 9s, and 9ab's core with its clock tests dispatched. Each merges into the phase branch after its lane review.
1. **M8.** `uniiverse-2.0` is merged into the phase branch, the listed conflicts are resolved, and every lane merges forward. One dispatched run on the phase head measures both Windows budgets again, with phase 8's steps in place (K7).
2. **Wave 1:** 9a's PostgreSQL 17 step, 9f, 9j, 9l, 9y, 9aa, and 9ab's wiring with the clock offset. Then the phase pull request is marked ready.
3. **Wave 2:** 9m, then 9k, 9o and 9t (each after 9m), and 9z.
4. **Wave 3:** 9n, then 9p, then 9q (the order on `sync-call.ts`); 9u; 9v (after 9o); 9g.
5. **Wave 4:** 9w, 9x, 9af (after 9m and 9v), and 9r last.
6. **Wave 5, on the phase branch:** 9ac; the panels (§4) and their fix rounds; 9ad; 9ae.

After each of waves 1–4 that adds specs or suites, both Windows budgets are measured again (K7).

**The critical path.** In agent-days after M8, with one agent per lane, two chains meet at 9x:
- **The server chain:** 9l (1.5) → 9m (3.5) → 9n (1) → 9q (3), ending about day 9.
- **The client chain:** 9t, which finishes about a day after 9m merges, so about day 6 → 9v (2) → 9w (2, with 9u from D), ending about day 10. It is now the longer chain. 9v also waits for 9o, so once 9m merges, L does 9o first (about day 6) and 9k's remaining part after it.
- **The finish:** 9x (1) → 9ac (4) → the panels and their fix rounds (about 4) → 9ad's last part (about 1, drafted during the panels) → 9ae (1).

That is about 21 agent-days. With Windows turnaround and the review slack of §9, it is 21.5–24.5.
- The certification chain is the server chain: 9j and 9l → 9m → 9q, ending about day 9. 9x then waits for the client chain, and ends about day 11.
- The other lanes finish earlier:
  - L, apart from 9af and 9r's measured runs, about day 7.5 (9k merges after 9m); 9af about day 9; 9r about day 10;
  - D about day 8;
  - N about day 4;
  - K about day 7.5.
- **What the check's settlements changed here** (against 18.5, and 19–22, before them): 9m, 9v and 9w each grew by half a day, so the client chain ends 1.5 days later and becomes the longer; 9ac grew by a day, half of it the fix round's hidden copy in WebView2 (SY14). 9k now waits for 9m, and the new 9af waits for 9m and 9v; both end before 9x starts, so neither is on the path. 9u, 9aa and 9ab grew too: 9u ends with 9v, about day 8, and N ends before 9m, so the path does not move.

### Risks the order is built around

1. **Phase 8's interfaces arrive late or change.** Phase 9 names each one by sub-step (above). It asks for thirteen changes, X1–X13, each small, and makes them itself if phase 8 has not. A changed interface reopens only the sub-step that uses it.
2. **0078 depends on 0077.** Its number, snapshot and hash are final only after M8 (K10). Generating it early would take 0077's number.
3. **The Windows job's time against its 100 minutes.** Two budgets, both recorded by 9a and measured again at M8 and after each wave that adds specs or suites (K7):
   - a pull request's run, about 64 minutes at f1c91e2: beyond 85, the PGlite step becomes dispatch-only;
   - a dispatched run, which with phase 8's estimated 25–40 minutes may pass 100 before phase 9 adds anything. If it does not fit, it is split by a dispatch input of the existing workflow, never a new workflow, job or schedule (CLAUDE.md:66), and a limit is raised, within GitHub's per-job maximum, only in 9a or 9ac. The exit then needs one dispatched run per row group (§8, step 11).
4. **The cold share cannot be seen locally.** A local server never reclaims an instance (server.md §3.14, :987). On the typical day (about 1,060 pulls, about 16 CPU-s warm at 15 ms), B7's 48 CPU-s holds only while about 6% or fewer of the pulls land cold (premise 9: +26 CPU-s at 5%, +53 at 10%). D8's run measures the share at phase 18, and the levers are ready (K13). Phase 9 reaches no level for the share: a deviation from premise 9, which asks for it locally first (`BRIEF-rerun.txt:114`), recorded in the sync record (§5) and in §8.
5. **The apply's time, with the fingerprint triggers.** `desktop.table_fp` adds a trigger per replicated table in the copy (client.md 3.4). W1's budget is 100 ms at p95, the permit, the confirm and the triggers included; its fallback is applying in the worker (client.md 3.17, risk 2). `verifyCopy` must end before the check's answer at p95 on the runner; otherwise the boot lever of client.md 3.4 applies (client.md §5). 9t times both locally, and 9ac on Windows at p95.
6. **WTS registration and the window subclass** can be tested on the runner only with synthetic `WM_POWERBROADCAST` and `WM_WTSSESSION_CHANGE` messages (9ac). Real lock, suspend and resume wait for phase 18 (A7). The subclass stays "Implemented" until 9ac.
7. **No power cut on the runner.** The stale-page case of `PLAN.md:561` is emulated: pages restored from an older copy of the files. Real power loss waits for phase 18.
8. **The freeze's races run only on PostgreSQL 16.** PGlite is single user and single connection (its README.md:126, read 11 Dec 2026), so its runs cannot race. The races run in CI and the container. On Windows they run on PostgreSQL 17, dispatch-only.
9. **Phase 10 owns the certification pages.** Phase 9 delivers the map, the data, the `asOf` date and the handoff's tests, written to fail. The pages' five rules are phase 10's (§7).
10. **K17 is decided late, in 9ac.** If neither remedy clears the values, the owner hears at once, before the panels.
11. **Production evidence waits for D8.** The cold share, launch to first page with the network, the return after 10 minutes, the day model, and 0078 on production are all measured or applied at phase 18 under D8.
12. **The page clock first runs in WebView2 in 9ac.** SY14's 30-minute and lock cases need 9ab's page clock, driven through the WebDriver build's DevTools port. 9ab proves it locally in Chromium only; 8a's F0 already reaches that port in WebView2 with the same protocol, on every run. If it cannot run in WebView2, the main session decides, and no hook goes into the release flavor in its place (9ac).

---

## 3. Sub-steps

Every sub-step follows §0. "Windows" names what runs on the runner:
- **the PGlite step:** the every-run "Sync tests on PGlite" (K7);
- **the PostgreSQL 17 step:** dispatch-only;
- **the existing steps:** the desktop unit tests, `cargo test` and the browser specs in Playwright's Chromium;
- **phase 8's local-mode steps:** dispatch-only, through 8w's harness.

Each level is a target (PLAN §1). "Tested in CI" is reached once the ready pull request's runs pass on a head that holds the sub-step.

### Catalogue and privacy lane (K)

**9a. The Windows steps, Windows first.** Applies K7 and K8 (catalogue step 1, corrected by facts 1–3).
- **When.** Two commits, then the budget's measurements:
  - the PGlite step and its baseline run, first in wave 0;
  - the PostgreSQL 17 step in wave 1, once 8b's PostgreSQL start is on the phase branch;
  - both budgets measured again at M8 and after each wave that adds specs or suites (K7). A commit follows only if a budget forces a change: the PGlite step made dispatch-only, a split input, or a raised limit.
- **Files:**
  - **`.github/workflows/desktop.yml`, in the existing `windows` job only:**
    - "Sync tests on PGlite", on every run: `node apps/desktop/scripts/run-sync-suites.mjs`, with `TEST_DATABASE_URL` unset;
    - "Sync tests on PostgreSQL 17", on `workflow_dispatch` only, after 8b's PostgreSQL start. It runs the same list on its own database, with `timeout-minutes: 15`, and first prints the server's major and minor version (fact 9).
  - **`apps/desktop/scripts/run-sync-suites.mjs` (new):**
    - `SYNC_SUITES` names every replication suite this plan adds, and `src/sync/`;
    - it starts vitest with `shell: false`, passing only the listed files that exist;
    - it prints the counts listed, present and passed, and nothing else;
    - its exit code is vitest's.

    The list names suites before they exist, so later lanes never edit `desktop.yml` or its test (K9). 9ae's exit check (§8, step 9) requires every listed suite to be present.
  - **The `pull_request` paths (`desktop.yml:91–105`)** gain the listed suites by name, `tests/db/helpers.ts`, `tests/db/desktop-copy-harness.ts` (`sync-protocol.test.ts:7` imports it) and the root `vitest.config.mts`, which the step's vitest reads.
  - **`apps/desktop/scripts/desktop-workflow.test.ts`:**
    - `INPUTS` gains only files that exist (its case checks each, :169): `tests/db/helpers.ts`, `tests/db/desktop-copy-harness.ts`, `tests/db/sync-catalogue.test.ts`, `tests/db/sync-protocol.test.ts` and `vitest.config.mts`;
    - `NOT_INPUTS` gains the three 1.0 suites (fact 2);
    - new cases: the filter matches every `SYNC_SUITES` name, whether or not its file exists yet; every `tests/db/sync-*.test.ts` is in `SYNC_SUITES` or in the 1.0 list with its reason; the PostgreSQL 17 step runs only on `workflow_dispatch`, with its 15-minute limit; the runner script spawns no shell;
    - the job's limit stays the one the test holds (100 minutes, :181 and :265), with one case for it, and changes only under K7's rule, in the same commit.
- **The budgets (K7),** recorded in the commit message and the pull request's ledger: the pull request's run, and the dispatched run with its parts (phase 8's steps, the PostgreSQL 17 step, the SY rows).
- **Tests:** `desktop-workflow.test.ts`; `actionlint`.
- **Windows:**
  - a dispatched baseline run on today's two replication suites and `src/sync/`, which records the PGlite step's minutes and both budgets;
  - in wave 1, one dispatched run with the PostgreSQL 17 step;
  - at M8, and after each wave that adds specs or suites, one dispatched run on the phase head, and from wave 1 the ready pull request's run, which measure both budgets again.

  If the PGlite step would take a pull request's run past 85 minutes, it becomes dispatch-only in the same commit as its test. If the dispatched run would not fit, K7's split or limit rule applies here, or in 9ac for the SY rows' steps.
- **Level:** Tested on Windows (Node, PGlite); Tested in CI once the ready pull request runs it.
- **Review:** RV-A.

**9b. The rule model and the classification.** Wave 0 (catalogue §3.3–3.6, step 2).
- **Files:**
  - **`src/sync/catalogue.ts`:**
    - one rule per column, of the kinds `send`, `never`, `to`, `standIn` and `reduce`;
    - the `CACHED` list;
    - the six undecided tables (`catalogue.ts:197–202`), `match_multikills` and `sync_log` decided;
    - the reductions `historyBackfill`, `setupDone`, `demoMark`, `publicLinks` and `multikillRates` (the last from step 4a's changes; catalogue 3.3, 3.4).
  - **`src/sync/rules.ts`:** the rule API, which both sides call.
  - **`src/sync/redact.ts`:** `redactRow`, applied by the server before it sends and by the client before it writes.
  - **`src/sync/digest.ts`:** per-table digests.
  - **`src/sync/audience.ts`:** the sets' rule, as both sides read it.
  - **`src/server/sync/schema-columns.ts`:** `schemaColumns(table)`, the database names of `getTableColumns`, intersected with the live columns (`src/sync/columns.ts`), minus `never`.
  - **`src/server/sync/stand-in.ts`:** `"~1."` plus an HMAC under the stand-in key, `HMAC-SHA256(sessionSecretValue(), "uniiverse:sync-stand-in:v1")` (catalogue §3.3). Its secret is `UNIIVERSE_AUTH_SECRET`, the "Erasure records and stand-in key" (9p); despite the function's name, it signs no session (`src/server/auth/mode.ts:42–48`). Made in the server process only.
- **Phase 8:** `players.notes` stays out of the copy under `never`. X7, 8i's test asserting through the rule API so that it passes under `omit` and `never` alike, is made in 9f, after M8 (§2).
- **Tests:**
  - `tests/db/sync-catalogue.test.ts`, extended (P1): a rule for every schema column; two fallback rows per table into a migrated PGlite copy; no unclassified table; names that look like secrets never sent; stand-in columns declared;
  - `src/sync/redact.test.ts`, with "multikillRates";
  - `src/sync/digest.test.ts`: independent of order and of CRLF;
  - the stand-in tests: deterministic, and no key material in any SQL text;
  - the columns test: a live column missing from the compiled schema is not sent (P4's server half).
- **Windows:** the PGlite step.
- **Level:** Tested locally (PostgreSQL 16, PGlite); Tested in CI; Tested on Windows (Node, PGlite).
- **Review:** RV-K.

**9c. The audience sets, the over-share fix, and ScopeView version 2.** Wave 0, after 9h (catalogue §3.2, step 3).
- **Files:**
  - **`src/server/sync/scope.ts`:**
    - the sets S, self, R, K, D, St, L, SA, CA, C, LU, T and M;
    - `TEAM_VIEW_RIGHTS` = view-team, view-players and view-teammate-stats;
    - the over-share fix, which phase 8 does not make (catalogue §7).

    It fills 9h's ScopeView type, and keeps 8z's null for a certification session at M8.
  - `src/sync/audience.ts`, to match.
- **Tests:**
  - `tests/db/sync-audience.test.ts` (P2, P13): an oracle written from the page gates, not from `scope.ts`. It has eleven viewers, with an archived player and a personal-use player kept in the lineup, and the case "Multikill own keys follow St" (step 4a's changes; catalogue §4);
  - `sync-protocol.test.ts`'s oracle replaced.
- **Windows:** the PGlite step.
- **Level:** Tested locally; Tested in CI; Tested on Windows (Node, PGlite).
- **Review:** RV-K.

**9d. Retention.** Wave 0 (catalogue §3.7, step 6).
- **Files:**
  - `src/sync/retention.ts` and the catalogue's retention rules: `rank_snapshots` kept by the reading in effect;
  - `heldFrom = RANKED_YEAR_START` (8 Jan 2026).

  `pruneRetention` goes in 9s (K5).
- **Tests:** `tests/db/sync-retention.test.ts` (P10), a property test over generated readings: every figure equals the web's.
- **Windows:** the PGlite step.
- **Level:** Tested locally; Tested in CI; Tested on Windows (Node, PGlite).
- **Review:** RV-K.

**9e. The multikill notice, and the comment corrections.** Wave 0 (catalogue §3.10, step 8; F6; fact 6).
- **Files:**
  - `src/server/leaderboards/service.ts`, `recent-view.ts` and the board component: the notice where the desktop cannot show the multikill rates' figure;
  - the comments at `src/domain/multikill-champion-rates.ts:26–28, :60–61`, `src/server/leaderboards/multikill-rates-row.ts:23` and `multikill-rates-store.ts:17–20`.
- **Tests:** a view-model unit test; a figure check in 9g's sweep.
- **Windows:** the browser specs (Chromium).
- **Level:** Tested locally; Tested in CI; Tested on Windows (Chromium).
- **Review:** RV-K.

**9f. The certification map.** Wave 1, after M8, because 0077's `users.certification` is one of the map's columns (catalogue §3.14; premise 13).
- **Files:**
  - **the map, in K's files:** one certification rule for each of the 226 columns of the 22 replicated and on-demand tables. The kinds are `send`, `never`, `fixed`, `pseudonym` and `day`, and the map is never wider than the member rule;
  - **`CERT_FORMS` in `src/sync/rules.ts`,** shared by both sides:
    - uuids of version 8, variant 10;
    - `"Player "` and exactly 4 characters;
    - `CERT_` and 20 digits;
    - the stand-in form;
    - day starts at or before `asOf`;
  - the value forms of sent values;
  - `NOT_A_TIME`;
  - the leaf forms of every sent JSON value.

  A failing value's fallback includes leaving the row out, where the forms table says so (step 4a's change to server.md §11.4).
- **Phase 8:** X7, in its first commit: 8i's test asserts through 9b's rule API, so it passes under `omit` and `never` alike (§2).
- **Tests:** `tests/db/sync-catalogue.test.ts`, catalogue §3.14's CI checks 1–7, including check 7's second mutation: all four additions named. Check 8 is 9q's. 8i's test, through the rule API (X7).
- **Windows:** the PGlite step.
- **Level:** Tested locally; Tested in CI; Tested on Windows (Node, PGlite).
- **Review:** RV-K; the panel RV-CA.

**9g. The privacy scan and the page sweep.** Wave 3, after 9m and 9t (catalogue step 9).
- **Files and tests:**
  - **`tests/db/sync-privacy-scan.test.ts` (P3).** Every text and jsonb value and key of each viewer's copy is scanned for:
    - fixture PUUIDs;
    - others' usernames;
    - notes;
    - `sync_error` text;
    - Riot IDs outside D ∪ self ∪ CA;
    - others' admin flags.

    It includes "No erasure mark in the multikill rates" (step 4a's changes).
  - **P11:** the server's row counts are unchanged across a refill, `emptyCopy` and a narrowing (extending `sync-protocol.test.ts`).
  - **`apps/desktop/e2e/read-paths.spec.ts` (P9).** Four restricted members:
    - each page's visible text equals the web's render of the same fixture;
    - no stand-in, `'@'` name or `'~'` name renders;
    - the Leaderboards' figures equal the web's, or 9e's notice shows;
    - with X archived and its entry dropped, the statistics-only member's Multikills figures equal the web's (catalogue 3.4's member paragraph).
- **Windows:**
  - the PGlite step;
  - the browser specs (Chromium);
  - the sweep for one member in WebView2 is 9ac's (SY15).
- **Level:** Tested locally (Chromium; the native shell on WebKitGTK); Tested in CI; Tested on Windows (Node, PGlite; Chromium).
- **Review:** RV-K; the panel RV-P.

### Server lane (S)

**9h. The contract.** Wave 0. Applies K1 and K2 (server.md §3.1, S1; step 4a's `asOf`).
- **Files:** `src/sync/protocol.ts`, all of it (K1):
  - the types, with `asOf?: number` on `StartAnswer` and `PullAnswer`;
  - the version 2 cursor's `encodeCursor`, `parseCursor` and `compareCursor`, where `compareCursor` returns "unknown" unless `e8` and `u8` are equal;
  - `SUPPORTED_PROTOCOLS = [2]` and `PROTOCOL_KEYS`;
  - ScopeView version 2;
  - the table snapshot request (K2);
  - `MAX_VISIBLE_WAIT_MS = 480_000`.
- **Tests:** `src/sync/protocol.test.ts`:
  - the cursor's round trip, order and comparison across epochs;
  - malformed cursors;
  - `PROTOCOL_KEYS` unchanged;
  - fields only ever added.
- **Windows:** the PGlite step, which runs `src/sync/`.
- **Level:** Tested locally; Tested in CI; Tested on Windows (Node).
- **Review:** RV-S2.

**9l. Scope on every request.** Wave 1 (server.md §3.4, S4).
- **Files:**
  - `src/server/sync/scope-inputs.ts`: `readScopeInputs`, one statement;
  - the pure `computeScope`, which imports no database module;
  - the LRU memo, and the scope's digest computed in SQL;
  - `gamesVisibleTo`, shared with match history (Tier C);
  - ranks' visibility;
  - all of it below 8z's null return.
- **Phase 8:** X1, the exported builder and the bearer-session fixture, and X2, the `Session` fields (§2).
- **Tests:**
  - `tests/db/sync-scope.test.ts`:
    - a random permission matrix against the web's guards;
    - one inputs statement per member pull;
    - three tests that fail first: a preset-only narrowing while hidden; a held `""` on a quiet log; a page's `scopeTag` sent back as `scopeDigest` never gives `unchanged`;
    - a restricted viewer's CA change in the same answer as the games;
  - `tests/db/sync-tier-c.test.ts`.
- **Windows:** the PGlite step; the PostgreSQL 17 step by dispatch.
- **Level:** Tested locally; Tested in CI; Tested on Windows (Node, PGlite and PostgreSQL 17).
- **Review:** RV-S2.

**9m. The routes, the call and the read path.** Wave 2, after 9j and 9l (server.md §3.5–3.7 and §3.11, S5).
- **Files:**
  - **`src/app/api/desktop/sync/{start,snapshot,pull}/route.ts`:** each a POST, with `runtime = "nodejs"`, `dynamic = "force-dynamic"` and `maxDuration = 30`.
  - **`src/server/desktop/sync-call.ts`:** `runDesktopSyncCall(request, kind)`, with server.md 3.5's order of checks:
    1. the bucket (429 `slowDown`);
    2. 413 for a body over 16 KiB, then 400 if the envelope fails;
    3. the session, through `runDesktopSessionCall` with `{certification: "allow"}` (401, 403, 503);
    4. 409 `protocol` or `ahead`;
    5. 403 `setup`;
    6. the parse, then a slot for 9p's allowances, then the work.

    Every answer is `no-store`.
  - **`src/server/sync/read.ts`,** which replaces `pull.ts`:
    - the fast path;
    - snapshot pages by table, with `after`, `owners` and `full` or `refill` (K2);
    - the 3,500,000-byte guard;
    - growth, stand-ins, `redactRow` and the retention in effect;
    - `cursorAfterWrites` in the version 2 form. `action-call.ts` imports it from here.
  - **`src/server/sync/bucket.ts`:** 120 tokens, one per 10 s, an LRU of 10,000 keys, and one log line an hour with a count only.
  - **The answers' `session`, `facts` and `shell` (3.7),** with K11's rule for the warnings.
  - **The pace:** the `desktop_sync_pace` row, read in the state statement and capped at 480 s.
  - **`desktop-routes.test.ts`:** the three routes on its allowlist, with their reasons.
- **Phase 8:** X3 (the prelude option) and X4 (the 401 body) (§2).
- **Tests:**
  - **`tests/db/sync-endpoints.test.ts`:**
    - the order of checks;
    - 401 only from the session check;
    - the byte guard;
    - the fast path answers what the full path would;
    - a new deployment's commit ships the session once;
    - the pace and its cap;
    - the allowlist of answer fields;
    - `PROTOCOL_KEYS`;
    - the S4 rotation;
    - K11: a member without `manage-data` gets `warnings: []`, and an administrator who has it gets them;
    - **the answers' scan (server.md §4, P8):** the start, snapshot and pull answers, `del` keys included, scanned for a seeded PUUID, which appears in none, and a seeded Riot ID, which appears in no key and only in rows the viewer's scope shows (D ∪ self ∪ CA, catalogue 3.4);
    - **the statement recorder (server.md §4, P9):** over the three routes, every statement that writes touches only `sync_counts` and `desktop_sync_usage`. 9q widens it for the certification branch.
  - **`tests/db/sync-protocol.test.ts`** (route transport):
    - a prune during a pull gives a complete answer or a resync;
    - an open transaction gives `pending`;
    - one snapshot for scope, horizon and rows;
    - a database-only column is not sent.
  - **The Riot fetch counter** in every sync suite: zero requests.
  - **The routes' trace test** after `next build`: no jobs or Riot code in the `.nft.json` traces (B13).
- **Windows:** the PGlite step; the PostgreSQL 17 step by dispatch.
- **Level:** Tested locally; Tested in CI; Tested on Windows (Node, PGlite and PostgreSQL 17).
- **Review:** RV-S2.

**9n. Versions.** Wave 3, the first of the three sub-steps that follow 9m on `sync-call.ts` (server.md §3.8, S6).
- **Files:** `BUILDERS: Record<number, {start, snapshot, pull}>`, routed by `protocol`, with builder 2 only. SYNC.md §14's transition procedure is written by 9ad.
- **Tests:** `tests/db/sync-versions.test.ts`:
  - with a synthetic N+1 builder, a protocol-N desktop keeps syncing;
  - a protocol-1 body with a protocol-1 cursor gets 401, `accountEnded` or 409, never 400;
  - an ended account gets `accountEnded` during a 409 `ahead` period (premise 11).
- **Windows:** the PGlite step.
- **Level:** Tested locally; Tested in CI; Tested on Windows (Node, PGlite).
- **Review:** RV-S2.

**9q. The certification account's server part.** Wave 3, after 9m and 9f, and last on `sync-call.ts` (server.md §11 with step 4a's revision; catalogue §3.14; premise 13). High risk (ADR 0021:30).
- **Files:**
  - **`src/server/sync/certification.ts`:**
    - **`certificationScope`.** It serves this account only while its window is open; with none, the ended account's answer.
    - **`freezeCertificationData`.** One REPEATABLE READ transaction fills `certification_frozen` (0078). It runs once, at the switch-on, or at the first certification start as the fallback.
    - **The removal check** (the `gone` marks), the window key W, the pseudonyms, the labels and the `CERT_` ids.
    - **Sealed cursors:** AES-256-GCM over `"c1." + freeze_id + "." + e8 + "." + g`.
    - **`asOf`:** the start of the freeze's local day.
    - **Pages in mapped-key order** (`ord`).
    - **The shell** `{patch, staticUpdatedAt: null, warnings: []}`, and facts limited to server.md 11.8's five fields.
    - **The value forms**, applied at the freeze.
  - **The certification branch at step 6c of `sync-call.ts`.**
  - **Phase 8, X5:** 8z's switch-on action calls `freezeCertificationData` after `openCertificationWindow` commits (§2).
- **Tests:**
  - **`tests/db/sync-certification.test.ts`** (server.md 11.10), on PostgreSQL 16 and PGlite. It holds:
    - premise 11's list;
    - the five tests written first: "The freeze (C4A-1)", "The freeze's day", "The order (C4A-2)", "The shell (C4A-4)" and "Value forms (C4A-6)";
    - catalogue §3.14's check 8 (an extra path never arrives), the uuid validators and the DST days;
    - the freeze's guards;
    - the races, on PostgreSQL only (risk 8);
    - **9m's statement recorder over the certification branch (server.md §4, P9):** it also allows `certification_frozen`, written only by a certification start's fallback freeze and by the removal check's `gone` marks in this account's starts and pulls (server.md 11.12; 11.3). Nothing else is written, and no member data is deleted: a refreeze deletes only this account's earlier frozen data (server.md 11.3, :1425).
  - **`tests/db/privacy-erasure.test.ts`:** with a window open and frozen, the erasure's trace scan finds nothing.

  Each step 4a test is shown failing on the code before the revision, then passing.
- **Windows:**
  - the PGlite step;
  - the PostgreSQL 17 step by dispatch, races included;
  - the certification marker scan is 9ac's.
- **Level:** Tested locally; Tested in CI; Tested on Windows (Node, PGlite and PostgreSQL 17).
- **Review:** RV-S3; the panel RV-CA.

### Log lane (L)

**9i. The capture generator.** Wave 0. It merges 9b forward before its projection commit (server.md §3.2, S2's generator).
- **Files:** `src/server/sync/capture.ts`. `captureStatements()` is generated from the catalogue:
  - statement-level triggers with transition tables, one per cascade;
  - the held projection, `schemaColumns` minus `never`;
  - the static filters and the owners;
  - Tier C logs updates and deletes only;
  - `last_known_ranks` logs inserts, updates and deletes, with the owner rule;
  - quiet columns, buckets and their flush;
  - TRUNCATE rotates the epoch.
- **Tests:** unit tests of the generated SQL: it is deterministic and covers every captured table. The database tests come with 9j.
- **Windows:** nothing new; the generator's suites run on Windows from 9j.
- **Level:** Tested locally; Tested in CI.
- **Review:** RV-S1.

**9j. Migration 0078.** Wave 1, after M8. Applies K5 and K10 (server.md §3.2 with 11.12; fact 8).
- **Files:**
  - **`src/server/db/schema/sync.ts`:** four tables, each with Row Level Security and the grants block:
    - `sync_log`, with its epoch row;
    - `sync_counts`;
    - `desktop_sync_usage`, referencing `sessions`;
    - `certification_frozen`, referencing 0077's `certification_windows` with ON DELETE CASCADE.
  - **`pnpm db:generate`, then `drizzle/0078_*.sql`.** The capture block is appended to the generated SQL. It is a DO block that does nothing when `uniiverse.copy` is `on`, under `lock_timeout` 2 s and `statement_timeout` 5 s. The desktop's `migrations.generated.ts` follows.
  - **`apps/desktop/src/platform/db-prepare.ts`:** `uniiverse.copy` set before `runMigrations` (:64). Phase 8's empty-schema image script sets it too (X6; fact 8).
  - **The documents and lists tied to the migration:**
    - `scripts/backup-db.sh:67`: `CHURN` gains the four tables;
    - `docs/DATABASE_PERMISSIONS.md`;
    - `NOT_REPLICATED` gains the four as `"server"` (K9's order).
- **Phase 8:** X6, the empty-schema image built with the copy flag (§2).
- **Tests:**
  - `tests/db/sync-capture.test.ts`, with the key-column allowlist test, amended (server.md §4, P8): the log's key columns hold no personal data, and `last_known_ranks` is the one table whose keys are raw PUUIDs, which stay on the server and leave only as stand-ins;
  - `tests/db/sync-capture-drift.test.ts`, with "a copy migrated with the flag on has no triggers";
  - `privacy-erasure`, its list amended;
  - `backup-script`, `migration-grants`, `permissions-doc` and `data-api-grants`;
  - the desktop unit test "a prepared copy has no `sync_capture_%` trigger" (K5);
  - the replay of every migration;
  - the lock wait: with a conflicting lock held, the capture block fails within its 2 s.
- **Windows:**
  - the PGlite step;
  - the PostgreSQL 17 step by dispatch: the migration replay;
  - the desktop unit tests: the copy test.
- **Level:** Tested locally (PostgreSQL 16, PGlite); Tested in CI; Tested on Windows (Node, PGlite and PostgreSQL 17).
- **Review:** RV-S1.

**9k. Maintenance, the forgets and the reconcile.** Wave 2. It merges after 9m, because its identity and horizon tests read through 9m's routes and read path; its module work starts after 9j. Applies K6 (server.md §3.3, §3.9, §3.12).
- **Files:**
  - **`src/server/sync/maintenance.ts`:**
    - `checkSyncCapture`;
    - `compactLog(db, {batch: 20000})` (K6);
    - `pruneLog`, whose floor carries the epoch;
    - the 150,000-entry cap;
    - the usage cleanup;
    - `resetSyncLog`;
    - `forgetInSyncLog` and `forgetFrozenCertificationData`.
  - **`src/server/privacy/erasure.ts`:** both forgets run last inside `eraseSubject`'s transaction, after `applyPlan` (:579).
  - **The reconcile** (`reconcileErasures`, called at `src/server/jobs/integrity.ts:60`) gains the direct path and the scan of the frozen data.
  - **The daily maintenance** runs from `integrity.ts`, after :60–63, within its 5 s statement budget.
- **Tests:**
  - **`tests/db/sync-prune.test.ts`:**
    - an atomic prune;
    - the floor carries the epoch;
    - nothing is pruned without an epoch;
    - the cap;
    - the compaction property test (P15);
    - a superseding entry at or above the horizon is never used;
  - **`tests/db/sync-identity.test.ts`:**
    - an OID change, and a dump and restore where `pg_dump` exists;
    - entries above xmax;
    - another user's cursor gets `foreign`;
    - a malformed cursor;
  - **the server half of `tests/db/sync-erasure.test.ts`:**
    - no raw PUUID left in `sync_log`;
    - **the reconcile's cases** (`reconcileErasures`), each with a mutation that removes its branch and must make the case fail:
      - an erasure record whose subject's rows are gone but whose `sync_log` entries remain is forgotten in the `recent` and `full` modes, and the `count` mode writes nothing (the direct path);
      - a frozen window that holds the subject is emptied by the reconcile (the scan of the frozen data). Its frozen rows are written by the fixture's SQL, since 9q's freeze comes later.
  - server.md 3.9's end-to-end mutation set and the cached rank row are 9af's; the read position is 9o's and 9v's.
- **Windows:** the PGlite step; the PostgreSQL 17 step by dispatch.
- **Level:** Tested locally; Tested in CI; Tested on Windows (Node, PGlite and PostgreSQL 17).
- **Review:** RV-S1.

**9o. The action call.** Wave 2, after 9m (server.md §3.10).
- **Files:** `src/server/desktop/action-call.ts`:
  - `readAt` for every read action, from one statement before it runs;
  - the version 2 write cursor;
  - `after(() => runTickIfDue(db))`, kept only if 9r's B12 passes;
  - the 4,000,000-byte guard: 500 `tooLarge`;
  - for a certification session, no `readAt` and no write cursor (step 4a's change to 3.10).
- **Tests:**
  - **the server half of the read position, in `tests/db/sync-erasure.test.ts`:** a read's `readAt` has its `h` at or below the erasing transaction's xid, and its `e8` and `u8` match. The interleaving through W4, and its "no read-position check" mutation, are 9v's;
  - **`tests/db/desktop-actions.test.ts`:**
    - `readAt` on read kinds;
    - the cursor's form;
    - the guard;
    - "No read position (C4A-5)", with its fixture that allows one read for the account.
- **Windows:** the PGlite step.
- **Level:** Tested locally; Tested in CI; Tested on Windows (Node, PGlite).
- **Review:** RV-S2.

**9p. Counts, allowances, N and the alerts.** Wave 3. Its module comes after 9k; its wiring follows 9n on `sync-call.ts` (server.md §3.13; premise 8; step 4a's classes).
- **Files:**
  - **`src/server/sync/counts.ts` and `limits.ts`:**
    - `sync_counts` by kind and class: `full` and `full-cert` by cause, with the classes `freeze` and `refused`; `refill`; `memory-start`; `memory-session`; `pull`, cold or warm; `allowance`; `alert`;
    - the usage row;
    - pull counts kept in memory and flushed every 5 minutes;
  - **step 6b and the `after()` upserts in `sync-call.ts`:** the report line at 40 MB, the session fuse at 120 MB and the global fuse at 500 MB;
  - **N:** computed in the daily maintenance into `app_settings.sync_owner_n`;
  - **`/api/health`:** `desktop-memory` and `desktop-sync-allowance`;
  - **the private admin System view:** the row of accounts over 40 MB today. `UNIIVERSE_AUTH_SECRET`'s label at `admin/system/page.tsx:37` ("Erasure records key" at f1c91e2, ADR 0019:171) becomes "Erasure records and stand-in key" (catalogue step 11), with a note on what rotating it does:
    - no one is signed out: sessions use no secret (`src/server/auth/mode.ts:42–48`);
    - the erasure records become unusable to the reconcile (`src/server/privacy/tokens.ts`);
    - stand-ins and pseudonyms change, and every desktop resyncs the data that carries them (9m's S4 test).
  - **the same note in every other text that describes the secret,** in the same commit. At f1c91e2 none of them names stand-ins, pseudonyms or desktops:
    - the `.env.example` note (:24–26) and the `docs/DEPLOYMENT.md` row (:30), which `mode.test.ts` holds together with the label;
    - `docs/TRANSFER.md` step 5 (:34–35), the rotation runbook that server.md cites (:97, :1315). It says today that a new value "signs no one out", and nothing of the erasure records or of desktops.

    `docs/BACKUPS.md`'s paragraph on the secret (:115) gets the note in 9ad, with the other hot documents (§0).
- **Tests:**
  - `tests/db/sync-counts.test.ts` (server.md 3.15's list), with `full-cert`'s `freeze` and `refused`;
  - the health tests;
  - the admin page's guard test;
  - `src/server/auth/mode.test.ts:38–51` reads three texts: the label, the `.env.example` note and the `docs/DEPLOYMENT.md` row. It holds each to "erasure" and never to signing sessions, and now holds each to "stand-in" too; its comment (:34–37) says why.
- **Windows:** the PGlite step.
- **Level:** Tested locally; Tested in CI; Tested on Windows (Node, PGlite).
- **Review:** RV-S2.

**9af. The end-to-end erasure test.** Wave 4, after 9m and 9v, which it needs whole: the routes, the client's W4 and its on-demand cache (server.md 3.9's end-to-end test; moved out of 9k by the plan's check).
- **Files:** the end-to-end part of `tests/db/sync-erasure.test.ts`, last in K9's order on that file. A fix it needs goes into the owning lane's file, in K9's order.
- **Tests:**
  - the server on PostgreSQL 16 and on PGlite, with two or three PGlite copies synced through the real client (9s, 9t) and the route handlers (9m) called in process with phase 8's bearer fixture (X1);
  - after the erasure and one pull each, every table of each copy and the on-demand cache (9v's W4) pass the erasure test's trace scan;
  - a former subject's erasure while a rank row is cached on a copy (moved from 9k: the cache is 9v's);
  - each of server.md 3.9's mutations must make it fail: no forget; no Tier C update capture; no garbage collection; no re-read (where the catalogue has a row of another owner keyed by a person; otherwise recorded as not applicable); no scope enforcement; no ranks stand-in delete. The read-position check's mutation is 9v's.
- **Windows:** the PGlite step; the PostgreSQL 17 step by dispatch.
- **Level:** Tested locally (PostgreSQL 16, PGlite); Tested in CI; Tested on Windows (Node, PGlite and PostgreSQL 17).
- **Review:** RV-S1; the panel RV-P.

**9r. Measurement.** Wave 4, last. The method is written early; the measured runs come after 9q merges. Applies K12–K14 (server.md §3.14, S10).
- **Files:** `scripts/sync-measure.ts`, run on D7's harness:
  - `next build` and `next start` through phase 8's `local-server.mjs`, on its own PostgreSQL 16 database;
  - synthetic data at production scale and at ×5;
  - the server pinned to one CPU, with CPU read from `/proc/<pid>/task/*/schedstat`;
  - 5 warm-up runs, then at least 15 measured runs per scenario, reported as median and p90;
  - calibrated against `/api/freshness`.
- **Scenarios:** server.md 3.14's list, the day model (K13), the log's size (K14), the memory start against 8ac's target, and launch to first page.
- **What it delivers:**
  - every figure labelled "local: synthetic data, no network, no cold start" (K12), with raw and calibrated values;
  - each judged against B1–B13 and the two rows.

  9ad writes the figures into SYNC.md §12 and `docs/HOSTING_USAGE.md`.
- **When a limit fails.** A ×1 limit that fails gets its lever (server.md §5.3's order) or a fix, and its scenario runs again. B12 failing drops the tick from the action route (9o), a contained change.
- **Windows:** a smoke run only, labelled as such (no `/proc`).
- **Level:** Tested in an isolated environment (D7).
- **Review:** RV-S2 reads the method and the figures.

### Client lane (C)

**9s. The client core.** Wave 0, after 9h; it merges 9b forward before its `redactRow` commit. Applies K3, K4 and K5 (client.md 3.1–3.6, C0; catalogue §3.8, step 5).
- **Files:**
  - **`src/sync/state.ts`:**
    - K3's `SyncStateV2` and its strict parser;
    - `readState` and `writeStateSql`;
    - `prepareSyncSchema`, with `desktop.table_fp` and its triggers;
    - `fpExpr`.
  - **`src/sync/apply.ts`:**
    - `copyWrite(db, path, guard, marks, write)` and W1–W6;
    - `writeRows` through `redactRow`;
    - enforce at version 2;
    - `pruneRetention` removed (K5).
  - **`src/sync/client.ts`,** the transport-free runner core:
    - the full sync, with resume;
    - the pull loop;
    - the refill: fetch first, then W3's swap;
    - growth with `owners`, the multikill row's read by key included (step 4a's change to catalogue 3.8);
    - scope tags and `caughtUpAt`;
    - W6 before a snapshot;
    - `emptyCopy` over `SYNC_WRITTEN`, never the ledger;
    - the counts and fingerprints, compared by the runner (K4).
- **Tests:**
  - **`tests/db/sync-client-apply.test.ts`:**
    - the paths, one transaction each;
    - failure injection between the rows and the state;
    - F2–F4;
    - "a write path's retention deletes add no `sync_log` row" (K5);
  - **`tests/db/sync-client-fingerprint.test.ts`:** a property test, and the stale-page emulation;
  - **`src/sync/apply.test.ts`:**
    - W5 and W6 send no request (client.md §4, P5);
    - when St shrinks, W5 reduces the held multikill row in place: one row, read, reduced and written back in W5's transaction (catalogue 3.4's member paragraph);
  - **`apps/desktop/scripts/sync-modules.test.ts` (new), one static test** for client.md §4's P9, P12 and P14, over `apps/desktop/src/platform/sync-*.ts`, `src/sync/*` and, by name, the three new page modules outside that glob, test files left out. The three are `connection.ts` (9ab), `freshness-watcher.tsx` (9v) and `connection-lock.tsx` (9w). The last holds phase 9's one new member-facing string outside the start screen: "Reconnecting…" and the time (client.md 3.14, :769). Its glob also takes the modules later sub-steps add. A named module that does not exist yet counts as absent; the test prints the counts named, present and scanned, and §8's step 9 requires all three present. It checks:
    - no import of `src/server/riot/**` or `src/server/jobs/**` (P9);
    - no `localStorage`, `sessionStorage` or IndexedDB (P14);
    - the modules' strings name no product (P12, Q4). The existing strings at `start-screen-model.ts:37`, :58 and `server-actions.ts:58`, :66, :140, :163 stay listed for Q4's sweep;
  - **mutants 3, 4, 8, 16 and 17** (client.md §4).
- **Windows:** the PGlite step; the desktop unit tests (the static test).
- **Level:** Tested locally (PostgreSQL 16, PGlite); Tested in CI; Tested on Windows (Node, PGlite).
- **Review:** RV-C1.

**9t. The lock, the cadence and the runner.** Wave 2. It merges after 9m, because its runner tests run against the real server code (client.md 3.5, 3.10, 3.11, C4).
- **Files:**
  - **`apps/desktop/src/platform/sync-lock.ts`:** one Web Lock per copy.
  - **`sync-cadence.ts`:**
    - idle 180 s while visible, every wait capped at 480 s;
    - the backoff 5, 10, 20 and 40 s, then 60 s until 10 minutes, then 5 minutes;
    - at-once triggers at most every 10 s;
    - nothing while not visible;
    - the busy pace only after the member's own sync-starting action, with Riot configured;
    - it reads the time and sets its waits with the page's own clock and timers, through no hook of its own, so in SY14 the page clock that the harness installs from outside (9ab) moves them together with the shell's offset.
  - **`sync-runner.ts`:** `verifyCopy` at each Disk opening, the breakers, the refills, the resyncs and the background limits.
- **Tests:**
  - the fake-timer cadence tests;
  - the runner tests over PGlite against the real server code;
  - **`tests/db/sync-narrowing.test.ts`,** steps 1–7 (P4–P6, P14);
  - **the counts test (P12):** rows deleted behind the copy's back are refilled at the next idle compare;
  - **`apps/desktop/src/platform/copy-empty.test.ts` (P7):** a first sync into a persistent PGlite folder, `emptyCopy`, then a reopen through `prepareLocalDatabase` keeps the ledger and starts no rebuild. An OPFS case goes into `apps/desktop/e2e/local-database.spec.ts`, and phase 7's copy-reopen spec takes the `emptyCopy` case (catalogue §7);
  - e2e: two pages, and a reload during a snapshot;
  - local timings of `verifyCopy` and W1 (risk 5);
  - mutants 10 and 21.
- **Windows:** the PGlite step; the desktop unit tests; the browser specs (Chromium) for the OPFS case.
- **Level:** Tested locally; Tested in CI; Tested on Windows (Node, PGlite; Chromium).
- **Review:** RV-C2.

**9v. Writes and caches.** Wave 3, after 9o (client.md 3.13–3.14, C6).
- **Files:**
  - **`sync-reach.ts`:** reach a write's cursor before the page renders again, within 4 s.
  - **`sync-ondemand.ts`:** W4 with `readAt`.
  - **`server-actions.ts`** (client.md 3.13): on a 200, the reach, at most 4 s, before the refresh and the redirect; on a 500 `failed` or `unanswerable`, the error thrown at once, then the reach. Every answer from the server, its JSON 500s included, calls `noteServerAnswered()` (9aa), and none touches the sync status; a network failure is not an answer (client.md 3.7).
  - **`sync-caches.ts`:** `afterCommit` clears the caches after each commit.
  - **`freshness-watcher.tsx`,** with its swap in `vite.config.ts`'s `SWAPS`.
  - **The static cache guard.**
- **Tests:**
  - a real write through the action call, then one client pull, then `compareCursor(copy, target) >= 0`;
  - unit tests for a target that is unparsable, incomparable or missing;
  - a `server-actions` unit test: every answer, a JSON 500 included, calls `noteServerAnswered()`, and a network failure does not;
  - W4's `readAt` test, beside 9o's;
  - **the S2 interleaving in `tests/db/sync-erasure.test.ts`** (moved from 9o, since it stores through W4): read G, commit an erasure, apply a pull, then store; the copy must not hold the participant. The mutation "no read-position check" (server.md 3.9, 3.10) must make it fail;
  - **`tests/db/sync-ondemand.test.ts` (P8):**
    - revoking after caching leaves no rank row or answer after one pull;
    - a stranger who joins becomes hidden;
    - a rank insert invalidates the cached game;
    - after an erasure, the erased person's stand-in is nowhere;
  - e2e: a write's page renders after its pull;
  - mutants 12 and 18.
- **Windows:** the PGlite step; the desktop unit tests.
- **Level:** Tested locally; Tested in CI; Tested on Windows (Node, PGlite).
- **Review:** RV-C2.

**9w. The lock screen's mechanics and the session in answers.** Wave 4, after 9u and 9v (client.md 3.12, 3.14, C7).
- **Files:**
  - **`connection-lock.tsx`.**
  - **`sync-session.ts`:**
    - an answer's snapshot fields are compared canonically, never by the digest;
    - the document is reloaded through 8t's `loadDocument`. This also implements desktop-session.md:853–861 (§2).
- **Tests:** premise 11's e2e:
  - rights narrowed, and an erasure, while locked;
  - an administrator demoted during a lock;
  - a deploy-only digest change during a lock keeps the input, and a rights change discards it;
  - a 409 `ahead` period with the account ended shows account-ended at the next pull;
  - a visible, unfocused window does not lock in 30 minutes;
  - a hidden window locks at 10 minutes (client.md §4, P3);
  - a 409 `ahead` period shows the copy only within the 10 minutes, then locks (premise 4, B9);
  - mutants 13 and 19;
  - **P12:** `connection-lock.tsx`'s strings name no product (client.md §4, P12; Q4), through 9s's static test, which names the file.
- **Windows:** the desktop unit tests, the static test included. The e2e set in WebView2 is 9ac's (SY14, in the release shell's WebDriver build, on 9ab's clock offset).
- **Level:** Tested locally; Tested in CI.
- **Review:** RV-C2.

**9x. The certification client.** Wave 4, after 9q (client.md 11.2, C9; step 4a's changes).
- **Files:**
  - **`redactRow`'s certification mode in `apply.ts`, checking values against `CERT_FORMS`:**
    - a value that fails is refused and counted;
    - so is a value later than `asOf`.
  - **The sealed cursors,** stored as given.
  - **No on-demand storage** for this account.
  - **`asOf`:**
    - kept with the rows, and passed to pages with the `certification` flag;
    - `SyncStatus` gains it in `sync-status.ts` (K9's order), and the status line says "As of <date>".
- **Tests:**
  - **`src/sync/apply.test.ts`:**
    - a certification row stored without its hidden columns;
    - "certification value forms (C4A-6)";
    - "certification asOf (C4A-1)";
  - **the client's parts of `tests/db/sync-certification.test.ts`:** the stored sync state, `client` included, searched as JSON for every marker; a `del` key equal to the snapshot's pseudonym; `next` and `after` opaque;
  - **the shared form test:** pseudonyms made by the server's generator, and the server's forms, pass the client's predicates;
  - **`sync-status.test.ts`:** "certification: as of (C4A-3)";
  - **the link pins** (client.md 11.2): `platformOfMatchId` (`src/domain/opgg.ts:101–105`) returns null for a `CERT_…` id, and an empty tag fails `riotIdProblem` (:59–70);
  - **`apps/desktop/e2e/sync-certification.spec.ts`:** Team, Players, a profile, Matches and Leaderboards with labels; no image request; no op.gg or League of Graphs link; the status line "As of <date>";
  - **mutants 6 and 7.**
- **Windows:** the PGlite step; the desktop unit tests; the browser specs (Chromium). The marker scan is 9ac's.
- **Level:** Tested locally; Tested in CI; Tested on Windows (Node, PGlite; Chromium).
- **Review:** RV-C1; the panel RV-CA.

### Copy and start lane (D)

**9y. The copy side.** Wave 1, after 9s. Applies K16 (client.md 3.2–3.3, C1).
- **Files:**
  - **`apps/desktop/src/platform/sync-copy.ts`:**
    - `SyncCopy` and `MemoryGuard`;
    - `DiskGuard`: the arrival mark, a permit at BEGIN through phase 8's write permit, a confirm before COMMIT, and the latch.
  - **`db-prepare.ts`:** `prepareSyncSchema` and `checkSyncState`, after 9j's flag.
  - **`db-check.ts`:** the reason `sync-state`.
  - **`copy-lifecycle.ts`:** `OpenedCopy.origin`, and the `downloading` and `catchingUp` stages.
  - **Static tests:** no other READ WRITE transaction; literal paths; no network inside a transaction.
- **Phase 8:** X8, 8ab's write permit (§2).
- **Tests:**
  - unit tests;
  - "W1–W4 refuse an unmarked answer" (K16);
  - e2e with a stand-in shell for the permit, the confirm and the latch on W1, W2 and W3;
  - mutants 1, 2, 5 and 15.
- **Windows:** the desktop unit tests. The disk-pass row is 9ac's.
- **Level:** Tested locally; Tested in CI; Tested on Windows (Node).
- **Review:** RV-C1; the panel RV-M.

**9z. Memory-only PCs.** Wave 2 (client.md 11.1, C8; premise 8).
- **Files:**
  - **`MemoryGuard`'s rules.**
  - **The `full` request's causes and reasons:**
    - the causes `first`, `rebuild`, `resync`, `memory-start` and `memory-loss`;
    - the reasons from 8ab's `reason`.
  - **The breaker (`recentLoads`):** three losses in 10 minutes stop automatic restarts.
  - **The local measurement in PGlite's memory file system,** opened from the empty-schema image, against 8ac's target. The figure is labelled (K12).
- **Tests:**
  - unit tests and e2e;
  - the start request carries the right cause and reason;
  - three losses in 10 minutes stop.
- **Windows:** the desktop unit tests. The Memory file scan is 9ac's.
- **Level:** Tested locally; Tested in CI.
- **Review:** RV-C1; the panel RV-M.

**9u. The start gate.** Wave 3, after 9t (client.md 3.9, C5; ADR 0022 decision 1).
- **Files:**
  - **`sync-gate.ts`:** the gate is the check's 200, plus an applied pull with `more` false.
  - **`start.ts`:** adoption by `serverTime`, and the mount only after `checkedThisSession`. start.ts stays the only writer of the session.
  - **The start screen's kinds and stages** in `start-screen-model.ts`.
  - **The measurement's stamps.**
- **Phase 8:** X10 (adoption at start) and X12 (8u's line) (§2).
- **Tests:**
  - **`start-inputs.test.ts`:** only start.ts writes the session, which kills mutant 20;
  - **e2e:** every start answer of client.md 3.9;
  - **e2e, the hidden copy (premise 7, premise 11; client.md §4, P1):** rights narrowed, and a teammate erased, while the copy was hidden never show at start. A MutationObserver attached at document start records every text from the first paint;
  - **the new start-screen strings** name no product (client.md §4, P12; Q4), in `start-screen-model.test.ts`, outside 9s's glob; the existing strings at :37 and :58 stay listed for Q4's sweep;
  - **launch to first page, measured locally** and labelled (K12);
  - **mutant 9.**
- **Windows:** the desktop unit tests; the browser specs (Chromium), which run 9u's e2e, the hidden copy's case included. The hidden copy's case in WebView2 is 9ac's (SY14), as client.md §4's P1 asks (C10).
- **Level:** Tested locally; Tested in CI; Tested on Windows (Node; Chromium).
- **Review:** RV-C2.

### Shell lane (N)

**9aa. Transport and status.** Wave 1 (client.md 3.6–3.7, C2; server.md 3.5's shell entries).
- **Files:**
  - **`apps/desktop/src/platform/sync-transport.ts`:** `syncRequest`.
  - **`sync-status.ts`:** the kinds, the stops, `SyncStatus` and `summarizeSync`; `noteServerAnswered()`, the only way a network failure becomes `notApplied` (client.md 3.7). The action call's JSON 500s never touch the status.
  - **`native.ts`:** `disk`, `stamp` and `detail`; the refresh's answer calls `noteServerAnswered()` (X13).
  - **`src-tauri/src/server.rs`:** the stamp, and the certificate-date detail, found through `get_ref()`.
  - **`PAGE_REQUESTS`:** the three sync routes, each copy-only, with the Rust test.
- **Phase 8:** X9 (8ab's room for `stamp` in `ServerReply`) and X13 (phase 8's refresh calls `noteServerAnswered()`) (§2). `server-actions.ts`'s call is 9v's.
- **Tests:**
  - unit tests for every row of client.md 3.7's table;
  - **`sync-status.test.ts` (client.md §4, P11; premise 11):** a JSON 500, `failed` or `unanswerable`, records no failure kind and shows no banner; a network failure becomes `notApplied` only after `noteServerAnswered()`;
  - a `native.ts` unit test: any answer of the refresh calls `noteServerAnswered()`, and a network failure does not;
  - cargo tests: a local TLS server with an expired certificate and a not-yet-valid one; the stamps;
  - mutants 11 and 22.
- **Windows:** `cargo test`; the desktop unit tests.
- **Level:** Tested locally; Tested in CI (the Desktop workflow's Linux job runs `cargo test` and the unit tests, `desktop.yml:153–178` at f1c91e2); Tested on Windows (cargo; Node).
- **Review:** RV-N.

**9ab. The connection state.** Its core comes in wave 0; its wiring in wave 1 (client.md 3.8, C3).
- **Files:**
  - **The core, in wave 0:** `src-tauri/src/connection.rs`:
    - `CONNECTION_GRACE` 600 s;
    - stamps;
    - the age is the larger of the wall-clock and monotonic differences;
    - a clock set back more than 5 minutes locks;
    - written against injected clocks.
  - **The wiring, in wave 1:**
    - the `connection_state` command in `commands.rs`, registered at `lib.rs:96` and in `build.rs:8–9`'s list;
    - `capabilities/main.json` gains `allow-connection-state`;
    - `window.rs:88`: page loads, and the window subclass for WTS and power messages;
    - `Cargo.toml:48` gains `Win32_System_RemoteDesktop`;
    - `apps/desktop/src/platform/connection.ts`, with `CONNECTION_GRACE_MS = 600_000`.
  - **The clock offset, in wave 1 with the wiring.** It lets SY14 run its 30-minute and lock cases without a real wait, in the build that phase 8's local-mode steps drive: the release shell's WebDriver build, signed in through the form (LM3), in the disk pass (§2, the phase 7 table). The test shell cannot host SY14: its start makes its copy from the demo image and has no server, and its `.test` folder lies outside the disk pass, where the gate chooses Memory. So the offset lives only in the WebDriver builds, which never ship (register D5), and in the harness. The release build has none of it:
    - **the shell half:** the offset moves both connection clocks, the wall-clock and the monotonic, and recomputes the grace timer. Its arithmetic is plain code in `connection.rs`, which the existing `cargo test --locked` (`desktop.yml:178`, :311) runs with injected clocks. The command that sets it, its registration and its permission are compiled only under a cargo feature that only the WebDriver build's configuration turns on:
      - `webdriverConfig()` (`webdriver-build.mjs:45–53`; at f1c91e2 it sets only `app.windows`) gains `build.features` ("Features passed to `cargo` commands": tauri-utils 2.11.0 `src/config.rs:4475–4476`, read 11 Dec 2026). It also gains the capability that grants the command, inline in `app.security.capabilities` with `main` kept, since a merge replaces the list (`src/config.rs:3507–3532`);
      - `build-shells.mjs --webdriver` already merges that configuration into both shells (:22–24, :86), so both WebDriver builds carry the feature. A build made without that configuration never does, such as the Windows job's release build, from which the installer is made;
      - `webdriver-build.mjs`'s header, which describes its build as the release build with one difference, names the second.

      The crate has no Rust test gate today (`Cargo.toml` has no `[features]`), so this feature is it. The local runs also run clippy with it (`cargo clippy --all-targets --features <it> -- -D warnings`);
    - **the page half, in the harness, not in the app:** `apps/desktop/scripts/native-check-clock.mjs` (new) installs a clock in the page from outside, through the DevTools protocol on the port the WebDriver build opens (8a's fallback already speaks that protocol over Node 24's `WebSocket`). It adds a script that runs before the page's own (`Page.addScriptToEvaluateOnNewDocument`), offsets `Date` and `performance.now` and fires the timers that fall due, and it advances that clock with `Runtime.evaluate`. One advance moves both halves: the harness calls the command, then moves the page clock by the same step. 9t's cadence reads the time and sets its waits with the page's own clock and timers, so no flavor of the app carries a hook for it;
    - **the release scan** gains two checks. The page clock's global name joins check (d)'s `TEST_MARKERS` (`build/release-scan.mjs:26`, :67), so no file of the release build may hold it. Check (k)'s `--binary` (:47, which nothing runs at f1c91e2) finds none of the command in a release shell built without the WebDriver configuration (`node scripts/build-shells.mjs`, no `--webdriver`). 9ab runs it after building the shells, and §8's step 6 runs it.
- **Phase 8:** X11: the session generation calls `connection.reset()` (§2).
- **Tests:**
  - cargo tests with injected clocks:
    - the larger difference;
    - a clock set back;
    - the grace's expiry;
    - an unstamped `applied` refused;
    - the long poll;
    - visibility through minimise, lock and suspend;
    - wake and page loads;
  - the TypeScript constant equals the Rust one;
  - the clock offset:
    - a cargo test, with injected clocks: an advance moves both clocks and recomputes the grace timer;
    - `webdriver-build.test.ts`: the WebDriver configuration turns the feature on and grants the command, with `main` kept; `tauri.conf.json` and `tauri.test.conf.json` turn on no feature, beside its existing case that the release configuration opens no DevTools port;
    - `native-check-clock.test.ts`: against Playwright's Chromium through a DevTools port, a page's 180 s timer fires after an advance of 180 s, and `Date.now()` moves by the same step, with no real wait;
    - the release scan finds none of it in the release build;
  - mutant 14.
- **Windows:** `cargo test`, dispatched in wave 0 (Windows first), and again in wave 1 with the offset's arithmetic. From the wiring on, every Windows run's step "The WebDriver builds" compiles the feature with MSVC. The window messages are 9ac's, and SY14 uses the offset and the page clock in WebView2.
- **Level:**
  - the core and the command: Tested locally (cargo, and the native shell on WebKitGTK); Tested in CI; Tested on Windows (cargo);
  - the window subclass is Windows-only code: Implemented until 9ac's synthetic messages pass (SY13);
  - the clock offset's absence from the release build: Tested locally (the release scan);
  - the page clock: Tested locally (Chromium). In WebView2 it runs only in SY14 (9ac).
- **Residual, recorded** (§5's connection-state record, §8): the real-time grace timer itself is covered by cargo tests with injected clocks, not by a WebView2 run. SY14 moves the shell's clocks by the offset and the page's by the harness's clock; no real 10-minute wait runs on the runner.
- **Review:** RV-N.

### Phase branch

**9ac. The Windows rows.** Wave 5 (server.md S11; client.md C10; K17; phase 8's new rows for D4 #3 and memory-only PCs).
- **Where they run.** Rows SY1–SY16 join phase 8's `native-check-local.mjs` (8w). They run in phase 8's dispatch-only local-mode steps, against `next start` on the runner, in the build those steps drive: the release shell's WebDriver build (`build-shells.mjs --webdriver`; `native-check.mjs`'s default `--build release`), signed in through the form (LM3), in phase 8's disk pass at the release identifier's folder (K18; `PLAN-phase8.md:618`), with WebView2 driven through 8w's harness. No step or build is added, and the test shell is not used (9ab).
- **If they do not fit** those steps' limits or the job's (K7), 9ac raises the steps' limits within GitHub's per-job maximum, or splits the dispatched run by a boolean dispatch input that chooses which rows run, with `desktop-workflow.test.ts` in the same commit. It records the dispatched run's minutes beside 9a's budget.
- **What is printed.** Every output is counts and booleans; markers are random per run.

| Row | What it proves |
|---|---|
| SY1 | Sign in, then a first sync at production volume; `copyDiagnostics()` counts equal the server's for the scope |
| SY2 | `taskkill /F` mid-snapshot: the copy is not shown as current until the sync completes |
| SY3 | A server change, then a pull |
| SY4 | An erasure, then a pull: the erased person's rows and stand-ins are gone from the copy (counts). Their absence from the files is SY12's |
| SY5 | Away longer than the retention: no row from before is shown; the copy is emptied and filled again first |
| SY6 | 429 honoured; 426 stops the cadence |
| SY7 | `verifyCopy` and W1 at p95, and launch to first page, each labelled (K12) |
| SY8 | The disk pass, after Suspend-BitLocker: after `changed`, an on-demand answer is shown, and its marker is in no file (premise 8) |
| SY9 | The Memory file scan: after a memory start and a sync, no marker in any file |
| SY10 | D4 #3: a notes marker is in no Windows copy |
| SY11 | The certification account: markers in names, usernames, Riot IDs, PUUIDs, match ids, resource entries and the lineup name are in no file of the web folder or the picture folders, and labelled rows are present (server.md 11.10) |
| SY12 | The remnant scan, after a narrowing and after an erasure: once with `VACUUM FULL` in W5 (no `CHECKPOINT`), once with the rebuild. K17 takes the first remedy that leaves no removed value in the files; if neither does, the owner hears at once |
| SY13 | Synthetic `WM_POWERBROADCAST` and `WM_WTSSESSION_CHANGE` posted to the window: the subclass's visibility and wake |
| SY14 | The start and the lock in WebView2 (premise 11; client.md §4, P1 and P3), with a MutationObserver that the harness adds before the page's own scripts, through the DevTools port, recording every text from the first paint: a reload during a snapshot; 9u's hidden copy: rights narrowed and a teammate erased while the copy was hidden (after a 401, as in LM8) never show when the member signs in again (LM9); and 9w's e2e set, a hidden window's lock at 10 minutes and a 409 `ahead` period's included, with no removed row shown at the unlock. Its 30-minute and lock cases run on 9ab's clock offset, advanced in steps (the shell's clocks through the command, the page's through the harness's clock), with no real 10-minute wait. The real-time timer itself is covered by 9ab's cargo tests with injected clocks, not by this run |
| SY15 | 9g's page sweep for one restricted member, statistics only (the case with co-played games): the visible text equals the web's, and no stand-in, `'@'` name or `'~'` name renders. The other three members stay in Chromium (9g), to bound the job's time |
| SY16 | Two windows (premise 11; client.md §4, P10): a second launch exits and brings the first window forward, leaving one document on the copy (ADR 0016's one instance); a reload during a pull leaves at most one sync running on the copy at any time (the Web Lock), counted |

- **SY14's clocks.** If 9ab's page clock cannot run in WebView2 through the DevTools port, SY14's 30-minute and lock cases stop there and the main session decides. No hook goes into the release flavor in its place.
- **Files:** `native-check-local.mjs` (the rows, SY14 calling 9ab's command and `native-check-clock.mjs`); W5's or W6's remedy as SY12 decides, in `apply.ts`, with its test; `desktop.yml` and its test only under K7's rule.
- **Windows:** dispatched on `2.0/windows-check/p9-native`. One run (one per row group if K7's split applies), then one run after each fix that touches Windows behaviour.
- **Level:** Tested on Windows (WebView2), once a dispatched run has passed.
- **Review:** RV-E and RV-M read the results.

**9ad. Records and documents.** Wave 5: drafted while the panels run, finished after the fix rounds.
- **The four records of §5,** with one pointer line in each record they amend.
- **`docs/2.0/SYNC.md`:**
  - §2–§6, §8–§10, §12 and §14;
  - :10's exception C1, for the certification account;
  - :266 (`sync_cursor`);
  - K15's re-base;
  - client.md §5's certification row, which now reads "every pull is one statement: the removal check";
  - 9r's figures.
- **The other documents:**
  - `docs/BACKUPS.md`: the runbook, and 9p's note on rotating `UNIIVERSE_AUTH_SECRET` in its paragraph on the secret (:115 at f1c91e2);
  - `docs/HOSTING_USAGE.md`: the levers, the scales and 9r's figures;
  - `docs/2.0/PERFORMANCE.md`, `TESTING.md` and `FEATURE_PARITY.md` (the rows for catalogue 3.10 and phase 10's two reads);
  - `apps/desktop/README.md`.
- **`DECISION_REGISTER.md`:**
  - D8 gains §6's lines;
  - Q1a's fact 8 and P8-C keep "without times of day", and add "as of the day the window was switched on", with server.md 11.9's residuals (server.md 11.12);
  - AW5 gains the measured figures;
  - AW1's second deviation names the clock offset's feature as the WebDriver build's second difference from the release build (§5).
- **The certification documents:**
  - `docs/2.0/CERTIFICATION.md` (certification-account.md) §3.5 gains "As of" the freeze's date and the five rules' names; §3.6 gains the day, with server.md 11.9's residuals;
  - 8z's `CERTIFICATION_NOTES` says that the data is as of that day, with its test.
- **`PLAN.md`:** §7's rows, phase 9's status and the decision log.
- **Review:** routine (ADR 0020's low tier). RV-E checks the records against the code.

**9ae. The exit run, and the merge.** §8's check on the phase head. Then the pull request merges under D6, after phase 8. M2's comprehensive review follows (§4).

### Step 4a's changes elsewhere, and where this plan makes them

The designs list changes to be made "when plan:phase9 is written" (server.md 11.12; catalogue §3.14, "Changes this revision needs elsewhere"; catalogue 3.4's member paragraph, "Elsewhere", with its tests; client.md 11.2, "Elsewhere", with its tests). Each is a binding part of a sub-step:

| Change | Made in |
|---|---|
| `StartAnswer` and `PullAnswer` gain `asOf?: number` (server.md 3.1) | 9h |
| `certification_frozen` in 0078, with its grants block; in the "Not captured" list, `DATABASE_PERMISSIONS.md`, `CHURN` and `NOT_REPLICATED` (server.md 3.2; catalogue 3.5) | 9j |
| This account's `shell` and `facts`; the jobs' warnings for members (server.md 3.7) | 9q; K11 and 9m |
| `forgetFrozenCertificationData` beside `forgetInSyncLog`; the reconcile's direct path and scan of the frozen data (server.md 3.9) | 9k |
| No `readAt` and no write cursor for a certification session (server.md 3.10) | 9o |
| The `full-cert` classes `freeze` and `refused` (server.md 3.13) | 9p |
| P9: the sync routes also write `certification_frozen` for this account (a fallback freeze; the `gone` marks); it is derived data, and no sync route deletes member data (server.md §4) | 9q, with 9m's statement recorder widened for the certification branch; §5's certification data record |
| The day model's certification line; S9 covers the freeze (server.md 5.3, 6, 11.11) | 9r; 9ad |
| X5, server.md 7.1's sixth change from phase 8: the switch-on calls `freezeCertificationData` | 9q (§2) |
| A failing value's fallback includes leaving the row out (server.md §11.4) | 9f; 9q |
| The `reduce` list gains `multikillRates` (catalogue 3.3, 3.4) | 9b |
| `SyncStateV2` gains `asOf`; growth reads gain the multikill row's read by key (catalogue 3.8) | K3; 9s |
| P1 gains checks 3–7; P2 and P3 gain the multikill tests (catalogue §4) | 9f; 9c; 9g |
| Catalogue 3.4's member paragraph: W5 reduces the held multikill row in place when St shrinks; the comments that call the stored value anonymous are corrected (fact 6's paths); `redact.test.ts` "multikillRates"; `read-paths.spec.ts`: with X archived and its entry dropped, the statistics-only member's Multikills figures equal the web's | 9s; 9e; 9b; 9g |
| client.md 3.7's `SyncStatus` gains `asOf`; P13 and C9 gain 11.2's tests: the three `apply.test.ts` cases, "certification: as of (C4A-3)", the client's parts of `sync-certification.test.ts`, the link pins, and `sync-certification.spec.ts` with no image request, no op.gg or League of Graphs link and "As of <date>" | 9x |
| client.md §5's certification row: every pull is one removal check | 9ad (SYNC.md §12) |
| certification-account.md §3.5 and §3.6, P8-C, Q1a fact 8 and `CERTIFICATION_NOTES`: "as of the day the window was switched on", with server.md 11.9's residuals (§3.6, P8-C, Q1a fact 8) | 9ad |
| The catalogue's Arrival limit, closed by the freeze; the handoff to phase 10 (C4A-3) | 9q; §7's phase 10 rows |

---

## 4. Reviews (CLAUDE.md §8, ADR 0020)

Phase 9 is high risk throughout: synchronisation, privacy, permissions, data integrity and a migration (ADR 0020; ADR 0021:30 for the certification account). It gets several independent reviewers, adversarial skeptic panels, and M2's comprehensive review after it.
- **Lane reviews** read the lane's own changes only, as a three-dot diff against the phase branch (`git diff 2.0/phase-9-sync...<lane head> -- <paths>`). Each runs before its sub-steps merge into the phase branch.
- **Panels** run in wave 5, once their whole attack surface exists and 9ac's results are in, so no panel reads partial code twice.
- **Fix diffs** are read only by the reviewer who raised the finding.

| Review | Class | Reads | Brief |
|---|---|---|---|
| RV-A | One independent review (medium: the workflow) | 9a's diff, and any `desktop.yml` commit of 9ac's (K7) | The PostgreSQL 17 step is dispatch-only; no new workflow, job, trigger, schedule or matrix; the paths filter against `INPUTS` (existing files only, `vitest.config.mts` included) and `NOT_INPUTS`, and the case for every `SYNC_SUITES` name; no shell in the runner script; counts-only output; both budgets and their measurements, the 85-minute rule, and the split or limit rule (K7); `actionlint` |
| RV-K | Independent reviewer 1: the rules (permissions and privacy) | K's diff, 9b–9g | One rule per column; `never` columns never selected; the sets against the web's page gates, not against `scope.ts`; `TEAM_VIEW_RIGHTS`; the over-share fix; stand-ins only in the server process; `redactRow` on both sides; retention never deletes server data; the certification map never wider than the member rule; `CERT_FORMS` |
| RV-S1 | Independent reviewer 2: capture, the migration and maintenance | L's diff for 9i, 9j, 9k and 9af | 0078 is additive, with its lock waits, Row Level Security and grants; every update and delete captured; no copy captures; the epoch and the floor; compaction equals the full log (P15); the forgets last in the erasure's transaction; the reconcile's direct path and frozen-data scan, each killed by its mutation; no raw PUUID in the log, and the key-column allowlist; the end-to-end erasure test's mutations; `CHURN`; the rollback |
| RV-S2 | Independent reviewer 3: the routes and their limits | S's diff for 9h, 9l, 9m and 9n; L's for 9o and 9p; 9r's method and figures | The order of checks; 401 only from the session check; the bucket and the byte guards; the fast path's equivalence; scope, horizon and rows from one snapshot; the memo's keys; the answers' field allowlist; the answers' scan for a seeded PUUID and Riot ID; the statement recorder (only `sync_counts` and `desktop_sync_usage`); K11; `readAt`'s soundness; versions; allowances never refuse a pull; counts hold no id; N; every figure labelled |
| RV-S3 | Independent reviewer 4: the certification server | 9q | The freeze's transaction and its races; the removal check; W, the pseudonyms and the labels; sealed cursors; `asOf`; mapped order; the shell and the facts; the value forms; refusals counted; the recorder's `certification_frozen` writes (the fallback freeze, the `gone` marks) and nothing else; nothing raw leaves the server |
| RV-C1 | Independent reviewer 5: the copy's integrity | C's diff for 9s and 9x; D's for 9y and 9z | `copyWrite` the only writer; one transaction per path, the state included; no network inside a transaction; the fingerprints; `verifyCopy` before W1–W4; the permit, the confirm and the latch; unmarked answers refused; `emptyCopy` keeps the ledger; Memory's breaker; the certification mode refuses and counts |
| RV-C2 | Independent reviewer 6: the gate, the cadence and the lock | C's diff for 9t, 9v and 9w; D's for 9u | Nothing mounts before the gate, and nothing removed shows at start, watched from document start; adoption by `serverTime`; start.ts the only writer; the cadence's caps and floor; nothing runs while hidden; reach within 4 s; W4's interleaving and its read-position mutation; `server-actions.ts`'s `noteServerAnswered()`; caches cleared after each commit; the canonical comparison; the lock at 10 minutes, a 409 `ahead` period's included; the lock's discard rules; `connection-lock.tsx`'s strings name no product (P12, through 9s's static test) |
| RV-N | Independent reviewer 7: the named command and the stamp | N's diff, 9aa and 9ab | `connection_state`'s capability; a stamp the page cannot forge; the larger difference; a clock set back; the subclass; the certificate-date detail through `get_ref()`; the three `PAGE_REQUESTS` entries copy-only; `noteServerAnswered()` and a JSON 500 that never reads as a lost connection; the clock offset only in the WebDriver builds and the harness: its feature and the capability that only the WebDriver configuration turns on, no hook in either flavor of the app, the page clock driven from outside, and the release scan's two checks |
| RV-P | Privacy panel, 3 skeptics | The privacy surface: K's rules, S's read path, C's apply, 9g's and 9ac's scans, and 9af's end-to-end erasure test | One attacker brief each: make a viewer's copy hold a row or column the web does not show them; get a raw PUUID, a note, another's username or an admin flag onto a device; make an erased person or a revoked right survive on a copy (rows, stand-ins, cached answers, files) |
| RV-I | Integrity panel, 3 skeptics | Capture, the log, maintenance and the client core | One attacker brief each: lose a change between capture and pull (a prune, a compaction, the epoch, an open transaction, the floor); show stale data as current (a power cut, an interrupted write, a raced scope change, a write's cursor); change server data through a sync path |
| RV-CA | Certification attack panel, 3 skeptics | 9f, 9q and 9x, their tests, and SY11 | Step 4a's six findings are the baseline. One brief each: recover a real identity or a time of day (ids, labels, cursors, order, sizes, timing, `asOf`); get data beyond the frozen sets (growth, `owners`, tampered cursors, other windows, fallbacks); make the client store or show what the map forbids |
| RV-M | Disk and memory panel, 2 skeptics | 9y, 9z, 9aa, and SY8, SY9 and SY12 | One brief each: put member data on a disk that is not confirmed (an unmarked answer, a stale permit, `changed` mid-write, refills, reloads); leave removed values in files after a narrowing or an erasure (remnants, the WAL) |
| RV-E | End-to-end panel, 2 reviewers | The phase branch's merge commits (`git show --remerge-diff`), the seam files only, 9ac's results and the records | The contract against both sides; the K-items as settled; phase 8's interfaces as used; the records against the code |
| Fix rounds | The reviewer who raised the finding | The fix diff only | One round per finding, each fix proven by a regression test that failed first. A fix that touches Windows behaviour gets one new dispatch |
| Routine | None | 9ad's documents | ADR 0020's low tier: automated checks; RV-E checks the records against the code |

- **The ledger.** The phase pull request's description carries it: each finding, its regression test, its fix commit and the level reached.
- **Not settled means tracked.** A finding not fixed in phase 9 becomes a PLAN §8 row with its phase, or goes to the owner if it meets a criterion.
- **M2.** M2's comprehensive review of phases 8 and 9 together follows once both have merged. Phase 9's ledger is its input.

---

## 5. Decision records to write or amend

A decision changes only through a new record. An amended record gets one pointer line in its header; its text is not rewritten. Phase 9's records are named by role, and take the next free numbers when 9ad writes them:
- phase 8 plans 0023–0025, and 0026 for P8-R's record once the owner answers;
- so at the time of writing, phase 9's records are 0027–0030 if P8-R's record exists, and 0026–0029 if it does not. P8-R's record then takes the next free number when it is written.

**The capture record: change capture for the desktop sync (as built).** New. It amends ADR 0011 (:8, :21–22, :46) and SYNC.md §10 (server.md §3.2):
- every update and delete of a captured table is logged, whichever code path makes it;
- a game's insert invalidates nothing; `last_known_ranks` inserts are logged;
- raw PUUIDs stay on the server, and the log carries stand-ins; the erasure's forget deletes them;
- copies never capture (`uniiverse.copy`);
- the maintenance: compaction, the prune and its floor, the cap;
- 0078's four tables, and the rollback (§6).

**The sync record: protocol 2 (as built).** New. It records the K-items that bind later work: K1's single contract, K3's state, K4's comparison, K11's warnings rule, K12's label, K13's day model and K17's remedy. It also records:
- the pace, the waits and the bucket;
- the allowances, N and the alerts;
- a deviation from premise 9: the share of pulls that land cold, at 180 s and 480 s, is not measured locally, because a local server never reclaims an instance (server.md:987). It is measured only in D8's run at phase 18 (§8).

It amends:
- ADR 0005: scope on every request; the version 2 cursor; versions and `409 ahead`;
- ADR 0012: `readAt`, version 2 write cursors, the 4,000,000-byte guard and the tick;
- ADR 0017: the sync state and the fingerprints inside the copy; the reason `sync-state`; `emptyCopy` in place of `clearCopy`;
- phase 8's protection record: the refusal of unmarked answers lives in `copyWrite`, with the write permit (K16);
- phase 8's sessions record: the session refreshed with each sync, and adoption by `serverTime`;
- SYNC.md, whose sections 9ad rewrites.

**The connection-state record: the connection state in the shell.** New, because a named command needs its own permission, tests and record (CLAUDE.md §9; client.md 3.8). It records:
- `connection_state` and its capability;
- `CONNECTION_GRACE` of 600 s;
- the stamps;
- the larger of the wall-clock and monotonic differences;
- the window subclass for WTS and power messages;
- the clock offset for the Windows rows: in the shell, a command behind a cargo feature that only the WebDriver build's configuration turns on, so only the WebDriver builds carry it, which never ship (register D5), and checked absent from the release build; in the page, nothing: the harness moves the page's clock from outside, through the WebDriver build's DevTools port;
- its residual: the real-time grace timer is covered by cargo tests with injected clocks, not by a WebView2 run (9ab, SY14).

It amends ADR 0002 (a new command) and ADR 0016 (the window's messages).

**The certification data record: what the certification account's copy holds (as built).** New. It implements ADR 0021's D2 for the sync:
- the frozen sets;
- the map and the value forms;
- the window key, pseudonyms and labels;
- sealed cursors;
- `asOf`;
- the removal check;
- P9's amendment: the sync routes also write `certification_frozen` for this account (a fallback freeze; the `gone` marks). It is derived data, and no sync route deletes member data (server.md 11.12);
- server.md 11.9's residuals, stated.

It is amended if P8-C is answered (B) or (C) (§6).

**Register and documents (not records).** In `DECISION_REGISTER.md`:
- D8 gains §6's lines;
- Q1a's fact 8 and P8-C gain "as of the day the window was switched on", with server.md 11.9's residuals;
- AW5 gains 9r's figures;
- AW1's second deviation says that the WebDriver build, which it describes as "the release build with WebView2's DevTools port open" (`DECISION_REGISTER.md:575` at 1584c7c), also carries the clock offset's feature (9ab).

---

## 6. The owner's decisions

**No new question.** Phase 9 asks nothing new. It adds lines to D8 and depends on two of phase 8's questions.

**D8 (open; asked when phase 14 closes; "go" at phase 18) gains these lines.** They are not new decisions.
- **Endpoints:** POST `/api/desktop/sync/start`, `/snapshot` and `/pull`.
- **Shared server changes the web also runs:**
  - capture triggers on every captured table, fired by every writer: the web's actions, the Riot jobs, and pg_cron's rank watch (B10 bounds it: rank-watch database time +20% at most, erasure wall time ×2 at most);
  - the erasure's forgets, last in its transaction;
  - the daily maintenance in the integrity job: compaction, the prune, the cap, the usage cleanup and N;
  - the action call's `readAt`, version 2 write cursors, the tick (only if B12 holds) and the 4,000,000-byte guard, for desktop requests;
  - `/api/health`'s two items, which the hourly Data jobs run reports by email when they fail;
  - the admin System view's row, and `UNIIVERSE_AUTH_SECRET`'s label "Erasure records and stand-in key", with its note on what rotating the secret does: no one is signed out; the erasure records become unusable to the reconcile; stand-ins and pseudonyms change, and every desktop resyncs. The same note is in `.env.example`, `docs/DEPLOYMENT.md`, `docs/TRANSFER.md`'s step 5 (the rotation runbook) and `docs/BACKUPS.md` (9p, 9ad).
- **Migration:** 0078:
  - four tables with Row Level Security and the grants block: `sync_log`, `sync_counts`, `desktop_sync_usage` (going with its session) and `certification_frozen` (going with its window);
  - the capture triggers and the epoch row;
  - lock waits of 2 s and statements of 5 s;
  - `CHURN` gains the four tables in the same merge;
  - `auth-audit` runs after the migration (`PLAN.md:416`).
- **Rollback:**
  - 1.0 runs with the triggers in place: they log keys only, and 1.0 never reads the log;
  - while 1.0 runs, nothing prunes, so the log grows, and `db-usage` watches it;
  - with the owner's approval, the BACKUPS.md runbook truncates `sync_log`. When 2.0 returns, it starts a new epoch and every copy resyncs;
  - `DELETE FROM certification_windows`, with the owner's approval, withdraws a window, and the cascade removes its frozen data;
  - the tables and the triggers are never dropped by hand.
- **The measuring run at phase 18.** It runs after the "go" and the deploy, on the owner's PC, against production (D7, accepted 11 Dec 2026; `PLAN.md:414`). It measures:
  - the share of pulls that land cold, at 180 s and at 480 s;
  - launch to first page;
  - the return after more than 10 minutes hidden;
  - the day model against B7 and B8.

**What depends on phase 8's questions:**
- **P8-M (memory-only PCs):** phase 9 builds the recommendation. Every field is downloaded, into memory only, and no catalogue rule withholds a field from a memory-only PC. Another answer to part 2 becomes a catalogue rule for such PCs, a contained change to 9b's rules and 9z's guard, with more egress for display-only reads. Part 1 does not touch phase 9.
- **P8-C (certification):** phase 9 builds (A), as recommended. The team's real games and tiers are shown under labels, frozen at the switch-on and as of that day, for up to 21 days. 9ad adds "as of the day the window was switched on", with server.md 11.9's residuals, to P8-C and to Q1a's fact 8. Each other answer:
  - (B) recent games only: a contained change to 9f's map and 9q's sets, with phase 10's pages;
  - (C) no game data: contained in 9f and phase 10;
  - (D) made-up data: a new design, with a D8 item.
- **P8-R:** no dependency. The sync state lives inside the copy (K3), so it goes with the member's folder under every P8-R answer.

**Not the owner's, and why:**
- **Retention at 30 days, the compaction and the cap:** phase 8's value, and engineering within it.
- **The pace (180 s, every wait capped at 480 s), the bucket, the allowances and N's formula:** engineering within ADR 0022 and the budget. The owner's levers stay: the pace row (one SQL update, no deploy) and "sign out everywhere".
- **K11:** it follows the website.
- **The Windows steps, the paths filter, and a dispatch input or a raised limit if K7 needs one:** steps and inputs of D5's existing workflow and job (CLAUDE.md §6), with the limit raised only within GitHub's per-job maximum. A new workflow, job or schedule would need the owner's approval (CLAUDE.md:66), and none is planned.
- **The certification engineering** (the freeze, the map, the forms, the sealed cursors): within ADR 0021's D2.
- **K17's remedies:** engineering to meet `PLAN.md:275`.
- **The clock offset in the WebDriver builds (9ab):** test infrastructure in builds that never ship; no fix turns on DevTools or test hooks in the build members install (register D5). It adds one test command to the build that AW1's second deviation already covers, and AW1's text says so (§5), so the owner's one AW1 line at the release candidate covers it.

**Back to the owner if:**
- B7 or B8 is over its ×1 limit after the levers (a paid plan would be needed: ADR 0022:303);
- more PCs than N run memory-only, or are predicted to. The smaller first snapshot is built first, once the prediction reaches N − 1;
- `HIDDEN_COPY_MAX_DAYS` is to be raised (ADR 0022);
- a start target is missed at phase 18 after the levers;
- neither of K17's remedies clears the removed values: a deviation from `PLAN.md:275`, release checklist item 1;
- P8-M or P8-C is answered otherwise than recommended;
- certification or Riot asks for something else (ADR 0021:42).

---

## 7. PLAN.md §8 rows

Rows are cited at 1584c7c. Phase 8's 8x edits PLAN.md first, so 9ad finds each row again at its own base.

**Closed in phase 9:**

| Row | Item | Closed by |
|---|---|---|
| :498 | The server's word on Riot reaches the device with each sync | 9m (the facts in every answer), 9w (applied with the session) |
| :502 | The time zone and the default Riot platform as facts with each pull | 9m, 9w |
| :505 | The session snapshot is the server's, refreshed with each sync | 9m, 9u (adoption by `serverTime`), 9w |
| :511 | After a write, the page renders again before a pull brings the write in | 9o (version 2 write cursors), 9v (reach) |
| :512 | Unstreamed answers capped at 4.5 MB; no action's answer measured | 9o (the 4,000,000-byte guard), 9r (the largest action answers) |
| :513 | Kept on-demand data dropped when the server changes it (ADR 0011) | 9i (capture of the on-demand tables), 9o (`readAt`), 9v (`sync-ondemand`) |
| :514 | Storing what the server sent clears the read path's caches | 9v (`afterCommit`), 9s (`emptyCopy`) |
| :515 | The lineup reaches only Team page viewers, unlike the web | 9b, 9c (LU and T under `TEAM_VIEW_RIGHTS`) |
| :516 | Before its first pull the copy holds no team | 9u (the gate and the first sync's progress) |
| :517 | When the copy last caught up, saved with the sync state | 9s (`caughtUpAt` in the state), 9aa (the status) |
| :518 | A lock per copy across windows | 9t (`sync-lock.ts`), 9ac (SY16: two windows in WebView2) |
| :521 | Desktop use starts no server refresh | 9o: the tick on the action route if B12 holds, never on the sync routes; otherwise none, as measured |
| :522 | The shell's refresh state needs `data_refresh_status` | 9m (the shell in answers), K11 |
| :528 | `matchup_notes` and `player_tags` undecided | 9b |
| :529 | Narrowing does not reach copies already made | 9b (digests), 9h and 9m (the protocol sent and checked), 9s (`emptyCopy`, the refill), 9t (`sync-narrowing`) |
| :530 | Retention keys `rank_snapshots` on `captured_at` | 9d |
| :531 | Widening retention unrecorded; `pruneRetention` would fire the copy's triggers | 9d and K3 (`heldFrom` in the state), 9s (`pruneRetention` removed), 9j (no triggers in a copy) (K5) |
| :532 | A refused session keeps its saved sync state | 9s (the state lives in the copy, so it goes with it), 9u (nothing shows before the server's answer and an applied pull). PCs the answer cannot reach stay with phase 8's P8-R row |
| :538 | Six undecided tables; the column review | 9b, 9f |
| :539 | The multikill rates' `app_settings` row | 9b (`multikillRates`), 9e (the notice) |
| :548 | The pull gate at start (9's part) | 9u |
| :553 | A PC whose encryption is not confirmed: its limit, daily count and the owner told | 9p, 9y, 9z, with 8ac's prototype |
| :554 | A hidden copy lasts at most 30 days | 8q, with 9h keeping the constant (K1) |

**Narrowed. The phase 9 part is done; the rest stays:**

| Row | Done in phase 9 | What stays, and its phase |
|---|---|---|
| :519 | Version skew: `409 ahead` and `protocol`, digests and refills for newly replicated tables, keys never changed in place (9n, 9b, 9h) | A key change is a protocol change, designed and not built; `RELEASING.md`'s rule (16) |
| :520 | Only build-known columns sent; the client drops its omitted columns (9b, 9s) | The security review (14) |
| :523 | The public Riot data switch reaches the device with each sync (9m) | `/public/leaderboards` on the desktop (10) |
| :527 | The sync pauses for an outdated desktop: 409 `protocol`, and 426 stops the cadence (9n, 9t) | `RELEASING.md`'s rule (16); the gate on production (18, D8) |
| :549 | The age held by the shell and reset only by an applied pull (9ab, 9t) | The banner, the lock in every window, hiding on minimise, session lock and suspend, and the runner's simulations (12) |
| :552 | The start's first pull and the return after 10 minutes, measured warm and cold locally (9r, 9u) | With the network, in D8's measuring run (18) |
| :561 | The state inside the copy; fingerprints and counts compared by the runner; `verifyCopy` at each opening (9s, 9t; K4) | The truncated heap's deep check, and `verifyCopy`'s cost with its boot lever (13) |

**Corrected:** `:555` reads 100 minutes, not 75 (fact 1). 9a records there the PGlite step's minutes and the dispatched run's budget (K7).

**Phase 8's new rows for phase 9** (`PLAN-phase8.md` §7):

| Row | Phase 9's answer |
|---|---|
| Prune the change log at `CHANGE_LOG_RETENTION_DAYS`, and test it | Closed by 9k |
| D4 #3 on Windows: a notes marker never appears in a Windows copy | Closed by 9ac (SY10) |
| Memory-only PCs (premise 8) | Closed by 9y, 9z, 9p and 9ac (SY8, SY9). Pulling the lever before phase 18 if the predicted count reaches N − 1 stays (18, with the survey) |
| The certification account's scope and projection | Closed by 9f, 9q, 9x and 9ac (SY11) |
| First-time setup on the desktop (9, 11) | Narrowed: phase 9 keeps `setupOnWebsite` (403 `setup`; the copy omits setup data). The rest stays (11), and goes to the owner if the finished desktop would leave it out |
| The pull gate at start and unlock, and the shell's age (9, 12) | Phase 9's part closed by 9u and 9ab; phase 12's stays |

**New rows** (found while planning, each tracked to a phase):

| Phase | Row |
|---|---|
| 10 | The certification pages' handoff (catalogue §3.14): the five rules (As of, Dates only, Not shown, Exact or silent, Not offered), the readers' list `CERT_READERS`, `src/lib/certification-readers.test.ts`, and certification-account.md §8.1's e2e case "Cut values (C4A-3)", each written to fail on f1c91e2's pages |
| 10 | Two on-demand reads (catalogue §7): refine-by-member counts for viewers without statistics, and the Accounts tab's "Newest game" where the copy holds no games; optionally, the multikill rates worked out on request. Until then the desktop shows nothing for them |
| 13 | `verifyCopy`'s cost at each Disk opening, and its boot lever (client.md 3.4); the truncated heap's deep check (from :561) |
| 18 | D8's measuring run (§6): the cold share at 180 s and 480 s, launch to first page, the return after more than 10 minutes, and the day model against B7 and B8; levers if over |
| 18 | 0078 on production under D8, after a backup that passes and the owner's "go" |
| 18 (A7) | Lock, suspend, resume and power loss on real hardware: the window subclass, WTS registration, and the stale-page case (risks 6 and 7) |

---

## 8. Phase 9's exit check

**Preconditions:**
- waves 0–4 merged into the phase branch, 9ac's rows passed, and the panels' findings fixed;
- the tree is clean;
- PostgreSQL 16 runs in the container;
- nothing else uses ports 3000 or 4444;
- xvfb, dbus, keyutils, WebKitGTK and tauri-driver are installed.

**Steps on Linux:**
1. `pnpm install --frozen-lockfile`.
2. `pnpm verify`.
3. `TEST_DATABASE_URL=<loopback PostgreSQL 16> pnpm vitest run tests/db`: the whole folder. Then the PGlite runs.
4. The desktop typecheck and unit tests.
5. In `apps/desktop/src-tauri`: `cargo test`; `cargo clippy --all-targets -- -D warnings`, on the host and with windows-gnu, then both again with 9ab's cargo feature (`--features <it>`); `cargo fmt --check`.
6. `pnpm --dir apps/desktop build` (the release scan, with the page clock's name in check (d)), then `test:e2e`. Then the two shells are built without the WebDriver configuration (`node scripts/build-shells.mjs`, in `apps/desktop`), and `node scripts/release-scan.mjs --binary` on the release shell finds none of the clock offset's command (9ab).
7. `pnpm build`, then:
   - the routes' trace test;
   - phase 8's server check;
   - `node scripts/native-check.mjs --server local` on WebKitGTK, with the sync.
8. 9r's figures stand: each ×1 limit passes. A scenario whose code changed since 9r runs again.
9. `run-sync-suites.mjs`: every listed suite is present. Suites added after 9a have no `INPUTS` entry; the filter's case covers their names (K7). `sync-modules.test.ts`: its three named page modules (`connection.ts`, `freshness-watcher.tsx`, `connection-lock.tsx`) are present and scanned (9s).
10. Hygiene:
    - every output holds counts and booleans only;
    - no production URL or secret is in any file;
    - no username, Riot ID, PUUID, email or token appears in any log or commit.

**Steps on Windows:**

11. Push the head to `2.0/windows-check/p9-exit` and dispatch: one run, or, if K7's split applies, one run per row group on the same head: two at most, as planned, one for phase 8's rows and one for the SY rows. Runs on one ref cancel each other (`desktop.yml:120–122`), so they run one after the other. Every step of the Windows job must pass: the PGlite and PostgreSQL 17 steps, and phase 8's local modes with SY1–SY16. Record each run's id and minutes.
12. The ready pull request's runs on the same head must pass: CI (unit tests, `tests/db` on `postgres:16`, the browser shards, WebKit) and Desktop (Linux, Windows).

**What proves each exit item:**

| Exit item (PLAN :288–294 and the phase text :255–286) | Tests and runs | Level | The owner's checks |
|---|---|---|---|
| Protocol, catalogue and endpoint tests pass on PostgreSQL 16 | `protocol.test.ts`, `sync-catalogue`, `sync-audience`, `sync-protocol`, `sync-endpoints`, `sync-versions`, `sync-scope`, `sync-tier-c`, `sync-capture`, `sync-capture-drift`, `sync-prune`, `sync-identity`, `sync-counts` | Tested locally; Tested in CI (`postgres:16`); Tested on Windows (Node, PGlite and PostgreSQL 17) | – |
| A desktop syncs end to end against a local server | 9t's runner tests over PGlite; 9w's e2e; SY1–SY6 and SY14 in WebView2 against `next start` | Tested locally; Tested in CI; Tested on Windows (WebView2) | – |
| Each endpoint's CPU and egress measured against ADR 0009: locally, and deployed with D7 | 9r on D7's harness, at ×1 and ×5, labelled "local: synthetic data, no network, no cold start" | Tested in an isolated environment (D7) | D8's measuring run at phase 18, the moved test accepted on 11 Dec 2026 (`PLAN.md:414`) |
| The start gate, the age reset only by applied pulls, and the lock's lifting, with rights narrowed and a teammate erased while hidden or locked: no removed row ever shows | 9u's e2e, with the hidden copy's case watched from document start by a MutationObserver; 9ab's cargo tests with injected clocks; 9w's premise 11 e2e, with a hidden window's lock at 10 minutes and a 409 `ahead` period that shows the copy only within those 10 minutes; SY13; SY14 in the release shell's WebDriver build: the hidden copy's case, and 9w's set on 9ab's clock offset, both watched from document start; SY16 (two windows); mutants 9, 13, 14 and 19 | Tested locally; Tested in CI; Tested on Windows (cargo; Chromium for 9u's e2e; WebView2 for SY13, SY14, the hidden copy's case included, and SY16). The real-time timer is covered by cargo tests with injected clocks, not by a WebView2 run (9ab) | – |
| Several reviewers (permissions, data integrity) | RV-K, RV-S1–S3, RV-C1–C2, RV-N, RV-A; the panels RV-P, RV-I, RV-CA, RV-M and RV-E (§4) | – | M2 after phases 8 and 9 |
| The six undecided tables and the column review | 9b, 9f; `sync-catalogue` | Tested in CI | – |
| Capture on the on-demand tables, the cache's invalidation, and the end-to-end erasure test | 9i, 9k, 9o, 9v, 9af: `sync-capture`; `sync-erasure` (9k's server cases and the reconcile's, 9o's read position, 9v's interleaving and its mutation, 9af's end-to-end set with its mutations); `sync-ondemand`; SY4 | Tested in CI; Tested on Windows (Node, PGlite and PostgreSQL 17; WebView2 for SY4) | – |
| The migration with its grants block | 9j: `migration-grants`, `permissions-doc`, `data-api-grants`, `backup-script`, the replay | Tested in CI; Tested on Windows (PostgreSQL 17) | D8's "go" (phase 18) |
| The endpoints, with the fast path, request limits and the database identity | 9m, 9k: `sync-endpoints`, `sync-identity` | Tested in CI | – |
| Version handling | 9n: `sync-versions` | Tested in CI | – |
| Log pruning | 9k: `sync-prune` | Tested in CI | – |
| The status model and the connection state | 9aa, 9ab: unit and cargo tests, with `sync-status.test.ts`'s JSON 500 that shows no banner (client.md §4, P11) and `noteServerAnswered()` from the refresh (9aa) and `server-actions.ts` (9v); SY13 for the subclass | Tested locally; Tested in CI; Tested on Windows (cargo; Node; WebView2 for SY13) | – |
| The cadence, never more than 8 minutes between pulls while visible; retries with backoff | 9t's fake-timer tests; mutants 10 and 21 | Tested in CI | – |
| Recovery after a long absence | `sync-prune` (the floor), `sync-identity`; SY5 | Tested in CI; Tested on Windows (WebView2) | – |
| D4: the copy compacted or rebuilt after a narrowing and after an erasure, and the removed values gone from its files | SY12, with K17's remedy and its test | Tested on Windows (WebView2) | Only if neither remedy works (§6) |
| D4: teammates' usernames out of members' copies | 9b's rules; `sync-privacy-scan` | Tested in CI | – |
| D4: retention as a cache policy; a copy hidden past the bound deleted at the next start | 9d, 9k; 8q; `sync-retention`; 9s's `apply.test.ts`: W5 and W6 send no request (client.md §4, P5) | Tested in CI | – |
| ADR 0022: the session check before the protocol checks; pace and waits capped at 480 s | 9m's order test; the pace test; 9t's caps | Tested in CI | – |
| ADR 0022: a PC whose encryption is not confirmed: the copy in memory, its limit and its daily count | 9y, 9z, 9p; `sync-counts`; 9s's static test: no web storage in the sync modules (client.md §4, P14); SY8 and SY9 | Tested in CI; Tested on Windows (WebView2) | P8-M's answer; the survey before phase 18 |
| ADR 0022: the start, and the return after more than 10 minutes hidden, warm and cold; pulls at 180 s and 480 s, warm, and a cold pull | 9r on D7's harness (a "cold" local figure is the first request after a server restart, K12; server.md:987); 9u's stamps | Tested in an isolated environment (D7) | D8's measuring run (phase 18) |
| ADR 0022: the share of pulls that land cold, at 180 s and 480 s | None in phase 9: a local server never reclaims an instance (server.md:987). A deviation from premise 9, which asks for a local measurement first (`BRIEF-rerun.txt:114`), recorded in the sync record (§5) | Not reached in phase 9; D8's measuring run (phase 18), from the `pull` counts, cold and warm (9p) | D8's measuring run (phase 18) |
| The certification account's copy (premise 13) | 9f, 9q, 9x: `sync-catalogue`'s checks 1–7, `sync-certification`, `apply.test.ts`, `sync-certification.spec.ts`; SY11 | Tested in CI; Tested on Windows (WebView2) | P8-C's answer; the first certification (phase 18) |
| Production untouched | No production URL in any file; 0078 and the endpoints wait for D8 | – | D8's "go" (phase 18) |

**What the check cannot prove:**
- **Production:** Vercel's cold starts and the share of pulls that land cold, Supabase's egress as billed, and 0078 on production's data. All wait for D8 and phase 18.
- **The cold share locally:** premise 9 asks for it locally first, then in D8's run; no local server can show it, so phase 9 records the deviation and reaches no level for it.
- **The real-time grace timer in WebView2:** cargo tests with injected clocks cover it; SY14 moves the shell's clocks by 9ab's offset and the page's by the harness's clock, in the release shell's WebDriver build, and no real 10-minute wait runs on the runner.
- **PostgreSQL 16 on Windows:** the runner has 17. PostgreSQL 16 evidence comes from CI and the container.
- **Real hardware (A7):** lock, suspend, resume and power loss; Defender on; a standard user.
- **The certification pages** (phase 10) and **the banner and lock screens** (phase 12).
- **The answers to P8-M and P8-C**, until the owner gives them: phase 9 builds the recommendations.
- **×5 on production:** ×5 is measured on the harness only; its levers have switch-on scales in `HOSTING_USAGE.md`.

---

## 9. Notes

**Effort, in agent-days** (one agent per lane, continuous working days):

| Lane | Sub-steps | Agent-days |
|---|---|---|
| K | 9a 1, 9b 2.5, 9c 2, 9d 1, 9e 0.5, 9f 2, 9g 1.5 | about 10.5 |
| S | 9h 1, 9l 1.5, 9m 3.5, 9n 1, 9q 3 | about 10 |
| L | 9i 2, 9j 1.5, 9k 2, 9o 1, 9p 1.5, 9af 1, 9r 1.5 | about 10.5 |
| C | 9s 3.5, 9t 2.5, 9v 2, 9w 2, 9x 1 | about 11 |
| D | 9y 2, 9z 1.5, 9u 2 | 5.5 |
| N | 9aa 2.5, 9ab 3 | 5.5 |
| Phase branch | 9ac 4, 9ad 2, 9ae 1 | 7 |
| Reviews and fix rounds | lane reviews, five panels, fix rounds | 11–14 |
| **Total** | | **about 71–74** |

The check's settlements added about 6 agent-days (before them: about 65–68): the budgets, the filter's cases and `vitest.config.mts` (9a); the answers' scan and the recorder (9m); the static test and P5 (9s); the interleaving and `noteServerAnswered()` (9v); the lock's two cases (9w); the hidden copy's case (9u); `noteServerAnswered()` and X13 (9aa); the clock offset (9ab); SY16, the budget, the offset and, from the fix round, the hidden copy's case in WebView2 (9ac); and 9af, new. 9k keeps its 2: the end-to-end set left it, and the reconcile's cases came in.

- **Wave 0,** before M8: about 15 agent-days, over about 7 elapsed days. It is off the critical path while M8 comes at least 7 days after M1.
- **The critical path** (§2): M8 → 9l → 9m → 9n → 9q, and beside it, now the longer, 9t → 9v → 9w; then 9x → 9ac → the panels and their fix rounds → 9ad → 9ae. That is about 21 agent-days after M8: 21.5–24.5 with Windows turnaround and review slack.

**What the estimate assumes:**
- one agent per lane, on continuous days;
- phase 8's interfaces as `PLAN-phase8.md` plans them, with the thirteen changes (X1–X13) small;
- a pull request's Windows run of about 65–85 minutes, and a dispatched run up to the job's 100 minutes, or two runs where K7's split applies; one re-run at most per failure unrelated to the code;
- no redesign from the panels;
- B1–B13 pass at ×1, or their levers are configuration, not code.

Calendar time is longer than agent-days under the weekly usage allowance: the days above are working days, not dates.

**Memory.** One stored note was used: review depth scales with risk, ceremony is avoided, and continuous development time is kept apart from calendar time under the weekly usage allowance. It shaped §4 (high risk throughout, panels once, fix diffs read once) and the paragraph above. Nothing else came from memory.

**Files read:**
- `/home/user/p9-designs/server.md`, `client.md`, `catalogue-privacy.md` and `BRIEF-rerun.txt`;
- `/home/user/p8-designs/PLAN-phase8.md`;
- at 1584c7c in `/home/user/p7-m1-docs`:
  - `docs/2.0/PLAN.md`;
  - `docs/2.0/DECISION_REGISTER.md`;
  - `docs/2.0/decisions/0005`, `0011`, `0020`, `0021` and `0022`;
  - `CLAUDE.md`;
- at f1c91e2, with `git show` in `/home/user/uniiverse-p7`, the files cited above. Nothing was built, run or committed;
- for the settlements' revision: tauri-utils 2.11.0's `src/config.rs` (the cargo registry's copy, read 11 Dec 2026), and the test shell's files at eb0693c in `/home/user/p7-m1-review`, which match f1c91e2's;
- for the fix round, at f1c91e2: `webdriver-build.mjs` and its test, `build-shells.mjs`, `native-check.mjs`, `desktop.yml`'s Windows job, `src/testing/start-inputs.ts`, `build/release-scan.mjs`, `mode.test.ts`, `.env.example`, `docs/DEPLOYMENT.md`, `docs/TRANSFER.md`, `docs/BACKUPS.md` and the admin System page; `PLAN-phase8.md`'s 8a, 8c, K9, K18 and 8w again; `desktop-session.md:668`; the register's AW1 and D5 at 1584c7c; and `src/config.rs:3507–3532` (inline capabilities) in the same tauri-utils copy. No memory was used in that round.
