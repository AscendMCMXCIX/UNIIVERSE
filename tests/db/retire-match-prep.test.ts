import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { createDb } from "@/server/db/create";
import type { Db } from "@/server/db/types";
import { runMigrations } from "@/server/db/migrator";
import { EMBEDDED_MIGRATIONS } from "@/server/db/migrations.generated";

/*
  Migration 0076_retire_match_prep (the owner's approval of 1 Dec 2026, docs/OWNER_ACTIONS.md item 22:
  drop account_match_prep once the 7 Dec backup is restored and verified, with no dependency left).
  Unlike 0074 it drops the table WITH its rows; it keeps it, with a WARNING, only when it holds a row
  made since the 7 Dec backup run started (which that backup may not hold), when something depends on
  it, when its lock is busy, or outside READ COMMITTED, and it never fails: production applies
  migrations as an instance first opens the database, so a failing cleanup migration would leave the
  app without one. Replayed on the production path (one transaction under the advisory lock,
  src/server/db/migrator.ts), on real Postgres when TEST_DATABASE_URL is set, on PGlite otherwise. The
  WARNINGs are read on Postgres only: drizzle's PGlite driver passes no notice handler.
*/

const TAG = "0076_retire_match_prep";
const BEFORE = "0075_global_builds_rank_groups";
/** The migrations after it, which the same run applies. */
const AFTER = ["0077_desktop_sessions"];
/** The tables they add. */
const AFTER_TABLES = ["certification_windows", "ended_desktop_sessions"];
const TABLE = "account_match_prep";
const MIGRATION = EMBEDDED_MIGRATIONS.find((m) => m.tag === TAG)!;
const upTo = (tag: string) => EMBEDDED_MIGRATIONS.filter((m) => m.tag <= tag);
const onPostgres = !!process.env.TEST_DATABASE_URL;
/** When the 7 Dec backup run started; a row made at or after it may not be in that backup. */
const BACKUP_STARTED = "2026-12-07 12:06:03+00";

type Rows = Array<Record<string, unknown>>;
const rowsOf = (r: unknown): Rows => (r as { rows?: Rows }).rows ?? (r as Rows);
const tables = async (db: Db) => rowsOf(await db.execute(sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`)).map((r) => String(r.tablename));
const present = async (db: Db) => (await tables(db)).includes(TABLE);
const tags = async (db: Db) => rowsOf(await db.execute(sql`SELECT tag FROM uniiverse_migrations ORDER BY tag`)).map((r) => String(r.tag));
const count = async (db: Db, table: string) => Number(rowsOf(await db.execute(sql`SELECT count(*)::int AS n FROM ${sql.identifier(table)}`))[0]!.n);

/** Two stored games of one account, each with a preparation row made before the backup (counts only, no identifier). */
async function seed(db: Db, madeAt = "2026-11-20 10:00:00+00"): Promise<void> {
  const [team] = rowsOf(await db.execute(sql`INSERT INTO teams (name) VALUES ('T') RETURNING id`));
  const [player] = rowsOf(await db.execute(sql`INSERT INTO players (team_id, display_name) VALUES (${team!.id}, 'P') RETURNING id`));
  const [account] = rowsOf(await db.execute(sql`INSERT INTO riot_accounts (owner_type, player_id, game_name, tag_line, platform) VALUES ('player', ${player!.id}, 'P', 'OCE', 'oc1') RETURNING id`));
  await db.execute(sql`INSERT INTO account_matches (account_id, match_id, game_creation) VALUES (${account!.id}, 'OC1_1', 1), (${account!.id}, 'OC1_2', 2)`);
  await db.execute(sql`INSERT INTO account_match_prep (account_id, match_id, format, prep, made_at) VALUES (${account!.id}, 'OC1_1', 1, '{"vs":"Ahri"}'::jsonb, ${madeAt}::timestamptz), (${account!.id}, 'OC1_2', 1, '{"vs":"Lux"}'::jsonb, ${madeAt}::timestamptz)`);
}

interface Opened {
  db: Db;
  /** The migration's WARNINGs (Postgres only; null on PGlite). */
  warnings: string[] | null;
  /** Another connection to the same database (Postgres only). */
  other: (() => Promise<{ query: (text: string) => Promise<unknown>; end: () => Promise<void> }>) | null;
  close: () => Promise<void>;
}

/** An empty database, migrated through `upToTag` the way production does it; `settings` (Postgres only) are its own defaults. */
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

describe("migration 0076: account_match_prep, rows and all", () => {
  it("drops it with its rows when every row is older than the 7 Dec backup, changes nothing else, and is recorded once", async () => {
    const o = await opened(BEFORE);
    try {
      const { db } = o;
      await seed(db);
      await db.execute(sql`INSERT INTO app_settings (key, value) VALUES ('retire_check', '1'::jsonb)`);
      expect(await count(db, TABLE)).toBe(2);
      const before = await tables(db);
      const kept = before.filter((t) => t !== TABLE && t !== "uniiverse_migrations");
      const others = Object.fromEntries(await Promise.all(kept.map(async (t) => [t, await count(db, t)] as const)));
      expect(others).toMatchObject({ teams: 1, players: 1, riot_accounts: 1, account_matches: 2 });
      expect(others.app_settings).toBeGreaterThanOrEqual(1);

      expect((await runMigrations(db, { useAdvisoryLock: true })).applied).toEqual([TAG, ...AFTER]);
      expect((await tables(db)).sort()).toEqual([...before.filter((t) => t !== TABLE), ...AFTER_TABLES].sort());
      // Its key, foreign key, index and row type went with it; every other table keeps its rows (the games too); no warning.
      expect(rowsOf(await db.execute(sql`SELECT typname FROM pg_type WHERE typname LIKE '%match_prep%'`))).toEqual([]);
      expect(rowsOf(await db.execute(sql`SELECT conname FROM pg_constraint WHERE conname LIKE 'account_match_prep%'`))).toEqual([]);
      expect(rowsOf(await db.execute(sql`SELECT indexname FROM pg_indexes WHERE indexname LIKE 'account_match_prep%'`))).toEqual([]);
      expect(Object.fromEntries(await Promise.all(kept.map(async (t) => [t, await count(db, t)] as const)))).toEqual(others);
      expect(ownWarnings(o)).toEqual([]);
      // account_matches can still lose a game: no foreign key of the dropped table is left to fire.
      await db.execute(sql`DELETE FROM account_matches WHERE match_id = 'OC1_1'`);
      expect(await count(db, "account_matches")).toBe(1);

      // Run twice: the migrator applies nothing, and the statement itself, run again with the table gone, is a no-op
      // that gives back the transaction's own lock wait (production runs later migrations in the same one).
      expect((await runMigrations(db, { useAdvisoryLock: true })).applied).toEqual([]);
      const after = await db.transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL lock_timeout = '7s'`);
        for (const statement of MIGRATION.statements) await tx.execute(sql.raw(statement));
        return rowsOf(await tx.execute(sql`SELECT current_setting('lock_timeout') AS v, current_setting('row_security') AS r`));
      });
      expect(after).toEqual([{ v: "7s", r: "on" }]);
      expect(ownWarnings(o)).toEqual([]);
    } finally {
      await o.close();
    }
  }, 180_000);

  it("drops it when it is empty", async () => {
    const o = await opened(BEFORE);
    try {
      expect((await runMigrations(o.db, { useAdvisoryLock: true })).applied).toEqual([TAG, ...AFTER]);
      expect(await present(o.db)).toBe(false);
      expect(ownWarnings(o)).toEqual([]);
    } finally {
      await o.close();
    }
  }, 180_000);

  it.each([
    ["at the backup run's start", BACKUP_STARTED],
    ["after it", "2026-12-08 09:00:00+00"],
  ])("keeps it, rows and all, when a row was made %s, and is recorded", async (_when, madeAt) => {
    const o = await opened(BEFORE);
    try {
      const { db } = o;
      await seed(db);
      await db.execute(sql`UPDATE account_match_prep SET made_at = ${madeAt}::timestamptz WHERE match_id = 'OC1_2'`);
      expect((await runMigrations(db, { useAdvisoryLock: true })).applied).toEqual([TAG, ...AFTER]);
      expect(await present(db)).toBe(true);
      expect(await count(db, TABLE)).toBe(2);
      expect(await tags(db)).toContain(TAG);
      if (onPostgres) expect(ownWarnings(o)).toEqual([`migration ${TAG}: kept ${TABLE}: it holds a row made since the 7 Dec backup, which that backup may not hold (Data jobs db-usage lists it)`]);
    } finally {
      await o.close();
    }
  }, 180_000);

  it("drops it when its newest row is just before the backup run's start", async () => {
    const o = await opened(BEFORE);
    try {
      await seed(o.db, "2026-12-07 12:06:02.999+00");
      expect((await runMigrations(o.db, { useAdvisoryLock: true })).applied).toEqual([TAG, ...AFTER]);
      expect(await present(o.db)).toBe(false);
    } finally {
      await o.close();
    }
  }, 180_000);

  it("keeps it when something depends on it (no CASCADE), with what depends on it", async () => {
    const o = await opened(BEFORE);
    try {
      const { db } = o;
      await seed(db);
      await db.execute(sql`CREATE VIEW match_prep_check_view AS SELECT match_id FROM account_match_prep`);
      expect((await runMigrations(db, { useAdvisoryLock: true })).applied).toEqual([TAG, ...AFTER]);
      expect(await present(db)).toBe(true);
      expect(await count(db, TABLE)).toBe(2);
      expect(rowsOf(await db.execute(sql`SELECT viewname FROM pg_views WHERE viewname = 'match_prep_check_view'`))).toHaveLength(1);
      if (onPostgres) expect(ownWarnings(o)).toEqual([`migration ${TAG}: kept ${TABLE}: another object depends on it (view match_prep_check_view depends on table account_match_prep), and nothing is dropped with CASCADE (Data jobs db-usage lists it)`]);
    } finally {
      await o.close();
    }
  }, 180_000);

  it("skips it when it is already gone", async () => {
    const o = await opened(BEFORE);
    try {
      await o.db.execute(sql`DROP TABLE account_match_prep`);
      expect((await runMigrations(o.db, { useAdvisoryLock: true })).applied).toEqual([TAG, ...AFTER]);
      expect(ownWarnings(o)).toEqual([]);
    } finally {
      await o.close();
    }
  }, 180_000);

  it("applies with 0067 in the same run, as a database before both would, dropping the table 0067 made", async () => {
    const o = await opened(EMBEDDED_MIGRATIONS[EMBEDDED_MIGRATIONS.findIndex((m) => m.tag === "0067_match_prep") - 1]!.tag);
    try {
      const applied = (await runMigrations(o.db, { useAdvisoryLock: true })).applied;
      expect(applied[0]).toBe("0067_match_prep");
      expect(applied.slice(applied.indexOf(TAG))).toEqual([TAG, ...AFTER]);
      expect(await present(o.db)).toBe(false);
      expect(await tables(o.db)).toContain("static_digests");
    } finally {
      await o.close();
    }
  }, 180_000);

  // One connection is all PGlite has, so another session's lock exists on Postgres only.
  it.skipIf(!onPostgres)("keeps it when another session holds its lock past 2 s, and does not wait longer", async () => {
    const o = await opened(BEFORE);
    const other = await o.other!();
    try {
      await seed(o.db);
      // Another session reading the table holds its ACCESS SHARE lock until it ends (as a backup's dump would).
      await other.query("BEGIN; SELECT count(*) FROM account_match_prep;");
      const started = Date.now();
      expect((await runMigrations(o.db, { useAdvisoryLock: true })).applied).toEqual([TAG, ...AFTER]);
      expect(Date.now() - started).toBeLessThan(10_000);
      expect(await present(o.db)).toBe(true);
      expect(ownWarnings(o)).toEqual([`migration ${TAG}: kept ${TABLE}: the lock on account_matches or account_match_prep was not free within 2 s (Data jobs db-usage lists it)`]);
    } finally {
      await other.query("ROLLBACK").catch(() => {});
      await o.close();
    }
  }, 180_000);

  // Added in review: the drop removes its foreign key's triggers on account_matches, so it needs that table's
  // lock too. It takes it first (the order a cascading delete uses), waiting at most 2 s, and names both tables.
  it.skipIf(!onPostgres)("keeps it when another session holds account_matches past 2 s, and holds game reads back only that long", async () => {
    const o = await opened(BEFORE);
    const other = await o.other!();
    const reader = await o.other!();
    try {
      await seed(o.db);
      await other.query("BEGIN; SELECT count(*) FROM account_matches;");
      const started = Date.now();
      const migrating = runMigrations(o.db, { useAdvisoryLock: true });
      // A game read queued behind the migration's lock request waits no longer than that request.
      await new Promise((r) => setTimeout(r, 300));
      const readStarted = Date.now();
      await reader.query("SELECT count(*) FROM account_matches");
      expect(Date.now() - readStarted).toBeLessThan(3_000);
      expect((await migrating).applied).toEqual([TAG, ...AFTER]);
      expect(Date.now() - started).toBeLessThan(10_000);
      expect(await present(o.db)).toBe(true);
      expect(await count(o.db, TABLE)).toBe(2);
      expect(ownWarnings(o)).toEqual([`migration ${TAG}: kept ${TABLE}: the lock on account_matches or account_match_prep was not free within 2 s (Data jobs db-usage lists it)`]);
      // Its lock request is gone with the block: account_matches takes writes again at once.
      await other.query("ROLLBACK");
      await o.db.execute(sql`DELETE FROM account_matches WHERE match_id = 'OC1_1'`);
      expect(await count(o.db, TABLE)).toBe(1);
    } finally {
      await other.query("ROLLBACK").catch(() => {});
      await o.close();
    }
  }, 180_000);

  it.skipIf(!onPostgres)("keeps it, without failing, when the database's statement_timeout fires while its lock is held", async () => {
    const o = await opened(BEFORE, { statement_timeout: "1s" });
    const other = await o.other!();
    try {
      await other.query("BEGIN; LOCK TABLE account_match_prep IN ACCESS SHARE MODE;");
      expect((await runMigrations(o.db, { useAdvisoryLock: true })).applied).toEqual([TAG, ...AFTER]);
      expect(await present(o.db)).toBe(true);
      expect(await tags(o.db)).toContain(TAG);
      expect(ownWarnings(o)).toEqual([`migration ${TAG}: kept ${TABLE}: cancelled (statement_timeout or a cancel request) (Data jobs db-usage lists it)`]);
    } finally {
      await other.query("ROLLBACK").catch(() => {});
      await o.close();
    }
  }, 180_000);

  // The check reads with row_security off, so a forced policy cannot hide a newer row. Superusers bypass
  // row-level security even when forced, so the table's owner here is an ordinary role (uniquely named, dropped afterwards).
  it("keeps it when a forced row-level security policy would hide its rows from its owner", async () => {
    const o = await opened(BEFORE);
    const role = `retire_owner_${randomBytes(4).toString("hex")}`;
    const { db } = o;
    try {
      await seed(db, "2026-12-08 09:00:00+00");
      await db.execute(sql.raw(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOBYPASSRLS`));
      await db.execute(sql.raw(`ALTER TABLE account_match_prep OWNER TO ${role}`));
      // It may lock account_matches too (the drop takes that lock first), so the read is what stops it.
      await db.execute(sql.raw(`GRANT SELECT, UPDATE, DELETE ON account_matches TO ${role}`));
      await db.execute(sql`ALTER TABLE account_match_prep FORCE ROW LEVEL SECURITY`);
      await db.transaction(async (tx) => {
        await tx.execute(sql.raw(`SET LOCAL ROLE ${role}`));
        // As its owner, with RLS forced and no policy, the rows are invisible.
        expect(rowsOf(await tx.execute(sql`SELECT count(*)::int AS n FROM account_match_prep`))).toEqual([{ n: 0 }]);
        for (const statement of MIGRATION.statements) await tx.execute(sql.raw(statement));
      });
      expect(await present(db)).toBe(true);
      expect(await count(db, TABLE)).toBe(2);
      if (onPostgres) expect(ownWarnings(o)).toEqual([expect.stringMatching(/kept account_match_prep: query would be affected by row-level security policy for table "account_match_prep" \(SQLSTATE 42501\)/)]);
    } finally {
      await db.execute(sql.raw(`DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN REASSIGN OWNED BY ${role} TO CURRENT_USER; DROP OWNED BY ${role}; DROP ROLE ${role}; END IF; END $$`));
      await o.close();
    }
  }, 180_000);

  it("keeps it, even with every row older than the backup, in a transaction that is not READ COMMITTED", async () => {
    const o = await opened(BEFORE);
    try {
      const { db } = o;
      await seed(db);
      await db.transaction(async (tx) => {
        await tx.execute(sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ`);
        for (const statement of MIGRATION.statements) await tx.execute(sql.raw(statement));
      });
      expect(await present(db)).toBe(true);
      if (onPostgres) expect(ownWarnings(o)).toEqual([`migration ${TAG}: kept ${TABLE}: the transaction is repeatable read, not read committed, so the check could miss a row newer than the 7 Dec backup (Data jobs db-usage lists it)`]);
      // Under READ COMMITTED, as the migrator runs it, the same database then drops it.
      expect((await runMigrations(db, { useAdvisoryLock: true })).applied).toEqual([TAG, ...AFTER]);
      expect(await present(db)).toBe(false);
    } finally {
      await o.close();
    }
  }, 180_000);
});
