ALTER TABLE "agent_profile" ADD COLUMN "languages" jsonb DEFAULT '["es"]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "conversation" ADD COLUMN "language" text;