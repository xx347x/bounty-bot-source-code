CREATE TABLE IF NOT EXISTS "premium_subscriptions" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" varchar(20) NOT NULL,
	"plan" varchar(12) NOT NULL,
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"slots" smallint DEFAULT 1 NOT NULL,
	"current_period_end" timestamp with time zone,
	"cancel_at_period_end" boolean DEFAULT false NOT NULL,
	"stripe_customer_id" varchar(64),
	"stripe_subscription_id" varchar(64),
	"stripe_session_id" varchar(96),
	"granted_by" varchar(20),
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "premium_subscriptions_user_idx" ON "premium_subscriptions" ("user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "premium_subscriptions_session_idx" ON "premium_subscriptions" ("stripe_session_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "premium_subscriptions_sub_idx" ON "premium_subscriptions" ("stripe_subscription_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "premium_guilds" (
	"guild_id" varchar(20) PRIMARY KEY NOT NULL,
	"user_id" varchar(20),
	"granted_by" varchar(20),
	"expires_at" timestamp with time zone,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "premium_guilds_user_idx" ON "premium_guilds" ("user_id");
--> statement-breakpoint
ALTER TABLE "automod_configs" ADD COLUMN IF NOT EXISTS "min_account_age_days" smallint DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "automod_configs" ADD COLUMN IF NOT EXISTS "max_emojis" smallint DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "automod_configs" ADD COLUMN IF NOT EXISTS "max_lines" smallint DEFAULT 0 NOT NULL;
