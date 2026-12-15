/**
 * Audit log tests.
 *
 * Covers audit log viewing, filtering, and export.
 */

import { expect, test } from "../../fixtures";
import { AuditLogPage } from "../../pages/audit-log/audit-log";

// The audit-log module is Super Admin / Tech Lead only.
const AUDITOR = {
  email: "super.admin@mes.local",
  password: "MES-dev-seed-2026!",
};

test("view audit logs and export", async ({ page, loginPage }) => {
  await loginPage.goto();
  await loginPage.login(AUDITOR.email, AUDITOR.password);

  const auditPage = new AuditLogPage(page);
  await auditPage.goto();
  await auditPage.refresh();
  await auditPage.exportLogs();
});

test("filtering narrows the recorded stream", async ({ page, loginPage }) => {
  await loginPage.goto();
  await loginPage.login(AUDITOR.email, AUDITOR.password);

  // The test creates the event it filters on, so it does not depend on a
  // seeded row that a long-lived database may have overwritten. The proxy
  // attaches the session cookie, exactly as the Settings screens do.
  const record = await page.request.post("/api/mes/graphql", {
    headers: { "Content-Type": "application/json" },
    data: JSON.stringify({
      query: /* GraphQL */ `
        mutation SetE2eSetting($input: UpdateAppSettingInput!) {
          updateAppSetting(input: $input) {
            moduleCode
            key
          }
        }
      `,
      variables: {
        input: {
          moduleCode: "settings",
          key: "e2e.audit.filter",
          value: new Date().toISOString(),
          isSecret: false,
        },
      },
    }),
  });
  expect(record.ok()).toBe(true);
  const body = (await record.json()) as {
    data?: { updateAppSetting?: { key?: string } };
    errors?: { message: string }[];
  };
  expect(body.errors).toBeUndefined();
  expect(body.data?.updateAppSetting?.key).toBe("e2e.audit.filter");

  const auditPage = new AuditLogPage(page);
  await auditPage.goto();

  const before = await auditPage.logEntries();
  expect(before.length).toBeGreaterThan(0);

  // The action filter narrows the stream to the action the write recorded:
  // every row left carries its humanized label, and no other action survives.
  await page.getByLabel(/action/i).fill("app_setting.update");
  await expect(auditPage.eventRows.first()).toBeVisible();
  await expect
    .poll(async () => {
      const entries = await auditPage.logEntries();
      return (
        entries.length > 0 &&
        entries.every((entry) => entry.includes("App Setting Update"))
      );
    })
    .toBe(true);
  const after = await auditPage.logEntries();
  expect(after.length).toBeGreaterThan(0);
  expect(after.length).toBeLessThanOrEqual(before.length);
});
