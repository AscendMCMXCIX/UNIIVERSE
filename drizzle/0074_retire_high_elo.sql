-- Drops the three tables of the retired Master+ design (migration 0072, docs/HIGH_ELO_EVIDENCE.md):
-- high_elo_counts, high_elo_cursors and high_elo_population. Their collection never ran: it was
-- retired on 30 Nov 2026, superseded by the global builds (0073), so nothing ever wrote them and
-- nothing reads them. The owner's decision of 1 Dec 2026: "Dormant empty tables: approved for
-- removal, provided a verified backup exists and there are no active dependencies." The weekly
-- backup of 30 Nov 2026 (uniiverse-backups run 46417552919, kept until 28 Dec) restored all three,
-- each with 0 rows. Nothing depends on them: no code reads or writes them, and on a database migrated
-- through 0073 no foreign key, view, function, trigger, policy or publication refers to them; only
-- their own keys, defaults and row types, which go with them (Data jobs db-usage lists them among its
-- retired tables, with any dependent it finds on production).
-- The guard: production applies migrations when an instance starts, every pending one in a single
-- transaction (src/server/db/migrator.ts). The block below locks the three tables first, so no row
-- can arrive between the check and the drop, and raises an exception if any of them holds a row:
-- the transaction rolls back and nothing is dropped. So this migration only ever drops empty tables.
-- No CASCADE (drizzle-kit writes it; removed here): a dependency nobody expected makes the migration
-- fail instead of being dropped with them. Recovery: revert this change; the tables' definitions are
-- in 0072, and the 30 Nov backup holds them (docs/BACKUPS.md).
DO $$ BEGIN
  LOCK TABLE "high_elo_counts", "high_elo_cursors", "high_elo_population" IN ACCESS EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM "high_elo_counts") THEN
    RAISE EXCEPTION 'migration 0074_retire_high_elo: high_elo_counts holds rows, so nothing was dropped (it drops only empty tables; docs/DATA_PIPELINES.md, "Dropped tables")';
  END IF;
  IF EXISTS (SELECT 1 FROM "high_elo_cursors") THEN
    RAISE EXCEPTION 'migration 0074_retire_high_elo: high_elo_cursors holds rows, so nothing was dropped (it drops only empty tables; docs/DATA_PIPELINES.md, "Dropped tables")';
  END IF;
  IF EXISTS (SELECT 1 FROM "high_elo_population") THEN
    RAISE EXCEPTION 'migration 0074_retire_high_elo: high_elo_population holds rows, so nothing was dropped (it drops only empty tables; docs/DATA_PIPELINES.md, "Dropped tables")';
  END IF;
END $$;--> statement-breakpoint
DROP TABLE "high_elo_counts";--> statement-breakpoint
DROP TABLE "high_elo_cursors";--> statement-breakpoint
DROP TABLE "high_elo_population";
