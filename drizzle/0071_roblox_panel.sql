-- The verify panel (modules/roverify/panel.js; hesis, 2026-12-05, with RoWifi's and Bloxlink's as examples: "make it so
-- there's a panel they can post like this"). Its title, text, colour, picture, help link and where it was posted.
ALTER TABLE "roblox_settings" ADD COLUMN IF NOT EXISTS "panel" jsonb DEFAULT '{}'::jsonb NOT NULL;
