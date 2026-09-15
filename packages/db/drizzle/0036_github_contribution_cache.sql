CREATE TABLE "github_contribution_cache" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"external_account_id" varchar(255) NOT NULL,
	"snapshot" jsonb,
	"refresh_after" timestamp with time zone NOT NULL,
	"lease_id" uuid,
	"last_status" varchar(20) DEFAULT 'ready' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "github_contribution_cache" ADD CONSTRAINT "github_contribution_cache_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;