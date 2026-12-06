CREATE TABLE IF NOT EXISTS "ai_user_keys" (
	"user_id" varchar(20) PRIMARY KEY NOT NULL,
	"provider" varchar(20) NOT NULL,
	"key_enc" text NOT NULL,
	"key_tail" varchar(8) NOT NULL,
	"model" varchar(160) NOT NULL,
	"models" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"use_own" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
