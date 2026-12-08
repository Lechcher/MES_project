/**
 * Planning calendar tests.
 *
 * Covers the planning tabs, week navigation on the schedule toolbar, the
 * scheduling of the seeded tickets, and creating a task from the calendar.
 */

import type { Page } from "@playwright/test";
import { deleteTicketsByTitle, expect, test } from "../../fixtures";
import { PlanningCalendarPage } from "../../pages/planning/calendar";
import { SchedulePage } from "../../pages/planning/schedule";

// A manager-role account: the seeded demo accounts are the only sign-in
// credentials the dev stack knows, and the company scope sees every row.
const PLANNER = {
  email: "hr.manager@mes.local",
  password: "MES-dev-seed-2026!",
};

// The week the seeded multi-lane tickets live in (02–20/11/2026 in the dev
// data); the default view follows "today", which drifts past them.
// The seed's schedule tickets span -14…+5 days around today, so the week
// holding today is the populated one — a fixed calendar week stops being
// populated as "today" drifts past it.
const THIS_WEEK = weekAround();

/** The `from` range param the toolbar's navigation writes to the URL. */
function rangeFrom(page: Page): string | null {
  return new URL(page.url()).searchParams.get("from");
}

/** Local `YYYY-MM-DD`, the date-only shape the form's pickers take. */
function localDay(offsetDays = 0): string {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * The Monday–Sunday week that holds `offsetDays` from today, as `DD/MM/YYYY`.
 *
 * The seed spreads its schedule tickets across -14…+5 days around today, so
 * the week that holds today is always populated — a fixed calendar week stops
 * being populated as "today" drifts past it.
 */
function weekAround(offsetDays = 0): { from: string; to: string } {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  const monday = new Date(date);
  monday.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  const dmy = (day: Date) =>
    `${String(day.getDate()).padStart(2, "0")}/${String(day.getMonth() + 1).padStart(2, "0")}/${day.getFullYear()}`;
  return { from: dmy(monday), to: dmy(sunday) };
}

/** Whole days between two `YYYY-MM-DD` values. */
function daysBetween(fromIso: string, toIso: string): number {
  const from = new Date(`${fromIso}T00:00:00`);
  const to = new Date(`${toIso}T00:00:00`);
  return Math.round((to.getTime() - from.getTime()) / 86_400_000);
}

/** Pick a day in one of the form's calendar pickers, by its `YYYY-MM-DD`. */
async function pickDay(page: Page, triggerId: string, isoDay: string) {
  await page.locator(`#${triggerId}`).click();
  const popover = page.locator('[data-slot="popover-content"][data-open]');
  await expect(popover).toBeVisible();
  const [year, month, day] = isoDay.split("-");
  const dayButton = popover.locator(
    `button[data-day="${Number(month)}/${Number(day)}/${year}"]`,
  );
  // The picker opens on the current month; step toward the target month.
  const now = new Date();
  const target = new Date(Number(year), Number(month) - 1, 1);
  const current = new Date(now.getFullYear(), now.getMonth(), 1);
  const nav = target < current ? /previous month/i : /next month/i;
  for (let guard = 0; guard < 24; guard += 1) {
    if ((await dayButton.count()) > 0) break;
    await popover.getByRole("button", { name: nav }).click();
  }
  await dayButton.first().click();
  // The picker stays open after the pick, and its closing popover keeps
  // answering role=dialog — dismissing it leaves the editor's dialog alone.
  await page.keyboard.press("Escape");
}

test("navigate between calendar tabs", async ({ page, loginPage }) => {
  await loginPage.goto();
  await loginPage.login(PLANNER.email, PLANNER.password);

  const calendarPage = new PlanningCalendarPage(page);
  await calendarPage.goto();
  await calendarPage.openCalendar();

  await calendarPage.openLeave();
  await expect(
    calendarPage.page.getByRole("tab", { name: /leave/i }),
  ).toHaveAttribute("aria-selected", "true");

  await calendarPage.openAttendance();
  await expect(
    calendarPage.page.getByRole("tab", { name: /attendance/i }),
  ).toHaveAttribute("aria-selected", "true");
});

test("the toolbar steps the visible week and returns to today", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(PLANNER.email, PLANNER.password);

  const calendarPage = new PlanningCalendarPage(page);
  await calendarPage.goto();
  await calendarPage.openCalendar();

  // One step back writes the previous week into the URL; one step forward
  // lands a week later, and Today returns to the week that holds today.
  await calendarPage.previousRange();
  const previous = rangeFrom(page);
  expect(previous).toMatch(/^\d{4}-\d{2}-\d{2}$/);

  await calendarPage.nextRange();
  const next = rangeFrom(page);
  expect(daysBetween(previous ?? "", next ?? "")).toBe(7);

  await calendarPage.todayRange();
  expect(rangeFrom(page)).toBe(next);
});

test("the schedule draws the seeded tickets in the chosen week", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(PLANNER.email, PLANNER.password);

  const calendarPage = new PlanningCalendarPage(page);
  const schedule = new SchedulePage(page);
  await calendarPage.goto();
  await calendarPage.openCalendar();

  // Open the populated week through the toolbar's calendar picker: the grid
  // schedules every ticket whose dates the window covers.
  await schedule.openRange(THIS_WEEK.from, THIS_WEEK.to);
  const codes = await calendarPage.scheduledTaskCodes();
  // A bar carries its task code in the monospace span; the seed's codes follow
  // the same shape as the app's, so the check is on a code being drawn, not
  // on a fixed number that a re-seed or a renumber moves.
  const taskCodes = codes.filter((code) => /^T/.test(code));
  expect(taskCodes.length).toBeGreaterThan(0);
});

test("a task created from the calendar lands on the grid", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(PLANNER.email, PLANNER.password);

  const calendarPage = new PlanningCalendarPage(page);
  const schedule = new SchedulePage(page);
  await calendarPage.goto();
  await calendarPage.openCalendar();

  // Create a one-day task for today through the toolbar's editor: the
  // default window follows today, so the bar lands in view without a range
  // change — a fixed calendar day drifts out of the default window.
  await schedule.openEditorFromNew();
  await schedule.selectCategory("DAILY");
  // The editor refuses a ticket with no assignee, and the picker's list opens
  // on an "Unassigned" placeholder — the first real member is enough for a
  // bar to land.
  await page.locator("#task-assignee").click();
  await page
    .getByRole("option")
    .filter({ hasNotText: /unassigned/i })
    .first()
    .click();
  await pickDay(page, "task-day", localDay());
  await schedule.dialog.getByLabel(/title/i).fill("E2E calendar task");
  await schedule.save();

  // The new task is scheduled as a bar carrying its title. Auto-forking
  // copies it to the department's other members, so one bar per copy is
  // drawn and the check is on the first of them.
  const bar = page.locator(
    '[data-task-type][role=button][title*="E2E calendar task"]',
  );
  await expect(bar.first()).toBeVisible();

  // The editor's create fans out like any other, and this one is driven
  // through the UI, so its copies are removed by title afterwards.
  await deleteTicketsByTitle(page, "E2E calendar task");
});
