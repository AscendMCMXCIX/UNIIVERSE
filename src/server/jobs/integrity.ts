import { and, eq, lt, sql } from "drizzle-orm";
import { defineJob } from "./registry";
import { dataRefreshStatus } from "@/server/db/schema";
import { INTERRUPTED_RUN_ERROR, closeInterruptedRuns, pruneJobRuns } from "@/server/ops/refresh-status";
import { deleteEndedSessions, deleteOldEndedNotes } from "@/server/auth/sessions";
import { closeExpiredCertificationWindows } from "@/server/auth/certification-account";
import { pruneAuthFailures } from "@/server/auth/throttle";
import { reconcileErasures } from "@/server/privacy/reconcile";
import { clearCachesAfterErasure } from "@/server/privacy/after-erasure";
import { foldMissingPresences } from "@/server/accounts/sync";
import { invalidateProficiencyCache } from "@/server/proficiency/service";
import { pruneGlobalBuilds } from "@/server/global-builds/store";
import { pruneCronRunHistory } from "@/server/ops/cron-history";
import { refreshMultikillRates } from "@/server/leaderboards/multikill-rates-store";
import { recordDatabaseSize } from "@/server/ops/db-size";

/** Whether the daily housekeeping folds missing presences, or only counts them (see below). */
export const FOLD_MISSING_PRESENCES = false;

defineJob({
  key: "integrity",
  kind: "refresh",
  description: "Housekeeping: unstick job states left running by an interrupted process (each counts as a failed run) and close the runs left open; delete run records older than 60 days, sign-in sessions that ended over a week ago (noting the desktop ones), the notes of desktop sessions that ended over 30 days ago; switch off the certification account once its window has ended; failed sign-ins past the throttling window and Champions' global build counts of patches older than the two before the current one (whether or not that collection runs) and pg_cron's own run log of runs that ended over a week ago (skipped where there is no pg_cron); fold into each account's history the stored records that name it but that its own collection never stored (no Riot request); keep personal-data erasures in force on what was stored lately; work out the multikill score's champion rates again for the current season (anonymous counts of the other players in the members' games); record the database's size, which /api/health lists as db-size from 80% of the plan.",
  defaultIntervalMinutes: 24 * 60,
  run: async (ctx) => {
    // A job still "running" after half an hour died with its process. It counts as one more
    // failure in a row, as when its next run takes the key over (startJobRun), so a job killed on
    // every run is reported as failing. Every run row left open that long is closed as a failed
    // run, whichever job it belongs to: the next start of a job closes only its own.
    const now = new Date();
    const stuckCutoff = new Date(now.getTime() - 30 * 60_000);
    const unstuck = await ctx.db
      .update(dataRefreshStatus)
      .set({ status: "failed", lastError: INTERRUPTED_RUN_ERROR, lastFailureAt: now, consecutiveFailures: sql`${dataRefreshStatus.consecutiveFailures} + 1`, updatedAt: now })
      .where(and(eq(dataRefreshStatus.status, "running"), lt(dataRefreshStatus.lastStartedAt, stuckCutoff)))
      .returning({ key: dataRefreshStatus.key });
    const interruptedRunsClosed = await closeInterruptedRuns(ctx.db, { startedBefore: stuckCutoff, at: now });
    // Retention (privacy notice): bounded batches, so one run stays small however much piled up.
    // Sessions first: an ended desktop session leaves a note (auth/sessions.ts), and notes past the
    // hidden bound (30 days) go.
    const endedSessionsDeleted = await deleteEndedSessions(ctx.db);
    const endedSessionNotesDeleted = await deleteOldEndedNotes(ctx.db, { now });
    // The certification account's window, once its end has passed (ADR 0021's D2): closed as the Owner's
    // "Switch off now" closes it, with the reason expired, its desktop sessions noted. Until then the
    // server already refuses it on every request (auth/certification-account.ts). No Riot request.
    const certificationWindowsClosed = await closeExpiredCertificationWindows(ctx.db);
    const oldFailedSignInsDeleted = await pruneAuthFailures(ctx.db);
    const oldJobRunsDeleted = await pruneJobRuns(ctx.db, { now });
    // The global builds keep the current patch and the two before it (docs/GLOBAL_BUILDS.md), deleted here
    // too so they expire when that collection is stopped or at its storage cap. Its failure never
    // stops the rest (the erasures below above all).
    const oldGlobalBuildRowsDeleted = await pruneGlobalBuilds(ctx.db).catch((err: unknown) => {
      ctx.log(`Global build counts of older patches not deleted: ${(err as Error)?.name ?? "error"}`);
      return null;
    });
    // Games a teammate's collection stored that an account's own list never did (data-audit's
    // "places missing from own history"): folded from the stored record, a bounded batch a day,
    // through the sync's own fold-from-record path. No Riot request.
    // HELD since 6 Nov 2026: the first run folded 200 (its cap) where data-audit had counted 96,
    // because the fold also takes earlier seasons and personal-use profiles' accounts, which the
    // audit never counted, and a folded row cannot be told apart afterwards. Until the owner has
    // seen the counts by kind (summary.missingPresences.kinds) the job only counts the candidates.
    // To fold again, set FOLD_MISSING_PRESENCES to true (STATUS.md, Outstanding 6).
    const missingPresences = await foldMissingPresences(ctx.db, { limit: FOLD_MISSING_PRESENCES ? 200 : 5000, now, hold: !FOLD_MISSING_PRESENCES });
    if (missingPresences.folded > 0) invalidateProficiencyCache();
    // Erasures stay in force: anything stored in the last two days that names an erased person
    // is removed again (the sync should never store it; this is the safety net).
    const erasures = await reconcileErasures(ctx.db, { mode: "recent" });
    // What it removed must not live on in this instance's caches either (the same list as an
    // administrator's erasure).
    if (erasures.people || erasures.traces) clearCachesAfterErasure();
    // pg_cron's own run log (cron.job_run_details), which pg_cron never deletes: rows of runs that
    // ended over a week ago, in bounded batches (server/ops/cron-history.ts). Its run logs only,
    // never a schedule or the app's data; skipped where there is no pg_cron (local, PGlite, CI).
    // Last, after the erasures: the table is pg_cron's, so a lock held on it could keep the delete
    // waiting, and the privacy safety net above must never wait on it. Its failure (a role without
    // the right on that table) is logged and never fails the job.
    const cronRunLogs = await pruneCronRunHistory(ctx.db).catch((err: unknown) => {
      ctx.log(`pg_cron's old run log not deleted: ${(err as Error)?.name ?? "error"}`);
      return null;
    });
    // The multikill score's champion rates (docs/TEAM_LEADERBOARDS.md, "The multikill score"): the
    // current season's worked out again from the stored games, once a day here rather than on a
    // page load (one SUM and COUNT over the players' counters; a past season one last time once it
    // has ended). After the erasures above, so it never stores what they removed. Its failure never
    // fails the job: the pages keep the rates stored before, or work them out once themselves.
    const multikillRates = await refreshMultikillRates(ctx.db).catch((err: unknown) => {
      ctx.log(`Multikill champion rates not refreshed: ${(err as Error)?.name ?? "error"}`);
      return null;
    });
    // The database's size (pg_database_size, no table read), which /api/health compares with the
    // plan and lists as "db-size" from 80% of it (server/ops/db-size.ts): recorded here because this
    // job runs from the database's own tick and Vercel's cron, not only from GitHub's schedules,
    // which GitHub stops after 60 days without a commit. Its failure never fails the job.
    const databaseMb = await recordDatabaseSize(ctx.db, now).catch((err: unknown) => {
      ctx.log(`Database size not recorded: ${(err as Error)?.name ?? "error"}`);
      return null;
    });
    const unusable = erasures.unusable ? `${erasures.unusable} erasure record(s) were made under another UNIIVERSE_AUTH_SECRET and cannot be applied (docs/BACKUPS.md).` : undefined;
    return {
      ok: true,
      degraded: !!unusable,
      error: unusable,
      summary: { unstuck: unstuck.map((u) => u.key), interruptedRunsClosed, endedSessionsDeleted, endedSessionNotesDeleted, certificationWindowsClosed, oldFailedSignInsDeleted, oldJobRunsDeleted, oldGlobalBuildRowsDeleted, cronRunLogs, multikillRates, databaseMb, missingPresences, erasures: { records: erasures.records, unusable: erasures.unusable, people: erasures.people, traces: erasures.traces } },
    };
  },
});
