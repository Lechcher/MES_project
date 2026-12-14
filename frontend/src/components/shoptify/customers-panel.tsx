"use client";

import { Download, Plus, Upload } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { AppPageHeader } from "@/components/shared/app-page-header";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "@/components/shared/query-states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Textarea } from "@/components/ui/textarea";
import { graphqlRequest } from "@/lib/mes/client";
import {
  SHOPTIFY_CUSTOMERS_QUERY,
  SHOPTIFY_EXPORT_CUSTOMERS_MUTATION,
  SHOPTIFY_ORDERS_QUERY,
  SHOPTIFY_SET_CUSTOMER_FLAGS_MUTATION,
  SHOPTIFY_STORE_CUSTOMER_BULK_MUTATION,
  SHOPTIFY_STORE_CUSTOMERS_QUERY,
} from "@/lib/mes/queries/shoptify";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import { CustomerDetail } from "./customer-detail";
import { CustomerDialog, CustomerImportDialog } from "./customer-dialogs";
import {
  CUSTOMER_COLUMNS,
  type CustomerColumnKey,
  type CustomerFilterDraft,
  type CustomerSortKey,
  customerFilterVariables,
  defaultDirection,
  EMPTY_CUSTOMER_FILTER,
  isPageScopedSort,
  readColumnPreference,
  type StoreCustomerRow,
  stateLabelKey,
  writeColumnPreference,
} from "./customer-view-model";
import { useMoneyFormatter } from "./shoptify-format";
import {
  ALL_STORES_ID,
  type SurfaceStore,
  SurfaceStorePicker,
} from "./surface-kit";

const PAGE_SIZE = 25;

interface MirrorCustomer {
  id: string;
  email: string | null;
  phone: string | null;
  displayName: string | null;
  locale: string | null;
  state: string | null;
  lastOrderAt: string | null;
  totalOrdersCount: number;
  totalSpent: number;
  isBlacklisted: boolean;
  isHighRisk: boolean;
  notes: string | null;
}

function cellValue(
  row: StoreCustomerRow,
  key: CustomerColumnKey,
  money: (minor: number, currency?: string) => string,
  t: (key: string) => string,
): React.ReactNode {
  switch (key) {
    case "displayName":
      return (
        <button
          type="button"
          className="text-left font-medium underline-offset-2 hover:underline"
          data-customer-id={row.id}
        >
          {row.displayName}
        </button>
      );
    case "note":
      return row.note ? (
        <span className="line-clamp-2 max-w-56">{row.note}</span>
      ) : (
        "—"
      );
    case "emailMarketingState":
    case "smsMarketingState":
      return t(
        stateLabelKey(
          key === "emailMarketingState"
            ? row.emailMarketingState
            : row.smsMarketingState,
        ),
      );
    case "location":
      return row.location ?? "—";
    case "numberOfOrders":
      return row.numberOfOrders;
    case "amountSpent":
      return money(row.amountSpent, row.currency);
    case "email":
      return row.email ?? "—";
    case "phone":
      return row.phone ?? "—";
    case "firstName":
      return row.firstName ?? "—";
    case "lastName":
      return row.lastName ?? "—";
    case "locale":
      return row.locale ?? "—";
    case "state":
      return t(stateLabelKey(row.state));
    case "taxExempt":
      return row.taxExempt ? t("states.subscribed") : "—";
    case "createdAt":
      return row.createdAt?.slice(0, 10) ?? "—";
    case "updatedAt":
      return row.updatedAt?.slice(0, 10) ?? "—";
    default:
      return "—";
  }
}

export function CustomersPanel({
  stores,
  storeId,
  setStoreId,
}: {
  stores: SurfaceStore[];
  storeId: string;
  setStoreId: (id: string) => void;
}) {
  const t = useTranslations("shoptify.customers");
  const tt = t as unknown as (key: string) => string;
  const money = useMoneyFormatter();
  const allStores = storeId === ALL_STORES_ID;
  const [detailId, setDetailId] = useState<string | null>(null);
  const [filterDraft, setFilterDraft] = useState<CustomerFilterDraft>(
    EMPTY_CUSTOMER_FILTER,
  );
  const [appliedFilter, setAppliedFilter] = useState<CustomerFilterDraft>(
    EMPTY_CUSTOMER_FILTER,
  );
  const [showFilters, setShowFilters] = useState(false);
  const [showColumns, setShowColumns] = useState(false);
  const [columns, setColumns] = useState<CustomerColumnKey[]>(() =>
    readColumnPreference(
      typeof window === "undefined" ? null : window.localStorage,
    ),
  );
  const [sortKey, setSortKey] = useState<CustomerSortKey>("UPDATED_AT");
  const [direction, setDirection] = useState<"ASC" | "DESC">("DESC");
  const [cursor, setCursor] = useState<string | null>(null);
  const [stack, setStack] = useState<(string | null)[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [dialog, setDialog] = useState<
    "add" | "import" | "export" | "columns" | "bulk-delete" | null
  >(null);
  const [bulkAction, setBulkAction] = useState<
    "ADD_TAGS" | "REMOVE_TAGS" | null
  >(null);
  const [bulkTags, setBulkTags] = useState("");
  const [bulkResult, setBulkResult] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  const variables = useMemo(
    () => ({
      storeId,
      filter: customerFilterVariables(appliedFilter),
      sortKey,
      direction,
      first: PAGE_SIZE,
      after: cursor,
    }),
    [storeId, appliedFilter, sortKey, direction, cursor],
  );

  const live = useApiQuery<{
    shoptifyStoreCustomers: {
      nodes: StoreCustomerRow[];
      totalCount: number | null;
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  }>(SHOPTIFY_STORE_CUSTOMERS_QUERY, variables, {
    enabled: !allStores && storeId !== "" && detailId === null,
    liveArea: "shoptify",
  });

  const mirror = useApiQuery<{
    shoptifyCustomers: {
      nodes: MirrorCustomer[];
      pageInfo: { totalCount: number };
    };
  }>(
    SHOPTIFY_CUSTOMERS_QUERY,
    {
      filter: { search: appliedFilter.search.trim() || undefined },
      offset: 0,
      limit: 50,
    },
    { enabled: allStores && detailId === null, liveArea: "shoptify" },
  );

  const rows = live.data?.shoptifyStoreCustomers.nodes ?? [];
  const pageInfo = live.data?.shoptifyStoreCustomers.pageInfo;
  const total = live.data?.shoptifyStoreCustomers.totalCount;

  function applyFilters() {
    setAppliedFilter(filterDraft);
    setCursor(null);
    setStack([]);
    setShowFilters(false);
  }

  function resetFilters() {
    setFilterDraft(EMPTY_CUSTOMER_FILTER);
    setAppliedFilter(EMPTY_CUSTOMER_FILTER);
    setCursor(null);
    setStack([]);
  }

  function toggleSort(key: CustomerSortKey) {
    if (sortKey === key) {
      setDirection(direction === "ASC" ? "DESC" : "ASC");
    } else {
      setSortKey(key);
      setDirection(defaultDirection(key));
    }
    setCursor(null);
    setStack([]);
  }

  async function runBulk(
    action:
      | "ADD_TAGS"
      | "REMOVE_TAGS"
      | "SUBSCRIBE_EMAIL"
      | "UNSUBSCRIBE_EMAIL"
      | "DELETE",
  ) {
    setActionError(null);
    setBulkResult(null);
    try {
      const data = await graphqlRequest<{
        shoptifyStoreCustomerBulk: {
          customerId: string;
          ok: boolean;
          message: string | null;
        }[];
      }>(SHOPTIFY_STORE_CUSTOMER_BULK_MUTATION, {
        variables: {
          input: {
            storeId,
            customerIds: selected,
            action,
            tags:
              action === "ADD_TAGS" || action === "REMOVE_TAGS"
                ? bulkTags
                    .split(",")
                    .map((tag) => tag.trim())
                    .filter(Boolean)
                : undefined,
          },
        },
      });
      const results = data.shoptifyStoreCustomerBulk;
      setBulkResult(
        t("board.bulkDone", {
          ok: results.filter((row) => row.ok).length,
          failed: results.filter((row) => !row.ok).length,
        }),
      );
      setSelected([]);
      setBulkTags("");
      setBulkAction(null);
      setDialog(null);
      live.refetch();
    } catch (cause) {
      setActionError(cause);
    }
  }

  async function exportView(format: "CSV" | "XLSX") {
    setActionError(null);
    try {
      const data = await graphqlRequest<{
        shoptifyExportCustomers: { url: string };
      }>(SHOPTIFY_EXPORT_CUSTOMERS_MUTATION, {
        variables: {
          input: {
            storeId,
            filter: customerFilterVariables(appliedFilter),
            format,
            columns,
          },
        },
      });
      window.open(data.shoptifyExportCustomers.url, "_blank");
      setDialog(null);
    } catch (cause) {
      setActionError(cause);
    }
  }

  if (detailId) {
    return (
      <CustomerDetail
        storeId={storeId}
        customerId={detailId}
        onBack={() => setDetailId(null)}
        onChanged={() => live.refetch()}
      />
    );
  }

  return (
    <section className="flex flex-col gap-4">
      <AppPageHeader
        eyebrow={t("eyebrow")}
        title={t("board.allStores") === "" ? t("title") : t("title")}
        description={t("description")}
      />

      <div className="flex flex-wrap items-end justify-between gap-3">
        <SurfaceStorePicker
          stores={stores}
          value={storeId}
          onChange={(id) => {
            setStoreId(id);
            setCursor(null);
            setStack([]);
            setSelected([]);
            setDetailId(null);
          }}
          allowAll
        />
        {!allStores ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setShowColumns(true)}>
              {t("board.columns")}
            </Button>
            <Button variant="outline" onClick={() => setDialog("import")}>
              <Upload className="mr-2 size-4" aria-hidden />
              {t("board.import")}
            </Button>
            <Button variant="outline" onClick={() => setDialog("export")}>
              <Download className="mr-2 size-4" aria-hidden />
              {t("board.export")}
            </Button>
            <Button onClick={() => setDialog("add")}>
              <Plus className="mr-2 size-4" aria-hidden />
              {t("board.add")}
            </Button>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-64 flex-1 flex-col gap-1">
          <Label htmlFor="customer-search">{t("search")}</Label>
          <Input
            id="customer-search"
            value={filterDraft.search}
            onChange={(event) =>
              setFilterDraft({ ...filterDraft, search: event.target.value })
            }
            onKeyDown={(event) => {
              if (event.key === "Enter") applyFilters();
            }}
            placeholder="name@example.com"
          />
        </div>
        {!allStores ? (
          <>
            <Button variant="outline" onClick={() => setShowFilters(true)}>
              {t("board.filters")}
            </Button>
            <Button onClick={applyFilters}>{t("board.apply")}</Button>
            <Button variant="ghost" onClick={resetFilters}>
              {t("board.reset")}
            </Button>
          </>
        ) : (
          <Button onClick={() => mirror.refetch()}>{t("board.apply")}</Button>
        )}
      </div>

      {allStores ? (
        <MirrorBoard
          rows={mirror.data?.shoptifyCustomers.nodes ?? []}
          loading={mirror.loading}
          error={mirror.error}
          onReview={() => mirror.refetch()}
        />
      ) : live.loading && rows.length === 0 ? (
        <LoadingState label={t("loading")} />
      ) : live.error ? (
        <ErrorState error={live.error} />
      ) : rows.length === 0 ? (
        <EmptyState title={t("board.empty")} />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
            <span>
              {total == null
                ? t("board.total", { count: rows.length })
                : t("board.total", { count: total })}
            </span>
            {isPageScopedSort(sortKey) ? (
              <span className="max-w-md text-right">
                {t("board.pageScopeSort")}
              </span>
            ) : null}
          </div>

          {selected.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 p-2">
              <span className="text-sm">
                {t("board.selected", { count: selected.length })}
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setBulkAction("ADD_TAGS")}
              >
                {t("board.bulkTag")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setBulkAction("REMOVE_TAGS")}
              >
                {t("board.bulkUntag")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => runBulk("SUBSCRIBE_EMAIL")}
              >
                {t("board.bulkSubscribe")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => runBulk("UNSUBSCRIBE_EMAIL")}
              >
                {t("board.bulkUnsubscribe")}
              </Button>
              <Button
                size="sm"
                variant="destructive"
                onClick={() => setDialog("bulk-delete")}
              >
                {t("board.bulkDelete")}
              </Button>
            </div>
          ) : null}

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <Checkbox
                    aria-label="select-all"
                    checked={
                      selected.length > 0 && selected.length === rows.length
                    }
                    onCheckedChange={(checked) =>
                      setSelected(
                        checked === true ? rows.map((row) => row.id) : [],
                      )
                    }
                  />
                </TableHead>
                {columns.map((key) => {
                  const column = CUSTOMER_COLUMNS.find(
                    (item) => item.key === key,
                  );
                  const sortable: CustomerSortKey | null =
                    key === "displayName"
                      ? "NAME"
                      : key === "numberOfOrders"
                        ? "ORDERS_COUNT"
                        : key === "amountSpent"
                          ? "AMOUNT_SPENT"
                          : key === "updatedAt"
                            ? "UPDATED_AT"
                            : key === "createdAt"
                              ? "CREATED_AT"
                              : null;
                  return (
                    <TableHead key={key}>
                      {sortable ? (
                        <button
                          type="button"
                          className="underline-offset-2 hover:underline"
                          onClick={() => toggleSort(sortable)}
                        >
                          {t(column?.labelKey ?? "columns.name")}
                        </button>
                      ) : (
                        t(column?.labelKey ?? "columns.name")
                      )}
                    </TableHead>
                  );
                })}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>
                    <Checkbox
                      aria-label={row.displayName}
                      checked={selected.includes(row.id)}
                      onCheckedChange={(checked) =>
                        setSelected(
                          checked === true
                            ? [...selected, row.id]
                            : selected.filter((id) => id !== row.id),
                        )
                      }
                    />
                  </TableCell>
                  {columns.map((key) => (
                    <TableCell key={key}>
                      {key === "displayName" ? (
                        <button
                          type="button"
                          className="text-left font-medium underline-offset-2 hover:underline"
                          onClick={() => setDetailId(row.id)}
                        >
                          {row.displayName}
                        </button>
                      ) : (
                        cellValue(row, key, money, tt)
                      )}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <div className="flex items-center justify-end gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={stack.length === 0}
              onClick={() => {
                const next = [...stack];
                setCursor(next.pop() ?? null);
                setStack(next);
              }}
            >
              ‹
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!pageInfo?.hasNextPage}
              onClick={() => {
                setStack([...stack, cursor]);
                setCursor(pageInfo?.endCursor ?? null);
              }}
            >
              ›
            </Button>
          </div>
        </>
      )}

      {bulkResult ? <p className="text-sm text-primary">{bulkResult}</p> : null}
      {actionError ? (
        <p role="alert" className="text-sm text-destructive">
          {(actionError as Error).message}
        </p>
      ) : null}

      {showFilters ? (
        <Dialog open onOpenChange={() => setShowFilters(false)}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>{t("board.filters")}</DialogTitle>
              <DialogDescription>{t("board.advancedQuery")}</DialogDescription>
            </DialogHeader>
            <FilterFields draft={filterDraft} setDraft={setFilterDraft} />
            <DialogFooter>
              <Button variant="outline" onClick={resetFilters}>
                {t("board.reset")}
              </Button>
              <Button onClick={applyFilters}>{t("board.apply")}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}

      {showColumns ? (
        <Dialog open onOpenChange={() => setShowColumns(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{t("board.columns")}</DialogTitle>
              <DialogDescription>{t("board.columns")}</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-2">
              {CUSTOMER_COLUMNS.map((column) => (
                <label
                  key={column.key}
                  htmlFor={`column-${column.key}`}
                  className="flex items-center gap-2 text-sm"
                >
                  <Checkbox
                    id={`column-${column.key}`}
                    checked={columns.includes(column.key)}
                    onCheckedChange={(checked) => {
                      const next =
                        checked === true
                          ? [...columns, column.key]
                          : columns.filter((key) => key !== column.key);
                      if (next.length === 0) return;
                      setColumns(next);
                      writeColumnPreference(window.localStorage, next);
                    }}
                  />
                  {t(column.labelKey)}
                </label>
              ))}
            </div>
            <DialogFooter>
              <Button onClick={() => setShowColumns(false)}>
                {t("board.clear")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}

      {dialog === "add" ? (
        <CustomerDialog
          storeId={storeId}
          customer={null}
          onOpenChange={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            live.refetch();
          }}
        />
      ) : null}
      {dialog === "import" ? (
        <CustomerImportDialog
          storeId={storeId}
          onOpenChange={() => setDialog(null)}
          onImported={() => live.refetch()}
        />
      ) : null}
      {dialog === "export" ? (
        <Dialog open onOpenChange={() => setDialog(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{t("board.exportTitle")}</DialogTitle>
              <DialogDescription>{t("board.exportHint")}</DialogDescription>
            </DialogHeader>
            <div className="flex gap-2">
              <Button onClick={() => exportView("CSV")}>CSV</Button>
              <Button variant="outline" onClick={() => exportView("XLSX")}>
                XLSX
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
      {bulkAction ? (
        <Dialog open onOpenChange={() => setBulkAction(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>
                {bulkAction === "ADD_TAGS"
                  ? t("board.bulkTag")
                  : t("board.bulkUntag")}
              </DialogTitle>
              <DialogDescription>{t("fields.tags")}</DialogDescription>
            </DialogHeader>
            <Input
              value={bulkTags}
              onChange={(event) => setBulkTags(event.target.value)}
            />
            <DialogFooter>
              <Button variant="outline" onClick={() => setBulkAction(null)}>
                {t("board.clear")}
              </Button>
              <Button onClick={() => runBulk(bulkAction)}>
                {t("board.apply")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
      {dialog === "bulk-delete" ? (
        <Dialog open onOpenChange={() => setDialog(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{t("board.bulkDelete")}</DialogTitle>
              <DialogDescription>
                {t("board.bulkConfirm", { count: selected.length })}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDialog(null)}>
                {t("board.clear")}
              </Button>
              <Button variant="destructive" onClick={() => runBulk("DELETE")}>
                {t("board.bulkDelete")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </section>
  );
}

function FilterFields({
  draft,
  setDraft,
}: {
  draft: CustomerFilterDraft;
  setDraft: (draft: CustomerFilterDraft) => void;
}) {
  const t = useTranslations("shoptify.customers");
  const tt = t as unknown as (key: string) => string;
  const text = (key: keyof CustomerFilterDraft) => ({
    value: draft[key],
    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      setDraft({ ...draft, [key]: event.target.value }),
  });
  const multiline = (key: keyof CustomerFilterDraft) => ({
    value: draft[key],
    onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) =>
      setDraft({ ...draft, [key]: event.target.value }),
  });
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {(
        [
          ["email", "fields.email"],
          ["firstName", "fields.firstName"],
          ["lastName", "fields.lastName"],
          ["tag", "fields.tags"],
          ["country", "columns.location"],
          ["ordersMin", "columns.orders"],
          ["ordersMax", "columns.orders"],
          ["spentMin", "columns.amountSpent"],
          ["spentMax", "columns.amountSpent"],
        ] as const
      ).map(([key, label]) => (
        <div key={key} className="flex flex-col gap-1">
          <Label htmlFor={`filter-${key}`}>{t(label)}</Label>
          <Input id={`filter-${key}`} {...text(key)} />
        </div>
      ))}
      <div className="flex flex-col gap-1">
        <Label htmlFor="filter-state">{t("columns.state")}</Label>
        <Select
          value={draft.state || "ALL"}
          onValueChange={(value) =>
            setDraft({ ...draft, state: value === "ALL" ? "" : String(value) })
          }
          items={[
            { value: "ALL", label: t("board.clear") },
            ...["ENABLED", "DISABLED", "INVITED", "DECLINED"].map((value) => ({
              value,
              label: tt(stateLabelKey(value)),
            })),
          ]}
        >
          <SelectTrigger id="filter-state">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">{t("board.clear")}</SelectItem>
            {["ENABLED", "DISABLED", "INVITED", "DECLINED"].map((value) => (
              <SelectItem key={value} value={value}>
                {tt(stateLabelKey(value))}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="filter-email-state">{t("consents.email")}</Label>
        <Select
          value={draft.emailMarketingState || "ALL"}
          onValueChange={(value) =>
            setDraft({
              ...draft,
              emailMarketingState: value === "ALL" ? "" : String(value),
            })
          }
          items={[
            { value: "ALL", label: t("board.clear") },
            ...["SUBSCRIBED", "NOT_SUBSCRIBED", "PENDING", "UNSUBSCRIBED"].map(
              (value) => ({ value, label: tt(stateLabelKey(value)) }),
            ),
          ]}
        >
          <SelectTrigger id="filter-email-state">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">{t("board.clear")}</SelectItem>
            {["SUBSCRIBED", "NOT_SUBSCRIBED", "PENDING", "UNSUBSCRIBED"].map(
              (value) => (
                <SelectItem key={value} value={value}>
                  {tt(stateLabelKey(value))}
                </SelectItem>
              ),
            )}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-col gap-1 sm:col-span-2">
        <Label htmlFor="filter-advanced">{t("board.advancedQuery")}</Label>
        <Textarea id="filter-advanced" {...multiline("query")} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* All-stores mirror                                                  */
/* ------------------------------------------------------------------ */

function MirrorBoard({
  rows,
  loading,
  error,
  onReview,
}: {
  rows: MirrorCustomer[];
  loading: boolean;
  error: unknown;
  onReview: () => void;
}) {
  const t = useTranslations("shoptify.customers");
  const money = useMoneyFormatter();
  const [editing, setEditing] = useState<MirrorCustomer | null>(null);
  const [notes, setNotes] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const orders = useApiQuery<{
    shoptifyOrders: {
      nodes: {
        id: string;
        orderNumber: string | null;
        financialStatus: string | null;
        totalPrice: number;
        currency: string;
        createdAt: string;
      }[];
    };
  }>(
    SHOPTIFY_ORDERS_QUERY,
    {
      filter: {
        search:
          rows.find((row) => row.id === selectedId)?.email ??
          rows.find((row) => row.id === selectedId)?.phone ??
          undefined,
      },
      offset: 0,
      limit: 50,
    },
    { enabled: selectedId !== null, liveArea: "shoptify" },
  );

  if (loading && rows.length === 0)
    return <LoadingState label={t("loading")} />;
  if (error) return <ErrorState error={error} />;
  if (rows.length === 0) return <EmptyState title={t("empty")} />;

  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("table.customer")}</TableHead>
            <TableHead>{t("table.orders")}</TableHead>
            <TableHead>{t("table.spent")}</TableHead>
            <TableHead>{t("table.flags")}</TableHead>
            <TableHead>{t("table.actions")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell>
                <button
                  type="button"
                  className="text-left font-medium underline-offset-2 hover:underline"
                  onClick={() => setSelectedId(row.id)}
                >
                  {row.displayName || row.email || row.phone}
                </button>
                <p className="text-xs text-muted-foreground">
                  {row.email ?? row.phone}
                </p>
              </TableCell>
              <TableCell>{row.totalOrdersCount}</TableCell>
              <TableCell>{money(row.totalSpent)}</TableCell>
              <TableCell className="flex gap-1">
                {row.isBlacklisted ? (
                  <Badge variant="destructive">{t("blacklisted")}</Badge>
                ) : null}
                {row.isHighRisk ? (
                  <Badge variant="secondary">{t("highRisk")}</Badge>
                ) : null}
              </TableCell>
              <TableCell>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setEditing(row);
                    setNotes(row.notes ?? "");
                  }}
                >
                  {t("review")}
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      {selectedId ? (
        <section className="rounded-md border p-4">
          <h3 className="font-semibold">{t("detail.ordersTitle")}</h3>
          {orders.loading ? <LoadingState /> : null}
          {orders.data?.shoptifyOrders.nodes.length ? (
            <Table className="mt-2">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("detail.orders")}</TableHead>
                  <TableHead>{t("columns.state")}</TableHead>
                  <TableHead>{t("columns.amountSpent")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {orders.data.shoptifyOrders.nodes.map((order) => (
                  <TableRow key={order.id}>
                    <TableCell>{order.orderNumber ?? order.id}</TableCell>
                    <TableCell>{order.financialStatus ?? "—"}</TableCell>
                    <TableCell>
                      {money(order.totalPrice, order.currency)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <p className="mt-2 text-sm text-muted-foreground">
              {t("detail.noOrders")}
            </p>
          )}
        </section>
      ) : null}

      {editing ? (
        <Dialog open onOpenChange={() => setEditing(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{t("review")}</DialogTitle>
              <DialogDescription>{t("notes")}</DialogDescription>
            </DialogHeader>
            <Textarea
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
            <DialogFooter>
              <Button
                variant="destructive"
                onClick={async () => {
                  await graphqlRequest(SHOPTIFY_SET_CUSTOMER_FLAGS_MUTATION, {
                    variables: {
                      input: {
                        customerId: editing.id,
                        isBlacklisted: true,
                        notes,
                      },
                    },
                  });
                  setEditing(null);
                  onReview();
                }}
              >
                {t("blacklistAction")}
              </Button>
              <Button
                variant="outline"
                onClick={async () => {
                  await graphqlRequest(SHOPTIFY_SET_CUSTOMER_FLAGS_MUTATION, {
                    variables: {
                      input: {
                        customerId: editing.id,
                        isBlacklisted: false,
                        notes,
                      },
                    },
                  });
                  setEditing(null);
                  onReview();
                }}
              >
                {t("clearAction")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}
