"use client";

/**
 * One order's admin detail.
 *
 * A live read, refreshed by the commerce live channel, so the dialog always
 * shows what the store reports rather than a mirror row. The sections render
 * from the shared view model (`orderDetailModel`), and actions are buttons that
 * ask the panel to open its confirmation dialog; writes never happen here.
 */

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  SHOPTIFY_ORDER_DETAIL_QUERY,
  SHOPTIFY_ORDER_FULFILL_MUTATION,
} from "@/lib/mes/queries/shoptify";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import {
  type OrderAction,
  type OrderActionTarget,
  type OrderDetailLike,
  orderDetailModel,
} from "./order-view-model";
import { useCodeLabel, useMoneyFormatter } from "./shoptify-format";

interface MoneyAddress {
  name?: string | null;
  address1?: string | null;
  address2?: string | null;
  city?: string | null;
  province?: string | null;
  country?: string | null;
  zip?: string | null;
  phone?: string | null;
}

interface OrderDetail extends OrderDetailLike {
  shopifyOrderId: string;
  shopifyCreatedAt: string | null;
  shippingAddress: MoneyAddress | null;
  billingAddress: MoneyAddress | null;
}

function addressLine(address: MoneyAddress | null): string {
  if (!address) return "—";
  return [
    address.name,
    address.address1,
    address.address2,
    address.city,
    address.province,
    address.country,
    address.zip,
    address.phone,
  ]
    .filter(Boolean)
    .join(", ");
}

export function OrderDetailDialog({
  orderId,
  open,
  onOpenChange,
  canWrite,
  onAction,
  onChanged,
}: {
  orderId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canWrite: boolean;
  onAction: (action: OrderAction, target: OrderActionTarget) => void;
  onChanged: () => void;
}) {
  const t = useTranslations("shoptify.orders.detail");
  const label = useCodeLabel();
  const money = useMoneyFormatter();
  const format = useMesFormat();
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [tracking, setTracking] = useState({
    company: "",
    number: "",
    url: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const {
    data,
    loading,
    error: loadError,
    refetch,
  } = useApiQuery<{
    shoptifyOrderDetail: OrderDetail;
  }>(
    SHOPTIFY_ORDER_DETAIL_QUERY,
    { orderId: orderId ?? "" },
    { liveArea: "shoptify", enabled: Boolean(orderId) && open },
  );

  const order = data?.shoptifyOrderDetail ?? null;
  const model = useMemo(
    () => (order ? orderDetailModel(order, canWrite) : null),
    [order, canWrite],
  );

  const selectedLines = (model?.fulfilLines ?? [])
    .map((line) => ({
      lineItemId: line.id,
      quantity: quantities[line.id] ?? 0,
    }))
    .filter((line) => line.quantity > 0);

  async function runFulfil() {
    if (!order || selectedLines.length === 0) return;
    if (!tracking.company.trim() || !tracking.number.trim()) {
      setError(t("fulfil.trackingRequired"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await graphqlRequest(SHOPTIFY_ORDER_FULFILL_MUTATION, {
        variables: {
          input: {
            storeId: order.storeId,
            orderId: order.id,
            items: selectedLines,
            trackingCompany: tracking.company.trim(),
            trackingNumber: tracking.number.trim(),
            trackingUrl: tracking.url.trim() || null,
          },
        },
      });
      setQuantities({});
      setTracking({ company: "", number: "", url: "" });
      await refetch();
      onChanged();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const target = order
    ? {
        id: order.id,
        storeId: order.storeId,
        orderNumber: order.orderNumber,
      }
    : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>
            {t("title", { order: model?.title ?? orderId ?? "" })}
          </DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>

        {loading ? (
          <p className="text-sm text-muted-foreground">{t("loading")}</p>
        ) : null}
        {loadError ? (
          <p role="alert" className="text-sm text-destructive">
            {loadError.message}
          </p>
        ) : null}

        {order && model && target ? (
          <div className="flex flex-col gap-5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline">
                {label("status", model.badges.orderStatus)}
              </Badge>
              <Badge variant="secondary">
                {label("status", model.badges.paymentStatus)}
              </Badge>
              <Badge variant="secondary">
                {label("status", model.badges.fulfillmentStatus)}
              </Badge>
              {model.badges.returnStatus ? (
                <Badge variant="warning">
                  {label("status", model.badges.returnStatus)}
                </Badge>
              ) : null}
              {model.badges.risk ? (
                <Badge variant="destructive">
                  {t("risk", {
                    recommendation: label("risk", model.badges.risk),
                  })}
                </Badge>
              ) : null}
            </div>

            {canWrite ? (
              <div className="flex flex-wrap gap-2">
                {model.actions.unarchive ? (
                  <Button
                    variant="outline"
                    onClick={() => onAction("unarchive", target)}
                  >
                    {t("actions.unarchive")}
                  </Button>
                ) : null}
                {model.actions.archive ? (
                  <Button
                    variant="outline"
                    onClick={() => onAction("archive", target)}
                  >
                    {t("actions.archive")}
                  </Button>
                ) : null}
                {model.actions.markPaid ? (
                  <Button
                    variant="outline"
                    onClick={() => onAction("markPaid", target)}
                  >
                    {t("actions.markPaid")}
                  </Button>
                ) : null}
                {model.actions.hold ? (
                  <Button
                    variant="outline"
                    onClick={() => onAction("hold", target)}
                  >
                    {t("actions.hold")}
                  </Button>
                ) : null}
                {model.actions.release ? (
                  <Button
                    variant="outline"
                    onClick={() => onAction("release", target)}
                  >
                    {t("actions.release")}
                  </Button>
                ) : null}
                {model.actions.cancel ? (
                  <Button
                    variant="destructive"
                    onClick={() => onAction("cancel", target)}
                  >
                    {t("actions.cancel")}
                  </Button>
                ) : null}
              </div>
            ) : null}

            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold">{t("money.title")}</h3>
              <Table>
                <TableBody>
                  {model.money.map((row) => (
                    <TableRow key={row.key}>
                      <TableCell className="text-muted-foreground">
                        {{
                          subtotal: t("money.subtotal"),
                          discount: t("money.discount"),
                          shipping: t("money.shipping"),
                          tax: t("money.tax"),
                          total: t("money.total"),
                          refunded: t("money.refunded"),
                          outstanding: t("money.outstanding"),
                        }[row.key] ?? row.key}
                      </TableCell>
                      <TableCell className="text-right font-medium">
                        {money(row.amount, order.currency)}
                      </TableCell>
                    </TableRow>
                  ))}
                  {model.presentment ? (
                    <TableRow>
                      <TableCell className="text-muted-foreground">
                        {t("money.presentment", {
                          currency: model.presentment.currency,
                        })}
                      </TableCell>
                      <TableCell className="text-right font-medium">
                        {money(
                          model.presentment.amount,
                          model.presentment.currency,
                        )}
                      </TableCell>
                    </TableRow>
                  ) : null}
                </TableBody>
              </Table>
            </section>

            <section className="grid gap-3 md:grid-cols-2">
              <div className="flex flex-col gap-1 text-sm">
                <h3 className="font-semibold">{t("customer.title")}</h3>
                <p>{model.customer.name ?? "—"}</p>
                <p className="text-muted-foreground">
                  {model.customer.email ?? "—"}
                </p>
                <p className="text-muted-foreground">
                  {model.customer.phone ?? "—"}
                </p>
                {model.customer.tags.length > 0 ? (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {model.customer.tags.map((tag) => (
                      <Badge key={tag} variant="outline">
                        {tag}
                      </Badge>
                    ))}
                  </div>
                ) : null}
                {model.customer.note ? (
                  <p className="mt-1 text-muted-foreground">
                    {model.customer.note}
                  </p>
                ) : null}
              </div>
              <div className="flex flex-col gap-1 text-sm">
                <h3 className="font-semibold">{t("addresses.title")}</h3>
                <p>
                  <span className="text-muted-foreground">
                    {t("addresses.shipping")}:
                  </span>{" "}
                  {addressLine(order.shippingAddress)}
                </p>
                <p>
                  <span className="text-muted-foreground">
                    {t("addresses.billing")}:
                  </span>{" "}
                  {addressLine(order.billingAddress)}
                </p>
              </div>
            </section>

            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold">{t("lineItems.title")}</h3>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("lineItems.item")}</TableHead>
                    <TableHead>{t("lineItems.sku")}</TableHead>
                    <TableHead className="text-right">
                      {t("lineItems.quantity")}
                    </TableHead>
                    <TableHead className="text-right">
                      {t("lineItems.unitPrice")}
                    </TableHead>
                    <TableHead className="text-right">
                      {t("lineItems.total")}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {model.lineItems.map((line) => (
                    <TableRow key={line.id}>
                      <TableCell>{line.title}</TableCell>
                      <TableCell>{line.sku ?? "—"}</TableCell>
                      <TableCell className="text-right">
                        {line.quantity}
                      </TableCell>
                      <TableCell className="text-right">
                        {money(line.originalUnitPrice, line.currency)}
                      </TableCell>
                      <TableCell className="text-right">
                        {money(line.discountedTotal, line.currency)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </section>

            {canWrite && model.actions.hold ? (
              <section className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold">{t("fulfil.title")}</h3>
                <p className="text-xs text-muted-foreground">
                  {t("fulfil.hint")}
                </p>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("lineItems.item")}</TableHead>
                      <TableHead className="text-right">
                        {t("fulfil.remaining")}
                      </TableHead>
                      <TableHead className="w-28 text-right">
                        {t("fulfil.quantity")}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {model.fulfilLines.map((line) => (
                      <TableRow key={line.id}>
                        <TableCell>
                          {line.productTitle ?? line.sku ?? line.id}
                        </TableCell>
                        <TableCell className="text-right">
                          {line.remainingQuantity}
                        </TableCell>
                        <TableCell className="text-right">
                          <Input
                            aria-label={t("fulfil.quantityFor", {
                              item: line.productTitle ?? line.sku ?? line.id,
                            })}
                            type="number"
                            min={0}
                            max={line.remainingQuantity}
                            value={quantities[line.id] ?? 0}
                            onChange={(event) =>
                              setQuantities((previous) => ({
                                ...previous,
                                [line.id]: Math.min(
                                  Math.max(Number(event.target.value) || 0, 0),
                                  line.remainingQuantity,
                                ),
                              }))
                            }
                          />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <div className="grid gap-2 md:grid-cols-4">
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="detail-tracking-company">
                      {t("fulfil.company")}
                    </Label>
                    <Input
                      id="detail-tracking-company"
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
                    <Label htmlFor="detail-tracking-number">
                      {t("fulfil.number")}
                    </Label>
                    <Input
                      id="detail-tracking-number"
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
                    <Label htmlFor="detail-tracking-url">
                      {t("fulfil.url")}
                    </Label>
                    <Input
                      id="detail-tracking-url"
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
                    <Button
                      disabled={busy || selectedLines.length === 0}
                      onClick={runFulfil}
                    >
                      {t("fulfil.submit", { count: selectedLines.length })}
                    </Button>
                  </div>
                </div>
                {error ? (
                  <p role="alert" className="text-sm text-destructive">
                    {error}
                  </p>
                ) : null}
              </section>
            ) : null}

            <section className="grid gap-4 md:grid-cols-2">
              <div className="flex flex-col gap-1 text-sm">
                <h3 className="font-semibold">{t("history.fulfillments")}</h3>
                {model.history.fulfillments.length === 0 ? (
                  <p className="text-muted-foreground">{t("history.none")}</p>
                ) : (
                  model.history.fulfillments.map((entry) => (
                    <p key={entry.id} className="text-muted-foreground">
                      {entry.text}
                    </p>
                  ))
                )}
              </div>
              <div className="flex flex-col gap-1 text-sm">
                <h3 className="font-semibold">{t("history.refunds")}</h3>
                {model.history.refunds.length === 0 ? (
                  <p className="text-muted-foreground">{t("history.none")}</p>
                ) : (
                  model.history.refunds.map((entry) => (
                    <p key={entry.id} className="text-muted-foreground">
                      {entry.text}
                    </p>
                  ))
                )}
              </div>
              <div className="flex flex-col gap-1 text-sm">
                <h3 className="font-semibold">{t("history.returns")}</h3>
                {model.history.returns.length === 0 ? (
                  <p className="text-muted-foreground">{t("history.none")}</p>
                ) : (
                  model.history.returns.map((entry) => (
                    <p key={entry.id} className="text-muted-foreground">
                      {entry.text}
                    </p>
                  ))
                )}
              </div>
              <div className="flex flex-col gap-1 text-sm">
                <h3 className="font-semibold">{t("history.timeline")}</h3>
                {model.history.timeline.length === 0 ? (
                  <p className="text-muted-foreground">{t("history.none")}</p>
                ) : (
                  model.history.timeline.map((entry) => (
                    <p key={entry.id} className="text-muted-foreground">
                      {entry.text}
                    </p>
                  ))
                )}
              </div>
            </section>

            {order.shopifyCreatedAt ? (
              <p className="text-xs text-muted-foreground">
                {format.dateTime(order.shopifyCreatedAt)}
              </p>
            ) : null}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
