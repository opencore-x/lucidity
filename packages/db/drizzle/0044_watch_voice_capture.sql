CREATE TABLE "watch_capture_credentials" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"clerk_user_id" varchar(256) NOT NULL,
	"session_id" varchar(256) NOT NULL,
	"phone_device_id" varchar(128) NOT NULL,
	"computer_id" varchar(128) NOT NULL,
	"key_hash" varchar(64) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "watch_capture_credentials_key_hash_unique" UNIQUE("key_hash")
);
--> statement-breakpoint
ALTER TABLE "watch_capture_credentials" ADD CONSTRAINT "watch_capture_credentials_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "watch_capture_credentials_user_idx" ON "watch_capture_credentials" USING btree ("user_id");