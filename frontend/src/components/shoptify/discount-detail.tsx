"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { ErrorState, LoadingState } from "@/components/shared/query-states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { graphqlRequest } from "@/lib/mes/client";
import { SYSTEM_AUDIT_LOGS_QUERY } from "@/lib/mes/queries/settings";
import {
  SHOPTIFY_DISCOUNT_ACTIVATE_MUTATION,
  SHOPTIFY_DISCOUNT_CODE_ADD_MUTATION,
  SHOPTIFY_DISCOUNT_CODE_BULK_STATUS_QUERY,
  SHOPTIFY_DISCOUNT_CODE_DELETE_MUTATION,
  SHOPTIFY_DISCOUNT_CODES_QUERY,
  SHOPTIFY_DISCOUNT_DEACTIVATE_MUTATION,
  SHOPTIFY_DISCOUNT_DELETE_MUTATION,
  SHOPTIFY_DISCOUNT_DUPLICATE_MUTATION,
  SHOPTIFY_DISCOUNT_QUERY,
} from "@/lib/mes/queries/shoptify";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import { DiscountDialog } from "./discount-dialogs";
import {
  combinationsLabel,
  type Discount,
  discountValueLabel,
  eligibilityLabel,
  minimumLabel,
} from "./discount-view-model";
import { useCodeLabel, useMoneyFormatter } from "./shoptify-format";
import { InlineError } from "./surface-kit";

interface AuditRow {
  id: string;
  action: string;
  createdAt: string;
  user: { fullName: string | null; email: string | null } | null;
}

export function DiscountDetail({
  storeId,
  discountId,
  onClose,
  onChanged,
  onOpenDiscount,
}: {
  storeId: string;
  discountId: string;
  onClose: () => void;
  onChanged: () => void;
  onOpenDiscount?: (id: string) => void;
}) {
  const t = useTranslations("shoptify.discounts");
  const money = useMoneyFormatter();
  const label = useCodeLabel();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [codes, setCodes] = useState("");
  const [codeStatus, setCodeStatus] = useState<string | null>(null);
  const {
    data,
    loading,
    error: loadError,
    refetch,
  } = useApiQuery<{
    shoptifyDiscount: Discount | null;
  }>(
    SHOPTIFY_DISCOUNT_QUERY,
    { storeId, id: discountId },
    { enabled: storeId !== "" && discountId !== "", liveArea: "shoptify" },
  );
  const discount = data?.shoptifyDiscount ?? null;
  const codeList = useApiQuery<{
    shoptifyDiscountCodes: {
      nodes: { id: string; code: string; usageCount: number }[];
      totalCount: number | null;
    };
  }>(
    SHOPTIFY_DISCOUNT_CODES_QUERY,
    { storeId, discountId, first: 50 },
    {
      enabled: storeId !== "" && discount?.method === "CODE",
      liveArea: "shoptify",
    },
  );
  const audit = useApiQuery<{ systemAuditLogs: { nodes: AuditRow[] } }>(
    SYSTEM_AUDIT_LOGS_QUERY,
    {
      filter: { resourceType: "shoptify_discount", resourceId: discountId },
      offset: 0,
      limit: 10,
    },
    { enabled: discountId !== "" },
  );

  async function run(
    document: string,
    variables: Record<string, unknown>,
  ): Promise<unknown> {
    setError(null);
    try {
      const result = await graphqlRequest(document, { variables });
      await refetch();
      await codeList.refetch();
      onChanged();
      return result;
    } catch (cause) {
      setError(cause);
      return null;
    }
  }

  async function addCodes() {
    const values = codes
      .split(",")
      .map((code) => code.trim())
      .filter(Boolean);
    if (values.length === 0) return;
    const result = (await run(SHOPTIFY_DISCOUNT_CODE_ADD_MUTATION, {
      input: { storeId, discountId, codes: values },
    })) as { shoptifyDiscountCodeAdd?: { id: string } } | null;
    const bulkId = result?.shoptifyDiscountCodeAdd?.id;
    setCodes("");
    if (!bulkId) return;
    const status = await graphqlRequest(
      SHOPTIFY_DISCOUNT_CODE_BULK_STATUS_QUERY,
      {
        variables: { storeId, id: bulkId },
      },
    ).catch(() => null);
    const creation = (
      status as {
        shoptifyDiscountCodeBulkStatus?: {
          importedCount: number;
          failedCount: number;
        };
      } | null
    )?.shoptifyDiscountCodeBulkStatus;
    if (creation) {
      setCodeStatus(
        t("codes.result", {
          imported: creation.importedCount,
          failed: creation.failedCount,
        }),
      );
    }
  }

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{discount?.title ?? t("detail.title")}</DialogTitle>
          </DialogHeader>
          {loading && !discount ? <LoadingState /> : null}
          {loadError ? <ErrorState error={loadError} /> : null}
          {discount ? (
            <div className="flex flex-col gap-5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">
                  {label("status", discount.status)}
                </Badge>
                <Badge variant="secondary">
                  {t(`method.${discount.method}`)}
                </Badge>
                <Badge variant="secondary">{t(`type.${discount.type}`)}</Badge>
                {discount.readOnly ? (
                  <Badge variant="secondary">
                    {t(
                      discount.readOnlyReason === "APP_OWNED"
                        ? "readonly.app"
                        : "readonly.expired",
                    )}
                  </Badge>
                ) : null}
              </div>

              <dl className="grid gap-3 sm:grid-cols-3">
                <div>
                  <dt className="text-xs text-muted-foreground">
                    {t("detail.value")}
                  </dt>
                  <dd>{discountValueLabel(discount, money)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    {t("detail.minimum")}
                  </dt>
                  <dd>{minimumLabel(discount, money)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    {t("detail.usage")}
                  </dt>
                  <dd>
                    {discount.performance.used}
                    {discount.usageLimit ? ` / ${discount.usageLimit}` : ""}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    {t("detail.eligibility")}
                  </dt>
                  <dd>
                    {eligibilityLabel(discount, {
                      all: t("eligibility.all"),
                      segments: t("eligibility.segments"),
                      customers: t("eligibility.customers"),
                      markets: t("eligibility.markets"),
                    })}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    {t("detail.combinations")}
                  </dt>
                  <dd>
                    {combinationsLabel(discount, {
                      product: t("combinations.product"),
                      order: t("combinations.order"),
                      shipping: t("combinations.shipping"),
                    })}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    {t("detail.sales")}
                  </dt>
                  <dd>
                    {money(
                      discount.performance.totalSales,
                      discount.performance.currency ?? undefined,
                    )}
                  </dd>
                </div>
              </dl>

              <div className="grid gap-2 text-sm sm:grid-cols-2">
                <div>
                  <span className="text-muted-foreground">
                    {t("fields.startsAt")}:{" "}
                  </span>
                  {discount.startsAt?.slice(0, 10) ?? "—"}
                </div>
                <div>
                  <span className="text-muted-foreground">
                    {t("fields.endsAt")}:{" "}
                  </span>
                  {discount.endsAt?.slice(0, 10) ?? "—"}
                </div>
                {discount.destination ? (
                  <div>
                    <span className="text-muted-foreground">
                      {t("fields.destination")}:{" "}
                    </span>
                    {discount.destination.all
                      ? t("destination.all")
                      : discount.destination.countries.join(", ")}
                  </div>
                ) : null}
                {discount.maximumShippingPrice !== null ? (
                  <div>
                    <span className="text-muted-foreground">
                      {t("fields.maximumRate")}:{" "}
                    </span>
                    {money(
                      discount.maximumShippingPrice,
                      discount.currency ?? undefined,
                    )}
                  </div>
                ) : null}
                {discount.tags.length > 0 ? (
                  <div className="sm:col-span-2">
                    <span className="text-muted-foreground">
                      {t("fields.tags")}:{" "}
                    </span>
                    {discount.tags.join(", ")}
                  </div>
                ) : null}
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  disabled={discount.readOnly}
                  onClick={() => setEditing(true)}
                >
                  {t("edit")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={discount.readOnly}
                  onClick={async () => {
                    const result = (await run(
                      SHOPTIFY_DISCOUNT_DUPLICATE_MUTATION,
                      { storeId, id: discount.id },
                    )) as {
                      shoptifyDiscountDuplicate?: { id: string } | null;
                    } | null;
                    const copyId = result?.shoptifyDiscountDuplicate?.id;
                    if (copyId) onOpenDiscount?.(copyId);
                  }}
                >
                  {t("duplicate")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={discount.readOnly}
                  onClick={() =>
                    run(
                      discount.status.toUpperCase() === "ACTIVE"
                        ? SHOPTIFY_DISCOUNT_DEACTIVATE_MUTATION
                        : SHOPTIFY_DISCOUNT_ACTIVATE_MUTATION,
                      {
                        input: {
                          storeId,
                          id: discount.id,
                          method: discount.method,
                        },
                      },
                    )
                  }
                >
                  {discount.status.toUpperCase() === "ACTIVE"
                    ? t("deactivate")
                    : t("activate")}
                </Button>
                {discount.shareableUrls[0]?.url ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      navigator.clipboard?.writeText(
                        discount.shareableUrls[0]?.url ?? "",
                      )
                    }
                  >
                    {t("share")}
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={discount.readOnly}
                  onClick={async () => {
                    if (!window.confirm(t("deleteConfirm"))) return;
                    const done = await run(SHOPTIFY_DISCOUNT_DELETE_MUTATION, {
                      input: {
                        storeId,
                        id: discount.id,
                        method: discount.method,
                      },
                    });
                    if (done !== null) onClose();
                  }}
                >
                  {t("delete")}
                </Button>
              </div>

              {discount.method === "CODE" ? (
                <section className="flex flex-col gap-2">
                  <h3 className="font-semibold">{t("codes.title")}</h3>
                  <div className="flex flex-wrap gap-2">
                    {(codeList.data?.shoptifyDiscountCodes.nodes ?? []).map(
                      (code) => (
                        <Badge
                          key={code.id}
                          variant="outline"
                          className="gap-1"
                        >
                          <span className="font-mono">{code.code}</span>
                          <span className="text-xs">· {code.usageCount}</span>
                          <button
                            type="button"
                            onClick={() =>
                              run(SHOPTIFY_DISCOUNT_CODE_DELETE_MUTATION, {
                                input: {
                                  storeId,
                                  discountId: discount.id,
                                  codeIds: [code.id],
                                },
                              })
                            }
                          >
                            ×
                          </button>
                        </Badge>
                      ),
                    )}
                  </div>
                  <div className="flex gap-2">
                    <Input
                      value={codes}
                      placeholder={t("codes.placeholder")}
                      onChange={(event) => setCodes(event.target.value)}
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={codes.trim() === ""}
                      onClick={() => addCodes()}
                    >
                      {t("codes.add")}
                    </Button>
                  </div>
                  {codeStatus ? (
                    <p className="text-xs text-muted-foreground">
                      {codeStatus}
                    </p>
                  ) : null}
                </section>
              ) : null}

              <section className="flex flex-col gap-2">
                <h3 className="font-semibold">{t("detail.activity")}</h3>
                {audit.data?.systemAuditLogs.nodes.length ? (
                  <ul className="flex flex-col gap-2 text-sm">
                    {audit.data.systemAuditLogs.nodes.map((row) => (
                      <li key={row.id} className="flex flex-col">
                        <span>{row.action}</span>
                        <span className="text-xs text-muted-foreground">
                          {row.createdAt.slice(0, 19).replace("T", " ")} ·{" "}
                          {row.user?.fullName ?? row.user?.email ?? "—"}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {t("detail.noActivity")}
                  </p>
                )}
              </section>

              <InlineError error={error} />
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
      {editing && discount ? (
        <DiscountDialog
          storeId={storeId}
          discount={discount}
          onOpenChange={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            refetch();
            onChanged();
          }}
        />
      ) : null}
    </>
  );
}
