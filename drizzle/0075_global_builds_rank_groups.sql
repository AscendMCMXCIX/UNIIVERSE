-- Summoner's Rift's rank groups for the global builds (docs/GLOBAL_BUILDS.md, "Rank groups"; the
-- owner's request of 1 Dec 2026): global_builds and global_build_totals gain rank_group (iron-silver,
-- gold-platinum, emerald-diamond or master-plus on Summoner's Rift, 'all' in ARAM and Arena), and
-- their primary keys take it. Additive and data-preserving: an existing row keeps every value and
-- reads 'all'. Both tables are empty while the collection is switched off (GLOBAL_BUILDS_REGISTERED
-- false), so the keys rebuild at once. No new table, view, function or serial column: the grants of
-- 0073 stand (docs/DATABASE_PERMISSIONS.md). Reversible by dropping the column after the key is put
-- back as it was.
ALTER TABLE "global_build_totals" ADD COLUMN "rank_group" text DEFAULT 'all' NOT NULL;--> statement-breakpoint
ALTER TABLE "global_builds" ADD COLUMN "rank_group" text DEFAULT 'all' NOT NULL;--> statement-breakpoint
ALTER TABLE "global_build_totals" DROP CONSTRAINT "global_build_totals_pk";
--> statement-breakpoint
ALTER TABLE "global_build_totals" ADD CONSTRAINT "global_build_totals_pk" PRIMARY KEY("patch","category","rank_group");--> statement-breakpoint
ALTER TABLE "global_builds" DROP CONSTRAINT "global_builds_pk";
--> statement-breakpoint
ALTER TABLE "global_builds" ADD CONSTRAINT "global_builds_pk" PRIMARY KEY("champion","patch","category","role","rank_group");