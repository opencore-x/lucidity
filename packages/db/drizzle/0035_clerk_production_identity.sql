ALTER TABLE "users" ADD COLUMN "legacy_clerk_id" varchar;--> statement-breakpoint
CREATE UNIQUE INDEX "users_legacy_clerk_id_unique" ON "users" USING btree ("legacy_clerk_id");