-- No backfill: legacy source='claude' also represented Codex and other AI clients.
CREATE TYPE "public"."comment_agent_provider" AS ENUM('claude', 'codex');--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "agent_provider" "comment_agent_provider";
