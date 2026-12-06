-- Shops and order queues (modules/utility/commands/shop.js; hesis, 2026-12-03).
CREATE TABLE IF NOT EXISTS "shop_settings" (
	"guild_id" varchar(20) PRIMARY KEY NOT NULL,
	"title" varchar(100) DEFAULT 'Shop' NOT NULL,
	"description" text,
	"queue_channel_id" varchar(20),
	"staff_role_id" varchar(20),
	"ticket_panel_id" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "shop_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"guild_id" varchar(20) NOT NULL,
	"name" varchar(80) NOT NULL,
	"price" varchar(60) NOT NULL,
	"tagline" varchar(120),
	"includes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shop_items_guild_idx" ON "shop_items" ("guild_id","position");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "shop_orders" (
	"id" serial PRIMARY KEY NOT NULL,
	"guild_id" varchar(20) NOT NULL,
	"number" integer NOT NULL,
	"item_name" varchar(80) NOT NULL,
	"customer_id" varchar(20) NOT NULL,
	"quantity" varchar(60) DEFAULT '1' NOT NULL,
	"paid" boolean DEFAULT false NOT NULL,
	"fastpass" boolean DEFAULT false NOT NULL,
	"note" text,
	"status" varchar(16) DEFAULT 'new' NOT NULL,
	"channel_id" varchar(20),
	"message_id" varchar(20),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shop_orders_guild_idx" ON "shop_orders" ("guild_id","status");
