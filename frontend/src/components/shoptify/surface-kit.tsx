"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { AppPageHeader } from "@/components/shared/app-page-header";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "@/components/shared/query-states";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SHOPTIFY_STORES_QUERY } from "@/lib/mes/queries/shoptify";
import { useApiQuery } from "@/lib/mes/queries/use-api";

export interface SurfaceStore {
  id: string;
  name: string;
  shopDomain: string;
  managedGroups: string[];
  isActive: boolean;
}

/**
 * The active stores a surface can read. Inactive (archived) stores are hidden
 * everywhere, matching the server's own group predicate.
 */
export function useSurfaceStores() {
  const { data, loading, error } = useApiQuery<{
    shoptifyStores: SurfaceStore[];
  }>(SHOPTIFY_STORES_QUERY, {}, { liveArea: "shoptify" });
  const stores = useMemo(
    () => (data?.shoptifyStores ?? []).filter((store) => store.isActive),
    [data],
  );
  return { stores, loading, error };
}

/** Pick the store a management surface reads; defaults to the first active one. */
export function useSurfaceStore() {
  const { stores, loading, error } = useSurfaceStores();
  const [selected, setSelected] = useState("");
  const storeId = selected || stores[0]?.id || "";
  return { stores, storeId, setStoreId: setSelected, loading, error };
}

/** The sentinel a picker uses for the cross-store mirror view. */
export const ALL_STORES_ID = "all";

export function SurfaceStorePicker({
  stores,
  value,
  onChange,
  allowAll = false,
  id = "surface-store",
}: {
  stores: SurfaceStore[];
  value: string;
  onChange: (storeId: string) => void;
  allowAll?: boolean;
  id?: string;
}) {
  const t = useTranslations("shoptify.management");
  const options = stores.map((store) => ({
    value: store.id,
    label: `${store.name} · ${store.shopDomain}`,
  }));
  if (allowAll) {
    options.unshift({ value: ALL_STORES_ID, label: t("allStores") });
  }
  return (
    <div className="flex w-full max-w-sm flex-col gap-1">
      <Label htmlFor={id}>{t("store")}</Label>
      <Select
        value={value}
        onValueChange={(next) => onChange(String(next))}
        items={options}
      >
        <SelectTrigger id={id}>
          <SelectValue placeholder={t("chooseStore")} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** The explanation a live surface shows while all stores is selected. */
export function AllStoresNotice() {
  const t = useTranslations("shoptify.management");
  return (
    <EmptyState title={t("allStoresTitle")} description={t("liveNeedsStore")} />
  );
}

/**
 * The shared gate above every management section: while the stores load, while
 * they fail, and when none is connected, the section shows one honest state
 * instead of an empty table that looks like "there are no rows".
 */
export function SurfaceGate({
  stores,
  loading,
  error,
  storeId,
  setStoreId,
  children,
}: {
  stores: SurfaceStore[];
  loading: boolean;
  error: unknown;
  storeId: string;
  setStoreId: (id: string) => void;
  children: React.ReactNode;
}) {
  const t = useTranslations("shoptify.management");
  if (loading && stores.length === 0) return <LoadingState />;
  if (error) return <ErrorState error={error} />;
  if (stores.length === 0) {
    return <EmptyState title={t("noStores")} description={t("noStoresHint")} />;
  }
  return (
    <div className="flex flex-col gap-4">
      <SurfaceStorePicker
        stores={stores}
        value={storeId}
        onChange={setStoreId}
      />
      {children}
    </div>
  );
}

/** Cursor paging for a live Shopify list. */
export function SurfacePager({
  hasNextPage,
  canPrevious,
  onNext,
  onPrevious,
  loading,
}: {
  hasNextPage: boolean;
  canPrevious: boolean;
  onNext: () => void;
  onPrevious: () => void;
  loading?: boolean;
}) {
  const t = useTranslations("shoptify.management");
  return (
    <div className="flex items-center justify-end gap-2">
      <Button
        variant="outline"
        size="sm"
        onClick={onPrevious}
        disabled={!canPrevious || loading}
      >
        {t("previous")}
      </Button>
      <Button
        variant="outline"
        size="sm"
        onClick={onNext}
        disabled={!hasNextPage || loading}
      >
        {t("next")}
      </Button>
    </div>
  );
}

export function SurfaceHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description: string;
  actions?: React.ReactNode;
}) {
  const t = useTranslations("shoptify");
  return (
    <AppPageHeader
      eyebrow={t("eyebrow")}
      title={title}
      description={description}
      actions={actions}
    />
  );
}

/** A rejected write: the domain's `VALIDATION_FAILED` message, verbatim. */
export function InlineError({ error }: { error: unknown }) {
  if (!error) return null;
  const message = error instanceof Error ? error.message : String(error);
  return (
    <p role="alert" className="text-sm text-destructive">
      {message}
    </p>
  );
}
