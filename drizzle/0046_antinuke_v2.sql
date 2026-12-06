-- Antinuke v2: trusted admins, quarantine, the nuke shield and server snapshots for restoring after a nuke.
ALTER TABLE "antinuke_configs" ADD COLUMN IF NOT EXISTS "admin_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "antinuke_configs" ADD COLUMN IF NOT EXISTS "quarantine_role_id" varchar(20);
--> statement-breakpoint
ALTER TABLE "antinuke_configs" ADD COLUMN IF NOT EXISTS "shield" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "antinuke_configs" ADD COLUMN IF NOT EXISTS "auto_restore" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "antinuke_configs" ADD COLUMN IF NOT EXISTS "ping_limit" smallint DEFAULT 10 NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "guild_snapshots" (
	"id" serial PRIMARY KEY NOT NULL,
	"guild_id" varchar(20) NOT NULL,
	"hash" varchar(40) NOT NULL,
	"payload" jsonb NOT NULL,
	"channel_count" smallint DEFAULT 0 NOT NULL,
	"role_count" smallint DEFAULT 0 NOT NULL,
	"reason" varchar(20) DEFAULT 'scheduled' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "guild_snapshots_guild_idx" ON "guild_snapshots" USING btree ("guild_id","created_at");
--> statement-breakpoint
-- Servers that saved limits get every rule written out: the rules added now at their normal limits, and the
-- older rules they left out as 0 (off), which is what a missing rule meant before. Run more than once, it
-- changes nothing (what is already there wins).
UPDATE "antinuke_configs" SET "thresholds" = '{"channel_update":8,"role_update":8,"dangerous_perms":1,"prune":1,"emoji_delete":5,"guild_update":1,"integration":1,"automod":2,"mass_mention":3,"channel_delete":0,"channel_create":0,"role_delete":0,"role_create":0,"ban":0,"kick":0,"webhook_create":0,"bot_add":0}'::jsonb || "thresholds" WHERE "thresholds" <> '{}'::jsonb;
