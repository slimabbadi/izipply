DROP INDEX "status_events_job";--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "salary" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "arrangement" text;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "tags" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "favourite" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "status_events_job_at" ON "status_events" USING btree ("job_id","at","id");