# GitHub Actions usage

**Since 6 Nov 2026 the repository is public**, so GitHub does not bill the minutes its standard (GitHub-hosted) runners spend on it; the measurements and rules below were made while it was private, when Actions minutes came out of the 3,000 minutes a month included in the owner's GitHub Pro plan (2,000 on GitHub Free, before the upgrade), GitHub billed every job separately and rounded each job up to a whole minute, and CI and the data-jobs schedule shared the budget. They are kept as the record of what each run costs in time and as the hygiene that keeps runs few and meaningful (CLAUDE.md §3 and §6).

## What used the minutes (audit of 13–15 Oct 2026)

All 350 workflow runs since 1 Oct were read from the Actions API. Before 13 Oct, usage was a handful of scheduled data-jobs runs a day (about 5 minutes).

| Day | CI runs | Manual data-jobs / smoke runs | Reported usage |
|---|---|---|---|
| 13 Oct | 41 (all pushes to `main`) | 52 + 6 | 363 min |
| 14 Oct | 67 (65 pushes to `main`) | 57 + 11 | 913 min |
| 15 Oct | 27 (21 push, 6 pull_request) | 8 + 5 | 477 min |

**Causes**
1. **Many pushes from automated development sessions.** All runs were started by the same account: a coding agent working in the repository. It committed and pushed after every small step, straight to `main` on 13–14 Oct. That gave 106 full CI runs in two days.
   - 16 of them were cancelled by a newer push, but they had already used minutes.
   - Several were documentation-only commits.
2. **Every commit on a PR branch ran CI twice.**
   - CI ran on `push` to every branch **and** on `pull_request`.
   - The two runs used different concurrency groups (`refs/heads/<branch>` and `refs/pull/<n>/merge`), so neither cancelled the other.
   - On 15 Oct this was the case for all 6 PR commits. Before a PR existed, each branch push also ran CI.
3. **Work was duplicated inside each run.** Measured on run 38730441571, 22 billed minutes:

   | Job | Billed | Main steps |
   |---|---|---|
   | Typecheck, lint, test, build | 7 min | `pnpm test` 4 min 48 s, build 46 s |
   | Database tests on PostgreSQL 16 | 3 min | |
   | Responsive smoke tests (Playwright) | 12 min | build 50 s, browser tests 9 min 27 s |

   - `pnpm test` ran the whole database suite on PGlite, and the PostgreSQL job then ran the same suite again.
   - The production build ran twice, once in two different jobs.
4. **No fail-fast.** The three jobs ran in parallel, so a commit that failed lint still paid for the full browser suite (11 failed runs on 14 Oct).
5. **No timeouts.** A hung job could have run for GitHub's default limit of 6 hours (360 minutes).
6. **One manual data-jobs run per job.** Repeated `workflow_dispatch` runs (up to 11 in 13 minutes) each billed at least one minute.

## What changed

**`ci.yml`**
- **Triggers:**
  - pull requests;
  - pushes to `main`;
  - manual runs (Actions → CI → Run workflow, on any branch).
  - Pushes to other branches without a PR no longer start CI.
- **Skipped changes:**
  - documentation (`docs/**`, `**/*.md`, `.env.example`);
  - the production-only workflows (`data-jobs.yml`, `probe.yml`, `smoke.yml`).
- **Concurrency:** grouped per PR (or per branch for `main`), so a newer push cancels the run it supersedes.
- **Job order:** the database and browser jobs wait for typecheck, lint and unit tests, so a broken commit stops after about two minutes.
- **Database suite:** runs once, on PostgreSQL 16, the production engine.
  - The unit job runs `vitest run src`.
  - The PGlite engine is still exercised end to end by the browser tests, and `pnpm test` still runs the database suite on PGlite locally.
- **Production build:** runs once, in the browser-test job, which serves it to the tests.
- **Playwright cache:** the Chromium download is cached per Playwright version. System libraries are still installed every run because they can't be cached.
- **Timeouts:** 10 minutes for unit, 10 for database, 60 for browser (25 at first; 30 and then 40 on 21 Oct as the suite grew; 60 on 23 Oct, below). A job killed by its timeout bills everything it used.
- **Draft pull requests** are not checked. Marking one "Ready for review" runs CI.
- **Merged pull requests reuse their result.** Each passing database or browser job uploads a tiny marker artifact named after the source tree it tested (`ci-passed-<tree>-db`, `-e2e`, kept 5 days). The push to `main` after a merge looks both markers up for its own tree and skips the suites when they exist.
  - This applies only when the PR was up to date with `main`, so the merged tree is exactly the tested one.
  - If `main` moved in between, or the lookup fails for any reason, the full CI runs.

No check was removed: typecheck, lint, unit tests, database tests on PostgreSQL, production build and browser tests on three viewports all still run on every PR and every push to `main`.

**`data-jobs.yml`**
- A manual run accepts several jobs, space-separated (`perf-probe auth-audit`). They run one after another, and the run fails if any job fails.
- Job names are validated.
- The timeout is 3 minutes for scheduled runs (they only start the tick) and 20 minutes for manual runs.
- The hourly schedule is unchanged. GitHub delivers it 4–6 times a day, about 5 minutes a day (audit below).
- `smoke` is accepted as a job name (the same public requests as `smoke.yml`, sent without the secret): a quick check by hand. It fails the run when health is not ok or a page errors. After a deploy, the Production check runs by itself instead (CLAUDE.md §5).

**`smoke.yml` / `probe.yml`:** 5- and 10-minute timeouts.

## Expected cost per event

Billed minutes, measured on PRs #6 and #7 and on `main` after merging them (unit job about 2, database about 3, browser about 10–11).

| Event | Before PR #7 | Now |
|---|---|---|
| Push to a branch without a PR, or to a draft PR | ~22 | 0 |
| Documentation-only change | ~22–44 | 0 |
| Commit pushed to a ready PR | ~44 (push + pull_request runs) | ~16 |
| Merging an up-to-date PR (push to `main`) | ~22 | ~1 |
| Merging a PR when `main` moved meanwhile | ~22 | ~16 |
| Commit failing typecheck, lint or unit tests | ~22 | ~2 |
| Post-deploy check (smoke + probes) | 2–4 runs | 1 run, ~1 |
| Hourly data-jobs schedule | ~5 a day | ~5 a day |

A feature PR that is validated locally, pushed once or twice after it is marked ready, and merged while up to date costs about 17–33 minutes. That is roughly 85–165 such PRs a month within 3,000 minutes, after about 130–150 for the schedule. The optimisations above stay: they keep a month's work well inside the allowance and leave room for the unexpected.

## 21 Oct 2026: a full run now costs about 34 minutes

The browser suite has grown: 720 tests (240 on each of the three viewports, one worker) take about 25 minutes, against 9–10 when the table above was measured. Run 39561556212 (#111), billed per job, rounded up:

| Job | Took | Billed |
|---|---|---|
| Typecheck, lint, unit tests | 2 min 2 s | 3 min |
| Database tests on PostgreSQL 16 | 3 min 3 s | 4 min |
| Build and browser tests | 26 min 49 s | 27 min |

- **A commit pushed to a ready PR costs about 34 minutes**, twice the ~16 above. A PR merged while up to date still costs about 1 more on `main`.
- **The browser job was close to its limit:** 27 of its 30 minutes, then 27 min 40 s on #112's run (39586959165). The limit is now 40 minutes: a run that reaches it fails and costs a whole re-run (34 minutes), while the limit itself costs nothing unless a run hangs.
- **This month so far is close to the allowance.** The Actions API lists 422 CI runs from 1 to 21 Oct. Over 400 of them, the runs' own durations add up to about 2,400 minutes. The billed total is higher, because each job is rounded up and the database job runs beside the browser job. The estimate is about 3,000–3,400 minutes for CI alone, before the data-jobs schedule and manual runs.
  - This is an estimate. The API's per-run billing figure reads 0 for this repository, so the real figure is only on GitHub's billing page: Settings → Billing and licensing → Usage.
  - Until it is checked, push to a ready PR only when a batch of work is finished and validated locally (CLAUDE.md §3).

## 23 Oct 2026: the browser job may take 60 minutes

**Why.** Two of the five PR runs on 22 Oct reached the 40-minute limit, or nearly did:
- #128's browser job finished 1 second under it;
- #133's first attempt was cancelled at it after installing the browser's system libraries took 13 min 49 s (the Ubuntu mirror sent 23.8 MB at 28.7 kB/s). Up to then, 377 tests had passed and none had failed. One re-run passed.

The limit is now 60 minutes for the browser job only (unit and database stay at 10). It costs nothing unless a run hangs.

**Measured** (the browser job's steps; billed is the whole run, each job rounded up):

| Run | PR | Install | Build | Browser tests | Browser job | Billed |
|---|---|---|---|---|---|---|
| 39746390248 | #128 | 1 min 52 s | 1 min 8 s | 36 min 26 s | 39 min 59 s | 48 |
| 39778569173 | #130 | 1 min 35 s | 39 s | 22 min 48 s | 25 min 33 s | 34 |
| 39784634349 | #131 | 1 min 31 s | 49 s | 29 min 54 s | 32 min 44 s | 40 |
| 39815223669 | #132 | 21 s | 53 s | 31 min 33 s | 33 min 16 s | 42 |
| 39823366492 | #133 | 14 min 13 s | 1 min | cancelled at 40 min | 40 min 17 s | 48 |
| 39823366492, re-run | #133 | 26 s | 58 s | 33 min 41 s | 35 min 34 s | 36 more |
| 39880698722 | #134 | 25 s | 51 s | 31 min 17 s | 33 min 6 s | 42 |
| 39886898466 | #135 | 37 s | 42 s | 27 min 4 s | 28 min 47 s | 36 |

- **A ready-PR run bills 34–48 minutes**, about 40 on average. The same suite took 22.8 to 36.4 minutes on different runners.
- **After the 60-minute limit (23 Oct):** #134 and #135 passed on their first attempt, with no test retried. Their installs took 25 and 37 s, and their browser jobs 33 and 29 minutes. Each push to `main` after the merge reused the PR's result: 10 s, one billed minute. The smoke run after each deploy took 5 s, also one billed minute.
- **Usage this month is probably past the allowance.** The 21 Oct estimate was 3,000–3,400 minutes for CI from 1 to 21 Oct. About 20 PR runs (some 900 minutes) followed by the end of 22 Oct, and #134 and #135 about 80 more on 23 Oct. The API still reports 0 billed minutes for this repository, so only the billing page (Settings → Billing and licensing → Usage) has the real figure. If the plan allows overage, minutes past 3,000 are charged; if not, Actions stop until the next cycle.

**Installing the browser (no change).**
- The step downloads Chromium (about 150 MB, 5–10 s) and installs its system libraries with apt: 9 fonts (Japanese, Chinese, Thai, Unifont and others) and 8 upgraded libraries, 23.8 MB. Normally 21 s to 1 min 52 s in all.
- The Chromium cache never helps a PR's first run. A PR's cache belongs to that PR, and `main` never saves one, because the push after a merge reuses the PR's result instead of running the browser job. Saving one on `main` would cost a step on every merge to save 5–10 s per PR: not worth it.
- The apt part runs on every run, cached or not. Skipping it would change the fonts the tests render names in (several tests use names in other scripts), and a Playwright container image would replace the job's whole environment with a 1–2 GB download. Neither is worth it for a stall seen once; the 60-minute limit absorbs one.

**Browser-test time: where it goes** (#133's green run: 460 tests, 353 more skipped by design, one worker).
- The desktop project takes 21 of the 33 minutes; phone 6.6 and tablet 5.2.
- Slowest files: `quality.spec.ts` 4.7 min, `responsive.spec.ts` 1.9, `clash-scout.spec.ts` 1.7, `studio-touch.spec.ts` 1.7, `team-flip.spec.ts` 1.6.
- Slowest tests: `quality.spec.ts` "player pages fit every width" 2.6 min (10 pages at 15 sizes, 150 page loads, each waiting for the network to go quiet, link prefetches included), its admin version 49 s, `studio-touch.spec.ts` 78 s, `card-layout.spec.ts` 57 s.

**Ways to shorten it, not applied** (each changes what or how the suite tests, so the owner decides):
1. Measure `quality.spec.ts`'s widths by resizing a loaded page, or wait for the page's own ready signal instead of a quiet network: about 2–3 minutes a run. A resized page and a page loaded at that size are not quite the same test.
2. Run tests that do not depend on the screen size (permissions, text, saved data) on one project instead of three: several minutes, after a review of each spec.
3. More than one worker: the tests share one in-memory database, so they would need isolating first, and the runner has 2 cores.
4. Sharding over several jobs shortens the wait but bills more minutes in all (each shard installs and builds): no.

**Flaky tests fixed.** The green re-run of #133 passed only after retrying two Leaderboards tests:
- **The status ⓘ's times broke hydration** (React error #418). They were inside an element that allows the server's and the browser's words to differ, but React allows that only for an element's own text, and the times were one level down. A minute boundary between the server's render and the browser's, or a device clock that is off, made every page with the ⓘ (a profile's Overview, All Champions, Match History, Encounters, and Leaderboards) re-render in the browser, losing a click made meanwhile. Each line of times now allows the difference itself. A test in `cross-device.spec.ts` sets the browser's clock three days ahead and visits those pages; it failed on all five before the fix, and found one more such time: each game's "3h ago" in Match History's narrow layout (since 16 Oct), now fixed the same way.
- **Leaderboards now says when it is interactive** (`data-ready`, like Match History, Team and Clash Scout), and its tests wait for it before choosing a statistic or a tile.

## The WebKit workflow (21 Oct 2026)

`.github/workflows/webkit.yml` runs `e2e/webkit.spec.ts` in Safari's engine, then
`scripts/webkit26-check.mjs` in Safari 26's (WebKit 26.0, since 10 Nov 2026; docs/RESPONSIVE.md →
Safari and iPhones, Safari 26). It is started by hand only, never by a push or a pull request, so it
costs nothing until someone runs it.
- **One run:** install, the WebKit download (cached after the first run), a build, a few minutes of
  tests, then WebKit 26.0's download (not cached) and its check: 8 to 14 minutes (7.4 and 13.4 on
  10 Nov; the Safari 26 step 1.3 to 1.6 of them, the system libraries up to 9.5).
- **Its limit is 45 minutes** (20 until 18 Nov 2026). That day 14 of its first 34 attempts, and #307's
  next (15:53 UTC), were cancelled at 20 minutes while the runner's Ubuntu mirror was still installing WebKit's system libraries (17 to
  19 minutes, against 39 seconds in a quick run), before any test ran; a slow install now finishes
  instead. A run that does not end by itself still stops at 45.
- **When to run it:** once before releasing a change that could behave differently in Safari
  (touch, dialogs, forms, the installed app), and after changing the spec.
- Editing the workflow does not start CI (it is in `paths-ignore`).

## Data-jobs schedule audit (16 Oct 2026)

The workflow comment used to say the hourly schedule costs about 720 minutes a month. That is the ceiling if every hourly run were delivered. The Actions API shows what it really costs:

- **Delivered runs, 1–15 Oct:** 64 scheduled runs, 2–6 a day, about 4.3 a day on average (62 succeeded; the 2 failures were on 15 Oct, when the minutes ran out).
- **Cost:** each run only starts the tick (`?background=1`) and bills 1 minute, so about 130 minutes a month, 4% of the 3,000 included in GitHub Pro.
- **Duplicate work:** none found.
  - Every tick, whatever starts it, renews the shared tick lease, so a visit within 30 minutes of a scheduled tick does not start another.
  - The scheduler only runs jobs that are due (account-sync and rank-checks every 15 minutes, version-check, timeline-backfill and figures-backfill 60, integrity daily), so a tick that finds nothing due does almost no work.
- **What depends on it:**
  - When nobody visits the site, the scheduled ticks are the only regular refresh. Vercel's Hobby cron runs once a day (04:00 UTC).
  - Without the schedule, account sync (and with it the rank snapshots) could go up to a day without running on a quiet day.

**Decision: no change.** A reduction would save at most about 130 minutes a month and would leave quiet days with one refresh. If minutes get tight, the first lever is CI on PRs (about 40 minutes per ready-PR run since 22 Oct), not this schedule. `DATA_JOBS_ENABLED=false` still pauses it.

## Protecting `main`

**State on 27 Nov 2026 (GitHub's REST API, read for Release 19):** the ruleset **"Protect main"** (id 27873087, active since 23 Nov 2026, on the default branch, no bypass) refuses deleting `main`, force pushes, and changes that do not come through a pull request (0 approvals). Its "Require status checks to pass" rule is on with an **empty list of checks**, so **`CI gate` is not yet required**: GitHub would let a pull request with red, pending or cancelled CI be merged. Until the owner adds it (point 3, and docs/OWNER_ACTIONS.md), a green CI before merging is a rule people and coding agents keep (CLAUDE.md), not one GitHub enforces. (Before 23 Nov nothing protected `main`: on 15 Oct 2026 the API reported it as not protected.)

The same rules are applied without cost:
1. **Pushing to `main` is blocked locally.**
   - `.githooks/pre-push` refuses any push to `main`.
   - It is turned on by `pnpm install` (the `prepare` script) and, in Claude Code sessions, by the SessionStart hook in `.claude/settings.json`.
   - Merging a PR on GitHub is not affected.
   - A deliberate exception: `ALLOW_MAIN_PUSH=1 git push …`.
2. **PRs are merged only when CI is green.** A documented rule for people and coding agents (`CLAUDE.md`), and, once the owner's ruleset requires it, GitHub's too (point 3).
   - **Docs-only PRs:** CI runs only its `Changed files` job and the `CI gate`, which passes in seconds, so they never wait for suites that do not apply.
3. **The required check: `CI gate` (23 Nov 2026), not yet added (27 Nov 2026).** The ruleset "Protect main" is active, and its required-checks rule holds no check yet. The owner adds it: Settings → Rules → Rulesets → Protect main → Require status checks to pass → Add checks → **`CI gate`** (source: GitHub Actions). Leave "Require branches to be up to date before merging" off: CLAUDE.md §4 already asks for up-to-date pull requests, and strict mode would cost a CI run per update. Optionally, restrict the allowed merge methods to "Merge commit", which CLAUDE.md §4 already asks for. The check is **`CI gate`** (a GitHub Actions check, the CI workflow's last job):
   - Every pull request now runs the CI workflow: the `pull_request` trigger has no `paths-ignore`, because a ruleset waits forever for a check a skipped workflow never sends.
   - The first job, `Changed files`, compares the pull request with its base. A pull request whose every file is documentation (`docs/**`, `**/*.md`, `.env.example`) or one of the production-only workflows (`data-jobs`, `probe`, `smoke`, `webkit`, `production-check`, `workflow-lint`) runs no suite. Anything else, or a diff that cannot be read, runs them all.
   - `CI gate` always runs and passes only when the pull request is documentation only, or typecheck, lint and unit tests, the database suite, the browser suite and WebKit all passed. On the push to `main` it also passes when the pull request's run of the same tree is reused (WebKit does not run on that push).
   - Draft pull requests run nothing, as before; marking one ready runs CI.
   - The existing job names ("Typecheck, lint, unit tests", "Database tests on PostgreSQL 16", "Build and browser tests (Playwright)", "Safari's engine (WebKit) on the priority pages") are unchanged, so the automated merges read them as before. Requiring `CI gate` alone is enough: it fails whenever one of them did.
   - The push to `main` keeps its `paths-ignore`: a ruleset reads checks on pull requests, and a docs-only merge needs no run.

## Vercel deployments

- Vercel deploys every push to `main` to production through its Git integration, and a pushed branch to a preview only when asked for (a `preview/...` branch or `[preview]` in the commit message; docs/HOSTING_USAGE.md). This uses no Actions minutes.
- `vercel.json` sets an Ignored Build Step, `scripts/vercel-ignore-build.sh`. It skips a deployment only when every file changed since that branch's last successful deployment (`VERCEL_GIT_PREVIOUS_SHA`) is documentation or tooling the app never reads:
  - `docs/`, `*.md`, `.env.example`;
  - `.github/`, `.githooks/`, `.claude/`.
- Anything else builds. A missing previous deployment or any git error also builds.
- To force a deployment, use Redeploy in the Vercel dashboard.

## Working within the budget (people and coding agents)

The day-to-day rules are in `CLAUDE.md`. In short:
- Work on a feature branch, validate locally (`pnpm verify`, then the database and browser suites as needed) and push finished work.
- Open the PR when the work is complete, or as a draft and mark it ready when done.
- Merge with the "Create a merge commit" method once CI is green and the PR is up to date with `main`, so the push to `main` reuses the result.
- After a deploy, read the Production check, which runs by itself (CLAUDE.md §5); add `perf-probe` (Production check → Run workflow → perf) when data loading changed, since each probe reads about 6 MB of the daily egress budget.
- **Re-running a job** costs as much as the first run. Do it only when the failure was clearly not caused by the code.

## 3 Nov 2026: the Production check and the workflow lint

- **Production check** (`production-check.yml`): about 3 billed minutes a run (install with the pnpm and Playwright caches, then the live check at three widths). It runs after each successful production deployment (a docs-only merge is not deployed, so it does not run) and once a day: with about one deployment a day, about 180 minutes a month. Mondays add the perf probe (under a minute). It does not start CI. Since 30 Nov 2026 the daily run also runs the patch-day format check (`scripts/patch-check.ts`, Data Dragon's public files only; docs/PATCH_MAINTENANCE.md): a few seconds, after the install the run already does.
- **Workflow lint** (`workflow-lint.yml`): about 15 seconds, only on pull requests that change a workflow. It does not start CI.
- **Database backup:** the size summary and the manifest artifact add a few seconds a week. Since 6 Nov 2026 it runs in the private repository `uniiverse-backups`, where its minutes count against GitHub Pro's private allowance: about 3 a week, plus about 1 a day for its Backup age check.


## 6 Nov 2026: November measured by job

**How.** Every run since 1 Nov (263, from the Actions API), each job's own time rounded up to the minute, as GitHub bills a private repository. All jobs ran on Linux runners. The API's per-run billing figure still reads 0 here, so this is the closest figure short of the billing page.

| Workflow | Billed minutes, 1–6 Nov |
|---|---|
| CI | 2,580 |
| Production check | 75 |
| WebKit | 55 |
| Data jobs | 44 |
| Workflow lint | 18 |
| Dependabot (probably not billed) | 13 |
| Database backup | 8 |
| **All** | **about 2,793** |

**CI's jobs** (green pull-request runs, n = 50 each, medians):

| Job | Median | Total |
|---|---|---|
| Build and browser tests | 39 min | 1,869 |
| Database tests on PostgreSQL 16 | 5 min | 251 |
| Typecheck, lint, unit tests | 3 min | 127 |

- **A full run bills 47 minutes** (median of 58), up from about 40 on 23 Oct. The browser job is 80% of it.
- **The 34 small runs** (the push to `main` reusing the PR's result, or skipped jobs) cost 35 minutes in all, as designed.
- **What the schedule really costs:** Data jobs delivered 3–5 scheduled runs a day at 1 minute each, not 24; the daily Production check bills about 3; the weekly backup about 3.
- **The remainder of November:** about 207 minutes, against about 160–210 for the schedule through 30 Nov. No full CI run fits (STATUS.md, Outstanding 4).
- **For December:** the browser job is the only lever that matters. Its options are listed under "Ways to shorten it, not applied" (23 Oct). Each changes what or how the suite tests, so each needs a local before/after run of the full suite first.

## 6 Nov 2026: the repository is public

**Minutes.** Standard GitHub-hosted runners are free for a public repository, so CI, the Production check, the Data jobs schedule and the backup no longer draw on the 3,000 minutes. The estimates above are kept as history.

**What a public repository changes for the workflows:**
- **Fork pull requests** run `ci.yml` and `workflow-lint.yml`, which use no secrets and read the repository only. No workflow uses `pull_request_target`, and the workflows with secrets (Data jobs, Production check, backup, probe, smoke) start only from a schedule, a deployment or a person with write access.
- **CI's reuse marker:** a push to `main` skips the suites when an artifact `ci-passed-<tree>-db` and `-e2e` exists. A fork's pull request runs its own copy of `ci.yml` and could upload such a name, so the lookup now counts only artifacts from runs of this repository's own branches (`workflow_run.head_repository_id == repository_id`).
- **Logs and artifacts are readable by everyone.** Every job's output must hold counts and anonymous labels only. `auth-audit` printed the owner's username and last sign-in time; it now prints a label and the day. The weekly database backup is an encrypted artifact, downloadable by anyone signed in to GitHub: STATUS.md lists where to keep it as the owner's decision.

## 19 Nov 2026: four browser shards, and WebKit on every pull request

At the owner's request to speed up delivery (one browser job had grown to 40–54 minutes of its 60-minute limit):
- **The browser suite runs in four parallel shards** (`Browser tests (shard N of 4)`). Each builds the app and runs a quarter of the spec files with `--shard=N/4` against its own in-memory demo, so no shard sees another's data. The job `Build and browser tests (Playwright)` keeps its name: it passes only when all four shards passed, and it leaves the tree's marker, so the reuse after a merge works as before.
- **Safari's engine runs in CI on every pull request** (`Safari's engine (WebKit) on the priority pages`, the same steps and name as `webkit.yml`), in parallel with the shards. `webkit.yml` stays for a branch with no pull request. It does not run on the push to `main`, since the pull request's run covered the same tree.
- **Expected wall-clock time:** the slowest of the shards and WebKit, about 15–25 minutes, against 40–54 before. Runner minutes go up (four builds instead of one), but standard runners are not billed for this public repository.

## 30 Nov 2026: the WebKit job's image follows Playwright

CI's WebKit job runs in Playwright's own image (`mcr.microsoft.com/playwright:v<version>-noble`, since #319), whose tag
was written by hand, so every Playwright update broke the job until someone edited it (#361, then #364). Now the first
job, `Typecheck, lint, unit tests`, outputs the installed `@playwright/test` version (`playwright`, read from the
installed package's `package.json`, the lockfile's exact version, digits and dots only) and the WebKit job's
`container.image` takes its tag from `needs.check.outputs.playwright`. No new job: the version is one more step of the
job every run already has. The WebKit job's guard stays: it fails when the installed version is not the image's tag, or
when the image holds no WebKit at the location that version installs it (`playwright install --dry-run webkit`), with
its reason. An image Microsoft has not published yet fails earlier, at its pull (the job's "Initialize containers"). A
Playwright update then needs no edit here. `src/app/ci-webkit-image.test.ts` runs both steps' own scripts. `webkit.yml` (by hand)
installs WebKit on the runner and has no image to follow.

## 28 Nov 2026: CI is the full-suite gate

At the owner's request, sessions no longer run the whole browser suite locally before a pull request is ready (CLAUDE.md §2). On a session's machine (4 CPUs, one worker per shard) it took over an hour in two shards. CI runs the same suite in about 20 minutes, in four shards plus WebKit. Locally, a change runs `pnpm verify`, a build and the specs that cover it. The ready pull request's CI is the run that covers everything.

- The repository is public, so these runs bill no Actions minutes. What still counts is wall-clock time and the cancelled runs a stream of small pushes causes. So pushes to a ready PR stay batched (CLAUDE.md §3).
- A pull request can be marked ready as soon as its first batch passes its targeted checks, so CI runs while the work goes on.

## 28 Nov 2026: the shards balanced by leaving desktop-only specs out of phone and tablet

The one-screen work's batch 3 (PR #356) took the shard with the desktop project's later specs past its 45-minute limit: it was cancelled at 45 minutes, while another shard finished in 10.

**The cause:** Playwright splits the suite into shards by the number of tests, not their time. A test that skips at once counts as much as one that runs for a minute. Forty spec files run on the desktop project only, and every one of their tests skipped on the phone and tablet projects: 280 placeholders each. So the shards that held the phone and tablet projects finished early, and the desktop specs crowded the last.

**The change:** the phone and tablet projects leave those files out (`e2e/desktop-only.ts`, read by `playwright.config.ts`). No check is removed, because those tests never ran on a phone or a tablet. `src/app/e2e-projects.test.ts` fails if a listed file is gone or no longer says it is for the desktop. A spec that gains a phone or tablet test must come out of the list.

**The effect,** estimated from the run's own test times (first attempts, test minutes per shard, about 1.5 minutes of setup on top):

| | shard 1 | shard 2 | shard 3 | shard 4 |
|---|---|---|---|---|
| Before | 21 | 9 | 33 | 41 |
| After | 23 | 10 | 38 | 33 |

The slowest shard now has about 6 minutes to spare. The shards are still uneven, because the phone and tablet specs are fast per test. Balancing by time would need either `PWTEST_SHARD_WEIGHTS` on the shard step or a fifth shard. Both are workflow changes, so they are the owner's decision (CLAUDE.md §6).

## 30 Nov 2026: the shards weighted by time, from the Playwright config

The completion phase's review measured five full runs of 27–30 Nov: shards 1 to 4 took about 22, 10, 36 and 36 minutes (46151257633, 46192663005, 46198476603, 46407354059, 46469561153; #363's run, 46511919722: 24, 9, 41 and 37 minutes of tests, install and build under a minute each). The run waited about 40 minutes for its slowest shard, twice CLAUDE.md's "about 20", and the slowest came within 4 to 6 minutes of the 45-minute limit, so a few more specs there would have cancelled every merge.

**The weights need no workflow change.** Playwright reads `PWTEST_SHARD_WEIGHTS` after it loads `playwright.config.ts` (`lib/cli/testActions.js`, `resolveShardWeightsOption`), so the config sets it, only when `CI` is set and the run is `--shard=N/4`, and never over a value set by hand. With each quarter's time spread evenly over its tests, cuts at 26, 52 and 78 of the ~104 minutes fall at 36%, 64% and 82% of the tests: `36:28:18:18` (`CI_SHARD_WEIGHTS`; `src/app/e2e-projects.test.ts` holds its shape). Expected: about 26–28 minutes for each shard. Unset, or under a Playwright that stops reading the variable (it is not in Playwright's documentation), the shards are equal again, as before: nothing fails. After the first weighted run, its shard times say whether the weights need moving: a shard more than about 8 minutes from the others moves its weight by the same share.

## 12 Dec 2026: the iOS Simulator workflow, on demand

`.github/workflows/ios-simulator.yml` (approved by the owner on 11 Dec 2026) runs the installed app's
launches in Apple's iOS Simulator on GitHub's macOS runners: Actions → iOS Simulator → Run workflow,
or a push to a throw-away `ios-sim/<name>` branch. Never on pull requests, `main` or a schedule.
Free on this public repository (standard macOS runners); at most 5 macOS jobs run at once. About
40–70 minutes per device job; `devices: all` is five jobs. It uses the demo build on the runner: no
secrets, nothing of production, Vercel or Supabase. How to run and read it: docs/IOS_SIMULATOR.md.
