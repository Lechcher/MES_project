"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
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
import { graphqlRequest } from "@/lib/mes/client";
import {
  SHOPTIFY_COLLECTIONS_QUERY,
  SHOPTIFY_DISCOUNT_CREATE_MUTATION,
  SHOPTIFY_DISCOUNT_UPDATE_MUTATION,
  SHOPTIFY_SEGMENTS_QUERY,
  SHOPTIFY_STORE_CUSTOMERS_QUERY,
  SHOPTIFY_STORE_PRODUCTS_QUERY,
} from "@/lib/mes/queries/shoptify";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import {
  DISCOUNT_TYPES,
  type Discount,
  type DiscountDraft,
  type DiscountMethod,
  type DiscountRef,
  type DiscountType,
  discountValueLabel,
  draftFromDiscount,
  draftToInput,
  emptyDraft,
} from "./discount-view-model";
import { InlineError } from "./surface-kit";

type PickerKind = "PRODUCTS" | "COLLECTIONS" | "SEGMENTS" | "CUSTOMERS";

/**
 * Base UI's `SelectValue` cannot read the label of an item that is not mounted
 * (each popup lives in a portal), so every trigger prints the label itself
 * instead of falling back to the raw value.
 */
const PURCHASE_LABEL = {
  ONE_TIME: "purchase.oneTime",
  SUBSCRIPTION: "purchase.subscription",
  BOTH: "purchase.both",
} as const satisfies Record<DiscountDraft["purchaseType"], string>;

const ITEMS_MODE_LABEL = {
  PRODUCTS: "items.products",
  COLLECTIONS: "items.collections",
} as const satisfies Record<DiscountDraft["itemsMode"], string>;

const GETS_VALUE_LABEL = {
  PERCENTAGE: "bxgy.percentage",
  AMOUNT: "bxgy.amount",
  FREE: "bxgy.free",
} as const satisfies Record<DiscountDraft["getsValue"], string>;

const DESTINATION_LABEL = {
  ALL: "destination.all",
  SELECTED: "destination.selected",
} as const;

const ELIGIBILITY_LABEL = {
  ALL: "eligibility.all",
  SEGMENTS: "eligibility.segments",
  CUSTOMERS: "eligibility.customers",
  MARKETS: "eligibility.markets",
} as const satisfies Record<DiscountDraft["eligibilityMode"], string>;

const MINIMUM_LABEL = {
  NONE: "minimum.none",
  AMOUNT: "minimum.amount",
  QUANTITY: "minimum.quantity",
} as const satisfies Record<DiscountDraft["minimumKind"], string>;

function usePickerResults(
  storeId: string,
  kind: PickerKind,
  search: string,
  enabled: boolean,
): DiscountRef[] {
  const productQuery = useApiQuery<{
    shoptifyStoreProducts: { nodes: { id: string; title: string }[] };
  }>(
    SHOPTIFY_STORE_PRODUCTS_QUERY,
    { storeId, filter: { search: search || undefined }, first: 10 },
    { enabled: enabled && kind === "PRODUCTS" && storeId !== "" },
  );
  const collectionQuery = useApiQuery<{
    shoptifyCollections: { nodes: { id: string; title: string }[] };
  }>(
    SHOPTIFY_COLLECTIONS_QUERY,
    { storeId, search: search || undefined, first: 10 },
    { enabled: enabled && kind === "COLLECTIONS" && storeId !== "" },
  );
  const segmentQuery = useApiQuery<{
    shoptifySegments: { nodes: { id: string; name: string }[] };
  }>(
    SHOPTIFY_SEGMENTS_QUERY,
    { storeId, first: 50 },
    { enabled: enabled && kind === "SEGMENTS" && storeId !== "" },
  );
  const customerQuery = useApiQuery<{
    shoptifyStoreCustomers: { nodes: { id: string; displayName: string }[] };
  }>(
    SHOPTIFY_STORE_CUSTOMERS_QUERY,
    { storeId, filter: { search: search || undefined }, first: 10 },
    { enabled: enabled && kind === "CUSTOMERS" && storeId !== "" },
  );
  if (kind === "PRODUCTS") {
    return (productQuery.data?.shoptifyStoreProducts.nodes ?? []).map(
      (node) => ({
        id: node.id,
        title: node.title,
      }),
    );
  }
  if (kind === "COLLECTIONS") {
    return (collectionQuery.data?.shoptifyCollections.nodes ?? []).map(
      (node) => ({
        id: node.id,
        title: node.title,
      }),
    );
  }
  if (kind === "SEGMENTS") {
    return (segmentQuery.data?.shoptifySegments.nodes ?? [])
      .filter((node) => node.name.toLowerCase().includes(search.toLowerCase()))
      .map((node) => ({ id: node.id, title: node.name }));
  }
  return (customerQuery.data?.shoptifyStoreCustomers.nodes ?? []).map(
    (node) => ({
      id: node.id,
      title: node.displayName,
    }),
  );
}

function DiscountEntityPicker({
  storeId,
  kind,
  selected,
  onChange,
  label,
}: {
  storeId: string;
  kind: PickerKind;
  selected: DiscountRef[];
  onChange: (next: DiscountRef[]) => void;
  label: string;
}) {
  const t = useTranslations("shoptify.discounts");
  const [search, setSearch] = useState("");
  const results = usePickerResults(storeId, kind, search, true);
  const options = results.filter(
    (result) => !selected.some((entry) => entry.id === result.id),
  );
  return (
    <div className="flex flex-col gap-2">
      <Label>{label}</Label>
      <div className="flex gap-2">
        <Input
          value={search}
          placeholder={t("picker.search")}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Select
          value=""
          onValueChange={(value) => {
            const found = results.find((result) => result.id === value);
            if (found) onChange([...selected, found]);
          }}
        >
          <SelectTrigger className="w-64">
            <SelectValue placeholder={t("picker.add")} />
          </SelectTrigger>
          <SelectContent>
            {options.map((option) => (
              <SelectItem key={option.id} value={option.id}>
                {option.title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {selected.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {selected.map((entry) => (
            <Badge key={entry.id} variant="secondary">
              {entry.title}
              <button
                type="button"
                className="ml-1"
                onClick={() =>
                  onChange(selected.filter((item) => item.id !== entry.id))
                }
              >
                ×
              </button>
            </Badge>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function DiscountDialog({
  storeId,
  discount,
  onOpenChange,
  onSaved,
}: {
  storeId: string;
  discount: Discount | null;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const t = useTranslations("shoptify.discounts");
  const [stage, setStage] = useState<"type" | "form">(
    discount ? "form" : "type",
  );
  const [method, setMethod] = useState<DiscountMethod>(
    discount?.method ?? "CODE",
  );
  const [type, setType] = useState<DiscountType>(
    discount?.type ?? "AMOUNT_OFF_PRODUCTS",
  );
  const [draft, setDraft] = useState<DiscountDraft>(
    discount
      ? draftFromDiscount(discount)
      : emptyDraft("AMOUNT_OFF_PRODUCTS", "CODE"),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const patch = (next: Partial<DiscountDraft>) =>
    setDraft((current) => ({ ...current, ...next }));

  const isProduct = type === "AMOUNT_OFF_PRODUCTS";
  const isOrder = type === "AMOUNT_OFF_ORDER";
  const isBxgy = type === "BUY_X_GET_Y";
  const isShipping = type === "FREE_SHIPPING";
  const needsCode = method === "CODE";
  const valueMissing =
    !isShipping &&
    !isBxgy &&
    draft.percentage.trim() === "" &&
    draft.amount.trim() === "";
  const itemsMissing =
    (isProduct && draft.itemsRefs.length === 0) ||
    (isBxgy &&
      (draft.buysItemsRefs.length === 0 || draft.getsItemsRefs.length === 0));
  const canSubmit =
    !busy &&
    draft.title.trim() !== "" &&
    (!needsCode || draft.code.trim() !== "") &&
    !valueMissing &&
    !itemsMissing &&
    (!isBxgy ||
      draft.getsValue === "FREE" ||
      (draft.getsValue === "PERCENTAGE"
        ? draft.getsPercentage.trim() !== ""
        : draft.getsAmount.trim() !== ""));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const input = draftToInput(storeId, draft);
      if (discount) {
        await graphqlRequest(SHOPTIFY_DISCOUNT_UPDATE_MUTATION, {
          variables: { input: { ...input, id: discount.id } },
        });
      } else {
        await graphqlRequest(SHOPTIFY_DISCOUNT_CREATE_MUTATION, {
          variables: { input },
        });
      }
      onSaved();
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {discount ? t("editTitle") : t("createTitle")}
          </DialogTitle>
          <DialogDescription>{t("createDescription")}</DialogDescription>
        </DialogHeader>

        {stage === "type" ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <Label>{t("fields.method")}</Label>
              <Select
                value={method}
                onValueChange={(value) => setMethod(value as DiscountMethod)}
              >
                <SelectTrigger>
                  <SelectValue>{t(`method.${method}`)}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="CODE">{t("method.CODE")}</SelectItem>
                  <SelectItem value="AUTOMATIC">
                    {t("method.AUTOMATIC")}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {DISCOUNT_TYPES.map((option) => (
                <button
                  key={option}
                  type="button"
                  className="flex flex-col items-start gap-1 rounded-none border border-border p-3 text-left hover:border-primary"
                  onClick={() => {
                    setType(option);
                    setDraft(emptyDraft(option, method));
                    setStage("form");
                  }}
                >
                  <span className="font-medium">{t(`type.${option}`)}</span>
                  <span className="text-xs text-muted-foreground">
                    {t(`typeHint.${option}`)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <Label>{t("fields.method")}</Label>
                <div className="border border-border px-3 py-2 text-sm">
                  {t(`method.${method}`)} · {t(`type.${type}`)}
                </div>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="discount-title">{t("fields.title")}</Label>
                <Input
                  id="discount-title"
                  value={draft.title}
                  onChange={(event) => patch({ title: event.target.value })}
                />
              </div>
            </div>

            {needsCode ? (
              <div className="flex flex-col gap-1">
                <Label htmlFor="discount-code">{t("fields.code")}</Label>
                <Input
                  id="discount-code"
                  value={draft.code}
                  onChange={(event) => patch({ code: event.target.value })}
                />
              </div>
            ) : null}

            {!isShipping && !isBxgy ? (
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="discount-percentage">
                    {t("fields.percentage")}
                  </Label>
                  <Input
                    id="discount-percentage"
                    inputMode="decimal"
                    value={draft.percentage}
                    onChange={(event) =>
                      patch({ percentage: event.target.value, amount: "" })
                    }
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="discount-amount">{t("fields.amount")}</Label>
                  <Input
                    id="discount-amount"
                    inputMode="decimal"
                    value={draft.amount}
                    onChange={(event) =>
                      patch({ amount: event.target.value, percentage: "" })
                    }
                  />
                </div>
                <label className="flex items-end gap-2 pb-2 text-sm">
                  <input
                    type="checkbox"
                    checked={draft.appliesOnEachItem}
                    onChange={(event) =>
                      patch({ appliesOnEachItem: event.target.checked })
                    }
                  />
                  {t("fields.eachItem")}
                </label>
              </div>
            ) : null}

            <div className="flex flex-col gap-1">
              <Label>{t("fields.purchaseType")}</Label>
              <Select
                value={draft.purchaseType}
                onValueChange={(value) =>
                  patch({
                    purchaseType: value as DiscountDraft["purchaseType"],
                  })
                }
              >
                <SelectTrigger>
                  <SelectValue>
                    {t(PURCHASE_LABEL[draft.purchaseType])}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ONE_TIME">
                    {t("purchase.oneTime")}
                  </SelectItem>
                  <SelectItem value="SUBSCRIPTION">
                    {t("purchase.subscription")}
                  </SelectItem>
                  <SelectItem value="BOTH">{t("purchase.both")}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {isProduct ? (
              <div className="flex flex-col gap-2">
                <Label>{t("fields.appliesTo")}</Label>
                <Select
                  value={draft.itemsMode}
                  onValueChange={(value) =>
                    patch({
                      itemsMode: value as DiscountDraft["itemsMode"],
                      itemsRefs: [],
                    })
                  }
                >
                  <SelectTrigger className="w-64">
                    <SelectValue>
                      {t(ITEMS_MODE_LABEL[draft.itemsMode])}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="PRODUCTS">
                      {t("items.products")}
                    </SelectItem>
                    <SelectItem value="COLLECTIONS">
                      {t("items.collections")}
                    </SelectItem>
                  </SelectContent>
                </Select>
                <DiscountEntityPicker
                  storeId={storeId}
                  kind={draft.itemsMode}
                  selected={draft.itemsRefs}
                  onChange={(itemsRefs) => patch({ itemsRefs })}
                  label={t(
                    draft.itemsMode === "PRODUCTS"
                      ? "items.products"
                      : "items.collections",
                  )}
                />
              </div>
            ) : null}

            {isOrder ? (
              <p className="text-sm text-muted-foreground">
                {t("fields.orderItems")}
              </p>
            ) : null}

            {isBxgy ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-2">
                  <Label>{t("bxgy.buys")}</Label>
                  <Input
                    inputMode="numeric"
                    value={draft.buysQuantity}
                    onChange={(event) =>
                      patch({ buysQuantity: event.target.value })
                    }
                    aria-label={t("bxgy.buysQuantity")}
                  />
                  <Select
                    value={draft.buysItemsMode}
                    onValueChange={(value) =>
                      patch({
                        buysItemsMode: value as DiscountDraft["itemsMode"],
                        buysItemsRefs: [],
                      })
                    }
                  >
                    <SelectTrigger>
                      <SelectValue>
                        {t(ITEMS_MODE_LABEL[draft.buysItemsMode])}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="PRODUCTS">
                        {t("items.products")}
                      </SelectItem>
                      <SelectItem value="COLLECTIONS">
                        {t("items.collections")}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <DiscountEntityPicker
                    storeId={storeId}
                    kind={draft.buysItemsMode}
                    selected={draft.buysItemsRefs}
                    onChange={(buysItemsRefs) => patch({ buysItemsRefs })}
                    label={t("bxgy.buysItems")}
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <Label>{t("bxgy.gets")}</Label>
                  <Input
                    inputMode="numeric"
                    value={draft.getsQuantity}
                    onChange={(event) =>
                      patch({ getsQuantity: event.target.value })
                    }
                    aria-label={t("bxgy.getsQuantity")}
                  />
                  <div className="flex items-center gap-3 text-sm">
                    <Select
                      value={draft.getsValue}
                      onValueChange={(value) =>
                        patch({
                          getsValue: value as DiscountDraft["getsValue"],
                        })
                      }
                    >
                      <SelectTrigger className="w-40">
                        <SelectValue>
                          {t(GETS_VALUE_LABEL[draft.getsValue])}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="PERCENTAGE">
                          {t("bxgy.percentage")}
                        </SelectItem>
                        <SelectItem value="AMOUNT">
                          {t("bxgy.amount")}
                        </SelectItem>
                        <SelectItem value="FREE">{t("bxgy.free")}</SelectItem>
                      </SelectContent>
                    </Select>
                    {draft.getsValue === "PERCENTAGE" ? (
                      <Input
                        inputMode="decimal"
                        value={draft.getsPercentage}
                        onChange={(event) =>
                          patch({ getsPercentage: event.target.value })
                        }
                        aria-label={t("bxgy.getsPercentage")}
                      />
                    ) : draft.getsValue === "AMOUNT" ? (
                      <Input
                        inputMode="decimal"
                        value={draft.getsAmount}
                        onChange={(event) =>
                          patch({ getsAmount: event.target.value })
                        }
                        aria-label={t("bxgy.getsAmount")}
                      />
                    ) : null}
                  </div>
                  <Select
                    value={draft.getsItemsMode}
                    onValueChange={(value) =>
                      patch({
                        getsItemsMode: value as DiscountDraft["itemsMode"],
                        getsItemsRefs: [],
                      })
                    }
                  >
                    <SelectTrigger>
                      <SelectValue>
                        {t(ITEMS_MODE_LABEL[draft.getsItemsMode])}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="PRODUCTS">
                        {t("items.products")}
                      </SelectItem>
                      <SelectItem value="COLLECTIONS">
                        {t("items.collections")}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <DiscountEntityPicker
                    storeId={storeId}
                    kind={draft.getsItemsMode}
                    selected={draft.getsItemsRefs}
                    onChange={(getsItemsRefs) => patch({ getsItemsRefs })}
                    label={t("bxgy.getsItems")}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label>{t("fields.usesPerOrderLimit")}</Label>
                  <Input
                    inputMode="numeric"
                    value={draft.usesPerOrderLimit}
                    onChange={(event) =>
                      patch({ usesPerOrderLimit: event.target.value })
                    }
                  />
                </div>
              </div>
            ) : null}

            {isShipping ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <Label>{t("fields.destination")}</Label>
                  <Select
                    value={draft.destinationAll ? "ALL" : "SELECTED"}
                    onValueChange={(value) =>
                      patch({ destinationAll: value === "ALL" })
                    }
                  >
                    <SelectTrigger>
                      <SelectValue>
                        {t(
                          DESTINATION_LABEL[
                            draft.destinationAll ? "ALL" : "SELECTED"
                          ],
                        )}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">
                        {t("destination.all")}
                      </SelectItem>
                      <SelectItem value="SELECTED">
                        {t("destination.selected")}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="discount-rate">
                    {t("fields.maximumRate")}
                  </Label>
                  <Input
                    id="discount-rate"
                    inputMode="decimal"
                    value={draft.maximumRate}
                    onChange={(event) =>
                      patch({ maximumRate: event.target.value })
                    }
                  />
                </div>
                {!draft.destinationAll ? (
                  <div className="flex flex-col gap-1 sm:col-span-2">
                    <Label htmlFor="discount-countries">
                      {t("fields.countries")}
                    </Label>
                    <Input
                      id="discount-countries"
                      placeholder="US, VN"
                      value={draft.countryCodes}
                      onChange={(event) =>
                        patch({ countryCodes: event.target.value })
                      }
                    />
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="flex flex-col gap-1">
                <Label>{t("fields.eligibility")}</Label>
                <Select
                  value={draft.eligibilityMode}
                  onValueChange={(value) =>
                    patch({
                      eligibilityMode:
                        value as DiscountDraft["eligibilityMode"],
                      eligibilityRefs: [],
                    })
                  }
                >
                  <SelectTrigger>
                    <SelectValue>
                      {t(ELIGIBILITY_LABEL[draft.eligibilityMode])}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">{t("eligibility.all")}</SelectItem>
                    <SelectItem value="SEGMENTS">
                      {t("eligibility.segments")}
                    </SelectItem>
                    <SelectItem value="CUSTOMERS">
                      {t("eligibility.customers")}
                    </SelectItem>
                    <SelectItem value="MARKETS">
                      {t("eligibility.markets")}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1">
                <Label>{t("fields.minimum")}</Label>
                <Select
                  value={draft.minimumKind}
                  onValueChange={(value) =>
                    patch({
                      minimumKind: value as DiscountDraft["minimumKind"],
                    })
                  }
                >
                  <SelectTrigger>
                    <SelectValue>
                      {t(MINIMUM_LABEL[draft.minimumKind])}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="NONE">{t("minimum.none")}</SelectItem>
                    <SelectItem value="AMOUNT">
                      {t("minimum.amount")}
                    </SelectItem>
                    <SelectItem value="QUANTITY">
                      {t("minimum.quantity")}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1">
                <Label>{t("fields.value")}</Label>
                {draft.minimumKind === "AMOUNT" ? (
                  <Input
                    inputMode="decimal"
                    value={draft.minimumAmount}
                    onChange={(event) =>
                      patch({ minimumAmount: event.target.value })
                    }
                  />
                ) : draft.minimumKind === "QUANTITY" ? (
                  <Input
                    inputMode="numeric"
                    value={draft.minimumQuantity}
                    onChange={(event) =>
                      patch({ minimumQuantity: event.target.value })
                    }
                  />
                ) : (
                  <div className="px-3 py-2 text-sm text-muted-foreground">
                    —
                  </div>
                )}
              </div>
            </div>

            {draft.eligibilityMode === "MARKETS" ? (
              <div className="flex flex-col gap-1">
                <Label>{t("eligibility.markets")}</Label>
                <Input
                  value={draft.eligibilityRefs.map((ref) => ref.id).join(", ")}
                  onChange={(event) =>
                    patch({
                      eligibilityRefs: event.target.value
                        .split(",")
                        .map((id) => id.trim())
                        .filter(Boolean)
                        .map((id) => ({ id, title: id })),
                    })
                  }
                />
              </div>
            ) : draft.eligibilityMode !== "ALL" ? (
              <DiscountEntityPicker
                storeId={storeId}
                kind={draft.eligibilityMode}
                selected={draft.eligibilityRefs}
                onChange={(eligibilityRefs) => patch({ eligibilityRefs })}
                label={t(
                  draft.eligibilityMode === "SEGMENTS"
                    ? "eligibility.segments"
                    : "eligibility.customers",
                )}
              />
            ) : null}

            {needsCode ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <Label>{t("fields.usageLimit")}</Label>
                  <Input
                    inputMode="numeric"
                    value={draft.usageLimit}
                    onChange={(event) =>
                      patch({ usageLimit: event.target.value })
                    }
                  />
                </div>
                <label className="flex items-end gap-2 pb-2 text-sm">
                  <input
                    type="checkbox"
                    checked={draft.appliesOnce}
                    onChange={(event) =>
                      patch({ appliesOnce: event.target.checked })
                    }
                  />
                  {t("fields.appliesOnce")}
                </label>
              </div>
            ) : null}

            <div className="flex flex-col gap-2">
              <Label>{t("fields.combinations")}</Label>
              <div className="flex flex-wrap gap-4 text-sm">
                {(
                  [
                    ["productDiscounts", t("combinations.product")],
                    ["orderDiscounts", t("combinations.order")],
                    ["shippingDiscounts", t("combinations.shipping")],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={draft.combinations[key]}
                      onChange={(event) =>
                        patch({
                          combinations: {
                            ...draft.combinations,
                            [key]: event.target.checked,
                          },
                        })
                      }
                    />
                    {label}
                  </label>
                ))}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <Label htmlFor="discount-start">{t("fields.startsAt")}</Label>
                <Input
                  id="discount-start"
                  type="date"
                  value={draft.startsAt}
                  onChange={(event) => patch({ startsAt: event.target.value })}
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="discount-end">{t("fields.endsAt")}</Label>
                <Input
                  id="discount-end"
                  type="date"
                  value={draft.endsAt}
                  onChange={(event) => patch({ endsAt: event.target.value })}
                />
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <Label htmlFor="discount-tags">{t("fields.tags")}</Label>
              <Input
                id="discount-tags"
                value={draft.tags}
                onChange={(event) => patch({ tags: event.target.value })}
              />
            </div>

            <p className="text-xs text-muted-foreground">
              {t("valuePreview")}:{" "}
              {discountValueLabel(
                {
                  type,
                  percentage:
                    draft.percentage === "" ? null : Number(draft.percentage),
                  amount:
                    draft.amount === ""
                      ? null
                      : Math.round(Number(draft.amount) * 100),
                  currency: null,
                  customerBuys: null,
                  getQuantity: Number(draft.getsQuantity || 1),
                },
                (minor) =>
                  minor === null || minor === undefined
                    ? "—"
                    : String(minor / 100),
              )}
            </p>

            <InlineError error={error} />
            <DialogFooter className="gap-2">
              {!discount ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setStage("type")}
                >
                  {t("back")}
                </Button>
              ) : null}
              <Button type="submit" disabled={!canSubmit}>
                {discount ? t("save") : t("create")}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
