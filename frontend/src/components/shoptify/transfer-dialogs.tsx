"use client";

import { Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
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
  SHOPTIFY_INVENTORY_GRID_QUERY,
  SHOPTIFY_LOCATIONS_QUERY,
  SHOPTIFY_TRANSFER_CREATE_MUTATION,
  SHOPTIFY_TRANSFER_DELETE_MUTATION,
  SHOPTIFY_TRANSFER_EDIT_MUTATION,
  SHOPTIFY_TRANSFER_RECEIVE_MUTATION,
  SHOPTIFY_TRANSFER_SET_ITEMS_MUTATION,
} from "@/lib/mes/queries/shoptify";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import {
  type ReceiptLineDraft,
  receiptDraft,
  receiptInput,
  receiptProblem,
  type ShipmentLine,
} from "./products-view-model";
import { InlineError } from "./surface-kit";

export interface TransferShipment {
  id: string;
  status: string;
  dateReceived: string | null;
  totalQuantity: number;
  receivedQuantity: number;
  rejectedQuantity: number;
  lineItems: ShipmentLine[];
}

export interface TransferDetail {
  id: string;
  name: string;
  status: string;
  totalQuantity: number;
  receivedQuantity: number;
  createdAt: string | null;
  originName: string | null;
  destinationName: string | null;
  note: string | null;
  tags: string[];
  referenceName: string | null;
  shipments: TransferShipment[];
  lineItems: {
    id: string;
    title: string;
    inventoryItemId: string | null;
    totalQuantity: number;
    shippableQuantity: number;
    shippedQuantity: number;
  }[];
}

interface ItemDraft {
  key: string;
  inventoryItemId: string;
  label: string;
  quantity: string;
}

/**
 * Create a draft transfer, or edit a draft's note, reference, and items.
 *
 * Items are picked from the origin location's inventory rows, which is where
 * their inventory item ids and titles come from.
 */
export function TransferEditorDialog({
  storeId,
  transfer,
  onOpenChange,
  onSaved,
}: {
  storeId: string;
  transfer: TransferDetail | null;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const t = useTranslations("shoptify.transfers");
  const { data: locationData } = useApiQuery<{
    shoptifyLocations: { id: string; name: string; isActive: boolean }[];
  }>(SHOPTIFY_LOCATIONS_QUERY, { storeId }, { enabled: storeId !== "" });
  const locations = (locationData?.shoptifyLocations ?? []).filter(
    (location) => location.isActive,
  );
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [note, setNote] = useState(transfer?.note ?? "");
  const [reference, setReference] = useState(transfer?.referenceName ?? "");
  const [items, setItems] = useState<ItemDraft[]>(() =>
    (transfer?.lineItems ?? []).map((line) => ({
      key: line.id,
      inventoryItemId: line.inventoryItemId ?? "",
      label: line.title,
      quantity: String(line.totalQuantity),
    })),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const effectiveOrigin = origin || locations[0]?.id || "";
  const effectiveDestination = destination || locations[1]?.id || "";

  const { data: stockData } = useApiQuery<{
    shoptifyInventoryGrid: {
      nodes: {
        variantId: string;
        productTitle: string;
        sku: string | null;
        inventoryItemId: string | null;
      }[];
    };
  }>(
    SHOPTIFY_INVENTORY_GRID_QUERY,
    { storeId, locationId: effectiveOrigin, first: 50 },
    { enabled: storeId !== "" && effectiveOrigin !== "" && !transfer },
  );
  const stockOptions = useMemo(
    () =>
      (stockData?.shoptifyInventoryGrid.nodes ?? [])
        .filter((row) => row.inventoryItemId)
        .map((row) => ({
          value: row.inventoryItemId as string,
          label: `${row.productTitle} · ${row.sku ?? "—"}`,
        })),
    [stockData],
  );

  function addItem() {
    const first = stockOptions[0];
    setItems((current) => [
      ...current,
      {
        key: crypto.randomUUID(),
        inventoryItemId: first?.value ?? "",
        label: first?.label ?? "",
        quantity: "1",
      },
    ]);
  }

  function updateItem(index: number, patch: Partial<ItemDraft>) {
    setItems((current) =>
      current.map((item, at) => (at === index ? { ...item, ...patch } : item)),
    );
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setProblem(null);
    setError(null);
    const lines = items
      .map((item) => ({
        inventoryItemId: item.inventoryItemId,
        quantity: Number(item.quantity),
      }))
      .filter((line) => line.inventoryItemId !== "" && line.quantity > 0);
    if (lines.length === 0) {
      setProblem(t("problem.items"));
      return;
    }
    if (!transfer && effectiveOrigin === effectiveDestination) {
      setProblem(t("problem.locations"));
      return;
    }
    setBusy(true);
    try {
      if (transfer) {
        await graphqlRequest(SHOPTIFY_TRANSFER_EDIT_MUTATION, {
          variables: {
            input: {
              storeId,
              id: transfer.id,
              note: note.trim() || null,
              referenceName: reference.trim() || null,
            },
          },
        });
        await graphqlRequest(SHOPTIFY_TRANSFER_SET_ITEMS_MUTATION, {
          variables: {
            input: { storeId, id: transfer.id, lineItems: lines },
          },
        });
      } else {
        await graphqlRequest(SHOPTIFY_TRANSFER_CREATE_MUTATION, {
          variables: {
            input: {
              storeId,
              originLocationId: effectiveOrigin,
              destinationLocationId: effectiveDestination,
              note: note.trim() || null,
              referenceName: reference.trim() || null,
              lineItems: lines,
              idempotencyKey: crypto.randomUUID(),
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
            {transfer ? t("editTitle") : t("createTitle")}
          </DialogTitle>
          <DialogDescription>{t("createDescription")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          {!transfer ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <Label htmlFor="transfer-origin">{t("table.origin")}</Label>
                <Select
                  value={effectiveOrigin}
                  onValueChange={(next) => setOrigin(String(next))}
                  items={locations.map((location) => ({
                    value: location.id,
                    label: location.name,
                  }))}
                >
                  <SelectTrigger id="transfer-origin">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {locations.map((location) => (
                      <SelectItem key={location.id} value={location.id}>
                        {location.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="transfer-destination">
                  {t("table.destination")}
                </Label>
                <Select
                  value={effectiveDestination}
                  onValueChange={(next) => setDestination(String(next))}
                  items={locations.map((location) => ({
                    value: location.id,
                    label: location.name,
                  }))}
                >
                  <SelectTrigger id="transfer-destination">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {locations.map((location) => (
                      <SelectItem key={location.id} value={location.id}>
                        {location.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {transfer.originName ?? "—"} → {transfer.destinationName ?? "—"}
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="transfer-reference">{t("reference")}</Label>
              <Input
                id="transfer-reference"
                value={reference}
                onChange={(event) => setReference(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="transfer-note">{t("note")}</Label>
              <Input
                id="transfer-note"
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <Label>{t("items.label")}</Label>
            {items.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("items.empty")}
              </p>
            ) : null}
            {items.map((item, index) => (
              <div
                key={item.key}
                className="grid gap-2 rounded-md border p-2 sm:grid-cols-[1fr_6rem_auto]"
              >
                {transfer ? (
                  <p className="text-sm">{item.label}</p>
                ) : (
                  <Select
                    value={item.inventoryItemId}
                    onValueChange={(next) => {
                      const match = stockOptions.find(
                        (option) => option.value === String(next),
                      );
                      updateItem(index, {
                        inventoryItemId: String(next),
                        label: match?.label ?? "",
                      });
                    }}
                    items={stockOptions}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder={t("items.choose")} />
                    </SelectTrigger>
                    <SelectContent>
                      {stockOptions.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                <Input
                  aria-label={t("quantity")}
                  inputMode="numeric"
                  value={item.quantity}
                  onChange={(event) =>
                    updateItem(index, { quantity: event.target.value })
                  }
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setItems((current) =>
                      current.filter((_, at) => at !== index),
                    )
                  }
                >
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              </div>
            ))}
            {!transfer ? (
              <Button
                type="button"
                variant="outline"
                onClick={addItem}
                disabled={stockOptions.length === 0}
              >
                <Plus className="mr-2 size-4" aria-hidden />
                {t("items.add")}
              </Button>
            ) : null}
          </div>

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
            <Button type="submit" disabled={busy}>
              {transfer ? t("save") : t("create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Receive one shipment, splitting each line into accepted and rejected. */
export function ReceiveTransferDialog({
  storeId,
  transfer,
  onOpenChange,
  onReceived,
}: {
  storeId: string;
  transfer: TransferDetail;
  onOpenChange: (open: boolean) => void;
  onReceived: () => void;
}) {
  const t = useTranslations("shoptify.transfers.receive");
  const shipments = transfer.shipments.filter((shipment) =>
    shipment.lineItems.some((line) => line.unreceivedQuantity > 0),
  );
  const [shipmentId, setShipmentId] = useState(shipments[0]?.id ?? "");
  const shipment =
    shipments.find((entry) => entry.id === shipmentId) ?? shipments[0] ?? null;
  const [lines, setLines] = useState<ReceiptLineDraft[]>(() =>
    shipment ? receiptDraft(shipment) : [],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  function chooseShipment(id: string) {
    setShipmentId(id);
    const next = shipments.find((entry) => entry.id === id);
    setLines(next ? receiptDraft(next) : []);
  }

  function updateLine(index: number, patch: Partial<ReceiptLineDraft>) {
    setLines((current) =>
      current.map((line, at) => (at === index ? { ...line, ...patch } : line)),
    );
  }

  const problem = receiptProblem(lines);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!shipment || problem) return;
    setBusy(true);
    setError(null);
    try {
      await graphqlRequest(SHOPTIFY_TRANSFER_RECEIVE_MUTATION, {
        variables: {
          input: receiptInput({
            storeId,
            transferId: transfer.id,
            shipmentId: shipment.id,
            lines,
          }),
        },
      });
      onReceived();
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("title", { name: transfer.name })}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        {shipments.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("noShipment")}</p>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-3">
            {shipments.length > 1 ? (
              <div className="flex flex-col gap-1">
                <Label htmlFor="receive-shipment">{t("shipment")}</Label>
                <Select
                  value={shipment?.id ?? ""}
                  onValueChange={(next) => chooseShipment(String(next))}
                  items={shipments.map((entry) => ({
                    value: entry.id,
                    label: `${entry.status} · ${entry.totalQuantity}`,
                  }))}
                >
                  <SelectTrigger id="receive-shipment">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {shipments.map((entry) => (
                      <SelectItem key={entry.id} value={entry.id}>
                        {entry.status} · {entry.totalQuantity}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}

            <div className="flex flex-col gap-2">
              {lines.map((line, index) => (
                <div
                  key={line.shipmentLineItemId}
                  className="grid gap-2 rounded-md border p-2 sm:grid-cols-[1fr_5rem_5rem]"
                >
                  <p className="text-sm">
                    {t("line", {
                      number: index + 1,
                      quantity: line.quantity,
                    })}
                  </p>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor={`accepted-${index}`}>{t("accepted")}</Label>
                    <Input
                      id={`accepted-${index}`}
                      inputMode="numeric"
                      value={String(line.accepted)}
                      onChange={(event) =>
                        updateLine(index, {
                          accepted: Number(event.target.value) || 0,
                        })
                      }
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor={`rejected-${index}`}>{t("rejected")}</Label>
                    <Input
                      id={`rejected-${index}`}
                      inputMode="numeric"
                      value={String(line.rejected)}
                      onChange={(event) =>
                        updateLine(index, {
                          rejected: Number(event.target.value) || 0,
                        })
                      }
                    />
                  </div>
                </div>
              ))}
            </div>

            {problem ? (
              <p role="alert" className="text-sm text-destructive">
                {t(problem.problem)}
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
              <Button type="submit" disabled={busy || problem !== null}>
                {t("submit")}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function DeleteTransferDialog({
  storeId,
  transfer,
  onOpenChange,
  onDeleted,
}: {
  storeId: string;
  transfer: { id: string; name: string };
  onOpenChange: (open: boolean) => void;
  onDeleted: () => void;
}) {
  const t = useTranslations("shoptify.transfers");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await graphqlRequest(SHOPTIFY_TRANSFER_DELETE_MUTATION, {
        variables: { storeId, id: transfer.id },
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
          <DialogTitle>{t("deleteTitle", { name: transfer.name })}</DialogTitle>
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
