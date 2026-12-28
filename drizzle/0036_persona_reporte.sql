ALTER TABLE "agent_profile" ADD COLUMN "human_persona" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "conversation" ADD COLUMN "handoff_summary" text;