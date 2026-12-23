CREATE TABLE "waweb_license" (
	"organization_id" text PRIMARY KEY NOT NULL,
	"seats" integer DEFAULT 1 NOT NULL,
	"valid_until" timestamp,
	"notes" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "waweb_license" ADD CONSTRAINT "waweb_license_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;