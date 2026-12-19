import { describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { format } from "node:util";
import { sql, type SQL } from "drizzle-orm";
import { createDb } from "@/server/db/create";
import type { Db } from "@/server/db/types";
import { runMigrations } from "@/server/db/migrator";
import { EMBEDDED_MIGRATIONS } from "@/server/db/migrations.generated";
import { findSession } from "@/server/auth/sessions";
import { logDesktopStop } from "@/server/desktop/session-call";
import { deleteAccountAsV1, findSessionAsV1, insertSessionAsV1, insertUserAsV1, jsonb, revokeSessionAsV1, selectUserAsV1, touchSessionAsV1, updateUserAsV1, V1_SESSION_COLUMNS, V1_USER_COLUMNS } from "./v1-statements";

/*
  Migration 0077_desktop_sessions (docs/2.0/PLAN.md, phase 8; the server design §3.2 and §4; the
  certification account's design §1.1): sessions.client, ended_desktop_sessions, users.certification
  with users_certification_plain and users_one_certification_idx, and certification_windows. Replayed
  on the production path (one transaction under the advisory lock, src/server/db/migrator.ts), on real
  Postgres when TEST_DATABASE_URL is set, on PGlite otherwise; a lock held by another session needs a
  second connection, so those tests run on Postgres only. 1.0's statements are written as its Drizzle
  schema writes them, every column named (v1-statements.ts). A failure prints counts, booleans, codes
  and the migrations' numbers, never a tag of the real list (CI's logs are public: ADR 0026).
*/

const TAG = "0077_desktop_sessions";
const BEFORE = "0076_retire_match_prep";
const upTo = (tag: string) => EMBEDDED_MIGRATIONS.filter((m) => m.tag <= tag);
const onPostgres = !!process.env.TEST_DATABASE_URL;

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => (r as { rows?: Row[] }).rows ?? (r as Row[]);
const rows = async (db: Db, query: SQL) => rowsOf(await db.execute(query));
/** Migrations as a failure may print them: their numbers alone. */
const numbers = (tags: readonly string[]) => tags.map((tag) => tag.slice(0, 4));
const sqlState = (err: unknown) => (err as { cause?: { code?: string } } | null)?.cause?.code ?? (err as { code?: string } | null)?.code;
const ledgerRows = async (db: Db) => Number((await rows(db, sql`SELECT count(*)::int AS n FROM uniiverse_migrations WHERE tag = ${TAG}`))[0]!.n);

/** Whether each thing 0077 adds is there. */
async function added(db: Db) {
  const [row] = await rows(
    db,
    sql`SELECT
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sessions' AND column_name = 'client') AS client,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'certification') AS certification,
      to_regclass('public.ended_desktop_sessions') IS NOT NULL AS ended,
      to_regclass('public.certification_windows') IS NOT NULL AS windows`,
  );
  return row;
}
const NONE = { client: false, certification: false, ended: false, windows: false };
const ALL = { client: true, certification: true, ended: true, windows: true };

/** The statement's SQLSTATE, or null when it succeeds. */
async function codeOf(db: Db, statement: SQL): Promise<string | null> {
  try {
    await db.execute(statement);
    return null;
  } catch (error) {
    return sqlState(error) ?? "no code";
  }
}

interface Opened {
  db: Db;
  /** Another connection to the same database (Postgres only). */
  other: (() => Promise<{ query: (text: string) => Promise<unknown>; end: () => Promise<void> }>) | null;
  close: () => Promise<void>;
}

/** An empty database, migrated through `upToTag` the way production does it. */
async function opened(upToTag: string): Promise<Opened> {
  const adminUrl = process.env.TEST_DATABASE_URL;
  let result: Opened;
  if (!adminUrl) {
    const handle = await createDb({ mode: "pglite-memory", migrate: false });
    result = { db: handle.db, other: null, close: handle.close };
  } else {
    const [{ default: postgres }, { drizzle }] = await Promise.all([import("postgres"), import("drizzle-orm/postgres-js")]);
    const ssl = adminUrl.includes("localhost") || adminUrl.includes("127.0.0.1") ? false : ("require" as const);
    const admin = postgres(adminUrl, { max: 1, prepare: false, ssl, onnotice: () => {} });
    const name = `uniiverse_test_${randomBytes(6).toString("hex")}`;
    await admin.unsafe(`CREATE DATABASE "${name}"`);
    const url = new URL(adminUrl);
    url.pathname = `/${name}`;
    // As src/server/db/create.ts opens it.
    const client = postgres(url.toString(), { max: 1, prepare: false, ssl, fetch_types: false, onnotice: () => {} });
    const others: Array<{ end: (o: { timeout: number }) => Promise<void> }> = [];
    result = {
      db: drizzle(client) as unknown as Db,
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

/** Applies what is pending (0077 alone, on a database at 0076) and gives the numbers applied. */
const migrate = async (db: Db) => numbers((await runMigrations(db, { useAdvisoryLock: true })).applied);

/** A team and a player profile, for the accounts that have one. */
async function seedPlayer(db: Db, name: string): Promise<string> {
  const [team] = await rows(db, sql`INSERT INTO teams (name) VALUES (${`Team ${name}`}) RETURNING id`);
  const [player] = await rows(db, sql`INSERT INTO players (team_id, display_name) VALUES (${team!.id}, ${name}) RETURNING id`);
  return String(player!.id);
}

/** The certification account as its design makes it: plain, switched off, without a password of its own. */
async function markedRow(db: Db): Promise<string> {
  const [row] = await rows(db, sql`INSERT INTO users (username, display_name, role, is_active, custom_capabilities, certification) VALUES ('certification', 'Certification', 'player', false, '[]'::jsonb, true) RETURNING id`);
  return String(row!.id);
}

describe("migration 0077: desktop sessions and the certification account", () => {
  it("writes 1.0's statements with 1.0's columns: those of 0076's snapshot", () => {
    const snapshot = JSON.parse(readFileSync(path.join(__dirname, "../../drizzle/meta/0076_snapshot.json"), "utf8")) as { tables: Record<string, { columns: Record<string, unknown> }> };
    expect(Object.keys(snapshot.tables["public.users"]!.columns)).toEqual([...V1_USER_COLUMNS]);
    expect(Object.keys(snapshot.tables["public.sessions"]!.columns)).toEqual([...V1_SESSION_COLUMNS]);
  });

  it("a session written at 0076 with 1.0's column list reads client NULL, and still works as a web session; the ledger records 0077 once", async () => {
    const o = await opened(BEFORE);
    try {
      const { db } = o;
      const user = await insertUserAsV1(db, { username: "member", display_name: "Member", password_hash: "a-hash", role: "player" });
      const { token } = await insertSessionAsV1(db, user.id);
      expect(await added(db)).toEqual(NONE);

      expect(await migrate(db)).toEqual(["0077"]);
      expect(await added(db)).toEqual(ALL);
      expect(await rows(db, sql`SELECT client FROM sessions`)).toEqual([{ client: null }]);
      // The web's store resolves it, as 1.0's does.
      expect((await findSession(db, token))?.userId).toBe(user.id);
      expect((await findSessionAsV1(db, token))?.userId).toBe(user.id);

      expect(await ledgerRows(db)).toBe(1);
      expect(await migrate(db)).toEqual([]);
      expect(await ledgerRows(db)).toBe(1);
    } finally {
      await o.close();
    }
  }, 180_000);

  it("rewrites neither table: sessions and users keep their files", async () => {
    const o = await opened(BEFORE);
    try {
      const { db } = o;
      const user = await insertUserAsV1(db, { username: "member", display_name: "Member", role: "player" });
      await insertSessionAsV1(db, user.id);
      const files = sql`SELECT pg_relation_filenode('public.sessions') AS sessions, pg_relation_filenode('public.users') AS users`;
      const before = await rows(db, files);
      expect(await migrate(db)).toEqual(["0077"]);
      expect(await rows(db, files)).toEqual(before);
    } finally {
      await o.close();
    }
  }, 180_000);

  it("runs 1.0's statements on sessions and users afterwards, its account deletion included: the account's notes keep no account id, and its window goes", async () => {
    const o = await opened(BEFORE);
    try {
      const { db } = o;
      expect(await migrate(db)).toEqual(["0077"]);
      const member = await insertUserAsV1(db, { username: "member", display_name: "Member", password_hash: "a-hash", role: "player", player_id: await seedPlayer(db, "Member"), setup_completed_at: new Date() });
      const other = await insertUserAsV1(db, { username: "other", display_name: "Other", role: "player" });
      const first = await insertSessionAsV1(db, member.id);
      const second = await insertSessionAsV1(db, member.id);
      await insertSessionAsV1(db, other.id);

      const found = await findSessionAsV1(db, first.token);
      expect(found?.userId).toBe(member.id);
      await touchSessionAsV1(db, found!.id);
      const read = await selectUserAsV1(db, member.id);
      expect(Object.keys(read!)).toEqual([...V1_USER_COLUMNS]);
      expect(read!.player_id).toBe(member.playerId);
      await updateUserAsV1(db, member.id, { display_name: "Renamed", is_active: false });
      expect((await selectUserAsV1(db, member.id))!.display_name).toBe("Renamed");
      await revokeSessionAsV1(db, first.token);
      expect(await findSessionAsV1(db, first.token)).toBeNull();
      expect(await findSessionAsV1(db, second.token)).not.toBeNull();
      // 1.0 writes NULL, a web session, into every row it makes.
      expect(await rows(db, sql`SELECT count(*)::int AS n FROM sessions WHERE client IS NULL`)).toEqual([{ n: 2 }]);

      // A note and a window of the account, as 2.0's code writes them.
      await db.execute(sql`INSERT INTO ended_desktop_sessions (token_hash, user_id, ended_at) VALUES ('note-of-member', ${member.id}, now()), ('note-of-other', ${other.id}, now())`);
      await db.execute(sql`INSERT INTO certification_windows (user_id, password_hash, ends_at) VALUES (${member.id}, 'window-hash', now() + interval '7 days')`);
      await deleteAccountAsV1(db, member.id);
      expect(await selectUserAsV1(db, member.id)).toBeNull();
      expect(await rows(db, sql`SELECT count(*)::int AS n FROM sessions WHERE user_id = ${member.id}`)).toEqual([{ n: 0 }]);
      expect(await rows(db, sql`SELECT token_hash, user_id IS NULL AS detached FROM ended_desktop_sessions ORDER BY token_hash`)).toEqual([
        { token_hash: "note-of-member", detached: true },
        { token_hash: "note-of-other", detached: false },
      ]);
      expect(await rows(db, sql`SELECT count(*)::int AS n FROM certification_windows`)).toEqual([{ n: 0 }]);
    } finally {
      await o.close();
    }
  }, 180_000);

  it("adds sessions.client as text, nullable, with no default, index, constraint or trigger, and the two tables with their columns, keys and Row Level Security", async () => {
    const o = await opened(BEFORE);
    try {
      const { db } = o;
      const columns = (table: string) => rows(db, sql`SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ${table} ORDER BY ordinal_position`);
      const around = (table: string) =>
        Promise.all([
          rows(db, sql`SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = ${table} ORDER BY indexname`),
          rows(db, sql`SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = ${`public.${table}`}::regclass ORDER BY conname`),
          rows(db, sql`SELECT tgname FROM pg_trigger WHERE tgrelid = ${`public.${table}`}::regclass ORDER BY tgname`),
        ]);
      const sessionsBefore = await columns("sessions");
      const aroundSessions = await around("sessions");
      const usersBefore = await columns("users");
      const [usersIndexes, usersConstraints] = await around("users");
      expect(await migrate(db)).toEqual(["0077"]);

      expect(await columns("sessions")).toEqual([...sessionsBefore, { column_name: "client", data_type: "text", is_nullable: "YES", column_default: null }]);
      expect(await around("sessions")).toEqual(aroundSessions);
      expect(await rows(db, sql`SELECT count(*)::int AS n FROM pg_trigger WHERE tgrelid = 'public.sessions'::regclass AND NOT tgisinternal`)).toEqual([{ n: 0 }]);

      expect(await columns("users")).toEqual([...usersBefore, { column_name: "certification", data_type: "boolean", is_nullable: "YES", column_default: null }]);
      const [indexesAfter, constraintsAfter] = await around("users");
      expect(indexesAfter.map((i) => i.indexname)).toEqual([...usersIndexes.map((i) => i.indexname), "users_one_certification_idx"].sort());
      expect(indexesAfter.find((i) => i.indexname === "users_one_certification_idx")!.indexdef).toMatch(/^CREATE UNIQUE INDEX users_one_certification_idx ON public\.users USING btree \(certification\) WHERE certification$/);
      expect(constraintsAfter.map((c) => c.conname)).toEqual([...usersConstraints.map((c) => c.conname), "users_certification_plain"].sort());

      expect(await columns("ended_desktop_sessions")).toEqual([
        { column_name: "token_hash", data_type: "text", is_nullable: "NO", column_default: null },
        { column_name: "user_id", data_type: "uuid", is_nullable: "YES", column_default: null },
        { column_name: "ended_at", data_type: "timestamp with time zone", is_nullable: "NO", column_default: null },
      ]);
      expect(await columns("certification_windows")).toEqual([
        { column_name: "user_id", data_type: "uuid", is_nullable: "NO", column_default: null },
        { column_name: "window_id", data_type: "uuid", is_nullable: "NO", column_default: "gen_random_uuid()" },
        { column_name: "password_hash", data_type: "text", is_nullable: "NO", column_default: null },
        { column_name: "opened_at", data_type: "timestamp with time zone", is_nullable: "NO", column_default: "now()" },
        { column_name: "ends_at", data_type: "timestamp with time zone", is_nullable: "NO", column_default: null },
      ]);
      const keys = (table: string) => rows(db, sql`SELECT contype, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = ${`public.${table}`}::regclass AND contype IN ('p', 'f') ORDER BY contype DESC`);
      expect(await keys("ended_desktop_sessions")).toEqual([
        { contype: "p", def: "PRIMARY KEY (token_hash)" },
        { contype: "f", def: "FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL" },
      ]);
      expect(await keys("certification_windows")).toEqual([
        { contype: "p", def: "PRIMARY KEY (user_id)" },
        { contype: "f", def: "FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE" },
      ]);
      // Only their keys' indexes; Row Level Security on, never forced (the owner reads them).
      expect(await rows(db, sql`SELECT tablename, indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ('ended_desktop_sessions', 'certification_windows') ORDER BY 1, 2`)).toEqual([
        { tablename: "certification_windows", indexname: "certification_windows_pkey" },
        { tablename: "ended_desktop_sessions", indexname: "ended_desktop_sessions_pkey" },
      ]);
      expect(await rows(db, sql`SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid IN ('public.ended_desktop_sessions'::regclass, 'public.certification_windows'::regclass) ORDER BY relname`)).toEqual([
        { relname: "certification_windows", relrowsecurity: true, relforcerowsecurity: false },
        { relname: "ended_desktop_sessions", relrowsecurity: true, relforcerowsecurity: false },
      ]);
    } finally {
      await o.close();
    }
  }, 180_000);

  it("gives the transaction's own lock wait back: a later migration in the same run waits as it would have", async () => {
    const o = await opened(BEFORE);
    try {
      const { db } = o;
      const migration = EMBEDDED_MIGRATIONS.find((m) => m.tag === TAG)!;
      const rollback = new Error("rollback");
      let setting: Row[] = [];
      await db
        .transaction(async (tx) => {
          await tx.execute(sql`SET LOCAL lock_timeout = '7s'`);
          for (const statement of migration.statements) await tx.execute(sql.raw(statement));
          setting = rowsOf(await tx.execute(sql`SELECT current_setting('lock_timeout') AS v`));
          throw rollback;
        })
        .catch((error: unknown) => {
          if (error !== rollback) throw error;
        });
      expect(setting).toEqual([{ v: "7s" }]);
      expect(await added(db)).toEqual(NONE);
    } finally {
      await o.close();
    }
  }, 180_000);

  it("leaves every existing account's certification NULL, and 1.0's INSERT and UPDATE statements on users run as before", async () => {
    const o = await opened(BEFORE);
    try {
      const { db } = o;
      // Accounts of every shape 1.0 makes: the Owner, an administrator with a profile, a member with a temporary password, a deactivated one.
      await insertUserAsV1(db, { username: "boss", display_name: "Boss", password_hash: "a-hash", role: "owner", setup_completed_at: new Date() });
      await insertUserAsV1(db, { username: "helper", display_name: "Helper", password_hash: "a-hash", role: "player", is_admin: true, player_id: await seedPlayer(db, "Helper"), access_groups: jsonb(["lineup-manager"]) });
      await insertUserAsV1(db, { username: "newcomer", display_name: "Newcomer", password_hash: "a-hash", role: "player", must_change_password: true, temporary_password_expires_at: new Date(Date.now() + 7 * 86_400_000) });
      const gone = await insertUserAsV1(db, { username: "gone", display_name: "Gone", role: "player", is_active: false, custom_capabilities: jsonb(["view-team"]) });
      expect(await migrate(db)).toEqual(["0077"]);
      expect(await rows(db, sql`SELECT count(*)::int AS n, count(*) FILTER (WHERE certification IS NULL)::int AS unmarked FROM users`)).toEqual([{ n: 4, unmarked: 4 }]);

      // What the constraint refuses a marked row is 1.0's everyday work on any other.
      const later = await insertUserAsV1(db, { username: "later", display_name: "Later", password_hash: "a-hash", role: "player", player_id: await seedPlayer(db, "Later"), setup_completed_at: new Date() });
      const [preset] = await rows(db, sql`INSERT INTO permission_presets (name, capabilities) VALUES ('Check preset', '[]'::jsonb) RETURNING id`);
      await updateUserAsV1(db, later.id, { is_admin: true, permission_preset_id: String(preset!.id), custom_capabilities: jsonb(["manage-players"]), access_groups: jsonb(["lineup-manager"]) });
      await updateUserAsV1(db, later.id, { password_hash: "another-hash", must_change_password: true, temporary_password_expires_at: new Date(Date.now() + 86_400_000) });
      await updateUserAsV1(db, gone.id, { role: "owner", custom_capabilities: null, is_active: true });
      await updateUserAsV1(db, gone.id, { username: "verify" });
      expect(await rows(db, sql`SELECT count(*)::int AS n, count(*) FILTER (WHERE certification IS NULL)::int AS unmarked FROM users`)).toEqual([{ n: 5, unmarked: 5 }]);
    } finally {
      await o.close();
    }
  }, 180_000);

  it("keeps a marked row plain: each forbidden value fails with 23514, one statement at a time, and a second marked row with 23505", async () => {
    const o = await opened(BEFORE);
    try {
      const { db } = o;
      expect(await migrate(db)).toEqual(["0077"]);
      const id = await markedRow(db);
      const player = await seedPlayer(db, "Someone");
      const [preset] = await rows(db, sql`INSERT INTO permission_presets (name, capabilities) VALUES ('Check preset', '[]'::jsonb) RETURNING id`);
      const marked = sql`certification`;
      const before = await selectUserAsV1(db, id);

      const forbidden: Array<[string, SQL]> = [
        ["is_admin", sql`UPDATE users SET is_admin = true WHERE ${marked}`],
        ["role owner", sql`UPDATE users SET role = 'owner' WHERE ${marked}`],
        ["draft_lead", sql`UPDATE users SET draft_lead = true WHERE ${marked}`],
        ["a player_id", sql`UPDATE users SET player_id = ${player} WHERE ${marked}`],
        ["a preset", sql`UPDATE users SET permission_preset_id = ${String(preset!.id)} WHERE ${marked}`],
        ['custom_capabilities ["manage-players"]', sql`UPDATE users SET custom_capabilities = '["manage-players"]'::jsonb WHERE ${marked}`],
        ["custom_capabilities NULL", sql`UPDATE users SET custom_capabilities = NULL WHERE ${marked}`],
        ["a group", sql`UPDATE users SET access_groups = '["lineup-manager"]'::jsonb WHERE ${marked}`],
        ["a temporary password: must_change_password", sql`UPDATE users SET must_change_password = true WHERE ${marked}`],
        ["a temporary password: its expiry", sql`UPDATE users SET temporary_password_expires_at = now() + interval '7 days' WHERE ${marked}`],
        ["a password_hash", sql`UPDATE users SET password_hash = 'a-hash' WHERE ${marked}`],
        ["the username Verify", sql`UPDATE users SET username = 'Verify' WHERE ${marked}`],
      ];
      const codes: Record<string, string | null> = {};
      for (const [label, statement] of forbidden) codes[label] = await codeOf(db, statement);
      expect(codes).toEqual(Object.fromEntries(forbidden.map(([label]) => [label, "23514"])));
      expect(await selectUserAsV1(db, id)).toEqual(before);

      // An account with rights cannot be marked; a second plain one cannot either, by the index.
      const member = await insertUserAsV1(db, { username: "member", display_name: "Member", role: "player", player_id: player });
      expect(await codeOf(db, sql`UPDATE users SET certification = true WHERE id = ${member.id}`)).toBe("23514");
      expect(await codeOf(db, sql`INSERT INTO users (username, display_name, custom_capabilities, certification) VALUES ('certification2', 'Second', '[]'::jsonb, true)`)).toBe("23505");
      expect(await rows(db, sql`SELECT count(*)::int AS n FROM users WHERE certification`)).toEqual([{ n: 1 }]);
    } finally {
      await o.close();
    }
  }, 180_000);

  it("bounds a certification window to 21 days with 23514, keeps one per account, and deletes it with its account", async () => {
    const o = await opened(BEFORE);
    try {
      const { db } = o;
      expect(await migrate(db)).toEqual(["0077"]);
      const id = await markedRow(db);
      expect(await codeOf(db, sql`INSERT INTO certification_windows (user_id, password_hash, ends_at) VALUES (${id}, 'window-hash', now() + interval '7 days')`)).toBeNull();
      expect(await rows(db, sql`SELECT window_id IS NOT NULL AS named, opened_at <= now() AS opened FROM certification_windows`)).toEqual([{ named: true, opened: true }]);
      expect(await codeOf(db, sql`UPDATE certification_windows SET ends_at = opened_at + interval '21 days'`)).toBeNull();
      expect(await codeOf(db, sql`UPDATE certification_windows SET ends_at = opened_at + interval '21 days' + interval '1 second'`)).toBe("23514");
      expect(await codeOf(db, sql`UPDATE certification_windows SET ends_at = opened_at`)).toBe("23514");
      expect(await codeOf(db, sql`INSERT INTO certification_windows (user_id, password_hash, opened_at, ends_at) VALUES (${id}, 'other-hash', now() - interval '30 days', now())`)).toBe("23514");
      expect(await codeOf(db, sql`INSERT INTO certification_windows (user_id, password_hash, ends_at) VALUES (${id}, 'other-hash', now() + interval '1 day')`)).toBe("23505");

      await db.execute(sql`DELETE FROM users WHERE id = ${id}`);
      expect(await rows(db, sql`SELECT count(*)::int AS n FROM certification_windows`)).toEqual([{ n: 0 }]);
    } finally {
      await o.close();
    }
  }, 180_000);

  /**
   * A real driver failure, as a desktop request that stopped logs it (session-call.ts's
   * logDesktopStop, ADR 0025; phase 8's SP16): one line of the stage, the digest and the code, 55P03,
   * and nothing of the statement that failed, which the error's own message carries with its
   * parameters. Booleans only, so a failure here prints no statement (ADR 0026).
   */
  function expectLoggedByCodeAlone(error: unknown) {
    const told = error instanceof Error ? error.message : "";
    expect(told.includes("Failed query") && told.includes("params"), "the error names its statement and parameters").toBe(true);
    const stage = "[desktop action] the call stopped before its action";
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const digest = logDesktopStop(stage, error);
      expect(logged.mock.calls.length, "lines logged").toBe(1);
      expect(logged.mock.calls[0]!.length, "arguments logged").toBe(1);
      const line = format(...logged.mock.calls[0]!);
      expect(line === `${stage} (digest ${digest}): 55P03`, "the line is the stage, the digest and 55P03").toBe(true);
      expect(/^\d+$/.test(digest), "the digest is a number").toBe(true);
      const statements = EMBEDDED_MIGRATIONS.find((m) => m.tag === TAG)!.statements;
      for (const [said, found] of Object.entries({
        "Failed query": line.includes("Failed query"),
        params: line.includes("params"),
        "a statement of the migration": statements.some((statement) => line.includes(statement.trim().slice(0, 20))),
        "the error's message": told.length > 0 && line.includes(told.slice(0, 40)),
      })) {
        expect(found, `the line holds ${said}`).toBe(false);
      }
    } finally {
      logged.mockRestore();
    }
  }

  // One connection is all PGlite has, so another session's lock exists on Postgres only. users is
  // changed first and sessions last, so a wait for users holds nothing on sessions.
  for (const table of ["sessions", "users"] as const) {
    it.skipIf(!onPostgres)(
      `with a lock held on ${table}: a queued read waits under 3 s, the run stops with 55P03 within about 4 s and records nothing, and after ROLLBACK it applies`,
      async () => {
        const o = await opened(BEFORE);
        const holder = await o.other!();
        const reader = await o.other!();
        try {
          // Another session reading the table holds its ACCESS SHARE lock until it ends (as a backup's dump would).
          await holder.query(`BEGIN; SELECT count(*) FROM ${table};`);
          const started = Date.now();
          const run = runMigrations(o.db, { useAdvisoryLock: true }).then(
            () => null,
            (error: unknown) => error,
          );
          await new Promise((resolve) => setTimeout(resolve, 300));
          if (table === "users") {
            const readStarted = Date.now();
            await reader.query("SELECT count(*) FROM sessions");
            expect(Date.now() - readStarted, "a read of sessions while 0077 waits for users").toBeLessThan(1_000);
          }
          // A read queued behind the migration's lock request waits no longer than that request.
          const readStarted = Date.now();
          await reader.query(`SELECT count(*) FROM ${table}`);
          expect(Date.now() - readStarted).toBeLessThan(3_000);
          const error = await run;
          const took = Date.now() - started;
          expect(sqlState(error)).toBe("55P03");
          expectLoggedByCodeAlone(error);
          expect(took).toBeGreaterThanOrEqual(1_900);
          expect(took).toBeLessThan(4_000);
          expect(await ledgerRows(o.db)).toBe(0);
          expect(await added(o.db)).toEqual(NONE);

          await holder.query("ROLLBACK");
          expect(await migrate(o.db)).toEqual(["0077"]);
          expect(await added(o.db)).toEqual(ALL);
          expect(await ledgerRows(o.db)).toBe(1);
        } finally {
          await holder.query("ROLLBACK").catch(() => {});
          await o.close();
        }
      },
      180_000,
    );
  }
});
