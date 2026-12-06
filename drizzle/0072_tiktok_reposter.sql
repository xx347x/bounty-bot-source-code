-- TikTok links posted in a server are reposted as the video (modules/utility/tiktok.js; hesis, 2026-12-05, with another
-- bot's as the example). On unless a server turns it off with `reposter off`.
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "tiktok_repost" boolean DEFAULT true NOT NULL;
