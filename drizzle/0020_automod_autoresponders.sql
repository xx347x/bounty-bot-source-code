CREATE TABLE IF NOT EXISTS "automod_configs" (
	"guild_id" varchar(20) PRIMARY KEY NOT NULL REFERENCES "guilds"("id") ON DELETE cascade,
	"enabled" boolean DEFAULT false NOT NULL,
	"invites" boolean DEFAULT true NOT NULL,
	"links" boolean DEFAULT false NOT NULL,
	"allowed_domains" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"words" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"max_mentions" smallint DEFAULT 0 NOT NULL,
	"caps_percent" smallint DEFAULT 0 NOT NULL,
	"spam_messages" smallint DEFAULT 0 NOT NULL,
	"spam_seconds" smallint DEFAULT 5 NOT NULL,
	"action" varchar(16) DEFAULT 'delete' NOT NULL,
	"timeout_minutes" smallint DEFAULT 10 NOT NULL,
	"exempt_role_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"exempt_channel_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"log_channel_id" varchar(20),
	"caught" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "autoresponders" (
	"id" serial PRIMARY KEY NOT NULL,
	"guild_id" varchar(20) NOT NULL REFERENCES "guilds"("id") ON DELETE cascade,
	"trigger" varchar(100) NOT NULL,
	"match" varchar(12) DEFAULT 'contains' NOT NULL,
	"response" text NOT NULL,
	"cooldown_seconds" smallint DEFAULT 5 NOT NULL,
	"uses" integer DEFAULT 0 NOT NULL,
	"created_by" varchar(20),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "autoresponders_guild_trigger_idx" ON "autoresponders" ("guild_id", "trigger");
