-- Leaderboard boards (modules/leveling/boards-channel.js; hesis, 2026-12-05, with another bot's as the example): a
-- channel where rival keeps XP, messages and voice leaderboards as pictures, refreshed every 12 minutes.
CREATE TABLE IF NOT EXISTS "board_channels" (
	"guild_id" varchar(20) PRIMARY KEY NOT NULL REFERENCES "guilds"("id") ON DELETE CASCADE,
	"channel_id" varchar(20),
	"enabled" boolean DEFAULT true NOT NULL,
	"kinds" jsonb DEFAULT '["xp","messages","voice"]'::jsonb NOT NULL,
	"messages" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
