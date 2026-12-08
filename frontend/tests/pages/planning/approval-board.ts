/**
 * Approval board page object.
 *
 * Interacts with the Planning app's approval board tab, focused on the
 * work-approval queue of `PEN` tickets. A row whose ticket has a completion
 * request awaiting review is decided through the completion review (Approve,
 * or Reject with a mandatory reason); a legacy row without such a request
 * keeps the direct Approve/Return buttons.
 */

import { expect } from "@playwright/test";
import { BasePage } from "../base";

export class ApprovalBoardPage extends BasePage {
  /** The work-approval section, scoped by its section heading. */
  readonly workQueue = this.page
    .locator("section")
    .filter({
      has: this.page.getByRole("heading", { name: /work approval/i }),
    });

  /** One queue row, addressed by the ticket title it shows. */
  row(title: string) {
    return this.workQueue.getByRole("row").filter({ hasText: title });
  }

  /**
   * Approve a row: the completion review's Approve, or the direct one. The
   * caller settles the outcome through `taskState` — a live refetch can hide
   * the row transiently before the decision commits.
   */
  async approve(row: ReturnType<ApprovalBoardPage["row"]>) {
    await row.getByRole("button", { name: "Approve" }).click();
  }

  /** Reject a pending stage through the review dialog's reason form. */
  async rejectWithReason(
    row: ReturnType<ApprovalBoardPage["row"]>,
    reason: string,
  ) {
    await row.getByRole("button", { name: "Reject" }).click();
    const dialog = this.page.getByRole("dialog");
    await dialog.getByLabel(/reason/i).fill(reason);
    await dialog.getByRole("button", { name: "Reject" }).click();
    // The dialog closes once the review resolves, so its disappearance is the
    // earliest UI signal that the decision has landed.
    await expect(dialog).toBeHidden();
  }

  /** Return a legacy row through its reason dialog. */
  async returnWithReason(
    row: ReturnType<ApprovalBoardPage["row"]>,
    reason: string,
  ) {
    await row.getByRole("button", { name: "Return" }).click();
    const dialog = this.page.getByRole("dialog");
    await dialog.getByLabel(/reason/i).fill(reason);
    await dialog.getByRole("button", { name: "Return" }).click();
    await expect(dialog).toBeHidden();
  }

  /** Move a legacy `ACT` ticket to `PEN` through the legacy report flow. */
  async submitLegacyReport(taskId: string, comment: string) {
    const response = await this.page.request.post("/api/mes/graphql", {
      headers: { "Content-Type": "application/json" },
      data: JSON.stringify({
        query: /* GraphQL */ `
          mutation SubmitReport($input: SubmitTaskReportInput!) {
            submitTaskReport(input: $input) {
              id
              state
            }
          }
        `,
        variables: { input: { taskId, reportComment: comment } },
      }),
    });
    const body = (await response.json()) as {
      data?: { submitTaskReport?: { state: string } };
      errors?: { message: string }[];
    };
    if (!response.ok() || body.errors?.length) {
      throw new Error(
        `GraphQL call failed (${response.status()}): ${
          body.errors?.map((error) => error.message).join("; ") ?? "no data"
        }`,
      );
    }
  }

  /** A ticket's current state, read through the app's own proxy. */
  async taskState(taskId: string): Promise<string> {
    const data = await this.graphql(
      /* GraphQL */ `
        query ProbeState($id: ID!) {
          task(id: $id) {
            state
          }
        }
      `,
      { id: taskId },
    );
    const task = data.task as { state: string } | null;
    if (!task) throw new Error(`Ticket ${taskId} was not found`);
    return task.state;
  }

  /**
   * The ticket's completion-request ledger (the journey), so a test can tell
   * a decided request from one the board's old direct path left dangling.
   */
  async journeyStates(
    taskId: string,
  ): Promise<{ state: string; reviewComment: string | null }[]> {
    const data = await this.graphql(
      /* GraphQL */ `
        query ProbeJourney($id: ID!) {
          task(id: $id) {
            journey {
              state
              reviewComment
            }
          }
        }
      `,
      { id: taskId },
    );
    const task = data.task as
      | { journey: { state: string; reviewComment: string | null }[] }
      | null;
    if (!task) throw new Error(`Ticket ${taskId} was not found`);
    return task.journey;
  }

  /** One GraphQL round trip through the app's same-origin proxy. */
  private async graphql(
    query: string,
    variables: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const response = await this.page.request.post("/api/mes/graphql", {
      headers: { "Content-Type": "application/json" },
      data: JSON.stringify({ query, variables }),
    });
    const body = (await response.json()) as {
      data?: Record<string, unknown>;
      errors?: { message: string }[];
    };
    if (!response.ok() || body.errors?.length || !body.data) {
      throw new Error(
        `GraphQL call failed (${response.status()}): ${
          body.errors?.map((error) => error.message).join("; ") ?? "no data"
        }`,
      );
    }
    return body.data;
  }
}