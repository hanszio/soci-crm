-- 024: File del pasajero (fase 1). Datos del titular con forma fija en
-- `contact` y viajes en `trip` (el lead es la oportunidad activa; el viaje
-- queda en historia aunque el lead se reutilice).
-- Re-ejecutable: IF NOT EXISTS, constraints condicionales y backfill idempotente.
CREATE TABLE IF NOT EXISTS "trip" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"brand_id" text,
	"contact_id" text NOT NULL,
	"lead_id" text,
	"title" text,
	"start_date" date NOT NULL,
	"end_date" date,
	"pax" integer,
	"amount_cents" integer,
	"currency" text,
	"status" text DEFAULT 'confirmado' NOT NULL,
	"details" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "contact" ADD COLUMN IF NOT EXISTS "treatment" text;--> statement-breakpoint
ALTER TABLE "contact" ADD COLUMN IF NOT EXISTS "first_name" text;--> statement-breakpoint
ALTER TABLE "contact" ADD COLUMN IF NOT EXISTS "last_name" text;--> statement-breakpoint
ALTER TABLE "contact" ADD COLUMN IF NOT EXISTS "nationality" text;--> statement-breakpoint
ALTER TABLE "contact" ADD COLUMN IF NOT EXISTS "nationality_source" text;--> statement-breakpoint
ALTER TABLE "contact" ADD COLUMN IF NOT EXISTS "email" text;--> statement-breakpoint
ALTER TABLE "contact" ADD COLUMN IF NOT EXISTS "preferred_language" text;--> statement-breakpoint
ALTER TABLE "contact" ADD COLUMN IF NOT EXISTS "traveller" jsonb;--> statement-breakpoint
ALTER TABLE "contact" ADD COLUMN IF NOT EXISTS "traveller_manual" jsonb;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "trip" ADD CONSTRAINT "trip_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "trip" ADD CONSTRAINT "trip_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "trip" ADD CONSTRAINT "trip_contact_id_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contact"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "trip" ADD CONSTRAINT "trip_lead_id_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."lead"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trip_org_contact_idx" ON "trip" USING btree ("organization_id","contact_id","start_date");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "trip_lead_start_uq" ON "trip" USING btree ("lead_id","start_date");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contact_org_nationality_idx" ON "contact" USING btree ("organization_id","nationality");--> statement-breakpoint
-- Backfill: un viaje por cada lead vendido (won/operation/closed) con fecha de
-- servicio. Título y pasajeros se leen de los datos libres del servicio.
INSERT INTO "trip" ("id","organization_id","brand_id","contact_id","lead_id","title","start_date","end_date","pax","amount_cents","currency","status","details")
SELECT
  'tr_' || substr(md5(l."id" || l."service_start_date"::text), 1, 20),
  l."organization_id", l."brand_id", l."contact_id", l."id",
  (SELECT d.value FROM jsonb_each_text(COALESCE(l."service_details", '{}'::jsonb)) d
     WHERE lower(d.key) ~ '^(tour|servicio|paquete|programa)' LIMIT 1),
  l."service_start_date", l."service_end_date",
  (SELECT CASE WHEN d.value ~ '^\s*\d{1,3}\s*$' THEN d.value::int END
     FROM jsonb_each_text(COALESCE(l."service_details", '{}'::jsonb)) d
     WHERE lower(d.key) ~ '^(pasajeros|pax|personas|viajeros)' LIMIT 1),
  l."amount_cents", l."currency",
  CASE s."kind" WHEN 'closed' THEN 'realizado' ELSE 'confirmado' END,
  l."service_details"
FROM "lead" l
JOIN "pipeline_stage" s ON s."id" = l."stage_id"
WHERE l."service_start_date" IS NOT NULL
  AND s."kind" IN ('won','operation','closed')
ON CONFLICT DO NOTHING;
