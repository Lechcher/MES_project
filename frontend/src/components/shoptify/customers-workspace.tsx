"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CompaniesPanel, SegmentsPanel } from "./customer-sections";
import { CustomersPanel } from "./customers-panel";

type CustomersSection = "profiles" | "segments" | "companies";

/** Customers workspace: profiles, segments, and B2B companies. */
export function CustomersWorkspace() {
  const t = useTranslations("shoptify.customers.sections");
  const [section, setSection] = useState<CustomersSection>("profiles");
  return (
    <Tabs
      value={section}
      onValueChange={(value) => setSection(value as CustomersSection)}
    >
      <TabsList variant="line">
        <TabsTrigger value="profiles">{t("profiles")}</TabsTrigger>
        <TabsTrigger value="segments">{t("segments")}</TabsTrigger>
        <TabsTrigger value="companies">{t("companies")}</TabsTrigger>
      </TabsList>
      <TabsContent value="profiles" className="mt-4">
        <CustomersPanel />
      </TabsContent>
      <TabsContent value="segments" className="mt-4">
        <SegmentsPanel />
      </TabsContent>
      <TabsContent value="companies" className="mt-4">
        <CompaniesPanel />
      </TabsContent>
    </Tabs>
  );
}
