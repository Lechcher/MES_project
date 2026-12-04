/**
 * In-app notification inbox tests.
 *
 * Covers the receiving surface end to end: a documented event for the signed-in
 * viewer reaches the header badge through the live channel and clears on
 * mark-all-read, the list filters unread with an explicit empty state, an
 * account's own action never notifies it (and another account's items stay
 * theirs), and the list paginates. The acting account signs in in its own
 * browser context, so the event's recipient and the observer are genuinely
 * different sessions.
 */

import type { Browser, Page } from "@playwright/test";
import { expect, test } from "../../fixtures";
import { LoginPage } from "../../pages/login";
import { NotificationsPage } from "../../pages/notifications";

const PASSWORD = "MES-dev-seed-2026!";
const EMPLOYEE = "employee@mes.local";
const HEAD = "dept.head@mes.local";

/** A leave registration as the signed-in account of `page`, through the app's own GraphQL proxy. */
async function registerLeave(page: Page, dayOffset: number) {
  const date = new Date();
  date.setDate(date.getDate() + dayOffset);
  const day = date.toISOString().slice(0, 10);
  const response = await page.request.post("/api/mes/graphql", {
    headers: { "Content-Type": "application/json" },
    data: JSON.stringify({
      query: `mutation RegisterLeave($input: RegisterLeaveInput!) {
        registerLeave(input: $input) { id leaveCode startDate endDate status }
      }`,
      variables: {
        input: {
          leaveCode: "AL",
          startDate: day,
          endDate: day,
          reason: `E2E inbox leave ${day}`,
        },
      },
    }),
  });
  const body = (await response.json()) as {
    data: { registerLeave: { id: string } } | null;
    errors?: { message: string }[];
  };
  if (!response.ok() || body.errors?.length) {
    throw new Error(
      `Leave registration failed: ${body.errors?.map((e) => e.message).join("; ")}`,
    );
  }
  return body.data?.registerLeave.id ?? "";
}

/** A signed-in page for `email`, in its own context. */
async function signIn(browser: Browser, email: string): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const loginPage = new LoginPage(page);
  await loginPage.goto();
  await loginPage.login(email, PASSWORD);
  return page;
}

test.describe("in-app notification inbox", () => {
  test("an event for the viewer reaches the badge live, and mark-all-read clears it", async ({
    page,
    browser,
  }) => {
    // The observer: the department head, who approves the employee's leave.
    const loginPage = new LoginPage(page);
    await loginPage.goto();
    await loginPage.login(HEAD, PASSWORD);
    const inbox = new NotificationsPage(page);
    await inbox.gotoInbox();

    const badgeBefore = await inbox.badgeCount();

    // The actor: the employee registers a leave. The head's badge and inbox
    // must refresh through the live channel — without a manual reload.
    const employee = await signIn(browser, EMPLOYEE);
    await registerLeave(employee, 1);
    await employee.context().close();

    // The badge is the live proof: the count arrives without a reload.
    await expect
      .poll(() => inbox.badgeCount(), { timeout: 15_000 })
      .toBe(badgeBefore + 1);
    // The new event is the newest row, so the open page's first row names it
    // once the list has refetched.
    await expect(inbox.rows().first()).toContainText("leave request");

    // Reading everything clears the badge and the rows' unread marking.
    await inbox.markAllRead();
    await expect.poll(() => inbox.badgeCount(), { timeout: 15_000 }).toBe(0);
    await expect(inbox.rows().first()).not.toContainText("Unread");
  });

  test("the inbox filters unread and shows its empty state", async ({
    page,
  }) => {
    const loginPage = new LoginPage(page);
    await loginPage.goto();
    await loginPage.login(HEAD, PASSWORD);
    const inbox = new NotificationsPage(page);
    await inbox.gotoInbox();

    // Read everything first, so the unread filter lands on its explicit
    // empty state regardless of what earlier tests left behind. The control
    // is disabled when nothing is unread, so the click is conditional.
    if (await inbox.markAllReadButton().isEnabled()) {
      await inbox.markAllRead();
    }
    await expect.poll(() => inbox.badgeCount(), { timeout: 15_000 }).toBe(0);

    await inbox.filterUnread();
    await expect(inbox.noUnreadState()).toBeVisible();
    await expect(inbox.rows()).toHaveCount(0);

    await inbox.filterAll();
    await expect(inbox.rows().first()).toBeVisible();
  });

  test("a viewer's own action does not notify them, and another account's items stay theirs", async ({
    page,
    browser,
  }) => {
    // The employee registers a leave in their own session.
    const employee = await signIn(browser, EMPLOYEE);
    const employeeInbox = new NotificationsPage(employee);
    await employeeInbox.gotoInbox();
    const badgeBefore = await employeeInbox.badgeCount();

    const leaveId = await registerLeave(employee, 2);
    expect(leaveId).not.toBe("");

    // Their own inbox holds no item for their own action: the acting user is
    // excluded, so the badge they hold before the action is exactly the badge
    // they hold after it — other accounts' earlier events stay theirs.
    await employeeInbox.gotoInbox();
    const ownRows = await employeeInbox.rowTexts();
    expect(ownRows.join(" ")).not.toContain("registered");
    expect(await employeeInbox.badgeCount()).toBe(badgeBefore);
    await employee.context().close();

    // The approver's inbox does hold it — the same event, the other side.
    const loginPage = new LoginPage(page);
    await loginPage.goto();
    await loginPage.login(HEAD, PASSWORD);
    const inbox = new NotificationsPage(page);
    await inbox.gotoInbox();
    await expect(inbox.rows().first()).toContainText("leave request");
  });

  test("the inbox paginates past the first page", async ({ page, browser }) => {
    test.setTimeout(180_000);
    const loginPage = new LoginPage(page);
    await loginPage.goto();
    await loginPage.login(HEAD, PASSWORD);
    const inbox = new NotificationsPage(page);
    await inbox.gotoInbox();
    await inbox.filterAll();

    // Enough events to pass one page of twenty for the approving head.
    const employee = await signIn(browser, EMPLOYEE);
    for (let day = 3; day < 24; day += 1) {
      await registerLeave(employee, day);
    }
    await employee.context().close();

    await inbox.gotoInbox();
    await inbox.filterAll();
    await expect(inbox.paginationSummary()).toBeVisible();
    await expect(inbox.nextPage()).toBeEnabled();

    const firstPage = await inbox.rowTexts();
    await inbox.nextPage().click();
    await expect
      .poll(async () => (await inbox.rowTexts()).length)
      .toBeGreaterThan(0);
    const secondPage = await inbox.rowTexts();
    expect(secondPage.length).toBeGreaterThan(0);
    expect(secondPage[0]).not.toBe(firstPage[0]);
  });
});
