ALTER TABLE "users" ADD COLUMN "handle" varchar(30);--> statement-breakpoint
CREATE UNIQUE INDEX "users_handle_lower_unique" ON "users" USING btree (lower("handle"));