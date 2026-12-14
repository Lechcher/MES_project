"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { graphqlRequest } from "@/lib/mes/client";
import {
  SHOPTIFY_GIFT_CARD_ADJUST_MUTATION,
  SHOPTIFY_GIFT_CARD_DEACTIVATE_MUTATION,
  SHOPTIFY_GIFT_CARD_ISSUE_MUTATION,
  SHOPTIFY_GIFT_CARD_QUERY,
  SHOPTIFY_GIFT_CARD_UPDATE_MUTATION,
} from "@/lib/mes/queries/shoptify";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import { useMoneyFormatter } from "./shoptify-format";
import { InlineError } from "./surface-kit";

export interface GiftCardRow {
  id: string;
  maskedCode: string;
  lastCharacters: string;
  enabled: boolean;
  isRedeemable: boolean;
  balance: number;
  initialValue: number;
  currency: string;
  expiresOn: string | null;
  note: string | null;
  createdAt: string | null;
  customer: {
    id: string;
    displayName: string | null;
    email: string | null;
  } | null;
  transactions: {
    id: string;
    amount: number;
    currency: string;
    processedAt: string | null;
    note: string | null;
  }[];
}

/**
 * Issue a gift card. When the merchant supplies the code, it is shown once
 * after the write with a warning; Shopify never returns a generated code.
 */
export function IssueGiftCardDialog({
  storeId,
  onOpenChange,
  onIssued,
}: {
  storeId: string;
  onOpenChange: (open: boolean) => void;
  onIssued: () => void;
}) {
  const t = useTranslations("shoptify.giftCards");
  const [amount, setAmount] = useState("25");
  const [currency, setCurrency] = useState("USD");
  const [code, setCode] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [note, setNote] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [issued, setIssued] = useState<{ code: string; masked: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const data = await graphqlRequest<{ shoptifyGiftCardIssue: GiftCardRow }>(
        SHOPTIFY_GIFT_CARD_ISSUE_MUTATION,
        {
          variables: {
            input: {
              storeId,
              amount: Math.round(Number(amount) * 100) || 0,
              currency: currency.trim().toUpperCase(),
              code: code.trim() || null,
              note: note.trim() || null,
              expiresOn: expiresOn.trim() || null,
              customerEmail: customerEmail.trim() || null,
            },
          },
        },
      );
      setIssued({
        code: code.trim(),
        masked: `${"•".repeat(4)}${data.shoptifyGiftCardIssue.lastCharacters}`,
      });
      onIssued();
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
          <DialogTitle>{t("issueTitle")}</DialogTitle>
          <DialogDescription>{t("issueDescription")}</DialogDescription>
        </DialogHeader>
        {issued ? (
          <div className="flex flex-col gap-3">
            <Alert>
              <AlertTitle>{t("codeOnceTitle")}</AlertTitle>
              <AlertDescription>
                {issued.code
                  ? t("codeOnce", { code: issued.code })
                  : t("codeGenerated", { masked: issued.masked })}
              </AlertDescription>
            </Alert>
            <p className="text-sm text-muted-foreground">{t("codeWarning")}</p>
            <DialogFooter>
              <Button onClick={() => onOpenChange(false)}>{t("close")}</Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <Label htmlFor="gift-amount">{t("amount")}</Label>
                <Input
                  id="gift-amount"
                  inputMode="decimal"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="gift-currency">{t("currency")}</Label>
                <Input
                  id="gift-currency"
                  value={currency}
                  onChange={(event) => setCurrency(event.target.value)}
                />
              </div>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="gift-code">{t("code")}</Label>
              <Input
                id="gift-code"
                value={code}
                onChange={(event) => setCode(event.target.value)}
              />
              <p className="text-xs text-muted-foreground">{t("codeHint")}</p>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="gift-customer">{t("customerEmail")}</Label>
              <Input
                id="gift-customer"
                type="email"
                value={customerEmail}
                onChange={(event) => setCustomerEmail(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="gift-expires">{t("expiresOn")}</Label>
              <Input
                id="gift-expires"
                type="date"
                value={expiresOn}
                onChange={(event) => setExpiresOn(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="gift-note">{t("note")}</Label>
              <Input
                id="gift-note"
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
            <InlineError error={error} />
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                onClick={() => onOpenChange(false)}
              >
                {t("cancel")}
              </Button>
              <Button type="submit" disabled={busy || Number(amount) <= 0}>
                {t("issue")}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * One gift card: the ledger and, when the viewer may write, the update,
 * credit/debit, and deactivate actions.
 */
export function GiftCardDialog({
  storeId,
  cardId,
  canWrite,
  onOpenChange,
  onChanged,
}: {
  storeId: string;
  cardId: string;
  canWrite: boolean;
  onOpenChange: (open: boolean) => void;
  onChanged: () => void;
}) {
  const t = useTranslations("shoptify.giftCards");
  const money = useMoneyFormatter();
  const [mode, setMode] = useState<
    "detail" | "update" | "adjust" | "deactivate"
  >("detail");
  const [adjustMode, setAdjustMode] = useState<"credit" | "debit">("credit");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [expiresOn, setExpiresOn] = useState<string | null>(null);
  const [customerEmail, setCustomerEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const {
    data,
    loading,
    error: readError,
    refetch,
  } = useApiQuery<{
    shoptifyGiftCard: GiftCardRow | null;
  }>(
    SHOPTIFY_GIFT_CARD_QUERY,
    { storeId, id: cardId },
    {
      enabled: storeId !== "" && cardId !== "",
      liveArea: "shoptify",
    },
  );
  const card = data?.shoptifyGiftCard ?? null;

  function startUpdate() {
    if (!card) return;
    setNote(card.note ?? "");
    setExpiresOn(card.expiresOn ?? null);
    setCustomerEmail(card.customer?.email ?? "");
    setError(null);
    setMode("update");
  }

  async function mutate(
    document: string,
    input: Record<string, unknown>,
  ): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await graphqlRequest(document, { variables: { input } });
      setMode("detail");
      setAmount("");
      setNote("");
      refetch();
      onChanged();
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  async function submitAdjust(event: React.FormEvent) {
    event.preventDefault();
    if (!card) return;
    await mutate(SHOPTIFY_GIFT_CARD_ADJUST_MUTATION, {
      storeId,
      id: card.id,
      amount: Math.round(Number(amount) * 100) || 0,
      currency: card.currency,
      mode: adjustMode,
      note: note.trim() || null,
    });
  }

  async function submitUpdate(event: React.FormEvent) {
    event.preventDefault();
    if (!card) return;
    await mutate(SHOPTIFY_GIFT_CARD_UPDATE_MUTATION, {
      storeId,
      id: card.id,
      note: note.trim() || null,
      expiresOn: expiresOn || null,
      customerEmail: customerEmail.trim() || null,
    });
  }

  async function deactivate() {
    if (!card) return;
    setBusy(true);
    setError(null);
    try {
      await graphqlRequest(SHOPTIFY_GIFT_CARD_DEACTIVATE_MUTATION, {
        variables: { storeId, id: card.id },
      });
      setMode("detail");
      refetch();
      onChanged();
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
          <DialogTitle>
            {t("detailTitle", { code: card?.maskedCode ?? "" })}
          </DialogTitle>
          <DialogDescription>{t("detailDescription")}</DialogDescription>
        </DialogHeader>

        {loading && !card ? <p className="text-sm">{t("loading")}</p> : null}
        {readError ? <InlineError error={readError} /> : null}

        {card ? (
          <div className="flex flex-col gap-4">
            <div className="grid gap-2 text-sm sm:grid-cols-2">
              <p>
                {t("table.balance")}: {money(card.balance, card.currency)}
              </p>
              <p>
                {t("table.initial")}: {money(card.initialValue, card.currency)}
              </p>
              <p>
                {t("table.status")}:{" "}
                {card.enabled
                  ? card.isRedeemable
                    ? t("redeemable")
                    : t("enabled")
                  : t("disabled")}
              </p>
              <p>
                {t("expiresOn")}: {card.expiresOn ?? "—"}
              </p>
              <p>
                {t("note")}: {card.note ?? "—"}
              </p>
              <p>
                {t("customer")}:{" "}
                {card.customer?.displayName ?? card.customer?.email ?? "—"}
              </p>
              <p>
                {t("createdAt")}: {card.createdAt ?? "—"}
              </p>
            </div>

            {mode === "detail" ? (
              <>
                <div className="rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("ledger.date")}</TableHead>
                        <TableHead className="text-right">
                          {t("ledger.amount")}
                        </TableHead>
                        <TableHead>{t("ledger.note")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {card.transactions.length === 0 ? (
                        <TableRow>
                          <TableCell
                            colSpan={3}
                            className="text-muted-foreground"
                          >
                            {t("ledger.empty")}
                          </TableCell>
                        </TableRow>
                      ) : (
                        card.transactions.map((entry) => (
                          <TableRow key={entry.id}>
                            <TableCell>{entry.processedAt ?? "—"}</TableCell>
                            <TableCell className="text-right">
                              {money(entry.amount, entry.currency)}
                            </TableCell>
                            <TableCell>{entry.note ?? "—"}</TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </div>
                {canWrite ? (
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" onClick={startUpdate}>
                      {t("edit")}
                    </Button>
                    <Button
                      size="sm"
                      disabled={!card.enabled}
                      onClick={() => {
                        setAdjustMode("credit");
                        setAmount("");
                        setNote("");
                        setMode("adjust");
                      }}
                    >
                      {t("credit")}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!card.enabled}
                      onClick={() => {
                        setAdjustMode("debit");
                        setAmount("");
                        setNote("");
                        setMode("adjust");
                      }}
                    >
                      {t("debit")}
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={!card.enabled}
                      onClick={() => setMode("deactivate")}
                    >
                      {t("deactivate")}
                    </Button>
                  </div>
                ) : null}
              </>
            ) : null}

            {mode === "update" ? (
              <form onSubmit={submitUpdate} className="flex flex-col gap-3">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="card-note">{t("note")}</Label>
                  <Input
                    id="card-note"
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="card-expires">{t("expiresOn")}</Label>
                  <Input
                    id="card-expires"
                    type="date"
                    value={expiresOn ?? ""}
                    onChange={(event) => setExpiresOn(event.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="card-customer">{t("customerEmail")}</Label>
                  <Input
                    id="card-customer"
                    type="email"
                    value={customerEmail}
                    onChange={(event) => setCustomerEmail(event.target.value)}
                  />
                </div>
                <InlineError error={error} />
                <DialogFooter>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setMode("detail")}
                  >
                    {t("cancel")}
                  </Button>
                  <Button type="submit" disabled={busy}>
                    {t("save")}
                  </Button>
                </DialogFooter>
              </form>
            ) : null}

            {mode === "adjust" ? (
              <form onSubmit={submitAdjust} className="flex flex-col gap-3">
                <p className="text-sm">
                  {adjustMode === "credit" ? t("creditTitle") : t("debitTitle")}
                </p>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="card-amount">{t("amount")}</Label>
                  <Input
                    id="card-amount"
                    inputMode="decimal"
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="card-adjust-note">{t("note")}</Label>
                  <Input
                    id="card-adjust-note"
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                  />
                </div>
                <InlineError error={error} />
                <DialogFooter>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setMode("detail")}
                  >
                    {t("cancel")}
                  </Button>
                  <Button type="submit" disabled={busy || Number(amount) <= 0}>
                    {adjustMode === "credit" ? t("credit") : t("debit")}
                  </Button>
                </DialogFooter>
              </form>
            ) : null}

            {mode === "deactivate" ? (
              <div className="flex flex-col gap-3">
                <p className="text-sm">{t("deactivateConfirm")}</p>
                <InlineError error={error} />
                <DialogFooter>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setMode("detail")}
                  >
                    {t("cancel")}
                  </Button>
                  <Button
                    variant="destructive"
                    disabled={busy}
                    onClick={deactivate}
                  >
                    {t("deactivate")}
                  </Button>
                </DialogFooter>
              </div>
            ) : null}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
