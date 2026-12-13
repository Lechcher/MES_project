-- Every connected store manages every commerce domain. The module is a
-- multi-store console, not a place to switch capabilities per store, so the
-- stored group set is brought to the full list and stays there.
UPDATE "shoptify_stores"
SET "managed_groups" = ARRAY['ORDERS','CATALOG','CUSTOMERS','DISCOUNTS','ANALYTICS','FINANCE','AUTOMATION']::text[],
    "updated_at" = now();
