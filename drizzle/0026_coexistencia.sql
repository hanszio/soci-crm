-- 026: coexistencia con la app WhatsApp Business. Cómo se dio de alta el
-- número, el estado de la sincronización de contactos e historial (una sola
-- vez cada una, plazo de 24 h) y cuándo terminó. Re-ejecutable.
-- Las filas existentes quedan en modo manual, sin sincronización.
ALTER TABLE "meta_credentials" ADD COLUMN IF NOT EXISTS "onboarding_mode" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "meta_credentials" ADD COLUMN IF NOT EXISTS "sync_state" jsonb;--> statement-breakpoint
ALTER TABLE "meta_credentials" ADD COLUMN IF NOT EXISTS "synced_at" timestamp;
