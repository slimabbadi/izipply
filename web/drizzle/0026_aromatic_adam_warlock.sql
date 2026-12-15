CREATE TABLE "interview_invitations" (
	"uid" text PRIMARY KEY NOT NULL,
	"message_id" text NOT NULL,
	"sequence" integer DEFAULT 0 NOT NULL,
	"method" text NOT NULL,
	"starts_at" timestamp with time zone,
	"title" text DEFAULT '' NOT NULL,
	"organizer" text DEFAULT '' NOT NULL,
	"state" text NOT NULL,
	"activity_id" uuid,
	"applied_start" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "interview_invitations" ADD CONSTRAINT "interview_invitations_message_id_gmail_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."gmail_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "interview_invitations_message" ON "interview_invitations" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "interview_invitations_offered" ON "interview_invitations" USING btree ("starts_at") WHERE "interview_invitations"."state" = 'offered';