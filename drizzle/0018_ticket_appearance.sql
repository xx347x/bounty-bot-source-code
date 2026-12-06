ALTER TABLE "ticket_panels" ADD COLUMN IF NOT EXISTS "appearance" jsonb DEFAULT '{}'::jsonb NOT NULL;
