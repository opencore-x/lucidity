CREATE TABLE "account_devices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"principal" varchar(64) NOT NULL,
	"auth_kind" varchar(16) NOT NULL,
	"session_id" varchar(256),
	"legacy" boolean DEFAULT false NOT NULL,
	"installation_id" varchar(128) NOT NULL,
	"name" varchar(120) NOT NULL,
	"custom_name" boolean DEFAULT false NOT NULL,
	"kind" varchar(16) NOT NULL,
	"role" varchar(16) NOT NULL,
	"app_version" varchar(120),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "account_devices_principal" UNIQUE("user_id","principal")
);
--> statement-breakpoint
ALTER TABLE "account_devices" ADD CONSTRAINT "account_devices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_devices_user" ON "account_devices" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX "account_devices_auth" ON "account_devices" USING btree ("principal");
