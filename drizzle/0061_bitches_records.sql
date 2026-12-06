-- The bounty-wide ,bitches leaderboard (modules/fun/commands/meters.js): each member's best roll across every server.
CREATE TABLE IF NOT EXISTS "bitches_records" (
  "user_id" varchar(20) PRIMARY KEY NOT NULL,
  "name" varchar(64) NOT NULL DEFAULT '',
  "best" bigint NOT NULL DEFAULT 0,
  "best_at" timestamptz NOT NULL DEFAULT now(),
  "rolls" integer NOT NULL DEFAULT 0,
  "last" bigint NOT NULL DEFAULT 0,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bitches_records_best" ON "bitches_records" ("best" DESC, "best_at");
