CREATE TABLE "computer_credentials" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"name" varchar(120) NOT NULL,
	"key_hash" varchar(64) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	CONSTRAINT "computer_credentials_key_hash_unique" UNIQUE("key_hash")
);
--> statement-breakpoint
CREATE TABLE "computer_pairings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" varchar(24) NOT NULL,
	"secret_hash" varchar(64) NOT NULL,
	"key_hash" varchar(64) NOT NULL,
	"name" varchar(120) NOT NULL,
	"user_id" uuid,
	"status" varchar(12) DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "computer_pairings_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "computer_credentials" ADD CONSTRAINT "computer_credentials_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "computer_pairings" ADD CONSTRAINT "computer_pairings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "computer_credentials_user_idx" ON "computer_credentials" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "computer_pairings_expiry_idx" ON "computer_pairings" USING btree ("expires_at");