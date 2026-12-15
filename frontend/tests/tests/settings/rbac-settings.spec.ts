/**
 * RBAC settings — the Department and Personal grids, their dialogs, and the
 * single Apply.
 *
 * The dialogs write the permission sets the server enforces, so these specs
 * assert the *effect*: a department's grant reaches its members and no other
 * department, a personal allow lifts exactly one account, and a custom role
 * created from the person dialog reaches its member — all without a
 * deployment.
 */

import type { Browser, Page } from "@playwright/test";
import { expect, test } from "../../fixtures";
import { LoginPage } from "../../pages/login";
import { SettingsPage } from "../../pages/settings/settings";

const ADMIN = "super.admin@mes.local";
const CORE_EMPLOYEE = "linh.tran@mes.local";
const OPS_EMPLOYEE = "thu.dang@mes.local";
const PASSWORD = "MES-dev-seed-2026!";

const REVIEW_PERMISSION = "bug-reports.review.read";
const REVIEW_TAB = /review history/i;

/** A signed-in page for `email`, in its own context. */
async function signIn(browser: Browser, email: string): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const loginPage = new LoginPage(page);
  await loginPage.goto();
  await loginPage.login(email, PASSWORD);
  return page;
}

/** True when the bug-reports page offers the review history the permission gates. */
async function hasReviewHistory(page: Page): Promise<boolean> {
  await page.goto("/bug-reports");
  const tab = page.getByRole("tab", { name: REVIEW_TAB });
  try {
    await tab.waitFor({ state: "visible", timeout: 8000 });
    return true;
  } catch {
    return false;
  }
}

/** One GraphQL round trip under the signed-in admin session. */
async function graphql(
  page: Page,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const response = await page.request.post("/api/mes/graphql", {
    headers: { "Content-Type": "application/json" },
    data: JSON.stringify({ query, variables }),
  });
  const body = (await response.json()) as {
    data: Record<string, unknown> | null;
    errors?: { message: string }[];
  };
  if (!response.ok() || body.errors?.length) {
    throw new Error(
      `GraphQL call failed: ${body.errors?.map((error) => error.message).join("; ")}`,
    );
  }
  if (!body.data) throw new Error("GraphQL call returned no data");
  return body.data;
}

/** Delete a leftover custom role by code, so the specs stay re-runnable. */
async function deleteRoleByCode(page: Page, code: string): Promise<void> {
  const data = (await graphql(page, `query { roles { id code } }`)) as {
    roles: { id: string; code: string }[];
  };
  const role = data.roles.find((row) => row.code === code);
  if (!role) return;
  await graphql(page, `mutation DeleteRole($id: ID!) { deleteRole(id: $id) }`, {
    id: role.id,
  });
}

async function openAdmin(page: Page): Promise<SettingsPage> {
  const settings = new SettingsPage(page);
  await settings.goto();
  await settings.openRBAC();
  return settings;
}

/** Set one department's permission from the Department grid. */
async function setDepartmentPermission(
  settings: SettingsPage,
  department: string,
  code: string,
  granted: boolean,
): Promise<void> {
  await settings.openDepartment(department);
  await settings.applyDepartmentPermission(code, granted);
}

test("the Department and Personal grids list the organization", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(ADMIN, PASSWORD);
  const settings = await openAdmin(page);

  // Every department and division is a card, with its counts.
  await expect(settings.departmentCard("Engineering").first()).toBeVisible();
  await expect(settings.departmentCard("Headquarters").first()).toBeVisible();
  await expect(
    settings.departmentCard("Engineering Core").first(),
  ).toContainText(/\d+ member/);

  // Search narrows the grid by name or code.
  await settings.departmentSearch.fill("HQ-OPS");
  await expect(
    settings.departmentCard("Headquarters Operations").first(),
  ).toBeVisible();
  await expect(settings.departmentCard("Engineering").first()).toHaveCount(0);
  await settings.departmentSearch.fill("");

  // A department dialog groups the catalog by module, and Apply starts
  // disabled because nothing has changed.
  await settings.openDepartment("Engineering");
  await expect(settings.rbacDialog).toContainText("Jobs");
  await expect(settings.rbacDialog).toContainText("settings.rbac.manage");
  await expect(settings.applyButton).toBeDisabled();
  await settings.rbacDialog.getByRole("button", { name: /cancel/i }).click();

  // The Personal grid carries user codes and roles.
  await settings.openPersonalSection();
  await settings.peopleSearch.fill("Mina Park");
  await expect(settings.personCard("V0000004")).toBeVisible();
  await settings.peopleSearch.fill("");
});

test("the user directory opens the same person editor", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(ADMIN, PASSWORD);
  const settings = new SettingsPage(page);
  await settings.goto();
  await settings.openUserDirectory();
  await settings.openUserPermissions("employee@mes.local");

  // The directory routes at the shared person dialog: roles plus the
  // three-state permission list.
  await expect(settings.rbacDialog).toContainText("Roles");
  await expect(settings.rbacDialog).toContainText("bug-reports.review.read");
  await settings.rbacDialog.getByRole("button", { name: /cancel/i }).click();
});

test("a refused Apply keeps the dialog open with the reason", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(ADMIN, PASSWORD);
  const settings = await openAdmin(page);
  await settings.openPersonalSection();
  await settings.openPerson("super.admin@mes.local");

  // Denying oneself RBAC management is refused; the working set stays.
  await settings.setPersonPermission("settings.rbac.manage", "deny");
  await settings.applyButton.click();

  await expect(settings.rbacDialog).toBeVisible();
  await expect(settings.rbacDialog).toContainText(
    /cannot change your own roles/i,
  );
  await settings.rbacDialog.getByRole("button", { name: /cancel/i }).click();
});

test("a department's grant reaches its members and no other department", async ({
  page,
  browser,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(ADMIN, PASSWORD);
  const settings = await openAdmin(page);

  // Clear any leftover from an earlier run.
  await setDepartmentPermission(
    settings,
    "Engineering Core",
    REVIEW_PERMISSION,
    false,
  );

  await setDepartmentPermission(
    settings,
    "Engineering Core",
    REVIEW_PERMISSION,
    true,
  );
  await expect(settings.rbacDialog).toHaveCount(0);

  // A member of the division gains the review surface...
  const coreEmployee = await signIn(browser, CORE_EMPLOYEE);
  expect(await hasReviewHistory(coreEmployee)).toBe(true);

  // ...an employee of another department does not.
  const opsEmployee = await signIn(browser, OPS_EMPLOYEE);
  expect(await hasReviewHistory(opsEmployee)).toBe(false);

  // Removing the grant closes it for the division's members again.
  await settings.openDepartment("Engineering Core");
  await settings.applyDepartmentPermission(REVIEW_PERMISSION, false);
  expect(await hasReviewHistory(coreEmployee)).toBe(false);

  await coreEmployee.context().close();
  await opsEmployee.context().close();
});

test("a personal allow lifts exactly one account", async ({
  page,
  browser,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(ADMIN, PASSWORD);
  const settings = await openAdmin(page);

  await settings.openPersonalSection();
  await settings.openPerson("thu.dang@mes.local");
  await settings.setPersonPermission(REVIEW_PERMISSION, "allow");
  await settings.applyDialog();

  // That account reaches the review history...
  const employee = await signIn(browser, OPS_EMPLOYEE);
  expect(await hasReviewHistory(employee)).toBe(true);

  // ...and no other employee does, including a same-department colleague.
  const colleague = await signIn(browser, "son.bui@mes.local");
  expect(await hasReviewHistory(colleague)).toBe(false);

  // Clearing the override returns the account to its role's set.
  await settings.openPerson("thu.dang@mes.local");
  await settings.setPersonPermission(REVIEW_PERMISSION, "clear");
  await settings.applyDialog();
  expect(await hasReviewHistory(employee)).toBe(false);

  await employee.context().close();
  await colleague.context().close();
});

test("a custom role created from the person dialog reaches its member", async ({
  page,
  browser,
  loginPage,
}) => {
  const roleCode = "E2E_RBAC_ROLE";
  const roleName = "E2E Review Role";

  await loginPage.goto();
  await loginPage.login(ADMIN, PASSWORD);
  const settings = await openAdmin(page);
  await deleteRoleByCode(page, roleCode);

  await settings.openPersonalSection();
  await settings.openPerson("quang.pham@mes.local");

  // Create the role inside the person's dialog, granting it the review code.
  await settings.createRoleFromPerson(roleCode, roleName, REVIEW_PERMISSION);
  await settings.applyDialog();

  // The member gains the capability through the new role.
  const member = await signIn(browser, "quang.pham@mes.local");
  expect(await hasReviewHistory(member)).toBe(true);

  // Clean up: remove the role from the member, then delete the role itself.
  await settings.openPerson("quang.pham@mes.local");
  await settings.removePersonRole(roleCode);
  await settings.applyDialog();
  await deleteRoleByCode(page, roleCode);
  expect(await hasReviewHistory(member)).toBe(false);

  await member.context().close();
});
