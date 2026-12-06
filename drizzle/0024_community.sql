CREATE TABLE IF NOT EXISTS "birthday_configs" (
	"guild_id" varchar(20) PRIMARY KEY NOT NULL REFERENCES "guilds"("id") ON DELETE cascade,
	"enabled" boolean DEFAULT true NOT NULL,
	"channel_id" varchar(20),
	"role_id" varchar(20),
	"message" text DEFAULT 'Happy birthday {user}! 🎂' NOT NULL,
	"timezone_offset" smallint DEFAULT 0 NOT NULL,
	"last_run" varchar(10)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "birthdays" (
	"guild_id" varchar(20) NOT NULL REFERENCES "guilds"("id") ON DELETE cascade,
	"user_id" varchar(20) NOT NULL,
	"month" smallint NOT NULL,
	"day" smallint NOT NULL,
	"year" smallint,
	"role_until" timestamp with time zone,
	CONSTRAINT "birthdays_pk" PRIMARY KEY ("guild_id", "user_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "birthdays_date_idx" ON "birthdays" ("month", "day");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "suggestion_configs" (
	"guild_id" varchar(20) PRIMARY KEY NOT NULL REFERENCES "guilds"("id") ON DELETE cascade,
	"enabled" boolean DEFAULT true NOT NULL,
	"channel_id" varchar(20),
	"anonymous" boolean DEFAULT false NOT NULL,
	"threads" boolean DEFAULT true NOT NULL,
	"dm_author" boolean DEFAULT true NOT NULL,
	"next_number" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "suggestions" (
	"id" serial PRIMARY KEY NOT NULL,
	"guild_id" varchar(20) NOT NULL REFERENCES "guilds"("id") ON DELETE cascade,
	"number" integer NOT NULL,
	"user_id" varchar(20) NOT NULL,
	"content" text NOT NULL,
	"status" varchar(12) DEFAULT 'open' NOT NULL,
	"reason" text,
	"decided_by" varchar(20),
	"channel_id" varchar(20),
	"message_id" varchar(20),
	"upvotes" integer DEFAULT 0 NOT NULL,
	"downvotes" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "suggestions_guild_number_idx" ON "suggestions" ("guild_id", "number");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "suggestion_votes" (
	"suggestion_id" integer NOT NULL REFERENCES "suggestions"("id") ON DELETE cascade,
	"user_id" varchar(20) NOT NULL,
	"vote" smallint NOT NULL,
	CONSTRAINT "suggestion_votes_pk" PRIMARY KEY ("suggestion_id", "user_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bump_configs" (
	"guild_id" varchar(20) PRIMARY KEY NOT NULL REFERENCES "guilds"("id") ON DELETE cascade,
	"enabled" boolean DEFAULT true NOT NULL,
	"channel_id" varchar(20),
	"role_id" varchar(20),
	"thank_message" text DEFAULT 'Thanks for bumping, {user}! I will remind everyone in 2 hours.' NOT NULL,
	"remind_message" text DEFAULT 'The server can be bumped again! Use </bump:947088344167366698>.' NOT NULL,
	"next_bump_at" timestamp with time zone,
	"reminded" boolean DEFAULT true NOT NULL,
	"last_bumper_id" varchar(20),
	"bumps" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "confession_configs" (
	"guild_id" varchar(20) PRIMARY KEY NOT NULL REFERENCES "guilds"("id") ON DELETE cascade,
	"enabled" boolean DEFAULT true NOT NULL,
	"channel_id" varchar(20),
	"log_channel_id" varchar(20),
	"next_number" integer DEFAULT 1 NOT NULL,
	"banned_user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "antiraid_configs" (
	"guild_id" varchar(20) PRIMARY KEY NOT NULL REFERENCES "guilds"("id") ON DELETE cascade,
	"enabled" boolean DEFAULT false NOT NULL,
	"join_threshold" smallint DEFAULT 10 NOT NULL,
	"join_seconds" smallint DEFAULT 10 NOT NULL,
	"action" varchar(12) DEFAULT 'kick' NOT NULL,
	"min_account_age_days" smallint DEFAULT 0 NOT NULL,
	"no_avatar" boolean DEFAULT false NOT NULL,
	"lockdown" boolean DEFAULT true NOT NULL,
	"raid_minutes" smallint DEFAULT 10 NOT NULL,
	"log_channel_id" varchar(20),
	"raid_until" timestamp with time zone,
	"caught" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "booster_role_configs" (
	"guild_id" varchar(20) PRIMARY KEY NOT NULL REFERENCES "guilds"("id") ON DELETE cascade,
	"enabled" boolean DEFAULT true NOT NULL,
	"base_role_id" varchar(20)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "forced_nicknames" (
	"guild_id" varchar(20) NOT NULL REFERENCES "guilds"("id") ON DELETE cascade,
	"user_id" varchar(20) NOT NULL,
	"nickname" varchar(32) NOT NULL,
	"set_by" varchar(20),
	CONSTRAINT "forced_nicknames_pk" PRIMARY KEY ("guild_id", "user_id")
);
