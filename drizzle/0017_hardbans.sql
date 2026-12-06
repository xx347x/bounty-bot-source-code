ALTER TYPE "case_kind" ADD VALUE IF NOT EXISTS 'hardban';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "hard_bans" (
	"guild_id" varchar(20) NOT NULL REFERENCES "guilds"("id") ON DELETE cascade,
	"user_id" varchar(20) NOT NULL,
	"moderator_id" varchar(20) NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hard_bans_guild_id_user_id_pk" PRIMARY KEY("guild_id","user_id")
);
