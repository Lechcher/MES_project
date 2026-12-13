"use client";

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
  SHOPTIFY_PRODUCT_CREATE_MUTATION,
  SHOPTIFY_PRODUCT_DELETE_MUTATION,
  SHOPTIFY_PRODUCT_UPDATE_MUTATION,
} from "@/lib/mes/queries/shoptify";
import { InlineError, type SurfaceStore } from "./surface-kit";

const STATUSES = ["DRAFT", "ACTIVE", "ARCHIVED"] as const;

export interface EditableProduct {
  id: string;
  storeId: string;
  shopifyProductId: string;
  title: string;
  status: string | null;
}

/**
 * Create/edit a product in Shopify, then mirror it into the local catalog.
 * The store is chosen explicitly on create; an existing product keeps its own.
 */
export function ProductDialog({
  product,
  stores,
  onOpenChange,
  onSaved,
}: {
  product: EditableProduct | null;
  stores: SurfaceStore[];
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const t = useTranslations("shoptify.catalog");
  const [storeId, setStoreId] = useState(
    product?.storeId ?? stores[0]?.id ?? "",
  );
  const [title, setTitle] = useState(product?.title ?? "");
  const [handle, setHandle] = useState("");
  const [status, setStatus] = useState(product?.status ?? "DRAFT");
  const [descriptionHtml, setDescriptionHtml] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (product) {
        await graphqlRequest(SHOPTIFY_PRODUCT_UPDATE_MUTATION, {
          variables: {
            input: {
              storeId: product.storeId,
              id: product.shopifyProductId,
              title: title.trim() || null,
              handle: handle.trim() || null,
              status,
              descriptionHtml: descriptionHtml.trim() || null,
            },
          },
        });
      } else {
        await graphqlRequest(SHOPTIFY_PRODUCT_CREATE_MUTATION, {
          variables: {
            input: {
              storeId,
              title: title.trim(),
              handle: handle.trim() || null,
              status,
              descriptionHtml: descriptionHtml.trim() || null,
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
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {product ? t("editTitle") : t("createTitle")}
          </DialogTitle>
          <DialogDescription>
            {product ? t("editDescription") : t("createDescription")}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          {!product ? (
            <div className="flex flex-col gap-1">
              <Label htmlFor="product-store">{t("table.store")}</Label>
              <Select
                value={storeId}
                onValueChange={(next) => setStoreId(String(next))}
                items={stores.map((store) => ({
                  value: store.id,
                  label: store.name,
                }))}
              >
                <SelectTrigger id="product-store">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {stores.map((store) => (
                    <SelectItem key={store.id} value={store.id}>
                      {store.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          <div className="flex flex-col gap-1">
            <Label htmlFor="product-title">{t("fieldTitle")}</Label>
            <Input
              id="product-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="product-handle">{t("fieldHandle")}</Label>
              <Input
                id="product-handle"
                value={handle}
                onChange={(event) => setHandle(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="product-status">{t("fieldStatus")}</Label>
              <Select
                value={status}
                onValueChange={(next) => setStatus(String(next))}
                items={STATUSES.map((option) => ({
                  value: option,
                  label: t(`status.${option}`),
                }))}
              >
                <SelectTrigger id="product-status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STATUSES.map((option) => (
                    <SelectItem key={option} value={option}>
                      {t(`status.${option}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="product-description">{t("fieldDescription")}</Label>
            <Textarea
              id="product-description"
              value={descriptionHtml}
              onChange={(event) => setDescriptionHtml(event.target.value)}
            />
          </div>
          <InlineError error={error} />
          <DialogFooter>
            <Button
              type="submit"
              disabled={busy || title.trim() === "" || storeId === ""}
            >
              {t("save")}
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
  product: EditableProduct;
  onOpenChange: (open: boolean) => void;
  onDeleted: () => void;
}) {
  const t = useTranslations("shoptify.catalog");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await graphqlRequest(SHOPTIFY_PRODUCT_DELETE_MUTATION, {
        variables: {
          input: { storeId: product.storeId, id: product.shopifyProductId },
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
