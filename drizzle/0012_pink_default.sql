-- Existing guilds still carry an earlier default colour, and SET DEFAULT only
-- affects new rows. Move anyone still on a previous default onto the pink.
-- Servers that chose their own colour are left alone.
UPDATE "guilds" SET "embed_color" = 'F27CB1'
  WHERE "embed_color" IN ('272727', '555555', '5B2E9D', '5b2e9d', '2b2d31', '2B2D31');
