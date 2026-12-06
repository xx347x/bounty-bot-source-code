-- The now-playing card's look per server (,music player), and the songs people save with its like button
-- (,music liked). Added 2026-11-23 with the Spotify-style player.
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "music_player" jsonb;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "music_likes" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" varchar(20) NOT NULL,
	"uri" text NOT NULL,
	"title" varchar(200) NOT NULL,
	"artist" varchar(200) NOT NULL,
	"artwork" text,
	"length_ms" integer,
	"explicit" boolean DEFAULT false NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "music_likes_user_uri_idx" ON "music_likes" USING btree ("user_id","uri");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "music_likes_user_added_idx" ON "music_likes" USING btree ("user_id","added_at");
