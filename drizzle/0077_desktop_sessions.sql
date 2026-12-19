-- Desktop sessions and the certification account (docs/2.0/decisions/0006-desktop-auth.md and
-- 0021-owner-decisions-11-december.md, D2; docs/2.0/PLAN.md, phase 8). Additive: two nullable
-- columns, one constraint, one index and two small tables.
-- 1. sessions gains client: NULL for a website session (every existing row, and every row the 1.0
--    code writes) and 'desktop' for the desktop app's. One nullable column with no default, no
--    constraint, no index and no trigger, so the table is not rewritten and every existing row reads
--    NULL.
-- 2. ended_desktop_sessions: rows about desktop sessions that have ended, with three columns:
--    token_hash, the SHA-256 of the session's token, as sessions stores it; user_id, the account's
--    id, which the foreign key sets to NULL when the account's row is deleted; and ended_at.
-- 3. users gains certification: true for the certification account alone, NULL for every other
--    account (every existing row reads NULL). One nullable column with no default, so the table is
--    not rewritten. users_certification_plain holds a marked row to a plain member: role player, no
--    administrator or Draft Lead flag, no player profile, no preset, custom capabilities [] (never
--    NULL, which means the preset's), no group, no temporary password, no password_hash, and a
--    username other than the verification account's. users_one_certification_idx allows one marked
--    row at most.
-- 4. certification_windows: one row per account at most, deleted with the account: the window's id,
--    the hash of its password, when it opened, and when it ends, at most 21 days after it opened.
-- Which rows are written, and when they are deleted, is the code's. Row Level Security is on for both
-- tables and the grants follow, as for every new table; a new column takes its table's grants
-- (docs/DATABASE_PERMISSIONS.md).
-- Locks, in the order a cascading delete of an account takes them: users first, under ACCESS
-- EXCLUSIVE, which every signed-in request reads (checking the constraint reads its rows, every one
-- NULL, under the same lock), with the two tables whose foreign keys reference it; then sessions,
-- which every signed-in request reads too, under ACCESS EXCLUSIVE. So no wait for users ever holds
-- sessions. Each lock is waited for at most 2 s, as 0076 does, and the setting is given back (later
-- migrations run in the same transaction). Unlike 0074 and 0076 the error is not caught: the code
-- shipped with it names these columns and tables, so if a lock is not free, or a deadlock is found,
-- the whole run rolls back and the next request tries again (src/server/db/migrator.ts,
-- src/server/db/client.ts).
-- 1.0 never names these columns or tables, writes NULL into both columns, refuses a "d1." token (a
-- desktop session's), and cannot sign the certification account in, which has no password_hash; so
-- going back to it needs no database change. Never drop a column or a table of this file by hand: the
-- ledger keeps its tag, so a later deploy would skip this file, and sign-ins and account changes would
-- then fail, because the code names them. Removing any of them takes a new migration, once no server
-- or desktop build that names it runs.
DO $$
DECLARE
  previous_lock_timeout text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout', '2s', true);
  ALTER TABLE "users" ADD COLUMN "certification" boolean;
  ALTER TABLE "users" ADD CONSTRAINT "users_certification_plain" CHECK ("users"."certification" IS NOT TRUE OR ("users"."role" = 'player' AND "users"."is_admin" = false AND "users"."draft_lead" = false AND "users"."player_id" IS NULL AND "users"."permission_preset_id" IS NULL AND "users"."custom_capabilities" IS NOT NULL AND "users"."custom_capabilities" = '[]'::jsonb AND "users"."access_groups" = '[]'::jsonb AND "users"."must_change_password" = false AND "users"."temporary_password_expires_at" IS NULL AND "users"."password_hash" IS NULL AND lower("users"."username") <> 'verify'));
  CREATE UNIQUE INDEX "users_one_certification_idx" ON "users" USING btree ("certification") WHERE "users"."certification";
  CREATE TABLE "ended_desktop_sessions" (
    "token_hash" text PRIMARY KEY NOT NULL,
    "user_id" uuid,
    "ended_at" timestamp with time zone NOT NULL
  );
  ALTER TABLE "ended_desktop_sessions" ADD CONSTRAINT "ended_desktop_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  CREATE TABLE "certification_windows" (
    "user_id" uuid PRIMARY KEY NOT NULL,
    "window_id" uuid DEFAULT gen_random_uuid() NOT NULL,
    "password_hash" text NOT NULL,
    "opened_at" timestamp with time zone DEFAULT now() NOT NULL,
    "ends_at" timestamp with time zone NOT NULL,
    CONSTRAINT "certification_windows_check" CHECK ("certification_windows"."ends_at" > "certification_windows"."opened_at" AND "certification_windows"."ends_at" <= "certification_windows"."opened_at" + interval '21 days')
  );
  ALTER TABLE "certification_windows" ADD CONSTRAINT "certification_windows_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "sessions" ADD COLUMN "client" text;
  PERFORM set_config('lock_timeout', previous_lock_timeout, true);
END $$;--> statement-breakpoint
ALTER TABLE "ended_desktop_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- Closed to Supabase's Data API whatever the project's default privileges, and readable by the
-- backup role where it exists (docs/DATABASE_PERMISSIONS.md).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.ended_desktop_sessions FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.ended_desktop_sessions FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uniiverse_backup') THEN
    GRANT SELECT ON TABLE public.ended_desktop_sessions TO uniiverse_backup;
  END IF;
END $$;--> statement-breakpoint
ALTER TABLE "certification_windows" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- Closed to Supabase's Data API whatever the project's default privileges, and readable by the
-- backup role where it exists (docs/DATABASE_PERMISSIONS.md).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.certification_windows FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.certification_windows FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uniiverse_backup') THEN
    GRANT SELECT ON TABLE public.certification_windows TO uniiverse_backup;
  END IF;
END $$;
