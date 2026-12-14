ALTER TABLE "gmail_messages" ADD COLUMN "erased_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "purged_at" timestamp with time zone;