CREATE TABLE IF NOT EXISTS "starboard_configs" (
	"guild_id" varchar(20) PRIMARY KEY NOT NULL,
	"channel_id" varchar(20) NOT NULL,
	"emoji" varchar(64) DEFAULT '⭐' NOT NULL,
	"threshold" smallint DEFAULT 3 NOT NULL,
	"allow_self_star" boolean DEFAULT false NOT NULL,
	"allow_nsfw" boolean DEFAULT false NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "starboard_entries" (
	"guild_id" varchar(20) NOT NULL,
	"message_id" varchar(20) NOT NULL,
	"channel_id" varchar(20) NOT NULL,
	"author_id" varchar(20) NOT NULL,
	"star_message_id" varchar(20),
	"star_count" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "starboard_entries_guild_id_message_id_pk" PRIMARY KEY("guild_id","message_id")
);
--> statement-breakpoint
ALTER TABLE "guilds" ALTER COLUMN "embed_color" SET DEFAULT '272727';--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "starboard_configs" ADD CONSTRAINT "starboard_configs_guild_id_guilds_id_fk" FOREIGN KEY ("guild_id") REFERENCES "public"."guilds"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "starboard_entries" ADD CONSTRAINT "starboard_entries_guild_id_guilds_id_fk" FOREIGN KEY ("guild_id") REFERENCES "public"."guilds"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "starboard_top_idx" ON "starboard_entries" USING btree ("guild_id","star_count");