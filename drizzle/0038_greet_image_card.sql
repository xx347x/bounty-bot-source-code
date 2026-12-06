-- Image welcome/goodbye/boost cards (,welcome card on): { enabled, color, background }.
ALTER TABLE "greet_configs" ADD COLUMN IF NOT EXISTS "image_card" jsonb;
