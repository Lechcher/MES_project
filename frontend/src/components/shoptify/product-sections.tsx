"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "@/components/shared/query-states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
  SHOPTIFY_ADJUST_INVENTORY_MUTATION,
  SHOPTIFY_COLLECTION_CREATE_MUTATION,
  SHOPTIFY_COLLECTION_DELETE_MUTATION,
  SHOPTIFY_COLLECTIONS_QUERY,
  SHOPTIFY_GIFT_CARD_DEACTIVATE_MUTATION,
  SHOPTIFY_GIFT_CARD_ISSUE_MUTATION,
  SHOPTIFY_GIFT_CARDS_QUERY,
  SHOPTIFY_LOCATIONS_QUERY,
  SHOPTIFY_PRODUCTS_QUERY,
  SHOPTIFY_PURCHASE_ORDERS_QUERY,
  SHOPTIFY_TRANSFER_CANCEL_MUTATION,
  SHOPTIFY_TRANSFER_CREATE_MUTATION,
  SHOPTIFY_TRANSFER_READY_MUTATION,
  SHOPTIFY_TRANSFERS_QUERY,
  SHOPTIFY_VARIANT_INVENTORY_QUERY,
} from "@/lib/mes/queries/shoptify";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import { useCodeLabel, useMoneyFormatter } from "./shoptify-format";
import {
  InlineError,
  SurfaceGate,
  SurfaceHeader,
  SurfacePager,
  useSurfaceStore,
} from "./surface-kit";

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

interface Collection {
  id: string;
  title: string;
  handle: string;
  productCount: number;
  updatedAt: string | null;
}

export function CollectionsPanel() {
  const t = useTranslations("shoptify.collections");
  const { stores, storeId, setStoreId, loading, error } = useSurfaceStore();
  const paging = usePaging();
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);

  const {
    data,
    loading: listLoading,
    error: listError,
    refetch,
  } = useApiQuery<{
    shoptifyCollections: {
      nodes: Collection[];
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

  async function remove(id: string) {
    setActionError(null);
    try {
      await graphqlRequest(SHOPTIFY_COLLECTION_DELETE_MUTATION, {
        variables: { storeId, id },
      });
      refetch();
    } catch (cause) {
      setActionError(cause);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <SurfaceHeader title={t("title")} description={t("description")} />
      <SurfaceGate
        stores={stores}
        loading={loading}
        error={error}
        storeId={storeId}
        setStoreId={(id) => {
          setStoreId(id);
          paging.reset();
        }}
      >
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
          <Button onClick={() => setCreating(true)}>{t("create")}</Button>
        </div>
        <InlineError error={actionError} />
        {listLoading && collections.length === 0 ? <LoadingState /> : null}
        {listError ? <ErrorState error={listError} /> : null}
        {!listLoading && !listError && collections.length === 0 ? (
          <EmptyState title={t("empty")} />
        ) : null}
        {collections.length > 0 ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("table.title")}</TableHead>
                <TableHead>{t("table.handle")}</TableHead>
                <TableHead>{t("table.products")}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {collections.map((collection) => (
                <TableRow key={collection.id}>
                  <TableCell>{collection.title}</TableCell>
                  <TableCell className="font-mono text-xs">
                    {collection.handle}
                  </TableCell>
                  <TableCell>{collection.productCount}</TableCell>
                  <TableCell className="text-right">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => remove(collection.id)}
                    >
                      {t("delete")}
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
          loading={listLoading}
          onNext={() => paging.next(connection?.pageInfo.endCursor ?? null)}
          onPrevious={paging.previous}
        />
      </SurfaceGate>
      {creating ? (
        <CreateCollectionDialog
          storeId={storeId}
          onOpenChange={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            refetch();
          }}
        />
      ) : null}
    </div>
  );
}

function CreateCollectionDialog({
  storeId,
  onOpenChange,
  onCreated,
}: {
  storeId: string;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
}) {
  const t = useTranslations("shoptify.collections");
  const [title, setTitle] = useState("");
  const [handle, setHandle] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await graphqlRequest(SHOPTIFY_COLLECTION_CREATE_MUTATION, {
        variables: {
          input: {
            storeId,
            title: title.trim(),
            handle: handle.trim() || null,
            descriptionHtml: description.trim() || null,
          },
        },
      });
      onCreated();
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("createTitle")}</DialogTitle>
          <DialogDescription>{t("createDescription")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="collection-title">{t("table.title")}</Label>
            <Input
              id="collection-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="collection-handle">{t("table.handle")}</Label>
            <Input
              id="collection-handle"
              value={handle}
              onChange={(event) => setHandle(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="collection-description">
              {t("descriptionLabel")}
            </Label>
            <Input
              id="collection-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          <InlineError error={error} />
          <DialogFooter>
            <Button type="submit" disabled={busy || title.trim() === ""}>
              {t("create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface InventoryLevel {
  id: string;
  locationId: string;
  locationName: string;
  available: number;
  incoming: number;
  committed: number;
}

interface ProductOption {
  id: string;
  title: string;
  variants: { id: string; sku: string | null }[];
}

export function InventoryPanel() {
  const t = useTranslations("shoptify.inventory");
  const { stores, storeId, setStoreId, loading, error } = useSurfaceStore();
  const [variantId, setVariantId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [delta, setDelta] = useState("1");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);

  const { data: productData } = useApiQuery<{
    shoptifyProducts: { nodes: ProductOption[] };
  }>(
    SHOPTIFY_PRODUCTS_QUERY,
    { offset: 0, limit: 50 },
    { enabled: storeId !== "", liveArea: "shoptify" },
  );
  const variants = useMemo(
    () =>
      (productData?.shoptifyProducts.nodes ?? []).flatMap((product) =>
        product.variants.map((variant) => ({
          ...variant,
          title: product.title,
        })),
      ),
    [productData],
  );
  const effectiveVariant = variantId || variants[0]?.id || "";

  const { data: locationData } = useApiQuery<{
    shoptifyLocations: { id: string; name: string; isActive: boolean }[];
  }>(SHOPTIFY_LOCATIONS_QUERY, { storeId }, { enabled: storeId !== "" });
  const locations = (locationData?.shoptifyLocations ?? []).filter(
    (location) => location.isActive,
  );
  const effectiveLocation = locationId || locations[0]?.id || "";

  const {
    data: levelData,
    loading: levelLoading,
    error: levelError,
    refetch,
  } = useApiQuery<{
    shoptifyVariantInventory: {
      inventoryItemId: string | null;
      levels: InventoryLevel[];
    };
  }>(
    SHOPTIFY_VARIANT_INVENTORY_QUERY,
    { storeId, variantId: effectiveVariant },
    { enabled: storeId !== "" && effectiveVariant !== "" },
  );

  async function adjust(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setActionError(null);
    try {
      await graphqlRequest(SHOPTIFY_ADJUST_INVENTORY_MUTATION, {
        variables: {
          input: {
            storeId,
            variantId: effectiveVariant,
            locationId: effectiveLocation,
            delta: Number(delta) || 0,
          },
        },
      });
      refetch();
    } catch (cause) {
      setActionError(cause);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <SurfaceHeader title={t("title")} description={t("description")} />
      <SurfaceGate
        stores={stores}
        loading={loading}
        error={error}
        storeId={storeId}
        setStoreId={setStoreId}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor="inventory-variant">{t("variant")}</Label>
            <Select
              value={effectiveVariant}
              onValueChange={(next) => setVariantId(String(next))}
              items={variants.map((variant) => ({
                value: variant.id,
                label: `${variant.title} · ${variant.sku ?? "—"}`,
              }))}
            >
              <SelectTrigger id="inventory-variant">
                <SelectValue placeholder={t("chooseVariant")} />
              </SelectTrigger>
              <SelectContent>
                {variants.map((variant) => (
                  <SelectItem key={variant.id} value={variant.id}>
                    {variant.title} · {variant.sku ?? "—"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="inventory-location">{t("location")}</Label>
            <Select
              value={effectiveLocation}
              onValueChange={(next) => setLocationId(String(next))}
              items={locations.map((location) => ({
                value: location.id,
                label: location.name,
              }))}
            >
              <SelectTrigger id="inventory-location">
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
        </div>

        {levelLoading ? <LoadingState /> : null}
        {levelError ? <ErrorState error={levelError} /> : null}
        {levelData && levelData.shoptifyVariantInventory.levels.length === 0 ? (
          <EmptyState title={t("empty")} />
        ) : null}
        {levelData && levelData.shoptifyVariantInventory.levels.length > 0 ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("table.location")}</TableHead>
                <TableHead>{t("table.available")}</TableHead>
                <TableHead>{t("table.incoming")}</TableHead>
                <TableHead>{t("table.committed")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {levelData.shoptifyVariantInventory.levels.map((level) => (
                <TableRow key={level.id}>
                  <TableCell>{level.locationName}</TableCell>
                  <TableCell>{level.available}</TableCell>
                  <TableCell>{level.incoming}</TableCell>
                  <TableCell>{level.committed}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : null}

        <form onSubmit={adjust} className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="inventory-delta">{t("delta")}</Label>
            <Input
              id="inventory-delta"
              inputMode="numeric"
              value={delta}
              onChange={(event) => setDelta(event.target.value)}
              className="w-32"
            />
          </div>
          <Button
            type="submit"
            disabled={
              busy || effectiveVariant === "" || effectiveLocation === ""
            }
          >
            {t("adjust")}
          </Button>
        </form>
        <InlineError error={actionError} />
      </SurfaceGate>
    </div>
  );
}

interface PurchaseOrder {
  id: string;
  name: string;
  status: string;
  currency: string;
  orderedAt: string | null;
  originName: string | null;
  destinationName: string | null;
  lineItems: { id: string; title: string; totalQuantity: number }[];
}

export function PurchaseOrdersPanel() {
  const t = useTranslations("shoptify.purchaseOrders");
  const label = useCodeLabel();
  const { stores, storeId, setStoreId, loading, error } = useSurfaceStore();
  const paging = usePaging();
  const [search, setSearch] = useState("");

  const {
    data,
    loading: listLoading,
    error: listError,
  } = useApiQuery<{
    shoptifyPurchaseOrders: {
      nodes: PurchaseOrder[];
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
      <SurfaceGate
        stores={stores}
        loading={loading}
        error={error}
        storeId={storeId}
        setStoreId={(id) => {
          setStoreId(id);
          paging.reset();
        }}
      >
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
        {listLoading && orders.length === 0 ? <LoadingState /> : null}
        {listError ? <ErrorState error={listError} /> : null}
        {!listLoading && !listError && orders.length === 0 ? (
          <EmptyState title={t("empty")} description={t("readOnly")} />
        ) : null}
        {orders.length > 0 ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("table.name")}</TableHead>
                <TableHead>{t("table.status")}</TableHead>
                <TableHead>{t("table.origin")}</TableHead>
                <TableHead>{t("table.destination")}</TableHead>
                <TableHead>{t("table.items")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {orders.map((order) => (
                <TableRow key={order.id}>
                  <TableCell>{order.name}</TableCell>
                  <TableCell>
                    <Badge variant="outline">
                      {label("status", order.status)}
                    </Badge>
                  </TableCell>
                  <TableCell>{order.originName ?? "—"}</TableCell>
                  <TableCell>{order.destinationName ?? "—"}</TableCell>
                  <TableCell>{order.lineItems.length}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : null}
        <SurfacePager
          hasNextPage={connection?.pageInfo.hasNextPage ?? false}
          canPrevious={paging.stack.length > 0}
          loading={listLoading}
          onNext={() => paging.next(connection?.pageInfo.endCursor ?? null)}
          onPrevious={paging.previous}
        />
      </SurfaceGate>
    </div>
  );
}

interface Transfer {
  id: string;
  name: string;
  status: string;
  totalQuantity: number;
  receivedQuantity: number;
  originName: string | null;
  destinationName: string | null;
  lineItems: { id: string; title: string; totalQuantity: number }[];
}

export function TransfersPanel() {
  const t = useTranslations("shoptify.transfers");
  const label = useCodeLabel();
  const { stores, storeId, setStoreId, loading, error } = useSurfaceStore();
  const paging = usePaging();
  const [creating, setCreating] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);

  const {
    data,
    loading: listLoading,
    error: listError,
    refetch,
  } = useApiQuery<{
    shoptifyTransfers: {
      nodes: Transfer[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  }>(
    SHOPTIFY_TRANSFERS_QUERY,
    { storeId, first: PAGE_SIZE, after: paging.cursor },
    { enabled: storeId !== "", liveArea: "shoptify" },
  );

  const connection = data?.shoptifyTransfers;
  const transfers = connection?.nodes ?? [];

  async function setState(id: string, ready: boolean) {
    setActionError(null);
    try {
      await graphqlRequest(
        ready
          ? SHOPTIFY_TRANSFER_READY_MUTATION
          : SHOPTIFY_TRANSFER_CANCEL_MUTATION,
        { variables: { storeId, id } },
      );
      refetch();
    } catch (cause) {
      setActionError(cause);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <SurfaceHeader title={t("title")} description={t("description")} />
      <SurfaceGate
        stores={stores}
        loading={loading}
        error={error}
        storeId={storeId}
        setStoreId={(id) => {
          setStoreId(id);
          paging.reset();
        }}
      >
        <div className="flex justify-end">
          <Button onClick={() => setCreating(true)}>{t("create")}</Button>
        </div>
        <InlineError error={actionError} />
        {listLoading && transfers.length === 0 ? <LoadingState /> : null}
        {listError ? <ErrorState error={listError} /> : null}
        {!listLoading && !listError && transfers.length === 0 ? (
          <EmptyState title={t("empty")} />
        ) : null}
        {transfers.length > 0 ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("table.name")}</TableHead>
                <TableHead>{t("table.status")}</TableHead>
                <TableHead>{t("table.origin")}</TableHead>
                <TableHead>{t("table.destination")}</TableHead>
                <TableHead>{t("table.quantity")}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {transfers.map((transfer) => (
                <TableRow key={transfer.id}>
                  <TableCell>{transfer.name}</TableCell>
                  <TableCell>
                    <Badge variant="outline">
                      {label("status", transfer.status)}
                    </Badge>
                  </TableCell>
                  <TableCell>{transfer.originName ?? "—"}</TableCell>
                  <TableCell>{transfer.destinationName ?? "—"}</TableCell>
                  <TableCell>
                    {transfer.receivedQuantity}/{transfer.totalQuantity}
                  </TableCell>
                  <TableCell className="flex justify-end gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setState(transfer.id, true)}
                    >
                      {t("ready")}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setState(transfer.id, false)}
                    >
                      {t("cancel")}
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
          loading={listLoading}
          onNext={() => paging.next(connection?.pageInfo.endCursor ?? null)}
          onPrevious={paging.previous}
        />
      </SurfaceGate>
      {creating ? (
        <CreateTransferDialog
          storeId={storeId}
          onOpenChange={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            refetch();
          }}
        />
      ) : null}
    </div>
  );
}

function CreateTransferDialog({
  storeId,
  onOpenChange,
  onCreated,
}: {
  storeId: string;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
}) {
  const t = useTranslations("shoptify.transfers");
  const { data } = useApiQuery<{
    shoptifyLocations: { id: string; name: string; isActive: boolean }[];
  }>(SHOPTIFY_LOCATIONS_QUERY, { storeId }, { enabled: storeId !== "" });
  const locations = (data?.shoptifyLocations ?? []).filter(
    (location) => location.isActive,
  );
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [inventoryItemId, setInventoryItemId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const effectiveOrigin = origin || locations[0]?.id || "";
  const effectiveDestination = destination || locations[1]?.id || "";

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await graphqlRequest(SHOPTIFY_TRANSFER_CREATE_MUTATION, {
        variables: {
          input: {
            storeId,
            originLocationId: effectiveOrigin,
            destinationLocationId: effectiveDestination,
            note: note.trim() || null,
            lineItems: [
              {
                inventoryItemId: inventoryItemId.trim(),
                quantity: Number(quantity) || 1,
              },
            ],
          },
        },
      });
      onCreated();
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("createTitle")}</DialogTitle>
          <DialogDescription>{t("createDescription")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="transfer-origin">{t("table.origin")}</Label>
            <Select
              value={effectiveOrigin}
              onValueChange={(next) => setOrigin(String(next))}
              items={locations.map((location) => ({
                value: location.id,
                label: location.name,
              }))}
            >
              <SelectTrigger id="transfer-origin">
                <SelectValue />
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
            <Label htmlFor="transfer-destination">
              {t("table.destination")}
            </Label>
            <Select
              value={effectiveDestination}
              onValueChange={(next) => setDestination(String(next))}
              items={locations.map((location) => ({
                value: location.id,
                label: location.name,
              }))}
            >
              <SelectTrigger id="transfer-destination">
                <SelectValue />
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
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="transfer-item">{t("inventoryItem")}</Label>
              <Input
                id="transfer-item"
                value={inventoryItemId}
                onChange={(event) => setInventoryItemId(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="transfer-quantity">{t("quantity")}</Label>
              <Input
                id="transfer-quantity"
                inputMode="numeric"
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
              />
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="transfer-note">{t("note")}</Label>
            <Input
              id="transfer-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <InlineError error={error} />
          <DialogFooter>
            <Button
              type="submit"
              disabled={
                busy ||
                effectiveOrigin === "" ||
                effectiveDestination === "" ||
                inventoryItemId.trim() === ""
              }
            >
              {t("create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface GiftCard {
  id: string;
  maskedCode: string;
  lastCharacters: string;
  enabled: boolean;
  isRedeemable: boolean;
  balance: number;
  initialValue: number;
  currency: string;
  expiresOn: string | null;
}

export function GiftCardsPanel() {
  const t = useTranslations("shoptify.giftCards");
  const money = useMoneyFormatter();
  const { stores, storeId, setStoreId, loading, error } = useSurfaceStore();
  const paging = usePaging();
  const [issuing, setIssuing] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);

  const {
    data,
    loading: listLoading,
    error: listError,
    refetch,
  } = useApiQuery<{
    shoptifyGiftCards: {
      nodes: GiftCard[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  }>(
    SHOPTIFY_GIFT_CARDS_QUERY,
    { storeId, first: PAGE_SIZE, after: paging.cursor },
    { enabled: storeId !== "", liveArea: "shoptify" },
  );

  const connection = data?.shoptifyGiftCards;
  const cards = connection?.nodes ?? [];

  async function deactivate(id: string) {
    setActionError(null);
    try {
      await graphqlRequest(SHOPTIFY_GIFT_CARD_DEACTIVATE_MUTATION, {
        variables: { storeId, id },
      });
      refetch();
    } catch (cause) {
      setActionError(cause);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <SurfaceHeader title={t("title")} description={t("description")} />
      <SurfaceGate
        stores={stores}
        loading={loading}
        error={error}
        storeId={storeId}
        setStoreId={(id) => {
          setStoreId(id);
          paging.reset();
        }}
      >
        <div className="flex justify-end">
          <Button onClick={() => setIssuing(true)}>{t("issue")}</Button>
        </div>
        <InlineError error={actionError} />
        {listLoading && cards.length === 0 ? <LoadingState /> : null}
        {listError ? <ErrorState error={listError} /> : null}
        {!listLoading && !listError && cards.length === 0 ? (
          <EmptyState title={t("empty")} />
        ) : null}
        {cards.length > 0 ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("table.code")}</TableHead>
                <TableHead>{t("table.balance")}</TableHead>
                <TableHead>{t("table.initial")}</TableHead>
                <TableHead>{t("table.status")}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {cards.map((card) => (
                <TableRow key={card.id}>
                  <TableCell>{card.maskedCode}</TableCell>
                  <TableCell>{money(card.balance, card.currency)}</TableCell>
                  <TableCell>
                    {money(card.initialValue, card.currency)}
                  </TableCell>
                  <TableCell>
                    <Badge variant={card.enabled ? "outline" : "secondary"}>
                      {card.enabled ? t("enabled") : t("disabled")}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!card.enabled}
                      onClick={() => deactivate(card.id)}
                    >
                      {t("deactivate")}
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
          loading={listLoading}
          onNext={() => paging.next(connection?.pageInfo.endCursor ?? null)}
          onPrevious={paging.previous}
        />
      </SurfaceGate>
      {issuing ? (
        <IssueGiftCardDialog
          storeId={storeId}
          onOpenChange={() => setIssuing(false)}
          onIssued={() => {
            setIssuing(false);
            refetch();
          }}
        />
      ) : null}
    </div>
  );
}

function IssueGiftCardDialog({
  storeId,
  onOpenChange,
  onIssued,
}: {
  storeId: string;
  onOpenChange: (open: boolean) => void;
  onIssued: () => void;
}) {
  const t = useTranslations("shoptify.giftCards");
  const [amount, setAmount] = useState("25");
  const [currency, setCurrency] = useState("USD");
  const [note, setNote] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await graphqlRequest(SHOPTIFY_GIFT_CARD_ISSUE_MUTATION, {
        variables: {
          input: {
            storeId,
            amount: Math.round(Number(amount) * 100) || 0,
            currency: currency.trim().toUpperCase(),
            note: note.trim() || null,
            expiresOn: expiresOn.trim() || null,
          },
        },
      });
      onIssued();
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("issueTitle")}</DialogTitle>
          <DialogDescription>{t("issueDescription")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="gift-amount">{t("amount")}</Label>
              <Input
                id="gift-amount"
                inputMode="decimal"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="gift-currency">{t("currency")}</Label>
              <Input
                id="gift-currency"
                value={currency}
                onChange={(event) => setCurrency(event.target.value)}
              />
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="gift-expires">{t("expiresOn")}</Label>
            <Input
              id="gift-expires"
              type="date"
              value={expiresOn}
              onChange={(event) => setExpiresOn(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="gift-note">{t("note")}</Label>
            <Input
              id="gift-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <InlineError error={error} />
          <DialogFooter>
            <Button type="submit" disabled={busy || Number(amount) <= 0}>
              {t("issue")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
