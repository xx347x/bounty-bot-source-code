-- Premium counter kinds for ,counters (messages today, joins this week, leaves today, emojis).
ALTER TYPE "counter_kind" ADD VALUE IF NOT EXISTS 'messages_today';--> statement-breakpoint
ALTER TYPE "counter_kind" ADD VALUE IF NOT EXISTS 'joins_week';--> statement-breakpoint
ALTER TYPE "counter_kind" ADD VALUE IF NOT EXISTS 'leaves_today';--> statement-breakpoint
ALTER TYPE "counter_kind" ADD VALUE IF NOT EXISTS 'emojis';
