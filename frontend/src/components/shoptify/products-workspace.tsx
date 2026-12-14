"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "@/components/shared/query-states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useViewer } from "@/lib/mes/session";
import { CatalogPanel } from "./catalog-panel";
import {
  CollectionsPanel,
  GiftCardsPanel,
  InventoryPanel,
  PurchaseOrdersPanel,
  TransfersPanel,
} from "./product-sections";
import { canManageCatalog } from "./products-view-model";
import {
  ALL_STORES_ID,
  SurfaceStorePicker,
  useSurfaceStores,
} from "./surface-kit";

type ProductsSection =
  | "catalog"
  | "collections"
  | "inventory"
  | "purchase-orders"
  | "transfers"
  | "gift-cards";

/**
 * Products workspace: catalog, collections, stock, purchasing, transfers, gift
 * cards.
 *
 * The store choice lives here so it carries across every section until the
 * viewer changes it. `All stores` reads the cross-store mirror; the live
 * surfaces below explain that they need one store instead of guessing.
 */
export function ProductsWorkspace() {
  const t = useTranslations("shoptify.products.sections");
  const tManagement = useTranslations("shoptify.management");
  const [section, setSection] = useState<ProductsSection>("catalog");
  const [selected, setSelected] = useState("");
  const { stores, loading, error } = useSurfaceStores();
  const viewer = useViewer();

  const storeId = selected || stores[0]?.id || "";
  const allStores = storeId === ALL_STORES_ID;
  const canWrite = canManageCatalog(viewer?.permissionCodes ?? []);

  return (
    <div className="flex flex-col gap-4">
      {loading && stores.length === 0 ? <LoadingState /> : null}
      {error ? <ErrorState error={error} /> : null}
      {!loading && !error && stores.length === 0 ? (
        <EmptyState
          title={tManagement("noStores")}
          description={tManagement("noStoresHint")}
        />
      ) : null}

      {stores.length > 0 ? (
        <>
          <SurfaceStorePicker
            stores={stores}
            value={storeId}
            onChange={setSelected}
            allowAll
            id="products-store"
          />
          <Tabs
            value={section}
            onValueChange={(value) => setSection(value as ProductsSection)}
          >
            <TabsList variant="line" className="flex-wrap">
              <TabsTrigger value="catalog">{t("catalog")}</TabsTrigger>
              <TabsTrigger value="collections">{t("collections")}</TabsTrigger>
              <TabsTrigger value="inventory">{t("inventory")}</TabsTrigger>
              <TabsTrigger value="purchase-orders">
                {t("purchaseOrders")}
              </TabsTrigger>
              <TabsTrigger value="transfers">{t("transfers")}</TabsTrigger>
              <TabsTrigger value="gift-cards">{t("giftCards")}</TabsTrigger>
            </TabsList>
            <TabsContent value="catalog" className="mt-4">
              <CatalogPanel
                storeId={storeId}
                allStores={allStores}
                canWrite={canWrite}
              />
            </TabsContent>
            <TabsContent value="collections" className="mt-4">
              <CollectionsPanel storeId={storeId} canWrite={canWrite} />
            </TabsContent>
            <TabsContent value="inventory" className="mt-4">
              <InventoryPanel storeId={storeId} canWrite={canWrite} />
            </TabsContent>
            <TabsContent value="purchase-orders" className="mt-4">
              <PurchaseOrdersPanel storeId={storeId} />
            </TabsContent>
            <TabsContent value="transfers" className="mt-4">
              <TransfersPanel storeId={storeId} canWrite={canWrite} />
            </TabsContent>
            <TabsContent value="gift-cards" className="mt-4">
              <GiftCardsPanel storeId={storeId} canWrite={canWrite} />
            </TabsContent>
          </Tabs>
        </>
      ) : null}
    </div>
  );
}
