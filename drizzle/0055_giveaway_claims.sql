CREATE TABLE IF NOT EXISTS "giveaway_claims" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"giveaway_id" integer NOT NULL,
	"user_id" varchar(20) NOT NULL,
	"answers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "giveaway_claims" ADD CONSTRAINT "giveaway_claims_giveaway_id_giveaways_id_fk" FOREIGN KEY ("giveaway_id") REFERENCES "public"."giveaways"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "giveaway_claims_one_idx" ON "giveaway_claims" USING btree ("giveaway_id","user_id");
