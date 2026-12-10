# UNIIVERSE 2.0: preservation and recovery record

Phase zero of UNIIVERSE 2.0 (the owner's directive of 9 Dec 2026): before anything changes, the existing product is recorded, preserved and shown to be recoverable. This page is that record. It names what is preserved, where, how it was verified and what only the owner can do. It holds no personal data and no secret: counts, commit ids and run ids only.

**Status (9 Dec 2026):** preserved and verified to the extent this session's access allows. Four owner actions remain, listed at the end; none of them blocks development, which happens on the `uniiverse-2.0` branch only. Production is not touched.

## 1. What production is

| | Value | Evidence |
|---|---|---|
| Production source revision | `1af553dfa5771e07a6f049e4823d7595f23eb2b5`, the merge of PR #384 | GitHub deployment 8394839108 (environment Production), created 8 Dec 2026 23:44 UTC, status success |
| Production check on it | Passed, with the member pages signed in | Production check run 48189581533 (`deployment_status`, 8 Dec 2026 23:44 UTC) |
| `main` when 2.0 began | `88ff57db3af80a804ec1556e640dabb58fa21ecb`, the merge of PR #385 | Two commits ahead of production. Both change only `STATUS.md`, so Vercel did not deploy them (`scripts/vercel-ignore-build.sh`) |
| Hosting | Vercel Hobby (Next.js 16, Node 24), Supabase Postgres free plan, GitHub (public repository, owner on GitHub Pro) | `vercel.json`, `docs/DEPLOYMENT.md`, `docs/HOSTING_USAGE.md` |
| Unit-test baseline on `main` | `pnpm verify`: typecheck and lint clean, 239 test files, 2,220 tests passed, 1 skipped | Run in this session on 9 Dec 2026 with Node 24.22 |

## 2. The repository

**Baseline reference (done).** The branch `baseline/uniiverse-1.0-production` points at the production revision `1af553d`. It was pushed on 9 Dec 2026. Nothing will ever be committed to it.

- An annotated tag was the first choice. This session's GitHub access refuses tag pushes (HTTP 403 from the session's proxy; the Git data API's write paths are refused the same way), so the reference is a branch. The owner can turn it into a protected tag (owner action 1).
- To check out the baseline: `git fetch origin baseline/uniiverse-1.0-production && git switch --detach FETCH_HEAD`.
- To put production back on it: while `1af553d`'s deployment is the one just before the current production deployment, Vercel → Deployments → it → **Instant Rollback**, which builds nothing. On Hobby a rollback reaches only the immediately previous production deployment, and after it new production deployments stay off the domain until another deployment is promoted (vercel.com/docs/instant-rollback, read 10 Dec 2026). Once anything else has deployed, going back is a revert merge, with the owner's approval. GitHub's deployment record 8394839108 is `1af553d`'s deployment.

**History.** The repository's full history is on GitHub (created 29 Sep 2026; public since 6 Nov 2026). The "Protect Main" ruleset blocks deletion of and force pushes to `main`, so its history cannot be rewritten. The owner's own clones are a second copy.

**Branches (397 on 9 Dec 2026).** Every branch was compared with `main` through GitHub's compare API:

| Kind | Count | What it means |
|---|---|---|
| Wholly contained in `main` | 382 | Nothing on them is missing from `main`. Deleting them (owner action 8 in `docs/OWNER_ACTIONS.md`) loses nothing |
| With commits not on `main` | 14 | 20 commits in all, listed below. Kept as they are |
| `main` itself | 1 | |

The 14 branches with unmerged commits, and what they hold. None is wanted in 2.0: each is a throw-away check, a snapshot, superseded, or a retired feature that must not return (Draft, Clash).

| Branch | Tip | Unmerged commits | What they are |
|---|---|---|---|
| `audit-log` | `73c0b5a838` | 2 | Early versions of the audit log and the database lock-down, both since merged in other forms |
| `security-hardening` | `8a14a5586c` | 1 | The same lock-down commit, superseded |
| `clash-live` | `09e5b0e542` | 1 | Paused Clash work. Clash is retired: do not restore |
| `research/draft-intelligence` | `7082577de9` | 3 | Draft research pilot. Draft is retired: do not restore |
| `ops/retire-meta-trends-rest` | `8e10393695` | 5 | PR #212, held then redone as migration `0068` (24 Nov 2026) |
| `audit/missing-place-reasons` | `e2a7718f4e` | 1 | PR #222, a read-only data audit, closed unmerged |
| `ux/navigation-landings` | `5094a8aa09` | 1 | Navigation work, superseded by later navigation releases |
| `ios-sim/account-menu-baseline` | `3d2ff4892d` | 1 | Throw-away iOS Simulator check, never for merging |
| `ios-sim/account-menu-fix` | `fce1570708` | 1 | Throw-away iOS Simulator check, never for merging |
| `ux/section-tabs-align` | `3410290121` | 1 | Section tab alignment, superseded |
| `ops/vercel-skip-superseded` | `4da070be6d` | 1 | Merged in another form (`scripts/vercel-ignore-build.sh` has it) |
| `webkit-gate/team-matches` | `b0c5becd0e` | 1 | A temporary CI timeout for one outage |
| `overhaul/plan` | `67801bd36f` | 1 | The 19 Nov 2026 overhaul's working documents (branch only) |
| `backup/r6-repair-wip` | `7c736cb5f0` | 1 | A WIP snapshot of Release 6's repair, "not for merging" |

**Pull requests.** 376 closed: 372 merged and 4 closed unmerged (#163 a Dependabot bump, #212 redone as `0068`, #222 the data audit above, #367 superseded by the owner's simpler multikill score on 1 Dec 2026). GitHub keeps every pull request's head commit under `refs/pull/<n>/head` for as long as the repository exists, so all four stay recoverable without a branch. No pull request was open on 9 Dec 2026.

**Tags and releases.** None existed before this work.

**Security state of the repository.** One open Dependabot alert (#14, low severity, `minimatch` in development dependencies only, from 7 Dec 2026); Dependabot's own update run for it failed the same day. It does not reach the deployed app. It is tracked for the next maintenance batch on `main`, and the 2.0 branch takes the fix when it lands.

## 3. The database

All of UNIIVERSE's data lives in one Supabase Postgres database: accounts and password hashes, sessions, players, pools, lineups, branding, uploaded images (stored in the database as `bytea`: `brand_assets`, `user_avatars`, `player_card_banners`), linked Riot accounts, stored games, ranks and the activity log.

**Backups (existing, verified).** Weekly encrypted backups have run since 21 Oct 2026, and in the private repository `AscendMCMXCIX/uniiverse-backups` since 6 Nov 2026 (`docs/BACKUPS.md`). Each run dumps the `public` schema with a read-only role, restores it into a throw-away Postgres, checks that every table's row count matches production, encrypts the file (AES-256), and checks that the encrypted file opens again. A daily Backup age check fails if no backup passed within 8 days.

What this session verified on 9 Dec 2026 (read access to the private repository, granted for this purpose):

| Check | Result |
|---|---|
| Latest backup run | `47816577506`, 7 Dec 2026, scheduled, **success** in every step (back up, restore check, encrypt, upload, size, report) |
| Its manifest (counts and checksums only, no data) | `restoreChecked: true`; 52 tables; newest migration `0075_global_builds_rank_groups`; 14 accounts, 13 players, 16 linked Riot accounts, 7,732 stored game records; encrypted size 55.5 MB |
| The backup role | Read-only: not superuser, cannot create roles or databases, 0 writable tables, 0 unreadable tables, sessions read-only by default |
| Backup age | Passed daily up to 8 Dec 2026 (run `48109514631`) |
| Copies kept | 7 Dec (until 4 Jan 2027), 30 Nov (until 28 Dec), 23 Nov (until 21 Dec), 20 Nov (until 18 Dec), 17 Nov (until 15 Dec); manifests kept 90 days |

So the backups are proven restorable by the automated restore check, not merely created. Two things this session cannot and should not do: decrypt a backup (only the owner holds `BACKUP_PASSPHRASE`), and handle production personal data. The owner's own copy of the passphrase was last recorded as proven on 4 Nov 2026, before the private repository's passphrase was set on 6 Nov (`docs/BACKUPS.md`); owner action 2 repeats that proof before any 2.0 change reaches production.

**What a backup does not hold**, and where it is re-created from (`docs/BACKUPS.md`, "Restoring production", step 5):
- Supabase `pg_cron` schedules (the ten-minute tick and the five-minute rank watch) and the Vault secret they send: Data jobs `rank-schedule`, and `docs/DEPLOYMENT.md` §4c.
- The `uniiverse_backup` role: `docs/BACKUPS.md`, one-time setup step 1.
- Supabase project settings (Data API off, region, plan): the Supabase dashboard.

**The migration that ships in the production revision.** `0076_retire_match_prep` drops `account_match_prep` and its 3,015 rows, under the owner's approval of 1 Dec 2026. The 7 Dec backup is the last one holding them and is kept until 4 Jan 2027 (`docs/BACKUPS.md`).

## 4. Everything else that production depends on

| Item | Where it lives | Preserved by |
|---|---|---|
| Authentication records (users, password hashes, sessions, access levels, groups, administrator access) | Database | The weekly backups |
| Player configuration (profiles, roles, pools, lineups, card styles, social links) | Database | The weekly backups |
| Shared settings and branding (names, colours, images, job intervals, resources library) | Database (`app_settings`, `brand_assets`) | The weekly backups |
| Per-device preferences (sidebar pinned, accounts remembered on this browser) | Each browser's cookies and storage | Not backed up, by design: they belong to the device |
| Environment variables | Names: `.env.example` and `docs/DEPLOYMENT.md`. Values: Vercel, GitHub secrets, the owner's password manager | The owner's password manager. `UNIIVERSE_AUTH_SECRET` must be kept with the backups: privacy erasure records are keyed with it (`docs/BACKUPS.md`) |
| Deployment configuration | `vercel.json` and `scripts/vercel-ignore-build.sh` in the repository; project settings (Node 24, region, environment variables) in Vercel | The repository; Vercel's dashboard |
| Scheduled jobs | GitHub Actions schedules (`.github/workflows/`); the Vercel cron in `vercel.json`; Supabase `pg_cron` | The repository, and the re-creation steps above |
| Backup automation | `AscendMCMXCIX/uniiverse-backups` (two workflows, two secrets); its source is `docs/backup-repository/` here | The repository |
| Riot API registration and key | Riot Developer Portal (a Personal key; `docs/RIOT_COMPLIANCE.md`) | The owner's portal account. The key must not change: a new application's key would change every stored player id (`docs/RIOT_COMPLIANCE.md`, item 2) |

## 5. How to recover

| What went wrong | Recovery |
|---|---|
| A bad production deployment | If the deployment before it was good: Vercel → Deployments → that one → Instant Rollback (on Hobby, only the immediately previous production deployment), then promote a fixed deployment so that new ones go live again. Otherwise a revert merge, with the owner's approval. The production baseline is `1af553d` (GitHub's deployment record 8394839108) |
| Lost or damaged code on `main` | `main` cannot be force-pushed or deleted (ruleset). Every merged state is in its history; the baseline branch holds production's revision |
| Lost or damaged data | `docs/BACKUPS.md`: "Restoring production", then "Restoring after an erasure". Restore into a new database, never over the live one, and only with the owner's decision |
| Lost unmerged work | The 14 branches above; closed pull requests under `refs/pull/<n>/head` |
| A leaked secret | `SECURITY.md`: revoke and rotate at the source first |

## 6. Rules for 2.0 work that protect production

1. **All 2.0 work is on `uniiverse-2.0`** (or short-lived branches off it). Nothing reaches `main` without a pull request, green CI and the owner's approval of that production change.
2. **Never request a Vercel preview build from 2.0 work**: no branch named `preview/...`, and never `[preview]` in a commit message. Preview deployments are skipped by `scripts/vercel-ignore-build.sh` unless asked for, and until owner action 7 of `docs/OWNER_ACTIONS.md` (production secrets for Production only) is done, a preview may receive production's `DATABASE_URL` and would apply 2.0's migrations to the production database.
3. **No 2.0 code ever connects to the production database.** Development and tests use the embedded database (PGlite) or a local Postgres with demo data.
4. **Database changes for 2.0 are additive only** (new tables, new nullable columns, new triggers), and reach production only after: a fresh backup run in `uniiverse-backups` that passes; the owner's passphrase check (owner action 2); and the owner's approval of the deployment.
5. **Riot's key stays server-side.** Nothing in the desktop application, its installer or its configuration holds it (`docs/RIOT_COMPLIANCE.md`).

## 7. Owner actions (none blocks development)

1. **Protect the baseline.** Optional but recommended, 3 minutes. GitHub → Releases → Draft a new release → tag `uniiverse-1.0-baseline`, target branch `baseline/uniiverse-1.0-production` → Publish. Then two rulesets, since a ruleset covers either branches or tags: Settings → Rulesets → New ruleset → New branch ruleset for `baseline/*`, and New tag ruleset for `uniiverse-1.0-baseline`, each set to Active (GitHub creates a ruleset Disabled, which protects nothing) and with Restrict updates, Restrict deletions and Block force pushes. A session cannot create tags or rulesets.
2. **Prove your copy of the backup passphrase** before any 2.0 change reaches production (not needed before then). `docs/BACKUPS.md`, "Open and check a backup", with the newest backup.
3. **Production secrets for Production only** (`docs/OWNER_ACTIONS.md`, item 7). It already matters for 1.0, and it closes the preview path to production's database for 2.0's whole life.
4. **Keep the environment variable values** (`UNIIVERSE_AUTH_SECRET` above all) in your password manager next to `BACKUP_PASSPHRASE`.
