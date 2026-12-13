-- The store row keeps the shop profile Shopify reports, not just the domain.
-- Without it the list showed the domain as the store name and a hardcoded USD
-- currency for every store connected through OAuth, so a VND store rendered
-- its money as dollars. `webhook_health` is the last inspection result (JSON in
-- text): the callback URL that was compared, present/missing topics, stale
-- subscriptions, and failures.
ALTER TABLE "shoptify_stores" ADD COLUMN "iana_timezone" text;--> statement-breakpoint
ALTER TABLE "shoptify_stores" ADD COLUMN "country_code" text;--> statement-breakpoint
ALTER TABLE "shoptify_stores" ADD COLUMN "primary_domain" text;--> statement-breakpoint
ALTER TABLE "shoptify_stores" ADD COLUMN "contact_email" text;--> statement-breakpoint
ALTER TABLE "shoptify_stores" ADD COLUMN "plan_name" text;--> statement-breakpoint
ALTER TABLE "shoptify_stores" ADD COLUMN "profile_synced_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "shoptify_stores" ADD COLUMN "webhook_health" text;
