import { describe, expect, test } from "bun:test";
import en from "../../../messages/en.json";
import vi from "../../../messages/vi.json";
import {
  OAUTH_ERROR_CODES,
  oauthErrorCode,
  outcomeClearedPath,
  storeWebhookState,
  validConnectedShop,
} from "./stores-panel";

describe("StoresPanel connection outcomes", () => {
  test("accepts only Shopify-hosted connected shop domains", () => {
    expect(validConnectedShop("dev-store.myshopify.com")).toBe(true);
    expect(validConnectedShop("dev-store.myshopify.com.attacker.example")).toBe(
      false,
    );
    expect(validConnectedShop("127.0.0.1")).toBe(false);
    expect(validConnectedShop("shpat_do_not_echo")).toBe(false);
  });

  test("maps only known OAuth errors and falls back for injected text", () => {
    for (const code of OAUTH_ERROR_CODES) {
      expect(oauthErrorCode(code)).toBe(code);
    }
    expect(oauthErrorCode("shpat_do_not_echo")).toBe("OAUTH_CONNECTION_FAILED");
    expect(oauthErrorCode("Internal server error with SQL")).toBe(
      "OAUTH_CONNECTION_FAILED",
    );
  });

  test("clears consumed outcome parameters and preserves unrelated state", () => {
    expect(
      outcomeClearedPath(
        "/shoptify",
        "tab=stores&connected=dev.myshopify.com&error=OAUTH_STATE_EXPIRED",
      ),
    ).toBe("/shoptify?tab=stores");
    expect(outcomeClearedPath("/shoptify", "connected=dev.myshopify.com")).toBe(
      "/shoptify",
    );
    expect(outcomeClearedPath("/shoptify", "tab=stores")).toBe(
      "/shoptify?tab=stores",
    );
  });
});

describe("StoresPanel localized guidance", () => {
  test("both locales carry semantic forms, development help, and every outcome", () => {
    for (const messages of [en.shoptify.stores, vi.shoptify.stores]) {
      expect(messages.connect.title).toBeTruthy();
      expect(messages.connect.domain).toBeTruthy();
      expect(messages.connect.developmentHelp).toContain("HTTPS");
      expect(messages.connect.developmentHelp).toContain("localhost");
      expect(messages.token.developmentHelp).toContain("OAuth");
      expect(messages.token.developmentHelp.toLowerCase()).toContain("webhook");
      expect(messages.outcome.connected).toContain("{shop}");
      for (const code of OAUTH_ERROR_CODES) {
        expect(messages.outcome.errors[code]).toBeTruthy();
        expect(messages.outcome.errors[code]).not.toContain("shpat");
      }
    }
  });

  test("both locales carry the lifecycle actions and dialogs", () => {
    for (const messages of [en.shoptify.stores, vi.shoptify.stores]) {
      expect(messages.addStore).toBeTruthy();
      expect(messages.addStoreTitle).toBeTruthy();
      expect(messages.restore).toBeTruthy();
      expect(messages.delete).toBeTruthy();
      expect(messages.archivedTitle).toBeTruthy();
      expect(messages.deleteTitle).toContain("{store}");
      expect(messages.deleteConfirmLabel).toContain("{shop}");
      expect(messages.deleteConfirmAction).toBeTruthy();
      expect(messages.status.archived).toBeTruthy();
    }
  });
});

describe("storeWebhookState", () => {
  test("separates never-checked, healthy, and drifting stores", () => {
    expect(
      storeWebhookState({
        webhookCheckedAt: null,
        webhookMissingTopics: [],
        webhookStaleCount: 0,
      }),
    ).toBe("unknown");
    expect(
      storeWebhookState({
        webhookCheckedAt: "2026-12-13T10:00:00.000Z",
        webhookMissingTopics: [],
        webhookStaleCount: 0,
      }),
    ).toBe("ok");
    expect(
      storeWebhookState({
        webhookCheckedAt: "2026-12-13T10:00:00.000Z",
        webhookMissingTopics: ["ORDERS_CREATE"],
        webhookStaleCount: 0,
      }),
    ).toBe("attention");
    expect(
      storeWebhookState({
        webhookCheckedAt: "2026-12-13T10:00:00.000Z",
        webhookMissingTopics: [],
        webhookStaleCount: 3,
      }),
    ).toBe("attention");
  });
});

describe("StoresPanel store detail", () => {
  test("both locales describe the profile, the connection, and the repair", () => {
    for (const messages of [en.shoptify.stores, vi.shoptify.stores]) {
      expect(messages.detail.title).toContain("{store}");
      expect(messages.detail.description).toContain("{shop}");
      for (const key of [
        "profileTitle",
        "connectionTitle",
        "token",
        "grantedScopes",
        "missingScopes",
        "callbackUrl",
        "missingTopics",
        "staleWebhooks",
        "check",
        "refresh",
        "repair",
      ] as const) {
        expect(messages.detail[key]).toBeTruthy();
      }
      for (const state of ["ok", "attention", "unknown"] as const) {
        expect(messages.webhookStatus[state]).toBeTruthy();
      }
      expect(messages.detail.repaired).toContain("{created}");
      expect(messages.detail.repaired).toContain("{removed}");
    }
  });

  test("no locale still promises per-store feature groups", () => {
    for (const messages of [en.shoptify.stores, vi.shoptify.stores]) {
      const serialized = JSON.stringify(messages).toLowerCase();
      expect(serialized).not.toContain("management group");
      expect(serialized).not.toContain("narrow");
      expect(messages.addStoreDescription.length).toBeGreaterThan(40);
    }
  });
});
