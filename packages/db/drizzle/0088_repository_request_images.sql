CREATE TABLE "repository_request_images" (
	"request_id" uuid PRIMARY KEY NOT NULL,
	"payload" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "repository_requests" ADD COLUMN "images" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "repository_request_images" ADD CONSTRAINT "repository_request_images_request_id_repository_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."repository_requests"("id") ON DELETE cascade ON UPDATE no action;