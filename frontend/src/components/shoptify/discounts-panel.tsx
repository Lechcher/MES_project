"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "@/components/shared/query-states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
  SHOPTIFY_DISCOUNT_ACTIVATE_MUTATION,
  SHOPTIFY_DISCOUNT_BULK_MUTATION,
  SHOPTIFY_DISCOUNT_DEACTIVATE_MUTATION,
  SHOPTIFY_DISCOUNT_DELETE_MUTATION,
  SHOPTIFY_DISCOUNT_TAGS_MUTATION,
  SHOPTIFY_DISCOUNTS_QUERY,
  SHOPTIFY_EXPORT_DISCOUNTS_MUTATION,
} from "@/lib/mes/queries/shoptify";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import { DiscountDetail } from "./discount-detail";
import { DiscountDialog } from "./discount-dialogs";
import {
  combinationsLabel,
  DISCOUNT_SORTS,
  DISCOUNT_VIEWS,
  type Discount,
  type DiscountBulkAction,
  type DiscountSortKey,
  type DiscountView,
  discountValueLabel,
  eligibilityLabel,
} from "./discount-view-model";
import { useCodeLabel, useMoneyFormatter } from "./shoptify-format";
import {
  InlineError,
  SurfaceGate,
  SurfaceHeader,
  SurfacePager,
  useSurfaceStore,
} from "./surface-kit";

const PAGE_SIZE = 25;

export function DiscountsPanel() {
  const t = useTranslations("shoptify.discounts");
  const label = useCodeLabel();
  const money = useMoneyFormatter();
  const { stores, storeId, setStoreId, loading, error } = useSurfaceStore();
  const [view, setView] = useState<DiscountView>("ALL");
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<DiscountSortKey>("UPDATED_AT");
  const [direction, setDirection] = useState<"ASC" | "DESC">("DESC");
  const [cursor, setCursor] = useState<string | null>(null);
  const [stack, setStack] = useState<(string | null)[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkTags, setBulkTags] = useState("");
  const [creating, setCreating] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  const {
    data,
    loading: listLoading,
    error: listError,
    refetch,
  } = useApiQuery<{
    shoptifyDiscounts: {
      nodes: Discount[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      totalCount: number | null;
      usedSortInPage: boolean;
    };
  }>(
    SHOPTIFY_DISCOUNTS_QUERY,
    {
      storeId,
      first: PAGE_SIZE,
      after: cursor,
      search: search.trim() === "" ? undefined : search.trim(),
      view,
      sortKey,
      direction,
    },
    { enabled: storeId !== "", liveArea: "shoptify" },
  );

  const connection = data?.shoptifyDiscounts;
  const discounts = connection?.nodes ?? [];
  const allSelected =
    discounts.length > 0 && discounts.every((row) => selected.includes(row.id));

  function resetPaging() {
    setCursor(null);
    setStack([]);
    setSelected([]);
  }

  async function act(discount: Discount, activate: boolean) {
    setActionError(null);
    try {
      await graphqlRequest(
        activate
          ? SHOPTIFY_DISCOUNT_ACTIVATE_MUTATION
          : SHOPTIFY_DISCOUNT_DEACTIVATE_MUTATION,
        {
          variables: {
            input: {
              storeId,
              id: discount.id,
              method: discount.method,
            },
          },
        },
      );
      await refetch();
    } catch (cause) {
      setActionError(cause);
    }
  }

  async function remove(discount: Discount) {
    if (!window.confirm(t("deleteConfirm"))) return;
    setActionError(null);
    try {
      await graphqlRequest(SHOPTIFY_DISCOUNT_DELETE_MUTATION, {
        variables: {
          input: { storeId, id: discount.id, method: discount.method },
        },
      });
      await refetch();
    } catch (cause) {
      setActionError(cause);
    }
  }

  async function bulk(action: DiscountBulkAction) {
    if (selected.length === 0) return;
    if (action === "DELETE" && !window.confirm(t("bulkDeleteConfirm"))) return;
    setActionError(null);
    setNotice(null);
    try {
      const result = (await graphqlRequest(SHOPTIFY_DISCOUNT_BULK_MUTATION, {
        variables: { input: { storeId, ids: selected, action } },
      })) as {
        shoptifyDiscountBulk?: {
          results: { id: string; ok: boolean; message: string | null }[];
          jobId: string | null;
        };
      };
      const outcome = result.shoptifyDiscountBulk;
      const failed = (outcome?.results ?? []).filter((row) => !row.ok);
      setNotice(
        failed.length > 0
          ? failed.map((row) => row.message ?? row.id).join("; ")
          : t("bulk.done"),
      );
      setSelected([]);
      await refetch();
    } catch (cause) {
      setActionError(cause);
    }
  }

  async function addTags() {
    if (selected.length === 0 || bulkTags.trim() === "") return;
    setActionError(null);
    try {
      const result = (await graphqlRequest(SHOPTIFY_DISCOUNT_TAGS_MUTATION, {
        variables: {
          input: {
            storeId,
            ids: selected,
            tags: bulkTags
              .split(",")
              .map((tag) => tag.trim())
              .filter(Boolean),
            mode: "ADD",
          },
        },
      })) as {
        shoptifyDiscountTags?: {
          results: { id: string; ok: boolean; message: string | null }[];
        };
      };
      setNotice(
        result.shoptifyDiscountTags?.results.every((row) => row.ok)
          ? t("bulk.done")
          : t("bulk.done"),
      );
      setBulkTags("");
      setSelected([]);
      await refetch();
    } catch (cause) {
      setActionError(cause);
    }
  }

  async function exportView() {
    setActionError(null);
    try {
      const result = (await graphqlRequest(SHOPTIFY_EXPORT_DISCOUNTS_MUTATION, {
        variables: {
          input: {
            storeId,
            view,
            search: search.trim() === "" ? null : search.trim(),
            sortKey,
            direction,
            format: "XLSX",
          },
        },
      })) as { shoptifyExportDiscounts?: { url: string } };
      const url = result.shoptifyExportDiscounts?.url;
      if (url) window.open(url, "_blank");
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
          resetPaging();
        }}
      >
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">
              {t("fields.view")}
            </span>
            <Select
              value={view}
              onValueChange={(value) => {
                setView(value as DiscountView);
                resetPaging();
              }}
            >
              <SelectTrigger className="w-40">
                <SelectValue>{t(`view.${view}`)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {DISCOUNT_VIEWS.map((option) => (
                  <SelectItem key={option} value={option}>
                    {t(`view.${option}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">{t("search")}</span>
            <Input
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                resetPaging();
              }}
            />
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">
              {t("fields.sort")}
            </span>
            <Select
              value={sortKey}
              onValueChange={(value) => {
                setSortKey(value as DiscountSortKey);
                resetPaging();
              }}
            >
              <SelectTrigger className="w-40">
                <SelectValue>{t(`sort.${sortKey}`)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {DISCOUNT_SORTS.map((option) => (
                  <SelectItem key={option} value={option}>
                    {t(`sort.${option}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button
            variant="outline"
            onClick={() => {
              setDirection(direction === "ASC" ? "DESC" : "ASC");
              resetPaging();
            }}
          >
            {direction === "ASC" ? t("direction.asc") : t("direction.desc")}
          </Button>
          <Button variant="outline" onClick={exportView}>
            {t("export")}
          </Button>
          <Button className="ml-auto" onClick={() => setCreating(true)}>
            {t("create")}
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          <span>
            {t("resultCount", { count: connection?.totalCount ?? 0 })}
          </span>
          {connection?.usedSortInPage ? <span>{t("usedSortNote")}</span> : null}
        </div>

        {selected.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 border border-border p-2">
            <span className="text-sm">
              {t("bulk.selected", { count: selected.length })}
            </span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => bulk("ACTIVATE")}
            >
              {t("activate")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => bulk("DEACTIVATE")}
            >
              {t("deactivate")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => bulk("DELETE")}>
              {t("delete")}
            </Button>
            <Input
              className="w-48"
              value={bulkTags}
              placeholder={t("fields.tags")}
              onChange={(event) => setBulkTags(event.target.value)}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={bulkTags.trim() === ""}
              onClick={addTags}
            >
              {t("bulk.tag")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSelected([])}>
              {t("clear")}
            </Button>
          </div>
        ) : null}

        <InlineError error={actionError} />
        {notice ? <p className="text-sm">{notice}</p> : null}
        {listLoading && discounts.length === 0 ? <LoadingState /> : null}
        {listError ? <ErrorState error={listError} /> : null}
        {!listLoading && !listError && discounts.length === 0 ? (
          <EmptyState title={t("empty")} />
        ) : null}

        {discounts.length > 0 ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>
                  <input
                    type="checkbox"
                    aria-label={t("selectAll")}
                    checked={allSelected}
                    onChange={(event) =>
                      setSelected(
                        event.target.checked
                          ? discounts.map((row) => row.id)
                          : [],
                      )
                    }
                  />
                </TableHead>
                <TableHead>{t("table.title")}</TableHead>
                <TableHead>{t("table.status")}</TableHead>
                <TableHead>{t("table.method")}</TableHead>
                <TableHead>{t("table.type")}</TableHead>
                <TableHead>{t("table.value")}</TableHead>
                <TableHead>{t("table.eligibility")}</TableHead>
                <TableHead>{t("table.combinations")}</TableHead>
                <TableHead>{t("table.used")}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {discounts.map((discount) => {
                const checked = selected.includes(discount.id);
                return (
                  <TableRow key={discount.id}>
                    <TableCell>
                      <input
                        type="checkbox"
                        aria-label={discount.title}
                        checked={checked}
                        onChange={(event) =>
                          setSelected(
                            event.target.checked
                              ? [...selected, discount.id]
                              : selected.filter((id) => id !== discount.id),
                          )
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <button
                        type="button"
                        className="flex flex-col text-left"
                        onClick={() => setDetailId(discount.id)}
                      >
                        <span>{discount.title}</span>
                        <span className="text-xs text-muted-foreground">
                          {discount.code ?? discount.summary ?? ""}
                        </span>
                      </button>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          discount.status.toUpperCase() === "EXPIRED"
                            ? "secondary"
                            : "outline"
                        }
                      >
                        {label("status", discount.status)}
                      </Badge>
                    </TableCell>
                    <TableCell>{t(`method.${discount.method}`)}</TableCell>
                    <TableCell>{t(`type.${discount.type}`)}</TableCell>
                    <TableCell>{discountValueLabel(discount, money)}</TableCell>
                    <TableCell>
                      {eligibilityLabel(discount, {
                        all: t("eligibility.all"),
                        segments: t("eligibility.segments"),
                        customers: t("eligibility.customers"),
                        markets: t("eligibility.markets"),
                      })}
                    </TableCell>
                    <TableCell>
                      {combinationsLabel(discount, {
                        product: t("combinations.product"),
                        order: t("combinations.order"),
                        shipping: t("combinations.shipping"),
                      })}
                    </TableCell>
                    <TableCell>{discount.usageCount ?? 0}</TableCell>
                    <TableCell className="flex justify-end gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setDetailId(discount.id)}
                      >
                        {t("view.open")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={discount.readOnly}
                        onClick={() =>
                          act(
                            discount,
                            discount.status.toUpperCase() !== "ACTIVE",
                          )
                        }
                      >
                        {discount.status.toUpperCase() === "ACTIVE"
                          ? t("deactivate")
                          : t("activate")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={discount.readOnly}
                        onClick={() => remove(discount)}
                      >
                        {t("delete")}
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        ) : null}

        <SurfacePager
          hasNextPage={connection?.pageInfo.hasNextPage ?? false}
          canPrevious={stack.length > 0}
          loading={listLoading}
          onNext={() => {
            setStack([...stack, cursor]);
            setCursor(connection?.pageInfo.endCursor ?? null);
          }}
          onPrevious={() => {
            const next = [...stack];
            setCursor(next.pop() ?? null);
            setStack(next);
          }}
        />
      </SurfaceGate>

      {creating ? (
        <DiscountDialog
          storeId={storeId}
          discount={null}
          onOpenChange={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            refetch();
          }}
        />
      ) : null}

      {detailId ? (
        <DiscountDetail
          storeId={storeId}
          discountId={detailId}
          onClose={() => setDetailId(null)}
          onChanged={() => refetch()}
          onOpenDiscount={(id) => setDetailId(id)}
        />
      ) : null}
    </div>
  );
}
