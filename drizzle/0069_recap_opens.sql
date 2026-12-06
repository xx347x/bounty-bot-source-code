-- Who has opened the website's recap (modules/dashboard/story.js; hesis, 2026-12-05: "I also want the amount of people
-- who have opened their wrapped… so we don't lose track or lie"). One row per person: a Discord ID when they were
-- logged in, otherwise the random id their browser keeps ("w" and 19 hex characters). Nothing else about them.
CREATE TABLE IF NOT EXISTS "recap_opens" (
	"viewer" varchar(20) PRIMARY KEY NOT NULL,
	"opens" integer DEFAULT 1 NOT NULL,
	"first_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL
);
