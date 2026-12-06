-- How a server's logs look (,log look).
ALTER TABLE "log_settings" ADD COLUMN IF NOT EXISTS "look" jsonb;
