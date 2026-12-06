-- Bounty-wide leaderboards (2026-11-28): who people are on them, every joke meter's best rolls, and Elo for the
-- two-player arcade games. bitches_records (0061) is copied into meter_records and kept, unused, so an older build
-- still runs if a deploy is rolled back.
CREATE TABLE IF NOT EXISTS "player_profiles" (
  "user_id" varchar(20) PRIMARY KEY NOT NULL,
  "name" varchar(64) NOT NULL DEFAULT '',
  "avatar" varchar(200),
  "hidden" boolean NOT NULL DEFAULT false,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "meter_records" (
  "meter" varchar(12) NOT NULL,
  "user_id" varchar(20) NOT NULL,
  "best" bigint NOT NULL DEFAULT 0,
  "best_at" timestamptz NOT NULL DEFAULT now(),
  "rolls" integer NOT NULL DEFAULT 0,
  "last" bigint NOT NULL DEFAULT 0,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "meter_records_pk" PRIMARY KEY ("meter", "user_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "meter_records_best" ON "meter_records" ("meter", "best" DESC, "best_at");
--> statement-breakpoint
INSERT INTO "meter_records" ("meter", "user_id", "best", "best_at", "rolls", "last", "updated_at")
  SELECT 'bitches', "user_id", "best", "best_at", "rolls", "last", "updated_at" FROM "bitches_records"
  ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO "player_profiles" ("user_id", "name", "updated_at")
  SELECT "user_id", "name", "updated_at" FROM "bitches_records"
  ON CONFLICT DO NOTHING;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "arcade_ratings" (
  "game" varchar(16) NOT NULL,
  "user_id" varchar(20) NOT NULL,
  "rating" integer NOT NULL DEFAULT 1200,
  "peak" integer NOT NULL DEFAULT 1200,
  "games" integer NOT NULL DEFAULT 0,
  "wins" integer NOT NULL DEFAULT 0,
  "losses" integer NOT NULL DEFAULT 0,
  "draws" integer NOT NULL DEFAULT 0,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "arcade_ratings_pk" PRIMARY KEY ("game", "user_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "arcade_ratings_top" ON "arcade_ratings" ("game", "rating" DESC);
