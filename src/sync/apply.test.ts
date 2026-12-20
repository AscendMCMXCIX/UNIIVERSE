import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { createDb, type DbHandle } from "@/server/db/create";
import type { Db } from "@/server/db/types";
import { applyPull, applySnapshotPage, copyWrite, copyWriteOpen, emptyCopy, narrow, NESTED_WRITE, NO_DROP, NO_GUARD, verifyCopy, WriteRefused, type CopyRules, type WriteGuard, type WriteTarget } from "./apply";
import type { ScopeView } from "./protocol";
import { newState, prepareSyncSchema, readState, rowsOf, type SyncStateV2 } from "./state";

/*
  The copy's write paths (PLAN-phase9 9s; client.md 3.3 and §4). A copy here is PGlite in memory at
  the web's schema, with the sync's own schema prepared. The values sent are random per run.
*/

const ORIGIN = "https://sync.invalid";
const team = randomUUID();

const scopeOf = (players: string[]): ScopeView => ({
  userId: "00000000-0000-4000-8000-000000000001",
  self: null,
  admin: false,
  rights: [],
  roster: players,
  kept: [],
  directory: [],
  stats: [],
  coPlayers: [],
  linked: [],
  accounts: [],
  coAccounts: [],
  digest: randomBytes(16).toString("base64url").slice(0, 22),
});

/** The rules here: the players in the roster stay; every other table is left as written. */
const rules: CopyRules = {
  async enforce(tx, held, tables) {
    if (tables !== "all" && !tables.includes("players")) return;
    const ids = held.scope?.roster ?? [];
    await tx.execute(sql`DELETE FROM players WHERE id NOT IN (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)::uuid)`);
  },
};

describe("the copy's write paths", () => {
  let copy: DbHandle;
  let target: WriteTarget;
  const base = (): SyncStateV2 => newState({ schemaLevel: "1:test", serverOrigin: ORIGIN, copyId: null });
  const count = async (table: string) => rowsOf<{ n: number }>(await copy.db.execute(sql.raw(`SELECT count(*)::int AS n FROM "${table}"`)))[0]!.n;
  /** The rows of a table, as JSON text, that hold the value anywhere. */
  const holding = async (table: string, value: string) =>
    rowsOf<{ n: number }>(await copy.db.execute(sql`SELECT count(*)::int AS n FROM ${sql.raw(`"${table}"`)} t WHERE strpos(to_jsonb(t)::text, ${value}) > 0`))[0]!.n;

  beforeAll(async () => {
    copy = await createDb({ mode: "pglite-memory" });
    await prepareSyncSchema(copy.db);
    target = { db: copy.db, guard: NO_GUARD, rules };
  });
  afterAll(async () => {
    await copy?.close();
  });
  beforeEach(async () => {
    await emptyCopy(target, base());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("narrows (W5), verifies (W5) and empties (W6) the copy without sending any request (P5)", async () => {
    const sent = vi.fn(async () => {
      throw new Error("no request");
    });
    vi.stubGlobal("fetch", sent);
    const [kept, dropped] = [randomUUID(), randomUUID()];
    const scope = scopeOf([kept, dropped]);
    const written = await applyPull(target, [true], { state: { ...base(), scope }, changes: [{ t: "players", cols: ["id", "team_id", "display_name"], rows: [[kept, team, "Kept"], [dropped, team, "Dropped"]], del: [] }], scope, narrow: false, drop: NO_DROP, refill: [], emptied: [] });
    const narrower = scopeOf([kept]);
    const narrowed = await narrow(target, { state: { ...written, scope: narrower }, scope: narrower, tables: "all", drop: { games: [], ranks: [], all: true } });
    expect(await count("players")).toBe(1);
    expect((await verifyCopy(target, narrowed)).stale).toEqual([]);
    await emptyCopy(target, base());
    expect(await count("players")).toBe(0);
    expect(sent).not.toHaveBeenCalled();
  });

  it("stores a profile's row without the notes a server sent with it: a snapshot's new row keeps the default, a pull's update leaves it (W2, W1)", async () => {
    const marker = `notes-${randomBytes(12).toString("hex")}`;
    const id = randomUUID();
    const scope = scopeOf([id]);
    const cols = ["id", "team_id", "display_name", "notes"];
    const read = async () => rowsOf<{ display_name: string; notes: string }>(await copy.db.execute(sql`SELECT display_name, notes FROM players WHERE id = ${id}`));
    const paged = await applySnapshotPage(target, [true], { state: { ...base(), scope }, table: "players", rows: { cols, rows: [[id, team, "Sent with notes", marker]] }, scope, analyze: true });
    expect(await read()).toEqual([{ display_name: "Sent with notes", notes: "" }]);
    await applyPull(target, [true], { state: paged, changes: [{ t: "players", cols, rows: [[id, team, "Changed with notes", `${marker} again`]], del: [] }], scope, narrow: false, drop: NO_DROP, refill: [], emptied: [] });
    expect(await read()).toEqual([{ display_name: "Changed with notes", notes: "" }]);
    expect(await holding("players", marker)).toBe(0);
  });

  it("stores no other omitted column either: an account's password hash sent by a server stays out of the copy (W2, W1)", async () => {
    const hash = `hash-${randomBytes(12).toString("hex")}`;
    const id = randomUUID();
    const cols = ["id", "username", "display_name", "password_hash"];
    const paged = await applySnapshotPage(target, [true], { state: base(), table: "users", rows: { cols, rows: [[id, `member-${randomBytes(4).toString("hex")}`, "A member", hash]] }, scope: null, analyze: false });
    await applyPull(target, [true], { state: paged, changes: [{ t: "users", cols, rows: [[id, `member-${randomBytes(4).toString("hex")}`, "A member, renamed", `${hash} again`]], del: [] }], scope: null, narrow: false, drop: NO_DROP, refill: [], emptied: [] });
    expect(rowsOf(await copy.db.execute(sql`SELECT display_name, password_hash FROM users WHERE id = ${id}`))).toEqual([{ display_name: "A member, renamed", password_hash: null }]);
    expect(await holding("users", hash)).toBe(0);
  });

  it("removes a stale local row whose unique value an arriving row holds, so its own change can follow (W1)", async () => {
    const [stale, arriving, player] = [randomUUID(), randomUUID(), randomUUID()];
    const puuid = `~1.${randomBytes(8).toString("hex")}`;
    const cols = ["id", "player_id", "owner_type", "game_name", "tag_line", "platform", "puuid"];
    const row = (id: string) => [id, player, "player", `N${randomBytes(4).toString("hex")}`, "EUW", "euw1", puuid];
    const first = await applyPull(target, [true], { state: base(), changes: [{ t: "riot_accounts", cols, rows: [row(stale)], del: [] }], scope: null, narrow: false, drop: NO_DROP, refill: [], emptied: [] });
    await applyPull(target, [true], { state: first, changes: [{ t: "riot_accounts", cols, rows: [row(arriving)], del: [] }], scope: null, narrow: false, drop: NO_DROP, refill: [], emptied: [] });
    expect(rowsOf<{ id: string }>(await copy.db.execute(sql`SELECT id FROM riot_accounts WHERE puuid = ${puuid}`)).map((r) => r.id)).toEqual([arriving]);
  });

  it("opens no transaction when the guard refuses at BEGIN, and rolls the rows back when it refuses at COMMIT", async () => {
    const id = randomUUID();
    const scope = scopeOf([id]);
    const write = (guard: WriteGuard) =>
      applyPull({ ...target, guard }, [false], { state: { ...base(), scope }, changes: [{ t: "players", cols: ["id", "team_id", "display_name"], rows: [[id, team, "Refused"]], del: [] }], scope, narrow: false, drop: NO_DROP, refill: [], emptied: [] });
    const before = await readState(copy.db);
    let opened = false;
    const atBegin: WriteGuard = {
      async begin(path) {
        throw new WriteRefused(path, "unmarked");
      },
      async commit() {
        opened = true;
      },
    };
    await expect(write(atBegin)).rejects.toMatchObject({ name: "WriteRefused", path: "W1", why: "unmarked" });
    expect(opened).toBe(false);
    expect(copyWriteOpen()).toBe(false);
    const atCommit: WriteGuard = {
      async begin() {},
      async commit(path) {
        throw new WriteRefused(path, "latched");
      },
    };
    await expect(write(atCommit)).rejects.toMatchObject({ why: "latched" });
    expect(copyWriteOpen()).toBe(false);
    expect(await count("players")).toBe(0);
    expect(await readState(copy.db)).toEqual(before);
  });

  it("runs a path only as a transaction of its own, and says so while one is open", async () => {
    let inside: boolean | undefined;
    await copyWrite(copy.db, "W5", NO_GUARD, [], async (tx: Db) => {
      inside = copyWriteOpen();
      await tx.execute(sql`SELECT 1`);
    });
    expect(inside).toBe(true);
    expect(copyWriteOpen()).toBe(false);
    await expect(copy.db.transaction(async (tx) => copyWrite(tx as unknown as Db, "W5", NO_GUARD, [], async () => undefined))).rejects.toThrow(NESTED_WRITE);
  });
});
