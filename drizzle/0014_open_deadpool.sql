CREATE TABLE IF NOT EXISTS "activity_members" (
	"id" serial PRIMARY KEY NOT NULL,
	"guild_id" varchar(20) NOT NULL,
	"user_id" varchar(20) NOT NULL,
	"event_type" varchar(8) NOT NULL,
	"day" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "activity_messages" (
	"guild_id" varchar(20) NOT NULL,
	"channel_id" varchar(20) NOT NULL,
	"user_id" varchar(20) NOT NULL,
	"day" date NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "activity_messages_guild_id_channel_id_user_id_day_pk" PRIMARY KEY("guild_id","channel_id","user_id","day")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "activity_reactions" (
	"guild_id" varchar(20) NOT NULL,
	"user_id" varchar(20) NOT NULL,
	"day" date NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "activity_reactions_guild_id_user_id_day_pk" PRIMARY KEY("guild_id","user_id","day")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "activity_voice" (
	"guild_id" varchar(20) NOT NULL,
	"user_id" varchar(20) NOT NULL,
	"day" date NOT NULL,
	"seconds" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "activity_voice_guild_id_user_id_day_pk" PRIMARY KEY("guild_id","user_id","day")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "activity_members" ADD CONSTRAINT "activity_members_guild_id_guilds_id_fk" FOREIGN KEY ("guild_id") REFERENCES "public"."guilds"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "activity_messages" ADD CONSTRAINT "activity_messages_guild_id_guilds_id_fk" FOREIGN KEY ("guild_id") REFERENCES "public"."guilds"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "activity_reactions" ADD CONSTRAINT "activity_reactions_guild_id_guilds_id_fk" FOREIGN KEY ("guild_id") REFERENCES "public"."guilds"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "activity_voice" ADD CONSTRAINT "activity_voice_guild_id_guilds_id_fk" FOREIGN KEY ("guild_id") REFERENCES "public"."guilds"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "activity_members_guild_day_idx" ON "activity_members" USING btree ("guild_id","day");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "activity_messages_guild_day_idx" ON "activity_messages" USING btree ("guild_id","day");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "activity_reactions_guild_day_idx" ON "activity_reactions" USING btree ("guild_id","day");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "activity_voice_guild_day_idx" ON "activity_voice" USING btree ("guild_id","day");