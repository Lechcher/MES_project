import { expect, test } from "../../fixtures";
import { SettingsPage } from "../../pages/settings/settings";

const PASSWORD = "MES-dev-seed-2026!";

const SUPER_ADMIN = { email: "super.admin@mes.local", password: PASSWORD };
const HR_MANAGER = { email: "hr.manager@mes.local", password: PASSWORD };
const DEPT_HEAD = { email: "dept.head@mes.local", password: PASSWORD };
const EMPLOYEE = { email: "employee@mes.local", password: PASSWORD };

test("Settings restores technical tabs, preserves query state, and follows history", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(SUPER_ADMIN.email, SUPER_ADMIN.password);

  const settings = new SettingsPage(page);
  await page.goto("/settings?tab=rbac&source=e2e");
  await expect(settings.rbacTab).toHaveAttribute("aria-selected", "true");

  await settings.userDirectoryTab.click();
  await expect(settings.userDirectoryTab).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect
    .poll(() => new URL(page.url()).searchParams.get("tab"))
    .toBe("users");
  expect(new URL(page.url()).searchParams.get("source")).toBe("e2e");

  await page.goBack();
  await expect(settings.rbacTab).toHaveAttribute("aria-selected", "true");
  await page.goForward();
  await expect(settings.userDirectoryTab).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("Settings offers HR only User Directory and Account", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(HR_MANAGER.email, HR_MANAGER.password);

  const settings = new SettingsPage(page);
  await page.goto("/settings");
  await expect(settings.userDirectoryTab).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("tab", { name: /^account$/i })).toBeVisible();

  await page.goto("/settings?tab=rbac");
  await expect(settings.userDirectoryTab).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(settings.rbacTab).toHaveCount(0);
  await expect(settings.orgStructureTab).toHaveCount(0);
});

test("Settings defaults Dept Head to Account and rejects other direct tabs", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(DEPT_HEAD.email, DEPT_HEAD.password);

  const settings = new SettingsPage(page);
  const accountTab = page.getByRole("tab", { name: /^account$/i });
  await page.goto("/settings");
  await expect(accountTab).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab")).toHaveCount(1);

  await page.goto("/settings?tab=users");
  await expect(accountTab).toHaveAttribute("aria-selected", "true");
  await expect(settings.userDirectoryTab).toHaveCount(0);
});

test("Settings defaults Employee to Account for missing and unknown tabs", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(EMPLOYEE.email, EMPLOYEE.password);

  const settings = new SettingsPage(page);
  const accountTab = page.getByRole("tab", { name: /^account$/i });
  await page.goto("/settings?tab=account");
  await expect(accountTab).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab")).toHaveCount(1);

  await page.goto("/settings?tab=unknown");
  await expect(accountTab).toHaveAttribute("aria-selected", "true");
  await expect(settings.orgStructureTab).toHaveCount(0);
  await expect(settings.telegramTab).toHaveCount(0);
});
