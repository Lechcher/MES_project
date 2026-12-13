-- Shopify webhook deduplication and durable auth throttle store.
CREATE TABLE IF NOT EXISTS "auth_attempts" (
	"id" text PRIMARY KEY NOT NULL,
	"identity" text NOT NULL,
	"ip_address" text NOT NULL,
	"failure_count" integer DEFAULT 0 NOT NULL,
	"first_failure_at" timestamp(3) with time zone,
	"last_attempt_at" timestamp(3) with time zone NOT NULL,
	"locked_until" timestamp(3) with time zone,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_auth_attempts_identity_ip" ON "auth_attempts" USING btree ("identity","ip_address");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_auth_attempts_locked_until" ON "auth_attempts" USING btree ("locked_until");--> statement-breakpoint
CREATE TABLE "shopify_webhook_dedup" (
	"id" text PRIMARY KEY NOT NULL,
	"received_at" timestamp(3) with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX "idx_shopify_webhook_dedup_received_at" ON "shopify_webhook_dedup" USING btree ("received_at");
