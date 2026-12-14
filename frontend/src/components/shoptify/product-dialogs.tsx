"use client";

import { Plus, Trash2 } from "lucide-react";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { graphqlRequest } from "@/lib/mes/client";
import {
  SHOPTIFY_PRODUCT_CREATE_MUTATION,
  SHOPTIFY_PRODUCT_DELETE_MUTATION,
  SHOPTIFY_PRODUCT_DUPLICATE_MUTATION,
  SHOPTIFY_PRODUCT_UPDATE_MUTATION,
} from "@/lib/mes/queries/shoptify";
import { InlineError } from "./surface-kit";

const STATUSES = ["DRAFT", "ACTIVE", "ARCHIVED", "UNLISTED"] as const;
const POLICIES = ["DENY", "CONTINUE"] as const;

export interface EditableOption {
  id: string;
  name: string;
  position: number;
  values: string[];
}

export interface EditableVariant {
  id: string;
  sku: string | null;
  barcode: string | null;
  price: number;
  compareAtPrice: number | null;
  unitCost: number | null;
  tracked: boolean;
  inventoryPolicy: string;
  inventoryQuantity: number;
  optionValues: { name: string; value: string }[];
}

export interface EditableMedia {
  id: string;
  alt: string | null;
  mediaContentType: string;
  url: string | null;
}

export interface EditableProductDetail {
  id: string;
  title: string;
  handle: string;
  status: string;
  vendor: string | null;
  productType: string | null;
  tags: string[];
  descriptionHtml: string | null;
  options: EditableOption[];
  variants: EditableVariant[];
  media: EditableMedia[];
}

interface OptionDraft {
  key: string;
  name: string;
  values: string;
}

interface VariantDraft {
  key: string;
  id?: string;
  values: string[];
  price: string;
  compareAtPrice: string;
  sku: string;
  barcode: string;
  unitCost: string;
  tracked: boolean;
  inventoryPolicy: string;
  quantity: string;
}

interface MediaDraft {
  key: string;
  url: string;
  alt: string;
}

function major(minor: number | null | undefined): string {
  return minor === null || minor === undefined ? "" : (minor / 100).toFixed(2);
}

function minor(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === "") return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) : null;
}

function splitValues(value: string): string[] {
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/** The options a saved product carries, as the editor's string drafts. */
export function optionDrafts(
  options: readonly EditableOption[],
): OptionDraft[] {
  return options.map((option) => ({
    key: option.id,
    name: option.name,
    values: option.values.join(", "),
  }));
}

/**
 * The variant a saved product carries, aligned to its option order. A variant
 * without a value for an option keeps an empty slot so the editor can show the
 * missing pick instead of silently dropping it.
 */
export function variantDraft(
  variant: EditableVariant | null,
  options: readonly OptionDraft[],
): VariantDraft {
  const values = options.map((option) => {
    const match = variant?.optionValues.find(
      (entry) => entry.name.toLowerCase() === option.name.toLowerCase(),
    );
    return match?.value ?? splitValues(option.values)[0] ?? "";
  });
  return {
    key: variant?.id ?? crypto.randomUUID(),
    id: variant?.id,
    values,
    price: major(variant?.price ?? 0),
    compareAtPrice: major(variant?.compareAtPrice),
    sku: variant?.sku ?? "",
    barcode: variant?.barcode ?? "",
    unitCost: major(variant?.unitCost),
    tracked: variant?.tracked ?? true,
    inventoryPolicy: variant?.inventoryPolicy ?? "DENY",
    quantity: String(variant?.inventoryQuantity ?? 0),
  };
}

/** Whether every variant names a value for every option. */
export function missingVariantOption(
  options: readonly OptionDraft[],
  variants: readonly VariantDraft[],
): number | null {
  for (const [index, variant] of variants.entries()) {
    for (const [position, option] of options.entries()) {
      if (option.name.trim() === "") continue;
      if ((variant.values[position] ?? "").trim() === "") return index;
    }
  }
  return null;
}

/**
 * Create or edit one product with its options, variants, and images in a
 * single `productSet` write. A rejection keeps every draft on screen.
 */
export function ProductDialog({
  storeId,
  product,
  canWrite,
  onOpenChange,
  onSaved,
}: {
  storeId: string;
  product: EditableProductDetail | null;
  canWrite: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const t = useTranslations("shoptify.products");
  const [title, setTitle] = useState(product?.title ?? "");
  const [handle, setHandle] = useState(product?.handle ?? "");
  const [status, setStatus] = useState(product?.status ?? "DRAFT");
  const [vendor, setVendor] = useState(product?.vendor ?? "");
  const [productType, setProductType] = useState(product?.productType ?? "");
  const [tags, setTags] = useState(product?.tags.join(", ") ?? "");
  const [descriptionHtml, setDescriptionHtml] = useState(
    product?.descriptionHtml ?? "",
  );
  const [options, setOptions] = useState<OptionDraft[]>(() =>
    product ? optionDrafts(product.options) : [],
  );
  const [variants, setVariants] = useState<VariantDraft[]>(() =>
    product && product.variants.length > 0
      ? product.variants.map((variant) =>
          variantDraft(variant, optionDrafts(product.options)),
        )
      : [variantDraft(null, [])],
  );
  const [media, setMedia] = useState<EditableMedia[]>(product?.media ?? []);
  const [newMedia, setNewMedia] = useState<MediaDraft[]>([]);
  const [removedMedia, setRemovedMedia] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const namedOptions = options.filter((option) => option.name.trim() !== "");

  function addOption() {
    setOptions((current) => [
      ...current,
      { key: crypto.randomUUID(), name: "", values: "" },
    ]);
    setVariants((current) =>
      current.map((variant) => ({
        ...variant,
        values: [...variant.values, ""],
      })),
    );
  }

  function removeOption(index: number) {
    setOptions((current) => current.filter((_, at) => at !== index));
    setVariants((current) =>
      current.map((variant) => ({
        ...variant,
        values: variant.values.filter((_, at) => at !== index),
      })),
    );
  }

  function addVariant() {
    setVariants((current) => [...current, variantDraft(null, options)]);
  }

  function updateVariant(index: number, patch: Partial<VariantDraft>) {
    setVariants((current) =>
      current.map((variant, at) =>
        at === index ? { ...variant, ...patch } : variant,
      ),
    );
  }

  function updateOptionValue(index: number, value: string, position: number) {
    setVariants((current) =>
      current.map((variant, at) =>
        at === index
          ? {
              ...variant,
              values: variant.values.map((entry, slot) =>
                slot === position ? value : entry,
              ),
            }
          : variant,
      ),
    );
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setProblem(null);
    if (title.trim() === "") {
      setProblem(t("problem.title"));
      return;
    }
    const missing = missingVariantOption(options, variants);
    if (missing !== null) {
      setProblem(t("problem.variantOption", { row: missing + 1 }));
      return;
    }
    const variantPayload = variants.map((variant) => ({
      id: variant.id,
      optionValues: options
        .map((option, position) => ({
          name: option.name.trim(),
          value: (variant.values[position] ?? "").trim(),
        }))
        .filter((entry) => entry.name !== "" && entry.value !== ""),
      price: minor(variant.price) ?? 0,
      compareAtPrice: minor(variant.compareAtPrice),
      sku: variant.sku.trim() || null,
      barcode: variant.barcode.trim() || null,
      unitCost: minor(variant.unitCost),
      tracked: variant.tracked,
      inventoryPolicy: variant.inventoryPolicy,
      quantity: product ? null : Number(variant.quantity) || 0,
    }));
    const base = {
      storeId,
      title: title.trim(),
      handle: handle.trim() || null,
      descriptionHtml: descriptionHtml.trim() || null,
      status,
      vendor: vendor.trim() || null,
      productType: productType.trim() || null,
      tags: splitValues(tags),
      options: namedOptions.map((option) => ({
        name: option.name.trim(),
        values: splitValues(option.values),
      })),
      variants: variantPayload,
      media:
        newMedia.length > 0
          ? newMedia.map((image) => ({
              url: image.url.trim(),
              alt: image.alt.trim() || null,
            }))
          : null,
    };
    setBusy(true);
    try {
      if (product) {
        await graphqlRequest(SHOPTIFY_PRODUCT_UPDATE_MUTATION, {
          variables: {
            input: {
              ...base,
              id: product.id,
              removeMediaIds: removedMedia.length > 0 ? removedMedia : null,
            },
          },
        });
      } else {
        await graphqlRequest(SHOPTIFY_PRODUCT_CREATE_MUTATION, {
          variables: { input: base },
        });
      }
      setNewMedia([]);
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
            {product ? t("editor.editTitle") : t("editor.createTitle")}
          </DialogTitle>
          <DialogDescription>
            {product
              ? t("editor.editDescription")
              : t("editor.createDescription")}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <Tabs defaultValue="details">
            <TabsList variant="line" className="flex-wrap">
              <TabsTrigger value="details">{t("editor.details")}</TabsTrigger>
              <TabsTrigger value="options">{t("editor.options")}</TabsTrigger>
              <TabsTrigger value="variants">{t("editor.variants")}</TabsTrigger>
              <TabsTrigger value="media">{t("editor.media")}</TabsTrigger>
            </TabsList>

            <TabsContent value="details" className="mt-3 flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <Label htmlFor="product-title">{t("field.title")}</Label>
                <Input
                  id="product-title"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="product-handle">{t("field.handle")}</Label>
                  <Input
                    id="product-handle"
                    value={handle}
                    onChange={(event) => setHandle(event.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="product-status">{t("field.status")}</Label>
                  <Select
                    value={status}
                    onValueChange={(next) => setStatus(String(next))}
                    items={STATUSES.map((option) => ({
                      value: option,
                      label: t(`status.${option}` as never),
                    }))}
                  >
                    <SelectTrigger id="product-status">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {STATUSES.map((option) => (
                        <SelectItem key={option} value={option}>
                          {t(`status.${option}` as never)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="product-vendor">{t("field.vendor")}</Label>
                  <Input
                    id="product-vendor"
                    value={vendor}
                    onChange={(event) => setVendor(event.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="product-type">{t("field.type")}</Label>
                  <Input
                    id="product-type"
                    value={productType}
                    onChange={(event) => setProductType(event.target.value)}
                  />
                </div>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="product-tags">{t("field.tags")}</Label>
                <Input
                  id="product-tags"
                  value={tags}
                  onChange={(event) => setTags(event.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  {t("field.tagsHint")}
                </p>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="product-description">
                  {t("field.description")}
                </Label>
                <Textarea
                  id="product-description"
                  value={descriptionHtml}
                  onChange={(event) => setDescriptionHtml(event.target.value)}
                  rows={4}
                />
              </div>
            </TabsContent>

            <TabsContent value="options" className="mt-3 flex flex-col gap-3">
              <p className="text-sm text-muted-foreground">
                {t("editor.optionsHint")}
              </p>
              {options.map((option, index) => (
                <div
                  key={option.key}
                  className="grid gap-3 rounded-md border p-3 sm:grid-cols-[1fr_1.5fr_auto]"
                >
                  <div className="flex flex-col gap-1">
                    <Label htmlFor={`option-name-${index}`}>
                      {t("editor.optionName")}
                    </Label>
                    <Input
                      id={`option-name-${index}`}
                      value={option.name}
                      onChange={(event) =>
                        setOptions((current) =>
                          current.map((entry) =>
                            entry.key === option.key
                              ? { ...entry, name: event.target.value }
                              : entry,
                          ),
                        )
                      }
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor={`option-values-${index}`}>
                      {t("editor.optionValues")}
                    </Label>
                    <Input
                      id={`option-values-${index}`}
                      value={option.values}
                      onChange={(event) =>
                        setOptions((current) =>
                          current.map((entry) =>
                            entry.key === option.key
                              ? { ...entry, values: event.target.value }
                              : entry,
                          ),
                        )
                      }
                    />
                  </div>
                  <div className="flex items-end">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={t("editor.removeOption")}
                      onClick={() => removeOption(index)}
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </Button>
                  </div>
                </div>
              ))}
              <Button type="button" variant="outline" onClick={addOption}>
                <Plus className="mr-2 size-4" aria-hidden />
                {t("editor.addOption")}
              </Button>
            </TabsContent>

            <TabsContent value="variants" className="mt-3 flex flex-col gap-3">
              <p className="text-sm text-muted-foreground">
                {t("editor.variantsHint")}
              </p>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[46rem] text-sm">
                  <thead>
                    <tr className="border-b text-left">
                      {namedOptions.map((option, index) => (
                        <th key={option.name} className="p-2">
                          {option.name ||
                            t("editor.option", { number: index + 1 })}
                        </th>
                      ))}
                      <th className="p-2">{t("editor.price")}</th>
                      <th className="p-2">{t("editor.compareAt")}</th>
                      <th className="p-2">{t("editor.sku")}</th>
                      <th className="p-2">{t("editor.barcode")}</th>
                      <th className="p-2">{t("editor.cost")}</th>
                      <th className="p-2">{t("editor.tracked")}</th>
                      <th className="p-2">{t("editor.policy")}</th>
                      {!product ? (
                        <th className="p-2">{t("editor.quantity")}</th>
                      ) : null}
                      <th className="p-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {variants.map((variant, index) => (
                      <tr key={variant.key} className="border-b">
                        {namedOptions.map((option, position) => {
                          const values = splitValues(option.values);
                          return (
                            <td
                              key={`${variant.key}-${option.name || position}`}
                              className="p-2"
                            >
                              <Select
                                value={variant.values[position] ?? ""}
                                onValueChange={(next) =>
                                  updateOptionValue(
                                    index,
                                    String(next),
                                    position,
                                  )
                                }
                                items={values.map((value) => ({
                                  value,
                                  label: value,
                                }))}
                              >
                                <SelectTrigger className="min-w-28">
                                  <SelectValue
                                    placeholder={t("editor.chooseValue")}
                                  />
                                </SelectTrigger>
                                <SelectContent>
                                  {values.map((value) => (
                                    <SelectItem key={value} value={value}>
                                      {value}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </td>
                          );
                        })}
                        <td className="p-2">
                          <Input
                            aria-label={t("editor.price")}
                            inputMode="decimal"
                            className="w-24"
                            value={variant.price}
                            onChange={(event) =>
                              updateVariant(index, {
                                price: event.target.value,
                              })
                            }
                          />
                        </td>
                        <td className="p-2">
                          <Input
                            aria-label={t("editor.compareAt")}
                            inputMode="decimal"
                            className="w-24"
                            value={variant.compareAtPrice}
                            onChange={(event) =>
                              updateVariant(index, {
                                compareAtPrice: event.target.value,
                              })
                            }
                          />
                        </td>
                        <td className="p-2">
                          <Input
                            aria-label={t("editor.sku")}
                            className="w-28"
                            value={variant.sku}
                            onChange={(event) =>
                              updateVariant(index, { sku: event.target.value })
                            }
                          />
                        </td>
                        <td className="p-2">
                          <Input
                            aria-label={t("editor.barcode")}
                            className="w-28"
                            value={variant.barcode}
                            onChange={(event) =>
                              updateVariant(index, {
                                barcode: event.target.value,
                              })
                            }
                          />
                        </td>
                        <td className="p-2">
                          <Input
                            aria-label={t("editor.cost")}
                            inputMode="decimal"
                            className="w-24"
                            value={variant.unitCost}
                            onChange={(event) =>
                              updateVariant(index, {
                                unitCost: event.target.value,
                              })
                            }
                          />
                        </td>
                        <td className="p-2">
                          <input
                            type="checkbox"
                            aria-label={t("editor.tracked")}
                            checked={variant.tracked}
                            onChange={(event) =>
                              updateVariant(index, {
                                tracked: event.target.checked,
                              })
                            }
                          />
                        </td>
                        <td className="p-2">
                          <Select
                            value={variant.inventoryPolicy}
                            onValueChange={(next) =>
                              updateVariant(index, {
                                inventoryPolicy: String(next),
                              })
                            }
                            items={POLICIES.map((policy) => ({
                              value: policy,
                              label: t(`editor.policies.${policy}` as never),
                            }))}
                          >
                            <SelectTrigger className="min-w-28">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {POLICIES.map((policy) => (
                                <SelectItem key={policy} value={policy}>
                                  {t(`editor.policies.${policy}` as never)}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </td>
                        {!product ? (
                          <td className="p-2">
                            <Input
                              aria-label={t("editor.quantity")}
                              inputMode="numeric"
                              className="w-20"
                              value={variant.quantity}
                              onChange={(event) =>
                                updateVariant(index, {
                                  quantity: event.target.value,
                                })
                              }
                            />
                          </td>
                        ) : null}
                        <td className="p-2">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={t("editor.removeVariant")}
                            disabled={variants.length === 1}
                            onClick={() =>
                              setVariants((current) =>
                                current.filter((_, at) => at !== index),
                              )
                            }
                          >
                            <Trash2 className="size-4" aria-hidden />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Button type="button" variant="outline" onClick={addVariant}>
                <Plus className="mr-2 size-4" aria-hidden />
                {t("editor.addVariant")}
              </Button>
            </TabsContent>

            <TabsContent value="media" className="mt-3 flex flex-col gap-3">
              <p className="text-sm text-muted-foreground">
                {t("editor.mediaHint")}
              </p>
              {media.length === 0 && newMedia.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t("editor.noMedia")}
                </p>
              ) : null}
              <div className="flex flex-col gap-2">
                {media.map((image) => (
                  <div
                    key={image.id}
                    className="flex items-center justify-between gap-3 rounded-md border p-2 text-sm"
                  >
                    <span className="truncate">
                      {image.url ?? t("editor.mediaRemovedPending")}
                      {image.alt ? ` · ${image.alt}` : ""}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setMedia((current) =>
                          current.filter((entry) => entry.id !== image.id),
                        );
                        setRemovedMedia((current) => [...current, image.id]);
                      }}
                    >
                      {t("editor.removeMedia")}
                    </Button>
                  </div>
                ))}
                {newMedia.map((image, index) => (
                  <div
                    key={image.key}
                    className="grid gap-2 rounded-md border p-2 sm:grid-cols-[2fr_1fr_auto]"
                  >
                    <Input
                      aria-label={t("editor.mediaUrl")}
                      placeholder="https://cdn.example.com/image.jpg"
                      value={image.url}
                      onChange={(event) =>
                        setNewMedia((current) =>
                          current.map((entry) =>
                            entry.key === image.key
                              ? { ...entry, url: event.target.value }
                              : entry,
                          ),
                        )
                      }
                    />
                    <Input
                      aria-label={t("editor.mediaAlt")}
                      placeholder={t("editor.mediaAlt")}
                      value={image.alt}
                      onChange={(event) =>
                        setNewMedia((current) =>
                          current.map((entry) =>
                            entry.key === image.key
                              ? { ...entry, alt: event.target.value }
                              : entry,
                          ),
                        )
                      }
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setNewMedia((current) =>
                          current.filter((_, at) => at !== index),
                        )
                      }
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </Button>
                  </div>
                ))}
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  setNewMedia((current) => [
                    ...current,
                    { key: crypto.randomUUID(), url: "", alt: "" },
                  ])
                }
              >
                <Plus className="mr-2 size-4" aria-hidden />
                {t("editor.addMedia")}
              </Button>
            </TabsContent>
          </Tabs>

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
            <Button
              type="submit"
              disabled={busy || !canWrite || title.trim() === ""}
            >
              {t("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface ProductRowRef {
  id: string;
  storeId: string;
  title: string;
}

/** Create a second product from an existing one, with an optional new title. */
export function DuplicateProductDialog({
  product,
  onOpenChange,
  onDuplicated,
}: {
  product: ProductRowRef;
  onOpenChange: (open: boolean) => void;
  onDuplicated: () => void;
}) {
  const t = useTranslations("shoptify.products");
  const [newTitle, setNewTitle] = useState(`${product.title} (copy)`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function duplicate(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await graphqlRequest(SHOPTIFY_PRODUCT_DUPLICATE_MUTATION, {
        variables: {
          input: {
            storeId: product.storeId,
            id: product.id,
            newTitle: newTitle.trim() || null,
          },
        },
      });
      onDuplicated();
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
            {t("duplicateTitle", { title: product.title })}
          </DialogTitle>
          <DialogDescription>{t("duplicateDescription")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={duplicate} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="duplicate-title">{t("duplicateNewTitle")}</Label>
            <Input
              id="duplicate-title"
              value={newTitle}
              onChange={(event) => setNewTitle(event.target.value)}
            />
          </div>
          <InlineError error={error} />
          <DialogFooter>
            <Button type="submit" disabled={busy}>
              {t("duplicate")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function DeleteProductDialog({
  product,
  onOpenChange,
  onDeleted,
}: {
  product: ProductRowRef;
  onOpenChange: (open: boolean) => void;
  onDeleted: () => void;
}) {
  const t = useTranslations("shoptify.products");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await graphqlRequest(SHOPTIFY_PRODUCT_DELETE_MUTATION, {
        variables: {
          input: { storeId: product.storeId, id: product.id },
        },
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
            {t("deleteTitle", { title: product.title })}
          </DialogTitle>
          <DialogDescription>{t("deleteDescription")}</DialogDescription>
        </DialogHeader>
        <InlineError error={error} />
        <DialogFooter>
          <Button variant="destructive" onClick={remove} disabled={busy}>
            {t("confirmDelete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
