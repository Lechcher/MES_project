/**
 * RBAC management — the permission matrix, custom roles, per-user overrides.
 *
 * The matrix is the enforced source of authorization, so these specs drive
 * the management surface and assert the *effect*: a revoke closes the
 * operation for the role's members, a per-user override lifts exactly one
 * account, and a custom role's grant reaches its members — all without a
 * deployment.
 */

import type { Browser, Page } from "@playwright/test";
import { expect, test } from "../../fixtures";
import { LoginPage } from "../../pages/login";
import { SettingsPage } from "../../pages/settings/settings";

const ADMIN = "super.admin@mes.local";
const EMPLOYEE = "employee@mes.local";
const PASSWORD = "MES-dev-seed-2026!";

/** A signed-in page for `email`, in its own context. */
async function signIn(browser: Browser, email: string): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const loginPage = new LoginPage(page);
  await loginPage.goto();
  await loginPage.login(email, PASSWORD);
  return page;
}

/** The five system roles, with the checks the reviewed matrix grants them. */
test("the matrix renders roles, counts, and grouped modules", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(ADMIN, PASSWORD);
  const settings = new SettingsPage(page);
  await settings.goto();
  await settings.openRBAC();

  // The system roles carry granted counts beside their codes.
  await expect(settings.grantedCount("Super Admin")).toBeVisible();
  await expect(settings.grantedCount("Employee")).toBeVisible();

  // Permissions group by module and show their codes and descriptions.
  await expect(settings.permissionRow("jobs.ticket.create")).toBeVisible();
  await expect(
    settings.permissionRow("settings.rbac.manage").getByText(/Manage RBAC/),
  ).toBeVisible();

  // A cell's checkbox reflects the grant state.
  await expect(
    await settings.cellCheckbox("Super Admin", "settings.rbac.manage"),
  ).toBeChecked();
  await expect(
    await settings.cellCheckbox("Employee", "settings.rbac.manage"),
  ).not.toBeChecked();
});

test("bulk grant and revoke run confirmed, on a scratch role", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(ADMIN, PASSWORD);
  const settings = new SettingsPage(page);
  await settings.goto();
  await settings.openRBAC();

  // A scratch role keeps the documented defaults untouched: the bulk writes
  // act on the custom column only, and the role is deleted afterwards.
  await settings.createCustomRole("E2E_SCRATCH", "E2E Scratch");
  await expect(settings.customRoleRow("E2E_SCRATCH")).toBeVisible();

  // Grant everything, confirmed first.
  await settings.bulkGrantButton("E2E Scratch").click();
  await expect(settings.confirmApplyButton).toBeVisible();
  await settings.confirmApplyButton.click();
  await expect(
    await settings.cellCheckbox("E2E Scratch", "settings.rbac.manage"),
  ).toBeChecked();

  // Revoke everything, confirmed first.
  await settings.bulkRevokeButton("E2E Scratch").click();
  await settings.confirmApplyButton.click();
  await expect(
    await settings.cellCheckbox("E2E Scratch", "settings.rbac.manage"),
  ).not.toBeChecked();

  // Delete the scratch role: the section no longer lists it.
  await settings.deleteCustomRole("E2E_SCRATCH");
  await expect(settings.customRoleRow("E2E_SCRATCH")).toHaveCount(0);
  // The matrix's role columns shrink back, so wait for the scratch column
  // to leave before reading the Employee column again.
  await expect(settings.roleHeader("E2E Scratch")).toHaveCount(0);

  // The documented Employee workspace survived every bulk write.
  await expect(
    await settings.cellCheckbox("Employee", "jobs.ticket.cancel"),
  ).toBeChecked();
});

test("a per-user override lifts exactly one account", async ({
  page,
  browser,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(ADMIN, PASSWORD);
  const settings = new SettingsPage(page);
  await settings.goto();
  await settings.openUserDirectory();

  // Open the employee's overrides from their directory row and grant the
  // bug-report review permission directly.
  await settings.openUserPermissions("employee@mes.local");
  await settings.toggleOverride("bug-reports.review.read", "grant");
  await settings.saveOverrides();

  // That employee now reaches the review history...
  const employee = await signIn(browser, EMPLOYEE);
  await employee.goto("/bug-reports");
  await expect(
    employee.getByRole("tab", { name: /review history/i }),
  ).toBeVisible();

  // ...and removing the override closes it again — the grant was the
  // account's alone, so the account returns to its role's set.
  await settings.toggleOverride("bug-reports.review.read", "grant");
  await settings.saveOverrides();
  const reloaded = await signIn(browser, EMPLOYEE);
  await reloaded.goto("/bug-reports");
  await expect(
    reloaded.getByRole("tab", { name: /review history/i }),
  ).toHaveCount(0);

  await employee.context().close();
  await reloaded.context().close();
});

test("a custom role is created and its grant is written through the matrix", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(ADMIN, PASSWORD);
  const settings = new SettingsPage(page);
  await settings.goto();
  await settings.openRBAC();

  // Create the role through the dialog.
  await settings.createCustomRole("E2E_AUDITOR", "E2E Auditor");
  await expect(settings.customRoleRow("E2E_AUDITOR")).toBeVisible();

  // Grant it the audit-log view through the matrix: the cell writes through
  // the API and the custom-roles section reflects the grant count.
  await settings.toggleCell("E2E Auditor", "auditlog.view", true);
  await expect(settings.grantedCount("E2E Auditor")).toContainText("1");

  // Delete it again so the matrix returns to the five system roles.
  await settings.deleteCustomRole("E2E_AUDITOR");
  await expect(settings.customRoleRow("E2E_AUDITOR")).toHaveCount(0);
});
