"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "@/components/shared/query-states";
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
  SHOPTIFY_ABANDONED_CHECKOUTS_QUERY,
  SHOPTIFY_CHECKOUT_TO_DRAFT_MUTATION,
  SHOPTIFY_DRAFT_CALCULATE_MUTATION,
  SHOPTIFY_DRAFT_COMPLETE_MUTATION,
  SHOPTIFY_DRAFT_CREATE_MUTATION,
  SHOPTIFY_DRAFT_DELETE_MUTATION,
  SHOPTIFY_DRAFT_DUPLICATE_MUTATION,
  SHOPTIFY_DRAFT_INVOICE_MUTATION,
  SHOPTIFY_DRAFT_MARK_PAID_MUTATION,
  SHOPTIFY_DRAFTS_QUERY,
} from "@/lib/mes/queries/shoptify";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import {
  checkoutToDraftInput,
  draftInputWithTerms,
  draftInvoiceInput,
} from "./order-view-model";
import { useCodeLabel, useMoneyFormatter } from "./shoptify-format";
import {
  InlineError,
  SurfaceGate,
  SurfaceHeader,
  SurfacePager,
  useSurfaceStore,
} from "./surface-kit";

interface DraftLine {
  title: string;
  quantity: number;
}

interface Draft {
  id: string;
  name: string;
  email: string | null;
  status: string;
  total: number;
  currency: string;
  customerName: string | null;
  lineItems: DraftLine[];
  orderName: string | null;
  invoiceUrl: string | null;
  invoiceSentAt: string | null;
  paymentTermsType: string | null;
  dueInDays: number | null;
  dueNow: boolean;
  dueAt: string | null;
  depositPercentage: number | null;
  createdAt: string | null;
}

const PAGE_SIZE = 25;

export function DraftsPanel() {
  const t = useTranslations("shoptify.drafts");
  const money = useMoneyFormatter();
  const label = useCodeLabel();
  const { stores, storeId, setStoreId, loading, error } = useSurfaceStore();
  const [search, setSearch] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [stack, setStack] = useState<(string | null)[]>([]);
  const [creating, setCreating] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [invoiceTarget, setInvoiceTarget] = useState<Draft | null>(null);

  const variables = {
    storeId,
    first: PAGE_SIZE,
    after: cursor,
    search: search.trim() === "" ? undefined : search.trim(),
  };
  const {
    data,
    loading: listLoading,
    error: listError,
    refetch,
  } = useApiQuery<{
    shoptifyDraftOrders: {
      nodes: Draft[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  }>(SHOPTIFY_DRAFTS_QUERY, variables, {
    enabled: storeId !== "",
    liveArea: "shoptify",
  });

  const connection = data?.shoptifyDraftOrders;
  const drafts = connection?.nodes ?? [];

  function resetPaging() {
    setCursor(null);
    setStack([]);
  }

  async function completeDraft(id: string) {
    setActionError(null);
    setBusyId(id);
    try {
      await graphqlRequest(SHOPTIFY_DRAFT_COMPLETE_MUTATION, {
        variables: { input: { storeId, id } },
      });
      refetch();
    } catch (cause) {
      setActionError(cause);
    } finally {
      setBusyId(null);
    }
  }

  async function deleteDraft(id: string) {
    setActionError(null);
    setBusyId(id);
    try {
      await graphqlRequest(SHOPTIFY_DRAFT_DELETE_MUTATION, {
        variables: { input: { storeId, id } },
      });
      refetch();
    } catch (cause) {
      setActionError(cause);
    } finally {
      setBusyId(null);
    }
  }

  async function runDraftAction(id: string, mutation: string) {
    setActionError(null);
    setBusyId(id);
    try {
      await graphqlRequest(mutation, { variables: { input: { storeId, id } } });
      refetch();
    } catch (cause) {
      setActionError(cause);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <SurfaceHeader title={t("title")} description={t("description")} />
      <SurfaceGate
        stores={stores}
        loading={loading}
        error={error}
        storeId={storeId}
        setStoreId={(id) => {
          setStoreId(id);
          resetPaging();
        }}
      >
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="draft-search">{t("search")}</Label>
            <Input
              id="draft-search"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                resetPaging();
              }}
            />
          </div>
          <Button onClick={() => setCreating(true)}>{t("create")}</Button>
        </div>

        <InlineError error={actionError} />
        {listLoading && drafts.length === 0 ? <LoadingState /> : null}
        {listError ? <ErrorState error={listError} /> : null}
        {!listLoading && !listError && drafts.length === 0 ? (
          <EmptyState title={t("empty")} />
        ) : null}
        {drafts.length > 0 ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("table.name")}</TableHead>
                <TableHead>{t("table.customer")}</TableHead>
                <TableHead>{t("table.items")}</TableHead>
                <TableHead>{t("table.total")}</TableHead>
                <TableHead>{t("table.status")}</TableHead>
                <TableHead>{t("table.paymentTerms")}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {drafts.map((draft) => (
                <TableRow key={draft.id}>
                  <TableCell>{draft.name}</TableCell>
                  <TableCell>
                    {draft.customerName ?? draft.email ?? "—"}
                  </TableCell>
                  <TableCell>
                    {draft.lineItems
                      .map((line) => `${line.quantity}× ${line.title}`)
                      .join(", ") || "—"}
                  </TableCell>
                  <TableCell>{money(draft.total, draft.currency)}</TableCell>
                  <TableCell>
                    <Badge variant="outline">
                      {label("status", draft.status)}
                    </Badge>
                    {draft.invoiceSentAt ? (
                      <span className="ml-2 text-xs text-muted-foreground">
                        {t("invoiceSent")}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {draft.paymentTermsType
                      ? ({
                          RECEIPT: t("terms.receipt"),
                          NET: draft.dueAt
                            ? t("terms.netDue", {
                                days: draft.dueInDays ?? 0,
                                date: draft.dueAt.slice(0, 10),
                              })
                            : t("terms.net", { days: draft.dueInDays ?? 0 }),
                          FIXED: t("terms.fixed", {
                            due: draft.dueAt?.slice(0, 10) ?? "—",
                          }),
                        }[draft.paymentTermsType] ?? t("terms.none"))
                      : "—"}
                    {draft.dueNow && draft.paymentTermsType !== "RECEIPT"
                      ? ` · ${t("dueNow")}`
                      : ""}
                    {draft.depositPercentage
                      ? ` · ${t("deposit", { percent: draft.depositPercentage })}`
                      : ""}
                  </TableCell>
                  <TableCell className="flex justify-end gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === draft.id || Boolean(draft.orderName)}
                      onClick={() => completeDraft(draft.id)}
                    >
                      {t("complete")}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === draft.id || Boolean(draft.orderName)}
                      onClick={() => setInvoiceTarget(draft)}
                    >
                      {t("invoice")}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === draft.id || Boolean(draft.orderName)}
                      onClick={() =>
                        runDraftAction(
                          draft.id,
                          SHOPTIFY_DRAFT_MARK_PAID_MUTATION,
                        )
                      }
                    >
                      {t("markPaid")}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busyId === draft.id}
                      onClick={() =>
                        runDraftAction(
                          draft.id,
                          SHOPTIFY_DRAFT_DUPLICATE_MUTATION,
                        )
                      }
                    >
                      {t("duplicate")}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busyId === draft.id}
                      onClick={() => deleteDraft(draft.id)}
                    >
                      {t("delete")}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : null}
        <SurfacePager
          hasNextPage={connection?.pageInfo.hasNextPage ?? false}
          canPrevious={stack.length > 0}
          loading={listLoading}
          onNext={() => {
            setStack([...stack, cursor]);
            setCursor(connection?.pageInfo.endCursor ?? null);
          }}
          onPrevious={() => {
            const next = [...stack];
            setCursor(next.pop() ?? null);
            setStack(next);
          }}
        />
      </SurfaceGate>

      {invoiceTarget ? (
        <InvoiceDraftDialog
          storeId={storeId}
          draft={invoiceTarget}
          onOpenChange={() => setInvoiceTarget(null)}
          onSent={() => {
            setInvoiceTarget(null);
            refetch();
          }}
        />
      ) : null}

      {creating ? (
        <CreateDraftDialog
          storeId={storeId}
          onOpenChange={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            refetch();
          }}
        />
      ) : null}
    </div>
  );
}

function InvoiceDraftDialog({
  storeId,
  draft,
  onOpenChange,
  onSent,
}: {
  storeId: string;
  draft: Draft;
  onOpenChange: (open: boolean) => void;
  onSent: () => void;
}) {
  const t = useTranslations("shoptify.drafts");
  const [email, setEmail] = useState(draft.email ?? "");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await graphqlRequest(SHOPTIFY_DRAFT_INVOICE_MUTATION, {
        variables: {
          input: draftInvoiceInput(storeId, draft.id, {
            email,
            subject,
            customMessage: message,
          }),
        },
      });
      onSent();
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
          <DialogTitle>{t("invoiceTitle", { name: draft.name })}</DialogTitle>
          <DialogDescription>{t("invoiceDescription")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="invoice-email">{t("email")}</Label>
            <Input
              id="invoice-email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="invoice-subject">{t("invoiceSubject")}</Label>
            <Input
              id="invoice-subject"
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="invoice-message">{t("invoiceMessage")}</Label>
            <Input
              id="invoice-message"
              value={message}
              onChange={(event) => setMessage(event.target.value)}
            />
          </div>
          {draft.invoiceUrl ? (
            <p className="text-sm text-muted-foreground">
              {t("invoiceLink")}:{" "}
              <a
                className="text-primary underline underline-offset-4"
                href={draft.invoiceUrl}
                target="_blank"
                rel="noreferrer"
              >
                {draft.invoiceUrl}
              </a>
            </p>
          ) : null}
          <InlineError error={error} />
          <DialogFooter>
            <Button type="submit" disabled={busy}>
              {busy ? t("sending") : t("sendInvoice")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CreateDraftDialog({
  storeId,
  onOpenChange,
  onCreated,
}: {
  storeId: string;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
}) {
  const t = useTranslations("shoptify.drafts");
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [title, setTitle] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [price, setPrice] = useState("");
  const [termsType, setTermsType] = useState("NONE");
  const [dueInDays, setDueInDays] = useState("30");
  const [dueDate, setDueDate] = useState("");
  const [depositPercent, setDepositPercent] = useState("");
  const [totals, setTotals] = useState<{
    currency: string;
    subtotal: number;
    shipping: number;
    tax: number;
    total: number;
    amountDueNow: number;
    amountDueLater: number;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  function draftInput() {
    return draftInputWithTerms({
      storeId,
      customerEmail: email,
      note,
      termsType: termsType as "NONE" | "RECEIPT" | "NET" | "FIXED",
      dueInDays: Number(dueInDays) || 0,
      dueDate,
      depositPercentage: depositPercent.trim() ? Number(depositPercent) : null,
      lineItems: [
        {
          title: title.trim() || undefined,
          quantity: Number(quantity) || 1,
          originalUnitPrice: price.trim()
            ? Math.round(Number(price) * 100)
            : undefined,
        },
      ],
    });
  }

  async function calculate() {
    setError(null);
    try {
      const result = await graphqlRequest<{
        shoptifyDraftCalculate: typeof totals;
      }>(SHOPTIFY_DRAFT_CALCULATE_MUTATION, {
        variables: { input: draftInput() },
      });
      setTotals(result.shoptifyDraftCalculate);
    } catch (cause) {
      setError(cause);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await graphqlRequest(SHOPTIFY_DRAFT_CREATE_MUTATION, {
        variables: { input: draftInput() },
      });
      onCreated();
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
          <DialogTitle>{t("createTitle")}</DialogTitle>
          <DialogDescription>{t("createDescription")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="draft-email">{t("email")}</Label>
            <Input
              id="draft-email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="draft-note">{t("note")}</Label>
            <Input
              id="draft-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-1 sm:col-span-1">
              <Label htmlFor="draft-item">{t("item")}</Label>
              <Input
                id="draft-item"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="draft-quantity">{t("quantity")}</Label>
              <Input
                id="draft-quantity"
                inputMode="numeric"
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="draft-price">{t("unitPrice")}</Label>
              <Input
                id="draft-price"
                inputMode="decimal"
                value={price}
                onChange={(event) => setPrice(event.target.value)}
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-1">
              <Label>{t("paymentTerms")}</Label>
              <Select
                value={termsType}
                onValueChange={(value) => setTermsType(value ?? "NONE")}
                items={[
                  { value: "NONE", label: t("terms.none") },
                  { value: "RECEIPT", label: t("terms.receipt") },
                  { value: "NET", label: t("terms.net") },
                  { value: "FIXED", label: t("terms.fixed") },
                ]}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="NONE">{t("terms.none")}</SelectItem>
                  <SelectItem value="RECEIPT">{t("terms.receipt")}</SelectItem>
                  <SelectItem value="NET">{t("terms.net")}</SelectItem>
                  <SelectItem value="FIXED">{t("terms.fixed")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {termsType === "NET" ? (
              <div className="flex flex-col gap-1">
                <Label htmlFor="draft-due-days">{t("dueInDays")}</Label>
                <Input
                  id="draft-due-days"
                  inputMode="numeric"
                  value={dueInDays}
                  onChange={(event) => setDueInDays(event.target.value)}
                />
              </div>
            ) : null}
            {termsType === "FIXED" ? (
              <div className="flex flex-col gap-1">
                <Label htmlFor="draft-due-date">{t("dueDate")}</Label>
                <Input
                  id="draft-due-date"
                  type="date"
                  value={dueDate}
                  onChange={(event) => setDueDate(event.target.value)}
                />
              </div>
            ) : null}
            <div className="flex flex-col gap-1">
              <Label htmlFor="draft-deposit">{t("depositPercent")}</Label>
              <Input
                id="draft-deposit"
                inputMode="decimal"
                value={depositPercent}
                onChange={(event) => setDepositPercent(event.target.value)}
              />
            </div>
          </div>
          {totals ? (
            <p className="text-sm text-muted-foreground">
              {t("calculated", {
                total: `${totals.total / 100} ${totals.currency}`,
                dueNow: `${totals.amountDueNow / 100} ${totals.currency}`,
              })}
            </p>
          ) : null}
          <InlineError error={error} />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={calculate}
              disabled={busy || title.trim() === ""}
            >
              {t("calculate")}
            </Button>
            <Button type="submit" disabled={busy || title.trim() === ""}>
              {t("create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface Checkout {
  id: string;
  name: string;
  total: number;
  currency: string;
  customerName: string | null;
  customerEmail: string | null;
  recoveryUrl: string | null;
  lineItemCount: number;
  createdAt: string | null;
}

export function AbandonedCheckoutsPanel() {
  const t = useTranslations("shoptify.checkouts");
  const money = useMoneyFormatter();
  const { stores, storeId, setStoreId, loading, error } = useSurfaceStore();
  const [search, setSearch] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [stack, setStack] = useState<(string | null)[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  async function convertToDraft(id: string) {
    setActionError(null);
    setBusyId(id);
    try {
      await graphqlRequest(SHOPTIFY_CHECKOUT_TO_DRAFT_MUTATION, {
        variables: { input: checkoutToDraftInput(storeId, id) },
      });
    } catch (cause) {
      setActionError(cause);
    } finally {
      setBusyId(null);
    }
  }

  async function copyRecovery(id: string, url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
    } catch (cause) {
      setActionError(cause);
    }
  }

  const {
    data,
    loading: listLoading,
    error: listError,
  } = useApiQuery<{
    shoptifyAbandonedCheckouts: {
      nodes: Checkout[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  }>(
    SHOPTIFY_ABANDONED_CHECKOUTS_QUERY,
    {
      storeId,
      first: PAGE_SIZE,
      after: cursor,
      search: search.trim() === "" ? undefined : search.trim(),
    },
    { enabled: storeId !== "", liveArea: "shoptify" },
  );

  const connection = data?.shoptifyAbandonedCheckouts;
  const checkouts = connection?.nodes ?? [];

  return (
    <div className="flex flex-col gap-4">
      <SurfaceHeader title={t("title")} description={t("description")} />
      <SurfaceGate
        stores={stores}
        loading={loading}
        error={error}
        storeId={storeId}
        setStoreId={(id) => {
          setStoreId(id);
          setCursor(null);
          setStack([]);
        }}
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor="checkout-search">{t("search")}</Label>
          <Input
            id="checkout-search"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setCursor(null);
              setStack([]);
            }}
          />
        </div>
        <InlineError error={actionError} />
        {listLoading && checkouts.length === 0 ? <LoadingState /> : null}
        {listError ? <ErrorState error={listError} /> : null}
        {!listLoading && !listError && checkouts.length === 0 ? (
          <EmptyState title={t("empty")} />
        ) : null}
        {checkouts.length > 0 ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("table.checkout")}</TableHead>
                <TableHead>{t("table.customer")}</TableHead>
                <TableHead>{t("table.items")}</TableHead>
                <TableHead>{t("table.total")}</TableHead>
                <TableHead />
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {checkouts.map((checkout) => (
                <TableRow key={checkout.id}>
                  <TableCell>{checkout.name}</TableCell>
                  <TableCell>
                    {checkout.customerName ?? checkout.customerEmail ?? "—"}
                  </TableCell>
                  <TableCell>{checkout.lineItemCount}</TableCell>
                  <TableCell>
                    {money(checkout.total, checkout.currency)}
                  </TableCell>
                  <TableCell>
                    {checkout.recoveryUrl ? (
                      <a
                        className="text-sm text-primary underline underline-offset-4"
                        href={checkout.recoveryUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {t("recover")}
                      </a>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell className="flex justify-end gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === checkout.id}
                      onClick={() => convertToDraft(checkout.id)}
                    >
                      {t("convert")}
                    </Button>
                    {checkout.recoveryUrl ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          copyRecovery(checkout.id, checkout.recoveryUrl ?? "")
                        }
                      >
                        {copiedId === checkout.id ? t("copied") : t("copyLink")}
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : null}
        <SurfacePager
          hasNextPage={connection?.pageInfo.hasNextPage ?? false}
          canPrevious={stack.length > 0}
          loading={listLoading}
          onNext={() => {
            setStack([...stack, cursor]);
            setCursor(connection?.pageInfo.endCursor ?? null);
          }}
          onPrevious={() => {
            const next = [...stack];
            setCursor(next.pop() ?? null);
            setStack(next);
          }}
        />
      </SurfaceGate>
    </div>
  );
}
