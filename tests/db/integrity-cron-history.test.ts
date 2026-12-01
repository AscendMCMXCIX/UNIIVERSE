import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";
import { runJob } from "@/server/jobs";
import { CRON_RUN_KEEP_DAYS, pruneCronRunHistory } from "@/server/ops/cron-history";

/*
  pg_cron's own run log (cron.job_run_details) is never deleted by pg_cron: 6.5 MB on 30 Nov 2026,
  about 0.2 MB a day (docs/HOSTING_USAGE.md). The daily integrity job deletes the rows of runs that
  ended over a week ago, in bounded batches, and says how many in its summary. Where there is no
  pg_cron (this local Postgres, PGlite, CI) it reports itself skipped and the job still succeeds.
  The deleting path runs against a stand-in `cron.job_run_details` with pg_cron's columns, created
  in this throw-away database and dropped again.
*/

let handle: DbHandle;
beforeAll(async () => {
  handle = await testDb();
}, 60_000);
afterAll(async () => {
  await handle.close();
});

type Row = Record<string, unknown>;
const rowsOf = (result: unknown): Row[] => ((result as { rows?: Row[] }).rows ?? (result as Row[])) as Row[];
const runids = async () => rowsOf(await handle.db.execute(sql`select runid::int as id from cron.job_run_details order by runid`)).map((r) => Number(r.id));

describe("the integrity job and pg_cron's run log", () => {
  it("reports the prune as skipped where the database has no pg_cron, and still succeeds", async () => {
    expect(rowsOf(await handle.db.execute(sql`select to_regclass('cron.job_run_details') is null as absent`))[0]?.absent).toBe(true);
    expect(await pruneCronRunHistory(handle.db)).toEqual({ skipped: true });
    const result = await runJob(handle.db, "integrity", "test");
    expect(result.ok).toBe(true);
    expect(result.summary).toMatchObject({ cronRunLogs: { skipped: true } });
    // Nested, never the summary's own `skipped`: the job did its work and is not reported as skipped.
    expect(result.summary).not.toHaveProperty("skipped");
  });

  it("deletes the run log of runs that ended over a week ago (or, with no end time, started then), in bounded batches, and counts them in the summary", async () => {
    const db = handle.db;
    await db.execute(sql`create schema cron`);
    try {
      // pg_cron's columns (runid is its primary key; end_time is null while a run is still going).
      await db.execute(sql`create table cron.job_run_details (jobid bigint, runid bigserial primary key, job_pid integer, database text, username text, command text, status text, return_message text, start_time timestamptz, end_time timestamptz)`);
      const days = (d: number) => sql`now() - make_interval(days => ${d}::int, mins => 1)`;
      const insert = async (endedDaysAgo: number | null, n = 1) => {
        for (let i = 0; i < n; i += 1) await db.execute(sql`insert into cron.job_run_details (jobid, status, start_time, end_time) values (1, 'succeeded', ${endedDaysAgo === null ? sql`now()` : days(endedDaysAgo)}, ${endedDaysAgo === null ? sql`null` : days(endedDaysAgo)})`);
      };
      expect(CRON_RUN_KEEP_DAYS).toBe(7);
      await insert(30, 5); // runids 1-5: old
      await insert(8); // 6: just over a week
      await insert(6); // 7: inside the week
      await insert(0); // 8: today
      await insert(null); // 9: still running (no end time)
      // 10: started a month ago and never given an end time (a run pg_cron lost track of): its start counts.
      await db.execute(sql`insert into cron.job_run_details (jobid, status, start_time, end_time) values (1, 'running', ${days(30)}, null)`);

      // The batch bound: two batches of two, so a backlog takes several runs, never one big delete.
      expect(await pruneCronRunHistory(db, { batch: 2, maxBatches: 2 })).toEqual({ deleted: 4 });
      expect((await runids()).length).toBe(6);

      const result = await runJob(db, "integrity", "test");
      expect(result.ok).toBe(true);
      expect(result.summary).toMatchObject({ cronRunLogs: { deleted: 3 } });
      expect(await runids()).toEqual([7, 8, 9]);
      // Nothing left to delete: the next run deletes none.
      expect(await pruneCronRunHistory(db)).toEqual({ deleted: 0 });
    } finally {
      await db.execute(sql`drop schema cron cascade`);
    }
  });

  it("never stops the rest of the job when the delete fails (a role without the right on the table)", async () => {
    const db = handle.db;
    await db.execute(sql`create schema cron`);
    try {
      // A view in place of the table: the delete fails as a refused one would.
      await db.execute(sql`create view cron.job_run_details as select 1::bigint as runid, now() - interval '30 days' as end_time`);
      await expect(pruneCronRunHistory(db)).rejects.toThrow();
      const result = await runJob(db, "integrity", "test");
      expect(result.ok).toBe(true);
      expect(result.summary).toMatchObject({ cronRunLogs: null });
      expect(result.summary).toHaveProperty("erasures");
    } finally {
      await db.execute(sql`drop schema cron cascade`);
    }
  });
});
