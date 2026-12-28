ALTER TABLE "device_tokens" ADD COLUMN "auto_add" text DEFAULT 'ask' NOT NULL;--> statement-breakpoint
ALTER TABLE "mcp_proposals" ADD COLUMN "token_id" text;--> statement-breakpoint
ALTER TABLE "mcp_proposals" ADD COLUMN "auto_added" text;--> statement-breakpoint
ALTER TABLE "mcp_proposals" ADD COLUMN "separated" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "mcp_proposals" ADD CONSTRAINT "mcp_proposals_token_id_device_tokens_id_fk" FOREIGN KEY ("token_id") REFERENCES "public"."device_tokens"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
UPDATE "mcp_proposals" p SET "token_id" = t."id" FROM "device_tokens" t WHERE p."status" = 'pending' AND t."scope" = 'mcp' AND t."name" = p."token_name" AND t."created_at" <= p."created_at" AND NOT EXISTS (SELECT 1 FROM "device_tokens" o WHERE o."scope" = 'mcp' AND o."name" = t."name" AND o."id" <> t."id");
