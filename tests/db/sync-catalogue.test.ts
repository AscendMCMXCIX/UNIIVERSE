import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { eq, sql, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { testDb } from "./helpers";
import { createDb, type DbHandle } from "@/server/db/create";
import type { Db } from "@/server/db/types";
import { CERTIFICATION_RIGHTS, type Session } from "@/server/auth/permissions";
import { players, teams } from "@/server/db/schema";
import { MULTIKILL_RATES_KEY as STORE_MULTIKILL_KEY } from "@/server/leaderboards/multikill-rates-row";
import { installCapture } from "@/server/sync/capture";
import { pullChanges, snapshotPage, startSync } from "@/server/sync/pull";
import { compiledColumns, projectedColumns, schemaColumns } from "@/server/sync/schema-columns";
import { standIn, standInKey, standInKeyId, standIns } from "@/server/sync/stand-in";
import { syncScope } from "@/server/sync/scope";
import { copyWrite } from "@/sync/apply";
import type { AudienceSets } from "@/sync/audience";
import { CACHED, MULTIKILL_RATES_KEY, NOT_REPLICATED, REPLICATED, replicatedTable, storedTable, type Fallback, type FallbackValue, type TableRule } from "@/sync/catalogue";
import type { ScopeView } from "@/sync/protocol";
import { redactRow, type Row } from "@/sync/redact";
import { columnEnforcement, jsReduced, neverColumns, rowCondition, rowOwner, sentColumns, STAND_IN_FORM } from "@/sync/rules";

/*
  The desktop sync's catalogue (src/sync/catalogue.ts) against the migrated schema, and its rules
  (src/sync/rules.ts, src/sync/redact.ts) against a database: PLAN-phase9 9b, catalogue-privacy.md's P1,
  the stand-in tests and P4's server half.

  - Every table is classified once, and every column of a table the device stores has a rule; what a
    table declares (its key, its other unique keys, whose its rows are) is what the database holds. A
    new table, column or unique index fails here until the catalogue decides it.
  - Each value a viewer may not hold has a fallback the copy can store: rows written with every
    fallback, two or more per table, go into a migrated copy (PGlite, as on the device).
  - The SQL the device runs over what it holds (rowCondition, columnEnforcement) gives what redactRow
    gives the server's rows: a copy filled for one scope and narrowed in SQL equals the copy the server
    would fill for the narrower one, for the transitions a viewer can make.
  - No raw PUUID reaches any viewer, and no key material is part of any SQL the rules build.

  The fixture's values are random per run or plainly synthetic: no real name, Riot ID or PUUID.
*/

const rowsOf = <T,>(result: unknown): T[] => ((result as { rows?: T[] }).rows ?? (result as T[])) as T[];

/** The tables a device stores, in the order it writes them. */
const STORED: readonly TableRule[] = [...REPLICATED, ...CACHED];

const ident = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const tableSql = (name: string): SQL => sql.raw(`public.${ident(name)}`);
type Executor = Pick<Db, "execute">;

/** A table's rows as JSON objects (as the server reads them), in key order. */
async function read(db: Executor, rule: TableRule, where: SQL = sql`true`): Promise<Row[]> {
  const order = sql.raw(rule.key.map((c) => `t.${ident(c)}`).join(", "));
  return rowsOf<{ r: Row }>(await db.execute(sql`SELECT to_jsonb(t) AS r FROM ${tableSql(rule.table)} AS t WHERE ${where} ORDER BY ${order}`)).map((x) => x.r);
}

/** Rows into a table, each column typed by the table's own row type (rows of one table share their columns). */
async function write(db: Executor, table: string, rows: readonly Row[]): Promise<void> {
  if (!rows.length) return;
  const names = sql.raw(Object.keys(rows[0]!).map(ident).join(", "));
  await db.execute(sql`INSERT INTO ${tableSql(table)} (${names}) SELECT ${names} FROM json_populate_recordset(NULL::${tableSql(table)}, ${JSON.stringify(rows)}::json)`);
}

/** Every table the device stores, emptied (a migrated copy already holds a migration's app_settings row). */
async function truncate(db: Executor): Promise<void> {
  await db.execute(sql.raw(`TRUNCATE ${STORED.map((r) => `public.${ident(r.table)}`).join(", ")} CASCADE`));
}

/** What the copy holds, table by table. */
async function snapshot(db: Executor): Promise<Record<string, Row[]>> {
  const out: Record<string, Row[]> = {};
  for (const rule of STORED) out[rule.table] = await read(db, rule);
  return out;
}

/**
 * What the device runs over what it holds when its scope narrows: the row rules' DELETEs, children
 * first; each table's column statements; the reductions it applies in JS (the multikill rates: read,
 * reduced by redactRow and written back). In one copy write, as the client's enforce will run them.
 */
async function enforce(copy: Db, sets: AudienceSets, options: { rows?: boolean } = {}): Promise<void> {
  await copyWrite(copy, async (tx) => {
    if (options.rows !== false) for (const rule of [...STORED].reverse()) await tx.execute(sql`DELETE FROM ${tableSql(rule.table)} AS t WHERE NOT ${rowCondition(rule, sets)}`);
    for (const rule of STORED) {
      for (const statement of columnEnforcement(rule, sets)) await tx.execute(statement);
      const reduced = jsReduced(rule);
      if (!reduced.length) continue;
      const set = sql.raw(reduced.map((c) => `${ident(c)} = r.${ident(c)}`).join(", "));
      const match = sql.raw(rule.key.map((c) => `t.${ident(c)} = r.${ident(c)}`).join(" AND "));
      for (const row of await read(tx, rule)) {
        const out = redactRow(rule, row, { sets });
        if (!out) throw new Error(`${rule.table}: a held row was refused`);
        await tx.execute(sql`UPDATE ${tableSql(rule.table)} AS t SET ${set} FROM json_populate_record(NULL::${tableSql(rule.table)}, ${JSON.stringify(out)}::json) AS r WHERE ${match}`);
      }
    }
  });
}

interface Column {
  table_name: string;
  column_name: string;
  is_nullable: "YES" | "NO";
  column_default: string | null;
  udt_name: string;
}

interface UniqueIndex {
  table: string;
  name: string;
  primary: boolean;
  /** Each key part as Postgres prints it (a column name, or an expression). */
  parts: string[];
  predicate: string | null;
}

interface ForeignKey {
  table: string;
  column: string;
  target: string;
  target_column: string;
}

/** Spaces, quotes, parentheses, case and casts to text dropped: "lower($.username)" and Postgres's "lower((username)::text)" compare equal. */
const normalise = (s: string): string =>
  s
    .replaceAll("$.", "")
    .replace(/::text\b/g, "")
    .replace(/["()\s]/g, "")
    .toLowerCase();

/** A column's default when it is a constant ('main'::text, 0, false, '[]'::jsonb), as text; undefined for any other (now(), gen_random_uuid()). */
function constantDefault(text: string | null): string | undefined {
  if (text === null) return undefined;
  const quoted = /^'((?:[^']|'')*)'(?:::[\w ."]+)?$/.exec(text);
  if (quoted) return quoted[1]!.replace(/''/g, "'");
  return /^-?\d+$/.test(text) || text === "true" || text === "false" ? text : undefined;
}
const literalText = (value: FallbackValue): string => (Array.isArray(value) ? "[]" : String(value));

/** Fallback literals that are not the column's constant default, with why. */
const LITERAL_NOT_DEFAULT: Readonly<Record<string, string>> = {
  // riot_accounts_one_main_idx holds one main account per player, and a viewer outside L can hold two of
  // one player's accounts (CA: a co-player's two accounts seen in two held games).
  "riot_accounts.label": "alt",
};

/**
 * Where the schema keeps PUUIDs in the tables a device stores (src/server/db/schema/accounts.ts): a
 * column of their own, each participant's `puuid` (MatchParticipantDetail, MatchTimelineParticipant),
 * and the timeline frames' keys (MatchFrames.p).
 */
const PUUID_PLACES = ["last_known_ranks.puuid", "match_details.participants $[*].puuid", "match_timelines.frames $.p.keyvalue().key", "match_timelines.participants $[*].puuid", "riot_accounts.puuid"];

/** What the schema's database holds about itself. */
interface Meta {
  tables: string[];
  columns: Column[];
  uniques: UniqueIndex[];
  foreignKeys: ForeignKey[];
  enums: Map<string, string[]>;
}

async function readMeta(db: Db): Promise<Meta> {
  const tables = rowsOf<{ table_name: string }>(
    await db.execute(sql`SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY 1`),
  ).map((r) => r.table_name);
  const columns = rowsOf<Column>(
    await db.execute(sql`SELECT table_name, column_name, is_nullable, column_default, udt_name FROM information_schema.columns WHERE table_schema = current_schema() ORDER BY table_name, ordinal_position`),
  );
  const indexes = rowsOf<{ table: string; name: string; primary: boolean; n: number; predicate: string | null; oid: number }>(
    await db.execute(sql`
      SELECT c.relname AS table, i.relname AS name, x.indisprimary AS primary, x.indnkeyatts::int AS n,
             pg_get_expr(x.indpred, x.indrelid, true) AS predicate, x.indexrelid::int AS oid
      FROM pg_index x
      JOIN pg_class i ON i.oid = x.indexrelid
      JOIN pg_class c ON c.oid = x.indrelid
      JOIN pg_namespace s ON s.oid = c.relnamespace
      WHERE x.indisunique AND s.nspname = current_schema()
      ORDER BY 1, 2`),
  );
  const uniques: UniqueIndex[] = [];
  for (const index of indexes) {
    const parts: string[] = [];
    for (let k = 1; k <= index.n; k++) {
      const [part] = rowsOf<{ def: string }>(await db.execute(sql`SELECT pg_get_indexdef(${index.oid}::oid, ${k}::int, true) AS def`));
      parts.push(part!.def);
    }
    uniques.push({ table: index.table, name: index.name, primary: index.primary, parts, predicate: index.predicate });
  }
  const foreignKeys = rowsOf<ForeignKey>(
    await db.execute(sql`
      SELECT c.relname AS table, a.attname AS column, t.relname AS target, ta.attname AS target_column
      FROM pg_constraint k
      JOIN pg_class c ON c.oid = k.conrelid
      JOIN pg_class t ON t.oid = k.confrelid
      JOIN pg_namespace s ON s.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
      JOIN pg_attribute ta ON ta.attrelid = k.confrelid AND ta.attnum = k.confkey[1]
      WHERE k.contype = 'f' AND array_length(k.conkey, 1) = 1 AND s.nspname = current_schema()`),
  );
  const enums = new Map(
    rowsOf<{ name: string; labels: string }>(
      await db.execute(sql`SELECT t.typname AS name, string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) AS labels FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid GROUP BY 1`),
    ).map((r) => [r.name, r.labels.split(",")]),
  );
  return { tables, columns, uniques, foreignKeys, enums };
}

/*
  The fixture: one team of five players, as catalogue-privacy.md §3.2 describes its sets.
  - P0, P1, P2: current members. P0 is the viewer's own player (user U0). P1 has two accounts (A1 main,
    A2 alt) and played with P0 on each, in M0 and M1. P2's only account (A3) is the demo's.
  - P3: archived, still in the current lineup's slots (K), with an account (A5) and a game (M2).
  - P4: a personal-use profile (team_member false): only administrators open it.
  - U4 has no player. A4 is an opponent's account.
  - Bookmarks: B0 shared by P1 (a current member), B1 on M0 (a game P0 and P1 played together) with no
    sharer, B2 shared by archived P3, B3 on M2 (P3's alone).
*/
const ids = (n: number) => Array.from({ length: n }, () => randomUUID());
const W = {
  team: ids(2),
  player: ids(5),
  user: ids(5),
  account: ids(6),
  lineup: ids(2),
  bookmark: ids(4),
  champion: ["FixtureChampionA", "FixtureChampionB"],
  match: ["EUW1_7100000001", "EUW1_7100000002", "EUW1_7100000003"],
};
const p = (i: number) => W.player[i]!;
const u = (i: number) => W.user[i]!;
const a = (i: number) => W.account[i]!;
const l = (i: number) => W.lineup[i]!;
const b = (i: number) => W.bookmark[i]!;
const c = (i: number) => W.champion[i]!;
const m = (i: number) => W.match[i]!;

/** A PUUID's shape (78 base64url characters), random per run. */
const rawPuuid = () => randomBytes(58).toString("base64url");
/** The accounts' PUUIDs (A3, the demo's, is stored without one) and two strangers'. */
const PUUID = W.account.map(() => rawPuuid());
const STRANGER = [rawPuuid(), rawPuuid()];
const at = (day: number, minute = 0) => new Date(Date.UTC(2026, 10, day, 12, minute)).toISOString();

/** The fixture's stand-in key, from a secret random per run. */
const KEY = standInKey(`fixture-${randomBytes(24).toString("hex")}`);
const made = standIns(KEY);

const view = (fields: Partial<AudienceSets>): AudienceSets => ({
  userId: u(0),
  self: p(0),
  admin: false,
  rights: [],
  roster: [],
  kept: [],
  directory: [],
  stats: [],
  coPlayers: [],
  linked: [],
  accounts: [],
  coAccounts: [],
  ...fields,
});
const MEMBERS = [p(0), p(1), p(2)];
const PLAYER_ACCOUNTS = [a(0), a(1), a(2), a(3), a(5)];
/** The fixture's viewers, as scope.ts would work their sets out (catalogue-privacy.md §3.2). */
const S = {
  /** A session with no player and no rights. */
  nobody: view({ userId: u(4), self: null }),
  /** P0 with no rights: their own profile and games, and P1's accounts as their games name them (CA, C). */
  own: view({ stats: [p(0)], linked: [a(0)], accounts: [a(0)], coAccounts: [a(1), a(2)], coPlayers: [p(1)] }),
  /** P0 with view-team and view-players. */
  team: view({ rights: ["view-team", "view-players"], roster: MEMBERS, kept: [p(3)], directory: [...MEMBERS, p(3)], stats: [p(0)], linked: PLAYER_ACCOUNTS, accounts: [a(0)] }),
  /** P0 with view-teammate-stats and view-matches, without view-players. */
  statsOnly: view({
    rights: ["view-teammate-stats", "view-matches"],
    roster: MEMBERS,
    kept: [p(3)],
    stats: MEMBERS,
    linked: [a(0), a(1), a(2), a(3)],
    accounts: [a(0), a(1), a(2), a(3)],
    coAccounts: [a(0), a(1), a(2)],
  }),
  /** P0 with the four views. */
  standard: view({ rights: [...CERTIFICATION_RIGHTS], roster: MEMBERS, kept: [p(3)], directory: [...MEMBERS, p(3)], stats: [...MEMBERS, p(3)], linked: PLAYER_ACCOUNTS, accounts: PLAYER_ACCOUNTS }),
  /** P0 as an administrator. */
  admin: view({ admin: true, rights: [...CERTIFICATION_RIGHTS], roster: MEMBERS, kept: [p(3)], directory: W.player, stats: W.player, linked: PLAYER_ACCOUNTS, accounts: PLAYER_ACCOUNTS }),
} satisfies Record<string, AudienceSets>;

/** Scope changes a viewer can make that only narrow what they hold. */
const NARROWINGS: Array<[string, AudienceSets, AudienceSets]> = [
  ["an administrator who becomes a standard member", S.admin, S.standard],
  ["a standard member who loses the statistics and matches views", S.standard, S.team],
  ["a standard member who loses the team and players views", S.standard, S.statsOnly],
  ["a member with view-team and view-players who loses both", S.team, S.own],
  ["a statistics-only member who loses every right", S.statsOnly, S.own],
  ...Object.entries(S).map(([name, scope]): [string, AudienceSets, AudienceSets] => [`a copy already held for "${name}"`, scope, scope]),
];

describe("the desktop sync catalogue", () => {
  let server: DbHandle;
  let copy: DbHandle;
  let meta: Meta;

  const columnsOf = (table: string) => meta.columns.filter((x) => x.table_name === table);
  const columnOf = (table: string, name: string) => meta.columns.find((x) => x.table_name === table && x.column_name === name);

  /** A value for each column the fixture does not set: never NULL, distinct per row, of the column's type. */
  let serial = 0;
  function filler(column: Column): unknown {
    const n = ++serial;
    switch (column.udt_name) {
      case "uuid":
        return randomUUID();
      case "text":
        return `${column.column_name}-${n}`;
      case "int2":
      case "int4":
      case "int8":
        return n;
      case "float8":
        return n + 0.5;
      case "bool":
        return true;
      case "timestamptz":
        return at(1, n);
      case "jsonb":
        return { fixture: n };
      case "bytea":
        return "\\x0102";
    }
    const labels = meta.enums.get(column.udt_name);
    if (labels?.length) return labels[0];
    throw new Error(`No fixture value for ${column.table_name}.${column.column_name} (${column.udt_name})`);
  }

  /** The fixture's rows into the server, every column the row leaves out filled (a foreign key: left NULL). */
  async function seed(table: string, rows: Row[]): Promise<void> {
    const references = new Set(meta.foreignKeys.filter((k) => k.table === table).map((k) => k.column));
    for (const row of rows) {
      const full: Row = { ...row };
      for (const column of columnsOf(table)) if (!(column.column_name in full) && !references.has(column.column_name)) full[column.column_name] = filler(column);
      await write(server.db, table, [full]);
    }
  }

  const served = new Map<string, Promise<Row[]>>();
  /** What the server sends this viewer of this table: the rows its row rule passes, redacted, with stand-ins. */
  function serve(scope: AudienceSets, table: string): Promise<Row[]> {
    const key = `${JSON.stringify(scope)}\n${table}`;
    let rows = served.get(key);
    if (!rows) {
      const rule = storedTable(table)!;
      rows = read(server.db, rule, rowCondition(rule, scope)).then((raw) =>
        raw.map((row) => {
          const out = redactRow(rule, row, { sets: scope, standIn: made });
          if (!out) throw new Error(`${table}: a fixture row refused`);
          return out;
        }),
      );
      served.set(key, rows);
    }
    return rows;
  }

  /** The copy, emptied and filled with what the server sends this viewer. */
  async function fill(scope: AudienceSets): Promise<void> {
    const rows = new Map<string, Row[]>();
    for (const rule of STORED) rows.set(rule.table, await serve(scope, rule.table));
    await copyWrite(copy.db, async (tx) => {
      await truncate(tx);
      for (const rule of STORED) await write(tx, rule.table, rows.get(rule.table)!);
    });
  }

  // The device's copy is PGlite, whatever the server is. (Its own hook: each hook's time limit is its own.)
  beforeAll(async () => {
    copy = await createDb({ mode: "pglite-memory" });
  });
  beforeAll(async () => {
    server = await testDb();
    meta = await readMeta(server.db);

    // One link shown publicly, one hidden, one in the old "public" audience (domain/social-links.ts).
    const links = { youtube: { value: "fixture-youtube", public: true }, twitch: { value: "fixture-twitch", public: false }, discord: { value: "fixture-discord", show: "public" } };
    const backfill = { season: 2026, startedAt: at(2), completedAt: null, queues: { "420": { offset: 40, done: false }, "440": { offset: 15, done: true } }, previous: { season: 2025, completedAt: at(1), queues: { "420": { offset: 90, done: true } } } };
    const participant = (puuid: string, champion: string) => ({ puuid, name: null, teamId: 100, championId: champion, championKey: 1, kills: 1, deaths: 1, assists: 1 });
    const frame = { g: [0, 500], x: [0, 400], c: [0, 8] };

    await seed("teams", [
      { id: W.team[0], name: "Fixture team" },
      { id: W.team[1], name: "Fixture other team" },
    ]);
    await seed("patches", [
      { id: "16.20", is_current: false },
      { id: "16.21", is_current: true },
    ]);
    await seed("champions", [{ id: c(0) }, { id: c(1) }]);
    await seed("champion_skins", [
      { champion_id: c(0), num: 0 },
      { champion_id: c(0), num: 1 },
    ]);
    const member = (i: number, fields: Row = {}): Row => ({ id: p(i), team_id: W.team[0], display_name: `Fixture player ${i}`, archived_at: null, team_member: true, social_links: links, ...fields });
    await seed("players", [member(0), member(1), member(2), member(3, { archived_at: at(3) }), member(4, { team_member: false })]);
    const user = (i: number, player: string | null, fields: Row = {}): Row => ({ id: u(i), player_id: player, display_name: `Fixture user ${i}`, certification: false, setup_completed_at: at(4), ...fields });
    await seed("users", [user(0, p(0)), user(1, p(1)), user(2, p(2), { setup_completed_at: null }), user(3, p(3)), user(4, null)]);
    await seed("player_champion_pools", [
      { player_id: p(0), slot: "primary", champion_id: c(0) },
      { player_id: p(1), slot: "secondary", champion_id: c(1) },
      { player_id: p(3), slot: "primary", champion_id: c(1) },
    ]);
    await seed("player_role_pools", [
      { player_id: p(0), role: "TOP", champion_id: c(0) },
      { player_id: p(1), role: "MID", champion_id: c(1) },
      { player_id: p(4), role: "ADC", champion_id: c(0) },
    ]);
    const account = (i: number, player: string | null, label: string, status: string, fields: Row = {}): Row => ({ id: a(i), owner_type: "player", player_id: player, platform: "euw1", puuid: PUUID[i], label, sync_status: status, history_backfill: backfill, ...fields });
    await seed("riot_accounts", [
      account(0, p(0), "main", "ok"),
      account(1, p(1), "main", "ok"),
      // Synced by the demo: its mark stays for viewers outside L, who hold it as P0's games name it (CA).
      account(2, p(1), "alt", "demo"),
      account(3, p(2), "demo", "demo", { puuid: null }),
      account(4, null, "main", "ok", { owner_type: "opponent", history_backfill: null }),
      account(5, p(3), "main", "degraded"),
    ]);
    const game = (i: number, match: number, champion: string, day: number): Row => ({ account_id: a(i), match_id: m(match), champion_id: champion, game_creation: Date.UTC(2026, 10, day) });
    await seed("account_matches", [game(0, 0, c(0), 5), game(1, 0, c(1), 5), game(0, 1, c(0), 6), game(2, 1, c(1), 6), game(5, 2, c(0), 7)]);
    await seed("account_mastery", [
      { account_id: a(0), champion_id: c(0) },
      { account_id: a(1), champion_id: c(1) },
      { account_id: a(5), champion_id: c(0) },
    ]);
    await seed("account_champion_history", [
      { account_id: a(0), champion_id: c(0) },
      { account_id: a(2), champion_id: c(1) },
      { account_id: a(5), champion_id: c(0) },
    ]);
    await seed("rank_snapshots", [{ account_id: a(0) }, { account_id: a(1) }, { account_id: a(5) }]);
    await seed("lineups", [
      { id: l(0), team_id: W.team[0], is_current: true },
      { id: l(1), team_id: W.team[0], is_current: false },
    ]);
    await seed("lineup_slots", [
      { lineup_id: l(0), role: "TOP", player_id: p(0) },
      { lineup_id: l(0), role: "MID", player_id: p(1) },
      { lineup_id: l(0), role: "ADC", player_id: p(3) },
      { lineup_id: l(1), role: "TOP", player_id: p(2) },
    ]);
    await seed("lineup_substitutes", [
      { lineup_id: l(0), role: "JUNGLE", player_id: p(2) },
      { lineup_id: l(0), role: "SUPPORT", player_id: p(4) },
      { lineup_id: l(1), role: "MID", player_id: p(0) },
    ]);
    const own = (games: number) => [["TOP", c(0), games, 1]];
    const rates = {
      format: 2,
      seasons: { "2026": { format: 2, season: 2026, computedAt: at(8), rows: [["ALL", c(0), 40, 6, 150]], own: { [p(0)]: own(4), [p(1)]: own(3), [p(3)]: own(2) }, matches: { [p(0)]: 4, [p(1)]: 3, [p(3)]: 2 } } },
      clearedAt: at(9),
      generation: 2,
    };
    await seed("app_settings", [
      { key: "branding", value: { productName: "Fixture" } },
      { key: MULTIKILL_RATES_KEY, value: rates, updated_at: at(9) },
      { key: "riot-credential", value: { marker: randomBytes(12).toString("hex") } },
    ]);
    await seed("team_bookmarks", [
      { id: b(0), team_id: W.team[0], riot_match_id: "EUW1_7100000090", player_id: p(1), created_by_user_id: u(1) },
      { id: b(1), team_id: W.team[0], riot_match_id: m(0), player_id: null, created_by_user_id: u(0) },
      { id: b(2), team_id: W.team[0], riot_match_id: "EUW1_7100000092", player_id: p(3), created_by_user_id: u(3) },
      { id: b(3), team_id: W.team[0], riot_match_id: m(2), player_id: null, created_by_user_id: u(0) },
    ]);
    await seed("brand_assets", [
      { kind: "logo", content_type: "image/png", data: "\\x89504e47" },
      { kind: "logo@web", content_type: "image/png", data: "\\x89504e47" },
      { kind: "icon", content_type: "image/png", data: "\\x89504e47" },
    ]);
    await seed("match_details", [
      { match_id: m(0), participants: [participant(PUUID[0]!, c(0)), participant(PUUID[1]!, c(1)), participant(STRANGER[0]!, c(1)), participant("", c(0))] },
      { match_id: m(1), participants: [participant(PUUID[0]!, c(0)), participant(PUUID[2]!, c(1)), participant(STRANGER[1]!, c(0))] },
      { match_id: m(2), participants: [participant(PUUID[5]!, c(0)), participant(STRANGER[0]!, c(1))] },
    ]);
    const timeline = (match: number, puuids: string[]): Row => ({
      match_id: m(match),
      participants: puuids.map((puuid) => ({ puuid, purchases: [[1000, 1055]], skills: [1, 2] })),
      frames: { t: [0, 60000], p: Object.fromEntries(puuids.map((puuid) => [puuid, frame])) },
      events: { objectives: [{ t: 600000, team: 100, kind: "dragon" }] },
    });
    await seed("match_timelines", [timeline(0, [PUUID[0]!, PUUID[1]!, STRANGER[0]!, ""]), timeline(1, [PUUID[0]!, PUUID[2]!, STRANGER[1]!])]);
    await seed("last_known_ranks", [
      { puuid: PUUID[0], tier: "GOLD", source: "match lookup" },
      { puuid: STRANGER[0], tier: "SILVER", source: "match lookup" },
    ]);
  });
  afterAll(async () => {
    await server?.close();
    await copy?.close();
  });

  it("classifies every table of the schema exactly once", () => {
    const stored = STORED.map((t) => t.table);
    expect(new Set(stored).size, "a table listed twice").toBe(stored.length);
    expect(
      stored.filter((t) => t in NOT_REPLICATED),
      "stored and never on the device at once",
    ).toEqual([]);
    const classified = new Set([...stored, ...Object.keys(NOT_REPLICATED)]);
    // sync_log, the change log, is classified with the migration that makes it the capture's
    // (PLAN-phase9 9j); until then the prototype's table is the one exception.
    expect(
      meta.tables.filter((t) => t !== "sync_log" && !classified.has(t)),
      "tables without a decision",
    ).toEqual([]);
    expect(
      [...classified].filter((t) => !meta.tables.includes(t)),
      "entries for tables that do not exist",
    ).toEqual([]);
  });

  it("has a rule for every column of every table it stores, as the database and this build's schema list them", () => {
    for (const rule of STORED) {
      const live = columnsOf(rule.table)
        .map((x) => x.column_name)
        .sort();
      expect(Object.keys(rule.columns).sort(), `${rule.table}: the rules' columns`).toEqual(live);
      expect([...compiledColumns(rule.table)].sort(), `${rule.table}: this build's schema`).toEqual(live);
    }
  });

  it("names columns that exist, for every key, id and unique key", () => {
    for (const rule of STORED) {
      const names = new Set(columnsOf(rule.table).map((x) => x.column_name));
      const named = [
        ...rule.key,
        ...Object.values(rule.ids ?? {}),
        ...(rule.rows.together ? [rule.rows.together.match] : []),
        ...(rule.unique ?? []).flatMap((k) => k.columns.filter((x) => !x.includes("$."))),
      ];
      expect(
        named.filter((x) => !names.has(x)),
        `${rule.table}: unknown columns`,
      ).toEqual([]);
    }
  });

  it("uses each table's primary key, or a unique key where it has none", () => {
    for (const rule of STORED) {
      const own = meta.uniques.filter((k) => k.table === rule.table);
      const primary = own.find((k) => k.primary);
      const key = (k: UniqueIndex) => [...k.parts].map(normalise).sort().join(",");
      const declared = [...rule.key].map(normalise).sort().join(",");
      if (primary) expect(key(primary), `${rule.table}: the key is not the primary key`).toBe(declared);
      else expect(own.some((k) => !k.predicate && key(k) === declared), `${rule.table}: no unique index on its key`).toBe(true);
    }
  });

  it("declares every other unique index, so a stale local row never blocks a newer one", () => {
    const mismatched: Array<{ table: string; declared: string[]; actual: string[] }> = [];
    for (const rule of STORED) {
      const declaredKey = [...rule.key].map(normalise).sort().join(",");
      const actual = meta.uniques
        .filter((k) => k.table === rule.table && !k.primary)
        .filter((k) => k.predicate || [...k.parts].map(normalise).sort().join(",") !== declaredKey)
        .map((k) => `${k.parts.map(normalise).join(",")}${k.predicate ? ` WHERE ${normalise(k.predicate)}` : ""}`)
        .sort();
      const declared = (rule.unique ?? []).map((k) => `${k.columns.map(normalise).join(",")}${k.where ? ` WHERE ${normalise(k.where)}` : ""}`).sort();
      if (JSON.stringify(declared) !== JSON.stringify(actual)) mismatched.push({ table: rule.table, declared, actual });
    }
    expect(mismatched).toEqual([]);
  });

  it("never sends a column whose name looks like a secret, and holds PUUIDs only as stand-ins", () => {
    const sent: string[] = [];
    const raw: string[] = [];
    for (const rule of STORED)
      for (const [name, r] of Object.entries(rule.columns)) {
        if (/password|secret|token|hash|api_?key|credential/i.test(name) && r.kind !== "never") sent.push(`${rule.table}.${name}`);
        if (/puuid/i.test(name) && columnOf(rule.table, name)?.udt_name === "text" && r.kind !== "standIn") raw.push(`${rule.table}.${name}`);
      }
    expect(sent, "secret-looking columns sent").toEqual([]);
    expect(raw, "PUUID columns without a stand-in").toEqual([]);
  });

  it("declares a stand-in for every place a stored table keeps PUUIDs, on a column of the right type", () => {
    const declared: string[] = [];
    for (const rule of STORED)
      for (const [name, r] of Object.entries(rule.columns)) {
        if (r.kind !== "standIn") continue;
        declared.push(`${rule.table}.${name}${r.path ? ` ${r.path}` : ""}`);
        expect(columnOf(rule.table, name)?.udt_name, `${rule.table}.${name}`).toBe(r.path ? "jsonb" : "text");
      }
    expect(declared.sort()).toEqual([...PUUID_PLACES].sort());
  });

  it("gives each value a viewer may not hold a fallback the copy can store", () => {
    const problems: string[] = [];
    const exceptions = new Set<string>();
    for (const rule of STORED)
      for (const [name, r] of Object.entries(rule.columns)) {
        const column = columnOf(rule.table, name)!;
        const where = `${rule.table}.${name}`;
        if ((r.kind === "never" || r.kind === "to" || r.kind === "reduce") && rule.key.includes(name)) problems.push(`${where}: a key column withheld`);
        const fallbacks: Array<Fallback | undefined> = r.kind === "never" ? [r.fallback] : r.kind === "to" ? [r.else] : r.kind === "reduce" && r.fn === "demoMark" ? [r.else] : [];
        for (const fallback of fallbacks) {
          if (!fallback || "null" in fallback) {
            if (column.is_nullable === "NO") problems.push(`${where}: NULL in a NOT NULL column`);
          } else if ("uniqueText" in fallback) {
            if (column.udt_name !== "text" || rule.key.join() !== "id") problems.push(`${where}: a unique text needs a text column and an id key`);
          } else if ("epochIfSet" in fallback) {
            if (column.udt_name !== "timestamptz") problems.push(`${where}: the epoch in a column that is not a time`);
          } else {
            const constant = constantDefault(column.column_default);
            const text = literalText(fallback.literal);
            if (constant !== undefined && constant !== text) {
              if (LITERAL_NOT_DEFAULT[where] === text) exceptions.add(where);
              else problems.push(`${where}: ${JSON.stringify(text)} where the column's default is ${JSON.stringify(constant)}`);
            }
          }
        }
        // These reductions give NULL to some holders.
        if (r.kind === "reduce" && ["historyBackfill", "setupDone", "publicLinks"].includes(r.fn) && column.is_nullable === "NO") problems.push(`${where}: its reduction gives NULL`);
        if (r.kind === "standIn" && !r.path && !rule.key.includes(name) && column.is_nullable === "NO") problems.push(`${where}: a refused value is NULL`);
      }
    expect(problems).toEqual([]);
    expect([...exceptions].sort(), "every listed exception still applies").toEqual(Object.keys(LITERAL_NOT_DEFAULT).sort());
  });

  it("says whose each row is through the foreign keys the rows really have", () => {
    for (const rule of STORED) {
      const owner = rowOwner(rule);
      if (owner) expect(rule.ids?.[owner.kind], rule.table).toBe(owner.column);
      for (const [kind, target] of [
        ["player", "players"],
        ["account", "riot_accounts"],
        ["user", "users"],
      ] as const) {
        const column = rule.ids?.[kind];
        if (!column) continue;
        if (rule.table === target) {
          expect(column, `${rule.table} is its own ${kind}`).toBe("id");
          continue;
        }
        const fk = meta.foreignKeys.find((k) => k.table === rule.table && k.column === column);
        expect([fk?.target, fk?.target_column], `${rule.table}.${column} references`).toEqual([target, "id"]);
      }
    }
  });

  it("evaluates its rules only on columns the copy holds as stored", () => {
    const unsent: string[] = [];
    for (const rule of STORED) {
      const reads: Array<[string, string]> = Object.values(rule.ids ?? {}).map((x): [string, string] => [rule.table, x]);
      if (rule.rows.together)
        reads.push(
          [rule.table, rule.rows.together.match],
          // rules.ts's together(): the games two players of a set played.
          ["account_matches", "match_id"],
          ["account_matches", "account_id"],
          ["account_matches", "champion_id"],
          ["riot_accounts", "id"],
          ["riot_accounts", "owner_type"],
          ["riot_accounts", "player_id"],
        );
      for (const text of [rule.rows.filter, ...(rule.rows.gates ?? []).map((g) => g.where)]) {
        if (!text) continue;
        const aliases = new Map([["t", rule.table]]);
        for (const x of text.matchAll(/public\.(\w+)\s+(?:AS\s+)?(\w+)/gi)) aliases.set(x[2]!, x[1]!);
        for (const x of text.matchAll(/\b(\w+)\.(\w+)\b/g)) {
          const table = aliases.get(x[1]!);
          if (table) reads.push([table, x[2]!]);
        }
      }
      for (const [table, column] of reads) {
        const target = storedTable(table);
        const r = target?.columns[column];
        // A user column kept only for its own user holds the viewer's id or NULL, which the rule reads alike.
        const ownUser = r?.kind === "to" && r.by === "user" && r.sets.join() === "self" && "null" in r.else && target?.ids?.user === column;
        if (r?.kind !== "send" && !ownUser) unsent.push(`${rule.table}: ${table}.${column}`);
      }
    }
    expect(unsent).toEqual([]);
  });

  it("lists parents before children, as the device writes them", () => {
    const order = new Map(STORED.map((t, i) => [t.table, i]));
    const late = meta.foreignKeys
      .filter((k) => order.has(k.table) && order.has(k.target) && k.table !== k.target)
      .filter((k) => order.get(k.target)! > order.get(k.table)!)
      .map((k) => `${k.table}.${k.column} -> ${k.target}`);
    expect(late).toEqual([]);
  });

  it("names the multikill rates' row by the store's own key", () => {
    expect(MULTIKILL_RATES_KEY).toBe(STORE_MULTIKILL_KEY);
  });

  it("writes two or more rows of every table it stores into a migrated copy, every withheld value replaced by its fallback", async () => {
    // The rows as a viewer who holds no set gets them, row rules aside: every `to` and `never`
    // column at its fallback, every reduction at its narrowest, every PUUID a stand-in.
    const sent = new Map<string, Row[]>();
    for (const rule of STORED) {
      const rows = await read(server.db, rule);
      expect(rows.length, `${rule.table}: the fixture's rows`).toBeGreaterThanOrEqual(2);
      sent.set(
        rule.table,
        rows.map((row) => redactRow(rule, row, { sets: S.nobody, standIn: made })!),
      );
    }
    await copyWrite(copy.db, async (tx) => {
      await truncate(tx);
      for (const rule of STORED) await write(tx, rule.table, sent.get(rule.table)!);
    });
    const written = await snapshot(copy.db);
    for (const rule of STORED) expect(written[rule.table]!.length, rule.table).toBe(sent.get(rule.table)!.length);
    // The device's SQL gives each column what was written: nothing is left to change.
    await enforce(copy.db, S.nobody, { rows: false });
    expect(await snapshot(copy.db)).toEqual(written);
  });

  it("holds the rows the web shows each viewer", async () => {
    const keys = async (scope: AudienceSets, table: string) =>
      (await serve(scope, table)).map((row) => storedTable(table)!.key.map((x) => String(row[x])).join("|")).sort();
    const sorted = (xs: readonly string[]) => [...xs].sort();
    expect(await keys(S.nobody, "players")).toEqual([]);
    expect(await keys(S.own, "players")).toEqual(sorted([p(0), p(1)]));
    expect(await keys(S.team, "players")).toEqual(sorted([p(0), p(1), p(2), p(3)]));
    expect(await keys(S.statsOnly, "players")).toEqual(sorted([p(0), p(1), p(2), p(3)]));
    expect(await keys(S.admin, "players")).toEqual(sorted(W.player));
    expect(await keys(S.own, "users")).toEqual([u(0)]);
    expect(await keys(S.admin, "users")).toEqual(sorted([u(0), u(1), u(2), u(3)]));
    expect(await keys(S.own, "riot_accounts")).toEqual(sorted([a(0), a(1), a(2)]));
    expect(await keys(S.statsOnly, "riot_accounts")).toEqual(sorted([a(0), a(1), a(2), a(3)]));
    expect(await keys(S.admin, "riot_accounts")).toEqual(sorted(PLAYER_ACCOUNTS));
    expect(await keys(S.own, "account_matches")).toEqual(sorted([`${a(0)}|${m(0)}`, `${a(0)}|${m(1)}`]));
    expect(await keys(S.nobody, "lineup_slots")).toEqual([]);
    expect(await keys(S.own, "lineup_slots")).toEqual([`${l(0)}|TOP`]);
    expect(await keys(S.statsOnly, "lineup_slots")).toEqual(sorted([`${l(0)}|TOP`, `${l(0)}|MID`, `${l(0)}|ADC`]));
    expect(await keys(S.team, "lineup_substitutes")).toEqual([`${l(0)}|JUNGLE`]);
    expect(await keys(S.statsOnly, "lineup_substitutes")).toEqual([]);
    expect(await keys(S.team, "app_settings")).toEqual(["branding"]);
    expect(await keys(S.statsOnly, "app_settings")).toEqual(sorted(["branding", MULTIKILL_RATES_KEY]));
    expect(await keys(S.team, "team_bookmarks")).toEqual([]);
    expect(await keys(S.statsOnly, "team_bookmarks")).toEqual(sorted([b(0), b(1)]));
    expect(await keys(S.admin, "team_bookmarks")).toEqual(sorted([b(0), b(1)]));
    expect(await keys(S.nobody, "lineups")).toEqual([l(0)]);
    expect(await keys(S.nobody, "brand_assets")).toEqual(sorted(["icon", "logo"]));
  });

  it("holds only the values the web shows each viewer", async () => {
    const row = async (scope: AudienceSets, table: string, key: string) => (await serve(scope, table)).find((r) => r[storedTable(table)!.key[0]!] === key)!;
    const stored = async (table: string, key: string) => (await read(server.db, storedTable(table)!)).find((r) => r[storedTable(table)!.key[0]!] === key)!;
    // P1 as a co-player: the name a game shows, not the profile.
    const coPlayer = await row(S.own, "players", p(1));
    expect([coPlayer.display_name, coPlayer.primary_role, coPlayer.sort_order, coPlayer.social_links, coPlayer.riot_id, coPlayer.notes]).toEqual(["Fixture player 1", null, 0, null, null, ""]);
    // P1's two accounts, as P0's games name them: the linked Riot ID; no rank, no sync state but the
    // demo's mark; both "alt" (A1 is P1's main account).
    for (const [i, status] of [
      [1, "never"],
      [2, "demo"],
    ] as const) {
      const held = await row(S.own, "riot_accounts", a(i));
      expect([held.game_name, held.tag_line], `A${i}`).toEqual([(await stored("riot_accounts", a(i))).game_name, (await stored("riot_accounts", a(i))).tag_line]);
      expect([held.label, held.sync_status, held.tier, held.history_backfill, held.sync_error, held.last_sync_at], `A${i}`).toEqual(["alt", status, null, null, null, null]);
    }
    // A teammate's user row, for a viewer who may open their profile: no username, name, role or admin flag.
    const teammate = await row(S.team, "users", u(1));
    expect([teammate.username, teammate.display_name, teammate.role, teammate.is_admin, teammate.password_hash]).toEqual([`@${u(1)}`, "", "player", false, null]);
    expect((await row(S.team, "users", u(0))).username).toBe((await stored("users", u(0))).username);
    // The multikill rates: no erasure marks or match counts; `own` only for St.
    const rates = (await row(S.statsOnly, "app_settings", MULTIKILL_RATES_KEY)) as { value: { seasons: Record<string, { own: object; matches?: unknown }>; clearedAt?: unknown }; updated_at: string };
    expect(Object.keys(rates.value.seasons["2026"]!.own).sort()).toEqual([p(0), p(1)].sort());
    expect([rates.value.clearedAt, rates.value.seasons["2026"]!.matches, rates.updated_at]).toEqual([undefined, undefined, "1970-01-01T00:00:00.000Z"]);
    // A bookmark's author only when it is the viewer.
    expect((await row(S.standard, "team_bookmarks", b(1))).created_by_user_id).toBe(u(0));
    expect((await row(S.standard, "team_bookmarks", b(0))).created_by_user_id).toBeNull();
  });

  it("sends no raw PUUID to any viewer, and the device's check accepts every value it sends", async () => {
    const raw = [...PUUID, ...STRANGER];
    for (const [name, scope] of Object.entries(S))
      for (const rule of STORED) {
        const rows = await serve(scope, rule.table);
        const text = JSON.stringify(rows);
        expect(
          raw.filter((x) => text.includes(x)).length,
          `${name}: ${rule.table}`,
        ).toBe(0);
        const refused: string[] = [];
        for (const row of rows) expect(redactRow(rule, row, { sets: scope, refused: (t, x) => refused.push(`${t}.${x}`) }), `${name}: ${rule.table}`).toEqual(row);
        expect(refused, `${name}: ${rule.table}`).toEqual([]);
      }
    // One PUUID, one stand-in, everywhere: a game still names the accounts it named.
    const own = (await serve(S.admin, "riot_accounts")).find((r) => r.id === a(0))!;
    expect(own.puuid).toMatch(STAND_IN_FORM);
    const record = (await serve(S.admin, "match_details")).find((r) => r.match_id === m(0))!;
    expect((record.participants as Array<{ puuid: string }>).map((x) => x.puuid)).toEqual([own.puuid, made(PUUID[1]!), made(STRANGER[0]!), ""]);
    const timeline = (await serve(S.admin, "match_timelines")).find((r) => r.match_id === m(0))!;
    expect(Object.keys((timeline.frames as { p: object }).p).sort()).toEqual([own.puuid, made(PUUID[1]!), made(STRANGER[0]!), ""].sort());
    expect((await serve(S.admin, "last_known_ranks")).map((r) => r.puuid)).toContain(own.puuid);
  });

  it.each(NARROWINGS)("narrows in SQL what %s holds to what the server sends them", async (_name, wide, narrow) => {
    await fill(wide);
    await enforce(copy.db, narrow);
    const enforced = await snapshot(copy.db);
    await enforce(copy.db, narrow);
    expect(await snapshot(copy.db), "a second run changes nothing").toEqual(enforced);
    await fill(narrow);
    const sent = await snapshot(copy.db);
    for (const rule of STORED) expect(enforced[rule.table], rule.table).toEqual(sent[rule.table]);
  });

  // A build whose catalogue withholds a column the copy received before (a column made `never`, a
  // `to` rule's sets narrowed): the device narrows in place before any refill (P5, P14).
  it.each(Object.entries(S))("blanks in place what %s may not hold when the copy holds it as stored, from before its rule", async (_name, scope) => {
    await fill(scope);
    const expected = await snapshot(copy.db);
    await copyWrite(copy.db, async (tx) => {
      for (const rule of STORED) {
        const withheld = Object.keys(rule.columns).filter((x) => rule.columns[x]!.kind === "never" || rule.columns[x]!.kind === "to");
        if (!withheld.length) continue;
        const set = sql.raw(withheld.map((x) => `${ident(x)} = r.${ident(x)}`).join(", "));
        const match = sql.raw(rule.key.map((x) => `t.${ident(x)} = r.${ident(x)}`).join(" AND "));
        const stored = await read(server.db, rule);
        await tx.execute(sql`UPDATE ${tableSql(rule.table)} AS t SET ${set} FROM json_populate_recordset(NULL::${tableSql(rule.table)}, ${JSON.stringify(stored)}::json) AS r WHERE ${match}`);
      }
    });
    expect(await snapshot(copy.db), "the stored values are in the copy").not.toEqual(expected);
    await enforce(copy.db, scope);
    expect(await snapshot(copy.db)).toEqual(expected);
  });

  it("refuses in SQL exactly the PUUID-bearing values redactRow refuses on the device", async () => {
    const template = async (table: string) => (await read(server.db, storedTable(table)!))[0]!;
    const good = made(rawPuuid());
    const badText = [rawPuuid(), "~1.short", `~2.${"A".repeat(22)}`, ` ${good}`, `${good} `];
    const [account, rank, record, timeline] = await Promise.all(["riot_accounts", "last_known_ranks", "match_details", "match_timelines"].map(template));
    // Kept: stand-ins, "" (an erased participant), JSON null, entries without a PUUID; refused: anything else where a PUUID goes.
    const participants: unknown[] = [[{ puuid: good }, { puuid: "" }, { puuid: null }, { name: null }, 5], [], [{ puuid: rawPuuid() }], [{ puuid: good }, { puuid: "~1.short" }], [{ puuid: 5 }], {}];
    const frames: unknown[] = [null, { t: [] }, { t: [0], p: {} }, { t: [0], p: { [good]: { g: [1] }, "": { g: [1] } } }, { t: [0], p: { [rawPuuid()]: { g: [1] } } }, { t: [0], p: [] }, [], "frames"];
    const crafted: Record<string, Row[]> = {
      riot_accounts: [...badText, good, "", null].map((puuid, i) => ({ ...account, id: randomUUID(), player_id: null, label: "alt", game_name: `crafted-${i}`, puuid })),
      last_known_ranks: [...badText, good, ""].map((puuid) => ({ ...rank, puuid })),
      match_details: participants.map((list, i) => ({ ...record, match_id: `CRAFTED_${i}`, participants: list })),
      match_timelines: [
        ...participants.map((list, i) => ({ ...timeline, match_id: `CRAFTED_P${i}`, participants: list, frames: null })),
        ...frames.map((value, i) => ({ ...timeline, match_id: `CRAFTED_F${i}`, participants: [], frames: value })),
      ],
    };
    await copyWrite(copy.db, async (tx) => {
      await truncate(tx);
      for (const [table, rows] of Object.entries(crafted)) await write(tx, table, rows);
    });
    await enforce(copy.db, S.admin, { rows: false });
    let refusals = 0;
    for (const [table, rows] of Object.entries(crafted)) {
      const rule = storedTable(table)!;
      const key = (row: Row) => rule.key.map((x) => String(row[x])).join("|");
      const held = new Map((await read(copy.db, rule)).map((row) => [key(row), row]));
      for (const row of rows) {
        const device = redactRow(rule, row, { sets: S.admin, refused: () => refusals++ });
        const kept = held.get(key(row));
        expect(kept === undefined, `${table}: refused whole`).toBe(device === null);
        if (device && kept) for (const column of Object.keys(rule.columns).filter((x) => rule.columns[x]!.kind === "standIn")) expect(kept[column], `${table}.${column}`).toEqual(device[column]);
      }
    }
    // Each bad text in both text columns; four participant lists in each table; four frames.
    expect(refusals).toBe(badText.length * 2 + 4 * 2 + 4);
  });
});

describe("PUUID stand-ins", () => {
  const secret = `fixture-${randomBytes(24).toString("hex")}`;
  let before: string | undefined;
  beforeAll(() => {
    before = process.env.UNIIVERSE_AUTH_SECRET;
    process.env.UNIIVERSE_AUTH_SECRET = secret;
  });
  afterAll(() => {
    if (before === undefined) delete process.env.UNIIVERSE_AUTH_SECRET;
    else process.env.UNIIVERSE_AUTH_SECRET = before;
  });

  it("are deterministic under one key, of one form, and keep an erased participant's empty text", () => {
    const key = standInKey();
    expect(key.equals(standInKey(secret)), "the key comes from UNIIVERSE_AUTH_SECRET").toBe(true);
    const puuids = Array.from({ length: 2000 }, () => rawPuuid());
    const once = puuids.map((x) => standIn(x));
    expect(puuids.map((x) => standIns()(x))).toEqual(once);
    expect(puuids.map((x) => standIn(x, standInKey(secret)))).toEqual(once);
    expect(once.every((x) => STAND_IN_FORM.test(x))).toBe(true);
    expect(new Set(once).size, "one stand-in per PUUID").toBe(puuids.length);
    expect(standIn("")).toBe("");
    // Another secret, another key: other stand-ins, another key id.
    const other = standInKey(`${secret}-rotated`);
    expect(puuids.filter((x, i) => standIn(x, other) === once[i]).length).toBe(0);
    expect(standInKeyId()).toMatch(/^[0-9a-f]{16}$/);
    expect(standInKeyId(other)).not.toBe(standInKeyId());
  });

  it("put no key material into any SQL the rules build", () => {
    const key = standInKey();
    const material = [secret, key.toString("hex"), key.toString("base64"), key.toString("base64url")];
    const dialect = new PgDialect();
    const texts: string[] = [];
    for (const rule of STORED)
      for (const scope of Object.values(S))
        for (const query of [rowCondition(rule, scope), ...columnEnforcement(rule, scope)]) {
          const { sql: text, params } = dialect.sqlToQuery(query);
          texts.push(text, JSON.stringify(params));
        }
    expect(texts.length).toBeGreaterThan(400);
    expect(texts.filter((text) => material.some((x) => text.includes(x))).length).toBe(0);
  });

  it("are made in the server process, from the secret alone", () => {
    const source = readFileSync(path.join(__dirname, "../../src/server/sync/stand-in.ts"), "utf8");
    const imports = [...source.matchAll(/^import .* from "([^"]+)";$/gm)].map((x) => x[1]);
    expect(imports.sort()).toEqual(["@/server/auth/mode", "node:crypto"]);
  });
});

/*
  P4's server half (catalogue-privacy.md §3.3, "Build-known columns"): a server sends only the columns
  its compiled schema lists, that the database it reads has, and that the catalogue sends to someone.
*/
describe("the columns a server sends", () => {
  let handle: DbHandle;
  beforeAll(async () => {
    handle = await testDb();
  });
  afterAll(async () => {
    await handle?.close();
  });

  it("leave out a live column this build does not know, a column the database lacks, and every never column", async () => {
    const added = `zz_${randomBytes(6).toString("hex")}`;
    await handle.db.execute(sql.raw(`ALTER TABLE public.players ADD COLUMN ${added} text NOT NULL DEFAULT 'newer'`));
    await handle.db.execute(sql.raw(`ALTER TABLE public.riot_accounts DROP COLUMN sort_order`));
    const sentPlayers = await schemaColumns(handle.db, "players");
    expect(sentPlayers).not.toContain(added);
    expect(sentPlayers).not.toContain("notes");
    expect(sentPlayers).toContain("display_name");
    expect(sentPlayers).toEqual(projectedColumns("players"));
    const sentAccounts = await schemaColumns(handle.db, "riot_accounts");
    expect(sentAccounts).not.toContain("sort_order");
    expect(sentAccounts).toEqual(projectedColumns("riot_accounts").filter((x) => x !== "sort_order"));
    expect(await schemaColumns(handle.db, "sessions"), "a table no device stores").toEqual([]);
    for (const rule of STORED) {
      expect(projectedColumns(rule.table), rule.table).toEqual(sentColumns(rule, compiledColumns(rule.table)));
      expect(
        projectedColumns(rule.table).filter((x) => neverColumns(rule).includes(x)),
        rule.table,
      ).toEqual([]);
    }
  });
});

/*
  A profile's notes never leave the server (ADR 0019's D4 #3): the website shows them to no other
  member (src/app/(app)/players/page.tsx), so no device receives them, the member's own and
  administrators' included. Asserted on what the server sends, whatever rule keeps them out: no
  snapshot or pull carries the column or its value, to the member, a teammate or an administrator,
  an update that changes only the notes adds nothing to the change log, and the catalogue's rules
  (the server's columns and redactRow) give no device the value. The value is random per run and
  looked for in everything sent.
*/
describe("a profile's notes", () => {
  let handle: DbHandle;
  let db: Db;
  let playerId: string;
  let viewers: Array<[string, ScopeView]>;
  const marker = `notes-${randomBytes(12).toString("hex")}`;

  const viewer = (fields: Partial<Session>): Session => ({ userId: randomUUID(), role: "player", label: "Notes test", playerId: null, username: null, hasPassword: true, mustChangePassword: false, setupComplete: true, teamMember: true, admin: false, ...fields });
  const logSize = async () => rowsOf<{ n: number }>(await db.execute(sql`SELECT count(*)::int AS n FROM sync_log`))[0]!.n;
  /** Until every transaction older than now has ended: a pull reads the log only below them (src/server/sync/capture.ts). */
  const settled = async () => {
    const probe = rowsOf<{ x: string }>(await db.execute(sql`SELECT pg_current_xact_id()::text AS x`))[0]!.x;
    const deadline = Date.now() + 20_000;
    while (!rowsOf<{ passed: boolean }>(await db.execute(sql`SELECT pg_snapshot_xmin(pg_current_snapshot()) > ${probe}::xid8 AS passed`))[0]!.passed) {
      if (Date.now() > deadline) throw new Error("The server's older transactions were still running after 20 seconds.");
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  };
  const idsOf = (cols: readonly string[], rows: readonly unknown[][]) => rows.map((row) => row[cols.indexOf("id")]);

  beforeAll(async () => {
    handle = await testDb();
    db = handle.db;
    await installCapture(db);
    const [team] = await db.insert(teams).values({ name: "Notes test" }).returning({ id: teams.id });
    const [player] = await db.insert(players).values({ teamId: team!.id, displayName: "Notes test", notes: marker }).returning({ id: players.id });
    playerId = player!.id;
    viewers = [];
    for (const [who, session] of [
      ["the member", viewer({ playerId })],
      ["a teammate", viewer({})],
      ["an administrator", viewer({ admin: true })],
    ] as const) {
      const scope = await syncScope(db, session);
      // Each of them receives the profile's row (a member of the roster, the directory or their own): what follows is about its columns.
      expect([...(scope?.roster ?? []), ...(scope?.directory ?? []), scope?.self], who).toContain(playerId);
      viewers.push([who, scope!]);
    }
  });
  afterAll(async () => {
    await handle?.close();
  });

  it("are in no snapshot, for the member, a teammate or an administrator", async () => {
    for (const [who, scope] of viewers) {
      const page = await snapshotPage(db, scope, "players", null);
      expect(idsOf(page.cols, page.rows), who).toContain(playerId);
      expect(page.cols, who).not.toContain("notes");
      expect(JSON.stringify(page).includes(marker), `${who}: the notes' value sent`).toBe(false);
    }
  });

  it("log nothing when an update changes only them", async () => {
    const before = await logSize();
    await db.update(players).set({ notes: `${marker} edited` }).where(eq(players.id, playerId));
    await db.execute(sql`UPDATE players SET notes = notes || ' (every profile)'`);
    expect(await logSize()).toBe(before);
  });

  it("are in no pull, for the member, a teammate or an administrator, when a change the copies hold comes with them", async () => {
    const cursors = new Map<string, string>();
    for (const [who, scope] of viewers) cursors.set(who, (await startSync(db, scope)).cursor);
    const before = await logSize();
    await db.update(players).set({ displayName: "Notes test, renamed", notes: `${marker} renamed` }).where(eq(players.id, playerId));
    expect(await logSize()).toBe(before + 1);
    await settled();
    for (const [who, scope] of viewers) {
      const pulled = await pullChanges(db, scope, cursors.get(who)!);
      const change = pulled.changes.find((x) => x.t === "players");
      expect(idsOf(change?.cols ?? [], change?.rows ?? []), who).toContain(playerId);
      expect(change!.cols, who).not.toContain("notes");
      expect(JSON.stringify(pulled).includes(marker), `${who}: the notes' value sent`).toBe(false);
    }
  });

  it("are in no column a server sends and in no row redactRow gives, for the member, a teammate or an administrator", async () => {
    expect(await schemaColumns(db, "players")).not.toContain("notes");
    const rule = replicatedTable("players")!;
    const [row] = await read(db, rule, sql`t.id = ${playerId}::uuid`);
    expect(String(row!.notes)).toContain(marker);
    const sets = (fields: Partial<AudienceSets>): AudienceSets => ({ userId: randomUUID(), self: null, admin: false, rights: [], roster: [playerId], kept: [], directory: [playerId], stats: [playerId], coPlayers: [], linked: [], accounts: [], coAccounts: [], ...fields });
    for (const [who, scope] of [
      ["the member", sets({ self: playerId })],
      ["a teammate", sets({ rights: [...CERTIFICATION_RIGHTS] })],
      ["an administrator", sets({ admin: true, rights: [...CERTIFICATION_RIGHTS] })],
    ] as const) {
      const out = redactRow(rule, row!, { sets: scope, standIn: standIns() });
      expect(out?.display_name, who).toBe(row!.display_name);
      expect(out?.notes, who).toBe("");
      expect(JSON.stringify(out).includes(marker), `${who}: the notes' value`).toBe(false);
    }
  });
});
