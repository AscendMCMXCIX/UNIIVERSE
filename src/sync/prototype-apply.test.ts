import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { createDb, type DbHandle } from "@/server/db/create";
import { applyChanges, applySnapshotPage, heldScope, NOTHING_HELD, scopeGrowth } from "./prototype-apply";
import type { PrototypeScopeView as ScopeView } from "./prototype-protocol";

/*
  heldScope: what the copy holds in full once it is narrowed to the next scope. The client saves it
  before it narrows the copy (client.ts), so anything that leaves and returns around a sync that
  stops is read again in full (tests/db/sync-protocol.test.ts runs those cases end to end).
*/

const scope = (fields: Partial<ScopeView>): ScopeView => ({ self: "p1", admin: false, rights: ["view-team"], profile: ["p1", "p2"], stats: ["p1", "p2"], accounts: ["a1", "a2"], digest: "d1", ...fields });

describe("heldScope", () => {
  it("is the saved scope itself when the next takes nothing from it", () => {
    const held = scope({});
    expect(heldScope(held, held)).toBe(held);
    expect(heldScope(held, scope({ profile: ["p1", "p2", "p3"], accounts: ["a1", "a2", "a3"], rights: ["view-team", "manage-lineup"], admin: true, digest: "d2" }))).toBe(held);
  });

  it("keeps only what both scopes hold", () => {
    const held = scope({});
    expect(heldScope(held, scope({ profile: ["p1"], stats: ["p1"], accounts: ["a1"], rights: [], digest: "d2" }))).toEqual({ self: "p1", admin: false, rights: [], profile: ["p1"], stats: ["p1"], accounts: ["a1"], digest: "" });
    expect(heldScope(scope({ admin: true }), scope({ admin: false, digest: "d2" })).admin).toBe(false);
  });

  it("keeps the viewer's own player only while it is unchanged", () => {
    expect(heldScope(scope({}), scope({ self: null, digest: "d2" })).self).toBeNull();
    expect(heldScope(scope({}), scope({ self: "p2", digest: "d2" })).self).toBeNull();
  });

  it("makes the next pull read again whatever left: a player, their statistics, a right, the viewer's own rows", () => {
    const held = scope({});
    const away = heldScope(held, scope({ self: null, rights: [], profile: ["p1"], stats: [], accounts: [], digest: "d2" }));
    const growth = scopeGrowth(away, held);
    const owners = Object.fromEntries(growth.owners.map((g) => [g.table, g.owners.sort()]));
    expect(owners.players).toEqual(["p1", "p2"]);
    expect(owners.riot_accounts).toEqual(["p1", "p2"]);
    expect(owners.account_matches).toEqual(["a1", "a2"]);
    expect(growth.tables).toContain("lineups");
  });

  it("holds nothing that depends on the viewer when nothing is held", () => {
    const growth = scopeGrowth(NOTHING_HELD, scope({}));
    expect(growth.tables).toContain("lineups");
    expect(growth.tables).not.toContain("champions");
    expect(growth.owners.find((g) => g.table === "players")?.owners.sort()).toEqual(["p1", "p2"]);
  });
});

/*
  What the copy stores of the rows a server sends: never a column the catalogue omits (ADR 0019's
  D4 #3), even from a server built with an older catalogue that still sends it. The copy's column
  keeps its schema default on a new row and is left as it was on an existing one. A copy here is
  PGlite in memory at the web's schema, as tests/db/sync-protocol.test.ts makes one. The values sent
  are random per run, and looked for in every column of the table afterwards.
*/
describe("writing a server's rows into the copy", () => {
  let copy: DbHandle;
  const rowsOf = <T,>(result: unknown): T[] => ((result as { rows?: T[] }).rows ?? (result as T[])) as T[];
  /** The rows of a table, as JSON text, that hold the value anywhere. */
  const holding = async (table: string, value: string) => rowsOf<{ n: number }>(await copy.db.execute(sql`SELECT count(*)::int AS n FROM ${sql.raw(`"${table}"`)} t WHERE strpos(to_jsonb(t)::text, ${value}) > 0`))[0]!.n;

  beforeAll(async () => {
    copy = await createDb({ mode: "pglite-memory" });
  });
  afterAll(async () => {
    await copy?.close();
  });

  it("stores a profile's row without the notes a server sent with it: a snapshot's new row keeps the default, a pull's update leaves it", async () => {
    const marker = `notes-${randomBytes(12).toString("hex")}`;
    const id = randomUUID();
    const team = randomUUID();
    const cols = ["id", "team_id", "display_name", "notes"];
    const read = async () => rowsOf<{ display_name: string; notes: string }>(await copy.db.execute(sql`SELECT display_name, notes FROM players WHERE id = ${id}`));

    expect(await applySnapshotPage(copy.db, { t: "players", cols, rows: [[id, team, "Sent with notes", marker]], next: null, digest: "an older server" })).toBe(1);
    expect(await read()).toEqual([{ display_name: "Sent with notes", notes: "" }]);

    expect(await applyChanges(copy.db, [{ t: "players", cols, rows: [[id, team, "Changed with notes", `${marker} again`]], del: [] }])).toEqual({ upserted: 1, deleted: 0 });
    expect(await read()).toEqual([{ display_name: "Changed with notes", notes: "" }]);
    expect(await holding("players", marker)).toBe(0);
  });

  it("stores no other omitted column either: an account's password hash sent by a server stays out of the copy", async () => {
    const hash = `hash-${randomBytes(12).toString("hex")}`;
    const id = randomUUID();
    const cols = ["id", "username", "display_name", "password_hash"];
    expect(await applySnapshotPage(copy.db, { t: "users", cols, rows: [[id, `member-${randomBytes(4).toString("hex")}`, "A member", hash]], next: null, digest: "an older server" })).toBe(1);
    await applyChanges(copy.db, [{ t: "users", cols, rows: [[id, `member-${randomBytes(4).toString("hex")}`, "A member, renamed", `${hash} again`]], del: [] }]);
    expect(rowsOf(await copy.db.execute(sql`SELECT display_name, password_hash FROM users WHERE id = ${id}`))).toEqual([{ display_name: "A member, renamed", password_hash: null }]);
    expect(await holding("users", hash)).toBe(0);
  });
});
