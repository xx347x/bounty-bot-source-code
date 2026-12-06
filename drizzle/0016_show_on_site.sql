-- Servers can hide themselves from the "communities we power" wall on the website.
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "show_on_site" boolean DEFAULT true NOT NULL;
