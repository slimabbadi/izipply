CREATE TABLE "calendar_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"day" date NOT NULL,
	"time" text,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "calendar_entries_day" ON "calendar_entries" USING btree ("day");--> statement-breakpoint
CREATE INDEX "emails_interview_received" ON "emails" USING btree ("received_at") WHERE "emails"."kind" = 'interview' AND "emails"."state" <> 'ignored';--> statement-breakpoint
CREATE INDEX "job_activities_day" ON "job_activities" USING btree ("day");--> statement-breakpoint
CREATE INDEX "jobs_applied_at" ON "jobs" USING btree ("applied_at") WHERE "jobs"."applied_at" IS NOT NULL AND "jobs"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "status_events_at" ON "status_events" USING btree ("at") WHERE "status_events"."status" IN ('interviewing', 'offer', 'rejected', 'withdrawn');