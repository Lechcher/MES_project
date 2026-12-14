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
import { graphqlRequest } from "@/lib/mes/client";
import {
  SHOPTIFY_INVENTORY_ITEM_UPDATE_MUTATION,
  SHOPTIFY_INVENTORY_SET_MUTATION,
} from "@/lib/mes/queries/shoptify";
import { ADJUST_REASONS, adjustedQuantity } from "./products-view-model";
import { InlineError } from "./surface-kit";

export interface InventoryRow {
  variantId: string;
  productTitle: string;
  sku: string | null;
  inventoryItemId: string | null;
  tracked: boolean;
  unitCost: number | null;
  available: number;
  committed: number;
  onHand: number;
  incoming: number;
  unavailable: number;
}

/**
 * Set an absolute quantity, or adjust by a delta, with the reason Shopify
 * records. The row's current quantity is sent as the conflict check.
 */
export function InventoryAdjustDialog({
  storeId,
  locationId,
  row,
  onOpenChange,
  onAdjusted,
}: {
  storeId: string;
  locationId: string;
  row: InventoryRow;
  onOpenChange: (open: boolean) => void;
  onAdjusted: () => void;
}) {
  const t = useTranslations("shoptify.inventory");
  const [mode, setMode] = useState<"delta" | "absolute">("delta");
  const [quantity, setQuantity] = useState("1");
  const [reason, setReason] = useState<string>("correction");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const amount = Number(quantity);
  const target =
    mode === "delta" ? adjustedQuantity(row.available, amount || 0) : amount;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!row.inventoryItemId) return;
    setBusy(true);
    setError(null);
    try {
      await graphqlRequest(SHOPTIFY_INVENTORY_SET_MUTATION, {
        variables: {
          input: {
            storeId,
            inventoryItemId: row.inventoryItemId,
            locationId,
            quantity: Math.max(target, 0),
            reason,
          },
        },
      });
      onAdjusted();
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
            {t("adjustTitle", { title: row.productTitle })}
          </DialogTitle>
          <DialogDescription>{t("adjustDescription")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            {t("current", { quantity: row.available })}
          </p>
          <div className="flex flex-col gap-1">
            <Label htmlFor="adjust-mode">{t("mode.label")}</Label>
            <Select
              value={mode}
              onValueChange={(next) =>
                setMode(String(next) as "delta" | "absolute")
              }
              items={[
                { value: "delta", label: t("mode.delta") },
                { value: "absolute", label: t("mode.absolute") },
              ]}
            >
              <SelectTrigger id="adjust-mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="delta">{t("mode.delta")}</SelectItem>
                <SelectItem value="absolute">{t("mode.absolute")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="adjust-quantity">
              {mode === "delta" ? t("delta") : t("absolute")}
            </Label>
            <Input
              id="adjust-quantity"
              inputMode="numeric"
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="adjust-reason">{t("reasonLabel")}</Label>
            <Select
              value={reason}
              onValueChange={(next) => setReason(String(next))}
              items={ADJUST_REASONS.map((code) => ({
                value: code,
                label: t(`reason.${code}` as never),
              }))}
            >
              <SelectTrigger id="adjust-reason">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ADJUST_REASONS.map((code) => (
                  <SelectItem key={code} value={code}>
                    {t(`reason.${code}` as never)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <p className="text-sm">
            {t("result", { quantity: Math.max(target, 0) })}
          </p>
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
              disabled={
                busy || !row.inventoryItemId || !Number.isFinite(target)
              }
            >
              {t("apply")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Edit the inventory item's unit cost and tracked flag. */
export function InventoryItemDialog({
  storeId,
  row,
  onOpenChange,
  onSaved,
}: {
  storeId: string;
  row: InventoryRow;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const t = useTranslations("shoptify.inventory");
  const [cost, setCost] = useState(
    row.unitCost === null ? "" : (row.unitCost / 100).toFixed(2),
  );
  const [tracked, setTracked] = useState(row.tracked);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!row.inventoryItemId) return;
    setBusy(true);
    setError(null);
    try {
      await graphqlRequest(SHOPTIFY_INVENTORY_ITEM_UPDATE_MUTATION, {
        variables: {
          input: {
            storeId,
            inventoryItemId: row.inventoryItemId,
            unitCost:
              cost.trim() === "" ? null : Math.round(Number(cost) * 100),
            tracked,
          },
        },
      });
      onSaved();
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
            {t("itemTitle", { title: row.productTitle })}
          </DialogTitle>
          <DialogDescription>{t("itemDescription")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="item-cost">{t("cost")}</Label>
            <Input
              id="item-cost"
              inputMode="decimal"
              value={cost}
              onChange={(event) => setCost(event.target.value)}
            />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={tracked}
              onChange={(event) => setTracked(event.target.checked)}
            />
            {t("tracked")}
          </label>
          <InlineError error={error} />
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={busy || !row.inventoryItemId}>
              {t("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
