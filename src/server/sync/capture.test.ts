import { describe, expect, it } from "vitest";
import { getTableColumns, getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import * as schema from "@/server/db/schema";
import { APP_SETTINGS_KEYS, CACHED, NOT_REPLICATED, REPLICATED, storedTable, type TableRule } from "@/sync/catalogue";
import { neverColumns, rowOwner } from "@/sync/rules";
import { CAPTURE_RULES, RANKS, RANKS_OWNER, TIER_C } from "./capture-rules";
import { captureFunctions, captureStatements, captureTables, captureTriggers, type CaptureRules, type CaptureTable } from "./capture";
import { projectedColumns } from "./schema-columns";

/*
  The capture generator's SQL, as text (phase 9's 9i): it is deterministic, covers every captured
  table and nothing else, takes its held projection, static filters and owners from the catalogue's
  rule model (src/sync/catalogue.ts, src/sync/rules.ts), and has the shape the server design gives
  it. What the SQL does on a database is tests/db/sync-capture.test.ts's, on PostgreSQL and PGlite.
*/

const CAPTURED = [...REPLICATED.map((t) => t.table), ...Object.keys(TIER_C), ...Object.keys(RANKS)];
const ON_DEMAND = new Set(CACHED.map((t) => t.table));
/** Every table a device stores, replicated or cached, with its rules. */
const STORED: readonly TableRule[] = [...REPLICATED, ...CACHED];

/** A rule set that uses every rule kind: the lever the rules file names, and a quiet column elsewhere. */
const SAMPLE_RULES: CaptureRules = {
  rank_snapshots: { quiet: ["wins", "losses"], buckets: [{ column: "confirmed_at", seconds: 3600 }], flush: { partition: ["account_id", "queue"], order: "captured_at" } },
  players: { quiet: ["sort_order"] },
};
/** The same rules, listed in another order. */
const SAMPLE_RULES_REORDERED: CaptureRules = {
  players: { quiet: ["sort_order"] },
  rank_snapshots: { flush: { order: "captured_at", partition: ["queue", "account_id"] }, buckets: [{ seconds: 3600, column: "confirmed_at" }], quiet: ["losses", "wins"] },
};

const bodyOf = (name: string, rules: CaptureRules = CAPTURE_RULES): string => {
  const found = captureFunctions(captureTables(), rules).find((f) => f.name === name);
  expect(found, name).toBeDefined();
  return found!.body;
};
/** A body's statements: one a line, between BEGIN and RETURN NULL. */
const statementsOf = (body: string): string[] =>
  body
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("INSERT"))
    .map((line) => line.replace(/;$/, ""));
const tableSpec = (name: string): CaptureTable => captureTables().find((t) => t.table === name)!;
const block = (): string => captureStatements().find((s) => s.startsWith("DO $$"))!;

const schemaTables = new Map<string, PgTable>();
for (const value of Object.values(schema) as unknown[]) if (is(value, PgTable)) schemaTables.set(getTableName(value), value);

describe("the capture generator", () => {
  it("is deterministic: the same catalogue and rules give the same statements, in whatever order the rules are listed", () => {
    expect(captureStatements()).toEqual(captureStatements());
    expect(captureFunctions()).toEqual(captureFunctions());
    expect(captureStatements(captureTables(), SAMPLE_RULES)).toEqual(captureStatements(captureTables(), SAMPLE_RULES_REORDERED));
    // Nothing of the moment it runs: no id or time is generated into the SQL (the epoch's id is the database's, at install).
    const text = JSON.stringify([captureStatements(), captureStatements(captureTables(), SAMPLE_RULES)]);
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
    expect(text).not.toMatch(/\b20\d\d-\d\d-\d\d/);
  });

  it("covers every captured table, parents first, then Tier C, then the cached ranks, and nothing else", () => {
    expect(captureTables().map((t) => t.table)).toEqual(CAPTURED);
    expect(CAPTURED).toEqual([
      "teams",
      "patches",
      "champions",
      "champion_skins",
      "players",
      "users",
      "player_champion_pools",
      "player_role_pools",
      "riot_accounts",
      "account_matches",
      "account_mastery",
      "account_champion_history",
      "rank_snapshots",
      "lineups",
      "lineup_slots",
      "lineup_substitutes",
      "app_settings",
      "team_bookmarks",
      "brand_assets",
      "match_details",
      "match_timelines",
      "last_known_ranks",
    ]);
    // Every table a device stores is captured: the replicated ones as such, the cached ones as Tier C or as the cached ranks.
    for (const t of STORED) expect(CAPTURED, t.table).toContain(t.table);
    expect([...ON_DEMAND].sort()).toEqual([...Object.keys(TIER_C), ...Object.keys(RANKS)].sort());
    for (const t of captureTables()) expect(t.kind === "replicated", t.table).toBe(!ON_DEMAND.has(t.table));
    // Every table the catalogue keeps from devices is uncaptured.
    for (const table of Object.keys(NOT_REPLICATED)) expect(CAPTURED, table).not.toContain(table);
    for (const table of ["match_multikills", "global_builds", "global_build_totals", "sync_log", "sync_counts", "desktop_sync_usage"]) expect(CAPTURED, table).not.toContain(table);

    const functions = captureFunctions().map((f) => f.name);
    const expected = [
      ...captureTables().flatMap((t) => (t.kind === "tierC" ? ["upd", "del"] : ["ins", "upd", "del"]).map((e) => `sync_capture_${t.table}_${e}`)),
      "sync_capture_truncate",
    ];
    expect(functions).toEqual(expected);
    expect(functions.filter((f) => f.endsWith("_ins"))).toHaveLength(CAPTURED.length - Object.keys(TIER_C).length);

    const triggers = captureTriggers();
    for (const table of CAPTURED) {
      const events = triggers.filter((t) => t.table === table).map((t) => `${t.event}:${t.name}:${t.function}`);
      const ins = table in TIER_C ? [] : [`INSERT:sync_capture_ins:sync_capture_${table}_ins`];
      expect(events, table).toEqual([...ins, `UPDATE:sync_capture_upd:sync_capture_${table}_upd`, `DELETE:sync_capture_del:sync_capture_${table}_del`, "TRUNCATE:sync_capture_truncate:sync_capture_truncate"]);
    }
    // The install block creates exactly these triggers, statement-level, reading transition tables.
    const created = block().split("\n").filter((line) => line.includes("CREATE OR REPLACE TRIGGER"));
    expect(created).toHaveLength(triggers.length);
    for (const line of created) {
      expect(line).toContain("FOR EACH STATEMENT");
      expect(line).not.toContain("FOR EACH ROW");
    }
    expect(created.filter((l) => / AFTER INSERT /.test(l)).every((l) => l.includes("REFERENCING NEW TABLE AS new_rows FOR EACH"))).toBe(true);
    expect(created.filter((l) => / AFTER UPDATE /.test(l)).every((l) => l.includes("REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH"))).toBe(true);
    expect(created.filter((l) => / AFTER DELETE /.test(l)).every((l) => l.includes("REFERENCING OLD TABLE AS old_rows FOR EACH"))).toBe(true);
  });

  it("runs every function with the caller's rights and an empty search path, names every relation with its schema, and writes only the log", () => {
    const statements = captureStatements(captureTables(), SAMPLE_RULES);
    const functions = statements.filter((s) => s.startsWith("CREATE OR REPLACE FUNCTION"));
    expect(functions).toHaveLength(captureFunctions().length);
    for (const f of functions) {
      expect(f).toMatch(/^CREATE OR REPLACE FUNCTION public\.sync_capture_[a-z_]+\(\) RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS \$\$\nBEGIN\n/);
      expect(f).not.toContain("SECURITY DEFINER");
      expect(f.endsWith("  RETURN NULL;\nEND\n$$")).toBe(true);
    }
    for (const { name, body } of captureFunctions(captureTables(), SAMPLE_RULES)) {
      const writes = [...body.matchAll(/\b(INSERT INTO|DELETE FROM|TRUNCATE|UPDATE)\s+(\S+)/g)].filter((m) => !(m[1] === "UPDATE" && m[2] === "SET"));
      expect(writes.length, name).toBeGreaterThan(0);
      for (const m of writes) expect(`${m[1]} ${m[2]}`, name).toBe("INSERT INTO public.sync_log");
      // What it reads: the statement's transition tables, or a relation named with its schema.
      const reads = [...body.matchAll(/(?<!epoch |DISTINCT )\b(?:FROM|JOIN)\s+(?!LATERAL\b)([^\s(]+)/g)].map((m) => m[1]!);
      if (name !== "sync_capture_truncate") expect(reads.some((r) => r === "old_rows" || r === "new_rows"), name).toBe(true);
      for (const read of reads) expect(["old_rows", "new_rows"].includes(read) || read.startsWith("public."), `${name} reads ${read}`).toBe(true);
      expect(body, name).not.toMatch(/--|\/\*/);
    }
  });

  it("compares only the held projection, the schema's columns less never: a column no device holds is never read, and a change to it alone logs nothing", () => {
    for (const t of STORED) {
      const spec = tableSpec(t.table);
      const never = neverColumns(t);
      expect(never.every((c) => c in t.columns), t.table).toBe(true);
      for (const column of never) {
        expect(spec.columns, `${t.table}.${column}`).not.toContain(column);
        for (const e of ["ins", "upd", "del"]) {
          const found = captureFunctions().find((f) => f.name === `sync_capture_${t.table}_${e}`);
          if (!found) continue;
          expect(found.body.includes(`"${column}"`) || new RegExp(`\\bt\\.${column}\\b`).test(found.body), `${t.table}.${column} in ${e}`).toBe(false);
        }
      }
    }
    expect(bodyOf("sync_capture_players_upd")).toContain('n."display_name"');
    for (const column of ["notes", "public_profile", "public_name"]) expect(bodyOf("sync_capture_players_upd")).not.toContain(`"${column}"`);
    for (const column of ["password_hash", "last_login_at", "setup_progress", "custom_capabilities", "certification"]) expect(bodyOf("sync_capture_users_upd")).not.toContain(`"${column}"`);
    // A branding image (up to 20 MB) is never compared or serialised: only what the image URLs are built from.
    expect(tableSpec("brand_assets").columns).toEqual(["kind", "animated", "updated_at"]);
    for (const e of ["ins", "upd", "del"]) for (const column of ["data", "content_type", "width", "height"]) expect(bodyOf(`sync_capture_brand_assets_${e}`)).not.toContain(`"${column}"`);
    // The held projection is in the schema's order: every column of the schema that has a rule other than never.
    for (const table of CAPTURED) {
      const rule = storedTable(table)!;
      const columns = Object.values(getTableColumns(schemaTables.get(table)!)).map((c) => c.name);
      const held = columns.filter((c) => c in rule.columns && rule.columns[c]!.kind !== "never");
      expect(tableSpec(table).columns, table).toEqual(held);
      expect(tableSpec(table).columns, table).toEqual(projectedColumns(table));
    }
    // Tier C and the cached ranks hold every column.
    for (const table of ON_DEMAND) expect(tableSpec(table).columns, table).toEqual(Object.values(getTableColumns(schemaTables.get(table)!)).map((c) => c.name));
    // An update logs "u" when a compared column changed: every held column but the key's, which the join holds equal.
    const [, update] = statementsOf(bodyOf("sync_capture_match_details_upd"));
    const compared = tableSpec("match_details").columns.filter((c) => c !== "match_id");
    expect(update).toContain(`ROW(${compared.map((c) => `n."${c}"`).join(", ")}) IS DISTINCT FROM ROW(${compared.map((c) => `o."${c}"`).join(", ")})`);
  });

  it("applies the static filter to the old and the new row, with the owner, and logs a delete before the new row", () => {
    const filter = "coalesce((t.owner_type = 'player'), false)";
    const [inserted] = statementsOf(bodyOf("sync_capture_riot_accounts_ins"));
    expect(inserted).toBe(`INSERT INTO public.sync_log (tbl, k, op, owner) SELECT 'riot_accounts', jsonb_build_array(t."id"), 'u', (t."id") FROM new_rows t WHERE ${filter}`);
    const [deleted] = statementsOf(bodyOf("sync_capture_riot_accounts_del"));
    expect(deleted).toBe(`INSERT INTO public.sync_log (tbl, k, op, owner) SELECT 'riot_accounts', jsonb_build_array(t."id"), 'd', (t."id") FROM old_rows t WHERE ${filter}`);
    const update = statementsOf(bodyOf("sync_capture_users_upd"));
    expect(update).toHaveLength(2);
    const [gone, changed] = update as [string, string];
    const users = "coalesce((t.player_id IS NOT NULL), false)";
    // "d" under the old owner: the row passed, and now its key is gone, it fails, or its owner changed.
    expect(gone).toContain(`'d', o.owner FROM (SELECT t."id", ${users} AS pass, (t."player_id") AS owner FROM old_rows t) o LEFT JOIN (SELECT t."id", ${users} AS pass, (t."player_id") AS owner FROM new_rows t) n ON n."id" = o."id"`);
    expect(gone).toMatch(/WHERE o\.pass AND \(n\."id" IS NULL OR NOT n\.pass OR n\.owner IS DISTINCT FROM o\.owner\)$/);
    // "u" under the new owner: the row passes, and it is new, entered the filter, changed owner, or changed a held column.
    expect(changed).toContain(`'u', n.owner FROM (SELECT t."id", `);
    expect(changed).toMatch(/ WHERE n\.pass AND \(o\."id" IS NULL OR NOT o\.pass OR o\.owner IS DISTINCT FROM n\.owner OR ROW\(/);
    expect(changed.split(users)).toHaveLength(3);
    // The owners match the row rules (src/sync/rules.ts rowOwner): the player for profiles, accounts, pools,
    // lineup places and bookmarks; the Riot account for the account tables, riot_accounts itself included;
    // none for team-wide and shared rows; and the cached ranks' rule.
    const owner = (table: string) => tableSpec(table).owner;
    for (const [table, column] of [
      ["players", "id"],
      ["users", "player_id"],
      ["player_champion_pools", "player_id"],
      ["player_role_pools", "player_id"],
      ["lineup_slots", "player_id"],
      ["lineup_substitutes", "player_id"],
      ["team_bookmarks", "player_id"],
      ["riot_accounts", "id"],
      ["account_matches", "account_id"],
      ["account_mastery", "account_id"],
      ["account_champion_history", "account_id"],
      ["rank_snapshots", "account_id"],
    ] as const) {
      expect(owner(table), table).toBe(`t."${column}"`);
      expect(rowOwner(storedTable(table)!)?.column, table).toBe(column);
    }
    for (const table of ["teams", "patches", "champions", "champion_skins", "lineups", "app_settings", "brand_assets", "match_details", "match_timelines"]) {
      expect(owner(table), table).toBeNull();
      for (const s of statementsOf(bodyOf(`sync_capture_${table}_upd`))) expect(s, table).toMatch(/^INSERT INTO public\.sync_log \(tbl, k, op\) SELECT /);
    }
    for (const t of REPLICATED) {
      const o = rowOwner(t);
      expect(owner(t.table), t.table).toBe(o ? `t."${o.column}"` : null);
    }
    expect(owner("last_known_ranks")).toBe(RANKS_OWNER);
    for (const e of ["ins", "upd", "del"]) expect(bodyOf(`sync_capture_last_known_ranks_${e}`)).toContain(`(${RANKS_OWNER})`);
    expect(RANKS_OWNER).toContain("public.riot_accounts");
    expect(RANKS_OWNER).toContain("public.players");
    // The catalogue's static filters, on both rows: accounts linked to a player, Riot accounts of players, the
    // current lineup and its places, the settings a device holds, and no brand row for the web alone.
    for (const t of REPLICATED) expect(tableSpec(t.table).filter, t.table).toBe(t.rows.filter ?? null);
    expect(tableSpec("users").filter).toBe("t.player_id IS NOT NULL");
    expect(tableSpec("riot_accounts").filter).toBe("t.owner_type = 'player'");
    expect(tableSpec("lineups").filter).toBe("t.is_current");
    for (const table of ["lineup_slots", "lineup_substitutes"]) expect(tableSpec(table).filter, table).toBe("EXISTS (SELECT 1 FROM public.lineups l WHERE l.id = t.lineup_id AND l.is_current)");
    expect(tableSpec("app_settings").filter).toBe(`t.key IN (${APP_SETTINGS_KEYS.map((k) => `'${k}'`).join(", ")})`);
    expect(tableSpec("app_settings").filter).not.toContain("sync_log_floor");
    expect(tableSpec("brand_assets").filter).toBe("t.kind NOT LIKE '%@web'");
    for (const table of ["teams", "patches", "champions", "champion_skins", "players", "player_champion_pools", "player_role_pools", "account_matches", "account_mastery", "account_champion_history", "rank_snapshots", "team_bookmarks", "match_details", "match_timelines", "last_known_ranks"]) {
      expect(tableSpec(table).filter, table).toBeNull();
    }
    // Capture runs with an empty search path: a filter or an owner names every relation with its schema.
    for (const t of captureTables()) for (const text of [t.filter, t.owner]) if (text) expect(text, t.table).not.toMatch(/\b(?:FROM|JOIN)\s+(?!public\.)/i);
    // Every update logs its deletes first: ids increase within a transaction, and a reader keeps a key's last entry.
    for (const table of CAPTURED) {
      const statements = statementsOf(bodyOf(`sync_capture_${table}_upd`));
      expect(statements.map((s) => (s.includes(", 'd'") ? "d" : "u")), table).toEqual(["d", "u"]);
    }
  });

  it("logs Tier C's updates and deletes only, by match, with no owner", () => {
    for (const table of Object.keys(TIER_C)) {
      expect(captureFunctions().some((f) => f.name === `sync_capture_${table}_ins`), table).toBe(false);
      expect(captureTriggers().some((t) => t.table === table && t.event === "INSERT"), table).toBe(false);
      expect(tableSpec(table)).toMatchObject({ kind: "tierC", key: ["match_id"], owner: null, filter: null });
      expect(tableSpec(table).key, table).toEqual(storedTable(table)!.key);
      const [deleted] = statementsOf(bodyOf(`sync_capture_${table}_del`));
      expect(deleted).toBe(`INSERT INTO public.sync_log (tbl, k, op) SELECT '${table}', jsonb_build_array(t."match_id"), 'd' FROM old_rows t`);
    }
    expect(tableSpec("last_known_ranks")).toMatchObject({ kind: "ranks", key: ["puuid"], filter: null });
    expect(tableSpec("last_known_ranks").key).toEqual(storedTable("last_known_ranks")!.key);
    const [inserted] = statementsOf(bodyOf("sync_capture_last_known_ranks_ins"));
    expect(inserted).toBe(`INSERT INTO public.sync_log (tbl, k, op, owner) SELECT 'last_known_ranks', jsonb_build_array(t."puuid"), 'u', (${RANKS_OWNER}) FROM new_rows t`);
  });

  it("leaves quiet columns out, compares buckets by bucket, and flushes a partition's previous row on insert", () => {
    // None is in force: every change to a held column logs, and an insert logs only its own rows.
    expect(CAPTURE_RULES).toEqual({});
    expect(statementsOf(bodyOf("sync_capture_rank_snapshots_ins"))).toHaveLength(1);
    expect(bodyOf("sync_capture_rank_snapshots_upd")).toContain('n."confirmed_at"');

    const [, changed] = statementsOf(bodyOf("sync_capture_rank_snapshots_upd", SAMPLE_RULES));
    for (const quiet of ["wins", "losses"]) expect(changed).not.toContain(`"${quiet}"`);
    expect(changed).toContain('floor(extract(epoch FROM n."confirmed_at") / 3600)');
    expect(changed).toContain('floor(extract(epoch FROM o."confirmed_at") / 3600)');
    expect(changed).not.toMatch(/[no]\."confirmed_at"\)?,/);
    expect(changed).toContain('n."captured_at"');
    expect(bodyOf("sync_capture_players_upd", SAMPLE_RULES)).not.toContain('"sort_order"');

    const [own, flush] = statementsOf(bodyOf("sync_capture_rank_snapshots_ins", SAMPLE_RULES));
    expect(own).toBe(`INSERT INTO public.sync_log (tbl, k, op, owner) SELECT 'rank_snapshots', jsonb_build_array(t."id"), 'u', (t."account_id") FROM new_rows t`);
    expect(flush).toBe(
      `INSERT INTO public.sync_log (tbl, k, op, owner) SELECT DISTINCT 'rank_snapshots', jsonb_build_array(p."id"), 'u', p.owner FROM new_rows n CROSS JOIN LATERAL (SELECT t."id", (t."account_id") AS owner FROM public."rank_snapshots" t WHERE t."account_id" = n."account_id" AND t."queue" = n."queue" AND t."captured_at" < n."captured_at" AND NOT EXISTS (SELECT 1 FROM new_rows x WHERE x."id" = t."id") ORDER BY t."captured_at" DESC, t."id" DESC LIMIT 1) p`,
    );
    // A flush on a filtered table reads only rows that pass (its order column one a device holds: users.created_at is never sent).
    const filtered = captureFunctions(captureTables(), { users: { flush: { partition: ["player_id"], order: "setup_completed_at" } } }).find((f) => f.name === "sync_capture_users_ins")!.body;
    expect(statementsOf(filtered)[1]).toContain('t."setup_completed_at" < n."setup_completed_at" AND coalesce((t.player_id IS NOT NULL), false) AND NOT EXISTS');
  });

  it("refuses a rule or a table it cannot capture exactly", () => {
    const refused = (rules: CaptureRules, tables: CaptureTable[] = captureTables()) => () => captureStatements(tables, rules);
    expect(refused({ match_multikills: { quiet: ["kills"] } })).toThrow(/not captured/);
    expect(refused({ players: { quiet: ["notes"] } })).toThrow(/not in its held projection/);
    expect(refused({ players: { quiet: ["id"] } })).toThrow(/key column id cannot be quiet/);
    expect(refused({ rank_snapshots: { buckets: [{ column: "wins", seconds: 60 }] } })).toThrow(/not a timestamp/);
    expect(refused({ rank_snapshots: { buckets: [{ column: "confirmed_at", seconds: 0 }] } })).toThrow(/whole number of seconds/);
    expect(refused({ rank_snapshots: { quiet: ["confirmed_at"], buckets: [{ column: "confirmed_at", seconds: 60 }] } })).toThrow(/key or quiet/);
    expect(refused({ match_details: { flush: { partition: ["platform"], order: "stored_at" } } })).toThrow(/Tier C/);
    expect(refused({ rank_snapshots: { flush: { partition: [], order: "captured_at" } } })).toThrow(/no partition/);
    const players = tableSpec("players");
    expect(refused({}, [...captureTables(), players])).toThrow(/listed twice/);
    expect(refused({}, [{ ...players, table: 'players"; DROP TABLE x; --' }])).toThrow(/not a plain table name/);
    expect(refused({}, [{ ...players, columns: [...players.columns, "owner"] }])).toThrow(/column named owner/);
    expect(refused({}, [{ ...players, key: ["notes"] }])).toThrow(/key column notes is not in its held projection/);
    expect(refused({}, [{ ...players, table: "a_table_whose_name_makes_its_function_names_too_long_for_pg" }])).toThrow(/longer than 63 bytes/);
  });

  it("takes every table's key, projection, filter and owner from the catalogue, and refuses one it cannot place", () => {
    // The keys are the catalogue's, so a device drops by the key it stores.
    for (const t of captureTables()) expect(t.key, t.table).toEqual(storedTable(t.table)!.key);
    const ranks = CACHED.find((t) => t.table === "last_known_ranks")!;
    const games = CACHED.find((t) => t.table === "match_details")!;
    // A cached table capture has no class for, one of its classes the catalogue does not cache, or another key.
    expect(() => captureTables(REPLICATED, [...CACHED, { ...games, table: "match_summaries" }])).toThrow(/match_summaries is cached, but capture logs it neither as Tier C nor as the cached ranks/);
    expect(() => captureTables(REPLICATED, CACHED.filter((t) => t.table !== "match_timelines"))).toThrow(/match_timelines is Tier C in the capture rules, but the catalogue does not cache it/);
    expect(() => captureTables(REPLICATED, CACHED.map((t) => (t === ranks ? { ...t, key: ["tier"] } : t)))).toThrow(/last_known_ranks's key in the capture rules is not the catalogue's/);
    // A cached table's owner is capture's own (none, or the cached ranks' rule): row sets there would be ignored.
    expect(() => captureTables(REPLICATED, CACHED.map((t) => (t === games ? { ...t, ids: { player: "match_id" }, rows: { viewers: "S" as const, sets: ["R" as const] } } : t)))).toThrow(/match_details is cached, and capture cannot honour its row sets/);
    // A table outside the schema, or one both replicated and cached.
    expect(() => captureTables([...REPLICATED, { ...REPLICATED[0]!, table: "no_such_table" }], CACHED)).toThrow(/no_such_table is not a table of the schema/);
    expect(() => captureStatements(captureTables([...REPLICATED, games], CACHED))).toThrow(/match_details is listed twice/);
    // The projection follows the rules given: a column made never leaves it, and its function bodies.
    const lessName = REPLICATED.map((t) => (t.table === "players" ? { ...t, columns: { ...t.columns, display_name: { kind: "never" as const } } } : t));
    const players = captureTables(lessName, CACHED).find((t) => t.table === "players")!;
    expect(players.columns).not.toContain("display_name");
    expect(captureFunctions(captureTables(lessName, CACHED)).find((f) => f.name === "sync_capture_players_upd")!.body).not.toContain('"display_name"');
    // A column without a rule is never held: only what the catalogue sends to someone.
    const unruled = REPLICATED.map((t) => {
      if (t.table !== "teams") return t;
      const { name: _name, ...columns } = t.columns;
      return { ...t, columns };
    });
    expect(captureTables(unruled, CACHED).find((t) => t.table === "teams")!.columns).not.toContain("name");
  });

  it("rotates the epoch on TRUNCATE of any captured table", () => {
    const [rotate] = statementsOf(bodyOf("sync_capture_truncate"));
    expect(rotate).toBe(
      "INSERT INTO public.sync_log (tbl, k, op) VALUES ('~epoch', jsonb_build_array(gen_random_uuid()::text, 'public.sync_log'::regclass::oid::text), 'u') ON CONFLICT (tbl) WHERE tbl = '~epoch' DO UPDATE SET k = EXCLUDED.k, xid = EXCLUDED.xid, at = EXCLUDED.at",
    );
    for (const table of CAPTURED) expect(captureTriggers().filter((t) => t.table === table && t.event === "TRUNCATE").map((t) => t.function), table).toEqual(["sync_capture_truncate"]);
  });

  it("installs in a migration's order: the functions, then a block under a 2 s lock wait and a 5 s bound that a desktop copy skips", () => {
    const statements = captureStatements();
    const functions = captureFunctions().length;
    expect(statements.slice(0, functions).every((s) => s.startsWith("CREATE OR REPLACE FUNCTION public.sync_capture_"))).toBe(true);
    expect(statements.slice(functions)).toEqual([
      "SELECT set_config('uniiverse.saved_lock_timeout', current_setting('lock_timeout'), true)",
      "SELECT set_config('uniiverse.saved_statement_timeout', current_setting('statement_timeout'), true)",
      "SELECT set_config('lock_timeout', '2s', true)",
      "SELECT set_config('statement_timeout', '5s', true)",
      block(),
      "SELECT set_config('lock_timeout', current_setting('uniiverse.saved_lock_timeout'), true)",
      "SELECT set_config('statement_timeout', current_setting('uniiverse.saved_statement_timeout'), true)",
    ]);
    const lines = block().split("\n");
    expect(lines.slice(0, 4)).toEqual([
      "DO $$",
      "BEGIN",
      "  IF current_setting('uniiverse.copy', true) = 'on' THEN RETURN; END IF;",
      `  LOCK TABLE ${CAPTURED.map((t) => `public."${t}"`).join(", ")} IN SHARE ROW EXCLUSIVE MODE;`,
    ]);
    expect(lines.slice(-3)).toEqual([
      "  INSERT INTO public.sync_log (tbl, k, op) VALUES ('~epoch', jsonb_build_array(gen_random_uuid()::text, 'public.sync_log'::regclass::oid::text), 'u') ON CONFLICT DO NOTHING;",
      "END",
      "$$",
    ]);
    // One command per statement, for the migration's statement breakpoints.
    for (const s of statements) expect(s).not.toContain("statement-breakpoint");
  });

  it("fits PostgreSQL's names, and keys every entry by NOT NULL columns", () => {
    for (const f of captureFunctions()) expect(f.name.length, f.name).toBeLessThanOrEqual(63);
    // An update finds a row whose key changed by a missing join partner: that needs keys that are never NULL.
    for (const t of captureTables()) {
      const columns = Object.values(getTableColumns(schemaTables.get(t.table)!));
      for (const key of t.key) expect(columns.find((c) => c.name === key)?.notNull, `${t.table}.${key}`).toBe(true);
    }
  });
});
