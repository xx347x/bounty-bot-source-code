ALTER TABLE "guilds" ALTER COLUMN "embed_color" SET DEFAULT '2B2D31';
--> statement-breakpoint
-- Every server still on an old default (the pink, the sky blue, the greys)
-- moves to the clear house look. A colour a server picked for itself is left alone.
-- Safe to run more than once.
UPDATE "guilds" SET "embed_color" = '2B2D31'
  WHERE upper("embed_color") IN ('F27CB1', '6CC4FF', '272727', '555555', '5B2E9D');
