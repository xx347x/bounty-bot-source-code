-- The arcade (modules/arcade): stakes held while a game runs (paid back at start-up after a restart), and records.
CREATE TABLE IF NOT EXISTS "arcade_escrow" (
  "session_id" varchar(24) NOT NULL,
  "scope_id" varchar(32) NOT NULL,
  "user_id" varchar(20) NOT NULL,
  "amount" bigint NOT NULL,
  CONSTRAINT "arcade_escrow_pk" PRIMARY KEY ("session_id", "user_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "arcade_stats" (
  "scope_id" varchar(32) NOT NULL,
  "user_id" varchar(20) NOT NULL,
  "game" varchar(16) NOT NULL,
  "wins" integer NOT NULL DEFAULT 0,
  "losses" integer NOT NULL DEFAULT 0,
  "draws" integer NOT NULL DEFAULT 0,
  CONSTRAINT "arcade_stats_pk" PRIMARY KEY ("scope_id", "user_id", "game")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "arcade_stats_game" ON "arcade_stats" ("scope_id", "game", "wins" DESC);
--> statement-breakpoint
-- The extra economy (modules/economy/more.js): timed claims, the stash, raids, shields, bounties, heists, alerts.
CREATE TABLE IF NOT EXISTS "eco_cooldowns" (
  "scope_id" varchar(32) NOT NULL,
  "user_id" varchar(20) NOT NULL,
  "key" varchar(16) NOT NULL,
  "ready_at" timestamptz NOT NULL,
  CONSTRAINT "eco_cooldowns_pk" PRIMARY KEY ("scope_id", "user_id", "key")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "eco_streaks" (
  "scope_id" varchar(32) NOT NULL,
  "user_id" varchar(20) NOT NULL,
  "key" varchar(16) NOT NULL,
  "streak" integer NOT NULL DEFAULT 0,
  "best" integer NOT NULL DEFAULT 0,
  "last_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "eco_streaks_pk" PRIMARY KEY ("scope_id", "user_id", "key")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "eco_stash" (
  "scope_id" varchar(32) NOT NULL,
  "user_id" varchar(20) NOT NULL,
  "level" integer NOT NULL DEFAULT 1,
  "last_collect" timestamptz NOT NULL DEFAULT now(),
  "stolen" bigint NOT NULL DEFAULT 0,
  "immune_until" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "eco_stash_pk" PRIMARY KEY ("scope_id", "user_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "eco_shields" (
  "scope_id" varchar(32) NOT NULL,
  "user_id" varchar(20) NOT NULL,
  "until" timestamptz NOT NULL,
  CONSTRAINT "eco_shields_pk" PRIMARY KEY ("scope_id", "user_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "eco_bounties" (
  "scope_id" varchar(32) NOT NULL,
  "target_id" varchar(20) NOT NULL,
  "amount" bigint NOT NULL,
  CONSTRAINT "eco_bounties_pk" PRIMARY KEY ("scope_id", "target_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "eco_raids" (
  "id" bigserial PRIMARY KEY,
  "scope_id" varchar(32) NOT NULL,
  "attacker" varchar(20) NOT NULL,
  "target" varchar(20) NOT NULL,
  "amount" bigint NOT NULL,
  "success" boolean NOT NULL,
  "avenged" boolean NOT NULL DEFAULT false,
  "at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "eco_raids_target" ON "eco_raids" ("scope_id", "target", "at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "eco_alerts" (
  "id" bigserial PRIMARY KEY,
  "scope_id" varchar(32) NOT NULL,
  "user_id" varchar(20) NOT NULL,
  "body" text NOT NULL,
  "seen" boolean NOT NULL DEFAULT false,
  "at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "eco_alerts_user" ON "eco_alerts" ("user_id", "seen");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "eco_prefs" (
  "user_id" varchar(20) PRIMARY KEY,
  "dm" boolean NOT NULL DEFAULT true
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "eco_reminders" (
  "scope_id" varchar(32) NOT NULL,
  "user_id" varchar(20) NOT NULL,
  "key" varchar(16) NOT NULL,
  "at" timestamptz NOT NULL,
  CONSTRAINT "eco_reminders_pk" PRIMARY KEY ("scope_id", "user_id", "key")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "eco_treasury" (
  "scope_id" varchar(32) PRIMARY KEY,
  "amount" bigint NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "eco_gamelog" (
  "id" bigserial PRIMARY KEY,
  "scope_id" varchar(32) NOT NULL,
  "user_id" varchar(20) NOT NULL,
  "game" varchar(16) NOT NULL,
  "bet" bigint NOT NULL,
  "payout" bigint NOT NULL,
  "at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "eco_gamelog_scope_at" ON "eco_gamelog" ("scope_id", "at" DESC);
