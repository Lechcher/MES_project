"use client";

/**
 * Confirmation dialog for an order's lifecycle action.
 *
 * Every action here is a store write, so nothing is sent until the operator
 * confirms; cancel and hold require a reason and show the store's outcome in
 * place when the call fails. The six mutations share one dialog so the wording
 * and the guard rails stay identical wherever the action is offered.
 */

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
import { Field, FieldLabel } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { graphqlRequest } from "@/lib/mes/client";
import {
  SHOPTIFY_ORDER_ARCHIVE_MUTATION,
  SHOPTIFY_ORDER_CANCEL_MUTATION,
  SHOPTIFY_ORDER_HOLD_MUTATION,
  SHOPTIFY_ORDER_MARK_PAID_MUTATION,
  SHOPTIFY_ORDER_RELEASE_MUTATION,
  SHOPTIFY_ORDER_UNARCHIVE_MUTATION,
} from "@/lib/mes/queries/shoptify";
import {
  CANCEL_REASONS,
  HOLD_REASONS,
  type OrderAction,
  type OrderActionTarget,
  orderActionInput,
} from "./order-view-model";
import { useCodeLabel } from "./shoptify-format";

export type { OrderAction, OrderActionTarget };

const MUTATIONS: Record<OrderAction, string> = {
  archive: SHOPTIFY_ORDER_ARCHIVE_MUTATION,
  unarchive: SHOPTIFY_ORDER_UNARCHIVE_MUTATION,
  markPaid: SHOPTIFY_ORDER_MARK_PAID_MUTATION,
  cancel: SHOPTIFY_ORDER_CANCEL_MUTATION,
  hold: SHOPTIFY_ORDER_HOLD_MUTATION,
  release: SHOPTIFY_ORDER_RELEASE_MUTATION,
};

export function OrderActionDialog({
  action,
  target,
  open,
  onOpenChange,
  onDone,
}: {
  action: OrderAction | null;
  target: OrderActionTarget | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const t = useTranslations("shoptify.orders.actions");
  const label = useCodeLabel();
  const [reason, setReason] = useState<string>("CUSTOMER");
  const [holdReason, setHoldReason] = useState<string>("PAYMENT_PENDING");
  const [note, setNote] = useState("");
  const [restock, setRestock] = useState(true);
  const [notifyCustomer, setNotifyCustomer] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!action || !target) return null;

  const isCancel = action === "cancel";
  const isHold = action === "hold";
  const needsForm = isCancel || isHold;

  const input = orderActionInput(action, target, {
    reason,
    restock,
    notifyCustomer,
    staffNote: note,
    holdReason,
    reasonNotes: note,
    notifyMerchant: false,
  });

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await graphqlRequest<Record<string, unknown>>(
        MUTATIONS[action as OrderAction],
        { variables: { input } },
      );
      onDone();
      onOpenChange(false);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t(`${action}.title`, {
              order: target.orderNumber ?? target.id,
            })}
          </DialogTitle>
          <DialogDescription>{t(`${action}.description`)}</DialogDescription>
        </DialogHeader>

        {needsForm ? (
          <div className="flex flex-col gap-3">
            <Field>
              <FieldLabel>{t("reason")}</FieldLabel>
              <Select
                value={isCancel ? reason : holdReason}
                onValueChange={(value) =>
                  isCancel
                    ? setReason(value ?? "CUSTOMER")
                    : setHoldReason(value ?? "PAYMENT_PENDING")
                }
                items={
                  isCancel
                    ? CANCEL_REASONS.map((code) => ({
                        value: code,
                        label: label("cancelReason", code),
                      }))
                    : HOLD_REASONS.map((code) => ({
                        value: code,
                        label: label("holdReason", code),
                      }))
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(isCancel ? CANCEL_REASONS : HOLD_REASONS).map((code) => (
                    <SelectItem key={code} value={code}>
                      {isCancel
                        ? label("cancelReason", code)
                        : label("holdReason", code)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <div className="flex flex-col gap-1">
              <Label htmlFor="order-action-note">{t("note")}</Label>
              <Textarea
                id="order-action-note"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                rows={2}
              />
            </div>

            {isCancel ? (
              <>
                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="order-action-restock">{t("restock")}</Label>
                  <Switch
                    id="order-action-restock"
                    checked={restock}
                    onCheckedChange={setRestock}
                  />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="order-action-notify">
                    {t("notifyCustomer")}
                  </Label>
                  <Switch
                    id="order-action-notify"
                    checked={notifyCustomer}
                    onCheckedChange={setNotifyCustomer}
                  />
                </div>
                <p className="text-xs text-muted-foreground">{t("noRefund")}</p>
              </>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t(`${action}.confirm`)}
          </p>
        )}

        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("cancelAction")}
          </Button>
          <Button onClick={submit} disabled={busy || (isCancel && !reason)}>
            {busy ? t("working") : t("confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
