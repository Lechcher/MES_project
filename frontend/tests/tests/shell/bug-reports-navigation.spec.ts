import { expect, test } from "../../fixtures";
import { BugReportsPage } from "../../pages/bug-reports";

const PASSWORD = "MES-dev-seed-2026!";
const TECH_LEAD = { email: "tech.lead@mes.local", password: PASSWORD };
const EMPLOYEE = { email: "employee@mes.local", password: PASSWORD };

test("Bug Reports restores direct tabs, preserves query state, and follows history", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(TECH_LEAD.email, TECH_LEAD.password);

  const reports = new BugReportsPage(page);
  await page.goto("/bug-reports?tab=review&source=e2e");
  await expect(reports.reviewTab()).toHaveAttribute("aria-selected", "true");

  await reports.mineTab().click();
  await expect(reports.mineTab()).toHaveAttribute("aria-selected", "true");
  await expect
    .poll(() => new URL(page.url()).searchParams.get("tab"))
    .toBe("mine");
  expect(new URL(page.url()).searchParams.get("source")).toBe("e2e");

  await page.goBack();
  await expect(reports.reviewTab()).toHaveAttribute("aria-selected", "true");
  await page.goForward();
  await expect(reports.mineTab()).toHaveAttribute("aria-selected", "true");
});

test("Bug Reports falls back to Report for missing or unauthorized tabs", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(EMPLOYEE.email, EMPLOYEE.password);

  const reports = new BugReportsPage(page);
  await page.goto("/bug-reports");
  await expect(reports.reportTab()).toHaveAttribute("aria-selected", "true");

  await page.goto("/bug-reports?tab=review");
  await expect(reports.reportTab()).toHaveAttribute("aria-selected", "true");
  await expect(reports.reviewTab()).toHaveCount(0);

  await page.goto("/bug-reports?tab=unknown");
  await expect(reports.reportTab()).toHaveAttribute("aria-selected", "true");
});
