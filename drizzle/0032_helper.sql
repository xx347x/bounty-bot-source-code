-- Support/suggestions helper (`,helper`, developers only).
CREATE TABLE IF NOT EXISTS "helper_configs" (
	"guild_id" varchar(20) PRIMARY KEY NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "helper_threads" (
	"thread_id" varchar(20) PRIMARY KEY NOT NULL,
	"guild_id" varchar(20) NOT NULL,
	"kind" varchar(16) DEFAULT 'support' NOT NULL,
	"mode" varchar(8) DEFAULT 'bot' NOT NULL,
	"turns" integer DEFAULT 0 NOT NULL,
	"broken" integer DEFAULT 0 NOT NULL,
	"solved" boolean DEFAULT false NOT NULL,
	"claimed_by" varchar(20),
	"uid" integer,
	"status" varchar(24),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "helper_threads_guild_idx" ON "helper_threads" ("guild_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "helper_votes" (
	"thread_id" varchar(20) NOT NULL,
	"user_id" varchar(20) NOT NULL,
	"vote" smallint NOT NULL,
	CONSTRAINT "helper_votes_thread_id_user_id_pk" PRIMARY KEY("thread_id","user_id")
);
