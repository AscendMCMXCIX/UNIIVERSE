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
--   - a table holding a row is kept, with a WARNING;
--   - an empty one is dropped with no CASCADE: if anything depends on it (an unexpected view, say),
--     or its lock is not free within 5 s, or anything else goes wrong, it is kept, with a WARNING.
-- So the migration always applies and is recorded. A kept table is not silent: Data jobs db-usage
-- lists all three among its retired tables, reporting each as gone or with its rows, reads and
-- dependents (the WARNING reaches Postgres' log; the app does not print notices). Recovery: revert
-- this change; the tables' definitions are in 0072, and the 30 Nov backup holds them (docs/BACKUPS.md).
DO $$
DECLARE
  t text;
  held boolean;
  detail text;
  previous_lock_timeout text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);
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
      WHEN OTHERS THEN
        RAISE WARNING 'migration 0074_retire_high_elo: kept %: % (SQLSTATE %) (Data jobs db-usage lists it)', t, SQLERRM, SQLSTATE;
    END;
  END LOOP;
  PERFORM set_config('lock_timeout', previous_lock_timeout, true);
END $$;
