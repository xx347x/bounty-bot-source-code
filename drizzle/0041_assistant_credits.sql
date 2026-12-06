-- The dashboard assistant: credits a person has used this month.
CREATE TABLE IF NOT EXISTS "assistant_credits" (
	"user_id" varchar(20) PRIMARY KEY NOT NULL,
	"period" varchar(7) NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
