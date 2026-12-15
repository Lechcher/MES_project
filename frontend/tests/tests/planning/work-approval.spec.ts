/**
 * Work-approval queue tests.
 *
 * Covers the board's decision routing: a `PEN` ticket whose journey holds a
 * completion request awaiting review is decided through the completion review
 * — Approve to `APP`, Reject to `REJ` with the reason recorded on the request
 * — while a legacy `PEN` ticket with no such request keeps the direct
 * approve path.
 *
 * The state is polled through the API rather than read from the UI: the
 * board's live channel re-queries while a decision is still in flight, and a
 * row can leave the table transiently during that refetch.
 */

import type { Page } from "@playwright/test";
import { expect, test } from "../../fixtures";
import type { DataFixtures } from "../../fixtures/data";
import { TicketCompletionPage } from "../../pages/jobs/ticket-completion";
import { TicketDetailPage } from "../../pages/jobs/ticket-detail";
import { ApprovalBoardPage } from "../../pages/planning/approval-board";
import { PlanningCalendarPage } from "../../pages/planning/calendar";

const MANAGER = {
  email: "hr.manager@mes.local",
  password: "MES-dev-seed-2026!",
};

// A second approver: nobody may review their own completion request
// (2026-12 audit N16), so queue decisions are made as the super admin.
const SUPER_ADMIN = {
  email: "super.admin@mes.local",
  password: "MES-dev-seed-2026!",
};

/** An active assignee other than the signed-in approver, so the direct approve is legitimate. */
async function otherAssigneeId(page: Page): Promise<string> {
  const response = await page.request.post("/api/mes/graphql", {
    headers: { "Content-Type": "application/json" },
    data: JSON.stringify({
      query: /* GraphQL */ `
        query Users($filter: UserFilter, $offset: Int, $limit: Int) {
          users(filter: $filter, offset: $offset, limit: $limit) {
            nodes { id fullName }
          }
        }
      `,
      variables: { filter: { isActive: true }, offset: 0, limit: 50 },
    }),
  });
  const body = (await response.json()) as {
    data?: { users?: { nodes?: { id: string; fullName: string }[] } };
    errors?: { message: string }[];
  };
  if (!response.ok() || body.errors?.length) {
    throw new Error(
      `Could not read an assignee: ${
        body.errors?.map((error) => error.message).join("; ") ??
        response.status()
      }`,
    );
  }
  const assignee = (body.data?.users?.nodes ?? []).find(
    (user) => user.fullName !== "Hana Suzuki",
  );
  if (!assignee) throw new Error("No other active assignee is seeded.");
  return assignee.id;
}

/** Drive a fresh ticket to `PEN` with a completion request awaiting review. */
async function submitForApproval(
  page: Page,
  createTicket: DataFixtures["createTicket"],
  title: string,
  requestTitle: string,
) {
  const ticket = await createTicket({ title });
  const detail = new TicketDetailPage(page);
  const board = new ApprovalBoardPage(page);
  await detail.goto(ticket.id);
  await detail.accept();
  await expect.poll(() => board.taskState(ticket.id)).toBe("ACT");
  await detail.complete();
  const completion = new TicketCompletionPage(page);
  await completion.selectFullJob();
  await completion.fillTitle(requestTitle);
  await completion.submit();
  await expect.poll(() => board.taskState(ticket.id)).toBe("PEN");
  return { ticket, board };
}

test.describe("work approval queue", () => {
  test.beforeEach(async ({ loginPage }) => {
    await loginPage.goto();
    await loginPage.login(MANAGER.email, MANAGER.password);
  });

  test("approves a completion request awaiting review from the queue", async ({
    page,
    loginPage,
    createTicket,
  }) => {
    const { ticket, board } = await submitForApproval(
      page,
      createTicket,
      "Board approve stage",
      "Board whole job",
    );

    // Decide as a different approver than the submitter (2026-12 audit N16).
    await page.context().clearCookies();
    await loginPage.goto();
    await loginPage.login(SUPER_ADMIN.email, SUPER_ADMIN.password);

    const calendar = new PlanningCalendarPage(page);
    await calendar.goto();
    await calendar.openBoard();

    const row = board.row(ticket.title);
    await expect(row).toBeVisible();
    // The row names the stage being decided and offers the review's actions.
    await expect(row.getByText(/stage awaiting review/i)).toBeVisible();
    await expect(row.getByRole("button", { name: "Reject" })).toBeVisible();
    await expect(row.getByRole("button", { name: "Return" })).toHaveCount(0);

    await board.approve(row);

    // The ticket left the queue, reached APP, and its request was decided
    // through the review — not left dangling in PEN.
    await expect
      .poll(() => board.taskState(ticket.id), { timeout: 15_000 })
      .toBe("APP");
    await expect(row).toHaveCount(0);
    const journey = await board.journeyStates(ticket.id);
    expect(journey).toHaveLength(1);
    expect(journey[0]?.state).toBe("APP");
  });

  test("returns a completion request awaiting review from the queue", async ({
    page,
    loginPage,
    createTicket,
  }) => {
    const { ticket, board } = await submitForApproval(
      page,
      createTicket,
      "Board reject stage",
      "Board returned job",
    );

    // Decide as a different approver than the submitter (2026-12 audit N16).
    await page.context().clearCookies();
    await loginPage.goto();
    await loginPage.login(SUPER_ADMIN.email, SUPER_ADMIN.password);

    const calendar = new PlanningCalendarPage(page);
    await calendar.goto();
    await calendar.openBoard();

    const row = board.row(ticket.title);
    await expect(row).toBeVisible();

    await board.rejectWithReason(row, "Attach the signed checklist.");

    await expect
      .poll(() => board.taskState(ticket.id), { timeout: 15_000 })
      .toBe("REJ");
    await expect(row).toHaveCount(0);
    const journey = await board.journeyStates(ticket.id);
    expect(journey).toHaveLength(1);
    expect(journey[0]?.state).toBe("REJ");
    expect(journey[0]?.reviewComment).toBe("Attach the signed checklist.");
  });

  test("a legacy PEN report still approves through the direct path", async ({
    page,
    createTicket,
  }) => {
    const ticket = await createTicket({
      title: "Board legacy report",
      assignedToId: await otherAssigneeId(page),
    });
    const detail = new TicketDetailPage(page);
    const board = new ApprovalBoardPage(page);
    await detail.goto(ticket.id);
    await detail.accept();
    await expect.poll(() => board.taskState(ticket.id)).toBe("ACT");

    // The legacy report flow moves the ticket to PEN without a completion
    // request — the board's fallback path.
    await board.submitLegacyReport(ticket.id, "Legacy weekly report");
    expect(await board.taskState(ticket.id)).toBe("PEN");

    const calendar = new PlanningCalendarPage(page);
    await calendar.goto();
    await calendar.openBoard();

    const row = board.row(ticket.title);
    await expect(row).toBeVisible();
    await expect(row.getByText(/stage awaiting review/i)).toHaveCount(0);
    await expect(row.getByRole("button", { name: "Return" })).toBeVisible();
    await expect(row.getByRole("button", { name: "Reject" })).toHaveCount(0);

    await board.approve(row);

    await expect
      .poll(() => board.taskState(ticket.id), { timeout: 15_000 })
      .toBe("APP");
    await expect(row).toHaveCount(0);
  });
});
