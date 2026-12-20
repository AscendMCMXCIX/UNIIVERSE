import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";
import type { Db } from "@/server/db/types";
import { FixtureStaticProvider } from "@/server/riot/static/fixture";
import { syncStaticData } from "@/server/riot/static/sync";
import { seedDemoAccounts, seedDemoRoster } from "@/server/demo/seed";
import { captureFunctions, captureStatements, captureTables, captureTriggers, installCapture, type CaptureRules, type CaptureTable } from "@/server/sync/capture";
import { MULTIKILL_RATES_KEY, NOT_REPLICATED } from "@/sync/catalogue";

/*
  Change capture on a database (phase 9's 9i; the migration's own cases come with 9j): what the
  generated triggers log for each kind of write, on PostgreSQL 16 and on PGlite, with the held
  projection, static filters and owners of the catalogue's rule model (src/sync/catalogue.ts). Every
  value is synthetic and random per run; failures print counts, keys of synthetic rows and booleans
  only.

  An entry is (tbl, k, op, owner). A reader keeps a key's last entry visible to it, so an owner or
  key change must log its "d" before its "u": the log's ids increase within a transaction.
*/

const rowsOf = <T,>(result: unknown): T[] => ((result as { rows?: T[] }).rows ?? (result as T[])) as T[];
const tag = () => randomBytes(6).toString("hex");

interface Entry {
  id: string;
  tbl: string;
  k: unknown[];
  op: "u" | "d";
  owner: string | null;
}

/** A table outside the schema, captured with every rule kind: a filter, an owner, a quiet column, a bucket and a flush. */
const PROBE: CaptureTable = {
  table: "capture_probe",
  kind: "replicated",
  key: ["id"],
  owner: 't."owner_id"',
  filter: "t.keep",
  columns: ["id", "grp", "owner_id", "keep", "val", "noise", "seen", "at"],
};
const PROBE_RULES: CaptureRules = { capture_probe: { quiet: ["noise"], buckets: [{ column: "seen", seconds: 3600 }], flush: { partition: ["grp"], order: "at" } } };

describe("change capture", () => {
  let handle: DbHandle;
  let db: Db;

  const run = (statement: ReturnType<typeof sql>) => db.execute(statement);
  const one = async <T,>(statement: ReturnType<typeof sql>): Promise<T> => rowsOf<T>(await run(statement))[0]!;
  /** The newest entry's id: what a case's entries come after. */
  const mark = async (): Promise<bigint> => BigInt((await one<{ n: string }>(sql`SELECT coalesce(max(id), 0)::text AS n FROM sync_log`)).n);
  /** The entries written since `from`, in id order, the epoch's left out. */
  const since = async (from: bigint): Promise<Array<Omit<Entry, "id">>> =>
    rowsOf<Entry>(await run(sql`SELECT id::text AS id, tbl, k, op, owner::text AS owner FROM sync_log WHERE id > ${from.toString()}::bigint AND tbl <> '~epoch' ORDER BY id`)).map(({ tbl, k, op, owner }) => ({
      tbl,
      k: typeof k === "string" ? (JSON.parse(k) as unknown[]) : k,
      op,
      owner,
    }));
  /** What a write logs. */
  const logs = async (write: () => Promise<unknown>) => {
    const from = await mark();
    await write();
    return since(from);
  };
  const epoch = async () => (await one<{ k: unknown[] | string | null; n: number }>(sql`SELECT (SELECT k FROM sync_log WHERE tbl = '~epoch') AS k, (SELECT count(*)::int FROM sync_log WHERE tbl = '~epoch') AS n`));

  let teamId: string;
  let championId: string;
  const player = async (fields: { teamMember?: boolean } = {}) =>
    (await one<{ id: string }>(sql`INSERT INTO players (team_id, display_name, team_member) VALUES (${teamId}, ${`Capture ${tag()}`}, ${fields.teamMember ?? true}) RETURNING id`)).id;
  const account = async (playerId: string | null, ownerType: "player" | "opponent" = "player", puuid: string | null = null) =>
    // An Alt: a player has one Main at most (riot_accounts_one_main_idx), and these cases give a player several accounts.
    (await one<{ id: string }>(sql`INSERT INTO riot_accounts (owner_type, player_id, game_name, tag_line, platform, puuid, label) VALUES (${ownerType}::account_owner, ${playerId}, ${`Capture${tag()}`}, ${tag().slice(0, 4)}, 'oc1', ${puuid}, 'alt') RETURNING id`)).id;

  beforeAll(async () => {
    handle = await testDb();
    db = handle.db;
    // Capture first: every write of the seed below is captured, as every write after the migration will be.
    await installCapture(db);
    await run(sql`CREATE TABLE public.capture_probe (id uuid PRIMARY KEY, grp text NOT NULL, owner_id uuid, keep boolean NOT NULL, val integer, noise integer, seen timestamptz, at timestamptz NOT NULL)`);
    await installCapture(db, [PROBE], PROBE_RULES);
    await syncStaticData(db, new FixtureStaticProvider(), { fingerprint: false });
    await seedDemoRoster(db);
    await seedDemoAccounts(db);
    // The demo seed starts some inserts without awaiting them: wait until the log stops growing.
    for (let last = -1n, i = 0; ; i++) {
      const now = await mark();
      if (now === last) break;
      if (i > 100) throw new Error("The demo seed never settled.");
      last = now;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    teamId = (await one<{ id: string }>(sql`SELECT id FROM teams ORDER BY created_at LIMIT 1`)).id;
    championId = (await one<{ id: string }>(sql`SELECT id FROM champions ORDER BY id LIMIT 1`)).id;
  });
  afterAll(async () => {
    await handle?.close();
  });

  it("installs the generated functions as they are, with the caller's rights and an empty search path, and a statement trigger per event", async () => {
    // Sorted here, not by the database, whose collation may order "_" otherwise.
    const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : 1);
    const functions = rowsOf<{ name: string; body: string; definer: boolean; config: string | null }>(
      await run(sql`SELECT p.proname AS name, p.prosrc AS body, p.prosecdef AS definer, array_to_string(p.proconfig, ' ') AS config FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname LIKE 'sync\_capture\_%'`),
    ).sort(byName);
    const expected = [...captureFunctions(), ...captureFunctions([PROBE], PROBE_RULES).filter((f) => f.name !== "sync_capture_truncate")].sort(byName);
    expect(functions.map((f) => f.name)).toEqual(expected.map((f) => f.name));
    for (const [i, f] of functions.entries()) {
      expect(f.body, f.name).toBe(expected[i]!.body);
      expect(f.definer, f.name).toBe(false);
      expect(f.config, f.name).toBe('search_path=""');
    }

    const triggers = rowsOf<{ table: string; name: string; fn: string; type: number; old: string | null; new: string | null }>(
      await run(sql`SELECT c.relname AS table, t.tgname AS name, p.proname AS fn, t.tgtype::int AS type, t.tgoldtable AS old, t.tgnewtable AS new
        FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_proc p ON p.oid = t.tgfoid
        WHERE NOT t.tgisinternal AND p.proname LIKE 'sync\_capture\_%' ORDER BY c.relname, t.tgname`),
    );
    const want = [...captureTriggers(), ...captureTriggers([PROBE])].map((t) => `${t.table}/${t.name}/${t.function}/${t.event}`).sort();
    // tgtype: 1 row-level, 2 before, 4 insert, 8 delete, 16 update, 32 truncate, 64 instead of.
    const event = (type: number) => (type & 4 ? "INSERT" : type & 8 ? "DELETE" : type & 16 ? "UPDATE" : type & 32 ? "TRUNCATE" : "?");
    expect(triggers.map((t) => `${t.table}/${t.name}/${t.fn}/${event(t.type)}`).sort()).toEqual(want);
    for (const t of triggers) {
      expect(t.type & (1 | 2 | 64), `${t.table}/${t.name}: an AFTER statement trigger`).toBe(0);
      expect(Number.isInteger(Math.log2(t.type & (4 | 8 | 16 | 32))), `${t.table}/${t.name}: one event`).toBe(true);
      const transition = { INSERT: [null, "new_rows"], UPDATE: ["old_rows", "new_rows"], DELETE: ["old_rows", null], TRUNCATE: [null, null] }[event(t.type) as "INSERT"];
      expect([t.old, t.new], `${t.table}/${t.name}`).toEqual(transition);
    }
    // The log itself, and every table the catalogue keeps from devices, have none.
    for (const table of ["sync_log", ...Object.keys(NOT_REPLICATED)]) expect(triggers.some((t) => t.table === table), table).toBe(false);
    expect(Object.keys(NOT_REPLICATED)).toEqual(expect.arrayContaining(["match_multikills", "global_builds", "sessions", "audit_events"]));
    expect((await epoch()).n).toBe(1);
  });

  it("runs every function on a zero-row statement, and logs nothing", async () => {
    const tables = [...captureTables(), PROBE];
    const entries = await logs(async () => {
      for (const t of tables) {
        const name = sql.raw(`public."${t.table}"`);
        const key = sql.raw(`"${t.key[0]}"`);
        await run(sql`UPDATE ${name} SET ${key} = ${key} WHERE false`);
        await run(sql`DELETE FROM ${name} WHERE false`);
        await run(sql`INSERT INTO ${name} SELECT * FROM ${name} WHERE false`);
      }
    });
    expect(entries).toEqual([]);
  });

  it("logs nothing for an update that changes no held column, on every captured table that has rows", async () => {
    const filled: string[] = [];
    const entries = await logs(async () => {
      for (const t of captureTables()) {
        const name = sql.raw(`public."${t.table}"`);
        const { n } = await one<{ n: number }>(sql`SELECT count(*)::int AS n FROM ${name}`);
        if (!n) continue;
        filled.push(t.table);
        const key = sql.raw(`"${t.key[0]}"`);
        await run(sql`UPDATE ${name} SET ${key} = ${key}`);
      }
      // A column no device holds (the catalogue's never): a profile's notes, an account's password and sign-in time, a Riot account's job marks.
      await run(sql`UPDATE players SET notes = ${`capture ${tag()}`}`);
      await run(sql`UPDATE users SET password_hash = ${`not-a-hash-${tag()}`}, last_login_at = now(), updated_at = now() WHERE player_id IS NOT NULL`);
      await run(sql`UPDATE riot_accounts SET updated_at = now(), riot_id_checked_at = now(), puuid_resolved_at = now()`);
    });
    expect(entries).toEqual([]);
    // The demo data fills most of them; the cases below fill the rest.
    expect(filled.length).toBeGreaterThanOrEqual(12);
  });

  it("logs a replicated row's insert, held change and delete, under its owner", async () => {
    let id = "";
    expect(await logs(async () => (id = await player()))).toEqual([{ tbl: "players", k: [id], op: "u", owner: id }]);
    expect(await logs(() => run(sql`UPDATE players SET display_name = ${`Capture ${tag()}`} WHERE id = ${id}`))).toEqual([{ tbl: "players", k: [id], op: "u", owner: id }]);
    expect(await logs(() => run(sql`UPDATE players SET notes = ${`capture ${tag()}`}, display_name = display_name WHERE id = ${id}`))).toEqual([]);
    expect(await logs(() => run(sql`DELETE FROM players WHERE id = ${id}`))).toEqual([{ tbl: "players", k: [id], op: "d", owner: id }]);
  });

  it("applies the row filter to the old and the new row: in, out, and an owner change as a delete then an insert", async () => {
    const [first, second] = [await player(), await player()];
    let user = "";
    // An account with no player is never sent: nothing logged while it has none.
    expect(await logs(async () => (user = (await one<{ id: string }>(sql`INSERT INTO users (username, display_name) VALUES (${`capture-${tag()}`}, 'Capture') RETURNING id`)).id))).toEqual([]);
    expect(await logs(() => run(sql`UPDATE users SET display_name = 'Capture, renamed' WHERE id = ${user}`))).toEqual([]);
    // Linked: it enters the filter, under its player.
    expect(await logs(() => run(sql`UPDATE users SET player_id = ${first} WHERE id = ${user}`))).toEqual([{ tbl: "users", k: [user], op: "u", owner: first }]);
    // Moved to another player: gone for the first player's viewers, then there for the second's.
    expect(await logs(() => run(sql`UPDATE users SET player_id = ${second} WHERE id = ${user}`))).toEqual([
      { tbl: "users", k: [user], op: "d", owner: first },
      { tbl: "users", k: [user], op: "u", owner: second },
    ]);
    // Unlinked: it leaves the filter, a delete under the old owner.
    expect(await logs(() => run(sql`UPDATE users SET player_id = NULL WHERE id = ${user}`))).toEqual([{ tbl: "users", k: [user], op: "d", owner: second }]);
    expect(await logs(() => run(sql`DELETE FROM users WHERE id = ${user}`))).toEqual([]);

    // An opponent's account is never sent; made a player's, it is. Its rows are held by account sets (L, CA), so
    // the account owns its own entries: moved between players, it is one update of a held column, and who may
    // hold it now is the scope's (the sets are worked out again on every request).
    let acc = "";
    expect(await logs(async () => (acc = await account(null, "opponent")))).toEqual([]);
    expect(await logs(() => run(sql`UPDATE riot_accounts SET owner_type = 'player', player_id = ${first} WHERE id = ${acc}`))).toEqual([{ tbl: "riot_accounts", k: [acc], op: "u", owner: acc }]);
    expect(await logs(() => run(sql`UPDATE riot_accounts SET tier = 'GOLD', division = 'II', league_points = 40 WHERE id = ${acc}`))).toEqual([{ tbl: "riot_accounts", k: [acc], op: "u", owner: acc }]);
    expect(await logs(() => run(sql`UPDATE riot_accounts SET player_id = ${second} WHERE id = ${acc}`))).toEqual([{ tbl: "riot_accounts", k: [acc], op: "u", owner: acc }]);
    expect(await logs(() => run(sql`UPDATE riot_accounts SET owner_type = 'opponent', player_id = NULL WHERE id = ${acc}`))).toEqual([{ tbl: "riot_accounts", k: [acc], op: "d", owner: acc }]);
    expect(await logs(() => run(sql`DELETE FROM riot_accounts WHERE id = ${acc}`))).toEqual([]);
  });

  it("logs a key change as a delete of the old key, then the new one", async () => {
    // The current lineup of a team of its own: only the current lineup's places reach a device.
    const team = (await one<{ id: string }>(sql`INSERT INTO teams (name) VALUES (${`Capture ${tag()}`}) RETURNING id`)).id;
    const lineup = (await one<{ id: string }>(sql`INSERT INTO lineups (team_id, name, is_current) VALUES (${team}, ${`Capture ${tag()}`}, true) RETURNING id`)).id;
    const sub = await player();
    expect(await logs(() => run(sql`INSERT INTO lineup_substitutes (lineup_id, role, player_id) VALUES (${lineup}, 'TOP', ${sub})`))).toEqual([{ tbl: "lineup_substitutes", k: [lineup, "TOP"], op: "u", owner: sub }]);
    expect(await logs(() => run(sql`UPDATE lineup_substitutes SET role = 'MID' WHERE lineup_id = ${lineup}`))).toEqual([
      { tbl: "lineup_substitutes", k: [lineup, "TOP"], op: "d", owner: sub },
      { tbl: "lineup_substitutes", k: [lineup, "MID"], op: "u", owner: sub },
    ]);
  });

  it("logs a cascade's every row once, through each child table's statement trigger", async () => {
    const doomed = await player();
    const user = (await one<{ id: string }>(sql`INSERT INTO users (username, display_name, player_id) VALUES (${`capture-${tag()}`}, 'Capture', ${doomed}) RETURNING id`)).id;
    const accounts = [await account(doomed), await account(doomed)];
    for (const acc of accounts) for (const champion of ["Capture1", "Capture2"]) await run(sql`INSERT INTO account_mastery (account_id, champion_id, points, level) VALUES (${acc}, ${champion}, 100, 1)`);
    const pool = (await one<{ id: string }>(sql`INSERT INTO player_champion_pools (player_id, slot, champion_id) VALUES (${doomed}, 'primary', ${championId}) RETURNING id`)).id;
    const shared = (await one<{ id: string }>(sql`INSERT INTO team_bookmarks (team_id, riot_match_id, player_id) VALUES (${teamId}, ${`OC1_CAPTURE_${tag()}`}, ${doomed}) RETURNING id`)).id;
    const entries = await logs(() => run(sql`DELETE FROM players WHERE id = ${doomed}`));
    const key = (e: { tbl: string; k: unknown[]; op: string; owner: string | null }) => `${e.tbl}:${JSON.stringify(e.k)}:${e.op}:${e.owner}`;
    expect(entries.map(key).sort()).toEqual(
      [
        { tbl: "players", k: [doomed], op: "d", owner: doomed },
        // users.player_id is ON DELETE SET NULL: the account leaves the filter, under its old owner.
        { tbl: "users", k: [user], op: "d", owner: doomed },
        { tbl: "player_champion_pools", k: [pool], op: "d", owner: doomed },
        { tbl: "team_bookmarks", k: [shared], op: "d", owner: doomed },
        ...accounts.map((acc) => ({ tbl: "riot_accounts", k: [acc], op: "d" as const, owner: acc })),
        ...accounts.flatMap((acc) => ["Capture1", "Capture2"].map((champion) => ({ tbl: "account_mastery", k: [acc, champion], op: "d" as const, owner: acc }))),
      ]
        .map(key)
        .sort(),
    );
  });

  it("applies the catalogue's static filters: the settings a device holds, no brand row for the web alone, and only the current lineup", async () => {
    // Settings: the allowlisted keys, with no owner; a lease or a job mark logs nothing, and a key renamed into the list or out of it enters or leaves.
    const kept = "resources";
    const lease = `capture-lease-${tag()}`;
    await run(sql`DELETE FROM app_settings WHERE key = ${kept}`);
    const setting = (key: string, op: "u" | "d") => ({ tbl: "app_settings", k: [key], op, owner: null });
    expect(await logs(() => run(sql`INSERT INTO app_settings (key, value) VALUES (${kept}, ${JSON.stringify({ capture: tag() })}::jsonb), (${lease}, '{}'::jsonb)`))).toEqual([setting(kept, "u")]);
    expect(await logs(() => run(sql`UPDATE app_settings SET value = ${JSON.stringify({ capture: tag() })}::jsonb, updated_at = now() WHERE key IN (${kept}, ${lease})`))).toEqual([setting(kept, "u")]);
    expect(await logs(() => run(sql`UPDATE app_settings SET value = value WHERE key IN (${kept}, ${lease})`))).toEqual([]);
    expect(await logs(() => run(sql`DELETE FROM app_settings WHERE key IN (${kept}, ${lease})`))).toEqual([setting(kept, "d")]);
    await run(sql`INSERT INTO app_settings (key, value) VALUES (${lease}, '{}'::jsonb)`);
    expect(await logs(() => run(sql`UPDATE app_settings SET key = ${kept} WHERE key = ${lease}`))).toEqual([setting(kept, "u")]);
    expect(await logs(() => run(sql`UPDATE app_settings SET key = ${lease} WHERE key = ${kept}`))).toEqual([setting(kept, "d")]);
    expect(await logs(() => run(sql`DELETE FROM app_settings WHERE key = ${lease}`))).toEqual([]);
    // The multikill rates' row is logged for every device: which of them may read it is the read path's gate.
    expect(await logs(() => run(sql`INSERT INTO app_settings (key, value) VALUES (${MULTIKILL_RATES_KEY}, ${JSON.stringify({ capture: tag() })}::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`))).toEqual([setting(MULTIKILL_RATES_KEY, "u")]);

    // Branding: the rows the web alone uses log nothing, and an image's bytes, type and size are never held.
    const [plain, web] = [`capture-${tag()}`, `capture-${tag()}@web`];
    const brand = (kind: string, op: "u" | "d") => ({ tbl: "brand_assets", k: [kind], op, owner: null });
    expect(await logs(() => run(sql`INSERT INTO brand_assets (kind, content_type, data) VALUES (${plain}, 'image/png', ${randomBytes(64)}), (${web}, 'image/png', ${randomBytes(64)})`))).toEqual([brand(plain, "u")]);
    expect(await logs(() => run(sql`UPDATE brand_assets SET data = ${randomBytes(64)}, content_type = 'image/webp', width = 64, height = 64 WHERE kind IN (${plain}, ${web})`))).toEqual([]);
    expect(await logs(() => run(sql`UPDATE brand_assets SET animated = true WHERE kind IN (${plain}, ${web})`))).toEqual([brand(plain, "u")]);
    expect(await logs(() => run(sql`DELETE FROM brand_assets WHERE kind IN (${plain}, ${web})`))).toEqual([brand(plain, "d")]);

    // Lineups: a saved preset and its places log nothing; the current lineup and its places do, each place under its player.
    const [a, b] = [await player(), await player()];
    let preset = "";
    expect(await logs(async () => (preset = (await one<{ id: string }>(sql`INSERT INTO lineups (team_id, name, is_current, is_saved) VALUES (${teamId}, ${`Capture ${tag()}`}, false, true) RETURNING id`)).id))).toEqual([]);
    expect(
      await logs(async () => {
        await run(sql`INSERT INTO lineup_slots (lineup_id, role, player_id) VALUES (${preset}, 'TOP', ${a})`);
        await run(sql`INSERT INTO lineup_substitutes (lineup_id, role, player_id) VALUES (${preset}, 'MID', ${b})`);
        await run(sql`UPDATE lineup_slots SET player_id = ${b} WHERE lineup_id = ${preset}`);
        await run(sql`UPDATE lineups SET last_used_at = now(), updated_at = now() WHERE id = ${preset}`);
        await run(sql`DELETE FROM lineup_substitutes WHERE lineup_id = ${preset}`);
      }),
    ).toEqual([]);
    const team = (await one<{ id: string }>(sql`INSERT INTO teams (name) VALUES (${`Capture ${tag()}`}) RETURNING id`)).id;
    let current = "";
    expect(await logs(async () => (current = (await one<{ id: string }>(sql`INSERT INTO lineups (team_id, name, is_current) VALUES (${team}, 'Active lineup', true) RETURNING id`)).id))).toEqual([
      { tbl: "lineups", k: [current], op: "u", owner: null },
    ]);
    expect(await logs(() => run(sql`INSERT INTO lineup_slots (lineup_id, role, player_id) VALUES (${current}, 'TOP', ${a})`))).toEqual([{ tbl: "lineup_slots", k: [current, "TOP"], op: "u", owner: a }]);
    expect(await logs(() => run(sql`UPDATE lineup_slots SET player_id = ${b} WHERE lineup_id = ${current}`))).toEqual([
      { tbl: "lineup_slots", k: [current, "TOP"], op: "d", owner: a },
      { tbl: "lineup_slots", k: [current, "TOP"], op: "u", owner: b },
    ]);
    expect(await logs(() => run(sql`DELETE FROM lineup_slots WHERE lineup_id = ${current}`))).toEqual([{ tbl: "lineup_slots", k: [current, "TOP"], op: "d", owner: b }]);

    // Bookmarks: a member's shared game under its player; a game played together under no one (the read path's
    // rule decides who holds it); the note, which nothing reads, is never held.
    const [mine, together] = [`OC1_CAPTURE_${tag()}`, `OC1_CAPTURE_${tag()}`];
    let [own, both] = ["", ""];
    expect(await logs(async () => (own = (await one<{ id: string }>(sql`INSERT INTO team_bookmarks (team_id, riot_match_id, player_id) VALUES (${teamId}, ${mine}, ${a}) RETURNING id`)).id))).toEqual([
      { tbl: "team_bookmarks", k: [own], op: "u", owner: a },
    ]);
    expect(await logs(async () => (both = (await one<{ id: string }>(sql`INSERT INTO team_bookmarks (team_id, riot_match_id) VALUES (${teamId}, ${together}) RETURNING id`)).id))).toEqual([
      { tbl: "team_bookmarks", k: [both], op: "u", owner: null },
    ]);
    expect(await logs(() => run(sql`UPDATE team_bookmarks SET note = ${`capture ${tag()}`} WHERE id IN (${own}, ${both})`))).toEqual([]);
    const removed = await logs(() => run(sql`DELETE FROM team_bookmarks WHERE id IN (${own}, ${both})`));
    expect(removed).toHaveLength(2);
    expect(removed).toEqual(
      expect.arrayContaining([
        { tbl: "team_bookmarks", k: [own], op: "d", owner: a },
        { tbl: "team_bookmarks", k: [both], op: "d", owner: null },
      ]),
    );
  });

  it("logs ON CONFLICT's inserts and its updates that change something, and nothing for DO NOTHING", async () => {
    const acc = await account(await player());
    const upsert = (champion: string, points: number) =>
      run(sql`INSERT INTO account_mastery (account_id, champion_id, points, level) VALUES (${acc}, ${champion}, ${points}, 1) ON CONFLICT (account_id, champion_id) DO UPDATE SET points = EXCLUDED.points`);
    expect(await logs(() => upsert("CaptureA", 10))).toEqual([{ tbl: "account_mastery", k: [acc, "CaptureA"], op: "u", owner: acc }]);
    expect(await logs(() => upsert("CaptureA", 20))).toEqual([{ tbl: "account_mastery", k: [acc, "CaptureA"], op: "u", owner: acc }]);
    expect(await logs(() => upsert("CaptureA", 20))).toEqual([]);
    expect(await logs(() => run(sql`INSERT INTO account_mastery (account_id, champion_id, points, level) VALUES (${acc}, 'CaptureA', 99, 9) ON CONFLICT DO NOTHING`))).toEqual([]);
  });

  it("logs Tier C's content updates and deletes, with no owner, and not its inserts", async () => {
    const match = `OC1_${Date.now()}${tag().slice(0, 4)}`;
    expect(
      await logs(async () => {
        await run(sql`INSERT INTO match_details (match_id, game_creation, game_duration, teams, participants) VALUES (${match}, 1, 1800, '[]'::jsonb, '[]'::jsonb)`);
        await run(sql`INSERT INTO match_timelines (match_id, participants) VALUES (${match}, '[]'::jsonb)`);
      }),
    ).toEqual([]);
    expect(await logs(() => run(sql`UPDATE match_details SET game_duration = game_duration WHERE match_id = ${match}`))).toEqual([]);
    expect(await logs(() => run(sql`UPDATE match_details SET game_duration = 1801 WHERE match_id = ${match}`))).toEqual([{ tbl: "match_details", k: [match], op: "u", owner: null }]);
    expect(await logs(() => run(sql`UPDATE match_timelines SET frames = '[]'::jsonb WHERE match_id = ${match}`))).toEqual([{ tbl: "match_timelines", k: [match], op: "u", owner: null }]);
    expect(
      await logs(async () => {
        await run(sql`DELETE FROM match_timelines WHERE match_id = ${match}`);
        await run(sql`DELETE FROM match_details WHERE match_id = ${match}`);
      }),
    ).toEqual([
      { tbl: "match_timelines", k: [match], op: "d", owner: null },
      { tbl: "match_details", k: [match], op: "d", owner: null },
    ]);
  });

  it("logs the cached ranks' inserts, updates and deletes, owned by a current member's linked account, else by no one", async () => {
    const member = await player();
    const [memberPuuid, strangerPuuid] = [`capture-${tag()}${tag()}`, `capture-${tag()}${tag()}`];
    const acc = await account(member, "player", memberPuuid);
    const rank = (puuid: string, tier: string) =>
      run(sql`INSERT INTO last_known_ranks (puuid, tier, observed_at, source) VALUES (${puuid}, ${tier}, now(), 'capture') ON CONFLICT (puuid) DO UPDATE SET tier = EXCLUDED.tier`);
    expect(await logs(() => rank(memberPuuid, "GOLD"))).toEqual([{ tbl: "last_known_ranks", k: [memberPuuid], op: "u", owner: acc }]);
    expect(await logs(() => rank(strangerPuuid, "GOLD"))).toEqual([{ tbl: "last_known_ranks", k: [strangerPuuid], op: "u", owner: null }]);
    expect(await logs(() => rank(memberPuuid, "PLATINUM"))).toEqual([{ tbl: "last_known_ranks", k: [memberPuuid], op: "u", owner: acc }]);
    // A player who left the team, or whose profile is archived, owns no cached rank.
    await run(sql`UPDATE players SET archived_at = now() WHERE id = ${member}`);
    expect(await logs(() => rank(memberPuuid, "EMERALD"))).toEqual([{ tbl: "last_known_ranks", k: [memberPuuid], op: "u", owner: null }]);
    await run(sql`UPDATE players SET archived_at = NULL, team_member = false WHERE id = ${member}`);
    expect(await logs(() => rank(memberPuuid, "DIAMOND"))).toEqual([{ tbl: "last_known_ranks", k: [memberPuuid], op: "u", owner: null }]);
    await run(sql`UPDATE players SET team_member = true WHERE id = ${member}`);
    const deleted = await logs(() => run(sql`DELETE FROM last_known_ranks WHERE puuid IN (${memberPuuid}, ${strangerPuuid})`));
    expect(deleted).toHaveLength(2);
    expect(deleted).toEqual(
      expect.arrayContaining([
        { tbl: "last_known_ranks", k: [memberPuuid], op: "d", owner: acc },
        { tbl: "last_known_ranks", k: [strangerPuuid], op: "d", owner: null },
      ]),
    );
  });

  it("leaves quiet columns out, compares a bucket by bucket, and flushes a partition's previous row on insert", async () => {
    const [owner, other] = [randomUUID(), randomUUID()];
    const grp = `g-${tag()}`;
    const [r1, r2, r3, r4] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const insert = (id: string, keep: boolean, at: string, group = grp) => run(sql`INSERT INTO capture_probe (id, grp, owner_id, keep, val, noise, seen, at) VALUES (${id}, ${group}, ${owner}, ${keep}, 1, 1, '2026-12-01T10:10:00Z', ${at}::timestamptz)`);
    const u = (id: string, who = owner) => ({ tbl: "capture_probe", k: [id], op: "u", owner: who });
    const d = (id: string, who = owner) => ({ tbl: "capture_probe", k: [id], op: "d", owner: who });

    expect(await logs(() => insert(r1, true, "2026-12-01T10:00:00Z"))).toEqual([u(r1)]);
    // A new reading: its own entry, and the previous reading's, whose last values a bucket may have kept from the log.
    expect(await logs(() => insert(r2, true, "2026-12-01T11:00:00Z"))).toEqual([u(r2), u(r1)]);
    // A reading the filter leaves out logs nothing of its own; the previous one that passes is flushed.
    expect(await logs(() => insert(r3, false, "2026-12-01T12:00:00Z"))).toEqual([u(r2)]);
    expect(await logs(() => insert(r4, true, "2026-12-01T12:00:00Z", `${grp}-other`))).toEqual([u(r4)]);
    // Two readings in one statement: each previous reading is logged once.
    const [r5, r6] = [randomUUID(), randomUUID()];
    expect(
      (await logs(() => run(sql`INSERT INTO capture_probe (id, grp, owner_id, keep, at) VALUES (${r5}, ${grp}, ${owner}, true, '2026-12-01T13:00:00Z'), (${r6}, ${grp}, ${owner}, true, '2026-12-01T14:00:00Z')`)))
        .map((e) => JSON.stringify(e))
        .sort(),
    ).toEqual([u(r5), u(r6), u(r2)].map((e) => JSON.stringify(e)).sort());

    expect(await logs(() => run(sql`UPDATE capture_probe SET noise = noise + 1 WHERE id = ${r2}`))).toEqual([]);
    expect(await logs(() => run(sql`UPDATE capture_probe SET seen = '2026-12-01T10:50:00Z' WHERE id = ${r2}`))).toEqual([]);
    expect(await logs(() => run(sql`UPDATE capture_probe SET seen = '2026-12-01T11:05:00Z' WHERE id = ${r2}`))).toEqual([u(r2)]);
    expect(await logs(() => run(sql`UPDATE capture_probe SET val = 2, noise = 5 WHERE id = ${r2}`))).toEqual([u(r2)]);
    // Out of the filter, into it, and to another owner, in one statement: each row's own entries, deletes first.
    const mixed = await logs(() =>
      run(sql`UPDATE capture_probe SET keep = CASE WHEN id = ${r1} THEN false ELSE true END, owner_id = CASE WHEN id = ${r2} THEN ${other}::uuid ELSE owner_id END WHERE id IN (${r1}, ${r2}, ${r3})`),
    );
    expect(mixed.map((e) => e.op)).toEqual(["d", "d", "u", "u"]);
    expect(mixed).toEqual(expect.arrayContaining([d(r1), d(r2), u(r2, other), u(r3)]));
    const ordered = await logs(() => run(sql`UPDATE capture_probe SET owner_id = ${owner} WHERE id = ${r2}`));
    expect(ordered).toEqual([d(r2, other), u(r2)]);
    // A new key: the old one deleted, the new one sent.
    const moved = randomUUID();
    expect(await logs(() => run(sql`UPDATE capture_probe SET id = ${moved} WHERE id = ${r4}`))).toEqual([d(r4), u(moved)]);
    // A delete logs what passed, and nothing for what did not.
    expect(await logs(() => run(sql`DELETE FROM capture_probe WHERE id IN (${r1}, ${r2})`))).toEqual([d(r2)]);
  });

  it("rotates the epoch when a captured table is truncated, and logs nothing else", async () => {
    const before = await epoch();
    const parse = (k: unknown) => (typeof k === "string" ? (JSON.parse(k) as string[]) : (k as string[]));
    const { oid } = await one<{ oid: string }>(sql`SELECT 'public.sync_log'::regclass::oid::text AS oid`);
    expect(before.n).toBe(1);
    expect(parse(before.k)[1]).toBe(oid);
    expect(await logs(() => run(sql`TRUNCATE public.match_timelines`))).toEqual([]);
    const after = await epoch();
    expect(after.n).toBe(1);
    expect(parse(after.k)[0]).not.toBe(parse(before.k)[0]);
    expect(parse(after.k)[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(parse(after.k)[1]).toBe(oid);
    // Twice in one transaction (a cascade truncates several captured tables): still one epoch row.
    await db.transaction(async (tx) => {
      await tx.execute(sql`TRUNCATE public.capture_probe`);
      await tx.execute(sql`TRUNCATE public.match_timelines`);
    });
    const again = await epoch();
    expect(again.n).toBe(1);
    expect(parse(again.k)[0]).not.toBe(parse(after.k)[0]);
  });
});

describe("change capture on a desktop copy", () => {
  it("creates no trigger and writes no epoch when uniiverse.copy is on", async () => {
    const handle = await testDb();
    try {
      await handle.db.transaction(async (tx) => {
        await tx.execute(sql`SELECT set_config('uniiverse.copy', 'on', true)`);
        await tx.execute(sql`CREATE TABLE public.sync_log (xid xid8 DEFAULT pg_current_xact_id() NOT NULL, id bigint GENERATED ALWAYS AS IDENTITY, tbl text NOT NULL, k jsonb NOT NULL, op text NOT NULL, owner uuid, at timestamptz DEFAULT now() NOT NULL)`);
        for (const statement of captureStatements()) await tx.execute(sql.raw(statement));
      });
      const { triggers, functions, entries } = rowsOf<{ triggers: number; functions: number; entries: number }>(
        await handle.db.execute(sql`SELECT
          (SELECT count(*)::int FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid WHERE p.proname LIKE 'sync\_capture\_%') AS triggers,
          (SELECT count(*)::int FROM pg_proc WHERE proname LIKE 'sync\_capture\_%') AS functions,
          (SELECT count(*)::int FROM public.sync_log) AS entries`),
      )[0]!;
      expect({ triggers, entries }).toEqual({ triggers: 0, entries: 0 });
      // The functions are there (they take no lock and capture nothing without a trigger).
      expect(functions).toBe(captureFunctions().length);
      await handle.db.execute(sql`UPDATE players SET display_name = display_name`);
      expect(rowsOf<{ n: number }>(await handle.db.execute(sql`SELECT count(*)::int AS n FROM public.sync_log`))[0]!.n).toBe(0);
    } finally {
      await handle.close();
    }
  });
});
