CREATE TABLE "coding_activities" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"clerk_user_id" varchar(256) NOT NULL,
	"session_id" varchar(256) NOT NULL,
	"computer_id" varchar(128) NOT NULL,
	"app_id" varchar(100) NOT NULL,
	"environment" varchar(16) NOT NULL,
	"key_hash" varchar(64) NOT NULL,
	"push_token" varchar(512),
	"revision" bigint DEFAULT 0 NOT NULL,
	"disabled" boolean DEFAULT false NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "coding_activities_key_hash_unique" UNIQUE("key_hash"),
	CONSTRAINT "coding_activities_push_token_unique" UNIQUE("push_token")
);
--> statement-breakpoint
ALTER TABLE "coding_activities" ADD CONSTRAINT "coding_activities_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "coding_activities_user_idx" ON "coding_activities" USING btree ("user_id");