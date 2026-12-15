/**
 * Ticket lifecycle tests.
 *
 * Covers create → accept → log progress → complete → approve flow for a job
 * ticket.
 */

import type { Browser, Page } from "@playwright/test";
import { test } from "../../fixtures";
import { TicketCompletionPage } from "../../pages/jobs/ticket-completion";
import { TicketDetailPage } from "../../pages/jobs/ticket-detail";
import { TicketListPage } from "../../pages/jobs/ticket-list";
import { LoginPage } from "../../pages/login";

// A manager-role account: the seeded demo accounts are the only sign-in
// credentials the dev stack knows, and an approver role is what the flow's
// last step needs.
const MANAGER = {
  email: "hr.manager@mes.local",
  password: "MES-dev-seed-2026!",
};

// A second approver: nobody may review their own completion request
// (2026-12 audit N16), so the approval is made as the super admin.
const SUPER_ADMIN = {
  email: "super.admin@mes.local",
  password: "MES-dev-seed-2026!",
};

/** The pending completion request's id, read as the submitting viewer. */
async function pendingRequestId(page: Page, ticketId: string): Promise<string> {
  const response = await page.request.post("/api/mes/graphql", {
    headers: { "Content-Type": "application/json" },
    data: JSON.stringify({
      query: /* GraphQL */ `
        query Task($id: ID!) {
          task(id: $id) {
            journey {
              id
              state
            }
          }
        }
      `,
      variables: { id: ticketId },
    }),
  });
  const body = (await response.json()) as {
    data?: { task?: { journey?: { id: string; state: string }[] } };
    errors?: { message: string }[];
  };
  const pending = (body.data?.task?.journey ?? []).find(
    (entry) => entry.state === "PEN" || entry.state === "PENDING",
  );
  if (!pending) {
    throw new Error(
      `No pending completion request: ${body.errors?.map((entry) => entry.message).join("; ") ?? JSON.stringify(body.data).slice(0, 400)}`,
    );
  }
  return pending.id;
}

/**
 * Decide the request as SUPER_ADMIN from a separate browser context, then
 * close it: the page under test keeps the submitting viewer's session (the
 * detail screen does not settle under a swapped-in session).
 */
async function reviewAsSuperAdmin(
  browser: Browser,
  requestId: string,
  decision: "APPROVED" | "REJECTED",
  reviewComment?: string,
) {
  const context = await browser.newContext({
    baseURL: "http://localhost:3000",
  });
  try {
    const page = await context.newPage();
    const login = new LoginPage(page);
    await login.goto();
    await login.login(SUPER_ADMIN.email, SUPER_ADMIN.password);
    const response = await context.request.post("/api/mes/graphql", {
      headers: { "Content-Type": "application/json" },
      data: JSON.stringify({
        query: /* GraphQL */ `
          mutation Review($input: ReviewTaskCompletionRequestInput!) {
            reviewTaskCompletionRequest(input: $input) {
              id
              state
            }
          }
        `,
        variables: {
          input: {
            requestId,
            decision,
            ...(reviewComment ? { reviewComment } : {}),
          },
        },
      }),
    });
    const body = (await response.json()) as {
      data?: { reviewTaskCompletionRequest?: { id: string } };
      errors?: { message: string }[];
    };
    if (!response.ok() || body.errors?.length) {
      throw new Error(
        `Review failed (${response.status()}): ${body.errors?.map((entry) => entry.message).join("; ") ?? "no data"}`,
      );
    }
  } finally {
    await context.close();
  }
}

test("create, accept, log progress, complete, and approve a ticket", async ({
  page,
  browser,
  loginPage,
  createTicket,
}) => {
  test.slow();
  await loginPage.goto();
  await loginPage.login(MANAGER.email, MANAGER.password);

  const listPage = new TicketListPage(page);
  await listPage.goto();

  // Create a ticket via API fixture, then open it from the list
  const ticket = await createTicket({ title: "Lifecycle test ticket" });
  await listPage.openTicket(ticket.title);

  const detailPage = new TicketDetailPage(page);
  await detailPage.waitForState("REQ");

  // Accept the ticket (REQ → ACT)
  await detailPage.accept();
  await detailPage.waitForState("ACT");

  // Log progress
  await detailPage.logProgress();

  // Complete the ticket: the dialog asks for a request title before it submits,
  // and only the whole-job scope closes the ticket on approval
  const completionPage = new TicketCompletionPage(page);
  await detailPage.complete();
  await completionPage.selectFullJob();
  await completionPage.fillTitle("Lifecycle work delivered");
  await completionPage.submit();
  await detailPage.waitForState("PEN");

  // Approve the completion request (PEN → APP) — as a different approver
  // than the submitter (2026-12 audit N16), decided from a second session
  // so this page keeps the assignee's.
  // Auto-forking can leave several rows sharing the title; the id on screen
  // is the ticket this flow actually opened, not necessarily the fixture's.
  const openedTicketId =
    page.url().match(/\/jobs\/tasks\/([^/?#]+)/)?.[1] ?? ticket.id;
  await reviewAsSuperAdmin(
    browser,
    await pendingRequestId(page, openedTicketId),
    "APPROVED",
  );
  await detailPage.goto(openedTicketId);
  await detailPage.waitForState("APP");
});
