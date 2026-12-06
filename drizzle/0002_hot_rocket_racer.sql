CREATE TABLE IF NOT EXISTS "antinuke_configs" (
	"guild_id" varchar(20) PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"thresholds" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"punishment" varchar(16) DEFAULT 'ban' NOT NULL,
	"window_seconds" smallint DEFAULT 30 NOT NULL,
	"whitelist_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"log_channel_id" varchar(20),
	"ping_role_id" varchar(20)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "economy_users" (
	"guild_id" varchar(20) NOT NULL,
	"user_id" varchar(20) NOT NULL,
	"wallet" integer DEFAULT 0 NOT NULL,
	"bank" integer DEFAULT 0 NOT NULL,
	"bank_limit" integer DEFAULT 25000 NOT NULL,
	"items" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"streak" integer DEFAULT 0 NOT NULL,
	"total_earned" integer DEFAULT 0 NOT NULL,
	"total_gambled" integer DEFAULT 0 NOT NULL,
	"last_daily" timestamp with time zone,
	"last_work" timestamp with time zone,
	"last_rob" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "economy_users_guild_id_user_id_pk" PRIMARY KEY("guild_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "guilds" ALTER COLUMN "embed_color" SET DEFAULT '555555';--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "antinuke_configs" ADD CONSTRAINT "antinuke_configs_guild_id_guilds_id_fk" FOREIGN KEY ("guild_id") REFERENCES "public"."guilds"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "economy_users" ADD CONSTRAINT "economy_users_guild_id_guilds_id_fk" FOREIGN KEY ("guild_id") REFERENCES "public"."guilds"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "economy_rich_idx" ON "economy_users" USING btree ("guild_id","wallet");