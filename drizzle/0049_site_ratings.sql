-- Reviews of bounty from bounty.rest ("How is bounty working for you?"): one 1-to-5 rating per Discord
-- account. They moved here from the website's own database on 2026-11-23, because saves there kept
-- failing on the live site (404 PGRST205). The bot owns this table; the site reads and writes it through
-- /api/public/ratings and the signed /api/ratings routes.
CREATE TABLE IF NOT EXISTS "site_ratings" (
	"user_id" varchar(20) PRIMARY KEY NOT NULL,
	"stars" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
