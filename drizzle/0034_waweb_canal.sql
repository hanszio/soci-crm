CREATE TABLE "client_file" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"contact_id" text NOT NULL,
	"company" text,
	"industry" text,
	"summary" text,
	"works" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"pending" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"accesses" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text,
	"source" text DEFAULT 'editado' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "waweb_outbox" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"brand_id" text NOT NULL,
	"conversation_id" text NOT NULL,
	"message_id" text NOT NULL,
	"kind" text NOT NULL,
	"text" text,
	"media_asset_id" text,
	"status" text DEFAULT 'pendiente' NOT NULL,
	"claimed_by_token" text,
	"lease_until" timestamp,
	"attempts" integer DEFAULT 0 NOT NULL,
	"wa_id" text,
	"error" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"sent_at" timestamp
);
--> statement-breakpoint
ALTER TABLE "brand" ADD COLUMN "whatsapp_transport" text DEFAULT 'api' NOT NULL;--> statement-breakpoint
ALTER TABLE "contact" ADD COLUMN "relation" text;--> statement-breakpoint
ALTER TABLE "client_file" ADD CONSTRAINT "client_file_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_file" ADD CONSTRAINT "client_file_contact_id_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contact"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waweb_outbox" ADD CONSTRAINT "waweb_outbox_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waweb_outbox" ADD CONSTRAINT "waweb_outbox_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waweb_outbox" ADD CONSTRAINT "waweb_outbox_conversation_id_conversation_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waweb_outbox" ADD CONSTRAINT "waweb_outbox_message_id_message_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."message"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waweb_outbox" ADD CONSTRAINT "waweb_outbox_media_asset_id_media_asset_id_fk" FOREIGN KEY ("media_asset_id") REFERENCES "public"."media_asset"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waweb_outbox" ADD CONSTRAINT "waweb_outbox_claimed_by_token_wa_web_token_id_fk" FOREIGN KEY ("claimed_by_token") REFERENCES "public"."wa_web_token"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "client_file_contact_uq" ON "client_file" USING btree ("organization_id","contact_id");--> statement-breakpoint
CREATE UNIQUE INDEX "waweb_outbox_message_uq" ON "waweb_outbox" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "waweb_outbox_queue_idx" ON "waweb_outbox" USING btree ("brand_id","status","created_at");