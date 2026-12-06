-- ModMail (modules/tickets/modmail.js; hesis, 2026-12-05: "implement it… keep everything it has rn, and implement
-- modmail's features on top"). Members DM rival, a private staff channel opens, and replies go back and forth by DM.
-- Tickets are unchanged: these are three new tables beside them.
CREATE TABLE IF NOT EXISTS "modmail_configs" (
	"guild_id" varchar(20) PRIMARY KEY NOT NULL REFERENCES "guilds"("id") ON DELETE CASCADE,
	"enabled" boolean DEFAULT false NOT NULL,
	"category_id" varchar(20),
	"staff_role_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"log_channel_id" varchar(20),
	"anonymous" boolean DEFAULT false NOT NULL,
	"relay_plain" boolean DEFAULT true NOT NULL,
	"ping_staff" boolean DEFAULT true NOT NULL,
	"greeting" text,
	"closing" text,
	"channel_name" varchar(64) DEFAULT '{user}' NOT NULL,
	"min_account_age_days" integer DEFAULT 0 NOT NULL,
	"min_member_days" integer DEFAULT 0 NOT NULL,
	"snippets" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS "modmail_threads" (
	"id" serial PRIMARY KEY NOT NULL,
	"guild_id" varchar(20) NOT NULL REFERENCES "guilds"("id") ON DELETE CASCADE,
	"user_id" varchar(20) NOT NULL,
	"channel_id" varchar(20) NOT NULL,
	"number" integer NOT NULL,
	"status" varchar(10) DEFAULT 'open' NOT NULL,
	"opened_by" varchar(20),
	"claimed_by" varchar(20),
	"subscribers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"last_reply" jsonb,
	"message_count" integer DEFAULT 0 NOT NULL,
	"close_at" timestamp with time zone,
	"close_plan" jsonb,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	"closed_by" varchar(20),
	"close_reason" text,
	"transcript_token" varchar(40)
);
CREATE INDEX IF NOT EXISTS "modmail_threads_user_idx" ON "modmail_threads" ("user_id","status");
CREATE INDEX IF NOT EXISTS "modmail_threads_channel_idx" ON "modmail_threads" ("channel_id");
CREATE INDEX IF NOT EXISTS "modmail_threads_guild_idx" ON "modmail_threads" ("guild_id","user_id");
CREATE INDEX IF NOT EXISTS "modmail_threads_close_idx" ON "modmail_threads" ("close_at") WHERE "close_at" IS NOT NULL;
CREATE TABLE IF NOT EXISTS "modmail_blocks" (
	"guild_id" varchar(20) NOT NULL REFERENCES "guilds"("id") ON DELETE CASCADE,
	"user_id" varchar(20) NOT NULL,
	"reason" text,
	"blocked_by" varchar(20),
	"until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	PRIMARY KEY ("guild_id","user_id")
);
