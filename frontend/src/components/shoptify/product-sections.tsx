"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "@/components/shared/query-states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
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
import {
  SHOPTIFY_COLLECTION_DUPLICATE_MUTATION,
  SHOPTIFY_COLLECTIONS_QUERY,
  SHOPTIFY_GIFT_CARDS_QUERY,
  SHOPTIFY_INVENTORY_GRID_QUERY,
  SHOPTIFY_LOCATIONS_QUERY,
  SHOPTIFY_PURCHASE_ORDERS_QUERY,
  SHOPTIFY_TRANSFER_CANCEL_MUTATION,
  SHOPTIFY_TRANSFER_DUPLICATE_MUTATION,
  SHOPTIFY_TRANSFER_READY_MUTATION,
  SHOPTIFY_TRANSFER_SHIP_MUTATION,
  SHOPTIFY_TRANSFERS_QUERY,
} from "@/lib/mes/queries/shoptify";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import {
  type CollectionDetail,
  CollectionEditorDialog,
  DeleteCollectionDialog,
} from "./collection-dialogs";
import {
  GiftCardDialog,
  type GiftCardRow,
  IssueGiftCardDialog,
} from "./gift-card-dialogs";
import {
  InventoryAdjustDialog,
  InventoryItemDialog,
  type InventoryRow,
} from "./inventory-dialogs";
import {
  collectionSourceView,
  isTransferScopeError,
  receivableShipments,
  transferCanShip,
  transferIsDraft,
} from "./products-view-model";
import { PurchaseOrderDialog } from "./purchase-order-dialog";
import { useCodeLabel, useMoneyFormatter } from "./shoptify-format";
import { InlineError, SurfaceHeader, SurfacePager } from "./surface-kit";
import {
  DeleteTransferDialog,
  ReceiveTransferDialog,
  type TransferDetail,
  TransferEditorDialog,
} from "./transfer-dialogs";

const PAGE_SIZE = 25;

function usePaging() {
  const [cursor, setCursor] = useState<string | null>(null);
  const [stack, setStack] = useState<(string | null)[]>([]);
  return {
    cursor,
    stack,
    reset: () => {
      setCursor(null);
      setStack([]);
    },
    next: (endCursor: string | null) => {
      setStack((previous) => [...previous, cursor]);
      setCursor(endCursor);
    },
    previous: () => {
      setStack((previous) => {
        const copy = [...previous];
        setCursor(copy.pop() ?? null);
        return copy;
      });
    },
  };
}

/* ------------------------------------------------------------------ */
/* Collections                                                         */
/* ------------------------------------------------------------------ */

interface CollectionRow extends CollectionDetail {
  updatedAt: string | null;
}

export function CollectionsPanel({
  storeId,
  canWrite,
}: {
  storeId: string;
  canWrite: boolean;
}) {
  const t = useTranslations("shoptify.collections");
  const paging = usePaging();
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<CollectionDetail | "new" | null>(null);
  const [deleting, setDeleting] = useState<{
    id: string;
    title: string;
  } | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  const { data, loading, error, refetch } = useApiQuery<{
    shoptifyCollections: {
      nodes: CollectionRow[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  }>(
    SHOPTIFY_COLLECTIONS_QUERY,
    {
      storeId,
      first: PAGE_SIZE,
      after: paging.cursor,
      search: search.trim() === "" ? undefined : search.trim(),
    },
    { enabled: storeId !== "", liveArea: "shoptify" },
  );

  const connection = data?.shoptifyCollections;
  const collections = connection?.nodes ?? [];

  async function duplicate(collection: CollectionRow) {
    setActionError(null);
    try {
      await graphqlRequest(SHOPTIFY_COLLECTION_DUPLICATE_MUTATION, {
        variables: {
          storeId,
          id: collection.id,
          newTitle: `${collection.title} (copy)`,
        },
      });
      refetch();
    } catch (cause) {
      setActionError(cause);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <SurfaceHeader title={t("title")} description={t("description")} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="collection-search">{t("search")}</Label>
          <Input
            id="collection-search"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              paging.reset();
            }}
          />
        </div>
        {canWrite ? (
          <Button onClick={() => setEditing("new")}>{t("create")}</Button>
        ) : null}
      </div>
      <InlineError error={actionError} />
      {loading && collections.length === 0 ? <LoadingState /> : null}
      {error ? <ErrorState error={error} /> : null}
      {!loading && !error && collections.length === 0 ? (
        <EmptyState title={t("empty")} description={t("emptyHint")} />
      ) : null}

      {collections.length > 0 ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("table.title")}</TableHead>
              <TableHead>{t("table.handle")}</TableHead>
              <TableHead>{t("table.source")}</TableHead>
              <TableHead className="text-right">
                {t("table.products")}
              </TableHead>
              {canWrite ? <TableHead /> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {collections.map((collection) => {
              const source = collectionSourceView(collection);
              const unsupported = Math.max(
                source.conditionCount -
                  (collection.sources?.[0]?.conditions.length ?? 0),
                0,
              );
              return (
                <TableRow key={collection.id}>
                  <TableCell className="font-medium">
                    {collection.title}
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {collection.handle}
                  </TableCell>
                  <TableCell className="text-sm">
                    {source.kind === "AUTOMATED"
                      ? t("source.automated", {
                          count: source.conditionCount,
                          match: t(`match.${source.matchType}` as never),
                        })
                      : t("source.manual", { count: source.productCount })}
                    {unsupported > 0
                      ? ` · ${t("source.partial", { count: unsupported })}`
                      : ""}
                  </TableCell>
                  <TableCell className="text-right">
                    {collection.productCount}
                  </TableCell>
                  {canWrite ? (
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setEditing(collection)}
                        >
                          {t("edit")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => duplicate(collection)}
                        >
                          {t("duplicate")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setDeleting({
                              id: collection.id,
                              title: collection.title,
                            })
                          }
                        >
                          {t("delete")}
                        </Button>
                      </div>
                    </TableCell>
                  ) : null}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      ) : null}

      <SurfacePager
        hasNextPage={connection?.pageInfo.hasNextPage ?? false}
        canPrevious={paging.stack.length > 0}
        loading={loading}
        onNext={() => paging.next(connection?.pageInfo.endCursor ?? null)}
        onPrevious={paging.previous}
      />

      {editing ? (
        <CollectionEditorDialog
          storeId={storeId}
          collection={editing === "new" ? null : editing}
          onOpenChange={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refetch();
          }}
        />
      ) : null}
      {deleting ? (
        <DeleteCollectionDialog
          storeId={storeId}
          collection={deleting}
          onOpenChange={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            refetch();
          }}
        />
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Inventory                                                           */
/* ------------------------------------------------------------------ */

export function InventoryPanel({
  storeId,
  canWrite,
}: {
  storeId: string;
  canWrite: boolean;
}) {
  const t = useTranslations("shoptify.inventory");
  const money = useMoneyFormatter();
  const paging = usePaging();
  const [locationId, setLocationId] = useState("");
  const [search, setSearch] = useState("");
  const [lowStock, setLowStock] = useState(false);
  const [adjusting, setAdjusting] = useState<InventoryRow | null>(null);
  const [editingItem, setEditingItem] = useState<InventoryRow | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  const { data: locationData } = useApiQuery<{
    shoptifyLocations: { id: string; name: string; isActive: boolean }[];
  }>(SHOPTIFY_LOCATIONS_QUERY, { storeId }, { enabled: storeId !== "" });
  const locations = (locationData?.shoptifyLocations ?? []).filter(
    (location) => location.isActive,
  );
  const effectiveLocation = locationId || locations[0]?.id || "";

  const { data, loading, error, refetch } = useApiQuery<{
    shoptifyInventoryGrid: {
      nodes: InventoryRow[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  }>(
    SHOPTIFY_INVENTORY_GRID_QUERY,
    {
      storeId,
      locationId: effectiveLocation,
      search: search.trim() === "" ? undefined : search.trim(),
      lowStock: lowStock ? true : undefined,
      first: PAGE_SIZE,
      after: paging.cursor,
    },
    {
      enabled: storeId !== "" && effectiveLocation !== "",
      liveArea: "shoptify",
    },
  );

  const connection = data?.shoptifyInventoryGrid;
  const rows = connection?.nodes ?? [];

  return (
    <div className="flex flex-col gap-4">
      <SurfaceHeader title={t("title")} description={t("description")} />
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="inventory-location">{t("location")}</Label>
          <Select
            value={effectiveLocation}
            onValueChange={(next) => {
              setLocationId(String(next));
              paging.reset();
            }}
            items={locations.map((location) => ({
              value: location.id,
              label: location.name,
            }))}
          >
            <SelectTrigger id="inventory-location" className="w-56">
              <SelectValue placeholder={t("chooseLocation")} />
            </SelectTrigger>
            <SelectContent>
              {locations.map((location) => (
                <SelectItem key={location.id} value={location.id}>
                  {location.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="inventory-search">{t("search")}</Label>
          <Input
            id="inventory-search"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              paging.reset();
            }}
          />
        </div>
        <label className="flex h-9 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={lowStock}
            onChange={(event) => {
              setLowStock(event.target.checked);
              paging.reset();
            }}
          />
          {t("lowStock")}
        </label>
      </div>

      <InlineError error={actionError} />
      {loading && rows.length === 0 ? <LoadingState /> : null}
      {error ? <ErrorState error={error} /> : null}
      {!loading && !error && rows.length === 0 ? (
        <EmptyState title={t("empty")} description={t("emptyHint")} />
      ) : null}

      {rows.length > 0 ? (
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("table.variant")}</TableHead>
                <TableHead className="text-right">
                  {t("table.unavailable")}
                </TableHead>
                <TableHead className="text-right">
                  {t("table.committed")}
                </TableHead>
                <TableHead className="text-right">
                  {t("table.available")}
                </TableHead>
                <TableHead className="text-right">
                  {t("table.onHand")}
                </TableHead>
                <TableHead className="text-right">
                  {t("table.incoming")}
                </TableHead>
                <TableHead className="text-right">{t("cost")}</TableHead>
                <TableHead>{t("tracked")}</TableHead>
                {canWrite ? <TableHead /> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.variantId}>
                  <TableCell>
                    <p className="font-medium">{row.productTitle}</p>
                    <p className="font-mono text-xs text-muted-foreground">
                      {row.sku ?? "—"}
                    </p>
                  </TableCell>
                  <TableCell className="text-right">
                    {row.unavailable}
                  </TableCell>
                  <TableCell className="text-right">{row.committed}</TableCell>
                  <TableCell className="text-right">{row.available}</TableCell>
                  <TableCell className="text-right">{row.onHand}</TableCell>
                  <TableCell className="text-right">{row.incoming}</TableCell>
                  <TableCell className="text-right">
                    {row.unitCost === null ? "—" : money(row.unitCost)}
                  </TableCell>
                  <TableCell>
                    <Badge variant={row.tracked ? "outline" : "secondary"}>
                      {row.tracked ? t("trackedYes") : t("trackedNo")}
                    </Badge>
                  </TableCell>
                  {canWrite ? (
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setActionError(null);
                            setAdjusting(row);
                          }}
                        >
                          {t("adjust")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setActionError(null);
                            setEditingItem(row);
                          }}
                        >
                          {t("editItem")}
                        </Button>
                      </div>
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}

      <SurfacePager
        hasNextPage={connection?.pageInfo.hasNextPage ?? false}
        canPrevious={paging.stack.length > 0}
        loading={loading}
        onNext={() => paging.next(connection?.pageInfo.endCursor ?? null)}
        onPrevious={paging.previous}
      />

      {adjusting ? (
        <InventoryAdjustDialog
          storeId={storeId}
          locationId={effectiveLocation}
          row={adjusting}
          onOpenChange={() => setAdjusting(null)}
          onAdjusted={() => {
            setAdjusting(null);
            refetch();
          }}
        />
      ) : null}
      {editingItem ? (
        <InventoryItemDialog
          storeId={storeId}
          row={editingItem}
          onOpenChange={() => setEditingItem(null)}
          onSaved={() => {
            setEditingItem(null);
            refetch();
          }}
        />
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Purchase orders                                                     */
/* ------------------------------------------------------------------ */

interface PurchaseOrderRow {
  id: string;
  name: string;
  status: string;
  currency: string;
  orderedAt: string | null;
  createdAt: string | null;
  originName: string | null;
  destinationName: string | null;
  lineItems: { id: string; title: string; totalQuantity: number }[];
  transfers: { id: string; name: string; status: string }[];
}

export function PurchaseOrdersPanel({ storeId }: { storeId: string }) {
  const t = useTranslations("shoptify.purchaseOrders");
  const label = useCodeLabel();
  const paging = usePaging();
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<PurchaseOrderRow | null>(null);

  const { data, loading, error } = useApiQuery<{
    shoptifyPurchaseOrders: {
      nodes: PurchaseOrderRow[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  }>(
    SHOPTIFY_PURCHASE_ORDERS_QUERY,
    {
      storeId,
      first: PAGE_SIZE,
      after: paging.cursor,
      search: search.trim() === "" ? undefined : search.trim(),
    },
    { enabled: storeId !== "", liveArea: "shoptify" },
  );

  const connection = data?.shoptifyPurchaseOrders;
  const orders = connection?.nodes ?? [];

  return (
    <div className="flex flex-col gap-4">
      <SurfaceHeader title={t("title")} description={t("description")} />
      <Alert>
        <AlertTitle>{t("readOnlyTitle")}</AlertTitle>
        <AlertDescription>{t("readOnly")}</AlertDescription>
      </Alert>
      <div className="flex flex-col gap-1">
        <Label htmlFor="po-search">{t("search")}</Label>
        <Input
          id="po-search"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            paging.reset();
          }}
        />
      </div>
      {loading && orders.length === 0 ? <LoadingState /> : null}
      {error ? <ErrorState error={error} /> : null}
      {!loading && !error && orders.length === 0 ? (
        <EmptyState title={t("empty")} description={t("emptyHint")} />
      ) : null}
      {orders.length > 0 ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("table.name")}</TableHead>
              <TableHead>{t("table.status")}</TableHead>
              <TableHead>{t("table.origin")}</TableHead>
              <TableHead>{t("table.destination")}</TableHead>
              <TableHead>{t("orderedAt")}</TableHead>
              <TableHead className="text-right">{t("table.items")}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {orders.map((order) => (
              <TableRow key={order.id}>
                <TableCell className="font-medium">{order.name}</TableCell>
                <TableCell>
                  <Badge variant="outline">
                    {label("status", order.status)}
                  </Badge>
                </TableCell>
                <TableCell>{order.originName ?? "—"}</TableCell>
                <TableCell>{order.destinationName ?? "—"}</TableCell>
                <TableCell>{order.orderedAt ?? "—"}</TableCell>
                <TableCell className="text-right">
                  {order.lineItems.length}
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setSelected(order)}
                  >
                    {t("open")}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : null}
      <SurfacePager
        hasNextPage={connection?.pageInfo.hasNextPage ?? false}
        canPrevious={paging.stack.length > 0}
        loading={loading}
        onNext={() => paging.next(connection?.pageInfo.endCursor ?? null)}
        onPrevious={paging.previous}
      />
      {selected ? (
        <PurchaseOrderDialog
          order={selected}
          onOpenChange={() => setSelected(null)}
        />
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Transfers                                                           */
/* ------------------------------------------------------------------ */

interface TransferRow extends TransferDetail {}

export function TransfersPanel({
  storeId,
  canWrite,
}: {
  storeId: string;
  canWrite: boolean;
}) {
  const t = useTranslations("shoptify.transfers");
  const label = useCodeLabel();
  const paging = usePaging();
  const [editing, setEditing] = useState<TransferDetail | "new" | null>(null);
  const [receiving, setReceiving] = useState<TransferDetail | null>(null);
  const [deleting, setDeleting] = useState<TransferDetail | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [scopeMissing, setScopeMissing] = useState(false);

  const { data, loading, error, refetch } = useApiQuery<{
    shoptifyTransfers: {
      nodes: TransferRow[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  }>(
    SHOPTIFY_TRANSFERS_QUERY,
    { storeId, first: PAGE_SIZE, after: paging.cursor },
    { enabled: storeId !== "", liveArea: "shoptify" },
  );

  const connection = data?.shoptifyTransfers;
  const transfers = connection?.nodes ?? [];
  const denied =
    scopeMissing ||
    isTransferScopeError((error as Error | null)?.message) ||
    isTransferScopeError((actionError as Error | null)?.message);

  async function run(
    document: string,
    variables: Record<string, unknown>,
  ): Promise<void> {
    setActionError(null);
    try {
      await graphqlRequest(document, { variables });
      refetch();
    } catch (cause) {
      if (isTransferScopeError((cause as Error).message)) {
        setScopeMissing(true);
      }
      setActionError(cause);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <SurfaceHeader title={t("title")} description={t("description")} />
      {denied ? (
        <Alert variant="destructive">
          <AlertTitle>{t("scope.title")}</AlertTitle>
          <AlertDescription>{t("scope.description")}</AlertDescription>
        </Alert>
      ) : null}
      {canWrite && !denied ? (
        <div className="flex justify-end">
          <Button onClick={() => setEditing("new")}>{t("create")}</Button>
        </div>
      ) : null}
      <InlineError error={actionError} />
      {loading && transfers.length === 0 ? <LoadingState /> : null}
      {error && !denied ? <ErrorState error={error} /> : null}
      {!loading && !error && transfers.length === 0 ? (
        <EmptyState title={t("empty")} description={t("emptyHint")} />
      ) : null}

      {transfers.length > 0 ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("table.name")}</TableHead>
              <TableHead>{t("table.status")}</TableHead>
              <TableHead>{t("table.origin")}</TableHead>
              <TableHead>{t("table.destination")}</TableHead>
              <TableHead className="text-right">{t("table.items")}</TableHead>
              <TableHead className="text-right">
                {t("table.quantity")}
              </TableHead>
              {canWrite && !denied ? <TableHead /> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {transfers.map((transfer) => {
              const draft = transferIsDraft(transfer.status);
              const receivable = receivableShipments(transfer);
              return (
                <TableRow key={transfer.id}>
                  <TableCell>
                    <p className="font-medium">{transfer.name}</p>
                    {transfer.referenceName ? (
                      <p className="text-xs text-muted-foreground">
                        {transfer.referenceName}
                      </p>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">
                      {label("status", transfer.status)}
                    </Badge>
                  </TableCell>
                  <TableCell>{transfer.originName ?? "—"}</TableCell>
                  <TableCell>{transfer.destinationName ?? "—"}</TableCell>
                  <TableCell className="text-right">
                    {transfer.lineItems.length}
                  </TableCell>
                  <TableCell className="text-right">
                    {transfer.receivedQuantity}/{transfer.totalQuantity}
                  </TableCell>
                  {canWrite && !denied ? (
                    <TableCell className="text-right">
                      <div className="flex flex-wrap justify-end gap-1">
                        {draft ? (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setEditing(transfer)}
                            >
                              {t("edit")}
                            </Button>
                            <Button
                              size="sm"
                              onClick={() =>
                                run(SHOPTIFY_TRANSFER_READY_MUTATION, {
                                  storeId,
                                  id: transfer.id,
                                })
                              }
                            >
                              {t("ready")}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                run(SHOPTIFY_TRANSFER_CANCEL_MUTATION, {
                                  storeId,
                                  id: transfer.id,
                                })
                              }
                            >
                              {t("cancel")}
                            </Button>
                          </>
                        ) : null}
                        {transferCanShip(transfer) ? (
                          <Button
                            size="sm"
                            onClick={() =>
                              run(SHOPTIFY_TRANSFER_SHIP_MUTATION, {
                                storeId,
                                id: transfer.id,
                              })
                            }
                          >
                            {t("ship")}
                          </Button>
                        ) : null}
                        {receivable.length > 0 ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setReceiving(transfer)}
                          >
                            {t("receive.action")}
                          </Button>
                        ) : null}
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            run(SHOPTIFY_TRANSFER_DUPLICATE_MUTATION, {
                              storeId,
                              id: transfer.id,
                            })
                          }
                        >
                          {t("duplicate")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={!draft}
                          onClick={() => setDeleting(transfer)}
                        >
                          {t("delete")}
                        </Button>
                      </div>
                    </TableCell>
                  ) : null}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      ) : null}

      <SurfacePager
        hasNextPage={connection?.pageInfo.hasNextPage ?? false}
        canPrevious={paging.stack.length > 0}
        loading={loading}
        onNext={() => paging.next(connection?.pageInfo.endCursor ?? null)}
        onPrevious={paging.previous}
      />

      {editing ? (
        <TransferEditorDialog
          storeId={storeId}
          transfer={editing === "new" ? null : editing}
          onOpenChange={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refetch();
          }}
        />
      ) : null}
      {receiving ? (
        <ReceiveTransferDialog
          storeId={storeId}
          transfer={receiving}
          onOpenChange={() => setReceiving(null)}
          onReceived={() => {
            setReceiving(null);
            refetch();
          }}
        />
      ) : null}
      {deleting ? (
        <DeleteTransferDialog
          storeId={storeId}
          transfer={deleting}
          onOpenChange={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            refetch();
          }}
        />
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Gift cards                                                          */
/* ------------------------------------------------------------------ */

export function GiftCardsPanel({
  storeId,
  canWrite,
}: {
  storeId: string;
  canWrite: boolean;
}) {
  const t = useTranslations("shoptify.giftCards");
  const money = useMoneyFormatter();
  const paging = usePaging();
  const [search, setSearch] = useState("");
  const [issuing, setIssuing] = useState(false);
  const [openCard, setOpenCard] = useState<string | null>(null);

  const { data, loading, error, refetch } = useApiQuery<{
    shoptifyGiftCards: {
      nodes: GiftCardRow[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  }>(
    SHOPTIFY_GIFT_CARDS_QUERY,
    {
      storeId,
      first: PAGE_SIZE,
      after: paging.cursor,
      search: search.trim() === "" ? undefined : search.trim(),
    },
    { enabled: storeId !== "", liveArea: "shoptify" },
  );

  const connection = data?.shoptifyGiftCards;
  const cards = connection?.nodes ?? [];

  return (
    <div className="flex flex-col gap-4">
      <SurfaceHeader title={t("title")} description={t("description")} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="gift-search">{t("search")}</Label>
          <Input
            id="gift-search"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              paging.reset();
            }}
            placeholder={t("searchHint")}
          />
        </div>
        {canWrite ? (
          <Button onClick={() => setIssuing(true)}>{t("issue")}</Button>
        ) : null}
      </div>
      {loading && cards.length === 0 ? <LoadingState /> : null}
      {error ? <ErrorState error={error} /> : null}
      {!loading && !error && cards.length === 0 ? (
        <EmptyState title={t("empty")} description={t("emptyHint")} />
      ) : null}

      {cards.length > 0 ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("table.code")}</TableHead>
              <TableHead>{t("table.customer")}</TableHead>
              <TableHead>{t("note")}</TableHead>
              <TableHead>{t("table.status")}</TableHead>
              <TableHead className="text-right">{t("table.balance")}</TableHead>
              <TableHead className="text-right">{t("table.initial")}</TableHead>
              <TableHead>{t("expiresOn")}</TableHead>
              <TableHead>{t("createdAt")}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {cards.map((card) => (
              <TableRow key={card.id}>
                <TableCell className="font-mono">{card.maskedCode}</TableCell>
                <TableCell>
                  {card.customer?.displayName ?? card.customer?.email ?? "—"}
                </TableCell>
                <TableCell className="max-w-40 truncate">
                  {card.note ?? "—"}
                </TableCell>
                <TableCell>
                  <Badge variant={card.enabled ? "outline" : "secondary"}>
                    {card.enabled
                      ? card.isRedeemable
                        ? t("redeemable")
                        : t("enabled")
                      : t("disabled")}
                  </Badge>
                </TableCell>
                <TableCell className="text-right">
                  {money(card.balance, card.currency)}
                </TableCell>
                <TableCell className="text-right">
                  {money(card.initialValue, card.currency)}
                </TableCell>
                <TableCell>{card.expiresOn ?? "—"}</TableCell>
                <TableCell>{card.createdAt ?? "—"}</TableCell>
                <TableCell className="text-right">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setOpenCard(card.id)}
                  >
                    {t("open")}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : null}

      <SurfacePager
        hasNextPage={connection?.pageInfo.hasNextPage ?? false}
        canPrevious={paging.stack.length > 0}
        loading={loading}
        onNext={() => paging.next(connection?.pageInfo.endCursor ?? null)}
        onPrevious={paging.previous}
      />

      {issuing ? (
        <IssueGiftCardDialog
          storeId={storeId}
          onOpenChange={() => setIssuing(false)}
          onIssued={refetch}
        />
      ) : null}
      {openCard ? (
        <GiftCardDialog
          storeId={storeId}
          cardId={openCard}
          canWrite={canWrite}
          onOpenChange={() => setOpenCard(null)}
          onChanged={refetch}
        />
      ) : null}
    </div>
  );
}
