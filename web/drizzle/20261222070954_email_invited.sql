ALTER TABLE "emails" ADD COLUMN "invited" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "gmail_messages" ADD COLUMN "invited" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "emails" SET "invited" = true FROM "interview_invitations" i WHERE i."message_id" = "emails"."id" AND i."method" <> 'CANCEL';--> statement-breakpoint
UPDATE "gmail_messages" SET "invited" = true FROM "interview_invitations" i WHERE i."message_id" = "gmail_messages"."id" AND i."method" <> 'CANCEL';
