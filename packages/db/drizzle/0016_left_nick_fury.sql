CREATE TYPE "public"."journal_observation_kind" AS ENUM('activity', 'mention', 'commitment', 'fact');--> statement-breakpoint
CREATE TABLE "journal_observations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"segment_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" "journal_observation_kind" NOT NULL,
	"label" text NOT NULL,
	"value" double precision,
	"unit" varchar(32),
	"occurred_at" timestamp,
	"confidence" double precision NOT NULL,
	"start_offset" integer NOT NULL,
	"end_offset" integer NOT NULL,
	"project_id" uuid,
	"task_id" uuid,
	"person_user_id" uuid,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "journal_segment_extractions" (
	"segment_id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"extracted_at" timestamp DEFAULT now() NOT NULL,
	"extractor_version" varchar(32) NOT NULL,
	"model" varchar(64),
	"observation_count" integer DEFAULT 0 NOT NULL,
	"error" text
);
--> statement-breakpoint
ALTER TABLE "journal_observations" ADD CONSTRAINT "journal_observations_segment_id_journal_segments_id_fk" FOREIGN KEY ("segment_id") REFERENCES "public"."journal_segments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_observations" ADD CONSTRAINT "journal_observations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_observations" ADD CONSTRAINT "journal_observations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_observations" ADD CONSTRAINT "journal_observations_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_observations" ADD CONSTRAINT "journal_observations_person_user_id_users_id_fk" FOREIGN KEY ("person_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_segment_extractions" ADD CONSTRAINT "journal_segment_extractions_segment_id_journal_segments_id_fk" FOREIGN KEY ("segment_id") REFERENCES "public"."journal_segments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_segment_extractions" ADD CONSTRAINT "journal_segment_extractions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "journal_observations_segment_idx" ON "journal_observations" USING btree ("segment_id");--> statement-breakpoint
CREATE INDEX "journal_observations_user_kind_idx" ON "journal_observations" USING btree ("user_id","kind");--> statement-breakpoint
CREATE INDEX "journal_observations_project_idx" ON "journal_observations" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "journal_segment_extractions_user_version_idx" ON "journal_segment_extractions" USING btree ("user_id","extractor_version");