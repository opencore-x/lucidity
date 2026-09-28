CREATE TABLE "day_plans" (
	"user_id" uuid NOT NULL,
	"date" date NOT NULL,
	"time_zone" varchar(100) NOT NULL,
	"revision" integer NOT NULL,
	"mutation_id" uuid NOT NULL,
	"request_hash" varchar(64) NOT NULL,
	"items" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "day_plans_user_id_date_pk" PRIMARY KEY("user_id","date")
);
--> statement-breakpoint
ALTER TABLE "day_plans" ADD CONSTRAINT "day_plans_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;