CREATE TABLE "job_views" (
	"job_id" text PRIMARY KEY NOT NULL,
	"viewed_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "emails" ADD COLUMN "filed_at" timestamp (3) with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "gmail_account" ADD COLUMN "last_success_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "gmail_account" ADD COLUMN "needs_reauth" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "job_views" ADD CONSTRAINT "job_views_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- What was already in the database has been looked at: no reply from before this change is "new".
-- Comparing filing time to a view time needs a filing time, and the closest known one is delivery.
UPDATE "emails" SET "filed_at" = "received_at";
--> statement-breakpoint
-- Deleted jobs too: they can be restored, and their old mail must not come back as new.
INSERT INTO "job_views" ("job_id", "viewed_at")
	SELECT "id", now() FROM "jobs";
--> statement-breakpoint
-- listed_until is only written when a history read or search completed. last_run_at and an empty
-- problem are not proof: reconnecting cleared the problem of a run that had read nothing.
UPDATE "gmail_account" SET "last_success_at" = "listed_until";
--> statement-breakpoint
-- That is the message the old worker stored when Google refused the token.
UPDATE "gmail_account" SET "needs_reauth" = true WHERE "problem" LIKE 'Google disconnected Gmail%';