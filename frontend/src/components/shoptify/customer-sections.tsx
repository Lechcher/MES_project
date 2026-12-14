"use client";

import { ArrowLeft, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "@/components/shared/query-states";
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
import { Textarea } from "@/components/ui/textarea";
import { graphqlRequest } from "@/lib/mes/client";
import {
  SHOPTIFY_COMPANIES_QUERY,
  SHOPTIFY_COMPANY_CONTACT_CREATE_MUTATION,
  SHOPTIFY_COMPANY_CONTACT_DELETE_MUTATION,
  SHOPTIFY_COMPANY_CONTACT_UPDATE_MUTATION,
  SHOPTIFY_COMPANY_CREATE_MUTATION,
  SHOPTIFY_COMPANY_DELETE_MUTATION,
  SHOPTIFY_COMPANY_LOCATION_CREATE_MUTATION,
  SHOPTIFY_COMPANY_LOCATION_DELETE_MUTATION,
  SHOPTIFY_COMPANY_LOCATION_UPDATE_MUTATION,
  SHOPTIFY_COMPANY_QUERY,
  SHOPTIFY_COMPANY_UPDATE_MUTATION,
  SHOPTIFY_SEGMENT_CREATE_MUTATION,
  SHOPTIFY_SEGMENT_DELETE_MUTATION,
  SHOPTIFY_SEGMENT_DUPLICATE_MUTATION,
  SHOPTIFY_SEGMENT_MEMBERS_QUERY,
  SHOPTIFY_SEGMENT_UPDATE_MUTATION,
  SHOPTIFY_SEGMENTS_QUERY,
} from "@/lib/mes/queries/shoptify";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import { useMoneyFormatter } from "./shoptify-format";
import {
  InlineError,
  SurfaceGate,
  SurfaceHeader,
  SurfacePager,
  type SurfaceStore,
} from "./surface-kit";

const PAGE_SIZE = 25;

/* ------------------------------------------------------------------ */
/* Segments                                                            */
/* ------------------------------------------------------------------ */

interface Segment {
  id: string;
  name: string;
  query: string;
  createdAt: string | null;
  lastEditDate: string | null;
}

interface SegmentMember {
  id: string;
  displayName: string;
  email: string | null;
  amountSpent: number;
  currency: string;
  numberOfOrders: number;
}

export function SegmentsPanel({
  stores,
  storeId,
  setStoreId,
}: {
  stores: SurfaceStore[];
  storeId: string;
  setStoreId: (id: string) => void;
}) {
  const t = useTranslations("shoptify.segments");
  const [cursor, setCursor] = useState<string | null>(null);
  const [stack, setStack] = useState<(string | null)[]>([]);
  const [editing, setEditing] = useState<Segment | "new" | null>(null);
  const [membersFor, setMembersFor] = useState<Segment | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  const {
    data,
    loading: listLoading,
    error: listError,
    refetch,
  } = useApiQuery<{
    shoptifySegments: {
      nodes: Segment[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  }>(
    SHOPTIFY_SEGMENTS_QUERY,
    { storeId, first: PAGE_SIZE, after: cursor },
    { enabled: storeId !== "", liveArea: "shoptify" },
  );

  const connection = data?.shoptifySegments;
  const segments = connection?.nodes ?? [];

  async function remove(id: string) {
    setActionError(null);
    try {
      await graphqlRequest(SHOPTIFY_SEGMENT_DELETE_MUTATION, {
        variables: { storeId, id },
      });
      refetch();
    } catch (cause) {
      setActionError(cause);
    }
  }

  async function duplicate(id: string) {
    setActionError(null);
    try {
      await graphqlRequest(SHOPTIFY_SEGMENT_DUPLICATE_MUTATION, {
        variables: { storeId, id },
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
        loading={false}
        error={null}
        storeId={storeId}
        setStoreId={(id) => {
          setStoreId(id);
          setCursor(null);
          setStack([]);
        }}
      >
        <div className="flex justify-end">
          <Button onClick={() => setEditing("new")}>{t("create")}</Button>
        </div>
        <InlineError error={actionError} />
        {listLoading && segments.length === 0 ? <LoadingState /> : null}
        {listError ? <ErrorState error={listError} /> : null}
        {!listLoading && !listError && segments.length === 0 ? (
          <EmptyState title={t("empty")} />
        ) : null}
        {segments.length > 0 ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("table.name")}</TableHead>
                <TableHead>{t("share")}</TableHead>
                <TableHead>{t("lastActivity")}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {segments.map((segment) => (
                <TableRow key={segment.id}>
                  <TableCell>
                    <button
                      type="button"
                      className="text-left font-medium underline-offset-2 hover:underline"
                      onClick={() => setMembersFor(segment)}
                    >
                      {segment.name}
                    </button>
                  </TableCell>
                  <TableCell>—</TableCell>
                  <TableCell>
                    {segment.lastEditDate?.slice(0, 10) ?? "—"}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setMembersFor(segment)}
                      >
                        {t("members")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => duplicate(segment.id)}
                      >
                        {t("duplicate")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setEditing(segment)}
                      >
                        {t("table.edit")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => remove(segment.id)}
                      >
                        {t("delete")}
                      </Button>
                    </div>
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

      {editing ? (
        <SegmentDialog
          storeId={storeId}
          segment={editing === "new" ? null : editing}
          onOpenChange={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refetch();
          }}
          onError={setActionError}
        />
      ) : null}
      {membersFor ? (
        <SegmentMembersDialog
          storeId={storeId}
          segment={membersFor}
          onClose={() => setMembersFor(null)}
        />
      ) : null}
    </div>
  );
}

function SegmentDialog({
  storeId,
  segment,
  onOpenChange,
  onSaved,
  onError,
}: {
  storeId: string;
  segment: Segment | null;
  onOpenChange: () => void;
  onSaved: () => void;
  onError: (error: unknown) => void;
}) {
  const t = useTranslations("shoptify.segments");
  const [name, setName] = useState(segment?.name ?? "");
  const [query, setQuery] = useState(segment?.query ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (segment) {
        await graphqlRequest(SHOPTIFY_SEGMENT_UPDATE_MUTATION, {
          variables: { input: { storeId, id: segment.id, name, query } },
        });
      } else {
        await graphqlRequest(SHOPTIFY_SEGMENT_CREATE_MUTATION, {
          variables: { input: { storeId, name, query } },
        });
      }
      onSaved();
    } catch (cause) {
      setError(cause);
      onError(cause);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {segment ? t("table.edit") : t("createTitle")}
          </DialogTitle>
          <DialogDescription>{t("createDescription")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="segment-name">{t("table.name")}</Label>
            <Input
              id="segment-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="segment-query">{t("createDescription")}</Label>
            <Textarea
              id="segment-query"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <InlineError error={error} />
          <DialogFooter>
            <Button
              type="submit"
              disabled={busy || name.trim() === "" || query.trim() === ""}
            >
              {segment ? t("table.edit") : t("create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function SegmentMembersDialog({
  storeId,
  segment,
  onClose,
}: {
  storeId: string;
  segment: Segment;
  onClose: () => void;
}) {
  const t = useTranslations("shoptify.segments");
  const money = useMoneyFormatter();
  const [cursor, setCursor] = useState<string | null>(null);
  const [stack, setStack] = useState<(string | null)[]>([]);
  const { data, loading, error } = useApiQuery<{
    shoptifySegmentMembers: {
      totalCount: number | null;
      nodes: SegmentMember[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  }>(
    SHOPTIFY_SEGMENT_MEMBERS_QUERY,
    { storeId, segmentId: segment.id, first: PAGE_SIZE, after: cursor },
    { enabled: storeId !== "", liveArea: "shoptify" },
  );
  const connection = data?.shoptifySegmentMembers;

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{segment.name}</DialogTitle>
          <DialogDescription>
            {t("membersTitle")}
            {connection?.totalCount != null
              ? ` · ${connection.totalCount}`
              : ""}
          </DialogDescription>
        </DialogHeader>
        {loading && !connection ? <LoadingState /> : null}
        {error ? <ErrorState error={error} /> : null}
        {connection && connection.nodes.length === 0 ? (
          <EmptyState title={t("noMembers")} />
        ) : null}
        {connection && connection.nodes.length > 0 ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("table.name")}</TableHead>
                <TableHead>{t("memberOrders")}</TableHead>
                <TableHead>{t("memberSpent")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {connection.nodes.map((member) => (
                <TableRow key={member.id}>
                  <TableCell>
                    <p className="font-medium">{member.displayName}</p>
                    <p className="text-xs text-muted-foreground">
                      {member.email}
                    </p>
                  </TableCell>
                  <TableCell>{member.numberOfOrders}</TableCell>
                  <TableCell>
                    {money(member.amountSpent, member.currency)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : null}
        <SurfacePager
          hasNextPage={connection?.pageInfo.hasNextPage ?? false}
          canPrevious={stack.length > 0}
          loading={loading}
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
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ */
/* Companies                                                           */
/* ------------------------------------------------------------------ */

interface CompanyLocation {
  id: string;
  name: string;
  phone: string | null;
  city: string | null;
  province: string | null;
  country: string | null;
  address1: string | null;
  zip: string | null;
  taxExempt: boolean;
}

interface CompanyContact {
  id: string;
  firstName: string | null;
  lastName: string | null;
  displayName: string;
  email: string | null;
  title: string | null;
  isMainContact: boolean;
  phone: string | null;
}

interface Company {
  id: string;
  name: string;
  note: string | null;
  customerSince: string | null;
  contactsCount: number;
  locationsCount: number;
  ordersCount: number;
  totalSpent: number;
  currency: string | null;
  contacts: CompanyContact[];
  locations: CompanyLocation[];
}

export function CompaniesPanel({
  stores,
  storeId,
  setStoreId,
}: {
  stores: SurfaceStore[];
  storeId: string;
  setStoreId: (id: string) => void;
}) {
  const t = useTranslations("shoptify.companies");
  const money = useMoneyFormatter();
  const [search, setSearch] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [stack, setStack] = useState<(string | null)[]>([]);
  const [editing, setEditing] = useState<Company | "new" | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  const {
    data,
    loading: listLoading,
    error: listError,
    refetch,
  } = useApiQuery<{
    shoptifyCompanies: {
      nodes: Company[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  }>(
    SHOPTIFY_COMPANIES_QUERY,
    {
      storeId,
      first: PAGE_SIZE,
      after: cursor,
      search: search.trim() === "" ? undefined : search.trim(),
    },
    { enabled: storeId !== "" && openId === null, liveArea: "shoptify" },
  );

  const connection = data?.shoptifyCompanies;
  const companies = connection?.nodes ?? [];

  if (openId) {
    return (
      <CompanyDetail
        storeId={storeId}
        companyId={openId}
        onBack={() => {
          setOpenId(null);
          refetch();
        }}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <SurfaceHeader title={t("title")} description={t("description")} />
      <SurfaceGate
        stores={stores}
        loading={false}
        error={null}
        storeId={storeId}
        setStoreId={(id) => {
          setStoreId(id);
          setCursor(null);
          setStack([]);
        }}
      >
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="company-search">{t("search")}</Label>
            <Input
              id="company-search"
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
        {listLoading && companies.length === 0 ? <LoadingState /> : null}
        {listError ? <ErrorState error={listError} /> : null}
        {!listLoading && !listError && companies.length === 0 ? (
          <EmptyState title={t("empty")} description={t("notB2b")} />
        ) : null}
        {companies.length > 0 ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("table.name")}</TableHead>
                <TableHead>{t("contacts")}</TableHead>
                <TableHead>{t("locations")}</TableHead>
                <TableHead>{t("orders")}</TableHead>
                <TableHead>{t("spent")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {companies.map((company) => (
                <TableRow key={company.id}>
                  <TableCell>
                    <button
                      type="button"
                      className="text-left font-medium underline-offset-2 hover:underline"
                      onClick={() => setOpenId(company.id)}
                    >
                      {company.name}
                    </button>
                  </TableCell>
                  <TableCell>{company.contactsCount}</TableCell>
                  <TableCell>{company.locationsCount}</TableCell>
                  <TableCell>{company.ordersCount}</TableCell>
                  <TableCell>
                    {money(company.totalSpent, company.currency ?? undefined)}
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
      {editing ? (
        <CompanyDialog
          storeId={storeId}
          company={editing === "new" ? null : editing}
          onOpenChange={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refetch();
          }}
          onError={setActionError}
        />
      ) : null}
    </div>
  );
}

function CompanyDetail({
  storeId,
  companyId,
  onBack,
}: {
  storeId: string;
  companyId: string;
  onBack: () => void;
}) {
  const t = useTranslations("shoptify.companies");
  const money = useMoneyFormatter();
  const { data, loading, error, refetch } = useApiQuery<{
    shoptifyCompany: Company | null;
  }>(
    SHOPTIFY_COMPANY_QUERY,
    { storeId, id: companyId },
    { enabled: storeId !== "", liveArea: "shoptify" },
  );
  const [locationDialog, setLocationDialog] = useState<
    CompanyLocation | "new" | null
  >(null);
  const [contactDialog, setContactDialog] = useState<
    CompanyContact | "new" | null
  >(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const company = data?.shoptifyCompany ?? null;

  if (loading && !company) return <LoadingState />;
  if (error) return <ErrorState error={error} />;
  if (!company) return <EmptyState title={t("empty")} />;

  async function removeCompany() {
    setActionError(null);
    try {
      await graphqlRequest(SHOPTIFY_COMPANY_DELETE_MUTATION, {
        variables: { storeId, id: companyId },
      });
      onBack();
    } catch (cause) {
      setActionError(cause);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={onBack}>
            <ArrowLeft className="mr-2 size-4" aria-hidden />
            {t("back")}
          </Button>
          <h2 className="text-lg font-semibold">{company.name}</h2>
        </div>
        <Button variant="destructive" size="sm" onClick={removeCompany}>
          {t("delete")}
        </Button>
      </div>
      <InlineError error={actionError} />

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          [t("contacts"), String(company.contactsCount)],
          [t("locations"), String(company.locationsCount)],
          [
            t("spent"),
            money(company.totalSpent, company.currency ?? undefined),
          ],
        ].map(([label, value]) => (
          <div key={label} className="rounded-md border p-4">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="text-lg font-semibold">{value}</p>
          </div>
        ))}
      </div>

      <section className="rounded-md border p-4">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">{t("locations")}</h3>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setLocationDialog("new")}
          >
            <Plus className="mr-2 size-4" aria-hidden />
            {t("addLocation")}
          </Button>
        </div>
        {company.locations.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            {t("noLocations")}
          </p>
        ) : (
          <ul className="mt-2 flex flex-col gap-2 text-sm">
            {company.locations.map((location) => (
              <li
                key={location.id}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <span>
                  {location.name}
                  {location.city ? ` · ${location.city}` : ""}
                  {location.taxExempt ? ` · ${t("taxExempt")}` : ""}
                </span>
                <span className="flex gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setLocationDialog(location)}
                  >
                    {t("editLocation")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      await graphqlRequest(
                        SHOPTIFY_COMPANY_LOCATION_DELETE_MUTATION,
                        {
                          variables: {
                            storeId,
                            companyId,
                            locationId: location.id,
                          },
                        },
                      );
                      refetch();
                    }}
                  >
                    {t("removeLocation")}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-md border p-4">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">{t("contacts")}</h3>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setContactDialog("new")}
          >
            <Plus className="mr-2 size-4" aria-hidden />
            {t("addContact")}
          </Button>
        </div>
        {company.contacts.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            {t("noContacts")}
          </p>
        ) : (
          <ul className="mt-2 flex flex-col gap-2 text-sm">
            {company.contacts.map((contact) => (
              <li
                key={contact.id}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <span>
                  {contact.displayName}
                  {contact.title ? ` · ${contact.title}` : ""}
                  {contact.isMainContact ? ` · ${t("mainContact")}` : ""}
                </span>
                <span className="flex gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setContactDialog(contact)}
                  >
                    {t("editContact")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      await graphqlRequest(
                        SHOPTIFY_COMPANY_CONTACT_DELETE_MUTATION,
                        {
                          variables: {
                            storeId,
                            companyId,
                            contactId: contact.id,
                          },
                        },
                      );
                      refetch();
                    }}
                  >
                    {t("removeContact")}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {locationDialog ? (
        <CompanyLocationDialog
          storeId={storeId}
          companyId={companyId}
          location={locationDialog === "new" ? null : locationDialog}
          onOpenChange={() => setLocationDialog(null)}
          onSaved={() => {
            setLocationDialog(null);
            refetch();
          }}
        />
      ) : null}
      {contactDialog ? (
        <CompanyContactDialog
          storeId={storeId}
          companyId={companyId}
          contact={contactDialog === "new" ? null : contactDialog}
          onOpenChange={() => setContactDialog(null)}
          onSaved={() => {
            setContactDialog(null);
            refetch();
          }}
        />
      ) : null}
    </div>
  );
}

function CompanyDialog({
  storeId,
  company,
  onOpenChange,
  onSaved,
  onError,
}: {
  storeId: string;
  company: Company | null;
  onOpenChange: () => void;
  onSaved: () => void;
  onError: (error: unknown) => void;
}) {
  const t = useTranslations("shoptify.companies");
  const [name, setName] = useState(company?.name ?? "");
  const [note, setNote] = useState(company?.note ?? "");
  const [locationName, setLocationName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (company) {
        await graphqlRequest(SHOPTIFY_COMPANY_UPDATE_MUTATION, {
          variables: { input: { storeId, id: company.id, name, note } },
        });
      } else {
        await graphqlRequest(SHOPTIFY_COMPANY_CREATE_MUTATION, {
          variables: {
            input: { storeId, name, note, locationName: locationName || null },
          },
        });
      }
      onSaved();
    } catch (cause) {
      setError(cause);
      onError(cause);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {company ? t("editTitle") : t("createTitle")}
          </DialogTitle>
          <DialogDescription>{t("createDescription")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="company-name">{t("table.name")}</Label>
            <Input
              id="company-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          {!company ? (
            <div className="flex flex-col gap-1">
              <Label htmlFor="company-location">{t("locationName")}</Label>
              <Input
                id="company-location"
                value={locationName}
                onChange={(event) => setLocationName(event.target.value)}
              />
            </div>
          ) : null}
          <div className="flex flex-col gap-1">
            <Label htmlFor="company-note">{t("table.note")}</Label>
            <Textarea
              id="company-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <InlineError error={error} />
          <DialogFooter>
            <Button type="submit" disabled={busy || name.trim() === ""}>
              {company ? t("edit") : t("create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CompanyLocationDialog({
  storeId,
  companyId,
  location,
  onOpenChange,
  onSaved,
}: {
  storeId: string;
  companyId: string;
  location: CompanyLocation | null;
  onOpenChange: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("shoptify.companies");
  const [name, setName] = useState(location?.name ?? "");
  const [address1, setAddress1] = useState(location?.address1 ?? "");
  const [city, setCity] = useState(location?.city ?? "");
  const [provinceCode, setProvinceCode] = useState(location?.province ?? "");
  const [countryCode, setCountryCode] = useState(location?.country ?? "");
  const [zip, setZip] = useState(location?.zip ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const input = {
        storeId,
        companyId,
        locationId: location?.id ?? null,
        name,
        address1,
        city,
        provinceCode,
        countryCode,
        zip,
      };
      await graphqlRequest(
        location
          ? SHOPTIFY_COMPANY_LOCATION_UPDATE_MUTATION
          : SHOPTIFY_COMPANY_LOCATION_CREATE_MUTATION,
        { variables: { input } },
      );
      onSaved();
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
          <DialogTitle>
            {location ? t("editLocation") : t("addLocation")}
          </DialogTitle>
          <DialogDescription>{t("locations")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="location-name">{t("locationName")}</Label>
            <Input
              id="location-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="location-address">{t("address1")}</Label>
            <Input
              id="location-address"
              value={address1}
              onChange={(event) => setAddress1(event.target.value)}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="location-city">{t("city")}</Label>
              <Input
                id="location-city"
                value={city}
                onChange={(event) => setCity(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="location-province">{t("provinceCode")}</Label>
              <Input
                id="location-province"
                value={provinceCode}
                onChange={(event) => setProvinceCode(event.target.value)}
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="location-country">{t("countryCode")}</Label>
              <Input
                id="location-country"
                value={countryCode}
                onChange={(event) => setCountryCode(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="location-zip">{t("zip")}</Label>
              <Input
                id="location-zip"
                value={zip}
                onChange={(event) => setZip(event.target.value)}
              />
            </div>
          </div>
          <InlineError error={error} />
          <DialogFooter>
            <Button type="submit" disabled={busy || name.trim() === ""}>
              {location ? t("editLocation") : t("addLocation")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CompanyContactDialog({
  storeId,
  companyId,
  contact,
  onOpenChange,
  onSaved,
}: {
  storeId: string;
  companyId: string;
  contact: CompanyContact | null;
  onOpenChange: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("shoptify.companies");
  const [firstName, setFirstName] = useState(contact?.firstName ?? "");
  const [lastName, setLastName] = useState(contact?.lastName ?? "");
  const [email, setEmail] = useState(contact?.email ?? "");
  const [title, setTitle] = useState(contact?.title ?? "");
  const [phone, setPhone] = useState(contact?.phone ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const input = {
        storeId,
        companyId,
        contactId: contact?.id ?? null,
        firstName,
        lastName,
        email,
        title,
        phone,
      };
      await graphqlRequest(
        contact
          ? SHOPTIFY_COMPANY_CONTACT_UPDATE_MUTATION
          : SHOPTIFY_COMPANY_CONTACT_CREATE_MUTATION,
        { variables: { input } },
      );
      onSaved();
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
          <DialogTitle>
            {contact ? t("editContact") : t("addContact")}
          </DialogTitle>
          <DialogDescription>{t("contacts")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="contact-first">{t("contactName")}</Label>
              <Input
                id="contact-first"
                value={firstName}
                onChange={(event) => setFirstName(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="contact-last">{t("contactName")}</Label>
              <Input
                id="contact-last"
                value={lastName}
                onChange={(event) => setLastName(event.target.value)}
              />
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="contact-email">{t("contactEmail")}</Label>
            <Input
              id="contact-email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="contact-title">{t("contactTitle")}</Label>
            <Input
              id="contact-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="contact-phone">{t("phone")}</Label>
            <Input
              id="contact-phone"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
            />
          </div>
          <InlineError error={error} />
          <DialogFooter>
            <Button type="submit" disabled={busy || email.trim() === ""}>
              {contact ? t("editContact") : t("addContact")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
