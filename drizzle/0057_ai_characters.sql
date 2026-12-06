CREATE TABLE IF NOT EXISTS "ai_characters" (
	"id" serial PRIMARY KEY NOT NULL,
	"guild_id" varchar(20) NOT NULL,
	"name" varchar(32) NOT NULL,
	"name_key" varchar(32) NOT NULL,
	"persona" text NOT NULL,
	"avatar" text,
	"avatar_type" varchar(16),
	"channels" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"mode" varchar(8) DEFAULT 'named' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_by" varchar(20) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ai_characters_guild_name" ON "ai_characters" USING btree ("guild_id","name_key");
