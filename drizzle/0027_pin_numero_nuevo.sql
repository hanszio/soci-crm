ALTER TABLE "meta_credentials" ADD COLUMN "pin_cipher" text;--> statement-breakpoint
ALTER TABLE "meta_credentials" ADD COLUMN "pin_iv" text;--> statement-breakpoint
ALTER TABLE "meta_credentials" ADD COLUMN "pin_tag" text;