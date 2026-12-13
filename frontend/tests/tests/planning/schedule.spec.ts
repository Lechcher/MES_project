/**
 * Schedule ticket-bar and editor tests.
 *
 * Covers the bar surface (light fill with the state color on the border), the
 * one-column span of a `DAILY` bar, lane stacking when an employee holds
 * overlapping tickets, the editor's per-category time controls, and its
 * horizontal scrolling when the window is narrower than the form.
 */

import { expect, test } from "../../fixtures";
import { SchedulePage } from "../../pages/planning/schedule";

// An HR manager sees the company-wide schedule and may write to any
// department, which the bar and editor checks need.
const PLANNER = {
  email: "hr.manager@mes.local",
  password: "MES-dev-seed-2026!",
};

// The week the seeded overlapping and out-of-shape tickets live in. The
// default view follows "today", which eventually drifts past them: the
// seeded tickets span 02–20/11/2026, and 09–15/11 is their densest week.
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

test.beforeEach(async ({ loginPage }) => {
  // `LoginPage.login` fills the form without navigating, so the sign-in page
  // has to be opened first.
  await loginPage.goto();
  await loginPage.login(PLANNER.email, PLANNER.password);
});

test("a ticket bar keeps the light fill and its state color on the border", async ({
  page,
}) => {
  const schedule = new SchedulePage(page);
  await schedule.goto();

  const bar = schedule.ticketBars.first();
  await expect(bar).toBeVisible();

  const surface = await bar.evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      background: style.backgroundColor,
      color: style.color,
      borderColor: style.borderTopColor,
      borderWidth: style.borderTopWidth,
    };
  });
  // The Carbon light gray surface, dark text, and the state color as the
  // 1 px border around it.
  expect(surface.background).toBe("rgb(244, 244, 244)");
  expect(surface.color).toBe("rgb(22, 22, 22)");
  expect(surface.borderWidth).toBe("1px");
  expect(surface.borderColor).not.toBe(surface.background);

  // The bar's own data attributes must agree with the registry it came from.
  const state = await bar.getAttribute("data-ticket-state");
  const category = await bar.getAttribute("data-task-type");
  expect(["REQ", "ACT", "PEN", "APP", "REJ", "CAN", "OVERDUE"]).toContain(
    state,
  );
  expect(["DAILY", "MULTI_DAY", "HOURLY"]).toContain(category);
});

test("a daily ticket bar covers exactly one column", async ({ page }) => {
  const schedule = new SchedulePage(page);
  await schedule.goto();
  await schedule.openRange(BUSY_WEEK.from, BUSY_WEEK.to);

  const bar = page.locator('[data-task-type="DAILY"][role="button"]').first();
  await expect(bar).toBeVisible();

  // The placement is a single column of the row's grid.
  const gridColumn = await bar.evaluate(
    (node) => (node as HTMLElement).style.gridColumn,
  );
  expect(gridColumn).toMatch(/\/ span 1$/);

  // And its width is that one column, not the whole row.
  const columnWidth = await schedule.dayColumnWidth();
  const barWidth = (await bar.boundingBox())?.width ?? 0;
  expect(columnWidth).toBeGreaterThan(0);
  expect(barWidth).toBeGreaterThan(columnWidth * 0.5);
  expect(barWidth).toBeLessThan(columnWidth * 1.1);
});

test("an employee's overlapping tickets stack into lanes instead of overlapping", async ({
  page,
}) => {
  const schedule = new SchedulePage(page);
  await schedule.goto();
  await schedule.openRange(BUSY_WEEK.from, BUSY_WEEK.to);

  // The busiest row: the schedule packs several tickets into lanes, and no two
  // of them may be drawn on top of each other.
  const busiest = await schedule.rowWithMostBars();
  expect(busiest, "a row with several tickets exists").not.toBeNull();
  if (!busiest) return;
  expect(busiest.count).toBeGreaterThan(1);

  const bars = await schedule.barsInRow(busiest.index);
  for (let a = 0; a < bars.length; a += 1) {
    for (let b = a + 1; b < bars.length; b += 1) {
      const left = bars[a];
      const right = bars[b];
      const overlapX =
        Math.min(left.box.right, right.box.right) -
        Math.max(left.box.x, right.box.x);
      const overlapY =
        Math.min(left.box.bottom, right.box.bottom) -
        Math.max(left.box.y, right.box.y);
      expect(
        overlapX <= 1 || overlapY <= 1,
        `${left.code} and ${right.code} must not overlap`,
      ).toBe(true);
    }
  }

  // Bars may share a lane only when their columns do not overlap, and the row
  // is tall enough to hold every lane it reports.
  const geometry = await schedule.rowGeometry(busiest.index);
  expect(geometry.lanes).toBeGreaterThanOrEqual(1);
  expect(geometry.height).toBe(geometry.lanes * 52);
  for (const bar of bars) {
    const lane = Number(bar.gridRow.split(" ")[0]);
    expect(lane).toBeLessThanOrEqual(geometry.lanes);
  }
});

test("the editor offers only the controls each category allows", async ({
  page,
}) => {
  const schedule = new SchedulePage(page);
  await schedule.goto();

  await schedule.openEditorFromNew();

  // DAILY: one day, no end day and no hours.
  await schedule.selectCategory("DAILY");
  await expect(schedule.dayOnlyInput).toBeVisible();
  await expect(schedule.endDayInput).toBeHidden();
  await expect(schedule.hourDayInput).toBeHidden();
  await expect(schedule.startHourInput).toBeHidden();
  await expect(schedule.endHourInput).toBeHidden();

  // MULTI_DAY: a start day and an end day, no hours.
  await schedule.selectCategory("MULTI_DAY");
  await expect(schedule.dayOnlyInput).toBeHidden();
  await expect(schedule.startDayInput).toBeVisible();
  await expect(schedule.endDayInput).toBeVisible();
  await expect(schedule.startHourInput).toBeHidden();
  await expect(schedule.endHourInput).toBeHidden();

  // HOURLY: a start hour and an end hour on the same day, no end day.
  await schedule.selectCategory("HOURLY");
  await expect(schedule.dayOnlyInput).toBeHidden();
  await expect(schedule.endDayInput).toBeHidden();
  await expect(schedule.hourDayInput).toBeVisible();
  await expect(schedule.startHourInput).toBeVisible();
  await expect(schedule.endHourInput).toBeVisible();
});

test("the editor's time controls stay inside their own column", async ({
  page,
}) => {
  const schedule = new SchedulePage(page);
  await schedule.goto();
  await schedule.openEditorFromNew();

  for (const category of ["DAILY", "MULTI_DAY", "HOURLY"] as const) {
    await schedule.selectCategory(category);
    await expect(schedule.dialog).toBeVisible();

    const rows = await schedule.timeControlRows();
    expect(
      rows.length,
      `${category} renders its time controls`,
    ).toBeGreaterThan(0);

    for (const row of rows) {
      for (const cell of row.cells) {
        for (const control of cell.controls) {
          // The day picker and its shift button share one column: the picker
          // is `shrink-0` at its base, so without a shrink allowance it holds
          // its basis and pushes the shift button into the next column, over
          // whatever text sits there.
          expect(
            control.box.right,
            `${category}: ${control.label} stays inside its column`,
          ).toBeLessThanOrEqual(cell.box.right + 0.5);
        }
        // No control of one column may land on another column's control.
        for (const other of row.cells) {
          if (other === cell) continue;
          for (const control of cell.controls) {
            for (const otherControl of other.controls) {
              const overlaps =
                control.box.left < otherControl.box.right &&
                otherControl.box.left < control.box.right &&
                control.box.top < otherControl.box.bottom &&
                otherControl.box.top < control.box.bottom;
              expect(
                overlaps,
                `${category}: ${control.label} clears ${otherControl.label}`,
              ).toBe(false);
            }
          }
        }
      }
    }
  }
});

test("the editor scrolls horizontally inside the dialog", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const schedule = new SchedulePage(page);
  await schedule.goto();

  await schedule.openEditorFromNew();
  const scroller = schedule.formScroller();
  await expect(scroller).toBeVisible();

  const geometry = await scroller.evaluate((node) => ({
    scrollWidth: node.scrollWidth,
    clientWidth: node.clientWidth,
    overflowX: getComputedStyle(node).overflowX,
  }));
  expect(geometry.overflowX).toBe("auto");
  // The form is at least as wide as the scroll area.
  expect(geometry.scrollWidth).toBeGreaterThanOrEqual(geometry.clientWidth);

  // The save action stays reachable while the form scrolls.
  await expect(schedule.saveButton).toBeVisible();
});

test("no two bars overlap on any scale, and the row grows for its lanes", async ({
  page,
}) => {
  // Four scales over every employee row, each bar pair checked for overlap
  // and each row read back for its lane geometry — over forty seconds on an
  // idle machine, and more once the dev servers carry a full suite's load,
  // so the default per-test budget is too small for the sweep.
  test.setTimeout(180_000);
  const schedule = new SchedulePage(page);
  await schedule.goto();
  await schedule.openRange(BUSY_WEEK.from, BUSY_WEEK.to);

  for (const scale of ["Day", "Week", "Month", "Year"] as const) {
    await schedule.selectScale(scale);
    const rowCount = await schedule.allRows().count();
    expect(rowCount, `${scale} scale renders rows`).toBeGreaterThan(0);

    for (let index = 0; index < rowCount; index += 1) {
      const bars = await schedule.barsInRow(index);
      for (let a = 0; a < bars.length; a += 1) {
        for (let b = a + 1; b < bars.length; b += 1) {
          const left = bars[a];
          const right = bars[b];
          const overlapX =
            Math.min(left.box.right, right.box.right) -
            Math.max(left.box.x, right.box.x);
          const overlapY =
            Math.min(left.box.bottom, right.box.bottom) -
            Math.max(left.box.y, right.box.y);
          expect(
            overlapX <= 1 || overlapY <= 1,
            `${scale}: ${left.code} and ${right.code} must not overlap`,
          ).toBe(true);
        }
      }

      // The row is tall enough for every lane it reports, and the label agrees.
      const geometry = await schedule.rowGeometry(index);
      const label = await schedule.rowLabel(index);
      expect(geometry.lanes).toBeGreaterThanOrEqual(1);
      expect(geometry.height).toBe(geometry.lanes * 52);
      if (geometry.lanes > 1) {
        expect(label, `${scale}: row ${index} reports its lanes`).toContain(
          `${geometry.lanes} lane`,
        );
      }
    }
  }
});

test("a daily ticket is drawn on its due day, one column wide", async ({
  page,
}) => {
  const schedule = new SchedulePage(page);
  await schedule.goto();
  await schedule.openRange(BUSY_WEEK.from, BUSY_WEEK.to);

  // A seeded DAILY ticket of the week: its code is read from the bar, since a
  // re-seed or a renumber moves the fixed number a literal would pin.
  const bar = page.locator('[data-task-type="DAILY"][role="button"]').first();
  await expect(bar).toBeVisible();
  // A bar carries its code in the first monospace span and its day in a
  // second one, so the code is the first of them.
  const code =
    (await bar.locator(".font-mono").first().textContent())?.trim() ?? "";
  expect(code).not.toBe("");

  // The placement is a single column of the row's grid.
  const gridColumn = await bar.evaluate(
    (node) => (node as HTMLElement).style.gridColumn,
  );
  expect(gridColumn).toMatch(/\/ span 1$/);

  // Exactly one bar carries the ticket: it is drawn on its due day only, on its
  // own resource row — not necessarily the first row of the grid.
  const allBars = await page
    .locator("[data-task-type][role=button]")
    .evaluateAll((nodes) =>
      nodes.map((node) => ({
        code: node.querySelector(".font-mono")?.textContent ?? "",
      })),
    );
  const self = allBars.filter((entry) => entry.code === code);
  expect(self).toHaveLength(1);
});

test("a drag of one lane lands on the employee of the row under the pointer", async ({
  page,
}) => {
  const schedule = new SchedulePage(page);
  await schedule.goto();
  await schedule.openRange(BUSY_WEEK.from, BUSY_WEEK.to);

  const laneCounts = await schedule.laneCounts();
  // A multi-lane row that is not the last one, so a one-lane drop has a row
  // below it to land on.
  let source: { index: number; label: string } | null = null;
  for (let index = 0; index < laneCounts.length - 1; index += 1) {
    if (laneCounts[index] < 2) continue;
    const bars = await schedule.barsInRow(index);
    if (bars.length === 0) continue;
    source = { index, label: await schedule.rowLabel(index) };
    break;
  }
  expect(source, "a multi-lane row with a row below it exists").not.toBeNull();
  if (!source) return;

  // The bar in that row's last lane, so a one-lane drop crosses into the row
  // below it rather than shuffling inside its own.
  const bars = await schedule.barsInRow(source.index);
  const dragged = bars.reduce((deepest, bar) =>
    Number(bar.gridRow.split(" ")[0]) > Number(deepest.gridRow.split(" ")[0])
      ? bar
      : deepest,
  );
  const lane = Number(dragged.gridRow.split(" ")[0]) - 1;

  // The row that owns the lane one below this bar's, the same arithmetic the
  // drop uses.
  const firstLane = laneCounts
    .slice(0, source.index)
    .reduce((sum, count) => sum + Math.max(1, count), 0);
  const absolute = firstLane + lane + 1;
  let accumulated = 0;
  let expectedIndex = laneCounts.length - 1;
  for (let index = 0; index < laneCounts.length; index += 1) {
    accumulated += Math.max(1, laneCounts[index]);
    if (absolute < accumulated) {
      expectedIndex = index;
      break;
    }
  }
  expect(expectedIndex, "the drop crosses into the next row").toBeGreaterThan(
    source.index,
  );
  const expectedLabel = await schedule.rowLabel(expectedIndex);

  const after = await schedule.dragBar(dragged.code, 0, 52);
  expect(after, "the ticket is still on the grid").not.toBeNull();
  expect(after?.index, "the ticket moved to the row under the pointer").toBe(
    expectedIndex,
  );
  // The row's label carries its live lane count, which the drop itself
  // changes, so the comparison is on the employee identity it leads with.
  // Seeded users carry a `V…` code; the e2e-created accounts have no code,
  // so their lane-count suffix is stripped explicitly as well.
  const employeeOf = (label: string) =>
    label
      .replace(/V\d+.*$/, "")
      .replace(/\d+\s+lanes?$/, "")
      .trim();
  expect(employeeOf(after?.label ?? "")).toBe(employeeOf(expectedLabel));

  // Nothing overlaps after the drop, in any row.
  const rowCount = await schedule.allRows().count();
  for (let index = 0; index < rowCount; index += 1) {
    const rowBars = await schedule.barsInRow(index);
    for (let a = 0; a < rowBars.length; a += 1) {
      for (let b = a + 1; b < rowBars.length; b += 1) {
        const overlapX =
          Math.min(rowBars[a].box.right, rowBars[b].box.right) -
          Math.max(rowBars[a].box.x, rowBars[b].box.x);
        const overlapY =
          Math.min(rowBars[a].box.bottom, rowBars[b].box.bottom) -
          Math.max(rowBars[a].box.y, rowBars[b].box.y);
        expect(overlapX <= 1 || overlapY <= 1).toBe(true);
      }
    }
  }
});
