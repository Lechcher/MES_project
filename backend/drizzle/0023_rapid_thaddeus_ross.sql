-- An order carries four independent status dimensions in the Shopify admin.
-- Only financial/fulfillment status arrived with webhooks, so the board could
-- not offer the open/unpaid/archived views the admin has. `order_status` is
-- derived from the webhook's cancellation/closure timestamps; the display-grade
-- payment and return values are written back by the live detail read. The
-- presentment money columns keep what the customer actually paid when it
-- differs from the shop currency. All columns are additive: existing rows read
-- as OPEN with no presentment money until their next webhook or detail read.
ALTER TABLE "shoptify_orders" ADD COLUMN "order_status" text DEFAULT 'OPEN' NOT NULL;--> statement-breakpoint
ALTER TABLE "shoptify_orders" ADD COLUMN "payment_status" text;--> statement-breakpoint
ALTER TABLE "shoptify_orders" ADD COLUMN "return_status" text;--> statement-breakpoint
ALTER TABLE "shoptify_orders" ADD COLUMN "presentment_currency" text;--> statement-breakpoint
ALTER TABLE "shoptify_orders" ADD COLUMN "presentment_total" integer;--> statement-breakpoint
ALTER TABLE "shoptify_orders" ADD COLUMN "cancelled_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "shoptify_orders" ADD COLUMN "closed_at" timestamp (3) with time zone;--> statement-breakpoint
CREATE INDEX "idx_shoptify_orders_order_status" ON "shoptify_orders" USING btree ("store_id","order_status");