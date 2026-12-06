-- Live server stats: a counter for people in voice channels.
ALTER TYPE "public"."counter_kind" ADD VALUE IF NOT EXISTS 'voice';
