import { randomBytes } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import type { Db } from "@/server/db/types";
import { hashSessionToken, SESSION_TOKEN_PREFIX } from "@/server/auth/sessions";

/*
  The statements 1.0 sends for users and sessions (production: main, whose schema is migration
  0076's), as its Drizzle schema writes them: an INSERT names every column, with `default` for each it
  gives no value, and reading a whole row names every column. This build's own Drizzle statements
  name the columns migration 0077 adds, so a test that writes rows on a database older than 0077 uses
  these, and a test that runs them after 0077 shows that 1.0 still works on it.
  desktop-sessions-migration.test.ts holds the two lists to 0076's snapshot.
*/

/** users' columns in 1.0, in its schema's order. */
export const V1_USER_COLUMNS = [
  "id",
  "username",
  "display_name",
  "password_hash",
  "role",
  "draft_lead",
  "player_id",
  "is_active",
  "must_change_password",
  "temporary_password_expires_at",
  "setup_completed_at",
  "setup_progress",
  "last_login_at",
  "permission_preset_id",
  "custom_capabilities",
  "access_groups",
  "is_admin",
  "avatar_version",
  "created_at",
  "updated_at",
] as const;

/** sessions' columns in 1.0, in its schema's order. */
export const V1_SESSION_COLUMNS = ["id", "user_id", "token_hash", "remember", "user_agent", "created_at", "last_seen_at", "expires_at"] as const;

type UserColumn = (typeof V1_USER_COLUMNS)[number];
type Value = string | number | boolean | Date | null | SQL;
type Row = Record<string, unknown>;

const rowsOf = (result: unknown): Row[] => (result as { rows?: Row[] }).rows ?? (result as Row[]);
const columns = (names: readonly string[]) => sql.join(names.map((name) => sql.identifier(name)), sql`, `);
const value = (v: Value) => (v instanceof Date ? sql`${v.toISOString()}::timestamptz` : v !== null && typeof v === "object" ? v : sql`${v}`);
/** A jsonb value as 1.0 writes one (its JSON text, as a parameter). */
export const jsonb = (v: unknown): SQL => sql`${JSON.stringify(v)}::jsonb`;

/** 1.0's insert of an account (createUser and its seeds): every column named, `default` for each not given. */
export async function insertUserAsV1(db: Db, values: Partial<Record<UserColumn, Value>> & { username: string; display_name: string }): Promise<{ id: string; playerId: string | null }> {
  const given = V1_USER_COLUMNS.map((name) => (name in values ? value(values[name] as Value) : sql`default`));
  const [row] = rowsOf(await db.execute(sql`insert into "users" (${columns(V1_USER_COLUMNS)}) values (${sql.join(given, sql`, `)}) returning ${columns(V1_USER_COLUMNS)}`));
  return { id: String(row!.id), playerId: row!.player_id === null ? null : String(row!.player_id) };
}

/** 1.0's whole-row read of an account (findUserByUsername's select(), getUser's users part), by id. */
export async function selectUserAsV1(db: Db, id: string): Promise<Row | null> {
  return rowsOf(await db.execute(sql`select ${columns(V1_USER_COLUMNS)} from "users" where "users"."id" = ${id}`))[0] ?? null;
}

/** 1.0's updateUser: the patch and updated_at. */
export async function updateUserAsV1(db: Db, id: string, patch: Partial<Record<UserColumn, Value>>): Promise<void> {
  const sets = Object.entries({ ...patch, updated_at: new Date() }).map(([name, v]) => sql`${sql.identifier(name)} = ${value(v as Value)}`);
  await db.execute(sql`update "users" set ${sql.join(sets, sql`, `)} where "users"."id" = ${id}`);
}

/** 1.0's createSession: a web token ("s1."), its hash stored, every column named. */
export async function insertSessionAsV1(db: Db, userId: string, now: Date = new Date()): Promise<{ token: string }> {
  const token = `${SESSION_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  const expires = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const given = [sql`default`, value(userId), value(hashSessionToken(token)), value(false), value(""), value(now), value(now), value(expires)];
  await db.execute(sql`insert into "sessions" (${columns(V1_SESSION_COLUMNS)}) values (${sql.join(given, sql`, `)})`);
  return { token };
}

/** 1.0's findSession: its four columns, by the token's hash, live and within the 24 hours. */
export async function findSessionAsV1(db: Db, token: string, now: Date = new Date()): Promise<{ id: string; userId: string } | null> {
  const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const [row] = rowsOf(
    await db.execute(
      sql`select "id", "user_id", "expires_at", "last_seen_at" from "sessions" where ("sessions"."token_hash" = ${hashSessionToken(token)} and "sessions"."expires_at" > ${now.toISOString()}::timestamptz and "sessions"."created_at" > ${cutoff.toISOString()}::timestamptz)`,
    ),
  );
  return row ? { id: String(row.id), userId: String(row.user_id) } : null;
}

/** 1.0's touch of a session it found (at most once per interval). */
export async function touchSessionAsV1(db: Db, id: string, now: Date = new Date()): Promise<void> {
  await db.execute(sql`update "sessions" set "last_seen_at" = ${now.toISOString()}::timestamptz where "sessions"."id" = ${id}`);
}

/** 1.0's revokeSession: its sign-out. */
export async function revokeSessionAsV1(db: Db, token: string): Promise<void> {
  await db.execute(sql`delete from "sessions" where "sessions"."token_hash" = ${hashSessionToken(token)}`);
}

/** 1.0's deleteAccount, its statements on these tables: every session of the account, then the account, in one transaction. */
export async function deleteAccountAsV1(db: Db, userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`delete from "sessions" where "sessions"."user_id" = ${userId} returning "id"`);
    await tx.execute(sql`delete from "users" where "users"."id" = ${userId}`);
  });
}
