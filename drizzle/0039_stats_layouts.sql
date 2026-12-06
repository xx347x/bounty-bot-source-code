-- /server stats config: the card layout and default lookback a server picked ({ layout, period }).
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "stats_card" jsonb;
--> statement-breakpoint
-- Voice time per channel, so the stats cards can rank voice channels as well as people.
CREATE TABLE IF NOT EXISTS "activity_voice_channels" (
	"guild_id" varchar(20) NOT NULL,
	"channel_id" varchar(20) NOT NULL,
	"day" date NOT NULL,
	"seconds" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "activity_voice_channels_guild_id_channel_id_day_pk" PRIMARY KEY("guild_id","channel_id","day")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "activity_voice_channels_guild_day_idx" ON "activity_voice_channels" ("guild_id","day");
