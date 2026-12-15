"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { RbacDepartmentDialog } from "@/components/settings/rbac-department-dialog";
import { filterDepartments } from "@/components/settings/rbac-grid";
import { RbacPersonDialog } from "@/components/settings/rbac-person-dialog";
import { PaginationBar } from "@/components/shared/pagination-bar";
import {
  EmptyState,
  ErrorState,
  InlineAlert,
  LoadingState,
} from "@/components/shared/query-states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useDomainLabels } from "@/lib/mes/i18n/labels";
import {
  PERMISSIONS_QUERY,
  RBAC_DEPARTMENTS_QUERY,
  RBAC_PEOPLE_QUERY,
  ROLES_QUERY,
} from "@/lib/mes/queries/settings";
import type {
  Connection,
  PermissionRef,
  RbacDepartmentView,
  RbacPersonView,
  RoleDetail,
} from "@/lib/mes/queries/types";
import { useApiQuery } from "@/lib/mes/queries/use-api";

type Section = "department" | "personal";

const PAGE_LIMIT = 24;

/**
 * RBAC — two browsable sections instead of a matrix. The Department grid
 * lists every department with its member and granted counts; the Personal
 * grid lists people with the roles they hold. Each card opens a detail dialog
 * whose single Apply writes the whole working set, enforced by the server on
 * the next request.
 */
export function RbacPanel() {
  const t = useTranslations("settings.rbac");
  const labels = useDomainLabels();
  const [section, setSection] = useState<Section>("department");
  const [departmentSearch, setDepartmentSearch] = useState("");
  const [peopleSearch, setPeopleSearch] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState<string>("ALL");
  const [offset, setOffset] = useState(0);
  const [departmentDialog, setDepartmentDialog] =
    useState<RbacDepartmentView | null>(null);
  const [personDialog, setPersonDialog] = useState<RbacPersonView | null>(null);
  const [feedback, setFeedback] = useState<{
    tone: "error" | "success";
    message: string;
  } | null>(null);

  const departmentsQuery = useApiQuery<{
    rbacDepartments: RbacDepartmentView[];
  }>(RBAC_DEPARTMENTS_QUERY, {}, { liveArea: "users" });
  const rolesQuery = useApiQuery<{ roles: RoleDetail[] }>(
    ROLES_QUERY,
    {},
    { liveArea: "users" },
  );
  const permissionsQuery = useApiQuery<{ permissions: PermissionRef[] }>(
    PERMISSIONS_QUERY,
    {},
    { liveArea: "users" },
  );
  const peopleQuery = useApiQuery<{ rbacPeople: Connection<RbacPersonView> }>(
    RBAC_PEOPLE_QUERY,
    {
      filter: {
        search: peopleSearch.trim() === "" ? undefined : peopleSearch.trim(),
        departmentId: departmentFilter === "ALL" ? undefined : departmentFilter,
      },
      offset,
      limit: PAGE_LIMIT,
    },
    { liveArea: "users", enabled: section === "personal" },
  );

  const departments = departmentsQuery.data?.rbacDepartments ?? [];
  const roles = rolesQuery.data?.roles ?? [];
  const catalog = permissionsQuery.data?.permissions ?? [];
  const people = peopleQuery.data?.rbacPeople.nodes ?? [];

  const visibleDepartments = useMemo(
    () => filterDepartments(departments, departmentSearch),
    [departments, departmentSearch],
  );

  const retryAll = () => {
    departmentsQuery.refetch();
    rolesQuery.refetch();
    permissionsQuery.refetch();
  };

  if (departmentsQuery.error || rolesQuery.error || permissionsQuery.error) {
    return (
      <ErrorState
        error={
          departmentsQuery.error ?? rolesQuery.error ?? permissionsQuery.error
        }
        onRetry={retryAll}
      />
    );
  }
  if (departmentsQuery.loading && !departmentsQuery.data) {
    return <LoadingState label={t("loading")} rows={4} />;
  }

  return (
    <section className="flex flex-col gap-4">
      <div>
        <h2 className="text-sm font-semibold">{t("title")}</h2>
        <p className="text-xs text-muted-foreground">{t("description")}</p>
      </div>

      {feedback ? (
        <InlineAlert tone={feedback.tone}>{feedback.message}</InlineAlert>
      ) : null}

      <Tabs
        value={section}
        onValueChange={(value) => setSection(value as Section)}
      >
        <TabsList variant="line">
          <TabsTrigger value="department">{t("sectionDepartment")}</TabsTrigger>
          <TabsTrigger value="personal">{t("sectionPersonal")}</TabsTrigger>
        </TabsList>

        <TabsContent value="department" className="mt-4">
          <div className="flex flex-col gap-3">
            <Input
              value={departmentSearch}
              onChange={(event) => setDepartmentSearch(event.target.value)}
              placeholder={t("departmentSearchPlaceholder")}
              aria-label={t("departmentSearchLabel")}
              className="max-w-xs"
            />
            {visibleDepartments.length === 0 ? (
              <EmptyState
                title={
                  departments.length === 0
                    ? t("departmentEmptyTitle")
                    : t("noMatchTitle")
                }
                description={
                  departments.length === 0
                    ? t("departmentEmptyDescription")
                    : t("noMatchDescription")
                }
              />
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {visibleDepartments.map((department) => (
                  <li key={department.id}>
                    <Button
                      variant="outline"
                      className="h-auto w-full flex-col items-start gap-1 p-3 text-left whitespace-normal"
                      onClick={() => setDepartmentDialog(department)}
                    >
                      <span className="flex w-full items-start justify-between gap-2">
                        <span className="text-sm font-semibold">
                          {department.name}
                        </span>
                        <Badge variant="outline">
                          {labels.departmentType(department.departmentType)}
                        </Badge>
                      </span>
                      <span className="font-mono text-xs text-muted-foreground">
                        {department.code}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {t("memberCount", { count: department.memberCount })} ·{" "}
                        {t("grantedCount", { count: department.grantedCount })}
                      </span>
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </TabsContent>

        <TabsContent value="personal" className="mt-4">
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={peopleSearch}
                onChange={(event) => {
                  setPeopleSearch(event.target.value);
                  setOffset(0);
                }}
                placeholder={t("peopleSearchPlaceholder")}
                aria-label={t("peopleSearchLabel")}
                className="max-w-xs"
              />
              <Select
                value={departmentFilter}
                onValueChange={(value) => {
                  setDepartmentFilter(value ?? "ALL");
                  setOffset(0);
                }}
                items={[
                  { value: "ALL", label: t("departmentFilterAll") },
                  ...departments.map((department) => ({
                    value: department.id,
                    label: department.name,
                  })),
                ]}
              >
                <SelectTrigger
                  className="w-56"
                  aria-label={t("departmentFilterLabel")}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">
                    {t("departmentFilterAll")}
                  </SelectItem>
                  {departments.map((department) => (
                    <SelectItem key={department.id} value={department.id}>
                      {department.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {peopleQuery.error ? (
              <ErrorState
                error={peopleQuery.error}
                onRetry={peopleQuery.refetch}
              />
            ) : peopleQuery.loading && !peopleQuery.data ? (
              <LoadingState label={t("loading")} rows={4} />
            ) : people.length === 0 ? (
              <EmptyState
                title={
                  people.length === 0
                    ? t("peopleEmptyTitle")
                    : t("noMatchTitle")
                }
                description={
                  people.length === 0
                    ? t("peopleEmptyDescription")
                    : t("noMatchDescription")
                }
              />
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {people.map((person) => (
                  <li key={person.id}>
                    <Button
                      variant="outline"
                      className="h-auto w-full flex-col items-start gap-1 p-3 text-left whitespace-normal"
                      onClick={() => setPersonDialog(person)}
                    >
                      <span className="text-sm font-semibold">
                        {person.fullName}
                      </span>
                      <span className="font-mono text-xs text-muted-foreground">
                        {person.userCode}
                      </span>
                      {person.department ? (
                        <span className="text-xs text-muted-foreground">
                          {person.department.name}
                        </span>
                      ) : null}
                      <span className="text-xs text-muted-foreground">
                        {person.roleCodes.length > 0
                          ? person.roleCodes
                              .map((code) => labels.role(code))
                              .join(", ")
                          : t("heldRolesEmpty")}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {t("overrideCount", { count: person.overrideCount })}
                      </span>
                    </Button>
                  </li>
                ))}
              </ul>
            )}

            {peopleQuery.data ? (
              <PaginationBar
                pageInfo={peopleQuery.data.rbacPeople.pageInfo}
                limit={PAGE_LIMIT}
                onOffsetChange={setOffset}
              />
            ) : null}
          </div>
        </TabsContent>
      </Tabs>

      {departmentDialog ? (
        <RbacDepartmentDialog
          department={departmentDialog}
          catalog={catalog}
          onClose={() => setDepartmentDialog(null)}
          onApplied={(message) => {
            setFeedback({ tone: "success", message });
            setDepartmentDialog(null);
            departmentsQuery.refetch();
          }}
          onFailed={(message) => setFeedback({ tone: "error", message })}
        />
      ) : null}

      {personDialog ? (
        <RbacPersonDialog
          person={personDialog}
          roles={roles}
          catalog={catalog}
          onClose={() => setPersonDialog(null)}
          onApplied={(message) => {
            setFeedback({ tone: "success", message });
            setPersonDialog(null);
            peopleQuery.refetch();
          }}
          onFailed={(message) => setFeedback({ tone: "error", message })}
        />
      ) : null}
    </section>
  );
}
