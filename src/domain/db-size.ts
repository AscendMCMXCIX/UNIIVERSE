import { formatCount, formatDate } from "../lib/format";

/*
  The database's size against its plan, without GitHub's schedules (STATUS.md, "Self-sustaining
  through 2027"). The Production check reads the size too (.github/workflows/production-check.yml,
  "Backups and database size", DB_PLAN_MB), but only on GitHub's schedule, which GitHub stops in a
  public repository after 60 days without a commit. So the daily integrity job, which pg_cron's tick
  and Vercel's cron run, records pg_database_size here, and /api/health lists "db-size" in
  failingJobs from 80% of the plan: an outside uptime monitor watching failingJobs then sees it
  (docs/MONITORING.md). The same plan and arithmetic as the Production check: its MiB (as db-usage
  reports them, rounded) read in decimal megabytes, against the Supabase free plan's 500 MB. A size
  in MB, a percentage and a day: nothing else is stored or shown.
*/

/** The plan's size limit in decimal MB: Supabase's free plan, the Production check's DB_PLAN_MB default. Change both together. */
export const DB_PLAN_MB = 500;
/** From this share of the plan /api/health lists "db-size" (the Production check's warning and issue). */
export const DB_SIZE_WARN_PCT = 80;

export type StoredDbSize = { bytes?: unknown; at?: unknown };

export type DbSizeHealth = {
  state: "ok" | "near-limit" | "unknown";
  /** Decimal MB, as the Production check prints it. */
  mb: number | null;
  pct: number | null;
  planMb: number;
  /** When the integrity job measured it (ISO time), null before it has. */
  measuredAt: string | null;
  message: string | null;
};

/** The size in decimal MB and its share of the plan, with the Production check's integer arithmetic. */
export function sizeAgainstPlan(bytes: number, planMb = DB_PLAN_MB): { mb: number; pct: number } {
  const mib = Math.round(bytes / 1048576);
  const mb = Math.floor((mib * 1048576) / 1_000_000);
  return { mb, pct: Math.floor((mb * 100) / planMb) };
}

/** /api/health's `databaseSize`, from the row the integrity job stored (null before its first run). */
export function dbSizeHealth(stored: StoredDbSize | null | undefined, planMb = DB_PLAN_MB): DbSizeHealth {
  const bytes = Number(stored?.bytes);
  const at = typeof stored?.at === "string" && Number.isFinite(Date.parse(stored.at)) ? stored.at : null;
  if (!stored || !Number.isFinite(bytes) || bytes <= 0) return { state: "unknown", mb: null, pct: null, planMb, measuredAt: at, message: null };
  const { mb, pct } = sizeAgainstPlan(bytes, planMb);
  if (pct < DB_SIZE_WARN_PCT) return { state: "ok", mb, pct, planMb, measuredAt: at, message: null };
  return {
    state: "near-limit",
    mb,
    pct,
    planMb,
    measuredAt: at,
    message: `The database is ${mb} MB, ${pct}% of its ${planMb} MB plan: Data jobs db-usage lists the largest tables (docs/HOSTING_USAGE.md).`,
  };
}

/** Admin → System Health's database size line, from dbSizeHealth (the same answer /api/health lists as "db-size"). */
export function dbSizeLine(h: DbSizeHealth): { text: string; warn: boolean } {
  if (h.state === "unknown" || h.mb === null || h.pct === null) return { text: "Database size: not measured yet (the daily integrity job records it).", warn: false };
  const measured = h.measuredAt ? ` (measured ${formatDate(h.measuredAt)})` : "";
  const size = `The database is ${formatCount(h.mb)} MB, ${formatCount(h.pct)}% of its ${formatCount(h.planMb)} MB plan${measured}`;
  return h.state === "near-limit" ? { text: `${size}: Data jobs db-usage lists the largest tables (docs/HOSTING_USAGE.md).`, warn: true } : { text: `${size}.`, warn: false };
}
