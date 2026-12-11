import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { recording, testDb } from "./helpers";
import type { DbHandle } from "@/server/db/create";
import { sql } from "drizzle-orm";
import { players, teams, users } from "@/server/db/schema";
import { ledgerState, runMigrations } from "@/server/db/migrator";
import { EMBEDDED_MIGRATIONS, type EmbeddedMigration } from "@/server/db/migrations.generated";
import { createDb } from "@/server/db/create";
import { hashPassword } from "@/server/auth/password";
import { authenticate } from "@/server/repositories/users";
import { listOwnerAccounts, recoverOwnerAccount } from "@/server/auth/recovery";

let handle: DbHandle;

beforeAll(async () => {
  handle = await testDb();
});

afterAll(async () => {
  await handle.close();
});

describe("database migrations", () => {
  it("applies the schema and is idempotent", async () => {
    const again = await runMigrations(handle.db, { useAdvisoryLock: false });
    expect(again.applied).toEqual([]);
  });

  it("runs the single-transaction, advisory-locked path used on Postgres without re-applying anything", async () => {
    const again = await runMigrations(handle.db, { useAdvisoryLock: true });
    expect(again.applied).toEqual([]);
  });

  it("stores and reads a team and a player", async () => {
    const [team] = await handle.db.insert(teams).values({ name: "UNIIVERSE" }).returning();
    expect(team?.primaryPoolLimit).toBe(6);
    const [player] = await handle.db
      .insert(players)
      .values({ teamId: team!.id, displayName: "Alpha", primaryRole: "TOP", secondaryRole: "MID", group: "main" })
      .returning();
    const found = await handle.db.select().from(players).where(eq(players.id, player!.id));
    expect(found[0]?.displayName).toBe("Alpha");
    expect(found[0]?.secondaryRole).toBe("MID");
  });

  it("upgrades a database from before usernames and series, keeps the owner and drops email", async () => {
    // Replay the production history: the first two migrations, an owner account with an email
    // and no username, a team with the old two-champion secondary limit; then migrate to the
    // current schema (usernames and series in 0002, email removed in 0003).
    const fresh = await createDb({ mode: "pglite-memory", migrate: false });
    const db = fresh.db;
    const [m0, m1] = EMBEDDED_MIGRATIONS;
    await db.execute(sql`CREATE TABLE IF NOT EXISTS uniiverse_migrations (tag text PRIMARY KEY, hash text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    for (const m of [m0!, m1!]) {
      for (const statement of m.statements) await db.execute(sql.raw(statement));
      await db.execute(sql`INSERT INTO uniiverse_migrations (tag, hash) VALUES (${m.tag}, ${m.hash})`);
    }
    await db.execute(sql`INSERT INTO teams (name, primary_pool_limit, secondary_pool_limit) VALUES ('UNIIVERSE', 6, 2)`);
    const ownerHash = await hashPassword("owner-password-1");
    await db.execute(sql`INSERT INTO users (email, display_name, password_hash, role) VALUES ('owner@example.com', 'Ascend', ${ownerHash}, 'owner')`);
    await db.execute(sql`INSERT INTO users (email, display_name, password_hash, role) VALUES ('other@example.com', 'ascend', 'scrypt$1$a$b', 'player')`);
    await db.execute(sql`INSERT INTO users (email, display_name, password_hash, role) VALUES ('blank@example.com', '', 'scrypt$1$a$b', 'player')`);

    const result = await runMigrations(db, { useAdvisoryLock: false });
    expect(result.applied).toEqual(["0002_accounts_series", "0003_regions_no_email", "0004_indexes", "0005_ranked_journal_scouting_bands", "0006_permissions_onboarding", "0007_auth_activation_ownership", "0008_password_signin", "0009_separate_admin_account", "0010_season_history_pro_patches", "0011_ranked_5s_mode", "0012_permissions_avatars", "0013_brand_assets", "0014_access_levels", "0015_brand_upload_chunks", "0016_phase5_profiles", "0017_phase6_identity", "0018_phase6_accounts", "0019_phase6_backgrounds", "0020_phase6_access_groups", "0021_p7_draft_side", "0022_p7_ranked_ban_recount", "0023_p7_blocks", "0024_p7_unset_primary_role", "0025_p7_skin_kinds", "0026_p7_match_details", "0027_p9_block_featured_champion", "0028_p9_match_timelines", "0029_p10_team_access", "0030_p11_rank_queue", "0031_p11_retire_other_coach", "0032_p13_card_studio", "0033_p15_match_summary", "0034_r6_match_links", "0035_r8_rank_snapshots", "0036_matchups_frames", "0037_account_order", "0038_blocks_completion_rules", "0039_patterns_notes", "0040_public_profiles", "0041_lineup_substitutes", "0042_retire_trends_capability", "0043_audit_events", "0044_row_level_security", "0045_keep_product_name", "0046_auth_failures", "0047_db_egress_daily", "0048_last_known_ranks", "0049_social_links", "0050_clash_scouts", "0051_public_site_copy", "0052_data_api_grants", "0053_administrator_access", "0054_web_vitals", "0055_restore_ascend_owner", "0056_privacy_erasures", "0057_participant_ranks", "0058_match_details_puuids", "0059_ranked_development", "0060_match_timeline_events", "0061_social_links_public", "0062_retire_meta_trends_tables", "0063_retire_draft_tables", "0064_retire_clash_scouts", "0065_rank_confirmations", "0067_match_prep", "0068_retire_meta_trends_rest", "0069_match_details_champions", "0070_match_multikills", "0071_matchup_notes", "0072_high_elo", "0073_global_builds", "0074_retire_high_elo", "0075_global_builds_rank_groups", "0076_retire_match_prep", "0077_desktop_sessions"]);
    const rows = await db.select({ username: users.username, role: users.role, playerId: users.playerId, passwordHash: users.passwordHash }).from(users).orderBy(users.username);
    // Usernames come from the display name (unique case-insensitively), then the email's local part.
    expect(rows.map((r) => r.username).sort()).toEqual(["Ascend", "ascend-2", "blank"]);
    // The owner account survives with its password hash; the email column is gone for good.
    expect(rows.find((r) => r.role === "owner")).toMatchObject({ username: "Ascend", playerId: null, passwordHash: ownerHash });
    // The lockout case: the owner's login is now the former display name (any case) with the
    // old password; the email is not a login any more. Recovery shows that username and can
    // rename it while keeping the password, without creating a second owner.
    expect((await authenticate(db, "ascend", "owner-password-1"))?.role).toBe("owner");
    expect(await authenticate(db, "owner@example.com", "owner-password-1")).toBeNull();
    const owners = await listOwnerAccounts(db);
    expect(owners.map((o) => o.username)).toEqual(["Ascend"]);
    const ownerId = owners[0]!.id;
    const recovered = await recoverOwnerAccount(db, { ownerId, username: "AscendMCMXCIX" });
    expect(recovered.role).toBe("owner");
    expect(recovered.playerId).toBeNull(); // login works without a player profile; /me asks for it afterwards
    expect((await authenticate(db, "AscendMCMXCIX", "owner-password-1"))?.id).toBe(ownerId);
    expect((await listOwnerAccounts(db)).length).toBe(1);
    const columns = await db.execute(sql`SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'users'`);
    const names = ((columns as unknown as { rows?: Array<{ column_name: string }> }).rows ?? (columns as unknown as Array<{ column_name: string }>)).map((c) => c.column_name);
    expect(names).toContain("username");
    expect(names).not.toContain("email");
    const inviteColumns = await db.execute(sql`SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'invites'`);
    expect(((inviteColumns as unknown as { rows?: Array<{ column_name: string }> }).rows ?? (inviteColumns as unknown as Array<{ column_name: string }>)).map((c) => c.column_name)).not.toContain("email");
    // Regions: 0003's provenance tables went with the rest of Meta & Trends (0068), and old Riot
    // accounts keep working with the new columns' defaults.
    const left = await db.execute(sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('region_status', 'stat_region_periods')`);
    expect((left as unknown as { rows?: unknown[] }).rows ?? (left as unknown as unknown[])).toEqual([]);
    const [team] = await db.select().from(teams);
    expect(team?.secondaryPoolLimit).toBe(3);
    // The new tables and columns exist and the legacy account can still be looked up.
    await db.execute(sql`SELECT id, token_hash FROM sessions`);
    await expect(db.execute(sql`INSERT INTO users (username, display_name, role) VALUES ('ASCENDMCMXCIX', 'dup', 'player')`)).rejects.toThrow();
    await fresh.close();
  });

  it("retire_meta_trends_tables drops the 12 retired Meta & Trends tables and nothing else", async () => {
    const fresh = await createDb({ mode: "pglite-memory", migrate: false });
    const db = fresh.db;
    const rows = (r: unknown) => ((r as { rows?: Array<Record<string, unknown>> }).rows ?? (r as Array<Record<string, unknown>>));
    const tables = async () => rows(await db.execute(sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`)).map((r) => String(r.tablename));
    const drop = EMBEDDED_MIGRATIONS.find((m) => m.tag.endsWith("_retire_meta_trends_tables"))!;
    const retired = ["champion_ban_stats", "champion_matchups", "champion_role_stats", "champion_synergies", "match_fetch_queue", "pro_game_bans", "pro_game_picks", "pro_games", "pro_pick_slot_stats", "ranked_bans", "ranked_matches", "ranked_participants"];
    try {
      await db.execute(sql`CREATE TABLE IF NOT EXISTS uniiverse_migrations (tag text PRIMARY KEY, hash text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
      // One transaction per migration (0022 locks a table, which needs one).
      for (const m of EMBEDDED_MIGRATIONS.filter((m) => m.tag < drop.tag)) {
        await db.transaction(async (tx) => {
          for (const statement of m.statements) await tx.execute(sql.raw(statement));
          await tx.execute(sql`INSERT INTO uniiverse_migrations (tag, hash) VALUES (${m.tag}, ${m.hash})`);
        });
      }
      // Later migrations (the Draft drop) have their own test: marked applied here.
      for (const m of EMBEDDED_MIGRATIONS.filter((m) => m.tag > drop.tag)) await db.execute(sql`INSERT INTO uniiverse_migrations (tag, hash) VALUES (${m.tag}, ${m.hash})`);
      await db.execute(sql`INSERT INTO pro_games (id, provider, patch) VALUES ('lp:1', 'leaguepedia', '16.20')`);
      await db.execute(sql`INSERT INTO tracked_summoners (puuid, platform, tier) VALUES ('p1', 'oc1', 'MASTER')`);
      const before = await tables();
      expect(before).toEqual(expect.arrayContaining(retired));
      expect((await runMigrations(db, { useAdvisoryLock: false })).applied).toEqual([drop.tag]);
      const after = await tables();
      expect(before.filter((t) => !after.includes(t))).toEqual(retired);
      expect(after).toEqual(expect.arrayContaining(["tracked_summoners", "region_status", "champion_change_points", "stat_periods", "users", "match_details", "last_known_ranks"]));
      // tracked_summoners keeps its rows.
      expect(rows(await db.execute(sql`SELECT puuid FROM tracked_summoners`))).toEqual([{ puuid: "p1" }]);
    } finally {
      await fresh.close();
    }
  });

  it("retire_meta_trends_rest drops what Meta & Trends left and the ranks of players no stored game names, and nothing else", async () => {
    const fresh = await createDb({ mode: "pglite-memory", migrate: false });
    const db = fresh.db;
    const rows = (r: unknown) => ((r as { rows?: Array<Record<string, unknown>> }).rows ?? (r as Array<Record<string, unknown>>));
    const tables = async () => rows(await db.execute(sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`)).map((r) => String(r.tablename));
    const drop = EMBEDDED_MIGRATIONS.find((m) => m.tag.endsWith("_retire_meta_trends_rest"))!;
    const retired = ["champion_change_points", "region_status", "stat_periods", "stat_rank_periods", "stat_region_periods", "tracked_summoners"];
    try {
      await db.execute(sql`CREATE TABLE IF NOT EXISTS uniiverse_migrations (tag text PRIMARY KEY, hash text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
      for (const m of EMBEDDED_MIGRATIONS.filter((m) => m.tag < drop.tag)) {
        await db.transaction(async (tx) => {
          for (const statement of m.statements) await tx.execute(sql.raw(statement));
          await tx.execute(sql`INSERT INTO uniiverse_migrations (tag, hash) VALUES (${m.tag}, ${m.hash})`);
        });
      }
      await db.execute(sql`INSERT INTO champions (id, key, name, image_full, first_seen_version, last_seen_version) VALUES ('Ahri', 103, 'Ahri', 'Ahri.png', '16.1.1', '16.20.1')`);
      await db.execute(sql`INSERT INTO champion_change_points (champion_id, patch) VALUES ('Ahri', '16.20')`);
      await db.execute(sql`INSERT INTO tracked_summoners (puuid, platform, tier) VALUES ('ladder-only', 'oc1', 'MASTER'), ('in-game-ladder', 'kr', 'DIAMOND')`);
      await db.execute(sql`INSERT INTO region_status (platform) VALUES ('oc1')`);
      await db.execute(sql`INSERT INTO stat_periods (patch, source) VALUES ('16.20', 'ranked')`);
      await db.execute(sql`INSERT INTO stat_region_periods (patch, source, platform) VALUES ('16.20', 'ranked', 'oc1')`);
      await db.execute(sql`INSERT INTO stat_rank_periods (patch, source, tier_band) VALUES ('16.20', 'ranked', 'MASTER')`);
      // One stored game names two players; the other ranks belong to nobody in a stored game.
      const players = JSON.stringify([{ puuid: "in-game-lookup" }, { puuid: "in-game-ladder" }]);
      await db.execute(sql`INSERT INTO match_details (match_id, game_creation, game_duration, teams, participants) VALUES ('OC1_1', 1, 1800, '[]'::jsonb, ${players}::jsonb)`);
      const rank = (puuid: string, source: string) => db.execute(sql`INSERT INTO last_known_ranks (puuid, tier, observed_at, source) VALUES (${puuid}, 'GOLD', now(), ${source})`);
      await rank("in-game-lookup", "match lookup");
      await rank("in-game-ladder", "ranked ladder");
      await rank("ladder-only", "ranked ladder");
      await rank("scouted-only", "draft scouting");
      await rank("lookup-game-gone", "match lookup");
      const before = await tables();
      expect(before).toEqual(expect.arrayContaining(retired));

      // (0069, applied with it, adds an index only; 0070 the players' multikill counters, from the stored record, which has none; 0071 Matchup Intel's reviewed notes; 0072 the high-elo tables, empty, which 0074 drops again; 0073 the global builds' five tables, empty; 0075 their rank groups; 0076 drops 0067's account_match_prep; 0077 adds the ended desktop sessions' notes and the certification account's window.)
      expect((await runMigrations(db, { useAdvisoryLock: false })).applied).toEqual([drop.tag, "0069_match_details_champions", "0070_match_multikills", "0071_matchup_notes", "0072_high_elo", "0073_global_builds", "0074_retire_high_elo", "0075_global_builds_rank_groups", "0076_retire_match_prep", "0077_desktop_sessions"]);
      const after = await tables();
      expect(before.filter((t) => !after.includes(t))).toEqual([...retired, "account_match_prep"].sort());
      expect(after).toEqual([...before.filter((t) => !retired.includes(t) && t !== "account_match_prep"), "certification_windows", "ended_desktop_sessions", "global_build_cursors", "global_build_names", "global_build_population", "global_build_totals", "global_builds", "match_multikills", "matchup_notes"].sort());
      expect(rows(await db.execute(sql`SELECT count(*)::int AS n FROM match_multikills`))).toEqual([{ n: 0 }]);
      expect(rows(await db.execute(sql`SELECT typname FROM pg_type WHERE typname = 'stat_source'`))).toEqual([]);
      // Kept: the champions (the change points referenced them), the stored game, and the ranks of the two players in it.
      expect(rows(await db.execute(sql`SELECT id FROM champions`))).toEqual([{ id: "Ahri" }]);
      expect(rows(await db.execute(sql`SELECT match_id FROM match_details`))).toEqual([{ match_id: "OC1_1" }]);
      expect(rows(await db.execute(sql`SELECT puuid, source FROM last_known_ranks ORDER BY puuid`))).toEqual([
        { puuid: "in-game-ladder", source: "ranked ladder" },
        { puuid: "in-game-lookup", source: "match lookup" },
      ]);
      // Once applied, it never runs again.
      expect((await runMigrations(db, { useAdvisoryLock: false })).applied).toEqual([]);
    } finally {
      await fresh.close();
    }
  });

  it("retire_draft_tables drops the Draft tables, their two columns and their enum types, and nothing else", async () => {
    const fresh = await createDb({ mode: "pglite-memory", migrate: false });
    const db = fresh.db;
    const rows = (r: unknown) => ((r as { rows?: Array<Record<string, unknown>> }).rows ?? (r as Array<Record<string, unknown>>));
    const names = async (q: ReturnType<typeof sql>) => rows(await db.execute(q)).map((r) => String(r.name));
    const tables = () => names(sql`SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`);
    const columns = (table: string) => names(sql`SELECT column_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ${table}`);
    const enums = () => names(sql`SELECT t.typname AS name FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typtype = 'e' ORDER BY 1`);
    const count = async (table: string) => Number(rows(await db.execute(sql.raw(`SELECT count(*)::int AS n FROM ${table}`)))[0]!.n);
    const drop = EMBEDDED_MIGRATIONS.find((m) => m.tag.endsWith("_retire_draft_tables"))!;
    const retired = ["draft_actions", "draft_enemy_scouting", "draft_presence", "draft_role_swaps", "drafts", "matches", "opponent_players", "opponent_teams", "series"];
    const retiredEnums = ["action_type", "competition_mode", "draft_status", "match_result", "scouting_confidence", "series_status"];
    try {
      await db.execute(sql`CREATE TABLE IF NOT EXISTS uniiverse_migrations (tag text PRIMARY KEY, hash text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
      for (const m of EMBEDDED_MIGRATIONS.filter((m) => m.tag < drop.tag)) {
        await db.transaction(async (tx) => {
          for (const statement of m.statements) await tx.execute(sql.raw(statement));
          await tx.execute(sql`INSERT INTO uniiverse_migrations (tag, hash) VALUES (${m.tag}, ${m.hash})`);
        });
      }
      // A row in everything the migration drops, and rows next to it that must stay.
      const id = async (q: ReturnType<typeof sql>) => String(rows(await db.execute(q))[0]!.id);
      const team = await id(sql`INSERT INTO teams (name, engine_config) VALUES ('Team', '{"weights":{"meta":1}}'::jsonb) RETURNING id`);
      const player = await id(sql`INSERT INTO players (team_id, display_name) VALUES (${team}, 'Kept') RETURNING id`);
      const series = await id(sql`INSERT INTO series (team_id, best_of) VALUES (${team}, 3) RETURNING id`);
      const draft = await id(sql`INSERT INTO drafts (team_id, side, patch, series_id, lineup_snapshot, initial_assignments, current_assignments) VALUES (${team}, 'blue', '16.19', ${series}, '[]'::jsonb, '{}'::jsonb, '{}'::jsonb) RETURNING id`);
      await db.execute(sql`INSERT INTO draft_actions (draft_id, sequence_index, type, side) VALUES (${draft}, 0, 'ban', 'blue')`);
      await db.execute(sql`INSERT INTO draft_role_swaps (draft_id, after_sequence_index, assignments) VALUES (${draft}, 0, '{}'::jsonb)`);
      await db.execute(sql`INSERT INTO draft_presence (draft_id, client_id) VALUES (${draft}, 'c1')`);
      await db.execute(sql`INSERT INTO draft_enemy_scouting (draft_id, role, riot_id) VALUES (${draft}, 'TOP', 'Someone#OCE')`);
      const opponents = await id(sql`INSERT INTO opponent_teams (team_id, name) VALUES (${team}, 'Them') RETURNING id`);
      const opponent = await id(sql`INSERT INTO opponent_players (opponent_team_id, label) VALUES (${opponents}, 'Top') RETURNING id`);
      await db.execute(sql`INSERT INTO matches (team_id, draft_id, patch, side, lineup_snapshot, final_assignments, opponent_team_id, series_id) VALUES (${team}, ${draft}, '16.19', 'blue', '[]'::jsonb, '{}'::jsonb, ${opponents}, ${series})`);
      await db.execute(sql`INSERT INTO riot_accounts (owner_type, player_id, game_name, tag_line, platform, puuid) VALUES ('player', ${player}, 'Kept', 'OCE', 'oc1', 'kept-puuid')`);
      await db.execute(sql`INSERT INTO riot_accounts (owner_type, opponent_player_id, game_name, tag_line, platform) VALUES ('opponent', ${opponent}, 'Scouted', 'OCE', 'oc1')`);
      await db.execute(sql`INSERT INTO team_bookmarks (team_id, riot_match_id) VALUES (${team}, 'OC1_1')`);
      await db.execute(sql`INSERT INTO last_known_ranks (puuid, tier, division, observed_at, source) VALUES ('seen', 'GOLD', 'I', now(), 'draft scouting')`);
      const before = await tables();
      expect(before).toEqual(expect.arrayContaining(retired));
      expect(await enums()).toEqual(expect.arrayContaining(retiredEnums));

      // Later migrations (a later drop) have their own tests: marked applied here.
      for (const m of EMBEDDED_MIGRATIONS.filter((m) => m.tag > drop.tag)) await db.execute(sql`INSERT INTO uniiverse_migrations (tag, hash) VALUES (${m.tag}, ${m.hash})`);
      expect((await runMigrations(db, { useAdvisoryLock: false })).applied).toEqual([drop.tag]);
      const after = await tables();
      expect(before.filter((t) => !after.includes(t))).toEqual(retired);
      expect(await columns("riot_accounts")).not.toContain("opponent_player_id");
      expect(await columns("teams")).not.toContain("engine_config");
      const left = await enums();
      expect(left.filter((t) => retiredEnums.includes(t))).toEqual([]);
      expect(left).toEqual(expect.arrayContaining(["account_owner", "role", "side"]));
      // Everything else keeps its rows, the legacy opponent account included (only its link goes).
      for (const [table, n] of [["teams", 1], ["players", 1], ["riot_accounts", 2], ["team_bookmarks", 1], ["last_known_ranks", 1]] as const) expect(await count(table)).toBe(n);
    } finally {
      await fresh.close();
    }
  });

  it("0010 renames year-named pro patches to the client version and rebuilds only the pro statistics", async () => {
    const fresh = await createDb({ mode: "pglite-memory", migrate: false });
    const db = fresh.db;
    try {
      await db.execute(sql`CREATE TABLE IF NOT EXISTS uniiverse_migrations (tag text PRIMARY KEY, hash text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
      for (const m of EMBEDDED_MIGRATIONS.filter((m) => m.tag < "0010")) {
        for (const statement of m.statements) await db.execute(sql.raw(statement));
        await db.execute(sql`INSERT INTO uniiverse_migrations (tag, hash) VALUES (${m.tag}, ${m.hash})`);
      }
      await db.execute(sql`INSERT INTO pro_games (id, provider, patch, aggregated_at) VALUES ('lp:1', 'leaguepedia', '26.20', now()), ('lp:2', 'leaguepedia', '26.9', now()), ('lp:old', 'leaguepedia', '14.24', now())`);
      await db.execute(sql`INSERT INTO champion_role_stats (patch, source, tier_band, champion_id, role, games, wins) VALUES ('26.20', 'pro', 'PRO', 'Gwen', 'TOP', 10, 5), ('16.20', 'ranked', 'DIAMOND', 'Gwen', 'TOP', 40, 22)`);
      await db.execute(sql`INSERT INTO stat_periods (patch, source, games) VALUES ('26.20', 'pro', 10), ('16.20', 'ranked', 40)`);
      // A later migration drops these tables; marking it (and what follows) applied keeps them here to inspect 0010's work.
      const drop = EMBEDDED_MIGRATIONS.find((m) => m.tag.endsWith("_retire_meta_trends_tables"))!;
      for (const m of EMBEDDED_MIGRATIONS.filter((m) => m.tag >= drop.tag)) await db.execute(sql`INSERT INTO uniiverse_migrations (tag, hash) VALUES (${m.tag}, ${m.hash})`);
      expect((await runMigrations(db, { useAdvisoryLock: false })).applied).toContain("0010_season_history_pro_patches");
      const rows = (r: unknown) => ((r as { rows?: Array<Record<string, unknown>> }).rows ?? (r as Array<Record<string, unknown>>));
      const games = rows(await db.execute(sql`SELECT id, patch, aggregated_at FROM pro_games ORDER BY id`));
      expect(games.map((g) => [g.id, g.patch])).toEqual([["lp:1", "16.20"], ["lp:2", "16.9"], ["lp:old", "14.24"]]);
      expect(games.every((g) => g.aggregated_at === null)).toBe(true);
      // Derived pro rows are rebuilt by the aggregate job; ranked statistics are untouched.
      expect(rows(await db.execute(sql`SELECT source, patch FROM champion_role_stats`))).toEqual([{ source: "ranked", patch: "16.20" }]);
      expect(rows(await db.execute(sql`SELECT source FROM stat_periods`))).toEqual([{ source: "ranked" }]);
      const accountCols = rows(await db.execute(sql`SELECT column_name FROM information_schema.columns WHERE table_name = 'riot_accounts' AND column_name = 'history_backfill'`));
      expect(accountCols).toHaveLength(1);
    } finally {
      await fresh.close();
    }
  });

  it("0014 turns the existing presets into access levels without changing anyone's access", async () => {
    const fresh = await createDb({ mode: "pglite-memory", migrate: false });
    const db = fresh.db;
    await db.execute(sql`CREATE TABLE IF NOT EXISTS uniiverse_migrations (tag text PRIMARY KEY, hash text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    for (const m of EMBEDDED_MIGRATIONS.filter((m) => m.tag < "0014")) {
      for (const statement of m.statements) await db.execute(sql.raw(statement));
      await db.execute(sql`INSERT INTO uniiverse_migrations (tag, hash) VALUES (${m.tag}, ${m.hash})`);
    }
    // Before: the two 0012 presets plus one the owner made, a player on Restricted, one custom.
    await db.execute(sql`INSERT INTO permission_presets (name, description, capabilities) VALUES ('Drafters', '', '["view-team","create-draft"]'::jsonb)`);
    const restrictedId = ((await db.execute(sql`SELECT id FROM permission_presets WHERE name = 'Restricted Player'`)) as unknown as { rows: Array<{ id: string }> }).rows[0]!.id;
    await db.execute(sql`INSERT INTO users (username, display_name, role, permission_preset_id) VALUES ('onrestricted', 'R', 'player', ${restrictedId})`);
    await db.execute(sql`INSERT INTO users (username, display_name, role, custom_capabilities) VALUES ('custom', 'C', 'player', '["view-team"]'::jsonb)`);
    const result = await runMigrations(db, { useAdvisoryLock: false });
    expect(result.applied).toEqual(["0014_access_levels", "0015_brand_upload_chunks", "0016_phase5_profiles", "0017_phase6_identity", "0018_phase6_accounts", "0019_phase6_backgrounds", "0020_phase6_access_groups", "0021_p7_draft_side", "0022_p7_ranked_ban_recount", "0023_p7_blocks", "0024_p7_unset_primary_role", "0025_p7_skin_kinds", "0026_p7_match_details", "0027_p9_block_featured_champion", "0028_p9_match_timelines", "0029_p10_team_access", "0030_p11_rank_queue", "0031_p11_retire_other_coach", "0032_p13_card_studio", "0033_p15_match_summary", "0034_r6_match_links", "0035_r8_rank_snapshots", "0036_matchups_frames", "0037_account_order", "0038_blocks_completion_rules", "0039_patterns_notes", "0040_public_profiles", "0041_lineup_substitutes", "0042_retire_trends_capability", "0043_audit_events", "0044_row_level_security", "0045_keep_product_name", "0046_auth_failures", "0047_db_egress_daily", "0048_last_known_ranks", "0049_social_links", "0050_clash_scouts", "0051_public_site_copy", "0052_data_api_grants", "0053_administrator_access", "0054_web_vitals", "0055_restore_ascend_owner", "0056_privacy_erasures", "0057_participant_ranks", "0058_match_details_puuids", "0059_ranked_development", "0060_match_timeline_events", "0061_social_links_public", "0062_retire_meta_trends_tables", "0063_retire_draft_tables", "0064_retire_clash_scouts", "0065_rank_confirmations", "0067_match_prep", "0068_retire_meta_trends_rest", "0069_match_details_champions", "0070_match_multikills", "0071_matchup_notes", "0072_high_elo", "0073_global_builds", "0074_retire_high_elo", "0075_global_builds_rank_groups", "0076_retire_match_prep", "0077_desktop_sessions"]);
    const presets = ((await db.execute(sql`SELECT name, level_key, capabilities FROM permission_presets ORDER BY name`)) as unknown as { rows: Array<{ name: string; level_key: string | null; capabilities: string[] }> }).rows;
    // 0029 later renames the built-in Administrator level to Team Manager without site settings.
    expect(presets.map((p) => [p.name, p.level_key])).toEqual([
      ["Drafters", null],
      ["Restricted Player", "restricted"],
      ["Standard Player", "standard"],
      ["Team Manager", "administrator"],
    ]);
    const manager = presets.find((p) => p.name === "Team Manager")!.capabilities;
    for (const c of ["manage-users", "manage-branding", "manage-data", "manage-competition"]) expect(manager).not.toContain(c);
    expect(manager).toEqual(expect.arrayContaining(["manage-lineup", "manage-players", "manage-matches"]));
    const people = ((await db.execute(sql`SELECT username, role, permission_preset_id, custom_capabilities FROM users ORDER BY username`)) as unknown as { rows: Array<{ username: string; role: string; permission_preset_id: string | null; custom_capabilities: string[] | null }> }).rows;
    expect(people).toEqual([
      { username: "custom", role: "player", permission_preset_id: null, custom_capabilities: ["view-team"] },
      { username: "onrestricted", role: "player", permission_preset_id: restrictedId, custom_capabilities: null },
    ]);
    await fresh.close();
  });

  it("0029 keeps every profile on the team and removes only the retired Admin-page rights", async () => {
    const fresh = await createDb({ mode: "pglite-memory", migrate: false });
    const db = fresh.db;
    await db.execute(sql`CREATE TABLE IF NOT EXISTS uniiverse_migrations (tag text PRIMARY KEY, hash text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    // Applied as the migrator does (in a transaction: 0022 locks a table).
    await db.transaction(async (tx) => {
      for (const m of EMBEDDED_MIGRATIONS.filter((m) => m.tag < "0029")) {
        for (const statement of m.statements) await tx.execute(sql.raw(statement));
        await tx.execute(sql`INSERT INTO uniiverse_migrations (tag, hash) VALUES (${m.tag}, ${m.hash})`);
      }
    });
    const teamId = ((await db.execute(sql`INSERT INTO teams (name) VALUES ('T') RETURNING id`)) as unknown as { rows: Array<{ id: string }> }).rows[0]!.id;
    await db.execute(sql`INSERT INTO players (team_id, display_name, primary_role) VALUES (${teamId}, 'Old', 'MID')`);
    await db.execute(sql`INSERT INTO users (username, display_name, role, custom_capabilities, access_groups) VALUES ('mixed', 'M', 'player', '["view-team","manage-branding","manage-lineup"]'::jsonb, '["branding-manager","lineup-manager","data-manager"]'::jsonb)`);
    await db.execute(sql`INSERT INTO users (username, display_name, role, password_hash) VALUES ('boss', 'B', 'owner', 'x')`);
    await db.execute(sql`INSERT INTO permission_presets (name, description, capabilities) VALUES ('Mine', '', '["view-team","manage-data"]'::jsonb)`);
    const result = await runMigrations(db, { useAdvisoryLock: false });
    expect(result.applied[0]).toBe("0029_p10_team_access");
    const q = async <T,>(s: ReturnType<typeof sql>) => ((await db.execute(s)) as unknown as { rows: T[] }).rows;
    expect(await q(sql`SELECT team_member FROM players`)).toEqual([{ team_member: true }]);
    expect(await q(sql`SELECT username, role, custom_capabilities, access_groups FROM users ORDER BY username`)).toEqual([
      { username: "boss", role: "owner", custom_capabilities: null, access_groups: [] },
      { username: "mixed", role: "player", custom_capabilities: ["view-team", "manage-lineup"], access_groups: ["lineup-manager"] },
    ]);
    expect(await q(sql`SELECT capabilities FROM permission_presets WHERE name = 'Mine'`)).toEqual([{ capabilities: ["view-team"] }]);
    await fresh.close();
  });

  it("0035 starts rank history from the rank already stored, and adds nothing for unranked accounts", async () => {
    const fresh = await createDb({ mode: "pglite-memory", migrate: false });
    const db = fresh.db;
    await db.execute(sql`CREATE TABLE IF NOT EXISTS uniiverse_migrations (tag text PRIMARY KEY, hash text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    await db.transaction(async (tx) => {
      for (const m of EMBEDDED_MIGRATIONS.filter((m) => m.tag < "0035")) {
        for (const statement of m.statements) await tx.execute(sql.raw(statement));
        await tx.execute(sql`INSERT INTO uniiverse_migrations (tag, hash) VALUES (${m.tag}, ${m.hash})`);
      }
    });
    const q = async <T,>(s: ReturnType<typeof sql>) => ((await db.execute(s)) as unknown as { rows: T[] }).rows;
    const teamId = (await q<{ id: string }>(sql`INSERT INTO teams (name) VALUES ('T') RETURNING id`))[0]!.id;
    const playerId = (await q<{ id: string }>(sql`INSERT INTO players (team_id, display_name, primary_role) VALUES (${teamId}, 'P', 'MID') RETURNING id`))[0]!.id;
    await db.execute(sql`INSERT INTO riot_accounts (owner_type, player_id, game_name, tag_line, platform, puuid, label, tier, division, league_points, ranked_wins, ranked_losses, rank_queue, rank_updated_at)
      VALUES ('player', ${playerId}, 'Ranked', 'T', 'oc1', 'p1', 'main', 'GOLD', 'II', 40, 20, 18, 'solo', '2026-10-01T10:00:00Z'),
             ('player', ${playerId}, 'Unranked', 'T', 'oc1', 'p2', 'alt', NULL, NULL, NULL, NULL, NULL, NULL, NULL)`);
    expect((await runMigrations(db, { useAdvisoryLock: false })).applied).toEqual(["0035_r8_rank_snapshots", "0036_matchups_frames", "0037_account_order", "0038_blocks_completion_rules", "0039_patterns_notes", "0040_public_profiles", "0041_lineup_substitutes", "0042_retire_trends_capability", "0043_audit_events", "0044_row_level_security", "0045_keep_product_name", "0046_auth_failures", "0047_db_egress_daily", "0048_last_known_ranks", "0049_social_links", "0050_clash_scouts", "0051_public_site_copy", "0052_data_api_grants", "0053_administrator_access", "0054_web_vitals", "0055_restore_ascend_owner", "0056_privacy_erasures", "0057_participant_ranks", "0058_match_details_puuids", "0059_ranked_development", "0060_match_timeline_events", "0061_social_links_public", "0062_retire_meta_trends_tables", "0063_retire_draft_tables", "0064_retire_clash_scouts", "0065_rank_confirmations", "0067_match_prep", "0068_retire_meta_trends_rest", "0069_match_details_champions", "0070_match_multikills", "0071_matchup_notes", "0072_high_elo", "0073_global_builds", "0074_retire_high_elo", "0075_global_builds_rank_groups", "0076_retire_match_prep", "0077_desktop_sessions"]);
    const rows = await q<{ queue: string; tier: string; division: string; league_points: number; wins: number; losses: number; captured_at: string | Date }>(sql`SELECT queue, tier, division, league_points, wins, losses, captured_at FROM rank_snapshots`);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ queue: "solo", tier: "GOLD", division: "II", league_points: 40, wins: 20, losses: 18 });
    expect(new Date(rows[0]!.captured_at).toISOString()).toBe("2026-10-01T10:00:00.000Z");
    await fresh.close();
  });

  it("0031 retires Other Players and the Coach role without deleting anyone, and keeps them retired", async () => {
    const fresh = await createDb({ mode: "pglite-memory", migrate: false });
    const db = fresh.db;
    await db.execute(sql`CREATE TABLE IF NOT EXISTS uniiverse_migrations (tag text PRIMARY KEY, hash text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    await db.transaction(async (tx) => {
      for (const m of EMBEDDED_MIGRATIONS.filter((m) => m.tag < "0031")) {
        for (const statement of m.statements) await tx.execute(sql.raw(statement));
        await tx.execute(sql`INSERT INTO uniiverse_migrations (tag, hash) VALUES (${m.tag}, ${m.hash})`);
      }
    });
    const q = async <T,>(s: ReturnType<typeof sql>) => ((await db.execute(s)) as unknown as { rows: T[] }).rows;
    const teamId = (await q<{ id: string }>(sql`INSERT INTO teams (name) VALUES ('T') RETURNING id`))[0]!.id;
    await db.execute(sql`INSERT INTO players (team_id, display_name, primary_role, "group", notes) VALUES (${teamId}, 'Main', 'MID', 'main', ''), (${teamId}, 'Sub', 'TOP', 'other', 'flex top')`);
    await db.execute(sql`UPDATE players SET team_member = false WHERE display_name = 'Sub'`);
    await db.execute(sql`INSERT INTO users (username, display_name, role, password_hash) VALUES ('boss', 'B', 'owner', 'x'), ('kim', 'K', 'coach', 'y'), ('pat', 'P', 'player', 'z')`);
    const result = await runMigrations(db, { useAdvisoryLock: false });
    expect(result.applied).toEqual(["0031_p11_retire_other_coach", "0032_p13_card_studio", "0033_p15_match_summary", "0034_r6_match_links", "0035_r8_rank_snapshots", "0036_matchups_frames", "0037_account_order", "0038_blocks_completion_rules", "0039_patterns_notes", "0040_public_profiles", "0041_lineup_substitutes", "0042_retire_trends_capability", "0043_audit_events", "0044_row_level_security", "0045_keep_product_name", "0046_auth_failures", "0047_db_egress_daily", "0048_last_known_ranks", "0049_social_links", "0050_clash_scouts", "0051_public_site_copy", "0052_data_api_grants", "0053_administrator_access", "0054_web_vitals", "0055_restore_ascend_owner", "0056_privacy_erasures", "0057_participant_ranks", "0058_match_details_puuids", "0059_ranked_development", "0060_match_timeline_events", "0061_social_links_public", "0062_retire_meta_trends_tables", "0063_retire_draft_tables", "0064_retire_clash_scouts", "0065_rank_confirmations", "0067_match_prep", "0068_retire_meta_trends_rest", "0069_match_details_champions", "0070_match_multikills", "0071_matchup_notes", "0072_high_elo", "0073_global_builds", "0074_retire_high_elo", "0075_global_builds_rank_groups", "0076_retire_match_prep", "0077_desktop_sessions"]);
    // Everyone is still there with their data: the former substitute keeps its notes and its own team membership.
    expect(await q(sql`SELECT display_name, "group", team_member, notes FROM players ORDER BY display_name`)).toEqual([
      { display_name: "Main", group: "main", team_member: true, notes: "" },
      { display_name: "Sub", group: "main", team_member: false, notes: "flex top" },
    ]);
    // The coach account becomes an ordinary player with its password untouched; the Owner is unchanged.
    expect(await q(sql`SELECT username, role, password_hash FROM users ORDER BY username`)).toEqual([
      { username: "boss", role: "owner", password_hash: "x" },
      { username: "kim", role: "player", password_hash: "y" },
      { username: "pat", role: "player", password_hash: "z" },
    ]);
    // Neither value can come back.
    await expect(db.execute(sql`UPDATE players SET "group" = 'other' WHERE display_name = 'Main'`)).rejects.toThrow();
    await expect(db.execute(sql`INSERT INTO users (username, display_name, role) VALUES ('newcoach', 'N', 'coach')`)).rejects.toThrow();
    await fresh.close();
  });

  it("retire_clash_scouts drops the two retired Clash Scout tables, saved scouts and all, and nothing else", async () => {
    const fresh = await createDb({ mode: "pglite-memory", migrate: false });
    const db = fresh.db;
    const rows = (r: unknown) => (r as { rows?: Array<Record<string, unknown>> }).rows ?? (r as Array<Record<string, unknown>>);
    const tables = async () => rows(await db.execute(sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`)).map((r) => String(r.tablename));
    const count = async (table: string) => Number(rows(await db.execute(sql`SELECT count(*) AS n FROM ${sql.identifier(table)}`))[0]!.n);
    const drop = EMBEDDED_MIGRATIONS.find((m) => m.tag.endsWith("_retire_clash_scouts"))!;
    try {
      await db.execute(sql`CREATE TABLE IF NOT EXISTS uniiverse_migrations (tag text PRIMARY KEY, hash text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
      // One transaction per migration.
      for (const m of EMBEDDED_MIGRATIONS.filter((m) => m.tag < drop.tag)) {
        await db.transaction(async (tx) => {
          for (const statement of m.statements) await tx.execute(sql.raw(statement));
          await tx.execute(sql`INSERT INTO uniiverse_migrations (tag, hash) VALUES (${m.tag}, ${m.hash})`);
        });
      }
      // As production holds them: a team, a member, a saved scout and its verified account.
      const teamId = String(rows(await db.execute(sql`INSERT INTO teams (name) VALUES ('T') RETURNING id`))[0]!.id);
      const userId = String(rows(await db.execute(sql`INSERT INTO users (username, display_name, role, password_hash) VALUES ('boss', 'B', 'owner', 'x') RETURNING id`))[0]!.id);
      const scoutId = String(rows(await db.execute(sql`INSERT INTO clash_scouts (team_id, opponent_name, platform, content, created_by, updated_by) VALUES (${teamId}, 'Rivals', 'oc1', '{"players": []}'::jsonb, ${userId}, ${userId}) RETURNING id`))[0]!.id);
      await db.execute(sql`INSERT INTO clash_scout_accounts (scout_id, team_id, slot, puuid) VALUES (${scoutId}, ${teamId}, 0, 'puuid-1')`);
      const before = await tables();
      expect(before).toEqual(expect.arrayContaining(["clash_scouts", "clash_scout_accounts"]));

      // The next drop (what Meta & Trends left) has its own test: marked applied here.
      const next = EMBEDDED_MIGRATIONS.find((m) => m.tag.endsWith("_retire_meta_trends_rest"))!;
      await db.execute(sql`INSERT INTO uniiverse_migrations (tag, hash) VALUES (${next.tag}, ${next.hash})`);

      expect((await runMigrations(db, { useAdvisoryLock: false })).applied).toEqual([drop.tag, "0065_rank_confirmations", "0067_match_prep", "0069_match_details_champions", "0070_match_multikills", "0071_matchup_notes", "0072_high_elo", "0073_global_builds", "0074_retire_high_elo", "0075_global_builds_rank_groups", "0076_retire_match_prep", "0077_desktop_sessions"]);
      // (0067, applied with it, adds Matchup Intel's two evidence tables, of which 0076 drops account_match_prep again; 0069 an index only; 0070 the players' multikill counters; 0071 the reviewed notes; 0072 the three high-elo tables, which 0074 drops again; 0073 the five global builds tables; 0075 their rank groups; 0077 the ended desktop sessions' notes and the certification account's window.)
      expect(await tables()).toEqual([...before.filter((t) => t !== "clash_scouts" && t !== "clash_scout_accounts"), "certification_windows", "ended_desktop_sessions", "global_build_cursors", "global_build_names", "global_build_population", "global_build_totals", "global_builds", "match_multikills", "matchup_notes", "static_digests"].sort());
      // Their indexes went with them; the team and the account that saved the scout stay.
      expect(rows(await db.execute(sql`SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname LIKE 'clash_scout%'`))).toEqual([]);
      expect(await count("teams")).toBe(1);
      expect(await count("users")).toBe(1);
      // Once applied, it never runs again.
      expect((await runMigrations(db, { useAdvisoryLock: false })).applied).toEqual([]);
    } finally {
      await fresh.close();
    }
  });
});

/*
  The migrator's transactions, on this run's engine: PGlite by default, PostgreSQL with
  TEST_DATABASE_URL (CI's database job runs 16). The branch without the lock serves embedded PGlite
  (the web's demo and test databases, the desktop's copy) and a caller's own transaction
  (tests/db/data-api-grants.test.ts): every pending migration with its ledger row in one
  transaction, none at all when the ledger lists every one, and the ledger read only once
  to_regclass finds it. Synthetic migrations after the embedded ones.
*/
describe("the migrator's transactions", () => {
  type Database = DbHandle["db"];
  const probe = (idx: number, tag: string, statements: string[]): EmbeddedMigration => ({ idx, tag, hash: `sha-${tag}`, statements });
  const rows = (r: unknown) => (r as { rows?: Array<Record<string, unknown>> }).rows ?? (r as Array<Record<string, unknown>>);
  const ledger = async (db: Database) => rows(await db.execute(sql`SELECT tag, hash FROM uniiverse_migrations ORDER BY tag`)).map((r) => ({ tag: String(r.tag), hash: String(r.hash) }));
  const columns = async (db: Database, table: string) => rows(await db.execute(sql`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ${table} ORDER BY ordinal_position`)).map((r) => String(r.column_name));
  const sqlState = (err: unknown) => (err as { cause?: { code?: string } } | null)?.cause?.code ?? (err as { code?: string } | null)?.code;
  const READ_LEDGER = "SELECT to_regclass('uniiverse_migrations') IS NOT NULL AS present";
  const CREATE_LEDGER = expect.stringMatching(/^CREATE TABLE IF NOT EXISTS uniiverse_migrations \(/);
  const RECORD = "INSERT INTO uniiverse_migrations (tag, hash) VALUES ($1, $2)";

  it.each([false, true])("applies none of a failing batch (useAdvisoryLock %s): no column, no ledger row, the SQLSTATE kept", async (useAdvisoryLock) => {
    const fresh = await testDb();
    try {
      const before = await ledger(fresh.db);
      const reported: string[] = [];
      const batch = [
        ...EMBEDDED_MIGRATIONS,
        probe(1001, "9001_probe_column", ["ALTER TABLE teams ADD COLUMN migrate_probe text"]),
        probe(1002, "9002_probe_again", ["ALTER TABLE teams ADD COLUMN migrate_probe text"]),
      ];
      const failure = await runMigrations(fresh.db, { useAdvisoryLock, onMigration: (tag) => reported.push(tag) }, batch).then(
        () => null,
        (err: unknown) => err,
      );
      // duplicate_column: the second migration saw the first one's column, in the same transaction.
      expect(sqlState(failure)).toBe("42701");
      // The last tag reported names the migration that failed.
      expect(reported).toEqual(["9001_probe_column", "9002_probe_again"]);
      expect(await columns(fresh.db, "teams")).not.toContain("migrate_probe");
      expect(await ledger(fresh.db)).toEqual(before);
    } finally {
      await fresh.close();
    }
  });

  it("opens no transaction when nothing is pending: a to_regclass read and a ledger read, no BEGIN", async () => {
    const { db, statements } = recording(handle.db);
    const reported: string[] = [];
    expect((await runMigrations(db, { useAdvisoryLock: false, onMigration: (tag) => reported.push(tag) })).applied).toEqual([]);
    expect(statements).toEqual([READ_LEDGER, "SELECT tag FROM uniiverse_migrations"]);
    expect(reported).toEqual([]);
  });

  it.each([false, true])("leaves the ledger on an empty database even with nothing to apply (useAdvisoryLock %s)", async (useAdvisoryLock) => {
    const empty = await testDb({ migrate: false });
    try {
      expect((await runMigrations(empty.db, { useAdvisoryLock }, [])).applied).toEqual([]);
      // Created, and empty: a run that succeeds always leaves the ledger, in both branches.
      expect(await ledger(empty.db)).toEqual([]);
    } finally {
      await empty.close();
    }
  });

  it("reads a missing ledger without an error inside a caller's transaction, which still commits", async () => {
    const empty = await testDb({ migrate: false });
    try {
      const { db, statements } = recording(empty.db);
      const batch = [probe(1, "9001_probe_table", ["CREATE TABLE migrate_probe (id integer PRIMARY KEY)"]), probe(2, "9002_probe_column", ["ALTER TABLE migrate_probe ADD COLUMN note text"])];
      const reported: string[] = [];
      const applied = await db.transaction(async (tx) => {
        const { applied } = await runMigrations(tx, { useAdvisoryLock: false, onMigration: (tag) => reported.push(tag) }, batch);
        // The caller's transaction goes on: reading the absent ledger aborted nothing.
        await tx.execute(sql`INSERT INTO migrate_probe (id, note) VALUES (1, 'kept')`);
        return applied;
      });
      expect(applied).toEqual(["9001_probe_table", "9002_probe_column"]);
      expect(reported).toEqual(applied);
      // Read through to_regclass, never by selecting from the missing table; the batch in one savepoint.
      expect(statements).toEqual([
        "BEGIN",
        READ_LEDGER,
        "SAVEPOINT",
        CREATE_LEDGER,
        "SELECT tag FROM uniiverse_migrations",
        "CREATE TABLE migrate_probe (id integer PRIMARY KEY)",
        RECORD,
        "ALTER TABLE migrate_probe ADD COLUMN note text",
        RECORD,
        "INSERT INTO migrate_probe (id, note) VALUES (1, 'kept')",
      ]);
      // Committed: the ledger, the migrations' table and the caller's own row.
      expect(await ledger(empty.db)).toEqual(batch.map((m) => ({ tag: m.tag, hash: m.hash })));
      expect(rows(await empty.db.execute(sql`SELECT id, note FROM migrate_probe`))).toEqual([{ id: 1, note: "kept" }]);
    } finally {
      await empty.close();
    }
  });

  it("applies migrations that land after a later-numbered one (out of order), in journal order, in one transaction", async () => {
    const fresh = await testDb();
    try {
      // 9067 merged first and ran; 9066, held back, lands after it in the journal, and 9065, which
      // renames 9066's column, after that: lower numbers both, and neither is skipped.
      const later = probe(1000, "9067_probe_later", ["CREATE TABLE migrate_probe (id integer)"]);
      const held = probe(1001, "9066_probe_held", ["ALTER TABLE migrate_probe ADD COLUMN held text"]);
      const fix = probe(1002, "9065_probe_fix", ["ALTER TABLE migrate_probe RENAME COLUMN held TO held_fixed"]);
      expect((await runMigrations(fresh.db, { useAdvisoryLock: false }, [...EMBEDDED_MIGRATIONS, later])).applied).toEqual([later.tag]);
      const journal = [...EMBEDDED_MIGRATIONS, later, held, fix];
      // The same answer as ledgerState, which the desktop's opening check is to use: journal order, never tag order.
      const state = ledgerState(await ledger(fresh.db), journal);
      expect(state).toEqual({ pending: [held.tag, fix.tag], unknown: [], changed: [] });
      const { db, statements } = recording(fresh.db);
      expect((await runMigrations(db, { useAdvisoryLock: false }, journal)).applied).toEqual(state.pending);
      expect(statements.filter((s) => s === "BEGIN" || s === "SAVEPOINT")).toEqual(["BEGIN"]);
      expect(await columns(fresh.db, "migrate_probe")).toEqual(["id", "held_fixed"]);
      expect(ledgerState(await ledger(fresh.db), journal)).toEqual({ pending: [], unknown: [], changed: [] });
    } finally {
      await fresh.close();
    }
  });
});
