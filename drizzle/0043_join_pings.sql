-- Ping on join (,pingonjoin): mention new members in chosen channels, then delete the mention.
CREATE TABLE IF NOT EXISTS "join_pings" (
	"guild_id" varchar(20) PRIMARY KEY NOT NULL REFERENCES "guilds"("id") ON DELETE CASCADE,
	"channel_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"content" text,
	"delete_after" smallint DEFAULT 3 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
