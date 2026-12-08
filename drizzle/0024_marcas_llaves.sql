-- 024: llaves por marca. Una empresa puede tener varios números (uno por marca)
-- y el mismo contacto una conversación y un lead por marca.
-- Orden: (1) relleno de lo creado después de 0023 con brand_id nulo, (2) se aborta
-- si aún queda algún nulo, (3) NOT NULL, (4) índices viejos fuera y nuevos dentro.
-- (1) Relleno, igual que en 0023 y re-ejecutable: marca por defecto para la
-- empresa que no la tenga y las filas sin marca pasan a ella.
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
ON CONFLICT DO NOTHING;--> statement-breakpoint
UPDATE "meta_credentials" t SET "brand_id" = b."id" FROM "brand" b WHERE b."organization_id" = t."organization_id" AND b."is_default" = true AND t."brand_id" IS NULL;--> statement-breakpoint
UPDATE "agent_profile" t SET "brand_id" = b."id" FROM "brand" b WHERE b."organization_id" = t."organization_id" AND b."is_default" = true AND t."brand_id" IS NULL;--> statement-breakpoint
UPDATE "calendar_settings" t SET "brand_id" = b."id" FROM "brand" b WHERE b."organization_id" = t."organization_id" AND b."is_default" = true AND t."brand_id" IS NULL;--> statement-breakpoint
UPDATE "capi_settings" t SET "brand_id" = b."id" FROM "brand" b WHERE b."organization_id" = t."organization_id" AND b."is_default" = true AND t."brand_id" IS NULL;--> statement-breakpoint
UPDATE "template" t SET "brand_id" = b."id" FROM "brand" b WHERE b."organization_id" = t."organization_id" AND b."is_default" = true AND t."brand_id" IS NULL;--> statement-breakpoint
UPDATE "conversation" t SET "brand_id" = b."id" FROM "brand" b WHERE b."organization_id" = t."organization_id" AND b."is_default" = true AND t."brand_id" IS NULL;--> statement-breakpoint
UPDATE "lead" t SET "brand_id" = b."id" FROM "brand" b WHERE b."organization_id" = t."organization_id" AND b."is_default" = true AND t."brand_id" IS NULL;--> statement-breakpoint
UPDATE "booking" t SET "brand_id" = b."id" FROM "brand" b WHERE b."organization_id" = t."organization_id" AND b."is_default" = true AND t."brand_id" IS NULL;--> statement-breakpoint
UPDATE "agent_test_run" t SET "brand_id" = b."id" FROM "brand" b WHERE b."organization_id" = t."organization_id" AND b."is_default" = true AND t."brand_id" IS NULL;--> statement-breakpoint
-- (2) Si algo quedó sin marca, la migración se detiene aquí con el nombre de
-- la tabla, antes de tocar columnas o índices.
DO $$
DECLARE
  tabla text;
  nulos bigint;
BEGIN
  FOREACH tabla IN ARRAY ARRAY['conversation', 'lead', 'meta_credentials', 'agent_profile', 'calendar_settings', 'capi_settings', 'template', 'booking'] LOOP
    EXECUTE format('SELECT count(*) FROM %I WHERE brand_id IS NULL', tabla) INTO nulos;
    IF nulos > 0 THEN
      RAISE EXCEPTION '024: % filas de % siguen sin brand_id; revisa el relleno de 0023', nulos, tabla;
    END IF;
  END LOOP;
END $$;--> statement-breakpoint
-- (3) La marca pasa a ser obligatoria.
ALTER TABLE "agent_profile" ALTER COLUMN "brand_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "booking" ALTER COLUMN "brand_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "calendar_settings" ALTER COLUMN "brand_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "capi_settings" ALTER COLUMN "brand_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "conversation" ALTER COLUMN "brand_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "lead" ALTER COLUMN "brand_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "meta_credentials" ALTER COLUMN "brand_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "template" ALTER COLUMN "brand_id" SET NOT NULL;--> statement-breakpoint
-- (4) Índices: los únicos por empresa dejan paso a los únicos por marca.
-- instagram_credentials y messenger_credentials conservan el suyo por empresa.
DROP INDEX IF EXISTS "agent_profile_org_uq";--> statement-breakpoint
DROP INDEX IF EXISTS "test_run_org_running_uq";--> statement-breakpoint
DROP INDEX IF EXISTS "booking_org_active_slot_uq";--> statement-breakpoint
DROP INDEX IF EXISTS "calendar_settings_org_uq";--> statement-breakpoint
DROP INDEX IF EXISTS "capi_settings_org_uq";--> statement-breakpoint
DROP INDEX IF EXISTS "conversation_org_contact_real_uq";--> statement-breakpoint
DROP INDEX IF EXISTS "lead_contact_uq";--> statement-breakpoint
DROP INDEX IF EXISTS "meta_credentials_org_uq";--> statement-breakpoint
DROP INDEX IF EXISTS "template_org_name_lang_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "agent_profile_brand_uq" ON "agent_profile" USING btree ("brand_id");--> statement-breakpoint
CREATE UNIQUE INDEX "test_run_org_brand_running_uq" ON "agent_test_run" USING btree ("organization_id","brand_id") WHERE "agent_test_run"."status" = 'running';--> statement-breakpoint
CREATE UNIQUE INDEX "booking_org_brand_active_slot_uq" ON "booking" USING btree ("organization_id","brand_id","scheduled_at") WHERE "booking"."status" in ('agendada','realizada') and "booking"."is_test" = false;--> statement-breakpoint
CREATE UNIQUE INDEX "calendar_settings_brand_uq" ON "calendar_settings" USING btree ("brand_id");--> statement-breakpoint
CREATE UNIQUE INDEX "capi_settings_brand_uq" ON "capi_settings" USING btree ("brand_id");--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_org_contact_brand_real_uq" ON "conversation" USING btree ("organization_id","contact_id","brand_id") WHERE "conversation"."is_test" = false;--> statement-breakpoint
CREATE INDEX "conversation_org_brand_idx" ON "conversation" USING btree ("organization_id","brand_id");--> statement-breakpoint
CREATE UNIQUE INDEX "lead_contact_brand_uq" ON "lead" USING btree ("contact_id","brand_id");--> statement-breakpoint
CREATE INDEX "lead_org_brand_idx" ON "lead" USING btree ("organization_id","brand_id");--> statement-breakpoint
CREATE UNIQUE INDEX "meta_credentials_brand_uq" ON "meta_credentials" USING btree ("brand_id");--> statement-breakpoint
CREATE UNIQUE INDEX "template_org_brand_name_lang_uq" ON "template" USING btree ("organization_id","brand_id","name","language");
