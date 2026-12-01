import { describe, expect, it } from "vitest";
import { DB_PLAN_MB, DB_SIZE_WARN_PCT, dbSizeHealth, dbSizeLine, sizeAgainstPlan } from "./db-size";
import { formatDate } from "@/lib/format";

/*
  The database's size against its plan, as /api/health lists it ("db-size" in failingJobs from 80%)
  and Admin → System Health shows it, with the Production check's plan and arithmetic
  (.github/workflows/production-check.yml, "Backups and database size").
*/

const MIB = 1048576;
const at = "2026-12-01T03:00:00.000Z";

describe("the database's size against its plan", () => {
  it("uses the Production check's plan (Supabase free, 500 MB), threshold and integer arithmetic (MiB rounded, read in decimal MB)", () => {
    expect(DB_PLAN_MB).toBe(500);
    expect(DB_SIZE_WARN_PCT).toBe(80);
    // 156 MiB as db-usage reports it: 156 * 1048576 / 1000000 = 163 MB in the check's shell arithmetic, 32%.
    expect(sizeAgainstPlan(156 * MIB)).toEqual({ mb: 163, pct: 32 });
    expect(sizeAgainstPlan(156.4 * MIB)).toEqual({ mb: 163, pct: 32 });
  });

  it("is ok under 80%, with the size and share, and no message", () => {
    const h = dbSizeHealth({ bytes: 156 * MIB, at });
    expect(h).toEqual({ state: "ok", mb: 163, pct: 32, planMb: 500, measuredAt: at, message: null });
    expect(dbSizeLine(h)).toEqual({ text: `The database is 163 MB, 32% of its 500 MB plan (measured ${formatDate(at)}).`, warn: false });
    // Just under: 399 MB is 79%.
    expect(dbSizeHealth({ bytes: 381 * MIB, at })).toMatchObject({ state: "ok", mb: 399, pct: 79 });
  });

  it("is near the limit from 80%, in the Production check's words, with what to do", () => {
    const h = dbSizeHealth({ bytes: 382 * MIB, at });
    expect(h).toMatchObject({ state: "near-limit", mb: 400, pct: 80, planMb: 500 });
    expect(h.message).toBe("The database is 400 MB, 80% of its 500 MB plan: Data jobs db-usage lists the largest tables (docs/HOSTING_USAGE.md).");
    const line = dbSizeLine(h);
    expect(line.warn).toBe(true);
    expect(line.text).toBe(`The database is 400 MB, 80% of its 500 MB plan (measured ${formatDate(at)}): Data jobs db-usage lists the largest tables (docs/HOSTING_USAGE.md).`);
    expect(dbSizeHealth({ bytes: 480 * MIB, at })).toMatchObject({ state: "near-limit", pct: 100 });
  });

  it("is unknown before the integrity job has measured it, or from a row it cannot read, and never fails on it", () => {
    for (const stored of [null, undefined, {}, { bytes: "x" }, { bytes: 0 }, { bytes: -5 }]) {
      expect(dbSizeHealth(stored)).toMatchObject({ state: "unknown", mb: null, pct: null, message: null });
    }
    expect(dbSizeLine(dbSizeHealth(null))).toEqual({ text: "Database size: not measured yet (the daily integrity job records it).", warn: false });
    // A size with an unreadable time still counts; the line then leaves the day out.
    expect(dbSizeLine(dbSizeHealth({ bytes: 156 * MIB, at: "never" }))).toEqual({ text: "The database is 163 MB, 32% of its 500 MB plan.", warn: false });
  });
});
