-- One-off copies between databases (dist/db/mergeold.js), so each runs once.
CREATE TABLE IF NOT EXISTS "db_merges" (
	"name" text PRIMARY KEY NOT NULL,
	"done_at" timestamp with time zone DEFAULT now() NOT NULL,
	"report" jsonb
);
--> statement-breakpoint
-- The swear jar: swears counted per member per server (modules/fun/commands/swearjar.js).
CREATE TABLE IF NOT EXISTS "swear_counts" (
	"guild_id" varchar(20) NOT NULL,
	"user_id" varchar(20) NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "swear_counts_guild_id_user_id_pk" PRIMARY KEY("guild_id","user_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "swear_counts_rank_idx" ON "swear_counts" ("guild_id","count");
--> statement-breakpoint
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "swear_jar" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
-- Roles the server owner lets into the dashboard on top of Manage Server (customise dashboard).
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "dashboard_roles" jsonb DEFAULT '[]'::jsonb NOT NULL;
