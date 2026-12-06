-- The stats boards (modules/stats/boards.js): messages by hour of the day, and the longest stretch in voice.
CREATE TABLE IF NOT EXISTS "activity_hours" (
  "guild_id" varchar(20) NOT NULL,
  "day" date NOT NULL,
  "hour" smallint NOT NULL,
  "count" integer NOT NULL DEFAULT 0,
  CONSTRAINT "activity_hours_pk" PRIMARY KEY ("guild_id", "day", "hour")
);
--> statement-breakpoint
ALTER TABLE "activity_voice" ADD COLUMN IF NOT EXISTS "longest" integer NOT NULL DEFAULT 0;
