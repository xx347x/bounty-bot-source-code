-- `/ai models`: the text and image model each person picked. Null means the bot's default.
CREATE TABLE IF NOT EXISTS "ai_model_prefs" (
	"user_id" varchar(20) PRIMARY KEY NOT NULL,
	"model" varchar(100),
	"image_model" varchar(100),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
