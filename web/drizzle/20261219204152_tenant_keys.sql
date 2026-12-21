-- The migration runs without an account. Always backfill the reserved self-hosted owner,
-- even when an operator has set an account on this connection.
SELECT set_config('app.user_id', '00000000-0000-0000-0000-000000000000', true);--> statement-breakpoint
ALTER TABLE "app_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "calendar_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "calendar_feeds" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "device_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "effort_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "emails" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "gmail_account" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "gmail_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "interview_invitation_decisions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "interview_invitations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "job_activities" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "job_aliases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "job_prep_notes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "job_references" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "job_views" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "jobs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "mcp_proposals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "pairing_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "status_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "superseded_status_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "emails" DROP CONSTRAINT "emails_job_id_jobs_id_fk";
--> statement-breakpoint
ALTER TABLE "interview_invitation_decisions" DROP CONSTRAINT "interview_invitation_decisions_job_id_jobs_id_fk";
--> statement-breakpoint
ALTER TABLE "interview_invitation_decisions" DROP CONSTRAINT "interview_invitation_decisions_activity_id_job_activities_id_fk";
--> statement-breakpoint
ALTER TABLE "interview_invitations" DROP CONSTRAINT "interview_invitations_message_id_gmail_messages_id_fk";
--> statement-breakpoint
ALTER TABLE "job_activities" DROP CONSTRAINT "job_activities_job_id_jobs_id_fk";
--> statement-breakpoint
ALTER TABLE "job_aliases" DROP CONSTRAINT "job_aliases_job_id_jobs_id_fk";
--> statement-breakpoint
ALTER TABLE "job_prep_notes" DROP CONSTRAINT "job_prep_notes_job_id_jobs_id_fk";
--> statement-breakpoint
ALTER TABLE "job_references" DROP CONSTRAINT "job_references_job_id_jobs_id_fk";
--> statement-breakpoint
ALTER TABLE "job_views" DROP CONSTRAINT "job_views_job_id_jobs_id_fk";
--> statement-breakpoint
ALTER TABLE "mcp_proposals" DROP CONSTRAINT "mcp_proposals_job_id_jobs_id_fk";
--> statement-breakpoint
ALTER TABLE "pairing_codes" DROP CONSTRAINT "pairing_codes_token_id_device_tokens_id_fk";
--> statement-breakpoint
ALTER TABLE "status_events" DROP CONSTRAINT "status_events_job_id_jobs_id_fk";
--> statement-breakpoint
ALTER TABLE "superseded_status_events" DROP CONSTRAINT "superseded_status_events_job_id_jobs_id_fk";
--> statement-breakpoint
DROP INDEX "calendar_entries_day";--> statement-breakpoint
DROP INDEX "effort_entries_day";--> statement-breakpoint
DROP INDEX "emails_state";--> statement-breakpoint
DROP INDEX "emails_job";--> statement-breakpoint
DROP INDEX "emails_interview_received";--> statement-breakpoint
DROP INDEX "gmail_messages_queue";--> statement-breakpoint
DROP INDEX "gmail_messages_received";--> statement-breakpoint
DROP INDEX "gmail_messages_discovery";--> statement-breakpoint
DROP INDEX "interview_invitation_decisions_activity";--> statement-breakpoint
DROP INDEX "interview_invitations_uid";--> statement-breakpoint
DROP INDEX "job_activities_due";--> statement-breakpoint
DROP INDEX "job_activities_job";--> statement-breakpoint
DROP INDEX "job_activities_day";--> statement-breakpoint
DROP INDEX "job_prep_notes_job";--> statement-breakpoint
DROP INDEX "jobs_revision";--> statement-breakpoint
DROP INDEX "jobs_applied_at";--> statement-breakpoint
DROP INDEX "mcp_proposals_pending";--> statement-breakpoint
DROP INDEX "pairing_codes_expires";--> statement-breakpoint
DROP INDEX "status_events_job_at";--> statement-breakpoint
DROP INDEX "status_events_at";--> statement-breakpoint
ALTER TABLE "interview_invitation_decisions" DROP CONSTRAINT "interview_invitation_decisions_job_id_uid_pk";--> statement-breakpoint
ALTER TABLE "interview_invitations" DROP CONSTRAINT "interview_invitations_message_id_uid_pk";--> statement-breakpoint
ALTER TABLE "superseded_status_events" DROP CONSTRAINT "superseded_status_events_job_id_status_at_pk";--> statement-breakpoint
ALTER TABLE "app_settings" DROP CONSTRAINT "app_settings_pkey";--> statement-breakpoint
ALTER TABLE "calendar_entries" DROP CONSTRAINT "calendar_entries_pkey";--> statement-breakpoint
ALTER TABLE "calendar_feeds" DROP CONSTRAINT "calendar_feeds_pkey";--> statement-breakpoint
ALTER TABLE "device_tokens" DROP CONSTRAINT "device_tokens_pkey";--> statement-breakpoint
ALTER TABLE "effort_entries" DROP CONSTRAINT "effort_entries_pkey";--> statement-breakpoint
ALTER TABLE "emails" DROP CONSTRAINT "emails_pkey";--> statement-breakpoint
ALTER TABLE "gmail_account" DROP CONSTRAINT "gmail_account_pkey";--> statement-breakpoint
ALTER TABLE "gmail_messages" DROP CONSTRAINT "gmail_messages_pkey";--> statement-breakpoint
ALTER TABLE "job_activities" DROP CONSTRAINT "job_activities_pkey";--> statement-breakpoint
ALTER TABLE "job_aliases" DROP CONSTRAINT "job_aliases_pkey";--> statement-breakpoint
ALTER TABLE "job_prep_notes" DROP CONSTRAINT "job_prep_notes_pkey";--> statement-breakpoint
ALTER TABLE "job_references" DROP CONSTRAINT "job_references_pkey";--> statement-breakpoint
ALTER TABLE "job_views" DROP CONSTRAINT "job_views_pkey";--> statement-breakpoint
ALTER TABLE "jobs" DROP CONSTRAINT "jobs_pkey";--> statement-breakpoint
ALTER TABLE "mcp_proposals" DROP CONSTRAINT "mcp_proposals_pkey";--> statement-breakpoint
ALTER TABLE "pairing_codes" DROP CONSTRAINT "pairing_codes_pkey";--> statement-breakpoint
ALTER TABLE "status_events" DROP CONSTRAINT "status_events_pkey";--> statement-breakpoint
ALTER TABLE "app_settings" ADD COLUMN "user_id" uuid DEFAULT coalesce(nullif(current_setting('app.user_id', true), '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid) NOT NULL;--> statement-breakpoint
ALTER TABLE "calendar_entries" ADD COLUMN "user_id" uuid DEFAULT coalesce(nullif(current_setting('app.user_id', true), '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid) NOT NULL;--> statement-breakpoint
ALTER TABLE "calendar_feeds" ADD COLUMN "user_id" uuid DEFAULT coalesce(nullif(current_setting('app.user_id', true), '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid) NOT NULL;--> statement-breakpoint
ALTER TABLE "device_tokens" ADD COLUMN "user_id" uuid DEFAULT coalesce(nullif(current_setting('app.user_id', true), '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid) NOT NULL;--> statement-breakpoint
ALTER TABLE "effort_entries" ADD COLUMN "user_id" uuid DEFAULT coalesce(nullif(current_setting('app.user_id', true), '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid) NOT NULL;--> statement-breakpoint
ALTER TABLE "emails" ADD COLUMN "user_id" uuid DEFAULT coalesce(nullif(current_setting('app.user_id', true), '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid) NOT NULL;--> statement-breakpoint
ALTER TABLE "gmail_account" ADD COLUMN "user_id" uuid DEFAULT coalesce(nullif(current_setting('app.user_id', true), '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid) NOT NULL;--> statement-breakpoint
ALTER TABLE "gmail_messages" ADD COLUMN "user_id" uuid DEFAULT coalesce(nullif(current_setting('app.user_id', true), '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid) NOT NULL;--> statement-breakpoint
ALTER TABLE "interview_invitation_decisions" ADD COLUMN "user_id" uuid DEFAULT coalesce(nullif(current_setting('app.user_id', true), '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid) NOT NULL;--> statement-breakpoint
ALTER TABLE "interview_invitations" ADD COLUMN "user_id" uuid DEFAULT coalesce(nullif(current_setting('app.user_id', true), '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid) NOT NULL;--> statement-breakpoint
ALTER TABLE "job_activities" ADD COLUMN "user_id" uuid DEFAULT coalesce(nullif(current_setting('app.user_id', true), '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid) NOT NULL;--> statement-breakpoint
ALTER TABLE "job_aliases" ADD COLUMN "user_id" uuid DEFAULT coalesce(nullif(current_setting('app.user_id', true), '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid) NOT NULL;--> statement-breakpoint
ALTER TABLE "job_prep_notes" ADD COLUMN "user_id" uuid DEFAULT coalesce(nullif(current_setting('app.user_id', true), '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid) NOT NULL;--> statement-breakpoint
ALTER TABLE "job_references" ADD COLUMN "user_id" uuid DEFAULT coalesce(nullif(current_setting('app.user_id', true), '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid) NOT NULL;--> statement-breakpoint
ALTER TABLE "job_views" ADD COLUMN "user_id" uuid DEFAULT coalesce(nullif(current_setting('app.user_id', true), '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid) NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "user_id" uuid DEFAULT coalesce(nullif(current_setting('app.user_id', true), '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid) NOT NULL;--> statement-breakpoint
ALTER TABLE "mcp_proposals" ADD COLUMN "user_id" uuid DEFAULT coalesce(nullif(current_setting('app.user_id', true), '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid) NOT NULL;--> statement-breakpoint
ALTER TABLE "pairing_codes" ADD COLUMN "user_id" uuid DEFAULT coalesce(nullif(current_setting('app.user_id', true), '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid) NOT NULL;--> statement-breakpoint
ALTER TABLE "status_events" ADD COLUMN "user_id" uuid DEFAULT coalesce(nullif(current_setting('app.user_id', true), '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid) NOT NULL;--> statement-breakpoint
ALTER TABLE "superseded_status_events" ADD COLUMN "user_id" uuid DEFAULT coalesce(nullif(current_setting('app.user_id', true), '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid) NOT NULL;--> statement-breakpoint
ALTER TABLE "app_settings" ADD CONSTRAINT "app_settings_user_id_id_pk" PRIMARY KEY("user_id","id");--> statement-breakpoint
ALTER TABLE "calendar_entries" ADD CONSTRAINT "calendar_entries_user_id_id_pk" PRIMARY KEY("user_id","id");--> statement-breakpoint
ALTER TABLE "calendar_feeds" ADD CONSTRAINT "calendar_feeds_user_id_id_pk" PRIMARY KEY("user_id","id");--> statement-breakpoint
ALTER TABLE "device_tokens" ADD CONSTRAINT "device_tokens_user_id_id_pk" PRIMARY KEY("user_id","id");--> statement-breakpoint
ALTER TABLE "effort_entries" ADD CONSTRAINT "effort_entries_user_id_id_pk" PRIMARY KEY("user_id","id");--> statement-breakpoint
ALTER TABLE "emails" ADD CONSTRAINT "emails_user_id_id_pk" PRIMARY KEY("user_id","id");--> statement-breakpoint
ALTER TABLE "gmail_account" ADD CONSTRAINT "gmail_account_user_id_id_pk" PRIMARY KEY("user_id","id");--> statement-breakpoint
ALTER TABLE "gmail_messages" ADD CONSTRAINT "gmail_messages_user_id_id_pk" PRIMARY KEY("user_id","id");--> statement-breakpoint
ALTER TABLE "interview_invitation_decisions" ADD CONSTRAINT "interview_invitation_decisions_user_id_job_id_uid_pk" PRIMARY KEY("user_id","job_id","uid");--> statement-breakpoint
ALTER TABLE "interview_invitations" ADD CONSTRAINT "interview_invitations_user_id_message_id_uid_pk" PRIMARY KEY("user_id","message_id","uid");--> statement-breakpoint
ALTER TABLE "job_activities" ADD CONSTRAINT "job_activities_user_id_id_pk" PRIMARY KEY("user_id","id");--> statement-breakpoint
ALTER TABLE "job_aliases" ADD CONSTRAINT "job_aliases_user_id_id_pk" PRIMARY KEY("user_id","id");--> statement-breakpoint
ALTER TABLE "job_prep_notes" ADD CONSTRAINT "job_prep_notes_user_id_id_pk" PRIMARY KEY("user_id","id");--> statement-breakpoint
ALTER TABLE "job_references" ADD CONSTRAINT "job_references_user_id_job_id_pk" PRIMARY KEY("user_id","job_id");--> statement-breakpoint
ALTER TABLE "job_views" ADD CONSTRAINT "job_views_user_id_job_id_pk" PRIMARY KEY("user_id","job_id");--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_user_id_id_pk" PRIMARY KEY("user_id","id");--> statement-breakpoint
ALTER TABLE "mcp_proposals" ADD CONSTRAINT "mcp_proposals_user_id_id_pk" PRIMARY KEY("user_id","id");--> statement-breakpoint
ALTER TABLE "pairing_codes" ADD CONSTRAINT "pairing_codes_user_id_id_pk" PRIMARY KEY("user_id","id");--> statement-breakpoint
ALTER TABLE "status_events" ADD CONSTRAINT "status_events_user_id_id_pk" PRIMARY KEY("user_id","id");--> statement-breakpoint
ALTER TABLE "superseded_status_events" ADD CONSTRAINT "superseded_status_events_user_id_job_id_status_at_pk" PRIMARY KEY("user_id","job_id","status","at");--> statement-breakpoint
ALTER TABLE "emails" ADD CONSTRAINT "emails_user_id_job_id_jobs_user_id_id_fk" FOREIGN KEY ("user_id","job_id") REFERENCES "public"."jobs"("user_id","id") ON DELETE SET NULL ("job_id") ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_invitation_decisions" ADD CONSTRAINT "interview_invitation_decisions_user_id_job_id_jobs_user_id_id_fk" FOREIGN KEY ("user_id","job_id") REFERENCES "public"."jobs"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_invitation_decisions" ADD CONSTRAINT "interview_invitation_decisions_user_id_activity_id_job_activities_user_id_id_fk" FOREIGN KEY ("user_id","activity_id") REFERENCES "public"."job_activities"("user_id","id") ON DELETE SET NULL ("activity_id") ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_invitations" ADD CONSTRAINT "interview_invitations_user_id_message_id_gmail_messages_user_id_id_fk" FOREIGN KEY ("user_id","message_id") REFERENCES "public"."gmail_messages"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_activities" ADD CONSTRAINT "job_activities_user_id_job_id_jobs_user_id_id_fk" FOREIGN KEY ("user_id","job_id") REFERENCES "public"."jobs"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_aliases" ADD CONSTRAINT "job_aliases_user_id_job_id_jobs_user_id_id_fk" FOREIGN KEY ("user_id","job_id") REFERENCES "public"."jobs"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_prep_notes" ADD CONSTRAINT "job_prep_notes_user_id_job_id_jobs_user_id_id_fk" FOREIGN KEY ("user_id","job_id") REFERENCES "public"."jobs"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_references" ADD CONSTRAINT "job_references_user_id_job_id_jobs_user_id_id_fk" FOREIGN KEY ("user_id","job_id") REFERENCES "public"."jobs"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_views" ADD CONSTRAINT "job_views_user_id_job_id_jobs_user_id_id_fk" FOREIGN KEY ("user_id","job_id") REFERENCES "public"."jobs"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_proposals" ADD CONSTRAINT "mcp_proposals_user_id_job_id_jobs_user_id_id_fk" FOREIGN KEY ("user_id","job_id") REFERENCES "public"."jobs"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pairing_codes" ADD CONSTRAINT "pairing_codes_user_id_token_id_device_tokens_user_id_id_fk" FOREIGN KEY ("user_id","token_id") REFERENCES "public"."device_tokens"("user_id","id") ON DELETE SET NULL ("token_id") ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "status_events" ADD CONSTRAINT "status_events_user_id_job_id_jobs_user_id_id_fk" FOREIGN KEY ("user_id","job_id") REFERENCES "public"."jobs"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "superseded_status_events" ADD CONSTRAINT "superseded_status_events_user_id_job_id_jobs_user_id_id_fk" FOREIGN KEY ("user_id","job_id") REFERENCES "public"."jobs"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "calendar_entries_day" ON "calendar_entries" USING btree ("user_id","day");--> statement-breakpoint
CREATE INDEX "effort_entries_day" ON "effort_entries" USING btree ("user_id","day") WHERE "effort_entries"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "emails_state" ON "emails" USING btree ("user_id","state");--> statement-breakpoint
CREATE INDEX "emails_job" ON "emails" USING btree ("user_id","job_id");--> statement-breakpoint
CREATE INDEX "emails_interview_received" ON "emails" USING btree ("user_id","received_at") WHERE "emails"."kind" = 'interview' AND "emails"."state" <> 'ignored';--> statement-breakpoint
CREATE INDEX "gmail_messages_queue" ON "gmail_messages" USING btree ("user_id","fetched_at","queued_at");--> statement-breakpoint
CREATE INDEX "gmail_messages_received" ON "gmail_messages" USING btree ("user_id","received_at");--> statement-breakpoint
CREATE INDEX "gmail_messages_discovery" ON "gmail_messages" USING btree ("user_id","received_at" DESC NULLS FIRST) WHERE "gmail_messages"."fetched_at" IS NOT NULL AND "gmail_messages"."judged_at" IS NULL;--> statement-breakpoint
CREATE INDEX "interview_invitation_decisions_activity" ON "interview_invitation_decisions" USING btree ("user_id","activity_id");--> statement-breakpoint
CREATE INDEX "interview_invitations_uid" ON "interview_invitations" USING btree ("user_id","uid");--> statement-breakpoint
CREATE INDEX "job_activities_due" ON "job_activities" USING btree ("user_id","day") WHERE "job_activities"."completed_at" IS NULL;--> statement-breakpoint
CREATE INDEX "job_activities_job" ON "job_activities" USING btree ("user_id","job_id");--> statement-breakpoint
CREATE INDEX "job_activities_day" ON "job_activities" USING btree ("user_id","day");--> statement-breakpoint
CREATE INDEX "job_prep_notes_job" ON "job_prep_notes" USING btree ("user_id","job_id");--> statement-breakpoint
CREATE INDEX "jobs_revision" ON "jobs" USING btree ("user_id","revision");--> statement-breakpoint
CREATE INDEX "jobs_applied_at" ON "jobs" USING btree ("user_id","applied_at") WHERE "jobs"."applied_at" IS NOT NULL AND "jobs"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "mcp_proposals_pending" ON "mcp_proposals" USING btree ("user_id","created_at") WHERE "mcp_proposals"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "pairing_codes_expires" ON "pairing_codes" USING btree ("user_id","expires_at");--> statement-breakpoint
CREATE INDEX "status_events_job_at" ON "status_events" USING btree ("user_id","job_id","at","id");--> statement-breakpoint
CREATE INDEX "status_events_at" ON "status_events" USING btree ("user_id","at") WHERE "status_events"."status" IN ('interviewing', 'offer', 'rejected', 'withdrawn');--> statement-breakpoint
CREATE POLICY "account_data" ON "app_settings" AS PERMISSIVE FOR ALL USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "account_data" ON "calendar_entries" AS PERMISSIVE FOR ALL USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "account_data" ON "calendar_feeds" AS PERMISSIVE FOR ALL USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "account_data" ON "device_tokens" AS PERMISSIVE FOR ALL USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "account_data" ON "effort_entries" AS PERMISSIVE FOR ALL USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "account_data" ON "emails" AS PERMISSIVE FOR ALL USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "account_data" ON "gmail_account" AS PERMISSIVE FOR ALL USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "account_data" ON "gmail_messages" AS PERMISSIVE FOR ALL USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "account_data" ON "interview_invitation_decisions" AS PERMISSIVE FOR ALL USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "account_data" ON "interview_invitations" AS PERMISSIVE FOR ALL USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "account_data" ON "job_activities" AS PERMISSIVE FOR ALL USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "account_data" ON "job_aliases" AS PERMISSIVE FOR ALL USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "account_data" ON "job_prep_notes" AS PERMISSIVE FOR ALL USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "account_data" ON "job_references" AS PERMISSIVE FOR ALL USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "account_data" ON "job_views" AS PERMISSIVE FOR ALL USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "account_data" ON "jobs" AS PERMISSIVE FOR ALL USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "account_data" ON "mcp_proposals" AS PERMISSIVE FOR ALL USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "account_data" ON "pairing_codes" AS PERMISSIVE FOR ALL USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "account_data" ON "status_events" AS PERMISSIVE FOR ALL USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "account_data" ON "superseded_status_events" AS PERMISSIVE FOR ALL USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid);