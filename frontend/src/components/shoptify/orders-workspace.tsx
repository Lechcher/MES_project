"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { OrdersPanel } from "./orders-panel";
import { AbandonedCheckoutsPanel, DraftsPanel } from "./orders-sections";

type OrdersSection = "board" | "drafts" | "abandoned";

/** Orders workspace: the cross-store board, draft orders, and recoverable checkouts. */
export function OrdersWorkspace() {
  const t = useTranslations("shoptify.orders.sections");
  const [section, setSection] = useState<OrdersSection>("board");
  return (
    <Tabs
      value={section}
      onValueChange={(value) => setSection(value as OrdersSection)}
    >
      <TabsList variant="line">
        <TabsTrigger value="board">{t("board")}</TabsTrigger>
        <TabsTrigger value="drafts">{t("drafts")}</TabsTrigger>
        <TabsTrigger value="abandoned">{t("abandoned")}</TabsTrigger>
      </TabsList>
      <TabsContent value="board" className="mt-4">
        <OrdersPanel />
      </TabsContent>
      <TabsContent value="drafts" className="mt-4">
        <DraftsPanel />
      </TabsContent>
      <TabsContent value="abandoned" className="mt-4">
        <AbandonedCheckoutsPanel />
      </TabsContent>
    </Tabs>
  );
}
