-- Closed premium tickets, readable by their opener at bounty.rest/transcripts/<token>.
CREATE TABLE IF NOT EXISTS "ticket_transcripts" (
	"token" varchar(40) PRIMARY KEY NOT NULL,
	"guild_id" varchar(20) NOT NULL,
	"guild_name" varchar(100) NOT NULL,
	"guild_icon" text,
	"channel_name" varchar(100) NOT NULL,
	"number" integer,
	"kind" varchar(20),
	"owner_id" varchar(20) NOT NULL,
	"closed_by" varchar(20),
	"opened_at" timestamp with time zone,
	"closed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"messages" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ticket_transcripts_guild_idx" ON "ticket_transcripts" USING btree ("guild_id","closed_at");
