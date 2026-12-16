CREATE TABLE "effort_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"day" date NOT NULL,
	"employer" text NOT NULL,
	"position" text DEFAULT '' NOT NULL,
	"kind" text NOT NULL,
	"result" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "effort_entries_day" ON "effort_entries" USING btree ("day") WHERE "effort_entries"."deleted_at" IS NULL;