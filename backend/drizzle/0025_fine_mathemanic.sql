ALTER TABLE "shoptify_customers" ADD COLUMN "display_name" text;--> statement-breakpoint
ALTER TABLE "shoptify_customers" ADD COLUMN "locale" text;--> statement-breakpoint
ALTER TABLE "shoptify_customers" ADD COLUMN "state" text;--> statement-breakpoint
ALTER TABLE "shoptify_customers" ADD COLUMN "last_order_at" timestamp (3) with time zone;