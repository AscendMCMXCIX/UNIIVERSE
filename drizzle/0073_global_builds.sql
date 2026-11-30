CREATE TABLE "global_build_cursors" (
	"platform" text PRIMARY KEY NOT NULL,
	"window_end" timestamp with time zone NOT NULL,
	"windows" integer DEFAULT 0 NOT NULL,
	"games" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "global_build_names" (
	"patch" text NOT NULL,
	"kind" text NOT NULL,
	"id" integer NOT NULL,
	"name" text NOT NULL,
	"rarity" text DEFAULT '' NOT NULL,
	CONSTRAINT "global_build_names_pk" PRIMARY KEY("patch","kind","id")
);
--> statement-breakpoint
CREATE TABLE "global_build_population" (
	"patch" text NOT NULL,
	"platform" text NOT NULL,
	"tier" text NOT NULL,
	"division" text NOT NULL,
	"players" integer NOT NULL,
	"pages" integer NOT NULL,
	"read_at" timestamp with time zone NOT NULL,
	CONSTRAINT "global_build_population_pk" PRIMARY KEY("patch","platform","tier","division")
);
--> statement-breakpoint
CREATE TABLE "global_build_totals" (
	"patch" text NOT NULL,
	"category" text NOT NULL,
	"n" integer DEFAULT 0 NOT NULL,
	"w" double precision DEFAULT 0 NOT NULL,
	"platforms" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"tiers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"first_window" timestamp with time zone,
	"last_window" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "global_build_totals_pk" PRIMARY KEY("patch","category")
);
--> statement-breakpoint
CREATE TABLE "global_builds" (
	"patch" text NOT NULL,
	"category" text NOT NULL,
	"champion" integer NOT NULL,
	"role" text NOT NULL,
	"n" integer NOT NULL,
	"w" double precision NOT NULL,
	"w2" double precision NOT NULL,
	"ww" double precision NOT NULL,
	"tl" integer DEFAULT 0 NOT NULL,
	"kinds" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "global_builds_pk" PRIMARY KEY("champion","patch","category","role")
);
--> statement-breakpoint
ALTER TABLE "global_builds" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "global_build_totals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "global_build_cursors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "global_build_population" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "global_build_names" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- Closed to Supabase's Data API whatever the project's default privileges, and readable by the
-- backup role where it exists (docs/DATABASE_PERMISSIONS.md). No serial column: no sequence lines.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.global_builds FROM anon;
    REVOKE ALL ON TABLE public.global_build_totals FROM anon;
    REVOKE ALL ON TABLE public.global_build_cursors FROM anon;
    REVOKE ALL ON TABLE public.global_build_population FROM anon;
    REVOKE ALL ON TABLE public.global_build_names FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.global_builds FROM authenticated;
    REVOKE ALL ON TABLE public.global_build_totals FROM authenticated;
    REVOKE ALL ON TABLE public.global_build_cursors FROM authenticated;
    REVOKE ALL ON TABLE public.global_build_population FROM authenticated;
    REVOKE ALL ON TABLE public.global_build_names FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uniiverse_backup') THEN
    GRANT SELECT ON TABLE public.global_builds TO uniiverse_backup;
    GRANT SELECT ON TABLE public.global_build_totals TO uniiverse_backup;
    GRANT SELECT ON TABLE public.global_build_cursors TO uniiverse_backup;
    GRANT SELECT ON TABLE public.global_build_population TO uniiverse_backup;
    GRANT SELECT ON TABLE public.global_build_names TO uniiverse_backup;
  END IF;
END $$;
