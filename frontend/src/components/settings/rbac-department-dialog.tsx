"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import {
  groupByModule,
  setsDirty,
  toggleCode,
} from "@/components/settings/rbac-grid";
import { InlineAlert, LoadingState } from "@/components/shared/query-states";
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
import { useErrorText } from "@/lib/mes/i18n/error-text";
import { useDomainLabels } from "@/lib/mes/i18n/labels";
import {
  DEPARTMENT_PERMISSIONS_QUERY,
  UPDATE_DEPARTMENT_PERMISSIONS_MUTATION,
} from "@/lib/mes/queries/settings";
import type {
  DepartmentPermissionsView,
  PermissionRef,
  RbacDepartmentView,
} from "@/lib/mes/queries/types";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import { useMutation } from "@/lib/mes/session";

/**
 * One department's permission set: every catalog code grouped by module, the
 * department's current set checked, and one Apply that writes the whole
 * working set. Members inherit it; a personal deny still removes a code from
 * one person.
 */
export function RbacDepartmentDialog({
  department,
  catalog,
  onClose,
  onApplied,
  onFailed,
}: {
  department: RbacDepartmentView;
  catalog: readonly PermissionRef[];
  onClose(): void;
  onApplied(message: string): void;
  onFailed(message: string): void;
}) {
  const t = useTranslations("settings.rbac");
  const labels = useDomainLabels();
  const errorText = useErrorText();
  const query = useApiQuery<{
    departmentPermissions: DepartmentPermissionsView;
  }>(DEPARTMENT_PERMISSIONS_QUERY, { departmentId: department.id });
  const update = useMutation<unknown>(UPDATE_DEPARTMENT_PERMISSIONS_MUTATION);

  const saved = useMemo(
    () => new Set(query.data?.departmentPermissions.codes ?? []),
    [query.data?.departmentPermissions.codes],
  );
  const [working, setWorking] = useState<Set<string> | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const current = working ?? saved;
  const grouped = groupByModule(catalog);
  const dirty = working !== null && setsDirty(saved, working);

  const apply = async () => {
    setFailure(null);
    try {
      await update.run({
        input: { departmentId: department.id, codes: [...current].sort() },
      });
      onApplied(t("departmentAppliedMsg", { department: department.name }));
      query.refetch();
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
            {t("departmentDialogTitle", { department: department.name })}
          </DialogTitle>
          <DialogDescription>
            {t("departmentDialogDescription")}
          </DialogDescription>
        </DialogHeader>

        {query.error ? (
          <p className="text-xs text-destructive">{errorText(query.error)}</p>
        ) : query.loading && !query.data ? (
          <LoadingState label={t("loading")} rows={4} />
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-xs text-muted-foreground">
              {t("memberCount", { count: department.memberCount })}
            </p>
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
                    const id = `department-permission-${permission.code}`;
                    return (
                      <li
                        key={permission.code}
                        className="flex items-start gap-2"
                      >
                        <Checkbox
                          id={id}
                          checked={current.has(permission.code)}
                          onCheckedChange={() =>
                            setWorking(toggleCode(current, permission.code))
                          }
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
        )}

        {failure ? <InlineAlert tone="error">{failure}</InlineAlert> : null}

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            {t("cancel")}
          </DialogClose>
          <Button disabled={!dirty || update.loading} onClick={apply}>
            {update.loading ? t("applying") : t("apply")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
