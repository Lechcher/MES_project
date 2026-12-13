/**
 * Bug reports page object.
 *
 * Drives the module's three surfaces — the report form, the reporter's own
 * list, and the reviewers' history with its detail, claim, and resolve
 * dialogs — and reads back the state the specs pin: which tabs a role is
 * offered, the rows each list carries, the state labels, and the submission
 * gates on the form and the resolve dialog.
 */

import { expect, type Locator, type Page } from "@playwright/test";
import { BasePage } from "./base";

type Locale = "en" | "vi";

/** How long an upload may take before its marker counts as missing. */
const STORE_TIMEOUT = 20_000;

/** The state labels the badge renders, per locale — never the code token. */
const STATE_LABELS: Record<Locale, Record<string, string>> = {
  en: { OPEN: "Open", IN_PROGRESS: "In progress", FIXED: "Fixed" },
  vi: { OPEN: "Đang mở", IN_PROGRESS: "Đang sửa", FIXED: "Đã sửa" },
};

export class BugReportsPage extends BasePage {
  constructor(page: Page) {
    super(page);
  }

  /** Open the module's route. */
  async goto() {
    await this.page.goto("/bug-reports");
    await this.waitForNetworkIdle();
  }

  /** The three tabs, addressed by their accessible names. */
  reportTab(locale: Locale = "en"): Locator {
    return this.tab(locale === "en" ? "Report an error" : "Báo cáo lỗi");
  }

  mineTab(locale: Locale = "en"): Locator {
    return this.tab(locale === "en" ? "My reports" : "Báo cáo của tôi");
  }

  reviewTab(locale: Locale = "en"): Locator {
    return this.tab(locale === "en" ? "Review history" : "Lịch sử báo cáo");
  }

  private tab(name: string): Locator {
    return this.page.getByRole("tab", { name, exact: true });
  }

  /** Whether the review history tab is offered to this viewer. */
  async hasReviewTab(locale: Locale = "en"): Promise<boolean> {
    return (await this.reviewTab(locale).count()) > 0;
  }

  /** Show the reporter's own list. */
  async showMine(locale: Locale = "en") {
    await this.mineTab(locale).click();
  }

  /** Show the review history. */
  async showReview(locale: Locale = "en") {
    await this.reviewTab(locale).click();
    await this.waitForNetworkIdle();
  }

  /* ---- The report form ------------------------------------------- */

  titleInput(locale: Locale = "en"): Locator {
    return this.page.getByLabel(
      locale === "en" ? "Error title" : "Tiêu đề lỗi",
    );
  }

  locationInput(locale: Locale = "en"): Locator {
    return this.page.getByLabel(
      locale === "en" ? "Where the error occurred" : "Lỗi ở đâu",
    );
  }

  /** The file picker the evidence images are chosen with. */
  imageInput(): Locator {
    return this.page.locator('input[type="file"]').first();
  }

  uploadButton(locale: Locale = "en"): Locator {
    return this.page.getByRole("button", {
      name: locale === "en" ? "Upload" : "Tải lên",
      exact: true,
    });
  }

  /** The per-file "stored" marker, once the files route accepted an image. */
  storedMarker(locale: Locale = "en"): Locator {
    return this.page.getByText(locale === "en" ? "Stored" : "Đã lưu", {
      exact: true,
    });
  }

  submitButton(locale: Locale = "en"): Locator {
    return this.page.getByRole("button", {
      name: locale === "en" ? "File the report" : "Gửi báo cáo",
      exact: true,
    });
  }

  /** Pick images and upload them to the caller's pending slot. */
  async uploadImages(
    files: { name: string; mimeType: string; buffer: Buffer }[],
  ) {
    await this.imageInput().setInputFiles(files);
    await this.uploadButton().click();
    await expect(this.storedMarker().first()).toBeVisible({
      timeout: STORE_TIMEOUT,
    });
  }

  /** File one complete report through the form. */
  async fileReport(
    title: string,
    location: string,
    files: { name: string; mimeType: string; buffer: Buffer }[],
    locale: Locale = "en",
  ) {
    await this.titleInput(locale).fill(title);
    await this.locationInput(locale).fill(location);
    await this.uploadImages(files);
    await this.submitButton(locale).click();
  }

  /** The filing's success marker. */
  filedFeedback(locale: Locale = "en"): Locator {
    return this.page.getByText(
      locale === "en"
        ? "Your report was filed."
        : "Báo cáo của bạn đã được gửi.",
    );
  }

  /* ---- Lists and dialogs ----------------------------------------- */

  /** The rows of the list currently shown. */
  rows(): Locator {
    return this.page.locator("main tbody tr");
  }

  /** The row texts, in page order. */
  async rowTexts(): Promise<string[]> {
    const texts = await this.rows().allTextContents();
    return texts.map((text) => text.replace(/\s+/g, " ").trim());
  }

  /**
   * Turn to the next page, and report whether there was one.
   *
   * The history keeps the previous page's rows on screen while the next page
   * answers, and the pagination bar flips to its disabled state the moment
   * the new page lands — so a walk that re-checks straight after clicking
   * reads a half-updated page and can click a control that has just gone
   * disabled. Waiting for the summary to name the new page first is what
   * makes the walk's guards see one consistent state.
   */
  private async turnPage(): Promise<boolean> {
    const summary = this.paginationSummary();
    const before = (await summary.textContent()) ?? "";
    const next = this.nextPage();
    if (!(await next.isEnabled())) return false;
    await next.click();
    await expect(summary).not.toHaveText(before);
    await this.waitForNetworkIdle();
    return true;
  }

  /**
   * The row texts of every page, up to a bound.
   *
   * A long-lived dev database accumulates filed reports, so a seeded report
   * is not guaranteed to sit on the first page; the review journeys that
   * assert on a specific report walk the pages rather than assuming.
   */
  async allRowTexts(maxPages = 5): Promise<string[]> {
    await expect(this.rows().first()).toBeVisible();
    const collected: string[] = [];
    for (let page = 0; page < maxPages; page += 1) {
      collected.push(...(await this.rowTexts()));
      if (!(await this.turnPage())) break;
    }
    return collected;
  }

  /** The pagination summary line, e.g. "Showing 1–3 of 3". */
  paginationSummary(): Locator {
    return this.page.getByText(/Showing \d+–\d+ of \d+/);
  }

  /** The pagination's next-page control, addressed by its accessible name. */
  nextPage(): Locator {
    return this.page.getByRole("button", { name: "Go to next page" });
  }

  /** A row addressed by the report's title. */
  row(title: string): Locator {
    return this.rows().filter({ hasText: title }).first();
  }

  /**
   * Walk the pages until the report's row is in view, and return it.
   *
   * A long-lived dev database accumulates filed reports, so an older seeded
   * report may sit past the first page; the journeys that act on a specific
   * report find its page first.
   */
  async gotoReportRow(title: string, maxPages = 5): Promise<Locator> {
    // The list's first page must be on screen before walking it, or a table
    // that has not answered yet looks like a report that is not there.
    await expect(this.rows().first()).toBeVisible();
    for (let page = 0; page < maxPages; page += 1) {
      const row = this.row(title);
      if ((await row.count()) > 0) return row;
      if (!(await this.turnPage())) break;
    }
    throw new Error(`No row for "${title}" within ${maxPages} pages.`);
  }

  /** The row's state label as rendered. */
  stateLabelOf(
    row: Locator,
    state: keyof typeof STATE_LABELS.en,
    locale: Locale = "en",
  ): Locator {
    return row.getByText(STATE_LABELS[locale][state], { exact: true });
  }

  /** Open a row's detail dialog. */
  async openDetail(title: string, locale: Locale = "en") {
    const row = await this.gotoReportRow(title);
    await expect(row).toBeVisible();
    const button = row.getByRole("button", {
      name: locale === "en" ? "View" : "Xem",
    });
    // The table's header row is sticky and sits over the row when a browser
    // scrolls the action button to the top edge, so the control is activated
    // from the keyboard instead of by a pointer hit the sticky header would
    // intercept.
    await button.focus();
    await this.page.keyboard.press("Enter");
    await expect(this.detailDialog()).toBeVisible();
  }

  detailDialog(): Locator {
    return this.page.locator('[data-slot="dialog-content"]').last();
  }

  /** The detail dialog's claim action, offered on an `OPEN` report. */
  claimButton(locale: Locale = "en"): Locator {
    return this.detailDialog().getByRole("button", {
      name: locale === "en" ? "Claim for fixing" : "Nhận sửa",
      exact: true,
    });
  }

  /** The detail dialog's resolve action. */
  resolveButton(locale: Locale = "en"): Locator {
    return this.detailDialog().getByRole("button", {
      name: locale === "en" ? "Mark fixed" : "Đánh dấu đã sửa",
      exact: true,
    });
  }

  /** Open the resolve dialog from the detail dialog. */
  async openResolve(locale: Locale = "en") {
    await this.resolveButton(locale).click();
    await expect(this.resolveDialog()).toBeVisible();
  }

  resolveDialog(): Locator {
    return this.page.locator('[data-slot="dialog-content"]').last();
  }

  fixedTitleInput(locale: Locale = "en"): Locator {
    return this.resolveDialog().getByLabel(
      locale === "en" ? "Fix title" : "Tiêu đề phần đã sửa",
    );
  }

  fixedContentInput(locale: Locale = "en"): Locator {
    return this.resolveDialog().getByLabel(
      locale === "en" ? "What was fixed" : "Nội dung phần đã sửa",
    );
  }

  /** The resolve dialog's submit, disabled while the record is incomplete. */
  resolveSubmit(locale: Locale = "en"): Locator {
    return this.resolveDialog().getByRole("button", {
      name: locale === "en" ? "Mark fixed" : "Đánh dấu đã sửa",
      exact: true,
    });
  }

  /** The evidence section of the detail dialog. */
  evidenceHeading(locale: Locale = "en"): Locator {
    return this.detailDialog().getByText(
      locale === "en" ? "Evidence" : "Ảnh bằng chứng",
      { exact: true },
    );
  }

  /* ---- The resolve dialog's own evidence field --------------------- */

  /** The resolve dialog's image picker, scoped to the dialog. */
  resolveImageInput(): Locator {
    return this.resolveDialog().locator('input[type="file"]').first();
  }

  /** The resolve dialog's upload action, scoped to the dialog. */
  resolveUploadButton(locale: Locale = "en"): Locator {
    return this.resolveDialog().getByRole("button", {
      name: locale === "en" ? "Upload" : "Tải lên",
      exact: true,
    });
  }

  /** The resolve dialog's per-file "stored" marker. */
  resolveStoredMarker(locale: Locale = "en"): Locator {
    return this.resolveDialog().getByText(
      locale === "en" ? "Stored" : "Đã lưu",
      { exact: true },
    );
  }

  /** Upload one after-fix image inside the resolve dialog. */
  async uploadAfterFix(
    files: { name: string; mimeType: string; buffer: Buffer }[],
    locale: Locale = "en",
  ) {
    await this.resolveImageInput().setInputFiles(files);
    await this.resolveUploadButton(locale).click();
    await expect(this.resolveStoredMarker(locale).first()).toBeVisible({
      timeout: STORE_TIMEOUT,
    });
  }
}
