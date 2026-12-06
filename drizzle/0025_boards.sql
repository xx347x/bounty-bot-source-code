ALTER TABLE "starboard_configs" ADD COLUMN IF NOT EXISTS "ignored_channel_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "clownboard_configs" (
	"guild_id" varchar(20) PRIMARY KEY NOT NULL REFERENCES "guilds"("id") ON DELETE cascade,
	"channel_id" varchar(20) NOT NULL,
	"emoji" varchar(64) DEFAULT '🤡' NOT NULL,
	"threshold" smallint DEFAULT 3 NOT NULL,
	"allow_self_star" boolean DEFAULT false NOT NULL,
	"allow_nsfw" boolean DEFAULT false NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"ignored_channel_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "clownboard_entries" (
	"guild_id" varchar(20) NOT NULL REFERENCES "guilds"("id") ON DELETE cascade,
	"message_id" varchar(20) NOT NULL,
	"channel_id" varchar(20) NOT NULL,
	"author_id" varchar(20) NOT NULL,
	"star_message_id" varchar(20),
	"star_count" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clownboard_entries_pk" PRIMARY KEY ("guild_id", "message_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clownboard_top_idx" ON "clownboard_entries" ("guild_id", "star_count");
