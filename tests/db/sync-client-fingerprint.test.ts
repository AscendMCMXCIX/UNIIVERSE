import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";
import type { Db } from "@/server/db/types";
import { applyPull, applySnapshotPage, emptyCopy, narrow, NO_DROP, NO_GUARD, swapRefill, verifyCopy, type CopyRules, type Held, type WriteTarget } from "@/sync/apply";
import type { ScopeView, TableChanges } from "@/sync/protocol";
import { fpExpr, newState, prepareSyncSchema, readState, rowsOf, SYNC_WRITTEN, type SyncStateV2 } from "@/sync/state";

/*
  The copy's fingerprints (PLAN-phase9 9s and K4; client.md 3.4, P4): each table the sync writes
  keeps a 64-bit XOR of its rows' hashes, by triggers that fire under the copy's replica mode, and
  every write path copies them into the state's own row in the same commit. verifyCopy, at each
  opening of a copy on disk, finds a table whose rows differ from the state's fingerprints, as a
  power cut can leave them with fsync off, and narrows it, lists it for a refill and clears
  caughtUpAt.

  - A property test: after random sequences of the write paths (upserts, updates, deletes, swaps,
    narrowings, emptyings), the accumulator and the state's copy both equal a recomputation from
    the rows (mutant 17 copies them in another statement and fails it).
  - The stale-page emulation: rows changed behind the triggers' back (disabled), the state behind
    the rows, and a table changed together with its accumulator (the state's copy catches it).
  The copy here is the web's schema, migrated, in PGlite in memory or a throw-away database on
  PostgreSQL. Values are random per run; the output is counts.
*/

const DAY = 24 * 60 * 60 * 1000;
const ORIGIN = "https://sync.invalid";

/** The test's own rules: players in the scope's sets, accounts in its linked ones, games of those accounts within retention. */
const rules: CopyRules = {
  async enforce(tx: Db, held: Held, tables: readonly string[] | "all") {
    const on = (t: string) => tables === "all" || tables.includes(t);
    const scope = held.scope;
    const players = scope ? [...new Set([...(scope.self ? [scope.self] : []), ...scope.roster, ...scope.kept, ...scope.directory, ...scope.coPlayers])] : [];
    const accounts = scope ? [...new Set([...scope.linked, ...scope.coAccounts])] : [];
    const list = (ids: string[]) => sql`(SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)::uuid)`;
    if (on("players")) await tx.execute(sql`DELETE FROM players WHERE id NOT IN ${list(players)}`);
    if (on("riot_accounts")) await tx.execute(sql`DELETE FROM riot_accounts WHERE id NOT IN ${list(accounts)}`);
    if (on("account_matches") || on("riot_accounts")) {
      await tx.execute(sql`DELETE FROM account_matches WHERE account_id NOT IN ${list(accounts)}`);
      if (held.heldFrom !== null) await tx.execute(sql`DELETE FROM account_matches WHERE game_creation < ${held.heldFrom - 2 * DAY}`);
    }
  },
};

const scopeOf = (players: string[], accounts: string[], digest = randomBytes(8).toString("hex")): ScopeView => ({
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
  accounts: [],
  coAccounts: [],
  digest,
});

/** Each table's fingerprint and row count, recomputed from its rows with the pinned settings. */
async function recompute(db: Db): Promise<Record<string, [string, number]>> {
  const rows = rowsOf<{ tbl: string; fp: string; n: number | string }>(
    await db.execute(sql`SELECT t.tbl, f.fp, f.n FROM jsonb_array_elements_text(${JSON.stringify(SYNC_WRITTEN)}::jsonb) AS t(tbl), LATERAL desktop.fp_table(t.tbl) f`),
  );
  return Object.fromEntries(rows.map((r) => [r.tbl, [r.fp, Number(r.n)]]));
}

/** desktop.table_fp, with a missing table as no rows. */
async function accumulator(db: Db): Promise<Record<string, [string, number]>> {
  const rows = rowsOf<{ tbl: string; fp: string; n: number | string }>(await db.execute(sql`SELECT tbl, fp::text AS fp, n FROM desktop.table_fp`));
  const held = new Map(rows.map((r) => [r.tbl, [r.fp, Number(r.n)] as [string, number]]));
  return Object.fromEntries(SYNC_WRITTEN.map((t) => [t, held.get(t) ?? ["0", 0]]));
}

const withZeros = (fp: Record<string, [string, number]>) => Object.fromEntries(SYNC_WRITTEN.map((t) => [t, fp[t] ?? ["0", 0]]));

describe("the copy's fingerprints", () => {
  let handle: DbHandle;
  let db: Db;
  let target: WriteTarget;
  const team = randomUUID();

  beforeAll(async () => {
    handle = await testDb();
    db = handle.db;
    await prepareSyncSchema(db);
    target = { db, guard: NO_GUARD, rules };
  });
  afterAll(async () => {
    await handle?.close();
  });

  const base = () => newState({ schemaLevel: "0:test", serverOrigin: ORIGIN, copyId: null });
  const playerRow = (id: string, name: string) => [id, team, name];
  const accountRow = (id: string, player: string) => [id, player, "player", `Name${randomBytes(3).toString("hex")}`, "EUW", "euw1"];
  const PLAYER_COLS = ["id", "team_id", "display_name"];
  const ACCOUNT_COLS = ["id", "player_id", "owner_type", "game_name", "tag_line", "platform"];
  const MATCH_COLS = ["account_id", "match_id", "game_creation"];

  async function expectConsistent() {
    const now = await recompute(db);
    expect(await accumulator(db)).toEqual(now);
    const { state } = await readState(db);
    expect(state).not.toBeNull();
    expect(withZeros(state!.client.fp)).toEqual(now);
  }

  beforeEach(async () => {
    await emptyCopy(target, base());
  });

  it("makes the schema once: a second preparation creates nothing", async () => {
    expect(await prepareSyncSchema(db)).toBe(0);
    const triggers = rowsOf<{ n: number }>(
      await db.execute(sql`SELECT count(*)::int AS n FROM pg_trigger WHERE tgname LIKE 'desktop_fp_%' AND NOT tgisinternal AND tgenabled = 'A'`),
    )[0]!.n;
    // Three per table the sync writes, each ENABLE ALWAYS, so they fire under the copy's replica mode.
    expect(triggers).toBe(3 * SYNC_WRITTEN.length);
  });

  it("keeps the accumulator and the state's copy equal to the rows through random sequences of the write paths (mutant 17)", async () => {
    // A seeded generator: the same sequence for a given seed, a new seed per run.
    let seed = randomBytes(4).readUInt32LE(0);
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const pick = <T,>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
    /** n distinct items: an answer holds one change per key, a row or a deletion. */
    const distinct = <T,>(items: readonly T[], n: number): T[] => {
      const rest = [...items];
      return Array.from({ length: n }, () => rest.splice(Math.floor(random() * rest.length), 1)[0]!);
    };
    const players = Array.from({ length: 6 }, () => randomUUID());
    const accounts = players.map(() => randomUUID());
    const games = Array.from({ length: 8 }, (_, i) => `G${i}_${randomBytes(3).toString("hex")}`);
    let state: SyncStateV2 = { ...base(), heldFrom: Date.now() - 400 * DAY, scope: scopeOf(players, accounts) };
    const steps: string[] = [];
    for (let step = 0; step < 40; step += 1) {
      const kind = pick(["W1", "W1", "W1", "W2", "W3", "W5", "W6"] as const);
      steps.push(kind);
      if (kind === "W1") {
        const [p1, p2, p3] = distinct(players, 3);
        const [g1, g2] = distinct(games, 2);
        const changes: TableChanges[] = [
          { t: "players", cols: PLAYER_COLS, rows: [playerRow(p1!, `P ${random()}`), playerRow(p2!, `P ${random()}`)], del: random() < 0.4 ? [[p3!]] : [] },
          { t: "riot_accounts", cols: ACCOUNT_COLS, rows: [accountRow(accounts[0]!, players[0]!)], del: [] },
          { t: "account_matches", cols: MATCH_COLS, rows: [[pick(accounts), g1!, Date.now() - Math.floor(random() * 500) * DAY]], del: random() < 0.3 ? [[pick(accounts), g2!]] : [] },
        ];
        state = await applyPull(target, [true], { state, changes, scope: state.scope, narrow: false, drop: NO_DROP, refill: [], emptied: [] });
      } else if (kind === "W2") {
        state = await applySnapshotPage(target, [true], { state, table: "players", rows: { cols: PLAYER_COLS, rows: players.slice(0, 3).map((p) => playerRow(p, `S ${random()}`)) }, scope: state.scope, analyze: random() < 0.5 });
      } else if (kind === "W3") {
        state = await swapRefill(target, [true, true], { state, table: "account_matches", pages: [{ cols: MATCH_COLS, rows: [[pick(accounts), pick(games), Date.now()]] }, { cols: MATCH_COLS, rows: [] }], scope: state.scope });
      } else if (kind === "W5") {
        const kept = players.filter(() => random() < 0.7);
        state = await narrow(target, { state: { ...state, scope: scopeOf(kept, accounts) }, scope: scopeOf(kept, accounts), tables: "all", drop: NO_DROP });
      } else {
        state = await emptyCopy(target, { ...base(), heldFrom: state.heldFrom, scope: scopeOf(players, accounts) });
      }
      await expectConsistent();
    }
    // Every path ran at least once over the run's seeds most of the time; the sequence's own counts:
    expect(steps.length).toBe(40);
  });

  it("pins the settings a row's text depends on: a session's time zone and date style change no fingerprint", async () => {
    const id = randomUUID();
    let zoned: { text: string; fp: Record<string, [string, number]> } | undefined;
    // Written and recomputed in a session with another time zone and date style.
    await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL TimeZone = 'Pacific/Chatham'`);
      await tx.execute(sql`SET LOCAL DateStyle = 'SQL, DMY'`);
      await tx.execute(sql`SET LOCAL session_replication_role = replica`);
      await tx.execute(sql`INSERT INTO players (id, team_id, display_name) VALUES (${id}, ${team}, 'Zoned')`);
      const text = rowsOf<{ t: string }>(await tx.execute(sql`SELECT created_at::text AS t FROM players WHERE id = ${id}`))[0]!.t;
      zoned = { text, fp: await recompute(tx as unknown as Db) };
    });
    // The row's text did change with the settings, and its fingerprint did not.
    const plain = rowsOf<{ t: string }>(await db.execute(sql`SELECT created_at::text AS t FROM players WHERE id = ${id}`))[0]!.t;
    expect(zoned!.text).not.toBe(plain);
    expect(zoned!.fp).toEqual(await recompute(db));
    expect(await accumulator(db)).toEqual(await recompute(db));
  });

  it("narrows a table changed behind the triggers' back, lists it for a refill and clears caughtUpAt (a stale page)", async () => {
    const [a, b] = [randomUUID(), randomUUID()];
    const scope = scopeOf([a, b], []);
    const written = await applyPull(target, [true], {
      state: { ...base(), scope, caughtUpAt: Date.now() },
      changes: [{ t: "players", cols: PLAYER_COLS, rows: [playerRow(a, "Before"), playerRow(b, "Kept")], del: [] }],
      scope,
      narrow: false,
      drop: NO_DROP,
      refill: [],
      emptied: [],
    });
    expect(written.caughtUpAt).not.toBeNull();
    // An older page of the table: the row as it was before a commit the state already holds.
    await db.transaction(async (tx) => {
      await tx.execute(sql`ALTER TABLE players DISABLE TRIGGER desktop_fp_upd`);
      await tx.execute(sql`UPDATE players SET display_name = 'An older page' WHERE id = ${a}`);
      await tx.execute(sql`ALTER TABLE players ENABLE ALWAYS TRIGGER desktop_fp_upd`);
    });
    const { state } = await readState(db);
    const verified = await verifyCopy(target, state);
    expect(verified.stale).toEqual(["players"]);
    expect(verified.state!.refillPending).toEqual(["players"]);
    expect(verified.state!.caughtUpAt).toBeNull();
    await expectConsistent();
  });

  it("catches a table and its accumulator changed together: the state's own copy differs", async () => {
    const a = randomUUID();
    const scope = scopeOf([a], []);
    await applyPull(target, [true], { state: { ...base(), scope }, changes: [{ t: "players", cols: PLAYER_COLS, rows: [playerRow(a, "In the state")], del: [] }], scope, narrow: false, drop: NO_DROP, refill: [], emptied: [] });
    const { state } = await readState(db);
    // The triggers run, so the accumulator follows the rows; the state's row does not (it is older).
    await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL session_replication_role = replica`);
      await tx.execute(sql`UPDATE players SET display_name = 'Not in the state' WHERE id = ${a}`);
    });
    expect((await accumulator(db)).players).toEqual((await recompute(db)).players);
    const verified = await verifyCopy(target, state);
    expect(verified.stale).toEqual(["players"]);
    expect(verified.state!.refillPending).toEqual(["players"]);
  });

  it("finds a state behind its rows too, and an on-demand table that differs loses its rows", async () => {
    const a = randomUUID();
    const scope = scopeOf([a], []);
    const older = await applyPull(target, [true], { state: { ...base(), scope }, changes: [], scope, narrow: false, drop: NO_DROP, refill: [], emptied: [] });
    await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL session_replication_role = replica`);
      await tx.execute(sql`INSERT INTO players (id, team_id, display_name) VALUES (${a}, ${team}, 'Newer than the state')`);
      await tx.execute(
        sql`INSERT INTO last_known_ranks (puuid, tier, observed_at, source) VALUES (${`~1.${randomBytes(6).toString("hex")}`}, 'GOLD', now(), 'match lookup')`,
      );
    });
    const verified = await verifyCopy(target, older);
    expect(verified.stale.sort()).toEqual(["last_known_ranks", "players"]);
    expect(verified.state!.refillPending).toEqual(["players"]);
    expect(rowsOf<{ n: number }>(await db.execute(sql`SELECT count(*)::int AS n FROM last_known_ranks`))[0]!.n).toBe(0);
    await expectConsistent();
  });

  it("has nothing to compare in a new copy, and sets the accumulator to what the rows hold", async () => {
    await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL session_replication_role = replica`);
      await tx.execute(sql`DELETE FROM desktop.sync_state`);
      await tx.execute(sql`UPDATE desktop.table_fp SET fp = 12345, n = 7`);
    });
    const verified = await verifyCopy(target, null);
    expect(verified).toEqual({ stale: [], state: null });
    expect(await accumulator(db)).toEqual(await recompute(db));
  });

  it("is one expression: the triggers' and verifyCopy's fingerprints are fpExpr's", async () => {
    const id = randomUUID();
    await applyPull(target, [true], { state: base(), changes: [{ t: "players", cols: PLAYER_COLS, rows: [playerRow(id, "Expr")], del: [] }], scope: scopeOf([id], []), narrow: false, drop: NO_DROP, refill: [], emptied: [] });
    const direct = rowsOf<{ fp: string }>(
      await db.transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL TimeZone = 'UTC'`);
        await tx.execute(sql`SET LOCAL DateStyle = 'ISO, YMD'`);
        return tx.execute(sql.raw(`SELECT (${fpExpr("r")})::text AS fp FROM public.players r`));
      }),
    )[0]!.fp;
    expect((await recompute(db)).players![0]).toBe(direct);
  });
});
