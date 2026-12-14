"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { EmptyState, LoadingState } from "@/components/shared/query-states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CompaniesPanel, SegmentsPanel } from "./customer-sections";
import { CustomersPanel } from "./customers-panel";
import { ALL_STORES_ID, useSurfaceStores } from "./surface-kit";

type CustomersSection = "customers" | "segments" | "companies";

/**
 * Customers workspace: the live store board (or the aggregated mirror), the
 * store's segments, and its B2B companies, all on one shared store picker.
 */
export function CustomersWorkspace() {
  const t = useTranslations("shoptify.customers.sections");
  const { stores, loading } = useSurfaceStores();
  const [section, setSection] = useState<CustomersSection>("customers");
  const [storeId, setStoreId] = useState("");
  const effective = storeId || stores[0]?.id || "";
  const sectionStoreId =
    effective === ALL_STORES_ID ? (stores[0]?.id ?? "") : effective;

  if (loading && stores.length === 0) return <LoadingState />;
  if (stores.length === 0) {
    return <EmptyState title={t("noStores")} />;
  }

  return (
    <Tabs
      value={section}
      onValueChange={(value) => setSection(value as CustomersSection)}
    >
      <TabsList variant="line">
        <TabsTrigger value="customers">{t("customers")}</TabsTrigger>
        <TabsTrigger value="segments">{t("segments")}</TabsTrigger>
        <TabsTrigger value="companies">{t("companies")}</TabsTrigger>
      </TabsList>
      <TabsContent value="customers" className="mt-4">
        <CustomersPanel
          stores={stores}
          storeId={effective}
          setStoreId={setStoreId}
        />
      </TabsContent>
      <TabsContent value="segments" className="mt-4">
        <SegmentsPanel
          stores={stores}
          storeId={sectionStoreId}
          setStoreId={setStoreId}
        />
      </TabsContent>
      <TabsContent value="companies" className="mt-4">
        <CompaniesPanel
          stores={stores}
          storeId={sectionStoreId}
          setStoreId={setStoreId}
        />
      </TabsContent>
    </Tabs>
  );
}
