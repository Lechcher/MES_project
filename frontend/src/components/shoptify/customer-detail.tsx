"use client";

import {
  ArrowLeft,
  Merge,
  Pencil,
  Plus,
  Trash2,
  UserRoundCheck,
} from "lucide-react";
import Link from "next/link";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { graphqlRequest } from "@/lib/mes/client";
import { SYSTEM_AUDIT_LOGS_QUERY } from "@/lib/mes/queries/settings";
import {
  SHOPTIFY_STORE_CUSTOMER_ACTIVATION_MUTATION,
  SHOPTIFY_STORE_CUSTOMER_ADDRESS_DEFAULT_MUTATION,
  SHOPTIFY_STORE_CUSTOMER_ADDRESS_DELETE_MUTATION,
  SHOPTIFY_STORE_CUSTOMER_DELETE_MUTATION,
  SHOPTIFY_STORE_CUSTOMER_ERASURE_MUTATION,
  SHOPTIFY_STORE_CUSTOMER_INVITE_MUTATION,
  SHOPTIFY_STORE_CUSTOMER_QUERY,
} from "@/lib/mes/queries/shoptify";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import {
  AddressDialog,
  ConsentDialog,
  CreditDialog,
  CustomerDialog,
  MergeDialog,
  TagsNotesDialog,
  TaxDialog,
} from "./customer-dialogs";
import {
  type CustomerAddress,
  humanizeTaxExemption,
  type StoreCustomerDetail,
  stateLabelKey,
  taxExemptionLabelKey,
} from "./customer-view-model";
import { useMoneyFormatter } from "./shoptify-format";
import { InlineError } from "./surface-kit";

interface AuditRow {
  id: string;
  action: string;
  createdAt: string;
  user: { fullName: string | null; email: string | null } | null;
}

function humanizeAction(action: string): string {
  const tail = action.split(".").slice(-2).join(" ");
  return tail
    .replace(/_/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function CustomerDetail({
  storeId,
  customerId,
  onBack,
  onChanged,
}: {
  storeId: string;
  customerId: string;
  onBack: () => void;
  onChanged: () => void;
}) {
  const t = useTranslations("shoptify.customers");
  const tt = t as unknown as (key: string) => string;
  const money = useMoneyFormatter();
  const { data, loading, error, refetch } = useApiQuery<{
    shoptifyStoreCustomer: StoreCustomerDetail | null;
  }>(
    SHOPTIFY_STORE_CUSTOMER_QUERY,
    { storeId, id: customerId },
    { enabled: storeId !== "" && customerId !== "", liveArea: "shoptify" },
  );
  const audit = useApiQuery<{ systemAuditLogs: { nodes: AuditRow[] } }>(
    SYSTEM_AUDIT_LOGS_QUERY,
    {
      filter: { resourceType: "shoptify_customer", resourceId: customerId },
      offset: 0,
      limit: 10,
    },
    { enabled: customerId !== "" },
  );

  const [dialog, setDialog] = useState<
    | null
    | "edit"
    | "address-new"
    | { address: CustomerAddress }
    | "consent-email"
    | "consent-sms"
    | "consent-whatsapp"
    | "tax"
    | "credit"
    | "tags"
    | "notes"
    | "merge"
    | "delete"
  >(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  const customer = data?.shoptifyStoreCustomer ?? null;

  function refresh() {
    refetch();
    onChanged();
  }

  async function runAction(
    document: string,
    variables: Record<string, unknown>,
    success: string,
  ) {
    setActionError(null);
    setNotice(null);
    try {
      await graphqlRequest(document, { variables });
      setNotice(success);
      refresh();
    } catch (cause) {
      setActionError(cause);
    }
  }

  if (loading && !customer) return <LoadingState label={t("loading")} />;
  if (error) return <ErrorState error={error} />;
  if (!customer) return <EmptyState title={t("board.empty")} />;

  const balance = customer.storeCreditAccounts[0];
  const initials = customer.displayName.slice(0, 1).toUpperCase() || "?";

  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={onBack}>
            <ArrowLeft className="mr-2 size-4" aria-hidden />
            {t("detail.back")}
          </Button>
          <div className="flex size-10 items-center justify-center rounded-full bg-muted font-medium">
            {initials}
          </div>
          <div>
            <h2 className="text-lg font-semibold">{customer.displayName}</h2>
            <p className="text-sm text-muted-foreground">
              {customer.email ?? customer.phone}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setDialog("edit")}>
            <Pencil className="mr-2 size-4" aria-hidden />
            {t("detail.editContact")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!customer.isMergeable}
            onClick={() => setDialog("merge")}
          >
            <Merge className="mr-2 size-4" aria-hidden />
            {t("detail.merge")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              runAction(
                SHOPTIFY_STORE_CUSTOMER_INVITE_MUTATION,
                { storeId, customerId: customer.id },
                t("detail.inviteSent"),
              )
            }
          >
            <UserRoundCheck className="mr-2 size-4" aria-hidden />
            {t("detail.invite")}
          </Button>
          <Button
            variant="destructive"
            size="sm"
            disabled={!customer.canDelete}
            title={customer.canDelete ? undefined : t("detail.protectedDelete")}
            onClick={() => setDialog("delete")}
          >
            <Trash2 className="mr-2 size-4" aria-hidden />
            {t("detail.delete")}
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          [
            t("detail.amountSpent"),
            money(customer.amountSpent, customer.currency),
          ],
          [t("detail.orders"), String(customer.numberOfOrders)],
          [t("detail.customerSince"), customer.createdAt?.slice(0, 10) ?? "—"],
          [
            t("detail.rfm"),
            customer.statistics.rfmGroup
              ? customer.statistics.rfmGroup
                ? humanizeTaxExemption(customer.statistics.rfmGroup)
                : "—"
              : "—",
          ],
        ].map(([label, value]) => (
          <div key={label} className="rounded-md border p-4">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="text-lg font-semibold">{value}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <section className="rounded-md border p-4">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold">{t("detail.contact")}</h3>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setDialog("edit")}
              >
                {t("board.edit")}
              </Button>
            </div>
            <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-muted-foreground">{t("fields.email")}</dt>
                <dd>{customer.email ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("fields.phone")}</dt>
                <dd>{customer.phone ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("fields.locale")}</dt>
                <dd>{customer.locale ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("columns.state")}</dt>
                <dd>{tt(stateLabelKey(customer.state))}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">
                  {t("detail.verified")}
                </dt>
                <dd>
                  {customer.verifiedEmail
                    ? t("detail.verified")
                    : t("detail.notVerified")}
                </dd>
              </div>
            </dl>
          </section>

          <section className="rounded-md border p-4">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold">{t("detail.addresses")}</h3>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setDialog("address-new")}
              >
                <Plus className="mr-2 size-4" aria-hidden />
                {t("detail.addAddress")}
              </Button>
            </div>
            {customer.addresses.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">
                {t("detail.noAddress")}
              </p>
            ) : (
              <div className="mt-3 flex flex-col gap-3">
                {customer.addresses.map((address) => (
                  <div
                    key={address.id}
                    className="rounded-md border p-3 text-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-medium">
                        {[address.firstName, address.lastName]
                          .filter(Boolean)
                          .join(" ")}
                        {address.isDefault ? (
                          <Badge variant="secondary" className="ml-2">
                            {t("detail.defaultAddress")}
                          </Badge>
                        ) : null}
                      </p>
                      <div className="flex gap-1">
                        {address.isDefault ? null : (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              runAction(
                                SHOPTIFY_STORE_CUSTOMER_ADDRESS_DEFAULT_MUTATION,
                                {
                                  storeId,
                                  customerId: customer.id,
                                  addressId: address.id,
                                },
                                t("detail.setDefault"),
                              )
                            }
                          >
                            {t("detail.setDefault")}
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setDialog({ address })}
                        >
                          {t("board.edit")}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            runAction(
                              SHOPTIFY_STORE_CUSTOMER_ADDRESS_DELETE_MUTATION,
                              {
                                storeId,
                                customerId: customer.id,
                                addressId: address.id,
                              },
                              t("board.clear"),
                            )
                          }
                        >
                          {t("board.delete")}
                        </Button>
                      </div>
                    </div>
                    <p className="text-muted-foreground">
                      {[
                        address.company,
                        address.address1,
                        address.address2,
                        address.city,
                        address.province,
                        address.zip,
                        address.country,
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-md border p-4">
            <h3 className="font-semibold">{t("detail.ordersTitle")}</h3>
            {customer.orders.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">
                {t("detail.noOrders")}
              </p>
            ) : (
              <Table className="mt-2">
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("detail.orders")}</TableHead>
                    <TableHead>{t("columns.addedDate")}</TableHead>
                    <TableHead>{t("columns.amountSpent")}</TableHead>
                    <TableHead>{t("columns.state")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {customer.orders.map((order) => (
                    <TableRow key={order.id}>
                      <TableCell>
                        <Link
                          className="underline"
                          href={`/shoptify/orders?search=${encodeURIComponent(order.name)}`}
                        >
                          {order.name}
                        </Link>
                      </TableCell>
                      <TableCell>
                        {order.createdAt?.slice(0, 10) ?? "—"}
                      </TableCell>
                      <TableCell>
                        {money(order.total, order.currency)}
                      </TableCell>
                      <TableCell>
                        {order.financialStatus
                          ? tt(stateLabelKey(order.financialStatus))
                          : "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </section>

          <section className="rounded-md border p-4">
            <h3 className="font-semibold">{t("detail.activity")}</h3>
            {audit.data?.systemAuditLogs?.nodes.length ? (
              <ul className="mt-2 flex flex-col gap-2 text-sm">
                {audit.data.systemAuditLogs?.nodes.map((row) => (
                  <li
                    key={row.id}
                    className="flex flex-wrap justify-between gap-2"
                  >
                    <span>{humanizeAction(row.action)}</span>
                    <span className="text-muted-foreground">
                      {row.user?.fullName ?? row.user?.email ?? "—"} ·{" "}
                      {row.createdAt.slice(0, 16).replace("T", " ")}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-muted-foreground">
                {t("detail.noActivity")}
              </p>
            )}
          </section>
        </div>

        <div className="flex flex-col gap-4">
          <section className="rounded-md border p-4">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold">{t("detail.marketing")}</h3>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setDialog("consent-email")}
              >
                {t("board.edit")}
              </Button>
            </div>
            <ul className="mt-2 flex flex-col gap-2 text-sm">
              {(
                [
                  ["email", "EMAIL", customer.emailConsent],
                  ["sms", "SMS", customer.smsConsent],
                  ["whatsapp", "WHATSAPP", customer.whatsAppConsent],
                ] as const
              ).map(([label, channel, consent]) => (
                <li
                  key={label}
                  className="flex items-center justify-between gap-2"
                >
                  <span>{tt(`consents.${label}`)}</span>
                  <button
                    type="button"
                    className="text-left underline"
                    onClick={() => setDialog(`consent-${label}`)}
                  >
                    {tt(stateLabelKey(consent.state))}
                  </button>
                  <span className="sr-only">{channel}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="rounded-md border p-4">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold">{t("detail.tax")}</h3>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setDialog("tax")}
              >
                {t("board.edit")}
              </Button>
            </div>
            <p className="mt-2 text-sm">
              {customer.taxExempt ? t("detail.taxExempt") : t("states.unknown")}
            </p>
            {customer.taxExemptions.length > 0 ? (
              <ul className="mt-2 flex flex-col gap-1 text-sm text-muted-foreground">
                {customer.taxExemptions.map((token) => {
                  const key = taxExemptionLabelKey(token);
                  return (
                    <li key={token}>
                      {key ? tt(key) : humanizeTaxExemption(token)}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </section>

          <section className="rounded-md border p-4">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold">{t("detail.storeCredit")}</h3>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setDialog("credit")}
              >
                {t("detail.adjustCredit")}
              </Button>
            </div>
            {balance ? (
              <>
                <p className="mt-2 text-lg font-semibold">
                  {money(balance.balance, balance.currency)}
                </p>
                <ul className="mt-2 flex flex-col gap-1 text-sm">
                  {balance.transactions.map((entry) => (
                    <li
                      key={`${entry.createdAt}-${entry.amount}`}
                      className="flex justify-between gap-2"
                    >
                      <span>
                        {entry.event
                          ? tt(`statusLabels.${entry.event.toLowerCase()}`)
                          : t("statusLabels.adjustment")}
                      </span>
                      <span>
                        {money(entry.amount, entry.currency)} ·{" "}
                        {entry.createdAt?.slice(0, 10) ?? "—"}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="mt-2 text-sm text-muted-foreground">
                {t("detail.noCredit")}
              </p>
            )}
          </section>

          <section className="rounded-md border p-4">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold">{t("detail.tags")}</h3>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setDialog("tags")}
              >
                {t("board.edit")}
              </Button>
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {customer.tags.length > 0 ? (
                customer.tags.map((tag) => (
                  <Badge key={tag} variant="secondary">
                    {tag}
                  </Badge>
                ))
              ) : (
                <span className="text-sm text-muted-foreground">—</span>
              )}
            </div>
          </section>

          <section className="rounded-md border p-4">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold">{t("detail.notes")}</h3>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setDialog("notes")}
              >
                {t("board.edit")}
              </Button>
            </div>
            <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">
              {customer.note || "—"}
            </p>
          </section>

          <section className="rounded-md border p-4">
            <h3 className="font-semibold">{t("detail.companies")}</h3>
            {customer.companies.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">
                {t("detail.noCompany")}
              </p>
            ) : (
              <ul className="mt-2 flex flex-col gap-1 text-sm">
                {customer.companies.map((company) => (
                  <li key={company.id}>
                    {company.name}
                    {company.title ? ` · ${company.title}` : ""}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      <InlineError error={actionError} />
      {notice ? <p className="text-sm text-primary">{notice}</p> : null}

      {dialog === "edit" ? (
        <CustomerDialog
          storeId={storeId}
          customer={customer}
          onOpenChange={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            refresh();
          }}
        />
      ) : null}
      {dialog === "address-new" ||
      (typeof dialog === "object" && dialog !== null) ? (
        <AddressDialog
          storeId={storeId}
          customerId={customer.id}
          address={
            typeof dialog === "object" && dialog !== null
              ? dialog.address
              : null
          }
          onOpenChange={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            refresh();
          }}
        />
      ) : null}
      {dialog === "consent-email" ||
      dialog === "consent-sms" ||
      dialog === "consent-whatsapp" ? (
        <ConsentDialog
          storeId={storeId}
          customerId={customer.id}
          channel={
            dialog === "consent-email"
              ? "EMAIL"
              : dialog === "consent-sms"
                ? "SMS"
                : "WHATSAPP"
          }
          initial={
            dialog === "consent-email"
              ? customer.emailConsent
              : dialog === "consent-sms"
                ? customer.smsConsent
                : customer.whatsAppConsent
          }
          onOpenChange={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            refresh();
          }}
        />
      ) : null}
      {dialog === "tax" ? (
        <TaxDialog
          storeId={storeId}
          customer={customer}
          onOpenChange={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            refresh();
          }}
        />
      ) : null}
      {dialog === "credit" ? (
        <CreditDialog
          storeId={storeId}
          customer={customer}
          onOpenChange={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            refresh();
          }}
        />
      ) : null}
      {dialog === "tags" || dialog === "notes" ? (
        <TagsNotesDialog
          storeId={storeId}
          customer={customer}
          mode={dialog}
          onOpenChange={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            refresh();
          }}
        />
      ) : null}
      {dialog === "merge" ? (
        <MergeDialog
          storeId={storeId}
          customer={customer}
          onOpenChange={() => setDialog(null)}
          onMerged={() => {
            setDialog(null);
            onBack();
            onChanged();
          }}
        />
      ) : null}
      {dialog === "delete" ? (
        <Dialog open onOpenChange={() => setDialog(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{t("detail.delete")}</DialogTitle>
              <DialogDescription>
                {t("board.deleteConfirm", { name: customer.displayName })}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDialog(null)}>
                {t("board.clear")}
              </Button>
              <Button
                variant="destructive"
                onClick={() => {
                  setDialog(null);
                  runAction(
                    SHOPTIFY_STORE_CUSTOMER_DELETE_MUTATION,
                    { storeId, id: customer.id },
                    t("board.delete"),
                  );
                  onBack();
                }}
              >
                {t("detail.delete")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            runAction(
              SHOPTIFY_STORE_CUSTOMER_ACTIVATION_MUTATION,
              { storeId, customerId: customer.id },
              t("detail.activationCopied"),
            )
          }
        >
          {t("detail.activation")}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            runAction(
              SHOPTIFY_STORE_CUSTOMER_ERASURE_MUTATION,
              { storeId, customerId: customer.id, cancel: false },
              t("detail.erasure"),
            )
          }
        >
          {t("detail.erasure")}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            runAction(
              SHOPTIFY_STORE_CUSTOMER_ERASURE_MUTATION,
              { storeId, customerId: customer.id, cancel: true },
              t("detail.erasureCancel"),
            )
          }
        >
          {t("detail.erasureCancel")}
        </Button>
      </div>
    </section>
  );
}
