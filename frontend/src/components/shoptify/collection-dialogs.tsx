"use client";

import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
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
import { Textarea } from "@/components/ui/textarea";
import { graphqlRequest } from "@/lib/mes/client";
import {
  SHOPTIFY_COLLECTION_CREATE_MUTATION,
  SHOPTIFY_COLLECTION_DELETE_MUTATION,
  SHOPTIFY_COLLECTION_REORDER_MUTATION,
  SHOPTIFY_COLLECTION_UPDATE_MUTATION,
  SHOPTIFY_STORE_PRODUCTS_QUERY,
} from "@/lib/mes/queries/shoptify";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import {
  COLLECTION_CONDITION_FIELDS,
  COLLECTION_MATCH_TYPES,
  type ConditionDraft,
} from "./products-view-model";
import { InlineError } from "./surface-kit";

export interface CollectionCondition {
  id: string;
  field: string;
  relation: string;
  values: string[];
}

export interface CollectionSource {
  id: string;
  targetType: string;
  description: string | null;
  matchType: string | null;
  conditionCount: number;
  productIds: string[];
  conditions: CollectionCondition[];
}

export interface CollectionDetail {
  id: string;
  title: string;
  handle: string;
  descriptionHtml: string | null;
  sortOrder: string | null;
  productCount: number;
  sourceType: string | null;
  products: { id: string; title: string }[];
  sources: CollectionSource[];
}

function productSourceOf(
  collection: CollectionDetail | null,
): CollectionSource | null {
  return (
    collection?.sources.find(
      (source) => source.targetType.toUpperCase() === "PRODUCTS",
    ) ??
    collection?.sources[0] ??
    null
  );
}

/** Create or edit a collection, manual or automated. */
export function CollectionEditorDialog({
  storeId,
  collection,
  onOpenChange,
  onSaved,
}: {
  storeId: string;
  collection: CollectionDetail | null;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const t = useTranslations("shoptify.collections");
  const source = productSourceOf(collection);
  const unsupported = Math.max(
    (source?.conditionCount ?? 0) - (source?.conditions.length ?? 0),
    0,
  );
  const [title, setTitle] = useState(collection?.title ?? "");
  const [handle, setHandle] = useState(collection?.handle ?? "");
  const [descriptionHtml, setDescriptionHtml] = useState(
    collection?.descriptionHtml ?? "",
  );
  const [mode, setMode] = useState<"manual" | "automated">(
    collection?.sourceType === "AUTOMATED" ? "automated" : "manual",
  );
  const [matchType, setMatchType] = useState<"ANY" | "ALL">(
    source?.matchType?.toUpperCase() === "ANY" ? "ANY" : "ALL",
  );
  const [conditions, setConditions] = useState<ConditionDraft[]>(() =>
    (source?.conditions ?? []).map((condition) => ({
      key: condition.id,
      field: condition.field,
      values: condition.values.join(", "),
    })),
  );
  const [selected, setSelected] = useState<{ id: string; title: string }[]>(
    () =>
      collection?.products.length
        ? collection.products
        : (source?.productIds ?? []).map((id) => ({ id, title: id })),
  );
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const { data } = useApiQuery<{
    shoptifyStoreProducts: {
      nodes: { id: string; title: string; status: string }[];
    };
  }>(
    SHOPTIFY_STORE_PRODUCTS_QUERY,
    {
      storeId,
      first: 20,
      filter: search.trim() === "" ? undefined : { search: search.trim() },
    },
    { enabled: storeId !== "" && mode === "manual" },
  );
  const candidates = data?.shoptifyStoreProducts.nodes ?? [];

  function addProduct(product: { id: string; title: string }) {
    setSelected((current) =>
      current.some((entry) => entry.id === product.id)
        ? current
        : [...current, product],
    );
  }

  function removeProduct(id: string) {
    setSelected((current) => current.filter((entry) => entry.id !== id));
  }

  function moveProduct(from: number, to: number) {
    setSelected((current) => {
      if (to < 0 || to >= current.length) return current;
      const copy = [...current];
      const [moved] = copy.splice(from, 1);
      if (!moved) return current;
      copy.splice(to, 0, moved);
      return copy;
    });
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setProblem(null);
    setError(null);
    if (title.trim() === "") {
      setProblem(t("problem.title"));
      return;
    }
    if (mode === "automated" && conditions.length === 0) {
      setProblem(t("problem.condition"));
      return;
    }
    const base = {
      storeId,
      title: title.trim(),
      handle: handle.trim() || null,
      descriptionHtml: descriptionHtml.trim() || null,
    };
    const input = unsupported
      ? base
      : mode === "automated"
        ? {
            ...base,
            matchType,
            conditions: conditions
              .map((condition) => ({
                field: condition.field,
                values: condition.values
                  .split(",")
                  .map((value) => value.trim())
                  .filter(Boolean),
                relation: "EQUALS",
              }))
              .filter((condition) => condition.values.length > 0),
          }
        : { ...base, productIds: selected.map((entry) => entry.id) };
    setBusy(true);
    try {
      let savedId = collection?.id ?? "";
      if (collection) {
        const data = await graphqlRequest<{
          shoptifyCollectionUpdate: { id: string };
        }>(SHOPTIFY_COLLECTION_UPDATE_MUTATION, {
          variables: { input: { ...input, id: collection.id } },
        });
        savedId = data.shoptifyCollectionUpdate.id;
      } else {
        const data = await graphqlRequest<{
          shoptifyCollectionCreate: { id: string };
        }>(SHOPTIFY_COLLECTION_CREATE_MUTATION, {
          variables: { input },
        });
        savedId = data.shoptifyCollectionCreate.id;
      }
      if (mode === "manual" && !unsupported && savedId !== "") {
        await graphqlRequest(SHOPTIFY_COLLECTION_REORDER_MUTATION, {
          variables: {
            input: {
              storeId,
              id: savedId,
              moves: selected.map((entry, position) => ({
                id: entry.id,
                newPosition: position + 1,
              })),
            },
          },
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
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {collection ? t("editor.editTitle") : t("createTitle")}
          </DialogTitle>
          <DialogDescription>{t("createDescription")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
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
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="collection-description">
              {t("descriptionLabel")}
            </Label>
            <Textarea
              id="collection-description"
              value={descriptionHtml}
              onChange={(event) => setDescriptionHtml(event.target.value)}
            />
          </div>

          {unsupported > 0 ? (
            <p className="rounded-md border bg-muted/40 p-3 text-sm">
              {t("unsupported", { count: unsupported })}
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="collection-mode">{t("source.label")}</Label>
                  <Select
                    value={mode}
                    onValueChange={(next) =>
                      setMode(String(next) as "manual" | "automated")
                    }
                    items={[
                      { value: "manual", label: t("source.manualLabel") },
                      {
                        value: "automated",
                        label: t("source.automatedLabel"),
                      },
                    ]}
                  >
                    <SelectTrigger id="collection-mode">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="manual">
                        {t("source.manualLabel")}
                      </SelectItem>
                      <SelectItem value="automated">
                        {t("source.automatedLabel")}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {mode === "automated" ? (
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="collection-match">{t("matchType")}</Label>
                    <Select
                      value={matchType}
                      onValueChange={(next) =>
                        setMatchType(String(next) as "ANY" | "ALL")
                      }
                      items={COLLECTION_MATCH_TYPES.map((value) => ({
                        value,
                        label: t(`match.${value}` as never),
                      }))}
                    >
                      <SelectTrigger id="collection-match">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {COLLECTION_MATCH_TYPES.map((value) => (
                          <SelectItem key={value} value={value}>
                            {t(`match.${value}` as never)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : null}
              </div>

              {mode === "manual" ? (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="collection-product-search">
                      {t("members.add")}
                    </Label>
                    <Input
                      id="collection-product-search"
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder={t("members.searchPlaceholder")}
                    />
                  </div>
                  {candidates.length > 0 ? (
                    <div className="flex max-h-40 flex-col gap-1 overflow-y-auto rounded-md border p-2">
                      {candidates
                        .filter(
                          (product) =>
                            !selected.some((entry) => entry.id === product.id),
                        )
                        .map((product) => (
                          <div
                            key={product.id}
                            className="flex items-center justify-between gap-2 text-sm"
                          >
                            <span className="truncate">{product.title}</span>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => addProduct(product)}
                            >
                              <Plus className="size-4" aria-hidden />
                            </Button>
                          </div>
                        ))}
                    </div>
                  ) : null}
                  {selected.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      {t("members.empty")}
                    </p>
                  ) : (
                    <div className="flex flex-col gap-1 rounded-md border p-2">
                      {selected.map((product, index) => (
                        <div
                          key={product.id}
                          className="flex items-center justify-between gap-2 text-sm"
                        >
                          <span className="truncate">{product.title}</span>
                          <div className="flex items-center">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              aria-label={t("members.moveUp")}
                              disabled={index === 0}
                              onClick={() => moveProduct(index, index - 1)}
                            >
                              <ArrowUp className="size-4" aria-hidden />
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              aria-label={t("members.moveDown")}
                              disabled={index === selected.length - 1}
                              onClick={() => moveProduct(index, index + 1)}
                            >
                              <ArrowDown className="size-4" aria-hidden />
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => removeProduct(product.id)}
                            >
                              <Trash2 className="size-4" aria-hidden />
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  <p className="text-sm text-muted-foreground">
                    {t("conditionsHint")}
                  </p>
                  {conditions.map((condition, index) => (
                    <div
                      key={condition.key ?? condition.field}
                      className="grid gap-2 rounded-md border p-2 sm:grid-cols-[1fr_1.5fr_auto]"
                    >
                      <Select
                        value={condition.field}
                        onValueChange={(next) =>
                          setConditions((current) =>
                            current.map((entry, at) =>
                              at === index
                                ? { ...entry, field: String(next) }
                                : entry,
                            ),
                          )
                        }
                        items={COLLECTION_CONDITION_FIELDS.map((field) => ({
                          value: field,
                          label: t(`conditionField.${field}` as never),
                        }))}
                      >
                        <SelectTrigger aria-label={t("conditionFieldLabel")}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {COLLECTION_CONDITION_FIELDS.map((field) => (
                            <SelectItem key={field} value={field}>
                              {t(`conditionField.${field}` as never)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Input
                        aria-label={t("conditionValues")}
                        value={condition.values}
                        onChange={(event) =>
                          setConditions((current) =>
                            current.map((entry, at) =>
                              at === index
                                ? { ...entry, values: event.target.value }
                                : entry,
                            ),
                          )
                        }
                        placeholder={t("conditionValuesHint")}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setConditions((current) =>
                            current.filter((_, at) => at !== index),
                          )
                        }
                      >
                        <Trash2 className="size-4" aria-hidden />
                      </Button>
                    </div>
                  ))}
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      setConditions((current) => [
                        ...current,
                        {
                          key: crypto.randomUUID(),
                          field: "productType",
                          values: "",
                        },
                      ])
                    }
                  >
                    <Plus className="mr-2 size-4" aria-hidden />
                    {t("addCondition")}
                  </Button>
                </div>
              )}
            </>
          )}

          {problem ? (
            <p role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          ) : null}
          <InlineError error={error} />
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={busy || title.trim() === ""}>
              {t("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Deleting a collection never deletes its products. */
export function DeleteCollectionDialog({
  storeId,
  collection,
  onOpenChange,
  onDeleted,
}: {
  storeId: string;
  collection: { id: string; title: string };
  onOpenChange: (open: boolean) => void;
  onDeleted: () => void;
}) {
  const t = useTranslations("shoptify.collections");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await graphqlRequest(SHOPTIFY_COLLECTION_DELETE_MUTATION, {
        variables: { storeId, id: collection.id },
      });
      onDeleted();
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t("deleteTitle", { title: collection.title })}
          </DialogTitle>
          <DialogDescription>{t("deleteDescription")}</DialogDescription>
        </DialogHeader>
        <InlineError error={error} />
        <DialogFooter>
          <Button variant="destructive" onClick={remove} disabled={busy}>
            {t("delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
