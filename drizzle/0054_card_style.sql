ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "card_style" varchar(8) DEFAULT 'cards' NOT NULL;
