"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CatalogPanel } from "./catalog-panel";
import {
  CollectionsPanel,
  GiftCardsPanel,
  InventoryPanel,
  PurchaseOrdersPanel,
  TransfersPanel,
} from "./product-sections";

type ProductsSection =
  | "catalog"
  | "collections"
  | "inventory"
  | "purchase-orders"
  | "transfers"
  | "gift-cards";

/** Products workspace: catalog, collections, stock, purchasing, transfers, gift cards. */
export function ProductsWorkspace() {
  const t = useTranslations("shoptify.products.sections");
  const [section, setSection] = useState<ProductsSection>("catalog");
  return (
    <Tabs
      value={section}
      onValueChange={(value) => setSection(value as ProductsSection)}
    >
      <TabsList variant="line" className="flex-wrap">
        <TabsTrigger value="catalog">{t("catalog")}</TabsTrigger>
        <TabsTrigger value="collections">{t("collections")}</TabsTrigger>
        <TabsTrigger value="inventory">{t("inventory")}</TabsTrigger>
        <TabsTrigger value="purchase-orders">{t("purchaseOrders")}</TabsTrigger>
        <TabsTrigger value="transfers">{t("transfers")}</TabsTrigger>
        <TabsTrigger value="gift-cards">{t("giftCards")}</TabsTrigger>
      </TabsList>
      <TabsContent value="catalog" className="mt-4">
        <CatalogPanel />
      </TabsContent>
      <TabsContent value="collections" className="mt-4">
        <CollectionsPanel />
      </TabsContent>
      <TabsContent value="inventory" className="mt-4">
        <InventoryPanel />
      </TabsContent>
      <TabsContent value="purchase-orders" className="mt-4">
        <PurchaseOrdersPanel />
      </TabsContent>
      <TabsContent value="transfers" className="mt-4">
        <TransfersPanel />
      </TabsContent>
      <TabsContent value="gift-cards" className="mt-4">
        <GiftCardsPanel />
      </TabsContent>
    </Tabs>
  );
}
