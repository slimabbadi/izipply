CREATE TABLE "mcp_proposals" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"job_id" text,
	"expected_revision" bigint,
	"payload" jsonb NOT NULL,
	"snapshot" jsonb,
	"status" text DEFAULT 'pending' NOT NULL,
	"token_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "mcp_proposals" ADD CONSTRAINT "mcp_proposals_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mcp_proposals_pending" ON "mcp_proposals" USING btree ("created_at") WHERE "mcp_proposals"."status" = 'pending';