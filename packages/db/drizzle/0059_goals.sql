CREATE TABLE "goal_actions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"goal_id" uuid NOT NULL,
	"key" varchar(40) NOT NULL,
	"title" varchar(100) NOT NULL,
	"instruction" text NOT NULL,
	"references" jsonb NOT NULL,
	"status" varchar(16) DEFAULT 'proposed' NOT NULL,
	"claim_token" uuid,
	"claimed_at" timestamp with time zone,
	"result_note_id" uuid,
	"result_markdown" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "goal_checks" (
	"goal_id" uuid NOT NULL,
	"key" varchar(40) NOT NULL,
	"data" jsonb NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "goal_checks_goal_id_key_pk" PRIMARY KEY("goal_id","key")
);
--> statement-breakpoint
CREATE TABLE "goal_links" (
	"goal_id" uuid NOT NULL,
	"kind" varchar(16) NOT NULL,
	"reference_id" uuid NOT NULL,
	"source" varchar(8) NOT NULL,
	"reason" varchar(240) NOT NULL,
	"state" varchar(12) DEFAULT 'active' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "goal_links_goal_id_kind_reference_id_pk" PRIMARY KEY("goal_id","kind","reference_id")
);
--> statement-breakpoint
CREATE TABLE "goals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"title" varchar(240) NOT NULL,
	"timeframe" jsonb NOT NULL,
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"tracking" boolean DEFAULT true NOT NULL,
	"reviews" jsonb DEFAULT '["weekly","monthly"]'::jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "goal_actions" ADD CONSTRAINT "goal_actions_goal_id_goals_id_fk" FOREIGN KEY ("goal_id") REFERENCES "public"."goals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_checks" ADD CONSTRAINT "goal_checks_goal_id_goals_id_fk" FOREIGN KEY ("goal_id") REFERENCES "public"."goals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_links" ADD CONSTRAINT "goal_links_goal_id_goals_id_fk" FOREIGN KEY ("goal_id") REFERENCES "public"."goals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "goal_actions_period_unique" ON "goal_actions" USING btree ("goal_id","key");--> statement-breakpoint
CREATE INDEX "goals_user_idx" ON "goals" USING btree ("user_id");