ALTER TABLE "computer_credentials" ADD COLUMN "desktop" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "computer_pairings" ADD COLUMN "desktop" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "computer_pairings" ADD COLUMN "setup_computer_id" varchar(128);--> statement-breakpoint
ALTER TABLE "computer_pairings" ADD COLUMN "setup_account_id" uuid;--> statement-breakpoint
ALTER TABLE "computers" ADD COLUMN "key_hash" varchar(64);--> statement-breakpoint
ALTER TABLE "computers" ADD COLUMN "setup_managed" boolean DEFAULT false NOT NULL;