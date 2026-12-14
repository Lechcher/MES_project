/**
 * Seeded journey of work stages.
 *
 * Reads the development seed's four multi-stage tickets: one ending in a
 * pending resubmission, one fully approved, one returned and awaiting rework,
 * and one returned then recovered. Each row opens its stage dialog, whose
 * history comes from that stage's window — the assertions pin the seed's shape
 * so the demos cannot drift from the UI.
 */

import { expect, test } from "../../fixtures";
import { TicketDetailPage } from "../../pages/jobs/ticket-detail";

const MANAGER = {
  email: "hr.manager@mes.local",
  password: "MES-dev-seed-2026!",
};

const TITLES = [
  "Stage 1: Strip and inspect the press",
  "Stage 2: Rebuild the hydraulic unit",
  "Stage 2 resubmitted: Hydraulic unit",
];

const DEMOS = [
  {
    id: "task-t-0151",
    titles: TITLES,
    states: ["APP", "REJ", "PEN"],
    progress: "~50%",
    stageLine: "1 stage(s) approved of 4 planned",
  },
  {
    id: "task-t-0152",
    titles: [
      "Stage 1: Air-handler survey",
      "Stage 2: Ductwork balance",
      "Final: Cleanroom commissioning report",
    ],
    states: ["APP", "APP", "APP"],
    progress: "~100%",
    stageLine: "2 stage(s) approved of 3 planned",
  },
  {
    id: "task-t-0153",
    titles: ["Stage 1: Calibration baseline", "Stage 2: Sensor sweep"],
    states: ["APP", "REJ"],
    progress: "~25%",
    stageLine: "1 stage(s) approved of 4 planned",
  },
  {
    id: "task-t-0154",
    titles: [
      "Stage 1: Guarding retrofit",
      "Stage 2 resubmitted: Guarding retrofit",
    ],
    states: ["REJ", "APP"],
    progress: "~50%",
    stageLine: "1 stage(s) approved of 2 planned",
  },
] as const;

test.describe("seeded journey of work stages", () => {
  test.beforeEach(async ({ loginPage }) => {
    await loginPage.goto();
    await loginPage.login(MANAGER.email, MANAGER.password);
  });

  test("lists every seeded journey oldest to newest", async ({ page }) => {
    for (const demo of DEMOS) {
      const detailPage = new TicketDetailPage(page);
      await detailPage.goto(demo.id);

      await expect(
        page.getByRole("heading", { name: /journey of work stages/i }),
      ).toBeVisible();
      await expect(detailPage.journeyRows).toHaveCount(demo.states.length);
      expect(await detailPage.journeyTitles()).toEqual([...demo.titles]);

      for (const [index, state] of demo.states.entries()) {
        await expect(
          detailPage.journeyRows
            .nth(index)
            .locator("[data-slot=badge][data-state]"),
        ).toHaveAttribute("data-state", state);
      }

      // The progress card reads the latest reported progress and counts the
      // journey's approved stages against the planned total.
      await expect(
        page.getByText(demo.progress, { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText(demo.stageLine, { exact: true }),
      ).toBeVisible();
    }
  });

  test("a recovered journey keeps its returned stage and empty window", async ({
    page,
  }) => {
    const detailPage = new TicketDetailPage(page);
    await detailPage.goto("task-t-0154");

    // The rejected stage carries the reviewer's reason and required-fix file.
    await detailPage.openJourneyStage(0);
    let dialog = detailPage.journeyDialog;
    await expect(
      dialog.getByText(/interlock test record is unsigned/i),
    ).toBeVisible();
    await expect(dialog.getByText("signed-interlock-test.png")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    // The recovered stage was submitted without a progress log, so its dialog
    // shows that section's empty state and the signed evidence.
    await detailPage.openJourneyStage(1);
    dialog = detailPage.journeyDialog;
    await expect(dialog.getByText("No progress logged yet.")).toBeVisible();
    await expect(dialog.getByText("guarding-signoff.png")).toBeVisible();
  });

  test("each stage dialog carries its own window's history", async ({
    page,
  }) => {
    const detailPage = new TicketDetailPage(page);
    await detailPage.goto("task-t-0151");

    // Stage 1: accepted before its submission, with the first progress log.
    await detailPage.openJourneyStage(0);
    let dialog = detailPage.journeyDialog;
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(TITLES[0] ?? "").first()).toBeVisible();
    await expect(dialog.getByText(/requested\s*→\s*active/i)).toBeVisible();
    await expect(dialog.getByText(/0%\s*→\s*20%/)).toBeVisible();
    await expect(
      dialog.getByText("Stripped the press and logged the worn parts."),
    ).toBeVisible();
    await expect(dialog.getByText("teardown-checklist.png")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    // Stage 2: the first stage's approval and the extension request recorded
    // between the two submissions; its own rejection shows the required fix.
    await detailPage.openJourneyStage(1);
    dialog = detailPage.journeyDialog;
    await expect(dialog.getByText(/approved/i).first()).toBeVisible();
    await expect(dialog.getByText(/pending\s*→\s*approved/i)).toBeVisible();
    await expect(
      dialog.getByText(/pressure-test rig is booked until tomorrow/i),
    ).toBeVisible();
    await expect(
      dialog.getByText(/torque values and the signed pressure-test sheet/i),
    ).toBeVisible();
    await expect(dialog.getByText("Required-fix files")).toBeVisible();
    await expect(dialog.getByText("torque-sheet-example.png")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    // Stage 3: the rejection and the resubmission, with the latest log.
    await detailPage.openJourneyStage(2);
    dialog = detailPage.journeyDialog;
    await expect(dialog.getByText(/pending\s*→\s*rejected/i)).toBeVisible();
    await expect(dialog.getByText(/rejected\s*→\s*pending/i)).toBeVisible();
    await expect(dialog.getByText(/40%\s*→\s*50%/)).toBeVisible();
    await expect(
      dialog.getByText("Re-torqued the unit and attached the signed sheet."),
    ).toBeVisible();
    await expect(dialog.getByText("pressure-test-sheet.png")).toBeVisible();
  });
});
