CREATE TABLE "early_preview_requests" (
	"email" varchar(254) PRIMARY KEY NOT NULL,
	"platforms" text[] NOT NULL,
	"consent_version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "early_preview_platforms" CHECK (cardinality("early_preview_requests"."platforms") BETWEEN 1 AND 4 AND "early_preview_requests"."platforms" <@ ARRAY['iOS', 'iPadOS', 'Android', 'watchOS']::text[])
);
