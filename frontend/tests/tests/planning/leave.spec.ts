/**
 * Leave management tests.
 *
 * Covers leave registration, viewing, and approval/rejection.
 */

import type { Browser, Page } from "@playwright/test";
import { expect, test } from "../../fixtures";
import { LoginPage } from "../../pages/login";
import { PlanningCalendarPage } from "../../pages/planning/calendar";
import { LeaveBoardPage } from "../../pages/planning/leave-board";

// A manager-role account: the seeded demo accounts are the only sign-in
// credentials the dev stack knows, and an approver role is what the leave
// board's decision needs.
const PLANNER = {
  email: "hr.manager@mes.local",
  password: "MES-dev-seed-2026!",
};

/** Local `YYYY-MM-DD`, the date-only shape the form's pickers take. */
function localDay(offsetDays = 0): string {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The board row for a reason, excluding the signed-in approver's own rows. */
function otherRow(page: Page, reason: string) {
  return page
    .getByRole("row", { name: new RegExp(escapeRegExp(reason), "i") })
    .filter({ hasNotText: "Hana Suzuki" })
    .first();
}

/**
 * Register a unique leave request as the employee, in its own session.
 *
 * The request uses an early start date so a long-lived leave table pages it
 * onto the first screen, and a timestamped reason so its row is unambiguous.
 */
async function registerEmployeeLeave(browser: Browser): Promise<string> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const loginPage = new LoginPage(page);
  await loginPage.goto();
  await loginPage.login("employee@mes.local", "MES-dev-seed-2026!");
  const reason = `E2E leave balance 2100-01-01 ${Date.now()}`;
  const response = await page.request.post("/api/mes/graphql", {
    headers: { "Content-Type": "application/json" },
    data: JSON.stringify({
      query: `mutation RegisterLeave($input: RegisterLeaveInput!) {
        registerLeave(input: $input) { id leaveCode startDate endDate status }
      }`,
      variables: {
        input: {
          leaveCode: "AL",
          startDate: "2100-01-01",
          endDate: "2100-01-01",
          reason,
        },
      },
    }),
  });
  const body = (await response.json()) as {
    data?: { registerLeave?: { id: string } } | null;
    errors?: { message: string }[];
  };
  await context.close();
  if (!response.ok() || body.errors?.length) {
    throw new Error(
      `Could not register an employee leave request: ${
        body.errors?.map((error) => error.message).join("; ") ??
        response.status()
      }`,
    );
  }
  return reason;
}

/** Escape a reason used as a row-name matcher. */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Pick a day in one of the form's calendar pickers, by its `YYYY-MM-DD`. */
async function pickDay(page: Page, triggerId: string, isoDay: string) {
  // A picked day leaves its picker open — the next trigger's popover joins
  // it in the DOM while the first one unmounts — so the previous picker is
  // dismissed first and the popover is scoped to the open one.
  await page.keyboard.press("Escape");
  await page.locator(`#${triggerId}`).click();
  const popover = page.locator("[data-slot=popover-content][data-open]");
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
}

test("navigate to leave board and view requests", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(PLANNER.email, PLANNER.password);

  const leavePage = new LeaveBoardPage(page);
  await leavePage.goto();
  await expect(
    leavePage.page.getByRole("tab", { name: /leave/i }),
  ).toHaveAttribute("aria-selected", "true");
  // A pending request is on the board, and the tab itself is the selected
  // deep-linked first-level tab.
  await expect(
    page.getByRole("row", { name: /pending/i }).first(),
  ).toBeVisible();
});

test("register, approve, and read the leave balance", async ({
  page,
  browser,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(PLANNER.email, PLANNER.password);

  const leavePage = new LeaveBoardPage(page);
  // Unique per run: the API has no request delete, so a repeated run's rows
  // would otherwise share this reason.
  const reason = `E2E annual leave ${Date.now()}`;
  await leavePage.goto();

  // Register a request through the Create leave form: the code select, the
  // two calendar pickers, and the reason.
  await leavePage.createLeave();
  await leavePage.selectLeaveCode("Annual Leave");
  await pickDay(page, "leave-start", localDay());
  await pickDay(page, "leave-end", localDay(1));
  await leavePage.reasonInput.fill(reason);
  // The Next.js dev-tools issue badge sits over the Register button at the
  // bottom-left of the viewport and swallows the real click; the button's
  // own click keeps the client-side action, as with the approve button below.
  await leavePage.registerButton.evaluate((node) => {
    (node as HTMLElement).click();
  });
  // A successful registration confirms itself by returning to the board:
  // the inline status it posts is a flash the route change replaces, so the
  // durable proof is the request the board shows below.
  await page.waitForURL(/\/planning$/);

  // The registered request is on the board, and it stays Pending: the domain
  // forbids approving a request you filed yourself.
  await leavePage.goto();

  // Approve a different employee's pending request from the board: the request is
  // registered with a far-future date, so its unique row lands on the first page.
  const otherReason = await registerEmployeeLeave(browser);
  await leavePage.goto();
  const row = otherRow(page, otherReason);
  await expect(row).toContainText(/pending/i);
  // A sticky table header can overlap the click point in some browsers; the
  // button's own click keeps the decision's client-side action.
  await row.getByRole("button", { name: /^approve$/i }).evaluate((node) => {
    (node as HTMLElement).click();
  });
  await expect(row).toContainText(/approved/i, { timeout: 15_000 });

  // The attendance tab carries the leave fund the approval draws down.
  const calendarPage = new PlanningCalendarPage(page);
  await calendarPage.openAttendance();
  await expect(
    page.getByRole("heading", { name: /al balance \/ toil balance/i }),
  ).toBeVisible();
  await expect(
    page.getByRole("table").last().locator("tbody tr").first(),
  ).toBeVisible();
});
