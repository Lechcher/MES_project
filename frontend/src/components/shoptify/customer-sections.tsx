"use client";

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
  SHOPTIFY_COMPANY_CREATE_MUTATION,
  SHOPTIFY_COMPANY_UPDATE_MUTATION,
  SHOPTIFY_SEGMENT_CREATE_MUTATION,
  SHOPTIFY_SEGMENT_DELETE_MUTATION,
  SHOPTIFY_SEGMENT_MEMBERS_QUERY,
  SHOPTIFY_SEGMENTS_QUERY,
} from "@/lib/mes/queries/shoptify";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import { useMoneyFormatter } from "./shoptify-format";
import {
  InlineError,
  SurfaceGate,
  SurfaceHeader,
  SurfacePager,
  useSurfaceStore,
} from "./surface-kit";

const PAGE_SIZE = 25;

interface Segment {
  id: string;
  name: string;
  query: string;
  createdAt: string | null;
  lastEditDate: string | null;
}

export function SegmentsPanel() {
  const t = useTranslations("shoptify.segments");
  const { stores, storeId, setStoreId, loading, error } = useSurfaceStore();
  const [cursor, setCursor] = useState<string | null>(null);
  const [stack, setStack] = useState<(string | null)[]>([]);
  const [creating, setCreating] = useState(false);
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
        <div className="flex justify-end">
          <Button onClick={() => setCreating(true)}>{t("create")}</Button>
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
                <TableHead>{t("table.query")}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {segments.map((segment) => (
                <TableRow key={segment.id}>
                  <TableCell>{segment.name}</TableCell>
                  <TableCell className="max-w-md truncate font-mono text-xs">
                    {segment.query}
                  </TableCell>
                  <TableCell className="flex justify-end gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setMembersFor(segment)}
                    >
                      {t("members")}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => remove(segment.id)}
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
      {creating ? (
        <SegmentDialog
          storeId={storeId}
          onOpenChange={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            refetch();
          }}
        />
      ) : null}
      {membersFor ? (
        <SegmentMembersDialog
          storeId={storeId}
          segment={membersFor}
          onOpenChange={() => setMembersFor(null)}
        />
      ) : null}
    </div>
  );
}

function SegmentDialog({
  storeId,
  onOpenChange,
  onSaved,
}: {
  storeId: string;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const t = useTranslations("shoptify.segments");
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await graphqlRequest(SHOPTIFY_SEGMENT_CREATE_MUTATION, {
        variables: {
          input: { storeId, name: name.trim(), query: query.trim() },
        },
      });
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
          <DialogTitle>{t("createTitle")}</DialogTitle>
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
            <Label htmlFor="segment-query">{t("table.query")}</Label>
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
              {t("create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface SegmentMember {
  id: string;
  displayName: string;
  email: string | null;
  amountSpent: number;
  currency: string;
}

function SegmentMembersDialog({
  storeId,
  segment,
  onOpenChange,
}: {
  storeId: string;
  segment: Segment;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("shoptify.segments");
  const money = useMoneyFormatter();
  const { data, loading, error } = useApiQuery<{
    shoptifySegmentMembers: {
      nodes: SegmentMember[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  }>(SHOPTIFY_SEGMENT_MEMBERS_QUERY, {
    storeId,
    segmentId: segment.id,
    first: PAGE_SIZE,
  });
  const members = data?.shoptifySegmentMembers.nodes ?? [];

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("membersTitle", { name: segment.name })}</DialogTitle>
        </DialogHeader>
        {loading ? <LoadingState /> : null}
        {error ? <ErrorState error={error} /> : null}
        {!loading && !error && members.length === 0 ? (
          <EmptyState title={t("noMembers")} />
        ) : null}
        {members.length > 0 ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("table.member")}</TableHead>
                <TableHead>{t("table.email")}</TableHead>
                <TableHead>{t("table.spent")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {members.map((member) => (
                <TableRow key={member.id}>
                  <TableCell>{member.displayName}</TableCell>
                  <TableCell>{member.email ?? "—"}</TableCell>
                  <TableCell>
                    {money(member.amountSpent, member.currency)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

interface Company {
  id: string;
  name: string;
  note: string | null;
  customerSince: string | null;
  locations: { id: string; name: string }[];
}

export function CompaniesPanel() {
  const t = useTranslations("shoptify.companies");
  const { stores, storeId, setStoreId, loading, error } = useSurfaceStore();
  const [search, setSearch] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [stack, setStack] = useState<(string | null)[]>([]);
  const [editing, setEditing] = useState<Company | "new" | null>(null);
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
    { enabled: storeId !== "", liveArea: "shoptify" },
  );

  const connection = data?.shoptifyCompanies;
  const companies = connection?.nodes ?? [];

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
                <TableHead>{t("table.locations")}</TableHead>
                <TableHead>{t("table.note")}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {companies.map((company) => (
                <TableRow key={company.id}>
                  <TableCell>{company.name}</TableCell>
                  <TableCell>{company.locations.length}</TableCell>
                  <TableCell className="max-w-md truncate">
                    {company.note ?? "—"}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setEditing(company)}
                    >
                      {t("edit")}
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

function CompanyDialog({
  storeId,
  company,
  onOpenChange,
  onSaved,
  onError,
}: {
  storeId: string;
  company: Company | null;
  onOpenChange: (open: boolean) => void;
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
          variables: {
            input: {
              storeId,
              id: company.id,
              name: name.trim() || null,
              note: note.trim() || null,
            },
          },
        });
      } else {
        await graphqlRequest(SHOPTIFY_COMPANY_CREATE_MUTATION, {
          variables: {
            input: {
              storeId,
              name: name.trim(),
              note: note.trim() || null,
              locationName: locationName.trim() || null,
            },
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
