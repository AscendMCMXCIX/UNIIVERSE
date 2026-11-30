import { sql } from "drizzle-orm";
import type { Db } from "@/server/db/types";

/*
  pg_cron's own run log (`cron.job_run_details`): one row for every run of each database schedule
  (production's five-minute rank watch and ten-minute tick, docs/DEPLOYMENT.md and
  docs/RANKED_PROGRESS.md), about 430 rows a day. pg_cron never deletes it: 6.5 MB on 30 Nov 2026,
  about 0.2 MB a day, so 70–85 MB a year on the 500 MB plan (docs/HOSTING_USAGE.md). The daily
  integrity job deletes the rows of runs that ended over a week ago (a run with no end recorded,
  by when it started), in bounded batches, so a first run over a long backlog stays small. It
  deletes pg_cron's run logs only, never the schedules (`cron.job`) or any of the app's data. What
  reads the log is `rank-schedule-status` (server/jobs/rank-schedule.ts): the last hour's runs, and
  the rank schedule's latest failed run, which after the prune is kept for a week only.

  Where there is no pg_cron (local Postgres, PGlite, CI) the table does not exist and nothing is
  asked of it: the prune reports itself skipped.
*/

/**
 * How long pg_cron's run log is kept: a week. `rank-schedule-status` reads the last hour's runs and
 * the rank schedule's latest failed run, so a failure older than this is no longer listed there.
 */
export const CRON_RUN_KEEP_DAYS = 7;
/** Rows deleted per statement, and statements per run: at most 50,000 rows a day (over 100 days of runs). */
export const CRON_RUN_PRUNE_BATCH = 5000;
export const CRON_RUN_PRUNE_MAX_BATCHES = 10;

export type CronRunPrune = { deleted: number } | { skipped: true };

type Row = Record<string, unknown>;
const rowsOf = (result: unknown): Row[] => ((result as { rows?: Row[] }).rows ?? (result as Row[])) as Row[];

/**
 * Deletes pg_cron's run log rows of runs that ended over CRON_RUN_KEEP_DAYS ago, a bounded batch a
 * statement. A row with no end time (a run pg_cron lost track of, say at a restart) goes by its start
 * time, so it is not kept for ever; one still running started within the week and stays. Skipped
 * (nothing deleted, no error) where the database has no pg_cron. Counts only.
 */
export async function pruneCronRunHistory(db: Db, options: { batch?: number; maxBatches?: number } = {}): Promise<CronRunPrune> {
  const batch = options.batch ?? CRON_RUN_PRUNE_BATCH;
  const maxBatches = options.maxBatches ?? CRON_RUN_PRUNE_MAX_BATCHES;
  const [present] = rowsOf(await db.execute(sql`select to_regclass('cron.job_run_details') is not null as present`));
  if (!present?.present) return { skipped: true };
  let deleted = 0;
  for (let i = 0; i < maxBatches; i += 1) {
    const [row] = rowsOf(
      await db.execute(sql`
        with gone as (
          delete from cron.job_run_details
          where runid in (select runid from cron.job_run_details where coalesce(end_time, start_time) < now() - make_interval(days => ${CRON_RUN_KEEP_DAYS}::int) limit ${batch}::int)
          returning 1
        )
        select count(*)::int as n from gone`),
    );
    const n = Number(row?.n ?? 0);
    deleted += n;
    if (n < batch) break;
  }
  return { deleted };
}
