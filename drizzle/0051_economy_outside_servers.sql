-- Economy outside a server (in bounty's DMs, or as a user app where bounty isn't a member) keeps its balance
-- under "dm-<user id>". That never worked: the column was 20 characters ("dm-" plus a 19-digit ID is 22), and it
-- was tied to the guilds table, which has no such row. Found 2026-11-23 by running every command against a real
-- database. The tie is dropped (guild rows are never deleted, so its cascade did nothing) and the column widened.
ALTER TABLE "economy_users" DROP CONSTRAINT IF EXISTS "economy_users_guild_id_guilds_id_fk";
--> statement-breakpoint
ALTER TABLE "economy_users" ALTER COLUMN "guild_id" TYPE varchar(24);
