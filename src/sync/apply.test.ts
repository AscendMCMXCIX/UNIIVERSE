import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { createDb, type DbHandle } from "@/server/db/create";
import type { Db } from "@/server/db/types";
import {
  applyPull,
  applySnapshotPage,
  CATALOGUE_COPY_RULES,
  copyWrite,
  copyWriteOpen,
  emptyCopy,
  narrow,
  NESTED_WRITE,
  NO_DROP,
  NO_GUARD,
  verifyCopy,
  WriteRefused,
  type CopyRules,
  type WriteGuard,
  type WriteTarget,
} from "./apply";
import { MULTIKILL_RATES_KEY } from "./catalogue";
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

  /** The statements a path runs inside its transaction, in order, with the rows each returned. */
  function traced(): { db: Db; log: Array<{ sql: string; rows: number }> } {
    const log: Array<{ sql: string; rows: number }> = [];
    const dialect = (copy.db as unknown as { dialect: { sqlToQuery(q: unknown): { sql: string } } }).dialect;
    const inside = (tx: object): object =>
      new Proxy(tx, {
        get(t, key, receiver) {
          const value = Reflect.get(t, key, receiver);
          if (key !== "execute") return typeof value === "function" ? value.bind(t) : value;
          return async (q: unknown) => {
            const result = await (value as (q: unknown) => Promise<unknown>).call(t, q);
            log.push({ sql: dialect.sqlToQuery(q).sql, rows: rowsOf(result).length });
            return result;
          };
        },
      });
    const db = new Proxy(copy.db, {
      get(t, key, receiver) {
        const value = Reflect.get(t, key, receiver);
        if (key === "transaction") return (run: (tx: object) => unknown, ...rest: unknown[]) => (value as (r: (tx: object) => unknown, ...a: unknown[]) => unknown).call(t, (tx: object) => run(inside(tx)), ...rest);
        return typeof value === "function" ? value.bind(t) : value;
      },
    });
    return { db: db as Db, log };
  }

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
    const [id, player] = [randomUUID(), randomUUID()];
    // The viewer's own account: the one whose name the catalogue lets it hold.
    const scope: ScopeView = { ...scopeOf([player]), self: player };
    const cols = ["id", "player_id", "username", "display_name", "password_hash"];
    const paged = await applySnapshotPage(target, [true], { state: { ...base(), scope }, table: "users", rows: { cols, rows: [[id, player, `member-${randomBytes(4).toString("hex")}`, "A member", hash]] }, scope, analyze: false });
    await applyPull(target, [true], { state: paged, changes: [{ t: "users", cols, rows: [[id, player, `member-${randomBytes(4).toString("hex")}`, "A member, renamed", `${hash} again`]], del: [] }], scope, narrow: false, drop: NO_DROP, refill: [], emptied: [] });
    expect(rowsOf(await copy.db.execute(sql`SELECT display_name, password_hash FROM users WHERE id = ${id}`))).toEqual([{ display_name: "A member, renamed", password_hash: null }]);
    expect(await holding("users", hash)).toBe(0);
  });

  it("stores a value the held scope withholds as its fallback, whatever the server sends (W2, W1; catalogue §3.3)", async () => {
    const [id, player] = [randomUUID(), randomUUID()];
    const name = `name-${randomBytes(12).toString("hex")}`;
    // A teammate's account: the viewer may hold the row, not the name, username or role on it.
    const scope = scopeOf([player]);
    const cols = ["id", "player_id", "username", "display_name", "role"];
    const paged = await applySnapshotPage(target, [true], { state: { ...base(), scope }, table: "users", rows: { cols, rows: [[id, player, name, name, "owner"]] }, scope, analyze: false });
    expect(rowsOf(await copy.db.execute(sql`SELECT username, display_name, role FROM users WHERE id = ${id}`))).toEqual([{ username: `@${id}`, display_name: "", role: "player" }]);
    await applyPull(target, [true], { state: paged, changes: [{ t: "users", cols, rows: [[id, player, `${name}-2`, `${name}-2`, "owner"]], del: [] }], scope, narrow: false, drop: NO_DROP, refill: [], emptied: [] });
    expect(await holding("users", name)).toBe(0);
  });

  it("removes a stale local row whose unique value an arriving row holds, so its own change can follow (W1)", async () => {
    const [stale, arriving, player] = [randomUUID(), randomUUID(), randomUUID()];
    const puuid = `~1.${randomBytes(16).toString("base64url").slice(0, 22)}`;
    const cols = ["id", "player_id", "owner_type", "game_name", "tag_line", "platform", "puuid"];
    const row = (id: string) => [id, player, "player", `N${randomBytes(4).toString("hex")}`, "EUW", "euw1", puuid];
    const first = await applyPull(target, [true], { state: base(), changes: [{ t: "riot_accounts", cols, rows: [row(stale)], del: [] }], scope: null, narrow: false, drop: NO_DROP, refill: [], emptied: [] });
    await applyPull(target, [true], { state: first, changes: [{ t: "riot_accounts", cols, rows: [row(arriving)], del: [] }], scope: null, narrow: false, drop: NO_DROP, refill: [], emptied: [] });
    expect(rowsOf<{ id: string }>(await copy.db.execute(sql`SELECT id FROM riot_accounts WHERE puuid = ${puuid}`)).map((r) => r.id)).toEqual([arriving]);
  });

  it("when St shrinks, W5 reduces the held multikill row in place: one row, read, reduced and written back in W5's transaction (catalogue 3.4's member paragraph)", async () => {
    const [kept, left, outside] = [randomUUID(), randomUUID(), randomUUID()];
    const holder = (stats: string[]): ScopeView => ({ ...scopeOf([kept, left]), rights: ["view-teammate-stats"], stats });
    const share = () => ({ share: randomBytes(1)[0]! / 256 });
    const pool = { [randomBytes(4).toString("hex")]: share() };
    const value = {
      seasons: { "2026": { computedAt: new Date().toISOString(), rows: pool, own: { [kept]: share(), [left]: share(), [outside]: share() }, matches: { [kept]: 3, [left]: 1 } } },
      clearedAt: new Date().toISOString(),
      generation: 2,
    };
    const branding = { name: `brand-${randomBytes(6).toString("hex")}` };
    const catalogue: WriteTarget = { ...target, rules: CATALOGUE_COPY_RULES };
    const wide = holder([kept, left]);
    const sent = [
      [MULTIKILL_RATES_KEY, value, new Date().toISOString()],
      ["branding", branding, new Date().toISOString()],
    ];
    const written = await applyPull(catalogue, [true], { state: { ...base(), scope: wide }, changes: [{ t: "app_settings", cols: ["key", "value", "updated_at"], rows: sent, del: [] }], scope: wide, narrow: false, drop: NO_DROP, refill: [], emptied: [] });
    type Rates = { seasons: Record<string, { own: Record<string, unknown>; rows: unknown; matches?: unknown }>; clearedAt?: unknown; generation?: unknown };
    const rates = async () => rowsOf<{ value: Rates; at: number | string }>(await copy.db.execute(sql`SELECT value, extract(epoch FROM updated_at)::float8 AS at FROM app_settings WHERE key = ${MULTIKILL_RATES_KEY}`))[0]!;
    // As written for the wider St: `own` within St, no match counts, no erasure marks, the epoch.
    const before = await rates();
    expect(Object.keys(before.value.seasons["2026"]!.own).sort()).toEqual([kept, left].sort());
    expect([before.value.clearedAt, before.value.generation, before.value.seasons["2026"]!.matches, Number(before.at)]).toEqual([undefined, undefined, undefined, 0]);
    // St shrinks: W5 reads that row alone, reduces it and writes it back, before its state.
    const narrower = holder([kept]);
    const { db: tracedDb, log } = traced();
    await narrow({ ...catalogue, db: tracedDb }, { state: { ...written, scope: narrower }, scope: narrower, tables: "all", drop: NO_DROP });
    const onSettings = log.filter((l) => l.sql.includes('public."app_settings"'));
    expect(onSettings.filter((l) => /^select /i.test(l.sql)).map((l) => l.rows)).toEqual([1]);
    const writes = onSettings.filter((l) => /^update /i.test(l.sql));
    expect(writes).toHaveLength(1);
    expect(log.indexOf(writes[0]!)).toBeLessThan(log.length - 1);
    expect(log.at(-1)!.sql).toMatch(/^INSERT INTO desktop\.sync_state/);
    const after = await rates();
    expect(Object.keys(after.value.seasons["2026"]!.own)).toEqual([kept]);
    expect(after.value.seasons["2026"]!.rows).toEqual(pool);
    expect(Number(after.at)).toBe(0);
    expect(rowsOf(await copy.db.execute(sql`SELECT value FROM app_settings WHERE key = 'branding'`))).toEqual([{ value: branding }]);
    // Run again with the same St, it changes nothing.
    await narrow(catalogue, { state: { ...written, scope: narrower }, scope: narrower, tables: ["app_settings"], drop: NO_DROP });
    expect(await rates()).toEqual(after);
  });

  it("when a member leaves R for C, W5 keeps the row and blanks in place what only the profile sets give (catalogue §3.3; rules.ts columnEnforcement)", async () => {
    const player = randomUUID();
    const catalogue: WriteTarget = { ...target, rules: CATALOGUE_COPY_RULES };
    const member = scopeOf([player]);
    const cols = ["id", "team_id", "display_name", "primary_role", "additional_roles", "sort_order"];
    const written = await applyPull(catalogue, [true], { state: { ...base(), scope: member }, changes: [{ t: "players", cols, rows: [[player, team, "Name", "MID", ["TOP"], 3]], del: [] }], scope: member, narrow: false, drop: NO_DROP, refill: [], emptied: [] });
    const held = async () => rowsOf(await copy.db.execute(sql`SELECT display_name, primary_role, additional_roles, sort_order FROM players WHERE id = ${player}`));
    expect(await held()).toEqual([{ display_name: "Name", primary_role: "MID", additional_roles: ["TOP"], sort_order: 3 }]);
    // Seen now only in a held game's account: C keeps the row, with each profile column at its fallback.
    const coPlayer: ScopeView = { ...scopeOf([]), coPlayers: [player] };
    await narrow(catalogue, { state: { ...written, scope: coPlayer }, scope: coPlayer, tables: "all", drop: NO_DROP });
    expect(await held()).toEqual([{ display_name: "Name", primary_role: null, additional_roles: [], sort_order: 0 }]);
  });

  it("re-enforces with a table the tables whose rows its rows decide: a new current lineup drops the old one's slots (W1; enforcedTables)", async () => {
    const [player, old, next] = [randomUUID(), randomUUID(), randomUUID()];
    const catalogue: WriteTarget = { ...target, rules: CATALOGUE_COPY_RULES };
    const scope: ScopeView = { ...scopeOf([player]), rights: ["view-team"] };
    const lineup = (id: string, current: boolean) => [id, team, "Lineup", current];
    const LINEUP_COLS = ["id", "team_id", "name", "is_current"];
    const first = await applyPull(catalogue, [true], {
      state: { ...base(), scope },
      changes: [
        { t: "lineups", cols: LINEUP_COLS, rows: [lineup(old, true)], del: [] },
        { t: "lineup_slots", cols: ["lineup_id", "role", "player_id"], rows: [[old, "TOP", player]], del: [] },
      ],
      scope,
      narrow: false,
      drop: NO_DROP,
      refill: [],
      emptied: [],
    });
    expect(await count("lineup_slots")).toBe(1);
    // Only lineups changed: the old lineup stopped being current, and its slots are no longer the current lineup's.
    await applyPull(catalogue, [true], { state: first, changes: [{ t: "lineups", cols: LINEUP_COLS, rows: [lineup(old, false), lineup(next, true)], del: [] }], scope, narrow: false, drop: NO_DROP, refill: [], emptied: [] });
    expect(rowsOf(await copy.db.execute(sql`SELECT id FROM lineups`))).toEqual([{ id: next }]);
    expect(await count("lineup_slots")).toBe(0);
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
