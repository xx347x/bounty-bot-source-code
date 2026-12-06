ALTER TABLE "users" ADD COLUMN "ghost_mode" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "media_consent" boolean DEFAULT true NOT NULL;