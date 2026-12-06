ALTER TABLE "greet_configs" ADD COLUMN IF NOT EXISTS "layout" jsonb;
--> statement-breakpoint
ALTER TABLE "autoresponders" ADD COLUMN IF NOT EXISTS "layout" jsonb;
--> statement-breakpoint
ALTER TABLE "level_configs" ADD COLUMN IF NOT EXISTS "announce_layout" jsonb;
