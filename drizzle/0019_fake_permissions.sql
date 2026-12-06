ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "fake_permissions" jsonb DEFAULT '{}'::jsonb NOT NULL;
