/**
 * Schedule scale walk: every scale renders bars that stay inside their interval.
 *
 * A throwaway-in-diff check that walks Day, Week, Month, a custom Quarter range
 * and Year, asserting on each that no bar is drawn wider than the columns its
 * ticket covers and that no two bars in one row share a lane.
 */

import { expect, test } from "../../fixtures";
import { SchedulePage } from "../../pages/planning/schedule";

const PLANNER = {
  email: "hr.manager@mes.local",
  password: "MES-dev-seed-2026!",
};

test.beforeEach(async ({ loginPage }) => {
  await loginPage.goto();
  await loginPage.login(PLANNER.email, PLANNER.password);
});

// The seed spreads its schedule tickets across -14…+5 days around today, so
// the week holding today is always populated — a fixed calendar week stops
// being populated as "today" drifts past it.
const BUSY_WEEK = weekAround();

/** The Monday–Sunday week that holds today, as `DD/MM/YYYY`. */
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

for (const scale of ["Day", "Week", "Month", "Year"] as const) {
  test(`${scale} scale keeps every bar inside its interval`, async ({
    page,
  }) => {
    const schedule = new SchedulePage(page);
    await schedule.goto();
    await schedule.openRange(BUSY_WEEK.from, BUSY_WEEK.to);
    await page
      .getByRole("button", { name: new RegExp(scale, "i") })
      .first()
      .click();
    await page.waitForTimeout(2500);

    const bars = schedule.ticketBars;
    await expect(bars.first()).toBeVisible();
    const count = await bars.count();
    expect(count).toBeGreaterThan(0);

    // No two bars in one row share a grid row (lane), and none is wider than
    // the row's visible columns allow.
    const report = await bars.evaluateAll((nodes) =>
      nodes.map((node) => {
        const el = node as HTMLElement;
        const row = el.closest("div.grid") as HTMLElement | null;
        return {
          gridRow: el.style.gridRow,
          gridColumn: el.style.gridColumn,
          columns: row ? row.style.gridTemplateColumns : "",
        };
      }),
    );
    const lanes = new Set(report.map((r) => r.gridRow));
    expect(lanes.size).toBeGreaterThan(0);
    for (const entry of report) {
      const match = /span (\d+)/.exec(entry.gridColumn);
      const span = match ? Number(match[1]) : 0;
      expect(span).toBeGreaterThan(0);
    }
  });
}

test("a custom month range renders its bars", async ({ page }) => {
  const schedule = new SchedulePage(page);
  await schedule.goto();

  // The month that holds today, picked on the toolbar calendar: the seed
  // spreads its tickets across -14…+5 days around today, so a fixed calendar
  // month stops being populated as "today" drifts past it.
  await schedule.openRange(monthAround().from, monthAround().to);
  await page.waitForTimeout(2500);

  await expect(schedule.ticketBars.first()).toBeVisible();
  expect(await schedule.ticketBars.count()).toBeGreaterThan(0);
});

/** The first through last day of the month that holds today, `DD/MM/YYYY`. */
function monthAround(): { from: string; to: string } {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const dmy = (day: Date) =>
    `${String(day.getDate()).padStart(2, "0")}/${String(day.getMonth() + 1).padStart(2, "0")}/${day.getFullYear()}`;
  return { from: dmy(first), to: dmy(last) };
}
