import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";
import type { Db } from "@/server/db/types";
import { runMigrations } from "@/server/db/migrator";
import { EMBEDDED_MIGRATIONS } from "@/server/db/migrations.generated";

/*
  Migration 0074_retire_high_elo (the owner's decision of 1 Dec 2026: dormant empty tables removed,
  given a verified backup and no active dependency). It drops the retired Master+ design's three
  tables only while every one of them is empty: a row in any of them, or anything built on them,
  fails the migration and leaves all three as they were. Replayed on the production path (one
  transaction under the advisory lock, src/server/db/migrator.ts), on real Postgres when
  TEST_DATABASE_URL is set, on PGlite otherwise.
*/

const TAG = "0074_retire_high_elo";
const RETIRED = ["high_elo_counts", "high_elo_cursors", "high_elo_population"];
const upTo = (tag: string) => EMBEDDED_MIGRATIONS.filter((m) => m.tag <= tag);

type Rows = Array<Record<string, unknown>>;
const rowsOf = (r: unknown): Rows => (r as { rows?: Rows }).rows ?? (r as Rows);
const tables = async (db: Db) => rowsOf(await db.execute(sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`)).map((r) => String(r.tablename));
const tags = async (db: Db) => rowsOf(await db.execute(sql`SELECT tag FROM uniiverse_migrations ORDER BY tag`)).map((r) => String(r.tag));
const count = async (db: Db, table: string) => Number(rowsOf(await db.execute(sql`SELECT count(*)::int AS n FROM ${sql.identifier(table)}`))[0]!.n);

/** One row of each table, as the retired sampler would have written it (counts only, no identifier). */
const SEED: Record<string, ReturnType<typeof sql>> = {
  high_elo_counts: sql`INSERT INTO high_elo_counts (champion, patch, role, region, kind, value, n, w, w2, ww) VALUES ('Ahri', '16.23', 'MIDDLE', 'all', 'spells', '4,14', 1, 1, 1, 1)`,
  high_elo_cursors: sql`INSERT INTO high_elo_cursors (platform, window_end) VALUES ('euw1', now())`,
  high_elo_population: sql`INSERT INTO high_elo_population (platform, challenger, grandmaster, master, read_at) VALUES ('euw1', 300, 700, 9000, now())`,
};

/** Runs the migrator as production does; returns the database's own message when it fails, null when it applies. */
async function migrateFailure(db: Db, migrations = EMBEDDED_MIGRATIONS): Promise<string | null> {
  try {
    await runMigrations(db, { useAdvisoryLock: true }, migrations);
    return null;
  } catch (err) {
    // The driver's wrapper quotes the whole statement (every guard's text); the cause is what Postgres raised.
    const cause = (err as { cause?: { message?: unknown } }).cause;
    return String(cause?.message ?? (err as Error).message);
  }
}

describe("migration 0074: the Master+ design's empty tables", () => {
  let handle: DbHandle;
  let db: Db;
  beforeAll(async () => {
    handle = await testDb({ migrate: false });
    db = handle.db;
    // As production stands before it: every migration through 0073 applied.
    expect((await runMigrations(db, { useAdvisoryLock: true }, upTo("0073_global_builds"))).applied).toHaveLength(73);
  }, 180_000);
  afterAll(async () => handle?.close());

  it.each(RETIRED)("refuses to drop anything while %s holds a row, and leaves all three tables and the row as they were", async (table) => {
    const before = await tables(db);
    expect(before).toEqual(expect.arrayContaining(RETIRED));
    await db.execute(SEED[table]!);
    try {
      expect(await migrateFailure(db)).toBe(`migration ${TAG}: ${table} holds rows, so nothing was dropped (it drops only empty tables; docs/DATA_PIPELINES.md, "Dropped tables")`);
      expect(await tables(db)).toEqual(before);
      expect(await count(db, table)).toBe(1);
      expect(await tags(db)).not.toContain(TAG);
    } finally {
      await db.execute(sql.raw(`DELETE FROM ${table}`));
    }
  });

  it("fails rather than drop anything built on them (no CASCADE)", async () => {
    await db.execute(sql`CREATE VIEW high_elo_check_view AS SELECT champion FROM high_elo_counts`);
    try {
      expect(await migrateFailure(db)).toMatch(/depend/i);
      expect(await tables(db)).toEqual(expect.arrayContaining(RETIRED));
      expect(rowsOf(await db.execute(sql`SELECT viewname FROM pg_views WHERE viewname = 'high_elo_check_view'`))).toHaveLength(1);
      expect(await tags(db)).not.toContain(TAG);
    } finally {
      await db.execute(sql`DROP VIEW high_elo_check_view`);
    }
  });

  it("drops the three empty tables and nothing else, once", async () => {
    // Rows elsewhere that must survive it: a team, a setting and a global builds total.
    await db.execute(sql`INSERT INTO teams (name) VALUES ('T')`);
    await db.execute(sql`INSERT INTO app_settings (key, value) VALUES ('retire_check', '1'::jsonb)`);
    await db.execute(sql`INSERT INTO global_build_totals (patch, category) VALUES ('16.23', 'rift')`);
    const before = await tables(db);
    const kept = before.filter((t) => !RETIRED.includes(t) && t !== "uniiverse_migrations");
    const others = Object.fromEntries(await Promise.all(kept.map(async (t) => [t, await count(db, t)] as const)));
    expect(others).toMatchObject({ teams: 1, global_build_totals: 1 });
    expect(others.app_settings).toBeGreaterThan(0);
    expect(await migrateFailure(db)).toBeNull();
    expect(await tables(db)).toEqual(before.filter((t) => !RETIRED.includes(t)));
    // Their keys, row types and grants went with them; every other table keeps its rows.
    expect(rowsOf(await db.execute(sql`SELECT typname FROM pg_type WHERE typname LIKE '%high_elo%'`))).toEqual([]);
    expect(rowsOf(await db.execute(sql`SELECT conname FROM pg_constraint WHERE conname LIKE 'high_elo%'`))).toEqual([]);
    expect(Object.fromEntries(await Promise.all(Object.keys(others).map(async (t) => [t, await count(db, t)] as const)))).toEqual(others);
    expect((await tags(db)).at(-1)).toBe(TAG);
    expect((await runMigrations(db, { useAdvisoryLock: true })).applied).toEqual([]);
  });
});

describe("migration 0074 pending with an earlier one", () => {
  it("rolls the whole run back when its guard fires: the earlier migration is not applied either", async () => {
    const handle = await testDb({ migrate: false });
    try {
      const db = handle.db;
      await runMigrations(db, { useAdvisoryLock: true }, upTo("0072_high_elo"));
      await db.execute(SEED.high_elo_cursors!);
      expect(await migrateFailure(db)).toMatch(/^migration 0074_retire_high_elo: high_elo_cursors holds rows, so nothing was dropped/);
      // Production applies every pending migration in one transaction: 0073's tables are not there either.
      expect((await tags(db)).at(-1)).toBe("0072_high_elo");
      expect((await tables(db)).filter((t) => t.startsWith("global_build"))).toEqual([]);
      expect(await count(db, "high_elo_cursors")).toBe(1);
    } finally {
      await handle.close();
    }
  }, 180_000);
});
