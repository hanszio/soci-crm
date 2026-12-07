CREATE TABLE "brand" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"color" text,
	"logo" text,
	"address" text,
	"timezone" text DEFAULT 'America/Lima' NOT NULL,
	"business_hours" jsonb,
	"position" integer DEFAULT 0 NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"archived_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member_brand" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"member_id" text NOT NULL,
	"brand_id" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_profile" ADD COLUMN "brand_id" text;--> statement-breakpoint
ALTER TABLE "agent_test_run" ADD COLUMN "brand_id" text;--> statement-breakpoint
ALTER TABLE "booking" ADD COLUMN "brand_id" text;--> statement-breakpoint
ALTER TABLE "calendar_settings" ADD COLUMN "brand_id" text;--> statement-breakpoint
ALTER TABLE "capi_settings" ADD COLUMN "brand_id" text;--> statement-breakpoint
ALTER TABLE "catalog_item" ADD COLUMN "brand_id" text;--> statement-breakpoint
ALTER TABLE "conversation" ADD COLUMN "brand_id" text;--> statement-breakpoint
ALTER TABLE "instagram_credentials" ADD COLUMN "brand_id" text;--> statement-breakpoint
ALTER TABLE "kb_entry" ADD COLUMN "brand_id" text;--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN "brand_id" text;--> statement-breakpoint
ALTER TABLE "messenger_credentials" ADD COLUMN "brand_id" text;--> statement-breakpoint
ALTER TABLE "meta_credentials" ADD COLUMN "brand_id" text;--> statement-breakpoint
ALTER TABLE "reply_variant" ADD COLUMN "brand_id" text;--> statement-breakpoint
ALTER TABLE "template" ADD COLUMN "brand_id" text;--> statement-breakpoint
ALTER TABLE "knowledge_chunk" ADD COLUMN "brand_id" text;--> statement-breakpoint
ALTER TABLE "knowledge_source" ADD COLUMN "brand_id" text;--> statement-breakpoint
ALTER TABLE "brand" ADD CONSTRAINT "brand_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_brand" ADD CONSTRAINT "member_brand_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_brand" ADD CONSTRAINT "member_brand_member_id_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."member"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_brand" ADD CONSTRAINT "member_brand_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "brand_org_slug_uq" ON "brand" USING btree ("organization_id","slug");--> statement-breakpoint
CREATE UNIQUE INDEX "brand_org_default_uq" ON "brand" USING btree ("organization_id") WHERE "brand"."is_default" = true;--> statement-breakpoint
CREATE INDEX "brand_org_position_idx" ON "brand" USING btree ("organization_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "member_brand_member_brand_uq" ON "member_brand" USING btree ("member_id","brand_id");--> statement-breakpoint
CREATE INDEX "member_brand_org_idx" ON "member_brand" USING btree ("organization_id");--> statement-breakpoint
ALTER TABLE "agent_profile" ADD CONSTRAINT "agent_profile_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_test_run" ADD CONSTRAINT "agent_test_run_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking" ADD CONSTRAINT "booking_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_settings" ADD CONSTRAINT "calendar_settings_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "capi_settings" ADD CONSTRAINT "capi_settings_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_item" ADD CONSTRAINT "catalog_item_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instagram_credentials" ADD CONSTRAINT "instagram_credentials_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_entry" ADD CONSTRAINT "kb_entry_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead" ADD CONSTRAINT "lead_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messenger_credentials" ADD CONSTRAINT "messenger_credentials_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meta_credentials" ADD CONSTRAINT "meta_credentials_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reply_variant" ADD CONSTRAINT "reply_variant_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "template" ADD CONSTRAINT "template_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_chunk" ADD CONSTRAINT "knowledge_chunk_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_source" ADD CONSTRAINT "knowledge_source_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- 023: relleno. Una marca por defecto por empresa y todo lo existente pasa a ella.
-- Re-ejecutable: no duplica marcas (NOT EXISTS + ON CONFLICT) y solo toca filas con brand_id nulo.
-- El color sale de organization.metadata (texto, no jsonb): se lee con una expresión
-- regular para que un metadata mal formado no tumbe la migración.
INSERT INTO "brand" ("id", "organization_id", "name", "slug", "color", "is_default", "position")
SELECT 'br_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 20),
       o."id",
       o."name",
       'principal',
       substring(o."metadata" from '"accent"\s*:\s*"(#[0-9A-Fa-f]{3,8})"'),
       true,
       0
FROM "organization" o
WHERE NOT EXISTS (
  SELECT 1 FROM "brand" b WHERE b."organization_id" = o."id" AND b."is_default" = true
)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
UPDATE "meta_credentials" t SET "brand_id" = b."id" FROM "brand" b WHERE b."organization_id" = t."organization_id" AND b."is_default" = true AND t."brand_id" IS NULL;
--> statement-breakpoint
UPDATE "instagram_credentials" t SET "brand_id" = b."id" FROM "brand" b WHERE b."organization_id" = t."organization_id" AND b."is_default" = true AND t."brand_id" IS NULL;
--> statement-breakpoint
UPDATE "messenger_credentials" t SET "brand_id" = b."id" FROM "brand" b WHERE b."organization_id" = t."organization_id" AND b."is_default" = true AND t."brand_id" IS NULL;
--> statement-breakpoint
UPDATE "agent_profile" t SET "brand_id" = b."id" FROM "brand" b WHERE b."organization_id" = t."organization_id" AND b."is_default" = true AND t."brand_id" IS NULL;
--> statement-breakpoint
UPDATE "calendar_settings" t SET "brand_id" = b."id" FROM "brand" b WHERE b."organization_id" = t."organization_id" AND b."is_default" = true AND t."brand_id" IS NULL;
--> statement-breakpoint
UPDATE "capi_settings" t SET "brand_id" = b."id" FROM "brand" b WHERE b."organization_id" = t."organization_id" AND b."is_default" = true AND t."brand_id" IS NULL;
--> statement-breakpoint
UPDATE "template" t SET "brand_id" = b."id" FROM "brand" b WHERE b."organization_id" = t."organization_id" AND b."is_default" = true AND t."brand_id" IS NULL;
--> statement-breakpoint
UPDATE "kb_entry" t SET "brand_id" = b."id" FROM "brand" b WHERE b."organization_id" = t."organization_id" AND b."is_default" = true AND t."brand_id" IS NULL;
--> statement-breakpoint
UPDATE "knowledge_source" t SET "brand_id" = b."id" FROM "brand" b WHERE b."organization_id" = t."organization_id" AND b."is_default" = true AND t."brand_id" IS NULL;
--> statement-breakpoint
UPDATE "knowledge_chunk" t SET "brand_id" = b."id" FROM "brand" b WHERE b."organization_id" = t."organization_id" AND b."is_default" = true AND t."brand_id" IS NULL;
--> statement-breakpoint
UPDATE "catalog_item" t SET "brand_id" = b."id" FROM "brand" b WHERE b."organization_id" = t."organization_id" AND b."is_default" = true AND t."brand_id" IS NULL;
--> statement-breakpoint
UPDATE "reply_variant" t SET "brand_id" = b."id" FROM "brand" b WHERE b."organization_id" = t."organization_id" AND b."is_default" = true AND t."brand_id" IS NULL;
--> statement-breakpoint
UPDATE "conversation" t SET "brand_id" = b."id" FROM "brand" b WHERE b."organization_id" = t."organization_id" AND b."is_default" = true AND t."brand_id" IS NULL;
--> statement-breakpoint
UPDATE "lead" t SET "brand_id" = b."id" FROM "brand" b WHERE b."organization_id" = t."organization_id" AND b."is_default" = true AND t."brand_id" IS NULL;
--> statement-breakpoint
UPDATE "booking" t SET "brand_id" = b."id" FROM "brand" b WHERE b."organization_id" = t."organization_id" AND b."is_default" = true AND t."brand_id" IS NULL;
--> statement-breakpoint
UPDATE "agent_test_run" t SET "brand_id" = b."id" FROM "brand" b WHERE b."organization_id" = t."organization_id" AND b."is_default" = true AND t."brand_id" IS NULL;