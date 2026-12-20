CREATE TABLE "billing_records" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"record" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "billing_records" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "billing_references" (
	"paddle_id" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cloud_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"google_subject" text NOT NULL,
	"invitation_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cloud_accounts_google_subject_unique" UNIQUE("google_subject"),
	CONSTRAINT "cloud_accounts_invitation_id_unique" UNIQUE("invitation_id")
);
--> statement-breakpoint
ALTER TABLE "billing_records" ADD CONSTRAINT "billing_records_user_id_cloud_accounts_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."cloud_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_references" ADD CONSTRAINT "billing_references_user_id_billing_records_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."billing_records"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cloud_accounts" ADD CONSTRAINT "cloud_accounts_invitation_id_waitlist_signups_id_fk" FOREIGN KEY ("invitation_id") REFERENCES "public"."waitlist_signups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "billing_references_user" ON "billing_references" USING btree ("user_id");--> statement-breakpoint
CREATE POLICY "billing_owner" ON "billing_records" AS PERMISSIVE FOR ALL USING (user_id = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "billing_records" FORCE ROW LEVEL SECURITY;
