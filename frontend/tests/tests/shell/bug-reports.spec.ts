/**
 * Bug report module tests.
 *
 * Covers the module end to end: which tabs each role is offered (every role
 * files and reads back its own; only the technical roles see the review
 * history), the own list's isolation, the review history's ordering and
 * pagination, the detail dialog and its evidence, the claim transition, the
 * resolve dialog's submission gate, and the server-side authorization a
 * direct API call cannot bypass. A second account signs in in its own browser
 * context, so "another account's reports stay theirs" is a genuinely
 * different session.
 *
 * The journeys that store an image (filing, resolving with an after-fix
 * image, previewing an evidence image) need the backend's object store; where
 * it is not configured the store-dependent journeys are skipped with that
 * reason rather than failing on an environment they do not describe.
 */

import type { Browser, Page } from "@playwright/test";
import { expect, test } from "../../fixtures";
import { BugReportsPage } from "../../pages/bug-reports";
import { LoginPage } from "../../pages/login";

const PASSWORD = "MES-dev-seed-2026!";
const EMPLOYEE = "employee@mes.local";
const TECH_LEAD = "tech.lead@mes.local";

/** Seeded reports, by their filing account. */
const EMPLOYEE_REPORT = "Attendance export returns an empty spreadsheet";
const STAFF_REPORT = "KPI dashboard shows last month's bonus as forfeited";
const HEAD_REPORT = "Dragging a schedule bar jumps to the wrong week";

/** A 1×1 transparent PNG — the smallest real image the upload path accepts. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const IMAGE = { name: "evidence.png", mimeType: "image/png", buffer: PNG };

/**
 * Whether the backend can store an image right now.
 *
 * Probed through the API rather than the form: a missing marker on a slow
 * store is not the same fact as a store that refuses every write, and only
 * the second one should skip these journeys.
 */
async function storageAvailable(page: Page): Promise<boolean> {
  const response = await page.request.post("/api/mes/files", {
    multipart: {
      pending: "true",
      files: { name: "probe.png", mimeType: "image/png", buffer: PNG },
    },
  });
  const body = (await response.json().catch(() => null)) as {
    files?: unknown[];
    failures?: { code?: string }[];
  } | null;
  if (!response.ok() || !body) return false;
  const storeRefused = (body.failures ?? []).some((failure) =>
    ["STORE_FAILED", "STORE_MISSING"].includes(failure.code ?? ""),
  );
  return !storeRefused && (body.files?.length ?? 0) > 0;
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

/** One GraphQL call against the app's proxy, as the page's own session. */
async function graphql(
  page: Page,
  query: string,
): Promise<{ data: unknown; errors?: { extensions?: { code?: string } }[] }> {
  const response = await page.request.post("/api/mes/graphql", {
    headers: { "Content-Type": "application/json" },
    data: JSON.stringify({ query }),
  });
  return (await response.json()) as {
    data: unknown;
    errors?: { extensions?: { code?: string } }[];
  };
}

// The journeys here are served by the container stack, whose responses are
// slower than a local dev server's; the timeout covers the slower stack
// rather than weakening any assertion.
test.describe("bug reports", () => {
  test.describe.configure({ timeout: 60_000 });
  test("every role is offered the report and own-list tabs, only reviewers the history", async ({
    page,
    browser,
  }) => {
    const loginPage = new LoginPage(page);
    await loginPage.goto();
    await loginPage.login(EMPLOYEE, PASSWORD);
    const bugReports = new BugReportsPage(page);
    await bugReports.goto();

    // The employee: report form and own list, no review history.
    await expect(bugReports.reportTab()).toBeVisible();
    await expect(bugReports.mineTab()).toBeVisible();
    expect(await bugReports.hasReviewTab()).toBe(false);

    // The tech lead: the review history is offered too.
    const techLead = await signIn(browser, TECH_LEAD);
    const leadReports = new BugReportsPage(techLead);
    await leadReports.goto();
    expect(await leadReports.hasReviewTab()).toBe(true);
    await techLead.context().close();
  });

  test("the reporter's own list holds only their own reports", async ({
    page,
  }) => {
    const loginPage = new LoginPage(page);
    await loginPage.goto();
    await loginPage.login(EMPLOYEE, PASSWORD);
    const bugReports = new BugReportsPage(page);
    await bugReports.goto();
    await bugReports.showMine();

    const joined = (await bugReports.allRowTexts()).join(" ");
    // The employee's own seeded report is theirs; another account's never
    // shows, on any page.
    expect(joined).toContain(EMPLOYEE_REPORT);
    expect(joined).not.toContain(HEAD_REPORT);
    expect(joined).not.toContain(STAFF_REPORT);
  });

  test("the review history lists every report newest first, paginated", async ({
    page,
  }) => {
    // The history walks its pages to find the seeded reports, and a
    // long-lived dev database accumulates filed reports, so the walk is
    // bound by a generous budget rather than the default test timeout.
    test.setTimeout(180_000);
    const loginPage = new LoginPage(page);
    await loginPage.goto();
    await loginPage.login(TECH_LEAD, PASSWORD);
    const bugReports = new BugReportsPage(page);
    await bugReports.goto();
    await bugReports.showReview();

    await expect(bugReports.paginationSummary()).toBeVisible();
    // A long-lived dev database accumulates filed reports, so the seeded ones
    // are asserted across the pages rather than assumed on the first.
    const joined = (await bugReports.allRowTexts()).join(" ");
    expect(joined).toContain(EMPLOYEE_REPORT);
    expect(joined).toContain(HEAD_REPORT);

    // The pagination summary accounts for every stored report, and the fixed
    // seed report shows its resolution state as a label.
    await expect(bugReports.paginationSummary()).toContainText(/of \d+/);
    const fixedRow = bugReports.row(HEAD_REPORT);
    if ((await fixedRow.count()) > 0) {
      await expect(bugReports.stateLabelOf(fixedRow, "FIXED")).toBeVisible();
    }
  });

  test("a row's detail dialog carries the report and its evidence", async ({
    page,
  }) => {
    const loginPage = new LoginPage(page);
    await loginPage.goto();
    await loginPage.login(TECH_LEAD, PASSWORD);
    const bugReports = new BugReportsPage(page);
    await bugReports.goto();
    await bugReports.showReview();

    await bugReports.openDetail(EMPLOYEE_REPORT);
    const dialog = bugReports.detailDialog();
    await expect(dialog).toContainText(EMPLOYEE_REPORT);
    await expect(dialog).toContainText(
      "Planning → attendance & leave tab → export",
    );
    await expect(bugReports.evidenceHeading()).toBeVisible();
  });

  test("a reviewer claims an open report", async ({ page }) => {
    const loginPage = new LoginPage(page);
    await loginPage.goto();
    await loginPage.login(TECH_LEAD, PASSWORD);
    const bugReports = new BugReportsPage(page);
    await bugReports.goto();
    await bugReports.showReview();

    const row = await bugReports.gotoReportRow(EMPLOYEE_REPORT);
    // The seeded report starts OPEN; an earlier run may already have claimed
    // or even resolved it, and a fixed report has nothing left to claim.
    const rowText = (await row.textContent()) ?? "";
    if (rowText.includes("Fixed")) {
      test.skip(true, "An earlier run already resolved this report.");
    }
    if (rowText.includes("Open")) {
      await bugReports.openDetail(EMPLOYEE_REPORT);
      await bugReports.claimButton().click();
      await expect(
        bugReports.stateLabelOf(bugReports.detailDialog(), "IN_PROGRESS"),
      ).toBeVisible();
    }
    await expect(bugReports.stateLabelOf(row, "IN_PROGRESS")).toBeVisible();
  });

  test("the resolve dialog blocks an incomplete fix record", async ({
    page,
  }) => {
    const loginPage = new LoginPage(page);
    await loginPage.goto();
    await loginPage.login(TECH_LEAD, PASSWORD);
    const bugReports = new BugReportsPage(page);
    await bugReports.goto();
    await bugReports.showReview();

    // The staff member's seeded report stands IN_PROGRESS, so its resolve
    // action is offered.
    await bugReports.openDetail(STAFF_REPORT);
    await bugReports.openResolve();

    // Without the fixed title, the fixed content, and an after-fix image the
    // submission stays unavailable.
    await expect(bugReports.resolveSubmit()).toBeDisabled();
    await bugReports.fixedTitleInput().fill("KPI bonus wrongly forfeited");
    await expect(bugReports.resolveSubmit()).toBeDisabled();
    await bugReports
      .fixedContentInput()
      .fill("The bonus flag read the wrong month.");
    await expect(bugReports.resolveSubmit()).toBeDisabled();
  });

  test("a viewer files a report with its evidence and reads it back", async ({
    page,
  }) => {
    const loginPage = new LoginPage(page);
    await loginPage.goto();
    await loginPage.login(EMPLOYEE, PASSWORD);
    const bugReports = new BugReportsPage(page);
    await bugReports.goto();

    if (!(await storageAvailable(page))) {
      test.skip(
        true,
        "The dev backend has no attachment store available, so the image journeys cannot run here.",
      );
    }

    const title = `E2E report ${Date.now()}`;
    await bugReports.titleInput().fill(title);
    await bugReports.locationInput().fill("E2E → bug report form");
    // The form's own upload: the probe above only proved the store answers.
    await bugReports.uploadImages([IMAGE]);
    await bugReports.submitButton().click();
    await expect(bugReports.filedFeedback()).toBeVisible();
    await expect
      .poll(() => new URL(page.url()).searchParams.get("tab"))
      .toBe("mine");

    // The filed report leads the reporter's own list.
    await bugReports.showMine();
    await expect(bugReports.row(title)).toBeVisible();
    await expect(
      bugReports.stateLabelOf(bugReports.row(title), "OPEN"),
    ).toBeVisible();
  });

  test("a viewer resolves with an after-fix image when the store is available", async ({
    page,
  }) => {
    const loginPage = new LoginPage(page);
    await loginPage.goto();
    await loginPage.login(TECH_LEAD, PASSWORD);
    const bugReports = new BugReportsPage(page);
    await bugReports.goto();

    // The probe uploads on the report tab — the image field lives there — and
    // only then does the journey move to the review history.
    if (!(await storageAvailable(page))) {
      test.skip(
        true,
        "The dev backend has no attachment store available, so the after-fix image journey cannot run here.",
      );
    }

    await bugReports.showReview();
    const row = await bugReports.gotoReportRow(EMPLOYEE_REPORT);
    if (((await row.textContent()) ?? "").includes("Fixed")) {
      test.skip(true, "An earlier run already resolved this report.");
    }
    await bugReports.openDetail(EMPLOYEE_REPORT);
    await bugReports.openResolve();
    await bugReports.fixedTitleInput().fill("Empty export");
    await bugReports
      .fixedContentInput()
      .fill("The export ignored the date filter; it now applies it.");
    // The after-fix image is the dialog's own upload — the probe above only
    // proved the store answers.
    await bugReports.uploadAfterFix([IMAGE]);
    await expect(bugReports.resolveSubmit()).toBeEnabled();
    await bugReports.resolveSubmit().click();
    await expect(bugReports.resolveDialog()).toBeHidden();
    await expect(
      bugReports.stateLabelOf(bugReports.row(EMPLOYEE_REPORT), "FIXED"),
    ).toBeVisible();
  });

  test("the reviewer operations are refused for a non-reviewer, directly at the API", async ({
    browser,
  }) => {
    // The employee's own session: the review read and the foreign detail are
    // refused server-side, exactly as the spec's authorization delta states.
    const employee = await signIn(browser, EMPLOYEE);
    const allReports = await graphql(
      employee,
      `{ bugReports(limit: 1) { nodes { id } } }`,
    );
    expect(allReports.errors?.[0]?.extensions?.code).toBe("FORBIDDEN");

    const foreign = await graphql(
      employee,
      `{ bugReport(id: "bug-report-schedule-drag-jump") { id } }`,
    );
    expect(foreign.errors?.[0]?.extensions?.code).toBe("NOT_FOUND");

    await employee.context().close();
  });
});
