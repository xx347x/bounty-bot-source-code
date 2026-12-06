-- bounty's own polls (/poll): the card, its settings and every vote.
CREATE TABLE IF NOT EXISTS "polls" (
	"id" serial PRIMARY KEY NOT NULL,
	"guild_id" varchar(20) NOT NULL,
	"channel_id" varchar(20) NOT NULL,
	"message_id" varchar(20) DEFAULT '0' NOT NULL,
	"host_id" varchar(20) NOT NULL,
	"question" varchar(300) NOT NULL,
	"options" jsonb NOT NULL,
	"kind" varchar(12) DEFAULT 'single' NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" varchar(8) DEFAULT 'open' NOT NULL,
	"ends_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "polls_message_idx" ON "polls" ("message_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "polls_due_idx" ON "polls" ("status","ends_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "polls_guild_idx" ON "polls" ("guild_id","status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "poll_votes" (
	"poll_id" integer NOT NULL,
	"user_id" varchar(20) NOT NULL,
	"choices" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"voted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "poll_votes_poll_id_user_id_pk" PRIMARY KEY("poll_id","user_id")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "poll_votes" ADD CONSTRAINT "poll_votes_poll_id_polls_id_fk" FOREIGN KEY ("poll_id") REFERENCES "public"."polls"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
