"use client";

import { useTranslations } from "next-intl";
import { Fragment, useMemo, useState } from "react";
import {
  bulkResult,
  filterPermissions,
  groupByModule,
} from "@/components/settings/rbac-matrix";
import { UserPermissionsDialog } from "@/components/settings/user-permissions-dialog";
import {
  EmptyState,
  ErrorState,
  InlineAlert,
  LoadingState,
} from "@/components/shared/query-states";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { humanizeCode } from "@/lib/mes/humanize";
import { useErrorText } from "@/lib/mes/i18n/error-text";
import { useDomainLabels } from "@/lib/mes/i18n/labels";
import {
  CREATE_ROLE_MUTATION,
  DELETE_ROLE_MUTATION,
  PERMISSIONS_QUERY,
  ROLES_QUERY,
  UPDATE_ROLE_MUTATION,
  UPDATE_ROLE_PERMISSIONS_MUTATION,
} from "@/lib/mes/queries/settings";
import type { PermissionRef, RoleDetail } from "@/lib/mes/queries/types";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import { useMutation } from "@/lib/mes/session";

/** The four data scopes a custom role may carry. */
const DATA_SCOPES = [
  "ALL",
  "COMPANY_WIDE",
  "DEPARTMENT_ONLY",
  "PERSONAL",
] as const;

type DataScope = (typeof DATA_SCOPES)[number];

/** Map a stored scope back to a known option so it can carry a label. */
function scopeKey(scope: string | null | undefined): DataScope {
  return DATA_SCOPES.includes(scope as DataScope)
    ? (scope as DataScope)
    : "PERSONAL";
}

/**
 * RBAC — the permission matrix as a table: roles down the side, permission
 * codes grouped by module, granted counts per role, search and filter,
 * bulk grant/revoke confirmed before it lands, custom-role management, and
 * the per-user override editor. Every change is enforced by the server
 * through the same matrix, so it takes effect without a deployment.
 */
export function RbacPanel() {
  const t = useTranslations("settings.rbac");
  const labels = useDomainLabels();
  const errorText = useErrorText();
  const rolesQuery = useApiQuery<{ roles: RoleDetail[] }>(
    ROLES_QUERY,
    {},
    {
      liveArea: "users",
    },
  );
  const permissionsQuery = useApiQuery<{ permissions: PermissionRef[] }>(
    PERMISSIONS_QUERY,
    {},
    { liveArea: "users" },
  );
  const updatePermissions = useMutation<unknown>(
    UPDATE_ROLE_PERMISSIONS_MUTATION,
  );
  const createRole = useMutation<unknown>(CREATE_ROLE_MUTATION);
  const updateRole = useMutation<unknown>(UPDATE_ROLE_MUTATION);
  const deleteRole = useMutation<unknown>(DELETE_ROLE_MUTATION);

  const [feedback, setFeedback] = useState<{
    tone: "error" | "success";
    message: string;
  } | null>(null);
  const [search, setSearch] = useState("");
  /** The pending change awaiting confirmation: role + target code set. */
  const [pending, setPending] = useState<{
    role: RoleDetail;
    codes: string[];
    mode: "grant" | "revoke";
    label: string;
  } | null>(null);
  const [roleDialog, setRoleDialog] = useState<null | {
    mode: "create" | "edit";
    role?: RoleDetail;
  }>(null);
  const [overrideDialog, setOverrideDialog] = useState<string | null>(null);

  const roles = rolesQuery.data?.roles ?? [];
  const allPermissions = permissionsQuery.data?.permissions ?? [];

  const grantedByRole = useMemo(
    () =>
      new Map(
        roles.map((role) => [
          role.id,
          new Set(role.permissions.map((permission) => permission.code)),
        ]),
      ),
    [roles],
  );

  const query = search.trim();
  const visiblePermissions = useMemo(
    () => filterPermissions(allPermissions, query),
    [allPermissions, query],
  );

  const grouped = useMemo(
    () => groupByModule(visiblePermissions),
    [visiblePermissions],
  );

  /** Ask for confirmation, then apply the write. */
  const confirmAndApply = async () => {
    if (!pending) return;
    const { role, codes, mode } = pending;
    const next = bulkResult(
      [...(grantedByRole.get(role.id) ?? [])],
      codes,
      mode,
    );
    try {
      await updatePermissions.run({
        input: { roleId: role.id, permissionCodes: next },
      });
      setFeedback({
        tone: "success",
        message: t(mode === "grant" ? "grantedManyMsg" : "revokedManyMsg", {
          count: codes.length,
          role: labels.role(role.code),
        }),
      });
      setPending(null);
      rolesQuery.refetch();
    } catch (cause) {
      setFeedback({ tone: "error", message: errorText(cause) });
    }
  };

  /** Toggle one cell — small writes confirm once, inline. */
  const toggleCell = async (
    role: RoleDetail,
    permission: PermissionRef,
    granted: boolean,
  ) => {
    const next = bulkResult(
      [...(grantedByRole.get(role.id) ?? [])],
      [permission.code],
      granted ? "grant" : "revoke",
    );
    try {
      await updatePermissions.run({
        input: { roleId: role.id, permissionCodes: next },
      });
      setFeedback({
        tone: "success",
        message: granted
          ? t("grantedMsg", {
              permission: permission.code,
              role: labels.role(role.code),
            })
          : t("revokedMsg", {
              permission: permission.code,
              role: labels.role(role.code),
            }),
      });
      rolesQuery.refetch();
    } catch (cause) {
      setFeedback({ tone: "error", message: errorText(cause) });
    }
  };

  if (rolesQuery.error) {
    return <ErrorState error={rolesQuery.error} onRetry={rolesQuery.refetch} />;
  }
  if (rolesQuery.loading && !rolesQuery.data) {
    return <LoadingState label={t("loading")} rows={4} />;
  }
  if (roles.length === 0) {
    return (
      <EmptyState title={t("emptyTitle")} description={t("emptyDescription")} />
    );
  }

  const systemRoles = roles.filter((role) => role.isSystem);
  const customRoles = roles.filter((role) => !role.isSystem);

  return (
    <section className="flex flex-col gap-4">
      <div>
        <h2 className="text-sm font-semibold">{t("title")}</h2>
        <p className="text-xs text-muted-foreground">{t("description")}</p>
      </div>

      {feedback ? (
        <InlineAlert tone={feedback.tone}>{feedback.message}</InlineAlert>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t("searchPlaceholder")}
          aria-label={t("searchLabel")}
          className="max-w-xs"
        />
        <span className="text-xs text-muted-foreground">
          {t("showingCount", {
            shown: visiblePermissions.length,
            total: allPermissions.length,
          })}
        </span>
        <Button
          size="sm"
          variant="outline"
          className="ml-auto"
          onClick={() => setRoleDialog({ mode: "create" })}
        >
          {t("createRole")}
        </Button>
      </div>

      <div className="overflow-x-auto border border-border">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr>
              <th className="sticky left-0 border-b border-border bg-background p-2 text-left">
                {t("permissionColumn")}
              </th>
              {roles.map((role) => (
                <th
                  key={role.id}
                  className="border-b border-l border-border p-2 text-left align-top"
                >
                  <div className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="font-semibold">{role.name}</span>
                      {role.isSystem ? (
                        <Badge variant="outline">{t("systemBadge")}</Badge>
                      ) : (
                        <Badge variant="secondary">{t("customBadge")}</Badge>
                      )}
                    </div>
                    <span className="font-mono text-muted-foreground">
                      {role.code}
                    </span>
                    {role.dataScope ? (
                      <span className="text-muted-foreground">
                        {t("scopeLabel", {
                          scope: t(`scope.${scopeKey(role.dataScope)}`),
                        })}
                      </span>
                    ) : null}
                    <span className="text-muted-foreground">
                      {t("grantedCount", { count: role.permissions.length })}
                    </span>
                    <span className="text-muted-foreground">
                      {t("memberCount", { count: role.memberCount })}
                    </span>
                    <span className="flex flex-wrap gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={updatePermissions.loading}
                        onClick={() =>
                          setPending({
                            role,
                            codes: visiblePermissions.map(
                              (permission) => permission.code,
                            ),
                            mode: "grant",
                            label: t("bulkGrantVisible", {
                              count: visiblePermissions.length,
                            }),
                          })
                        }
                      >
                        {t("bulkGrant")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={updatePermissions.loading}
                        onClick={() =>
                          setPending({
                            role,
                            codes: visiblePermissions.map(
                              (permission) => permission.code,
                            ),
                            mode: "revoke",
                            label: t("bulkRevokeVisible", {
                              count: visiblePermissions.length,
                            }),
                          })
                        }
                      >
                        {t("bulkRevoke")}
                      </Button>
                    </span>
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grouped.map((group) => (
              <Fragment key={group.moduleCode}>
                <tr>
                  <td
                    colSpan={roles.length + 1}
                    className="bg-muted/50 p-2 font-semibold"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>{labels.module(group.moduleCode)}</span>
                      <span className="flex gap-1">
                        {roles.map((role) => {
                          const codes = group.permissions.map(
                            (permission) => permission.code,
                          );
                          return (
                            <Button
                              key={role.id}
                              size="sm"
                              variant="ghost"
                              disabled={updatePermissions.loading}
                              onClick={() =>
                                setPending({
                                  role,
                                  codes,
                                  mode: "grant",
                                  label: t("bulkGrantModule", {
                                    count: codes.length,
                                    role: role.name,
                                    module: labels.module(group.moduleCode),
                                  }),
                                })
                              }
                            >
                              {t("bulkGrantAll", { role: role.name })}
                            </Button>
                          );
                        })}
                      </span>
                    </div>
                  </td>
                </tr>
                {group.permissions.map((permission) => (
                  <tr key={permission.code} className="align-top">
                    <td className="p-2">
                      <span title={permission.code}>
                        {humanizeCode(permission.code)}
                      </span>
                      {permission.description ? (
                        <span className="block text-muted-foreground">
                          {permission.description}
                        </span>
                      ) : null}
                    </td>
                    {roles.map((role) => {
                      const granted =
                        grantedByRole.get(role.id)?.has(permission.code) ??
                        false;
                      const id = `${role.id}-${permission.code}`;
                      return (
                        <td
                          key={id}
                          className="border-l border-border p-2 text-center"
                        >
                          <Checkbox
                            id={id}
                            checked={granted}
                            disabled={updatePermissions.loading}
                            onCheckedChange={(checked) =>
                              toggleCell(role, permission, checked === true)
                            }
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      <CustomRolesSection
        systemRoles={systemRoles}
        customRoles={customRoles}
        onCreate={() => setRoleDialog({ mode: "create" })}
        onEdit={(role) => setRoleDialog({ mode: "edit", role })}
        onDelete={async (role) => {
          try {
            await deleteRole.run({ id: role.id });
            setFeedback({
              tone: "success",
              message: t("roleDeletedMsg", { role: labels.role(role.code) }),
            });
            rolesQuery.refetch();
          } catch (cause) {
            setFeedback({ tone: "error", message: errorText(cause) });
          }
        }}
        busy={deleteRole.loading}
      />

      <UserOverrideSection
        roles={roles}
        onOpen={(userId) => setOverrideDialog(userId)}
      />

      {/* Confirmation for a bulk write. */}
      <Dialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open) setPending(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("confirmTitle")}</DialogTitle>
            <DialogDescription>
              {pending?.label} — {pending?.role.name}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>
              {t("cancel")}
            </DialogClose>
            <Button
              disabled={updatePermissions.loading}
              onClick={confirmAndApply}
            >
              {t("confirmApply")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Create / edit a custom role. */}
      <RoleDialog
        state={roleDialog}
        onClose={() => setRoleDialog(null)}
        onSaved={async (message: string) => {
          setFeedback({ tone: "success", message });
          setRoleDialog(null);
          rolesQuery.refetch();
        }}
        onFailed={(message: string) => setFeedback({ tone: "error", message })}
        createRole={createRole}
        updateRole={updateRole}
      />

      {/* Per-user override editor. */}
      <UserPermissionsDialog
        userId={overrideDialog}
        catalog={allPermissions}
        onClose={() => setOverrideDialog(null)}
        onSaved={(message: string) => {
          setFeedback({ tone: "success", message });
          setOverrideDialog(null);
        }}
        onFailed={(message: string) => setFeedback({ tone: "error", message })}
      />
    </section>
  );
}

/* ──────────────────────── Custom roles ─────────────────────────── */

function CustomRolesSection({
  systemRoles,
  customRoles,
  onCreate,
  onEdit,
  onDelete,
  busy,
}: {
  systemRoles: RoleDetail[];
  customRoles: RoleDetail[];
  onCreate(): void;
  onEdit(role: RoleDetail): void;
  onDelete(role: RoleDetail): void;
  busy: boolean;
}) {
  const t = useTranslations("settings.rbac");
  return (
    <div className="border border-border p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{t("customRolesTitle")}</h3>
        <Button size="sm" variant="outline" onClick={onCreate}>
          {t("createRole")}
        </Button>
      </div>
      <p className="mb-3 text-xs text-muted-foreground">
        {t("customRolesDescription")}
      </p>
      <ul className="flex flex-col gap-2">
        {customRoles.map((role) => (
          <li
            key={role.id}
            className="flex flex-wrap items-center justify-between gap-2 border border-border p-2"
          >
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold">{role.name}</span>
                <span className="font-mono text-xs text-muted-foreground">
                  {role.code}
                </span>
                <Badge variant="secondary">{t("customBadge")}</Badge>
                {role.dataScope ? (
                  <Badge variant="outline">
                    {t(`scope.${scopeKey(role.dataScope)}`)}
                  </Badge>
                ) : null}
              </div>
              <p className="text-xs text-muted-foreground">
                {t("grantedCount", { count: role.permissions.length })} ·{" "}
                {t("memberCount", { count: role.memberCount })}
              </p>
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => onEdit(role)}>
                {t("editRole")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => onDelete(role)}
              >
                {t("deleteRole")}
              </Button>
            </div>
          </li>
        ))}
        {customRoles.length === 0 ? (
          <li className="text-xs text-muted-foreground">
            {t("noCustomRoles")}
          </li>
        ) : null}
      </ul>
      <p className="mt-3 text-xs text-muted-foreground">
        {t("systemRolesFixed", {
          roles: systemRoles.map((role) => role.code).join(", "),
        })}
      </p>
    </div>
  );
}

function RoleDialog({
  state,
  onClose,
  onSaved,
  onFailed,
  createRole,
  updateRole,
}: {
  state: null | { mode: "create" | "edit"; role?: RoleDetail };
  onClose(): void;
  onSaved(message: string): void;
  onFailed(message: string): void;
  createRole: ReturnType<typeof useMutation<unknown>>;
  updateRole: ReturnType<typeof useMutation<unknown>>;
}) {
  const t = useTranslations("settings.rbac");
  const errorText = useErrorText();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [dataScope, setDataScope] = useState<string>("PERSONAL");

  if (!state) return null;
  const editing = state.mode === "edit" ? state.role : undefined;

  const submit = async () => {
    try {
      if (editing) {
        await updateRole.run({
          input: {
            id: editing.id,
            name,
            description,
            dataScope,
          },
        });
        onSaved(t("roleUpdatedMsg", { role: name }));
      } else {
        await createRole.run({
          input: { code, name, description, dataScope, permissionCodes: [] },
        });
        onSaved(t("roleCreatedMsg", { role: name }));
      }
    } catch (cause) {
      onFailed(errorText(cause));
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {editing ? t("editRoleTitle") : t("createRoleTitle")}
          </DialogTitle>
          <DialogDescription>{t("roleDialogDescription")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {editing ? null : (
            <div className="flex flex-col gap-1">
              <Label htmlFor="role-code">{t("roleCodeLabel")}</Label>
              <Input
                id="role-code"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                placeholder="AUDITOR"
              />
            </div>
          )}
          <div className="flex flex-col gap-1">
            <Label htmlFor="role-name">{t("roleNameLabel")}</Label>
            <Input
              id="role-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="role-description">
              {t("roleDescriptionLabel")}
            </Label>
            <Input
              id="role-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="role-scope">{t("roleScopeLabel")}</Label>
            <Select
              value={dataScope}
              onValueChange={(value) => setDataScope(value ?? "PERSONAL")}
              items={DATA_SCOPES.map((scope) => ({
                value: scope,
                label: t(`scope.${scope}`),
              }))}
            >
              <SelectTrigger id="role-scope">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DATA_SCOPES.map((scope) => (
                  <SelectItem key={scope} value={scope}>
                    {t(`scope.${scope}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            {t("cancel")}
          </DialogClose>
          <Button
            disabled={createRole.loading || updateRole.loading}
            onClick={submit}
          >
            {t("saveRole")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ─────────────────── Per-user overrides ───────────────────────── */

function UserOverrideSection({
  roles,
  onOpen,
}: {
  roles: RoleDetail[];
  onOpen(userId: string): void;
}) {
  const t = useTranslations("settings.rbac");
  const [userId, setUserId] = useState("");
  return (
    <div className="border border-border p-4">
      <h3 className="text-sm font-semibold">{t("userOverridesTitle")}</h3>
      <p className="mb-3 text-xs text-muted-foreground">
        {t("userOverridesDescription")}
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="override-user">{t("userIdLabel")}</Label>
          <Input
            id="override-user"
            value={userId}
            onChange={(event) => setUserId(event.target.value)}
            placeholder="00000000-0000-0000-0000-000000000000"
            className="w-72 font-mono"
          />
        </div>
        <Button
          size="sm"
          disabled={userId.trim() === "" || roles.length === 0}
          onClick={() => onOpen(userId.trim())}
        >
          {t("openOverrides")}
        </Button>
      </div>
    </div>
  );
}
