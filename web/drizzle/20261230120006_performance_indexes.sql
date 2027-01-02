CREATE INDEX "emails_job_linked_filed" ON "emails" USING btree ("job_id","filed_at") WHERE "emails"."job_id" IS NOT NULL AND "emails"."state" IN ('accepted', 'pending');--> statement-breakpoint
CREATE INDEX "emails_pending_received" ON "emails" USING btree ("received_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "emails"."state" = 'pending';--> statement-breakpoint
CREATE INDEX "emails_found_received" ON "emails" USING btree ("received_at","id") WHERE "emails"."state" = 'found';--> statement-breakpoint
CREATE INDEX "gmail_messages_unfetched" ON "gmail_messages" USING btree ("queued_at" DESC NULLS LAST) WHERE "gmail_messages"."fetched_at" IS NULL;--> statement-breakpoint
CREATE INDEX "job_activities_job_kind_completed" ON "job_activities" USING btree ("job_id","kind","completed_at");--> statement-breakpoint
CREATE INDEX "jobs_url_key_live" ON "jobs" USING btree ("url_key","updated_at" DESC NULLS LAST) WHERE "jobs"."deleted_at" IS NULL AND "jobs"."url_key" <> '';--> statement-breakpoint
CREATE INDEX "jobs_live_status_updated" ON "jobs" USING btree ("status","updated_at" DESC NULLS LAST) WHERE "jobs"."deleted_at" IS NULL;