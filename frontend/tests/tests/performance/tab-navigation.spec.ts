import { expect, test } from "../../fixtures";
import { PerformanceDashboardPage } from "../../pages/performance/dashboard";

const MANAGER = {
  email: "hr.manager@mes.local",
  password: "MES-dev-seed-2026!",
};

const EMPLOYEE = {
  email: "employee@mes.local",
  password: "MES-dev-seed-2026!",
};

test("Performance restores direct tabs, preserves query state, and follows history", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(MANAGER.email, MANAGER.password);

  const performance = new PerformanceDashboardPage(page);
  await page.goto("/performance?tab=audit&source=e2e");
  await expect(performance.auditTab).toHaveAttribute("aria-selected", "true");

  await performance.personalTab.click();
  await expect(performance.personalTab).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect
    .poll(() => new URL(page.url()).searchParams.get("tab"))
    .toBe("personal");
  expect(new URL(page.url()).searchParams.get("source")).toBe("e2e");

  await page.goBack();
  await expect(performance.auditTab).toHaveAttribute("aria-selected", "true");
  await page.goForward();
  await expect(performance.personalTab).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("Performance falls back to Personal for missing or unauthorized tabs", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(EMPLOYEE.email, EMPLOYEE.password);

  const performance = new PerformanceDashboardPage(page);
  const violationsTab = page.getByRole("tab", { name: /violation tickets/i });

  await page.goto("/performance");
  await expect(performance.personalTab).toHaveAttribute(
    "aria-selected",
    "true",
  );

  await page.goto("/performance?tab=violations");
  await expect(performance.personalTab).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(violationsTab).toHaveCount(0);

  await page.goto("/performance?tab=unknown");
  await expect(performance.personalTab).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("Performance opens Violation tickets directly for a permitted manager", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(MANAGER.email, MANAGER.password);

  await page.goto("/performance?tab=violations");
  await expect(
    page.getByRole("tab", { name: /violation tickets/i }),
  ).toHaveAttribute("aria-selected", "true");
});
