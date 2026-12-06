CREATE TABLE IF NOT EXISTS "counting_configs" (
	"guild_id" varchar(20) PRIMARY KEY NOT NULL,
	"channel_id" varchar(20) NOT NULL,
	"current" integer DEFAULT 0 NOT NULL,
	"last_user_id" varchar(20),
	"record" integer DEFAULT 0 NOT NULL,
	"record_holder_id" varchar(20),
	"reset_on_fail" boolean DEFAULT true NOT NULL,
	"alternate" boolean DEFAULT true NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "counting_users" (
	"guild_id" varchar(20) NOT NULL,
	"user_id" varchar(20) NOT NULL,
	"counted" integer DEFAULT 0 NOT NULL,
	"ruined" integer DEFAULT 0 NOT NULL,
	"highest" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "counting_users_guild_id_user_id_pk" PRIMARY KEY("guild_id","user_id")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "counting_configs" ADD CONSTRAINT "counting_configs_guild_id_guilds_id_fk" FOREIGN KEY ("guild_id") REFERENCES "public"."guilds"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "counting_users" ADD CONSTRAINT "counting_users_guild_id_guilds_id_fk" FOREIGN KEY ("guild_id") REFERENCES "public"."guilds"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "counting_top_idx" ON "counting_users" USING btree ("guild_id","counted");