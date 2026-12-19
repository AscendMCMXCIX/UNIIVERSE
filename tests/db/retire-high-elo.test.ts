import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { createDb } from "@/server/db/create";
import type { Db } from "@/server/db/types";
import { runMigrations } from "@/server/db/migrator";
import { EMBEDDED_MIGRATIONS } from "@/server/db/migrations.generated";

/*
  Migration 0074_retire_high_elo (the owner's decision of 1 Dec 2026: dormant empty tables removed,
  given a verified backup and no active dependency). It drops each of the retired Master+ design's
  three tables only when it is empty and nothing depends on it, keeps it with a WARNING otherwise,
  and never fails: production applies migrations as an instance first opens the database, so a
  failing cleanup migration would leave the app without one. Replayed on the production path (one
  transaction under the advisory lock, src/server/db/migrator.ts), on real Postgres when
  TEST_DATABASE_URL is set, on PGlite otherwise. The WARNINGs are read on Postgres only: drizzle's
  PGlite driver passes no notice handler (PGlite takes one per query), so on PGlite the tests check
  what is kept and dropped, which is the same.
*/

const TAG = "0074_retire_high_elo";
/** The migrations after it, applied in the same run (0075: the global builds' rank groups, a column on two of 0073's tables; 0076: account_match_prep dropped; 0077: AFTER_TABLES added). */
const AFTER = ["0075_global_builds_rank_groups", "0076_retire_match_prep", "0077_desktop_sessions"];
/** The tables they add: 0077's, the ended desktop sessions' notes and the certification account's window. */
const AFTER_TABLES = ["certification_windows", "ended_desktop_sessions"];
const RETIRED = ["high_elo_counts", "high_elo_cursors", "high_elo_population"];
const MIGRATION = EMBEDDED_MIGRATIONS.find((m) => m.tag === TAG)!;
const upTo = (tag: string) => EMBEDDED_MIGRATIONS.filter((m) => m.tag <= tag);
const onPostgres = !!process.env.TEST_DATABASE_URL;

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

interface Opened {
  db: Db;
  /** The migration's WARNINGs (Postgres only; null on PGlite). */
  warnings: string[] | null;
  /** Another connection to the same database (Postgres only). */
  other: (() => Promise<{ query: (text: string) => Promise<unknown>; end: () => Promise<void> }>) | null;
  close: () => Promise<void>;
}

/**
 * An empty database, migrated through `upToTag` the way production does it. `settings` (Postgres
 * only) are the database's own defaults for every session, set before the first one connects.
 */
async function opened(upToTag: string, settings: Record<string, string> = {}): Promise<Opened> {
  const adminUrl = process.env.TEST_DATABASE_URL;
  let result: Opened;
  if (!adminUrl) {
    const handle = await createDb({ mode: "pglite-memory", migrate: false });
    result = { db: handle.db, warnings: null, other: null, close: handle.close };
  } else {
    const [{ default: postgres }, { drizzle }] = await Promise.all([import("postgres"), import("drizzle-orm/postgres-js")]);
    const ssl = adminUrl.includes("localhost") || adminUrl.includes("127.0.0.1") ? false : ("require" as const);
    const admin = postgres(adminUrl, { max: 1, prepare: false, ssl });
    const name = `uniiverse_test_${randomBytes(6).toString("hex")}`;
    await admin.unsafe(`CREATE DATABASE "${name}"`);
    for (const [key, value] of Object.entries(settings)) await admin.unsafe(`ALTER DATABASE "${name}" SET ${key} = '${value}'`);
    const url = new URL(adminUrl);
    url.pathname = `/${name}`;
    const warnings: string[] = [];
    // As src/server/db/create.ts opens it, with the notices kept instead of dropped.
    const client = postgres(url.toString(), { max: 1, prepare: false, ssl, fetch_types: false, onnotice: (n) => warnings.push(String(n.message)) });
    const others: Array<{ end: (o: { timeout: number }) => Promise<void> }> = [];
    result = {
      db: drizzle(client) as unknown as Db,
      warnings,
      other: async () => {
        const c = postgres(url.toString(), { max: 1, prepare: false, ssl, fetch_types: false, onnotice: () => {} });
        others.push(c);
        return { query: (text: string) => c.unsafe(text), end: () => c.end({ timeout: 5 }) };
      },
      close: async () => {
        await Promise.all(others.map((c) => c.end({ timeout: 5 })));
        await client.end({ timeout: 5 });
        await admin.unsafe(`DROP DATABASE "${name}" WITH (FORCE)`);
        await admin.end({ timeout: 5 });
      },
    };
  }
  await runMigrations(result.db, { useAdvisoryLock: true }, upTo(upToTag));
  return result;
}

/** The migration's own WARNINGs, read on Postgres. */
const ownWarnings = (o: Opened) => (o.warnings ?? []).filter((w) => w.startsWith(`migration ${TAG}:`));

describe("migration 0074: the Master+ design's empty tables", () => {
  it("drops all three when they are empty, changes nothing else, and is recorded once", async () => {
    const o = await opened("0073_global_builds");
    try {
      const { db } = o;
      // Rows elsewhere that must survive it: a team, a setting and a global builds total.
      await db.execute(sql`INSERT INTO teams (name) VALUES ('T')`);
      await db.execute(sql`INSERT INTO app_settings (key, value) VALUES ('retire_check', '1'::jsonb)`);
      await db.execute(sql`INSERT INTO global_build_totals (patch, category) VALUES ('16.23', 'rift')`);
      const before = await tables(db);
      expect(before).toEqual(expect.arrayContaining(RETIRED));
      // account_match_prep goes in 0076, applied in the same run (its own test: retire-match-prep.test.ts).
      const kept = before.filter((t) => !RETIRED.includes(t) && t !== "uniiverse_migrations" && t !== "account_match_prep");
      const others = Object.fromEntries(await Promise.all(kept.map(async (t) => [t, await count(db, t)] as const)));
      expect(others).toMatchObject({ teams: 1, global_build_totals: 1 });

      expect((await runMigrations(db, { useAdvisoryLock: true })).applied).toEqual([TAG, ...AFTER]);
      expect((await tables(db)).sort()).toEqual([...before.filter((t) => !RETIRED.includes(t) && t !== "account_match_prep"), ...AFTER_TABLES].sort());
      // Their keys and row types went with them; every other table keeps its rows; no warning.
      expect(rowsOf(await db.execute(sql`SELECT typname FROM pg_type WHERE typname LIKE '%high_elo%'`))).toEqual([]);
      expect(rowsOf(await db.execute(sql`SELECT conname FROM pg_constraint WHERE conname LIKE 'high_elo%'`))).toEqual([]);
      expect(Object.fromEntries(await Promise.all(kept.map(async (t) => [t, await count(db, t)] as const)))).toEqual(others);
      expect(ownWarnings(o)).toEqual([]);

      // Run twice: the migrator applies nothing, and the statement itself, run again with the tables gone, is a
      // no-op. It also gives back the transaction's own lock wait (production runs later migrations in the same one).
      expect((await runMigrations(db, { useAdvisoryLock: true })).applied).toEqual([]);
      const after = await db.transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL lock_timeout = '7s'`);
        for (const statement of MIGRATION.statements) await tx.execute(sql.raw(statement));
        return rowsOf(await tx.execute(sql`SELECT current_setting('lock_timeout') AS v`));
      });
      expect(after).toEqual([{ v: "7s" }]);
      expect((await tables(db)).sort()).toEqual([...before.filter((t) => !RETIRED.includes(t) && t !== "account_match_prep"), ...AFTER_TABLES].sort());
      expect(ownWarnings(o)).toEqual([]);
    } finally {
      await o.close();
    }
  }, 180_000);

  it.each(RETIRED)("keeps %s, row and all, when it holds a row, drops the other two, and is recorded", async (table) => {
    const o = await opened("0073_global_builds");
    try {
      const { db } = o;
      await db.execute(SEED[table]!);
      expect((await runMigrations(db, { useAdvisoryLock: true })).applied).toEqual([TAG, ...AFTER]);
      const left = (await tables(db)).filter((t) => RETIRED.includes(t));
      expect(left).toEqual([table]);
      expect(await count(db, table)).toBe(1);
      expect(await tags(db)).toContain(TAG);
      if (onPostgres) expect(ownWarnings(o)).toEqual([`migration ${TAG}: kept ${table}: it holds rows, and only an empty table is dropped (Data jobs db-usage lists it)`]);
      // Run again (the statement itself): still no error, the row still kept.
      for (const statement of MIGRATION.statements) await db.execute(sql.raw(statement));
      expect((await tables(db)).filter((t) => RETIRED.includes(t))).toEqual([table]);
      expect(await count(db, table)).toBe(1);
    } finally {
      await o.close();
    }
  }, 180_000);

  it("keeps a table something depends on (no CASCADE), with what depends on it, and drops the other two", async () => {
    const o = await opened("0073_global_builds");
    try {
      const { db } = o;
      await db.execute(sql`CREATE VIEW high_elo_check_view AS SELECT champion FROM high_elo_counts`);
      expect((await runMigrations(db, { useAdvisoryLock: true })).applied).toEqual([TAG, ...AFTER]);
      expect((await tables(db)).filter((t) => RETIRED.includes(t))).toEqual(["high_elo_counts"]);
      expect(rowsOf(await db.execute(sql`SELECT viewname FROM pg_views WHERE viewname = 'high_elo_check_view'`))).toHaveLength(1);
      if (onPostgres) expect(ownWarnings(o)).toEqual([`migration ${TAG}: kept high_elo_counts: another object depends on it (view high_elo_check_view depends on table high_elo_counts), and nothing is dropped with CASCADE (Data jobs db-usage lists it)`]);
    } finally {
      await o.close();
    }
  }, 180_000);

  it("skips a table already gone and drops the rest", async () => {
    const o = await opened("0073_global_builds");
    try {
      const { db } = o;
      await db.execute(sql`DROP TABLE high_elo_population`);
      expect((await runMigrations(db, { useAdvisoryLock: true })).applied).toEqual([TAG, ...AFTER]);
      expect((await tables(db)).filter((t) => RETIRED.includes(t))).toEqual([]);
      expect(ownWarnings(o)).toEqual([]);
    } finally {
      await o.close();
    }
  }, 180_000);

  it("applies with 0073 in the same run, as a database still before both would", async () => {
    const o = await opened("0072_high_elo");
    try {
      const { db } = o;
      await db.execute(SEED.high_elo_cursors!);
      expect((await runMigrations(db, { useAdvisoryLock: true })).applied).toEqual(["0073_global_builds", TAG, ...AFTER]);
      expect((await tables(db)).filter((t) => RETIRED.includes(t))).toEqual(["high_elo_cursors"]);
      expect((await tables(db)).filter((t) => t.startsWith("global_build"))).toHaveLength(5);
    } finally {
      await o.close();
    }
  }, 180_000);

  // One connection is all PGlite has, so another session's lock exists on Postgres only.
  it.skipIf(!onPostgres)("keeps a table whose lock another session holds past 5 s, drops the other two, and does not wait longer", async () => {
    const o = await opened("0073_global_builds");
    const other = await o.other!();
    try {
      // Another session reading the table holds its ACCESS SHARE lock until it ends (as a backup's dump would).
      await other.query("BEGIN; SELECT count(*) FROM high_elo_cursors;");
      const started = Date.now();
      expect((await runMigrations(o.db, { useAdvisoryLock: true })).applied).toEqual([TAG, ...AFTER]);
      expect(Date.now() - started).toBeLessThan(15_000);
      expect((await tables(o.db)).filter((t) => RETIRED.includes(t))).toEqual(["high_elo_cursors"]);
      expect(ownWarnings(o)).toEqual([`migration ${TAG}: kept high_elo_cursors: its lock was not free within 5 s (Data jobs db-usage lists it)`]);
    } finally {
      await other.query("ROLLBACK").catch(() => {});
      await o.close();
    }
  }, 180_000);
  // Added in review: a statement_timeout firing inside the block (here while a backup-like session holds every
  // table's ACCESS SHARE lock and the 5 s waits add up) is caught too, so the migration still applies.
  it.skipIf(!onPostgres)("keeps all three, without failing, when the database's statement_timeout fires while their locks are held", async () => {
    const o = await opened("0073_global_builds", { statement_timeout: "8s" });
    const other = await o.other!();
    try {
      await other.query("BEGIN; LOCK TABLE high_elo_counts, high_elo_cursors, high_elo_population IN ACCESS SHARE MODE;");
      const started = Date.now();
      expect((await runMigrations(o.db, { useAdvisoryLock: true })).applied).toEqual([TAG, ...AFTER]);
      expect(Date.now() - started).toBeLessThan(30_000);
      expect((await tables(o.db)).filter((t) => RETIRED.includes(t))).toEqual(RETIRED);
      expect(await tags(o.db)).toContain(TAG);
      const warnings = ownWarnings(o);
      expect(warnings).toHaveLength(3);
      RETIRED.forEach((t, i) => expect(warnings[i]).toMatch(new RegExp(`^migration ${TAG}: kept ${t}: (its lock was not free within 5 s|cancelled \\(statement_timeout\\))`)));
      expect(warnings.filter((w) => w.includes("cancelled (statement_timeout)"))).toHaveLength(1);
    } finally {
      await other.query("ROLLBACK").catch(() => {});
      await o.close();
    }
  }, 180_000);

  // Added in review: the emptiness check reads with row_security off, so a forced policy cannot hide a row.
  // Superusers bypass row-level security even when forced, so the table's owner here is an ordinary role (a
  // uniquely named one, dropped afterwards: roles belong to the whole server).
  it("keeps a table whose rows a forced row-level security policy would hide from its owner", async () => {
    const o = await opened("0073_global_builds");
    const role = `retire_owner_${randomBytes(4).toString("hex")}`;
    const { db } = o;
    try {
      await db.execute(SEED.high_elo_cursors!);
      await db.execute(sql.raw(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOBYPASSRLS`));
      await db.execute(sql.raw(`ALTER TABLE high_elo_cursors OWNER TO ${role}`));
      await db.execute(sql`ALTER TABLE high_elo_cursors FORCE ROW LEVEL SECURITY`);
      await db.transaction(async (tx) => {
        await tx.execute(sql.raw(`SET LOCAL ROLE ${role}`));
        // As its owner, with RLS forced and no policy, the row is invisible.
        expect(rowsOf(await tx.execute(sql`SELECT count(*)::int AS n FROM high_elo_cursors`))).toEqual([{ n: 0 }]);
        for (const statement of MIGRATION.statements) await tx.execute(sql.raw(statement));
      });
      expect((await tables(db)).filter((t) => RETIRED.includes(t))).toContain("high_elo_cursors");
      expect(await count(db, "high_elo_cursors")).toBe(1);
      if (onPostgres) expect(ownWarnings(o).filter((w) => w.includes("kept high_elo_cursors"))).toEqual([expect.stringMatching(/kept high_elo_cursors: query would be affected by row-level security policy for table "high_elo_cursors" \(SQLSTATE 42501\)/)]);
    } finally {
      // The role is the cluster's, not the database's: it gives back what it owns, then goes.
      await db.execute(sql.raw(`DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN REASSIGN OWNED BY ${role} TO CURRENT_USER; DROP OWNED BY ${role}; DROP ROLE ${role}; END IF; END $$`));
      await o.close();
    }
  }, 180_000);

  // Added in review: outside READ COMMITTED the check could read a snapshot older than its lock.
  it("keeps all three, even empty, in a transaction that is not READ COMMITTED", async () => {
    const o = await opened("0073_global_builds");
    try {
      const { db } = o;
      await db.transaction(async (tx) => {
        await tx.execute(sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ`);
        for (const statement of MIGRATION.statements) await tx.execute(sql.raw(statement));
      });
      expect((await tables(db)).filter((t) => RETIRED.includes(t))).toEqual(RETIRED);
      if (onPostgres) expect(ownWarnings(o)).toEqual([`migration ${TAG}: kept high_elo_counts, high_elo_cursors and high_elo_population: the transaction is repeatable read, not read committed, so the emptiness check could miss a row (Data jobs db-usage lists them)`]);
      // Under READ COMMITTED, as the migrator runs it, the same database then drops them.
      expect((await runMigrations(db, { useAdvisoryLock: true })).applied).toEqual([TAG, ...AFTER]);
      expect((await tables(db)).filter((t) => RETIRED.includes(t))).toEqual([]);
    } finally {
      await o.close();
    }
  }, 180_000);
});
