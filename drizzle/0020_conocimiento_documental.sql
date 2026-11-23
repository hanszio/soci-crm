CREATE TABLE "knowledge_chunk" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"source_id" text NOT NULL,
	"ordinal" integer NOT NULL,
	"heading" text,
	"text" text NOT NULL,
	"hash" text NOT NULL,
	"embedding" real[],
	"embed_model" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "knowledge_source" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"url" text,
	"site_url" text,
	"raw_text" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"error" text,
	"chars" integer DEFAULT 0 NOT NULL,
	"chunk_count" integer DEFAULT 0 NOT NULL,
	"content_hash" text,
	"indexed_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "turn_decision" ADD COLUMN "retrieval" jsonb;--> statement-breakpoint
ALTER TABLE "knowledge_chunk" ADD CONSTRAINT "knowledge_chunk_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_chunk" ADD CONSTRAINT "knowledge_chunk_source_id_knowledge_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."knowledge_source"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_source" ADD CONSTRAINT "knowledge_source_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "knowledge_chunk_org_source_idx" ON "knowledge_chunk" USING btree ("organization_id","source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_chunk_org_hash_uq" ON "knowledge_chunk" USING btree ("organization_id","hash");--> statement-breakpoint
CREATE INDEX "knowledge_source_org_idx" ON "knowledge_source" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_source_org_url_uq" ON "knowledge_source" USING btree ("organization_id","url") WHERE "knowledge_source"."url" is not null;