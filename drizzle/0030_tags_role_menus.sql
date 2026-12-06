-- Tags (`,tag`) and role menus (`,role menu`).
--
-- tags: a server's saved text, posted when someone types `,<name>` or `,tag <name>`.
CREATE TABLE IF NOT EXISTS "tags" (
	"id" serial PRIMARY KEY NOT NULL,
	"guild_id" varchar(20) NOT NULL,
	"name" varchar(32) NOT NULL,
	"content" text NOT NULL,
	"owner_id" varchar(20) NOT NULL,
	"uses" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tags_guild_name_idx" ON "tags" ("guild_id", "name");
--> statement-breakpoint
-- role_menus: a posted card with a button (or a dropdown) per role. `roles` is
-- [{ "roleId": "…", "emoji": "…" | null }] in the order they show.
CREATE TABLE IF NOT EXISTS "role_menus" (
	"id" serial PRIMARY KEY NOT NULL,
	"guild_id" varchar(20) NOT NULL,
	"channel_id" varchar(20) NOT NULL,
	"message_id" varchar(20),
	"title" varchar(100) NOT NULL,
	"description" varchar(1000),
	"style" varchar(10) DEFAULT 'buttons' NOT NULL,
	"single" boolean DEFAULT false NOT NULL,
	"roles" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" varchar(20) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "role_menus_guild_idx" ON "role_menus" ("guild_id");
