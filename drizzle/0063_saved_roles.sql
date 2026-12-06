-- The roles someone had when they were banned or left (role restore, modules/moderation/rolerestore.js).
CREATE TABLE IF NOT EXISTS "saved_roles" (
	"guild_id" varchar(20) NOT NULL,
	"user_id" varchar(20) NOT NULL,
	"role_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"why" varchar(8) NOT NULL DEFAULT 'left',
	"saved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "saved_roles_pk" PRIMARY KEY("guild_id","user_id")
);
