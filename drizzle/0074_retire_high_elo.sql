-- Drops the three tables of the retired Master+ design (migration 0072, docs/HIGH_ELO_EVIDENCE.md):
-- high_elo_counts, high_elo_cursors and high_elo_population. Their collection never ran: it was
-- retired on 30 Nov 2026, superseded by the global builds (0073), so nothing ever wrote them and
-- nothing reads them. The owner's decision of 1 Dec 2026: "Dormant empty tables: approved for
-- removal, provided a verified backup exists and there are no active dependencies." The weekly
-- backup of 30 Nov 2026 (uniiverse-backups run 46417552919, kept until 28 Dec) restored all three,
-- each with 0 rows. No code reads or writes them, and on a database migrated through 0073 no foreign
-- key, view, function, trigger, policy or publication refers to them; only their own keys, defaults
-- and row types, which go with them.
-- It never fails and never drops a table that holds a row. Production applies migrations when an
-- instance first opens the database, every pending one in a single transaction
-- (src/server/db/migrator.ts), so a failing cleanup migration would leave the app unable to open its
-- database. Each table is therefore handled on its own, in a block that catches its errors:
--   - a table that no longer exists is skipped;
--   - it is locked (ACCESS EXCLUSIVE, waiting at most 5 s), so no row can arrive between the check
--     and the drop;
--   - the check reads with row_security off, so a forced row-level security policy cannot hide a
--     row from it: a read it would filter fails instead, and the table is kept;
--   - a table holding a row is kept, with a WARNING;
--   - an empty one is dropped with no CASCADE: if anything depends on it (an unexpected view, say),
--     or its lock is not free within 5 s, or the statement is cancelled (statement_timeout), or
--     anything else goes wrong, it is kept, with a WARNING.
-- Outside READ COMMITTED the check could read a snapshot taken before the lock, so then all three
-- are kept, with a WARNING. The two settings it changes are given back at the end (later migrations
-- run in the same transaction).
-- So the migration always applies and is recorded. A kept table is not silent: Data jobs db-usage
-- lists all three among its retired tables, reporting each as gone or with its rows, reads and
-- dependents (the WARNING reaches Postgres' log; the app does not print notices). A kept table stays
-- until a later migration drops it.
-- Recovery, if ever needed, tables first: a new migration that re-runs 0072's statements as CREATE
-- TABLE IF NOT EXISTS with its grants block, or pg_restore --table from the 30 Nov backup; then the
-- code (src/server/db/schema/high-elo.ts back). Reverting this change alone recreates nothing: 0072
-- is already in the ledger, so it never runs again (docs/DATA_PIPELINES.md, "Dropped tables").
DO $$
DECLARE
  t text;
  held boolean;
  detail text;
  previous_lock_timeout text := current_setting('lock_timeout');
  previous_row_security text := current_setting('row_security');
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE WARNING 'migration 0074_retire_high_elo: kept high_elo_counts, high_elo_cursors and high_elo_population: the transaction is %, not read committed, so the emptiness check could miss a row (Data jobs db-usage lists them)', current_setting('transaction_isolation');
    RETURN;
  END IF;
  PERFORM set_config('lock_timeout', '5s', true);
  PERFORM set_config('row_security', 'off', true);
  FOREACH t IN ARRAY ARRAY['high_elo_counts', 'high_elo_cursors', 'high_elo_population'] LOOP
    BEGIN
      IF to_regclass(format('public.%I', t)) IS NOT NULL THEN
        EXECUTE format('LOCK TABLE public.%I IN ACCESS EXCLUSIVE MODE', t);
        EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I)', t) INTO held;
        IF held THEN
          RAISE WARNING 'migration 0074_retire_high_elo: kept %: it holds rows, and only an empty table is dropped (Data jobs db-usage lists it)', t;
        ELSE
          EXECUTE format('DROP TABLE public.%I', t);
        END IF;
      END IF;
    EXCEPTION
      WHEN dependent_objects_still_exist THEN
        GET STACKED DIAGNOSTICS detail = PG_EXCEPTION_DETAIL;
        RAISE WARNING 'migration 0074_retire_high_elo: kept %: another object depends on it (%), and nothing is dropped with CASCADE (Data jobs db-usage lists it)', t, replace(detail, E'\n', '; ');
      WHEN lock_not_available THEN
        RAISE WARNING 'migration 0074_retire_high_elo: kept %: its lock was not free within 5 s (Data jobs db-usage lists it)', t;
      WHEN query_canceled THEN
        RAISE WARNING 'migration 0074_retire_high_elo: kept %: cancelled (statement_timeout) (Data jobs db-usage lists it)', t;
      WHEN OTHERS THEN
        RAISE WARNING 'migration 0074_retire_high_elo: kept %: % (SQLSTATE %) (Data jobs db-usage lists it)', t, SQLERRM, SQLSTATE;
    END;
  END LOOP;
  PERFORM set_config('row_security', previous_row_security, true);
  PERFORM set_config('lock_timeout', previous_lock_timeout, true);
END $$;
