CREATE TYPE "public"."verify_style" AS ENUM('button', 'question', 'age_gate');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "saved_embeds" (
	"guild_id" varchar(20) NOT NULL,
	"name" varchar(48) NOT NULL,
	"payload" jsonb NOT NULL,
	"buttons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"content" text,
	"created_by" varchar(20) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "saved_embeds_guild_id_name_pk" PRIMARY KEY("guild_id","name")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "sticky_messages" (
	"channel_id" varchar(20) PRIMARY KEY NOT NULL,
	"guild_id" varchar(20) NOT NULL,
	"content" text NOT NULL,
	"title" varchar(200),
	"color" varchar(6),
	"use_embed" boolean DEFAULT true NOT NULL,
	"message_id" varchar(20),
	"enabled" boolean DEFAULT true NOT NULL,
	"post_count" integer DEFAULT 0 NOT NULL,
	"created_by" varchar(20) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "verification_configs" (
	"guild_id" varchar(20) PRIMARY KEY NOT NULL,
	"channel_id" varchar(20) NOT NULL,
	"message_id" varchar(20),
	"role_id" varchar(20) NOT NULL,
	"style" "verify_style" DEFAULT 'button' NOT NULL,
	"title" varchar(256) DEFAULT 'Verify yourself' NOT NULL,
	"description" text,
	"button_label" varchar(64) DEFAULT 'Verify' NOT NULL,
	"question" varchar(256),
	"answer" varchar(128),
	"min_account_age_days" smallint DEFAULT 0 NOT NULL,
	"log_channel_id" varchar(20),
	"verified_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "saved_embeds" ADD CONSTRAINT "saved_embeds_guild_id_guilds_id_fk" FOREIGN KEY ("guild_id") REFERENCES "public"."guilds"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "sticky_messages" ADD CONSTRAINT "sticky_messages_guild_id_guilds_id_fk" FOREIGN KEY ("guild_id") REFERENCES "public"."guilds"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "verification_configs" ADD CONSTRAINT "verification_configs_guild_id_guilds_id_fk" FOREIGN KEY ("guild_id") REFERENCES "public"."guilds"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sticky_messages_guild_idx" ON "sticky_messages" USING btree ("guild_id");