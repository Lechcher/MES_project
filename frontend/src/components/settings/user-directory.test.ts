/**
 * User Directory submission guard — the department is mandatory.
 *
 * Every account carries a department (NOT NULL, delete-restricted foreign
 * key), so the create/edit forms block a submission without one instead of
 * sending a request the API would refuse with VALIDATION_FAILED. The
 * Playwright spec drives the same flow through the API.
 */

import { describe, expect, test } from "bun:test";
import { canSubmitUserDraft } from "./user-directory";

function draft(overrides: Partial<Parameters<typeof canSubmitUserDraft>[0]>) {
  return {
    fullName: "Mina Park",
    email: "mina.park@mes.local",
    password: "supersecret",
    departmentId: "dept-hq",
    ...overrides,
  };
}

describe("canSubmitUserDraft", () => {
  test("a complete draft submits", () => {
    expect(canSubmitUserDraft(draft({}), "create")).toBe(true);
    expect(canSubmitUserDraft(draft({ password: "" }), "edit")).toBe(true);
  });

  test("a missing department blocks both modes", () => {
    expect(canSubmitUserDraft(draft({ departmentId: "" }), "create")).toBe(
      false,
    );
    expect(canSubmitUserDraft(draft({ departmentId: "" }), "edit")).toBe(false);
  });

  test("create still requires the initial password", () => {
    expect(canSubmitUserDraft(draft({ password: "" }), "create")).toBe(false);
  });

  test("a blank name or email blocks submission", () => {
    expect(canSubmitUserDraft(draft({ fullName: "  " }), "create")).toBe(false);
    expect(canSubmitUserDraft(draft({ email: "" }), "create")).toBe(false);
  });
});
