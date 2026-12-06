-- Roblox verification, second part (modules/roverify; 2026-12-04): deny lists (Roblox accounts, groups or a condition
-- that get no roles, with what happens to them: nothing, a kick or a ban) and a channel for verification logs.
ALTER TABLE "roblox_settings" ADD COLUMN IF NOT EXISTS "denylists" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "roblox_settings" ADD COLUMN IF NOT EXISTS "deny_action" varchar(8) DEFAULT 'none' NOT NULL;
--> statement-breakpoint
ALTER TABLE "roblox_settings" ADD COLUMN IF NOT EXISTS "log_channel_id" varchar(20);
