CREATE TABLE "command_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"mode" varchar(8) NOT NULL,
	"heard" varchar(500) NOT NULL,
	"handled_by" varchar(8) NOT NULL,
	"did" varchar(32),
	"reply" varchar(500),
	"ms" integer,
	"screen" varchar(40),
	"outcome" varchar(24) NOT NULL,
	"detail" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "command_events_mode" CHECK ("command_events"."mode" in ('fast', 'chat')),
	CONSTRAINT "command_events_handled_by" CHECK ("command_events"."handled_by" in ('phone', 'jev', 'lucid'))
);
--> statement-breakpoint
ALTER TABLE "command_events" ADD CONSTRAINT "command_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "command_events_user_created" ON "command_events" USING btree ("user_id","created_at");