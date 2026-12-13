"use client";

/**
 * Cross-store order board.
 *
 * Mirrors the admin's views (all, open, unfulfilled, unpaid, archived) and
 * keeps the four status dimensions visible per row; opening a row shows the
 * live admin detail, and the lifecycle actions confirm before they write. Bulk
 * fulfillment keeps its tracking form, now sharing the same per-order write
 * path as a single-order fulfilment.
 */

import { MoreHorizontal, Package } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { AppPageHeader } from "@/components/shared/app-page-header";
import { ExportButton } from "@/components/shared/export-action";
import { PaginationBar } from "@/components/shared/pagination-bar";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "@/components/shared/query-states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
  SHOPTIFY_BULK_FULFILL_MUTATION,
  SHOPTIFY_EXPORT_ORDERS_MUTATION,
  SHOPTIFY_ORDERS_QUERY,
} from "@/lib/mes/queries/shoptify";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import { useViewer } from "@/lib/mes/session";
import { OrderActionDialog } from "./order-action-dialog";
import { OrderDetailDialog } from "./order-detail-dialog";
import {
  canManageOrders,
  type OrderAction,
  type OrderView,
  orderDisplayLabel,
  orderListVariables,
} from "./order-view-model";
import { useCodeLabel, useMoneyFormatter } from "./shoptify-format";
import { useSurfaceStores } from "./surface-kit";

interface ShoptifyOrder {
  id: string;
  storeId: string;
  storeName: string | null;
  shopifyOrderId: string;
  orderNumber: string | null;
  customerEmail: string | null;
  financialStatus: string | null;
  fulfillmentStatus: string | null;
  orderStatus: string;
  paymentStatus: string | null;
  returnStatus: string | null;
  totalPrice: number;
  currency: string;
  presentmentCurrency: string | null;
  presentmentTotal: number | null;
  tags: string[] | null;
  hasException: boolean;
  exceptionReason: string | null;
  shopifyCreatedAt: string | null;
}

const PAGE_SIZE = 20;

/** The admin's order views, in the order the admin lists them. */
const VIEWS: readonly OrderView[] = [
  "OPEN",
  "UNFULFILLED",
  "UNPAID",
  "ARCHIVED",
  "ALL",
];

const PAYMENT_STATUSES = [
  "PAID",
  "PARTIALLY_PAID",
  "PENDING",
  "AUTHORIZED",
  "EXPIRED",
  "REFUNDED",
  "PARTIALLY_REFUNDED",
  "VOIDED",
] as const;

const RETURN_STATUSES = [
  "RETURN_REQUESTED",
  "IN_PROGRESS",
  "RETURNED",
  "INSPECTION_COMPLETE",
  "RETURN_FAILED",
] as const;

export function OrdersPanel() {
  const t = useTranslations("shoptify.orders");
  const format = useMesFormat();
  const money = useMoneyFormatter();
  const label = useCodeLabel();
  const viewer = useViewer();
  const [offset, setOffset] = useState(0);
  const [view, setView] = useState<OrderView>("OPEN");
  const [storeFilter, setStoreFilter] = useState<string>("all");
  const [paymentFilter, setPaymentFilter] = useState<string>("all");
  const [returnFilter, setReturnFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [tracking, setTracking] = useState({
    company: "",
    number: "",
    url: "",
  });
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [action, setAction] = useState<OrderAction | null>(null);
  const [actionTarget, setActionTarget] = useState<{
    id: string;
    storeId: string;
    orderNumber: string | null;
  } | null>(null);

  const canWrite = canManageOrders(viewer?.permissionCodes ?? []);
  const viewLabel: Record<OrderView, string> = {
    OPEN: t("views.open"),
    UNFULFILLED: t("views.unfulfilled"),
    UNPAID: t("views.unpaid"),
    ARCHIVED: t("views.archived"),
    ALL: t("views.all"),
  };

  const variables = useMemo(
    () =>
      orderListVariables({
        view,
        storeId: storeFilter,
        paymentStatus: paymentFilter,
        returnStatus: returnFilter,
        search,
        offset,
        limit: PAGE_SIZE,
      }),
    [view, storeFilter, paymentFilter, returnFilter, search, offset],
  );

  const { data, loading, error, refetch } = useApiQuery<{
    shoptifyOrders: {
      nodes: ShoptifyOrder[];
      pageInfo: {
        offset: number;
        limit: number;
        totalCount: number;
        hasNextPage: boolean;
      };
    };
  }>(SHOPTIFY_ORDERS_QUERY, variables, { liveArea: "shoptify" });

  const orders = data?.shoptifyOrders.nodes ?? [];
  const pageInfo = data?.shoptifyOrders.pageInfo;
  const fulfillable = orders.filter(
    (order) =>
      order.orderStatus !== "CANCELED" &&
      order.orderStatus !== "ARCHIVED" &&
      !["FULFILLED", "fulfilled", "FULFILLMENT_NOT_REQUIRED"].includes(
        order.fulfillmentStatus ?? "",
      ),
  );
  const { stores: storeDirectory } = useSurfaceStores();
  const storeNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const store of storeDirectory) names.set(store.id, store.name);
    return names;
  }, [storeDirectory]);
  const stores = useMemo(
    () =>
      orders
        .filter(
          (order, index, all) =>
            all.findIndex((other) => other.storeId === order.storeId) === index,
        )
        .map((order) => ({
          value: order.storeId,
          label: order.storeName ?? storeNames.get(order.storeId) ?? "—",
        })),
    [orders, storeNames],
  );

  function openAction(
    nextAction: OrderAction,
    order: Pick<ShoptifyOrder, "id" | "storeId" | "orderNumber">,
  ) {
    setActionTarget({
      id: order.id,
      storeId: order.storeId,
      orderNumber: order.orderNumber,
    });
    setAction(nextAction);
  }

  async function runBulkFulfill() {
    if (
      selected.size === 0 ||
      tracking.company.trim() === "" ||
      tracking.number.trim() === ""
    ) {
      return;
    }
    setSubmitError(null);
    try {
      const result = await graphqlRequest<{
        shoptifyBulkFulfill: {
          succeeded: { id: string }[];
          failed: { orderId: string; message: string }[];
        };
      }>(SHOPTIFY_BULK_FULFILL_MUTATION, {
        variables: {
          input: {
            items: [...selected].map((orderId) => ({
              orderId,
              trackingCompany: tracking.company.trim(),
              trackingNumber: tracking.number.trim(),
              trackingUrl: tracking.url.trim() || null,
            })),
          },
        },
      });
      if (result.shoptifyBulkFulfill.failed.length > 0) {
        setSubmitError(
          result.shoptifyBulkFulfill.failed
            .map((failure) => `${failure.orderId}: ${failure.message}`)
            .join("; "),
        );
      }
      setSelected(new Set());
      refetch();
    } catch (cause) {
      setSubmitError((cause as Error).message);
    }
  }

  return (
    <section className="flex flex-col gap-4">
      <AppPageHeader
        eyebrow={t("eyebrow")}
        title={t("title")}
        description={t("description")}
        actions={
          <ExportButton
            label={t("export")}
            mutation={SHOPTIFY_EXPORT_ORDERS_MUTATION}
            resultKey="shoptifyExportOrders"
            variables={{ filter: variables.filter }}
          />
        }
      />

      <div
        className="flex flex-wrap gap-1"
        role="tablist"
        aria-label={t("views.label")}
      >
        {VIEWS.map((entry) => (
          <Button
            key={entry}
            role="tab"
            aria-selected={view === entry}
            variant={view === entry ? "default" : "outline"}
            size="sm"
            onClick={() => {
              setView(entry);
              setOffset(0);
              setSelected(new Set());
            }}
          >
            {viewLabel[entry]}
          </Button>
        ))}
      </div>

      <div className="grid gap-3 md:grid-cols-4">
        <div className="flex flex-col gap-1">
          <Label htmlFor="order-search">{t("filters.search")}</Label>
          <Input
            id="order-search"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setOffset(0);
            }}
            placeholder={t("filters.searchPlaceholder")}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label>{t("filters.payment")}</Label>
          <Select
            value={paymentFilter}
            onValueChange={(value) => {
              setPaymentFilter(value ?? "all");
              setOffset(0);
            }}
            items={[
              { value: "all", label: t("filters.all") },
              ...PAYMENT_STATUSES.map((code) => ({
                value: code,
                label: label("status", code),
              })),
            ]}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("filters.all")}</SelectItem>
              {PAYMENT_STATUSES.map((code) => (
                <SelectItem key={code} value={code}>
                  {label("status", code)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label>{t("filters.returns")}</Label>
          <Select
            value={returnFilter}
            onValueChange={(value) => {
              setReturnFilter(value ?? "all");
              setOffset(0);
            }}
            items={[
              { value: "all", label: t("filters.all") },
              ...RETURN_STATUSES.map((code) => ({
                value: code,
                label: label("status", code),
              })),
            ]}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("filters.all")}</SelectItem>
              {RETURN_STATUSES.map((code) => (
                <SelectItem key={code} value={code}>
                  {label("status", code)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label>{t("filters.store")}</Label>
          <Select
            value={storeFilter}
            onValueChange={(value) => {
              setStoreFilter(value ?? "all");
              setOffset(0);
            }}
            items={[{ value: "all", label: t("filters.allStores") }, ...stores]}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("filters.allStores")}</SelectItem>
              {stores.map((store) => (
                <SelectItem key={store.value} value={store.value}>
                  {store.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {loading ? <LoadingState label={t("loading")} /> : null}
      {error ? <ErrorState error={error} /> : null}

      {!loading && orders.length === 0 ? (
        <EmptyState title={t("empty")} />
      ) : null}

      {orders.length > 0 ? (
        <>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">
                    <Checkbox
                      aria-label={t("selectAll")}
                      checked={
                        fulfillable.length > 0 &&
                        fulfillable.every((order) => selected.has(order.id))
                      }
                      onCheckedChange={(checked) =>
                        setSelected(
                          checked
                            ? new Set(fulfillable.map((order) => order.id))
                            : new Set(),
                        )
                      }
                    />
                  </TableHead>
                  <TableHead>{t("table.order")}</TableHead>
                  <TableHead>{t("table.customer")}</TableHead>
                  <TableHead>{t("table.orderStatus")}</TableHead>
                  <TableHead>{t("table.payment")}</TableHead>
                  <TableHead>{t("table.fulfillment")}</TableHead>
                  <TableHead>{t("table.returns")}</TableHead>
                  <TableHead className="text-right">
                    {t("table.total")}
                  </TableHead>
                  <TableHead>{t("table.created")}</TableHead>
                  <TableHead className="w-10">
                    <span className="sr-only">{t("table.actions")}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {orders.map((order) => (
                  <TableRow key={order.id}>
                    <TableCell>
                      <Checkbox
                        aria-label={t("selectOrder", {
                          order: orderDisplayLabel(
                            order.orderNumber,
                            order.shopifyOrderId,
                          ),
                        })}
                        disabled={
                          !fulfillable.some((entry) => entry.id === order.id)
                        }
                        checked={selected.has(order.id)}
                        onCheckedChange={(checked) =>
                          setSelected((previous) => {
                            const next = new Set(previous);
                            if (checked) next.add(order.id);
                            else next.delete(order.id);
                            return next;
                          })
                        }
                      />
                    </TableCell>
                    <TableCell className="font-medium">
                      <button
                        type="button"
                        className="text-left underline-offset-4 hover:underline"
                        onClick={() => setDetailId(order.id)}
                      >
                        {orderDisplayLabel(
                          order.orderNumber,
                          order.shopifyOrderId,
                        )}
                      </button>
                      <span className="ml-2 text-xs text-muted-foreground">
                        {order.storeName ??
                          storeNames.get(order.storeId) ??
                          "—"}
                      </span>
                      {order.hasException ? (
                        <span className="ml-2 text-xs text-destructive">
                          {order.exceptionReason
                            ? label("exception", order.exceptionReason)
                            : t("exception")}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell>{order.customerEmail ?? "—"}</TableCell>
                    <TableCell>
                      <Badge variant="outline">
                        {label("status", order.orderStatus)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {label("status", order.paymentStatus)}
                    </TableCell>
                    <TableCell>
                      {order.fulfillmentStatus
                        ? label("status", order.fulfillmentStatus)
                        : t("unfulfilled")}
                    </TableCell>
                    <TableCell>
                      {order.returnStatus
                        ? label("status", order.returnStatus)
                        : "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      {money(order.totalPrice, order.currency)}
                      {order.presentmentCurrency ? (
                        <span className="block text-xs text-muted-foreground">
                          {money(
                            order.presentmentTotal,
                            order.presentmentCurrency,
                          )}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      {order.shopifyCreatedAt
                        ? format.dateTime(order.shopifyCreatedAt)
                        : "—"}
                    </TableCell>
                    <TableCell>
                      {canWrite ? (
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            className="flex size-6 items-center justify-center text-muted-foreground hover:text-foreground"
                            aria-label={t("table.actions")}
                          >
                            <MoreHorizontal className="size-4" aria-hidden />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem
                              onSelect={() => setDetailId(order.id)}
                            >
                              {t("menu.view")}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            {order.orderStatus === "ARCHIVED" ? (
                              <DropdownMenuItem
                                onSelect={() => openAction("unarchive", order)}
                              >
                                {t("menu.unarchive")}
                              </DropdownMenuItem>
                            ) : (
                              <DropdownMenuItem
                                onSelect={() => openAction("archive", order)}
                              >
                                {t("menu.archive")}
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuItem
                              onSelect={() => openAction("markPaid", order)}
                            >
                              {t("menu.markPaid")}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onSelect={() => openAction("hold", order)}
                            >
                              {t("menu.hold")}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onSelect={() => openAction("release", order)}
                            >
                              {t("menu.release")}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              onSelect={() => openAction("cancel", order)}
                            >
                              {t("menu.cancel")}
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {pageInfo ? (
            <PaginationBar
              pageInfo={pageInfo}
              limit={PAGE_SIZE}
              onOffsetChange={setOffset}
            />
          ) : null}
        </>
      ) : null}

      <div className="grid gap-3 rounded-md border p-4 md:grid-cols-4">
        <div className="flex flex-col gap-1">
          <Label htmlFor="tracking-company">{t("tracking.company")}</Label>
          <Input
            id="tracking-company"
            value={tracking.company}
            onChange={(event) =>
              setTracking((previous) => ({
                ...previous,
                company: event.target.value,
              }))
            }
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="tracking-number">{t("tracking.number")}</Label>
          <Input
            id="tracking-number"
            value={tracking.number}
            onChange={(event) =>
              setTracking((previous) => ({
                ...previous,
                number: event.target.value,
              }))
            }
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="tracking-url">{t("tracking.url")}</Label>
          <Input
            id="tracking-url"
            value={tracking.url}
            onChange={(event) =>
              setTracking((previous) => ({
                ...previous,
                url: event.target.value,
              }))
            }
          />
        </div>
        <div className="flex items-end">
          <Button disabled={selected.size === 0} onClick={runBulkFulfill}>
            <Package className="mr-2 size-4" aria-hidden />
            {t("fulfillSelected", { count: selected.size })}
          </Button>
        </div>
      </div>

      {submitError ? (
        <p role="alert" className="text-sm text-destructive">
          {submitError}
        </p>
      ) : null}

      <OrderDetailDialog
        orderId={detailId}
        open={detailId !== null}
        onOpenChange={(open) => {
          if (!open) setDetailId(null);
        }}
        canWrite={canWrite}
        onAction={(nextAction, order) => openAction(nextAction, order)}
        onChanged={() => refetch()}
      />

      <OrderActionDialog
        action={action}
        target={actionTarget}
        open={action !== null}
        onOpenChange={(open) => {
          if (!open) {
            setAction(null);
            setActionTarget(null);
          }
        }}
        onDone={() => {
          refetch();
        }}
      />
    </section>
  );
}
