import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";
import { appSettings } from "@/server/db/schema";
import { runJob } from "@/server/jobs";
import { DB_SIZE_KEY, readDatabaseSize, recordDatabaseSize } from "@/server/ops/db-size";
import { dbSizeHealth, sizeAgainstPlan } from "@/domain/db-size";

/*
  The database size alert that does not depend on GitHub's schedules (STATUS.md, "Self-sustaining
  through 2027"): the daily integrity job (run by pg_cron's tick and Vercel's cron) records
  pg_database_size, and /api/health lists "db-size" in failingJobs from 80% of the plan (500 MB,
  the Production check's), with the size in MB and its share only.
*/

const state = vi.hoisted(() => ({ handle: null as unknown }));
vi.mock("@/server/db/client", () => ({ getDbHandle: async () => state.handle }));
import { GET } from "@/app/api/health/route";

let handle: DbHandle;
beforeAll(async () => {
  handle = await testDb();
  state.handle = handle;
}, 60_000);
afterAll(async () => {
  await handle.close();
});

type Body = { ok: boolean; failingJobs: string[]; databaseSize: { state: string; mb: number | null; pct: number | null; planMb: number; measuredAt: string | null; message: string | null } };
const health = async () => (await (await GET()).json()) as Body;
const MIB = 1048576;

describe("the database size alert", () => {
  it("says the size is unknown, and lists nothing, before the integrity job has measured it", async () => {
    expect(await readDatabaseSize(handle.db)).toBeNull();
    const body = await health();
    expect(body.ok).toBe(true);
    expect(body.databaseSize).toEqual({ state: "unknown", mb: null, pct: null, planMb: 500, measuredAt: null, message: null });
    expect(body.failingJobs).not.toContain("db-size");
  });

  it("is recorded by the daily integrity job (pg_database_size) and counted in its summary; /api/health shows it ok under 80%", async () => {
    const before = Date.now();
    const result = await runJob(handle.db, "integrity", "test");
    expect(result.ok).toBe(true);
    const stored = await readDatabaseSize(handle.db);
    const bytes = Number(stored?.bytes);
    expect(bytes).toBeGreaterThan(MIB);
    expect(Date.parse(String(stored?.at))).toBeGreaterThanOrEqual(before - 1000);
    expect(result.summary).toMatchObject({ databaseMb: sizeAgainstPlan(bytes).mb });

    const body = await health();
    expect(body.databaseSize).toEqual(dbSizeHealth(stored));
    expect(body.databaseSize).toMatchObject({ state: "ok", planMb: 500, message: null });
    expect(body.databaseSize.pct).toBeLessThan(80);
    expect(body.failingJobs).not.toContain("db-size");
  });

  it("lists db-size in failingJobs from 80% of the plan, with the Production check's words, and stops once it is under 80% again", async () => {
    const at = new Date("2026-12-01T03:00:00.000Z");
    const set = (bytes: number) => handle.db.update(appSettings).set({ value: { bytes, at: at.toISOString() } }).where(eq(appSettings.key, DB_SIZE_KEY));
    await set(382 * MIB);
    const res = await GET();
    const text = await res.text();
    const near = JSON.parse(text) as Body;
    expect(res.status).toBe(200);
    expect(near.ok).toBe(true);
    expect(near.failingJobs).toContain("db-size");
    expect(near.databaseSize).toEqual({ state: "near-limit", mb: 400, pct: 80, planMb: 500, measuredAt: at.toISOString(), message: "The database is 400 MB, 80% of its 500 MB plan: Data jobs db-usage lists the largest tables (docs/HOSTING_USAGE.md)." });
    // A size, a share and a day: never the raw byte count's row, a host, a table or a name.
    expect(JSON.stringify(near.databaseSize)).not.toMatch(/bytes|postgres|supabase|https?:/i);

    await set(381 * MIB);
    const ok = await health();
    expect(ok.failingJobs).not.toContain("db-size");
    expect(ok.databaseSize).toMatchObject({ state: "ok", mb: 399, pct: 79 });
  });

  it("records again on each run, replacing the row (one row, the latest size)", async () => {
    const later = new Date(Date.now() + 60_000);
    const mb = await recordDatabaseSize(handle.db, later);
    expect(mb).toBeGreaterThan(0);
    const rows = await handle.db.select({ key: appSettings.key }).from(appSettings).where(eq(appSettings.key, DB_SIZE_KEY));
    expect(rows).toHaveLength(1);
    expect((await readDatabaseSize(handle.db))?.at).toBe(later.toISOString());
    expect((await health()).failingJobs).not.toContain("db-size");
  });
});
