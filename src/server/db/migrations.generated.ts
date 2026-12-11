// GENERATED FILE — do not edit. Run `pnpm db:generate` to regenerate.
// Embedded copies of the SQL migrations under ./drizzle so the app can migrate itself at startup
// on any host without filesystem access to the migrations folder.
export interface EmbeddedMigration {
  idx: number;
  tag: string;
  hash: string;
  statements: string[];
}

export const EMBEDDED_MIGRATIONS: EmbeddedMigration[] = [
  {
    "idx": 0,
    "tag": "0000_init",
    "hash": "8d202242fa363518884a4f0b9651b174805c4101a92c148846bd4a55b845947d",
    "statements": [
      "CREATE TYPE \"public\".\"action_type\" AS ENUM('ban', 'pick');",
      "CREATE TYPE \"public\".\"draft_status\" AS ENUM('in_progress', 'completed', 'abandoned');",
      "CREATE TYPE \"public\".\"player_group\" AS ENUM('main', 'other');",
      "CREATE TYPE \"public\".\"pool_slot\" AS ENUM('primary', 'secondary');",
      "CREATE TYPE \"public\".\"refresh_status\" AS ENUM('never', 'ok', 'degraded', 'failed', 'running');",
      "CREATE TYPE \"public\".\"role\" AS ENUM('TOP', 'JUNGLE', 'MID', 'ADC', 'SUPPORT');",
      "CREATE TYPE \"public\".\"side\" AS ENUM('blue', 'red');",
      "CREATE TYPE \"public\".\"stat_source\" AS ENUM('ranked', 'pro', 'demo');",
      "CREATE TABLE \"champion_change_points\" (\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"champion_id\" text NOT NULL,\n\t\"patch\" text NOT NULL,\n\t\"discount\" real DEFAULT 0.15 NOT NULL,\n\t\"reason\" text DEFAULT '' NOT NULL,\n\t\"source\" text DEFAULT 'manual' NOT NULL,\n\t\"confirmed\" boolean DEFAULT true NOT NULL,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "CREATE TABLE \"champions\" (\n\t\"id\" text PRIMARY KEY NOT NULL,\n\t\"key\" integer NOT NULL,\n\t\"name\" text NOT NULL,\n\t\"title\" text DEFAULT '' NOT NULL,\n\t\"tags\" jsonb DEFAULT '[]'::jsonb NOT NULL,\n\t\"attack_range\" integer DEFAULT 125 NOT NULL,\n\t\"info\" jsonb DEFAULT '{\"attack\":0,\"defense\":0,\"magic\":0,\"difficulty\":0}'::jsonb NOT NULL,\n\t\"partype\" text DEFAULT '' NOT NULL,\n\t\"image_full\" text NOT NULL,\n\t\"first_seen_version\" text NOT NULL,\n\t\"last_seen_version\" text NOT NULL,\n\t\"fingerprint\" text DEFAULT '' NOT NULL,\n\t\"source\" text DEFAULT 'ddragon' NOT NULL,\n\t\"is_active\" boolean DEFAULT true NOT NULL,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "CREATE TABLE \"patches\" (\n\t\"id\" text PRIMARY KEY NOT NULL,\n\t\"ddragon_version\" text NOT NULL,\n\t\"is_current\" boolean DEFAULT false NOT NULL,\n\t\"first_seen_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"sort_key\" integer NOT NULL\n);",
      "CREATE TABLE \"lineup_slots\" (\n\t\"lineup_id\" uuid NOT NULL,\n\t\"role\" \"role\" NOT NULL,\n\t\"player_id\" uuid NOT NULL\n);",
      "CREATE TABLE \"lineups\" (\n\t\"id\" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t\"team_id\" uuid NOT NULL,\n\t\"name\" text DEFAULT 'Active lineup' NOT NULL,\n\t\"is_current\" boolean DEFAULT false NOT NULL,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "CREATE TABLE \"player_champion_pools\" (\n\t\"id\" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t\"player_id\" uuid NOT NULL,\n\t\"slot\" \"pool_slot\" NOT NULL,\n\t\"champion_id\" text NOT NULL,\n\t\"position\" integer DEFAULT 0 NOT NULL,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "CREATE TABLE \"players\" (\n\t\"id\" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t\"team_id\" uuid NOT NULL,\n\t\"display_name\" text NOT NULL,\n\t\"riot_id\" text,\n\t\"primary_role\" \"role\" NOT NULL,\n\t\"secondary_role\" \"role\",\n\t\"notes\" text DEFAULT '' NOT NULL,\n\t\"group\" \"player_group\" DEFAULT 'main' NOT NULL,\n\t\"archived_at\" timestamp with time zone,\n\t\"sort_order\" integer DEFAULT 0 NOT NULL,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "CREATE TABLE \"teams\" (\n\t\"id\" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t\"name\" text NOT NULL,\n\t\"primary_pool_limit\" integer DEFAULT 6 NOT NULL,\n\t\"secondary_pool_limit\" integer DEFAULT 2 NOT NULL,\n\t\"engine_config\" jsonb DEFAULT '{}'::jsonb NOT NULL,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "CREATE TABLE \"draft_actions\" (\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"draft_id\" uuid NOT NULL,\n\t\"sequence_index\" integer NOT NULL,\n\t\"type\" \"action_type\" NOT NULL,\n\t\"side\" \"side\" NOT NULL,\n\t\"champion_id\" text,\n\t\"player_id\" uuid,\n\t\"role\" \"role\",\n\t\"recommendation_snapshot\" jsonb,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "CREATE TABLE \"draft_role_swaps\" (\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"draft_id\" uuid NOT NULL,\n\t\"after_sequence_index\" integer NOT NULL,\n\t\"assignments\" jsonb NOT NULL,\n\t\"reason\" text DEFAULT '' NOT NULL,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "CREATE TABLE \"drafts\" (\n\t\"id\" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t\"team_id\" uuid NOT NULL,\n\t\"opponent_name\" text DEFAULT '' NOT NULL,\n\t\"side\" \"side\" NOT NULL,\n\t\"patch\" text NOT NULL,\n\t\"status\" \"draft_status\" DEFAULT 'in_progress' NOT NULL,\n\t\"lineup_snapshot\" jsonb NOT NULL,\n\t\"initial_assignments\" jsonb NOT NULL,\n\t\"current_assignments\" jsonb NOT NULL,\n\t\"unavailable_champion_ids\" jsonb DEFAULT '[]'::jsonb NOT NULL,\n\t\"final_analysis\" jsonb,\n\t\"notes\" text DEFAULT '' NOT NULL,\n\t\"completed_at\" timestamp with time zone,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "CREATE TABLE \"match_fetch_queue\" (\n\t\"match_id\" text PRIMARY KEY NOT NULL,\n\t\"platform\" text NOT NULL,\n\t\"status\" text DEFAULT 'pending' NOT NULL,\n\t\"attempts\" integer DEFAULT 0 NOT NULL,\n\t\"last_error\" text,\n\t\"discovered_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "CREATE TABLE \"ranked_bans\" (\n\t\"match_id\" text NOT NULL,\n\t\"team_id\" integer NOT NULL,\n\t\"pick_turn\" integer NOT NULL,\n\t\"champion_key\" integer NOT NULL,\n\tCONSTRAINT \"ranked_bans_match_id_team_id_pick_turn_pk\" PRIMARY KEY(\"match_id\",\"team_id\",\"pick_turn\")\n);",
      "CREATE TABLE \"ranked_matches\" (\n\t\"match_id\" text PRIMARY KEY NOT NULL,\n\t\"platform\" text NOT NULL,\n\t\"game_version\" text NOT NULL,\n\t\"patch\" text NOT NULL,\n\t\"queue_id\" integer NOT NULL,\n\t\"game_creation\" bigint NOT NULL,\n\t\"game_duration\" integer NOT NULL,\n\t\"winning_team_id\" integer NOT NULL,\n\t\"ingested_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"aggregated_at\" timestamp with time zone\n);",
      "CREATE TABLE \"ranked_participants\" (\n\t\"match_id\" text NOT NULL,\n\t\"puuid\" text NOT NULL,\n\t\"team_id\" integer NOT NULL,\n\t\"champion_key\" integer NOT NULL,\n\t\"champion_id\" text,\n\t\"position\" text NOT NULL,\n\t\"win\" boolean NOT NULL,\n\t\"kills\" integer DEFAULT 0 NOT NULL,\n\t\"deaths\" integer DEFAULT 0 NOT NULL,\n\t\"assists\" integer DEFAULT 0 NOT NULL,\n\tCONSTRAINT \"ranked_participants_match_id_puuid_pk\" PRIMARY KEY(\"match_id\",\"puuid\")\n);",
      "CREATE TABLE \"tracked_summoners\" (\n\t\"puuid\" text PRIMARY KEY NOT NULL,\n\t\"platform\" text NOT NULL,\n\t\"tier\" text NOT NULL,\n\t\"league_points\" integer DEFAULT 0 NOT NULL,\n\t\"last_seen_in_league_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"last_match_list_at\" timestamp with time zone,\n\t\"match_list_cursor\" bigint\n);",
      "CREATE TABLE \"pro_game_bans\" (\n\t\"game_id\" text NOT NULL,\n\t\"side\" \"side\" NOT NULL,\n\t\"ban_order\" integer NOT NULL,\n\t\"champion_id\" text NOT NULL,\n\tCONSTRAINT \"pro_game_bans_game_id_side_ban_order_pk\" PRIMARY KEY(\"game_id\",\"side\",\"ban_order\")\n);",
      "CREATE TABLE \"pro_game_picks\" (\n\t\"game_id\" text NOT NULL,\n\t\"side\" \"side\" NOT NULL,\n\t\"role\" \"role\" NOT NULL,\n\t\"champion_id\" text NOT NULL,\n\t\"pick_order\" integer DEFAULT 0 NOT NULL,\n\tCONSTRAINT \"pro_game_picks_game_id_side_role_pk\" PRIMARY KEY(\"game_id\",\"side\",\"role\")\n);",
      "CREATE TABLE \"pro_games\" (\n\t\"id\" text PRIMARY KEY NOT NULL,\n\t\"provider\" text NOT NULL,\n\t\"tournament\" text DEFAULT '' NOT NULL,\n\t\"league\" text DEFAULT '' NOT NULL,\n\t\"patch\" text NOT NULL,\n\t\"played_at\" timestamp with time zone,\n\t\"blue_team\" text DEFAULT '' NOT NULL,\n\t\"red_team\" text DEFAULT '' NOT NULL,\n\t\"winner_side\" \"side\",\n\t\"imported_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"aggregated_at\" timestamp with time zone\n);",
      "CREATE TABLE \"champion_ban_stats\" (\n\t\"patch\" text NOT NULL,\n\t\"source\" \"stat_source\" NOT NULL,\n\t\"champion_id\" text NOT NULL,\n\t\"bans\" integer DEFAULT 0 NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\tCONSTRAINT \"champion_ban_stats_patch_source_champion_id_pk\" PRIMARY KEY(\"patch\",\"source\",\"champion_id\")\n);",
      "CREATE TABLE \"champion_matchups\" (\n\t\"patch\" text NOT NULL,\n\t\"source\" \"stat_source\" NOT NULL,\n\t\"champion_id\" text NOT NULL,\n\t\"role\" \"role\" NOT NULL,\n\t\"enemy_champion_id\" text NOT NULL,\n\t\"enemy_role\" \"role\" NOT NULL,\n\t\"games\" integer DEFAULT 0 NOT NULL,\n\t\"wins\" integer DEFAULT 0 NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\tCONSTRAINT \"champion_matchups_patch_source_champion_id_role_enemy_champion_id_enemy_role_pk\" PRIMARY KEY(\"patch\",\"source\",\"champion_id\",\"role\",\"enemy_champion_id\",\"enemy_role\")\n);",
      "CREATE TABLE \"champion_role_stats\" (\n\t\"patch\" text NOT NULL,\n\t\"source\" \"stat_source\" NOT NULL,\n\t\"champion_id\" text NOT NULL,\n\t\"role\" \"role\" NOT NULL,\n\t\"games\" integer DEFAULT 0 NOT NULL,\n\t\"wins\" integer DEFAULT 0 NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\tCONSTRAINT \"champion_role_stats_patch_source_champion_id_role_pk\" PRIMARY KEY(\"patch\",\"source\",\"champion_id\",\"role\")\n);",
      "CREATE TABLE \"champion_synergies\" (\n\t\"patch\" text NOT NULL,\n\t\"source\" \"stat_source\" NOT NULL,\n\t\"champion_a_id\" text NOT NULL,\n\t\"role_a\" \"role\" NOT NULL,\n\t\"champion_b_id\" text NOT NULL,\n\t\"role_b\" \"role\" NOT NULL,\n\t\"games\" integer DEFAULT 0 NOT NULL,\n\t\"wins\" integer DEFAULT 0 NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\tCONSTRAINT \"champion_synergies_patch_source_champion_a_id_role_a_champion_b_id_role_b_pk\" PRIMARY KEY(\"patch\",\"source\",\"champion_a_id\",\"role_a\",\"champion_b_id\",\"role_b\")\n);",
      "CREATE TABLE \"stat_periods\" (\n\t\"patch\" text NOT NULL,\n\t\"source\" \"stat_source\" NOT NULL,\n\t\"games\" integer DEFAULT 0 NOT NULL,\n\t\"first_game_at\" timestamp with time zone,\n\t\"last_game_at\" timestamp with time zone,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\tCONSTRAINT \"stat_periods_patch_source_pk\" PRIMARY KEY(\"patch\",\"source\")\n);",
      "CREATE TABLE \"app_settings\" (\n\t\"key\" text PRIMARY KEY NOT NULL,\n\t\"value\" jsonb NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "CREATE TABLE \"data_refresh_status\" (\n\t\"key\" text PRIMARY KEY NOT NULL,\n\t\"status\" \"refresh_status\" DEFAULT 'never' NOT NULL,\n\t\"last_started_at\" timestamp with time zone,\n\t\"last_success_at\" timestamp with time zone,\n\t\"last_failure_at\" timestamp with time zone,\n\t\"last_error\" text,\n\t\"last_duration_ms\" integer,\n\t\"consecutive_failures\" integer DEFAULT 0 NOT NULL,\n\t\"details\" jsonb DEFAULT '{}'::jsonb NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "CREATE TABLE \"job_runs\" (\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"job\" text NOT NULL,\n\t\"started_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"finished_at\" timestamp with time zone,\n\t\"ok\" text,\n\t\"duration_ms\" integer,\n\t\"summary\" jsonb DEFAULT '{}'::jsonb NOT NULL,\n\t\"error\" text,\n\t\"trigger\" text DEFAULT 'manual' NOT NULL\n);",
      "ALTER TABLE \"champion_change_points\" ADD CONSTRAINT \"champion_change_points_champion_id_champions_id_fk\" FOREIGN KEY (\"champion_id\") REFERENCES \"public\".\"champions\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"lineup_slots\" ADD CONSTRAINT \"lineup_slots_lineup_id_lineups_id_fk\" FOREIGN KEY (\"lineup_id\") REFERENCES \"public\".\"lineups\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"lineup_slots\" ADD CONSTRAINT \"lineup_slots_player_id_players_id_fk\" FOREIGN KEY (\"player_id\") REFERENCES \"public\".\"players\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"lineups\" ADD CONSTRAINT \"lineups_team_id_teams_id_fk\" FOREIGN KEY (\"team_id\") REFERENCES \"public\".\"teams\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"player_champion_pools\" ADD CONSTRAINT \"player_champion_pools_player_id_players_id_fk\" FOREIGN KEY (\"player_id\") REFERENCES \"public\".\"players\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"player_champion_pools\" ADD CONSTRAINT \"player_champion_pools_champion_id_champions_id_fk\" FOREIGN KEY (\"champion_id\") REFERENCES \"public\".\"champions\"(\"id\") ON DELETE restrict ON UPDATE no action;",
      "ALTER TABLE \"players\" ADD CONSTRAINT \"players_team_id_teams_id_fk\" FOREIGN KEY (\"team_id\") REFERENCES \"public\".\"teams\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"draft_actions\" ADD CONSTRAINT \"draft_actions_draft_id_drafts_id_fk\" FOREIGN KEY (\"draft_id\") REFERENCES \"public\".\"drafts\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"draft_role_swaps\" ADD CONSTRAINT \"draft_role_swaps_draft_id_drafts_id_fk\" FOREIGN KEY (\"draft_id\") REFERENCES \"public\".\"drafts\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"drafts\" ADD CONSTRAINT \"drafts_team_id_teams_id_fk\" FOREIGN KEY (\"team_id\") REFERENCES \"public\".\"teams\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"ranked_bans\" ADD CONSTRAINT \"ranked_bans_match_id_ranked_matches_match_id_fk\" FOREIGN KEY (\"match_id\") REFERENCES \"public\".\"ranked_matches\"(\"match_id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"ranked_participants\" ADD CONSTRAINT \"ranked_participants_match_id_ranked_matches_match_id_fk\" FOREIGN KEY (\"match_id\") REFERENCES \"public\".\"ranked_matches\"(\"match_id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"pro_game_bans\" ADD CONSTRAINT \"pro_game_bans_game_id_pro_games_id_fk\" FOREIGN KEY (\"game_id\") REFERENCES \"public\".\"pro_games\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"pro_game_picks\" ADD CONSTRAINT \"pro_game_picks_game_id_pro_games_id_fk\" FOREIGN KEY (\"game_id\") REFERENCES \"public\".\"pro_games\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "CREATE UNIQUE INDEX \"champions_key_idx\" ON \"champions\" USING btree (\"key\");",
      "CREATE UNIQUE INDEX \"lineup_role_idx\" ON \"lineup_slots\" USING btree (\"lineup_id\",\"role\");",
      "CREATE UNIQUE INDEX \"lineup_player_idx\" ON \"lineup_slots\" USING btree (\"lineup_id\",\"player_id\");",
      "CREATE UNIQUE INDEX \"pool_player_slot_champion_idx\" ON \"player_champion_pools\" USING btree (\"player_id\",\"slot\",\"champion_id\");",
      "CREATE UNIQUE INDEX \"draft_action_sequence_idx\" ON \"draft_actions\" USING btree (\"draft_id\",\"sequence_index\");",
      "CREATE INDEX \"queue_status_idx\" ON \"match_fetch_queue\" USING btree (\"status\",\"discovered_at\");",
      "CREATE INDEX \"ranked_matches_patch_idx\" ON \"ranked_matches\" USING btree (\"patch\");",
      "CREATE INDEX \"ranked_matches_aggregated_idx\" ON \"ranked_matches\" USING btree (\"aggregated_at\");",
      "CREATE INDEX \"participants_champion_idx\" ON \"ranked_participants\" USING btree (\"champion_key\");",
      "CREATE INDEX \"tracked_platform_idx\" ON \"tracked_summoners\" USING btree (\"platform\",\"last_match_list_at\");",
      "CREATE INDEX \"pro_games_patch_idx\" ON \"pro_games\" USING btree (\"patch\");",
      "CREATE INDEX \"pro_games_aggregated_idx\" ON \"pro_games\" USING btree (\"aggregated_at\");",
      "CREATE INDEX \"matchups_champion_idx\" ON \"champion_matchups\" USING btree (\"patch\",\"source\",\"champion_id\",\"role\");",
      "CREATE INDEX \"crs_patch_source_idx\" ON \"champion_role_stats\" USING btree (\"patch\",\"source\");",
      "CREATE INDEX \"synergies_a_idx\" ON \"champion_synergies\" USING btree (\"patch\",\"source\",\"champion_a_id\");",
      "CREATE INDEX \"synergies_b_idx\" ON \"champion_synergies\" USING btree (\"patch\",\"source\",\"champion_b_id\");"
    ]
  },
  {
    "idx": 1,
    "tag": "0001_platform",
    "hash": "d8900bb1f5a98d17cd72d329d43abf496a54518ccb3f499c5573e05da153b443",
    "statements": [
      "CREATE TYPE \"public\".\"account_owner\" AS ENUM('player', 'opponent');",
      "CREATE TYPE \"public\".\"competition_mode\" AS ENUM('ranked-flex', 'clash', 'scrim', 'tournament', 'custom', 'other');",
      "CREATE TYPE \"public\".\"match_result\" AS ENUM('win', 'loss', 'cancelled');",
      "CREATE TYPE \"public\".\"scouting_confidence\" AS ENUM('high', 'medium', 'low', 'unknown');",
      "CREATE TYPE \"public\".\"user_role\" AS ENUM('owner', 'coach', 'player');",
      "CREATE TABLE \"draft_presence\" (\n\t\"draft_id\" uuid NOT NULL,\n\t\"client_id\" text NOT NULL,\n\t\"user_id\" uuid,\n\t\"label\" text DEFAULT '' NOT NULL,\n\t\"last_seen_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\tCONSTRAINT \"draft_presence_draft_id_client_id_pk\" PRIMARY KEY(\"draft_id\",\"client_id\")\n);",
      "CREATE TABLE \"pro_pick_slot_stats\" (\n\t\"patch\" text NOT NULL,\n\t\"champion_id\" text NOT NULL,\n\t\"slot\" text NOT NULL,\n\t\"role\" \"role\",\n\t\"games\" integer DEFAULT 0 NOT NULL,\n\t\"wins\" integer DEFAULT 0 NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\tCONSTRAINT \"pro_pick_slot_stats_patch_champion_id_slot_pk\" PRIMARY KEY(\"patch\",\"champion_id\",\"slot\")\n);",
      "CREATE TABLE \"invites\" (\n\t\"id\" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t\"token\" text NOT NULL,\n\t\"role\" \"user_role\" DEFAULT 'player' NOT NULL,\n\t\"player_id\" uuid,\n\t\"email\" text,\n\t\"note\" text DEFAULT '' NOT NULL,\n\t\"created_by_user_id\" uuid,\n\t\"expires_at\" timestamp with time zone NOT NULL,\n\t\"used_at\" timestamp with time zone,\n\t\"used_by_user_id\" uuid,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "CREATE TABLE \"users\" (\n\t\"id\" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t\"email\" text NOT NULL,\n\t\"display_name\" text NOT NULL,\n\t\"password_hash\" text NOT NULL,\n\t\"role\" \"user_role\" DEFAULT 'player' NOT NULL,\n\t\"player_id\" uuid,\n\t\"is_active\" boolean DEFAULT true NOT NULL,\n\t\"last_login_at\" timestamp with time zone,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "CREATE TABLE \"opponent_players\" (\n\t\"id\" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t\"opponent_team_id\" uuid NOT NULL,\n\t\"label\" text NOT NULL,\n\t\"aliases\" jsonb DEFAULT '[]'::jsonb NOT NULL,\n\t\"likely_role\" \"role\",\n\t\"alt_role\" \"role\",\n\t\"confidence\" \"scouting_confidence\" DEFAULT 'unknown' NOT NULL,\n\t\"notes\" text DEFAULT '' NOT NULL,\n\t\"sort_order\" integer DEFAULT 0 NOT NULL,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "CREATE TABLE \"opponent_teams\" (\n\t\"id\" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t\"team_id\" uuid NOT NULL,\n\t\"name\" text NOT NULL,\n\t\"aliases\" jsonb DEFAULT '[]'::jsonb NOT NULL,\n\t\"notes\" text DEFAULT '' NOT NULL,\n\t\"archived_at\" timestamp with time zone,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "CREATE TABLE \"account_champion_history\" (\n\t\"account_id\" uuid NOT NULL,\n\t\"champion_id\" text NOT NULL,\n\t\"role\" text DEFAULT 'UNKNOWN' NOT NULL,\n\t\"queue_group\" text DEFAULT 'other' NOT NULL,\n\t\"patch\" text NOT NULL,\n\t\"games\" integer DEFAULT 0 NOT NULL,\n\t\"wins\" integer DEFAULT 0 NOT NULL,\n\t\"kills\" integer DEFAULT 0 NOT NULL,\n\t\"deaths\" integer DEFAULT 0 NOT NULL,\n\t\"assists\" integer DEFAULT 0 NOT NULL,\n\t\"last_played_at\" timestamp with time zone,\n\tCONSTRAINT \"account_champion_history_account_id_champion_id_role_queue_group_patch_pk\" PRIMARY KEY(\"account_id\",\"champion_id\",\"role\",\"queue_group\",\"patch\")\n);",
      "CREATE TABLE \"account_mastery\" (\n\t\"account_id\" uuid NOT NULL,\n\t\"champion_id\" text NOT NULL,\n\t\"points\" integer DEFAULT 0 NOT NULL,\n\t\"level\" integer DEFAULT 0 NOT NULL,\n\t\"last_played_at\" timestamp with time zone,\n\tCONSTRAINT \"account_mastery_account_id_champion_id_pk\" PRIMARY KEY(\"account_id\",\"champion_id\")\n);",
      "CREATE TABLE \"account_matches\" (\n\t\"account_id\" uuid NOT NULL,\n\t\"match_id\" text NOT NULL,\n\t\"game_creation\" bigint NOT NULL,\n\tCONSTRAINT \"account_matches_account_id_match_id_pk\" PRIMARY KEY(\"account_id\",\"match_id\")\n);",
      "CREATE TABLE \"riot_accounts\" (\n\t\"id\" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t\"owner_type\" \"account_owner\" NOT NULL,\n\t\"player_id\" uuid,\n\t\"opponent_player_id\" uuid,\n\t\"game_name\" text NOT NULL,\n\t\"tag_line\" text NOT NULL,\n\t\"platform\" text NOT NULL,\n\t\"puuid\" text,\n\t\"label\" text DEFAULT 'main' NOT NULL,\n\t\"role\" \"role\",\n\t\"tier\" text,\n\t\"division\" text,\n\t\"league_points\" integer,\n\t\"ranked_wins\" integer,\n\t\"ranked_losses\" integer,\n\t\"rank_updated_at\" timestamp with time zone,\n\t\"sync_cursor\" bigint,\n\t\"last_sync_at\" timestamp with time zone,\n\t\"sync_status\" text DEFAULT 'never' NOT NULL,\n\t\"sync_error\" text,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "CREATE TABLE \"matches\" (\n\t\"id\" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t\"team_id\" uuid NOT NULL,\n\t\"draft_id\" uuid,\n\t\"mode\" \"competition_mode\" DEFAULT 'other' NOT NULL,\n\t\"event_name\" text DEFAULT '' NOT NULL,\n\t\"patch\" text NOT NULL,\n\t\"side\" \"side\" NOT NULL,\n\t\"lineup_snapshot\" jsonb NOT NULL,\n\t\"final_assignments\" jsonb NOT NULL,\n\t\"our_bans\" jsonb DEFAULT '[]'::jsonb NOT NULL,\n\t\"enemy_bans\" jsonb DEFAULT '[]'::jsonb NOT NULL,\n\t\"our_picks\" jsonb DEFAULT '[]'::jsonb NOT NULL,\n\t\"enemy_picks\" jsonb DEFAULT '[]'::jsonb NOT NULL,\n\t\"opponent_team_id\" uuid,\n\t\"opponent_name\" text DEFAULT '' NOT NULL,\n\t\"playbook\" jsonb,\n\t\"result\" \"match_result\",\n\t\"duration_seconds\" integer,\n\t\"riot_match_id\" text,\n\t\"riot_info\" jsonb,\n\t\"notes\" text DEFAULT '' NOT NULL,\n\t\"vod_url\" text DEFAULT '' NOT NULL,\n\t\"played_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"archived_at\" timestamp with time zone,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "ALTER TABLE \"lineups\" ADD COLUMN \"is_saved\" boolean DEFAULT false NOT NULL;",
      "ALTER TABLE \"lineups\" ADD COLUMN \"last_used_at\" timestamp with time zone;",
      "ALTER TABLE \"drafts\" ADD COLUMN \"mode\" \"competition_mode\" DEFAULT 'tournament' NOT NULL;",
      "ALTER TABLE \"drafts\" ADD COLUMN \"format_id\" text DEFAULT 'tournament' NOT NULL;",
      "ALTER TABLE \"drafts\" ADD COLUMN \"format_spec\" jsonb;",
      "ALTER TABLE \"drafts\" ADD COLUMN \"is_theorycraft\" boolean DEFAULT false NOT NULL;",
      "ALTER TABLE \"drafts\" ADD COLUMN \"event_name\" text DEFAULT '' NOT NULL;",
      "ALTER TABLE \"drafts\" ADD COLUMN \"opponent_team_id\" uuid;",
      "ALTER TABLE \"drafts\" ADD COLUMN \"version\" integer DEFAULT 0 NOT NULL;",
      "ALTER TABLE \"drafts\" ADD COLUMN \"controller_user_id\" uuid;",
      "ALTER TABLE \"drafts\" ADD COLUMN \"overrides\" jsonb DEFAULT '{}'::jsonb NOT NULL;",
      "ALTER TABLE \"draft_presence\" ADD CONSTRAINT \"draft_presence_draft_id_drafts_id_fk\" FOREIGN KEY (\"draft_id\") REFERENCES \"public\".\"drafts\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"invites\" ADD CONSTRAINT \"invites_player_id_players_id_fk\" FOREIGN KEY (\"player_id\") REFERENCES \"public\".\"players\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "ALTER TABLE \"users\" ADD CONSTRAINT \"users_player_id_players_id_fk\" FOREIGN KEY (\"player_id\") REFERENCES \"public\".\"players\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "ALTER TABLE \"opponent_players\" ADD CONSTRAINT \"opponent_players_opponent_team_id_opponent_teams_id_fk\" FOREIGN KEY (\"opponent_team_id\") REFERENCES \"public\".\"opponent_teams\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"opponent_teams\" ADD CONSTRAINT \"opponent_teams_team_id_teams_id_fk\" FOREIGN KEY (\"team_id\") REFERENCES \"public\".\"teams\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"account_champion_history\" ADD CONSTRAINT \"account_champion_history_account_id_riot_accounts_id_fk\" FOREIGN KEY (\"account_id\") REFERENCES \"public\".\"riot_accounts\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"account_mastery\" ADD CONSTRAINT \"account_mastery_account_id_riot_accounts_id_fk\" FOREIGN KEY (\"account_id\") REFERENCES \"public\".\"riot_accounts\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"account_matches\" ADD CONSTRAINT \"account_matches_account_id_riot_accounts_id_fk\" FOREIGN KEY (\"account_id\") REFERENCES \"public\".\"riot_accounts\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"riot_accounts\" ADD CONSTRAINT \"riot_accounts_player_id_players_id_fk\" FOREIGN KEY (\"player_id\") REFERENCES \"public\".\"players\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"riot_accounts\" ADD CONSTRAINT \"riot_accounts_opponent_player_id_opponent_players_id_fk\" FOREIGN KEY (\"opponent_player_id\") REFERENCES \"public\".\"opponent_players\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"matches\" ADD CONSTRAINT \"matches_team_id_teams_id_fk\" FOREIGN KEY (\"team_id\") REFERENCES \"public\".\"teams\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"matches\" ADD CONSTRAINT \"matches_draft_id_drafts_id_fk\" FOREIGN KEY (\"draft_id\") REFERENCES \"public\".\"drafts\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "ALTER TABLE \"matches\" ADD CONSTRAINT \"matches_opponent_team_id_opponent_teams_id_fk\" FOREIGN KEY (\"opponent_team_id\") REFERENCES \"public\".\"opponent_teams\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "CREATE UNIQUE INDEX \"invites_token_idx\" ON \"invites\" USING btree (\"token\");",
      "CREATE UNIQUE INDEX \"users_email_idx\" ON \"users\" USING btree (\"email\");",
      "CREATE UNIQUE INDEX \"users_player_idx\" ON \"users\" USING btree (\"player_id\");",
      "CREATE UNIQUE INDEX \"riot_accounts_puuid_idx\" ON \"riot_accounts\" USING btree (\"puuid\");",
      "CREATE UNIQUE INDEX \"riot_accounts_riot_id_idx\" ON \"riot_accounts\" USING btree (\"platform\",\"game_name\",\"tag_line\");",
      "CREATE INDEX \"riot_accounts_player_idx\" ON \"riot_accounts\" USING btree (\"player_id\");",
      "CREATE INDEX \"riot_accounts_opponent_idx\" ON \"riot_accounts\" USING btree (\"opponent_player_id\");",
      "CREATE INDEX \"matches_team_played_idx\" ON \"matches\" USING btree (\"team_id\",\"played_at\");",
      "CREATE INDEX \"matches_opponent_idx\" ON \"matches\" USING btree (\"opponent_team_id\");"
    ]
  },
  {
    "idx": 2,
    "tag": "0002_accounts_series",
    "hash": "43ac7f70c57c2234a39963ebc89813e294057e1ba06d5d2631018d7fd5763978",
    "statements": [
      "CREATE TYPE \"public\".\"series_status\" AS ENUM('in_progress', 'completed', 'cancelled');",
      "ALTER TYPE \"public\".\"competition_mode\" ADD VALUE 'practice' BEFORE 'other';",
      "CREATE TABLE \"sessions\" (\n\t\"id\" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t\"user_id\" uuid NOT NULL,\n\t\"token_hash\" text NOT NULL,\n\t\"remember\" boolean DEFAULT false NOT NULL,\n\t\"user_agent\" text DEFAULT '' NOT NULL,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"last_seen_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"expires_at\" timestamp with time zone NOT NULL\n);",
      "CREATE TABLE \"series\" (\n\t\"id\" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t\"team_id\" uuid NOT NULL,\n\t\"mode\" \"competition_mode\" DEFAULT 'tournament' NOT NULL,\n\t\"event_name\" text DEFAULT '' NOT NULL,\n\t\"opponent_name\" text DEFAULT '' NOT NULL,\n\t\"best_of\" integer DEFAULT 1 NOT NULL,\n\t\"status\" \"series_status\" DEFAULT 'in_progress' NOT NULL,\n\t\"our_wins\" integer DEFAULT 0 NOT NULL,\n\t\"their_wins\" integer DEFAULT 0 NOT NULL,\n\t\"winner\" text,\n\t\"notes\" text DEFAULT '' NOT NULL,\n\t\"completed_at\" timestamp with time zone,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "ALTER TABLE \"teams\" ALTER COLUMN \"secondary_pool_limit\" SET DEFAULT 3;",
      "UPDATE \"teams\" SET \"secondary_pool_limit\" = 3 WHERE \"secondary_pool_limit\" = 2;",
      "ALTER TABLE \"users\" ALTER COLUMN \"email\" DROP NOT NULL;",
      "ALTER TABLE \"users\" ALTER COLUMN \"password_hash\" DROP NOT NULL;",
      "ALTER TABLE \"drafts\" ADD COLUMN \"series_id\" uuid;",
      "ALTER TABLE \"drafts\" ADD COLUMN \"game_number\" integer DEFAULT 1 NOT NULL;",
      "ALTER TABLE \"drafts\" ADD COLUMN \"enemy_players\" jsonb DEFAULT '{}'::jsonb NOT NULL;",
      "ALTER TABLE \"users\" ADD COLUMN \"username\" text;",
      "UPDATE \"users\" SET \"username\" = COALESCE(NULLIF(btrim(\"display_name\"), ''), NULLIF(split_part(COALESCE(\"email\", ''), '@', 1), ''), 'user') WHERE \"username\" IS NULL;",
      "UPDATE \"users\" u SET \"username\" = u.\"username\" || '-' || r.n FROM (SELECT id, row_number() OVER (PARTITION BY lower(\"username\") ORDER BY created_at, id) AS n FROM \"users\") r WHERE r.id = u.id AND r.n > 1;",
      "ALTER TABLE \"users\" ALTER COLUMN \"username\" SET NOT NULL;",
      "ALTER TABLE \"matches\" ADD COLUMN \"series_id\" uuid;",
      "ALTER TABLE \"matches\" ADD COLUMN \"game_number\" integer DEFAULT 1 NOT NULL;",
      "ALTER TABLE \"matches\" ADD COLUMN \"enemy_players\" jsonb DEFAULT '{}'::jsonb NOT NULL;",
      "ALTER TABLE \"sessions\" ADD CONSTRAINT \"sessions_user_id_users_id_fk\" FOREIGN KEY (\"user_id\") REFERENCES \"public\".\"users\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"series\" ADD CONSTRAINT \"series_team_id_teams_id_fk\" FOREIGN KEY (\"team_id\") REFERENCES \"public\".\"teams\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "CREATE UNIQUE INDEX \"sessions_token_hash_idx\" ON \"sessions\" USING btree (\"token_hash\");",
      "CREATE INDEX \"sessions_user_idx\" ON \"sessions\" USING btree (\"user_id\");",
      "CREATE INDEX \"sessions_expires_idx\" ON \"sessions\" USING btree (\"expires_at\");",
      "CREATE INDEX \"series_team_created_idx\" ON \"series\" USING btree (\"team_id\",\"created_at\");",
      "ALTER TABLE \"drafts\" ADD CONSTRAINT \"drafts_series_id_series_id_fk\" FOREIGN KEY (\"series_id\") REFERENCES \"public\".\"series\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "ALTER TABLE \"matches\" ADD CONSTRAINT \"matches_series_id_series_id_fk\" FOREIGN KEY (\"series_id\") REFERENCES \"public\".\"series\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "CREATE UNIQUE INDEX \"users_username_lower_idx\" ON \"users\" USING btree (lower(\"username\"));",
      "CREATE INDEX \"matches_series_idx\" ON \"matches\" USING btree (\"series_id\");"
    ]
  },
  {
    "idx": 3,
    "tag": "0003_regions_no_email",
    "hash": "2038bb9d6c7c924f8abda17acb25b1754dcb2851d07ee6f8a03312e6b6c1c0a0",
    "statements": [
      "CREATE TABLE \"region_status\" (\n\t\"platform\" text PRIMARY KEY NOT NULL,\n\t\"last_league_refresh_at\" timestamp with time zone,\n\t\"last_discover_at\" timestamp with time zone,\n\t\"last_ingest_at\" timestamp with time zone,\n\t\"last_error\" text,\n\t\"last_error_at\" timestamp with time zone,\n\t\"consecutive_errors\" integer DEFAULT 0 NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "CREATE TABLE \"stat_region_periods\" (\n\t\"patch\" text NOT NULL,\n\t\"source\" \"stat_source\" NOT NULL,\n\t\"platform\" text NOT NULL,\n\t\"queue_id\" integer DEFAULT 420 NOT NULL,\n\t\"tier_population\" text DEFAULT 'MASTER+' NOT NULL,\n\t\"games\" integer DEFAULT 0 NOT NULL,\n\t\"first_game_at\" timestamp with time zone,\n\t\"last_game_at\" timestamp with time zone,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\tCONSTRAINT \"stat_region_periods_patch_source_platform_pk\" PRIMARY KEY(\"patch\",\"source\",\"platform\")\n);",
      "DROP INDEX IF EXISTS \"users_email_idx\";",
      "ALTER TABLE \"riot_accounts\" ADD COLUMN \"platform_source\" text DEFAULT 'user' NOT NULL;",
      "ALTER TABLE \"riot_accounts\" ADD COLUMN \"puuid_resolved_at\" timestamp with time zone;",
      "ALTER TABLE \"riot_accounts\" ADD COLUMN \"resolve_attempts\" integer DEFAULT 0 NOT NULL;",
      "CREATE INDEX \"ranked_matches_platform_patch_idx\" ON \"ranked_matches\" USING btree (\"platform\",\"patch\");",
      "ALTER TABLE \"invites\" DROP COLUMN IF EXISTS \"email\";",
      "ALTER TABLE \"users\" DROP COLUMN IF EXISTS \"email\";"
    ]
  },
  {
    "idx": 4,
    "tag": "0004_indexes",
    "hash": "e8eb22d651f1aa82236eb7f8c9114d013543707e22bf2217a37aed347dd450f8",
    "statements": [
      "CREATE INDEX IF NOT EXISTS \"players_team_idx\" ON \"players\" USING btree (\"team_id\",\"archived_at\");",
      "CREATE INDEX IF NOT EXISTS \"drafts_team_created_idx\" ON \"drafts\" USING btree (\"team_id\",\"created_at\");",
      "CREATE INDEX IF NOT EXISTS \"job_runs_started_idx\" ON \"job_runs\" USING btree (\"started_at\");"
    ]
  },
  {
    "idx": 5,
    "tag": "0005_ranked_journal_scouting_bands",
    "hash": "392f4b81f9228fe25ffeef26884cb30566cfe3f3867a726a6b202a82c9c64daf",
    "statements": [
      "CREATE TABLE \"draft_enemy_scouting\" (\n\t\"draft_id\" uuid NOT NULL,\n\t\"role\" \"role\" NOT NULL,\n\t\"riot_id\" text NOT NULL,\n\t\"platform\" text,\n\t\"puuid\" text,\n\t\"status\" text DEFAULT 'pending' NOT NULL,\n\t\"error\" text,\n\t\"tier\" text,\n\t\"division\" text,\n\t\"league_points\" integer,\n\t\"ranked_wins\" integer,\n\t\"ranked_losses\" integer,\n\t\"champions\" jsonb DEFAULT '[]'::jsonb NOT NULL,\n\t\"games_analysed\" integer DEFAULT 0 NOT NULL,\n\t\"fetched_at\" timestamp with time zone,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\tCONSTRAINT \"draft_enemy_scouting_draft_id_role_pk\" PRIMARY KEY(\"draft_id\",\"role\")\n);",
      "CREATE TABLE \"stat_rank_periods\" (\n\t\"patch\" text NOT NULL,\n\t\"source\" \"stat_source\" NOT NULL,\n\t\"tier_band\" text NOT NULL,\n\t\"games\" integer DEFAULT 0 NOT NULL,\n\t\"first_game_at\" timestamp with time zone,\n\t\"last_game_at\" timestamp with time zone,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\tCONSTRAINT \"stat_rank_periods_patch_source_tier_band_pk\" PRIMARY KEY(\"patch\",\"source\",\"tier_band\")\n);",
      "CREATE TABLE \"ranked_blocks\" (\n\t\"id\" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t\"player_id\" uuid NOT NULL,\n\t\"number\" integer NOT NULL,\n\t\"status\" text DEFAULT 'active' NOT NULL,\n\t\"started_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"completed_at\" timestamp with time zone,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "CREATE TABLE \"ranked_games\" (\n\t\"id\" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t\"block_id\" uuid NOT NULL,\n\t\"player_id\" uuid NOT NULL,\n\t\"account_id\" uuid,\n\t\"riot_match_id\" text,\n\t\"played_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"role\" \"role\",\n\t\"champion_id\" text NOT NULL,\n\t\"enemy_champion_id\" text,\n\t\"result\" text NOT NULL,\n\t\"main_mistake\" text,\n\t\"notes\" text DEFAULT '' NOT NULL,\n\t\"link\" text DEFAULT '' NOT NULL,\n\t\"teammate_player_id\" uuid,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "CREATE TABLE \"ranked_profiles\" (\n\t\"player_id\" uuid PRIMARY KEY NOT NULL,\n\t\"champion_1\" text,\n\t\"champion_2\" text,\n\t\"champion_3\" text,\n\t\"counter_pick\" text,\n\t\"focus\" text DEFAULT '' NOT NULL,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "ALTER TABLE \"match_fetch_queue\" ADD COLUMN \"tier_band\" text;",
      "ALTER TABLE \"ranked_matches\" ADD COLUMN \"tier_band\" text;",
      "ALTER TABLE \"champion_ban_stats\" ADD COLUMN \"tier_band\" text DEFAULT 'MASTER+' NOT NULL;",
      "ALTER TABLE \"champion_matchups\" ADD COLUMN \"tier_band\" text DEFAULT 'MASTER+' NOT NULL;",
      "ALTER TABLE \"champion_role_stats\" ADD COLUMN \"tier_band\" text DEFAULT 'MASTER+' NOT NULL;",
      "ALTER TABLE \"champion_synergies\" ADD COLUMN \"tier_band\" text DEFAULT 'MASTER+' NOT NULL;",
      "ALTER TABLE \"champion_ban_stats\" DROP CONSTRAINT \"champion_ban_stats_patch_source_champion_id_pk\";",
      "ALTER TABLE \"champion_matchups\" DROP CONSTRAINT \"champion_matchups_patch_source_champion_id_role_enemy_champion_id_enemy_role_pk\";",
      "ALTER TABLE \"champion_role_stats\" DROP CONSTRAINT \"champion_role_stats_patch_source_champion_id_role_pk\";",
      "ALTER TABLE \"champion_synergies\" DROP CONSTRAINT \"champion_synergies_patch_source_champion_a_id_role_a_champion_b_id_role_b_pk\";",
      "ALTER TABLE \"champion_ban_stats\" ADD CONSTRAINT \"champion_ban_stats_patch_source_tier_band_champion_id_pk\" PRIMARY KEY(\"patch\",\"source\",\"tier_band\",\"champion_id\");",
      "ALTER TABLE \"champion_matchups\" ADD CONSTRAINT \"champion_matchups_patch_source_tier_band_champion_id_role_enemy_champion_id_enemy_role_pk\" PRIMARY KEY(\"patch\",\"source\",\"tier_band\",\"champion_id\",\"role\",\"enemy_champion_id\",\"enemy_role\");",
      "ALTER TABLE \"champion_role_stats\" ADD CONSTRAINT \"champion_role_stats_patch_source_tier_band_champion_id_role_pk\" PRIMARY KEY(\"patch\",\"source\",\"tier_band\",\"champion_id\",\"role\");",
      "ALTER TABLE \"champion_synergies\" ADD CONSTRAINT \"champion_synergies_patch_source_tier_band_champion_a_id_role_a_champion_b_id_role_b_pk\" PRIMARY KEY(\"patch\",\"source\",\"tier_band\",\"champion_a_id\",\"role_a\",\"champion_b_id\",\"role_b\");",
      "ALTER TABLE \"account_matches\" ADD COLUMN \"queue_id\" integer;",
      "ALTER TABLE \"account_matches\" ADD COLUMN \"champion_id\" text;",
      "ALTER TABLE \"account_matches\" ADD COLUMN \"role\" text;",
      "ALTER TABLE \"account_matches\" ADD COLUMN \"win\" boolean;",
      "ALTER TABLE \"account_matches\" ADD COLUMN \"enemy_champion_id\" text;",
      "ALTER TABLE \"account_matches\" ADD COLUMN \"patch\" text;",
      "ALTER TABLE \"account_matches\" ADD COLUMN \"game_duration\" integer;",
      "ALTER TABLE \"draft_enemy_scouting\" ADD CONSTRAINT \"draft_enemy_scouting_draft_id_drafts_id_fk\" FOREIGN KEY (\"draft_id\") REFERENCES \"public\".\"drafts\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"ranked_blocks\" ADD CONSTRAINT \"ranked_blocks_player_id_players_id_fk\" FOREIGN KEY (\"player_id\") REFERENCES \"public\".\"players\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"ranked_games\" ADD CONSTRAINT \"ranked_games_block_id_ranked_blocks_id_fk\" FOREIGN KEY (\"block_id\") REFERENCES \"public\".\"ranked_blocks\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"ranked_games\" ADD CONSTRAINT \"ranked_games_player_id_players_id_fk\" FOREIGN KEY (\"player_id\") REFERENCES \"public\".\"players\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"ranked_games\" ADD CONSTRAINT \"ranked_games_account_id_riot_accounts_id_fk\" FOREIGN KEY (\"account_id\") REFERENCES \"public\".\"riot_accounts\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "ALTER TABLE \"ranked_games\" ADD CONSTRAINT \"ranked_games_teammate_player_id_players_id_fk\" FOREIGN KEY (\"teammate_player_id\") REFERENCES \"public\".\"players\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "ALTER TABLE \"ranked_profiles\" ADD CONSTRAINT \"ranked_profiles_player_id_players_id_fk\" FOREIGN KEY (\"player_id\") REFERENCES \"public\".\"players\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "CREATE INDEX \"draft_enemy_scouting_puuid_idx\" ON \"draft_enemy_scouting\" USING btree (\"puuid\",\"fetched_at\");",
      "CREATE UNIQUE INDEX \"ranked_blocks_player_number_idx\" ON \"ranked_blocks\" USING btree (\"player_id\",\"number\");",
      "CREATE INDEX \"ranked_blocks_player_status_idx\" ON \"ranked_blocks\" USING btree (\"player_id\",\"status\");",
      "CREATE INDEX \"ranked_games_block_idx\" ON \"ranked_games\" USING btree (\"block_id\");",
      "CREATE INDEX \"ranked_games_player_played_idx\" ON \"ranked_games\" USING btree (\"player_id\",\"played_at\");",
      "CREATE INDEX \"ranked_games_teammate_idx\" ON \"ranked_games\" USING btree (\"teammate_player_id\");",
      "CREATE UNIQUE INDEX \"ranked_games_player_match_idx\" ON \"ranked_games\" USING btree (\"player_id\",\"riot_match_id\");",
      "CREATE INDEX \"account_matches_recent_idx\" ON \"account_matches\" USING btree (\"account_id\",\"game_creation\");"
    ]
  },
  {
    "idx": 6,
    "tag": "0006_permissions_onboarding",
    "hash": "978d728e4bff98f876b1774293dc7aefed44d93b79d62e1007a93d645a816e9c",
    "statements": [
      "ALTER TABLE \"invites\" ADD COLUMN \"user_id\" uuid;",
      "ALTER TABLE \"users\" ADD COLUMN \"draft_lead\" boolean DEFAULT false NOT NULL;",
      "ALTER TABLE \"users\" ADD COLUMN \"setup_completed_at\" timestamp with time zone;",
      "ALTER TABLE \"invites\" ADD CONSTRAINT \"invites_user_id_users_id_fk\" FOREIGN KEY (\"user_id\") REFERENCES \"public\".\"users\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "UPDATE \"users\" SET \"setup_completed_at\" = \"created_at\" WHERE \"setup_completed_at\" IS NULL;"
    ]
  },
  {
    "idx": 7,
    "tag": "0007_auth_activation_ownership",
    "hash": "8911451b4eb1142828ff1c7c012be18d3601ecdfac797314f5f33b74665fff3a",
    "statements": [
      "CREATE TABLE \"activation_codes\" (\n\t\"id\" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t\"user_id\" uuid NOT NULL,\n\t\"code_hash\" text NOT NULL,\n\t\"created_by_user_id\" uuid,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"expires_at\" timestamp with time zone NOT NULL,\n\t\"used_at\" timestamp with time zone,\n\t\"revoked_at\" timestamp with time zone,\n\t\"failed_attempts\" integer DEFAULT 0 NOT NULL\n);",
      "ALTER TABLE \"drafts\" ADD COLUMN \"created_by_user_id\" uuid;",
      "ALTER TABLE \"users\" ADD COLUMN \"setup_progress\" jsonb;",
      "ALTER TABLE \"series\" ADD COLUMN \"created_by_user_id\" uuid;",
      "ALTER TABLE \"activation_codes\" ADD CONSTRAINT \"activation_codes_user_id_users_id_fk\" FOREIGN KEY (\"user_id\") REFERENCES \"public\".\"users\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "CREATE UNIQUE INDEX \"activation_codes_hash_idx\" ON \"activation_codes\" USING btree (\"code_hash\");",
      "CREATE INDEX \"activation_codes_user_idx\" ON \"activation_codes\" USING btree (\"user_id\");",
      "ALTER TABLE \"drafts\" ADD CONSTRAINT \"drafts_created_by_user_id_users_id_fk\" FOREIGN KEY (\"created_by_user_id\") REFERENCES \"public\".\"users\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "ALTER TABLE \"series\" ADD CONSTRAINT \"series_created_by_user_id_users_id_fk\" FOREIGN KEY (\"created_by_user_id\") REFERENCES \"public\".\"users\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "CREATE INDEX \"drafts_created_by_idx\" ON \"drafts\" USING btree (\"created_by_user_id\");",
      "UPDATE \"drafts\" SET \"created_by_user_id\" = \"controller_user_id\" WHERE \"created_by_user_id\" IS NULL AND \"controller_user_id\" IS NOT NULL AND \"controller_user_id\" IN (SELECT \"id\" FROM \"users\");",
      "UPDATE \"series\" SET \"created_by_user_id\" = (SELECT d.\"created_by_user_id\" FROM \"drafts\" d WHERE d.\"series_id\" = \"series\".\"id\" AND d.\"created_by_user_id\" IS NOT NULL ORDER BY d.\"game_number\" ASC LIMIT 1) WHERE \"created_by_user_id\" IS NULL;",
      "UPDATE \"users\" SET \"role\" = 'player' WHERE \"role\" = 'coach';",
      "UPDATE \"users\" SET \"draft_lead\" = false WHERE \"draft_lead\" = true;",
      "UPDATE \"invites\" SET \"expires_at\" = now() WHERE \"used_at\" IS NULL AND \"expires_at\" > now();"
    ]
  },
  {
    "idx": 8,
    "tag": "0008_password_signin",
    "hash": "f41bc423cd2802193b2ac154b2830e4d1ff4732fb1e4560d9740c6b49c931ca1",
    "statements": [
      "ALTER TABLE \"users\" ADD COLUMN \"must_change_password\" boolean DEFAULT false NOT NULL;",
      "ALTER TABLE \"users\" ADD COLUMN \"temporary_password_expires_at\" timestamp with time zone;",
      "UPDATE \"activation_codes\" SET \"revoked_at\" = now() WHERE \"used_at\" IS NULL AND \"revoked_at\" IS NULL;"
    ]
  },
  {
    "idx": 9,
    "tag": "0009_separate_admin_account",
    "hash": "95f8e116f59255f81da6efa7dd74a907140a3c5c52789050c98f36ed124230e9",
    "statements": [
      "-- One-time account split for the team's deployment: the owner account \"ascend\" carried both the\n-- administration and the owner's player profile. Afterwards:\n--   * \"adminascend\" is a new admin-only account (owner role, no player profile, no Riot accounts,\n--     no pools, no drafts) that signs in with the same password \"ascend\" had;\n--   * \"ascend\" keeps everything it had (profile, Riot accounts, pools, drafts, journal, sessions)\n--     and becomes a normal player account.\n-- Guarded: does nothing on a deployment without such an \"ascend\" owner, or when \"adminascend\"\n-- already exists; the admin is created before \"ascend\" is demoted, so an admin always remains.\nINSERT INTO \"users\" (\"username\", \"display_name\", \"password_hash\", \"role\", \"player_id\", \"is_active\", \"must_change_password\", \"setup_completed_at\")\nSELECT 'adminascend', 'adminascend', u.\"password_hash\", 'owner', NULL, true, false, now()\nFROM \"users\" u\nWHERE lower(u.\"username\") = 'ascend' AND u.\"role\" = 'owner' AND u.\"is_active\" AND u.\"player_id\" IS NOT NULL AND u.\"password_hash\" IS NOT NULL\n  AND NOT EXISTS (SELECT 1 FROM \"users\" a WHERE lower(a.\"username\") = 'adminascend');",
      "UPDATE \"users\" SET \"role\" = 'player', \"must_change_password\" = false, \"setup_completed_at\" = coalesce(\"setup_completed_at\", now()), \"updated_at\" = now()\nWHERE lower(\"username\") = 'ascend' AND \"role\" = 'owner' AND \"player_id\" IS NOT NULL\n  AND EXISTS (SELECT 1 FROM \"users\" a WHERE lower(a.\"username\") = 'adminascend' AND a.\"role\" = 'owner' AND a.\"is_active\" AND a.\"player_id\" IS NULL AND a.\"password_hash\" IS NOT NULL);"
    ]
  },
  {
    "idx": 10,
    "tag": "0010_season_history_pro_patches",
    "hash": "79edb8854a2bbb84c0548fe46853415a04fea199062c6897128588fd764d435c",
    "statements": [
      "ALTER TABLE \"riot_accounts\" ADD COLUMN \"history_backfill\" jsonb;",
      "-- Professional games were stored under Riot's public year-based patch names (\"26.20\") while\n-- every Riot API source uses the client version (\"16.20\") for the same patch, so pro evidence\n-- never lined up with the current patch. Rename to the client version and rebuild the derived\n-- pro statistics from the games (the aggregate job does that on its next run). Nothing happens\n-- when no year-named pro game exists.\nDELETE FROM \"champion_role_stats\" WHERE \"source\" = 'pro' AND EXISTS (SELECT 1 FROM \"pro_games\" WHERE \"patch\" ~ '^(2[5-9]|[3-9][0-9])\\.[0-9]+$');",
      "DELETE FROM \"champion_ban_stats\" WHERE \"source\" = 'pro' AND EXISTS (SELECT 1 FROM \"pro_games\" WHERE \"patch\" ~ '^(2[5-9]|[3-9][0-9])\\.[0-9]+$');",
      "DELETE FROM \"champion_matchups\" WHERE \"source\" = 'pro' AND EXISTS (SELECT 1 FROM \"pro_games\" WHERE \"patch\" ~ '^(2[5-9]|[3-9][0-9])\\.[0-9]+$');",
      "DELETE FROM \"champion_synergies\" WHERE \"source\" = 'pro' AND EXISTS (SELECT 1 FROM \"pro_games\" WHERE \"patch\" ~ '^(2[5-9]|[3-9][0-9])\\.[0-9]+$');",
      "DELETE FROM \"stat_periods\" WHERE \"source\" = 'pro' AND EXISTS (SELECT 1 FROM \"pro_games\" WHERE \"patch\" ~ '^(2[5-9]|[3-9][0-9])\\.[0-9]+$');",
      "DELETE FROM \"stat_region_periods\" WHERE \"source\" = 'pro' AND EXISTS (SELECT 1 FROM \"pro_games\" WHERE \"patch\" ~ '^(2[5-9]|[3-9][0-9])\\.[0-9]+$');",
      "DELETE FROM \"stat_rank_periods\" WHERE \"source\" = 'pro' AND EXISTS (SELECT 1 FROM \"pro_games\" WHERE \"patch\" ~ '^(2[5-9]|[3-9][0-9])\\.[0-9]+$');",
      "DELETE FROM \"pro_pick_slot_stats\" WHERE EXISTS (SELECT 1 FROM \"pro_games\" WHERE \"patch\" ~ '^(2[5-9]|[3-9][0-9])\\.[0-9]+$');",
      "UPDATE \"pro_games\" SET \"aggregated_at\" = NULL WHERE EXISTS (SELECT 1 FROM \"pro_games\" g WHERE g.\"patch\" ~ '^(2[5-9]|[3-9][0-9])\\.[0-9]+$');",
      "UPDATE \"pro_games\" SET \"patch\" = ((split_part(\"patch\", '.', 1))::int - 10)::text || '.' || split_part(\"patch\", '.', 2) WHERE \"patch\" ~ '^(2[5-9]|[3-9][0-9])\\.[0-9]+$';"
    ]
  },
  {
    "idx": 11,
    "tag": "0011_ranked_5s_mode",
    "hash": "f72dabaae5587b5c78c1265f0d3ac4890cac72ba809126d856d0fbdee52a3bee",
    "statements": [
      "ALTER TYPE \"public\".\"competition_mode\" ADD VALUE 'ranked-5s' BEFORE 'ranked-flex';"
    ]
  },
  {
    "idx": 12,
    "tag": "0012_permissions_avatars",
    "hash": "0634b7c7482d8105c12520ae331dbd828ca98cb613611ef25940905235d65f69",
    "statements": [
      "CREATE TABLE \"permission_presets\" (\n\t\"id\" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t\"name\" text NOT NULL,\n\t\"description\" text DEFAULT '' NOT NULL,\n\t\"capabilities\" jsonb NOT NULL,\n\t\"is_default\" boolean DEFAULT false NOT NULL,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "CREATE TABLE \"user_avatars\" (\n\t\"user_id\" uuid PRIMARY KEY NOT NULL,\n\t\"content_type\" text NOT NULL,\n\t\"data\" \"bytea\" NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "ALTER TABLE \"users\" ADD COLUMN \"permission_preset_id\" uuid;",
      "ALTER TABLE \"users\" ADD COLUMN \"custom_capabilities\" jsonb;",
      "ALTER TABLE \"users\" ADD COLUMN \"avatar_version\" integer;",
      "ALTER TABLE \"riot_accounts\" ADD COLUMN \"riot_id_checked_at\" timestamp with time zone;",
      "ALTER TABLE \"user_avatars\" ADD CONSTRAINT \"user_avatars_user_id_users_id_fk\" FOREIGN KEY (\"user_id\") REFERENCES \"public\".\"users\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "CREATE UNIQUE INDEX \"permission_presets_name_lower_idx\" ON \"permission_presets\" USING btree (lower(\"name\"));",
      "ALTER TABLE \"users\" ADD CONSTRAINT \"users_permission_preset_id_permission_presets_id_fk\" FOREIGN KEY (\"permission_preset_id\") REFERENCES \"public\".\"permission_presets\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "-- Two starting presets. Standard Player is the default (every existing player keeps exactly the\n-- rights they had: view everything, create drafts, manage their own profile and Riot accounts).\nINSERT INTO \"permission_presets\" (\"name\", \"description\", \"capabilities\", \"is_default\")\nVALUES\n  ('Standard Player', 'Default access: view the team, players, statistics, trends and matches; create drafts; manage their own profile and Riot accounts.', '[\"view-team\",\"view-players\",\"view-teammate-stats\",\"view-trends\",\"view-matches\",\"create-draft\",\"edit-own-profile\",\"manage-own-riot-accounts\"]'::jsonb, true),\n  ('Restricted Player', 'View the team, players and matches and manage their own profile; no drafts, trends or teammate statistics.', '[\"view-team\",\"view-players\",\"view-matches\",\"edit-own-profile\",\"manage-own-riot-accounts\"]'::jsonb, false)\nON CONFLICT DO NOTHING;"
    ]
  },
  {
    "idx": 13,
    "tag": "0013_brand_assets",
    "hash": "1e410d31843e496e6893b97be607e1140415f84f770e689eeda8dc0d9a718f21",
    "statements": [
      "CREATE TABLE \"brand_assets\" (\n\t\"kind\" text PRIMARY KEY NOT NULL,\n\t\"content_type\" text NOT NULL,\n\t\"data\" \"bytea\" NOT NULL,\n\t\"width\" integer,\n\t\"height\" integer,\n\t\"animated\" boolean DEFAULT false NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "-- A logo saved before this migration lived inline in the branding settings as a data URL; copy it\n-- into the new table (the settings value is left untouched).\nINSERT INTO \"brand_assets\" (\"kind\", \"content_type\", \"data\")\nSELECT 'logo',\n       substring(\"value\"->>'logoDataUrl' from '^data:(image/[a-z+.-]+);base64,'),\n       decode(split_part(\"value\"->>'logoDataUrl', ',', 2), 'base64')\nFROM \"app_settings\"\nWHERE \"key\" = 'branding' AND (\"value\"->>'logoDataUrl') ~ '^data:image/(png|jpeg|webp|gif|svg\\+xml);base64,'\nON CONFLICT (\"kind\") DO NOTHING;"
    ]
  },
  {
    "idx": 14,
    "tag": "0014_access_levels",
    "hash": "c91589fbe782eda3e1e7c72199c527ad4580b8b9a3fd59d66077963c7290ecca",
    "statements": [
      "ALTER TABLE \"permission_presets\" ADD COLUMN \"level_key\" text;",
      "CREATE UNIQUE INDEX \"permission_presets_level_key_idx\" ON \"permission_presets\" USING btree (\"level_key\") WHERE \"permission_presets\".\"level_key\" IS NOT NULL;",
      "-- Access levels (Phase 4): one selector per account. The two presets from 0012 become the\n-- Standard Player and Restricted Player levels, unchanged; an Administrator level is added with\n-- every delegable capability (never the owner-only ones: accounts, passwords, permissions).\n-- Nobody's access changes: players keep their preset or custom set, owners stay owners.\nUPDATE \"permission_presets\" SET \"level_key\" = 'standard' WHERE \"is_default\" AND \"level_key\" IS NULL;",
      "UPDATE \"permission_presets\" SET \"level_key\" = 'restricted' WHERE lower(\"name\") = 'restricted player' AND NOT \"is_default\" AND \"level_key\" IS NULL;",
      "UPDATE \"permission_presets\" SET \"level_key\" = 'administrator' WHERE lower(\"name\") = 'administrator' AND NOT \"is_default\" AND \"level_key\" IS NULL;",
      "INSERT INTO \"permission_presets\" (\"name\", \"description\", \"capabilities\", \"is_default\", \"level_key\")\nSELECT 'Administrator', 'Everything a player can do, plus running the team and the site: lineup, players, matches, competition settings, branding and data. Never accounts, passwords or permissions (Owner only).', '[\"view-team\",\"view-players\",\"view-teammate-stats\",\"view-trends\",\"view-matches\",\"create-draft\",\"edit-own-profile\",\"manage-own-riot-accounts\",\"manage-lineup\",\"manage-players\",\"manage-matches\",\"manage-competition\",\"manage-branding\",\"manage-data\"]'::jsonb, false, 'administrator'\nWHERE NOT EXISTS (SELECT 1 FROM \"permission_presets\" WHERE \"level_key\" = 'administrator')\n  AND NOT EXISTS (SELECT 1 FROM \"permission_presets\" WHERE lower(\"name\") = 'administrator');",
      "INSERT INTO \"permission_presets\" (\"name\", \"description\", \"capabilities\", \"is_default\", \"level_key\")\nSELECT 'Restricted Player', 'View the team, players and matches and manage their own profile; no drafts, trends or teammate statistics.', '[\"view-team\",\"view-players\",\"view-matches\",\"edit-own-profile\",\"manage-own-riot-accounts\"]'::jsonb, false, 'restricted'\nWHERE NOT EXISTS (SELECT 1 FROM \"permission_presets\" WHERE \"level_key\" = 'restricted')\n  AND NOT EXISTS (SELECT 1 FROM \"permission_presets\" WHERE lower(\"name\") = 'restricted player');"
    ]
  },
  {
    "idx": 15,
    "tag": "0015_brand_upload_chunks",
    "hash": "2a016a9708db0d639845255cada6fa0f2cb49905874a4461f7aed4601b97ccfc",
    "statements": [
      "CREATE TABLE \"brand_upload_chunks\" (\n\t\"upload_id\" uuid NOT NULL,\n\t\"kind\" text NOT NULL,\n\t\"idx\" integer NOT NULL,\n\t\"data\" \"bytea\" NOT NULL,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\tCONSTRAINT \"brand_upload_chunks_upload_id_idx_pk\" PRIMARY KEY(\"upload_id\",\"idx\")\n);"
    ]
  },
  {
    "idx": 16,
    "tag": "0016_phase5_profiles",
    "hash": "f960d81502aebbc270b59e16f959470ca37480bddb69ea2ec081c7afe7e0e5e7",
    "statements": [
      "CREATE TABLE \"player_role_pools\" (\n\t\"player_id\" uuid NOT NULL,\n\t\"role\" \"role\" NOT NULL,\n\t\"champion_id\" text NOT NULL,\n\t\"position\" integer DEFAULT 0 NOT NULL,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "CREATE TABLE \"player_tags\" (\n\t\"player_id\" uuid PRIMARY KEY NOT NULL,\n\t\"tags\" jsonb DEFAULT '[]'::jsonb NOT NULL,\n\t\"inputs_hash\" text DEFAULT '' NOT NULL,\n\t\"computed_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "ALTER TABLE \"players\" ADD COLUMN \"additional_roles\" jsonb DEFAULT '[]'::jsonb NOT NULL;",
      "ALTER TABLE \"players\" ADD COLUMN \"featured_champion_id\" text;",
      "ALTER TABLE \"players\" ADD COLUMN \"card_accent\" text;",
      "ALTER TABLE \"account_matches\" ADD COLUMN \"kills\" integer;",
      "ALTER TABLE \"account_matches\" ADD COLUMN \"deaths\" integer;",
      "ALTER TABLE \"account_matches\" ADD COLUMN \"assists\" integer;",
      "ALTER TABLE \"account_matches\" ADD COLUMN \"cs\" integer;",
      "ALTER TABLE \"account_matches\" ADD COLUMN \"damage\" integer;",
      "ALTER TABLE \"account_matches\" ADD COLUMN \"vision_score\" integer;",
      "ALTER TABLE \"series\" ADD COLUMN \"draft_rules\" text DEFAULT 'standard' NOT NULL;",
      "ALTER TABLE \"player_role_pools\" ADD CONSTRAINT \"player_role_pools_player_id_players_id_fk\" FOREIGN KEY (\"player_id\") REFERENCES \"public\".\"players\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"player_role_pools\" ADD CONSTRAINT \"player_role_pools_champion_id_champions_id_fk\" FOREIGN KEY (\"champion_id\") REFERENCES \"public\".\"champions\"(\"id\") ON DELETE restrict ON UPDATE no action;",
      "ALTER TABLE \"player_tags\" ADD CONSTRAINT \"player_tags_player_id_players_id_fk\" FOREIGN KEY (\"player_id\") REFERENCES \"public\".\"players\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "CREATE UNIQUE INDEX \"role_pool_player_role_champion_idx\" ON \"player_role_pools\" USING btree (\"player_id\",\"role\",\"champion_id\");"
    ]
  },
  {
    "idx": 17,
    "tag": "0017_phase6_identity",
    "hash": "9c4e2edadac19df0a0319f06507cf4f231244421f52620eb800bee51d92e4a7d",
    "statements": [
      "CREATE TABLE \"champion_skins\" (\n\t\"champion_id\" text NOT NULL,\n\t\"num\" integer NOT NULL,\n\t\"skin_id\" text NOT NULL,\n\t\"name\" text NOT NULL,\n\t\"first_seen_version\" text NOT NULL,\n\t\"last_seen_version\" text NOT NULL,\n\t\"is_active\" boolean DEFAULT true NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\tCONSTRAINT \"champion_skins_champion_id_num_pk\" PRIMARY KEY(\"champion_id\",\"num\")\n);",
      "ALTER TABLE \"players\" ADD COLUMN \"featured_skin_num\" integer;",
      "ALTER TABLE \"champion_skins\" ADD CONSTRAINT \"champion_skins_champion_id_champions_id_fk\" FOREIGN KEY (\"champion_id\") REFERENCES \"public\".\"champions\"(\"id\") ON DELETE cascade ON UPDATE no action;"
    ]
  },
  {
    "idx": 18,
    "tag": "0018_phase6_accounts",
    "hash": "667e4b53c51da394dfa09b8ab464fbd2ea3650be7ceb6d94a8cde5dd61c644cd",
    "statements": [
      "-- Main and Alt accounts (Phase 6): each player has exactly one Main linked account; every\n-- other linked account is an Alt. Labels only: no account, PUUID, match or statistic changes,\n-- and Alt accounts keep counting in every statistic.\n-- For each player: the account already labelled main (preferring the one matching the player's\n-- Riot ID, then the oldest) stays main; any further \"main\" (and the retired \"role\" label) becomes\n-- \"alt\"; a player with linked accounts but no main gets their oldest account as main.\nWITH ranked AS (\n  SELECT a.id,\n         row_number() OVER (\n           PARTITION BY a.player_id\n           ORDER BY (a.label = 'main') DESC,\n                    (lower(a.game_name || '#' || a.tag_line) = lower(coalesce(p.riot_id, ''))) DESC,\n                    a.created_at ASC,\n                    a.id ASC\n         ) AS rn\n  FROM riot_accounts a\n  JOIN players p ON p.id = a.player_id\n  WHERE a.player_id IS NOT NULL AND a.label IN ('main', 'alt', 'role')\n)\nUPDATE riot_accounts r\nSET label = CASE WHEN ranked.rn = 1 THEN 'main' ELSE 'alt' END\nFROM ranked\nWHERE r.id = ranked.id AND r.label IS DISTINCT FROM (CASE WHEN ranked.rn = 1 THEN 'main' ELSE 'alt' END);",
      "CREATE UNIQUE INDEX \"riot_accounts_one_main_idx\" ON \"riot_accounts\" USING btree (\"player_id\") WHERE \"riot_accounts\".\"label\" = 'main' AND \"riot_accounts\".\"player_id\" IS NOT NULL;"
    ]
  },
  {
    "idx": 19,
    "tag": "0019_phase6_backgrounds",
    "hash": "39ae54d066d36a787d8e9769b172f8365ebdad19e87e512e340c34416d333cd4",
    "statements": [
      "-- Separate sign-in and app backgrounds (Phase 6). The existing \"background\" image stays the\n-- sign-in background; a copy becomes the app background, so the site looks exactly as before\n-- until an admin changes either one. Nothing is deleted; no copy is made when there is no\n-- background or an app background already exists.\nINSERT INTO brand_assets (kind, content_type, data, width, height, animated, updated_at)\nSELECT 'appBackground', content_type, data, width, height, animated, updated_at FROM brand_assets WHERE kind = 'background'\nON CONFLICT (kind) DO NOTHING;",
      "INSERT INTO brand_assets (kind, content_type, data, width, height, animated, updated_at)\nSELECT 'appBackground-static', content_type, data, width, height, animated, updated_at FROM brand_assets WHERE kind = 'background-static'\n  AND NOT EXISTS (SELECT 1 FROM brand_assets WHERE kind = 'appBackground' AND updated_at <> (SELECT updated_at FROM brand_assets WHERE kind = 'background'))\nON CONFLICT (kind) DO NOTHING;"
    ]
  },
  {
    "idx": 20,
    "tag": "0020_phase6_access_groups",
    "hash": "869c39eb0356921f134077661b8b74985f388b44102a4c8df5d028e1ea0d91dc",
    "statements": [
      "ALTER TABLE \"users\" ADD COLUMN \"access_groups\" jsonb DEFAULT '[]'::jsonb NOT NULL;"
    ]
  },
  {
    "idx": 21,
    "tag": "0021_p7_draft_side",
    "hash": "222a80cd15f662989e7a4433ec87eadc2befa488c4c671dce10523c6abb92d94",
    "statements": [
      "ALTER TABLE \"drafts\" ADD COLUMN \"side_confirmed\" boolean DEFAULT true NOT NULL;"
    ]
  },
  {
    "idx": 22,
    "tag": "0022_p7_ranked_ban_recount",
    "hash": "75a4497ef84af3b4c16c887f5d848a46b9afb2329e2103d5d9b232c4cda1a7f6",
    "statements": [
      "-- Ranked ban counts are \"games in which the champion was banned\". Earlier aggregation counted a\n-- champion banned by both teams in the same game twice. Recount the derived ranked ban table from\n-- the stored matches (raw match and ban rows are kept and not modified). Aggregation batches wait\n-- on the lock and add their own, not yet aggregated, matches afterwards.\nLOCK TABLE \"champion_ban_stats\" IN SHARE ROW EXCLUSIVE MODE;",
      "DELETE FROM \"champion_ban_stats\" WHERE \"source\" = 'ranked';",
      "INSERT INTO \"champion_ban_stats\" (\"patch\", \"source\", \"tier_band\", \"champion_id\", \"bans\", \"updated_at\")\nSELECT m.\"patch\", 'ranked',\n       CASE WHEN upper(coalesce(m.\"tier_band\", '')) IN ('CHALLENGER', 'GRANDMASTER', 'MASTER', 'DIAMOND', 'EMERALD') THEN upper(m.\"tier_band\") ELSE 'MASTER+' END,\n       c.\"id\", count(DISTINCT b.\"match_id\")::int, now()\nFROM \"ranked_bans\" b\nJOIN \"ranked_matches\" m ON m.\"match_id\" = b.\"match_id\"\nJOIN \"champions\" c ON c.\"key\" = b.\"champion_key\"\nWHERE m.\"aggregated_at\" IS NOT NULL\nGROUP BY 1, 3, 4;",
      "INSERT INTO \"app_settings\" (\"key\", \"value\", \"updated_at\") VALUES ('stats_version', to_jsonb(now()::text), now())\nON CONFLICT (\"key\") DO UPDATE SET \"value\" = excluded.\"value\", \"updated_at\" = now();"
    ]
  },
  {
    "idx": 23,
    "tag": "0023_p7_blocks",
    "hash": "faa2c05858712aee951bd4a0abbb598651a1ba5d126c2f2c87fceb9f7b6e5ec6",
    "statements": [
      "ALTER TABLE \"ranked_blocks\" ADD COLUMN \"planned_games\" integer;",
      "ALTER TABLE \"ranked_blocks\" ADD COLUMN \"focus\" text;",
      "ALTER TABLE \"ranked_games\" ADD COLUMN \"not_played_with\" jsonb DEFAULT '[]'::jsonb NOT NULL;",
      "CREATE INDEX \"account_matches_match_idx\" ON \"account_matches\" USING btree (\"match_id\");",
      "-- Blocks started before sizes were chosen were six-game blocks. Their focus at the time was not\n-- recorded, so it stays empty rather than being guessed.\nUPDATE \"ranked_blocks\" SET \"planned_games\" = 6 WHERE \"planned_games\" IS NULL;"
    ]
  },
  {
    "idx": 24,
    "tag": "0024_p7_unset_primary_role",
    "hash": "848393868939308fb0a354f7a110c3411f036e37114fb0957e6358626728153a",
    "statements": [
      "ALTER TABLE \"players\" ALTER COLUMN \"primary_role\" DROP NOT NULL;",
      "-- Accounts were created with a placeholder primary role (\"Mid\") that the player never chose.\n-- Clear it only where it is certainly that placeholder: the account has not finished setup and\n-- the profile holds nothing a person entered (no champions, no other roles) and is in no lineup.\n-- Every other player keeps their role exactly as it is.\nUPDATE \"players\" p SET \"primary_role\" = NULL, \"updated_at\" = now()\nWHERE EXISTS (SELECT 1 FROM \"users\" u WHERE u.\"player_id\" = p.\"id\" AND u.\"setup_completed_at\" IS NULL)\n  AND p.\"secondary_role\" IS NULL\n  AND coalesce(jsonb_array_length(p.\"additional_roles\"), 0) = 0\n  AND NOT EXISTS (SELECT 1 FROM \"player_champion_pools\" c WHERE c.\"player_id\" = p.\"id\")\n  AND NOT EXISTS (SELECT 1 FROM \"player_role_pools\" r WHERE r.\"player_id\" = p.\"id\")\n  AND NOT EXISTS (SELECT 1 FROM \"lineup_slots\" s WHERE s.\"player_id\" = p.\"id\");"
    ]
  },
  {
    "idx": 25,
    "tag": "0025_p7_skin_kinds",
    "hash": "69559660993c93a60bb3120f49f4c869753a748a59b7812f3e50846095a9abde",
    "statements": [
      "ALTER TABLE \"champion_skins\" ADD COLUMN \"kind\" text DEFAULT 'unknown' NOT NULL;",
      "ALTER TABLE \"champion_skins\" ADD COLUMN \"parent_num\" integer;",
      "ALTER TABLE \"champion_skins\" ADD COLUMN \"splash_status\" text DEFAULT 'unknown' NOT NULL;",
      "ALTER TABLE \"champion_skins\" ADD COLUMN \"splash_signature\" text;",
      "ALTER TABLE \"champion_skins\" ADD COLUMN \"splash_checked_at\" timestamp with time zone;",
      "-- Data Dragon lists every chroma as its own skin entry (\"Base (Variant)\"), and chromas have no\n-- splash illustration. Until the next champion sync records Riot's own parent marker, classify\n-- the stored rows by that pattern: an entry is a chroma when another skin of the same champion\n-- carries exactly its base name. Everything else is a skin.\nUPDATE \"champion_skins\" c SET \"kind\" = 'chroma', \"parent_num\" = p.\"num\"\nFROM \"champion_skins\" p\nWHERE p.\"champion_id\" = c.\"champion_id\" AND p.\"num\" <> c.\"num\"\n  AND c.\"name\" ~ '^.+ \\([^()]+\\)$'\n  AND p.\"name\" = regexp_replace(c.\"name\", ' \\([^()]+\\)$', '');",
      "UPDATE \"champion_skins\" SET \"kind\" = 'skin' WHERE \"kind\" = 'unknown';",
      "-- A card that shows a chroma (which has no splash of its own) shows its parent skin instead:\n-- the same illustration family. Only the artwork number changes; nothing else about the player.\nUPDATE \"players\" pl SET \"featured_skin_num\" = c.\"parent_num\"\nFROM \"champion_skins\" c\nWHERE c.\"champion_id\" = pl.\"featured_champion_id\" AND c.\"num\" = pl.\"featured_skin_num\"\n  AND c.\"kind\" = 'chroma' AND c.\"parent_num\" IS NOT NULL;"
    ]
  },
  {
    "idx": 26,
    "tag": "0026_p7_match_details",
    "hash": "0ae5ebe7646cdf966dfd01fad722b323b9b06dfbc9f71a5da45a4a7ff1c82424",
    "statements": [
      "CREATE TABLE \"match_details\" (\n\t\"match_id\" text PRIMARY KEY NOT NULL,\n\t\"platform\" text,\n\t\"queue_id\" integer,\n\t\"game_creation\" bigint NOT NULL,\n\t\"game_duration\" integer NOT NULL,\n\t\"game_version\" text,\n\t\"teams\" jsonb NOT NULL,\n\t\"participants\" jsonb NOT NULL,\n\t\"stored_at\" timestamp with time zone DEFAULT now() NOT NULL\n);"
    ]
  },
  {
    "idx": 27,
    "tag": "0027_p9_block_featured_champion",
    "hash": "bfc70839b86754625b1ff6021788d55b45d75d338e0ace5b792d6722d8e4c0fa",
    "statements": [
      "ALTER TABLE \"ranked_blocks\" ADD COLUMN \"featured_champion_id\" text;"
    ]
  },
  {
    "idx": 28,
    "tag": "0028_p9_match_timelines",
    "hash": "74b26d96d8b4d414365a27212e467a7407af4569536e1d823fe46deac0b727ac",
    "statements": [
      "CREATE TABLE \"match_timelines\" (\n\t\"match_id\" text PRIMARY KEY NOT NULL,\n\t\"platform\" text,\n\t\"participants\" jsonb NOT NULL,\n\t\"stored_at\" timestamp with time zone DEFAULT now() NOT NULL\n);"
    ]
  },
  {
    "idx": 29,
    "tag": "0029_p10_team_access",
    "hash": "f29b63cbcd384676dbe993c3022e71feee091035e8f436e64263f82c3579d584",
    "statements": [
      "ALTER TABLE \"players\" ADD COLUMN \"team_member\" boolean DEFAULT true NOT NULL;",
      "-- Admin Mode is the Owner's alone (Phase 10): the site-setting capabilities and the access groups\n-- that opened Admin pages are retired. Remove them from stored lists (reads already ignore them).\nUPDATE \"permission_presets\" SET \"capabilities\" = (SELECT coalesce(jsonb_agg(c), '[]'::jsonb) FROM jsonb_array_elements_text(\"capabilities\") AS c WHERE c NOT IN ('manage-competition', 'manage-branding', 'manage-data')) WHERE \"capabilities\" ?| array['manage-competition', 'manage-branding', 'manage-data'];",
      "UPDATE \"users\" SET \"custom_capabilities\" = (SELECT coalesce(jsonb_agg(c), '[]'::jsonb) FROM jsonb_array_elements_text(\"custom_capabilities\") AS c WHERE c NOT IN ('manage-competition', 'manage-branding', 'manage-data')) WHERE \"custom_capabilities\" IS NOT NULL AND \"custom_capabilities\" ?| array['manage-competition', 'manage-branding', 'manage-data'];",
      "UPDATE \"users\" SET \"access_groups\" = (SELECT coalesce(jsonb_agg(g), '[]'::jsonb) FROM jsonb_array_elements_text(\"access_groups\") AS g WHERE g NOT IN ('draft-settings-manager', 'branding-manager', 'data-manager')) WHERE \"access_groups\" ?| array['draft-settings-manager', 'branding-manager', 'data-manager'];",
      "-- The built-in \"Administrator\" level no longer administers anything: it runs the team from the\n-- ordinary pages. Renamed so nobody mistakes it for Admin Mode (kept if the name is taken).\nUPDATE \"permission_presets\" SET \"name\" = 'Team Manager', \"description\" = 'Everything a player can do, plus running the team from the ordinary pages: the lineup, other players'' profiles and any match. Never Admin Mode, accounts or site settings (Owner only).', \"updated_at\" = now() WHERE \"level_key\" = 'administrator' AND lower(\"name\") = 'administrator' AND NOT EXISTS (SELECT 1 FROM \"permission_presets\" p WHERE lower(p.\"name\") = 'team manager');"
    ]
  },
  {
    "idx": 30,
    "tag": "0030_p11_rank_queue",
    "hash": "2fb46d6f0c53b5e31bd7c0b2a842b766866adda3352b2b4b89cf312a1e744bac",
    "statements": [
      "ALTER TABLE \"riot_accounts\" ADD COLUMN \"rank_queue\" text;"
    ]
  },
  {
    "idx": 31,
    "tag": "0031_p11_retire_other_coach",
    "hash": "0a5a76834609ced0dde407b8b369313497a094510fbe9d26ae7d700515e30225",
    "statements": [
      "-- Phase 11: retire the \"Other players\" group and the Coach role, without deleting anything.\n-- Every profile becomes an ordinary team profile (team membership itself is players.team_member);\n-- old draft and match snapshots keep their own copy and are not touched.\nUPDATE \"players\" SET \"group\" = 'main' WHERE \"group\" = 'other';",
      "-- The Coach role was already treated as a player (migration 0007); any account still stored with it becomes one.\nUPDATE \"users\" SET \"role\" = 'player' WHERE \"role\" = 'coach';",
      "-- Neither value can come back by accident (a default, an old script, a stale form).\nALTER TABLE \"players\" ADD CONSTRAINT \"players_group_retired_other\" CHECK (\"group\" = 'main');",
      "ALTER TABLE \"users\" ADD CONSTRAINT \"users_role_retired_coach\" CHECK (\"role\" <> 'coach');"
    ]
  },
  {
    "idx": 32,
    "tag": "0032_p13_card_studio",
    "hash": "40e6b87a4423cda518e4a8a0d9c58d2607f600be4957b2bc222ad6866eb2c91f",
    "statements": [
      "-- Phase 13 (Player Card Studio): additive only. A nullable style column and banner version on\n-- players (null = the card exactly as before) and a table for optional banner images.\nCREATE TABLE \"player_card_banners\" (\n\t\"player_id\" uuid PRIMARY KEY NOT NULL,\n\t\"content_type\" text NOT NULL,\n\t\"data\" \"bytea\" NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "ALTER TABLE \"players\" ADD COLUMN \"card_style\" jsonb;",
      "ALTER TABLE \"players\" ADD COLUMN \"card_banner_version\" integer;",
      "ALTER TABLE \"player_card_banners\" ADD CONSTRAINT \"player_card_banners_player_id_players_id_fk\" FOREIGN KEY (\"player_id\") REFERENCES \"public\".\"players\"(\"id\") ON DELETE cascade ON UPDATE no action;"
    ]
  },
  {
    "idx": 33,
    "tag": "0033_p15_match_summary",
    "hash": "604e59d6d0300485e0ec3a89f956198e942d353f5e4bfc92ab7ab57455d330d0",
    "statements": [
      "ALTER TABLE \"account_matches\" ADD COLUMN \"team_id\" integer;",
      "ALTER TABLE \"account_matches\" ADD COLUMN \"gold\" integer;",
      "ALTER TABLE \"account_matches\" ADD COLUMN \"wards_placed\" integer;",
      "ALTER TABLE \"account_matches\" ADD COLUMN \"team_kills\" integer;",
      "ALTER TABLE \"account_matches\" ADD COLUMN \"team_damage\" bigint;",
      "ALTER TABLE \"account_matches\" ADD COLUMN \"extra_stats\" jsonb;",
      "ALTER TABLE \"account_matches\" ADD COLUMN \"summarised_at\" timestamp with time zone;",
      "CREATE INDEX \"account_matches_unsummarised_idx\" ON \"account_matches\" USING btree (\"account_id\") WHERE \"account_matches\".\"summarised_at\" IS NULL AND \"account_matches\".\"champion_id\" IS NOT NULL;"
    ]
  },
  {
    "idx": 34,
    "tag": "0034_r6_match_links",
    "hash": "3004b81af46f4b6fa5c4f32bf81db4e7666395445cd1c4c94f71b7ddf5f363d4",
    "statements": [
      "CREATE TABLE \"team_bookmarks\" (\n\t\"id\" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t\"team_id\" uuid NOT NULL,\n\t\"riot_match_id\" text NOT NULL,\n\t\"player_id\" uuid,\n\t\"created_by_user_id\" uuid,\n\t\"note\" text DEFAULT '' NOT NULL,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "ALTER TABLE \"matches\" ADD COLUMN \"dismissed_riot_match_ids\" jsonb DEFAULT '[]'::jsonb NOT NULL;",
      "ALTER TABLE \"team_bookmarks\" ADD CONSTRAINT \"team_bookmarks_team_id_teams_id_fk\" FOREIGN KEY (\"team_id\") REFERENCES \"public\".\"teams\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"team_bookmarks\" ADD CONSTRAINT \"team_bookmarks_player_id_players_id_fk\" FOREIGN KEY (\"player_id\") REFERENCES \"public\".\"players\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"team_bookmarks\" ADD CONSTRAINT \"team_bookmarks_created_by_user_id_users_id_fk\" FOREIGN KEY (\"created_by_user_id\") REFERENCES \"public\".\"users\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "CREATE UNIQUE INDEX \"team_bookmarks_team_match_idx\" ON \"team_bookmarks\" USING btree (\"team_id\",\"riot_match_id\");"
    ]
  },
  {
    "idx": 35,
    "tag": "0035_r8_rank_snapshots",
    "hash": "09589fe5889626baf00f15c53760406dd4696eb855d5bad9c80aa86d1a131757",
    "statements": [
      "CREATE TABLE \"rank_snapshots\" (\n\t\"id\" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t\"account_id\" uuid NOT NULL,\n\t\"queue\" text NOT NULL,\n\t\"tier\" text,\n\t\"division\" text,\n\t\"league_points\" integer,\n\t\"wins\" integer,\n\t\"losses\" integer,\n\t\"captured_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "ALTER TABLE \"rank_snapshots\" ADD CONSTRAINT \"rank_snapshots_account_id_riot_accounts_id_fk\" FOREIGN KEY (\"account_id\") REFERENCES \"public\".\"riot_accounts\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "CREATE UNIQUE INDEX \"rank_snapshots_account_queue_idx\" ON \"rank_snapshots\" USING btree (\"account_id\",\"queue\",\"captured_at\");",
      "-- Tracking starts from the rank already stored for each account, at the time it was read from Riot (real data, nothing invented).\nINSERT INTO \"rank_snapshots\" (\"account_id\", \"queue\", \"tier\", \"division\", \"league_points\", \"wins\", \"losses\", \"captured_at\")\nSELECT \"id\", \"rank_queue\", \"tier\", \"division\", \"league_points\", \"ranked_wins\", \"ranked_losses\", \"rank_updated_at\"\nFROM \"riot_accounts\"\nWHERE \"tier\" IS NOT NULL AND \"rank_queue\" IN ('solo', 'flex') AND \"rank_updated_at\" IS NOT NULL AND \"owner_type\" = 'player';"
    ]
  },
  {
    "idx": 36,
    "tag": "0036_matchups_frames",
    "hash": "f407c7eeed0854e01a274d1effc70560a154f0e1cc2139d2c36c3a57f366c2f4",
    "statements": [
      "ALTER TABLE \"match_timelines\" ADD COLUMN \"frames\" jsonb;"
    ]
  },
  {
    "idx": 37,
    "tag": "0037_account_order",
    "hash": "b6690e9335e409170a70f10f41d8ad8bee187b475c7cfadbdf2978b15faa4022",
    "statements": [
      "ALTER TABLE \"riot_accounts\" ADD COLUMN \"sort_order\" integer;"
    ]
  },
  {
    "idx": 38,
    "tag": "0038_blocks_completion_rules",
    "hash": "539c4272970906fdbe3221df5e0f3b44910ea4892e6c47954ff1e5863bd37282",
    "statements": [
      "ALTER TABLE \"ranked_blocks\" ADD COLUMN \"completion_rule\" text DEFAULT 'target' NOT NULL;",
      "ALTER TABLE \"ranked_blocks\" ADD COLUMN \"completed_reason\" text;"
    ]
  },
  {
    "idx": 39,
    "tag": "0039_patterns_notes",
    "hash": "c6e9c2f0d35708700b5935c25b2d3d8f0863ada64e433aba4687d04eeed9357c",
    "statements": [
      "ALTER TABLE \"ranked_profiles\" ADD COLUMN \"notes\" text DEFAULT '' NOT NULL;"
    ]
  },
  {
    "idx": 40,
    "tag": "0040_public_profiles",
    "hash": "c17cbe3bc6956175d5b21b58700528979ed67ecf65845e88b008f31d08a97058",
    "statements": [
      "ALTER TABLE \"players\" ADD COLUMN \"public_profile\" boolean DEFAULT false NOT NULL;",
      "ALTER TABLE \"players\" ADD COLUMN \"public_name\" text;"
    ]
  },
  {
    "idx": 41,
    "tag": "0041_lineup_substitutes",
    "hash": "64d4ae57aadbe642b007d41f0564ab0586f19875d9285b889e3b82b6fa5db2f9",
    "statements": [
      "CREATE TABLE \"lineup_substitutes\" (\n\t\"lineup_id\" uuid NOT NULL,\n\t\"role\" \"role\" NOT NULL,\n\t\"player_id\" uuid NOT NULL\n);",
      "ALTER TABLE \"lineup_substitutes\" ADD CONSTRAINT \"lineup_substitutes_lineup_id_lineups_id_fk\" FOREIGN KEY (\"lineup_id\") REFERENCES \"public\".\"lineups\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"lineup_substitutes\" ADD CONSTRAINT \"lineup_substitutes_player_id_players_id_fk\" FOREIGN KEY (\"player_id\") REFERENCES \"public\".\"players\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "CREATE UNIQUE INDEX \"lineup_substitute_role_idx\" ON \"lineup_substitutes\" USING btree (\"lineup_id\",\"role\");"
    ]
  },
  {
    "idx": 42,
    "tag": "0042_retire_trends_capability",
    "hash": "bc5629f84a1cfc249a1441d28b3e5f15a7a9abace17c4d6a5e2ae07530ac543d",
    "statements": [
      "-- Meta & Trends was removed: the \"view-trends\" capability no longer exists. Take it out of stored\n-- lists (it is already ignored on read), and reword the two built-in access levels that still\n-- describe trends (and drafts), only where the text is still the seeded one, so an Owner's own\n-- wording is kept. Text and capability lists only; no row is deleted.\nUPDATE \"permission_presets\" SET \"capabilities\" = (SELECT coalesce(jsonb_agg(c), '[]'::jsonb) FROM jsonb_array_elements_text(\"capabilities\") AS c WHERE c <> 'view-trends') WHERE \"capabilities\" @> '[\"view-trends\"]'::jsonb;",
      "UPDATE \"users\" SET \"custom_capabilities\" = (SELECT coalesce(jsonb_agg(c), '[]'::jsonb) FROM jsonb_array_elements_text(\"custom_capabilities\") AS c WHERE c <> 'view-trends') WHERE \"custom_capabilities\" @> '[\"view-trends\"]'::jsonb;",
      "UPDATE \"permission_presets\" SET \"description\" = 'Default access: view the team, players, statistics and matches; manage their own profile and Riot accounts.' WHERE \"level_key\" = 'standard' AND \"description\" = 'Default access: view the team, players, statistics, trends and matches; create drafts; manage their own profile and Riot accounts.';",
      "UPDATE \"permission_presets\" SET \"description\" = 'View the team, players and matches and manage their own profile; no teammate statistics.' WHERE \"level_key\" = 'restricted' AND \"description\" = 'View the team, players and matches and manage their own profile; no drafts, trends or teammate statistics.';"
    ]
  },
  {
    "idx": 43,
    "tag": "0043_audit_events",
    "hash": "3764195bfe7592ed36dfa3eeb2cb5697fc95a28cd840c66c99de063e8467f3fa",
    "statements": [
      "-- The admin activity record (server/audit/log.ts): append-only, no foreign keys, so a record\n-- outlives a deleted account. Row Level Security on: the app, as the table's owner, is exempt;\n-- any other role (such as Supabase's Data API roles) sees no rows.\nCREATE TABLE \"audit_events\" (\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"actor_user_id\" uuid,\n\t\"actor_name\" text,\n\t\"action\" text NOT NULL,\n\t\"target_type\" text,\n\t\"target_id\" text,\n\t\"target_name\" text,\n\t\"details\" jsonb DEFAULT '{}'::jsonb NOT NULL\n);",
      "CREATE INDEX \"audit_events_at_idx\" ON \"audit_events\" USING btree (\"at\");",
      "ALTER TABLE \"audit_events\" ENABLE ROW LEVEL SECURITY;"
    ]
  },
  {
    "idx": 44,
    "tag": "0044_row_level_security",
    "hash": "396e5c0015badb645d44c76bce4f05f78e4cc23982e83bd5a126bf1a6cef0f26",
    "statements": [
      "-- Row Level Security on every application table, with no policies.\n--\n-- UNIIVERSE reaches its database only through its own server, as the database user that owns\n-- these tables; an owner is not subject to Row Level Security, so the app keeps full access.\n-- Supabase also exposes the public schema through its Data API (REST) to the \"anon\" and\n-- \"authenticated\" roles. With RLS on and no policy, those roles see no rows and can change none,\n-- so the anon key alone can never read accounts, sessions or player data.\n--\n-- Only tables owned by the user running this migration (the app's own user) are changed, so the\n-- app can never lock itself out. Nothing is read, written or deleted. Reversible per table with\n-- ALTER TABLE ... DISABLE ROW LEVEL SECURITY.\nDO $$\nDECLARE t record;\nBEGIN\n  FOR t IN\n    SELECT c.relname\n    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace\n    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relowner = (SELECT oid FROM pg_roles WHERE rolname = current_user) AND NOT c.relrowsecurity\n  LOOP\n    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.relname);\n  END LOOP;\nEND $$;"
    ]
  },
  {
    "idx": 45,
    "tag": "0045_keep_product_name",
    "hash": "351a6f832fb4822ae59b141d58608c327e9491eaa34e95cb48511d7e7368247d",
    "statements": [
      "-- White-label (Phase 4): the app's names are settings, and a new install starts with neutral ones\n-- (\"Team Hub\", domain/branding.ts). An install that already has accounts keeps the names it showed\n-- until now: \"UNIIVERSE\", unless its Owner had already saved their own team and short name.\n-- Only the \"branding\" row of app_settings is written: added when missing, and only keys it lacks\n-- are filled (existing values win). Nothing is deleted. A new, empty install is left untouched.\nINSERT INTO \"app_settings\" (\"key\", \"value\", \"updated_at\")\nSELECT 'branding', '{\"productName\":\"UNIIVERSE\",\"teamName\":\"UNIIVERSE\",\"shortName\":\"UNIIVERSE\"}'::jsonb, now()\nWHERE EXISTS (SELECT 1 FROM \"users\") AND NOT EXISTS (SELECT 1 FROM \"app_settings\" WHERE \"key\" = 'branding');",
      "UPDATE \"app_settings\"\nSET \"value\" = '{\"productName\":\"UNIIVERSE\",\"teamName\":\"UNIIVERSE\",\"shortName\":\"UNIIVERSE\"}'::jsonb || \"value\", \"updated_at\" = now()\nWHERE \"key\" = 'branding' AND jsonb_typeof(\"value\") = 'object' AND (\"value\" -> 'productName') IS NULL;"
    ]
  },
  {
    "idx": 46,
    "tag": "0046_auth_failures",
    "hash": "c5ad3a2add139aa7bf2747a54610a9a0d1f85e49189bfdd7db258a92e225628a",
    "statements": [
      "-- Failed sign-in attempts for throttling (server/auth/throttle.ts), shared by every server\n-- instance. Holds only a hash of the throttled key and a time; rows older than 15 minutes are\n-- deleted as new failures arrive. Row Level Security on: the app, as the table's owner, is\n-- exempt; any other role (such as Supabase's Data API roles) sees no rows.\nCREATE TABLE \"auth_failures\" (\n\t\"id\" serial PRIMARY KEY NOT NULL,\n\t\"key_hash\" text NOT NULL,\n\t\"at\" timestamp with time zone NOT NULL\n);",
      "CREATE INDEX \"auth_failures_key_at_idx\" ON \"auth_failures\" USING btree (\"key_hash\",\"at\");",
      "CREATE INDEX \"auth_failures_at_idx\" ON \"auth_failures\" USING btree (\"at\");",
      "ALTER TABLE \"auth_failures\" ENABLE ROW LEVEL SECURITY;"
    ]
  },
  {
    "idx": 47,
    "tag": "0047_db_egress_daily",
    "hash": "f3f657d71d14f3702b32a1e96880051f177b1fee58db6aa7c019f9f27fd8aec6",
    "statements": [
      "-- Estimated database egress per query shape and UTC day (server/db/egress.ts): every server\n-- instance adds its counts every few minutes; rows older than 35 days are deleted as new ones\n-- arrive. Holds query shapes (SQL text with literals replaced) and counts, never table values.\n-- Row Level Security on: the app, as the table's owner, is exempt; any other role sees no rows.\nCREATE TABLE \"db_egress_daily\" (\n\t\"day\" date NOT NULL,\n\t\"label\" text NOT NULL,\n\t\"sample\" text NOT NULL,\n\t\"calls\" bigint DEFAULT 0 NOT NULL,\n\t\"rows\" bigint DEFAULT 0 NOT NULL,\n\t\"bytes\" bigint DEFAULT 0 NOT NULL,\n\tCONSTRAINT \"db_egress_daily_day_label_pk\" PRIMARY KEY(\"day\",\"label\")\n);",
      "ALTER TABLE \"db_egress_daily\" ENABLE ROW LEVEL SECURITY;"
    ]
  },
  {
    "idx": 48,
    "tag": "0048_last_known_ranks",
    "hash": "7e4d9fb79d19170afe09a1fd11f0f5091e4397d98d2c9e6607aa10e63274d671",
    "statements": [
      "-- Last-known ranks of players outside the team: Match History shows them beside a match's\n-- players, with their date. Copied here from the two retired sources, the Draft's enemy scouting\n-- (draft_enemy_scouting) and the Meta & Trends ranked ladder (tracked_summoners), before those\n-- tables are dropped: per player, the newest rank either had (on a tie, the scouting row, which\n-- has a division). Unranked and undated sightings are not copied: Match History never showed\n-- them. The sources are only read. Row Level Security on: the app, as the table's owner, is\n-- exempt; any other role sees no rows.\nCREATE TABLE \"last_known_ranks\" (\n\t\"puuid\" text PRIMARY KEY NOT NULL,\n\t\"tier\" text NOT NULL,\n\t\"division\" text,\n\t\"observed_at\" timestamp with time zone NOT NULL,\n\t\"source\" text NOT NULL\n);",
      "ALTER TABLE \"last_known_ranks\" ENABLE ROW LEVEL SECURITY;",
      "INSERT INTO \"last_known_ranks\" (\"puuid\", \"tier\", \"division\", \"observed_at\", \"source\")\nSELECT DISTINCT ON (\"puuid\") \"puuid\", \"tier\", \"division\", \"observed_at\", \"source\"\nFROM (\n\tSELECT \"puuid\", \"tier\", \"division\", \"fetched_at\" AS \"observed_at\", 'draft scouting' AS \"source\"\n\tFROM \"draft_enemy_scouting\"\n\tWHERE \"puuid\" IS NOT NULL AND \"puuid\" <> '' AND \"tier\" IS NOT NULL AND \"tier\" <> 'UNRANKED' AND \"fetched_at\" IS NOT NULL\n\tUNION ALL\n\tSELECT \"puuid\", \"tier\", NULL, \"last_seen_in_league_at\", 'ranked ladder'\n\tFROM \"tracked_summoners\"\n\tWHERE \"puuid\" <> '' AND \"tier\" <> 'UNRANKED'\n) AS \"seen\"\nORDER BY \"puuid\", \"observed_at\" DESC, (\"source\" = 'draft scouting') DESC;"
    ]
  },
  {
    "idx": 49,
    "tag": "0049_social_links",
    "hash": "c2d637d32059957d3b16efa0441407847297e0273000baf3a83263cea1ec7079",
    "statements": [
      "ALTER TABLE \"players\" ADD COLUMN \"social_links\" jsonb;"
    ]
  },
  {
    "idx": 50,
    "tag": "0050_clash_scouts",
    "hash": "496dc0b8c8e6ae3dc457ff55bc78ab881a787aca8b1b4dd62b5bb192877fb7e0",
    "statements": [
      "CREATE TABLE \"clash_scout_accounts\" (\n\t\"scout_id\" uuid NOT NULL,\n\t\"team_id\" uuid NOT NULL,\n\t\"slot\" smallint NOT NULL,\n\t\"puuid\" text NOT NULL,\n\tCONSTRAINT \"clash_scout_accounts_scout_id_slot_pk\" PRIMARY KEY(\"scout_id\",\"slot\")\n);",
      "CREATE TABLE \"clash_scouts\" (\n\t\"id\" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t\"team_id\" uuid NOT NULL,\n\t\"opponent_name\" text NOT NULL,\n\t\"platform\" text NOT NULL,\n\t\"tournament_name\" text,\n\t\"content\" jsonb NOT NULL,\n\t\"players_captured\" smallint DEFAULT 0 NOT NULL,\n\t\"players_verified\" smallint DEFAULT 0 NOT NULL,\n\t\"search_text\" text DEFAULT '' NOT NULL,\n\t\"created_by\" uuid,\n\t\"updated_by\" uuid,\n\t\"archived_at\" timestamp with time zone,\n\t\"scouted_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "ALTER TABLE \"clash_scout_accounts\" ADD CONSTRAINT \"clash_scout_accounts_scout_id_clash_scouts_id_fk\" FOREIGN KEY (\"scout_id\") REFERENCES \"public\".\"clash_scouts\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"clash_scout_accounts\" ADD CONSTRAINT \"clash_scout_accounts_team_id_teams_id_fk\" FOREIGN KEY (\"team_id\") REFERENCES \"public\".\"teams\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"clash_scouts\" ADD CONSTRAINT \"clash_scouts_team_id_teams_id_fk\" FOREIGN KEY (\"team_id\") REFERENCES \"public\".\"teams\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"clash_scouts\" ADD CONSTRAINT \"clash_scouts_created_by_users_id_fk\" FOREIGN KEY (\"created_by\") REFERENCES \"public\".\"users\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "ALTER TABLE \"clash_scouts\" ADD CONSTRAINT \"clash_scouts_updated_by_users_id_fk\" FOREIGN KEY (\"updated_by\") REFERENCES \"public\".\"users\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "CREATE INDEX \"clash_scout_accounts_puuid_idx\" ON \"clash_scout_accounts\" USING btree (\"team_id\",\"puuid\");",
      "CREATE INDEX \"clash_scouts_team_idx\" ON \"clash_scouts\" USING btree (\"team_id\",\"scouted_at\");",
      "ALTER TABLE \"clash_scouts\" ENABLE ROW LEVEL SECURITY;",
      "ALTER TABLE \"clash_scout_accounts\" ENABLE ROW LEVEL SECURITY;"
    ]
  },
  {
    "idx": 51,
    "tag": "0051_public_site_copy",
    "hash": "c1022a95d1c43401be1fdd64a3ce30eaffa5438243e87179e27ec91252008c1d",
    "statements": [
      "-- The public page's words are settings (domain/public-site.ts, Admin → Branding → Public page) and\n-- start neutral: \"Welcome to <team name>.\", no sign-off, no Discord link. The original install, the\n-- one that calls itself UNIIVERSE (0045), keeps its own welcome and its community's sign-off.\n-- Only a missing \"public_site\" row is added; one an admin already saved is never touched. No\n-- Discord invitation is written here, or anywhere but by an admin.\nINSERT INTO \"app_settings\" (\"key\", \"value\", \"updated_at\")\nSELECT 'public_site', '{\"heroTitle\":\"Welcome to the UNIIVERSE.\",\"signOff\":\"Stay Legendary\"}'::jsonb, now()\nWHERE EXISTS (SELECT 1 FROM \"app_settings\" WHERE \"key\" = 'branding' AND \"value\" ->> 'productName' = 'UNIIVERSE')\nON CONFLICT (\"key\") DO NOTHING;"
    ]
  },
  {
    "idx": 52,
    "tag": "0052_data_api_grants",
    "hash": "f02e49a46e211950050fd7d18858b6dbefe9287ea815c2b929a625a4d82935b9",
    "statements": [
      "-- Supabase's Data API (PostgREST and GraphQL) answers requests as the \"anon\" and \"authenticated\"\n-- roles. UNIIVERSE does not use it: the app reaches its tables only through its own server, as the\n-- database user that owns them (docs/DATABASE_PERMISSIONS.md). Until 30 October 2026 Supabase gave\n-- both roles every privilege on each new table in public, and Row Level Security (on for every\n-- table, with no policies) kept them out of every row. From that date new tables get no grants.\n--\n-- This takes those grants back from the app's own tables and sequences, so every table is closed\n-- to the Data API however old it is, and gives the read-only backup role, where it exists\n-- (docs/BACKUPS.md), SELECT on them explicitly instead of through default privileges. Objects\n-- owned by other roles (Supabase's own) and service_role's grants are left as they are. Nothing\n-- is read, written or deleted.\n--\n-- Reversible: GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated; and the same for\n-- ALL SEQUENCES.\nDO $$\nDECLARE\n  obj record;\n  api text;\nBEGIN\n  FOR obj IN\n    SELECT c.relname, CASE WHEN c.relkind = 'S' THEN 'SEQUENCE' ELSE 'TABLE' END AS kind\n    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace\n    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'S') AND c.relowner = (SELECT oid FROM pg_roles WHERE rolname = current_user)\n  LOOP\n    FOREACH api IN ARRAY ARRAY['anon', 'authenticated'] LOOP\n      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api) THEN\n        EXECUTE format('REVOKE ALL ON %s public.%I FROM %I', obj.kind, obj.relname, api);\n      END IF;\n    END LOOP;\n    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uniiverse_backup') THEN\n      EXECUTE format('GRANT SELECT ON %s public.%I TO uniiverse_backup', obj.kind, obj.relname);\n    END IF;\n  END LOOP;\nEND $$;"
    ]
  },
  {
    "idx": 53,
    "tag": "0053_administrator_access",
    "hash": "4452b7161ab653fcbe539d232e30111dfafbd10cb4de0730b9975594e4a423bc",
    "statements": [
      "-- Administrator access as a permission an account holds, not an account of its own: an\n-- administrator keeps their player profile, Riot accounts, statistics and customisation, and may\n-- also open Admin Mode. Added false for every account: nobody becomes an administrator here. An\n-- existing administrator (the Owner, to begin with) grants it in Admin Mode → Users & Permissions, and\n-- the Owner is always one whatever this column says. No grant is needed: a column takes its\n-- table's privileges (docs/DATABASE_PERMISSIONS.md). Rollback: ALTER TABLE \"users\" DROP COLUMN \"is_admin\"\n-- (the description below is wording only).\nALTER TABLE \"users\" ADD COLUMN \"is_admin\" boolean DEFAULT false NOT NULL;",
      "-- The built-in Team Manager level still never opens Admin Mode, but Admin Mode is no longer the\n-- Owner's alone: its description says \"administrators only\" now, unless someone has edited it.\nUPDATE \"permission_presets\" SET \"description\" = 'Everything a player can do, plus running the team from the ordinary pages: the lineup, other players'' profiles and any match. Never Admin Mode, accounts or site settings (administrators only).', \"updated_at\" = now() WHERE \"level_key\" = 'administrator' AND \"description\" = 'Everything a player can do, plus running the team from the ordinary pages: the lineup, other players'' profiles and any match. Never Admin Mode, accounts or site settings (Owner only).';"
    ]
  },
  {
    "idx": 54,
    "tag": "0054_web_vitals",
    "hash": "dffd4c4d08dc99ae7a640e431d86d346f0b9b478ba8366571ab356cf72c42f9f",
    "statements": [
      "-- Field performance (src/domain/web-vitals.ts): page loads counted per UTC day, metric, bucket, page\n-- group (\"players\", never an address or id) and device class. Counts only: nothing identifies a\n-- person or an account. Written by /api/vitals and kept 35 days. Rollback: DROP TABLE \"web_vitals_daily\".\nCREATE TABLE \"web_vitals_daily\" (\n\t\"day\" date NOT NULL,\n\t\"metric\" text NOT NULL,\n\t\"page\" text NOT NULL,\n\t\"device\" text NOT NULL,\n\t\"bucket\" smallint NOT NULL,\n\t\"count\" integer DEFAULT 0 NOT NULL,\n\tCONSTRAINT \"web_vitals_daily_day_metric_page_device_bucket_pk\" PRIMARY KEY(\"day\",\"metric\",\"page\",\"device\",\"bucket\")\n);",
      "ALTER TABLE \"web_vitals_daily\" ENABLE ROW LEVEL SECURITY;",
      "-- Closed to Supabase's Data API whatever the project's default privileges, and readable by the\n-- backup role where it exists (docs/DATABASE_PERMISSIONS.md).\nDO $$ BEGIN\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN\n    REVOKE ALL ON TABLE public.web_vitals_daily FROM anon;\n  END IF;\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN\n    REVOKE ALL ON TABLE public.web_vitals_daily FROM authenticated;\n  END IF;\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uniiverse_backup') THEN\n    GRANT SELECT ON TABLE public.web_vitals_daily TO uniiverse_backup;\n  END IF;\nEND $$;"
    ]
  },
  {
    "idx": 55,
    "tag": "0055_restore_ascend_owner",
    "hash": "23acb851d8aaef73d1f6458f2433bb3e10c70f9aac8cac0cd9e088775754b64f",
    "statements": [
      "-- One-time ownership transfer for the team's deployment, the reverse of 0009. 0009 split the\n-- owner's account \"ascend\" in two: \"ascend\" kept the player profile and became a player, and a new\n-- admin-only account \"adminascend\" became the Owner. The owner wants one account again. Afterwards:\n--   * \"ascend\" is the Owner, with everything it had (profile, Riot accounts, statistics,\n--     customisation, history, password and sessions). It opens Player Mode as before; Admin Mode\n--     is the switch in its sidebar.\n--   * \"ascend\" is the only administrator: administrator access held by any other account is\n--     removed (the Owner can grant it again in Users & Permissions).\n--   * What \"adminascend\" created (Clash Scout scouts, Team Matches bookmarks, series, drafts,\n--     activation codes, invitations) is credited to \"ascend\". The audit log keeps every entry as\n--     it was.\n--   * \"adminascend\" can no longer sign in: it is a deactivated player account with no password,\n--     no sessions and no activation codes. Deleting it is a later, separate step, once this has\n--     been verified in production.\n-- Guarded: changes nothing unless \"ascend\" is an active account with a password and a player\n-- profile and \"adminascend\" is the Owner, so it does nothing on any other deployment and nothing\n-- if it ever ran again. \"ascend\" becomes the Owner before \"adminascend\" stops being one, and the\n-- whole migration is one transaction, so an Owner always exists. Each change is in the audit log.\n-- Rollback: make \"adminascend\" the Owner again with a new password (/recover with the setup key\n-- recovers any Owner account) and set \"ascend\" back to 'player'.\nDO $$\nDECLARE\n  owner_id uuid;\n  owner_name text;\n  old_id uuid;\n  old_name text;\nBEGIN\n  SELECT id, username INTO owner_id, owner_name FROM \"users\"\n  WHERE lower(\"username\") = 'ascend' AND \"is_active\" AND \"password_hash\" IS NOT NULL AND \"player_id\" IS NOT NULL;\n  SELECT id, username INTO old_id, old_name FROM \"users\"\n  WHERE lower(\"username\") = 'adminascend' AND \"role\" = 'owner';\n  IF owner_id IS NULL OR old_id IS NULL THEN\n    RETURN;\n  END IF;\n\n  -- 1. \"ascend\" is the Owner (always an administrator, so its own administrator flag is not needed).\n  UPDATE \"users\" SET \"role\" = 'owner', \"is_admin\" = false, \"updated_at\" = now() WHERE \"id\" = owner_id;\n\n  -- 2. What the admin-only account created is credited to \"ascend\".\n  UPDATE \"clash_scouts\" SET \"created_by\" = owner_id WHERE \"created_by\" = old_id;\n  UPDATE \"clash_scouts\" SET \"updated_by\" = owner_id WHERE \"updated_by\" = old_id;\n  UPDATE \"team_bookmarks\" SET \"created_by_user_id\" = owner_id WHERE \"created_by_user_id\" = old_id;\n  UPDATE \"series\" SET \"created_by_user_id\" = owner_id WHERE \"created_by_user_id\" = old_id;\n  UPDATE \"drafts\" SET \"created_by_user_id\" = owner_id WHERE \"created_by_user_id\" = old_id;\n  UPDATE \"drafts\" SET \"controller_user_id\" = owner_id WHERE \"controller_user_id\" = old_id;\n  UPDATE \"activation_codes\" SET \"created_by_user_id\" = owner_id WHERE \"created_by_user_id\" = old_id;\n  UPDATE \"invites\" SET \"created_by_user_id\" = owner_id WHERE \"created_by_user_id\" = old_id;\n\n  -- 3. \"ascend\" is the only administrator.\n  INSERT INTO \"audit_events\" (\"actor_name\", \"action\", \"target_type\", \"target_id\", \"target_name\", \"details\")\n  SELECT 'migration 0055', 'account.admin-revoke', 'user', \"id\"::text, \"username\", jsonb_build_object('reason', 'ascend is the only administrator')\n  FROM \"users\" WHERE \"is_admin\" AND \"id\" NOT IN (owner_id, old_id);\n  UPDATE \"users\" SET \"is_admin\" = false, \"updated_at\" = now() WHERE \"is_admin\" AND \"id\" <> owner_id;\n\n  -- 4. \"adminascend\" can no longer sign in, and nothing it held still works.\n  UPDATE \"users\" SET \"role\" = 'player', \"is_admin\" = false, \"is_active\" = false, \"password_hash\" = NULL, \"must_change_password\" = false, \"temporary_password_expires_at\" = NULL, \"updated_at\" = now() WHERE \"id\" = old_id;\n  DELETE FROM \"sessions\" WHERE \"user_id\" = old_id;\n  DELETE FROM \"activation_codes\" WHERE \"user_id\" = old_id;\n\n  -- 5. The audit log records the transfer.\n  INSERT INTO \"audit_events\" (\"actor_name\", \"action\", \"target_type\", \"target_id\", \"target_name\", \"details\") VALUES\n    ('migration 0055', 'account.role', 'user', owner_id::text, owner_name, jsonb_build_object('role', 'owner', 'reason', 'ownership returned to the owner''s own account')),\n    ('migration 0055', 'account.role', 'user', old_id::text, old_name, jsonb_build_object('role', 'player', 'reason', 'replaced by ' || owner_name)),\n    ('migration 0055', 'account.deactivate', 'user', old_id::text, old_name, jsonb_build_object('reason', 'password and sessions removed; deleted after verification'));\nEND $$;"
    ]
  },
  {
    "idx": 56,
    "tag": "0056_privacy_erasures",
    "hash": "0982f541bdd23d96b3a5f3567dc7f093f61a846e876fda0690f9f619f2b14394",
    "statements": [
      "-- Records of permanent personal-data erasures (src/server/privacy/erasure.ts): a reference, when,\n-- and keyed one-way tokens of the identifiers that were removed (HMAC-SHA256 under a key derived\n-- from UNIIVERSE_AUTH_SECRET, which is never stored here). No name, Riot ID, PUUID or account id.\n-- They keep an erasure in force: games synced later leave the person out, their Riot accounts are\n-- not linked again by accident, and a backup restored from before the erasure is reconciled\n-- (docs/BACKUPS.md). Additive only: nothing existing changes. Rollback: DROP TABLE \"privacy_erasures\".\nCREATE TABLE \"privacy_erasures\" (\n\t\"id\" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t\"reference\" text NOT NULL,\n\t\"erased_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"tokens\" jsonb NOT NULL,\n\t\"key_check\" text NOT NULL,\n\t\"released_at\" timestamp with time zone\n);",
      "CREATE UNIQUE INDEX \"privacy_erasures_reference_idx\" ON \"privacy_erasures\" USING btree (\"reference\");",
      "ALTER TABLE \"privacy_erasures\" ENABLE ROW LEVEL SECURITY;",
      "DO $$ BEGIN\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON TABLE public.privacy_erasures FROM anon; END IF;\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON TABLE public.privacy_erasures FROM authenticated; END IF;\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uniiverse_backup') THEN GRANT SELECT ON TABLE public.privacy_erasures TO uniiverse_backup; END IF;\nEND $$;"
    ]
  },
  {
    "idx": 57,
    "tag": "0057_participant_ranks",
    "hash": "235ba991960475f4c61bfc7403714218205cbd76718b73db1a658c9ffef73c5d",
    "statements": [
      "-- Match History's rank checks (src/server/players/participant-ranks.ts): when a member opens a\n-- match, the players whose stored rank is missing or over three days old are looked up with\n-- LEAGUE-V4 and kept here, one row per player, with both ranked queues (\"UNRANKED\" when Riot lists\n-- no entry) and the LP. The four columns are new and empty; the rows migration 0048 copied keep\n-- their Solo/Duo tier as they are. The partial index serves the daily limit on lookups. Additive\n-- only: no row or column is changed or removed, and the table keeps its Row Level Security and\n-- grants (it is not a new table). Rollback: DROP INDEX \"last_known_ranks_lookups_idx\", then drop\n-- the four columns.\nALTER TABLE \"last_known_ranks\" ADD COLUMN \"league_points\" integer;",
      "ALTER TABLE \"last_known_ranks\" ADD COLUMN \"flex_tier\" text;",
      "ALTER TABLE \"last_known_ranks\" ADD COLUMN \"flex_division\" text;",
      "ALTER TABLE \"last_known_ranks\" ADD COLUMN \"flex_league_points\" integer;",
      "CREATE INDEX \"last_known_ranks_lookups_idx\" ON \"last_known_ranks\" USING btree (\"observed_at\") WHERE \"last_known_ranks\".\"source\" = 'match lookup';"
    ]
  },
  {
    "idx": 58,
    "tag": "0058_match_details_puuids",
    "hash": "b7ff9defd2fc85d0500368b3a290c6030e6ffb465eb264a1a876f705b3625af6",
    "statements": [
      "CREATE INDEX \"match_details_puuids_idx\" ON \"match_details\" USING gin ((jsonb_path_query_array(\"participants\", '$[*].puuid'))) WITH (fastupdate=false);"
    ]
  },
  {
    "idx": 59,
    "tag": "0059_ranked_development",
    "hash": "477dc9d9322b0ee5902e8eb51a97b2c436fe3504d46dcb56875dbbe89069100e",
    "statements": [
      "-- Ranked Development (docs/RANKED_DEVELOPMENT.md): Solo Queue Blocks become sessions, with a\n-- weakness library (development_objectives), versioned If–Then plans (development_plans), and a\n-- short review on each session game. Additive and data-preserving: two new tables, new nullable or\n-- defaulted columns on ranked_blocks and ranked_games, and a backfill that keeps every block, game,\n-- note and mistake as it was:\n--   - games keep their main mistake and notes; a game with either counts as reviewed, and its\n--     mistake is also read into the shared areas (went_wrong) through the same mapping as\n--     domain/development/categories LEGACY_MISTAKE_CATEGORY;\n--   - a player's ranked focus sentence becomes their primary objective (status Practising), with\n--     the champions they chose for it; ranked_profiles itself is left untouched;\n--   - a block still in progress follows that objective and counts as active now, so it has the\n--     full idle period (twelve hours) before it ends by itself; synced games join it only from now\n--     on (collects_from), so games its player chose not to import are never added to it. Finished\n--     blocks collect nothing.\n-- The new tables get Row Level Security, no Data API grants and the backup role's SELECT\n-- (docs/DATABASE_PERMISSIONS.md). Rollback: drop the two tables and the added columns; no\n-- earlier value is changed except the new columns' backfill.\nCREATE TABLE \"development_objectives\" (\n\t\"id\" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t\"player_id\" uuid NOT NULL,\n\t\"title\" text NOT NULL,\n\t\"detail\" text DEFAULT '' NOT NULL,\n\t\"category\" text NOT NULL,\n\t\"custom_category\" text,\n\t\"role\" \"role\",\n\t\"champion_ids\" jsonb DEFAULT '[]'::jsonb NOT NULL,\n\t\"status\" text DEFAULT 'identified' NOT NULL,\n\t\"is_primary\" boolean DEFAULT false NOT NULL,\n\t\"measure\" text,\n\t\"plan_id\" uuid,\n\t\"identified_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"status_changed_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"source\" text DEFAULT 'player' NOT NULL,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "CREATE TABLE \"development_plans\" (\n\t\"id\" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t\"player_id\" uuid NOT NULL,\n\t\"objective_id\" uuid,\n\t\"if_text\" text NOT NULL,\n\t\"then_text\" text NOT NULL,\n\t\"template_key\" text,\n\t\"retired_at\" timestamp with time zone,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "ALTER TABLE \"ranked_blocks\" ADD COLUMN \"objective_id\" uuid;",
      "ALTER TABLE \"ranked_blocks\" ADD COLUMN \"plan_id\" uuid;",
      "ALTER TABLE \"ranked_blocks\" ADD COLUMN \"account_id\" uuid;",
      "ALTER TABLE \"ranked_blocks\" ADD COLUMN \"last_activity_at\" timestamp with time zone;",
      "ALTER TABLE \"ranked_blocks\" ADD COLUMN \"collects_from\" timestamp with time zone;",
      "ALTER TABLE \"ranked_blocks\" ADD COLUMN \"start_rank\" jsonb;",
      "ALTER TABLE \"ranked_blocks\" ADD COLUMN \"closing_note\" text DEFAULT '' NOT NULL;",
      "ALTER TABLE \"ranked_blocks\" ADD COLUMN \"dismissed_match_ids\" jsonb DEFAULT '[]'::jsonb NOT NULL;",
      "ALTER TABLE \"ranked_games\" ADD COLUMN \"source\" text DEFAULT 'manual' NOT NULL;",
      "ALTER TABLE \"ranked_games\" ADD COLUMN \"objective_id\" uuid;",
      "ALTER TABLE \"ranked_games\" ADD COLUMN \"review_status\" text DEFAULT 'none' NOT NULL;",
      "ALTER TABLE \"ranked_games\" ADD COLUMN \"execution\" smallint;",
      "ALTER TABLE \"ranked_games\" ADD COLUMN \"went_well\" text;",
      "ALTER TABLE \"ranked_games\" ADD COLUMN \"went_wrong\" text;",
      "ALTER TABLE \"ranked_games\" ADD COLUMN \"learning\" text DEFAULT '' NOT NULL;",
      "ALTER TABLE \"ranked_games\" ADD COLUMN \"adjustment\" text DEFAULT '' NOT NULL;",
      "ALTER TABLE \"ranked_games\" ADD COLUMN \"reviewed_at\" timestamp with time zone;",
      "ALTER TABLE \"ranked_games\" ADD COLUMN \"needs_confirmation\" boolean DEFAULT false NOT NULL;",
      "ALTER TABLE \"ranked_games\" ADD COLUMN \"alternative_block_id\" uuid;",
      "ALTER TABLE \"development_objectives\" ADD CONSTRAINT \"development_objectives_player_id_players_id_fk\" FOREIGN KEY (\"player_id\") REFERENCES \"public\".\"players\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"development_objectives\" ADD CONSTRAINT \"development_objectives_plan_id_development_plans_id_fk\" FOREIGN KEY (\"plan_id\") REFERENCES \"public\".\"development_plans\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "ALTER TABLE \"development_plans\" ADD CONSTRAINT \"development_plans_player_id_players_id_fk\" FOREIGN KEY (\"player_id\") REFERENCES \"public\".\"players\"(\"id\") ON DELETE cascade ON UPDATE no action;",
      "ALTER TABLE \"development_plans\" ADD CONSTRAINT \"development_plans_objective_id_development_objectives_id_fk\" FOREIGN KEY (\"objective_id\") REFERENCES \"public\".\"development_objectives\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "CREATE INDEX \"development_objectives_player_idx\" ON \"development_objectives\" USING btree (\"player_id\",\"status\");",
      "CREATE UNIQUE INDEX \"development_objectives_one_primary_idx\" ON \"development_objectives\" USING btree (\"player_id\") WHERE \"development_objectives\".\"is_primary\";",
      "CREATE INDEX \"development_plans_player_idx\" ON \"development_plans\" USING btree (\"player_id\",\"objective_id\");",
      "ALTER TABLE \"ranked_blocks\" ADD CONSTRAINT \"ranked_blocks_objective_id_development_objectives_id_fk\" FOREIGN KEY (\"objective_id\") REFERENCES \"public\".\"development_objectives\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "ALTER TABLE \"ranked_blocks\" ADD CONSTRAINT \"ranked_blocks_plan_id_development_plans_id_fk\" FOREIGN KEY (\"plan_id\") REFERENCES \"public\".\"development_plans\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "ALTER TABLE \"ranked_blocks\" ADD CONSTRAINT \"ranked_blocks_account_id_riot_accounts_id_fk\" FOREIGN KEY (\"account_id\") REFERENCES \"public\".\"riot_accounts\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "ALTER TABLE \"ranked_games\" ADD CONSTRAINT \"ranked_games_objective_id_development_objectives_id_fk\" FOREIGN KEY (\"objective_id\") REFERENCES \"public\".\"development_objectives\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "ALTER TABLE \"ranked_games\" ADD CONSTRAINT \"ranked_games_alternative_block_id_ranked_blocks_id_fk\" FOREIGN KEY (\"alternative_block_id\") REFERENCES \"public\".\"ranked_blocks\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "CREATE INDEX \"ranked_games_objective_idx\" ON \"ranked_games\" USING btree (\"player_id\",\"objective_id\");",
      "UPDATE \"ranked_games\" SET \"source\" = 'import' WHERE \"riot_match_id\" IS NOT NULL;",
      "UPDATE \"ranked_games\" SET \"review_status\" = 'done', \"reviewed_at\" = \"updated_at\" WHERE \"main_mistake\" IS NOT NULL OR \"notes\" <> '';",
      "UPDATE \"ranked_games\" SET \"went_wrong\" = CASE \"main_mistake\"\n  WHEN 'mechanics' THEN 'mechanics'\n  WHEN 'trading-laning' THEN 'trading'\n  WHEN 'wave-tempo' THEN 'wave-management'\n  WHEN 'vision-awareness' THEN 'vision'\n  WHEN 'macro-objectives' THEN 'objective-setup'\n  WHEN 'positioning-teamfight' THEN 'teamfighting'\n  WHEN 'decision-making' THEN 'decision-making'\n  WHEN 'mental' THEN 'mental'\n  WHEN 'other' THEN 'other'\nEND WHERE \"main_mistake\" IS NOT NULL;",
      "INSERT INTO \"development_objectives\" (\"player_id\", \"title\", \"category\", \"status\", \"is_primary\", \"champion_ids\", \"source\", \"identified_at\", \"status_changed_at\")\nSELECT p.\"player_id\", left(btrim(regexp_replace(p.\"focus\", '\\s+', ' ', 'g')), 120), 'other', 'practising', true,\n  coalesce((SELECT jsonb_agg(v.c ORDER BY v.o) FROM (VALUES (1, p.\"champion_1\"), (2, p.\"champion_2\"), (3, p.\"champion_3\")) AS v(o, c) WHERE v.c IS NOT NULL AND v.c <> ''), '[]'::jsonb),\n  'blocks-focus', p.\"created_at\", now()\nFROM \"ranked_profiles\" p WHERE btrim(p.\"focus\") <> '';",
      "UPDATE \"ranked_blocks\" b SET \"objective_id\" = o.\"id\" FROM \"development_objectives\" o WHERE o.\"player_id\" = b.\"player_id\" AND o.\"source\" = 'blocks-focus' AND b.\"status\" = 'active';",
      "UPDATE \"ranked_blocks\" SET \"last_activity_at\" = now(), \"collects_from\" = now() WHERE \"status\" = 'active';",
      "ALTER TABLE \"development_objectives\" ENABLE ROW LEVEL SECURITY;",
      "ALTER TABLE \"development_plans\" ENABLE ROW LEVEL SECURITY;",
      "-- Closed to Supabase's Data API whatever the project's default privileges, and readable by the\n-- backup role where it exists (docs/DATABASE_PERMISSIONS.md).\nDO $$ BEGIN\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN\n    REVOKE ALL ON TABLE public.development_objectives FROM anon;\n    REVOKE ALL ON TABLE public.development_plans FROM anon;\n  END IF;\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN\n    REVOKE ALL ON TABLE public.development_objectives FROM authenticated;\n    REVOKE ALL ON TABLE public.development_plans FROM authenticated;\n  END IF;\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uniiverse_backup') THEN\n    GRANT SELECT ON TABLE public.development_objectives TO uniiverse_backup;\n    GRANT SELECT ON TABLE public.development_plans TO uniiverse_backup;\n  END IF;\nEND $$;"
    ]
  },
  {
    "idx": 60,
    "tag": "0060_match_timeline_events",
    "hash": "1248c9bd5410b7f9f5a46d41a556d78099255afd9199c05606630c81af157415",
    "statements": [
      "ALTER TABLE \"match_timelines\" ADD COLUMN \"events\" jsonb;"
    ]
  },
  {
    "idx": 61,
    "tag": "0061_social_links_public",
    "hash": "1000f4c7bfe30984a79310ed8fd82538bd989709a0bff5a05121be7e87cbb4d1",
    "statements": [
      "-- Social links: one switch per link (\"Show publicly\") instead of three audiences.\n-- Each stored link { value, show } becomes { value, public }. Only the \"public\" audience is\n-- switched on (true). The team-only (\"team\") and owner-only (\"hidden\") audiences, and anything\n-- unrecognised, are switched off (false), so no link is shown to anyone who could not see it\n-- before. A link already in the new shape keeps its switch (only a JSON true counts). Each value,\n-- and anything else stored with it, is kept as it was: the pages check a value again before they\n-- show it. Entries that are not objects, empty objects and rows without links are left alone.\nUPDATE \"players\" AS p\nSET \"social_links\" = (\n  SELECT jsonb_object_agg(\n    e.key,\n    CASE\n      WHEN jsonb_typeof(e.value) = 'object' THEN\n        (e.value - 'show' - 'public')\n        || jsonb_build_object('public', COALESCE(e.value ->> 'show' = 'public', false) OR COALESCE(e.value -> 'public' = 'true'::jsonb, false))\n      ELSE e.value\n    END\n  )\n  FROM jsonb_each(p.\"social_links\") AS e(key, value)\n)\nWHERE jsonb_typeof(p.\"social_links\") = 'object' AND p.\"social_links\" <> '{}'::jsonb;"
    ]
  },
  {
    "idx": 62,
    "tag": "0062_retire_meta_trends_tables",
    "hash": "5c5a21e731d9ef79552775b93233772bfb0ce3dafb462eddf9f55305b6fd17b2",
    "statements": [
      "-- Drops the 12 tables Meta & Trends left behind (audit decision 2, about 206 MB of the database).\n-- Nothing has read or written them since the feature was removed, and no live table references\n-- them. The owner approved this on 19 Oct 2026 on two conditions, checked before it merges:\n--   1. a verified backup that holds these tables (docs/BACKUPS.md: restored and counted);\n--   2. no reads of them over at least a day (Data jobs db-usage, \"retired\").\n-- Kept: tracked_summoners (its ranks were copied to last_known_ranks by 0048), region_status,\n-- champion_change_points and the stat_*_periods tables (not part of this decision). No CASCADE:\n-- children go before the tables they reference, so a dependency nobody expected makes this\n-- migration fail instead of being dropped with them. Recovery: pg_restore --table from that\n-- backup, then revert this change.\nDROP TABLE \"ranked_participants\";",
      "DROP TABLE \"ranked_bans\";",
      "DROP TABLE \"ranked_matches\";",
      "DROP TABLE \"match_fetch_queue\";",
      "DROP TABLE \"pro_game_picks\";",
      "DROP TABLE \"pro_game_bans\";",
      "DROP TABLE \"pro_games\";",
      "DROP TABLE \"champion_matchups\";",
      "DROP TABLE \"champion_synergies\";",
      "DROP TABLE \"champion_role_stats\";",
      "DROP TABLE \"champion_ban_stats\";",
      "DROP TABLE \"pro_pick_slot_stats\";"
    ]
  },
  {
    "idx": 63,
    "tag": "0063_retire_draft_tables",
    "hash": "9c991d7172d0097ddf41353e9bbf612b3badb0d65cae1937f9151a7ac3081490",
    "statements": [
      "-- Drops what the removed Draft feature left in the database (audit decision 3): its nine tables,\n-- riot_accounts.opponent_player_id, teams.engine_config and the six enum types only they used.\n-- Nothing has read or written them since migration 0048 copied the scouted ranks Match History\n-- shows into last_known_ranks. The owner approved this on 19 Oct 2026, together with decision 2;\n-- it merges only after a verified backup that holds them (docs/BACKUPS.md: restored and counted).\n-- Kept: team_bookmarks (Team Matches), every riot_accounts row (only the opponent link goes) and\n-- every other table. No CASCADE: the two columns go first (a column takes its own index and foreign\n-- key with it), then each table after the tables that reference it, then the types, so a\n-- dependency nobody expected makes this migration fail instead of being dropped with them.\n-- Recovery: pg_restore --table from that backup, then revert this change.\nALTER TABLE \"riot_accounts\" DROP COLUMN \"opponent_player_id\";",
      "ALTER TABLE \"teams\" DROP COLUMN \"engine_config\";",
      "DROP TABLE \"draft_actions\";",
      "DROP TABLE \"draft_role_swaps\";",
      "DROP TABLE \"draft_presence\";",
      "DROP TABLE \"draft_enemy_scouting\";",
      "DROP TABLE \"matches\";",
      "DROP TABLE \"drafts\";",
      "DROP TABLE \"series\";",
      "DROP TABLE \"opponent_players\";",
      "DROP TABLE \"opponent_teams\";",
      "DROP TYPE \"public\".\"action_type\";",
      "DROP TYPE \"public\".\"competition_mode\";",
      "DROP TYPE \"public\".\"draft_status\";",
      "DROP TYPE \"public\".\"match_result\";",
      "DROP TYPE \"public\".\"scouting_confidence\";",
      "DROP TYPE \"public\".\"series_status\";"
    ]
  },
  {
    "idx": 64,
    "tag": "0064_retire_clash_scouts",
    "hash": "12e82efaa9ae3d591ce4c1a4fb5b846e659e788f7fb13a80a116f9e7c53aebe2",
    "statements": [
      "-- Drops the two tables Clash Scout left behind: the scouts the team saved (clash_scouts) and their\n-- verified accounts (clash_scout_accounts). Clash Scout was removed on 23 Oct 2026; since then no\n-- page, action or job has written them, and only permanent erasure and its reconciliation read them.\n-- This change also removes that erasure code, so nothing reads them afterwards.\n-- Held until, and only after, all of these:\n--   1. the owner has independently verified an encrypted backup that holds these tables\n--      (docs/BACKUPS.md: restored and counted) and secured an offline copy;\n--   2. Data jobs db-usage, \"retired\", twice a day apart: no new writes to either table, and no\n--      dependent outside the two;\n--   3. the owner's explicit go-ahead to drop them.\n-- No CASCADE: the accounts table (which references the scouts) goes first, so a dependency nobody\n-- expected makes this migration fail instead of being dropped with them. Indexes and foreign keys go\n-- with their tables. Recovery: pg_restore --table from that backup, then revert this change.\nDROP TABLE \"clash_scout_accounts\";",
      "DROP TABLE \"clash_scouts\";"
    ]
  },
  {
    "idx": 65,
    "tag": "0065_rank_confirmations",
    "hash": "edab44945f85dfd2013599ce4bb67fd3a6132df36a532d8fb4bcd54d17768478",
    "statements": [
      "ALTER TABLE \"rank_snapshots\" ADD COLUMN \"confirmed_at\" timestamp with time zone;"
    ]
  },
  {
    "idx": 67,
    "tag": "0067_match_prep",
    "hash": "5e9291873b98207c8f0cc53d4ed8cc0e4f83c8c0a1d893fbab0c84b40ec39b33",
    "statements": [
      "CREATE TABLE \"account_match_prep\" (\n\t\"account_id\" uuid NOT NULL,\n\t\"match_id\" text NOT NULL,\n\t\"format\" integer NOT NULL,\n\t\"prep\" jsonb NOT NULL,\n\t\"made_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\tCONSTRAINT \"account_match_prep_account_id_match_id_pk\" PRIMARY KEY(\"account_id\",\"match_id\")\n);",
      "CREATE TABLE \"static_digests\" (\n\t\"patch\" text NOT NULL,\n\t\"kind\" text NOT NULL,\n\t\"key\" text NOT NULL,\n\t\"hash\" text NOT NULL,\n\t\"recorded_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\tCONSTRAINT \"static_digests_patch_kind_key_pk\" PRIMARY KEY(\"patch\",\"kind\",\"key\")\n);",
      "ALTER TABLE \"account_match_prep\" ADD CONSTRAINT \"account_match_prep_game_fk\" FOREIGN KEY (\"account_id\",\"match_id\") REFERENCES \"public\".\"account_matches\"(\"account_id\",\"match_id\") ON DELETE cascade ON UPDATE no action;",
      "CREATE INDEX \"account_match_prep_vs_idx\" ON \"account_match_prep\" USING btree ((\"prep\"->>'vs'));",
      "ALTER TABLE \"account_match_prep\" ENABLE ROW LEVEL SECURITY;",
      "ALTER TABLE \"static_digests\" ENABLE ROW LEVEL SECURITY;",
      "-- Closed to Supabase's Data API whatever the project's default privileges, and readable by the\n-- backup role where it exists (docs/DATABASE_PERMISSIONS.md).\nDO $$ BEGIN\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN\n    REVOKE ALL ON TABLE public.account_match_prep FROM anon;\n    REVOKE ALL ON TABLE public.static_digests FROM anon;\n  END IF;\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN\n    REVOKE ALL ON TABLE public.account_match_prep FROM authenticated;\n    REVOKE ALL ON TABLE public.static_digests FROM authenticated;\n  END IF;\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uniiverse_backup') THEN\n    GRANT SELECT ON TABLE public.account_match_prep TO uniiverse_backup;\n    GRANT SELECT ON TABLE public.static_digests TO uniiverse_backup;\n  END IF;\nEND $$;"
    ]
  },
  {
    "idx": 68,
    "tag": "0068_retire_meta_trends_rest",
    "hash": "1b8c3bee614bfa9595be708cf76c760cf86410c51ef474fe48b85dbe90f77415",
    "statements": [
      "-- Drops what was left of Meta & Trends and deletes the other players' ranks no stored game names\n-- (PR #212's migration 0066, held since 7 Nov 2026 and approved by the owner on 24 Nov 2026; numbered\n-- 0068 because 0067 came first and drizzle's snapshots chain from it).\n-- Tables (nothing has read or written them since the feature was removed on 19 Oct 2026; 0062 dropped\n-- the other 12): tracked_summoners (the ladder players; 0048 copied the ranks Match History shows\n-- into last_known_ranks), region_status (the collection's per-region state), stat_periods,\n-- stat_region_periods and stat_rank_periods (the aggregation's periods) with stat_source, the enum\n-- type only they used, and champion_change_points (rework discounts).\n-- Ranks: last_known_ranks rows whose player is in no stored game (the ladder's and the Draft's\n-- sightings 0048 copied, and lookups whose games are gone). A rank is only ever read for a player a\n-- stored game names (server/players/participant-ranks.ts), so nothing on any page changes. Data jobs\n-- db-usage counts them (\"lastKnownRanks\").\n-- No CASCADE (drizzle-kit writes it; removed here): each table goes after anything that references it\n-- (champion_change_points references champions, which stays), so a dependency nobody expected makes\n-- this migration fail instead of being dropped with them. Recovery: pg_restore --table (and the\n-- last_known_ranks rows) from the private backup taken before it, then revert this change\n-- (docs/BACKUPS.md).\nDROP TABLE \"champion_change_points\";",
      "DROP TABLE \"stat_rank_periods\";",
      "DROP TABLE \"stat_region_periods\";",
      "DROP TABLE \"stat_periods\";",
      "DROP TYPE \"public\".\"stat_source\";",
      "DROP TABLE \"region_status\";",
      "DROP TABLE \"tracked_summoners\";",
      "WITH stored AS (SELECT DISTINCT jsonb_array_elements_text(jsonb_path_query_array(\"participants\", '$[*].puuid')) AS puuid FROM \"match_details\")\nDELETE FROM \"last_known_ranks\" l WHERE NOT EXISTS (SELECT 1 FROM stored s WHERE s.puuid = l.puuid);"
    ]
  },
  {
    "idx": 69,
    "tag": "0069_match_details_champions",
    "hash": "6d4fa32ecd038c4f928543105abd2e71000c431bf87221847406b4e7e9717d4c",
    "statements": [
      "CREATE INDEX \"match_details_champions_idx\" ON \"match_details\" USING gin ((jsonb_path_query_array(\"participants\", '$[*].championId'))) WITH (fastupdate=false);"
    ]
  },
  {
    "idx": 70,
    "tag": "0070_match_multikills",
    "hash": "0d30397645fce9dbc73796f368dc5468c7969109288197b98a809f60372267fa",
    "statements": [
      "CREATE TABLE \"match_multikills\" (\n\t\"match_id\" text NOT NULL,\n\t\"slot\" smallint NOT NULL,\n\t\"puuid\" text NOT NULL,\n\t\"position\" text,\n\t\"champion_id\" text,\n\t\"queue_id\" integer,\n\t\"duration_s\" integer NOT NULL,\n\t\"team_id\" smallint,\n\t\"kills\" smallint,\n\t\"team_kills\" smallint,\n\t\"doubles\" smallint NOT NULL,\n\t\"triples\" smallint NOT NULL,\n\t\"quadras\" smallint NOT NULL,\n\t\"pentas\" smallint NOT NULL,\n\t\"largest\" smallint,\n\tCONSTRAINT \"match_multikills_match_id_slot_pk\" PRIMARY KEY(\"match_id\",\"slot\")\n);",
      "ALTER TABLE \"match_multikills\" ADD CONSTRAINT \"match_multikills_match_id_match_details_match_id_fk\" FOREIGN KEY (\"match_id\") REFERENCES \"public\".\"match_details\"(\"match_id\") ON DELETE cascade ON UPDATE no action;",
      "-- The players' multikill counters, kept by the database from the stored records (docs/PERFORMANCE.md,\n-- \"The multikill comparison: the players' counters in their own table\", 27 Nov 2026). The same\n-- players as the comparison counted from the records' jsonb until then: not removed, with all four\n-- counters stored as numbers. A value Postgres cannot read as a small whole number leaves that\n-- player (or that one figure) out; it never fails the record's insert. A trigger function cannot be\n-- called on its own and needs no grant (docs/DATABASE_PERMISSIONS.md); its search path is fixed.\nCREATE FUNCTION public.match_multikills_rows() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$\nBEGIN\n  DELETE FROM public.match_multikills WHERE match_id = NEW.match_id;\n  INSERT INTO public.match_multikills (match_id, slot, puuid, position, champion_id, queue_id, duration_s, team_id, kills, team_kills, doubles, triples, quadras, pentas, largest)\n  SELECT NEW.match_id, (e.i - 1)::smallint, coalesce(e.x->>'puuid', ''), e.x->>'position', e.x->>'championId', NEW.queue_id, NEW.game_duration,\n    CASE WHEN e.x->>'teamId' ~ '^-?[0-9]{1,4}$' THEN (e.x->>'teamId')::smallint END,\n    CASE WHEN e.x->>'kills' ~ '^-?[0-9]{1,4}$' THEN (e.x->>'kills')::smallint END,\n    (SELECT CASE WHEN t->'objectives'->>'champion' ~ '^-?[0-9]{1,4}$' THEN (t->'objectives'->>'champion')::smallint END\n       FROM jsonb_array_elements(CASE WHEN jsonb_typeof(NEW.teams) = 'array' THEN NEW.teams ELSE '[]'::jsonb END) AS t\n       WHERE t->>'teamId' = e.x->>'teamId' LIMIT 1),\n    (e.x->'stats'->>'doubleKills')::smallint, (e.x->'stats'->>'tripleKills')::smallint,\n    (e.x->'stats'->>'quadraKills')::smallint, (e.x->'stats'->>'pentaKills')::smallint,\n    CASE WHEN e.x->'stats'->>'largestMultiKill' ~ '^-?[0-9]{1,4}$' THEN (e.x->'stats'->>'largestMultiKill')::smallint END\n  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(NEW.participants) = 'array' THEN NEW.participants ELSE '[]'::jsonb END) WITH ORDINALITY AS e(x, i)\n  WHERE e.x->>'removed' IS NULL\n    AND jsonb_typeof(e.x->'stats'->'doubleKills') = 'number' AND jsonb_typeof(e.x->'stats'->'tripleKills') = 'number'\n    AND jsonb_typeof(e.x->'stats'->'quadraKills') = 'number' AND jsonb_typeof(e.x->'stats'->'pentaKills') = 'number'\n    AND (e.x->'stats'->>'doubleKills') ~ '^-?[0-9]{1,4}$' AND (e.x->'stats'->>'tripleKills') ~ '^-?[0-9]{1,4}$'\n    AND (e.x->'stats'->>'quadraKills') ~ '^-?[0-9]{1,4}$' AND (e.x->'stats'->>'pentaKills') ~ '^-?[0-9]{1,4}$';\n  RETURN NULL;\nEND $$;",
      "-- Whoever writes a record (the sync, the figures backfill, an erasure's redaction, the demo), its\n-- rows follow; deleting the record deletes them (the foreign key's cascade). Created before the\n-- backfill, inside the same migration transaction, so no record stored meanwhile is missed.\nCREATE TRIGGER match_multikills_rows AFTER INSERT OR UPDATE OF participants, teams, queue_id, game_duration ON public.match_details\n  FOR EACH ROW EXECUTE FUNCTION public.match_multikills_rows();",
      "-- The records already stored, once (each record's players are read from TOAST once, as 0058's and\n-- 0069's indexes did: about a second locally for 7,600 records). The same rows as the trigger's.\n-- Rebuilding it later (docs/BACKUPS.md): UPDATE match_details SET participants = participants.\nINSERT INTO public.match_multikills (match_id, slot, puuid, position, champion_id, queue_id, duration_s, team_id, kills, team_kills, doubles, triples, quadras, pentas, largest)\nSELECT md.match_id, (e.i - 1)::smallint, coalesce(e.x->>'puuid', ''), e.x->>'position', e.x->>'championId', md.queue_id, md.game_duration,\n  CASE WHEN e.x->>'teamId' ~ '^-?[0-9]{1,4}$' THEN (e.x->>'teamId')::smallint END,\n  CASE WHEN e.x->>'kills' ~ '^-?[0-9]{1,4}$' THEN (e.x->>'kills')::smallint END,\n  (SELECT CASE WHEN t->'objectives'->>'champion' ~ '^-?[0-9]{1,4}$' THEN (t->'objectives'->>'champion')::smallint END\n     FROM jsonb_array_elements(CASE WHEN jsonb_typeof(md.teams) = 'array' THEN md.teams ELSE '[]'::jsonb END) AS t\n     WHERE t->>'teamId' = e.x->>'teamId' LIMIT 1),\n  (e.x->'stats'->>'doubleKills')::smallint, (e.x->'stats'->>'tripleKills')::smallint,\n  (e.x->'stats'->>'quadraKills')::smallint, (e.x->'stats'->>'pentaKills')::smallint,\n  CASE WHEN e.x->'stats'->>'largestMultiKill' ~ '^-?[0-9]{1,4}$' THEN (e.x->'stats'->>'largestMultiKill')::smallint END\nFROM public.match_details md\nCROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(md.participants) = 'array' THEN md.participants ELSE '[]'::jsonb END) WITH ORDINALITY AS e(x, i)\nWHERE e.x->>'removed' IS NULL\n  AND jsonb_typeof(e.x->'stats'->'doubleKills') = 'number' AND jsonb_typeof(e.x->'stats'->'tripleKills') = 'number'\n  AND jsonb_typeof(e.x->'stats'->'quadraKills') = 'number' AND jsonb_typeof(e.x->'stats'->'pentaKills') = 'number'\n  AND (e.x->'stats'->>'doubleKills') ~ '^-?[0-9]{1,4}$' AND (e.x->'stats'->>'tripleKills') ~ '^-?[0-9]{1,4}$'\n  AND (e.x->'stats'->>'quadraKills') ~ '^-?[0-9]{1,4}$' AND (e.x->'stats'->>'pentaKills') ~ '^-?[0-9]{1,4}$'\nON CONFLICT DO NOTHING;",
      "-- So the planner knows the new table's size at once (the comparison's plan depends on it).\nANALYZE public.match_multikills;",
      "ALTER TABLE \"match_multikills\" ENABLE ROW LEVEL SECURITY;",
      "-- Closed to Supabase's Data API whatever the project's default privileges, and readable by the\n-- backup role where it exists (docs/DATABASE_PERMISSIONS.md). No serial column, so no sequence.\nDO $$ BEGIN\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN\n    REVOKE ALL ON TABLE public.match_multikills FROM anon;\n  END IF;\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN\n    REVOKE ALL ON TABLE public.match_multikills FROM authenticated;\n  END IF;\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uniiverse_backup') THEN\n    GRANT SELECT ON TABLE public.match_multikills TO uniiverse_backup;\n  END IF;\nEND $$;"
    ]
  },
  {
    "idx": 71,
    "tag": "0071_matchup_notes",
    "hash": "2a234b399d970c1016d4e9e25ffd8f3b97cbfd240aef0eb06869492c0e6c1469",
    "statements": [
      "CREATE TABLE \"matchup_notes\" (\n\t\"id\" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,\n\t\"scope\" text NOT NULL,\n\t\"role\" text NOT NULL,\n\t\"opponent_id\" text NOT NULL,\n\t\"champion_id\" text,\n\t\"status\" text DEFAULT 'draft' NOT NULL,\n\t\"points\" jsonb NOT NULL,\n\t\"sources\" jsonb DEFAULT '[]'::jsonb NOT NULL,\n\t\"reviewed_by\" uuid,\n\t\"reviewed_at\" timestamp with time zone,\n\t\"reviewed_patch\" text,\n\t\"reviewed_version\" text,\n\t\"kit_hashes\" jsonb,\n\t\"ability_hashes\" jsonb,\n\t\"created_by\" uuid,\n\t\"created_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\t\"updated_by\" uuid,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\tCONSTRAINT \"matchup_notes_scope_check\" CHECK (\"matchup_notes\".\"scope\" IN ('opponent', 'pair') AND ((\"matchup_notes\".\"scope\" = 'pair') = (\"matchup_notes\".\"champion_id\" IS NOT NULL))),\n\tCONSTRAINT \"matchup_notes_role_check\" CHECK (\"matchup_notes\".\"role\" IN ('TOP', 'JUNGLE', 'MID', 'ADC', 'SUPPORT')),\n\tCONSTRAINT \"matchup_notes_status_check\" CHECK (\"matchup_notes\".\"status\" IN ('draft', 'published', 'retired')),\n\tCONSTRAINT \"matchup_notes_review_check\" CHECK (\"matchup_notes\".\"status\" <> 'published' OR (\"matchup_notes\".\"reviewed_at\" IS NOT NULL AND \"matchup_notes\".\"reviewed_patch\" IS NOT NULL AND \"matchup_notes\".\"kit_hashes\" IS NOT NULL))\n);",
      "ALTER TABLE \"matchup_notes\" ADD CONSTRAINT \"matchup_notes_reviewed_by_users_id_fk\" FOREIGN KEY (\"reviewed_by\") REFERENCES \"public\".\"users\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "ALTER TABLE \"matchup_notes\" ADD CONSTRAINT \"matchup_notes_created_by_users_id_fk\" FOREIGN KEY (\"created_by\") REFERENCES \"public\".\"users\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "ALTER TABLE \"matchup_notes\" ADD CONSTRAINT \"matchup_notes_updated_by_users_id_fk\" FOREIGN KEY (\"updated_by\") REFERENCES \"public\".\"users\"(\"id\") ON DELETE set null ON UPDATE no action;",
      "CREATE UNIQUE INDEX \"matchup_notes_live_idx\" ON \"matchup_notes\" USING btree (\"scope\",\"role\",\"opponent_id\",coalesce(\"champion_id\", '')) WHERE \"matchup_notes\".\"status\" <> 'retired';",
      "CREATE INDEX \"matchup_notes_read_idx\" ON \"matchup_notes\" USING btree (\"role\",\"opponent_id\") WHERE \"matchup_notes\".\"status\" = 'published';",
      "ALTER TABLE \"matchup_notes\" ENABLE ROW LEVEL SECURITY;",
      "-- Closed to Supabase's Data API whatever the project's default privileges, and readable by the\n-- backup role where it exists (docs/DATABASE_PERMISSIONS.md). A uuid key: no sequence to grant.\nDO $$ BEGIN\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN\n    REVOKE ALL ON TABLE public.matchup_notes FROM anon;\n  END IF;\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN\n    REVOKE ALL ON TABLE public.matchup_notes FROM authenticated;\n  END IF;\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uniiverse_backup') THEN\n    GRANT SELECT ON TABLE public.matchup_notes TO uniiverse_backup;\n  END IF;\nEND $$;"
    ]
  },
  {
    "idx": 72,
    "tag": "0072_high_elo",
    "hash": "6ad1a55ae48f3c51d993bc67a4297741db9364429181a4ced0a880e03b871b9c",
    "statements": [
      "CREATE TABLE \"high_elo_counts\" (\n\t\"champion\" text NOT NULL,\n\t\"patch\" text NOT NULL,\n\t\"role\" text NOT NULL,\n\t\"region\" text NOT NULL,\n\t\"opponent\" text DEFAULT '' NOT NULL,\n\t\"kind\" text NOT NULL,\n\t\"value\" text DEFAULT '' NOT NULL,\n\t\"n\" integer NOT NULL,\n\t\"w\" double precision NOT NULL,\n\t\"w2\" double precision NOT NULL,\n\t\"ww\" double precision NOT NULL,\n\t\"wx\" double precision DEFAULT 0 NOT NULL,\n\t\"wx2\" double precision DEFAULT 0 NOT NULL,\n\tCONSTRAINT \"high_elo_counts_pk\" PRIMARY KEY(\"champion\",\"patch\",\"role\",\"region\",\"opponent\",\"kind\",\"value\")\n);",
      "CREATE TABLE \"high_elo_cursors\" (\n\t\"platform\" text PRIMARY KEY NOT NULL,\n\t\"window_end\" timestamp with time zone NOT NULL,\n\t\"visits\" integer DEFAULT 0 NOT NULL,\n\t\"games\" integer DEFAULT 0 NOT NULL\n);",
      "CREATE TABLE \"high_elo_population\" (\n\t\"platform\" text PRIMARY KEY NOT NULL,\n\t\"challenger\" integer NOT NULL,\n\t\"grandmaster\" integer NOT NULL,\n\t\"master\" integer NOT NULL,\n\t\"read_at\" timestamp with time zone NOT NULL\n);",
      "ALTER TABLE \"high_elo_counts\" ENABLE ROW LEVEL SECURITY;",
      "ALTER TABLE \"high_elo_cursors\" ENABLE ROW LEVEL SECURITY;",
      "ALTER TABLE \"high_elo_population\" ENABLE ROW LEVEL SECURITY;",
      "-- Closed to Supabase's Data API whatever the project's default privileges, and readable by the\n-- backup role where it exists (docs/DATABASE_PERMISSIONS.md). No serial column: no sequence lines.\nDO $$ BEGIN\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN\n    REVOKE ALL ON TABLE public.high_elo_counts FROM anon;\n    REVOKE ALL ON TABLE public.high_elo_cursors FROM anon;\n    REVOKE ALL ON TABLE public.high_elo_population FROM anon;\n  END IF;\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN\n    REVOKE ALL ON TABLE public.high_elo_counts FROM authenticated;\n    REVOKE ALL ON TABLE public.high_elo_cursors FROM authenticated;\n    REVOKE ALL ON TABLE public.high_elo_population FROM authenticated;\n  END IF;\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uniiverse_backup') THEN\n    GRANT SELECT ON TABLE public.high_elo_counts TO uniiverse_backup;\n    GRANT SELECT ON TABLE public.high_elo_cursors TO uniiverse_backup;\n    GRANT SELECT ON TABLE public.high_elo_population TO uniiverse_backup;\n  END IF;\nEND $$;"
    ]
  },
  {
    "idx": 73,
    "tag": "0073_global_builds",
    "hash": "7df46f36e321d6c4e362b593560cfc355c131d4e60ad85cc4e6747c819343707",
    "statements": [
      "CREATE TABLE \"global_build_cursors\" (\n\t\"platform\" text PRIMARY KEY NOT NULL,\n\t\"window_end\" timestamp with time zone NOT NULL,\n\t\"windows\" integer DEFAULT 0 NOT NULL,\n\t\"games\" integer DEFAULT 0 NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL\n);",
      "CREATE TABLE \"global_build_names\" (\n\t\"patch\" text NOT NULL,\n\t\"kind\" text NOT NULL,\n\t\"id\" integer NOT NULL,\n\t\"name\" text NOT NULL,\n\t\"rarity\" text DEFAULT '' NOT NULL,\n\tCONSTRAINT \"global_build_names_pk\" PRIMARY KEY(\"patch\",\"kind\",\"id\")\n);",
      "CREATE TABLE \"global_build_population\" (\n\t\"patch\" text NOT NULL,\n\t\"platform\" text NOT NULL,\n\t\"tier\" text NOT NULL,\n\t\"division\" text NOT NULL,\n\t\"players\" integer NOT NULL,\n\t\"pages\" integer NOT NULL,\n\t\"read_at\" timestamp with time zone NOT NULL,\n\tCONSTRAINT \"global_build_population_pk\" PRIMARY KEY(\"patch\",\"platform\",\"tier\",\"division\")\n);",
      "CREATE TABLE \"global_build_totals\" (\n\t\"patch\" text NOT NULL,\n\t\"category\" text NOT NULL,\n\t\"n\" integer DEFAULT 0 NOT NULL,\n\t\"w\" double precision DEFAULT 0 NOT NULL,\n\t\"platforms\" jsonb DEFAULT '[]'::jsonb NOT NULL,\n\t\"tiers\" jsonb DEFAULT '[]'::jsonb NOT NULL,\n\t\"first_window\" timestamp with time zone,\n\t\"last_window\" timestamp with time zone,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\tCONSTRAINT \"global_build_totals_pk\" PRIMARY KEY(\"patch\",\"category\")\n);",
      "CREATE TABLE \"global_builds\" (\n\t\"patch\" text NOT NULL,\n\t\"category\" text NOT NULL,\n\t\"champion\" integer NOT NULL,\n\t\"role\" text NOT NULL,\n\t\"n\" integer NOT NULL,\n\t\"w\" double precision NOT NULL,\n\t\"w2\" double precision NOT NULL,\n\t\"ww\" double precision NOT NULL,\n\t\"tl\" integer DEFAULT 0 NOT NULL,\n\t\"kinds\" jsonb DEFAULT '{}'::jsonb NOT NULL,\n\t\"updated_at\" timestamp with time zone DEFAULT now() NOT NULL,\n\tCONSTRAINT \"global_builds_pk\" PRIMARY KEY(\"champion\",\"patch\",\"category\",\"role\")\n);",
      "ALTER TABLE \"global_builds\" ENABLE ROW LEVEL SECURITY;",
      "ALTER TABLE \"global_build_totals\" ENABLE ROW LEVEL SECURITY;",
      "ALTER TABLE \"global_build_cursors\" ENABLE ROW LEVEL SECURITY;",
      "ALTER TABLE \"global_build_population\" ENABLE ROW LEVEL SECURITY;",
      "ALTER TABLE \"global_build_names\" ENABLE ROW LEVEL SECURITY;",
      "-- Closed to Supabase's Data API whatever the project's default privileges, and readable by the\n-- backup role where it exists (docs/DATABASE_PERMISSIONS.md). No serial column: no sequence lines.\nDO $$ BEGIN\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN\n    REVOKE ALL ON TABLE public.global_builds FROM anon;\n    REVOKE ALL ON TABLE public.global_build_totals FROM anon;\n    REVOKE ALL ON TABLE public.global_build_cursors FROM anon;\n    REVOKE ALL ON TABLE public.global_build_population FROM anon;\n    REVOKE ALL ON TABLE public.global_build_names FROM anon;\n  END IF;\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN\n    REVOKE ALL ON TABLE public.global_builds FROM authenticated;\n    REVOKE ALL ON TABLE public.global_build_totals FROM authenticated;\n    REVOKE ALL ON TABLE public.global_build_cursors FROM authenticated;\n    REVOKE ALL ON TABLE public.global_build_population FROM authenticated;\n    REVOKE ALL ON TABLE public.global_build_names FROM authenticated;\n  END IF;\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uniiverse_backup') THEN\n    GRANT SELECT ON TABLE public.global_builds TO uniiverse_backup;\n    GRANT SELECT ON TABLE public.global_build_totals TO uniiverse_backup;\n    GRANT SELECT ON TABLE public.global_build_cursors TO uniiverse_backup;\n    GRANT SELECT ON TABLE public.global_build_population TO uniiverse_backup;\n    GRANT SELECT ON TABLE public.global_build_names TO uniiverse_backup;\n  END IF;\nEND $$;"
    ]
  },
  {
    "idx": 74,
    "tag": "0074_retire_high_elo",
    "hash": "b9ff8c100ee57c027643314ec3bf101d14a3b943c882108cfcffd04998a1dc5e",
    "statements": [
      "-- Drops the three tables of the retired Master+ design (migration 0072, docs/HIGH_ELO_EVIDENCE.md):\n-- high_elo_counts, high_elo_cursors and high_elo_population. Their collection never ran: it was\n-- retired on 30 Nov 2026, superseded by the global builds (0073), so nothing ever wrote them and\n-- nothing reads them. The owner's decision of 1 Dec 2026: \"Dormant empty tables: approved for\n-- removal, provided a verified backup exists and there are no active dependencies.\" The weekly\n-- backup of 30 Nov 2026 (uniiverse-backups run 46417552919, kept until 28 Dec) restored all three,\n-- each with 0 rows. No code reads or writes them, and on a database migrated through 0073 no foreign\n-- key, view, function, trigger, policy or publication refers to them; only their own keys, defaults\n-- and row types, which go with them.\n-- It never fails and never drops a table that holds a row. Production applies migrations when an\n-- instance first opens the database, every pending one in a single transaction\n-- (src/server/db/migrator.ts), so a failing cleanup migration would leave the app unable to open its\n-- database. Each table is therefore handled on its own, in a block that catches its errors:\n--   - a table that no longer exists is skipped;\n--   - it is locked (ACCESS EXCLUSIVE, waiting at most 5 s), so no row can arrive between the check\n--     and the drop;\n--   - the check reads with row_security off, so a forced row-level security policy cannot hide a\n--     row from it: a read it would filter fails instead, and the table is kept;\n--   - a table holding a row is kept, with a WARNING;\n--   - an empty one is dropped with no CASCADE: if anything depends on it (an unexpected view, say),\n--     or its lock is not free within 5 s, or the statement is cancelled (statement_timeout), or\n--     anything else goes wrong, it is kept, with a WARNING.\n-- Outside READ COMMITTED the check could read a snapshot taken before the lock, so then all three\n-- are kept, with a WARNING. The two settings it changes are given back at the end (later migrations\n-- run in the same transaction).\n-- So the migration always applies and is recorded. A kept table is not silent: Data jobs db-usage\n-- lists all three among its retired tables, reporting each as gone or with its rows, reads and\n-- dependents (the WARNING reaches Postgres' log; the app does not print notices). A kept table stays\n-- until a later migration drops it.\n-- Recovery, if ever needed, tables first: a new migration that re-runs 0072's statements as CREATE\n-- TABLE IF NOT EXISTS with its grants block, or pg_restore --table from the 30 Nov backup; then the\n-- code (src/server/db/schema/high-elo.ts back). Reverting this change alone recreates nothing: 0072\n-- is already in the ledger, so it never runs again (docs/DATA_PIPELINES.md, \"Dropped tables\").\nDO $$\nDECLARE\n  t text;\n  held boolean;\n  detail text;\n  previous_lock_timeout text := current_setting('lock_timeout');\n  previous_row_security text := current_setting('row_security');\nBEGIN\n  IF current_setting('transaction_isolation') <> 'read committed' THEN\n    RAISE WARNING 'migration 0074_retire_high_elo: kept high_elo_counts, high_elo_cursors and high_elo_population: the transaction is %, not read committed, so the emptiness check could miss a row (Data jobs db-usage lists them)', current_setting('transaction_isolation');\n    RETURN;\n  END IF;\n  PERFORM set_config('lock_timeout', '5s', true);\n  PERFORM set_config('row_security', 'off', true);\n  FOREACH t IN ARRAY ARRAY['high_elo_counts', 'high_elo_cursors', 'high_elo_population'] LOOP\n    BEGIN\n      IF to_regclass(format('public.%I', t)) IS NOT NULL THEN\n        EXECUTE format('LOCK TABLE public.%I IN ACCESS EXCLUSIVE MODE', t);\n        EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I)', t) INTO held;\n        IF held THEN\n          RAISE WARNING 'migration 0074_retire_high_elo: kept %: it holds rows, and only an empty table is dropped (Data jobs db-usage lists it)', t;\n        ELSE\n          EXECUTE format('DROP TABLE public.%I', t);\n        END IF;\n      END IF;\n    EXCEPTION\n      WHEN dependent_objects_still_exist THEN\n        GET STACKED DIAGNOSTICS detail = PG_EXCEPTION_DETAIL;\n        RAISE WARNING 'migration 0074_retire_high_elo: kept %: another object depends on it (%), and nothing is dropped with CASCADE (Data jobs db-usage lists it)', t, replace(detail, E'\\n', '; ');\n      WHEN lock_not_available THEN\n        RAISE WARNING 'migration 0074_retire_high_elo: kept %: its lock was not free within 5 s (Data jobs db-usage lists it)', t;\n      WHEN query_canceled THEN\n        RAISE WARNING 'migration 0074_retire_high_elo: kept %: cancelled (statement_timeout) (Data jobs db-usage lists it)', t;\n      WHEN OTHERS THEN\n        RAISE WARNING 'migration 0074_retire_high_elo: kept %: % (SQLSTATE %) (Data jobs db-usage lists it)', t, SQLERRM, SQLSTATE;\n    END;\n  END LOOP;\n  PERFORM set_config('row_security', previous_row_security, true);\n  PERFORM set_config('lock_timeout', previous_lock_timeout, true);\nEND $$;"
    ]
  },
  {
    "idx": 75,
    "tag": "0075_global_builds_rank_groups",
    "hash": "dc44a517ec15958bb620e00a8ef84885b1236012913151f2dd1416bf995d7481",
    "statements": [
      "-- Summoner's Rift's rank groups for the global builds (docs/GLOBAL_BUILDS.md, \"Rank groups\"; the\n-- owner's request of 1 Dec 2026): global_builds and global_build_totals gain rank_group (iron-silver,\n-- gold-platinum, emerald-diamond or master-plus on Summoner's Rift, 'all' in ARAM and Arena), and\n-- their primary keys take it. Additive and data-preserving: an existing row keeps every value and\n-- reads 'all'. Both tables are empty while the collection is switched off (GLOBAL_BUILDS_REGISTERED\n-- false), so the keys rebuild at once. No new table, view, function or serial column: the grants of\n-- 0073 stand (docs/DATABASE_PERMISSIONS.md). Reversible while both tables are empty: put each key back\n-- as it was, then drop the column. Once the collection has run, Summoner's Rift has up to four rows (and\n-- four totals) per old key, one per rank group, so the old keys would fail on duplicates: first delete\n-- the Rift's group rows and totals, or merge them to one row per old key (counts added, each kind's\n-- entries added by value and trimmed as domain/global-builds mergeRows does; the totals' n and w added,\n-- tiers and platforms united, the first and last windows the earliest and latest), and delete the\n-- Rift's totals of the group 'all'; then restore the keys and drop the column.\nALTER TABLE \"global_build_totals\" ADD COLUMN \"rank_group\" text DEFAULT 'all' NOT NULL;",
      "ALTER TABLE \"global_builds\" ADD COLUMN \"rank_group\" text DEFAULT 'all' NOT NULL;",
      "ALTER TABLE \"global_build_totals\" DROP CONSTRAINT \"global_build_totals_pk\";",
      "ALTER TABLE \"global_build_totals\" ADD CONSTRAINT \"global_build_totals_pk\" PRIMARY KEY(\"patch\",\"category\",\"rank_group\");",
      "ALTER TABLE \"global_builds\" DROP CONSTRAINT \"global_builds_pk\";",
      "ALTER TABLE \"global_builds\" ADD CONSTRAINT \"global_builds_pk\" PRIMARY KEY(\"champion\",\"patch\",\"category\",\"role\",\"rank_group\");"
    ]
  },
  {
    "idx": 76,
    "tag": "0076_retire_match_prep",
    "hash": "ef16961db66552a0b882a68b55ef6fe8d9da0ba2f73405b51a1936bbcd94f0bd",
    "statements": [
      "-- Drops account_match_prep, the retired Matchup Intel's evidence from the team's own games\n-- (migration 0067, docs/CHAMPION_INTEL.md \"What is stored and not shown\"). Nothing has written or\n-- read it since Matchup Intel was retired on 23 Nov 2026; an erasure deleted the rows of the games\n-- it de-identified, and a row went with its game.\n-- The owner's approval of 1 Dec 2026 (docs/OWNER_ACTIONS.md, item 22): drop it \"after the 7 December\n-- backup has been successfully restored and verified, provided there are no remaining dependencies\".\n--   - The backup: uniiverse-backups' Database backup run 47816577506 (7 Dec 2026, started 12:06:03\n--     UTC) succeeded; its manifest says restoreChecked true, the backup role reads all 52 tables and\n--     writes none, account_match_prep holds 3,015 rows, and its newest migration is\n--     0075_global_builds_rank_groups, the head before this one.\n--   - The dependencies (8 Dec 2026, on a fresh database; one only production had would make it keep\n--     the table, below): no code reads or writes it (the erasure's delete, below, only\n--     while it exists), and on a database migrated through 0075 no foreign key, view, function,\n--     trigger, policy, rule or publication refers to it; only its own key, index, row type and its\n--     foreign key to account_matches, which go with it.\n-- UNLIKE 0074, THIS TABLE HOLDS ROWS, AND THEY ARE DROPPED: the \"keep a table holding rows\" guard of\n-- 0074 does not apply here, because the owner approved dropping these rows once the backup above was\n-- verified. What it checks instead is that every row it drops is in that backup: nothing writes the\n-- table, so a row whose made_at is at or after the backup run's start (made_at defaults to the\n-- insert's time) means something wrote it since, and then the table is kept.\n-- It never fails. Production applies migrations when an instance first opens the database, every\n-- pending one in a single transaction (src/server/db/migrator.ts), so a failing cleanup migration\n-- would leave the app unable to open its database. So, in a block that catches its errors:\n--   - a table that no longer exists is skipped;\n--   - it is locked with its parent, account_matches, parent first (ACCESS EXCLUSIVE, waiting at most\n--     2 s for each): dropping it removes its foreign key's triggers on account_matches, so the drop\n--     needs that lock too, and taking both up front, in the order a cascading delete from\n--     account_matches takes them, means it cannot deadlock with an account's removal or an erasure;\n--     no row can arrive between the check and the drop. The wait is short because game reads queue\n--     behind it (at most about 4 s, once);\n--   - the check reads with row_security off, so a forced row-level security policy cannot hide a\n--     row from it: a read it would filter fails instead, and the table is kept;\n--   - a table holding a row newer than the backup is kept, with a WARNING;\n--   - otherwise it is dropped, rows and all, with no CASCADE: if anything depends on it (an\n--     unexpected view, say), or either lock is not free within 2 s, or the statement is cancelled\n--     (statement_timeout or a cancel request), or anything else goes wrong, it is kept, with a\n--     WARNING.\n-- Outside READ COMMITTED the check could read a snapshot taken before the lock, so then the table is\n-- kept, with a WARNING. The two settings it changes are given back at the end (later migrations run\n-- in the same transaction).\n-- So the migration always applies and is recorded. A kept table is not silent: Data jobs db-usage\n-- lists it among its retired tables, reporting it as gone or with its rows, reads and dependents\n-- (the WARNING reaches Postgres' log; the app does not print notices), and the erasure still deletes\n-- its rows of a de-identified game while it exists. A kept table stays until a later migration\n-- drops it.\n-- Recovery, if ever needed (docs/DATA_PIPELINES.md, \"Dropped tables (Matchup Intel's evidence)\"): a\n-- new migration recreates the table with 0067's statements as CREATE TABLE IF NOT EXISTS and its\n-- grants block; the 7 Dec backup's rows (kept until 4 Jan 2027, docs/BACKUPS.md) go into a staging\n-- copy without the foreign key, and only those whose game still exists are copied across; then the\n-- erasure records are applied again (docs/BACKUPS.md, \"Restoring after an erasure\"), since the backup\n-- predates any later erasure. Nothing reads it, so no code comes back. Reverting this change alone\n-- recreates nothing: 0067 is already in the ledger, so it never runs again.\nDO $$\nDECLARE\n  newer boolean;\n  detail text;\n  previous_lock_timeout text := current_setting('lock_timeout');\n  previous_row_security text := current_setting('row_security');\nBEGIN\n  IF current_setting('transaction_isolation') <> 'read committed' THEN\n    RAISE WARNING 'migration 0076_retire_match_prep: kept account_match_prep: the transaction is %, not read committed, so the check could miss a row newer than the 7 Dec backup (Data jobs db-usage lists it)', current_setting('transaction_isolation');\n    RETURN;\n  END IF;\n  PERFORM set_config('lock_timeout', '2s', true);\n  PERFORM set_config('row_security', 'off', true);\n  BEGIN\n    IF to_regclass('public.account_match_prep') IS NOT NULL THEN\n      LOCK TABLE public.account_matches, public.account_match_prep IN ACCESS EXCLUSIVE MODE;\n      EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.account_match_prep WHERE made_at >= timestamptz ''2026-12-07 12:06:03+00'')' INTO newer;\n      IF newer THEN\n        RAISE WARNING 'migration 0076_retire_match_prep: kept account_match_prep: it holds a row made since the 7 Dec backup, which that backup may not hold (Data jobs db-usage lists it)';\n      ELSE\n        DROP TABLE public.account_match_prep;\n      END IF;\n    END IF;\n  EXCEPTION\n    WHEN dependent_objects_still_exist THEN\n      GET STACKED DIAGNOSTICS detail = PG_EXCEPTION_DETAIL;\n      RAISE WARNING 'migration 0076_retire_match_prep: kept account_match_prep: another object depends on it (%), and nothing is dropped with CASCADE (Data jobs db-usage lists it)', replace(detail, E'\\n', '; ');\n    WHEN lock_not_available THEN\n      RAISE WARNING 'migration 0076_retire_match_prep: kept account_match_prep: the lock on account_matches or account_match_prep was not free within 2 s (Data jobs db-usage lists it)';\n    WHEN query_canceled THEN\n      RAISE WARNING 'migration 0076_retire_match_prep: kept account_match_prep: cancelled (statement_timeout or a cancel request) (Data jobs db-usage lists it)';\n    WHEN OTHERS THEN\n      RAISE WARNING 'migration 0076_retire_match_prep: kept account_match_prep: % (SQLSTATE %) (Data jobs db-usage lists it)', SQLERRM, SQLSTATE;\n  END;\n  PERFORM set_config('row_security', previous_row_security, true);\n  PERFORM set_config('lock_timeout', previous_lock_timeout, true);\nEND $$;"
    ]
  },
  {
    "idx": 77,
    "tag": "0077_desktop_sessions",
    "hash": "5b55ae4702129894244653040318b4a9ae30874cbd1e51821fc8eb80c603e06f",
    "statements": [
      "-- Desktop sessions and the certification account (docs/2.0/decisions/0006-desktop-auth.md and\n-- 0021-owner-decisions-11-december.md, D2; docs/2.0/PLAN.md, phase 8). Additive: two nullable\n-- columns, one constraint, one index and two small tables.\n-- 1. sessions gains client: NULL for a website session (every existing row, and every row the 1.0\n--    code writes) and 'desktop' for the desktop app's. One nullable column with no default, no\n--    constraint, no index and no trigger, so the table is not rewritten and every existing row reads\n--    NULL.\n-- 2. ended_desktop_sessions: rows about desktop sessions that have ended, with three columns:\n--    token_hash, the SHA-256 of the session's token, as sessions stores it; user_id, the account's\n--    id, which the foreign key sets to NULL when the account's row is deleted; and ended_at.\n-- 3. users gains certification: true for the certification account alone, NULL for every other\n--    account (every existing row reads NULL). One nullable column with no default, so the table is\n--    not rewritten. users_certification_plain holds a marked row to a plain member: role player, no\n--    administrator or Draft Lead flag, no player profile, no preset, custom capabilities [] (never\n--    NULL, which means the preset's), no group, no temporary password, no password_hash, and a\n--    username other than the verification account's. users_one_certification_idx allows one marked\n--    row at most.\n-- 4. certification_windows: one row per account at most, deleted with the account: the window's id,\n--    the hash of its password, when it opened, and when it ends, at most 21 days after it opened.\n-- Which rows are written, and when they are deleted, is the code's. Row Level Security is on for both\n-- tables and the grants follow, as for every new table; a new column takes its table's grants\n-- (docs/DATABASE_PERMISSIONS.md).\n-- Locks, in the order a cascading delete of an account takes them: users first, under ACCESS\n-- EXCLUSIVE, which every signed-in request reads (checking the constraint reads its rows, every one\n-- NULL, under the same lock), with the two tables whose foreign keys reference it; then sessions,\n-- which every signed-in request reads too, under ACCESS EXCLUSIVE. So no wait for users ever holds\n-- sessions. Each lock is waited for at most 2 s, as 0076 does, and the setting is given back (later\n-- migrations run in the same transaction). Unlike 0074 and 0076 the error is not caught: the code\n-- shipped with it names these columns and tables, so if a lock is not free, or a deadlock is found,\n-- the whole run rolls back and the next request tries again (src/server/db/migrator.ts,\n-- src/server/db/client.ts).\n-- 1.0 never names these columns or tables, writes NULL into both columns, refuses a \"d1.\" token (a\n-- desktop session's), and cannot sign the certification account in, which has no password_hash; so\n-- going back to it needs no database change. Never drop a column or a table of this file by hand: the\n-- ledger keeps its tag, so a later deploy would skip this file, and sign-ins and account changes would\n-- then fail, because the code names them. Removing any of them takes a new migration, once no server\n-- or desktop build that names it runs.\nDO $$\nDECLARE\n  previous_lock_timeout text := current_setting('lock_timeout');\nBEGIN\n  PERFORM set_config('lock_timeout', '2s', true);\n  ALTER TABLE \"users\" ADD COLUMN \"certification\" boolean;\n  ALTER TABLE \"users\" ADD CONSTRAINT \"users_certification_plain\" CHECK (\"users\".\"certification\" IS NOT TRUE OR (\"users\".\"role\" = 'player' AND \"users\".\"is_admin\" = false AND \"users\".\"draft_lead\" = false AND \"users\".\"player_id\" IS NULL AND \"users\".\"permission_preset_id\" IS NULL AND \"users\".\"custom_capabilities\" IS NOT NULL AND \"users\".\"custom_capabilities\" = '[]'::jsonb AND \"users\".\"access_groups\" = '[]'::jsonb AND \"users\".\"must_change_password\" = false AND \"users\".\"temporary_password_expires_at\" IS NULL AND \"users\".\"password_hash\" IS NULL AND lower(\"users\".\"username\") <> 'verify'));\n  CREATE UNIQUE INDEX \"users_one_certification_idx\" ON \"users\" USING btree (\"certification\") WHERE \"users\".\"certification\";\n  CREATE TABLE \"ended_desktop_sessions\" (\n    \"token_hash\" text PRIMARY KEY NOT NULL,\n    \"user_id\" uuid,\n    \"ended_at\" timestamp with time zone NOT NULL\n  );\n  ALTER TABLE \"ended_desktop_sessions\" ADD CONSTRAINT \"ended_desktop_sessions_user_id_users_id_fk\" FOREIGN KEY (\"user_id\") REFERENCES \"public\".\"users\"(\"id\") ON DELETE set null ON UPDATE no action;\n  CREATE TABLE \"certification_windows\" (\n    \"user_id\" uuid PRIMARY KEY NOT NULL,\n    \"window_id\" uuid DEFAULT gen_random_uuid() NOT NULL,\n    \"password_hash\" text NOT NULL,\n    \"opened_at\" timestamp with time zone DEFAULT now() NOT NULL,\n    \"ends_at\" timestamp with time zone NOT NULL,\n    CONSTRAINT \"certification_windows_check\" CHECK (\"certification_windows\".\"ends_at\" > \"certification_windows\".\"opened_at\" AND \"certification_windows\".\"ends_at\" <= \"certification_windows\".\"opened_at\" + interval '21 days')\n  );\n  ALTER TABLE \"certification_windows\" ADD CONSTRAINT \"certification_windows_user_id_users_id_fk\" FOREIGN KEY (\"user_id\") REFERENCES \"public\".\"users\"(\"id\") ON DELETE cascade ON UPDATE no action;\n  ALTER TABLE \"sessions\" ADD COLUMN \"client\" text;\n  PERFORM set_config('lock_timeout', previous_lock_timeout, true);\nEND $$;",
      "ALTER TABLE \"ended_desktop_sessions\" ENABLE ROW LEVEL SECURITY;",
      "-- Closed to Supabase's Data API whatever the project's default privileges, and readable by the\n-- backup role where it exists (docs/DATABASE_PERMISSIONS.md).\nDO $$ BEGIN\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN\n    REVOKE ALL ON TABLE public.ended_desktop_sessions FROM anon;\n  END IF;\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN\n    REVOKE ALL ON TABLE public.ended_desktop_sessions FROM authenticated;\n  END IF;\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uniiverse_backup') THEN\n    GRANT SELECT ON TABLE public.ended_desktop_sessions TO uniiverse_backup;\n  END IF;\nEND $$;",
      "ALTER TABLE \"certification_windows\" ENABLE ROW LEVEL SECURITY;",
      "-- Closed to Supabase's Data API whatever the project's default privileges, and readable by the\n-- backup role where it exists (docs/DATABASE_PERMISSIONS.md).\nDO $$ BEGIN\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN\n    REVOKE ALL ON TABLE public.certification_windows FROM anon;\n  END IF;\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN\n    REVOKE ALL ON TABLE public.certification_windows FROM authenticated;\n  END IF;\n  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uniiverse_backup') THEN\n    GRANT SELECT ON TABLE public.certification_windows TO uniiverse_backup;\n  END IF;\nEND $$;"
    ]
  }
];
