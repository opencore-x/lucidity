CREATE TABLE "card_sync_receipts" (
	"user_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"command" jsonb NOT NULL,
	"acknowledgment" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "card_sync_receipts_user_id_operation_id_pk" PRIMARY KEY("user_id","operation_id")
);
--> statement-breakpoint
ALTER TABLE "card_sync_receipts" ADD CONSTRAINT "card_sync_receipts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;