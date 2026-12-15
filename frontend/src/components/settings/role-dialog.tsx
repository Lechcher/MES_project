"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { groupByModule } from "@/components/settings/rbac-grid";
import { InlineAlert } from "@/components/shared/query-states";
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
import { useErrorText } from "@/lib/mes/i18n/error-text";
import { useDomainLabels } from "@/lib/mes/i18n/labels";
import {
  CREATE_ROLE_MUTATION,
  DELETE_ROLE_MUTATION,
  UPDATE_ROLE_MUTATION,
  UPDATE_ROLE_PERMISSIONS_MUTATION,
} from "@/lib/mes/queries/settings";
import type { PermissionRef, RoleDetail } from "@/lib/mes/queries/types";
import { useMutation } from "@/lib/mes/session";

/** The four data scopes a custom role may carry. */
const DATA_SCOPES = [
  "ALL",
  "COMPANY_WIDE",
  "DEPARTMENT_ONLY",
  "PERSONAL",
] as const;

/**
 * Create or edit one role — its identity, its data scope, and its permission
 * set. A system role keeps its fixed identity and only its permissions move;
 * a custom role is fully editable and deletable while no one holds it.
 */
export function RoleDialog({
  state,
  catalog,
  onClose,
  onSaved,
  onFailed,
}: {
  state: null | { mode: "create" | "edit"; role?: RoleDetail };
  catalog: readonly PermissionRef[];
  onClose(): void;
  onSaved(message: string, roleCode?: string): void;
  onFailed(message: string): void;
}) {
  const _t = useTranslations("settings.rbac");
  const labels = useDomainLabels();
  const errorText = useErrorText();
  const createRole = useMutation<unknown>(CREATE_ROLE_MUTATION);
  const updateRole = useMutation<unknown>(UPDATE_ROLE_MUTATION);
  const updateRolePermissions = useMutation<unknown>(
    UPDATE_ROLE_PERMISSIONS_MUTATION,
  );
  const deleteRole = useMutation<unknown>(DELETE_ROLE_MUTATION);

  if (!state) return null;
  return (
    <RoleDialogBody
      key={state.mode === "edit" ? (state.role?.id ?? "edit") : "create"}
      state={state}
      catalog={catalog}
      labels={labels}
      errorText={errorText}
      createRole={createRole}
      updateRole={updateRole}
      updateRolePermissions={updateRolePermissions}
      deleteRole={deleteRole}
      onClose={onClose}
      onSaved={onSaved}
      onFailed={onFailed}
    />
  );
}

function RoleDialogBody({
  state,
  catalog,
  labels,
  errorText,
  createRole,
  updateRole,
  updateRolePermissions,
  deleteRole,
  onClose,
  onSaved,
  onFailed,
}: {
  state: { mode: "create" | "edit"; role?: RoleDetail };
  catalog: readonly PermissionRef[];
  labels: ReturnType<typeof useDomainLabels>;
  errorText: (cause: unknown) => string;
  createRole: ReturnType<typeof useMutation<unknown>>;
  updateRole: ReturnType<typeof useMutation<unknown>>;
  updateRolePermissions: ReturnType<typeof useMutation<unknown>>;
  deleteRole: ReturnType<typeof useMutation<unknown>>;
  onClose(): void;
  onSaved(message: string, roleCode?: string): void;
  onFailed(message: string): void;
}) {
  const t = useTranslations("settings.rbac");
  const editing = state.mode === "edit" ? state.role : undefined;
  const [code, setCode] = useState("");
  const [name, setName] = useState(editing?.name ?? "");
  const [description, setDescription] = useState(editing?.description ?? "");
  const [dataScope, setDataScope] = useState<string>(
    editing?.dataScope ?? "PERSONAL",
  );
  const [codes, setCodes] = useState<Set<string>>(
    new Set(editing?.permissions.map((permission) => permission.code) ?? []),
  );
  const [failure, setFailure] = useState<string | null>(null);
  const busy =
    createRole.loading ||
    updateRole.loading ||
    updateRolePermissions.loading ||
    deleteRole.loading;
  const grouped = groupByModule(catalog);

  const toggle = (permissionCode: string) => {
    setCodes((current) => {
      const next = new Set(current);
      if (next.has(permissionCode)) next.delete(permissionCode);
      else next.add(permissionCode);
      return next;
    });
  };

  const submit = async () => {
    setFailure(null);
    try {
      if (!editing) {
        await createRole.run({
          input: {
            code,
            name,
            description,
            dataScope,
            permissionCodes: [...codes].sort(),
          },
        });
        onSaved(t("roleCreatedMsg", { role: name }), code);
        return;
      }
      if (editing.isSystem) {
        // A system role's identity is fixed; only its permissions move.
        await updateRolePermissions.run({
          input: { roleId: editing.id, permissionCodes: [...codes].sort() },
        });
      } else {
        await updateRole.run({
          input: {
            id: editing.id,
            name,
            description,
            dataScope,
            permissionCodes: [...codes].sort(),
          },
        });
      }
      onSaved(t("roleUpdatedMsg", { role: name }), editing.code);
    } catch (cause) {
      const message = errorText(cause);
      setFailure(message);
      onFailed(message);
    }
  };

  const remove = async () => {
    if (!editing) return;
    setFailure(null);
    try {
      await deleteRole.run({ id: editing.id });
      onSaved(t("roleDeletedMsg", { role: labels.role(editing.code) }));
    } catch (cause) {
      const message = errorText(cause);
      setFailure(message);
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
      <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {editing ? t("editRoleTitle") : t("createRoleTitle")}
          </DialogTitle>
          <DialogDescription>{t("roleDialogDescription")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {editing ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs text-muted-foreground">
                {editing.code}
              </span>
              <span className="text-xs text-muted-foreground">
                {t("memberCount", { count: editing.memberCount })}
              </span>
            </div>
          ) : (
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
              disabled={editing?.isSystem}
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
              disabled={editing?.isSystem}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="role-scope">{t("roleScopeLabel")}</Label>
            <Select
              value={dataScope}
              disabled={editing?.isSystem}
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

          <div className="flex flex-col gap-2">
            <span className="text-xs font-semibold">
              {t("permissionsTitle")}
            </span>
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
                    const id = `role-permission-${permission.code}`;
                    return (
                      <li
                        key={permission.code}
                        className="flex items-start gap-2"
                      >
                        <Checkbox
                          id={id}
                          checked={codes.has(permission.code)}
                          onCheckedChange={() => toggle(permission.code)}
                        />
                        <Label htmlFor={id} className="flex flex-col gap-0.5">
                          <span className="font-mono text-xs">
                            {permission.code}
                          </span>
                          {permission.description ? (
                            <span className="text-xs font-normal text-muted-foreground">
                              {permission.description}
                            </span>
                          ) : null}
                        </Label>
                      </li>
                    );
                  })}
                </ul>
              </fieldset>
            ))}
          </div>
        </div>
        {failure ? <InlineAlert tone="error">{failure}</InlineAlert> : null}

        <DialogFooter>
          {editing && !editing.isSystem ? (
            <Button
              variant="destructive"
              disabled={busy}
              onClick={remove}
              className="mr-auto"
            >
              {t("deleteRole")}
            </Button>
          ) : null}
          <DialogClose render={<Button variant="outline" />}>
            {t("cancel")}
          </DialogClose>
          <Button disabled={busy || name.trim() === ""} onClick={submit}>
            {t("saveRole")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
