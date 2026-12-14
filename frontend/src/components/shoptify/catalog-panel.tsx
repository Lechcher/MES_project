"use client";

import { Plus, RefreshCw, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { ExportButton } from "@/components/shared/export-action";
import { PaginationBar } from "@/components/shared/pagination-bar";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "@/components/shared/query-states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import {
  SHOPTIFY_CATALOG_SYNC_MUTATION,
  SHOPTIFY_EXPORT_PRODUCTS_MUTATION,
  SHOPTIFY_PRODUCT_DETAIL_QUERY,
  SHOPTIFY_PRODUCTS_QUERY,
  SHOPTIFY_STORE_PRODUCTS_QUERY,
  SHOPTIFY_UPDATE_VARIANT_MUTATION,
} from "@/lib/mes/queries/shoptify";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import {
  DeleteProductDialog,
  DuplicateProductDialog,
  type EditableProductDetail,
  ProductDialog,
} from "./product-dialogs";
import { ProductImportDialog } from "./product-import-dialog";
import {
  bulkVariantUpdateInputs,
  groupByMasterSku,
  hasActiveFilters,
  nextProductSort,
  PRODUCT_VIEWS,
  type ProductFilters,
  type ProductSort,
  productListVariables,
} from "./products-view-model";
import { useCodeLabel, useMoneyFormatter } from "./shoptify-format";
import { InlineError, SurfaceHeader, SurfacePager } from "./surface-kit";

const PAGE_SIZE = 25;
const MIRROR_PAGE_SIZE = 20;

interface ProductSummary {
  id: string;
  title: string;
  handle: string;
  status: string;
  vendor: string | null;
  productType: string | null;
  tags: string[];
  totalInventory: number;
  updatedAt: string | null;
}

interface MirrorVariant {
  id: string;
  storeName: string | null;
  sku: string | null;
  masterSku: string | null;
  price: number | null;
  availableQuantity: number;
  minStockLevel: number | null;
  isLowStock: boolean;
}

interface MirrorProduct {
  id: string;
  title: string;
  variants: MirrorVariant[];
}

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

function statusVariant(status: string): "default" | "secondary" | "outline" {
  if (status === "ACTIVE") return "default";
  if (status === "DRAFT") return "secondary";
  return "outline";
}

/**
 * Catalog board.
 *
 * One store reads the live admin products with the admin views, filters,
 * sorting, and row actions; all stores reads the cross-store mirror grouped by
 * `master_sku`, which is where the bulk quantity/price sync lives.
 */
export function CatalogPanel({
  storeId,
  allStores,
  canWrite,
}: {
  storeId: string;
  allStores: boolean;
  canWrite: boolean;
}) {
  return allStores ? (
    <MirrorBoard canWrite={canWrite} />
  ) : (
    <LiveBoard storeId={storeId} canWrite={canWrite} />
  );
}

/* ------------------------------------------------------------------ */
/* All stores: the mirror board                                        */
/* ------------------------------------------------------------------ */

function MirrorBoard({ canWrite }: { canWrite: boolean }) {
  const t = useTranslations("shoptify.products");
  const tCatalog = useTranslations("shoptify.catalog");
  const money = useMoneyFormatter();
  const [offset, setOffset] = useState(0);
  const [groupKey, setGroupKey] = useState("");
  const [quantity, setQuantity] = useState("");
  const [price, setPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);

  const variables = useMemo(
    () => ({ offset, limit: MIRROR_PAGE_SIZE }),
    [offset],
  );
  const { data, loading, error, refetch } = useApiQuery<{
    shoptifyProducts: {
      nodes: MirrorProduct[];
      pageInfo: {
        offset: number;
        limit: number;
        totalCount: number;
        hasNextPage: boolean;
      };
    };
  }>(SHOPTIFY_PRODUCTS_QUERY, variables, { liveArea: "shoptify" });

  const products = data?.shoptifyProducts.nodes ?? [];
  const pageInfo = data?.shoptifyProducts.pageInfo;
  const groups = useMemo(() => groupByMasterSku(products), [products]);
  const selected =
    groups.find((group) => group.masterSku === groupKey) ?? groups[0] ?? null;

  async function applyBulk() {
    if (!selected) return;
    setBusy(true);
    setActionError(null);
    try {
      const inputs = bulkVariantUpdateInputs(selected, {
        quantity: quantity.trim() === "" ? undefined : Number(quantity),
        price:
          price.trim() === "" ? undefined : Math.round(Number(price) * 100),
      });
      for (const input of inputs) {
        await graphqlRequest(SHOPTIFY_UPDATE_VARIANT_MUTATION, {
          variables: { input },
        });
      }
      setQuantity("");
      setPrice("");
      refetch();
    } catch (cause) {
      setActionError(cause);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-4">
      <SurfaceHeader
        title={tCatalog("title")}
        description={tCatalog("description")}
        actions={
          <ExportButton
            label={tCatalog("export")}
            mutation={SHOPTIFY_EXPORT_PRODUCTS_MUTATION}
            resultKey="shoptifyExportProducts"
            variables={{}}
          />
        }
      />
      <p className="rounded-md border bg-muted/40 p-3 text-sm">
        {t("allStoresNotice")}
      </p>

      {loading && products.length === 0 ? <LoadingState /> : null}
      {error ? <ErrorState error={error} /> : null}
      {!loading && !error && products.length === 0 ? (
        <EmptyState title={t("empty")} description={t("emptyMirrorHint")} />
      ) : null}

      {products.length > 0 ? (
        <>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{tCatalog("table.product")}</TableHead>
                  <TableHead>{tCatalog("table.store")}</TableHead>
                  <TableHead>{tCatalog("table.sku")}</TableHead>
                  <TableHead>{tCatalog("table.masterSku")}</TableHead>
                  <TableHead className="text-right">
                    {tCatalog("table.price")}
                  </TableHead>
                  <TableHead className="text-right">
                    {tCatalog("table.quantity")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {groups.map((group) =>
                  group.variants.map((variant, index) => (
                    <TableRow key={variant.id}>
                      <TableCell className="font-medium">
                        {index === 0 ? group.title : ""}
                      </TableCell>
                      <TableCell>{variant.storeName ?? "—"}</TableCell>
                      <TableCell>{variant.sku ?? "—"}</TableCell>
                      <TableCell>
                        {index === 0 ? (group.masterSku ?? "—") : ""}
                      </TableCell>
                      <TableCell className="text-right">
                        {variant.price === null ? "—" : money(variant.price)}
                      </TableCell>
                      <TableCell className="text-right">
                        {variant.availableQuantity}
                        {variant.isLowStock ? (
                          <Badge variant="destructive" className="ml-2">
                            {tCatalog("lowStock")}
                          </Badge>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  )),
                )}
              </TableBody>
            </Table>
          </div>
          {pageInfo ? (
            <PaginationBar
              pageInfo={pageInfo}
              limit={MIRROR_PAGE_SIZE}
              onOffsetChange={setOffset}
            />
          ) : null}

          {canWrite && selected ? (
            <div className="grid gap-3 rounded-md border p-4 md:grid-cols-4">
              <div className="flex flex-col gap-1">
                <Label htmlFor="bulk-group">{t("bulk.group")}</Label>
                <select
                  id="bulk-group"
                  className="h-9 rounded-md border bg-transparent px-2 text-sm"
                  value={selected.masterSku}
                  onChange={(event) => setGroupKey(event.target.value)}
                >
                  {groups.map((group) => (
                    <option key={group.masterSku} value={group.masterSku}>
                      {group.title} · {group.masterSku}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="bulk-quantity">
                  {tCatalog("editQuantity")}
                </Label>
                <Input
                  id="bulk-quantity"
                  type="number"
                  value={quantity}
                  onChange={(event) => setQuantity(event.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="bulk-price">{tCatalog("editPrice")}</Label>
                <Input
                  id="bulk-price"
                  value={price}
                  onChange={(event) => setPrice(event.target.value)}
                />
              </div>
              <div className="flex items-end">
                <Button
                  onClick={applyBulk}
                  disabled={
                    busy || (quantity.trim() === "" && price.trim() === "")
                  }
                >
                  <RefreshCw className="mr-2 size-4" aria-hidden />
                  {t("bulk.apply", {
                    count: selected.variants.length,
                    sku: selected.masterSku,
                  })}
                </Button>
              </div>
            </div>
          ) : null}
          <InlineError error={actionError} />
        </>
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* One store: the live admin board                                     */
/* ------------------------------------------------------------------ */

function LiveBoard({
  storeId,
  canWrite,
}: {
  storeId: string;
  canWrite: boolean;
}) {
  const t = useTranslations("shoptify.products");
  const label = useCodeLabel();
  const paging = usePaging();
  const [filters, setFilters] = useState<ProductFilters>({ view: "ALL" });
  const [sort, setSort] = useState<ProductSort>({ key: null, reverse: false });
  const [editor, setEditor] = useState<"new" | EditableProductDetail | null>(
    null,
  );
  const [duplicating, setDuplicating] = useState<ProductSummary | null>(null);
  const [deleting, setDeleting] = useState<ProductSummary | null>(null);
  const [importing, setImporting] = useState(false);
  const [detailBusy, setDetailBusy] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);
  const [syncNote, setSyncNote] = useState<string | null>(null);

  const variables = useMemo(
    () =>
      productListVariables({
        storeId,
        filters,
        first: PAGE_SIZE,
        after: paging.cursor,
        sort,
      }),
    [storeId, filters, paging.cursor, sort],
  );

  const { data, loading, error, refetch } = useApiQuery<{
    shoptifyStoreProducts: {
      nodes: ProductSummary[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  }>(SHOPTIFY_STORE_PRODUCTS_QUERY, variables, {
    enabled: storeId !== "",
    liveArea: "shoptify",
  });

  const connection = data?.shoptifyStoreProducts;
  const products = connection?.nodes ?? [];

  function updateFilters(patch: Partial<ProductFilters>) {
    setFilters((current) => ({ ...current, ...patch }));
    paging.reset();
  }

  function toggleSort(key: "TITLE" | "UPDATED_AT" | "INVENTORY_TOTAL") {
    setSort((current) => nextProductSort(current, key));
    paging.reset();
  }

  async function openEditor(product: ProductSummary) {
    setDetailBusy(true);
    setActionError(null);
    try {
      const data = await graphqlRequest<{
        shoptifyProduct: EditableProductDetail | null;
      }>(SHOPTIFY_PRODUCT_DETAIL_QUERY, {
        variables: { storeId, id: product.id },
      });
      if (!data.shoptifyProduct) {
        setActionError(new Error(t("detailMissing")));
        return;
      }
      setEditor(data.shoptifyProduct);
    } catch (cause) {
      setActionError(cause);
    } finally {
      setDetailBusy(false);
    }
  }

  async function syncCatalog() {
    setActionError(null);
    setSyncNote(null);
    try {
      const data = await graphqlRequest<{
        shoptifyCatalogSync: { products: number; variants: number };
      }>(SHOPTIFY_CATALOG_SYNC_MUTATION, { variables: { storeId } });
      setSyncNote(
        t("synced", {
          products: data.shoptifyCatalogSync.products,
          variants: data.shoptifyCatalogSync.variants,
        }),
      );
      refetch();
    } catch (cause) {
      setActionError(cause);
    }
  }

  const refresh = () => {
    refetch();
  };

  return (
    <section className="flex flex-col gap-4">
      <SurfaceHeader
        title={t("title")}
        description={t("description")}
        actions={
          canWrite ? (
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setEditor("new")}>
                <Plus className="mr-2 size-4" aria-hidden />
                {t("create")}
              </Button>
              <Button variant="outline" onClick={() => setImporting(true)}>
                {t("import.button")}
              </Button>
              <Button variant="outline" onClick={syncCatalog}>
                <RefreshCw className="mr-2 size-4" aria-hidden />
                {t("syncMirror")}
              </Button>
            </div>
          ) : null
        }
      />

      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="product-search">{t("filters.search")}</Label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2 top-2.5 size-4 text-muted-foreground"
              aria-hidden
            />
            <Input
              id="product-search"
              className="pl-8"
              value={filters.search ?? ""}
              onChange={(event) =>
                updateFilters({ search: event.target.value })
              }
            />
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="product-type">{t("filters.type")}</Label>
          <Input
            id="product-type"
            className="w-36"
            value={filters.productType ?? ""}
            onChange={(event) =>
              updateFilters({ productType: event.target.value })
            }
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="product-vendor">{t("filters.vendor")}</Label>
          <Input
            id="product-vendor"
            className="w-36"
            value={filters.vendor ?? ""}
            onChange={(event) => updateFilters({ vendor: event.target.value })}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="product-tag">{t("filters.tag")}</Label>
          <Input
            id="product-tag"
            className="w-32"
            value={filters.tag ?? ""}
            onChange={(event) => updateFilters({ tag: event.target.value })}
          />
        </div>
        <label className="flex h-9 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={filters.lowStock ?? false}
            onChange={(event) =>
              updateFilters({ lowStock: event.target.checked })
            }
          />
          {t("filters.lowStock")}
        </label>
        {hasActiveFilters(filters) ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setFilters({ view: filters.view });
              paging.reset();
            }}
          >
            {t("filters.reset")}
          </Button>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2">
        {PRODUCT_VIEWS.map((view) => (
          <Button
            key={view}
            size="sm"
            variant={filters.view === view ? "default" : "outline"}
            onClick={() => updateFilters({ view })}
          >
            {t(`views.${view}` as never)}
          </Button>
        ))}
      </div>

      {syncNote ? <p className="text-sm">{syncNote}</p> : null}
      <InlineError error={actionError} />
      {detailBusy ? <LoadingState label={t("loadingDetail")} /> : null}
      {loading && products.length === 0 ? <LoadingState /> : null}
      {error ? <ErrorState error={error} /> : null}
      {!loading && !error && products.length === 0 ? (
        <EmptyState title={t("empty")} description={t("emptyHint")} />
      ) : null}

      {products.length > 0 ? (
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>
                  <button
                    type="button"
                    className="font-medium"
                    onClick={() => toggleSort("TITLE")}
                  >
                    {t("table.product")}
                    {sort.key === "TITLE" ? (sort.reverse ? " ↓" : " ↑") : ""}
                  </button>
                </TableHead>
                <TableHead>{t("table.status")}</TableHead>
                <TableHead className="text-right">
                  <button
                    type="button"
                    className="font-medium"
                    onClick={() => toggleSort("INVENTORY_TOTAL")}
                  >
                    {t("table.inventory")}
                    {sort.key === "INVENTORY_TOTAL"
                      ? sort.reverse
                        ? " ↓"
                        : " ↑"
                      : ""}
                  </button>
                </TableHead>
                <TableHead>{t("table.type")}</TableHead>
                <TableHead>{t("table.vendor")}</TableHead>
                <TableHead>
                  <button
                    type="button"
                    className="font-medium"
                    onClick={() => toggleSort("UPDATED_AT")}
                  >
                    {t("table.updated")}
                    {sort.key === "UPDATED_AT"
                      ? sort.reverse
                        ? " ↓"
                        : " ↑"
                      : ""}
                  </button>
                </TableHead>
                {canWrite ? <TableHead /> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {products.map((product) => (
                <TableRow key={product.id}>
                  <TableCell>
                    <p className="font-medium">{product.title}</p>
                    <p className="font-mono text-xs text-muted-foreground">
                      {product.handle}
                    </p>
                  </TableCell>
                  <TableCell>
                    <Badge variant={statusVariant(product.status)}>
                      {label("status", product.status)}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    {product.totalInventory}
                  </TableCell>
                  <TableCell>{product.productType ?? "—"}</TableCell>
                  <TableCell>{product.vendor ?? "—"}</TableCell>
                  <TableCell>
                    {product.updatedAt
                      ? new Date(product.updatedAt).toLocaleDateString()
                      : "—"}
                  </TableCell>
                  {canWrite ? (
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openEditor(product)}
                        >
                          {t("edit")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setDuplicating(product)}
                        >
                          {t("duplicate")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setDeleting(product)}
                        >
                          {t("delete")}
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

      {editor ? (
        <ProductDialog
          storeId={storeId}
          product={editor === "new" ? null : editor}
          canWrite={canWrite}
          onOpenChange={() => setEditor(null)}
          onSaved={() => {
            setEditor(null);
            refresh();
          }}
        />
      ) : null}
      {duplicating ? (
        <DuplicateProductDialog
          product={{ ...duplicating, storeId }}
          onOpenChange={() => setDuplicating(null)}
          onDuplicated={() => {
            setDuplicating(null);
            refresh();
          }}
        />
      ) : null}
      {deleting ? (
        <DeleteProductDialog
          product={{ ...deleting, storeId }}
          onOpenChange={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            refresh();
          }}
        />
      ) : null}
      {importing ? (
        <ProductImportDialog
          storeId={storeId}
          onOpenChange={() => setImporting(false)}
          onImported={refresh}
        />
      ) : null}
    </section>
  );
}
