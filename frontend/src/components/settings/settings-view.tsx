"use client";

import { useTranslations } from "next-intl";
import { Suspense } from "react";
import { AccountPanel } from "@/components/settings/account";
import { OrgStructure } from "@/components/settings/org-structure";
import { RbacPanel } from "@/components/settings/rbac";
import { SystemAuditLogsPanel } from "@/components/settings/system-audit-logs";
import { TelegramBotPanel } from "@/components/settings/telegram-bot";
import { TelegramWebhookPanel } from "@/components/settings/telegram-webhook";
import { UserDirectory } from "@/components/settings/user-directory";
import { AppPageHeader } from "@/components/shared/app-page-header";
import { EmptyState, LoadingState } from "@/components/shared/query-states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useDomainLabels } from "@/lib/mes/i18n/labels";
import {
  type SettingsMenu,
  settingsMenusFor,
  settingsMenusForPermissions,
} from "@/lib/mes/queries/access";
import type { RoleCode } from "@/lib/mes/queries/types";
import { useRoleCode, useViewer } from "@/lib/mes/session";
import { useTabNavigation } from "@/lib/mes/use-tab-navigation";

/**
 * Settings & IAM. Menu visibility follows the viewer's effective permission
 * set: the seeded defaults open the full technical set for `SUPER_ADMIN` and
 * `TECH_LEAD`, the User Directory for `HR_MANAGER`, and the Account tab for
 * `EMPLOYEE` and `DEPT_HEAD` — and a matrix change or a per-user override
 * moves what this view offers without a deployment.
 */
/** Catalogue key for each settings menu. */
export const MENU_KEYS = {
  account: "menuAccount",
  users: "menuUsers",
  org: "menuOrg",
  rbac: "menuRbac",
  telegram: "menuTelegram",
  audit: "menuAudit",
} as const;

export function SettingsView() {
  return (
    <Suspense fallback={<LoadingState rows={4} />}>
      <SettingsViewInner />
    </Suspense>
  );
}

function SettingsViewInner() {
  const viewer = useViewer();
  const role = useRoleCode() as RoleCode | null;
  const t = useTranslations("settings.view");
  const labels = useDomainLabels();
  const { activeTab, selectTab } = useTabNavigation<SettingsMenu>(
    viewer,
    "settings",
  );

  if (!viewer) return null;

  // The effective permission set decides the menus; the role defaults stand
  // only for a viewer built without one.
  const menus =
    viewer.permissionCodes.length > 0
      ? settingsMenusForPermissions(viewer.permissionCodes)
      : settingsMenusFor(role);

  if (menus.length === 0) {
    return (
      <div>
        <AppPageHeader
          eyebrow={labels.module("settings")}
          title={t("title")}
          description={t("hiddenDescription")}
        />
        <EmptyState
          title={t("noAccessTitle")}
          description={t("noAccessDescription")}
        />
      </div>
    );
  }

  const tab = activeTab ?? menus[0];

  return (
    <div>
      <AppPageHeader
        eyebrow={labels.module("settings")}
        title={t("title")}
        description={
          // Users-only is the HR shape whatever the account's role is: the
          // menus follow the effective permission set, so the description
          // follows them too.
          menus.length === 2 && menus.includes("users")
            ? t("hrDescription")
            : t("fullDescription", { role: role ? labels.role(role) : "—" })
        }
      />

      <Tabs
        value={tab}
        onValueChange={(value) => selectTab(value as SettingsMenu)}
      >
        <TabsList variant="line">
          {menus.map((menu) => (
            <TabsTrigger key={menu} value={menu}>
              {t(MENU_KEYS[menu])}
            </TabsTrigger>
          ))}
        </TabsList>

        {menus.includes("users") ? (
          <TabsContent value="users" className="mt-6">
            <UserDirectory />
          </TabsContent>
        ) : null}
        {menus.includes("org") ? (
          <TabsContent value="org" className="mt-6">
            <OrgStructure />
          </TabsContent>
        ) : null}
        {menus.includes("rbac") ? (
          <TabsContent value="rbac" className="mt-6">
            <RbacPanel />
          </TabsContent>
        ) : null}
        {menus.includes("telegram") ? (
          <TabsContent value="telegram" className="mt-6">
            <TelegramWebhookPanel />
            <TelegramBotPanel />
          </TabsContent>
        ) : null}
        {menus.includes("audit") ? (
          <TabsContent value="audit" className="mt-6">
            <SystemAuditLogsPanel />
          </TabsContent>
        ) : null}
        {menus.includes("account") ? (
          <TabsContent value="account" className="mt-6">
            <AccountPanel />
          </TabsContent>
        ) : null}
      </Tabs>
    </div>
  );
}
