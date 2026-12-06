-- Staff applications: a server's forms and the applications made with them.
CREATE TABLE IF NOT EXISTS "application_forms" (
	"id" serial PRIMARY KEY NOT NULL,
	"guild_id" varchar(20) NOT NULL,
	"name" varchar(32) NOT NULL,
	"title" varchar(80) NOT NULL,
	"description" varchar(1000),
	"mode" varchar(10) DEFAULT 'form' NOT NULL,
	"questions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"log_channel_id" varchar(20),
	"reviewer_role_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"accept_role_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"required_role_id" varchar(20),
	"ticket_category_id" varchar(20),
	"open" boolean DEFAULT true NOT NULL,
	"dm_result" boolean DEFAULT true NOT NULL,
	"ping_reviewers" boolean DEFAULT true NOT NULL,
	"cooldown_hours" integer DEFAULT 24 NOT NULL,
	"min_account_days" integer DEFAULT 0 NOT NULL,
	"min_member_days" integer DEFAULT 0 NOT NULL,
	"question_minutes" integer DEFAULT 10 NOT NULL,
	"created_by" varchar(20),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "application_forms_guild_name_idx" ON "application_forms" USING btree ("guild_id","name");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "applications" (
	"id" serial PRIMARY KEY NOT NULL,
	"guild_id" varchar(20) NOT NULL,
	"form_id" integer NOT NULL,
	"user_id" varchar(20) NOT NULL,
	"status" varchar(12) DEFAULT 'in_progress' NOT NULL,
	"mode" varchar(10) NOT NULL,
	"step" integer DEFAULT 0 NOT NULL,
	"answers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"ticket_channel_id" varchar(20),
	"log_channel_id" varchar(20),
	"log_message_id" varchar(20),
	"reviewer_id" varchar(20),
	"reason" varchar(1000),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_activity_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone,
	"decided_at" timestamp with time zone
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "applications" ADD CONSTRAINT "applications_form_id_application_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."application_forms"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "applications_user_idx" ON "applications" USING btree ("guild_id","user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "applications_form_idx" ON "applications" USING btree ("form_id","status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "applications_status_idx" ON "applications" USING btree ("status","last_activity_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "applications_ticket_idx" ON "applications" USING btree ("ticket_channel_id");
