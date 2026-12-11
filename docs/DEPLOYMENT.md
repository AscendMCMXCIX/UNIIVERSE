# Deployment guide

This guide assumes no prior deployment experience. The whole setup takes about 30 minutes and uses free tiers to start.

## 1. Database: Supabase

1. Go to https://supabase.com, create an account and a new project (pick a region close to your team). Choose a strong database password and save it.
2. In the project, open **Connect** (top bar) → **Connection string** → tab **Transaction pooler**. Copy the URI; replace `[YOUR-PASSWORD]` with your database password. This is your `DATABASE_URL`.
3. Backups: Supabase Pro includes daily backups and point-in-time recovery; the free tier does not. For a free project, take one by hand at least monthly and before risky migrations. `docs/BACKUPS.md` has the steps, including how to prove a backup restores.

## 2. Riot API key

1. Sign in at https://developer.riotgames.com with your Riot account.
2. The dashboard shows a **Development API key** (expires every 24 hours) — fine for testing.
3. For a persistent key, click **Register product** → **Personal API key**, describe UNIIVERSE as a private team tool for one amateur team, and wait for approval. Replace `RIOT_API_KEY` when it arrives.
4. Development and personal keys allow 20 requests/second and 100 per 2 minutes **per Riot host** (every server such as `oc1` or `kr`, and every regional routing host such as `sea` or `europe`, has its own budget). UNIIVERSE keeps one limiter per host, so accounts on different servers sync in parallel without tripping the limit. A production key with higher limits: set `RIOT_RATE_LIMITS` (per host), e.g. `500:10,30000:600`.
5. Optional: `RIOT_PLATFORMS` names the server the key check asks (default `oc1`). Linked accounts are synced on the server Riot reports for each of them (or the one chosen at sign-up when Riot does not say), whatever this is set to.

## 3. App: Vercel

> **Production target:** Vercel. **Production branch:** `main` (Vercel → Project → Settings → Git → Production Branch). Every push to `main` produces a production deployment. Pushes to other branches produce a preview deployment only when asked for: a branch named `preview/...` or `[preview]` in the commit message (`scripts/vercel-ignore-build.sh`; each preview stores another full copy of the app's functions, see docs/HOSTING_USAGE.md).

1. Push this repository to GitHub (already done if you are reading this there).
2. Go to https://vercel.com → **Add New… → Project** → import the repository. Framework: Next.js (auto-detected). Keep defaults.
3. Before the first deploy, open **Environment Variables** and add:

   | Name | Value | Required |
   | --- | --- | --- |
   | `DATABASE_URL` | Supabase transaction-pooler URI | yes |
   | `UNIIVERSE_AUTH_SECRET` | long random string (keys the erasure records: keep a copy, because replacing it makes the earlier records unusable) | yes |
   | `UNIIVERSE_ACCESS_PASSWORD` | one-time setup key for creating the owner account | yes |
   | `CRON_SECRET` | long random string | yes (automation) |
   | `VERIFY_ACCOUNT_SECRET` | long random string (`openssl rand -base64 48`), Production only, the same value as the GitHub secret of that name | optional: the key of the Production check's verification account; without it, `CRON_SECRET` (docs/LIVE_VALIDATION.md) |
   | `RIOT_API_KEY` | your Riot key | for linked accounts |
   | `RIOT_PLATFORMS` | the server the Riot key check asks, e.g. `oc1` | optional (default `oc1`) |
   | `RIOT_DEFAULT_PLATFORM` | server the sign-up region selector starts on (default `oc1`; Riot confirms each account's real server). The desktop app takes the server's value, as for the time zone below | optional |
   | `NEXT_PUBLIC_UNIIVERSE_TIME_ZONE` | the time zone every date and time is written in, an IANA name such as `Europe/London` (default `Australia/Sydney`; a name the runtime does not know gives UTC). Written into the build, so a change needs a redeploy. The desktop app's build never holds it: the app takes the zone the server reports (docs/2.0/decisions/0018-build-settings-and-version-gate.md) once its session and sync carry it (2.0's phases 8 and 9), and the default until then | optional |
   | `DDRAGON_BASE_URL` | where Riot's Data Dragon is read from, its data and its images (default `https://ddragon.leagueoflegends.com`, which production uses). A public address that needs no secret; another host is added to the pages' image policy (`next.config.ts`). Set it only to name a host: the server's Data Dragon readers take an empty value as set. The desktop app's build never holds it: its image scheme fetches from the default host (docs/2.0/decisions/0014-desktop-images.md), so another host would need a desktop release too | optional |

   Generate random strings with `openssl rand -hex 32` or any password manager. Enter them only in Vercel's Environment Variables screen (or `.env.local` locally) — never in chat, commits or the repository.
4. Click **Deploy**. On first start the app creates its tables and syncs champions. Open the URL: the **setup page** asks for the setup key, a username, your Riot ID, your main role and a password, and creates the owner account together with its player profile. From then on everyone signs in at `/login` with username + password.
5. **Add the team**: **Switch to Admin Mode** (sidebar) → Users & Permissions → **Add Player Account**: username and Riot ID, nothing else. Riot confirms the Riot ID (a working `RIOT_API_KEY` is needed), then the account, the player profile and the Riot account are created together and the page shows a temporary password once (only its hash is stored; valid 7 days). Give the player the website address, their username and the temporary password. They sign in with the two, choose a permanent password, complete the mandatory first-time setup (roles and champion pools) and land in the normal Player View. Players edit only their own profile and control the drafts they create.
6. Later changes to environment variables need a redeploy (Deployments → ⋯ → Redeploy).

**Function duration.** The job endpoint declares `maxDuration = 300` seconds. Vercel projects created since 2025 run on Fluid compute, where 300 s is allowed on every plan. If a deploy is rejected with a message about `maxDuration` exceeding the plan limit, enable Fluid compute (Project → Settings → Functions) or lower the value to 60 in `src/app/api/jobs/[job]/route.ts`; jobs are incremental and simply continue on the next tick.

**TLS to the database.** Since stage 2 of docs/OWNER_ACTIONS.md item 21 (1 Dec 2026, UTC), a hosted database's connection is encrypted **and verified** by default (`sslOption` in `src/server/db/create.ts`): the certificate's chain must lead to one of Supabase's root CAs or Node's public roots (`src/server/db/trust.ts`), and the certificate must name the host. Supabase's pooler passes it with the defaults: production's `db-tls` of 1 Dec 2026 (Data jobs run 46765170178) read `authorized: true`, `trust: "supabase"`, `hostnameMatches: true`, TLSv1.3 on the pooler's port 6543, the chain leaf → "Supabase Intermediate 2021 CA" → "Supabase Root 2021 CA", the leaf valid to 2030-03-11; Node's roots alone fail (`SELF_SIGNED_CERT_IN_CHAIN`), which is why Supabase's CAs are in the repository. The cost is one certificate check per new connection (about a millisecond) and about 5 ms once per server instance to load the CAs. In order:

- **`DATABASE_SSL`** wins: `require` or `prefer` encrypts without verifying, as before stage 2 (**the escape hatch**: should verification ever refuse the database, e.g. after Supabase changes its CA, set `DATABASE_SSL=require` in Vercel → Settings → Environment Variables, Production, then Vercel → Deployments → ⋯ on the current production deployment → **Redeploy, with "Use project's Ignore Build Step" unticked** (otherwise `scripts/vercel-ignore-build.sh` can cancel it when a later docs-only commit is on `main`, so nothing builds); faster still, while no other deploy has followed stage 2, Instant Rollback to the deployment before it; no code change); `verify-full` verifies with Supabase's CAs as above (postgres-js's own `verify-full` trusts Node's roots only, which Supabase's chain does not pass); `disable` turns TLS off.
- **An `sslmode=` in the URL** comes next: postgres-js reads it from the URL (production's URL has none: its `db-tls` reads `currentMode: "verified"`).
- **A local host** (`localhost`, `127.0.0.1`, `::1`, `*.local`) gets no TLS, as local Postgres and the test databases have none.
- **Any other host** is verified. A provider whose certificate is self-signed or from a private CA other than Supabase's (some Railway setups) is refused: use `DATABASE_SSL=require` there, or add its CA to `trust.ts`.

`db-tls` reports the mode the connection uses as `currentMode`: `verified`, `require`/`prefer`, `false`, or `from-url-or-none`.

- **`db-tls`** (Data jobs, `job: "db-tls"`, or Admin → Data & Integrations → Database certificate check; read-only, run by hand): reads only `DATABASE_URL`'s host and port, sends Postgres's SSLRequest and opens three TLS handshakes, with no sign-in and no query, and reports what verification says. `authorized` and `authorizationError` (Node's code, e.g. `SELF_SIGNED_CERT_IN_CHAIN`, `ERR_TLS_CERT_ALTNAME_INVALID`) are for the trust the connection verifies with since stage 2: Supabase's CAs and Node's roots together, with the host checked. Run it ahead of a database or certificate change: `authorized: false` means connections would be refused. It cannot answer while connections are already refused (the jobs route opens the database first); then the signals are `/api/health` and the function logs (Node's TLS error code), and `DATABASE_SSL=require` with the redeploy above is the way back. `trust` says which the chain passes (`supabase`, `node-roots`, `both` or `none`), `hostnameMatches` whether the certificate names the host, `chain` the CA names (and which Supabase CA, by fingerprint), `leafValidTo` the certificate's expiry. It prints no host, credential or error message: the answer is in Data jobs' public log.
- **Supabase's CA certificates** are in `src/server/db/supabase-ca.ts`, with their sources, serials and fingerprints: "Supabase Root 2021 CA" as the dashboard offers it (Project → Database Settings → SSL Configuration → Download certificate, `prod-ca-2021.crt`) and its 2025 issue under the same name, which Supabase's CLI bundles beside it. To check one against the dashboard's file: `openssl x509 -in prod-ca-2021.crt -noout -serial -fingerprint -sha256`.

**Security headers.** Every response carries `X-Frame-Options`, `nosniff`, a referrer policy and a `Permissions-Policy` (`next.config.ts`; HSTS comes from Vercel). Pages also carry an enforced `Content-Security-Policy` (since stage 2 of docs/OWNER_ACTIONS.md item 21, 1 Dec 2026; report-only before, with no violation in CI or on production): everything from UNIIVERSE itself, plus images from Riot's Data Dragon (and `DDRAGON_BASE_URL`'s origin when set) and CommunityDragon, inline scripts and styles allowed, and no `report-uri`; a build on Vercel (`VERCEL=1`, always served over https) adds `upgrade-insecure-requests`, which other builds, served over plain http, leave out (WebKit would upgrade the loopback address too, and the browser tests run on `http://127.0.0.1`). A browser refuses anything else, so a new outside source the app really loads (an image host, say) goes into `PAGE_CSP` in the same change; the browser tests fail on any violation (`e2e/test.ts`) and the Production check counts one as a console error. API routes get no page policy: the routes serving stored images send their own stricter one.

**Setup key.** The owner account cannot be created in production until `UNIIVERSE_ACCESS_PASSWORD` is set; the setup page says so. Keep it afterwards: it is also the owner-recovery key (see below).

**Owner recovery (forgot the username or password).** Sign-in is username + password only; there is no email login and no reset link. Accounts created before usernames existed were given their former display name as username (an account with a blank display name got the part of its email before the @). If the owner does not know the username or password, open `https://YOUR-APP/recover` and enter the setup key (`UNIIVERSE_ACCESS_PASSWORD`): the page shows the owner username, lets the owner choose a new username and/or password (leave a field empty to keep it), and signs them in. The key is checked in constant time and throttled like the setup page; the role, the player profile and the password hash stay untouched unless changed on purpose, and no account is ever created. Keep `UNIIVERSE_ACCESS_PASSWORD` set for this reason. The CLI alternative, for a machine with the production `DATABASE_URL` in `.env.local`, is `pnpm user:reset-password <username>`. Admin → Data & Riot → `auth-audit` is a read-only check that lists owner usernames and flags accounts that cannot sign in.

**Session length.** Every sign-in lasts 24 hours from the moment of signing in (activity does not extend it); then the person signs in again. There is no "Remember this device" option. The length is fixed in `src/server/auth/config.ts`; the old `UNIIVERSE_SESSION_DAYS` / `UNIIVERSE_SESSION_REMEMBER_DAYS` variables are ignored and can be deleted from the hosting environment.

**Preview deployments.** Every Vercel deployment, preview or production, requires accounts. Scope `DATABASE_URL` to the *Production* environment only (the checkbox list when adding a variable) unless you want previews to share the live database; a preview without a database shows the setup instructions rather than running.

The app works with any host that runs Next.js (Railway, Render, Fly.io, a VPS with `pnpm build && pnpm start`). Set `UNIIVERSE_REQUIRE_AUTH=true` on non-Vercel hosts so the password is enforced.

## 4. Automation (data refreshes)

UNIIVERSE needs something to call `https://YOUR-APP/api/jobs/tick` regularly with the header `Authorization: Bearer <CRON_SECRET>`. Every call runs whatever is due, within a four-minute budget, and the response lists each job's summary, error and last log lines. It answers `200` with `ok: true` when every job that ran succeeded (a *degraded* run is a partial success), and `500` with `ok: false` and the same list when one of them failed, so a scheduler records the failure; `GET /api/jobs/<name>` does the same for one job. `?background=1` answers `202` at once and runs the tick afterwards, so its answer cannot say how the jobs went: their outcome shows in `/api/health` (`failingJobs`, docs/MONITORING.md). The jobs a tick runs are the members' own data: `version-check`, `rank-watch`, `account-sync`, `rank-checks`, `integrity`, `timeline-backfill` and `figures-backfill` (`TICK_JOB_ORDER` in `src/server/jobs/scheduler.ts`). The global ranked and professional collection was retired with Meta & Trends on 19 Oct 2026. The repository ships with a), b) and d) working. c) is optional.

**d) Visits** (built in, no setup): while the team uses the site, a page view starts a background tick when none has started for 30 minutes (`UNIIVERSE_VISIT_TICK_MINUTES`; a lease row in `app_settings` makes it one tick however many people are on), and opening a player's pages refreshes that player's Riot accounts. The page is sent first; the work runs afterwards in the same invocation (Next.js `after`, `maxDuration = 300`; the tick may use up to 230 s, `UNIIVERSE_VISIT_TICK_BUDGET_MS`). On by default on Vercel; `UNIIVERSE_BACKGROUND_REFRESH=false` turns it off.

**a) Vercel Cron, daily safety net** (included): `vercel.json` schedules the tick once a day at 04:00 UTC. The Hobby plan accepts daily schedules only (it rejected `*/10`), so this alone keeps champions and the patch fresh and syncs the members' accounts once a day. It needs no setup beyond the `CRON_SECRET` variable, and it never pauses.

**b) GitHub Actions, hourly** (included): in the GitHub repository go to **Settings → Secrets and variables → Actions** and add secrets `APP_URL` (e.g. `https://team-uniiverse.vercel.app`) and `CRON_SECRET`. The workflow `.github/workflows/data-jobs.yml` then starts the tick on a `17 * * * *` schedule with `?background=1`: the app answers 202 at once and runs the tick on its own for up to four minutes, so each run bills about one Actions minute. GitHub delivers about 4–5 of the hourly runs a day, so this costs about 130 minutes a month of the 3,000 included in GitHub Pro (see `docs/CI_USAGE.md`). It can be run by hand from the **Actions** tab with a job name (`account-sync`, `version-check`, `data-audit`…); manual runs wait and print the response, and several jobs can share one run (`perf-probe auth-audit`). The log is public, so the endpoint takes player identifiers (match ids, PUUIDs, Riot IDs, ids) out of every answer by the rules the Production check's own output follows (`src/server/jobs/answer-redact.ts`, `scripts/redact.mjs`); the copy stored for administrators keeps them. GitHub runs cron workflows best-effort (a `*/3 hours` schedule was delivered four to six times a day for this repository), which is why d) exists. GitHub also disables scheduled workflows after 60 days without commits; re-enable under **Actions** if that happens. The repository variable `DATA_JOBS_ENABLED=false` pauses it.

**c) Supabase pg_cron** (optional; runs inside your database, free, never pauses). Not needed while visits (d) and the hourly GitHub schedule (b) keep accounts current. If you add it, choose the interval by its cost: every call that finds work holds one function invocation for up to four minutes, sends Riot requests and writes to the database. Every 10 minutes is 144 calls a day. An interval of 30 to 60 minutes covers the members' syncs (`account-sync` is due every 15 minutes). In the Supabase dashboard open **SQL Editor**, paste the following, replace the two placeholders and run it once. Better than typing the secret into the job: store it once in Supabase Vault and read it from there, as the five-minute rank schedule does (`src/server/jobs/rank-schedule.ts` writes the command; Data jobs `rank-schedule` stores the app's own `CRON_SECRET` as `uniiverse_cron_secret`, which this job can read the same way). The example below types the value, which then sits in the job's text in `cron.job`:

```sql
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule(
  'uniiverse-tick', '*/10 * * * *',
  $$ select net.http_get(
       url := 'https://YOUR-APP/api/jobs/tick',
       headers := '{"Authorization": "Bearer YOUR_CRON_SECRET"}'::jsonb,
       timeout_milliseconds := 290000) $$);
```

`select * from cron.job;` lists the schedule and `select cron.unschedule('uniiverse-tick');` removes it. The app records each call it sends (pg_net's User-Agent tells it from the other ticks), and `/api/health` lists `tick-schedule` once it has called and then been silent for four of its intervals, taken from its last two calls, but never less than 40 minutes or more than four hours (docs/MONITORING.md). So when removing it for good, also run `delete from app_settings where key = 'tick-schedule:last-call';`, or every scheduled Data jobs run fails on `tick-schedule`. A schedule that runs less often than every four hours, or pauses (one that runs by day only), is listed in each of its gaps, and the scheduled Data jobs runs in them fail. A command that sends its own `User-Agent` header is not recognised: nothing is recorded and nothing is ever listed, which is how to run such a schedule without the check (after the `delete`, if it has already called).

**In production (found 7 Nov 2026):** a `uniiverse-tick` job runs every 10 minutes. Its command reads the secret from Supabase Vault (`uniiverse_cron_secret`), the same copy the five-minute rank schedule uses (docs/RANKED_PROGRESS.md). That copy did not exist until the `rank-schedule` job stored it on 7 Nov, so the tick's calls had all been refused (401). They succeed since. Data jobs `rank-schedule-status` lists both jobs and their recent runs. The app records each of its calls as it arrives, and `/api/health` lists `tick-schedule` once they stop for 40 minutes: refused, as they were before 7 Nov, or no longer sent (Data jobs `rank-schedule-status`, `callsRecordedByApp.tick`, shows the last one). `rank-schedule-off` keeps the Vault copy while this tick reads it; to remove both, unschedule the tick first (`select cron.unschedule('uniiverse-tick');` and the `delete` above), then run `rank-schedule-off`. After a change of `CRON_SECRET`, run Data jobs `rank-schedule` (it updates the Vault copy both jobs read), then `rank-schedule-status`. The example uses `*/10`; change it to the interval you chose. Development and Personal keys share the same rate limits (20 requests per second and 100 per two minutes per Riot host, `riotKeyTier` in `src/server/riot/api/client.ts`): a Personal key does not let a tick collect more than a Development key.

**f) Any other cron service** (cron-job.org, UptimeRobot heartbeat…): call the same URL with the bearer header, at an interval chosen as for c). Check that the service waits long enough for the response (up to five minutes).

**e) The rank watch, every five minutes** (recommended: it is what gives each ranked game its LP on Match History). A second pg_cron schedule that calls only `/api/jobs/rank-watch`, with the secret kept in Supabase Vault: the SQL, what it costs and how to remove it are in [RANKED_PROGRESS.md](RANKED_PROGRESS.md#the-five-minute-schedule-supabase-pg_cron-free-installed-by-the-app).

Check **Admin → Data & Riot** after an hour: every job should show *ok* with a recent success time, and a *degraded* job's message is repeated there as a warning.

## 5. After the first deployment: validate against the real services

The app was built and tested without network access to Riot and Data Dragon. Work through [LIVE_VALIDATION.md](LIVE_VALIDATION.md) once with real credentials; it lists what to click, what to expect and what a failure looks like. Read [RIOT_COMPLIANCE.md](RIOT_COMPLIANCE.md) before registering a persistent Riot key.

What tells you the app is unwell, and the free ways to be alerted, is in [MONITORING.md](MONITORING.md).

## 6. Updating the app

Merge a pull request into `main`, the branch Vercel deploys from (direct pushes to `main` are blocked by `.githooks/pre-push`). CI (`.github/workflows/ci.yml`) typechecks, lints, tests and builds pull requests and pushes to `main`. Docs- and tooling-only changes skip CI and the production build. The workflow is in `CLAUDE.md`, the budget in `docs/CI_USAGE.md`. Data updates never require a deployment.

## 7. Local development against production data (optional)

Put the same `DATABASE_URL` in `.env.local` to run the app locally against the real database. Leave it out to use the embedded demo database.
