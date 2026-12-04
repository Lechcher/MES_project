"use client";

/**
 * The bug reports screen.
 *
 * Three tabs over one app: filing a report (every authenticated role),
 * reading back your own reports (every role), and the review history (the
 * technical roles only — the shell offers the app to everyone, the reviewer
 * tab inside follows the permission the server enforces). The server stays
 * the authority: this gating only decides which tab is offered, never which
 * data a caller may reach.
 */

import { useTranslations } from "next-intl";
import { useState } from "react";
import { AppPageHeader } from "@/components/shared/app-page-header";
import { InlineAlert } from "@/components/shared/query-states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { canReviewBugReports } from "@/lib/mes/queries/access";
import type { RoleCode } from "@/lib/mes/queries/types";
import { useRoleCode, useViewer } from "@/lib/mes/session";
import { BugReportForm } from "./bug-report-form";
import { BugReportHistory } from "./bug-report-history";
import { MyBugReports } from "./my-bug-reports";

type BugReportsTab = "report" | "mine" | "review";

export function BugReportsView() {
  const t = useTranslations("bugReports");
  const viewer = useViewer();
  const role = useRoleCode() as RoleCode | null;
  const [tab, setTab] = useState<BugReportsTab>("report");
  const [mineOffsetNonce, setMineOffsetNonce] = useState(0);
  // The filing's confirmation lives here, not on the form: filing switches to
  // the caller's own list, and the form unmounts with its tab — a
  // confirmation that vanishes with it confirms nothing.
  const [filed, setFiled] = useState(false);

  if (!viewer) return null;
  const reviewer = canReviewBugReports(role);

  return (
    <section className="flex flex-col gap-4">
      <AppPageHeader title={t("title")} description={t("description")} />
      {filed ? (
        <InlineAlert tone="success">{t("form.filed")}</InlineAlert>
      ) : null}

      <Tabs
        value={tab}
        onValueChange={(value) => {
          setFiled(false);
          setTab(value as BugReportsTab);
        }}
      >
        <TabsList>
          <TabsTrigger value="report">{t("tabs.report")}</TabsTrigger>
          <TabsTrigger value="mine">{t("tabs.mine")}</TabsTrigger>
          {reviewer ? (
            <TabsTrigger value="review">{t("tabs.review")}</TabsTrigger>
          ) : null}
        </TabsList>
        <TabsContent value="report" className="pt-4">
          <BugReportForm
            onFiled={() => {
              setFiled(true);
              setMineOffsetNonce((nonce) => nonce + 1);
              setTab("mine");
            }}
          />
        </TabsContent>
        <TabsContent value="mine" className="pt-4">
          {/* The nonce remounts the list after a filing, so the new report
              leads the caller's own history without a manual reload. */}
          <MyBugReports key={mineOffsetNonce} />
        </TabsContent>
        <TabsContent value="review" className="pt-4">
          {reviewer ? <BugReportHistory /> : null}
        </TabsContent>
      </Tabs>
    </section>
  );
}
