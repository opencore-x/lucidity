CREATE TYPE "public"."journal_source" AS ENUM('voice', 'typed');--> statement-breakpoint
CREATE TABLE "journal_days" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"local_date" date NOT NULL,
	"time_zone" varchar(64),
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now(),
	CONSTRAINT "journal_days_user_date_unique" UNIQUE("user_id","local_date")
);
--> statement-breakpoint
CREATE TABLE "journal_segments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"day_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"captured_at" timestamp NOT NULL,
	"transcript" text NOT NULL,
	"duration_ms" integer,
	"source" "journal_source" DEFAULT 'voice' NOT NULL,
	"engine" varchar(50),
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "journal_days" ADD CONSTRAINT "journal_days_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_segments" ADD CONSTRAINT "journal_segments_day_id_journal_days_id_fk" FOREIGN KEY ("day_id") REFERENCES "public"."journal_days"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_segments" ADD CONSTRAINT "journal_segments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "journal_days_user_date_idx" ON "journal_days" USING btree ("user_id","local_date");--> statement-breakpoint
CREATE INDEX "journal_segments_day_captured_idx" ON "journal_segments" USING btree ("day_id","captured_at");--> statement-breakpoint
CREATE INDEX "journal_segments_user_idx" ON "journal_segments" USING btree ("user_id");