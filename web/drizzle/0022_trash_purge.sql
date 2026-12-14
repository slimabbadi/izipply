ALTER TABLE "gmail_messages" ADD COLUMN "erased_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "trashed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "purged_at" timestamp with time zone;--> statement-breakpoint
-- Jobs already in Trash start their 90 days now, not at their old deleted_at, so nothing is erased on the first run.
UPDATE "jobs" SET "trashed_at" = now() WHERE "deleted_at" IS NOT NULL AND "purged_at" IS NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_trash_clock" CHECK (("jobs"."deleted_at" is null) = ("jobs"."trashed_at" is null));