-- Role guard (,roleguard): roles only some people may hand out, and roles nobody may be given.
CREATE TABLE IF NOT EXISTS "role_guards" (
	"guild_id" varchar(20) PRIMARY KEY NOT NULL REFERENCES "guilds"("id") ON DELETE CASCADE,
	"enabled" boolean DEFAULT true NOT NULL,
	"protected_role_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"quarantined_role_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"allowances" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"log_channel_id" varchar(20),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
