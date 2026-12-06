ALTER TABLE "hard_bans" ADD COLUMN IF NOT EXISTS "personal" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "channel_access_grants" (
	"id" serial PRIMARY KEY NOT NULL,
	"guild_id" varchar(20) NOT NULL,
	"channel_id" varchar(20) NOT NULL,
	"target_id" varchar(20) NOT NULL,
	"target_type" varchar(8) NOT NULL,
	"granted_by" varchar(20) NOT NULL,
	"before" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "channel_access_grants_due" ON "channel_access_grants" USING btree ("expires_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "dropdown_role_menus" (
	"id" serial PRIMARY KEY NOT NULL,
	"guild_id" varchar(20) NOT NULL,
	"channel_id" varchar(20) NOT NULL,
	"message_id" varchar(20),
	"title" varchar(100) NOT NULL,
	"roles" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"max_picks" integer DEFAULT 25 NOT NULL,
	"created_by" varchar(20) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dropdown_role_menus_guild" ON "dropdown_role_menus" USING btree ("guild_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "sports_follows" (
	"id" serial PRIMARY KEY NOT NULL,
	"guild_id" varchar(20) NOT NULL,
	"channel_id" varchar(20) NOT NULL,
	"league" varchar(24) NOT NULL,
	"team_id" varchar(16),
	"team_name" varchar(80),
	"alerts" jsonb DEFAULT '["score","upset","final"]'::jsonb NOT NULL,
	"role_id" varchar(20),
	"created_by" varchar(20) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "sports_follows_unique" ON "sports_follows" USING btree ("guild_id","channel_id","league",(coalesce("team_id", '')));
