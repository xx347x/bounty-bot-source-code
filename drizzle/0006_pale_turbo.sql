CREATE TABLE IF NOT EXISTS "honeypot_configs" (
	"guild_id" varchar(20) PRIMARY KEY NOT NULL,
	"channel_id" varchar(20) NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"action" varchar(16) DEFAULT 'ban' NOT NULL,
	"delete_message" boolean DEFAULT true NOT NULL,
	"min_account_age_days" smallint DEFAULT 0 NOT NULL,
	"log_channel_id" varchar(20),
	"caught" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "honeypot_configs" ADD CONSTRAINT "honeypot_configs_guild_id_guilds_id_fk" FOREIGN KEY ("guild_id") REFERENCES "public"."guilds"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
