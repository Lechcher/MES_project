/**
 * Violation-ticket view-model tests.
 *
 * Covers the decisions the violation surface renders from: the filing form's
 * employee options come from the Level-3 read (which the server already
 * scoped), an incomplete filing is refused, and the review actions follow the
 * approval order — nobody decides their own ticket and a Department Head
 * decides nothing.
 */

import { describe, expect, test } from "bun:test";
import type {
  RoleCode,
  RoleRef,
  UserRef,
  ViolationTicket,
  ViolationTicketAttachment,
} from "@/lib/mes/queries/types";
import {
  canDecideTicket,
  partitionViolationTickets,
  performanceTabsFor,
  violationDraftSubmittable,
  violationEmployeeOptions,
  violationIssuerRole,
} from "./violation-view";

function role(code: RoleCode, id = `role-${code}`): RoleRef {
  return { id, code, name: code };
}

/** An employee row as the Level-3 audit read returns it. */
function auditRow(user: { id: string; fullName: string; userCode: string }) {
  return {
    user: {
      id: user.id,
      userCode: user.userCode,
      fullName: user.fullName,
      email: `${user.id}@example.com`,
      department: null,
      isActive: true,
      roles: [],
    } satisfies UserRef,
  };
}

/** The image of a completed penalty document, as the API returns it. */
function documentImage(id: string): ViolationTicketAttachment {
  return {
    id,
    url: `violations/viol-1/penalty-document.jpg`,
    fileName: "penalty-document.jpg",
    mimeType: "image/jpeg",
    sizeBytes: 1024,
    createdAt: "2026-12-01T09:00:00.000Z",
  };
}

function ticket(issuerRoles: RoleRef[]): ViolationTicket {
  return {
    id: "viol-1",
    code: "V202612-0001",
    state: "REQ",
    decisionReason: null,
    user: {
      id: "u-emp",
      userCode: "EM-001",
      fullName: "Erin Employee",
      email: "erin@example.com",
      department: null,
      roles: [],
    },
    department: null,
    issuedBy: {
      id: "u-head",
      userCode: "DH-001",
      fullName: "Helen Head",
      email: "head@example.com",
      department: null,
      roles: issuerRoles,
    },
    confirmedBy: null,
    confirmedAt: null,
    rejectedBy: null,
    rejectedAt: null,
    attachments: [],
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
  };
}

describe("violation employee options", () => {
  test("the Level-3 rows' employees are de-duplicated and ordered", () => {
    const rows = [
      auditRow({ id: "u-b", fullName: "Zoe Last", userCode: "EP-002" }),
      auditRow({ id: "u-a", fullName: "Aaron First", userCode: "EP-001" }),
      // The same employee in two months' rows appears once.
      auditRow({ id: "u-a", fullName: "Aaron First", userCode: "EP-001" }),
    ];

    const options = violationEmployeeOptions(rows);

    expect(options.map((option) => option.id)).toEqual(["u-a", "u-b"]);
    expect(options[0].fullName).toBe("Aaron First");
    expect(options[0].userCode).toBe("EP-001");
  });

  test("a read with no rows offers no employee", () => {
    expect(violationEmployeeOptions([])).toEqual([]);
  });
});

describe("violation review actions", () => {
  test("HR decides a Department Head's ticket", () => {
    expect(violationIssuerRole(ticket([role("DEPT_HEAD")]))).toBe("DEPT_HEAD");
    expect(canDecideTicket("HR_MANAGER", ticket([role("DEPT_HEAD")]))).toBe(
      true,
    );
    expect(canDecideTicket("SUPER_ADMIN", ticket([role("DEPT_HEAD")]))).toBe(
      true,
    );
  });

  test("only Super Admin decides an HR Manager's ticket", () => {
    expect(canDecideTicket("SUPER_ADMIN", ticket([role("HR_MANAGER")]))).toBe(
      true,
    );
    // The issuer (an HR Manager) may not decide their own ticket.
    expect(canDecideTicket("HR_MANAGER", ticket([role("HR_MANAGER")]))).toBe(
      false,
    );
  });

  test("the issuer decides nothing and the lower roles never decide", () => {
    expect(canDecideTicket("DEPT_HEAD", ticket([role("DEPT_HEAD")]))).toBe(
      false,
    );
    expect(canDecideTicket("DEPT_HEAD", ticket([role("HR_MANAGER")]))).toBe(
      false,
    );
    expect(canDecideTicket("TECH_LEAD", ticket([role("DEPT_HEAD")]))).toBe(
      false,
    );
    expect(canDecideTicket("EMPLOYEE", ticket([role("DEPT_HEAD")]))).toBe(
      false,
    );
    expect(canDecideTicket(null, ticket([role("DEPT_HEAD")]))).toBe(false);
  });

  test("the issuer's highest role decides the comparison", () => {
    const multiRole = ticket([
      role("EMPLOYEE", "role-EMPLOYEE"),
      role("HR_MANAGER"),
    ]);
    expect(violationIssuerRole(multiRole)).toBe("HR_MANAGER");
    expect(canDecideTicket("HR_MANAGER", multiRole)).toBe(false);
    expect(canDecideTicket("SUPER_ADMIN", multiRole)).toBe(true);
  });
});

describe("performance tabs", () => {
  test("every role keeps the personal and audit tabs", () => {
    expect(
      performanceTabsFor({
        role: "EMPLOYEE",
        mayFile: false,
        mayReview: false,
      }),
    ).toEqual(["personal", "audit"]);
  });

  test("the manager roles gain the violation tab", () => {
    expect(
      performanceTabsFor({
        role: "DEPT_HEAD",
        mayFile: true,
        mayReview: false,
      }),
    ).toEqual(["personal", "audit", "violations"]);
    expect(
      performanceTabsFor({
        role: "HR_MANAGER",
        mayFile: true,
        mayReview: true,
      }),
    ).toContain("violations");
  });
});

describe("violation sections", () => {
  test("the state decides which section lists a ticket", () => {
    const draft = ticket([]);
    draft.state = "DRAFT";
    draft.id = "viol-draft";
    draft.createdAt = "2026-12-01T09:00:00.000Z";

    const pending = ticket([]);
    pending.state = "REQ";
    pending.id = "viol-pending";
    pending.createdAt = "2026-12-02T09:00:00.000Z";

    const decided = ticket([]);
    decided.state = "APP";
    decided.id = "viol-decided";
    decided.createdAt = "2026-12-03T09:00:00.000Z";

    const sections = partitionViolationTickets([pending, decided, draft]);

    expect(sections.drafts.map((row) => row.id)).toEqual(["viol-draft"]);
    expect(sections.pending.map((row) => row.id)).toEqual(["viol-pending"]);
    expect(sections.history.map((row) => row.id)).toEqual(["viol-decided"]);
  });

  test("each section reads newest first", () => {
    const older = ticket([]);
    older.state = "REQ";
    older.id = "viol-old";
    older.createdAt = "2026-12-01T09:00:00.000Z";
    const newer = ticket([]);
    newer.state = "REQ";
    newer.id = "viol-new";
    newer.createdAt = "2026-12-02T09:00:00.000Z";

    expect(
      partitionViolationTickets([older, newer]).pending.map((row) => row.id),
    ).toEqual(["viol-new", "viol-old"]);
  });

  test("a rejected ticket is history, not a request", () => {
    const rejected = ticket([]);
    rejected.state = "REJ";
    const sections = partitionViolationTickets([rejected]);
    expect(sections.pending).toHaveLength(0);
    expect(sections.history).toHaveLength(1);
  });

  test("an empty read leaves every section empty", () => {
    const sections = partitionViolationTickets([]);
    expect(sections.drafts).toEqual([]);
    expect(sections.pending).toEqual([]);
    expect(sections.history).toEqual([]);
  });
});

describe("violation submission gate", () => {
  test("a draft without its document's image cannot be submitted", () => {
    const draft = ticket([]);
    draft.state = "DRAFT";
    draft.attachments = [];
    expect(violationDraftSubmittable(draft)).toBe(false);
  });

  test("a documented draft can be submitted", () => {
    const draft = ticket([]);
    draft.state = "DRAFT";
    draft.attachments = [documentImage("att-1")];
    expect(violationDraftSubmittable(draft)).toBe(true);
  });

  test("a submitted request has nothing left to submit", () => {
    const pending = ticket([]);
    pending.state = "REQ";
    pending.attachments = [documentImage("att-1")];
    expect(violationDraftSubmittable(pending)).toBe(false);
  });

  test("a decided ticket has nothing left to submit", () => {
    const decided = ticket([]);
    decided.state = "APP";
    decided.attachments = [documentImage("att-1")];
    expect(violationDraftSubmittable(decided)).toBe(false);
  });
});
