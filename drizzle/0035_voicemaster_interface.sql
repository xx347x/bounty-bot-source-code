-- Customisable VoiceMaster panel and live voice leaderboard (,voicemaster config).
ALTER TABLE "vm_configs" ADD COLUMN IF NOT EXISTS "interface" jsonb;
