CREATE TABLE IF NOT EXISTS "server_backups" (
	"id" serial PRIMARY KEY NOT NULL,
	"guild_id" varchar(20) NOT NULL,
	"code" varchar(12) NOT NULL,
	"name" varchar(100) NOT NULL,
	"created_by" varchar(20) NOT NULL,
	"payload" jsonb NOT NULL,
	"channel_count" smallint DEFAULT 0 NOT NULL,
	"role_count" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "server_backups" ADD CONSTRAINT "server_backups_guild_id_guilds_id_fk" FOREIGN KEY ("guild_id") REFERENCES "public"."guilds"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "server_backups_guild_idx" ON "server_backups" USING btree ("guild_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "server_backups_code_idx" ON "server_backups" USING btree ("guild_id","code");