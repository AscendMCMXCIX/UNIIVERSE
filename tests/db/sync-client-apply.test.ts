import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";
import type { Db } from "@/server/db/types";
import { installCapture } from "@/server/sync/capture";
import {
  applyPull,
  applySnapshotPage,
  copyWrite,
  copyWriteOpen,
  emptyCopy,
  narrow,
  NO_DROP,
  NO_GUARD,
  storeOnDemand,
  swapRefill,
  verifyCopy,
  WriteRefused,
  type WriteGuard,
  type WritePath,
  type WriteTarget,
} from "@/sync/apply";
import { CATALOGUE_RULES, catalogueDigests, MIN_LIMIT, PULL_LIMIT, pageScopeTag, runSync, type RunCopy, type RunnerRules, type RunOptions, type ScopeGrowth, type SyncPort } from "@/sync/client";
import { MULTIKILL_RATES_KEY, REPLICATED } from "@/sync/catalogue";
import { tableDigest } from "@/sync/digest";
import {
  encodeCursor,
  SYNC_PROTOCOL,
  type PullAnswer,
  type PullRequest,
  type ScopeView,
  type SnapshotAnswer,
  type SnapshotRequest,
  type StartAnswer,
  type StartRequest,
  type TableRows,
} from "@/sync/protocol";
import { newState, prepareSyncSchema, readState, rowsOf, SYNC_WRITTEN, type SyncStateV2 } from "@/sync/state";

/*
  The client's write paths and its runner core against a migrated copy (PLAN-phase9 9s; client.md
  3.3, 3.4 and 3.11; catalogue-privacy.md §3.7 and §3.8), on PGlite in memory or a throw-away
  PostgreSQL database:

  - each path is one transaction, the state its last statement, and nothing runs outside it
    (mutants 8 and 17); a failure injected between the rows and the state rolls both back (P7);
  - F2: caughtUpAt stays unset while a growth read or a refill is left (mutant 3);
  - F3: a full sync empties the copy first (W6) when it holds rows or a state;
  - F4: a refill fetches every page first, then swaps them in one commit (W3); a table the server's
    answer omits is emptied in place and treated as complete;
  - `applied` only for a pull with nothing more (mutant 4); verification before any other write of
    a copy on disk (mutant 16); the resync breaker; halving; a resumed full sync;
  - K5: a write path's retention deletes add no sync_log row.

  - P1 (client.md §4): every path passes each row through redactRow and ends with the catalogue's
    enforce; W4 stores a game whole or not at all; the catalogue's growth reads read the multikill
    rates' row again when St grows; a value stored before its reduction existed is reduced by the
    refill its digest change starts; the client's digests come from the copy's migrated columns.

  The server here is a stand-in that answers protocol 2's three requests from rows it holds (its
  scope already applied). Its tablesDigest is its window tag and a hash in an encoding of its own,
  so a client can only send back what it was given; it answers `unchanged` only as server.md §3.4
  says, and with the certification account's tag check (§11.5) when a test asks for it. The rules
  are the test's own, except where a test names the catalogue's (CATALOGUE_RULES). Every value is
  random per run; nothing is printed.
*/

const DAY = 24 * 60 * 60 * 1000;
const ORIGIN = "https://sync.invalid";
const SCHEMA = Object.freeze({ idx: 77, tag: "client_core_test" });
const PLAYER_COLS = ["id", "team_id", "display_name"];
const ACCOUNT_COLS = ["id", "player_id", "owner_type", "game_name", "tag_line", "platform"];
const MATCH_COLS = ["account_id", "match_id", "game_creation"];
const RANK_COLS = ["puuid", "tier", "observed_at", "source"];
const PACE = Object.freeze({ min: 10, idle: 60 });
const KNOWN = Object.freeze({ session: "s", facts: "f", shell: "h" });
const SHELL = Object.freeze({ patch: null, staticUpdatedAt: null, warnings: [] as string[] });
/** The column a growth read's `owners` narrows each table by. */
const OWNER_COLUMN: Readonly<Record<string, number>> = Object.freeze({ players: 0, riot_accounts: 1, account_matches: 0 });

const GAME_COLS = ["match_id", "game_creation", "game_duration", "teams", "participants"];
const TIMELINE_COLS = ["match_id", "participants", "frames"];

const digest = () => randomBytes(16).toString("base64url").slice(0, 22);
/** A window tag (server.md §11.4): 6 base64url characters. */
const windowTag = () => randomBytes(6).toString("base64url").slice(0, 6);
const TAG = /^[A-Za-z0-9_-]{6}$/;
/** A value of a stand-in's form (src/server/sync/stand-in.ts): "~1." and 22 base64url characters. */
const standIn = () => `~1.${randomBytes(16).toString("base64url").slice(0, 22)}`;
const marker = () => `m${randomBytes(10).toString("hex")}`;
const gameId = () => `EUW1_${randomBytes(5).toString("hex")}`;
const cursorAt = (xid: number) => encodeCursor({ xid: BigInt(xid), id: 0n, e8: "AAAAAAAA", u8: "BBBBBBBB" });

function scopeOf(players: string[], accounts: string[], scopeDigest = digest()): ScopeView {
  return {
    userId: "00000000-0000-4000-8000-000000000001",
    self: null,
    admin: false,
    rights: [],
    roster: players,
    kept: [],
    directory: [],
    stats: [],
    coPlayers: [],
    linked: accounts,
    accounts,
    coAccounts: [],
    digest: scopeDigest,
  };
}

/** The test's rules: players in the roster, accounts in the linked set, their games within retention. */
function rulesWith(client: Record<string, string>): RunnerRules {
  return {
    async enforce(tx, held, tables) {
      const on = (t: string) => tables === "all" || tables.includes(t);
      const players = held.scope ? held.scope.roster : [];
      const accounts = held.scope ? held.scope.linked : [];
      const list = (ids: string[]) => sql`(SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)::uuid)`;
      if (on("players")) await tx.execute(sql`DELETE FROM players WHERE id NOT IN ${list(players)}`);
      if (on("riot_accounts")) await tx.execute(sql`DELETE FROM riot_accounts WHERE id NOT IN ${list(accounts)}`);
      if (on("account_matches") || on("riot_accounts")) {
        await tx.execute(sql`DELETE FROM account_matches WHERE account_id NOT IN ${list(accounts)}`);
        // Retention (catalogue §3.7): games older than the held window, less two days.
        if (held.heldFrom !== null) await tx.execute(sql`DELETE FROM account_matches WHERE game_creation < ${held.heldFrom - 2 * DAY}`);
      }
    },
    growth(held, next): ScopeGrowth {
      const added = (had: string[] | undefined, now: string[]) => now.filter((id) => !(had ?? []).includes(id));
      const players = added(held?.roster, next.roster);
      const accounts = added(held?.linked, next.linked);
      const owners: ScopeGrowth["owners"] = [];
      if (players.length) owners.push({ table: "players", owners: players });
      if (accounts.length) owners.push({ table: "riot_accounts", owners: players }, { table: "account_matches", owners: accounts });
      return { tables: [], owners: owners.filter((o) => o.owners.length > 0) };
    },
    async digests() {
      return { ...client };
    },
  };
}

/** The stand-in server: its rows (scope applied), digests and cursor, and a script for its pulls. */
interface Fake {
  scope: ScopeView;
  /** The digest its pages' tags are computed with: the scope's, unless a test makes it another. */
  tagDigest?: string;
  keyId: string;
  heldFrom: number;
  xid: number;
  serverTime: number;
  digests: Record<string, string>;
  data: Record<string, TableRows> & Record<"players" | "riot_accounts" | "account_matches", TableRows>;
  pageSize: number;
  pulls: Array<(body: PullRequest) => Partial<PullAnswer>>;
  /** Thrown for a snapshot request it matches. */
  fault?: (body: SnapshotRequest) => Error | null;
  /** Thrown for a pull request it matches. */
  pullFault?: (body: PullRequest) => Error | null;
  /** The window tag its tablesDigest starts with, and the salt of its own encoding. */
  tag: string;
  salt: string;
  /**
   * The certification account (server.md §11.5): a pull's tablesDigest must carry the current tag. A
   * well-formed other tag gets resync "floor", anything else 400; and no pull is ever `unchanged`.
   */
  certification?: boolean;
  /** The relay's disk mark on each kind of answer (encryption-gate §2.5): true unless a test says otherwise. */
  marked?: (kind: "start" | "snapshot" | "pull") => boolean;
}

/**
 * The stand-in server's tablesDigest: its window tag, then a hash of its tables' digests in an
 * encoding of its own (server.md §3.7 fixes none), so a client can only send back what it was given.
 */
const servedDigest = (fake: Fake): string =>
  `${fake.tag}${createHash("sha256").update(`${fake.salt}:${JSON.stringify(Object.entries(fake.digests).sort())}`).digest("base64url").slice(0, 16)}`;

describe("the client's write paths and runner core", () => {
  let handle: DbHandle;
  let db: Db;
  const team = randomUUID();
  const playerRow = (id: string, name: string) => [id, team, name];
  const accountRow = (id: string, player: string) => [id, player, "player", `N${randomBytes(4).toString("hex")}`, "EUW", "euw1"];

  beforeAll(async () => {
    handle = await testDb();
    db = handle.db;
    await prepareSyncSchema(db);
  });
  afterAll(async () => {
    await handle?.close();
  });

  /** What happened, in order: each path's begin ("W1"…), and each request ("start", "snapshot:players", "pull"). */
  let events: string[];
  /** Requests sent while a path's transaction was open: always none (client.md 3.3). */
  let sentInsideWrite: number;
  let client: Record<string, string>;
  let rules: RunnerRules;
  let target: WriteTarget;
  /** Each path's disk marks, as its guard was given them. */
  const marks: Array<[string, boolean[]]> = [];

  const guard: WriteGuard = {
    async begin(path, pathMarks) {
      events.push(path);
      marks.push([path, [...pathMarks]]);
    },
    async commit() {},
  };

  beforeEach(async () => {
    events = [];
    sentInsideWrite = 0;
    marks.length = 0;
    client = { players: "c1", riot_accounts: "c1", account_matches: "c1" };
    rules = rulesWith(client);
    target = { db, guard: NO_GUARD, rules };
    await emptyCopy(target, newState({ schemaLevel: "77:client_core_test", serverOrigin: ORIGIN, copyId: null }));
    await db.execute(sql`DELETE FROM desktop.sync_state`);
  });

  function fakeServer(players = 5): Fake {
    const ids = Array.from({ length: players }, () => randomUUID());
    const accounts = ids.map(() => randomUUID());
    const now = Date.now();
    return {
      scope: scopeOf(ids, accounts),
      keyId: "k1",
      heldFrom: now - 400 * DAY,
      xid: 1000,
      serverTime: now,
      digests: { players: digest(), riot_accounts: digest(), account_matches: digest() },
      data: {
        players: { cols: PLAYER_COLS, rows: ids.map((id, i) => playerRow(id, `Player ${i}`)) },
        riot_accounts: { cols: ACCOUNT_COLS, rows: accounts.map((a, i) => accountRow(a, ids[i]!)) },
        account_matches: { cols: MATCH_COLS, rows: accounts.map((a, i) => [a, `EUW1_${randomBytes(4).toString("hex")}`, now - (i + 1) * DAY]) },
      },
      pageSize: 2,
      pulls: [],
      tag: windowTag(),
      salt: marker(),
    };
  }

  function portOf(fake: Fake): SyncPort & { starts: StartRequest[]; snapshots: SnapshotRequest[]; pullBodies: PullRequest[] } {
    let stamp = 0;
    const reply = <A,>(kind: "start" | "snapshot" | "pull", answer: A) => ({ answer, disk: fake.marked?.(kind) ?? true, stamp: (stamp += 1) });
    const base = () => ({ ok: true as const, protocol: SYNC_PROTOCOL, serverTime: fake.serverTime, schema: { ...SCHEMA } });
    const sent = (event: string) => {
      if (copyWriteOpen()) sentInsideWrite += 1;
      events.push(event);
    };
    const starts: StartRequest[] = [];
    const snapshots: SnapshotRequest[] = [];
    const pullBodies: PullRequest[] = [];
    return {
      starts,
      snapshots,
      pullBodies,
      async start(body) {
        sent("start");
        starts.push(body);
        return reply<StartAnswer>("start", {
          ...base(),
          cursor: cursorAt(fake.xid),
          pace: PACE,
          digests: KNOWN,
          facts: {} as StartAnswer["facts"],
          shell: SHELL,
          scope: fake.scope,
          keyId: fake.keyId,
          heldFrom: fake.heldFrom,
          tablesDigest: servedDigest(fake),
          tables: { ...fake.digests },
        });
      },
      async snapshot(body) {
        sent(`snapshot:${body.table}`);
        snapshots.push(body);
        const fault = fake.fault?.(body);
        if (fault) throw fault;
        const all = fake.data[body.table]!.rows;
        const rows = body.owners ? all.filter((r) => body.owners!.includes(String(r[OWNER_COLUMN[body.table]!]))) : all;
        const from = body.after === undefined ? 0 : Number(body.after);
        const size = Math.min(fake.pageSize, body.limit ?? 1000);
        const tableDigest = fake.digests[body.table]!;
        return reply<SnapshotAnswer>("snapshot", {
          ...base(),
          table: body.table,
          rows: { cols: fake.data[body.table]!.cols, rows: rows.slice(from, from + size) },
          next: from + size < rows.length ? String(from + size) : null,
          scopeTag: await pageScopeTag(fake.tagDigest ?? fake.scope.digest, tableDigest),
          tableDigest,
        });
      },
      async pull(body) {
        sent("pull");
        pullBodies.push(body);
        const fault = fake.pullFault?.(body);
        if (fault) throw fault;
        const tablesDigest = servedDigest(fake);
        const answer = (extra: Partial<PullAnswer>) =>
          reply<PullAnswer>("pull", {
            ...base(),
            cursor: cursorAt(fake.xid),
            more: false,
            pending: false,
            pace: PACE,
            digests: KNOWN,
            keyId: fake.keyId,
            heldFrom: fake.heldFrom,
            tablesDigest,
            ...extra,
          });
        // The certification account's floor comes first: another window's tag gets the floor, no tag 400 (server.md §11.5).
        if (fake.certification && !body.tablesDigest.startsWith(fake.tag)) {
          if (!TAG.test(body.tablesDigest.slice(0, 6))) throw Object.assign(new Error("bad-request"), { status: 400 });
          return answer({ resync: "floor" });
        }
        const script = fake.pulls.shift();
        if (script) return answer(script(body));
        // server.md §3.4: `unchanged` only while the request's digests, keyId and heldFrom are the server's ("" never matches);
        // otherwise `tables` when tablesDigest differs, and the scope when its digest does.
        const same = body.tablesDigest === tablesDigest && body.scopeDigest !== "" && body.scopeDigest === fake.scope.digest && body.keyId === fake.keyId && body.heldFrom === fake.heldFrom;
        if (same && !fake.certification) return answer({ unchanged: true });
        return answer({
          ...(body.tablesDigest === tablesDigest ? {} : { tables: { ...fake.digests } }),
          ...(body.scopeDigest === fake.scope.digest ? {} : { scope: fake.scope }),
        });
      },
    };
  }

  function copyOn(store: "disk" | "memory", verified = store === "memory"): RunCopy & { verifications: number } {
    let done = verified;
    const copy = {
      store,
      db,
      guard,
      copyId: store === "disk" ? "copy-under-test" : null,
      serverOrigin: ORIGIN,
      schema: { ...SCHEMA },
      verified: () => done,
      markVerified: () => {
        done = true;
        copy.verifications += 1;
      },
      verifications: 0,
    };
    return copy;
  }

  const FIRST: RunOptions = { full: { cause: "first" } };
  const count = async (table: string) => rowsOf<{ n: number }>(await db.execute(sql.raw(`SELECT count(*)::int AS n FROM "${table}"`)))[0]!.n;
  const names = async () => rowsOf<{ display_name: string }>(await db.execute(sql`SELECT display_name FROM players ORDER BY display_name`)).map((r) => r.display_name);
  const stateNow = async () => (await readState(db)).state!;

  /** A copy synced in full with the stand-in server, then the events cleared. */
  async function synced(fake: Fake, store: "disk" | "memory" = "memory") {
    const port = portOf(fake);
    const report = await runSync(copyOn(store, true), port, rules, FIRST);
    expect(report.end).toBe("caughtUp");
    events = [];
    marks.length = 0;
    return port;
  }

  // The paths, one transaction each.

  /** The statements a path runs, by where they run: inside its transaction ("tx"), or outside any ("root"). */
  function traced(): { db: Db; log: string[] } {
    const log: string[] = [];
    const dialect = (db as unknown as { dialect: { sqlToQuery(q: unknown): { sql: string } } }).dialect;
    const text = (q: unknown) => (typeof q === "string" ? q : dialect.sqlToQuery(q).sql);
    const inside = (tx: object): object =>
      new Proxy(tx, {
        get(t, key, receiver) {
          const value = Reflect.get(t, key, receiver);
          if (key === "execute") return (q: unknown) => (log.push(`tx: ${text(q)}`), (value as (q: unknown) => unknown).call(t, q));
          if (key === "transaction") return (...args: unknown[]) => (log.push("SAVEPOINT"), (value as (...a: unknown[]) => unknown).apply(t, args));
          return typeof value === "function" ? value.bind(t) : value;
        },
      });
    const root = new Proxy(db, {
      get(t, key, receiver) {
        const value = Reflect.get(t, key, receiver);
        if (key === "transaction")
          return (run: (tx: object) => unknown, ...rest: unknown[]) => {
            log.push("BEGIN");
            return (value as (r: (tx: object) => unknown, ...a: unknown[]) => unknown).call(t, (tx: object) => run(inside(tx)), ...rest);
          };
        if (["execute", "select", "insert", "update", "delete"].includes(String(key))) return (...args: unknown[]) => (log.push(`root: ${String(key)}`), (value as (...a: unknown[]) => unknown).apply(t, args));
        return typeof value === "function" ? value.bind(t) : value;
      },
    });
    return { db: root as Db, log };
  }

  const players3 = () => [randomUUID(), randomUUID(), randomUUID()];

  /** Each path, run once against `on`, writing state `s`. */
  function pathRuns(ids: string[]): Array<[string, (on: WriteTarget, s: SyncStateV2) => Promise<unknown>]> {
    return [
      ["W1", (on, s) => applyPull(on, [true], { state: s, changes: [{ t: "players", cols: PLAYER_COLS, rows: [playerRow(ids[0]!, "W1 row")], del: [[ids[1]!]] }], scope: s.scope, narrow: false, drop: NO_DROP, refill: [], emptied: [] })],
      ["W2", (on, s) => applySnapshotPage(on, [true], { state: s, table: "players", rows: { cols: PLAYER_COLS, rows: [playerRow(ids[2]!, "W2 row")] }, scope: s.scope, analyze: true })],
      ["W3", (on, s) => swapRefill(on, [true, true], { state: s, table: "players", pages: [{ cols: PLAYER_COLS, rows: [playerRow(ids[0]!, "W3 row")] }, { cols: PLAYER_COLS, rows: [] }], scope: s.scope })],
      [
        "W4",
        (on, s) => {
          const participant = standIn();
          return storeOnDemand(on, [true], {
            state: s,
            scopeDigest: s.scope!.digest,
            tables: [
              { t: "match_details", cols: GAME_COLS, rows: [[gameId(), Date.now(), 1800, [], [{ puuid: participant }]]] },
              { t: "last_known_ranks", cols: RANK_COLS, rows: [[participant, "GOLD", new Date().toISOString(), "match lookup"]] },
            ],
          });
        },
      ],
      ["W5", (on, s) => narrow(on, { state: s, scope: { ...s.scope!, roster: ids.slice(0, 2) }, tables: "all", drop: NO_DROP })],
      ["W5 (verifyCopy)", (on, s) => verifyCopy(on, s)],
      ["W6", (on, s) => emptyCopy(on, { ...s, cursor: null, scope: null })],
    ];
  }

  /** A copy holding three players and a state that allows them. */
  async function seeded(ids: string[]): Promise<SyncStateV2> {
    const scope = scopeOf(ids, []);
    const state: SyncStateV2 = { ...newState({ schemaLevel: "77:client_core_test", serverOrigin: ORIGIN, copyId: null }), cursor: cursorAt(1), scope, heldFrom: Date.now() - 400 * DAY };
    return applyPull(target, [true], { state, changes: [{ t: "players", cols: PLAYER_COLS, rows: ids.map((id, i) => playerRow(id, `Seed ${i}`)), del: [] }], scope, narrow: false, drop: NO_DROP, refill: [], emptied: [] });
  }

  it("runs each path as one transaction of its own, the state with its fingerprints as its last statement (mutants 8 and 17)", async () => {
    const ids = players3();
    for (const [path, run] of pathRuns(ids)) {
      const s = await seeded(ids);
      const { db: tracedDb, log } = traced();
      await run({ db: tracedDb, guard: NO_GUARD, rules }, s);
      // One BEGIN, then replica mode, then only the transaction's own statements, ending with the state.
      expect({ path, begins: log.filter((l) => l === "BEGIN").length, savepoints: log.filter((l) => l === "SAVEPOINT").length, outside: log.filter((l) => l.startsWith("root:")).length }).toEqual({ path, begins: 1, savepoints: 0, outside: 0 });
      expect(log[0]).toBe("BEGIN");
      expect(log[1]).toBe("tx: SET LOCAL session_replication_role = replica");
      expect({ path, last: log.at(-1)!.startsWith("tx: INSERT INTO desktop.sync_state") }).toEqual({ path, last: true });
      // The state holds the fingerprints of the rows it was committed with.
      const held = await stateNow();
      const fp = rowsOf<{ tbl: string; fp: string; n: number | string }>(await db.execute(sql`SELECT tbl, fp::text AS fp, n FROM desktop.table_fp`));
      for (const row of fp) expect({ path, table: row.tbl, fp: held.client.fp[row.tbl] ?? ["0", 0] }).toEqual({ path, table: row.tbl, fp: [row.fp, Number(row.n)] });
    }
  });

  it("rolls the rows back with the state when a failure comes between them (P7, mutant 8)", async () => {
    const ids = players3();
    const copyNow = async () => ({
      rows: rowsOf<{ tbl: string; fp: string; n: number | string }>(
        await db.execute(sql`SELECT t.tbl, f.fp, f.n FROM jsonb_array_elements_text(${JSON.stringify(SYNC_WRITTEN)}::jsonb) AS t(tbl), LATERAL desktop.fp_table(t.tbl) f`),
      ),
      state: (await readState(db)).state,
    });
    // The state's write fails: the rows written before it in the same path must not stay.
    await db.execute(sql.raw(`CREATE OR REPLACE FUNCTION desktop.test_refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected between the rows and the state'; END $$`));
    try {
      for (const [path, run] of pathRuns(ids)) {
        await db.execute(sql`DROP TRIGGER IF EXISTS test_refuse ON desktop.sync_state`);
        const s = await seeded(ids);
        const before = await copyNow();
        await db.execute(sql.raw(`CREATE TRIGGER test_refuse BEFORE INSERT OR UPDATE ON desktop.sync_state FOR EACH ROW EXECUTE FUNCTION desktop.test_refuse()`));
        await db.execute(sql.raw(`ALTER TABLE desktop.sync_state ENABLE ALWAYS TRIGGER test_refuse`));
        await expect(run(target, s), path).rejects.toThrow();
        await db.execute(sql`DROP TRIGGER test_refuse ON desktop.sync_state`);
        expect({ path, copy: await copyNow() }).toEqual({ path, copy: before });
      }
    } finally {
      await db.execute(sql`DROP TRIGGER IF EXISTS test_refuse ON desktop.sync_state`);
    }
  });

  it("empties every table the sync writes in W6, and never the migration ledger (F1)", async () => {
    const ids = players3();
    await seeded(ids);
    const ledger = async () => rowsOf<{ n: number }>(await db.execute(sql`SELECT count(*)::int AS n FROM uniiverse_migrations`))[0]!.n;
    const before = await ledger();
    expect(before).toBeGreaterThan(0);
    await emptyCopy(target, newState({ schemaLevel: "77:client_core_test", serverOrigin: ORIGIN, copyId: null }));
    expect(await ledger()).toBe(before);
    for (const table of SYNC_WRITTEN) expect({ table, rows: await count(table) }).toEqual({ table, rows: 0 });
  });

  it("adds no sync_log row for a write path's retention deletes, where the copy's capture would log a plain delete (K5)", async () => {
    // A database with the server's change capture installed: the copy never has it (9j), and if it
    // had, the paths' replica mode would still keep their deletes out of the log.
    const other = await testDb();
    try {
      await prepareSyncSchema(other.db);
      await installCapture(other.db);
      const logged = async () => rowsOf<{ n: number }>(await other.db.execute(sql`SELECT count(*)::int AS n FROM sync_log`))[0]!.n;
      const on: WriteTarget = { db: other.db, guard: NO_GUARD, rules };
      const account = randomUUID();
      const scope = scopeOf([], [account]);
      const old = Date.now() - 300 * DAY;
      const state: SyncStateV2 = { ...newState({ schemaLevel: "77:client_core_test", serverOrigin: ORIGIN, copyId: null }), cursor: cursorAt(1), scope, heldFrom: old - 30 * DAY };
      const written = await applyPull(on, [true], { state, changes: [{ t: "account_matches", cols: MATCH_COLS, rows: [[account, `EUW1_${randomBytes(4).toString("hex")}`, old], [account, `EUW1_${randomBytes(4).toString("hex")}`, Date.now()]], del: [] }], scope, narrow: false, drop: NO_DROP, refill: [], emptied: [] });
      expect(await logged()).toBe(0);
      // The capture is live here: a plain write outside the paths is logged.
      await other.db.execute(sql`UPDATE account_matches SET game_creation = game_creation - 1 WHERE account_id = ${account} AND game_creation = ${old}`);
      const plain = await logged();
      expect(plain).toBe(1);
      // The retention window moves, which changes account_matches's digest (catalogue §3.7): the pull's
      // W1 narrows the table in place, its enforce deleting the old games, and W3 swaps the server's
      // pages in. Neither logs anything.
      const heldFrom = Date.now() - 30 * DAY;
      const narrowed = await applyPull(on, [true], { state: { ...written, heldFrom, refillPending: ["account_matches"] }, changes: [], scope, narrow: false, drop: NO_DROP, refill: ["account_matches"], emptied: [] });
      const games = async () => rowsOf<{ n: number }>(await other.db.execute(sql`SELECT count(*)::int AS n FROM account_matches`))[0]!.n;
      expect(await games()).toBe(1);
      await swapRefill(on, [true], { state: { ...narrowed, refillPending: [] }, table: "account_matches", pages: [{ cols: MATCH_COLS, rows: [[account, `EUW1_${randomBytes(4).toString("hex")}`, Date.now()], [account, `EUW1_${randomBytes(4).toString("hex")}`, old]] }], scope });
      expect(await games()).toBe(1);
      expect(await logged()).toBe(plain);
    } finally {
      await other.close();
    }
  });

  // The runner core.

  it("syncs a new copy in full, parents first and page by page, and reports applied once it is caught up", async () => {
    const fake = fakeServer(5);
    const port = portOf(fake);
    const applied: Array<number | null> = [];
    const report = await runSync(copyOn("memory"), port, rules, { ...FIRST, applied: (stamp) => applied.push(stamp) });
    expect(report).toMatchObject({ end: "caughtUp", full: "first", pulls: 1 });
    expect(events.filter((e) => e !== "W2")).toEqual(["start", "snapshot:players", "snapshot:players", "snapshot:players", "snapshot:riot_accounts", "snapshot:riot_accounts", "snapshot:riot_accounts", "snapshot:account_matches", "snapshot:account_matches", "snapshot:account_matches", "pull", "W1"]);
    // One W2 for each page, after it arrived; every page sent the start's cursor and mark.
    expect(events.filter((e) => e === "W2")).toHaveLength(9);
    expect(new Set(port.snapshots.map((s) => `${s.cursor}|${s.full?.cause}`))).toEqual(new Set([`${cursorAt(1000)}|first`]));
    for (const t of ["players", "riot_accounts", "account_matches"]) expect(await count(t)).toBe(5);
    const state = await stateNow();
    expect(state.cursor).toBe(cursorAt(1000));
    expect(state.client.snapshot).toBeNull();
    expect(state.caughtUpAt).toBe(fake.serverTime);
    expect(state.client.firstCaughtUpAt).toBe(fake.serverTime);
    expect(state.counts.players).toBe(5);
    expect(applied).toHaveLength(1);
    // The first pull says what the start answer gave this document: the session, facts and shell it holds.
    expect(port.pullBodies[0]!.known).toEqual(KNOWN);
    expect(sentInsideWrite).toBe(0);
  });

  it("empties a copy that holds rows but no state before its snapshot (F3)", async () => {
    const stray = randomUUID();
    await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL session_replication_role = replica`);
      await tx.execute(sql`INSERT INTO players (id, team_id, display_name) VALUES (${stray}, ${team}, 'Left by an earlier run')`);
    });
    const fake = fakeServer(2);
    const report = await runSync(copyOn("memory"), portOf(fake), rules, FIRST);
    expect(report.end).toBe("caughtUp");
    expect(events.slice(0, 2)).toEqual(["W6", "start"]);
    expect(rowsOf<{ n: number }>(await db.execute(sql`SELECT count(*)::int AS n FROM players WHERE id = ${stray}`))[0]!.n).toBe(0);
  });

  it("rebuilds a copy whose state does not parse: W6 first, then a full sync with cause rebuild (F3)", async () => {
    const fake = fakeServer(2);
    await synced(fake);
    await db.execute(sql`UPDATE desktop.sync_state SET state = '{"protocol": 1}'::jsonb`);
    const port = portOf(fake);
    const report = await runSync(copyOn("memory"), port, rules, FIRST);
    expect(report).toMatchObject({ end: "caughtUp", full: "rebuild" });
    expect(events.slice(0, 2)).toEqual(["W6", "start"]);
    expect(port.starts[0]!.full).toEqual({ cause: "rebuild" });
    expect((await stateNow()).client.generation).toBe(0);
  });

  it("resumes an interrupted full sync where it stopped, with no new start and no W6", async () => {
    const fake = fakeServer(3);
    fake.fault = (body) => (body.table === "riot_accounts" && body.after === "2" ? new Error("connection lost") : null);
    await expect(runSync(copyOn("memory"), portOf(fake), rules, FIRST)).rejects.toThrow("connection lost");
    const interrupted = await stateNow();
    expect(interrupted.cursor).toBeNull();
    expect(interrupted.client.snapshot).toMatchObject({ done: ["players"], table: "riot_accounts", after: "2" });
    expect(interrupted.caughtUpAt).toBeNull();
    fake.fault = undefined;
    events = [];
    const port = portOf(fake);
    const report = await runSync(copyOn("memory"), port, rules, { full: { cause: "memory-start" } });
    expect(report).toMatchObject({ end: "caughtUp", full: "first" });
    expect(events).not.toContain("start");
    expect(events).not.toContain("W6");
    expect(port.snapshots[0]).toMatchObject({ table: "riot_accounts", after: "2", full: { cause: "first" } });
    for (const t of ["players", "riot_accounts", "account_matches"]) expect(await count(t)).toBe(3);
  });

  it("reports applied only for a pull with nothing more, and never for a background run's last pull with more (mutant 4)", async () => {
    const fake = fakeServer(2);
    await synced(fake);
    const renamed = fake.data.players.rows[0]![0] as string;
    fake.pulls.push(() => ({ more: true, changes: [{ t: "players", cols: PLAYER_COLS, rows: [playerRow(renamed, "Renamed")], del: [] }] }), () => ({}));
    const applied: Array<number | null> = [];
    const report = await runSync(copyOn("memory"), portOf(fake), rules, { ...FIRST, applied: (stamp) => applied.push(stamp) });
    expect(report).toMatchObject({ end: "caughtUp", pulls: 2 });
    // The second answer's stamp, once.
    expect(applied).toEqual([2]);
    expect(await names()).toContain("Renamed");

    fake.pulls.push(() => ({ more: true }));
    const background: Array<number | null> = [];
    const limited = await runSync(copyOn("memory"), portOf(fake), rules, { ...FIRST, maxPulls: 1, applied: (stamp) => background.push(stamp) });
    expect(limited).toMatchObject({ end: "pulls", pulls: 1 });
    expect(background).toEqual([]);
  });

  it("leaves caughtUpAt unset while a growth read is left, and holds only what it read of a grown scope (F2)", async () => {
    const fake = fakeServer(3);
    await synced(fake);
    const before = await stateNow();
    const added = randomUUID();
    fake.data.players.rows.push(playerRow(added, "Joined"));
    fake.scope = { ...fake.scope, roster: [...fake.scope.roster, added], digest: digest() };
    fake.xid += 1;
    // The growth page's tag is another scope's: it is not applied, and the run ends applied, not current.
    fake.tagDigest = digest();
    fake.pulls.push(() => ({ scope: fake.scope }));
    const first = await runSync(copyOn("memory"), portOf(fake), rules, FIRST);
    expect(first.end).toBe("applied");
    let state = await stateNow();
    expect(state.caughtUpAt).toBeNull();
    expect(state.scope!.digest).toBe("");
    expect(state.scope!.roster).toEqual(before.scope!.roster);
    expect(await names()).not.toContain("Joined");
    // The next pull sends no scope digest, so the server sends the scope again; the reads complete.
    fake.tagDigest = undefined;
    fake.pulls.push((body) => (body.scopeDigest === "" ? { scope: fake.scope } : {}));
    let caughtDuringGrowth: number | null | undefined;
    const growthGuard: WriteGuard = {
      async begin(path) {
        events.push(path);
        if (path === "W2" && caughtDuringGrowth === undefined) caughtDuringGrowth = (await readState(db)).state!.caughtUpAt;
      },
      async commit() {},
    };
    const port = portOf(fake);
    const second = await runSync({ ...copyOn("memory"), guard: growthGuard }, port, rules, FIRST);
    expect(second).toMatchObject({ end: "caughtUp", grown: 1 });
    expect(port.pullBodies[0]!.scopeDigest).toBe("");
    expect(port.snapshots).toEqual([expect.objectContaining({ table: "players", owners: [added], refill: true, cursor: cursorAt(1001) })]);
    expect(caughtDuringGrowth).toBeNull();
    state = await stateNow();
    expect(state.scope!.digest).toBe(fake.scope.digest);
    expect(state.caughtUpAt).toBe(fake.serverTime);
    expect(await names()).toContain("Joined");
  });

  it("keeps the held scope's digest unset while any growth read is left, whatever the scope's sets say (F2)", async () => {
    const fake = fakeServer(3);
    await synced(fake);
    // The rules ask for a read the sets do not show (as a rule change of the catalogue's could).
    const reread = fake.scope.roster[0]!;
    const growing: RunnerRules = { ...rules, growth: () => ({ tables: [], owners: [{ table: "players", owners: [reread] }] }) };
    fake.scope = { ...fake.scope, roster: fake.scope.roster.slice(0, 2), digest: digest() };
    fake.data.players.rows = fake.data.players.rows.slice(0, 2);
    fake.tagDigest = digest();
    fake.pulls.push(() => ({ scope: fake.scope }));
    const report = await runSync(copyOn("memory"), portOf(fake), growing, FIRST);
    expect(report.end).toBe("applied");
    const state = await stateNow();
    expect(state.scope!.digest).toBe("");
    expect(state.caughtUpAt).toBeNull();
    expect(await count("players")).toBe(2);
  });

  it("refills a table whose digest changed: narrowed at once, every page fetched, then one swap (F4)", async () => {
    const fake = fakeServer(5);
    await synced(fake);
    const gone = fake.data.players.rows.pop()![0] as string;
    fake.data.players.rows[0]![2] = "Refilled";
    fake.digests.players = digest();
    fake.pulls.push(() => ({ tables: { ...fake.digests } }));
    const report = await runSync(copyOn("memory"), portOf(fake), rules, FIRST);
    expect(report).toMatchObject({ end: "caughtUp", refilled: ["players"] });
    // W1 narrows and lists the table; its two pages are fetched with nothing written between; W3 swaps
    // them in with both pages' marks; then the state alone records the catch-up.
    expect(events).toEqual(["pull", "W1", "snapshot:players", "snapshot:players", "W3", "W1"]);
    expect(marks.find(([path]) => path === "W3")).toEqual(["W3", [true, true]]);
    expect(await names()).toContain("Refilled");
    expect(rowsOf<{ n: number }>(await db.execute(sql`SELECT count(*)::int AS n FROM players WHERE id = ${gone}`))[0]!.n).toBe(0);
    const state = await stateNow();
    expect(state.refillPending).toEqual([]);
    expect(state.tables.players).toEqual({ server: fake.digests.players, client: "c1" });
    expect(state.caughtUpAt).toBe(fake.serverTime);
  });

  it("keeps a refill interrupted before its swap narrowed and listed, with caughtUpAt unset, and finishes it at the next run (F4, mutant 3)", async () => {
    const fake = fakeServer(5);
    await synced(fake);
    fake.data.players.rows[0]![2] = "Refilled";
    fake.digests.players = digest();
    fake.pulls.push(() => ({ tables: { ...fake.digests } }));
    fake.fault = (body) => (body.after === "2" ? new Error("connection lost") : null);
    await expect(runSync(copyOn("memory"), portOf(fake), rules, FIRST)).rejects.toThrow("connection lost");
    let state = await stateNow();
    expect(state.refillPending).toEqual(["players"]);
    expect(state.caughtUpAt).toBeNull();
    // Narrowed in place, never emptied before its pages arrive.
    expect(await count("players")).toBe(5);
    expect(await names()).not.toContain("Refilled");
    fake.fault = undefined;
    const report = await runSync(copyOn("memory"), portOf(fake), rules, FIRST);
    expect(report).toMatchObject({ end: "caughtUp", refilled: ["players"] });
    state = await stateNow();
    expect(state.refillPending).toEqual([]);
    expect(state.caughtUpAt).toBe(fake.serverTime);
    expect(await names()).toContain("Refilled");
  });

  it("never sets caughtUpAt while a refill is left: a refill page under another scope waits for the next pull (mutant 3)", async () => {
    const fake = fakeServer(3);
    await synced(fake);
    fake.digests.players = digest();
    fake.tagDigest = digest();
    fake.pulls.push(() => ({ tables: { ...fake.digests } }));
    const report = await runSync(copyOn("memory"), portOf(fake), rules, FIRST);
    expect(report.end).toBe("applied");
    const state = await stateNow();
    expect(state.refillPending).toEqual(["players"]);
    expect(state.caughtUpAt).toBeNull();
  });

  it("empties a table the server's answer omits in place and treats it as complete (F4)", async () => {
    const fake = fakeServer(3);
    await synced(fake);
    fake.digests = Object.fromEntries(Object.entries(fake.digests).filter(([t]) => t !== "account_matches"));
    fake.pulls.push(() => ({ tables: { ...fake.digests } }));
    const report = await runSync(copyOn("memory"), portOf(fake), rules, FIRST);
    expect(report.end).toBe("caughtUp");
    expect(await count("account_matches")).toBe(0);
    expect(await count("players")).toBe(3);
    const state = await stateNow();
    expect(state.tables.account_matches!.server).toBeNull();
    expect(state.refillPending).toEqual([]);
    expect(events.filter((e) => e.startsWith("snapshot"))).toEqual([]);
  });

  it("verifies a copy on disk before any other write of the process, and refills what differs before it reports current (mutant 16)", async () => {
    const fake = fakeServer(3);
    await synced(fake, "disk");
    const changed = fake.data.players.rows[1]![0] as string;
    await db.transaction(async (tx) => {
      await tx.execute(sql`ALTER TABLE players DISABLE TRIGGER desktop_fp_upd`);
      await tx.execute(sql`UPDATE players SET display_name = 'An older page' WHERE id = ${changed}`);
      await tx.execute(sql`ALTER TABLE players ENABLE ALWAYS TRIGGER desktop_fp_upd`);
    });
    const copy = copyOn("disk", false);
    const report = await runSync(copy, portOf(fake), rules, FIRST);
    expect(report).toMatchObject({ end: "caughtUp", stale: ["players"], refilled: ["players"] });
    expect(events[0]).toBe("W5");
    expect(events.filter((e) => /^W[1-4]$/.test(e)).length).toBeGreaterThan(0);
    expect(events.indexOf("W5")).toBeLessThan(Math.min(...["W1", "W2", "W3", "W4"].map((p) => (events.includes(p) ? events.indexOf(p) : Infinity))));
    expect(await names()).not.toContain("An older page");
    expect(copy.verifications).toBe(1);
    // Verified once per process: the next run of the same copy starts with its pull.
    events = [];
    await runSync(copy, portOf(fake), rules, FIRST);
    expect(events[0]).toBe("pull");
  });

  it("answers a resync with W6 and a full sync, counting it; the third in 24 hours stops the runner with nothing emptied", async () => {
    const fake = fakeServer(2);
    await synced(fake);
    const generation = (await stateNow()).client.generation;
    fake.pulls.push(() => ({ resync: "floor" }));
    const port = portOf(fake);
    const report = await runSync(copyOn("memory"), port, rules, FIRST);
    expect(report).toMatchObject({ end: "caughtUp", full: "resync" });
    expect(events.slice(0, 3)).toEqual(["pull", "W6", "start"]);
    expect(port.starts[0]!.full).toEqual({ cause: "resync" });
    let state = await stateNow();
    expect(state.client.resyncs).toEqual([fake.serverTime]);
    expect(state.client.generation).toBe(generation + 1);
    expect(await count("players")).toBe(2);

    // Two in the last 24 hours: a third stops the runner, and the copy keeps its rows.
    state = await narrow(target, { state: { ...state, client: { ...state.client, resyncs: [fake.serverTime - 60_000, fake.serverTime - 3_600_000] } }, scope: state.scope, tables: [], drop: NO_DROP });
    events = [];
    fake.pulls.push(() => ({ resync: "floor" }));
    const stopped = await runSync(copyOn("memory"), portOf(fake), rules, FIRST);
    expect(stopped.end).toBe("breaker");
    expect(events).toEqual(["pull"]);
    expect(await count("players")).toBe(2);
    expect((await stateNow()).cursor).toBe(state.cursor);
  });

  it("halves a pull's limit on an answer too large, at most three times and to at least 250", async () => {
    const fake = fakeServer(1);
    await synced(fake);
    const tooLarge = () => Object.assign(new Error("answer-too-large"), { tooLarge: true });
    let refusals = 3;
    fake.pullFault = () => (refusals-- > 0 ? tooLarge() : null);
    fake.pulls.push(() => ({ more: true }), () => ({}));
    const port = portOf(fake);
    const report = await runSync(copyOn("memory"), port, rules, FIRST);
    expect(report.end).toBe("caughtUp");
    // Three halvings in the first pull; the next pull of the run keeps the last limit.
    expect(port.pullBodies.map((b) => b.limit)).toEqual([PULL_LIMIT, PULL_LIMIT / 2, PULL_LIMIT / 4, MIN_LIMIT, MIN_LIMIT]);
    fake.pullFault = () => tooLarge();
    await expect(runSync(copyOn("memory"), portOf(fake), rules, FIRST)).rejects.toThrow("answer-too-large");
  });

  it("drops every on-demand row with the scope's narrowing in the pull's own W1, and enforces the new scope there", async () => {
    const fake = fakeServer(3);
    await synced(fake);
    const participant = standIn();
    await storeOnDemand(target, [true], {
      state: await stateNow(),
      scopeDigest: fake.scope.digest,
      tables: [
        { t: "match_details", cols: GAME_COLS, rows: [[gameId(), Date.now(), 1800, [], [{ puuid: participant }]]] },
        { t: "last_known_ranks", cols: RANK_COLS, rows: [[participant, "GOLD", new Date().toISOString(), "match lookup"]] },
      ],
    });
    expect([await count("match_details"), await count("last_known_ranks")]).toEqual([1, 1]);
    const removed = fake.scope.roster[2]!;
    fake.scope = { ...fake.scope, roster: fake.scope.roster.slice(0, 2), digest: digest() };
    fake.data.players.rows = fake.data.players.rows.filter((r) => r[0] !== removed);
    fake.pulls.push(() => ({ scope: fake.scope }));
    const report = await runSync(copyOn("memory"), portOf(fake), rules, FIRST);
    expect(report.end).toBe("caughtUp");
    expect(events).toEqual(["pull", "W1"]);
    expect(await count("players")).toBe(2);
    expect(await count("last_known_ranks")).toBe(0);
    expect(await count("match_details")).toBe(0);
    expect((await stateNow()).scope!.digest).toBe(fake.scope.digest);
  });

  it("sends back the tablesDigest the server last gave, verbatim: an idle pull is unchanged and writes nothing, a new one is stored with its tables, and W6 forgets it (RV-C1-1)", async () => {
    const fake = fakeServer(3);
    await synced(fake);
    const served = servedDigest(fake);
    let port = portOf(fake);
    expect((await runSync(copyOn("memory"), port, rules, FIRST)).end).toBe("caughtUp");
    expect({ sent: port.pullBodies.map((b) => b.tablesDigest), events }).toEqual({ sent: [served], events: ["pull"] });

    // A table's digest changes: the pull sends the old value and gets `tables` with the new one; W1 stores both, then the refill.
    fake.digests.players = digest();
    const changed = servedDigest(fake);
    events = [];
    port = portOf(fake);
    expect(await runSync(copyOn("memory"), port, rules, FIRST)).toMatchObject({ end: "caughtUp", refilled: ["players"] });
    expect(port.pullBodies.map((b) => b.tablesDigest)).toEqual([served]);
    expect((await stateNow()).client.tablesDigest).toBe(changed);
    events = [];
    port = portOf(fake);
    expect((await runSync(copyOn("memory"), port, rules, FIRST)).end).toBe("caughtUp");
    expect({ sent: port.pullBodies.map((b) => b.tablesDigest), events }).toEqual({ sent: [changed], events: ["pull"] });

    // A resync: W6 forgets the value (read when the start is sent), and the next pull sends the new start's.
    fake.tag = windowTag();
    const renewed = servedDigest(fake);
    fake.pulls.push(() => ({ resync: "floor" }));
    port = portOf(fake);
    const start = port.start;
    const atStart: Array<string | null> = [];
    port.start = async (body) => {
      atStart.push((await readState(db)).state!.client.tablesDigest);
      return start(body);
    };
    expect(await runSync(copyOn("memory"), port, rules, FIRST)).toMatchObject({ end: "caughtUp", full: "resync" });
    expect(atStart).toEqual([null]);
    expect(port.pullBodies.map((b) => b.tablesDigest)).toEqual([changed, renewed]);

    // No pull follows W6 before a full sync stores the start's value; a state with a cursor and no value sends "",
    // which no server's digest equals, so a member's server sends its tables and the next value is stored.
    const held = await stateNow();
    await narrow(target, { state: { ...held, client: { ...held.client, tablesDigest: null } }, scope: held.scope, tables: [], drop: NO_DROP });
    port = portOf(fake);
    expect((await runSync(copyOn("memory"), port, rules, FIRST)).end).toBe("caughtUp");
    expect(port.pullBodies.map((b) => b.tablesDigest)).toEqual([""]);
    expect((await stateNow()).client.tablesDigest).toBe(renewed);
  });

  it("stores the start's tablesDigest when its full sync has no table to read, and sends it back (RV-C1-1)", async () => {
    const fake = fakeServer(1);
    fake.digests = {};
    const port = portOf(fake);
    expect((await runSync(copyOn("memory"), port, rules, FIRST)).end).toBe("caughtUp");
    expect({ sent: port.pullBodies.map((b) => b.tablesDigest), events }).toEqual({ sent: [servedDigest(fake)], events: ["start", "W1", "pull", "W1"] });
  });

  it("sends the certification account's window-tagged tablesDigest back as given: no 400, no resync; another window's tag gets the floor once (RV-C1-1; server.md §11.4, §11.5)", async () => {
    const fake = fakeServer(2);
    fake.certification = true;
    const port = portOf(fake);
    expect(await runSync(copyOn("memory"), port, rules, FIRST)).toMatchObject({ end: "caughtUp", full: "first" });
    expect(port.pullBodies.map((b) => b.tablesDigest)).toEqual([servedDigest(fake)]);
    expect(events.filter((e) => e === "W6" || e === "start")).toEqual(["start"]);
    // A refreeze gives the window a new tag: the held value names the old one, so the floor, W6 and a full sync; then the new value.
    const before = servedDigest(fake);
    fake.tag = windowTag();
    events = [];
    const after = portOf(fake);
    expect(await runSync(copyOn("memory"), after, rules, FIRST)).toMatchObject({ end: "caughtUp", full: "resync" });
    expect(after.pullBodies.map((b) => b.tablesDigest)).toEqual([before, servedDigest(fake)]);
    expect(events.filter((e) => e === "W6" || e === "start")).toEqual(["W6", "start"]);
    expect((await stateNow()).client.resyncs).toHaveLength(1);
  });

  /** A Disk copy's guard as far as the marks go (client.md 3.3, DiskGuard's step 3): any false mark refuses the path. */
  const diskGuard = (seen: Array<[WritePath, boolean[]]>): WriteGuard => ({
    async begin(path, pathMarks) {
      events.push(path);
      seen.push([path, [...pathMarks]]);
      if (pathMarks.some((mark) => !mark)) throw new WriteRefused(path, "unmarked");
    },
    async commit() {},
  });

  it("writes a start answer's data only with the start's disk mark: an unmarked start is refused at its first page, and a resumed sync's pages carry their own marks only (RV-C1-2)", async () => {
    const fake = fakeServer(3);
    fake.marked = (kind) => kind !== "start";
    const seen: Array<[WritePath, boolean[]]> = [];
    const onDisk = () => ({ ...copyOn("disk", true), guard: diskGuard(seen) });
    await expect(runSync(onDisk(), portOf(fake), rules, FIRST)).rejects.toThrow("unmarked");
    expect(seen).toEqual([["W2", [false, true]]]);
    expect((await readState(db)).state).toBeNull();
    for (const table of SYNC_WRITTEN) expect({ table, rows: await count(table) }).toEqual({ table, rows: 0 });

    // Marked: a fresh start's pages carry its mark with their own; once interrupted, the resumed pages carry only their own.
    fake.marked = undefined;
    fake.fault = (body) => (body.table === "riot_accounts" && body.after === "2" ? new Error("connection lost") : null);
    seen.length = 0;
    await expect(runSync(onDisk(), portOf(fake), rules, FIRST)).rejects.toThrow("connection lost");
    expect(seen).toEqual([
      ["W2", [true, true]],
      ["W2", [true, true]],
      ["W2", [true, true]],
    ]);
    fake.fault = undefined;
    seen.length = 0;
    expect((await runSync(onDisk(), portOf(fake), rules, FIRST)).end).toBe("caughtUp");
    expect(seen).toEqual([
      ["W2", [true]],
      ["W2", [true]],
      ["W2", [true]],
      ["W1", [true]],
    ]);
  });

  it("passes no start's mark when a resumed full sync has no table left to read: its start was committed under its own mark (RV-C1-2)", async () => {
    const fake = fakeServer(2);
    fake.digests = { players: digest() };
    // Interrupted with players read; the other table it listed is one this build no longer reads (an update between the runs).
    const base = newState({ schemaLevel: "77:client_core_test", serverOrigin: ORIGIN, copyId: "copy-under-test" });
    const progress = { full: { cause: "first" as const }, cursor: cursorAt(fake.xid), scopeDigest: fake.scope.digest, tablesDigest: servedDigest(fake), done: ["players"], table: null, after: null, limit: 1_000 };
    const tables = { players: { server: fake.digests.players!, client: "c1" }, retired_table: { server: digest(), client: "" } };
    const interrupted: SyncStateV2 = { ...base, scope: fake.scope, keyId: fake.keyId, heldFrom: fake.heldFrom, tables, client: { ...base.client, snapshot: progress } };
    await narrow(target, { state: interrupted, scope: fake.scope, tables: [], drop: NO_DROP });
    const seen: Array<[WritePath, boolean[]]> = [];
    expect((await runSync({ ...copyOn("disk", true), guard: diskGuard(seen) }, portOf(fake), rules, FIRST)).end).toBe("caughtUp");
    expect(seen).toEqual([
      ["W1", []],
      ["W1", [true]],
    ]);
    expect((await stateNow()).cursor).toBe(cursorAt(fake.xid));
  });

  // The catalogue's rules.

  /** The text of every row the sync writes, for markers that must not be held anywhere. */
  const heldText = async () => {
    let text = "";
    for (const t of SYNC_WRITTEN) text += rowsOf<{ j: string }>(await db.execute(sql`SELECT coalesce(string_agg(to_jsonb(t)::text, ' '), '') AS j FROM ${sql.raw(`"${t}"`)} t`))[0]!.j;
    return text;
  };
  const emptied = () => emptyCopy(target, newState({ schemaLevel: "77:client_core_test", serverOrigin: ORIGIN, copyId: null }));

  it("passes every row each path writes through redactRow, and ends each path with the catalogue's enforce (P1)", async () => {
    let refused = 0;
    const on: WriteTarget = { db, guard: NO_GUARD, rules: CATALOGUE_RULES, refused: () => void (refused += 1) };
    const [member, coPlayer, stranger] = [randomUUID(), randomUUID(), randomUUID()];
    const [seen, raw, unseen] = [randomUUID(), randomUUID(), randomUUID()];
    const shown = { name: marker(), otherName: marker() };
    // Text markers, searched for in the whole copy; a role is an enum, so the rows' roles are compared directly below.
    const withheld = { riotId: marker(), notes: marker(), stranger: marker(), tier: marker(), puuid: marker(), unseen: marker() };
    // A member without view-players: the roster's profiles, a co-player's name, and two accounts a held game named.
    const scope: ScopeView = { ...scopeOf([member], []), rights: ["view-team"], coPlayers: [coPlayer], coAccounts: [seen, raw] };
    const players: TableRows = {
      cols: ["id", "team_id", "display_name", "primary_role", "riot_id", "notes"],
      rows: [
        [member, team, "Member", "MID", withheld.riotId, withheld.notes],
        [coPlayer, team, "Co-player", "TOP", null, ""],
        [stranger, team, withheld.stranger, null, null, ""],
      ],
    };
    const accounts: TableRows = {
      cols: ["id", "player_id", "owner_type", "game_name", "tag_line", "platform", "label", "puuid", "tier"],
      rows: [
        [seen, coPlayer, "player", shown.name, "EUW", "euw1", "main", standIn(), withheld.tier],
        [raw, coPlayer, "player", shown.otherName, "EUW", "euw1", "alt", withheld.puuid, null],
        [unseen, stranger, "player", withheld.unseen, "EUW", "euw1", "main", standIn(), null],
      ],
    };
    const state = (): SyncStateV2 => ({ ...newState({ schemaLevel: "77:client_core_test", serverOrigin: ORIGIN, copyId: null }), cursor: cursorAt(1), scope, heldFrom: Date.now() - 400 * DAY });
    const paths: Array<[string, () => Promise<unknown>]> = [
      ["W1", () => applyPull(on, [true], { state: state(), changes: [{ t: "players", ...players, del: [] }, { t: "riot_accounts", ...accounts, del: [] }], scope, narrow: false, drop: NO_DROP, refill: [], emptied: [] })],
      ["W2", async () => applySnapshotPage(on, [true], { state: await applySnapshotPage(on, [true], { state: state(), table: "players", rows: players, scope, analyze: false }), table: "riot_accounts", rows: accounts, scope, analyze: true })],
      ["W3", async () => swapRefill(on, [true], { state: await swapRefill(on, [true], { state: state(), table: "players", pages: [players], scope }), table: "riot_accounts", pages: [accounts], scope })],
    ];
    const byId = <T extends { id: string }>(rows: T[]) => [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const [path, write] of paths) {
      await emptied();
      refused = 0;
      await write();
      // The roster's profile in full but for the owner's own Riot ID; the co-player's name alone; no stranger.
      expect({ path, players: byId(rowsOf<{ id: string }>(await db.execute(sql`SELECT id, display_name, primary_role, riot_id, notes FROM players`))) }).toEqual({
        path,
        players: byId([
          { id: member, display_name: "Member", primary_role: "MID", riot_id: null, notes: "" },
          { id: coPlayer, display_name: "Co-player", primary_role: null, riot_id: null, notes: "" },
        ]),
      });
      // The two accounts the game named, with their names and no rank; the PUUID that is not a stand-in stored as NULL.
      expect({ path, accounts: byId(rowsOf<{ id: string }>(await db.execute(sql`SELECT id, game_name, tag_line, label, puuid IS NULL AS no_puuid, tier FROM riot_accounts`))) }).toEqual({
        path,
        accounts: byId([
          { id: seen, game_name: shown.name, tag_line: "EUW", label: "alt", no_puuid: false, tier: null },
          { id: raw, game_name: shown.otherName, tag_line: "EUW", label: "alt", no_puuid: true, tier: null },
        ]),
      });
      const text = await heldText();
      expect({ path, held: Object.values(withheld).filter((value) => text.includes(value)).length, refused }).toEqual({ path, held: 0, refused: 1 });
    }
  });

  it("stores an on-demand game whole or not at all, and refuses a rank row whose key is not a stand-in (W4; catalogue §3.3, §3.6)", async () => {
    let refused = 0;
    const on: WriteTarget = { db, guard: NO_GUARD, rules: CATALOGUE_RULES, refused: () => void (refused += 1) };
    const [kept, refusedGame] = [gameId(), gameId()];
    const [player, other, stranger] = [standIn(), standIn(), standIn()];
    const raw = { frame: marker(), rank: marker() };
    const scope = scopeOf([], []);
    const now = new Date().toISOString();
    const state: SyncStateV2 = { ...newState({ schemaLevel: "77:client_core_test", serverOrigin: ORIGIN, copyId: null }), cursor: cursorAt(1), scope, heldFrom: Date.now() - 400 * DAY };
    const stored = await storeOnDemand(on, [true], {
      state,
      scopeDigest: scope.digest,
      tables: [
        {
          t: "match_details",
          cols: GAME_COLS,
          rows: [
            [kept, Date.now(), 1800, [], [{ puuid: player }, { puuid: "" }]],
            [refusedGame, Date.now(), 1500, [], [{ puuid: other }]],
          ],
        },
        {
          t: "match_timelines",
          cols: TIMELINE_COLS,
          rows: [
            [kept, [{ puuid: player }], { p: { [player]: { level: 1 } } }],
            [refusedGame, [{ puuid: other }], { p: { [raw.frame]: { level: 1 } } }],
          ],
        },
        {
          t: "last_known_ranks",
          cols: RANK_COLS,
          rows: [
            [player, "GOLD", now, "match lookup"],
            [raw.rank, "SILVER", now, "match lookup"],
            [stranger, "BRONZE", now, "match lookup"],
          ],
        },
      ],
    });
    expect(stored).not.toBeNull();
    // The refused game's record goes with its timeline; a rank row stays only for a stored game's participant.
    expect(rowsOf(await db.execute(sql`SELECT match_id FROM match_details`))).toEqual([{ match_id: kept }]);
    expect(rowsOf(await db.execute(sql`SELECT match_id FROM match_timelines`))).toEqual([{ match_id: kept }]);
    expect(rowsOf(await db.execute(sql`SELECT puuid FROM last_known_ranks`))).toEqual([{ puuid: player }]);
    const text = await heldText();
    expect({ held: Object.values(raw).filter((value) => text.includes(value)).length, refused }).toEqual({ held: 0, refused: 2 });
  });

  it("reads the multikill rates' row again when St grows for a stats holder, so a returning member's own entry is back (catalogue 3.4, Widening)", async () => {
    const fake = fakeServer(2);
    const [p1, p2] = fake.scope.roster as [string, string];
    const own = { [p1]: { share: 0.25 }, [p2]: { share: 0.5 } };
    fake.scope = { ...fake.scope, rights: ["view-teammate-stats"], stats: [p1], digest: digest() };
    fake.digests = { app_settings: digest() };
    fake.data.app_settings = { cols: ["key", "value", "updated_at"], rows: [[MULTIKILL_RATES_KEY, { seasons: { "2026": { rows: {}, own } } }, new Date().toISOString()]] };
    expect((await runSync(copyOn("memory"), portOf(fake), CATALOGUE_RULES, FIRST)).end).toBe("caughtUp");
    const ownHeld = async () => Object.keys(rowsOf<{ own: Record<string, unknown> }>(await db.execute(sql`SELECT value #> '{seasons,2026,own}' AS own FROM app_settings WHERE key = ${MULTIKILL_RATES_KEY}`))[0]!.own).sort();
    expect(await ownHeld()).toEqual([p1]);
    // A right restored: St grows, and the next pull's scope starts a read of the row's table.
    fake.scope = { ...fake.scope, stats: [p1, p2], digest: digest() };
    fake.xid += 1;
    fake.pulls.push(() => ({ scope: fake.scope }));
    events = [];
    const port = portOf(fake);
    const report = await runSync(copyOn("memory"), port, CATALOGUE_RULES, FIRST);
    expect(report).toMatchObject({ end: "caughtUp", grown: 1 });
    expect(port.snapshots.map((s) => [s.table, s.owners, s.refill])).toEqual([["app_settings", undefined, true]]);
    expect(await ownHeld()).toEqual([p1, p2].sort());
    expect((await stateNow()).scope!.digest).toBe(fake.scope.digest);
  });

  it("reads a grown scope's tables parents first, whatever order its growth lists them in, so a game two members played together keeps its bookmark (catalogue §3.8, Growth reads)", async () => {
    const fake = fakeServer(2);
    const [p1, p3] = fake.scope.roster as [string, string];
    const [a1, a3] = fake.scope.linked as [string, string];
    const [game, bookmark] = [gameId(), randomUUID()];
    // Listed children first: the runner orders the reads itself.
    const rulesG: RunnerRules = { ...CATALOGUE_RULES, growth: () => ({ tables: ["team_bookmarks", "account_matches", "riot_accounts"], owners: [] }) };
    const holder = (players: string[], accounts: string[]): ScopeView => ({ ...scopeOf(players, accounts), rights: ["view-matches", "view-teammate-stats"], stats: players });
    fake.scope = holder([p1], [a1]);
    fake.digests = { players: digest(), riot_accounts: digest(), account_matches: digest(), team_bookmarks: digest() };
    fake.data.account_matches = { cols: [...MATCH_COLS, "champion_id"], rows: [[a1, game, Date.now() - DAY, "1"], [a3, game, Date.now() - DAY, "2"]] };
    // A mark on a game played together: no player of its own, held while two members of R played it (rules.ts together).
    fake.data.team_bookmarks = { cols: ["id", "team_id", "riot_match_id", "player_id", "created_at"], rows: [[bookmark, team, game, null, new Date().toISOString()]] };
    const marked = async () => rowsOf<{ n: number }>(await db.execute(sql`SELECT count(*)::int AS n FROM team_bookmarks WHERE id = ${bookmark}`))[0]!.n;
    expect((await runSync(copyOn("memory"), portOf(fake), rulesG, FIRST)).end).toBe("caughtUp");
    expect(await marked()).toBe(0);
    // p3 joins: R, St and their accounts grow, and the next pull's scope starts the reads.
    fake.scope = { ...holder([p1, p3], [a1, a3]), digest: digest() };
    fake.xid += 1;
    fake.pulls.push(() => ({ scope: fake.scope }));
    const port = portOf(fake);
    const report = await runSync(copyOn("memory"), port, rulesG, FIRST);
    expect(report).toMatchObject({ end: "caughtUp", grown: 3 });
    expect(port.snapshots.map((s) => s.table)).toEqual(["riot_accounts", "account_matches", "team_bookmarks"]);
    expect(await marked()).toBe(1);
  });

  it("reduces a value stored before its reduction existed with the refill its digest change starts (9b's note; catalogue §3.8)", async () => {
    const fake = fakeServer(1);
    const [player] = fake.scope.roster as [string];
    const [account] = fake.scope.linked as [string];
    const startedAt = new Date().toISOString();
    const positions = { season: 2026, startedAt, completedAt: null, queues: { "420": { offset: 40, done: true, start: 7 }, "440": { offset: 2, done: false, start: 9 } } };
    const summary = { season: 2026, startedAt, completedAt: null, queues: { all: { offset: 42, done: false } } };
    fake.digests = { riot_accounts: digest() };
    fake.data.riot_accounts = { cols: [...ACCOUNT_COLS, "history_backfill", "puuid"], rows: [[account, player, "player", "Name", "EUW", "euw1", positions, marker()]] };
    await synced(fake);
    const backfill = async () => rowsOf<{ b: unknown }>(await db.execute(sql`SELECT history_backfill AS b FROM riot_accounts WHERE id = ${account}`))[0]!.b;
    // A build without the reduction stored the value whole, and recorded its own digest of the table.
    await copyWrite(db, "W5", NO_GUARD, [], async (tx) => {
      await tx.execute(sql`UPDATE riot_accounts SET history_backfill = ${JSON.stringify(positions)}::jsonb WHERE id = ${account}`);
    });
    const held = await stateNow();
    await narrow(target, { state: { ...held, tables: { ...held.tables, riot_accounts: { server: held.tables.riot_accounts!.server, client: "an older build's" } } }, scope: held.scope, tables: [], drop: NO_DROP });
    expect(await backfill()).toEqual(positions);
    const report = await runSync(copyOn("memory"), portOf(fake), CATALOGUE_RULES, FIRST);
    expect(report).toMatchObject({ end: "caughtUp", refilled: ["riot_accounts"], refused: 1 });
    expect(await backfill()).toEqual(summary);
    expect((await stateNow()).tables.riot_accounts!.client).toBe((await catalogueDigests(db)).riot_accounts);
  });

  it("works out its own digest of each table from the catalogue and the copy's migrated columns (catalogue §3.8, Digests)", async () => {
    const digests = await catalogueDigests(db);
    for (const rule of REPLICATED) expect({ table: rule.table, digest: digests[rule.table] }).toEqual({ table: rule.table, digest: await tableDigest(rule, { columns: Object.keys(rule.columns) }) });
    // A copy whose migrations did not give players one of its columns: that table's digest differs, no other's.
    const other = await testDb();
    try {
      await other.db.execute(sql`ALTER TABLE players DROP COLUMN card_style`);
      const older = await catalogueDigests(other.db);
      expect(REPLICATED.filter((rule) => older[rule.table] !== digests[rule.table]).map((rule) => rule.table)).toEqual(["players"]);
    } finally {
      await other.close();
    }
  });
});
