-- Orders written by the webhook path used the numeric Shopify id while
-- backfills and live reads used the GraphQL id, so the same order could appear
-- on the board twice. Normalise every row to the canonical GID.
--
-- Order of operations matters: the unique index on (store_id,
-- shopify_order_id) rejects the UPDATE as soon as two rows collapse onto the
-- same id, so the numeric duplicate is dropped first.

--> statement-breakpoint
DELETE FROM "shoptify_orders" AS "duplicate"
USING "shoptify_orders" AS "canonical"
WHERE "duplicate"."store_id" = "canonical"."store_id"
	AND "duplicate"."shopify_order_id" NOT LIKE 'gid://%'
	AND "canonical"."shopify_order_id" = 'gid://shopify/Order/' || "duplicate"."shopify_order_id";

--> statement-breakpoint
UPDATE "shoptify_orders"
SET "shopify_order_id" = 'gid://shopify/Order/' || "shopify_order_id"
WHERE "shopify_order_id" NOT LIKE 'gid://%';

--> statement-breakpoint
-- The same ingest used the REST tokens. Fill the display-grade payment
-- dimension where a live read has not written it yet, and put fulfillment
-- tokens in the one spelling the board and its views compare against.
UPDATE "shoptify_orders"
SET "payment_status" = upper("financial_status")
WHERE "payment_status" IS NULL
	AND "financial_status" IS NOT NULL
	AND "financial_status" <> '';

--> statement-breakpoint
UPDATE "shoptify_orders"
SET "fulfillment_status" = CASE lower("fulfillment_status")
	WHEN 'partial' THEN 'PARTIALLY_FULFILLED'
	WHEN 'fulfilled' THEN 'FULFILLED'
	WHEN 'restocked' THEN 'RESTOCKED'
	ELSE upper("fulfillment_status")
END
WHERE "fulfillment_status" IS NOT NULL;

--> statement-breakpoint
UPDATE "shoptify_orders"
SET "fulfillment_status" = 'UNFULFILLED'
WHERE "fulfillment_status" IS NULL;
