-- Vanity roles (`,vanity`): members who put the server's vanity (like /bounty) in their
-- custom status get a role, and lose it when they take it out. One row per server.
CREATE TABLE IF NOT EXISTS "vanity_configs" (
	"guild_id" varchar(20) PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"text" varchar(100) NOT NULL,
	"role_id" varchar(20),
	"channel_id" varchar(20),
	"message" text,
	"leave_message" text,
	"dm" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
