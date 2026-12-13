import { expect, test } from "../../fixtures";
import { PlanningCalendarPage } from "../../pages/planning/calendar";

const PLANNER = {
  email: "hr.manager@mes.local",
  password: "MES-dev-seed-2026!",
};

const EMPLOYEE = {
  email: "employee@mes.local",
  password: "MES-dev-seed-2026!",
};

test("Planning restores direct tabs, preserves query state, and follows history", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(PLANNER.email, PLANNER.password);

  const planning = new PlanningCalendarPage(page);
  await page.goto("/planning?tab=leave&scale=WEEK&from=2026-12-07");
  await expect(planning.leaveTab).toHaveAttribute("aria-selected", "true");

  await planning.attendanceTab.click();
  await expect(planning.attendanceTab).toHaveAttribute("aria-selected", "true");
  await expect
    .poll(() => new URL(page.url()).searchParams.get("tab"))
    .toBe("attendance");
  expect(new URL(page.url()).searchParams.get("scale")).toBe("WEEK");
  expect(new URL(page.url()).searchParams.get("from")).toBe("2026-12-07");

  await page.goBack();
  await expect(planning.leaveTab).toHaveAttribute("aria-selected", "true");
  await page.goForward();
  await expect(planning.attendanceTab).toHaveAttribute("aria-selected", "true");
});

test("Planning keeps its default for missing or unauthorized employee tabs", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(EMPLOYEE.email, EMPLOYEE.password);

  const planning = new PlanningCalendarPage(page);
  await page.goto("/planning");
  await expect(planning.calendarTab).toHaveAttribute("aria-selected", "true");

  await page.goto("/planning?tab=board");
  await expect(planning.calendarTab).toHaveAttribute("aria-selected", "true");
  await expect(planning.boardTab).toHaveCount(0);

  await page.goto("/planning?tab=unknown");
  await expect(planning.calendarTab).toHaveAttribute("aria-selected", "true");
});

test("Planning opens the Approval Board directly for an approver", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(PLANNER.email, PLANNER.password);

  const planning = new PlanningCalendarPage(page);
  await page.goto("/planning?tab=board");
  await expect(planning.boardTab).toHaveAttribute("aria-selected", "true");
});
