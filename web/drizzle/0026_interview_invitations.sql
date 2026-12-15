CREATE TABLE "interview_invitation_decisions" (
	"job_id" text NOT NULL,
	"uid" text NOT NULL,
	"activity_id" uuid,
	"applied_start" timestamp with time zone,
	"applied_message_id" text,
	"applied_sequence" integer,
	"applied_received_at" timestamp with time zone,
	"dismissed_message_id" text,
	"dismissed_sequence" integer,
	"dismissed_received_at" timestamp with time zone,
	"linked_own_entry" boolean DEFAULT false NOT NULL,
	CONSTRAINT "interview_invitation_decisions_job_id_uid_pk" PRIMARY KEY("job_id","uid")
);
--> statement-breakpoint
CREATE TABLE "interview_invitations" (
	"message_id" text NOT NULL,
	"uid" text NOT NULL,
	"sequence" integer DEFAULT 0 NOT NULL,
	"method" text NOT NULL,
	"starts_at" timestamp with time zone,
	"title" text DEFAULT '' NOT NULL,
	"organizer" text DEFAULT '' NOT NULL,
	CONSTRAINT "interview_invitations_message_id_uid_pk" PRIMARY KEY("message_id","uid")
);
--> statement-breakpoint
ALTER TABLE "interview_invitation_decisions" ADD CONSTRAINT "interview_invitation_decisions_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_invitation_decisions" ADD CONSTRAINT "interview_invitation_decisions_activity_id_job_activities_id_fk" FOREIGN KEY ("activity_id") REFERENCES "public"."job_activities"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_invitations" ADD CONSTRAINT "interview_invitations_message_id_gmail_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."gmail_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "interview_invitation_decisions_activity" ON "interview_invitation_decisions" USING btree ("activity_id");--> statement-breakpoint
CREATE INDEX "interview_invitations_uid" ON "interview_invitations" USING btree ("uid");