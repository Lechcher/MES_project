"use client";

import { FileUp } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Textarea } from "@/components/ui/textarea";
import { graphqlRequest } from "@/lib/mes/client";
import {
  SHOPTIFY_STORE_CUSTOMER_ADDRESS_CREATE_MUTATION,
  SHOPTIFY_STORE_CUSTOMER_ADDRESS_UPDATE_MUTATION,
  SHOPTIFY_STORE_CUSTOMER_CONSENT_MUTATION,
  SHOPTIFY_STORE_CUSTOMER_CREATE_MUTATION,
  SHOPTIFY_STORE_CUSTOMER_CREDIT_MUTATION,
  SHOPTIFY_STORE_CUSTOMER_IMPORT_MUTATION,
  SHOPTIFY_STORE_CUSTOMER_IMPORT_STATUS_QUERY,
  SHOPTIFY_STORE_CUSTOMER_MERGE_MUTATION,
  SHOPTIFY_STORE_CUSTOMER_TAX_MUTATION,
  SHOPTIFY_STORE_CUSTOMER_UPDATE_MUTATION,
  SHOPTIFY_STORE_CUSTOMERS_QUERY,
} from "@/lib/mes/queries/shoptify";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import {
  COMMON_TAX_EXEMPTIONS,
  CUSTOMER_IMPORT_MAX_BYTES,
  CUSTOMER_IMPORT_MAX_ROWS,
  type CustomerAddress,
  humanizeTaxExemption,
  inspectCustomerCsv,
  type StoreCustomerDetail,
  type StoreCustomerRow,
  taxExemptionLabelKey,
} from "./customer-view-model";
import { InlineError } from "./surface-kit";

type Saved = (detail: StoreCustomerDetail) => void;

/* ------------------------------------------------------------------ */
/* Contact details                                                     */
/* ------------------------------------------------------------------ */

export function CustomerDialog({
  storeId,
  customer,
  onOpenChange,
  onSaved,
}: {
  storeId: string;
  customer: StoreCustomerRow | StoreCustomerDetail | null;
  onOpenChange: (open: boolean) => void;
  onSaved: Saved;
}) {
  const t = useTranslations("shoptify.customers");
  const [values, setValues] = useState({
    firstName: customer?.firstName ?? "",
    lastName: customer?.lastName ?? "",
    email: customer?.email ?? "",
    phone: customer?.phone ?? "",
    locale: customer?.locale ?? "",
    tags: (customer?.tags ?? []).join(", "),
    note: customer?.note ?? "",
  });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const field = (key: keyof typeof values) => ({
    value: values[key],
    onChange: (
      event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => setValues({ ...values, [key]: event.target.value }),
  });

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const input = {
      storeId,
      firstName: values.firstName.trim() || null,
      lastName: values.lastName.trim() || null,
      email: values.email.trim() || null,
      phone: values.phone.trim() || null,
      locale: values.locale.trim() || null,
      note: values.note.trim() || null,
      tags: values.tags
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean),
    };
    try {
      const data = customer
        ? await graphqlRequest<{
            shoptifyStoreCustomerUpdate: StoreCustomerDetail;
          }>(SHOPTIFY_STORE_CUSTOMER_UPDATE_MUTATION, {
            variables: { input: { ...input, id: customer.id } },
          })
        : await graphqlRequest<{
            shoptifyStoreCustomerCreate: StoreCustomerDetail;
          }>(SHOPTIFY_STORE_CUSTOMER_CREATE_MUTATION, { variables: { input } });
      onSaved(
        "shoptifyStoreCustomerUpdate" in data
          ? data.shoptifyStoreCustomerUpdate
          : data.shoptifyStoreCustomerCreate,
      );
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {customer ? t("detail.editContact") : t("board.addTitle")}
          </DialogTitle>
          <DialogDescription>{t("board.addTitle")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="customer-first">{t("fields.firstName")}</Label>
              <Input id="customer-first" {...field("firstName")} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="customer-last">{t("fields.lastName")}</Label>
              <Input id="customer-last" {...field("lastName")} />
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="customer-email">{t("fields.email")}</Label>
            <Input id="customer-email" type="email" {...field("email")} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="customer-phone">{t("fields.phone")}</Label>
              <Input id="customer-phone" {...field("phone")} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="customer-locale">{t("fields.locale")}</Label>
              <Input
                id="customer-locale"
                placeholder="en"
                {...field("locale")}
              />
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="customer-tags">{t("fields.tags")}</Label>
            <Input id="customer-tags" {...field("tags")} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="customer-note">{t("fields.note")}</Label>
            <Textarea id="customer-note" {...field("note")} />
          </div>
          <InlineError error={error} />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("board.cancel")}
            </Button>
            <Button type="submit" disabled={busy}>
              {t("board.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ */
/* Address                                                             */
/* ------------------------------------------------------------------ */

export function AddressDialog({
  storeId,
  customerId,
  address,
  onOpenChange,
  onSaved,
}: {
  storeId: string;
  customerId: string;
  address: CustomerAddress | null;
  onOpenChange: (open: boolean) => void;
  onSaved: Saved;
}) {
  const t = useTranslations("shoptify.customers");
  const [values, setValues] = useState({
    firstName: address?.firstName ?? "",
    lastName: address?.lastName ?? "",
    company: address?.company ?? "",
    address1: address?.address1 ?? "",
    address2: address?.address2 ?? "",
    city: address?.city ?? "",
    provinceCode: address?.provinceCode ?? "",
    countryCode: address?.countryCode ?? "",
    zip: address?.zip ?? "",
    phone: address?.phone ?? "",
  });
  const [setAsDefault, setSetAsDefault] = useState(address?.isDefault ?? false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const field = (key: keyof typeof values) => ({
    value: values[key],
    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      setValues({ ...values, [key]: event.target.value }),
  });

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const input = {
      storeId,
      customerId,
      addressId: address?.id ?? null,
      firstName: values.firstName.trim() || null,
      lastName: values.lastName.trim() || null,
      company: values.company.trim() || null,
      address1: values.address1.trim() || null,
      address2: values.address2.trim() || null,
      city: values.city.trim() || null,
      provinceCode: values.provinceCode.trim() || null,
      countryCode: values.countryCode.trim() || null,
      zip: values.zip.trim() || null,
      phone: values.phone.trim() || null,
      setAsDefault,
    };
    try {
      const data = address
        ? await graphqlRequest<{
            shoptifyStoreCustomerAddressUpdate: StoreCustomerDetail;
          }>(SHOPTIFY_STORE_CUSTOMER_ADDRESS_UPDATE_MUTATION, {
            variables: { input },
          })
        : await graphqlRequest<{
            shoptifyStoreCustomerAddressCreate: StoreCustomerDetail;
          }>(SHOPTIFY_STORE_CUSTOMER_ADDRESS_CREATE_MUTATION, {
            variables: { input },
          });
      onSaved(
        "shoptifyStoreCustomerAddressUpdate" in data
          ? data.shoptifyStoreCustomerAddressUpdate
          : data.shoptifyStoreCustomerAddressCreate,
      );
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {address ? t("detail.editAddress") : t("detail.addAddress")}
          </DialogTitle>
          <DialogDescription>{t("detail.addresses")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="address-first">{t("fields.firstName")}</Label>
              <Input id="address-first" {...field("firstName")} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="address-last">{t("fields.lastName")}</Label>
              <Input id="address-last" {...field("lastName")} />
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="address-company">{t("fields.company")}</Label>
            <Input id="address-company" {...field("company")} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="address-1">{t("fields.address1")}</Label>
            <Input id="address-1" {...field("address1")} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="address-2">{t("fields.address2")}</Label>
            <Input id="address-2" {...field("address2")} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="address-city">{t("fields.city")}</Label>
              <Input id="address-city" {...field("city")} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="address-province">{t("fields.province")}</Label>
              <Input id="address-province" {...field("provinceCode")} />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="address-country">{t("fields.country")}</Label>
              <Input
                id="address-country"
                placeholder="VN"
                {...field("countryCode")}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="address-zip">{t("fields.zip")}</Label>
              <Input id="address-zip" {...field("zip")} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="address-phone">{t("fields.phone")}</Label>
              <Input id="address-phone" {...field("phone")} />
            </div>
          </div>
          <label
            htmlFor="address-default"
            className="flex items-center gap-2 text-sm"
          >
            <Checkbox
              id="address-default"
              checked={setAsDefault}
              onCheckedChange={(checked) => setSetAsDefault(checked === true)}
            />
            {t("detail.setDefault")}
          </label>
          <InlineError error={error} />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("board.cancel")}
            </Button>
            <Button type="submit" disabled={busy}>
              {t("board.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ */
/* Consent                                                            */
/* ------------------------------------------------------------------ */

/**
 * Base UI's `SelectValue` only reads labels from the `items` prop, so each
 * option list lives here and feeds both the trigger and the popup.
 */
const CONSENT_STATES = [
  "SUBSCRIBED",
  "NOT_SUBSCRIBED",
  "PENDING",
  "UNSUBSCRIBED",
  "REDACTED",
] as const;

const OPT_IN_LEVELS = ["SINGLE_OPT_IN", "CONFIRMED_OPT_IN"] as const;

export function ConsentDialog({
  storeId,
  customerId,
  channel,
  initial,
  onOpenChange,
  onSaved,
}: {
  storeId: string;
  customerId: string;
  channel: "EMAIL" | "SMS" | "WHATSAPP";
  initial: { state: string | null; optInLevel: string | null };
  onOpenChange: (open: boolean) => void;
  onSaved: Saved;
}) {
  const t = useTranslations("shoptify.customers");
  const tt = t as unknown as (key: string) => string;
  const [state, setState] = useState(initial.state ?? "NOT_SUBSCRIBED");
  const [optInLevel, setOptInLevel] = useState(initial.optInLevel ?? "");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const data = await graphqlRequest<{
        shoptifyStoreCustomerConsent: StoreCustomerDetail;
      }>(SHOPTIFY_STORE_CUSTOMER_CONSENT_MUTATION, {
        variables: {
          input: {
            storeId,
            customerId,
            channel,
            state,
            optInLevel: optInLevel || null,
          },
        },
      });
      onSaved(data.shoptifyStoreCustomerConsent);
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
            {t("detail.editConsent")} ·{" "}
            {tt(`consents.${channel.toLowerCase()}`)}
          </DialogTitle>
          <DialogDescription>{t("detail.marketing")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="consent-state">{t("consents.state")}</Label>
            <Select
              value={state}
              onValueChange={(value) => setState(String(value))}
              items={CONSENT_STATES.map((value) => ({
                value,
                label: tt(`states.${stateKey(value)}`),
              }))}
            >
              <SelectTrigger id="consent-state">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CONSENT_STATES.map((value) => (
                  <SelectItem key={value} value={value}>
                    {tt(`states.${stateKey(value)}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="consent-level">{t("consents.optInLevel")}</Label>
            <Select
              value={optInLevel || "SINGLE_OPT_IN"}
              onValueChange={(value) => setOptInLevel(String(value))}
              items={OPT_IN_LEVELS.map((value) => ({
                value,
                label: tt(`states.${stateKey(value)}`),
              }))}
            >
              <SelectTrigger id="consent-level">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {OPT_IN_LEVELS.map((value) => (
                  <SelectItem key={value} value={value}>
                    {tt(`states.${stateKey(value)}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <InlineError error={error} />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("board.cancel")}
            </Button>
            <Button type="submit" disabled={busy}>
              {t("board.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function stateKey(value: string): string {
  switch (value) {
    case "SUBSCRIBED":
      return "subscribed";
    case "NOT_SUBSCRIBED":
      return "notSubscribed";
    case "PENDING":
      return "pending";
    case "UNSUBSCRIBED":
      return "unsubscribed";
    case "REDACTED":
      return "redacted";
    case "SINGLE_OPT_IN":
      return "singleOptIn";
    case "CONFIRMED_OPT_IN":
      return "confirmedOptIn";
    default:
      return "unknown";
  }
}

/* ------------------------------------------------------------------ */
/* Tax                                                                */
/* ------------------------------------------------------------------ */

export function TaxDialog({
  storeId,
  customer,
  onOpenChange,
  onSaved,
}: {
  storeId: string;
  customer: StoreCustomerDetail;
  onOpenChange: (open: boolean) => void;
  onSaved: Saved;
}) {
  const t = useTranslations("shoptify.customers");
  const tt = t as unknown as (key: string) => string;
  const [taxExempt, setTaxExempt] = useState(customer.taxExempt);
  const [selected, setSelected] = useState<string[]>(customer.taxExemptions);
  const [extra, setExtra] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  function toggle(value: string, checked: boolean) {
    setSelected(
      checked
        ? [...new Set([...selected, value])]
        : selected.filter((item) => item !== value),
    );
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const added = selected.filter(
      (value) => !customer.taxExemptions.includes(value),
    );
    const removed = customer.taxExemptions.filter(
      (value) => !selected.includes(value),
    );
    try {
      const data = await graphqlRequest<{
        shoptifyStoreCustomerTax: StoreCustomerDetail;
      }>(SHOPTIFY_STORE_CUSTOMER_TAX_MUTATION, {
        variables: {
          input: {
            storeId,
            customerId: customer.id,
            taxExempt,
            addExemptions: added,
            removeExemptions: removed,
          },
        },
      });
      onSaved(data.shoptifyStoreCustomerTax);
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  const options = [
    ...new Set([...COMMON_TAX_EXEMPTIONS, ...customer.taxExemptions]),
  ];

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("detail.editTax")}</DialogTitle>
          <DialogDescription>{t("detail.tax")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <label
            htmlFor="tax-exempt"
            className="flex items-center gap-2 text-sm"
          >
            <Checkbox
              id="tax-exempt"
              checked={taxExempt}
              onCheckedChange={(checked) => setTaxExempt(checked === true)}
            />
            {t("fields.taxExempt")}
          </label>
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">
              {t("detail.taxExemptions")}
            </span>
            {options.map((token) => (
              <label
                key={token}
                htmlFor={`tax-${token}`}
                className="flex items-center gap-2 text-sm"
              >
                <Checkbox
                  id={`tax-${token}`}
                  checked={selected.includes(token)}
                  onCheckedChange={(checked) => toggle(token, checked === true)}
                />
                {exemptionText(token, tt)}
              </label>
            ))}
          </div>
          <div className="flex gap-2">
            <Input
              value={extra}
              onChange={(event) => setExtra(event.target.value.toUpperCase())}
              placeholder="US_WA_RESELLER_EXEMPTION"
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (extra.trim()) toggle(extra.trim(), true);
                setExtra("");
              }}
            >
              {t("exemptions.add")}
            </Button>
          </div>
          <InlineError error={error} />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("board.cancel")}
            </Button>
            <Button type="submit" disabled={busy}>
              {t("board.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function exemptionText(token: string, t: (key: string) => string): string {
  const key = taxExemptionLabelKey(token);
  return key ? t(key) : humanizeTaxExemption(token);
}

/* ------------------------------------------------------------------ */
/* Store credit                                                       */
/* ------------------------------------------------------------------ */

export function CreditDialog({
  storeId,
  customer,
  onOpenChange,
  onSaved,
}: {
  storeId: string;
  customer: StoreCustomerDetail;
  onOpenChange: (open: boolean) => void;
  onSaved: Saved;
}) {
  const t = useTranslations("shoptify.customers");
  const account = customer.storeCreditAccounts[0] ?? null;
  const [direction, setDirection] = useState<"CREDIT" | "DEBIT">("CREDIT");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [notify, setNotify] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!account) return;
    const parsed = Number(amount);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setError(new Error(t("fields.required")));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const data = await graphqlRequest<{
        shoptifyStoreCustomerStoreCredit: StoreCustomerDetail;
      }>(SHOPTIFY_STORE_CUSTOMER_CREDIT_MUTATION, {
        variables: {
          input: {
            storeId,
            customerId: customer.id,
            accountId: account.id,
            direction,
            amount: Math.round(parsed * 100),
            currency: account.currency,
            note: note.trim() || null,
            expiresAt: expiresAt || null,
            notify,
          },
        },
      });
      onSaved(data.shoptifyStoreCustomerStoreCredit);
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
          <DialogTitle>{t("detail.adjustCredit")}</DialogTitle>
          <DialogDescription>
            {t("detail.balance")}: {account ? account.balance / 100 : 0}{" "}
            {account?.currency ?? customer.currency}
          </DialogDescription>
        </DialogHeader>
        {account ? (
          <form onSubmit={submit} className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="credit-direction">{t("fields.channel")}</Label>
              <Select
                value={direction}
                onValueChange={(value) =>
                  setDirection(value as "CREDIT" | "DEBIT")
                }
                items={[
                  { value: "CREDIT", label: t("fields.credit") },
                  { value: "DEBIT", label: t("fields.debit") },
                ]}
              >
                <SelectTrigger id="credit-direction">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="CREDIT">{t("fields.credit")}</SelectItem>
                  <SelectItem value="DEBIT">{t("fields.debit")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="credit-amount">{t("fields.amount")}</Label>
              <Input
                id="credit-amount"
                type="number"
                min="0"
                step="0.01"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="credit-note">{t("fields.reason")}</Label>
              <Input
                id="credit-note"
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
            {direction === "CREDIT" ? (
              <div className="flex flex-col gap-1">
                <Label htmlFor="credit-expiry">{t("fields.expiresAt")}</Label>
                <Input
                  id="credit-expiry"
                  type="date"
                  value={expiresAt}
                  onChange={(event) => setExpiresAt(event.target.value)}
                />
              </div>
            ) : null}
            <label
              htmlFor="credit-notify"
              className="flex items-center gap-2 text-sm"
            >
              <Checkbox
                id="credit-notify"
                checked={notify}
                onCheckedChange={(checked) => setNotify(checked === true)}
              />
              {t("fields.notify")}
            </label>
            <InlineError error={error} />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                {t("board.cancel")}
              </Button>
              <Button type="submit" disabled={busy}>
                {t("detail.merge")}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t("detail.noCredit")}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ */
/* Tags / notes                                                       */
/* ------------------------------------------------------------------ */

export function TagsNotesDialog({
  storeId,
  customer,
  mode,
  onOpenChange,
  onSaved,
}: {
  storeId: string;
  customer: StoreCustomerDetail;
  mode: "tags" | "notes";
  onOpenChange: (open: boolean) => void;
  onSaved: Saved;
}) {
  const t = useTranslations("shoptify.customers");
  const [tags, setTags] = useState(customer.tags.join(", "));
  const [note, setNote] = useState(customer.note ?? "");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const data = await graphqlRequest<{
        shoptifyStoreCustomerUpdate: StoreCustomerDetail;
      }>(SHOPTIFY_STORE_CUSTOMER_UPDATE_MUTATION, {
        variables: {
          input: {
            storeId,
            id: customer.id,
            tags:
              mode === "tags"
                ? tags
                    .split(",")
                    .map((tag) => tag.trim())
                    .filter(Boolean)
                : undefined,
            note: mode === "notes" ? note.trim() || null : undefined,
          },
        },
      });
      onSaved(data.shoptifyStoreCustomerUpdate);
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
            {mode === "tags" ? t("detail.editTags") : t("detail.editNotes")}
          </DialogTitle>
          <DialogDescription>{t("detail.contact")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          {mode === "tags" ? (
            <div className="flex flex-col gap-1">
              <Label htmlFor="tags-input">{t("fields.tags")}</Label>
              <Input
                id="tags-input"
                value={tags}
                onChange={(event) => setTags(event.target.value)}
              />
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              <Label htmlFor="notes-input">{t("fields.note")}</Label>
              <Textarea
                id="notes-input"
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
          )}
          <InlineError error={error} />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("board.cancel")}
            </Button>
            <Button type="submit" disabled={busy}>
              {t("board.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ */
/* Merge                                                              */
/* ------------------------------------------------------------------ */

export function MergeDialog({
  storeId,
  customer,
  onOpenChange,
  onMerged,
}: {
  storeId: string;
  customer: StoreCustomerDetail;
  onOpenChange: (open: boolean) => void;
  onMerged: (resultingId: string) => void;
}) {
  const t = useTranslations("shoptify.customers");
  const [search, setSearch] = useState("");
  const [target, setTarget] = useState<StoreCustomerRow | null>(null);
  const [keepEmailFrom, setKeepEmailFrom] = useState(customer.id);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const { data } = useApiQuery<{
    shoptifyStoreCustomers: { nodes: StoreCustomerRow[] };
  }>(
    SHOPTIFY_STORE_CUSTOMERS_QUERY,
    { storeId, filter: { search: search.trim() || undefined }, first: 8 },
    { enabled: search.trim().length > 1, liveArea: "shoptify" },
  );
  const candidates = (data?.shoptifyStoreCustomers.nodes ?? []).filter(
    (row) => row.id !== customer.id,
  );

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      const data = await graphqlRequest<{
        shoptifyStoreCustomerMerge: string;
      }>(SHOPTIFY_STORE_CUSTOMER_MERGE_MUTATION, {
        variables: {
          input: {
            storeId,
            keepId: customer.id,
            mergeId: target.id,
            keepEmailFrom,
          },
        },
      });
      onMerged(data.shoptifyStoreCustomerMerge);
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
          <DialogTitle>{t("detail.merge")}</DialogTitle>
          <DialogDescription>{t("detail.notMergeable")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="merge-search">{t("fields.mergeId")}</Label>
            <Input
              id="merge-search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="name@example.com"
            />
          </div>
          {candidates.length > 0 ? (
            <div className="max-h-40 overflow-y-auto rounded-md border">
              {candidates.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  className={`flex w-full flex-col px-3 py-2 text-left text-sm hover:bg-muted ${
                    target?.id === row.id ? "bg-muted" : ""
                  }`}
                  onClick={() => setTarget(row)}
                >
                  <span>{row.displayName}</span>
                  <span className="text-xs text-muted-foreground">
                    {row.email}
                  </span>
                </button>
              ))}
            </div>
          ) : null}
          <div className="flex flex-col gap-1">
            <Label htmlFor="merge-email">{t("fields.keepEmailFrom")}</Label>
            <Select
              value={keepEmailFrom}
              onValueChange={(value) => setKeepEmailFrom(String(value))}
              items={[
                { value: customer.id, label: customer.displayName },
                ...(target
                  ? [{ value: target.id, label: target.displayName }]
                  : []),
              ]}
            >
              <SelectTrigger id="merge-email">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={customer.id}>
                  {customer.displayName}
                </SelectItem>
                {target ? (
                  <SelectItem value={target.id}>
                    {target.displayName}
                  </SelectItem>
                ) : null}
              </SelectContent>
            </Select>
          </div>
          <InlineError error={error} />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("board.cancel")}
            </Button>
            <Button type="submit" disabled={busy || !target}>
              {t("detail.merge")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ */
/* Import                                                             */
/* ------------------------------------------------------------------ */

interface ImportStatus {
  id: string;
  status: string;
  errorCode: string | null;
  objectCount: number;
  succeeded: number | null;
  failed: { line: number; message: string }[];
}

const POLL_MS = 2000;

export function CustomerImportDialog({
  storeId,
  onOpenChange,
  onImported,
}: {
  storeId: string;
  onOpenChange: (open: boolean) => void;
  onImported: () => void;
}) {
  const t = useTranslations("shoptify.customers");
  const [fileName, setFileName] = useState("");
  const [csv, setCsv] = useState("");
  const [inspection, setInspection] = useState<ReturnType<
    typeof inspectCustomerCsv
  > | null>(null);
  const [operationId, setOperationId] = useState("");
  const [status, setStatus] = useState<ImportStatus | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const importedRef = useRef(onImported);
  importedRef.current = onImported;

  const running =
    operationId !== "" &&
    (status === null || ["CREATED", "RUNNING"].includes(status.status));

  useEffect(() => {
    if (operationId === "") return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const read = async () => {
      try {
        const data = await graphqlRequest<{
          shoptifyStoreCustomerImportStatus: ImportStatus;
        }>(SHOPTIFY_STORE_CUSTOMER_IMPORT_STATUS_QUERY, {
          variables: { storeId, operationId },
        });
        if (cancelled) return;
        setStatus(data.shoptifyStoreCustomerImportStatus);
        if (
          ["CREATED", "RUNNING"].includes(
            data.shoptifyStoreCustomerImportStatus.status,
          )
        ) {
          timer = setTimeout(read, POLL_MS);
        } else {
          importedRef.current();
        }
      } catch (cause) {
        if (!cancelled) setError(cause);
      }
    };
    read();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [operationId, storeId]);

  async function pick(file: File | null) {
    setError(null);
    setStatus(null);
    setOperationId("");
    if (!file) {
      setFileName("");
      setCsv("");
      setInspection(null);
      return;
    }
    const text = await file.text();
    setFileName(file.name);
    setCsv(text);
    setInspection(inspectCustomerCsv(text));
  }

  async function start() {
    if (!inspection?.ok) return;
    setBusy(true);
    setError(null);
    try {
      const data = await graphqlRequest<{
        shoptifyStoreCustomerImport: { operationId: string; rows: number };
      }>(SHOPTIFY_STORE_CUSTOMER_IMPORT_MUTATION, {
        variables: { input: { storeId, csv } },
      });
      setOperationId(data.shoptifyStoreCustomerImport.operationId);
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
          <DialogTitle>{t("board.importTitle")}</DialogTitle>
          <DialogDescription>{t("board.importHint")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <label className="flex cursor-pointer items-center gap-2 rounded-md border border-dashed p-4 text-sm">
            <FileUp className="size-4" aria-hidden />
            <span>{fileName || t("board.importTitle")}</span>
            <input
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              onChange={(event) => pick(event.target.files?.[0] ?? null)}
            />
          </label>
          {inspection?.ok ? (
            <p className="text-sm text-muted-foreground">
              {t("board.importDone", {
                succeeded: inspection.rows,
                failed: 0,
              })}
            </p>
          ) : inspection ? (
            <p className="text-sm text-destructive">
              {inspection.problem === "tooManyRows"
                ? `> ${CUSTOMER_IMPORT_MAX_ROWS}`
                : inspection.problem === "tooLarge"
                  ? `> ${CUSTOMER_IMPORT_MAX_BYTES} bytes`
                  : inspection.problem === "missingContact"
                    ? t("fields.required")
                    : t("board.empty")}
            </p>
          ) : null}
          <InlineError error={error} />
          {status ? (
            <div className="rounded-md border p-3 text-sm">
              <p>
                {status.succeeded ?? 0} / {status.objectCount}
              </p>
              {status.failed.length > 0 ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>#</TableHead>
                      <TableHead>{t("fields.note")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {status.failed.map((row) => (
                      <TableRow key={`${row.line}-${row.message}`}>
                        <TableCell>{row.line}</TableCell>
                        <TableCell>{row.message}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : null}
            </div>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("board.cancel")}
            </Button>
            <Button
              type="button"
              onClick={start}
              disabled={busy || running || !inspection?.ok}
            >
              {running ? t("board.importRunning") : t("board.importStart")}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
