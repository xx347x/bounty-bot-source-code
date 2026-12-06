-- The voice channel bounty stays in 24/7 and always plays music in (,music home).
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "music_home_channel_id" varchar(20);
