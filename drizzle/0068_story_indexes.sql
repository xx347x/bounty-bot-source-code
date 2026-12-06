-- The website's recap (modules/dashboard/story.js; 2026-12-05) reads one person's messages and voice time across
-- every server. Both tables were only indexed by server, so that meant reading all of them for each person.
CREATE INDEX IF NOT EXISTS "activity_messages_user_idx" ON "activity_messages" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "activity_voice_user_idx" ON "activity_voice" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "level_users_user_idx" ON "level_users" USING btree ("user_id");
