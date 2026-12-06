-- Existing guilds still carry an embed colour from an older default (the purple
-- 5B2E9D, or the interim 555555). SET DEFAULT never rewrites existing rows, so
-- move anyone still on an old default onto the current one. Anyone who chose a
-- colour themselves is left alone.
UPDATE "guilds" SET "embed_color" = '272727'
  WHERE "embed_color" IN ('5B2E9D', '555555', '5b2e9d');
