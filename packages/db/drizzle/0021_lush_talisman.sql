ALTER TABLE "organizations" RENAME COLUMN "slug" TO "handle";--> statement-breakpoint
DROP INDEX "organizations_slug_lower_unique";--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "description" varchar(200);--> statement-breakpoint
CREATE UNIQUE INDEX "organizations_handle_lower_unique" ON "organizations" USING btree (lower("handle"));