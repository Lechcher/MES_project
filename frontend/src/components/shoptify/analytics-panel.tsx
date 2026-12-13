"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "@/components/shared/query-states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { graphqlRequest } from "@/lib/mes/client";
import { useMesFormat } from "@/lib/mes/i18n/format";
import {
  SHOPTIFY_BACKFILL_RECENT_ORDERS_MUTATION,
  SHOPTIFY_COMMERCE_ANALYTICS_QUERY,
} from "@/lib/mes/queries/shoptify";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import { useCodeLabel, useMoneyFormatter } from "./shoptify-format";
import {
  InlineError,
  SurfaceGate,
  SurfaceHeader,
  useSurfaceStores,
} from "./surface-kit";

interface Analytics {
  eligibleStores: number;
  revenue: number;
  orderCount: number;
  averageOrderValue: number;
  ordersByStatus: { status: string; count: number; revenue: number }[];
  topProducts: {
    title: string;
    sku: string | null;
    units: number;
    revenue: number;
  }[];
  discountUsage: { code: string; orders: number; amount: number }[];
  customerGrowth: { period: string; count: number }[];
  inventoryRisk: {
    variantId: string;
    storeName: string;
    sku: string | null;
    available: number;
    minimum: number;
  }[];
  abandoned: { count: number; value: number };
}

function isoDay(offsetDays: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

export function AnalyticsPanel() {
  const t = useTranslations("shoptify.analytics");
  const format = useMesFormat();
  const money = useMoneyFormatter();
  const label = useCodeLabel();
  const {
    stores,
    loading: storesLoading,
    error: storesError,
  } = useSurfaceStores();
  const [storeId, setStoreId] = useState("all");
  const [from, setFrom] = useState(isoDay(-30));
  const [to, setTo] = useState(isoDay(0));
  const [backfillStore, setBackfillStore] = useState("");
  const [backfillNotice, setBackfillNotice] = useState<string | null>(null);
  const [backfillError, setBackfillError] = useState<unknown>(null);
  const [backfilling, setBackfilling] = useState(false);

  const { data, loading, error, refetch } = useApiQuery<{
    shoptifyCommerceAnalytics: Analytics;
  }>(
    SHOPTIFY_COMMERCE_ANALYTICS_QUERY,
    {
      filter: {
        storeId: storeId === "all" ? null : storeId,
        from: new Date(`${from}T00:00:00.000Z`).toISOString(),
        to: new Date(`${to}T23:59:59.000Z`).toISOString(),
      },
    },
    { liveArea: "shoptify" },
  );

  const analytics = data?.shoptifyCommerceAnalytics;
  const effectiveBackfillStore = backfillStore || stores[0]?.id || "";

  async function backfill() {
    if (!effectiveBackfillStore) return;
    setBackfilling(true);
    setBackfillError(null);
    setBackfillNotice(null);
    try {
      const result = await graphqlRequest<{
        shoptifyBackfillRecentOrders: { imported: number; pages: number };
      }>(SHOPTIFY_BACKFILL_RECENT_ORDERS_MUTATION, {
        variables: { input: { storeId: effectiveBackfillStore, days: 60 } },
      });
      setBackfillNotice(
        t("backfillDone", {
          imported: result.shoptifyBackfillRecentOrders.imported,
          pages: result.shoptifyBackfillRecentOrders.pages,
        }),
      );
      refetch();
    } catch (cause) {
      setBackfillError(cause);
    } finally {
      setBackfilling(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <SurfaceHeader title={t("title")} description={t("description")} />
      <SurfaceGate
        stores={stores}
        loading={storesLoading}
        error={storesError}
        storeId={storeId === "all" ? "" : storeId}
        setStoreId={setStoreId}
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="analytics-store">{t("store")}</Label>
            <Select
              value={storeId}
              onValueChange={(next) => setStoreId(String(next))}
              items={[
                { value: "all", label: t("allStores") },
                ...stores.map((store) => ({
                  value: store.id,
                  label: store.name,
                })),
              ]}
            >
              <SelectTrigger id="analytics-store">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("allStores")}</SelectItem>
                {stores.map((store) => (
                  <SelectItem key={store.id} value={store.id}>
                    {store.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="analytics-from">{t("from")}</Label>
            <Input
              id="analytics-from"
              type="date"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="analytics-to">{t("to")}</Label>
            <Input
              id="analytics-to"
              type="date"
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          </div>
        </div>

        {loading && !analytics ? <LoadingState /> : null}
        {error ? <ErrorState error={error} /> : null}
        {analytics ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Metric label={t("revenue")} value={money(analytics.revenue)} />
              <Metric
                label={t("orders")}
                value={format.decimal(analytics.orderCount)}
              />
              <Metric
                label={t("averageOrderValue")}
                value={money(analytics.averageOrderValue)}
              />
              <Metric
                label={t("abandoned")}
                value={t("abandonedValue", {
                  count: analytics.abandoned.count,
                  value: money(analytics.abandoned.value),
                })}
              />
            </div>

            <Section title={t("ordersByStatus")}>
              {analytics.ordersByStatus.length === 0 ? (
                <EmptyState title={t("empty")} />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("status")}</TableHead>
                      <TableHead>{t("count")}</TableHead>
                      <TableHead>{t("revenue")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {analytics.ordersByStatus.map((row) => (
                      <TableRow key={row.status}>
                        <TableCell>{label("status", row.status)}</TableCell>
                        <TableCell>{format.decimal(row.count)}</TableCell>
                        <TableCell>{money(row.revenue)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Section>

            <Section title={t("topProducts")}>
              {analytics.topProducts.length === 0 ? (
                <EmptyState
                  title={t("empty")}
                  description={t("backfillHint")}
                />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("product")}</TableHead>
                      <TableHead>{t("sku")}</TableHead>
                      <TableHead>{t("units")}</TableHead>
                      <TableHead>{t("revenue")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {analytics.topProducts.map((row) => (
                      <TableRow key={`${row.title}-${row.sku ?? ""}`}>
                        <TableCell>{row.title}</TableCell>
                        <TableCell>{row.sku ?? "—"}</TableCell>
                        <TableCell>{format.decimal(row.units)}</TableCell>
                        <TableCell>{money(row.revenue)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Section>

            <Section title={t("discountUsage")}>
              {analytics.discountUsage.length === 0 ? (
                <EmptyState title={t("empty")} />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("code")}</TableHead>
                      <TableHead>{t("orders")}</TableHead>
                      <TableHead>{t("amount")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {analytics.discountUsage.map((row) => (
                      <TableRow key={row.code}>
                        <TableCell className="font-mono text-xs">
                          {row.code}
                        </TableCell>
                        <TableCell>{format.decimal(row.orders)}</TableCell>
                        <TableCell>{money(row.amount)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Section>

            <Section title={t("customerGrowth")}>
              {analytics.customerGrowth.length === 0 ? (
                <EmptyState title={t("empty")} />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("period")}</TableHead>
                      <TableHead>{t("customers")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {analytics.customerGrowth.map((row) => (
                      <TableRow key={row.period}>
                        <TableCell>{row.period}</TableCell>
                        <TableCell>{format.decimal(row.count)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Section>

            <Section title={t("inventoryRisk")}>
              {analytics.inventoryRisk.length === 0 ? (
                <EmptyState title={t("empty")} />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("store")}</TableHead>
                      <TableHead>{t("sku")}</TableHead>
                      <TableHead>{t("available")}</TableHead>
                      <TableHead>{t("minimum")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {analytics.inventoryRisk.map((row) => (
                      <TableRow key={row.variantId}>
                        <TableCell>{row.storeName}</TableCell>
                        <TableCell>{row.sku ?? "—"}</TableCell>
                        <TableCell>{format.decimal(row.available)}</TableCell>
                        <TableCell>{format.decimal(row.minimum)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Section>
          </>
        ) : null}

        <div className="flex flex-wrap items-end gap-3 border-t border-border pt-4">
          <div className="flex flex-col gap-1">
            <Label htmlFor="analytics-backfill">{t("backfillStore")}</Label>
            <Select
              value={effectiveBackfillStore}
              onValueChange={(next) => setBackfillStore(String(next))}
              items={stores.map((store) => ({
                value: store.id,
                label: store.name,
              }))}
            >
              <SelectTrigger id="analytics-backfill">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {stores.map((store) => (
                  <SelectItem key={store.id} value={store.id}>
                    {store.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button
            onClick={backfill}
            disabled={backfilling || !effectiveBackfillStore}
          >
            {t("backfill")}
          </Button>
          {backfillNotice ? (
            <p className="text-sm text-muted-foreground">{backfillNotice}</p>
          ) : null}
        </div>
        <InlineError error={backfillError} />
      </SurfaceGate>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="border border-border px-4 py-3">
      <p className="text-xs uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <p className="mt-1 text-xl font-semibold">{value}</p>
    </div>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}
