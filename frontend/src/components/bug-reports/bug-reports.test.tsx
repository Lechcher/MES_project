/**
 * Bug report surface contracts.
 *
 * The repo mounts no DOM in unit tests, so the submission gates are pinned as
 * pure functions — the rules that keep an incomplete filing or an incomplete
 * fix record from reaching the server — and the message files are held to the
 * keys the surfaces read in both locales. The rendered flows (filing, own
 * list isolation, review, claim, resolve, image preview) are covered end to
 * end in the shell e2e spec.
 */

import { describe, expect, test } from "bun:test";
import type { BugReportState } from "@/lib/mes/queries/bugReports";
import en from "../../../messages/en.json";
import vi from "../../../messages/vi.json";
import { reportSubmittable } from "./bug-report-form";
import { fixRecordSubmittable } from "./bug-report-resolve-dialog";

describe("reportSubmittable", () => {
  const base = {
    title: "Export returns an empty spreadsheet",
    location: "Planning → attendance export",
    imageIds: ["attachment-1"],
    imagesUnresolved: false,
  };

  test("a complete draft is submittable", () => {
    expect(reportSubmittable(base)).toBe(true);
  });

  test("a missing title, location, or image blocks the submission", () => {
    expect(reportSubmittable({ ...base, title: "  " })).toBe(false);
    expect(reportSubmittable({ ...base, location: "" })).toBe(false);
    expect(reportSubmittable({ ...base, imageIds: [] })).toBe(false);
  });

  test("an image that has not landed blocks the submission", () => {
    expect(reportSubmittable({ ...base, imagesUnresolved: true })).toBe(false);
  });
});

describe("fixRecordSubmittable", () => {
  const base = {
    fixedTitle: "Empty export",
    fixedContent: "The export ignored the date filter; it now applies it.",
    afterFixIds: ["attachment-2"],
    imagesUnresolved: false,
  };

  test("a complete fix record is submittable", () => {
    expect(fixRecordSubmittable(base)).toBe(true);
  });

  test("a missing fixed title, fixed content, or image blocks it", () => {
    expect(fixRecordSubmittable({ ...base, fixedTitle: " " })).toBe(false);
    expect(fixRecordSubmittable({ ...base, fixedContent: "" })).toBe(false);
    expect(fixRecordSubmittable({ ...base, afterFixIds: [] })).toBe(false);
  });

  test("an after-fix image that has not landed blocks it", () => {
    expect(fixRecordSubmittable({ ...base, imagesUnresolved: true })).toBe(
      false,
    );
  });
});

describe("bug report messages", () => {
  const states: BugReportState[] = ["OPEN", "IN_PROGRESS", "FIXED"];

  test("every lifecycle state has a label in both locales", () => {
    for (const state of states) {
      expect(en.bugReports.states[state]).toBeTruthy();
      expect(vi.bugReports.states[state]).toBeTruthy();
      // A state is never shown as its code token alone.
      expect(en.bugReports.states[state]).not.toBe(state);
      expect(vi.bugReports.states[state]).not.toBe(state);
    }
  });

  test("the surfaces' keys exist in both locales", () => {
    for (const messages of [en.bugReports, vi.bugReports]) {
      expect(messages.title).toBeTruthy();
      expect(messages.description).toBeTruthy();
      for (const tab of ["report", "mine", "review"]) {
        expect(messages.tabs[tab as keyof typeof messages.tabs]).toBeTruthy();
      }
      expect(messages.form.titleLabel).toBeTruthy();
      expect(messages.form.locationLabel).toBeTruthy();
      expect(messages.form.atLeastOneImage).toBeTruthy();
      expect(messages.images.label).toBeTruthy();
      expect(messages.mine.empty).toBeTruthy();
      expect(messages.review.empty).toBeTruthy();
      expect(messages.review.claim).toBeTruthy();
      expect(messages.review.resolve).toBeTruthy();
      expect(messages.review.detail.filedBy).toContain("{name}");
    }
  });

  test("the app entry carries both locales' labels", () => {
    for (const messages of [en, vi]) {
      const app = messages.shell.apps["bug-reports"];
      expect(app.short).toBeTruthy();
      expect(app.description).toBeTruthy();
      expect(messages.enums.modules["bug-reports"]).toBeTruthy();
    }
  });
});
