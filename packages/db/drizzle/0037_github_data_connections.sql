CREATE TABLE "github_connections" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"connection_id" uuid,
	"github_user_id" varchar(64),
	"login" varchar(39),
	"credentials" text,
	"pending_state_hash" varchar(64),
	"pending_verifier" text,
	"pending_expires_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "github_connections" ADD CONSTRAINT "github_connections_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;