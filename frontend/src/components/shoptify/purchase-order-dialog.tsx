"use client";

import { useTranslations } from "next-intl";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useCodeLabel } from "./shoptify-format";

export interface PurchaseOrderDetail {
  id: string;
  name: string;
  status: string;
  currency: string;
  orderedAt: string | null;
  createdAt: string | null;
  originName: string | null;
  destinationName: string | null;
  lineItems: { id: string; title: string; totalQuantity: number }[];
  transfers: { id: string; name: string; status: string }[];
}

/** Read-only purchase order detail, including the transfers it produced. */
export function PurchaseOrderDialog({
  order,
  onOpenChange,
}: {
  order: PurchaseOrderDetail;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("shoptify.purchaseOrders");
  const label = useCodeLabel();
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("detailTitle", { name: order.name })}</DialogTitle>
          <DialogDescription>{t("readOnly")}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-2 text-sm sm:grid-cols-2">
          <p>
            {t("table.status")}: {label("status", order.status)}
          </p>
          <p>
            {t("table.origin")}: {order.originName ?? "—"}
          </p>
          <p>
            {t("table.destination")}: {order.destinationName ?? "—"}
          </p>
          <p>
            {t("orderedAt")}: {order.orderedAt ?? "—"}
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">{t("lines")}</p>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("line.title")}</TableHead>
                  <TableHead className="text-right">
                    {t("line.quantity")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {order.lineItems.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={2} className="text-muted-foreground">
                      {t("linesEmpty")}
                    </TableCell>
                  </TableRow>
                ) : (
                  order.lineItems.map((line) => (
                    <TableRow key={line.id}>
                      <TableCell>{line.title}</TableCell>
                      <TableCell className="text-right">
                        {line.totalQuantity}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">{t("transfers")}</p>
          {order.transfers.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("transfersEmpty")}
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {order.transfers.map((transfer) => (
                <Badge key={transfer.id} variant="outline">
                  {transfer.name} · {label("status", transfer.status)}
                </Badge>
              ))}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
