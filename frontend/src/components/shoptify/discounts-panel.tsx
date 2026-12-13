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
  SHOPTIFY_DISCOUNT_ACTIVATE_MUTATION,
  SHOPTIFY_DISCOUNT_CREATE_MUTATION,
  SHOPTIFY_DISCOUNT_DEACTIVATE_MUTATION,
  SHOPTIFY_DISCOUNT_DELETE_MUTATION,
  SHOPTIFY_DISCOUNT_UPDATE_MUTATION,
  SHOPTIFY_DISCOUNTS_QUERY,
} from "@/lib/mes/queries/shoptify";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import { useCodeLabel, useMoneyFormatter } from "./shoptify-format";
import {
  InlineError,
  SurfaceGate,
  SurfaceHeader,
  SurfacePager,
  useSurfaceStore,
} from "./surface-kit";

const PAGE_SIZE = 25;

export type DiscountKind =
  | "CODE_BASIC"
  | "AUTOMATIC_BASIC"
  | "CODE_FREE_SHIPPING"
  | "AUTOMATIC_FREE_SHIPPING";

interface Discount {
  id: string;
  kind: DiscountKind;
  title: string;
  status: string;
  startsAt: string | null;
  endsAt: string | null;
  summary: string | null;
  code: string | null;
  percentage: number | null;
  amount: number | null;
  currency: string | null;
  usageLimit: number | null;
  usageCount: number | null;
}

export function DiscountsPanel() {
  const t = useTranslations("shoptify.discounts");
  const money = useMoneyFormatter();
  const label = useCodeLabel();
  const { stores, storeId, setStoreId, loading, error } = useSurfaceStore();
  const [search, setSearch] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [stack, setStack] = useState<(string | null)[]>([]);
  const [editing, setEditing] = useState<Discount | "new" | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  const {
    data,
    loading: listLoading,
    error: listError,
    refetch,
  } = useApiQuery<{
    shoptifyDiscounts: {
      nodes: Discount[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  }>(
    SHOPTIFY_DISCOUNTS_QUERY,
    {
      storeId,
      first: PAGE_SIZE,
      after: cursor,
      search: search.trim() === "" ? undefined : search.trim(),
    },
    { enabled: storeId !== "", liveArea: "shoptify" },
  );

  const connection = data?.shoptifyDiscounts;
  const discounts = connection?.nodes ?? [];

  function isExpired(discount: Discount) {
    return discount.status.toUpperCase() === "EXPIRED";
  }

  async function setState(discount: Discount, activate: boolean) {
    setActionError(null);
    try {
      await graphqlRequest(
        activate
          ? SHOPTIFY_DISCOUNT_ACTIVATE_MUTATION
          : SHOPTIFY_DISCOUNT_DEACTIVATE_MUTATION,
        {
          variables: {
            input: { storeId, id: discount.id, kind: discount.kind },
          },
        },
      );
      refetch();
    } catch (cause) {
      setActionError(cause);
    }
  }

  async function remove(discount: Discount) {
    setActionError(null);
    try {
      await graphqlRequest(SHOPTIFY_DISCOUNT_DELETE_MUTATION, {
        variables: {
          input: { storeId, id: discount.id, kind: discount.kind },
        },
      });
      refetch();
    } catch (cause) {
      setActionError(cause);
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
          setCursor(null);
          setStack([]);
        }}
      >
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="discount-search">{t("search")}</Label>
            <Input
              id="discount-search"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setCursor(null);
                setStack([]);
              }}
            />
          </div>
          <Button onClick={() => setEditing("new")}>{t("create")}</Button>
        </div>
        <InlineError error={actionError} />
        {listLoading && discounts.length === 0 ? <LoadingState /> : null}
        {listError ? <ErrorState error={listError} /> : null}
        {!listLoading && !listError && discounts.length === 0 ? (
          <EmptyState title={t("empty")} />
        ) : null}
        {discounts.length > 0 ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("table.title")}</TableHead>
                <TableHead>{t("table.kind")}</TableHead>
                <TableHead>{t("table.value")}</TableHead>
                <TableHead>{t("table.status")}</TableHead>
                <TableHead>{t("table.usage")}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {discounts.map((discount) => {
                const expired = isExpired(discount);
                return (
                  <TableRow key={discount.id}>
                    <TableCell>
                      <div className="flex flex-col">
                        <span>{discount.title}</span>
                        {discount.code ? (
                          <span className="font-mono text-xs text-muted-foreground">
                            {discount.code}
                          </span>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell>{t(`kind.${discount.kind}`)}</TableCell>
                    <TableCell>
                      {discount.percentage !== null
                        ? `${discount.percentage}%`
                        : discount.amount !== null
                          ? money(
                              discount.amount,
                              discount.currency ?? undefined,
                            )
                          : (discount.summary ?? "—")}
                    </TableCell>
                    <TableCell>
                      <Badge variant={expired ? "secondary" : "outline"}>
                        {label("status", discount.status)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {discount.usageCount ?? 0}
                      {discount.usageLimit ? ` / ${discount.usageLimit}` : ""}
                    </TableCell>
                    <TableCell className="flex justify-end gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={expired}
                        onClick={() => setEditing(discount)}
                      >
                        {t("edit")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={expired}
                        onClick={() =>
                          setState(
                            discount,
                            !discount.status.toUpperCase().includes("ACTIVE"),
                          )
                        }
                      >
                        {discount.status.toUpperCase().includes("ACTIVE")
                          ? t("deactivate")
                          : t("activate")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={expired}
                        onClick={() => remove(discount)}
                      >
                        {t("delete")}
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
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
      {editing ? (
        <DiscountDialog
          storeId={storeId}
          discount={editing === "new" ? null : editing}
          onOpenChange={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refetch();
          }}
        />
      ) : null}
    </div>
  );
}

const KINDS: DiscountKind[] = [
  "CODE_BASIC",
  "AUTOMATIC_BASIC",
  "CODE_FREE_SHIPPING",
  "AUTOMATIC_FREE_SHIPPING",
];

function dateInput(value: string | null): string {
  return value ? value.slice(0, 10) : "";
}

function DiscountDialog({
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
  const [kind, setKind] = useState<DiscountKind>(
    discount?.kind ?? "CODE_BASIC",
  );
  const [title, setTitle] = useState(discount?.title ?? "");
  const [code, setCode] = useState(discount?.code ?? "");
  const [percentage, setPercentage] = useState(
    discount?.percentage !== null && discount?.percentage !== undefined
      ? String(discount.percentage)
      : "",
  );
  const [amount, setAmount] = useState(
    discount?.amount !== null && discount?.amount !== undefined
      ? (discount.amount / 100).toFixed(2)
      : "",
  );
  const [currency, setCurrency] = useState(discount?.currency ?? "USD");
  const [startsAt, setStartsAt] = useState(
    dateInput(discount?.startsAt ?? null) ||
      new Date().toISOString().slice(0, 10),
  );
  const [endsAt, setEndsAt] = useState(dateInput(discount?.endsAt ?? null));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const shipping =
    kind === "CODE_FREE_SHIPPING" || kind === "AUTOMATIC_FREE_SHIPPING";
  const needsCode = kind.startsWith("CODE_");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const input = {
        storeId,
        kind,
        title: title.trim(),
        code: needsCode ? code.trim() : null,
        percentage:
          !shipping && percentage.trim() !== "" ? Number(percentage) : null,
        amount:
          !shipping && percentage.trim() === "" && amount.trim() !== ""
            ? Math.round(Number(amount) * 100)
            : null,
        currency,
        startsAt: new Date(`${startsAt}T00:00:00.000Z`).toISOString(),
        endsAt: endsAt
          ? new Date(`${endsAt}T23:59:59.000Z`).toISOString()
          : null,
      };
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
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {discount ? t("editTitle") : t("createTitle")}
          </DialogTitle>
          <DialogDescription>{t("createDescription")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="discount-kind">{t("table.kind")}</Label>
              <Select
                value={kind}
                onValueChange={(next) => setKind(String(next) as DiscountKind)}
                items={KINDS.map((option) => ({
                  value: option,
                  label: t(`kind.${option}`),
                }))}
              >
                <SelectTrigger id="discount-kind">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {KINDS.map((option) => (
                    <SelectItem key={option} value={option}>
                      {t(`kind.${option}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="discount-title">{t("table.title")}</Label>
              <Input
                id="discount-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>
          </div>
          {needsCode ? (
            <div className="flex flex-col gap-1">
              <Label htmlFor="discount-code">{t("code")}</Label>
              <Input
                id="discount-code"
                value={code}
                onChange={(event) => setCode(event.target.value)}
              />
            </div>
          ) : null}
          {!shipping ? (
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="flex flex-col gap-1">
                <Label htmlFor="discount-percentage">{t("percentage")}</Label>
                <Input
                  id="discount-percentage"
                  inputMode="decimal"
                  value={percentage}
                  onChange={(event) => setPercentage(event.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="discount-amount">{t("amount")}</Label>
                <Input
                  id="discount-amount"
                  inputMode="decimal"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="discount-currency">{t("currency")}</Label>
                <Input
                  id="discount-currency"
                  value={currency}
                  onChange={(event) => setCurrency(event.target.value)}
                />
              </div>
            </div>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="discount-start">{t("startsAt")}</Label>
              <Input
                id="discount-start"
                type="date"
                value={startsAt}
                onChange={(event) => setStartsAt(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="discount-end">{t("endsAt")}</Label>
              <Input
                id="discount-end"
                type="date"
                value={endsAt}
                onChange={(event) => setEndsAt(event.target.value)}
              />
            </div>
          </div>
          <InlineError error={error} />
          <DialogFooter>
            <Button
              type="submit"
              disabled={
                busy ||
                title.trim() === "" ||
                (needsCode && code.trim() === "") ||
                (!shipping && percentage.trim() === "" && amount.trim() === "")
              }
            >
              {discount ? t("edit") : t("create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
