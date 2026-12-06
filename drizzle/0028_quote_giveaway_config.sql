-- Quote presets (`/quote config`) and giveaway settings (`/giveaway config`).
--
-- quote_presets: a person's saved looks for the quote card. One row per preset; the
-- `active` one is what `/quote` uses. `config` is the small object core/quoteimage.js reads.
CREATE TABLE IF NOT EXISTS "quote_presets" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" varchar(20) NOT NULL,
	"name" varchar(32) NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"active" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "quote_presets_user_name_idx" ON "quote_presets" ("user_id", "name");
--> statement-breakpoint
-- giveaway_settings: one row per server. The settings panel edits `config`; every giveaway
-- started afterwards copies what it needs from it.
CREATE TABLE IF NOT EXISTS "giveaway_settings" (
	"guild_id" varchar(20) PRIMARY KEY NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- How a giveaway is entered ('button', 'reaction' or 'both'), how the result is announced
-- ('message', 'thread' or 'both'), the reaction emoji, and where the result went.
ALTER TABLE "giveaways" ADD COLUMN IF NOT EXISTS "entry_mode" varchar(12) DEFAULT 'button' NOT NULL;
--> statement-breakpoint
ALTER TABLE "giveaways" ADD COLUMN IF NOT EXISTS "result_mode" varchar(12) DEFAULT 'message' NOT NULL;
--> statement-breakpoint
ALTER TABLE "giveaways" ADD COLUMN IF NOT EXISTS "emoji" varchar(80) DEFAULT '🎉' NOT NULL;
--> statement-breakpoint
-- A giveaway on someone's own message: the bot only watches reactions and never edits the message.
ALTER TABLE "giveaways" ADD COLUMN IF NOT EXISTS "on_existing_message" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "giveaways" ADD COLUMN IF NOT EXISTS "settings" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
-- Where an entry came from ('button' or 'reaction'), so taking a reaction back only undoes a
-- reaction entry and never one made with the button.
ALTER TABLE "giveaway_entries" ADD COLUMN IF NOT EXISTS "source" varchar(10) DEFAULT 'button' NOT NULL;
