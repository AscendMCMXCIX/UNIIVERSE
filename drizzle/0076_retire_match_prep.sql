-- Drops account_match_prep, the retired Matchup Intel's evidence from the team's own games
-- (migration 0067, docs/CHAMPION_INTEL.md "What is stored and not shown"). Nothing has written or
-- read it since Matchup Intel was retired on 23 Nov 2026; an erasure deleted the rows of the games
-- it de-identified, and a row went with its game.
-- The owner's approval of 1 Dec 2026 (docs/OWNER_ACTIONS.md, item 22): drop it "after the 7 December
-- backup has been successfully restored and verified, provided there are no remaining dependencies".
--   - The backup: uniiverse-backups' Database backup run 47816577506 (7 Dec 2026, started 12:06:03
--     UTC) succeeded; its manifest says restoreChecked true, the backup role reads all 52 tables and
--     writes none, account_match_prep holds 3,015 rows, and its newest migration is
--     0075_global_builds_rank_groups, the head before this one.
--   - The dependencies (8 Dec 2026, on a fresh database; one only production had would make it keep
--     the table, below): no code reads or writes it (the erasure's delete, below, only
--     while it exists), and on a database migrated through 0075 no foreign key, view, function,
--     trigger, policy, rule or publication refers to it; only its own key, index, row type and its
--     foreign key to account_matches, which go with it.
-- UNLIKE 0074, THIS TABLE HOLDS ROWS, AND THEY ARE DROPPED: the "keep a table holding rows" guard of
-- 0074 does not apply here, because the owner approved dropping these rows once the backup above was
-- verified. What it checks instead is that every row it drops is in that backup: nothing writes the
-- table, so a row whose made_at is at or after the backup run's start (made_at defaults to the
-- insert's time) means something wrote it since, and then the table is kept.
-- It never fails. Production applies migrations when an instance first opens the database, every
-- pending one in a single transaction (src/server/db/migrator.ts), so a failing cleanup migration
-- would leave the app unable to open its database. So, in a block that catches its errors:
--   - a table that no longer exists is skipped;
--   - it is locked with its parent, account_matches, parent first (ACCESS EXCLUSIVE, waiting at most
--     2 s for each): dropping it removes its foreign key's triggers on account_matches, so the drop
--     needs that lock too, and taking both up front, in the order a cascading delete from
--     account_matches takes them, means it cannot deadlock with an account's removal or an erasure;
--     no row can arrive between the check and the drop. The wait is short because game reads queue
--     behind it (at most about 4 s, once);
--   - the check reads with row_security off, so a forced row-level security policy cannot hide a
--     row from it: a read it would filter fails instead, and the table is kept;
--   - a table holding a row newer than the backup is kept, with a WARNING;
--   - otherwise it is dropped, rows and all, with no CASCADE: if anything depends on it (an
--     unexpected view, say), or either lock is not free within 2 s, or the statement is cancelled
--     (statement_timeout or a cancel request), or anything else goes wrong, it is kept, with a
--     WARNING.
-- Outside READ COMMITTED the check could read a snapshot taken before the lock, so then the table is
-- kept, with a WARNING. The two settings it changes are given back at the end (later migrations run
-- in the same transaction).
-- So the migration always applies and is recorded. A kept table is not silent: Data jobs db-usage
-- lists it among its retired tables, reporting it as gone or with its rows, reads and dependents
-- (the WARNING reaches Postgres' log; the app does not print notices), and the erasure still deletes
-- its rows of a de-identified game while it exists. A kept table stays until a later migration
-- drops it.
-- Recovery, if ever needed (docs/DATA_PIPELINES.md, "Dropped tables (Matchup Intel's evidence)"): a
-- new migration recreates the table with 0067's statements as CREATE TABLE IF NOT EXISTS and its
-- grants block; the 7 Dec backup's rows (kept until 4 Jan 2027, docs/BACKUPS.md) go into a staging
-- copy without the foreign key, and only those whose game still exists are copied across; then the
-- erasure records are applied again (docs/BACKUPS.md, "Restoring after an erasure"), since the backup
-- predates any later erasure. Nothing reads it, so no code comes back. Reverting this change alone
-- recreates nothing: 0067 is already in the ledger, so it never runs again.
DO $$
DECLARE
  newer boolean;
  detail text;
  previous_lock_timeout text := current_setting('lock_timeout');
  previous_row_security text := current_setting('row_security');
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE WARNING 'migration 0076_retire_match_prep: kept account_match_prep: the transaction is %, not read committed, so the check could miss a row newer than the 7 Dec backup (Data jobs db-usage lists it)', current_setting('transaction_isolation');
    RETURN;
  END IF;
  PERFORM set_config('lock_timeout', '2s', true);
  PERFORM set_config('row_security', 'off', true);
  BEGIN
    IF to_regclass('public.account_match_prep') IS NOT NULL THEN
      LOCK TABLE public.account_matches, public.account_match_prep IN ACCESS EXCLUSIVE MODE;
      EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.account_match_prep WHERE made_at >= timestamptz ''2026-12-07 12:06:03+00'')' INTO newer;
      IF newer THEN
        RAISE WARNING 'migration 0076_retire_match_prep: kept account_match_prep: it holds a row made since the 7 Dec backup, which that backup may not hold (Data jobs db-usage lists it)';
      ELSE
        DROP TABLE public.account_match_prep;
      END IF;
    END IF;
  EXCEPTION
    WHEN dependent_objects_still_exist THEN
      GET STACKED DIAGNOSTICS detail = PG_EXCEPTION_DETAIL;
      RAISE WARNING 'migration 0076_retire_match_prep: kept account_match_prep: another object depends on it (%), and nothing is dropped with CASCADE (Data jobs db-usage lists it)', replace(detail, E'\n', '; ');
    WHEN lock_not_available THEN
      RAISE WARNING 'migration 0076_retire_match_prep: kept account_match_prep: the lock on account_matches or account_match_prep was not free within 2 s (Data jobs db-usage lists it)';
    WHEN query_canceled THEN
      RAISE WARNING 'migration 0076_retire_match_prep: kept account_match_prep: cancelled (statement_timeout or a cancel request) (Data jobs db-usage lists it)';
    WHEN OTHERS THEN
      RAISE WARNING 'migration 0076_retire_match_prep: kept account_match_prep: % (SQLSTATE %) (Data jobs db-usage lists it)', SQLERRM, SQLSTATE;
  END;
  PERFORM set_config('row_security', previous_row_security, true);
  PERFORM set_config('lock_timeout', previous_lock_timeout, true);
END $$;
