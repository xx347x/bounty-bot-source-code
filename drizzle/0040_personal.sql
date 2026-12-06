-- /ai config: answer length, tone, language and the person's own instructions, beside the models they picked.
ALTER TABLE "ai_model_prefs" ADD COLUMN IF NOT EXISTS "style" varchar(16);
--> statement-breakpoint
ALTER TABLE "ai_model_prefs" ADD COLUMN IF NOT EXISTS "tone" varchar(16);
--> statement-breakpoint
ALTER TABLE "ai_model_prefs" ADD COLUMN IF NOT EXISTS "language" varchar(24);
--> statement-breakpoint
ALTER TABLE "ai_model_prefs" ADD COLUMN IF NOT EXISTS "instructions" text;
--> statement-breakpoint
-- /settings usage: commands run per person (all time, per day, per command).
CREATE TABLE IF NOT EXISTS "usage_totals" (
	"user_id" varchar(20) PRIMARY KEY NOT NULL,
	"commands" integer DEFAULT 0 NOT NULL,
	"first_used_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "usage_daily" (
	"user_id" varchar(20) NOT NULL,
	"day" date NOT NULL,
	"commands" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "usage_daily_user_id_day_pk" PRIMARY KEY("user_id","day")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "usage_commands" (
	"user_id" varchar(20) NOT NULL,
	"command" varchar(64) NOT NULL,
	"uses" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "usage_commands_user_id_command_pk" PRIMARY KEY("user_id","command")
);
--> statement-breakpoint
-- Right-click "Save Message" and /tools saved.
CREATE TABLE IF NOT EXISTS "saved_messages" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" varchar(20) NOT NULL,
	"message_url" text NOT NULL,
	"author" varchar(64) NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"attachment" text,
	"saved_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "saved_messages_user_url_idx" ON "saved_messages" ("user_id","message_url");
--> statement-breakpoint
-- /tools todo.
CREATE TABLE IF NOT EXISTS "todos" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" varchar(20) NOT NULL,
	"task" text NOT NULL,
	"done" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "todos_user_idx" ON "todos" ("user_id","done","id");
