-- 025: operaciones y posventa. Un trato vendido con fecha de servicio pasa solo
-- a «En curso» el día de inicio y a «Finalizado» el día después del fin.
-- Re-ejecutable: columnas con IF NOT EXISTS y etapas solo donde falten.
-- (1) Columnas nuevas.
ALTER TABLE "brand" ADD COLUMN IF NOT EXISTS "service_reminder_template" text;--> statement-breakpoint
ALTER TABLE "kb_entry" ADD COLUMN IF NOT EXISTS "audience" text DEFAULT 'ambos' NOT NULL;--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN IF NOT EXISTS "service_start_date" date;--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN IF NOT EXISTS "service_end_date" date;--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN IF NOT EXISTS "service_details" jsonb;--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN IF NOT EXISTS "service_reminders_sent" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN IF NOT EXISTS "service_stage_locked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge_source" ADD COLUMN IF NOT EXISTS "audience" text DEFAULT 'ambos' NOT NULL;--> statement-breakpoint
-- (2) Etapa «En curso» (operation) justo después de la última etapa ganada, en
-- toda empresa que no tenga una. Primero se corre lo que va detrás para hacerle
-- lugar; sin etapa ganada, va al final de las abiertas (antes de perdidas).
WITH ancla AS (
  SELECT o."id" AS org,
         COALESCE(
           (SELECT max(s."position") FROM "pipeline_stage" s WHERE s."organization_id" = o."id" AND s."kind" = 'won'),
           (SELECT max(s."position") FROM "pipeline_stage" s WHERE s."organization_id" = o."id" AND s."kind" <> 'lost'),
           -1
         ) AS pos
  FROM "organization" o
  WHERE NOT EXISTS (SELECT 1 FROM "pipeline_stage" s WHERE s."organization_id" = o."id" AND s."kind" = 'operation')
)
UPDATE "pipeline_stage" s SET "position" = s."position" + 1
FROM ancla a
WHERE s."organization_id" = a.org AND s."position" > a.pos;--> statement-breakpoint
INSERT INTO "pipeline_stage" ("id", "organization_id", "name", "position", "kind")
SELECT 'stg_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 20),
       o."id",
       'En curso',
       COALESCE(
         (SELECT max(s."position") FROM "pipeline_stage" s WHERE s."organization_id" = o."id" AND s."kind" = 'won'),
         (SELECT max(s."position") FROM "pipeline_stage" s WHERE s."organization_id" = o."id" AND s."kind" <> 'lost'),
         -1
       ) + 1,
       'operation'
FROM "organization" o
WHERE NOT EXISTS (SELECT 1 FROM "pipeline_stage" s WHERE s."organization_id" = o."id" AND s."kind" = 'operation');--> statement-breakpoint
-- (3) Etapa «Finalizado» (closed) justo después de «En curso», igual.
WITH ancla AS (
  SELECT o."id" AS org,
         (SELECT max(s."position") FROM "pipeline_stage" s WHERE s."organization_id" = o."id" AND s."kind" = 'operation') AS pos
  FROM "organization" o
  WHERE NOT EXISTS (SELECT 1 FROM "pipeline_stage" s WHERE s."organization_id" = o."id" AND s."kind" = 'closed')
)
UPDATE "pipeline_stage" s SET "position" = s."position" + 1
FROM ancla a
WHERE s."organization_id" = a.org AND s."position" > a.pos;--> statement-breakpoint
INSERT INTO "pipeline_stage" ("id", "organization_id", "name", "position", "kind")
SELECT 'stg_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 20),
       o."id",
       'Finalizado',
       (SELECT max(s."position") FROM "pipeline_stage" s WHERE s."organization_id" = o."id" AND s."kind" = 'operation') + 1,
       'closed'
FROM "organization" o
WHERE NOT EXISTS (SELECT 1 FROM "pipeline_stage" s WHERE s."organization_id" = o."id" AND s."kind" = 'closed');
