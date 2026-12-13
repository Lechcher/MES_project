CREATE TABLE "shoptify_abandoned_checkouts" (
	"id" text PRIMARY KEY NOT NULL,
	"store_id" text NOT NULL,
	"shopify_checkout_id" text NOT NULL,
	"name" text,
	"total" integer DEFAULT 0 NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"recovery_url" text,
	"shopify_created_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shoptify_order_discounts" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"code" text NOT NULL,
	"type" text,
	"amount" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shoptify_order_line_items" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"shopify_line_item_id" text NOT NULL,
	"title" text NOT NULL,
	"sku" text,
	"quantity" integer DEFAULT 0 NOT NULL,
	"price" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "shoptify_abandoned_checkouts" ADD CONSTRAINT "shoptify_abandoned_checkouts_store_id_shoptify_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."shoptify_stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shoptify_order_discounts" ADD CONSTRAINT "shoptify_order_discounts_order_id_shoptify_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."shoptify_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shoptify_order_line_items" ADD CONSTRAINT "shoptify_order_line_items_order_id_shoptify_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."shoptify_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_shoptify_abandoned_checkouts" ON "shoptify_abandoned_checkouts" USING btree ("store_id","shopify_checkout_id");--> statement-breakpoint
CREATE INDEX "idx_shoptify_abandoned_checkouts_created" ON "shoptify_abandoned_checkouts" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_shoptify_order_discounts" ON "shoptify_order_discounts" USING btree ("order_id","code");--> statement-breakpoint
CREATE INDEX "idx_shoptify_order_discounts_code" ON "shoptify_order_discounts" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_shoptify_order_line_items" ON "shoptify_order_line_items" USING btree ("order_id","shopify_line_item_id");--> statement-breakpoint
CREATE INDEX "idx_shoptify_order_line_items_sku" ON "shoptify_order_line_items" USING btree ("sku");