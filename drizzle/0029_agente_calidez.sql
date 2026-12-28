ALTER TABLE "agent_profile" ADD COLUMN "playbook" text DEFAULT 'general' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_profile" ADD COLUMN "warmth" text DEFAULT 'equilibrada' NOT NULL;