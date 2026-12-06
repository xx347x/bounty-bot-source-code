CREATE TYPE "public"."feed_platform" AS ENUM('youtube', 'twitch', 'twitter', 'tiktok', 'instagram', 'reddit', 'pinterest');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "feeds" (
	"id" serial PRIMARY KEY NOT NULL,
	"guild_id" varchar(20) NOT NULL,
	"channel_id" varchar(20) NOT NULL,
	"platform" "feed_platform" NOT NULL,
	"handle" varchar(128) NOT NULL,
	"resolved_id" varchar(128),
	"message" text,
	"ping_role_id" varchar(20),
	"use_embed" boolean DEFAULT true NOT NULL,
	"last_post_id" varchar(256),
	"last_checked" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "level_configs" (
	"guild_id" varchar(20) PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"xp_per_message" smallint DEFAULT 15 NOT NULL,
	"cooldown_seconds" smallint DEFAULT 60 NOT NULL,
	"announce_channel_id" varchar(20),
	"announce_message" text DEFAULT '{user} reached level **{level}**!' NOT NULL,
	"announce" boolean DEFAULT true NOT NULL,
	"stack_roles" boolean DEFAULT false NOT NULL,
	"no_xp_channel_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"no_xp_role_ids" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "level_roles" (
	"guild_id" varchar(20) NOT NULL,
	"level" integer NOT NULL,
	"role_id" varchar(20) NOT NULL,
	CONSTRAINT "level_roles_guild_id_level_pk" PRIMARY KEY("guild_id","level")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "level_users" (
	"guild_id" varchar(20) NOT NULL,
	"user_id" varchar(20) NOT NULL,
	"xp" integer DEFAULT 0 NOT NULL,
	"level" integer DEFAULT 0 NOT NULL,
	"messages" integer DEFAULT 0 NOT NULL,
	"last_message_at" timestamp with time zone,
	CONSTRAINT "level_users_guild_id_user_id_pk" PRIMARY KEY("guild_id","user_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "reaction_roles" (
	"guild_id" varchar(20) NOT NULL,
	"message_id" varchar(20) NOT NULL,
	"channel_id" varchar(20) NOT NULL,
	"emoji" varchar(64) NOT NULL,
	"role_id" varchar(20) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reaction_roles_message_id_emoji_pk" PRIMARY KEY("message_id","emoji")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "feeds" ADD CONSTRAINT "feeds_guild_id_guilds_id_fk" FOREIGN KEY ("guild_id") REFERENCES "public"."guilds"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "level_configs" ADD CONSTRAINT "level_configs_guild_id_guilds_id_fk" FOREIGN KEY ("guild_id") REFERENCES "public"."guilds"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "level_roles" ADD CONSTRAINT "level_roles_guild_id_guilds_id_fk" FOREIGN KEY ("guild_id") REFERENCES "public"."guilds"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "level_users" ADD CONSTRAINT "level_users_guild_id_guilds_id_fk" FOREIGN KEY ("guild_id") REFERENCES "public"."guilds"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "reaction_roles" ADD CONSTRAINT "reaction_roles_guild_id_guilds_id_fk" FOREIGN KEY ("guild_id") REFERENCES "public"."guilds"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "feeds_guild_idx" ON "feeds" USING btree ("guild_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "feeds_poll_idx" ON "feeds" USING btree ("platform","handle");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "feeds_unique_idx" ON "feeds" USING btree ("channel_id","platform","handle");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "level_rank_idx" ON "level_users" USING btree ("guild_id","xp");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reaction_roles_guild_idx" ON "reaction_roles" USING btree ("guild_id");