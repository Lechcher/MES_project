/**
 * Sign-in outcome mapping for the second-factor flows
 * (add-account-2fa-passkey-sso): a password-only success must stay
 * authenticated, a challenge payload must surface as totp-required, and a
 * payload with neither must fail as invalid credentials.
 */

import { describe, expect, test } from "bun:test";
import { signInOutcomeFromPayload, type MesViewer } from "./session";

const viewer: MesViewer = {
  id: "user-1",
  userCode: "V0000004",
  fullName: "Mina Park",
  email: "employee@mes.local",
  twoFactorEnabled: true,
  department: { id: "dept-eng", code: "ENG", name: "Engineering" },
  roles: [{ code: "EMPLOYEE", name: "Employee" }],
  permissionCodes: [],
};

describe("signInOutcomeFromPayload", () => {
  test("viewer payload authenticates", () => {
    const outcome = signInOutcomeFromPayload({ viewer });
    expect(outcome.kind).toBe("authenticated");
    if (outcome.kind === "authenticated") {
      expect(outcome.viewer.email).toBe("employee@mes.local");
    }
  });

  test("challenge payload becomes totp-required with the token", () => {
    const outcome = signInOutcomeFromPayload({
      viewer: null,
      twoFactorRequired: true,
      challengeToken: "challenge-123",
    });
    expect(outcome).toEqual({
      kind: "totp-required",
      challengeToken: "challenge-123",
    });
  });

  test("empty payload throws invalid credentials", () => {
    expect(() => signInOutcomeFromPayload({ viewer: null })).toThrow(
      "Invalid credentials.",
    );
    expect(() => signInOutcomeFromPayload({})).toThrow("Invalid credentials.");
  });
});
