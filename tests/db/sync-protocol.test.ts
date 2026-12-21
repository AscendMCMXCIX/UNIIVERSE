import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { PGlite } from "@electric-sql/pglite";
import { eq, sql, type SQL } from "drizzle-orm";
import { testDb } from "./helpers";
import { newDevice, removeFolders } from "./desktop-copy-harness";
import { openDesktopDb } from "../../apps/desktop/src/platform/db-create";
import { createDb, type DbHandle } from "@/server/db/create";
import type { Db } from "@/server/db/types";
import { canViewPlayerStats, hasPermission, STANDARD_PLAYER, type Capability, type Permission, type Session } from "@/server/auth/permissions";
import { mayOpenProfile } from "@/server/auth/profile-access";
import { accountMatches, players, rankSnapshots, riotAccounts } from "@/server/db/schema";
import { isShownPublicly } from "@/domain/social-links";
import { FixtureStaticProvider } from "@/server/riot/static/fixture";
import { syncStaticData } from "@/server/riot/static/sync";
import { seedDemoAccounts, seedDemoRoster } from "@/server/demo/seed";
import { getOrCreateTeam, listPlayers } from "@/server/repositories/team";
import { installCapture } from "@/server/sync/capture";
import { REPLICATED, replicatedTable } from "@/sync/prototype-catalogue";
import { syncScope } from "@/server/sync/scope";
import { pruneLog, pullChanges, snapshotPage, startSync } from "@/server/sync/pull";
import { copyWrite, NESTED_WRITE, pruneRetention } from "@/sync/apply";
import { syncNow, type SyncReport, type SyncState, type SyncStateStore, type SyncTransport } from "@/sync/client";
import type { SnapshotPage } from "@/sync/prototype-protocol";

/*
  The desktop sync prototype (docs/2.0/SYNC.md) end to end: a server database with the change log's
  triggers, the demo roster and its games, and desktop copies in their own in-memory PGlite
  databases, synced through a transport that calls the server's functions as the HTTPS endpoint
  will (the scope recomputed from the session on every call, every payload through JSON).

  Every check compares a copy with an oracle written here from the web's page gates
  (docs/PROFILE_VISIBILITY.md), not from the sync code: which players' profiles the pages list or
  open and whose statistics they show, the team rows for "view the team", the rank only with
  statistics, private social links only for their own member, and the account's secrets never. A
  copy must hold exactly what the oracle lists, row for row and value for value, after a first
  sync, after changes, after the viewer's rights change, and after the log was pruned or the server
  restored.

  With TEST_DATABASE_URL set, the server is real Postgres and one more check runs: a transaction
  still open when a client pulls is never skipped, whatever order transactions commit in.
*/

const rowsOf = <T,>(result: unknown): T[] => ((result as { rows?: T[] }).rows ?? (result as T[])) as T[];
/** The database's own message: Drizzle wraps it as "Failed query: ..." with the original in cause. */
const pgMessage = (err: unknown) => String((err as { cause?: { message?: string } } | null)?.cause?.message ?? (err as Error | null)?.message ?? err);
const list =(ids: readonly string[]): SQL => sql`(SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)::uuid)`;
const onPostgres = !!process.env.TEST_DATABASE_URL;

/** Fixed ids so that the personal-use player's Main account sorts first (the snapshot-page swap below relies on it). */
const SOLO_MAIN = "00000000-0000-4000-8000-000000000001";
const SOLO_ALT = "ffffffff-ffff-4fff-bfff-fffffffffff1";
const DAY = 86_400_000;
const RANK = ["tier", "division", "league_points", "ranked_wins", "ranked_losses", "rank_queue", "rank_updated_at"];

function session(fields: Partial<Session>): Session {
  return { userId: randomUUID(), role: "player", label: "Sync test", playerId: null, username: null, hasPassword: true, mustChangePassword: false, setupComplete: true, teamMember: true, admin: false, ...fields };
}

/* ---------- The oracle: what a viewer may hold, from the web's page gates ---------- */

interface Expectation {
  self: string | null;
  profile: string[];
  stats: string[];
  team: boolean;
}

/**
 * What the pages show this viewer, from their own gates (not from src/server/sync/scope.ts): the
 * profiles the Team, Players and Leaderboards pages list (the current members: listPlayers, behind
 * view-team, view-players or view-teammate-stats) and those that open (mayOpenProfile, behind
 * view-players; their own always), whose statistics show (canViewPlayerStats), and the team's rows
 * for view-team. view-matches alone lists and opens nobody: Team → Matches shows an empty state
 * without the statistics (the over-share fix, catalogue-privacy.md §3.2). The lineup's kept players
 * and the members a viewer's games name (the catalogue's K and C) are the catalogue's read path's,
 * which tests/db/sync-audience.test.ts holds to the pages: this prototype sends neither.
 */
async function expectation(server: Db, viewer: Session): Promise<Expectation> {
  const all = rowsOf<{ id: string }>(await server.execute(sql`SELECT id::text AS id FROM players ORDER BY id`)).map((r) => r.id);
  const has = (permission: Permission) => hasPermission(viewer, permission);
  const own = viewer.playerId && all.includes(viewer.playerId) ? [viewer.playerId] : [];
  const listed = has("view-team") || has("view-players") || has("view-teammate-stats") ? (await listPlayers(server, (await getOrCreateTeam(server)).id)).map((p) => p.id) : [];
  const opened: string[] = [];
  if (has("view-players")) for (const id of all) if (await mayOpenProfile(server, viewer, id)) opened.push(id);
  const profile = [...new Set([...listed, ...opened, ...own])].sort();
  return { self: own[0] ?? null, profile, stats: profile.filter((id) => canViewPlayerStats(viewer, id)), team: has("view-team") };
}

const accountsOf = (ids: readonly string[]): SQL => sql`(SELECT id FROM riot_accounts WHERE owner_type = 'player' AND player_id IN ${list(ids)})`;

/** Each replicated table's rows for a viewer, written independently of the catalogue. */
const ORACLE: Record<string, (e: Expectation, since: number | null) => SQL> = {
  teams: () => sql`TRUE`,
  patches: () => sql`TRUE`,
  champions: () => sql`TRUE`,
  champion_skins: () => sql`TRUE`,
  players: (e) => sql`t.id IN ${list(e.profile)}`,
  users: (e) => sql`t.player_id IN ${list(e.profile)}`,
  player_champion_pools: (e) => sql`t.player_id IN ${list(e.profile)}`,
  player_role_pools: (e) => sql`t.player_id IN ${list(e.profile)}`,
  riot_accounts: (e) => sql`t.owner_type = 'player' AND t.player_id IN ${list(e.profile)}`,
  account_matches: (e, since) => sql`t.account_id IN ${accountsOf(e.stats)} AND (${since}::bigint IS NULL OR t.game_creation >= ${since}::bigint)`,
  account_mastery: (e) => sql`t.account_id IN ${accountsOf(e.stats)}`,
  account_champion_history: (e) => sql`t.account_id IN ${accountsOf(e.stats)}`,
  rank_snapshots: (e, since) => sql`t.account_id IN ${accountsOf(e.stats)} AND (${since}::bigint IS NULL OR t.captured_at >= to_timestamp(${since}::bigint / 1000.0))`,
  lineups: (e) => (e.team ? sql`TRUE` : sql`FALSE`),
  lineup_slots: (e) => (e.team ? sql`TRUE` : sql`FALSE`),
  lineup_substitutes: (e) => (e.team ? sql`TRUE` : sql`FALSE`),
};

type Row = Record<string, unknown>;

/** A table's rows as JSON (the columns no viewer receives left out), sorted by key, timestamps in UTC. */
async function tableRows(db: Db, table: string, where: SQL): Promise<Row[]> {
  const spec = replicatedTable(table)!;
  const omit = JSON.stringify(spec.omit ?? []);
  const rows = await db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL TimeZone = 'UTC'`);
    return rowsOf<{ r: Row | string }>(await tx.execute(sql`SELECT to_jsonb(t) - ARRAY(SELECT jsonb_array_elements_text(${omit}::jsonb)) AS r FROM ${sql.raw(`"${table}"`)} t WHERE ${where}`));
  });
  const keyOf = (r: Row) => JSON.stringify(spec.key.map((c) => r[c]));
  return rows.map((x) => (typeof x.r === "string" ? (JSON.parse(x.r) as Row) : x.r)).sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : keyOf(a) > keyOf(b) ? 1 : 0));
}

/** What the viewer may see of a row that the oracle lists: the rank only with statistics, private links only for their own member. */
function visibleRow(table: string, row: Row, e: Expectation): Row {
  if (table === "riot_accounts" && !e.stats.includes(row.player_id as string)) return { ...row, ...Object.fromEntries(RANK.map((c) => [c, null])) };
  if (table === "players" && row.id !== e.self) {
    const links = row.social_links as Record<string, unknown> | null;
    const shown = links && typeof links === "object" ? Object.entries(links).filter(([, v]) => isShownPublicly(v)) : [];
    return { ...row, social_links: shown.length ? Object.fromEntries(shown) : null };
  }
  return row;
}

/** Asserts that a copy holds exactly what the viewer may see on the server now, nothing more, nothing less. */
async function expectCopy(copy: Db, server: Db, viewer: Session, { since = null }: { since?: number | null } = {}): Promise<void> {
  const e = await expectation(server, viewer);
  const mismatched: string[] = [];
  const first: { table: string; have: Row[]; want: Row[] }[] = [];
  for (const { table } of REPLICATED) {
    const want = (await tableRows(server, table, ORACLE[table]!(e, since))).map((r) => visibleRow(table, r, e));
    const have = await tableRows(copy, table, sql`TRUE`);
    if (!isDeepStrictEqual(have, want)) {
      mismatched.push(`${table}: ${have.length} held, ${want.length} expected`);
      first.push({ table, have, want });
    }
  }
  if (first.length) expect(first[0]!.have, `${first[0]!.table} (all mismatches: ${mismatched.join("; ")})`).toEqual(first[0]!.want);
}

/* ---------- The desktop side: copies and an in-process transport ---------- */

interface TransportOptions {
  pageLimit?: number;
  pullLimit?: number;
  since?: number | null;
  /** Called with each snapshot page before the client sees it (to change the server between pages). */
  onPage?: (page: SnapshotPage) => Promise<void>;
  /** Called before each pull, before it waits for the server's older transactions (to change the server between a snapshot and its pull). */
  beforePull?: () => Promise<void>;
  /** Before the sync's first pull, wait for the transactions running then to finish (`settled`); on unless a test holds one open itself. */
  settle?: boolean;
}

/*
  A pull carries a log entry once every older transaction has finished (src/server/sync/capture.ts),
  and on Postgres "every" means the whole server: transaction ids are the server's, not one
  database's. The other test files write to their own databases on the same server (their
  migrations are long transactions), so before a sync's first pull, which must carry every write
  committed so far (those of a snapshot's pages included), the transport waits for the
  transactions running then: a probe takes a transaction id after those writes, and the wait ends
  when the server's oldest running transaction is younger than it. The sync's later pulls page
  below the horizon the first one reached. On a busy server a device's pull trails its own write
  in the same way, which is why a write's response can carry the cursor it wrote at
  (docs/2.0/SYNC.md §9).
*/
async function settled(server: Db): Promise<void> {
  const probe = rowsOf<{ x: string }>(await server.execute(sql`SELECT pg_current_xact_id()::text AS x`))[0]!.x;
  const deadline = Date.now() + 20_000;
  while (!rowsOf<{ passed: boolean }>(await server.execute(sql`SELECT pg_snapshot_xmin(pg_current_snapshot()) > ${probe}::xid8 AS passed`))[0]!.passed) {
    if (Date.now() > deadline) throw new Error("The server's older transactions were still running after 20 seconds.");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** As the HTTPS endpoint will: the scope from the session on every call, the payload through JSON. */
function transport(server: Db, viewer: () => Session, options: TransportOptions = {}): SyncTransport {
  const wire = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  let waitBeforePull = options.settle !== false;
  const scope = async () => {
    const s = await syncScope(server, viewer());
    if (!s) throw new Error("This session may not sync.");
    return s;
  };
  return {
    start: async () => wire(await startSync(server, await scope())),
    snapshot: async (table, after, owners) => {
      const page = await snapshotPage(server, await scope(), table, wire(after), { owners: owners ? wire(owners) : undefined, limit: options.pageLimit, since: options.since });
      await options.onPage?.(page);
      return wire(page);
    },
    pull: async (cursor) => {
      await options.beforePull?.();
      if (waitBeforePull) {
        waitBeforePull = false;
        await settled(server);
      }
      return wire(await pullChanges(server, await scope(), cursor, { limit: options.pullLimit, since: options.since }));
    },
  };
}

interface Copy {
  db: Db;
  viewer: Session;
  store: SyncStateStore & { state: SyncState | null };
  sync(options?: TransportOptions, maxPulls?: number): Promise<SyncReport>;
}

describe("the desktop sync prototype", () => {
  let server: DbHandle;
  let db: Db;
  const copies: DbHandle[] = [];
  let top: string, mid: string, jungle: string, adc: string, support: string, solo: string;
  let member: Session, limited: Session, personal: Session, admin: Session;
  let memberCopy: Copy, limitedCopy: Copy, personalCopy: Copy, adminCopy: Copy;

  /** A copy in memory, or the desktop's own (`desktop`: the worker opened, checked and migrated it), with no saved sync state. */
  async function newCopy(viewer: Session, defaults: TransportOptions = {}, desktop?: DbHandle): Promise<Copy> {
    let handle = desktop;
    if (!handle) {
      handle = await createDb({ mode: "pglite-memory" });
      copies.push(handle);
      // Read-only, as the device's copy is once migrated (apps/desktop/src/platform/db-prepare.ts):
      // every sync write asks to write (src/sync/apply.ts: copyWrite and pruneRetention; src/sync/client.ts:
      // clearCopy, through copyWrite).
      await handle.db.execute(sql`SET default_transaction_read_only = on`);
    }
    const { db: copyDb } = handle;
    // One run at a time, as the desktop's lock across its windows will (src/sync/client.ts, exclusive).
    let running: Promise<void> = Promise.resolve();
    const store: Copy["store"] = {
      state: null,
      load: async () => (store.state ? structuredClone(store.state) : null),
      save: async (state) => {
        store.state = state ? structuredClone(state) : null;
      },
      exclusive: <T,>(run: () => Promise<T>) => {
        const turn = running.then(run);
        running = turn.then(
          () => undefined,
          () => undefined,
        );
        return turn;
      },
    };
    const copy: Copy = {
      db: copyDb,
      viewer,
      store,
      sync: (options = {}, maxPulls = 1000) => syncNow(copyDb, transport(db, () => copy.viewer, { ...defaults, ...options }), store, { maxPulls }),
    };
    return copy;
  }

  const logSize = async () => Number(rowsOf<{ n: number }>(await db.execute(sql`SELECT count(*)::int AS n FROM sync_log`))[0]!.n);
  /** The copy's saved scope is the server's: nothing of it is left to read again at the next pull. */
  const holdsScope = async (copy: Copy) => expect(copy.store.state!.scope.digest).toBe((await syncScope(db, copy.viewer))!.digest);
  /** A sync that narrows the copy, then stops before it saves the scope it reached (the app closes). */
  async function stoppedSync(copy: Copy): Promise<void> {
    const save = copy.store.save;
    copy.store.save = async (state) => {
      if (state?.scope.digest && state.scope.digest !== copy.store.state?.scope.digest) throw new Error("The app closed.");
      await save(state);
    };
    try {
      await expect(copy.sync()).rejects.toThrow("The app closed.");
    } finally {
      copy.store.save = save;
    }
  }

  beforeAll(async () => {
    server = await testDb();
    db = server.db;
    // The log first: every write of the seed below is captured, as every write after the migration will be.
    await installCapture(db);
    await syncStaticData(db, new FixtureStaticProvider(), { fingerprint: false });
    await seedDemoRoster(db);
    await seedDemoAccounts(db);
    // The demo seed starts some inserts without awaiting them: wait until the tables stop changing.
    for (let last = "", i = 0; ; i++) {
      const [row] = rowsOf<{ s: string }>(await db.execute(sql`SELECT (SELECT count(*) FROM account_mastery) || '/' || (SELECT count(*) FROM account_champion_history) || '/' || (SELECT count(*) FROM sync_log) AS s`));
      if (row!.s === last) break;
      if (i > 100) throw new Error("The demo seed never settled.");
      last = row!.s;
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    const roster = rowsOf<{ id: string; display_name: string }>(await db.execute(sql`SELECT id, display_name FROM players`));
    const id = (name: string) => roster.find((p) => p.display_name === name)!.id;
    [top, mid, jungle, adc, support] = [id("Demo Top"), id("Demo Mid"), id("Demo Jungle"), id("Demo ADC"), id("Demo Support")];

    // Every demo account ranked, so the rank's redaction shows; a password and a login on a linked account, so their omission shows.
    await db.execute(sql`UPDATE riot_accounts SET tier = 'PLATINUM', division = 'IV', league_points = 12, ranked_wins = 30, ranked_losses = 25, rank_queue = 'solo', rank_updated_at = now() WHERE tier IS NULL`);
    await db.execute(sql`UPDATE users SET password_hash = 'not-a-real-hash', last_login_at = now(), must_change_password = true WHERE player_id IS NOT NULL`);

    // A personal-use player (players.team_member false) with two accounts, games of two ages and a rank history.
    const team = await getOrCreateTeam(db);
    const [soloRow] = await db.insert(players).values({ teamId: team.id, displayName: "Solo Test", group: "main", teamMember: false, socialLinks: { twitch: { value: "https://www.twitch.tv/solo_test_live", public: false } } }).returning({ id: players.id });
    solo = soloRow!.id;
    const rank = { tier: "GOLD", division: "II", leaguePoints: 40, rankedWins: 10, rankedLosses: 8, rankQueue: "solo", rankUpdatedAt: new Date() };
    await db.insert(riotAccounts).values([
      { id: SOLO_MAIN, ownerType: "player", playerId: solo, gameName: "Solo One", tagLine: "TEST", platform: "euw1", puuid: "test-solo-one", label: "main", ...rank },
      { id: SOLO_ALT, ownerType: "player", playerId: solo, gameName: "Solo Two", tagLine: "TEST", platform: "euw1", puuid: "test-solo-two", label: "alt", ...rank },
    ]);
    await db.insert(accountMatches).values([
      { accountId: SOLO_MAIN, matchId: "TEST_RECENT", gameCreation: Date.now() - DAY, queueId: 420, championId: "Ahri", role: "MID", win: true },
      { accountId: SOLO_MAIN, matchId: "TEST_OLD", gameCreation: Date.now() - 100 * DAY, queueId: 420, championId: "Ahri", role: "MID", win: false },
    ]);
    await db.insert(rankSnapshots).values([
      { accountId: SOLO_MAIN, queue: "solo", tier: "GOLD", division: "II", leaguePoints: 40, wins: 10, losses: 8, capturedAt: new Date(Date.now() - DAY) },
      { accountId: SOLO_MAIN, queue: "solo", tier: "GOLD", division: "III", leaguePoints: 80, wins: 8, losses: 8, capturedAt: new Date(Date.now() - 100 * DAY) },
    ]);

    member = session({ playerId: top });
    limited = session({ playerId: mid, capabilities: ["view-team", "view-players", "view-matches", "edit-own-profile", "manage-own-riot-accounts"] });
    personal = session({ playerId: solo, teamMember: false });
    admin = session({ admin: true });
  });

  afterAll(async () => {
    for (const handle of copies) await handle.close();
    await server?.close();
  });

  it("refuses a session that may not sync: none, or one still in first-time setup", async () => {
    expect(await syncScope(db, null)).toBeNull();
    expect(await syncScope(db, session({ userId: null }))).toBeNull();
    expect(await syncScope(db, session({ playerId: top, mustChangePassword: true }))).toBeNull();
    expect(await syncScope(db, session({ playerId: top, setupComplete: false }))).toBeNull();
    expect(await syncScope(db, member)).not.toBeNull();
  });

  it("copies exactly what each viewer may hold on a first sync", async () => {
    memberCopy = await newCopy(member);
    limitedCopy = await newCopy(limited);
    personalCopy = await newCopy(personal);
    adminCopy = await newCopy(admin);
    for (const copy of [memberCopy, limitedCopy, personalCopy, adminCopy]) {
      const report = await copy.sync();
      expect(report.snapshot).toBe(true);
      await expectCopy(copy.db, db, copy.viewer);
      await holdsScope(copy);
    }
    // The same facts stated directly, besides the oracle.
    const ids = async (copy: Copy, q: SQL) => rowsOf<{ id: string }>(await copy.db.execute(q)).map((r) => r.id);
    expect(await ids(memberCopy, sql`SELECT id FROM players`)).not.toContain(solo);
    expect(await ids(memberCopy, sql`SELECT id FROM riot_accounts`)).not.toContain(SOLO_MAIN);
    expect(await ids(adminCopy, sql`SELECT id FROM players`)).toContain(solo);
    expect(await ids(personalCopy, sql`SELECT id FROM players`)).toEqual([solo]);
    expect(await ids(personalCopy, sql`SELECT id FROM lineups`)).toEqual([]);
    expect(await ids(limitedCopy, sql`SELECT id FROM riot_accounts WHERE tier IS NOT NULL`)).toEqual(await ids(limitedCopy, sql`SELECT id FROM riot_accounts WHERE player_id = ${mid}`));
    expect(await ids(limitedCopy, sql`SELECT DISTINCT a.player_id AS id FROM account_matches m JOIN riot_accounts a ON a.id = m.account_id`)).toEqual([mid]);
    // The administrator sees the private link's absence like everyone but its member.
    expect(rowsOf<{ s: unknown }>(await adminCopy.db.execute(sql`SELECT social_links AS s FROM players WHERE id = ${solo}`))[0]!.s).toBeNull();
    expect(rowsOf<{ s: unknown }>(await personalCopy.db.execute(sql`SELECT social_links AS s FROM players WHERE id = ${solo}`))[0]!.s).toEqual({ twitch: { value: "https://www.twitch.tv/solo_test_live", public: false } });
    for (const copy of [memberCopy, adminCopy]) {
      const [secrets] = rowsOf<{ n: number }>(await copy.db.execute(sql`SELECT count(*)::int AS n FROM users WHERE password_hash IS NOT NULL OR last_login_at IS NOT NULL OR must_change_password`));
      expect(secrets!.n).toBe(0);
    }
  });

  it("gives a member with view-matches alone their own profile and statistics only (the over-share fix)", async () => {
    // No page lists or opens a teammate for them: phase 8's scope let view-matches alone hold every member's profile.
    const viewer = session({ playerId: support, capabilities: ["view-matches"] });
    const copy = await newCopy(viewer);
    expect((await copy.sync()).snapshot).toBe(true);
    await expectCopy(copy.db, db, viewer);
    await holdsScope(copy);
    const ids = async (q: SQL) => rowsOf<{ id: string }>(await copy.db.execute(q)).map((r) => r.id);
    expect(await ids(sql`SELECT id FROM players`)).toEqual([support]);
    expect(await ids(sql`SELECT id FROM riot_accounts WHERE player_id <> ${support}`)).toEqual([]);
    expect(await ids(sql`SELECT id FROM lineups`)).toEqual([]);
  });

  it("writes a copy only through the sync, as on the device, whose copy is read-only", async () => {
    // Every copy here was synced on a read-only session (newCopy): the sync asked to write.
    expect(rowsOf(await memberCopy.db.execute(sql`SHOW default_transaction_read_only`))).toEqual([{ default_transaction_read_only: "on" }]);
    const names = sql`SELECT id, display_name FROM players ORDER BY id`;
    const before = rowsOf(await memberCopy.db.execute(names));
    expect(before.length).toBeGreaterThan(0);
    const refused = await memberCopy.db.execute(sql`UPDATE players SET display_name = 'Changed on the device'`).then(() => null, (err: unknown) => err);
    expect(pgMessage(refused)).toMatch(/read-only transaction/);
    expect(rowsOf(await memberCopy.db.execute(names))).toEqual(before);
    // Each sync write is a transaction of its own: inside another, even a read-write one, it would be a
    // savepoint whose replica mode outlasts it, so it refuses. The outer transaction is rolled back
    // either way, so a write that ran anyway changes nothing here and fails on the message.
    const writes: ((tx: Db) => Promise<unknown>)[] = [
      (tx) => copyWrite(tx, (inner) => inner.execute(sql`UPDATE players SET display_name = 'Written inside another transaction'`)),
      (tx) => pruneRetention(tx, Date.now()),
    ];
    for (const write of writes) {
      const nested = await memberCopy.db
        .transaction(
          async (tx) => {
            await write(tx as unknown as Db);
            throw new Error("rolled back: the write ran inside another transaction");
          },
          { accessMode: "read write" },
        )
        .then(() => null, (err: unknown) => err);
      expect((nested as Error | null)?.message).toBe(NESTED_WRITE);
    }
    expect(rowsOf(await memberCopy.db.execute(names))).toEqual(before);
  });

  it("never sends a column, table or owner the viewer may not hold, whatever the client asks for", async () => {
    const memberScope = (await syncScope(db, member))!;
    const personalScope = (await syncScope(db, personal))!;
    const users = await snapshotPage(db, memberScope, "users", null);
    expect(users.rows.length).toBeGreaterThan(0);
    expect(users.cols).not.toEqual(expect.arrayContaining(["password_hash"]));
    for (const secret of ["password_hash", "must_change_password", "temporary_password_expires_at", "last_login_at", "setup_progress", "custom_capabilities", "access_groups"]) expect(users.cols).not.toContain(secret);
    expect((await snapshotPage(db, personalScope, "lineups", null)).rows).toEqual([]);
    expect((await snapshotPage(db, memberScope, "players", null, { owners: [solo] })).rows).toEqual([]);
    expect((await snapshotPage(db, memberScope, "account_matches", null, { owners: [SOLO_MAIN] })).rows).toEqual([]);
    await expect(snapshotPage(db, memberScope, "sessions", null)).rejects.toThrow(/Not a replicated table/);
    await expect(snapshotPage(db, memberScope, "match_details", null)).rejects.toThrow(/Not a replicated table/);
  });

  it("replays the whole log into the same copy as a snapshot", async () => {
    // A copy that skips the snapshot and reads the log from its first entry: proves the triggers caught every write of the seed.
    const replay = await newCopy(member, { pullLimit: 500 });
    const scope = (await startSync(db, (await syncScope(db, member))!)).scope;
    replay.store.state = { cursor: "0.0", scope };
    const report = await replay.sync();
    expect(report.snapshot).toBe(false);
    expect(report.pulls).toBeGreaterThan(1);
    await expectCopy(replay.db, db, member);
  });

  it("carries inserts, updates and deletes in a pull, and nothing for changes the viewer cannot see", async () => {
    const adcAccount = rowsOf<{ id: string }>(await db.execute(sql`SELECT id FROM riot_accounts WHERE player_id = ${adc}`))[0]!.id;
    const supportAccount = rowsOf<{ id: string }>(await db.execute(sql`SELECT id FROM riot_accounts WHERE player_id = ${support}`))[0]!.id;
    await db.execute(sql`INSERT INTO player_champion_pools (player_id, slot, champion_id, position) VALUES (${jungle}, 'secondary', 'Ahri', 9)`);
    await db.execute(sql`UPDATE players SET display_name = 'Demo ADC (renamed)', social_links = '{"youtube": {"value": "https://www.youtube.com/@DemoAdc", "public": true}, "discord": {"value": "demo.adc.private", "public": false}}'::jsonb WHERE id = ${adc}`);
    await db.execute(sql`UPDATE riot_accounts SET tier = 'DIAMOND', division = 'I', league_points = 99 WHERE id = ${adcAccount}`);
    await db.execute(sql`DELETE FROM lineup_substitutes WHERE role = 'TOP'`);
    await db.execute(sql`DELETE FROM account_matches WHERE account_id = ${supportAccount} AND match_id = (SELECT max(match_id) FROM account_matches WHERE account_id = ${supportAccount})`);
    await db.insert(accountMatches).values({ accountId: adcAccount, matchId: "TEST_NEW", gameCreation: Date.now() - 3_600_000, queueId: 420, championId: "Jinx", role: "ADC", win: true });
    await db.execute(sql`UPDATE riot_accounts SET league_points = 41 WHERE id = ${SOLO_MAIN}`);

    const report = await memberCopy.sync();
    expect(report.snapshot).toBe(false);
    expect(report.upserted).toBeGreaterThan(0);
    expect(report.deleted).toBeGreaterThan(0);
    for (const copy of [memberCopy, limitedCopy, personalCopy, adminCopy]) {
      if (copy !== memberCopy) await copy.sync();
      await expectCopy(copy.db, db, copy.viewer);
    }
    // The personal-use player's copy received only its own account's change. After the wait for older
    // transactions (settled) the change is below the pull's horizon, as the administrator's pull from
    // the same cursor shows: the personal pull is empty because of its scope, not its horizon.
    const before = await logSize();
    await db.execute(sql`UPDATE players SET display_name = 'Demo Top (changed)' WHERE id = ${top}`);
    expect(await logSize()).toBe(before + 1);
    await settled(db);
    const cursor = personalCopy.store.state!.cursor;
    const pulled = await pullChanges(db, (await syncScope(db, personal))!, cursor);
    expect(pulled.changes).toEqual([]);
    const seen = (await pullChanges(db, (await syncScope(db, admin))!, cursor)).changes.find((c) => c.t === "players");
    expect(seen?.rows.map((row) => row[seen.cols.indexOf("id")]) ?? []).toContain(top);
  });

  it("logs nothing for an update that changes nothing a copy holds", async () => {
    const before = await logSize();
    await db.execute(sql`UPDATE players SET display_name = display_name`);
    await db.execute(sql`UPDATE users SET last_login_at = now(), password_hash = 'another-test-hash' WHERE player_id IS NOT NULL`);
    await db.execute(sql`UPDATE riot_accounts SET tier = tier`);
    expect(await logSize()).toBe(before);
    await db.execute(sql`UPDATE users SET display_name = display_name || '.' WHERE player_id = ${jungle} OR player_id IN (SELECT player_id FROM users WHERE player_id IS NOT NULL LIMIT 1)`);
    expect(await logSize()).toBeGreaterThan(before);
  });

  it("removes a teammate who leaves the team and brings them back in full", async () => {
    await db.update(players).set({ teamMember: false }).where(eq(players.id, jungle));
    for (const copy of [memberCopy, limitedCopy, adminCopy]) {
      const report = await copy.sync();
      expect(report.snapshot).toBe(false);
      await expectCopy(copy.db, db, copy.viewer);
    }
    expect(rowsOf(await memberCopy.db.execute(sql`SELECT 1 FROM players WHERE id = ${jungle}`))).toHaveLength(0);
    expect(rowsOf(await memberCopy.db.execute(sql`SELECT 1 FROM player_champion_pools WHERE player_id = ${jungle}`))).toHaveLength(0);
    expect(rowsOf(await memberCopy.db.execute(sql`SELECT 1 FROM account_matches m JOIN riot_accounts a ON a.id = m.account_id WHERE a.player_id = ${jungle}`))).toHaveLength(0);
    await db.update(players).set({ teamMember: true }).where(eq(players.id, jungle));
    for (const copy of [memberCopy, limitedCopy, adminCopy]) {
      await copy.sync();
      await expectCopy(copy.db, db, copy.viewer);
    }
  });

  it("reads a teammate in full again who left and returned around a sync that stopped after narrowing the copy", async () => {
    const copy = await newCopy(member);
    await copy.sync();
    await db.update(players).set({ teamMember: false }).where(eq(players.id, jungle));
    try {
      await stoppedSync(copy);
      expect(rowsOf(await copy.db.execute(sql`SELECT 1 FROM player_champion_pools WHERE player_id = ${jungle}`))).toHaveLength(0);
    } finally {
      await db.update(players).set({ teamMember: true }).where(eq(players.id, jungle));
    }
    // Back before the next sync, which must read them in full: rows that never changed have no log entry to bring them.
    await copy.sync();
    await expectCopy(copy.db, db, member);
    await holdsScope(copy);
  });

  it("reads in full again a team right, teammates' statistics or the viewer's own player lost and regained around a sync that stopped", async () => {
    const all: Capability[] = [...STANDARD_PLAYER];
    const without = (v: Session, right: Capability): Session => ({ ...v, capabilities: v.capabilities!.filter((c) => c !== right) });
    const cases: Array<{ name: string; viewer: Session; away: (v: Session) => Session }> = [
      { name: "the team's rows (view-team)", viewer: session({ playerId: mid, capabilities: all }), away: (v) => without(v, "view-team") },
      { name: "teammates' statistics", viewer: session({ playerId: mid, capabilities: all }), away: (v) => without(v, "view-teammate-stats") },
      { name: "the viewer's own player", viewer: session({ playerId: mid, capabilities: all }), away: (v) => ({ ...v, playerId: null }) },
    ];
    const failures: string[] = [];
    for (const { name, viewer, away } of cases) {
      const copy = await newCopy(viewer);
      await copy.sync();
      copy.viewer = away(viewer);
      await stoppedSync(copy);
      copy.viewer = viewer;
      await copy.sync();
      try {
        await expectCopy(copy.db, db, viewer);
        await holdsScope(copy);
      } catch (err) {
        failures.push(`${name}: ${(err as Error).message.split("\n")[0]}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("runs one sync at a time on a copy", async () => {
    const copy = await newCopy(member);
    await copy.sync();
    await db.update(players).set({ teamMember: false }).where(eq(players.id, jungle));
    let firstDone!: () => void;
    const first = new Promise<void>((resolve) => (firstDone = resolve));
    try {
      // Two runs start at once; the second pulls once the first is done and the teammate is back.
      const a = copy.sync().finally(firstDone);
      const b = copy.sync({
        beforePull: async () => {
          await first;
          await db.update(players).set({ teamMember: true }).where(eq(players.id, jungle));
        },
      });
      await Promise.all([a, b]);
    } finally {
      await db.update(players).set({ teamMember: true }).where(eq(players.id, jungle));
    }
    await copy.sync();
    await expectCopy(copy.db, db, member);
    await holdsScope(copy);
  });

  it("reads a teammate in full again who left while their rows were read, and returned before the next sync", async () => {
    const copy = await newCopy(member);
    await copy.sync();
    await db.update(players).set({ teamMember: false }).where(eq(players.id, jungle));
    await copy.sync();
    await db.update(players).set({ teamMember: true }).where(eq(players.id, jungle));
    let left = false;
    try {
      // The pull sees them back; they leave again once the first page of their rows is read.
      await copy.sync({
        pageLimit: 1,
        onPage: async () => {
          if (left) return;
          left = true;
          await db.update(players).set({ teamMember: false }).where(eq(players.id, jungle));
        },
      });
      expect(left).toBe(true);
    } finally {
      await db.update(players).set({ teamMember: true }).where(eq(players.id, jungle));
    }
    await copy.sync();
    await expectCopy(copy.db, db, member);
    await holdsScope(copy);
  });

  it("reads again what a change of scope hid while a copy started", async () => {
    const copy = await newCopy(member);
    let left = false;
    let back = false;
    try {
      // A teammate leaves once the first page is read, and is back before the first pull.
      await copy.sync({
        onPage: async () => {
          if (left) return;
          left = true;
          await db.update(players).set({ teamMember: false }).where(eq(players.id, jungle));
        },
        beforePull: async () => {
          if (back || !left) return;
          back = true;
          await db.update(players).set({ teamMember: true }).where(eq(players.id, jungle));
        },
      });
      expect(back).toBe(true);
    } finally {
      await db.update(players).set({ teamMember: true }).where(eq(players.id, jungle));
    }
    await expectCopy(copy.db, db, member);
    await holdsScope(copy);
  });

  it("ignores a table a newer server sends that this client does not know", async () => {
    const copy = await newCopy(member);
    const base = transport(db, () => member);
    const digest = async () => (await syncScope(db, member))!.digest;
    const newer: SyncTransport = {
      start: async () => {
        const start = await base.start();
        return { ...start, tables: [...start.tables, "a_newer_table"] };
      },
      snapshot: async (table, after, owners) => (table === "a_newer_table" ? { t: table, cols: ["id"], rows: [["x"]], next: null, digest: await digest() } : base.snapshot(table, after, owners)),
      pull: async (cursor) => {
        const result = await base.pull(cursor);
        return { ...result, changes: [...result.changes, { t: "a_newer_table", cols: ["id"], rows: [["x"]], del: [] }] };
      },
    };
    expect(await syncNow(copy.db, newer, copy.store, { maxPulls: 1000 })).toMatchObject({ snapshot: true, complete: true });
    await expectCopy(copy.db, db, member);
  });

  it("gives teammates' statistics, the rank included, only with view-teammate-stats, and takes them back", async () => {
    limited.capabilities = [...limited.capabilities!, "view-teammate-stats"];
    let report = await limitedCopy.sync();
    expect(report.upserted).toBeGreaterThan(0);
    await expectCopy(limitedCopy.db, db, limited);
    expect(rowsOf(await limitedCopy.db.execute(sql`SELECT 1 FROM riot_accounts WHERE tier IS NULL`))).toHaveLength(0);
    limited.capabilities = limited.capabilities.filter((c) => c !== "view-teammate-stats");
    report = await limitedCopy.sync();
    expect(report.removedByScope).toBeGreaterThan(0);
    await expectCopy(limitedCopy.db, db, limited);
  });

  it("moves an account's rows with the account when it changes owner", async () => {
    await db.execute(sql`UPDATE riot_accounts SET player_id = ${solo} WHERE player_id = ${adc}`);
    for (const copy of [memberCopy, limitedCopy, personalCopy, adminCopy]) {
      await copy.sync();
      await expectCopy(copy.db, db, copy.viewer);
    }
    expect(rowsOf(await personalCopy.db.execute(sql`SELECT 1 FROM account_matches WHERE match_id = 'TEST_NEW'`))).toHaveLength(1);
    expect(rowsOf(await memberCopy.db.execute(sql`SELECT 1 FROM account_matches WHERE match_id = 'TEST_NEW'`))).toHaveLength(0);
    await db.execute(sql`UPDATE riot_accounts SET player_id = ${adc} WHERE player_id = ${solo} AND id NOT IN (${SOLO_MAIN}, ${SOLO_ALT})`);
    for (const copy of [memberCopy, limitedCopy, personalCopy, adminCopy]) {
      await copy.sync();
      await expectCopy(copy.db, db, copy.viewer);
    }
  });

  it("applies a Main label that moved between two accounts in one pull", async () => {
    const swap = async (main: string, alt: string) => {
      await db.transaction(async (tx) => {
        await tx.execute(sql`UPDATE riot_accounts SET label = 'alt' WHERE id = ${alt}`);
        await tx.execute(sql`UPDATE riot_accounts SET label = 'main' WHERE id = ${main}`);
      });
    };
    await swap(SOLO_ALT, SOLO_MAIN);
    for (const copy of [personalCopy, adminCopy]) {
      await copy.sync();
      await expectCopy(copy.db, db, copy.viewer);
    }
    await swap(SOLO_MAIN, SOLO_ALT);
    for (const copy of [personalCopy, adminCopy]) {
      await copy.sync();
      await expectCopy(copy.db, db, copy.viewer);
    }
  });

  it("applies a Main label that moved between two snapshot pages", async () => {
    let swapped = false;
    const copy = await newCopy(personal, {
      pageLimit: 1,
      onPage: async (page) => {
        // The first page holds SOLO_MAIN as the Main; the second will hold SOLO_ALT as the Main, while the copy still has SOLO_MAIN as one.
        if (page.t !== "riot_accounts" || swapped) return;
        swapped = true;
        expect(page.rows[0]![page.cols.indexOf("id")]).toBe(SOLO_MAIN);
        await db.transaction(async (tx) => {
          await tx.execute(sql`UPDATE riot_accounts SET label = 'alt' WHERE id = ${SOLO_MAIN}`);
          await tx.execute(sql`UPDATE riot_accounts SET label = 'main' WHERE id = ${SOLO_ALT}`);
        });
      },
    });
    await copy.sync();
    expect(swapped).toBe(true);
    await expectCopy(copy.db, db, personal);
  });

  it("keeps the copy within its retention window and never shortens the server's", async () => {
    const since = Date.now() - 30 * DAY;
    const windowed = await newCopy(personal, { since });
    await windowed.sync();
    await expectCopy(windowed.db, db, personal, { since });
    expect(rowsOf(await windowed.db.execute(sql`SELECT 1 FROM account_matches WHERE match_id = 'TEST_OLD'`))).toHaveLength(0);
    // A copy that held everything (brought up to date first) prunes locally; the server keeps every row.
    await personalCopy.sync();
    const serverRows = async () => rowsOf<{ n: number }>(await db.execute(sql`SELECT count(*)::int AS n FROM account_matches`))[0]!.n;
    const before = await serverRows();
    expect(await pruneRetention(personalCopy.db, since)).toBeGreaterThan(0);
    expect(await serverRows()).toBe(before);
    await expectCopy(personalCopy.db, db, personal, { since });
  });

  it.skipIf(!onPostgres)("never skips a transaction that was still open when a client pulled", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let opened!: () => void;
    const open = new Promise<void>((resolve) => (opened = resolve));
    // An older transaction writes and stays open; a younger one writes and commits.
    const older = db.transaction(async (tx) => {
      await tx.execute(sql`UPDATE players SET display_name = 'Demo Jungle (older)' WHERE id = ${jungle}`);
      opened();
      await held;
    });
    await open;
    const names = async () => Object.fromEntries(rowsOf<{ id: string; display_name: string }>(await memberCopy.db.execute(sql`SELECT id, display_name FROM players`)).map((r) => [r.id, r.display_name]));
    try {
      await db.execute(sql`UPDATE players SET display_name = 'Demo Mid (younger)' WHERE id = ${mid}`);
      // No wait for the transactions running now: this test holds one of them open itself.
      await memberCopy.sync({ settle: false });
      // The younger transaction's change waits too: a cursor past it would skip the older one when it commits.
      expect((await names())[mid]).not.toBe("Demo Mid (younger)");
    } finally {
      release();
      await older;
    }
    await memberCopy.sync();
    expect((await names())[jungle]).toBe("Demo Jungle (older)");
    expect((await names())[mid]).toBe("Demo Mid (younger)");
    await expectCopy(memberCopy.db, db, member);
  });

  it.skipIf(!onPostgres)("starts a copy at a cursor that misses no transaction still open when it started", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let opened!: () => void;
    const open = new Promise<void>((resolve) => (opened = resolve));
    // An older transaction writes and stays open while a new copy starts; a younger one writes and commits first.
    const older = db.transaction(async (tx) => {
      await tx.execute(sql`UPDATE players SET display_name = 'Demo Support (older)' WHERE id = ${support}`);
      opened();
      await held;
    });
    await open;
    const starting = await newCopy(member);
    const names = async () => Object.fromEntries(rowsOf<{ id: string; display_name: string }>(await starting.db.execute(sql`SELECT id, display_name FROM players`)).map((r) => [r.id, r.display_name]));
    try {
      await db.execute(sql`UPDATE players SET display_name = 'Demo Top (younger)' WHERE id = ${top}`);
      // No wait for the transactions running now: this test holds one of them open itself.
      expect((await starting.sync({ settle: false })).snapshot).toBe(true);
      // The snapshot read the open transaction's row as it was, and the younger one's as committed.
      expect((await names())[support]).not.toBe("Demo Support (older)");
      expect((await names())[top]).toBe("Demo Top (younger)");
    } finally {
      release();
      await older;
    }
    // The start cursor is below the transaction that was open, so a later pull carries its change. A
    // cursor past it (a fresh transaction id, or the snapshot's xmax once a younger one has committed)
    // would skip it for good.
    await starting.sync();
    expect((await names())[support]).toBe("Demo Support (older)");
    await expectCopy(starting.db, db, member);
  });

  it("starts a copy again from a snapshot when the log was pruned past its cursor, or the cursor is another database's", async () => {
    const stale = structuredClone(memberCopy.store.state!);
    await db.execute(sql`UPDATE players SET display_name = 'Demo Top (after the stale cursor)' WHERE id = ${top}`);
    await memberCopy.sync();
    expect(await pruneLog(db, new Date(Date.now() + 60_000))).toBeGreaterThan(0);
    expect(await logSize()).toBe(0);
    // A copy at the newest cursor carries on: the pruned entries were all behind it.
    await db.execute(sql`UPDATE players SET display_name = 'Demo Top (after the prune)' WHERE id = ${top}`);
    expect((await memberCopy.sync()).snapshot).toBe(false);
    await expectCopy(memberCopy.db, db, member);
    // A copy whose cursor is behind the pruned entries starts again.
    memberCopy.store.state = stale;
    let report = await memberCopy.sync();
    expect(report.snapshot).toBe(true);
    await expectCopy(memberCopy.db, db, member);
    // A cursor from another database (a restore from a backup), and one that is not a cursor at all.
    for (const cursor of ["999999999999.0", "not-a-cursor"]) {
      memberCopy.store.state = { ...memberCopy.store.state!, cursor };
      report = await memberCopy.sync();
      expect(report.snapshot).toBe(true);
      await expectCopy(memberCopy.db, db, member);
    }
  });

  it("says whether a sync caught up, and pulls after a resync met on its last allowed pull", async () => {
    const copy = await newCopy(member);
    expect(await copy.sync()).toMatchObject({ snapshot: true, complete: true });
    // Three changes at one entry a pull: a sync allowed two pulls stops short, and says so.
    for (const step of ["one", "two", "three"]) await db.execute(sql`UPDATE players SET display_name = ${`Demo Top (caught up? ${step})`} WHERE id = ${top}`);
    let report = await copy.sync({ pullLimit: 1 }, 2);
    expect(report).toMatchObject({ pulls: 2, complete: false, cursor: copy.store.state!.cursor });
    report = await copy.sync({ pullLimit: 1 });
    expect(report).toMatchObject({ snapshot: false, complete: true, cursor: copy.store.state!.cursor });
    await expectCopy(copy.db, db, member);
    // The log pruned past the copy's cursor: its one allowed pull meets the resync, and the snapshot still gets its pull.
    await db.execute(sql`UPDATE players SET display_name = 'Demo Top (pruned past the copy)' WHERE id = ${top}`);
    expect(await pruneLog(db, new Date(Date.now() + 60_000))).toBeGreaterThan(0);
    report = await copy.sync({}, 1);
    expect(report).toMatchObject({ snapshot: true, pulls: 2, complete: true, cursor: copy.store.state!.cursor });
    await expectCopy(copy.db, db, member);
  });

  it("refills the desktop's copy once a start rebuilt it empty after damage: syncNow, with no saved state, brings back exactly what the viewer may hold", async () => {
    // The desktop's own copy (apps/desktop/src/platform/copy-lifecycle.ts, openCopy), as a release
    // build makes it: empty at this build's schema, sealed, read-only (tests/db/desktop-copy-harness.ts).
    const device = await newDevice();
    try {
      const first = await device.start();
      expect(first.seal.createdBy).toBe("empty");
      const synced = await newCopy(member, {}, await openDesktopDb(first.client));
      expect(rowsOf(await synced.db.execute(sql`SHOW default_transaction_read_only`))).toEqual([{ default_transaction_read_only: "on" }]);
      expect((await synced.sync()).snapshot).toBe(true);
      await expectCopy(synced.db, db, member);
      await device.quit();

      // A replicated table lost while the app was closed, as a lost file loses it.
      const files = new PGlite(device.root.copyDir);
      await files.exec("DROP TABLE player_champion_pools");
      await files.exec("CHECKPOINT");
      await files.close();

      const rebuilt = await device.start();
      expect(rebuilt.repaired).toBe("damaged");
      expect(rebuilt.seal.copyId).not.toBe(first.seal.copyId);
      // Rebuilt empty, with no sync state (the rebuilt copy pairs with no earlier cursor).
      const refilled = await newCopy(member, {}, await openDesktopDb(rebuilt.client));
      expect(rowsOf(await refilled.db.execute(sql`SELECT (SELECT count(*) FROM players)::int + (SELECT count(*) FROM player_champion_pools)::int AS n`))).toEqual([{ n: 0 }]);
      expect(await refilled.store.load()).toBeNull();
      const report = await refilled.sync();
      expect(report).toMatchObject({ snapshot: true, complete: true });
      await expectCopy(refilled.db, db, member);
      expect(rowsOf<{ n: number }>(await refilled.db.execute(sql`SELECT count(*)::int AS n FROM player_champion_pools`))[0]!.n).toBeGreaterThan(0);
    } finally {
      await device.quit();
      await removeFolders();
    }
  }, 120_000);
});
