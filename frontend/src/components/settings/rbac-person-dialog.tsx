"use client";

import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import {
  groupByModule,
  inheritedSource,
  overridesFromStates,
  type PermissionState,
  permissionState,
  roleGrantCodes,
  setPermissionState,
  setsDirty,
  statesDirty,
  statesFromOverrides,
} from "@/components/settings/rbac-grid";
import { RoleDialog } from "@/components/settings/role-dialog";
import { InlineAlert, LoadingState } from "@/components/shared/query-states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useErrorText } from "@/lib/mes/i18n/error-text";
import { useDomainLabels } from "@/lib/mes/i18n/labels";
import {
  PERMISSIONS_QUERY,
  ROLES_QUERY,
  UPDATE_USER_PERMISSIONS_MUTATION,
  USER_PERMISSIONS_QUERY,
} from "@/lib/mes/queries/settings";
import type {
  PermissionRef,
  RoleDetail,
  UserPermissionsView,
} from "@/lib/mes/queries/types";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import { useMutation } from "@/lib/mes/session";

/**
 * One person's working set: the roles they hold (the base layer) and their
 * personal permission overrides — inherited, allowed, or denied — saved
 * together by one Apply. The department's grants are shown as inherited; a
 * personal deny always wins.
 */
export function RbacPersonDialog({
  person,
  roles: rolesProp,
  catalog: catalogProp,
  onClose,
  onApplied,
  onFailed,
}: {
  person: { id: string; fullName: string };
  /** The role catalogue, when the caller already holds it. */
  roles?: readonly RoleDetail[];
  /** Every catalog code, when the caller already holds it. */
  catalog?: readonly PermissionRef[];
  onClose(): void;
  onApplied(message: string): void;
  onFailed(message: string): void;
}) {
  const t = useTranslations("settings.rbac");
  const errorText = useErrorText();
  const labels = useDomainLabels();
  const viewQuery = useApiQuery<{ userPermissions: UserPermissionsView }>(
    USER_PERMISSIONS_QUERY,
    { userId: person.id },
  );
  const rolesQuery = useApiQuery<{ roles: RoleDetail[] }>(
    ROLES_QUERY,
    {},
    { enabled: rolesProp === undefined },
  );
  const catalogQuery = useApiQuery<{ permissions: PermissionRef[] }>(
    PERMISSIONS_QUERY,
    {},
    { enabled: catalogProp === undefined },
  );
  const update = useMutation<unknown>(UPDATE_USER_PERMISSIONS_MUTATION);

  const roles = rolesProp ?? rolesQuery.data?.roles ?? [];
  const catalog = catalogProp ?? catalogQuery.data?.permissions ?? [];
  const view = viewQuery.data?.userPermissions;

  const savedRoles = useMemo(
    () => new Set(view?.roleCodes ?? []),
    [view?.roleCodes],
  );
  const savedStates = useMemo(
    () => statesFromOverrides(view?.grants ?? [], view?.denies ?? []),
    [view?.grants, view?.denies],
  );
  const departmentGrants = useMemo(
    () => new Set(view?.departmentGrants ?? []),
    [view?.departmentGrants],
  );

  const [workingRoles, setWorkingRoles] = useState<Set<string> | null>(null);
  const [states, setStates] = useState<Map<string, PermissionState> | null>(
    null,
  );
  const [roleToAdd, setRoleToAdd] = useState<string>("");
  const [notice, setNotice] = useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [roleDialog, setRoleDialog] = useState<null | {
    mode: "create" | "edit";
    role?: RoleDetail;
  }>(null);

  // A refetched view replaces the working set once it matches the server.
  const seedRoles = view?.roleCodes;
  const seedGrants = view?.grants;
  const seedDenies = view?.denies;
  // biome-ignore lint/correctness/useExhaustiveDependencies: seedGrants/seedDenies are reset triggers, intentionally not read in the body
  useEffect(() => {
    if (!seedRoles) return;
    setWorkingRoles(null);
    setStates(null);
  }, [seedRoles, seedGrants, seedDenies]);

  const roleCodes = workingRoles ?? savedRoles;
  const currentStates = states ?? savedStates;
  const overrideSets = useMemo(() => {
    const grants = new Set<string>();
    const denies = new Set<string>();
    for (const [code, state] of currentStates) {
      if (state === "ALLOW") grants.add(code);
      else if (state === "DENY") denies.add(code);
    }
    return { grants, denies };
  }, [currentStates]);
  const roleGrants = useMemo(
    () => roleGrantCodes(roleCodes, roles),
    [roleCodes, roles],
  );
  const dirty =
    setsDirty(savedRoles, roleCodes) || statesDirty(savedStates, currentStates);
  const grouped = groupByModule(catalog);
  const availableRoles = roles.filter((role) => !roleCodes.has(role.code));

  const toggleState = (code: string, next: PermissionState) => {
    setStates(setPermissionState(currentStates, code, next));
  };

  const apply = async () => {
    setNotice(null);
    const overrides = overridesFromStates(currentStates);
    try {
      await update.run({
        input: {
          userId: person.id,
          grants: overrides.grants,
          denies: overrides.denies,
          roleCodes: [...roleCodes].sort(),
        },
      });
      onApplied(t("personAppliedMsg", { name: person.fullName }));
    } catch (cause) {
      const message = errorText(cause);
      setNotice({ tone: "error", message });
      onFailed(message);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {t("personDialogTitle", { name: person.fullName })}
          </DialogTitle>
          <DialogDescription>{t("personDialogDescription")}</DialogDescription>
        </DialogHeader>

        {viewQuery.error ? (
          <p className="text-xs text-destructive">
            {errorText(viewQuery.error)}
          </p>
        ) : viewQuery.loading && !view ? (
          <LoadingState label={t("loading")} rows={4} />
        ) : (
          <div className="flex flex-col gap-4">
            <section className="border border-border p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold">{t("rolesTitle")}</h3>
                  <p className="text-xs text-muted-foreground">
                    {t("rolesDescription")}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setRoleDialog({ mode: "create" })}
                >
                  {t("createRole")}
                </Button>
              </div>

              <ul className="flex flex-col gap-1">
                {[...roleCodes].sort().map((code) => {
                  const role = roles.find((row) => row.code === code);
                  return (
                    <li
                      key={code}
                      className="flex flex-wrap items-center justify-between gap-2 border border-border p-2"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold">
                          {role?.name ?? code}
                        </span>
                        <span className="font-mono text-xs text-muted-foreground">
                          {code}
                        </span>
                        {role ? (
                          <Badge
                            variant={role.isSystem ? "outline" : "secondary"}
                          >
                            {role.isSystem
                              ? t("systemBadge")
                              : t("customBadge")}
                          </Badge>
                        ) : null}
                        {role ? (
                          <span className="text-xs text-muted-foreground">
                            {t("grantedCount", {
                              count: role.permissions.length,
                            })}
                          </span>
                        ) : null}
                      </div>
                      <span className="flex gap-1">
                        {role ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setRoleDialog({ mode: "edit", role })
                            }
                          >
                            {t("editRole")}
                          </Button>
                        ) : null}
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            const next = new Set(roleCodes);
                            next.delete(code);
                            setWorkingRoles(next);
                          }}
                        >
                          {t("removeRole")}
                        </Button>
                      </span>
                    </li>
                  );
                })}
                {roleCodes.size === 0 ? (
                  <li className="text-xs text-muted-foreground">
                    {t("heldRolesEmpty")}
                  </li>
                ) : null}
              </ul>

              <div className="mt-2 flex flex-wrap items-end gap-2">
                <Select
                  value={roleToAdd}
                  onValueChange={(value) => setRoleToAdd(value ?? "")}
                  items={availableRoles.map((role) => ({
                    value: role.code,
                    label: `${role.name} (${role.code})`,
                  }))}
                >
                  <SelectTrigger
                    className="w-64"
                    aria-label={t("roleToAddLabel")}
                  >
                    <SelectValue placeholder={t("addRole")} />
                  </SelectTrigger>
                  <SelectContent>
                    {availableRoles.map((role) => (
                      <SelectItem key={role.code} value={role.code}>
                        {role.name} ({role.code})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  size="sm"
                  disabled={roleToAdd === ""}
                  onClick={() => {
                    const next = new Set(roleCodes);
                    next.add(roleToAdd);
                    setWorkingRoles(next);
                    setRoleToAdd("");
                  }}
                >
                  {t("addRole")}
                </Button>
              </div>
            </section>

            <section className="border border-border p-3">
              <h3 className="text-sm font-semibold">{t("permissionsTitle")}</h3>
              <p className="text-xs text-muted-foreground">
                {t("permissionsDescription")}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t("beatsNote")}
              </p>

              <div className="mt-2 flex flex-col gap-3">
                {grouped.map((group) => (
                  <fieldset
                    key={group.moduleCode}
                    className="border border-border p-2"
                  >
                    <legend className="px-1 text-xs font-semibold">
                      {labels.module(group.moduleCode)}
                    </legend>
                    <ul className="flex flex-col gap-1">
                      {group.permissions.map((permission) => {
                        const code = permission.code;
                        const state = permissionState(
                          code,
                          overrideSets.grants,
                          overrideSets.denies,
                        );
                        const source =
                          state === "INHERITED"
                            ? inheritedSource(
                                code,
                                roleGrants,
                                departmentGrants,
                              )
                            : null;
                        return (
                          <li
                            key={code}
                            className="flex flex-wrap items-start justify-between gap-2 border-b border-border/50 pb-1 last:border-0"
                          >
                            <div className="flex flex-col gap-0.5">
                              <span className="font-mono text-xs">{code}</span>
                              {permission.description ? (
                                <span className="text-xs text-muted-foreground">
                                  {permission.description}
                                </span>
                              ) : null}
                              {source ? (
                                <span className="text-xs text-muted-foreground">
                                  {source === "DEPARTMENT"
                                    ? t("inheritedFromDepartment")
                                    : t("inheritedFromRole")}
                                </span>
                              ) : null}
                            </div>
                            <div className="flex flex-wrap items-center gap-3">
                              <Badge
                                variant={
                                  state === "DENY"
                                    ? "destructive"
                                    : state === "ALLOW"
                                      ? "secondary"
                                      : "outline"
                                }
                              >
                                {state === "DENY"
                                  ? t("stateDeny")
                                  : state === "ALLOW"
                                    ? t("stateAllow")
                                    : t("stateInherited")}
                              </Badge>
                              <fieldset
                                aria-label={t("stateLabel", {
                                  permission: code,
                                })}
                                className="m-0 flex items-center gap-3 border-0 p-0"
                              >
                                <span className="flex items-center gap-1 text-xs">
                                  <Checkbox
                                    id={`${code}-allow`}
                                    checked={state === "ALLOW"}
                                    onCheckedChange={(checked) =>
                                      toggleState(
                                        code,
                                        checked === true
                                          ? "ALLOW"
                                          : "INHERITED",
                                      )
                                    }
                                  />
                                  <Label htmlFor={`${code}-allow`}>
                                    {t("stateAllow")}
                                  </Label>
                                </span>
                                <span className="flex items-center gap-1 text-xs">
                                  <Checkbox
                                    id={`${code}-deny`}
                                    checked={state === "DENY"}
                                    onCheckedChange={(checked) =>
                                      toggleState(
                                        code,
                                        checked === true ? "DENY" : "INHERITED",
                                      )
                                    }
                                  />
                                  <Label htmlFor={`${code}-deny`}>
                                    {t("stateDeny")}
                                  </Label>
                                </span>
                              </fieldset>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </fieldset>
                ))}
              </div>
            </section>
          </div>
        )}

        {notice ? (
          <InlineAlert tone={notice.tone}>{notice.message}</InlineAlert>
        ) : null}

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            {t("cancel")}
          </DialogClose>
          <Button disabled={!dirty || update.loading} onClick={apply}>
            {update.loading ? t("applying") : t("apply")}
          </Button>
        </DialogFooter>
      </DialogContent>

      <RoleDialog
        state={roleDialog}
        catalog={catalog}
        onClose={() => setRoleDialog(null)}
        onSaved={(message, roleCode) => {
          setRoleDialog(null);
          rolesQuery.refetch();
          if (roleCode) {
            setWorkingRoles((current) => {
              const next = new Set(current ?? savedRoles);
              next.add(roleCode);
              return next;
            });
          }
          setNotice({ tone: "success", message });
        }}
        onFailed={(message) => setNotice({ tone: "error", message })}
      />
    </Dialog>
  );
}
