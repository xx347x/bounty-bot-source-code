-- Auto-post feeds: /pfps and /banners channels (pfp, banner), and /username drop channels (drops).
CREATE TABLE IF NOT EXISTS "autopost_feeds" (
	"guild_id" varchar(20) NOT NULL,
	"kind" varchar(16) NOT NULL,
	"category" varchar(24) NOT NULL,
	"channel_id" varchar(20) NOT NULL,
	"interval_minutes" integer DEFAULT 2 NOT NULL,
	"created_by" varchar(20),
	"last_post_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "autopost_feeds_guild_id_kind_category_pk" PRIMARY KEY("guild_id","kind","category")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "autopost_feeds_kind_idx" ON "autopost_feeds" ("kind");
