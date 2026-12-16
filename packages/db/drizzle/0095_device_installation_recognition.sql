ALTER TABLE "account_devices" ADD COLUMN "installation_proof_hash" varchar(64);--> statement-breakpoint
ALTER TABLE "account_devices" ADD COLUMN "installation_group_id" uuid;--> statement-breakpoint
ALTER TABLE "account_devices" ADD COLUMN "installation_first_seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "account_devices" ADD COLUMN "local_computer_id" varchar(128);--> statement-breakpoint
ALTER TABLE "account_devices" ADD COLUMN "local_computer_proof_hash" varchar(64);