-- Discord gift links handed out through giveaways (giveaway gift), and each server's own message for someone who is
-- banned or kicked (punishmessage). Added 2026-11-26.
CREATE TABLE IF NOT EXISTS "giveaway_gifts" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"giveaway_id" integer NOT NULL REFERENCES "giveaways"("id") ON DELETE CASCADE,
	"code" varchar(40) NOT NULL,
	"added_by" varchar(20) NOT NULL,
	"user_id" varchar(20),
	"via" varchar(10),
	"sent_at" timestamp with time zone,
	"returned_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "giveaway_gifts_giveaway_idx" ON "giveaway_gifts" USING btree ("giveaway_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "giveaway_gifts_code_idx" ON "giveaway_gifts" USING btree ("giveaway_id","code");
--> statement-breakpoint
ALTER TABLE "guild_moderation" ADD COLUMN IF NOT EXISTS "punish_messages" jsonb;
