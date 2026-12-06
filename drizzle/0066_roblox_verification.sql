-- Roblox verification (modules/roverify; hesis, 2026-12-04: "a RoWifi type thing"). A Discord account can link several
-- Roblox accounts (through Roblox's own sign-in on bounty.rest, or a code put in the Roblox profile), pick a default,
-- and pick a different one per server. Each server keeps its verified role, nickname format and binds.
CREATE TABLE IF NOT EXISTS "roblox_links" (
	"discord_id" varchar(20) NOT NULL,
	"roblox_id" varchar(20) NOT NULL,
	"roblox_name" varchar(40) NOT NULL,
	"display_name" varchar(60),
	"is_default" boolean DEFAULT false NOT NULL,
	"method" varchar(10) DEFAULT 'oauth' NOT NULL,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "roblox_links_pk" PRIMARY KEY ("discord_id","roblox_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "roblox_links_roblox_idx" ON "roblox_links" ("roblox_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "roblox_server_links" (
	"guild_id" varchar(20) NOT NULL,
	"discord_id" varchar(20) NOT NULL,
	"roblox_id" varchar(20) NOT NULL,
	CONSTRAINT "roblox_server_links_pk" PRIMARY KEY ("guild_id","discord_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "roblox_settings" (
	"guild_id" varchar(20) PRIMARY KEY NOT NULL,
	"verified_role_id" varchar(20),
	"unverified_role_id" varchar(20),
	"nickname" varchar(100) DEFAULT '{roblox-username}' NOT NULL,
	"auto_update" boolean DEFAULT true NOT NULL,
	"bypass_role_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"binds" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
