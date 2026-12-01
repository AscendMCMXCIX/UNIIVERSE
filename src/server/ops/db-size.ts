import { eq, sql } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { appSettings } from "@/server/db/schema";
import { sizeAgainstPlan, type StoredDbSize } from "@/domain/db-size";

/*
  The database's size, recorded by the daily integrity job and read by /api/health and Admin →
  System Health, which judge it against the plan (domain/db-size.ts, where the reasons are).
*/

/** The app_settings row the integrity job writes: { bytes, at }. */
export const DB_SIZE_KEY = "db-size:last";

type Row = Record<string, unknown>;
const rowsOf = (result: unknown): Row[] => ((result as { rows?: Row[] }).rows ?? (result as Row[])) as Row[];

/** Measures the database (pg_database_size, a few file sizes, no table read) and stores it; returns it in decimal MB. */
export async function recordDatabaseSize(db: Db, now = new Date()): Promise<number> {
  const [row] = rowsOf(await db.execute(sql`SELECT pg_database_size(current_database())::float8 AS bytes`));
  const bytes = Number(row?.bytes);
  if (!Number.isFinite(bytes) || bytes <= 0) throw new Error("pg_database_size gave no size");
  const value = { bytes, at: now.toISOString() };
  await db.insert(appSettings).values({ key: DB_SIZE_KEY, value, updatedAt: now }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: now } });
  return sizeAgainstPlan(bytes).mb;
}

/** The size the integrity job last stored, or null before its first run. */
export async function readDatabaseSize(db: Db): Promise<StoredDbSize | null> {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, DB_SIZE_KEY));
  return (row?.value as StoredDbSize | undefined) ?? null;
}
