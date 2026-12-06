-- Reminders move from Redis to Postgres, and now get delivered: `remind` used
-- to save them where nothing ever read them back. One row per pending reminder;
-- a row is deleted once it has been sent or cancelled. No guild foreign key,
-- because reminders also work in DMs.
CREATE TABLE IF NOT EXISTS "reminders" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" varchar(20) NOT NULL,
	"guild_id" varchar(20),
	"channel_id" varchar(20) NOT NULL,
	"text" text NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reminders_user_idx" ON "reminders" ("user_id", "due_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reminders_due_idx" ON "reminders" ("due_at");
