-- Premium gifts (,premium gift / ,premium gifts): Premium bought or won to give away. Each row is one
-- gift of one month or one year, held by owner_id until it is given to someone (redeemed_by).
CREATE TABLE IF NOT EXISTS "premium_gifts" (
	"id" serial PRIMARY KEY NOT NULL,
	"owner_id" varchar(20) NOT NULL,
	"plan" varchar(12) NOT NULL,
	"status" varchar(12) DEFAULT 'ready' NOT NULL,
	"source" varchar(16) NOT NULL,
	"ref" varchar(120),
	"stripe_payment_intent" varchar(64),
	"given_by" varchar(20),
	"redeemed_by" varchar(20),
	"redeemed_at" timestamp with time zone,
	"subscription_id" integer,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "premium_gifts_owner_idx" ON "premium_gifts" ("owner_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "premium_gifts_ref_idx" ON "premium_gifts" ("ref");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "premium_gifts_pi_idx" ON "premium_gifts" ("stripe_payment_intent");
