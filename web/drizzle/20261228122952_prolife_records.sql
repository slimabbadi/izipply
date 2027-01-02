CREATE TABLE "prolife_records" (
	"source" text PRIMARY KEY NOT NULL,
	"job_id" text,
	"evidence" text DEFAULT '' NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "prolife_records" ADD CONSTRAINT "prolife_records_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "prolife_records_job" ON "prolife_records" USING btree ("job_id");