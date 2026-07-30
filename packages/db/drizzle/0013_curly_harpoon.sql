CREATE TYPE "public"."author_kind" AS ENUM('human', 'agent');--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "author_kind" "author_kind" DEFAULT 'human' NOT NULL;--> statement-breakpoint
-- Backfill: every comment already recorded as Claude's is an agent comment. Without this
-- the NOT NULL DEFAULT 'human' would silently relabel Lucid's entire comment history as
-- written by a person, which is exactly the attribution this column exists to get right.
UPDATE "comments" SET "author_kind" = 'agent' WHERE "source" = 'claude';
