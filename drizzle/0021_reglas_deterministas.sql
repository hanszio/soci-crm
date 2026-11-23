CREATE TABLE "guard_event" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"conversation_id" text,
	"kind" text NOT NULL,
	"rule" text,
	"applied" boolean NOT NULL,
	"detail" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_profile" ADD COLUMN "guard_mode" text DEFAULT 'shadow' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_profile" ADD COLUMN "allowed_domains" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_profile" ADD COLUMN "max_reply_chars" integer DEFAULT 900 NOT NULL;--> statement-breakpoint
ALTER TABLE "contact" ADD COLUMN "opted_out_at" timestamp;--> statement-breakpoint
ALTER TABLE "contact" ADD COLUMN "opted_out_source" text;--> statement-breakpoint
ALTER TABLE "conversation" ADD COLUMN "spam_at" timestamp;--> statement-breakpoint
ALTER TABLE "conversation" ADD COLUMN "spam_rule" text;--> statement-breakpoint
ALTER TABLE "conversation" ADD COLUMN "spam_exempt" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "transcript" text;--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "transcript_status" text;--> statement-breakpoint
ALTER TABLE "guard_event" ADD CONSTRAINT "guard_event_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guard_event" ADD CONSTRAINT "guard_event_conversation_id_conversation_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "guard_event_org_created_idx" ON "guard_event" USING btree ("organization_id","created_at");