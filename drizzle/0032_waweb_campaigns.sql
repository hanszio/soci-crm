CREATE TABLE "waweb_campaign" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"brand_id" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'borrador' NOT NULL,
	"greetings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"bodies" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"text_mode" text DEFAULT 'junto' NOT NULL,
	"caption_mode" text DEFAULT 'texto_aparte' NOT NULL,
	"delay_min_sec" integer DEFAULT 45 NOT NULL,
	"delay_max_sec" integer DEFAULT 120 NOT NULL,
	"typing_sim" boolean DEFAULT true NOT NULL,
	"daily_cap" integer DEFAULT 40 NOT NULL,
	"window_start_hour" integer DEFAULT 9 NOT NULL,
	"window_end_hour" integer DEFAULT 20 NOT NULL,
	"timezone" text DEFAULT 'America/Lima' NOT NULL,
	"default_country_code" text,
	"consent_at" timestamp,
	"consent_by" text,
	"total" integer DEFAULT 0 NOT NULL,
	"sent" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"skipped" integer DEFAULT 0 NOT NULL,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"started_at" timestamp,
	"finished_at" timestamp,
	CONSTRAINT "waweb_campaign_daily_cap_ck" CHECK ("waweb_campaign"."daily_cap" between 1 and 200),
	CONSTRAINT "waweb_campaign_delay_ck" CHECK ("waweb_campaign"."delay_min_sec" >= 20 and "waweb_campaign"."delay_max_sec" >= "waweb_campaign"."delay_min_sec")
);
--> statement-breakpoint
CREATE TABLE "waweb_campaign_attachment" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"brand_id" text NOT NULL,
	"campaign_id" text NOT NULL,
	"kind" text NOT NULL,
	"mime_type" text NOT NULL,
	"file_name" text NOT NULL,
	"file_size" integer NOT NULL,
	"storage_path" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "waweb_campaign_recipient" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"brand_id" text NOT NULL,
	"campaign_id" text NOT NULL,
	"contact_id" text,
	"phone" text NOT NULL,
	"name" text,
	"vars" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'pendiente' NOT NULL,
	"reason" text,
	"lease_until" timestamp,
	"claimed_by_token" text,
	"rendered_text" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"sent_at" timestamp,
	"position" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "waweb_campaign" ADD CONSTRAINT "waweb_campaign_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waweb_campaign" ADD CONSTRAINT "waweb_campaign_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waweb_campaign" ADD CONSTRAINT "waweb_campaign_consent_by_user_id_fk" FOREIGN KEY ("consent_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waweb_campaign" ADD CONSTRAINT "waweb_campaign_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waweb_campaign_attachment" ADD CONSTRAINT "waweb_campaign_attachment_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waweb_campaign_attachment" ADD CONSTRAINT "waweb_campaign_attachment_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waweb_campaign_attachment" ADD CONSTRAINT "waweb_campaign_attachment_campaign_id_waweb_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."waweb_campaign"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waweb_campaign_recipient" ADD CONSTRAINT "waweb_campaign_recipient_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waweb_campaign_recipient" ADD CONSTRAINT "waweb_campaign_recipient_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waweb_campaign_recipient" ADD CONSTRAINT "waweb_campaign_recipient_campaign_id_waweb_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."waweb_campaign"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waweb_campaign_recipient" ADD CONSTRAINT "waweb_campaign_recipient_contact_id_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contact"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waweb_campaign_recipient" ADD CONSTRAINT "waweb_campaign_recipient_claimed_by_token_wa_web_token_id_fk" FOREIGN KEY ("claimed_by_token") REFERENCES "public"."wa_web_token"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "waweb_campaign_org_brand_idx" ON "waweb_campaign" USING btree ("organization_id","brand_id","created_at");--> statement-breakpoint
CREATE INDEX "waweb_campaign_attachment_campaign_idx" ON "waweb_campaign_attachment" USING btree ("campaign_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "waweb_campaign_recipient_phone_uq" ON "waweb_campaign_recipient" USING btree ("campaign_id","phone") WHERE "waweb_campaign_recipient"."reason" is distinct from 'duplicado';--> statement-breakpoint
CREATE INDEX "waweb_campaign_recipient_queue_idx" ON "waweb_campaign_recipient" USING btree ("campaign_id","status","position");--> statement-breakpoint
CREATE INDEX "waweb_campaign_recipient_contact_idx" ON "waweb_campaign_recipient" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "waweb_campaign_recipient_token_sent_idx" ON "waweb_campaign_recipient" USING btree ("claimed_by_token","sent_at");