# Backups

A backup only counts once it has been restored and checked. This page says how to take one and how to prove it works. It costs nothing on the free plans.

**Status (27 Nov 2026, Release 19):** backups run weekly in the private repository `AscendMCMXCIX/uniiverse-backups` since 6 Nov ("Where backups are kept", below); the last one, on 23 Nov (run 45163645224, scheduled), passed: 51 tables, migration 0067. Migration `0068` (24 Nov) then dropped the six retired tables, so the **23 Nov backup is the last one holding them**; it expires with the 28-day retention, about 21 Dec 2026, and whether to keep a copy offline is the owner's decision (docs/OWNER_ACTIONS.md). The next weekly run (Monday 30 Nov) is the first after `0068` and `0069`, and `retiredTableRows` should read `{}`. Its table count depends on whether Release 19 is deployed by then (production applies migrations when an instance starts): **50 tables, newest migration `0072_high_elo`** once it is (Release 19's migrations add five tables: `0070` `match_multikills`, `0071` `matchup_notes`, `0072` `high_elo_counts`, `high_elo_cursors` and `high_elo_population`, empty while their collection is off but counted all the same), or 45 tables and `0069_match_details_champions` if it is not. The 50 is counted, not added up: a fresh database migrated through 0072 has 50 tables in `public` as the script counts them (`pg_class`, kinds `r` and `p`), and the script itself, run on 27 Nov against such a database with a local restore server, dumped and restored 50 tables. `auth-audit`'s `migrationsApplied` and `db-usage`'s table list on the day say which applies. Once the global builds' release is deployed, migration `0073_global_builds` adds five more tables (`global_builds`, `global_build_totals`, `global_build_cursors`, `global_build_population` and `global_build_names`, docs/GLOBAL_BUILDS.md, empty while their collection is off): **55 tables, newest migration `0073_global_builds`**, counted on a fresh database migrated through 0073 the same way. From Release 19 the restore check counts **every table's rows** (step 2 below), so that run also proves `rank_snapshots`, `account_matches`, `match_timelines`, `privacy_erasures` and the rest.

**Migration `0076_retire_match_prep` (8 Dec 2026)** drops `account_match_prep` **with its rows**, under the owner's approval of 1 Dec 2026 (docs/OWNER_ACTIONS.md, item 22; docs/DATA_PIPELINES.md, "Dropped tables (Matchup Intel's evidence)"). The **7 Dec backup** (run 47816577506: 52 tables, newest migration `0075_global_builds_rank_groups`, restore checked) holds its 3,015 rows and is kept until 4 Jan 2027: it is the last backup holding them, and whether to keep a copy offline is the owner's decision. Once `0076` is deployed the next run should read **51 tables, newest migration `0076_retire_match_prep`**, with no `account_match_prep` in `tableRows` (52, with it, if `0076` kept it, which `db-usage` would also report). The script needs no change: it counts the tables from the database itself.

**Migration `0074_retire_high_elo` (1 Dec 2026)** drops the three `high_elo_*` tables again, empty and read by nothing since the Master+ design was retired, under the owner's decision of 1 Dec 2026 (docs/DATA_PIPELINES.md, "Dropped tables (the Master+ design)"); it drops each only if it is empty and nothing depends on it, and otherwise keeps it with a warning, without failing. The **30 Nov backup** (run 46417552919: 50 tables, newest migration `0072_high_elo`) restored all three with 0 rows each and is kept until 28 Dec. Once `0073` and `0074` are both deployed the next run should read **52 tables, newest migration `0074_retire_high_elo`**, and its `tableRows` should list no `high_elo_*` table (one more for each table `0074` kept, which `db-usage` would also report). The script needs no change (it counts the tables from the database itself): run on 1 Dec 2026 against a database migrated through 0073 with a local restore server, it dumped, restored and counted 55 tables, and after `0074` 52, both passing.

**Status of 7 Nov 2026 (the published copies as of 18 Nov), kept as the record:**
- **The first private backup** (run 42307672549, 6 Nov, 22:50 UTC) passed every check: the role is read-only (0 writable tables); all 49 tables were restored into a throw-away Postgres and their counts matched; the six retired tables still in the database restored with all their rows; the file is AES-256 with SHA-512 iterated key derivation and its checksum matches the manifest. Backup age (run 42307998044) passed.
- **From now on** it runs every Monday at 02:43 UTC (the first scheduled run on 9 Nov, often delivered hours late) and Backup age daily; they report failures as issues in the private repository, labelled `database-backup` and `backup-age`.
- **Copies published in this repository earlier:** none remain. The four older ones were deleted on 6 Nov with the owner's confirmation, and the last two (run 7, `database-backup-42136432466`, and run 42192124079) on 17 Nov 2026, once the private backup of 16 Nov had been proven a complete replacement ("Where backups are kept", step 4).
- **The tables dropped on 4 Nov 2026** (#86, #138) survive only in the owner's offline copy (one-time setup step 4: the backup the owner decrypted and kept on 4 Nov, taken before the drop): every backup kept now was taken after it.
- **History:** the first production backup passed on 21 Oct 2026 (run 39686307330: 69 tables, 56 MB, restored and matched); weekly copies followed from 26 Oct. The encrypted copy grew about 1 MB a day until the drops of 4 Nov took the database from 378 MB to 161 MB.
- Supabase's free plan includes no automatic backups and no point-in-time recovery; both come with paid plans. The project's own Backups page was not checked for this note, so these weekly copies are the ones to rely on.

## What is worth keeping

All of it lives in the one Postgres database:
- **Accounts:** usernames, password hashes, sessions, access levels, the admin activity record.
- **The team:** players, pools, lineups and substitutes, branding.
- **Game data:** linked Riot accounts, stored games and match details, and the records kept from the retired Ranked Development (sessions, reviews, objectives and plans) until their clean-up.

Riot's static data (champions, patches, skins) can be fetched again, but restoring it with the rest is simpler.

**A backup holds password hashes, sessions and personal data, so treat it as a secret:**
- keep it encrypted, for example in an encrypted disk image or a password manager's file vault;
- never put it in the repository or a shared folder;
- delete old copies you no longer need.

## Take a backup (about 2 minutes)

You need the PostgreSQL client tools: `pg_dump`, `pg_restore`, `psql`. Their version must be at least the server's; Supabase shows the server version under Project Settings → Infrastructure.

1. In Supabase, open **Connect** and copy the **Session pooler** connection string (port 5432). The transaction pooler (port 6543) does not work for `pg_dump`. Fill in the database password yourself; never paste it into a chat or a ticket.
2. Export to a compressed file:

   ```sh
   pg_dump "<session pooler connection string>" --format=custom --no-owner --no-privileges --file "uniiverse-$(date +%F).dump"
   ```

   Row Level Security does not hide anything from this export: the `postgres` user owns the tables, and owners are exempt.
3. Check that the file lists the tables you expect, for example `users`, `players` and `match_details`:

   ```sh
   pg_restore --list "uniiverse-YYYY-MM-DD.dump" | grep "TABLE DATA" | wc -l
   ```

## Prove it restores (about 5 minutes, on your own computer)

Restore into a throw-away local database, never into production:

```sh
createdb uniiverse_restore_test
pg_restore --no-owner --no-privileges --dbname uniiverse_restore_test "uniiverse-YYYY-MM-DD.dump"
psql uniiverse_restore_test -c "select count(*) as users from users" \
                            -c "select count(*) as players from players" \
                            -c "select count(*) as games from match_details" \
                            -c "select tag from uniiverse_migrations order by tag desc limit 1"
dropdb uniiverse_restore_test
```

Compare these against production:
- **Users and players:** the Data jobs `auth-audit` run reports the number of accounts.
- **Stored games:** `db-usage` reports the number of rows per table.
- **Latest migration:** the newest tag must match the last entry of `auth-audit`'s `migrationsApplied`.

Supabase-only roles and extensions may print warnings during the restore. They don't matter for UNIIVERSE's own tables.

## Restoring production (only in an emergency)

This replaces live data, so do it only with the owner's explicit decision. Have a fresh backup of the current state first, even a damaged one.
1. Restore into a new Supabase project, or into an empty schema, and point a test deployment at it.
2. Check it with the steps above and by signing in.
3. Apply the newest erasure records ("Restoring after an erasure" below).
4. Only then switch `DATABASE_URL` in Vercel and redeploy.
5. Set up again what a backup does not hold (it dumps the `public` schema only): run Data jobs `rank-schedule` (it creates pg_cron and pg_net if missing, the Vault secret and the five-minute job); add the ten-minute `uniiverse-tick` if wanted (docs/DEPLOYMENT.md §4c, reading the Vault secret); create the backup role (One-time setup, step 1) and set the new `BACKUP_DATABASE_URL` in `uniiverse-backups`. The backup does hold the app's record of the tick's last call (`app_settings`), so after the switch `/api/health` lists `tick-schedule` (once that call is 40 minutes old) until the tick calls again: with the tick added, its first call clears it; without it, run `delete from app_settings where key = 'tick-schedule:last-call';` in the SQL Editor, or every scheduled Data jobs run fails on it.
6. Check: Data jobs `rank-schedule-status` (calls answer 200, `vaultMatchesServerSecret` true), `access-audit` (the backup role reads every table) and `auth-audit`; then run the Production check and one Database backup, both by hand.

Never restore over the live database in place.

### The players' multikill counters (`match_multikills`, migration 0070)

Read once a day for the multikill score's champion rates (the `integrity` job) and by the `multikill-audit` check by hand (the
multikill score's comparison read it on every page load until 1 Dec 2026).

It is derived: the database copies it from `match_details` (trigger `match_multikills_rows`), and it is
in every dump like any table (the backup role reads it). `pg_dump` restores the table's rows with the
data and creates the trigger afterwards (post-data), so nothing is doubled. If a partial or data-only
restore leaves it empty or out of step (a `--disable-triggers` data restore, a restore of
`match_details` alone), rebuild it from the records in the SQL Editor, once:
`DELETE FROM match_multikills; UPDATE match_details SET participants = participants;`
(the update fires the trigger for every record: it reads every record's players once, about 1–5 s,
and rewrites nothing else). Then clear the stored champion rates so they are worked out again from it
(`UPDATE app_settings SET value = jsonb_set(value, '{seasons}', '{}') WHERE key = 'multikill-champion-rates';`,
or wait for the next daily `integrity` run, which works the current season's out again).

**The stored champion rates** (`app_settings` row `multikill-champion-rates`, 1 Dec 2026) are in every
dump with the table: anonymous counts, worked out again from `match_multikills`. Re-applying the
erasure records after a restore (`erasure-reconcile`) clears them whenever an erasure finds something
to remove again, so a restored row never keeps an erased person's games.

## Backups and permanent removal

Erasing someone's personal data (Admin Mode → Users & Permissions → Personal data; `docs/PRIVACY.md`) removes it from the live database at once. Copies made before the erasure still hold it:
- **GitHub's copies** expire on their own: each weekly artifact is deleted 28 days after its run. Nothing to do.
- **An offline copy** (one the owner downloaded and keeps) is never deleted by GitHub. Keep one offline copy at a time: replace it with a newer one every few weeks and before risky changes, and delete the one it replaces. Until it is replaced, an offline copy made before an erasure keeps that person's data.
- **The erasure records** are what keep a restore from bringing anyone back. Each erasure leaves a record of keyed codes, never a name or Riot ID, in the database itself (`privacy_erasures`, backed up like every table). A backup made *before* an erasure cannot contain that erasure's record. So after each erasure:
  1. export the records: Personal data → **Export records**, or `pnpm privacy:records export > erasures-YYYY-MM-DD.json` with `DATABASE_URL` pointing at production;
  2. keep the file with the offline copy.

  The file names no one, and it is useless without `UNIIVERSE_AUTH_SECRET`.
- **`UNIIVERSE_AUTH_SECRET` belongs with the backups.** The records are keyed with it, so keep it in the password manager next to `BACKUP_PASSPHRASE`. If it is ever replaced, the older records show "Cannot be applied". Everyone they covered must then be erased again by Riot ID (Personal data → **Erase a former member**).

### Restoring after an erasure (tested)

Whenever any backup is restored, into production or a copy, apply the newest erasure records before anyone uses the restored database:
1. Restore into a new database, as in "Restoring production" above.
2. Set `DATABASE_URL` to the restored database and `UNIIVERSE_AUTH_SECRET` to production's, then run:

   ```sh
   pnpm privacy:records import erasures-YYYY-MM-DD.json
   ```

   - It adds the records the backup lacks (a release made since is kept).
   - It then re-applies every record to the whole database: accounts, profiles, games, scouts, notes and logs that name an erased person are erased or de-identified again.
   - It prints what it found, and fails if a record cannot be applied.

   Instead, once a deployment points at the restored database and the Owner can sign in: Personal data → **Import records**, which also re-applies them (the Owner only, with REAPPLY typed, as the `erasure-reconcile` job from Admin).
3. Check before going further:
   - Personal data lists every record as "In force" or "Released", none as "Cannot be applied";
   - a Data jobs `erasure-reconcile` run against that deployment reports nothing found again. To see first what it would change without changing anything, run `erasure-reconcile-count` (Release 19, a read-only check: the same reads, counts only; `tests/db/privacy-erasure.test.ts` proves its counts equal what `erasure-reconcile` then changes, also when an erased person's Riot account turns up on someone else's profile with games that carry it: such a stray account and each erasure record whose identity is still in stored games or logs count one each in both).
4. Only then switch production to it.

The daily `integrity` job also re-applies the records to anything stored in the last two days, as a safety net. It is not a substitute for step 2.

`tests/db/privacy-erasure.test.ts` ("re-applies the erasure to a restored backup taken before it, from the exported records") runs this procedure: a database put back to its state before an erasure is reconciled from the exported file, and afterwards no table names the person.

## Automatic weekly backup

**Since 6 Nov 2026 the backups run in the private repository [`AscendMCMXCIX/uniiverse-backups`](https://github.com/AscendMCMXCIX/uniiverse-backups)** ("Where backups are kept" below). Its `.github/workflows/backup.yml` checks out this repository's `main` and runs `scripts/backup-db.sh` every Monday at 02:43 UTC, and on demand from that repository's Actions tab. Its `backup-age.yml` checks daily that one passed within 8 days. Their source is `docs/backup-repository/` here. Change them here first, then copy them across. It costs about 3 private Actions minutes a week, plus 1 a day for the age check, within GitHub Pro's allowance.

Each run:
1. dumps the `public` schema (all of UNIIVERSE's tables) in one consistent snapshot, reading only;
2. restores it into a throw-away Postgres on the runner (`RESTORE_SERVER_URL`; in GitHub Actions a run without it fails before reading anything, so no backup is kept unrestored) and checks that the number of tables and **every table's row count** match production (Release 19): the tables are read from the database itself (`pg_class`), so a table a later migration adds is counted with no edit to the script. Each restored count must lie between the counts read just before and just after the dump; the few tables whose rows come and go within seconds (`sessions`, `auth_failures`, `job_runs`, `web_vitals_daily`, `app_settings`, whose rows include the leases a sign-up, a link or an open profile claims and releases within seconds, and `brand_upload_chunks`, a branding upload's pieces: the script's `CHURN` list) need only be restored and counted. The rows of `app_settings` that are not leases (branding, settings, stored counts) still keep the range rule, counted as `settings` (the lease keys of `src/server/jobs/background.ts`, which `src/server/ops/backup-script.test.ts` holds the script's pattern to, left out) and listed under `rows` as `appSettingsNotLeases`. A table missing from the restored copy, or one the source does not have, fails the run, and the manifest lists every table's count under `tableRows` (counts only, no data). The newest migration must match too, and the earlier summary counts stay under `rows`. It also checks the retired tables while they exist, what Meta & Trends left after #86 and #138 dropped the rest (`tracked_summoners`, `region_status`, the three `stat_*_periods` tables and `champion_change_points`, which migration `0068` drops): each must restore with all its rows, so the backup kept before the drop is known to hold them. The manifest lists them under `retiredTableRows` (empty once they are gone), and `last_known_ranks` under `rows`;
3. encrypts it with AES-256 and checks the encrypted file opens again;
4. keeps it for 28 days as an artifact of the run in the private repository, so only people with access to it can download it: about four weekly copies. Each is encrypted (AES-256, gpg, the strongest key derivation OpenPGP allows) and can't be opened without `BACKUP_PASSPHRASE`, and `scripts/backup-db.sh` refuses a passphrase shorter than 32 characters. A manifest beside it lists sizes, row counts and checksums, with no data and no secrets.

A failed run is a failed workflow, so GitHub's usual email reports it, and it opens a `database-backup` issue in the private repository.

**Don't merge a migration that drops or locks tables while a run is going.** The schedule is `43 2 * * 1` (Mondays 02:43 UTC, `docs/backup-repository/.github/workflows/backup.yml`), but GitHub often delivers it hours late (the 30 Nov 2026 run started at 12:19 UTC), and it can be run by hand; the job stops after at most 20 minutes. Look at the private repository's Actions tab first: no "Database backup" run in progress. While one runs, its `pg_dump` holds a share lock on every table, so a drop waits for it (holding back every new server instance's migration), or, written like `0074`, keeps the tables it cannot lock until a later migration (docs/DATA_PIPELINES.md, "Dropped tables (the Master+ design)").

### One-time setup (the owner)

1. **A read-only database role.**
   1. In your password manager, generate a password of at least 32 characters, **letters and digits only** (other characters would have to be encoded in the connection string).
   2. In Supabase → SQL Editor, open a new query, paste this with the password in place of `<the password>`, and run it:

      ```sql
      CREATE ROLE uniiverse_backup LOGIN PASSWORD '<the password>' BYPASSRLS;
      GRANT USAGE ON SCHEMA public TO uniiverse_backup;
      GRANT SELECT ON ALL TABLES IN SCHEMA public TO uniiverse_backup;
      GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO uniiverse_backup;
      ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT ON TABLES TO uniiverse_backup;
      ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT ON SEQUENCES TO uniiverse_backup;
      ALTER ROLE uniiverse_backup SET default_transaction_read_only = on;
      ```

   3. Delete that query from the SQL Editor afterwards: the editor keeps the queries you run, and this one holds the password.

   What it gives:
   - It can read UNIIVERSE's tables (the `public` schema), and only those. The `ALTER DEFAULT PRIVILEGES` lines cover tables added by later migrations, which run as `postgres`. Each migration also grants the role `SELECT` on what it adds (`docs/DATABASE_PERMISSIONS.md`), so a new table is backed up even where those lines are missing.
   - It cannot change anything: no write privilege, no ownership, and every session starts read-only.
   - `BYPASSRLS` is needed because Row Level Security hides every row from roles other than the owner. Without it, `pg_dump` stops instead of saving empty tables.
   - Every run checks this before reading anything (`scripts/backup-db.sh`) and fails if the role could change data, create roles, or not read a table. The result is in the run's log and the backup's manifest (`backupRole`).
   - If Supabase refuses `BYPASSRLS`, don't fall back to the `postgres` user: that one can change and delete data, and the check refuses it.
2. **Two repository secrets in the private backup repository** (`uniiverse-backups` → Settings → Secrets and variables → Actions → New repository secret):
   - `BACKUP_DATABASE_URL`: the **Session pooler** connection string (Supabase → Connect, port 5432). Replace the user `postgres.<project ref>` with `uniiverse_backup.<project ref>`, and put that role's password in place of `[YOUR-PASSWORD]`.
   - `BACKUP_PASSPHRASE`: another long random passphrase. **Keep it in your password manager. Without it no backup can be opened, and GitHub cannot recover it.**
3. Run **Database backup** once from the private repository's Actions tab (Run workflow) and check its summary.
4. Once, download that run's backup and open it with the passphrase from your password manager (below). That proves your copy of the passphrase is the one the backups use.

Never paste either value into a chat, an issue or a pull request.

To remove the role later: `DROP OWNED BY uniiverse_backup; DROP ROLE uniiverse_backup;` (it owns nothing, so this only removes its grants), then delete the two secrets.

### Where backups are kept: moving to a private repository

**Decided 6 Nov 2026:** future backups move to a private repository, `AscendMCMXCIX/uniiverse-backups`, so the encrypted files can no longer be downloaded by anyone signed in to GitHub. Why this destination:
- **Free:** the owner's GitHub Pro plan covers it, at about 3 private Actions minutes a week for the backup and 1 a day for the age check.
- **Away from the database:** a backup kept in Supabase Storage would be lost with the project it protects.
- **Little to maintain:** the private repository holds only two workflow files and two secrets, and its backup checks out this repository's `scripts/backup-db.sh` on every run. The files are in `docs/backup-repository/`.
- **No 60-day rule:** a private repository's schedules are not switched off after 60 days without activity.

**Done on 6 Nov 2026, in this order, so backups never lapsed:**
1. **The owner** (account-level steps that sessions cannot take):
   - create the private repository `uniiverse-backups` (GitHub → New repository → Private, with a README);
   - add the two secrets `BACKUP_DATABASE_URL` and `BACKUP_PASSPHRASE` there (Settings → Secrets and variables → Actions). Use the same database URL as this repository. A new passphrase of 32+ random characters, from the password manager, is better than reusing the old one.
   - give the coordinating session access to the repository.
2. **The session:** pushed `docs/backup-repository/.github/` to it (650f49f), ran Database backup there by hand and read the run (role check, restore check, encryption, artifact uploaded). It then runs Backup age by hand. **Result:** run 42307672549 passed (22:50 UTC): the role is read-only (0 writable tables), all 49 tables were restored and their counts matched, the retired tables were restored with all their rows, the file is AES-256 with SHA-512 iterated key derivation, and its checksum matches the manifest. Backup age run 42307998044 passed.
3. **After that run passed:** a PR here removed `.github/workflows/backup.yml` and the backup-age half of the Production check, and changed the privacy notice to say "a separate, private GitHub repository". No backup is published here any more.
4. **The copies published here were deleted on 17 Nov 2026** (22:26 UTC), under the owner's instruction of that day: run 7's (`database-backup-42136432466`) and run 42192124079's. First, the private weekly backup of 16 Nov (run 43846432110, run again once on 17 Nov) restored all 49 tables with their counts matched, and its manifest was compared with theirs: 42,993 rows against their 41,730 and 41,844, the six retired tables with the same 32,809 rows, and the same newest migration. Their manifests (no data, no secret) stay until 4 Feb 2027, and older runs stay listed under Actions, but their workflow file is gone. #212 (done: migration `0068`, 24 Nov 2026) relied on the private backups, which held the retired tables with all their rows; the 23 Nov backup is the last of them.

### Rotating the passphrase

The backups are private now, but the passphrase is still what protects a copy that leaves the repository (an offline copy, or one of the earlier public copies someone may have downloaded). Rotate it whenever you are not sure it is long, random and used nowhere else.

On 6 Nov 2026 the owner wasn't sure about the passphrase in use, so the workflow was disabled for a few hours. A run by hand then showed that the passphrase is at least 32 characters (run 42192124079; the script refuses a shorter one before reading anything), and the weekly schedule resumed. Rotate anyway if it was ever reused or isn't random. While the workflow is disabled nothing is backed up; the private repository's daily Backup age check fails, and opens a `database-backup` issue there, once the last good backup is more than 8 days old (since #240 the Production check no longer reads backups).

1. **Keep the old passphrase.** Backups taken before the rotation open only with the old passphrase. Keep it in your password manager, labelled as old, until the last of those backups and every offline copy of them is gone. Any offline copy of the backups before migration `0068` (24 Nov 2026), which hold the six retired tables, is one of them.
2. **Generate a new one.** In your password manager, generate at least 32 random characters, used nowhere else. Save it as the new `BACKUP_PASSPHRASE`.
3. **Replace the secret.** `uniiverse-backups` → Settings → Secrets and variables → Actions → `BACKUP_PASSPHRASE` → Update. Never paste it into a chat, an issue or a pull request.
4. **Run it once.** `uniiverse-backups` → Actions → Database backup → Run workflow. The run fails before reading anything if the passphrase is shorter than 32 characters.
5. **Prove the new passphrase opens it.** Download that run's backup and decrypt it with the new passphrase ("Open and check a backup" below). Then delete the decrypted file.
6. **The older public copies.** Copies that someone downloaded before the rotation stay protected by the old passphrase only, and deleting the artifacts cannot recall them. Delete them anyway once you hold an offline copy of the ones you still need: open each Database backup run → Artifacts → delete `database-backup-<run>`. Deleting cannot be undone. If the old passphrase was weak, also treat the members' password hashes in those copies as exposed, and ask members with weak passwords to change them.

### Open and check a backup

1. Download the artifact `database-backup-<run>` from the run's page in the private repository and unzip it.
2. Decrypt it: `gpg --decrypt --output uniiverse.dump uniiverse-<time>.dump.gpg`. It asks for `BACKUP_PASSPHRASE`.
3. Restore it into a throw-away local database. The backup creates its own `public` schema, so drop the empty one first:

   ```sh
   createdb uniiverse_restore_test
   psql uniiverse_restore_test -c "DROP SCHEMA public"
   pg_restore --no-owner --no-privileges --exit-on-error --dbname uniiverse_restore_test uniiverse.dump
   ```

4. Compare it with the manifest's `rows`, then `dropdb uniiverse_restore_test` and delete the decrypted file.

### Limits

- **Retention.** 28 days of weekly copies, so it protects against a mistake noticed within about four weeks. Keep a copy offline by hand before risky changes (one offline copy at a time; see "Backups and permanent removal"). The retired Meta & Trends tables were dropped on 24 Nov 2026 (`0068`); the 23 Nov copy is the last holding them.
- **Storage.** GitHub Pro includes 1 GB of artifact storage per account, shared with GitHub Packages and CI's own artifacts (GitHub Free: 500 MB).
  - The script fails above 200 MB (`MAX_MB`; 100 MB until 1 Dec 2026), so a growing database is noticed rather than cut off. A run started by hand can allow more (`max_mb`).
  - **Raised on 1 Dec 2026** (the audit for running unattended through 2027, STATUS.md): the copies were about 51 MB and grow by 5–8 MB a month, so the old 100 MB limit would have failed the weekly run around mid-2027, and its 80% warning (80 MB) would have opened an issue months before. At 200 MB the warning comes at 160 MB, which at that rate is after 2027. Four weekly copies at the limit, 800 MB, still fit in the 1 GB; five can be kept at once for a day while the oldest expires, so act on the 80% issue rather than letting the copies reach the limit.
  - **Both copies of the workflow:** the limit is set in `scripts/backup-db.sh` (the default the private repository's run checks out) and in the private repository's own `.github/workflows/backup.yml` (`max_mb`'s default and both `MAX_MB` lines), whose reference copy is `docs/backup-repository/.github/workflows/backup.yml`. A change here must also be made in the private repository's file, which this repository's pull requests do not update (`src/server/ops/backup-script.test.ts` holds the two copies here to the same 200).
  - Production was 300 MB on 19 Oct 2026 (`db-usage`), about 200 MB of it the retired Meta & Trends tables. Most of that is numbers that compress well: the first backup (21 Oct 2026) was a 56 MB dump and 55 MB encrypted, under the limit. The last copy before the drops of 4 Nov 2026 was 67 MB encrypted (3 Nov); the copy of 6 Nov, after them, was 48 MB.
- **The window between backups.** Up to a week of changes can be lost. A paid Supabase plan (daily backups, optional point-in-time recovery) shortens that, at a monthly cost.

## Monitoring (3 Nov 2026)

- **Each run** writes the encrypted size against `MAX_MB` and the rows it proved to its summary, and keeps its manifest (sizes, counts and checksums: no data, no secret) for 90 days as `database-backup-manifest-<run>`, so growth can be followed.
- **A failed run, or a copy over 80% of `MAX_MB`,** opens one issue labelled `database-backup` (later runs comment on it); the next healthy run closes it.
- **Backup age**, in the private repository, fails daily and opens a `backup-age` issue there when no backup has passed for 8 days. It has its own label so that it never closes a failed weekly run's issue: on 16 Nov 2026 the weekly run failed fetching PostgreSQL's signing key (a dropped connection, curl exit 56), and Backup age, then sharing the `database-backup` label, closed its issue the same afternoon because the 9 Nov backup was still under 8 days old. The run was re-run on 17 Nov, and the key is now fetched with retries (since #240 the Production check no longer reads backups here; `docs/MONITORING.md`).
