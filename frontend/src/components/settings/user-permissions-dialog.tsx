"use client";

import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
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
import { useErrorText } from "@/lib/mes/i18n/error-text";
import {
  PERMISSIONS_QUERY,
  UPDATE_USER_PERMISSIONS_MUTATION,
  USER_PERMISSIONS_QUERY,
} from "@/lib/mes/queries/settings";
import type {
  PermissionRef,
  UserPermissionsView,
} from "@/lib/mes/queries/types";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import { useMutation } from "@/lib/mes/session";
import { toggleOverride } from "./rbac-matrix";

/**
 * The per-user permission editor: one user's role grants, their per-user
 * overrides, and the effective set the server enforces. Opened from the user
 * directory (or the RBAC panel); a deny always beats every role grant, and
 * denying oneself the RBAC-manage permission is refused by the server.
 */
export function UserPermissionsDialog({
  userId,
  catalog,
  onClose,
  onSaved,
  onFailed,
}: {
  /** The user whose permissions are edited, or `null` when closed. */
  userId: string | null;
  /** Every catalog code, so a grant can reach beyond the roles' grants. */
  catalog?: readonly PermissionRef[];
  onClose(): void;
  onSaved(message: string): void;
  onFailed(message: string): void;
}) {
  const t = useTranslations("settings.rbac");
  const errorText = useErrorText();
  // The panel passes the catalog it already holds; the user directory opens
  // this dialog on its own, so it fetches one here.
  const catalogQuery = useApiQuery<{ permissions: PermissionRef[] }>(
    PERMISSIONS_QUERY,
    {},
    { enabled: catalog === undefined },
  );
  const codes = catalog ?? catalogQuery.data?.permissions ?? [];
  const view = useApiQuery<{ userPermissions: UserPermissionsView }>(
    USER_PERMISSIONS_QUERY,
    { userId },
    { enabled: Boolean(userId) },
  );
  const updateUserPermissions = useMutation<unknown>(
    UPDATE_USER_PERMISSIONS_MUTATION,
  );
  const [grants, setGrants] = useState<Set<string>>(new Set());
  const [denies, setDenies] = useState<Set<string>>(new Set());
  const [dirty, setDirty] = useState(false);
  const data = view.data?.userPermissions;
  const effective = useMemo(
    () => new Set(data?.effective ?? []),
    [data?.effective],
  );

  // Seed the working sets from the view once it arrives, and reset whenever
  // the dialog opens for a different user. A late-arriving view must not
  // clobber edits in flight, so seeding stops as soon as the set is dirty.
  const seedUserId = data?.userId;
  const seedGrants = data?.grants;
  const seedDenies = data?.denies;
  useEffect(() => {
    if (!seedUserId || dirty) return;
    setGrants(new Set(seedGrants ?? []));
    setDenies(new Set(seedDenies ?? []));
    setDirty(false);
  }, [seedUserId, seedGrants, seedDenies, dirty]);

  if (!userId) return null;

  const toggleGrant = (code: string, on: boolean) => {
    const next = toggleOverride(grants, denies, code, "grant", on);
    setGrants(next.grants);
    setDenies(next.denies);
    setDirty(true);
  };

  const toggleDeny = (code: string, on: boolean) => {
    const next = toggleOverride(grants, denies, code, "deny", on);
    setGrants(next.grants);
    setDenies(next.denies);
    setDirty(true);
  };

  const save = async () => {
    try {
      await updateUserPermissions.run({
        input: {
          userId,
          grants: [...grants],
          denies: [...denies],
        },
      });
      onSaved(t("overridesSavedMsg"));
      setDirty(false);
      view.refetch();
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
      <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("userOverridesTitle")}</DialogTitle>
          <DialogDescription>
            {data
              ? `${data.roleCodes.join(", ")} · ${t("effectiveCount", { count: data.effective.length })}`
              : t("loading")}
          </DialogDescription>
        </DialogHeader>

        <ul className="flex flex-col gap-1">
          {codes.map((permission) => {
            const code = permission.code;
            const isGrant = grants.has(code);
            const isDeny = denies.has(code);
            return (
              <li
                key={code}
                className="flex flex-wrap items-center justify-between gap-2 border border-border p-2"
              >
                <div>
                  <span className="font-mono text-xs">{code}</span>
                  {effective.has(code) ? (
                    <Badge variant="outline" className="ml-2">
                      {t("effectiveBadge")}
                    </Badge>
                  ) : null}
                </div>
                <fieldset className="flex gap-4 border-0 p-0">
                  <span className="flex items-center gap-1 text-xs">
                    <Checkbox
                      id={`${code}-grant`}
                      checked={isGrant}
                      onCheckedChange={(checked) =>
                        toggleGrant(code, checked === true)
                      }
                    />
                    <Label htmlFor={`${code}-grant`}>{t("grantLabel")}</Label>
                  </span>
                  <span className="flex items-center gap-1 text-xs">
                    <Checkbox
                      id={`${code}-deny`}
                      checked={isDeny}
                      onCheckedChange={(checked) =>
                        toggleDeny(code, checked === true)
                      }
                    />
                    <Label htmlFor={`${code}-deny`}>{t("denyLabel")}</Label>
                  </span>
                </fieldset>
              </li>
            );
          })}
        </ul>

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            {t("cancel")}
          </DialogClose>
          <Button disabled={!dirty} onClick={save}>
            {t("saveOverrides")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
