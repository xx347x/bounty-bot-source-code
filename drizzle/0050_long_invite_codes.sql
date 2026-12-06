-- Invite codes can be longer than 32 characters (2026-11-23: Discord handed bounty
-- "imperial-destiny-1513982022400344244", 36 characters, and every join through it failed with
-- "value too long for type character varying(32)", so nobody was credited for those invites).
-- Widened to 100 in both tables that hold a code. Safe to run more than once.
ALTER TABLE "invite_codes" ALTER COLUMN "code" TYPE varchar(100);
--> statement-breakpoint
ALTER TABLE "invite_attribution" ALTER COLUMN "code" TYPE varchar(100);
