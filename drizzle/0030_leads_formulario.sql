-- 027: Leads de formulario (CSV de Meta → WhatsApp + correo).
-- Etiquetas y baja de correo en `contact`; importaciones y sus filas (llave
-- idempotente por empresa); conector opcional EMAIL (SMTP por marca, cifrado)
-- y textos de correo por marca e idioma.
-- Re-ejecutable: IF NOT EXISTS y constraints condicionales.
CREATE TABLE IF NOT EXISTS "brand_email" (
	"brand_id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"host" text NOT NULL,
	"port" integer DEFAULT 587 NOT NULL,
	"secure" boolean DEFAULT false NOT NULL,
	"username" text NOT NULL,
	"password_cipher" text NOT NULL,
	"password_iv" text NOT NULL,
	"password_tag" text NOT NULL,
	"from_name" text NOT NULL,
	"from_email" text NOT NULL,
	"reply_to" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "email_template" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"brand_id" text NOT NULL,
	"key" text NOT NULL,
	"language" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lead_import" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"brand_id" text NOT NULL,
	"file_name" text NOT NULL,
	"form_language" text,
	"mapping" jsonb NOT NULL,
	"template_name" text,
	"template_vars" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"send_email" boolean DEFAULT false NOT NULL,
	"extra_tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"status" text DEFAULT 'activo' NOT NULL,
	"total" integer DEFAULT 0 NOT NULL,
	"created" integer DEFAULT 0 NOT NULL,
	"existing" integer DEFAULT 0 NOT NULL,
	"invalid" integer DEFAULT 0 NOT NULL,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lead_import_row" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"import_id" text NOT NULL,
	"row_key" text NOT NULL,
	"contact_id" text,
	"data" jsonb NOT NULL,
	"wa_status" text NOT NULL,
	"wa_reason" text,
	"wa_message_id" text,
	"email_status" text NOT NULL,
	"email_reason" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp,
	"sent_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "contact" ADD COLUMN IF NOT EXISTS "tags" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "contact" ADD COLUMN IF NOT EXISTS "email_opted_out_at" timestamp;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "brand_email" ADD CONSTRAINT "brand_email_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "brand_email" ADD CONSTRAINT "brand_email_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "email_template" ADD CONSTRAINT "email_template_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "email_template" ADD CONSTRAINT "email_template_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "lead_import" ADD CONSTRAINT "lead_import_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "lead_import" ADD CONSTRAINT "lead_import_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "lead_import" ADD CONSTRAINT "lead_import_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "lead_import_row" ADD CONSTRAINT "lead_import_row_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "lead_import_row" ADD CONSTRAINT "lead_import_row_import_id_lead_import_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."lead_import"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "lead_import_row" ADD CONSTRAINT "lead_import_row_contact_id_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contact"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "email_template_brand_key_lang_uq" ON "email_template" USING btree ("brand_id","key","language");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lead_import_org_created_idx" ON "lead_import" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lead_import_org_brand_idx" ON "lead_import" USING btree ("organization_id","brand_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lead_import_row_org_key_uq" ON "lead_import_row" USING btree ("organization_id","row_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lead_import_row_import_idx" ON "lead_import_row" USING btree ("import_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lead_import_row_org_contact_idx" ON "lead_import_row" USING btree ("organization_id","contact_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contact_tags_gin" ON "contact" USING gin ("tags");